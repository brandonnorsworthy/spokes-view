import {
  memo,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactElement,
  type ReactNode,
} from "react";
import { branchProgress, DetailPanel } from "./DetailPanel";
import { FindBox } from "./FindBox";
import { clock, isEpic, markers, spokeId, typeOf } from "./format";
import {
  buildBoard,
  CARD_PAGE,
  collapsedFrom,
  COLUMN_PARAM,
  initialColumn,
  kanbanUrl,
  type Card,
  type Column,
  type Grouping,
  groupingFrom,
  withCollapsed,
  withGrouping,
} from "./kanban";
import { nextOnlyKeep } from "./nextOnly";
import type { MenuVia } from "./Graph";
import { DocIndicators, docKindsOf } from "./DocIndicators";
import { Crumbs } from "./Crumbs";
import { Icon } from "./Icon";
import { linkActions, NodeActions, useNodeMenu } from "./NodeActions";
import { revealNode } from "./reveal";
import { navigate } from "./router";
import { Shell, useIsPhone } from "./Shell";
import { togglesForHit } from "./searchQuery";
import { NODE_PARAM, replaceQuery, treeUrl } from "./urlState";
import { TypeChip } from "./TypeRefinementChips";
import { ROOT_ID } from "./treeStore";
import type { NodeLink, SearchHit, Shown, TreeResponse, ViewNode } from "./types";
import { useAreas } from "./useAreas";
import { useSubtree } from "./useSubtree";
import { focusLinks } from "./viewFocus";

interface Props {
  server: string | null;
  rootId: number;
}

const GROUPS: readonly { value: Grouping; label: string }[] = [
  { value: "status", label: "Status" },
  { value: "refinement", label: "Refinement" },
];

/** The depth-1 ancestor (area) of `id` in the slice, falling back on the slice's own path. */
function areaIdOf(data: TreeResponse, byId: Map<number, ViewNode>, id: number): number | null {
  const seen = new Set<number>();
  let cur = byId.get(id);
  while (cur && !seen.has(cur.id)) {
    if (cur.parent === ROOT_ID) return cur.id;
    seen.add(cur.id);
    cur = cur.parent === null ? undefined : byId.get(cur.parent);
  }
  const above = data.path.map((c) => c.id);
  const chain = above[0] === ROOT_ID ? above : [ROOT_ID, ...above];
  return [...chain, data.root][1] ?? null;
}

/** A kanban board of every node beneath `rootId`, one column per status or refinement. */
export function KanbanApp({ server, rootId }: Props): ReactElement {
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
    openDetail: open,
    closeDetail,
  } = useSubtree(server, rootId);
  const areas = useAreas(server);
  const boardRef = useRef<HTMLDivElement>(null);
  /** A card's actions, from a long-press or right-click, and where they open. */
  const [menu, setMenu] = useState<{ id: number; x: number; y: number; via: MenuVia } | null>(null);
  const closeMenu = useCallback(() => setMenu(null), []);

  const [group, setGroup] = useState<Grouping>(() => groupingFrom(window.location.search));
  const changeGroup = (next: Grouping): void => {
    setGroup(next);
    // New columns: a phone starts again from the default column.
    setRequested(null);
    replaceQuery((p) => {
      withGrouping(p, next);
      p.delete(COLUMN_PARAM);
    });
  };

  // Phones show one column at a time (tabs above, swipe between); wide screens show them
  // all, and any can fold to a strip. Big columns show CARD_PAGE cards at a time.
  const phone = useIsPhone();
  /** The phone column the URL or a tab asked for; `initialColumn` falls back when the board lacks it. */
  const [requested, setRequested] = useState<string | null>(() =>
    new URLSearchParams(window.location.search).get(COLUMN_PARAM),
  );
  /** Columns folded to a strip on wide screens, by column key. */
  const [collapsed, setCollapsed] = useState<ReadonlySet<string>>(() =>
    collapsedFrom(window.location.search),
  );
  /** Cards shown per column key, CARD_PAGE when absent. */
  const [limits, setLimits] = useState<Readonly<Record<string, number>>>({});
  /** Makes `key` the phone column and writes it to the URL; does not scroll the board. */
  const chooseColumn = (key: string): void => {
    setRequested(key);
    replaceQuery((p) => p.set(COLUMN_PARAM, key));
  };
  /** Scrolls the phone board to column `i`; smooth unless the user prefers reduced motion. */
  const showColumn = (i: number, smooth: boolean): void => {
    const el = boardRef.current;
    if (!el) return;
    const animate = smooth && !window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    el.scrollTo({ left: i * el.clientWidth, behavior: animate ? "smooth" : "auto" });
  };
  const collapsedRef = useRef(collapsed);
  useLayoutEffect(() => {
    collapsedRef.current = collapsed;
  }, [collapsed]);
  const toggleCollapsed = useCallback((key: string): void => {
    const next = new Set(collapsedRef.current);
    if (!next.delete(key)) next.add(key);
    collapsedRef.current = next;
    setCollapsed(next);
    replaceQuery((p) => withCollapsed(p, next));
  }, []);
  const showMore = useCallback(
    (key: string): void => setLimits((l) => ({ ...l, [key]: (l[key] ?? CARD_PAGE) + CARD_PAGE })),
    [],
  );
  const openMenu = useCallback(
    (id: number, x: number, y: number, via: MenuVia) => setMenu({ id, x, y, via }),
    [],
  );
  // An old `group=stage` link is rewritten as `group=refinement`.
  useEffect(() => {
    replaceQuery((p) => withGrouping(p, groupingFrom(window.location.search)));
  }, []);

  const nodesById = useMemo(() => new Map(data?.nodes.map((n) => [n.id, n])), [data]);
  const kidsOf = useMemo(() => {
    const m = new Map<number, ViewNode[]>();
    for (const n of data?.nodes ?? []) {
      if (n.parent === null) continue;
      const list = m.get(n.parent);
      if (list) list.push(n);
      else m.set(n.parent, [n]);
    }
    return m;
  }, [data]);
  const board = useMemo(() => {
    if (!data) return [];
    const cols = buildBoard(data, shown, group);
    if (!nextOnly) return cols;
    const keep = nextOnlyKeep(data.nodes, rootId);
    return cols.map((c) => ({ ...c, cards: c.cards.filter((k) => keep.has(k.node.id)) }));
  }, [data, shown, group, nextOnly, rootId]);
  const activeKey = initialColumn(board, requested);
  // A swipe that settles on another column makes it the active one.
  const onBoardScroll = (): void => {
    const el = boardRef.current;
    if (!el || el.clientWidth === 0) return;
    const key = board[Math.round(el.scrollLeft / el.clientWidth)]?.key;
    if (key && key !== activeKey) chooseColumn(key);
  };
  const chooseTab = (key: string): void => {
    chooseColumn(key);
    showColumn(
      board.findIndex((c) => c.key === key),
      true,
    );
  };
  // Land on the active column without animating when the board (re)appears on a phone.
  const landed = useRef<Grouping | null>(null);
  useLayoutEffect(() => {
    if (!phone) {
      landed.current = null;
      return;
    }
    if (landed.current === group || !boardRef.current || board.length === 0) return;
    const i = board.findIndex((c) => c.key === activeKey);
    if (i >= 0) showColumn(i, false);
    landed.current = group;
  });
  const rootNode = nodesById.get(rootId);
  const menuNode = menu ? nodesById.get(menu.id) : undefined;
  const total = board.reduce((sum, c) => sum + c.cards.length, 0);
  const today = data?.today ?? "";
  // One node is in focus across the views: this board's root (the whole tree when it is the root).
  const links = focusLinks(server, rootId, rootNode, shown, nextOnly);
  const treeHref = links.tree;

  useEffect(() => {
    const title = rootNode ? `${rootNode.title} · Kanban` : "Kanban";
    document.title = `${title} · Spokes View`;
  }, [rootNode]);

  // A node not on this board opens on the tree, which loads the branches down to it.
  const showOnTree = useCallback(
    (id: number, show: Shown) => {
      const href = server ? `${treeUrl(server, show, nextOnly)}&${NODE_PARAM}=${String(id)}` : "/";
      navigate(href);
    },
    [server, nextOnly],
  );
  // A pick stays on the board: show the card (its column, unfolded, paged in), glow it and
  // open its details. A node that isn't on this board opens on the tree.
  const jump = (id: number): void => {
    if (!nodesById.has(id)) {
      showOnTree(id, shown);
      return;
    }
    const i = board.findIndex((c) => c.cards.some((x) => x.node.id === id));
    const col = board[i];
    if (col) {
      const at = col.cards.findIndex((x) => x.node.id === id);
      setLimits((l) => ({ ...l, [col.key]: Math.max(l[col.key] ?? CARD_PAGE, at + 1) }));
      if (phone) chooseTab(col.key);
      else if (collapsed.has(col.key)) toggleCollapsed(col.key);
      revealNode(id);
    }
    open(id);
  };
  // A stable handle on `jump` for the memoized panel and find box.
  const jumpRef = useRef(jump);
  useLayoutEffect(() => {
    jumpRef.current = jump;
  });
  const stableJump = useCallback((id: number) => jumpRef.current(id), []);
  // A linked node off the board opens its details here instead of leaving the page.
  const openLink = (link: NodeLink): void => {
    if (nodesById.has(link.id)) jump(link.id);
    else open(link.id);
  };
  // A search hit off the board goes to the tree with the Show switches it needs.
  const pickHit = (hit: SearchHit): void => {
    if (nodesById.has(hit.id)) jump(hit.id);
    else showOnTree(hit.id, togglesForHit(hit, shown) ?? shown);
  };

  let body: ReactElement;
  if (!server) {
    body = <Message title="No server named">Open this board from the graph view.</Message>;
  } else if (error) {
    body = (
      <Message title={`Cannot show ${spokeId(rootId)} on ${server}`} error>
        {error.message}
      </Message>
    );
  } else if (!data) {
    body = <Message title="Loading…" />;
  } else if (total === 0) {
    body = (
      <Message title={nextOnly ? "No next steps here" : "Nothing beneath this node"}>
        {nextOnly
          ? 'Turn off "Only what\'s next" to see every item.'
          : !(shown.done && shown.dropped) && rootNode && rootNode.closed_child_count > 0
            ? 'Its children are all done or dropped; turn on "Show done" or "Show dropped" to see them.'
            : "It has no children yet."}
      </Message>
    );
  } else {
    body = (
      <>
        {phone && (
          <ColumnTabs board={board} group={group} activeKey={activeKey} onChoose={chooseTab} />
        )}
        <div
          className="board"
          ref={boardRef}
          onScroll={phone ? onBoardScroll : undefined}
          style={
            phone
              ? undefined
              : {
                  gridTemplateColumns: board
                    .map((c) => (collapsed.has(c.key) ? "2.75rem" : "minmax(15rem, 1fr)"))
                    .join(" "),
                }
          }
        >
          {board.map((col) => (
            <BoardColumn
              key={col.key}
              server={server}
              col={col}
              group={group}
              today={today}
              selectedId={detail?.id ?? null}
              kidsOf={kidsOf}
              onOpen={open}
              phone={phone}
              collapsed={!phone && collapsed.has(col.key)}
              onToggleCollapsed={toggleCollapsed}
              limit={limits[col.key] ?? CARD_PAGE}
              onShowMore={showMore}
              onMenu={openMenu}
            />
          ))}
        </div>
      </>
    );
  }

  const selected = detail ? nodesById.get(detail.id) : undefined;
  const areaId = data && detail ? areaIdOf(data, nodesById, detail.id) : null;
  const panel =
    detail && server ? (
      <DetailPanel
        detail={detail}
        fromTree={selected}
        children={kidsOf.get(detail.id) ?? []}
        areaSlot={areas.find((a) => a.id === areaId)?.slot ?? null}
        timeZone={data?.time_zone ?? "UTC"}
        today={today}
        server={server}
        treeHref={treeHref}
        onClose={closeDetail}
        onSelect={stableJump}
        onOpenLink={openLink}
        onActions={(n, x, y) => setMenu({ id: n.id, x, y, via: "pointer" })}
      />
    ) : null;

  const rootTitle = rootNode?.title ?? spokeId(rootId);
  return (
    <Shell
      phoneTitle={rootTitle}
      header={{
        path: data?.path ?? [],
        current: { id: rootId, title: rootTitle },
        onOpen: open,
      }}
      board={{
        group: {
          value: group,
          options: GROUPS,
          onChange: (v) => {
            const next = GROUPS.find((g) => g.value === v);
            if (next) changeGroup(next.value);
          },
        },
        activeCount: 0,
      }}
      sidebar={{
        view: "kanban",
        links: {
          ...links,
          kanban: server ? kanbanUrl(server, rootId, group, shown, nextOnly) : null,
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
        areas: areas.map((a) => ({
          id: a.id,
          title: a.title,
          slot: a.slot,
          count: a.count,
          ...(server ? { href: kanbanUrl(server, a.id, group, shown, nextOnly) } : {}),
          active: a.id === rootId,
        })),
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
      panel={panel}
      main={
        <>
          {!phone && (
            <div className="kb-bar">
              <Crumbs
                path={data?.path ?? []}
                current={{ id: rootId, title: rootTitle }}
                onOpen={open}
              />
              <span className="kb-group-label">Group by</span>
              <div className="seg" role="group" aria-label="Group by">
                {GROUPS.map((g) => (
                  <button
                    key={g.value}
                    type="button"
                    aria-pressed={group === g.value}
                    onClick={() => changeGroup(g.value)}
                  >
                    {g.label}
                  </button>
                ))}
              </div>
            </div>
          )}
          {(refreshError ?? data?.truncated) && (
            <div className={`notice ${refreshError ? "warn" : ""}`} role="status">
              {refreshError ??
                "Large branch: the board shows only the nodes Spokes would return in one slice."}
            </div>
          )}
          {body}
          {menu && menuNode && server && (
            <NodeActions
              via={menu.via}
              x={menu.x}
              y={menu.y}
              id={menuNode.id}
              title={menuNode.title}
              onClose={closeMenu}
              items={linkActions(server, menuNode)}
            />
          )}
        </>
      }
    />
  );
}

const tabId = (key: string): string => `col-tab-${key}`;
const panelId = (key: string): string => `col-panel-${key}`;

/** One tab per column on a phone: its label and count; the board below scrolls to the chosen one. */
function ColumnTabs({
  board,
  group,
  activeKey,
  onChoose,
}: {
  board: readonly Column[];
  group: Grouping;
  activeKey: string | null;
  onChoose: (key: string) => void;
}): ReactElement {
  const listRef = useRef<HTMLDivElement>(null);
  // Keep the chosen tab in view when the row scrolls sideways.
  useEffect(() => {
    listRef.current
      ?.querySelector('[aria-selected="true"]')
      ?.scrollIntoView({ block: "nearest", inline: "nearest" });
  }, [activeKey]);
  return (
    <div className="col-tabs" role="tablist" aria-label="Columns" ref={listRef}>
      {board.map((col) => (
        <button
          key={col.key}
          type="button"
          role="tab"
          id={tabId(col.key)}
          aria-controls={panelId(col.key)}
          className="col-tab"
          data-group={group}
          data-key={col.key}
          aria-selected={col.key === activeKey}
          onClick={() => onChoose(col.key)}
        >
          <span className="col-dot" aria-hidden="true" />
          {col.label}
          <span className="count mono">{col.cards.length}</span>
        </button>
      ))}
    </div>
  );
}

const BoardColumn = memo(function BoardColumn({
  server,
  col,
  group,
  today,
  selectedId,
  kidsOf,
  onOpen,
  phone,
  collapsed,
  onToggleCollapsed,
  limit,
  onShowMore,
  onMenu,
}: {
  server: string | null;
  col: Column;
  group: Grouping;
  today: string;
  selectedId: number | null;
  kidsOf: Map<number, ViewNode[]>;
  onOpen: (id: number) => void;
  phone: boolean;
  collapsed: boolean;
  onToggleCollapsed: (key: string) => void;
  limit: number;
  onShowMore: (key: string) => void;
  onMenu: (id: number, x: number, y: number, via: MenuVia) => void;
}): ReactElement {
  if (collapsed) {
    return (
      <section
        className="column collapsed"
        data-group={group}
        data-key={col.key}
        aria-label={col.label}
      >
        <button
          type="button"
          className="col-strip"
          aria-expanded={false}
          aria-label={`Expand ${col.label}`}
          title={`Expand ${col.label}`}
          onClick={() => onToggleCollapsed(col.key)}
        >
          <Icon name="unfold" size="14px" />
          <span className="col-dot" aria-hidden="true" />
          <span className="count mono">{col.cards.length}</span>
          <span className="col-strip-label">{col.label}</span>
        </button>
      </section>
    );
  }
  const left = col.cards.length - limit;
  return (
    <section
      className="column"
      data-group={group}
      data-key={col.key}
      {...(phone
        ? { role: "tabpanel", id: panelId(col.key), "aria-labelledby": tabId(col.key) }
        : { "aria-label": col.label })}
    >
      {!phone && (
        <h2>
          <span className="col-dot" aria-hidden="true" />
          {col.label}
          <span className="count mono">{col.cards.length}</span>
          <span className="col-rule" aria-hidden="true" />
          <button
            type="button"
            className="col-fold"
            aria-expanded={true}
            aria-label={`Collapse ${col.label}`}
            title={`Collapse ${col.label}`}
            onClick={() => onToggleCollapsed(col.key)}
          >
            <Icon name="fold" size="14px" />
          </button>
        </h2>
      )}
      {col.cards.length === 0 ? (
        <div className="empty-slot">Nothing here</div>
      ) : (
        <ol className="cards">
          {col.cards.slice(0, limit).map((c) => (
            <li key={c.node.id}>
              <KanbanCard
                server={server}
                card={c}
                today={today}
                kids={kidsOf.get(c.node.id) ?? NO_KIDS}
                selected={c.node.id === selectedId}
                onOpen={onOpen}
                onMenu={onMenu}
              />
            </li>
          ))}
        </ol>
      )}
      {left > 0 && (
        <button type="button" className="show-more" onClick={() => onShowMore(col.key)}>
          Show more ({left} left)
        </button>
      )}
    </section>
  );
});

const NO_KIDS: ViewNode[] = [];

const KanbanCard = memo(function KanbanCard({
  server,
  card,
  today,
  kids,
  selected,
  onOpen,
  onMenu,
}: {
  server: string | null;
  card: Card;
  today: string;
  kids: ViewNode[];
  selected: boolean;
  onOpen: (id: number) => void;
  /** A long-press or right-click on a card, at a point in viewport pixels. */
  onMenu: (id: number, x: number, y: number, via: MenuVia) => void;
}): ReactElement {
  const n = card.node;
  const menu = useNodeMenu(
    useCallback((x: number, y: number, via: MenuVia) => onMenu(n.id, x, y, via), [onMenu, n.id]),
  );
  const ms = markers(n, today);
  const prio = n.effective_priority;
  const type = typeOf(n);
  const progress = branchProgress(n, kids);
  const docs = docKindsOf(n).length;
  return (
    <div className={`card-host ${docs > 0 ? `docs-${String(docs)}` : ""}`}>
      <button
        type="button"
        className={`card ${n.deferred ? "deferred" : ""} ${isEpic(n) ? "epic" : ""}`}
        data-status={n.status}
        data-node-id={n.id}
        aria-current={selected ? "true" : undefined}
        onClick={() => onOpen(n.id)}
        {...menu}
      >
        {card.path.length > 0 && (
          <span className="card-path">{card.path.map((p) => p.title).join(" / ")}</span>
        )}
        <span className="card-title">{n.title}</span>
        <span className="card-meta">
          <span className="mono">{spokeId(n.id)}</span>
          {n.kind === "area" && <span className="chip">area</span>}
          {type !== null && <TypeChip type={type} />}
          {prio !== null && (
            <span className={`chip prio-chip p${prio}`} title={`Priority ${prio}`}>
              P{prio}
            </span>
          )}
          {ms.map((m) => (
            <span key={m.key} className={`marker ${m.cls}`} title={m.title}>
              {m.glyph}
            </span>
          ))}
          {progress && progress.total > 0 && (
            <span className="card-progress mono" title="Children done">
              <span className="card-bar" aria-hidden="true">
                <span style={{ width: `${(progress.done / progress.total) * 100}%` }} />
              </span>
              {progress.done}/{progress.total}
            </span>
          )}
        </span>
      </button>
      <DocIndicators node={n} server={server} className="card-docs" />
    </div>
  );
});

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
