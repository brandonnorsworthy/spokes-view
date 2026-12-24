import { memo, useCallback, useEffect, useMemo, useRef, useState, type ReactElement } from "react";
import { ApiError, fetchTracked } from "./api";
import { FindBox } from "./FindBox";
import { DocIndicators } from "./DocIndicators";
import { clock, linkMarkers, spokeId } from "./format";
import { Icon } from "./Icon";
import { boardUrl, loadBoardLayout } from "./phoneNav";
import { initialView, persistView, type Prefs } from "./prefs";
import { navigate } from "./router";
import { Shell } from "./Shell";
import { togglesForHit } from "./searchQuery";
import { percentDone, sortTracked } from "./tracked";
import { TypeIcon } from "./TypeIcon";
import type { SearchHit, TrackedEntry, TrackedResponse } from "./types";
import { NODE_PARAM, treeUrl } from "./urlState";
import { useAreas } from "./useAreas";
import { useFocusNode } from "./useFocusNode";
import { focusFrom, focusLinks } from "./viewFocus";

const REFRESH_MS = 30_000;

/**
 * The nodes the user follows (marked tracked through MCP, e.g. "track SPOKE-1017"), each
 * with its progress. A card opens the node's board.
 */
export function TrackedApp({ server }: { server: string | null }): ReactElement {
  const [view, setView] = useState<Prefs>(initialView);
  const { shown, nextOnly } = view;
  const [data, setData] = useState<TrackedResponse | null>(null);
  const [error, setError] = useState<ApiError | null>(null);
  const [checkedAt, setCheckedAt] = useState<Date | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const etag = useRef<string | null>(null);
  const areas = useAreas(server);
  const layout = loadBoardLayout();
  // The focused node (`focus=<id>`): this page lists every tracked node regardless, it only
  // carries the focus on so the other views keep it.
  const [focus] = useState(() => focusFrom(window.location.search));
  const focusNode = useFocusNode(server, focus, checkedAt?.getTime() ?? null);

  // The Show switches do not filter this page, but they are kept so the other views match.
  useEffect(() => {
    persistView(view);
  }, [view]);

  const load = useCallback(async () => {
    if (!server) return;
    setRefreshing(true);
    try {
      const r = await fetchTracked(server, etag.current);
      if (r.data) setData(r.data);
      etag.current = r.etag;
      setError(null);
      setCheckedAt(new Date());
    } catch (e) {
      setError(e instanceof ApiError ? e : new ApiError("network", 0, String(e)));
    } finally {
      setRefreshing(false);
    }
  }, [server]);

  useEffect(() => {
    document.title = "Tracked · Spokes View";
    // First load on the next tick (not inside the effect itself), then every 30 s.
    const first = window.setTimeout(() => void load(), 0);
    const t = window.setInterval(() => {
      if (document.visibilityState === "visible") void load();
    }, REFRESH_MS);
    return () => {
      window.clearTimeout(first);
      window.clearInterval(t);
    };
  }, [load]);

  const jump = useCallback(
    (id: number) => {
      if (server) navigate(boardUrl(layout, server, id));
    },
    [server, layout],
  );

  // A server hit that is tracked opens its Kanban; any other opens the tree on it.
  const pickHit = useCallback(
    (hit: SearchHit) => {
      if (!server) return;
      if (data?.nodes.some((e) => e.node.id === hit.id)) {
        jump(hit.id);
        return;
      }
      const show = togglesForHit(hit, shown) ?? shown;
      navigate(`${treeUrl(server, show, nextOnly)}&${NODE_PARAM}=${String(hit.id)}`);
    },
    [server, data, jump, shown, nextOnly],
  );

  const sorted = useMemo(() => (data ? sortTracked(data.nodes) : []), [data]);
  const toggleDone = useCallback(
    () => setView((v) => ({ ...v, shown: { ...v.shown, done: !v.shown.done } })),
    [],
  );
  const toggleDropped = useCallback(
    () => setView((v) => ({ ...v, shown: { ...v.shown, dropped: !v.shown.dropped } })),
    [],
  );
  const toggleNext = useCallback(() => setView((v) => ({ ...v, nextOnly: !v.nextOnly })), []);

  let body: ReactElement;
  if (!server) {
    body = <p className="tracked-note">Open this page from the tree.</p>;
  } else if (error) {
    body = (
      <p className="tracked-note warn" role="alert">
        {error.code === "tracked_unsupported"
          ? "This Spokes server is older than 0.15.0, so it can't keep a tracked list yet."
          : error.message}
      </p>
    );
  } else if (!data) {
    body = <p className="tracked-note">Loading…</p>;
  } else if (data.nodes.length === 0) {
    body = (
      <div className="tracked-empty">
        <Icon name="tracked" size="2rem" />
        <strong>Nothing tracked yet</strong>
        <p>
          To follow an epic or task here, ask an agent: <code>track SPOKE-1017</code>. Spokes View
          only reads, so tracking is set through MCP.
        </p>
      </div>
    );
  } else {
    body = (
      <ol className="tracked-list">
        {sorted.map((e) => (
          <TrackedTile key={e.node.id} entry={e} server={server} />
        ))}
        <li className="tracked-hint">
          To track more, ask an agent: <code>track SPOKE-n</code>. Spokes View only reads.
        </li>
      </ol>
    );
  }

  return (
    <Shell
      phoneTitle="Tracked"
      sidebar={{
        view: "tracked",
        links: focusLinks(server, focus, focusNode, shown, nextOnly),
        focus: focus === null ? null : { id: focus, title: focusNode?.title ?? null },
        find: (
          <FindBox
            server={server}
            show={shown}
            nodes={() => data?.nodes.map((e) => e.node) ?? []}
            onJump={jump}
            onPick={pickHit}
          />
        ),
        areas: areas.map((a) => ({
          id: a.id,
          title: a.title,
          slot: a.slot,
          count: a.count,
          ...(server ? { href: boardUrl(layout, server, a.id, shown, nextOnly) } : {}),
          active: false,
        })),
        shown,
        onToggleDone: toggleDone,
        onToggleDropped: toggleDropped,
        nextOnly,
        onToggleNext: toggleNext,
        server: server ? <span className="chip">{server}</span> : null,
        serverName: server,
        refresh: {
          onClick: () => void load(),
          busy: refreshing,
          disabled: refreshing || !server,
          caption: checkedAt ? `Updated ${clock(checkedAt)}` : "",
        },
      }}
      panel={null}
      main={
        <>
          <div className="kb-bar">
            <span className="kb-crumbs">
              {server ? `${server} · ` : ""}
              <strong>Tracked</strong> through MCP
            </span>
          </div>
          <div className="tracked-main">{body}</div>
        </>
      }
    />
  );
}

const TrackedTile = memo(function TrackedTile({
  entry,
  server,
}: {
  entry: TrackedEntry;
  server: string;
}): ReactElement {
  return (
    <li className="tracked-tile">
      <TrackedCard entry={entry} server={server} />
      <DocIndicators node={entry.node} server={server} className="tile-docs" />
    </li>
  );
});

function TrackedCard({ entry, server }: { entry: TrackedEntry; server: string }): ReactElement {
  const { node, path, progress } = entry;
  const pct = percentDone(progress);
  const open = Math.max(0, progress.total - progress.done - progress.in_progress);
  const share = (n: number): number => (progress.total === 0 ? 0 : (n / progress.total) * 100);
  const complete = progress.total > 0 && progress.done === progress.total;
  return (
    <a
      className="tracked-card"
      href={boardUrl(loadBoardLayout(), server, node.id)}
      data-node-id={node.id}
    >
      <span className="tracked-top">
        <span className={`tracked-icon ${node.type ? `t-${node.type}` : ""}`} aria-hidden="true">
          {node.type ? <TypeIcon type={node.type} /> : <Icon name="tracked" />}
        </span>
        <span className="tracked-head">
          <small>
            {path
              .slice(-2)
              .map((c) => c.title)
              .join(" › ")}
            {path.length > 0 ? " · " : ""}
            <span className="mono">{spokeId(node.id)}</span>
          </small>
          <strong title={node.title}>{node.title}</strong>
        </span>
        <span className="tracked-go" aria-hidden="true">
          ›
        </span>
      </span>
      <span
        className="tracked-bar"
        role="progressbar"
        aria-label="Tasks done"
        aria-valuemin={0}
        aria-valuemax={progress.total}
        aria-valuenow={progress.done}
        aria-valuetext={`${String(progress.done)} of ${String(progress.total)} done`}
      >
        <span className="bar-done" style={{ width: `${String(share(progress.done))}%` }} />
        <span className="bar-prog" style={{ width: `${String(share(progress.in_progress))}%` }} />
      </span>
      <span className="tracked-stats">
        <strong className={complete ? "all-done" : ""}>
          {progress.total === 0 ? "No tasks yet" : complete ? "All done" : `${String(pct)}%`}
        </strong>
        <span>
          <i className="dot s-done" /> {progress.done} done
        </span>
        <span>
          <i className="dot s-in_progress" /> {progress.in_progress} in progress
        </span>
        <span>
          <i className="dot s-open" /> {open} open
        </span>
        {linkMarkers(node).map((m) => (
          <span key={m.key} title={m.title}>
            <span className={`marker ${m.cls}`}>{m.glyph}</span> {m.key}
          </span>
        ))}
      </span>
    </a>
  );
}
