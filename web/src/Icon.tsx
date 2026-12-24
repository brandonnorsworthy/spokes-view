import type { ReactElement } from "react";

// Line icons on a 16x16 grid, drawn like TypeIcon so they sit with the type chips.
const PATHS = {
  tree: (
    <>
      <circle cx="8" cy="8" r="2" />
      <path d="M8 6V2M8 10v4M6 8H2M10 8h4M9.4 6.6 12 4M6.6 9.4 4 12" />
    </>
  ),
  board: (
    <>
      <rect x="1.5" y="2" width="3.5" height="12" rx="1" />
      <rect x="6.25" y="2" width="3.5" height="8" rx="1" />
      <rect x="11" y="2" width="3.5" height="10" rx="1" />
    </>
  ),
  backlog: <path d="M2 3h12M4.5 8H14M7 13h7" />,
  // A bookmark: the nodes you follow.
  tracked: <path d="M4 1.8h8v12.4l-4-3-4 3Z" />,
  search: (
    <>
      <circle cx="7" cy="7" r="4.5" />
      <path d="m10.5 10.5 3.5 3.5" />
    </>
  ),
  // A winding route from a start dot to a flag: the roadmap page.
  roadmap: (
    <>
      <circle cx="3.5" cy="12.5" r="1.6" />
      <path d="M5.1 12.5H10a2.5 2.5 0 0 0 0-5H6a2.5 2.5 0 0 1 0-5h5.5" />
      <path d="M10.5 .8 12.6 2.5 10.5 4.2" />
    </>
  ),
  // A lightbulb: the takeaway page.
  takeaway: (
    <>
      <path d="M8 1.5a4.5 4.5 0 0 0-2.7 8.1c.4.3.7.8.7 1.3v.6h4v-.6c0-.5.3-1 .7-1.3A4.5 4.5 0 0 0 8 1.5Z" />
      <path d="M6.5 13.6h3M7.2 15h1.6" />
    </>
  ),
  // A small robot head: what the Agent view shows (what a model sees).
  agent: (
    <>
      <rect x="2.5" y="4.5" width="11" height="8.5" rx="2.5" />
      <path d="M5.8 8.6h.01M10.2 8.6h.01M8 2.2v2.3" />
    </>
  ),
  lock: (
    <>
      <rect x="3" y="7" width="10" height="7" rx="1.8" />
      <path d="M5.2 7V5a2.8 2.8 0 0 1 5.6 0v2" />
    </>
  ),
  play: <path d="M5 3v10l8-5Z" />,
  chevron: <path d="m6 3.5 4.5 4.5L6 12.5" />,
  options: <path d="M2 3.5h12M4.5 8h7M7 12.5h2" />,
  // Two sliders: the Options button of the phone's Board toolbar.
  sliders: (
    <>
      <path d="M2 4h7M12 4h2M2 12h2M7 12h7" />
      <circle cx="10.5" cy="4" r="1.5" />
      <circle cx="5.5" cy="12" r="1.5" />
    </>
  ),
  chevdown: <path d="m4 6 4 4 4-4" />,
  check: <path d="m3 8.5 3 3 7-7" />,
  dot: <circle cx="8" cy="8" r="3" />,
  more: (
    <>
      <circle cx="3" cy="8" r="0.8" />
      <circle cx="8" cy="8" r="0.8" />
      <circle cx="13" cy="8" r="0.8" />
    </>
  ),
  close: <path d="m4 4 8 8M12 4l-8 8" />,
  copy: (
    <>
      <rect x="5" y="5" width="9" height="9" rx="2" />
      <path d="M11 5V3.5A1.5 1.5 0 0 0 9.5 2h-6A1.5 1.5 0 0 0 2 3.5v6A1.5 1.5 0 0 0 3.5 11H5" />
    </>
  ),
  link: (
    <path d="M7 9a3 3 0 0 0 4.2 0l2-2a3 3 0 0 0-4.2-4.2l-.7.7M9 7a3 3 0 0 0-4.2 0l-2 2a3 3 0 0 0 4.2 4.2l.7-.7" />
  ),
  expand: <path d="M8 2v12M5 5l3-3 3 3M5 11l3 3 3-3" />,
  collapse: <path d="M8 2v4M8 10v4M5 3l3 3 3-3M5 13l3-3 3 3M2 8h12" />,
  // A chevron against a bar: shrink a column to its edge, and the mirror to bring it back.
  fold: <path d="M11 4 7 8l4 4M4 3v10" />,
  unfold: <path d="M5 4l4 4-4 4M12 3v10" />,
  details: (
    <>
      <rect x="2" y="2" width="12" height="12" rx="2.5" />
      <path d="M5 6h6M5 9h6M5 12h3" />
    </>
  ),
  star: <path d="m8 1.8 1.9 4 4.3.5-3.2 3 .9 4.3L8 11.6l-3.9 2 .9-4.3-3.2-3 4.3-.5Z" />,
  pencil: <path d="m10.5 2.5 3 3-8 8L2 14l.5-3.5Z" />,
  focus: (
    <>
      <circle cx="8" cy="8" r="2.5" />
      <path d="M2 5V3a1 1 0 0 1 1-1h2M11 2h2a1 1 0 0 1 1 1v2M14 11v2a1 1 0 0 1-1 1h-2M5 14H3a1 1 0 0 1-1-1v-2" />
    </>
  ),
} as const;

export type IconName = keyof typeof PATHS;

/** An icon's strokes, to draw inside an SVG of your own (the tree's labels). */
export function iconPaths(name: IconName): ReactElement {
  return PATHS[name];
}

/** A small line icon, coloured by the surrounding text. */
export function Icon({ name, size = "1.15em" }: { name: IconName; size?: string }): ReactElement {
  return (
    <svg
      className={`icon icon-${name}`}
      width={size}
      height={size}
      viewBox="0 0 16 16"
      aria-hidden="true"
      focusable="false"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.6}
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      {PATHS[name]}
    </svg>
  );
}
