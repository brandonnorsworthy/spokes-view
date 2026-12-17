import { daysUntil } from "./format";
import type { DocKind, DocSummary } from "./types";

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

/** `Roadmap nudges: on` / `off`, or null when the server is too old to say. */
export function nudgeText(info: { encourage_documents: boolean } | null): string | null {
  return info ? `Roadmap nudges: ${info.encourage_documents ? "on" : "off"}` : null;
}
