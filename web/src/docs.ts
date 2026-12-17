import { daysUntil } from "./format";
import type { DocKind, DocSummary, Shown } from "./types";
import { withDocRoute, withNext, withShown } from "./urlState";

/** The kinds, in the order the buttons show them. */
export const DOC_KINDS: readonly DocKind[] = ["roadmap", "takeaway"];

/** A page counts as possibly out of date once this many changes happened after it. */
export const STALE_CHANGES = 15;

const KIND_LABEL: Record<DocKind, string> = { roadmap: "Roadmap", takeaway: "Takeaway" };

export function kindLabel(kind: DocKind): string {
  return KIND_LABEL[kind];
}

/** The calendar day (YYYY-MM-DD) of an instant in `timeZone`; null for a bad instant. */
export function dayIn(iso: string, timeZone: string): string | null {
  const dt = new Date(iso);
  if (Number.isNaN(dt.getTime())) return null;
  try {
    return dt.toLocaleDateString("en-CA", { timeZone });
  } catch {
    return dt.toLocaleDateString("en-CA", { timeZone: "UTC" });
  }
}

/** `16 Dec` (or `16 Dec 2026` with `year`) for an instant, in the server's zone. */
export function docDate(iso: string, timeZone: string, year = false): string {
  const dt = new Date(iso);
  if (Number.isNaN(dt.getTime())) return iso;
  const opts: Intl.DateTimeFormatOptions = {
    day: "numeric",
    month: "short",
    ...(year ? { year: "numeric" } : {}),
  };
  try {
    return dt.toLocaleDateString("en-GB", { ...opts, timeZone });
  } catch {
    return dt.toLocaleDateString("en-GB", { ...opts, timeZone: "UTC" });
  }
}

/** `today`, `yesterday` or `3 days ago`, by calendar day in the server's zone. */
export function ageText(iso: string, timeZone: string, today: string): string {
  const day = dayIn(iso, timeZone);
  if (day === null || today === "") return "";
  const days = Math.max(0, -daysUntil(today, day));
  if (days === 0) return "today";
  if (days === 1) return "yesterday";
  return `${String(days)} days ago`;
}

/** `1 change since` / `4 changes since` / `no changes since`. */
export function changesText(n: number): string {
  if (n <= 0) return "no changes since";
  return `${String(n)} ${n === 1 ? "change" : "changes"} since`;
}

/** The line under a button: `v3 · 16 Dec · 4 changes since`. */
export function summaryLine(d: DocSummary, timeZone: string): string {
  return `v${String(d.version)} · ${docDate(d.created_at, timeZone)} · ${changesText(d.changes_since)}`;
}

/** The badge a page earns, as text: an older version, many changes behind, or none. */
export function staleBadge(
  version: number,
  currentVersion: number,
  changesSince: number,
): "older version" | "may be out of date" | null {
  if (version < currentVersion) return "older version";
  if (changesSince >= STALE_CHANGES) return "may be out of date";
  return null;
}

/** `Made 16 Dec 2026 (3 days ago) · 4 changes since`. */
export function statusLine(
  createdAt: string,
  changesSince: number,
  timeZone: string,
  today: string,
): string {
  const age = ageText(createdAt, timeZone, today);
  return `Made ${docDate(createdAt, timeZone, true)}${age ? ` (${age})` : ""} · ${changesText(changesSince)}`;
}

/** The frame's address: the page served alone, under its own strict policy. */
export function docSrc(
  server: string,
  id: number,
  kind: DocKind,
  version: number | "latest",
): string {
  return `/doc/${encodeURIComponent(server)}/${String(id)}/${kind}/${String(version)}`;
}

/** Documents in button order (roadmap first), whatever order the server sent. */
export function orderedDocs(docs: readonly DocSummary[] | undefined): DocSummary[] {
  return DOC_KINDS.flatMap((k) => docs?.find((d) => d.kind === k) ?? []);
}

/** Whether a node carries a page of `kind` (the flags need Spokes 0.44.0+; missing is none). */
export function hasDoc(
  node: { has_roadmap?: boolean; has_takeaway?: boolean } | null | undefined,
  kind: DocKind,
): boolean {
  if (!node) return false;
  return (kind === "roadmap" ? node.has_roadmap : node.has_takeaway) === true;
}

/** The tooltip and accessible name of the at-a-glance indicator. */
export function docIndicatorLabel(kind: DocKind): string {
  return `Has a ${kind} page`;
}

/** The Roadmap or Takeaway view of a node, carrying the Show switches (newest when no version). */
export function docViewUrl(
  server: string,
  id: number,
  kind: DocKind,
  version: number | null = null,
  show?: Shown,
  next?: boolean,
): string {
  const q = new URLSearchParams({ server });
  withDocRoute(q, { node: id, kind, version });
  if (show) withShown(q, show);
  if (next) withNext(q, next);
  return `/?${q.toString()}`;
}

/** What the open view does when a poll reports the server's newest version of its page. */
export type LiveAction =
  { action: "keep" } | { action: "swap"; version: number } | { action: "newer"; version: number };

/**
 * Following the newest page (`pinned` null) swaps to a version that is not the one shown;
 * pinned to an older one stays put and only offers a link to the newer one.
 */
export function liveDecision(
  pinned: number | null,
  shown: number | null,
  current: number,
): LiveAction {
  if (pinned !== null) {
    return current > pinned ? { action: "newer", version: current } : { action: "keep" };
  }
  return shown === current ? { action: "keep" } : { action: "swap", version: current };
}

/** `Roadmap nudges: on` / `off`, or null when the server is too old to say. */
export function nudgeText(info: { encourage_documents: boolean } | null): string | null {
  return info ? `Roadmap nudges: ${info.encourage_documents ? "on" : "off"}` : null;
}

/** The hover/focus explanation of the nudges setting. */
export function nudgeHelp(on: boolean): string {
  const setting =
    "It's a server setting (SPOKES_ENCOURAGE_DOCS in the spokes stack's .env; " +
    (on ? "0 turns the reminders off" : "1 turns the reminders on") +
    "). Pages work either way.";
  return on
    ? "Roadmap nudges are on: agents using this Spokes server are reminded to attach a roadmap page to epics and larger projects, and a takeaway page to finished spikes. " +
        setting
    : "Roadmap nudges are off: agents using this Spokes server are not reminded to attach a roadmap page to epics and larger projects, or a takeaway page to finished spikes. " +
        setting;
}
