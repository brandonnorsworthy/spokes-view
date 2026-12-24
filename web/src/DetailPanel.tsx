import { memo, useMemo, useRef, type MouseEvent, type ReactElement, type ReactNode } from "react";
import {
  dueState,
  formatDate,
  formatInstant,
  markers,
  refinementOf,
  spokeId,
  STATUS_LABEL,
  typeOf,
} from "./format";
import type { DocSummary, NodeLink, NodeResponse, ViewNode } from "./types";
import { docViewUrl, orderedDocs, summaryLine } from "./docs";
import { Crumbs } from "./Crumbs";
import { Icon } from "./Icon";
import { blockedText, NodeLinks } from "./NodeLinks";
import { useIsPhone } from "./Shell";
import { useSheetSnap, type SheetGrip } from "./useSheetSnap";
import { RefinementChip, TypeChip } from "./TypeRefinementChips";
import { ViewLinks } from "./ViewLinks";

/** Event details carry UTC instants (e.g. a lease end); show them in the server's zone. */
export function localizeTimes(text: string, timeZone: string): string {
  return text.replace(/\b\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?Z\b/g, (m) =>
    formatInstant(m, timeZone),
  );
}

/**
 * One link per page the node carries. A click opens that page's view in the same tab (and puts
 * the node in focus, as every view link does); Cmd/middle-click opens a new one.
 */
function Documents({
  server,
  node,
  docs,
  timeZone,
}: {
  server: string;
  node: number;
  docs: DocSummary[] | undefined;
  timeZone: string;
}): ReactElement | null {
  const list = orderedDocs(docs);
  if (list.length === 0) return null;
  return (
    <div className="dp-docs">
      {list.map((d) => (
        <a key={d.kind} className="doc-btn" href={docViewUrl(server, node, d.kind)}>
          <span className="doc-btn-label">View {d.kind}</span>
          <span className="doc-btn-line">{summaryLine(d, timeZone)}</span>
        </a>
      ))}
    </div>
  );
}

export interface DetailState {
  id: number;
  data: NodeResponse | null;
  etag: string | null;
  error: string | null;
  loading: boolean;
}

interface DetailsProps {
  detail: DetailState;
  /** The node as the tree knows it, shown until the detail arrives. */
  fromTree?: ViewNode | undefined;
  /** The children the page knows, for the progress bar, next step and children list. */
  children?: ViewNode[];
  /** Colour slot (1..6) of the area the node sits under; area nodes draw it as their dot. */
  areaSlot?: number | null;
  timeZone: string;
  today: string;
  /** The server shown, for the links to a node's backlog and kanban pages. */
  server?: string;
  onClose: () => void;
  onSelect: (id: number) => void;
  /** Opens a linked node, which may lie outside the page's branch; `onSelect` when absent. */
  onOpenLink?: (link: NodeLink) => void;
  /** Set on the tree: shows the node and everything it links to. */
  onShowLinks?: () => void;
  /** Set: a primary "Focus branch" button. Otherwise `treeHref` gives "Show in tree". */
  onFocus?: (id: number) => void;
  treeHref?: string;
  expanded?: boolean;
  /** Set: an Expand/Collapse button on a node with children. */
  onToggle?: (id: number) => void;
  /** Set: a "..." button beside close that opens the node's actions at this point (its centre). */
  onActions?: (n: ViewNode, x: number, y: number) => void;
  /** Phone sheet: drag handlers for the header, so it drags like the handle. */
  grip?: SheetGrip;
}

const MAX_CHILDREN = 12;

function Row({ label, children }: { label: string; children: ReactNode }): ReactElement {
  return (
    <>
      <dt>{label}</dt>
      <dd>{children}</dd>
    </>
  );
}

export interface BranchProgress {
  done: number;
  active: number;
  total: number;
}

/**
 * Done / in progress / total for a node: its own `progress` when the server gives one,
 * else counted from the known children plus the closed children the tree leaves out.
 */
/** How a child is drawn in the Children list: a filled or outlined area pill, or a dot. */
export interface ChildPill {
  slot: number;
  /** A nested area: outlined in the colour, as on the tree; else filled like a top-level area. */
  outlined: boolean;
}

/**
 * The pill an area child gets in the Children list, matching the tree. Under an area
 * (`areaSlot` set) every area child is nested, so it is outlined in that area's colour.
 * Under the hub (no area) area children are top-level areas: filled, in their own slot by
 * their place among the area children, as the tree assigns them. Null for a task.
 */
export function childPill(
  kid: ViewNode,
  kids: readonly ViewNode[],
  areaSlot: number | null,
): ChildPill | null {
  if (kid.kind !== "area") return null;
  if (areaSlot !== null) return { slot: areaSlot, outlined: true };
  const index = kids.filter((k) => k.kind === "area").findIndex((k) => k.id === kid.id);
  return { slot: (Math.max(index, 0) % 6) + 1, outlined: false };
}

export function branchProgress(n: ViewNode, kids: ViewNode[]): BranchProgress | null {
  const active = kids.filter((k) => k.status === "in_progress").length;
  if (n.progress) {
    const { done, total } = n.progress;
    return { done, active: Math.min(active, Math.max(total - done, 0)), total };
  }
  if (n.child_count + n.closed_child_count === 0 && kids.length === 0) return null;
  const closedShown = kids.filter((k) => k.status === "done" || k.status === "dropped").length;
  const closed = Math.max(n.closed_child_count, closedShown);
  const doneShown = kids.filter((k) => k.status === "done").length;
  const total = Math.max(kids.length - closedShown, n.child_count) + closed;
  const done = doneShown + (closed - closedShown);
  return { done, active: Math.min(active, total - done), total };
}

function ProgressBar({ p }: { p: BranchProgress }): ReactElement {
  const pct = (v: number) => `${(v / p.total) * 100}%`;
  return (
    <div className="dp-progress">
      <div
        className="dp-bar"
        role="progressbar"
        aria-label="Progress"
        aria-valuemin={0}
        aria-valuemax={p.total}
        aria-valuenow={p.done}
      >
        <span className="dp-bar-done" style={{ width: pct(p.done) }} />
        <span className="dp-bar-active" style={{ width: pct(p.active) }} />
      </div>
      <span className="dp-progress-label mono">
        {p.done} of {p.total} done
      </span>
    </div>
  );
}

/**
 * The side panel beside the graph; a bottom sheet on a phone (see panel.css). On a phone
 * it rests at half or full height, dragged by its handle and header.
 */
export function DetailPanel(props: DetailsProps): ReactElement {
  const phone = useIsPhone();
  const { attach, snap, grip, toggle } = useSheetSnap(phone, props.onClose);
  const onHandleClick = (e: MouseEvent<HTMLButtonElement>): void => {
    // A pointer tap is handled by the grip; a click with no pointer is the keyboard.
    if (e.detail === 0) toggle();
  };
  return (
    <aside
      ref={attach}
      className="panel details detail-panel"
      aria-label="Details"
      data-snap={phone ? snap : undefined}
    >
      {phone && (
        <button
          type="button"
          className="sheet-handle"
          aria-label="Resize details"
          aria-expanded={snap === "full"}
          onClick={onHandleClick}
          {...grip}
        >
          <span className="sheet-handle-bar" aria-hidden="true" />
        </button>
      )}
      <NodeDetails {...props} grip={phone ? grip : undefined} />
    </aside>
  );
}

const NO_KIDS: ViewNode[] = [];

/** The children list; memoized so a page state change elsewhere does not redraw it. */
const ChildList = memo(function ChildList({
  shown,
  kids,
  slot,
  onSelect,
}: {
  shown: ViewNode[];
  kids: ViewNode[];
  slot: number | null;
  onSelect: (id: number) => void;
}): ReactElement {
  return (
    <ul className="dp-children">
      {shown.map((k) => {
        const pill = childPill(k, kids, slot);
        return (
          <li key={k.id}>
            <button type="button" onClick={() => onSelect(k.id)}>
              {pill ? (
                <span className="dp-child-title">
                  <span
                    className={pill.outlined ? "dp-child-pill outlined" : "dp-child-pill"}
                    style={{ ["--pill" as string]: `var(--area-${pill.slot})` }}
                  >
                    {k.title}
                  </span>
                </span>
              ) : (
                <>
                  <span className={`status-dot s-${k.status}`} aria-hidden="true" />
                  <span className="dp-child-title">{k.title}</span>
                </>
              )}
              <span className={`status-text s-${k.status}`}>{STATUS_LABEL[k.status]}</span>
            </button>
          </li>
        );
      })}
    </ul>
  );
});

/** Path, fields, children, notes and events of one node: the body of the panel. */
export function NodeDetails(props: DetailsProps): ReactElement {
  const { detail, fromTree, timeZone, today, onClose, onSelect } = props;
  const { server, onFocus, treeHref, expanded = false, onToggle, areaSlot = null, grip } = props;
  const kids = props.children ?? NO_KIDS;
  const shown = useMemo(() => kids.slice(0, MAX_CHILDREN), [kids]);
  const headRef = useRef<HTMLDivElement>(null);
  const n: ViewNode | undefined = detail.data?.node ?? fromTree;
  const notes = detail.data?.node.notes ?? null;
  const source = detail.data?.node.source?.trim() ? detail.data.node.source : null;
  const path = detail.data?.path ?? [];
  const tz = detail.data?.time_zone ?? timeZone;
  const day = detail.data?.today ?? today;
  const at = (iso: string) => formatInstant(iso, tz);
  const due = n ? dueState(n, day) : null;
  const type = n ? typeOf(n) : null;
  const refinement = n ? refinementOf(n) : null;
  const progress = n ? branchProgress(n, kids) : null;
  // Links have their own lists above, so their markers are not repeated as chips.
  const chips = n ? markers(n, day).filter((m) => m.key !== "linked" && m.key !== "blocked") : [];
  const nextKid = kids.find((k) => k.is_next);
  const more = n ? Math.max(kids.length, n.child_count) - shown.length : 0;
  const slot = areaSlot !== null ? Math.min(Math.max(areaSlot, 1), 6) : null;
  const dotStyle =
    n?.kind === "area" && slot !== null ? { color: `var(--area-${slot})` } : undefined;

  const standardActions = (m: ViewNode): ReactElement | null => {
    const lead = onFocus ? (
      <button type="button" className="btn primary" onClick={() => onFocus(m.id)}>
        Focus branch
      </button>
    ) : treeHref ? (
      <a className="btn" href={treeHref}>
        Show in tree
      </a>
    ) : undefined;
    const toggle =
      onToggle && m.child_count > 0 ? (
        <button type="button" className="btn toggle" onClick={() => onToggle(m.id)}>
          {expanded ? "Collapse branch" : `Expand (${m.descendant_count} beneath)`}
        </button>
      ) : undefined;
    if (server) {
      return (
        <ViewLinks server={server} node={m} lead={lead}>
          {toggle}
        </ViewLinks>
      );
    }
    return lead || toggle ? (
      <p className="actions">
        {lead}
        {toggle}
      </p>
    ) : null;
  };

  return (
    <>
      <div className="panel-head" ref={headRef} {...grip}>
        <Crumbs
          path={path}
          current={n ? { id: n.id, title: n.title } : null}
          wrap
          onOpen={(id) =>
            // The node itself: already open, so bring the top of the panel into view.
            n && id === n.id
              ? headRef.current?.scrollIntoView({ block: "start", behavior: "smooth" })
              : onSelect(id)
          }
        />
        {n && props.onActions && (
          <button
            type="button"
            className="close more"
            aria-label="Actions"
            aria-haspopup="menu"
            onClick={(e) => {
              const r = e.currentTarget.getBoundingClientRect();
              props.onActions?.(n, r.left + r.width / 2, r.bottom);
            }}
          >
            <Icon name="more" size="1.25rem" />
          </button>
        )}
        <button type="button" className="close" onClick={onClose} aria-label="Close details">
          ×
        </button>
      </div>
      {!n ? (
        <p className="muted">{detail.error ?? "Loading…"}</p>
      ) : (
        <>
          <h2>
            <span className={`status-dot s-${n.status}`} style={dotStyle} aria-hidden="true" />
            {n.title}
          </h2>
          <p className="ids">
            <span className="mono">{spokeId(n.id)}</span>
            <span className={`chip status-chip s-${n.status}`}>{STATUS_LABEL[n.status]}</span>
            {type !== null && <TypeChip type={type} />}
            {refinement !== null && <RefinementChip refinement={refinement} />}
            {n.effective_priority !== null && (
              <span
                className={`chip prio-chip p${n.effective_priority}`}
                title={n.priority === null ? "Priority inherited" : "Priority"}
              >
                P{n.effective_priority}
              </span>
            )}
          </p>
          {progress && progress.total > 0 && <ProgressBar p={progress} />}
          {nextKid ? (
            <button type="button" className="dp-next" onClick={() => onSelect(nextKid.id)}>
              <span className="dp-next-label">Next step</span>
              <span className="dp-next-title">{nextKid.title}</span>
              <span className="mono dp-next-id">{spokeId(nextKid.id)}</span>
            </button>
          ) : (
            n.is_next && (
              <div className="dp-next here">
                <span className="dp-next-label">Next step</span>
                <span className="dp-next-title">This is the next step</span>
              </div>
            )
          )}
          {standardActions(n)}
          {server && (
            <Documents server={server} node={n.id} docs={detail.data?.documents} timeZone={tz} />
          )}
          {detail.error && <p className="warn">{detail.error}</p>}
          {n.waiting_on !== null && (
            <div className="callout question">
              <strong>Waiting on you:</strong> {n.waiting_on}
            </div>
          )}
          {n.blocked && detail.data && (
            <div className="callout alert">
              <strong>Blocked:</strong> {blockedText(detail.data.links)}
            </div>
          )}
          {n.stalled && (
            <div className="callout alert">
              Stalled: the claim by {n.claimed_by ?? "an agent"} expired
              {n.claim_expires ? ` ${at(n.claim_expires)}` : ""}.
            </div>
          )}
          <NodeLinks
            links={detail.data?.links}
            onShow={props.onShowLinks}
            onOpen={(l) => (props.onOpenLink ? props.onOpenLink(l) : onSelect(l.id))}
          />
          <dl className="fields">
            <Row label="Kind">
              {n.kind}
              {n.ordered ? ", ordered steps" : ""}
            </Row>
            {n.focus !== null && <Row label="Focus">#{n.focus} on the focus list</Row>}
            {n.is_step && !n.is_next && <Row label="Step">a step of an ordered parent</Row>}
            {n.due && (
              <Row label="Due">
                <span className="mono">{formatDate(n.due)}</span>
                {due === "overdue" && <span className="tag alert">overdue</span>}
                {due === "today" && <span className="tag due">today</span>}
              </Row>
            )}
            {n.defer_until && (
              <Row label="Deferred until">
                <span className="mono">{formatDate(n.defer_until)}</span>
                {!n.deferred && <span className="muted"> (no longer deferred)</span>}
              </Row>
            )}
            {n.claimed_by && (
              <Row label="Claimed by">
                {n.claimed_by}
                {n.claim_expires ? `, lease until ${at(n.claim_expires)}` : ""}
              </Row>
            )}
            {n.answered && <Row label="Answered">yes; ready for an agent to claim</Row>}
            {n.repeat && <Row label="Repeats">{n.repeat}</Row>}
            <Row label="Beneath">
              <span className="mono">{n.child_count}</span> direct,{" "}
              <span className="mono">{n.descendant_count}</span> in all
              {n.closed_child_count > 0 ? (
                <>
                  , <span className="mono">{n.closed_child_count}</span> closed children
                </>
              ) : (
                ""
              )}
            </Row>
            {n.unplanned && <Row label="Unplanned">no children and no notes yet</Row>}
            <Row label="Created">
              <span className="mono">{at(n.created_at)}</span>
            </Row>
            <Row label="Updated">
              <span className="mono">{at(n.updated_at)}</span>
            </Row>
            <Row label="Touched">
              <span className="mono">{at(n.touched_at)}</span>
            </Row>
          </dl>
          {chips.length > 0 && (
            <p className="marker-list">
              {chips.map((m) => (
                <span key={m.key} className={`chip ${m.cls}`}>
                  {m.glyph} {m.title}
                </span>
              ))}
            </p>
          )}
          {shown.length > 0 && (
            <>
              <h3>Children</h3>
              <ChildList shown={shown} kids={kids} slot={slot} onSelect={onSelect} />
              {more > 0 && <p className="muted small">+{more} more</p>}
            </>
          )}
          {source && (
            <section className="dp-source" aria-label="Source">
              <h3>Source</h3>
              <p className="muted small">The user&rsquo;s own words, as recorded.</p>
              <pre className="source">{source}</pre>
            </section>
          )}
          <h3>Notes</h3>
          {detail.loading && !detail.data ? (
            <p className="muted">Loading…</p>
          ) : notes ? (
            <pre className="notes">{notes}</pre>
          ) : (
            <p className="muted">No notes.</p>
          )}
          <h3>Recent events</h3>
          {detail.data && detail.data.events.length > 0 ? (
            <ol className="events">
              {detail.data.events.map((e) => (
                <li key={e.id}>
                  <time dateTime={e.at}>{at(e.at)}</time> <span className="ev-type">{e.type}</span>
                  {e.agent ? <span className="muted"> by {e.agent}</span> : null}
                  {e.detail ? <div className="ev-detail">{localizeTimes(e.detail, tz)}</div> : null}
                </li>
              ))}
            </ol>
          ) : (
            <p className="muted">{detail.data ? "No events." : "…"}</p>
          )}
          <p className="muted small">Times in {tz}.</p>
        </>
      )}
    </>
  );
}
