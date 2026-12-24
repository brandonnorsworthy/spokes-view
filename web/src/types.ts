// Shapes of the Spokes read-only API (spokes `src/store/view.rs`, passed through by the
// spokes-view backend unchanged) and of the backend's own server list and errors.

/** Which closed nodes the page shows; open nodes always show. */
export interface Shown {
  done: boolean;
  dropped: boolean;
}

export type Status = "open" | "in_progress" | "waiting" | "done" | "dropped";
export type Kind = "area" | "task";
export type NodeType = "bug" | "feature" | "chore" | "idea" | "epic" | "spike";
export type Refinement = "idea" | "brainstormed" | "understood" | "planned" | "ready";

export interface Crumb {
  id: number;
  title: string;
}

export interface ViewNode {
  id: number;
  parent: number | null;
  kind: Kind;
  ordered: boolean;
  title: string;
  status: Status;
  /** Absent on servers older than Spokes 0.4.0. */
  type?: NodeType | null;
  /** Spokes 0.15.0+: marked tracked through MCP (listed on the Tracked page). */
  tracked?: boolean;
  refinement?: Refinement | null;
  priority: number | null;
  effective_priority: number | null;
  focus: number | null;
  due: string | null;
  defer_until: string | null;
  deferred: boolean;
  claimed_by: string | null;
  claim_expires: string | null;
  stalled: boolean;
  waiting_on: string | null;
  answered: boolean;
  repeat: string | null;
  has_notes: boolean;
  /** Spokes 0.44.0+: the node carries a roadmap page. Missing on an older server: none. */
  has_roadmap?: boolean;
  /** Spokes 0.44.0+: the node carries a takeaway page. */
  has_takeaway?: boolean;
  /** Spokes 0.45.0+: unfinished and waiting on an unfinished blocker, its own or an ancestor's. */
  blocked?: boolean;
  /** Spokes 0.45.0+: the node's own active links. */
  links?: NodeLink[];
  unplanned: boolean;
  is_step: boolean;
  is_next: boolean;
  progress: { done: number; total: number } | null;
  created_at: string;
  updated_at: string;
  touched_at: string;
  child_count: number;
  descendant_count: number;
  closed_child_count: number;
  /** Direct children that are dropped, shown or not (Spokes 0.6.0+; optional here). */
  dropped_child_count?: number;
  children_loaded: boolean;
}

export interface Meta {
  rev: number;
  version: string;
  time_zone: string;
  today: string;
}

export interface TreeResponse extends Meta {
  root: number;
  depth: number;
  include_closed: boolean;
  node_limit: number;
  path: Crumb[];
  truncated: boolean;
  nodes: ViewNode[];
}

export interface SpokeEvent {
  id: number;
  at: string;
  agent: string | null;
  type: string;
  detail: string | null;
}

/** The kinds of page a node can carry (Spokes 0.43.0+). */
export type DocKind = "roadmap" | "takeaway";

/** One version of a page, without its HTML. */
export interface DocVersion {
  version: number;
  title: string;
  bytes: number;
  /** UTC instant it was attached. */
  created_at: string;
  agent: string | null;
}

/** A node's current page of one kind, as `/api/nodes/{id}` lists it. */
export interface DocSummary extends DocVersion {
  kind: DocKind;
  /** How many versions exist. */
  versions: number;
  /** Changes on the node or beneath it since this version was attached. */
  changes_since: number;
}

/** `/api/nodes/{id}/documents/{kind}`: every version, newest first. */
export interface DocVersionsResponse extends Meta {
  node: number;
  kind: DocKind;
  versions: DocVersion[];
}

/** `/api/nodes/{id}/documents/{kind}/{version}`: one version. `version` here is the server's. */
export interface DocResponse extends Meta {
  node: number;
  node_title: string;
  kind: DocKind;
  document: DocVersion;
  current_version: number;
  changes_since: number;
  html: string;
}

/** `/api/info` (Spokes 0.43.0+). */
export interface InfoResponse extends Meta {
  schema: number;
  encourage_documents: boolean;
  max_document_bytes: number;
}

/** One active link of a node, seen from it: the node at the other end. */
export interface NodeLink {
  id: number;
  title: string;
  status: Status;
  type: "blocks" | "related";
  /** `blocked_by`: that node blocks this one. `blocks`: this one blocks that. */
  direction: "blocked_by" | "blocks" | "related";
  /** Spokes 0.45.0+: the ids above that node, from the root down. */
  path?: number[];
}

export interface NodeResponse extends Meta {
  /** Absent on a Spokes older than 0.42.0. */
  links?: NodeLink[];
  /** Absent on a Spokes older than 0.43.0. */
  documents?: DocSummary[];
  path: Crumb[];
  node: ViewNode & { notes: string | null; source?: string | null };
  events: SpokeEvent[];
}

export interface HistoryEvent extends SpokeEvent {
  node: number;
  from_parent: number | null;
  to_parent: number | null;
  from_status: string | null;
  to_status: string | null;
}

/** Spokes 0.4.0+ `/api/history`: a subtree (closed nodes included) and its events. */
export interface HistoryResponse extends Meta {
  root: number;
  path: Crumb[];
  node_limit: number;
  event_limit: number;
  truncated: boolean;
  nodes: ViewNode[];
  events: HistoryEvent[];
}

/** One match from Spokes 0.5.0+ `/api/search`. */
export interface SearchHit {
  id: number;
  title: string;
  kind: Kind;
  status: Status;
  effective_priority: number | null;
  focus: number | null;
  /** Ancestors from the root down (the root included, the node itself not). */
  path: Crumb[];
  /** Why it matched when the title did not: `alias "nas"` or `in notes`. */
  via: string | null;
  /** Spokes 0.44.0+: the node carries a roadmap page. */
  has_roadmap?: boolean;
  /** Spokes 0.44.0+: the node carries a takeaway page. */
  has_takeaway?: boolean;
  /** Spokes 0.11.0+: the node's ID was typed (958, SPOKE-958). */
  id_match?: boolean;
  /** Spokes 0.11.0+: the keywords this hit matched, a subset of `keywords`. */
  matched?: string[];
  /** Spokes 0.11.0+: the "Show done" / "Show dropped" boxes needed to draw this node. */
  hidden_by?: Array<"done" | "dropped">;
}

/** Spokes 0.5.0+ `/api/search`: the `search` tool's ranked matches as data. */
export interface SearchResponse extends Meta {
  query: string;
  scope: number;
  include_closed: boolean;
  include_dropped: boolean;
  keywords: string[];
  /** Matches found, before the limit. */
  total: number;
  hidden_closed: number;
  /** Spokes 0.14.0+: where this page starts. Absent on an older Spokes (no paging). */
  offset?: number;
  /** Spokes 0.13.0+: the match mode used. */
  match?: "best" | "any" | "all";
  /** Spokes 0.13.0+: weaker matches Spokes left out (not in `total`). */
  weaker_hidden?: number;
  results: SearchHit[];
}

export type ServerStatus = "ok" | "unreachable" | "too_old" | "error";

export interface ServerEntry {
  name: string;
  status: ServerStatus;
  version: string | null;
  message: string | null;
}

export type VersionStatus = "current" | "outdated" | "newer" | "unknown";

/** One line of `/api/versions`. */
export interface VersionInfo {
  version: string | null;
  latest: string | null;
  status: VersionStatus;
  /** The GitHub release page of `latest`. */
  url?: string | null;
}

export interface VersionsResponse {
  view: VersionInfo;
  servers: (VersionInfo & { name: string })[];
  checked_at: string | null;
  update_check: boolean;
}

export type ErrorCode =
  | "bad_request"
  | "unknown_server"
  | "not_found"
  | "unreachable"
  | "too_old"
  | "history_unsupported"
  | "search_unsupported"
  | "tracked_unsupported"
  | "documents_unsupported"
  | "tools_unsupported"
  | "upstream_error"
  | "network";

/** One node in Spokes 0.15.0's `/api/tracked`: a node marked tracked through MCP. */
export interface TrackedEntry {
  node: ViewNode;
  /** Ancestors from the root down (the root included, the node itself not). */
  path: Crumb[];
  /** Its descendant tasks (areas and dropped ones left out). */
  progress: { done: number; in_progress: number; total: number };
  tracked_at: string;
}

export interface TrackedResponse {
  time_zone: string;
  today: string;
  /** Newest tracked first. */
  nodes: TrackedEntry[];
}
