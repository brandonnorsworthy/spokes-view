import {
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type CSSProperties,
  type ReactElement,
  type ReactNode,
} from "react";
import { BottomSheet } from "./BottomSheet";
import { BrandMark } from "./BrandMark";
import { Icon, type IconName } from "./Icon";
import {
  boardHref,
  boardLayoutOf,
  loadBoardLayout,
  moreDot,
  moreOn,
  moreRows,
  moreHasNoPages,
  PHONE_TABS,
  saveBoardLayout,
  type BoardLayout,
} from "./phoneNav";
import {
  BoardToolbar,
  GroupSheetBody,
  OptionsSheetBody,
  PathButton,
  PathSheetBody,
  type BoardBarProps,
  type PhoneHeaderProps,
} from "./PhoneHeader";
import { PANEL_DEFAULT, PANEL_MIN, PANEL_STEP, usePanelWidth, type PanelWidth } from "./panelWidth";
import {
  AreaList,
  ServerControls,
  ShowSwitches,
  Sidebar,
  ViewIcon,
  type SidebarProps,
  type ViewName,
} from "./Sidebar";

export interface ShellProps {
  /** The sidebar; on phones its fields also drive the top bar, filter sheet and tab bar. */
  sidebar: SidebarProps;
  /** The page's own view; Shell wraps it in `<main>`, so do not render another. */
  main: ReactNode;
  /** The details panel, or null when nothing is selected. */
  panel: ReactNode | null;
  /** The page title in the phone top bar ("To do", an area or a project). */
  phoneTitle: string;
  /** The page's own view options, first in the phone's filter sheet. */
  options?: ReactNode;
  /** The focused node (Board pages, Tree isolate): its title opens details, its path a sheet. */
  header?: PhoneHeaderProps;
  /** Board pages: the one phone toolbar row (layout switch, Group or filter, Options). */
  board?: BoardBarProps;
}

const PHONE_QUERY = "(max-width: 760px)";

// One MediaQueryList for the page: calling `matchMedia` on every render is slow when styles are dirty.
let phoneQuery: MediaQueryList | null = null;
function phoneMql(): MediaQueryList {
  phoneQuery ??= window.matchMedia(PHONE_QUERY);
  return phoneQuery;
}

function subscribePhone(onChange: () => void): () => void {
  const mq = phoneMql();
  mq.addEventListener("change", onChange);
  return () => {
    mq.removeEventListener("change", onChange);
  };
}

export function useIsPhone(): boolean {
  return useSyncExternalStore(
    subscribePhone,
    () => phoneMql().matches,
    () => false,
  );
}

/** "Home · updated 4:12 PM" from the server name and the refresh caption. */
export function phoneCaption(server: string | null | undefined, caption: string): string {
  const updated = caption.charAt(0).toLowerCase() + caption.slice(1);
  return [server, updated].filter((s) => s).join(" · ");
}

/** The phone tab bar: Tree, Board, Search, Tracked and More; Search opens find, More a sheet. */
function TabBar({
  view,
  links,
  inert,
  searching,
  moreOpen,
  layout,
  onSearch,
  onMore,
}: Pick<SidebarProps, "view" | "links"> & {
  inert: boolean;
  searching: boolean;
  moreOpen: boolean;
  layout: BoardLayout;
  onSearch: (opener: HTMLButtonElement) => void;
  onMore: () => void;
}): ReactElement {
  const on = (v: ViewName) => v === view && !searching && !moreOpen;
  const dot = moreDot(links, view);
  return (
    <nav className="shell-tabs" aria-label="View" inert={inert} data-count={PHONE_TABS.length}>
      <a
        className={`shell-tab ${on("tree") ? "on" : ""}`}
        href={links.tree}
        aria-current={view === "tree" ? "page" : undefined}
      >
        <ViewIcon view="tree" />
        Tree
      </a>
      <a
        className={`shell-tab ${boardLayoutOf(view) && !searching && !moreOpen ? "on" : ""}`}
        href={boardHref(links, layout)}
        aria-current={boardLayoutOf(view) ? "page" : undefined}
      >
        <ViewIcon view="kanban" />
        Board
      </a>
      <button
        type="button"
        className={`shell-tab ${searching ? "on" : ""}`}
        aria-haspopup="dialog"
        aria-expanded={searching}
        onClick={(e) => {
          onSearch(e.currentTarget);
        }}
      >
        <span className="view-icon" aria-hidden="true">
          <Icon name="search" size="100%" />
        </span>
        Search
      </button>
      <a
        className={`shell-tab ${on("tracked") ? "on" : ""}`}
        href={links.tracked}
        aria-current={view === "tracked" ? "page" : undefined}
      >
        <ViewIcon view="tracked" />
        Tracked
      </a>
      <button
        type="button"
        className={`shell-tab ${moreOn(view) && !searching ? "on" : ""}`}
        aria-haspopup="dialog"
        aria-expanded={moreOpen}
        onClick={onMore}
      >
        <span className="view-icon" aria-hidden="true">
          <Icon name="more" size="100%" />
          {dot && <span className="tab-dot" aria-hidden="true" />}
        </span>
        More
        {dot && <span className="sr-only"> (this node has a page)</span>}
      </button>
    </nav>
  );
}

/** The More sheet's rows: Agent, the node's own pages, then View options. */
function MoreSheetBody({
  view,
  links,
  onOptions,
}: Pick<SidebarProps, "view" | "links"> & { onOptions: () => void }): ReactElement {
  return (
    <>
      <div className="more-list">
        {moreRows(links, view).map((r) => (
          <a
            key={r.view}
            className={`more-row ${r.on ? "on" : ""}`}
            href={r.href}
            aria-current={r.on ? "page" : undefined}
          >
            <MoreRowBody icon={r.icon} label={r.label} description={r.description} />
          </a>
        ))}
        {moreHasNoPages(links) && (
          <span className="more-row" aria-disabled="true">
            <MoreRowBody
              icon="roadmap"
              label="Roadmap"
              description="This node has no roadmap or takeaway page"
              chevron={false}
            />
          </span>
        )}
      </div>
      <section aria-labelledby="more-settings">
        <h3 id="more-settings" className="side-heading">
          Settings
        </h3>
        <div className="more-list">
          <button type="button" className="more-row" onClick={onOptions}>
            <MoreRowBody
              icon="options"
              label="View options"
              description="Areas, show done and dropped, server, versions"
            />
          </button>
        </div>
      </section>
    </>
  );
}

function MoreRowBody({
  icon,
  label,
  description,
  chevron = true,
}: {
  icon: IconName;
  label: string;
  description: string;
  chevron?: boolean;
}): ReactElement {
  return (
    <>
      <span className="more-ic" aria-hidden="true">
        <Icon name={icon} size="100%" />
      </span>
      <span className="more-text">
        <span className="more-label">{label}</span>
        <small>{description}</small>
      </span>
      {chevron && (
        <span className="more-chev" aria-hidden="true">
          <Icon name="chevron" size="100%" />
        </span>
      )}
    </>
  );
}

/** The phone filter sheet's contents: the page's options, areas, show switches, server. */
function SheetSections({
  sidebar,
  options,
}: {
  sidebar: SidebarProps;
  options: ReactNode;
}): ReactElement {
  return (
    <>
      {options}
      {sidebar.areas.length > 0 && (
        <section className="side-section" aria-labelledby="sheet-areas">
          <h3 id="sheet-areas" className="side-heading">
            Areas
          </h3>
          <AreaList areas={sidebar.areas} className="side-item side-area" />
        </section>
      )}
      <section className="side-section side-show" aria-labelledby="sheet-show">
        <h3 id="sheet-show" className="side-heading">
          Show
        </h3>
        <ShowSwitches
          shown={sidebar.shown}
          onToggleDone={sidebar.onToggleDone}
          onToggleDropped={sidebar.onToggleDropped}
          nextOnly={sidebar.nextOnly}
          onToggleNext={sidebar.onToggleNext}
          threeD={sidebar.threeD}
        />
      </section>
      <section className="side-section sheet-server" aria-labelledby="sheet-server">
        <h3 id="sheet-server" className="side-heading">
          Server
        </h3>
        <ServerControls
          server={sidebar.server}
          serverName={sidebar.serverName}
          refresh={sidebar.refresh}
        />
      </section>
    </>
  );
}

/** The drag handle on the docked panel's left edge (desktop only). */
function PanelResizer({ pw }: { pw: PanelWidth }): ReactElement {
  const drag = useRef<{ x: number; w: number; last: number } | null>(null);
  const [dragging, setDragging] = useState(false);
  return (
    <div
      className={`panel-resizer ${dragging ? "dragging" : ""}`}
      role="separator"
      aria-orientation="vertical"
      aria-label="Resize details panel"
      aria-valuenow={pw.width}
      aria-valuemin={PANEL_MIN}
      aria-valuemax={pw.max}
      tabIndex={0}
      onPointerDown={(e) => {
        if (e.button !== 0) return;
        e.currentTarget.setPointerCapture(e.pointerId);
        drag.current = { x: e.clientX, w: pw.width, last: pw.width };
        setDragging(true);
      }}
      onPointerMove={(e) => {
        const d = drag.current;
        if (!d) return;
        d.last = d.w + (d.x - e.clientX);
        pw.preview(d.last);
      }}
      onPointerUp={(e) => {
        const d = drag.current;
        if (!d) return;
        drag.current = null;
        setDragging(false);
        if (e.currentTarget.hasPointerCapture(e.pointerId)) {
          e.currentTarget.releasePointerCapture(e.pointerId);
        }
        pw.commit(d.last);
      }}
      onPointerCancel={() => {
        const d = drag.current;
        if (!d) return;
        drag.current = null;
        setDragging(false);
        pw.commit(d.last);
      }}
      onDoubleClick={() => {
        pw.commit(PANEL_DEFAULT);
      }}
      onKeyDown={(e) => {
        if (e.key === "ArrowLeft") pw.commit(pw.width + PANEL_STEP);
        else if (e.key === "ArrowRight") pw.commit(pw.width - PANEL_STEP);
        else if (e.key === "Home") pw.commit(PANEL_DEFAULT);
        else return;
        e.preventDefault();
      }}
    />
  );
}

const SHEET_ID = "shell-filters";
const MORE_ID = "shell-more";

/**
 * The page frame. Desktop: sidebar | main | docked panel. Phone (≤ 760px): a top bar with
 * the logo, the title and a Filters button that opens the view options as a bottom sheet;
 * main; the panel as a bottom sheet; and a tab bar whose Search tab opens find full screen.
 */
export function Shell({
  sidebar,
  main,
  panel,
  phoneTitle,
  options,
  header,
  board,
}: ShellProps): ReactElement {
  const phone = useIsPhone();
  const pw = usePanelWidth();
  const [sheetWanted, setSheetWanted] = useState(false);
  const [findWanted, setFindWanted] = useState(false);
  const [moreWanted, setMoreWanted] = useState(false);
  const sheetOpen = phone && sheetWanted;
  const findOpen = phone && findWanted;
  const [pathWanted, setPathWanted] = useState(false);
  const [optionsWanted, setOptionsWanted] = useState(false);
  const [groupWanted, setGroupWanted] = useState(false);
  const moreOpen = phone && moreWanted;
  const pathOpen = phone && pathWanted && !!header;
  const optionsOpen = phone && optionsWanted && !!board;
  const groupOpen = phone && groupWanted && !!board?.group;
  const covered = sheetOpen || findOpen || moreOpen || pathOpen || optionsOpen || groupOpen;

  // The Board tab opens the layout used last; any Backlog or Kanban page (at any width) sets it.
  const boardView = boardLayoutOf(sidebar.view);
  useEffect(() => {
    if (boardView) saveBoardLayout(boardView);
  }, [boardView]);
  const layout = boardView ?? loadBoardLayout();

  const findOpener = useRef<HTMLButtonElement | null>(null);
  const findLayer = useRef<HTMLDivElement>(null);

  // The find overlay focuses its input; closing it returns focus to the Search tab.
  useEffect(() => {
    if (!findOpen) return;
    findLayer.current?.querySelector<HTMLInputElement>("input")?.focus();
    const opener = findOpener.current;
    return () => {
      if (opener?.isConnected) opener.focus();
    };
  }, [findOpen]);

  const closeSheet = () => {
    setSheetWanted(false);
  };
  const closeMore = () => {
    setMoreWanted(false);
  };
  const closeFind = () => {
    setFindWanted(false);
  };

  const classes = ["shell", panel ? "has-panel" : "", findOpen ? "find-open" : ""].join(" ");

  return (
    <div className={classes} style={{ "--panel-w": `${String(pw.width)}px` } as CSSProperties}>
      <header className="shell-top" inert={covered}>
        <a className="shell-brand" href={sidebar.links.home} aria-label="Spokes View, whole tree">
          <BrandMark />
        </a>
        <div className="shell-title">
          {header ? (
            <button
              type="button"
              className="shell-title-btn"
              aria-label={`Open details for ${header.current.title}`}
              onClick={() => {
                header.onOpen(header.current.id);
              }}
            >
              <span className="shell-title-text">{phoneTitle}</span>
            </button>
          ) : (
            <span className="shell-title-text">{phoneTitle}</span>
          )}
          {header && header.path.length > 0 ? (
            <PathButton
              ancestors={header.path.map((c) => c.title)}
              onClick={() => {
                setPathWanted(true);
              }}
            />
          ) : (
            <span className="shell-caption">
              {phoneCaption(sidebar.serverName, sidebar.refresh.caption)}
            </span>
          )}
        </div>
        {header?.onExit && (
          <button
            type="button"
            className="shell-exit"
            aria-label={header.exitLabel}
            onClick={header.onExit}
          >
            <Icon name="close" size="16px" />
            Exit
          </button>
        )}
        {!board && (
          <button
            type="button"
            className="shell-icon"
            aria-label="Filters"
            title="Filters"
            aria-expanded={sheetOpen}
            aria-controls={SHEET_ID}
            onClick={() => {
              setSheetWanted(true);
            }}
          >
            <Icon name="options" size="100%" />
          </button>
        )}
      </header>

      <div className="shell-side">
        <Sidebar {...sidebar} />
      </div>

      <main className="shell-main" inert={covered}>
        {phone && board && (
          <BoardToolbar
            view={sidebar.view}
            links={sidebar.links}
            bar={board}
            onGroup={() => {
              setGroupWanted(true);
            }}
            onOptions={() => {
              setOptionsWanted(true);
            }}
          />
        )}
        {main}
      </main>

      {panel && (
        <div className="shell-panel" inert={covered}>
          {!phone && <PanelResizer pw={pw} />}
          {panel}
        </div>
      )}

      <TabBar
        view={sidebar.view}
        links={sidebar.links}
        inert={covered}
        searching={findOpen}
        moreOpen={moreOpen}
        layout={layout}
        onSearch={(opener) => {
          findOpener.current = opener;
          setFindWanted(true);
        }}
        onMore={() => {
          setMoreWanted(true);
        }}
      />

      {phone && (
        <BottomSheet
          id={MORE_ID}
          open={moreOpen}
          title="More"
          onClose={closeMore}
          closeOn="a[href]"
        >
          <MoreSheetBody
            view={sidebar.view}
            links={sidebar.links}
            onOptions={() => {
              setMoreWanted(false);
              setSheetWanted(true);
            }}
          />
        </BottomSheet>
      )}

      {phone && header && (
        <BottomSheet
          open={pathOpen}
          title="Where you are"
          onClose={() => {
            setPathWanted(false);
          }}
        >
          <PathSheetBody
            header={header}
            onPick={(id) => {
              setPathWanted(false);
              header.onOpen(id);
            }}
          />
        </BottomSheet>
      )}

      {phone && board?.group && (
        <BottomSheet
          open={groupOpen}
          title="Group columns by"
          onClose={() => {
            setGroupWanted(false);
          }}
        >
          <GroupSheetBody
            group={board.group}
            onPick={(v) => {
              setGroupWanted(false);
              board.group?.onChange(v);
            }}
          />
        </BottomSheet>
      )}

      {phone && board && (
        <BottomSheet
          open={optionsOpen}
          title="Options"
          onClose={() => {
            setOptionsWanted(false);
          }}
          closeOn="[data-close-sheet]"
        >
          <OptionsSheetBody
            filters={board.filters}
            onMore={() => {
              setOptionsWanted(false);
              setSheetWanted(true);
            }}
          />
        </BottomSheet>
      )}

      {phone && (
        <BottomSheet
          id={SHEET_ID}
          open={sheetOpen}
          title="View options"
          onClose={closeSheet}
          closeOn="a[href], .side-area, [data-close-sheet]"
        >
          <SheetSections sidebar={sidebar} options={options} />
        </BottomSheet>
      )}

      {findOpen && (
        <div
          className="shell-find"
          onKeyDown={(e) => {
            // the find box handles (and marks) its own Escape; this covers the Cancel button
            if (e.key === "Escape" && !e.defaultPrevented) closeFind();
          }}
        >
          <div className="shell-find-backdrop" onClick={closeFind} />
          <div
            ref={findLayer}
            className="shell-find-bar"
            role="dialog"
            aria-label="Find"
            onBlur={(e) => {
              if (!e.currentTarget.contains(e.relatedTarget)) closeFind();
            }}
          >
            {sidebar.find}
            <button type="button" className="btn shell-find-cancel" onClick={closeFind}>
              Cancel
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
