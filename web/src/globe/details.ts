// What a node shows besides its body. Pure.
import { isAlert } from "../format";
import type { ViewNode } from "../types";

/** What the 2D map draws round a node. */
export interface Detail {
  /** 1 (urgent) to 4, or null. */
  priority: number | null;
  /** Its own priority, not one from above it. */
  own: boolean;
  next: boolean;
  /** Folded up, with more beneath. */
  closed: boolean;
  busy: boolean;
  /** Needs the user. */
  alert: boolean;
}

/** A node's marks, or null for one without any. */
export function detailOf(
  n: ViewNode,
  { closed, busy, core, today }: { closed: boolean; busy: boolean; core: boolean; today: string },
): Detail | null {
  const d: Detail = {
    priority: core ? null : n.effective_priority,
    own: n.priority !== null,
    next: n.is_next,
    closed,
    busy,
    alert: isAlert(n, today),
  };
  return d.priority !== null || d.next || d.closed || d.busy || d.alert ? d : null;
}
