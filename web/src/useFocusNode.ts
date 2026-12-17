import { useEffect, useState } from "react";
import { fetchNode } from "./api";

/** What a page without the focused node in its data needs to know of it. */
export interface FocusNode {
  id: number;
  title: string;
  has_roadmap: boolean;
  has_takeaway: boolean;
}

const NO_SHOW = { done: true, dropped: true } as const;

/**
 * The focused node's title and whether it has a roadmap or takeaway page, fetched again whenever
 * `tick` changes (each poll of the page), for pages (Tracked) that do not hold the node. Null
 * until known, with no focus, or when the node cannot be read.
 */
export function useFocusNode(
  server: string | null,
  id: number | null,
  tick: number | null,
): FocusNode | null {
  const [got, setGot] = useState<FocusNode | null>(null);
  useEffect(() => {
    if (!server || id === null) return;
    const ctl = new AbortController();
    fetchNode(server, id, NO_SHOW, null, ctl.signal)
      .then((r) => {
        if (!r.data) return;
        const n = r.data.node;
        const docs = r.data.documents;
        setGot({
          id,
          title: n.title,
          has_roadmap: docs?.some((d) => d.kind === "roadmap") ?? n.has_roadmap === true,
          has_takeaway: docs?.some((d) => d.kind === "takeaway") ?? n.has_takeaway === true,
        });
      })
      .catch(() => undefined);
    return () => ctl.abort();
  }, [server, id, tick]);
  return got && got.id === id ? got : null;
}
