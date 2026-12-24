// The Agent view: what an AI model gets back from the Spokes MCP read tools. Pure logic (types,
// presets, argument handling, and parsers for the plain-text replies); the page is AgentApp.tsx.
import type { Shown } from "./types";
import { withFocus, withNext, withShown } from "./urlState";

/** URL parameter that opens the Agent page. */
export const AGENT_PARAM = "agent";

/** The Agent page on `server`, carrying the Show switches, "Only what's next" and the focus. */
export function agentUrl(
  server: string,
  show?: Shown,
  next?: boolean,
  focus?: number | null,
): string {
  const q = new URLSearchParams({ server, [AGENT_PARAM]: "1" });
  if (show) withShown(q, show);
  if (next) withNext(q, next);
  if (focus) withFocus(q, focus);
  return `/?${q.toString()}`;
}

/** Whether the query string asks for the Agent page. */
export function isAgentPage(search: string): boolean {
  return new URLSearchParams(search).get(AGENT_PARAM) === "1";
}

// ---- the tools, as `GET /api/tools` returns them ------------------------------------------------

export interface SchemaProp {
  type?: string | string[];
  description?: string;
  enum?: (string | null)[];
}

export interface ToolDef {
  name: string;
  description: string;
  input_schema: { properties?: Record<string, SchemaProp>; required?: string[] };
  read_only: boolean;
}

export interface ToolsResponse {
  rev: number;
  version: string;
  time_zone: string;
  today: string;
  instructions: string;
  tools: ToolDef[];
}

export interface ToolRunResponse {
  rev: number;
  version: string;
  time_zone: string;
  today: string;
  tool: string;
  args: Record<string, unknown>;
  text: string;
  is_error: boolean;
}

/** The tools Spokes View may run, in the order the page lists them. */
export const READ_TOOLS = ["next", "get", "search", "recent", "guide"] as const;
export type ReadTool = (typeof READ_TOOLS)[number];

export function isReadTool(name: string): name is ReadTool {
  return (READ_TOOLS as readonly string[]).includes(name);
}

/** Read tools first (in the page's order), then the locked write tools alphabetically. */
export function sortTools(tools: readonly ToolDef[]): ToolDef[] {
  const rank = (t: ToolDef): number => {
    const i = (READ_TOOLS as readonly string[]).indexOf(t.name);
    return i < 0 ? READ_TOOLS.length : i;
  };
  return [...tools].sort((a, b) => rank(a) - rank(b) || a.name.localeCompare(b.name));
}

// ---- arguments ----------------------------------------------------------------------------------

export type ArgValue = string | number | boolean;
export type Args = Record<string, ArgValue>;

/** Values the model is told about in prose; the schema has no `enum` for them. */
const ENUMS: Record<string, readonly string[]> = {
  type: ["bug", "feature", "chore", "idea", "epic", "spike"],
  refinement: ["idea", "brainstormed", "understood", "planned", "ready"],
  state: [
    "stalled",
    "claimed",
    "in_progress",
    "waiting",
    "open",
    "children_done",
    "under_closed",
    "blocked",
  ],
  match: ["best", "any", "all"],
  topic: ["documents"],
  document: ["roadmap", "takeaway"],
};

/** The choices for an argument (a select), from the schema's `enum` or the known list; else null. */
export function enumOf(name: string, prop: SchemaProp | undefined): readonly string[] | null {
  const fromSchema = prop?.enum?.filter((v): v is string => typeof v === "string");
  if (fromSchema && fromSchema.length > 0) return fromSchema;
  return ENUMS[name] ?? null;
}

/** The arguments each read tool shows up front; the rest sit behind "More options". */
const MAIN_ARGS: Record<ReadTool, readonly string[]> = {
  next: ["scope", "limit", "type", "refinement"],
  get: ["id", "depth", "notes", "history"],
  search: ["query", "state", "type", "limit"],
  recent: ["limit"],
  guide: ["topic"],
};

/** An argument's JSON-schema type without `null`: `string`, `integer`, `boolean`... */
export function typeOfProp(prop: SchemaProp | undefined): string {
  const t = prop?.type ?? "string";
  return (Array.isArray(t) ? t : [t]).find((x) => x !== "null") ?? "string";
}

/** The visible arguments and the ones behind "More options" for `tool`. */
export function splitArgs(tool: ToolDef): { main: string[]; extra: string[] } {
  const props = Object.keys(tool.input_schema.properties ?? {});
  const wanted = isReadTool(tool.name) ? MAIN_ARGS[tool.name] : [];
  const main = wanted.filter((k) => props.includes(k));
  const extra = props.filter((k) => !main.includes(k) && k !== "agent");
  return { main, extra };
}

/** `12` becomes `SPOKE-12`, as the tools expect for `id` and `scope`. */
export function normalizeArg(name: string, value: ArgValue): ArgValue {
  if ((name === "id" || name === "scope") && typeof value === "string") {
    const v = value.trim();
    return /^\d+$/.test(v) ? `SPOKE-${v}` : v;
  }
  return typeof value === "string" ? value.trim() : value;
}

/** What is sent: no blanks, no `false`, no non-numbers. */
export function cleanArgs(values: Record<string, ArgValue | undefined>): Args {
  const out: Args = {};
  for (const [k, raw] of Object.entries(values)) {
    if (raw === undefined || raw === "" || raw === false) continue;
    if (typeof raw === "number" && !Number.isFinite(raw)) continue;
    const v = normalizeArg(k, raw);
    if (v !== "") out[k] = v;
  }
  return out;
}

/** The JSON-RPC body an MCP client sends to run `tool` with `args`. */
export function requestBody(tool: string, args: Args): string {
  return JSON.stringify(
    { jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: tool, arguments: args } },
    null,
    2,
  );
}

/** Roughly how many tokens a reply costs a model: characters / 4. */
export function approxTokens(text: string): number {
  return Math.round(text.length / 4);
}

// ---- presets ------------------------------------------------------------------------------------

export interface Preset {
  label: string;
  /** One line on what it asks for (the sheet's sub-line). */
  hint: string;
  tool: ReadTool;
  args: Args;
}

/** First few meaningful words of a title, to search for. */
export function searchWords(title: string | null | undefined): string {
  const words = (title ?? "").split(/[^\p{L}\p{N}]+/u).filter((w) => w.length > 3);
  return words.slice(0, 4).join(" ");
}

/**
 * The preset chips. "Under focus" and the focused-node ones need a focus; the rest do not. The
 * examples adapt to the focused node instead of naming ids from any one tree.
 */
export function presets(focus: number | null, focusTitle: string | null): Preset[] {
  const id = focus === null ? "SPOKE-1" : `SPOKE-${String(focus)}`;
  const list: Preset[] = [
    { label: "What's next", hint: "The next actionable tasks", tool: "next", args: { limit: 8 } },
  ];
  if (focus !== null) {
    list.push({
      label: "Under focus",
      hint: "What's next under the focused node",
      tool: "next",
      args: { scope: id, limit: 8 },
    });
  }
  list.push(
    {
      label: "Bugs",
      hint: "What's next, bugs only",
      tool: "next",
      args: { type: "bug", limit: 8 },
    },
    {
      label: "Ready",
      hint: "What's next, ready for an agent",
      tool: "next",
      args: { refinement: "ready", limit: 8 },
    },
    {
      label: "Being worked on",
      hint: "Search for claimed tasks",
      tool: "search",
      args: { state: "claimed" },
    },
    {
      label: "Find by words",
      hint: "Search by keywords",
      tool: "search",
      args: { query: searchWords(focusTitle) || "task", limit: 10 },
    },
    {
      label: focus === null ? "The root" : "The focused node",
      hint: "Get one node with its children",
      tool: "get",
      args: { id },
    },
    { label: "Recently added", hint: "The newest nodes", tool: "recent", args: { limit: 8 } },
  );
  return list;
}

/** The form's starting values per read tool. */
export function defaultArgs(tool: ReadTool, focus: number | null, focusTitle: string | null): Args {
  switch (tool) {
    case "next":
    case "recent":
      return { limit: 8 };
    case "get":
      return { id: focus === null ? "SPOKE-1" : `SPOKE-${String(focus)}` };
    case "search":
      return { query: searchWords(focusTitle) || "task" };
    case "guide":
      return {};
  }
}

/** The run the page opens with: what's next, scoped to the focus (everything at the root). */
export function openingRun(focus: number | null): { tool: ReadTool; args: Args } {
  return {
    tool: "next",
    args: focus === null ? { limit: 8 } : { scope: `SPOKE-${String(focus)}`, limit: 8 },
  };
}

// ---- parsing the text replies -------------------------------------------------------------------

const META_WORDS = new Set([
  "p1",
  "p2",
  "p3",
  "p4",
  "bug",
  "feature",
  "chore",
  "idea",
  "epic",
  "spike",
  "brainstormed",
  "understood",
  "planned",
  "ready",
  "tracked",
  "repeats",
  "blocked",
  "deferred",
  "waiting",
  "answered",
  "claimed",
  "stalled",
  "overdue",
  "due",
]);
const TYPES = ["bug", "feature", "chore", "idea", "epic", "spike"];
const REFINEMENTS = ["brainstormed", "understood", "planned", "ready"];

export interface MetaParts {
  /** 1 to 4, or null. */
  p: number | null;
  type: string | null;
  ref: string | null;
  /** Everything else worth a chip (`tracked`, `waiting`, `(0/3)`...); `+notes` style flags are left out. */
  rest: string[];
}

/** Splits the words before a title into priority, type, refinement and the rest. */
export function metaOf(words: readonly string[]): MetaParts {
  const out: MetaParts = { p: null, type: null, ref: null, rest: [] };
  for (const w of words) {
    if (/^p[1-4]$/.test(w)) out.p = Number(w.slice(1));
    else if (TYPES.includes(w) && out.type === null) out.type = w;
    else if (w === "idea" || REFINEMENTS.includes(w)) out.ref = w;
    else if (!w.startsWith("+")) out.rest.push(w);
  }
  return out;
}

export interface NextItem {
  id: number;
  section: string;
  /** The words before the title: priority, type, refinement, `tracked`... */
  meta: string[];
  /** 1 to 4, or null for no priority. */
  p: number | null;
  title: string;
  /** `done/total` when it has children, e.g. `6/7`. */
  prog: string | null;
  /** The ordered step to do now (`next: SPOKE-n title`). */
  step: { id: number; title: string } | null;
  /** A live or expired claim, e.g. `claim by opus-red expired 2h ago`. */
  held: string | null;
  type: string | null;
  ref: string | null;
  tracked: boolean;
  repeats: boolean;
}

export interface NextReply {
  sections: { name: string; items: NextItem[] }[];
  /** Parenthesised lines, e.g. `(+159 more open. Pass scope or limit.)`. */
  footer: string[];
  /** `Next:` hint lines, without the prefix. */
  hints: string[];
  /** The "Nothing unfinished under..." line when the queue is empty. */
  empty: string | null;
}

/** The sections, items and hints of a `next` reply. */
export function parseNext(text: string): NextReply {
  const out: NextReply = { sections: [], footer: [], hints: [], empty: null };
  let cur: { name: string; items: NextItem[] } | null = null;
  for (const line of text.split("\n")) {
    if (!line.trim()) continue;
    if (/^Next: /.test(line)) {
      out.hints.push(line.slice(6));
      continue;
    }
    if (/^Nothing /.test(line)) {
      out.empty = line;
      continue;
    }
    if (/^\(/.test(line)) {
      out.footer.push(line);
      continue;
    }
    if (/^[A-Z][A-Z &/-]+$/.test(line.trim())) {
      cur = { name: line.trim(), items: [] };
      out.sections.push(cur);
      continue;
    }
    const m = /^\s+SPOKE-(\d+)\s+(.*)$/.exec(line);
    if (!m || !cur) continue;
    const parts = (m[2] ?? "").split(/\s{2,}/);
    let meta: string[] = [];
    const first = (parts[0] ?? "").split(/\s+/)[0] ?? "";
    if (parts.length > 1 && META_WORDS.has(first)) meta = (parts.shift() ?? "").split(/\s+/);
    let rest = parts.join("  ");
    let step: NextItem["step"] = null;
    const sm = /\s+next: SPOKE-(\d+) (.*)$/.exec(rest);
    if (sm) {
      step = { id: Number(sm[1]), title: sm[2] ?? "" };
      rest = rest.slice(0, sm.index);
    }
    let prog: string | null = null;
    const pm = /\s\((\d+\/\d+)\)$/.exec(rest);
    if (pm) {
      prog = pm[1] ?? null;
      rest = rest.slice(0, pm.index);
    }
    let held: string | null = null;
    const hm = /\s+\(((?:claim by|held by) [^)]*)\)$/.exec(rest);
    if (hm) {
      held = hm[1] ?? null;
      rest = rest.slice(0, hm.index);
    }
    const parts2 = metaOf(meta);
    cur.items.push({
      id: Number(m[1]),
      section: cur.name,
      meta,
      p: parts2.p,
      title: rest.trim(),
      prog,
      step,
      held,
      type: parts2.type,
      ref: parts2.ref,
      tracked: meta.includes("tracked"),
      repeats: meta.includes("repeats"),
    });
  }
  return out;
}

export interface SearchItem {
  id: number;
  /** `task` or `area`. */
  kind: string;
  /** Space-separated words after the kind: priority, type, `+notes`, a `(0/3)` count... */
  meta: string;
  title: string;
  /** Where it sits, e.g. `… / Spokes (SPOKE-5) / Spokes View (SPOKE-96)`; empty when absent. */
  path: string;
  /** Why it matched or who holds it, e.g. `matched 2 of 3: crumb, trail`; empty when absent. */
  why: string;
}

export interface SearchReply {
  /** The first line, e.g. `3 matches for breadcrumb, crumb, trail:`. */
  head: string;
  items: SearchItem[];
  /** Parenthesised footer lines. */
  notes: string[];
}

export function parseSearch(text: string): SearchReply {
  const lines = text.split("\n");
  const items: SearchItem[] = [];
  for (const l of lines) {
    const m =
      /^\s+SPOKE-(\d+) (\w+)((?: [^ ]+)*?) {2}(.*?)(?: {2}in (.*?))?(?: {2}\((.*)\))?$/.exec(l);
    if (m) {
      items.push({
        id: Number(m[1]),
        kind: m[2] ?? "",
        meta: (m[3] ?? "").trim(),
        title: m[4] ?? "",
        path: m[5] ?? "",
        why: m[6] ?? "",
      });
    }
  }
  return { head: lines[0] ?? "", items, notes: lines.filter((l) => /^\(/.test(l)) };
}

export interface RecentItem {
  id: number;
  kind: string;
  title: string;
  path: string;
  when: string;
}

export function parseRecent(text: string): RecentItem[] {
  const out: RecentItem[] = [];
  for (const l of text.split("\n").slice(1)) {
    const m = /^\s+SPOKE-(\d+) (\w+)\s+(.*?)(?: {2}in (.*?))? {2}\(added (.*)\)$/.exec(l);
    if (m) {
      out.push({
        id: Number(m[1]),
        kind: m[2] ?? "",
        title: m[3] ?? "",
        path: m[4] ?? "",
        when: m[5] ?? "",
      });
    }
  }
  return out;
}

export interface ChildItem {
  id: number;
  status: string;
  meta: string;
  title: string;
  isNext: boolean;
  /** Nesting depth: 0 for a direct child (depth 2 and up indent). */
  depth: number;
}

/** The outline lines of a `get` reply (`- SPOKE-n status meta  title`, or `1. ...` when ordered). */
export function parseChildren(getText: string): ChildItem[] {
  const out: ChildItem[] = [];
  for (const l of getText.split("\n")) {
    const m = /^(\s+)(?:-|\d+\.)\s+SPOKE-(\d+) (\w+)((?: [^ ]+)*?) {2}(.*)$/.exec(l);
    if (!m) continue;
    const title = m[5] ?? "";
    out.push({
      id: Number(m[2]),
      status: m[3] ?? "",
      meta: (m[4] ?? "").trim(),
      title: title.replace(/\s+<- next$/, ""),
      isNext: /<- next$/.test(title),
      depth: Math.max(0, Math.floor(((m[1] ?? "").length - 2) / 2)),
    });
  }
  return out;
}

export interface GetReply {
  id: number;
  /** `task` or `area`. */
  kind: string;
  meta: string[];
  title: string;
  /** The ancestors, nearest last; `id` is null for the cut `…`. */
  path: { id: number | null; title: string }[];
  /** The other plain lines (`Created 2026-12-18.`, `Tracked since ...`, claims...). */
  facts: string[];
  /** `Next:` hint lines, without the prefix. */
  hints: string[];
}

/** The header of a `get` reply (not the outline: that is `parseChildren`); null if it has none. */
export function parseGet(text: string): GetReply | null {
  const lines = text.split("\n");
  const h = /^SPOKE-(\d+) (\w+)((?: [^ ]+)*?) {2}(.*)$/.exec(lines[0] ?? "");
  if (!h) return null;
  const path: GetReply["path"] = [];
  const facts: string[] = [];
  const hints: string[] = [];
  let pathDone = false;
  for (const line of lines.slice(1)) {
    if (!line.trim() || /^\s+(?:-|\d+\.)\s+SPOKE-/.test(line) || /^\s+\+\d+ more/.test(line))
      continue;
    if (/^Next: /.test(line)) hints.push(line.slice(6));
    else if (!pathDone && /(?:^…|SPOKE-\d+\)| \/ )/.test(line) && !/^\s/.test(line)) {
      pathDone = true;
      for (const part of line.split(" / ")) {
        const c = /^(.*?)\s*\(SPOKE-(\d+)\)$/.exec(part);
        path.push(c ? { id: Number(c[2]), title: c[1] ?? "" } : { id: null, title: part });
      }
    } else if (!/^\s/.test(line)) facts.push(line);
  }
  return {
    id: Number(h[1]),
    kind: h[2] ?? "",
    meta: (h[3] ?? "").trim().split(/\s+/).filter(Boolean),
    title: h[4] ?? "",
    path,
    facts,
    hints,
  };
}

/** A piece of reply text: plain, or a `SPOKE-n` that opens that node. */
export interface Segment {
  text: string;
  id?: number;
}

/** Splits a line at each `SPOKE-n`. */
export function linkSegments(line: string): Segment[] {
  const out: Segment[] = [];
  let last = 0;
  for (const m of line.matchAll(/SPOKE-(\d+)/g)) {
    if (m.index > last) out.push({ text: line.slice(last, m.index) });
    out.push({ text: m[0], id: Number(m[1]) });
    last = m.index + m[0].length;
  }
  if (last < line.length) out.push({ text: line.slice(last) });
  return out;
}

export type LineKind = "hint" | "head" | "plain";

/** How the raw view colours a line: `Next:` hints and SECTION HEADERS stand out. */
export function lineKind(line: string): LineKind {
  if (/^Next: /.test(line)) return "hint";
  const t = line.trim();
  if (/^[A-Z][A-Z &/:-]+$/.test(t) && t.length > 2) return "head";
  return "plain";
}

/** How the rendered guide treats a line. */
export type GuideLine =
  | { kind: "heading"; text: string }
  | { kind: "code"; text: string }
  | { kind: "text"; text: string }
  | { kind: "blank" };

export function guideLines(text: string): GuideLine[] {
  return text.split("\n").map((l): GuideLine => {
    if (/^[A-Z][A-Z ,()/:'-]{4,}/.test(l)) return { kind: "heading", text: l };
    if (!l.trim()) return { kind: "blank" };
    return /^\s/.test(l) ? { kind: "code", text: l } : { kind: "text", text: l };
  });
}

/** The node an `id` argument names, e.g. `SPOKE-12` or `12`; null when it is not one. */
export function idOf(value: unknown): number | null {
  if (typeof value !== "string" && typeof value !== "number") return null;
  const m = /^(?:SPOKE-)?(\d+)$/i.exec(String(value).trim());
  return m ? Number(m[1]) : null;
}

/** The three priority lanes of a `next` reply, in order, each with its items; empty ones left out. */
export const LANES: readonly { p: number | null; label: string }[] = [
  { p: 1, label: "P1 · urgent" },
  { p: 2, label: "P2 · high" },
  { p: 3, label: "P3 · normal" },
  { p: 4, label: "P4 · low" },
  { p: null, label: "No priority" },
];

export function lanesOf(
  reply: NextReply,
): { p: number | null; label: string; items: NextItem[] }[] {
  const items = reply.sections.flatMap((s) => s.items);
  return LANES.map((l) => ({ ...l, items: items.filter((i) => i.p === l.p) })).filter(
    (l) => l.items.length > 0,
  );
}

// ---- the folded call on a phone -----------------------------------------------------------------

/**
 * The one-line summary of a call: `tool · arg value · arg value`. Only the args that are set
 * count: blank, false and "any" are skipped. `order` is the form's field order.
 */
export function summaryText(
  tool: string,
  order: readonly string[],
  values: Record<string, ArgValue | undefined>,
): string {
  const parts: string[] = [];
  const keys = [...order, ...Object.keys(values).filter((k) => !order.includes(k))];
  for (const k of keys) {
    const v = values[k];
    if (v === undefined || v === false || v === "any") continue;
    if (typeof v === "string" && v.trim() === "") continue;
    if (typeof v === "number" && !Number.isFinite(v)) continue;
    parts.push(`${k} ${String(v).trim()}`);
  }
  return [tool, ...parts].join(" \u00b7 ");
}

/** What happens to the folded form: a finished run folds it; Edit or a new tool opens it. */
export type FoldEvent = "ran" | "failed" | "edit" | "tool";

export function nextFold(event: FoldEvent): boolean {
  switch (event) {
    case "ran":
      return true;
    case "failed":
    case "edit":
    case "tool":
      return false;
  }
}
