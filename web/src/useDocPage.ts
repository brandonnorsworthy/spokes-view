import { useCallback, useEffect, useRef, useState } from "react";
import { ApiError, fetchDocument, fetchDocVersions, fetchNode } from "./api";
import { liveDecision } from "./docs";
import type { DocKind, DocResponse, DocSummary, DocVersion, Shown } from "./types";

const REFRESH_MS = 30_000;

/** What the view knows of the node the page belongs to. */
export interface DocNode {
  title: string;
  has_roadmap: boolean;
  has_takeaway: boolean;
}

export type DocPhase = "loading" | "ready" | "empty" | "unsupported" | "error";

export interface DocPage {
  phase: DocPhase;
  error: string | null;
  node: DocNode | null;
  /** The shown version's details (its date, version number and the changes since it). */
  meta: DocResponse | null;
  /** Every version, newest first. */
  versions: DocVersion[];
  /** The server's newest version of this kind, as of the last poll. */
  current: DocSummary | null;
  /** The server's zone and today, from the last response. */
  timeZone: string;
  today: string;
  checkedAt: Date | null;
  refreshing: boolean;
  refresh: () => void;
}

const same = (a: DocSummary | null, b: DocSummary | null): boolean =>
  a === b ||
  (a !== null &&
    b !== null &&
    a.version === b.version &&
    a.changes_since === b.changes_since &&
    a.versions === b.versions &&
    a.title === b.title);

function isAbort(e: unknown): boolean {
  return e instanceof DOMException && e.name === "AbortError";
}

/**
 * Loads one node's page of `kind` and keeps it current. A poll every 30 s (while the tab is
 * visible) asks for the node with its ETag: nothing changed costs a 304 and touches no state,
 * so the frame never reloads or loses its scroll. When the server's newest version moves,
 * `liveDecision` says what to do: following the newest page swaps to it, a page pinned to an
 * older `version` stays and only learns that a newer one exists (`current`).
 */
export function useDocPage(
  server: string | null,
  id: number,
  kind: DocKind,
  /** The version the URL pins, or null for the newest. */
  pinned: number | null,
  show: Shown,
): DocPage {
  const [phase, setPhase] = useState<DocPhase>("loading");
  const [error, setError] = useState<string | null>(null);
  const [node, setNode] = useState<DocNode | null>(null);
  const [meta, setMeta] = useState<DocResponse | null>(null);
  const [versions, setVersions] = useState<DocVersion[]>([]);
  const [current, setCurrent] = useState<DocSummary | null>(null);
  const [zone, setZone] = useState({ timeZone: "UTC", today: "" });
  const [checkedAt, setCheckedAt] = useState<Date | null>(null);
  const [refreshing, setRefreshing] = useState(false);

  const etag = useRef<string | null>(null);
  const shownVersion = useRef<number | null>(null);
  const pinnedRef = useRef(pinned);
  const showRef = useRef(show);
  const busy = useRef(false);
  const currentRef = useRef<DocSummary | null>(null);
  /** Bumped when the node or kind changes (and on unmount), so late answers are dropped. */
  const generation = useRef(0);
  useEffect(() => {
    pinnedRef.current = pinned;
    showRef.current = show;
  }, [pinned, show]);

  /** Loads the details of one version and the version list into the state. */
  const loadVersion = useCallback(
    async (version: number | "latest", gen: number): Promise<boolean> => {
      if (!server) return false;
      try {
        const [m, list] = await Promise.all([
          fetchDocument(server, id, kind, version),
          fetchDocVersions(server, id, kind),
        ]);
        if (gen !== generation.current) return false;
        shownVersion.current = m.document.version;
        setMeta(m);
        setVersions(list.versions);
        setZone({ timeZone: m.time_zone, today: m.today });
        setError(null);
        setPhase("ready");
        return true;
      } catch (e) {
        if (gen !== generation.current || isAbort(e)) return false;
        setMeta(null);
        shownVersion.current = null;
        if (e instanceof ApiError && e.code === "not_found") {
          setError(
            typeof version === "number"
              ? `This ${kind} has no version ${String(version)}.`
              : `No ${kind} page.`,
          );
        } else if (e instanceof ApiError && e.code === "documents_unsupported") {
          setPhase("unsupported");
          return false;
        } else {
          setError(e instanceof Error ? e.message : "Could not load this page.");
        }
        setPhase("error");
        return false;
      }
    },
    [server, id, kind],
  );

  /** One poll (or a forced refresh, which forgets the ETag). */
  const sync = useCallback(
    async (force: boolean) => {
      if (!server || busy.current) return;
      busy.current = true;
      const gen = generation.current;
      setRefreshing(true);
      try {
        const r = await fetchNode(server, id, showRef.current, force ? null : etag.current);
        if (gen !== generation.current) return;
        setCheckedAt(new Date());
        if (!r.data) return; // 304: nothing changed anywhere, so nothing here did either
        etag.current = r.etag;
        const n = r.data;
        setZone({ timeZone: n.time_zone, today: n.today });
        const docs = n.documents;
        const have = (k: DocKind): boolean =>
          docs?.some((d) => d.kind === k) ??
          (k === "roadmap" ? n.node.has_roadmap : n.node.has_takeaway) === true;
        setNode((old) => {
          const next = {
            title: n.node.title,
            has_roadmap: have("roadmap"),
            has_takeaway: have("takeaway"),
          };
          return old &&
            old.title === next.title &&
            old.has_roadmap === next.has_roadmap &&
            old.has_takeaway === next.has_takeaway
            ? old
            : next;
        });
        if (docs === undefined) {
          setPhase("unsupported");
          return;
        }
        const cur = docs.find((d) => d.kind === kind) ?? null;
        currentRef.current = cur;
        setCurrent((old) => (same(old, cur) ? old : cur));
        if (cur === null) {
          shownVersion.current = null;
          setMeta(null);
          setVersions([]);
          setError(null);
          setPhase("empty");
          return;
        }
        const pin = pinnedRef.current;
        if (shownVersion.current === null) {
          await loadVersion(pin ?? cur.version, gen);
          return;
        }
        const act = liveDecision(pin, shownVersion.current, cur.version);
        if (act.action === "swap") await loadVersion(act.version, gen);
        else if (cur.version !== shownVersion.current || act.action === "newer") {
          // the version list grew: refresh it for the picker, leave the frame alone
          const list = await fetchDocVersions(server, id, kind);
          if (gen === generation.current) setVersions(list.versions);
        }
      } catch (e) {
        if (gen !== generation.current || isAbort(e)) return;
        if (e instanceof ApiError && e.code === "not_found") {
          setError(`${kind} page or node not found.`);
          setPhase("error");
        } else if (shownVersion.current === null) {
          setError(e instanceof Error ? e.message : "Could not load this page.");
          setPhase("error");
        }
      } finally {
        busy.current = false;
        if (gen === generation.current) setRefreshing(false);
      }
    },
    [server, id, kind, loadVersion],
  );

  // A new node or kind starts over.
  useEffect(() => {
    generation.current += 1;
    etag.current = null;
    shownVersion.current = null;
    busy.current = false;
    const first = window.setTimeout(() => {
      setPhase("loading");
      setError(null);
      setMeta(null);
      setVersions([]);
      currentRef.current = null;
      setCurrent(null);
      setNode(null);
      void sync(true);
    }, 0);
    const t = window.setInterval(() => {
      if (document.visibilityState === "visible") void sync(false);
    }, REFRESH_MS);
    return () => {
      window.clearTimeout(first);
      window.clearInterval(t);
      generation.current += 1;
    };
  }, [sync]);

  // The user picked another version (the URL's `v` changed): show it.
  useEffect(() => {
    if (shownVersion.current === null) return;
    const want = pinned ?? currentRef.current?.version ?? null;
    if (want === null || want === shownVersion.current) return;
    void loadVersion(want, generation.current);
  }, [pinned, loadVersion]);

  return {
    phase,
    error,
    node,
    meta,
    versions,
    current,
    timeZone: zone.timeZone,
    today: zone.today,
    checkedAt,
    refreshing,
    refresh: () => void sync(true),
  };
}
