import type { ReactElement } from "react";

/** One spoke of the mark: a line out from the hub ring to a coloured node. */
interface Spoke {
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  r: number;
  fill: string;
}

/*
 * The Spokes logo's mark (docs/images/spokes-view-logo-*.svg): seven spokes of different
 * lengths ending in nodes, around a hub ring two-thirds done. Node colours are fixed brand
 * colours so the mark looks the same everywhere; the spokes and ring track follow the theme.
 */
const SPOKES: readonly Spoke[] = [
  { x1: 60, y1: 40, x2: 60, y2: 16, r: 7, fill: "#7aa2f7" },
  { x1: 75.8, y1: 47.7, x2: 91.5, y2: 35.4, r: 6, fill: "#bb9af7" },
  { x1: 79.7, y1: 63.5, x2: 105.3, y2: 68, r: 7, fill: "#9ece6a" },
  { x1: 69.4, y1: 77.7, x2: 77.8, y2: 93.6, r: 6, fill: "#e0af68" },
  { x1: 52.5, y1: 78.5, x2: 43.1, y2: 101.7, r: 7, fill: "#73daca" },
  { x1: 41, y1: 66.2, x2: 22, y2: 72.4, r: 6, fill: "#f7768e" },
  { x1: 43, y1: 49.4, x2: 22.7, y2: 36.7, r: 6.5, fill: "#7dcfff" },
];

/** The Spokes mark: coloured nodes on spokes around a progress-ring hub. Decorative. */
export function BrandMark(): ReactElement {
  return (
    <svg className="brand-mark" viewBox="0 0 120 120" aria-hidden="true" focusable="false">
      {SPOKES.map((s) => (
        <line
          key={`l${String(s.x2)}`}
          className="brand-mark-spoke"
          x1={s.x1}
          y1={s.y1}
          x2={s.x2}
          y2={s.y2}
        />
      ))}
      {SPOKES.map((s) => (
        <circle key={`n${String(s.x2)}`} cx={s.x2} cy={s.y2} r={s.r} fill={s.fill} />
      ))}
      <circle className="brand-mark-track" cx="60" cy="60" r="14" />
      <path className="brand-mark-arc" d="M60 46 A14 14 0 1 1 47.3 66" />
      <circle cx="60" cy="60" r="8" fill="#e0af68" />
    </svg>
  );
}
