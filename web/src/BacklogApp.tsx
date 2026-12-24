import {
  memo,
  useCallback,
  useEffect,
  useMemo,
  useState,
  type CSSProperties,
  type ReactElement,
  type ReactNode,
} from "react";
import {
  backlogUrl,
  buildOutline,
  collapseBelow,
  expandBelow,
  isFiltering,
  NO_FILTER,
  visibleRows,
  type Row,
  type RowFilter,
} from "./backlog";
import { branchProgress, DetailPanel } from "./DetailPanel";
import {
  dueText,
  isEpic,
  markers,
  NODE_TYPES,
  spokeId,
  REFINEMENT_LABEL,
  REFINEMENTS,
  STATUS_LABEL,
  TYPE_LABEL,
  clock,
} from "./format";
import { DocIndicators } from "./DocIndicators";
import { FindBox } from "./FindBox";
import type { MenuVia } from "./Graph";
import { nextOnlyKeep } from "./nextOnly";
import { revealNode } from "./reveal";
import { linkActions, NodeActions, useNodeMenu } from "./NodeActions";
import { Crumbs } from "./Crumbs";
import { navigate } from "./router";
import { Shell, useIsPhone } from "./Shell";
import { activeSelectCount } from "./phoneHeader";
import type { SidebarArea } from "./Sidebar";
import { ROOT_ID } from "./treeStore";
import type { NodeLink, SearchHit, Shown, ViewNode } from "./types";
import { togglesForHit } from "./searchQuery";
import { filterFrom, NODE_PARAM, replaceQuery, treeUrl, withFilter } from "./urlState";
import { TypeRefinementChips } from "./TypeRefinementChips";
import { useAreas } from "./useAreas";
import { useSubtree } from "./useSubtree";
import { useWindowedList } from "./windowed";
import { focusLinks } from "./viewFocus";

interface Props {
  server: string | null;
  rootId: number;
}

const RING_RADIUS = 6;
const RING_LENGTH = 2 * Math.PI * RING_RADIUS;

/** Every node beneath `rootId` as an indented list, with collapsible branches and a filter. */
export function BacklogApp({ server, rootId }: Props): ReactElement {
  const {
    shown,
    toggleDone,
    toggleDropped,
    nextOnly,
    toggleNextOnly,
    data,
    error,
    refreshError,
    refreshing,
    checkedAt,
    refresh,
    detail,
    openDetail,
    closeDetail,
  } = useSubtree(server, rootId);
  const areas = useAreas(server);
  const phone = useIsPhone();
  const [collapsed, setCollapsed] = useState<ReadonlySet<number>>(new Set());
  const [filter, setFilter] = useState<RowFilter>(() => filterFrom(window.location.search));
  useEffect(() => {
    replaceQuery((p) => withFilter(p, filter));
  }, [filter]);
  /** A row's actions, from a long-press or right-click, and where they open. */
  const [menu, setMenu] = useState<{ id: number; x: number; y: number; via: MenuVia } | null>(null);
  const closeMenu = useCallback(() => setMenu(null), []);
  const openMenu = useCallback(
    (id: number, x: number, y: number, via: MenuVia) => setMenu({ id, x, y, via }),
    [],
  );

  const outline = useMemo(() => (data ? buildOutline(data) : []), [data]);
  const keep = useMemo(
    () => (data && nextOnly ? nextOnlyKeep(data.nodes, rootId) : null),
    [data, nextOnly, rootId],
  );
  const rows = useMemo(
    () => visibleRows(outline, collapsed, filter).filter((r) => !keep || keep.has(r.node.id)),
    [outline, collapsed, filter, keep],
  );
  const total = keep ? outline.filter((r) => keep.has(r.node.id)).length : outline.length;
  const nodesById = useMemo(() => new Map(data?.nodes.map((n) => [n.id, n])), [data]);
  const childrenOf = useMemo(() => {
    const m = new Map<number, ViewNode[]>();
    for (const n of data?.nodes ?? []) {
      if (n.parent === null || n.id === rootId) continue;
      const list = m.get(n.parent);
      if (list) list.push(n);
      else m.set(n.parent, [n]);
    }
    return m;
  }, [data, rootId]);
  const rootNode = nodesById.get(rootId);
  const menuNode = menu ? nodesById.get(menu.id) : undefined;
  const today = data?.today ?? "";
  const filtering = isFiltering(filter);

  const rowKeys = useMemo(() => rows.map((r) => r.node.id), [rows]);
  const { enabled, items, bindList, bindRow, onFocus, onBlur, scrollToKey } = useWindowedList({
    keys: rowKeys,
    estimate: ROW_ESTIMATE,
    overscanPx: OVERSCAN_PX,
    pinnedKey: detail?.id,
    keyOfElement: nodeKeyOf,
  });

  const toggle = useCallback((id: number) => {
    setCollapsed((c) => {
      const next = new Set(c);
      if (!next.delete(id)) next.add(id);
      return next;
    });
  }, []);
  const menuItems = useMemo(() => {
    if (!menuNode || !server) return [];
    const row = outline.find((r) => r.node.id === menuNode.id);
    return [
      ...linkActions(server, menuNode),
      ...(row?.hasRows
        ? [
            {
              label: "Expand all below",
              hint: "Open every level under it",
              icon: "expand" as const,
              onPick: () => setCollapsed((c) => expandBelow(outline, c, menuNode.id)),
            },
            {
              label: "Collapse all below",
              hint: "Fold it and every level under it",
              icon: "collapse" as const,
              onPick: () => setCollapsed((c) => collapseBelow(outline, c, menuNode.id)),
            },
          ]
        : []),
    ];
  }, [menuNode, server, outline]);
  const collapseAll = useCallback(
    () => setCollapsed(new Set(outline.filter((r) => r.hasRows).map((r) => r.node.id))),
    [outline],
  );

  useEffect(() => {
    const title = rootNode ? `${rootNode.title} · Backlog` : "Backlog";
    document.title = `${title} · Spokes View`;
  }, [rootNode]);

  // One node is in focus across the views: this list's root (the whole tree when it is the root).
  const links = focusLinks(server, rootId, rootNode, shown, nextOnly);
  const treeLink = links.tree;
  // A node not in this list opens on the tree, which loads the branches down to it.
  const showOnTree = useCallback(
    (id: number, show: Shown) => {
      const href = server ? `${treeUrl(server, show, nextOnly)}&${NODE_PARAM}=${String(id)}` : "/";
      navigate(href);
    },
    [server, nextOnly],
  );
  const jump = useCallback(
    (id: number) => {
      const row = outline.find((r) => r.node.id === id);
      if (!row) {
        showOnTree(id, shown);
        return;
      }
      // Unfold the branches down to the row so it is drawn, then scroll to it and glow.
      setCollapsed((c) => new Set([...c].filter((x) => !row.ancestors.includes(x))));
      revealNode(id, scrollToKey);
      openDetail(id);
    },
    [outline, shown, openDetail, showOnTree, scrollToKey],
  );
  // A linked node outside the list opens its details here instead of leaving the page.
  const openLink = (link: NodeLink): void => {
    if (outline.some((r) => r.node.id === link.id)) jump(link.id);
    else openDetail(link.id);
  };
  // A search hit outside the list goes to the tree with the Show switches it needs.
  const pickHit = useCallback(
    (hit: SearchHit) => {
      if (outline.some((r) => r.node.id === hit.id)) jump(hit.id);
      else showOnTree(hit.id, togglesForHit(hit, shown) ?? shown);
    },
    [outline, shown, jump, showOnTree],
  );

  const sidebarAreas: SidebarArea[] = areas.map((a) => ({
    ...a,
    href: server ? backlogUrl(server, a.id, shown, filter, nextOnly) : undefined,
    active: a.id === rootId,
  }));

  /** The colour slot of the area the selected node sits under. */
  const areaSlot = useMemo(() => {
    if (!detail || !data) return null;
    const slotOf = new Map(areas.map((a) => [a.id, a.slot]));
    let cur: ViewNode | undefined = nodesById.get(detail.id);
    while (cur) {
      if (cur.parent === ROOT_ID || cur.id === ROOT_ID) return slotOf.get(cur.id) ?? null;
      const up: ViewNode | undefined = cur.parent === null ? undefined : nodesById.get(cur.parent);
      if (!up) break;
      cur = up;
    }
    const top = data.path.find((c) => slotOf.has(c.id));
    return top ? (slotOf.get(top.id) ?? null) : null;
  }, [detail, data, areas, nodesById]);

  let body: ReactElement;
  if (!server) {
    body = <Message title="No server named">Open the backlog from the graph view.</Message>;
  } else if (error) {
    body = (
      <Message title={`Cannot show ${spokeId(rootId)} on ${server}`} error>
        {error.message}
      </Message>
    );
  } else if (!data) {
    body = <Message title="Loading…" />;
  } else if (outline.length === 0) {
    body = (
      <Message title="Nothing beneath this node">
        {!(shown.done && shown.dropped) && rootNode && rootNode.closed_child_count > 0
          ? 'Its children are all done or dropped; turn on "Show done" or "Show dropped" to see them.'
          : "It has no children yet."}
      </Message>
    );
  } else if (rows.length === 0) {
    body = (
      <Message title="No matches">
        Nothing here matches the current filters.
        <button type="button" className="btn" onClick={() => setFilter(NO_FILTER)}>
          Clear filter
        </button>
      </Message>
    );
  } else {
    body = (
      <ol
        className="backlog"
        aria-label="Backlog"
        ref={bindList}
        onFocus={enabled ? onFocus : undefined}
        onBlur={enabled ? onBlur : undefined}
      >
        {items.map((it) => {
          if (it.kind === "spacer") {
            return (
              <li
                key={it.key}
                className="backlog-spacer"
                aria-hidden="true"
                style={{ height: it.height }}
              />
            );
          }
          const r = rows[it.index];
          if (!r) return null;
          return (
            <li key={r.node.id} ref={bindRow(r.node.id)}>
              <BacklogRow
                server={server}
                row={r}
                today={today}
                open={filtering || !collapsed.has(r.node.id)}
                canToggle={r.hasRows && !filtering}
                selected={detail?.id === r.node.id}
                kids={childrenOf.get(r.node.id) ?? NO_KIDS}
                onToggle={toggle}
                onOpen={openDetail}
                onMenu={openMenu}
              />
            </li>
          );
        })}
      </ol>
    );
  }

  const selectFields = (
    <>
      <label className="filter">
        <span className="sr-only">Type</span>
        <select
          value={filter.type}
          onChange={(e) => setFilter((f) => ({ ...f, type: e.target.value as RowFilter["type"] }))}
        >
          <option value="any">Any type</option>
          {NODE_TYPES.map((t) => (
            <option key={t} value={t}>
              {TYPE_LABEL[t]}
            </option>
          ))}
          <option value="none">No type</option>
        </select>
      </label>
      <label className="filter">
        <span className="sr-only">Refinement</span>
        <select
          value={filter.refinement}
          onChange={(e) =>
            setFilter((f) => ({
              ...f,
              refinement: e.target.value as RowFilter["refinement"],
            }))
          }
        >
          <option value="any">Any refinement</option>
          {REFINEMENTS.map((r) => (
            <option key={r} value={r}>
              {REFINEMENT_LABEL[r]}
            </option>
          ))}
          <option value="none">No refinement</option>
        </select>
      </label>
    </>
  );
  const foldButtons = (
    <>
      <button
        type="button"
        className="btn"
        onClick={() => setCollapsed(new Set())}
        disabled={collapsed.size === 0 || filtering}
      >
        Expand all
      </button>
      <button type="button" className="btn" onClick={collapseAll} disabled={filtering || !data}>
        Collapse all
      </button>
    </>
  );
  const crumbs = data?.path ?? [];
  const main = (
    <>
      {!phone && (
        <>
          <div className="bl-crumbs">
            <Crumbs
              path={crumbs}
              current={{ id: rootId, title: rootNode?.title ?? spokeId(rootId) }}
              onOpen={openDetail}
            />
            {data && (
              <span className="bl-count mono">
                {filtering
                  ? `${String(rows.length)} of ${String(total)} items`
                  : `${String(total)} items`}
              </span>
            )}
          </div>
          <div className="toolbar">
            <label className="filter filter-text">
              <span className="sr-only">Filter</span>
              <input
                type="search"
                placeholder="Filter by title or SPOKE-N"
                value={filter.text}
                onChange={(e) => setFilter((f) => ({ ...f, text: e.target.value }))}
              />
            </label>
            <div className="toolbar-rest">
              {selectFields}
              <span className="toolbar-gap" />
              {foldButtons}
            </div>
          </div>
        </>
      )}
      {(refreshError ?? data?.truncated) && (
        <div className={`notice ${refreshError ? "warn" : ""}`} role="status">
          {refreshError ??
            "Large branch: the list shows only the nodes Spokes would return in one slice."}
        </div>
      )}
      <div className="bl-scroll">{body}</div>
      {menu && menuNode && server && (
        <NodeActions
          via={menu.via}
          x={menu.x}
          y={menu.y}
          id={menuNode.id}
          title={menuNode.title}
          onClose={closeMenu}
          items={menuItems}
        />
      )}
    </>
  );

  const selected = detail ? nodesById.get(detail.id) : undefined;
  const panel =
    detail && server ? (
      <DetailPanel
        detail={detail}
        fromTree={selected}
        children={childrenOf.get(detail.id) ?? []}
        areaSlot={areaSlot}
        timeZone={data?.time_zone ?? "UTC"}
        today={today}
        server={server}
        treeHref={treeLink}
        expanded={!collapsed.has(detail.id)}
        onToggle={toggle}
        onClose={closeDetail}
        onSelect={openDetail}
        onOpenLink={openLink}
        onActions={(n, x, y) => setMenu({ id: n.id, x, y, via: "pointer" })}
      />
    ) : null;

  return (
    <Shell
      sidebar={{
        view: "backlog",
        links: {
          ...links,
          backlog: server ? backlogUrl(server, rootId, shown, filter, nextOnly) : "/",
        },
        focus: rootId > 1 ? { id: rootId, title: rootNode?.title ?? null } : null,
        find: (
          <FindBox
            server={server}
            show={shown}
            nodes={() => data?.nodes ?? []}
            onJump={jump}
            onPick={pickHit}
          />
        ),
        areas: sidebarAreas,
        shown,
        onToggleDone: toggleDone,
        onToggleDropped: toggleDropped,
        nextOnly,
        onToggleNext: toggleNextOnly,
        server: server ? <span className="chip">{server}</span> : null,
        serverName: server,
        refresh: {
          onClick: () => void refresh(),
          busy: refreshing,
          disabled: refreshing || !data,
          caption: checkedAt ? `Updated ${clock(checkedAt)}` : "",
        },
      }}
      main={main}
      panel={panel}
      phoneTitle={rootNode?.title ?? "Backlog"}
      header={{
        path: crumbs,
        current: { id: rootId, title: rootNode?.title ?? spokeId(rootId) },
        onOpen: openDetail,
      }}
      board={{
        search: {
          value: filter.text,
          placeholder: `Filter ${String(total)} items`,
          onChange: (text) => setFilter((f) => ({ ...f, text })),
        },
        filters: (
          <>
            <div className="sheet-fields">{selectFields}</div>
            <div className="sheet-btns" data-close-sheet>
              {foldButtons}
            </div>
          </>
        ),
        activeCount: activeSelectCount(filter),
      }}
    />
  );
}

const NO_KIDS: ViewNode[] = [];
/** A row is one control tall; long lists draw about a screen and a half either side. */
const ROW_ESTIMATE = 36;
const OVERSCAN_PX = 1400;

/** The node id of the backlog row holding `el`, as a windowing key. */
function nodeKeyOf(el: Element): string | null {
  return el.closest<HTMLElement>("[data-node-id]")?.dataset.nodeId ?? null;
}

const BacklogRow = memo(function BacklogRow({
  server,
  row,
  today,
  open,
  canToggle,
  selected,
  kids,
  onToggle,
  onOpen,
  onMenu,
}: {
  server: string | null;
  row: Row;
  today: string;
  open: boolean;
  canToggle: boolean;
  selected: boolean;
  kids: ViewNode[];
  onToggle: (id: number) => void;
  onOpen: (id: number) => void;
  /** A long-press or right-click on a row, at a point in viewport pixels. */
  onMenu: (id: number, x: number, y: number, via: MenuVia) => void;
}): ReactElement {
  const n = row.node;
  const menu = useNodeMenu(
    useCallback((x: number, y: number, via: MenuVia) => onMenu(n.id, x, y, via), [onMenu, n.id]),
  );
  const ms = markers(n, today);
  const prio = n.effective_priority;
  const due = dueText(n, today);
  const progress = branchProgress(n, kids);
  return (
    <div
      className={`row ${n.deferred ? "deferred" : ""} ${selected ? "selected" : ""} ${isEpic(n) ? "epic" : ""}`}
      data-row-id={n.id}
      data-node-id={n.id}
      data-status={n.status}
      style={{ "--depth": row.depth } as CSSProperties}
    >
      {canToggle ? (
        <button
          type="button"
          className="twisty"
          aria-expanded={open}
          aria-label={open ? `Collapse ${n.title}` : `Expand ${n.title}`}
          onClick={() => onToggle(n.id)}
        >
          {open ? "▾" : "▸"}
        </button>
      ) : (
        <span className="twisty" aria-hidden="true" />
      )}
      <button type="button" className="row-main" onClick={() => onOpen(n.id)} {...menu}>
        {progress ? (
          <ProgressRing done={progress.done} total={progress.total} />
        ) : (
          <span
            className={`status-dot s-${n.status}`}
            title={STATUS_LABEL[n.status]}
            aria-label={STATUS_LABEL[n.status]}
          />
        )}
        <span className="row-title">{n.title}</span>
        <span className="row-meta">
          <span className="mono">{spokeId(n.id)}</span>
          {n.kind === "area" && <span className="chip">area</span>}
          <TypeRefinementChips node={n} />
          {prio !== null && (
            <span className={`chip prio-chip p${prio}`} title={`Priority ${prio}`}>
              P{prio}
            </span>
          )}
          {due && <span className="muted">{due}</span>}
          {n.progress && (
            <span className="muted" title="Steps done">
              {n.progress.done}/{n.progress.total}
            </span>
          )}
          {ms.map((m) => (
            <span key={m.key} className={`marker ${m.cls}`} title={m.title}>
              {m.glyph}
            </span>
          ))}
        </span>
      </button>
      <DocIndicators node={n} server={server} className="row-docs" />
    </div>
  );
});

function ProgressRing({ done, total }: { done: number; total: number }): ReactElement {
  const frac = total > 0 ? Math.min(done / total, 1) : 0;
  return (
    <svg
      className="bl-ring"
      width="16"
      height="16"
      viewBox="-8 -8 16 16"
      role="img"
      aria-label={`${String(done)} of ${String(total)} done`}
    >
      <circle className="bl-ring-track" r={RING_RADIUS} />
      <circle
        className="bl-ring-arc"
        r={RING_RADIUS}
        transform="rotate(-90)"
        strokeDasharray={`${String(frac * RING_LENGTH)} ${String(RING_LENGTH)}`}
      />
    </svg>
  );
}

function Message({
  title,
  children,
  error,
}: {
  title: string;
  children?: ReactNode;
  error?: boolean;
}): ReactElement {
  return (
    <div className={`message ${error ? "error" : ""}`} role={error ? "alert" : "status"}>
      <h2>{title}</h2>
      {children && <p>{children}</p>}
    </div>
  );
}
