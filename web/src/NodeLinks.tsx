import type { ReactElement } from "react";
import { spokeId, STATUS_LABEL } from "./format";
import type { NodeLink, Status } from "./types";

const GROUPS: ReadonlyArray<{ direction: NodeLink["direction"]; label: string }> = [
  { direction: "blocked_by", label: "Blocked by" },
  { direction: "blocks", label: "Blocks" },
  { direction: "related", label: "Related" },
];

export function isClosed(status: Status): boolean {
  return status === "done" || status === "dropped";
}

export interface LinkGroup {
  direction: NodeLink["direction"];
  label: string;
  links: NodeLink[];
}

/** A node's links by direction, what blocks it first; empty groups are left out. */
export function linkGroups(links: readonly NodeLink[] | undefined): LinkGroup[] {
  return GROUPS.map((g) => ({
    ...g,
    links: (links ?? []).filter((l) => l.direction === g.direction),
  })).filter((g) => g.links.length > 0);
}

/** Why a blocked node is blocked: by its own unfinished blockers, or through a parent. */
export function blockedText(links: readonly NodeLink[] | undefined): string {
  const open = (links ?? []).filter((l) => l.direction === "blocked_by" && !isClosed(l.status));
  if (open.length === 0) return "something above it is waiting on unfinished work.";
  if (open.length === 1) return `waiting on ${spokeId(open[0]?.id ?? 0)}.`;
  return `waiting on ${String(open.length)} unfinished items.`;
}

/** The details panel's links: one list per direction, each row opening the node it names. */
export function NodeLinks({
  links,
  onOpen,
  onShow,
}: {
  links: readonly NodeLink[] | undefined;
  onOpen: (link: NodeLink) => void;
  /** Set on the tree: zooms it out to show the node and everything it links to. */
  onShow?: (() => void) | undefined;
}): ReactElement | null {
  const groups = linkGroups(links);
  if (groups.length === 0) return null;
  return (
    <section className="dp-links" aria-label="Links">
      {onShow && (
        <button type="button" className="btn" onClick={onShow}>
          See {links?.length === 1 ? "link" : `all ${String(links?.length ?? 0)} links`} on the tree
        </button>
      )}
      {groups.map((g) => (
        <div key={g.direction}>
          <h3>{g.label}</h3>
          <ul className="dp-children">
            {g.links.map((l) => (
              <li key={l.id}>
                <button type="button" title={l.title} data-link-id={l.id} onClick={() => onOpen(l)}>
                  <span className={`status-dot s-${l.status}`} aria-hidden="true" />
                  <span className="dp-link-main">
                    <span className="dp-link-title">{l.title}</span>
                    <span className="dp-link-id mono">{spokeId(l.id)}</span>
                  </span>
                  <span className={`status-text s-${l.status}`}>{STATUS_LABEL[l.status]}</span>
                </button>
              </li>
            ))}
          </ul>
        </div>
      ))}
    </section>
  );
}
