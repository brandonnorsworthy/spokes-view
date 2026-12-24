import type { Args, ToolRunResponse, ToolsResponse } from "./agent";
import type {
  DocKind,
  DocResponse,
  DocVersionsResponse,
  ErrorCode,
  InfoResponse,
  HistoryResponse,
  NodeResponse,
  SearchResponse,
  ServerEntry,
  Shown,
  TrackedResponse,
  TreeResponse,
  VersionsResponse,
} from "./types";

/** An error from the backend (or the network), with the backend's error code. */
export class ApiError extends Error {
  readonly code: ErrorCode;
  readonly status: number;
  constructor(code: ErrorCode, status: number, message: string) {
    super(message);
    this.code = code;
    this.status = status;
  }
}

/** A fresh body, or `null` when the server answered 304 (unchanged). */
export interface Fetched<T> {
  data: T | null;
  etag: string | null;
}

const KNOWN_CODES: readonly ErrorCode[] = [
  "bad_request",
  "unknown_server",
  "not_found",
  "unreachable",
  "too_old",
  "history_unsupported",
  "search_unsupported",
  "tracked_unsupported",
  "documents_unsupported",
  "tools_unsupported",
  "upstream_error",
];

async function toError(res: Response): Promise<ApiError> {
  try {
    const body = (await res.json()) as { error?: unknown; code?: unknown };
    const code = KNOWN_CODES.find((c) => c === body.code) ?? "upstream_error";
    const msg = typeof body.error === "string" ? body.error : `HTTP ${res.status}`;
    return new ApiError(code, res.status, msg);
  } catch {
    return new ApiError("upstream_error", res.status, `HTTP ${res.status}`);
  }
}

/** Aborted when the app moves to another view, so the old view's requests stop with it. */
let pageCtl = new AbortController();

/** Cancels every in-flight request of the view being left (shared startup requests excepted). */
export function abortPageRequests(): void {
  pageCtl.abort();
  pageCtl = new AbortController();
}

/** A signal that fires when either `a` or the page's signal does; `done` detaches it. */
function withPage(a: AbortSignal | undefined): { signal: AbortSignal; done: () => void } {
  const page = pageCtl.signal;
  if (!a) return { signal: page, done: () => undefined };
  const ctl = new AbortController();
  const stop = (): void => {
    ctl.abort();
  };
  if (a.aborted || page.aborted) ctl.abort();
  a.addEventListener("abort", stop);
  page.addEventListener("abort", stop);
  return {
    signal: ctl.signal,
    done: () => {
      a.removeEventListener("abort", stop);
      page.removeEventListener("abort", stop);
    },
  };
}

/**
 * GET with our own ETag handling: `cache: "no-store"` keeps the browser cache out of
 * it, so a 304 reaches this code and costs no parsing.
 */
async function getJson<T>(
  url: string,
  etag: string | null,
  signal?: AbortSignal,
  /** A request several views share (startup data): it outlives the view that asked. */
  shared = false,
): Promise<Fetched<T>> {
  const headers: Record<string, string> = { Accept: "application/json" };
  if (etag) headers["If-None-Match"] = etag;
  const scope = shared ? null : withPage(signal);
  try {
    let res: Response;
    try {
      res = await fetch(url, {
        headers,
        cache: "no-store",
        signal: scope ? scope.signal : (signal ?? null),
      });
    } catch (e) {
      if (e instanceof DOMException && e.name === "AbortError") throw e;
      throw new ApiError("network", 0, "cannot reach the spokes-view service");
    }
    if (res.status === 304) return { data: null, etag };
    if (!res.ok) throw await toError(res);
    return { data: (await res.json()) as T, etag: res.headers.get("ETag") };
  } finally {
    scope?.done();
  }
}

const enc = encodeURIComponent;

/** `include_closed` is the done nodes, `include_dropped` the dropped ones (Spokes 0.6.0+). */
export function showParams(show: Shown): string {
  return `include_closed=${String(show.done)}&include_dropped=${String(show.dropped)}`;
}

export async function listServers(): Promise<ServerEntry[]> {
  const r = await getJson<{ servers: ServerEntry[] }>("/api/servers", null, undefined, true);
  return r.data?.servers ?? [];
}

export function fetchVersions(etag: string | null = null): Promise<Fetched<VersionsResponse>> {
  return getJson<VersionsResponse>("/api/versions", etag, undefined, true);
}

export interface TreeQuery {
  root: number;
  depth: number;
  show: Shown;
}

export function treeUrl(server: string, q: TreeQuery): string {
  return `/api/servers/${enc(server)}/tree?root=${q.root}&depth=${q.depth}&${showParams(q.show)}`;
}

export function fetchTree(
  server: string,
  q: TreeQuery,
  etag: string | null,
  signal?: AbortSignal,
  /** Startup data that several views share (the sidebar's areas). */
  shared = false,
): Promise<Fetched<TreeResponse>> {
  return getJson<TreeResponse>(treeUrl(server, q), etag, signal, shared);
}

export function fetchNode(
  server: string,
  id: number,
  show: Shown,
  etag: string | null,
  signal?: AbortSignal,
): Promise<Fetched<NodeResponse>> {
  return getJson<NodeResponse>(
    `/api/servers/${enc(server)}/nodes/${id}?${showParams(show)}`,
    etag,
    signal,
  );
}

/** A subtree's whole history (Spokes 0.4.0+), for replay. */
export async function fetchHistory(
  server: string,
  root: number,
  signal?: AbortSignal,
): Promise<HistoryResponse> {
  const r = await getJson<HistoryResponse>(
    `/api/servers/${enc(server)}/history?root=${String(root)}`,
    null,
    signal,
  );
  if (!r.data) throw new ApiError("upstream_error", 304, "unexpected 304");
  return r.data;
}

/** The nodes marked tracked through MCP, with progress (Spokes 0.15.0+). */
export function fetchTracked(
  server: string,
  etag: string | null,
  signal?: AbortSignal,
): Promise<Fetched<TrackedResponse>> {
  return getJson<TrackedResponse>(`/api/servers/${enc(server)}/tracked`, etag, signal);
}

/** Ranked matches for `query` (Spokes 0.5.0+): typos, aliases and notes count. */
export async function fetchSearch(
  server: string,
  query: string,
  show: Shown,
  limit: number,
  signal?: AbortSignal,
  /** Page start; sent only when above 0, so an older Spokes never sees it. */
  offset = 0,
): Promise<SearchResponse> {
  const r = await getJson<SearchResponse>(
    `/api/servers/${enc(server)}/search?q=${enc(query)}&limit=${String(limit)}${offset > 0 ? `&offset=${String(offset)}` : ""}&${showParams(show)}`,
    null,
    signal,
  );
  if (!r.data) throw new ApiError("upstream_error", 304, "unexpected 304");
  return r.data;
}

/** Every version of a node's page of `kind`, newest first (Spokes 0.43.0+). */
export async function fetchDocVersions(
  server: string,
  id: number,
  kind: DocKind,
  signal?: AbortSignal,
): Promise<DocVersionsResponse> {
  const r = await getJson<DocVersionsResponse>(
    `/api/servers/${enc(server)}/nodes/${String(id)}/documents/${kind}`,
    null,
    signal,
  );
  if (!r.data) throw new ApiError("upstream_error", 304, "unexpected 304");
  return r.data;
}

/** One page's details (and its HTML, which the viewer does not use: it frames `/doc/...`). */
export async function fetchDocument(
  server: string,
  id: number,
  kind: DocKind,
  version: number | "latest",
  signal?: AbortSignal,
): Promise<DocResponse> {
  const r = await getJson<DocResponse>(
    `/api/servers/${enc(server)}/nodes/${String(id)}/documents/${kind}/${String(version)}`,
    null,
    signal,
  );
  if (!r.data) throw new ApiError("upstream_error", 304, "unexpected 304");
  return r.data;
}

/** The server's settings (Spokes 0.43.0+); `data` is null on a 304 or a server too old to have them. */
export async function fetchInfo(
  server: string,
  etag: string | null,
  signal?: AbortSignal,
): Promise<Fetched<InfoResponse>> {
  try {
    return await getJson<InfoResponse>(`/api/servers/${enc(server)}/info`, etag, signal, true);
  } catch (e) {
    if (e instanceof ApiError && e.code === "documents_unsupported") {
      return { data: null, etag: null };
    }
    throw e;
  }
}

/** True when a Spokes version string is at least `major.minor`. */
export function versionAtLeast(version: string | null, major: number, minor: number): boolean {
  const m = /^(\d+)\.(\d+)/.exec(version ?? "");
  if (!m) return false;
  const [a, b] = [Number(m[1]), Number(m[2])];
  return a > major || (a === major && b >= minor);
}

/** The MCP tools as a model sees them (Spokes 0.45.0+); `tools_unsupported` on an older one. */
export async function fetchTools(
  server: string,
  signal?: AbortSignal,
): Promise<{ data: ToolsResponse; ms: number }> {
  const t0 = performance.now();
  const r = await getJson<ToolsResponse>(`/api/servers/${enc(server)}/tools`, null, signal);
  if (!r.data) throw new ApiError("upstream_error", 304, "unexpected 304");
  return { data: r.data, ms: Math.round(performance.now() - t0) };
}

/** Runs one read tool: the reply text exactly as an MCP `tools/call` returns it. */
export async function runReadTool(
  server: string,
  tool: string,
  args: Args,
  signal?: AbortSignal,
): Promise<{ data: ToolRunResponse; ms: number }> {
  const t0 = performance.now();
  const r = await getJson<ToolRunResponse>(
    `/api/servers/${enc(server)}/tools/${enc(tool)}?args=${enc(JSON.stringify(args))}`,
    null,
    signal,
  );
  if (!r.data) throw new ApiError("upstream_error", 304, "unexpected 304");
  return { data: r.data, ms: Math.round(performance.now() - t0) };
}
