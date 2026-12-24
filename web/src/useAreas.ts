import { useEffect, useState } from "react";
import { slotAt } from "./areas";
import { loadAreasTree, peekAreasTree } from "./startupData";
import { ROOT_ID } from "./treeStore";
import type { TreeResponse } from "./types";

export interface AreaEntry {
  id: number;
  title: string;
  slot: number;
  count: number;
}

function toAreas(r: TreeResponse): AreaEntry[] {
  return r.nodes
    .filter((n) => n.parent === ROOT_ID && n.kind === "area")
    .map((n, i) => ({ id: n.id, title: n.title, slot: slotAt(i), count: n.descendant_count }));
}

/** The root's areas with their colour slot and size; empty until loaded or on failure. */
export function useAreas(server: string | null): AreaEntry[] {
  const [areas, setAreas] = useState<{ server: string; list: AreaEntry[] } | null>(() => {
    const cached = server ? peekAreasTree(server) : null;
    return server && cached ? { server, list: toAreas(cached) } : null;
  });

  useEffect(() => {
    if (!server) return;
    let live = true;
    // Shared and ETag-revalidated; the cached copy already rendered.
    loadAreasTree(server)
      .then((r) => {
        if (live && r) setAreas({ server, list: toAreas(r) });
      })
      .catch(() => {
        // The area list is decoration; leave it as it is.
      });
    return () => {
      live = false;
    };
  }, [server]);

  return server && areas?.server === server ? areas.list : EMPTY;
}

const EMPTY: AreaEntry[] = [];
