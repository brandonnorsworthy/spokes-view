import { useCallback, useEffect, useState, type ReactElement } from "react";
import { setDocVersion, useDocRoute } from "./docRoute";
import {
  docDate,
  docSrc,
  docViewUrl,
  kindLabel,
  liveDecision,
  staleBadge,
  statusLine,
} from "./docs";
import { FindBox } from "./FindBox";
import { clock, spokeId } from "./format";
import { initialView, persistView, type Prefs } from "./prefs";
import { kanbanUrl } from "./kanban";
import { togglesForHit } from "./searchQuery";
import { Shell } from "./Shell";
import type { DocKind, SearchHit } from "./types";
import { NODE_PARAM, treeUrl, type DocRoute } from "./urlState";
import { useAreas } from "./useAreas";
import { useDocPage, type DocPage } from "./useDocPage";
import { focusLinks } from "./viewFocus";

/**
 * A node's roadmap or takeaway page as a view inside the shell (sidebar and main header like the
 * other views): the page's details above, the page itself, sealed in a sandboxed frame, below.
 * The page is an agent's HTML, so it only ever appears in an iframe whose sandbox grants scripts
 * and nothing else (no `allow-same-origin`, popups or top navigation), pointed at `/doc/...`,
 * which serves it under its own strict policy.
 */
export function DocApp({ server }: { server: string | null }): ReactElement {
  const route = useDocRoute();
  // Back to a URL that is not a page: leave for the tree.
  useEffect(() => {
    if (!route) window.location.reload();
  }, [route]);
  return route ? <DocView server={server} route={route} /> : <></>;
}

function DocView({ server, route }: { server: string | null; route: DocRoute }): ReactElement {
  const { node: id, kind, version: pinned } = route;
  const [view, setView] = useState<Prefs>(initialView);
  const { shown, nextOnly } = view;
  const areas = useAreas(server);
  const page = useDocPage(server, id, kind, pinned, shown);
  const { node } = page;

  useEffect(() => {
    persistView(view);
  }, [view]);
  useEffect(() => {
    document.title = `${kindLabel(kind)}${node ? ` · ${node.title}` : ""} · Spokes View`;
  }, [kind, node]);

  const jump = useCallback(
    (nodeId: number) => {
      if (server)
        window.location.assign(
          `${treeUrl(server, shown, nextOnly)}&${NODE_PARAM}=${String(nodeId)}`,
        );
    },
    [server, shown, nextOnly],
  );
  const pickHit = useCallback(
    (hit: SearchHit) => {
      if (!server) return;
      const show = togglesForHit(hit, shown) ?? shown;
      window.location.assign(`${treeUrl(server, show, nextOnly)}&${NODE_PARAM}=${String(hit.id)}`);
    },
    [server, shown, nextOnly],
  );

  const links = focusLinks(
    server,
    id,
    {
      // The page being looked at always has its own entry, even before it is known to exist.
      has_roadmap: node?.has_roadmap === true || kind === "roadmap",
      has_takeaway: node?.has_takeaway === true || kind === "takeaway",
    },
    shown,
    nextOnly,
  );

  return (
    <Shell
      phoneTitle={node?.title ?? kindLabel(kind)}
      sidebar={{
        view: kind,
        links,
        focus: { id, title: node?.title ?? null },
        find: (
          <FindBox server={server} show={shown} nodes={() => []} onJump={jump} onPick={pickHit} />
        ),
        areas: areas.map((a) => ({
          id: a.id,
          title: a.title,
          slot: a.slot,
          count: a.count,
          ...(server ? { href: kanbanUrl(server, a.id, undefined, shown, nextOnly) } : {}),
          active: false,
        })),
        shown,
        onToggleDone: () => setView((v) => ({ ...v, shown: { ...v.shown, done: !v.shown.done } })),
        onToggleDropped: () =>
          setView((v) => ({ ...v, shown: { ...v.shown, dropped: !v.shown.dropped } })),
        nextOnly,
        onToggleNext: () => setView((v) => ({ ...v, nextOnly: !v.nextOnly })),
        server: server ? <span className="chip">{server}</span> : null,
        serverName: server,
        refresh: {
          onClick: page.refresh,
          busy: page.refreshing,
          disabled: page.refreshing || !server,
          caption: page.checkedAt ? `Updated ${clock(page.checkedAt)}` : "",
        },
      }}
      panel={null}
      main={
        <div className="doc-view">
          <DocHead server={server} route={route} page={page} />
          <DocBody server={server} route={route} page={page} />
        </div>
      }
    />
  );
}

function DocHead({
  server,
  route,
  page,
}: {
  server: string | null;
  route: DocRoute;
  page: DocPage;
}): ReactElement {
  const { node: id, kind, version: pinned } = route;
  const { node, meta, versions, current, timeZone, today } = page;
  const shown = meta?.document.version ?? null;
  const newest = current?.version ?? meta?.current_version ?? 0;
  const total = Math.max(versions.length, newest);
  const changes =
    meta && current && current.version === meta.document.version
      ? current.changes_since
      : (meta?.changes_since ?? 0);
  const badge = meta ? staleBadge(meta.document.version, newest, changes) : null;
  const newer =
    meta && current ? liveDecision(pinned, meta.document.version, current.version) : null;
  const newerVersion = newer?.action === "newer" ? newer.version : null;
  return (
    <header className="doc-head">
      <h2 className="doc-title">
        <span className="doc-kind">{kindLabel(kind)}</span>
        <span className="doc-name" title={node?.title}>
          {node?.title ?? spokeId(id)}
        </span>
        <span className="doc-id mono">{spokeId(id)}</span>
      </h2>
      {meta && (
        <div className="doc-meta">
          {shown !== null && total > 0 && (
            <span className="doc-vof mono">
              v{shown} of {total}
            </span>
          )}
          {versions.length > 1 && shown !== null && (
            <select
              className="doc-picker"
              aria-label="Choose a version"
              value={shown}
              onChange={(e) => {
                const v = Number(e.target.value);
                setDocVersion(route, v === versions[0]?.version ? null : v);
              }}
            >
              {versions.map((v) => (
                <option key={v.version} value={v.version}>
                  v{v.version} · {docDate(v.created_at, timeZone)}
                  {v.version === versions[0]?.version ? " (newest)" : ""}
                </option>
              ))}
            </select>
          )}
          {badge && <span className="doc-badge">{badge}</span>}
          {newerVersion !== null && server && (
            <a
              className="doc-newer"
              href={docViewUrl(server, id, kind)}
              onClick={(e) => {
                e.preventDefault();
                setDocVersion(route, null);
              }}
            >
              Newer version v{newerVersion}
            </a>
          )}
          <span className="doc-status" role="status">
            {statusLine(meta.document.created_at, changes, timeZone, today)}
          </span>
        </div>
      )}
    </header>
  );
}

function otherKind(kind: DocKind): DocKind {
  return kind === "roadmap" ? "takeaway" : "roadmap";
}

function DocBody({
  server,
  route,
  page,
}: {
  server: string | null;
  route: DocRoute;
  page: DocPage;
}): ReactElement {
  const { node: id, kind } = route;
  const { phase, meta, node, error } = page;
  const label = `${kindLabel(kind)}: ${meta?.document.title ?? node?.title ?? spokeId(id)}`;
  if (!server) {
    return <DocMessage title="No server named">Open this page from the tree.</DocMessage>;
  }
  if (phase === "ready" && meta) {
    return (
      <iframe
        key={`${String(id)}-${kind}`}
        className="doc-frame"
        src={docSrc(server, id, kind, meta.document.version)}
        sandbox="allow-scripts"
        referrerPolicy="no-referrer"
        title={label}
      />
    );
  }
  if (phase === "empty") {
    const other = otherKind(kind);
    const hasOther = other === "roadmap" ? node?.has_roadmap : node?.has_takeaway;
    return (
      <DocMessage title={`${spokeId(id)} has no ${kind} page yet`}>
        {node ? `"${node.title}" ` : ""}has no {kind} page. Agents attach one through MCP; this view
        picks it up by itself when they do.
        {hasOther === true && (
          <>
            {" "}
            It does have a <a href={docViewUrl(server, id, other)}>{other} page</a>.
          </>
        )}
      </DocMessage>
    );
  }
  if (phase === "unsupported") {
    return (
      <DocMessage title="This Spokes server has no pages">
        Roadmap and takeaway pages need Spokes 0.43.0 or later.
      </DocMessage>
    );
  }
  if (phase === "error") {
    return (
      <DocMessage title={`Cannot show the ${kind} page of ${spokeId(id)}`} error>
        {error ?? "Could not load this page."}
        {route.version !== null && (
          <>
            {" "}
            <a
              href={docViewUrl(server, id, kind)}
              onClick={(e) => {
                e.preventDefault();
                setDocVersion(route, null);
              }}
            >
              Open the newest version
            </a>
          </>
        )}
      </DocMessage>
    );
  }
  return <DocMessage title="Loading…" />;
}

function DocMessage({
  title,
  children,
  error,
}: {
  title: string;
  children?: React.ReactNode;
  error?: boolean;
}): ReactElement {
  return (
    <div className={`message ${error ? "error" : ""}`} role={error ? "alert" : "status"}>
      <h2>{title}</h2>
      {children && <p>{children}</p>}
    </div>
  );
}
