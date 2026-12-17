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
import { Icon } from "./Icon";
import { PANEL_DEFAULT, PANEL_MIN, PANEL_STEP, usePanelWidth, type PanelWidth } from "./panelWidth";
import {
  AreaItem,
  FocusLine,
  ServerControls,
  ShowSwitches,
  Sidebar,
  ViewIcon,
  visibleViews,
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
}

const PHONE_QUERY = "(max-width: 760px)";

function subscribePhone(onChange: () => void): () => void {
  const mq = window.matchMedia(PHONE_QUERY);
  mq.addEventListener("change", onChange);
  return () => {
    mq.removeEventListener("change", onChange);
  };
}

export function useIsPhone(): boolean {
  return useSyncExternalStore(
    subscribePhone,
    () => window.matchMedia(PHONE_QUERY).matches,
    () => false,
  );
}

/** "Home · updated 4:12 PM" from the server name and the refresh caption. */
export function phoneCaption(server: string | null | undefined, caption: string): string {
  const updated = caption.charAt(0).toLowerCase() + caption.slice(1);
  return [server, updated].filter((s) => s).join(" · ");
}

/** One phone tab: a view link, or the Search button that opens find. */
export type PhoneTab = { kind: "view"; view: ViewName; label: string } | { kind: "search" };

/** The phone tab bar's tabs: the views, with Search before Tracked. */
export function phoneTabs(views: readonly { view: ViewName; label: string }[]): PhoneTab[] {
  const tabs: PhoneTab[] = views.map(({ view, label }) => ({ kind: "view", view, label }));
  const at = tabs.findIndex((t) => t.kind === "view" && t.view === "tracked");
  tabs.splice(at < 0 ? tabs.length : at, 0, { kind: "search" });
  return tabs;
}

/** The phone tab bar: the sidebar's views plus Search, which opens the find overlay. */
function TabBar({
  view,
  links,
  inert,
  searching,
  onSearch,
}: Pick<SidebarProps, "view" | "links"> & {
  inert: boolean;
  searching: boolean;
  onSearch: (opener: HTMLButtonElement) => void;
}): ReactElement {
  const tabs = phoneTabs(visibleViews(links, view));
  return (
    <nav className="shell-tabs" aria-label="View" inert={inert} data-count={tabs.length}>
      {tabs.map((tab) => {
        if (tab.kind === "search") {
          return (
            <button
              key="search"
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
          );
        }
        const { view: v, label } = tab;
        const href = links[v];
        const current = v === view && !searching;
        if (href === null) {
          return (
            <span key={v} className="shell-tab" aria-disabled="true">
              <ViewIcon view={v} />
              {label}
            </span>
          );
        }
        return (
          <a
            key={v}
            className={`shell-tab ${current ? "on" : ""}`}
            href={href}
            aria-current={v === view ? "page" : undefined}
          >
            <ViewIcon view={v} />
            {label}
          </a>
        );
      })}
    </nav>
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
      <FocusLine focus={sidebar.focus} />
      {sidebar.areas.length > 0 && (
        <section className="side-section" aria-labelledby="sheet-areas">
          <h3 id="sheet-areas" className="side-heading">
            Areas
          </h3>
          {sidebar.areas.map((area) => (
            <AreaItem key={area.id} area={area} className="side-item side-area" />
          ))}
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

/**
 * The page frame. Desktop: sidebar | main | docked panel. Phone (≤ 760px): a top bar with
 * the logo, the title and a Filters button that opens the view options as a bottom sheet;
 * main; the panel as a bottom sheet; and a tab bar whose Search tab opens find full screen.
 */
export function Shell({ sidebar, main, panel, phoneTitle, options }: ShellProps): ReactElement {
  const phone = useIsPhone();
  const pw = usePanelWidth();
  const [sheetWanted, setSheetWanted] = useState(false);
  const [findWanted, setFindWanted] = useState(false);
  const sheetOpen = phone && sheetWanted;
  const findOpen = phone && findWanted;
  const covered = sheetOpen || findOpen;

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
          <span className="shell-title-text">{phoneTitle}</span>
          <span className="shell-caption">
            {phoneCaption(sidebar.serverName, sidebar.refresh.caption)}
          </span>
        </div>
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
      </header>

      <div className="shell-side">
        <Sidebar {...sidebar} />
      </div>

      <main className="shell-main" inert={covered}>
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
        onSearch={(opener) => {
          findOpener.current = opener;
          setFindWanted(true);
        }}
      />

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
