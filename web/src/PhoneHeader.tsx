import type { ReactElement, ReactNode } from "react";
import { Icon } from "./Icon";
import { boardLayoutOf, type BoardLayout } from "./phoneNav";
import { boardControls, pathLabel, pathLevels, pathParts } from "./phoneHeader";
import type { SidebarProps } from "./Sidebar";
import type { Crumb } from "./types";

/** The node a phone page is focused on: its title opens details and its path opens a sheet. */
export interface PhoneHeaderProps {
  /** The ancestors, outermost first. */
  path: readonly Crumb[];
  current: Crumb;
  /** Opens a node's details panel. */
  onOpen: (id: number) => void;
  /** Tree isolate only: leaves the isolated view (an Exit button joins the top bar). */
  onExit?: () => void;
  exitLabel?: string;
}

/** What the phone's Board toolbar needs from its page (Backlog or Kanban). */
export interface BoardBarProps {
  /** Columns: how the board is grouped, and the choices. */
  group?: {
    value: string;
    options: readonly { value: string; label: string }[];
    onChange: (value: string) => void;
  };
  /** List: the title filter, bound to the page's text filter. */
  search?: { value: string; placeholder: string; onChange: (value: string) => void };
  /** List: the Filter section of the Options sheet (selects, expand and collapse). */
  filters?: ReactNode;
  /** How many selects narrow the list: the badge on Options. */
  activeCount: number;
}

/** The muted path under the title; it opens the "Where you are" sheet. */
export function PathButton({
  ancestors,
  onClick,
}: {
  ancestors: readonly string[];
  onClick: () => void;
}): ReactElement {
  const parts = pathParts(ancestors);
  return (
    <button
      type="button"
      className="shell-path"
      aria-label={pathLabel(ancestors)}
      aria-haspopup="dialog"
      onClick={onClick}
    >
      {parts.map((p, i) => (
        <span key={`${String(i)}-${p}`} className="shell-path-part">
          <span className={`shell-path-seg ${i === parts.length - 1 ? "last" : ""}`}>{p}</span>
          {i < parts.length - 1 && (
            <span className="shell-path-sep" aria-hidden="true">
              <Icon name="chevron" size="100%" />
            </span>
          )}
        </span>
      ))}
    </button>
  );
}

/** The "Where you are" sheet: every level from the root down, the current one accented. */
export function PathSheetBody({
  header,
  onPick,
}: {
  header: PhoneHeaderProps;
  onPick: (id: number) => void;
}): ReactElement {
  return (
    <>
      <div className="path-list">
        {pathLevels(header.path, header.current).map((l) => (
          <button
            key={l.id}
            type="button"
            className={`path-row ${l.here ? "here" : ""}`}
            style={{ paddingLeft: `${String(12 + Math.min(l.depth, 6) * 14)}px` }}
            aria-current={l.here ? "location" : undefined}
            onClick={() => {
              onPick(l.id);
            }}
          >
            <span className="path-ic" aria-hidden="true">
              <Icon name={l.here ? "dot" : "chevron"} size="100%" />
            </span>
            <span className="path-title">{l.title}</span>
            {l.here && <span className="path-here">here</span>}
          </button>
        ))}
      </div>
      <p className="path-hint">Tap any level to open its details.</p>
    </>
  );
}

/** The List | Columns icon switch: the same links as the tab bar's board layouts. */
export function LayoutSwitch({ view, links }: Pick<SidebarProps, "view" | "links">): ReactElement {
  const layout = boardLayoutOf(view);
  const options: {
    layout: BoardLayout;
    label: string;
    href: string | null;
    icon: "backlog" | "board";
  }[] = [
    { layout: "backlog", label: "List", href: links.backlog, icon: "backlog" },
    { layout: "kanban", label: "Columns", href: links.kanban, icon: "board" },
  ];
  return (
    <span className="layout-switch" role="group" aria-label="Board layout">
      {options.map((o) =>
        o.href === null ? (
          <span key={o.layout} className="layout-opt" aria-label={o.label} aria-disabled="true">
            <Icon name={o.icon} size="16px" />
          </span>
        ) : (
          <a
            key={o.layout}
            className={`layout-opt ${o.layout === layout ? "on" : ""}`}
            href={o.href}
            aria-label={o.label}
            aria-current={o.layout === layout ? "true" : undefined}
          >
            <Icon name={o.icon} size="16px" />
          </a>
        ),
      )}
    </span>
  );
}

/**
 * The one toolbar row of a phone Board page: the layout switch, then Group (Columns) or the
 * title filter (List), and a single Options button at the right end.
 */
export function BoardToolbar({
  view,
  links,
  bar,
  onGroup,
  onOptions,
}: Pick<SidebarProps, "view" | "links"> & {
  bar: BoardBarProps;
  onGroup: () => void;
  onOptions: () => void;
}): ReactElement | null {
  const layout = boardLayoutOf(view);
  if (!layout) return null;
  const show = boardControls(layout);
  const groupLabel = bar.group?.options.find((o) => o.value === bar.group?.value)?.label ?? "";
  return (
    <div className="board-bar">
      <LayoutSwitch view={view} links={links} />
      {show.group && bar.group && (
        <>
          <button type="button" className="bar-chip" aria-haspopup="dialog" onClick={onGroup}>
            <span className="bar-k">Group</span>
            {groupLabel}
            <Icon name="chevdown" size="16px" />
          </button>
          <span className="bar-grow" />
        </>
      )}
      {show.search && bar.search && (
        <label className="bar-search">
          <span className="sr-only">Filter by title or SPOKE-N</span>
          <Icon name="search" size="16px" />
          <input
            type="search"
            placeholder={bar.search.placeholder}
            value={bar.search.value}
            onChange={(e) => {
              bar.search?.onChange(e.target.value);
            }}
          />
        </label>
      )}
      <button
        type="button"
        className="bar-chip bar-options"
        aria-label="Options"
        aria-haspopup="dialog"
        onClick={onOptions}
      >
        <Icon name="sliders" size="16px" />
        {bar.activeCount > 0 && <span className="bar-badge">{bar.activeCount}</span>}
      </button>
    </div>
  );
}

/** The "Group columns by" sheet: one big row per choice, a check on the current one. */
export function GroupSheetBody({
  group,
  onPick,
}: {
  group: NonNullable<BoardBarProps["group"]>;
  onPick: (value: string) => void;
}): ReactElement {
  return (
    <div className="path-list">
      {group.options.map((o) => (
        <button
          key={o.value}
          type="button"
          className={`path-row ${o.value === group.value ? "here" : ""}`}
          aria-pressed={o.value === group.value}
          onClick={() => {
            onPick(o.value);
          }}
        >
          <span className="path-ic" aria-hidden="true">
            {o.value === group.value && <Icon name="check" size="100%" />}
          </span>
          <span className="path-title">{o.label}</span>
        </button>
      ))}
    </div>
  );
}

/** The Options sheet's body: the page's filters (List), then the way to View options. */
export function OptionsSheetBody({
  filters,
  onMore,
}: {
  filters?: ReactNode;
  onMore: () => void;
}): ReactElement {
  return (
    <>
      {filters && (
        <section className="side-section" aria-labelledby="options-filter">
          <h3 id="options-filter" className="side-heading">
            Filter
          </h3>
          {filters}
        </section>
      )}
      <section className="side-section" aria-labelledby="options-more">
        <h3 id="options-more" className="side-heading">
          More
        </h3>
        <button type="button" className="path-row more" onClick={onMore}>
          <span className="path-ic" aria-hidden="true">
            <Icon name="options" size="100%" />
          </span>
          <span className="path-title">Areas, show done, server, versions</span>
          <span className="path-ic" aria-hidden="true">
            <Icon name="chevron" size="100%" />
          </span>
        </button>
      </section>
    </>
  );
}
