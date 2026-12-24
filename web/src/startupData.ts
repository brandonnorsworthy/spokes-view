import { fetchInfo, fetchTree, fetchVersions } from "./api";
import { loadShared, peekShared } from "./sharedCache";
import type { InfoResponse, VersionsResponse } from "./types";
import { ROOT_ID } from "./treeStore";
import type { TreeResponse } from "./types";

/** The versions are asked for on load and not again for this long. */
export const VERSIONS_MAX_AGE_MS = 30 * 60 * 1000;
/** `/info` and the areas are re-asked on a poll, but several mounts at once cost one request. */
const SHORT_MAX_AGE_MS = 5000;

const infoKey = (server: string): string => `info:${server}`;
const areasKey = (server: string): string => `areas:${server}`;
const VERSIONS_KEY = "versions";

export function peekInfo(server: string): InfoResponse | null {
  return peekShared<InfoResponse>(infoKey(server));
}

export function loadInfo(server: string): Promise<InfoResponse | null> {
  return loadShared(infoKey(server), (etag) => fetchInfo(server, etag), SHORT_MAX_AGE_MS);
}

export function peekVersions(): VersionsResponse | null {
  return peekShared<VersionsResponse>(VERSIONS_KEY);
}

/** One shared request; a failure reads as "unknown" (null). */
export function loadVersions(): Promise<VersionsResponse | null> {
  return loadShared(VERSIONS_KEY, (etag) => fetchVersions(etag), VERSIONS_MAX_AGE_MS).catch(
    () => null,
  );
}

export function peekAreasTree(server: string): TreeResponse | null {
  return peekShared<TreeResponse>(areasKey(server));
}

/** The root with its direct children, for the sidebar's area list. */
export function loadAreasTree(server: string): Promise<TreeResponse | null> {
  return loadShared(
    areasKey(server),
    (etag) =>
      fetchTree(
        server,
        { root: ROOT_ID, depth: 1, show: { done: false, dropped: false } },
        etag,
        undefined,
        true,
      ),
    SHORT_MAX_AGE_MS,
  );
}
