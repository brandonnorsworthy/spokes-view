import { useEffect, useState, type ReactElement, type ReactNode } from "react";
import { fetchInfo } from "./api";
import { nudgeText } from "./docs";
import { BrandMark } from "./BrandMark";
import { Icon, type IconName } from "./Icon";
import type { Shown } from "./types";

export type ViewName = "tree" | "backlog" | "kanban" | "tracked";

export interface ViewLinkSet {
  tree: string;
  backlog: string;
  /** Null when the page has no board to link to; the Kanban entry is then disabled. */
  kanban: string | null;
  tracked: string;
}

/** One area in the sidebar and the phone filter sheet: a link (`href`) or a filter (`onPick`). */
export interface SidebarArea {
  id: number;
  title: string;
  /** Colour slot 1..6, drawn as `var(--area-N)`. */
  slot: number;
  count: number;
  href?: string;
  onPick?: () => void;
  active: boolean;
}

export interface RefreshControl {
  onClick: () => void;
  busy: boolean;
  disabled: boolean;
  /** "Updated h:mm", or empty before the first load. */
  caption: string;
}

export interface SidebarProps {
  view: ViewName;
  links: ViewLinkSet;
  /** The find box (a `FindBox`). */
  find: ReactNode;
  areas: SidebarArea[];
  shown: Shown;
  onToggleDone: () => void;
  onToggleDropped: () => void;
  nextOnly: boolean;
  onToggleNext: () => void;
  /** The server picker. */
  server: ReactNode;
  /** The current server's name, for the phone caption ("Home · updated 4:12 PM"). */
  serverName?: string | null;
  refresh: RefreshControl;
}

export const VIEWS: readonly { view: ViewName; label: string; icon: IconName }[] = [
  { view: "tree", label: "Tree", icon: "tree" },
  { view: "backlog", label: "Backlog", icon: "backlog" },
  { view: "kanban", label: "Kanban", icon: "board" },
  { view: "tracked", label: "Tracked", icon: "tracked" },
];

/** The icon for a view, shared by the sidebar and the phone tab bar. */
export function ViewIcon({ view }: { view: ViewName }): ReactElement {
  const icon = VIEWS.find((v) => v.view === view)?.icon ?? "tree";
  return (
    <span className="view-icon" aria-hidden="true">
      <Icon name={icon} size="100%" />
    </span>
  );
}

function RefreshIcon(): ReactElement {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
      <path d="M20 12a8 8 0 1 1-2.6-5.9" strokeLinecap="round" />
      <path d="M20 4v5h-5" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

/** An area as a link or a toggle button, with its colour swatch and count. */
export function AreaItem({
  area,
  className,
}: {
  area: SidebarArea;
  className: string;
}): ReactElement {
  const body = (
    <>
      <span className="area-swatch" style={{ background: `var(--area-${area.slot})` }} />
      <span className="area-title">{area.title}</span>
      <span className="area-count">{area.count}</span>
    </>
  );
  const cls = `${className} ${area.active ? "on" : ""}`;
  if (area.href !== undefined) {
    return (
      <a className={cls} href={area.href} aria-current={area.active ? "true" : undefined}>
        {body}
      </a>
    );
  }
  return (
    <button type="button" className={cls} aria-pressed={area.active} onClick={area.onPick}>
      {body}
    </button>
  );
}

function SwitchRow({
  label,
  checked,
  onToggle,
}: {
  label: string;
  checked: boolean;
  onToggle: () => void;
}): ReactElement {
  return (
    <label className="side-switch">
      <span>{label}</span>
      <input
        type="checkbox"
        role="switch"
        className="switch"
        checked={checked}
        onChange={onToggle}
      />
    </label>
  );
}

export interface ShowSwitchesProps {
  shown: Shown;
  onToggleDone: () => void;
  onToggleDropped: () => void;
  nextOnly: boolean;
  onToggleNext: () => void;
}

/** The Show switches, in the sidebar and the phone's filter sheet. */
export function ShowSwitches({
  shown,
  onToggleDone,
  onToggleDropped,
  nextOnly,
  onToggleNext,
}: ShowSwitchesProps): ReactElement {
  return (
    <>
      <SwitchRow label="Show done" checked={shown.done} onToggle={onToggleDone} />
      <SwitchRow label="Show dropped" checked={shown.dropped} onToggle={onToggleDropped} />
      <SwitchRow label="Only what's next" checked={nextOnly} onToggle={onToggleNext} />
    </>
  );
}

/** The server picker, the refresh button and when the view last changed. */
/** A read-only line: whether the server nudges agents to write roadmaps (nothing if too old). */
function NudgeLine({ name }: { name: string | null | undefined }): ReactElement | null {
  const [got, setGot] = useState<{ name: string; text: string | null } | null>(null);
  useEffect(() => {
    if (!name) return;
    const ctl = new AbortController();
    fetchInfo(name, ctl.signal)
      .then((info) => setGot({ name, text: nudgeText(info) }))
      .catch(() => undefined);
    return () => ctl.abort();
  }, [name]);
  const text = got && got.name === name ? got.text : null;
  return text ? <p className="side-nudge">{text}</p> : null;
}

export function ServerControls({
  server,
  serverName,
  refresh,
}: Pick<SidebarProps, "server" | "serverName" | "refresh">): ReactElement {
  return (
    <>
      <div className="side-server">
        <div className="side-picker">{server}</div>
        <button
          type="button"
          className={`icon-btn refresh ${refresh.busy ? "busy" : ""}`}
          aria-label="Refresh"
          title="Refresh"
          onClick={refresh.onClick}
          disabled={refresh.disabled}
        >
          <RefreshIcon />
        </button>
      </div>
      <p className="side-updated" aria-live="polite">
        {refresh.caption}
      </p>
      <NudgeLine name={serverName} />
    </>
  );
}

/** The left sidebar shared by every page: brand, find, views, areas, show switches, server. */
export function Sidebar({
  view,
  links,
  find,
  areas,
  shown,
  onToggleDone,
  onToggleDropped,
  nextOnly,
  onToggleNext,
  server,
  serverName,
  refresh,
}: SidebarProps): ReactElement {
  return (
    <nav className="side" aria-label="Spokes">
      <a className="side-brand" href={links.tree}>
        <BrandMark />
        <span className="wordmark">
          Spokes <span className="wordmark-accent">View</span>
        </span>
      </a>

      <div className="side-find">{find}</div>

      <section className="side-section" aria-labelledby="side-views">
        <h2 id="side-views" className="side-heading">
          Views
        </h2>
        {VIEWS.map(({ view: v, label }) => {
          const href = links[v];
          if (href === null) {
            return (
              <span key={v} className="side-item" aria-disabled="true">
                <ViewIcon view={v} />
                {label}
              </span>
            );
          }
          return (
            <a
              key={v}
              className={`side-item ${v === view ? "on" : ""}`}
              href={href}
              aria-current={v === view ? "page" : undefined}
            >
              <ViewIcon view={v} />
              {label}
            </a>
          );
        })}
      </section>

      {areas.length > 0 && (
        <section className="side-section" aria-labelledby="side-areas">
          <h2 id="side-areas" className="side-heading">
            Areas
          </h2>
          {areas.map((area) => (
            <AreaItem key={area.id} area={area} className="side-item side-area" />
          ))}
        </section>
      )}

      <section className="side-section side-show" aria-labelledby="side-show">
        <h2 id="side-show" className="side-heading">
          Show
        </h2>
        <ShowSwitches
          shown={shown}
          onToggleDone={onToggleDone}
          onToggleDropped={onToggleDropped}
          nextOnly={nextOnly}
          onToggleNext={onToggleNext}
        />
      </section>

      <div className="side-foot">
        <ServerControls server={server} serverName={serverName} refresh={refresh} />
      </div>
    </nav>
  );
}
