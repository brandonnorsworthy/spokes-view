import { useEffect, useRef, useState, type KeyboardEvent, type ReactElement } from "react";
import { createPortal } from "react-dom";
import { fetchDocument, fetchDocVersions } from "./api";
import { focusables, trapTarget } from "./BottomSheet";
import { docDate, docSrc, kindLabel, staleBadge, statusLine } from "./docs";
import type { DocKind, DocResponse, DocVersion } from "./types";

interface Props {
  server: string;
  id: number;
  kind: DocKind;
  /** Null: the newest version. */
  version: number | null;
  onVersion: (version: number) => void;
  onClose: () => void;
}

/**
 * A node's page, full screen. The page is an agent's HTML, so it only ever appears in an
 * iframe whose sandbox grants scripts and nothing else (no `allow-same-origin`, popups or
 * top navigation), pointed at `/doc/...`, which serves it under its own strict policy.
 */
export function DocViewer({ server, id, kind, version, onVersion, onClose }: Props): ReactElement {
  const root = useRef<HTMLDivElement>(null);
  const closeBtn = useRef<HTMLButtonElement>(null);
  const frame = useRef<HTMLIFrameElement>(null);
  const [meta, setMeta] = useState<DocResponse | null>(null);
  const [versions, setVersions] = useState<DocVersion[]>([]);
  const [error, setError] = useState<string | null>(null);

  // Focus moves in on open and back to whatever had it on close.
  useEffect(() => {
    const before = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    closeBtn.current?.focus();
    return () => {
      if (before?.isConnected) before.focus();
    };
  }, []);

  // Escape closes the viewer before anything behind it (the details panel) reacts.
  useEffect(() => {
    const onKey = (e: globalThis.KeyboardEvent) => {
      if (e.key !== "Escape") return;
      e.stopImmediatePropagation();
      e.preventDefault();
      onClose();
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [onClose]);

  // The versions of this kind, for the picker.
  useEffect(() => {
    const ctl = new AbortController();
    fetchDocVersions(server, id, kind, ctl.signal)
      .then((r) => setVersions(r.versions))
      .catch(() => undefined);
    return () => ctl.abort();
  }, [server, id, kind]);

  // The shown version's details: its date, the changes since, and the newest version number.
  useEffect(() => {
    const ctl = new AbortController();
    fetchDocument(server, id, kind, version ?? "latest", ctl.signal)
      .then((r) => {
        setError(null);
        setMeta(r);
      })
      .catch((e: unknown) => {
        if (e instanceof DOMException && e.name === "AbortError") return;
        setMeta(null);
        setError(e instanceof Error ? e.message : "Could not load this page.");
      });
    return () => ctl.abort();
  }, [server, id, kind, version]);

  const trap = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.key !== "Tab" || !root.current) return;
    const items: HTMLElement[] = focusables(root.current);
    if (frame.current) items.push(frame.current);
    const active = document.activeElement;
    const target = trapTarget(
      items,
      active,
      e.shiftKey,
      active instanceof Node && root.current.contains(active),
    );
    if (target) {
      e.preventDefault();
      target.focus();
    }
  };

  const shown = meta?.document.version ?? version;
  const total = Math.max(versions.length, meta?.current_version ?? 0);
  const badge = meta
    ? staleBadge(meta.document.version, meta.current_version, meta.changes_since)
    : null;
  const tz = meta?.time_zone ?? "UTC";
  const title = meta?.document.title ?? kindLabel(kind);
  const label = `${kindLabel(kind)}: ${title}`;

  return createPortal(
    <div
      ref={root}
      className="doc-viewer"
      role="dialog"
      aria-modal="true"
      aria-label={label}
      onKeyDown={trap}
    >
      <header className="doc-head">
        <div className="doc-titleline">
          <h2 className="doc-title">
            <span className="doc-kind">{kindLabel(kind)}</span>
            <span className="doc-name">{title}</span>
          </h2>
          <button ref={closeBtn} type="button" className="btn doc-close" onClick={onClose}>
            Close
          </button>
        </div>
        <div className="doc-meta">
          {shown !== null && total > 0 && (
            <span className="doc-vof mono">
              v{shown} of {total}
            </span>
          )}
          {versions.length > 1 && shown !== null && (
            <select
              className="doc-picker"
              aria-label="Choose a version"
              value={shown}
              onChange={(e) => onVersion(Number(e.target.value))}
            >
              {versions.map((v) => (
                <option key={v.version} value={v.version}>
                  v{v.version} · {docDate(v.created_at, tz)}
                  {v.version === versions[0]?.version ? " (newest)" : ""}
                </option>
              ))}
            </select>
          )}
          {badge && <span className="doc-badge">{badge}</span>}
          <span className="doc-status" role="status">
            {meta
              ? statusLine(meta.document.created_at, meta.changes_since, tz, meta.today)
              : (error ?? "Loading…")}
          </span>
        </div>
      </header>
      <iframe
        ref={frame}
        key={`${kind}-${String(version ?? "latest")}`}
        className="doc-frame"
        src={docSrc(server, id, kind, version ?? "latest")}
        sandbox="allow-scripts"
        referrerPolicy="no-referrer"
        title={label}
      />
    </div>,
    document.body,
  );
}
