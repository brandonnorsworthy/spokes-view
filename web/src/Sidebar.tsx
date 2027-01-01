import { memo, type ReactElement, type ReactNode } from "react";
import { BrandMark } from "./BrandMark";
import { Icon, type IconName } from "./Icon";
import { QUALITIES, type Level, type Quality } from "./globe/quality";
import { THEMES } from "./globe/themes";
import { NudgeLine } from "./Nudge";
import { VersionLine } from "./Versions";
import type { Shown } from "./types";
import type { ViewLinkSet } from "./viewFocus";

export type { ViewLinkSet };

export type ViewName = "tree" | "backlog" | "kanban" | "roadmap" | "takeaway" | "tracked" | "agent";

/** The node every view is focused on, shown above the views list. */
export interface FocusLabel {
  id: number;
  /** Null until the page knows it. */
  title: string | null;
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
  /** The focused node, or null for the whole tree (the page header names it; not drawn here). */
  focus?: FocusLabel | null;
  /** The find box (a `FindBox`). */
  find: ReactNode;
  areas: SidebarArea[];
  shown: Shown;
  onToggleDone: () => void;
  onToggleDropped: () => void;
  nextOnly: boolean;
  onToggleNext: () => void;
  threeD?: ThreeDSwitch;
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
  { view: "roadmap", label: "Roadmap", icon: "roadmap" },
  { view: "takeaway", label: "Takeaway", icon: "takeaway" },
  { view: "tracked", label: "Tracked", icon: "tracked" },
  { view: "agent", label: "Agent", icon: "agent" },
];

/**
 * The views to list: Roadmap and Takeaway only when the focused node has such a page (or one is
 * open), the rest always.
 */
export function visibleViews(
  links: Pick<ViewLinkSet, "roadmap" | "takeaway">,
  current: ViewName,
): typeof VIEWS {
  return VIEWS.filter(
    (v) =>
      (v.view !== "roadmap" || links.roadmap !== null || current === "roadmap") &&
      (v.view !== "takeaway" || links.takeaway !== null || current === "takeaway"),
  );
}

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

/** The area links; redrawn only when an area really changed (pages rebuild the array each render). */
export const AreaList = memo(
  function AreaList({
    areas,
    className,
  }: {
    areas: readonly SidebarArea[];
    className: string;
  }): ReactElement {
    return (
      <>
        {areas.map((area) => (
          <AreaItem key={area.id} area={area} className={className} />
        ))}
      </>
    );
  },
  (a, b) =>
    a.className === b.className &&
    a.areas.length === b.areas.length &&
    a.areas.every((x, i) => {
      const y = b.areas[i];
      return (
        y !== undefined &&
        x.id === y.id &&
        x.title === y.title &&
        x.slot === y.slot &&
        x.count === y.count &&
        x.href === y.href &&
        x.active === y.active &&
        x.onPick === y.onPick
      );
    }),
);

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
  problem = null,
  under = false,
}: {
  label: string;
  checked: boolean;
  onToggle: () => void;
  /** Why it cannot be turned on; it is then greyed out. */
  problem?: string | null;
  /** Belongs to the switch above it. */
  under?: boolean;
}): ReactElement {
  return (
    <label className={`side-switch ${problem ? "off" : ""} ${under ? "under" : ""}`}>
      <span>
        {label}
        {problem && <small className="side-switch-why">{problem}</small>}
      </span>
      <input
        type="checkbox"
        role="switch"
        className="switch"
        checked={checked}
        disabled={problem !== null}
        onChange={onToggle}
      />
    </label>
  );
}

/** The 3D globe's switch, on the tree page only. */
export interface ThreeDSwitch {
  on: boolean;
  /** Why this browser cannot show it, or null. */
  problem: string | null;
  onToggle: () => void;
  quality: Quality;
  onQuality: (quality: Quality) => void;
  theme: string;
  onTheme: (theme: string) => void;
  motion: boolean;
  onMotion: (motion: boolean) => void;
  /** The level Auto is using, once it runs. */
  level: Level | null;
}

export interface ShowSwitchesProps {
  shown: Shown;
  onToggleDone: () => void;
  onToggleDropped: () => void;
  nextOnly: boolean;
  onToggleNext: () => void;
  threeD?: ThreeDSwitch | undefined;
}

/** The Show switches, in the sidebar and the phone's filter sheet. */
export function ShowSwitches({
  shown,
  onToggleDone,
  onToggleDropped,
  nextOnly,
  onToggleNext,
  threeD,
}: ShowSwitchesProps): ReactElement {
  return (
    <>
      <SwitchRow label="Show done" checked={shown.done} onToggle={onToggleDone} />
      <SwitchRow label="Show dropped" checked={shown.dropped} onToggle={onToggleDropped} />
      <SwitchRow label="Only what's next" checked={nextOnly} onToggle={onToggleNext} />
      {threeD && (
        <SwitchRow
          label="3D globe"
          checked={threeD.on}
          onToggle={threeD.onToggle}
          problem={threeD.problem}
        />
      )}
      {threeD?.on && THEMES.length > 1 && <ThemePicker threeD={threeD} />}
      {threeD?.on && <QualityPicker threeD={threeD} />}
      {threeD?.on && (
        <SwitchRow
          label="3D motion"
          checked={threeD.motion}
          onToggle={() => threeD.onMotion(!threeD.motion)}
          under
        />
      )}
    </>
  );
}

function ThemePicker({ threeD }: { threeD: ThreeDSwitch }): ReactElement {
  return (
    <label className="side-quality stacked">
      <span>3D theme</span>
      <select value={threeD.theme} onChange={(e) => threeD.onTheme(e.target.value)}>
        {THEMES.map((t) => (
          <option key={t.id} value={t.id}>
            {t.label}
          </option>
        ))}
      </select>
    </label>
  );
}

function QualityPicker({ threeD }: { threeD: ThreeDSwitch }): ReactElement {
  const { quality, level, onQuality } = threeD;
  const using = QUALITIES.find((q) => q.value === level)?.label.toLowerCase();
  return (
    <label className="side-quality">
      <span>3D quality</span>
      <select
        value={quality}
        onChange={(e) => {
          const next = QUALITIES.find((q) => q.value === e.target.value);
          if (next) onQuality(next.value);
        }}
      >
        {QUALITIES.map((q) => (
          <option key={q.value} value={q.value}>
            {q.value === "auto" && quality === "auto" && using ? `Auto (${using})` : q.label}
          </option>
        ))}
      </select>
    </label>
  );
}

/** The server picker, the refresh button, when the view last changed and the nudges setting. */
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
      <div className="side-status">
        <p className="side-updated" aria-live="polite">
          {refresh.caption}
        </p>
        <VersionLine serverName={serverName} />
        <NudgeLine name={serverName} tick={refresh.caption} />
      </div>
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
  threeD,
  server,
  serverName,
  refresh,
}: SidebarProps): ReactElement {
  return (
    <nav className="side" aria-label="Spokes">
      <a className="side-brand" href={links.home} aria-label="Spokes View, whole tree">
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
        {visibleViews(links, view).map(({ view: v, label }) => {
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
          <AreaList areas={areas} className="side-item side-area" />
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
          threeD={threeD}
        />
      </section>

      <div className="side-foot">
        <ServerControls server={server} serverName={serverName} refresh={refresh} />
      </div>
    </nav>
  );
}
