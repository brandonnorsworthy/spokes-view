import type { Fetched } from "./api";

/**
 * One shared copy of a small, slow-changing API answer per page: concurrent callers share one
 * request, a repeat within `maxAgeMs` costs none, and later ones revalidate with the ETag (a 304
 * costs no body). The last answer is kept in sessionStorage, so a fresh page load renders from it
 * at once and then revalidates in the background.
 */

interface Entry<T> {
  data: T;
  etag: string | null;
  /** When it was last confirmed fresh; 0 for one restored from sessionStorage. */
  at: number;
}

const PREFIX = "sv:cache:";
const memory = new Map<string, Entry<unknown>>();
const inflight = new Map<string, Promise<unknown>>();

function restore<T>(key: string): Entry<T> | null {
  try {
    const raw = window.sessionStorage.getItem(PREFIX + key);
    if (!raw) return null;
    const v = JSON.parse(raw) as { data?: unknown; etag?: unknown };
    if (v.data === undefined || v.data === null) return null;
    return {
      data: v.data as T,
      etag: typeof v.etag === "string" ? v.etag : null,
      at: 0,
    };
  } catch {
    return null;
  }
}

function persist<T>(key: string, e: Entry<T>): void {
  try {
    window.sessionStorage.setItem(PREFIX + key, JSON.stringify({ data: e.data, etag: e.etag }));
  } catch {
    // Storage full or off: the memory copy still works.
  }
}

function entry<T>(key: string): Entry<T> | null {
  const mem = memory.get(key) as Entry<T> | undefined;
  if (mem) return mem;
  const stored = restore<T>(key);
  if (stored) memory.set(key, stored);
  return stored;
}

/** The last known answer (this page's or the previous page load's), or null. */
// eslint-disable-next-line @typescript-eslint/no-unnecessary-type-parameters -- T names the stored shape for the caller
export function peekShared<T>(key: string): T | null {
  return entry<T>(key)?.data ?? null;
}

/**
 * The answer for `key`. `fetcher` gets the stored ETag and may answer 304 (data null). A fetch
 * error rejects; the caller decides what to show. `maxAgeMs` is how long a confirmed answer is
 * reused without asking again.
 */
export function loadShared<T>(
  key: string,
  fetcher: (etag: string | null) => Promise<Fetched<T> | null>,
  maxAgeMs: number,
): Promise<T | null> {
  const have = entry<T>(key);
  if (have && Date.now() - have.at < maxAgeMs) return Promise.resolve(have.data);
  const running = inflight.get(key) as Promise<T | null> | undefined;
  if (running) return running;
  const p = fetcher(have?.etag ?? null)
    .then((r) => {
      if (!r) return null;
      if (r.data === null) {
        // 304: what we hold is still current.
        if (!have) return null;
        const kept = { ...have, at: Date.now() };
        memory.set(key, kept);
        return kept.data;
      }
      const fresh: Entry<T> = { data: r.data, etag: r.etag, at: Date.now() };
      memory.set(key, fresh);
      persist(key, fresh);
      return fresh.data;
    })
    .finally(() => {
      inflight.delete(key);
    });
  inflight.set(key, p);
  return p;
}

/** For tests: forget everything held in memory. */
export function resetSharedCache(): void {
  memory.clear();
  inflight.clear();
}
