import { memo, useMemo, type ReactElement } from "react";
import { drawnLinks, linkMiddle, linkPath, placeNames, type SelectedLine } from "./linkGeometry";
import type { Layout } from "./layout";
import type { Store } from "./treeStore";

/** Every link with both ends drawn, faint, under the nodes. One path per kind. */
export const LinkLines = memo(function LinkLines({
  layout,
  store,
}: {
  layout: Layout;
  store: Store;
}): ReactElement {
  const { related, blocks } = useMemo(() => {
    const lines = drawnLinks(layout, (id) => store.nodes.get(id));
    const of = (kind: string): string =>
      lines
        .filter((l) => l.kind === kind)
        .map((l) => linkPath(l.from, l.to))
        .join("");
    return { related: of("related"), blocks: of("blocks") };
  }, [layout, store]);
  return (
    <g className="link-lines" aria-hidden="true">
      {related && <path className="link-line related" d={related} />}
      {blocks && <path className="link-line blocks" d={blocks} />}
    </g>
  );
});

/** The selected node's links: bold, an arrow on a block, and a ring round each far end. */
export function SelectedLinks({
  lines,
  k,
}: {
  lines: readonly SelectedLine[];
  /** Zoom bucket: arrows and rings keep their size on screen. */
  k: number;
}): ReactElement {
  return (
    <g className="link-lines selected" aria-hidden="true">
      {lines.map((l) => {
        const m = linkMiddle(l.from, l.to);
        return (
          <g key={l.key} className={`link-sel ${l.kind}`}>
            <path className="link-line" d={linkPath(l.from, l.to)} />
            <circle className="link-end" cx={l.far.x} cy={l.far.y} r={14 / Math.min(k, 1)} />
            {l.kind === "blocks" && (
              <path
                className="link-arrow"
                d="M-7 -6L7 0L-7 6Z"
                transform={`translate(${m.x.toFixed(1)} ${m.y.toFixed(1)}) rotate(${m.deg.toFixed(1)}) scale(${(1 / k).toFixed(4)})`}
              />
            )}
          </g>
        );
      })}
    </g>
  );
}

/** The name of every linked node at its line's far end, upright, above everything else. */
export function LinkNames({
  lines,
  k,
  turn,
}: {
  lines: readonly SelectedLine[];
  k: number;
  turn: number;
}): ReactElement {
  return (
    <g
      className="link-names"
      aria-hidden="true"
      transform={`rotate(${(-turn).toFixed(2)}) scale(${(1 / k).toFixed(6)})`}
    >
      {placeNames(lines, k, turn).map((t) => (
        <g
          key={t.key}
          className={`link-name ${t.kind}`}
          transform={`translate(${t.x.toFixed(1)} ${t.y.toFixed(1)})`}
        >
          <rect x={-t.w / 2} y={-10} width={t.w} height={20} rx={10} />
          <text textAnchor="middle" dy="0.35em">
            {t.name}
          </text>
        </g>
      ))}
    </g>
  );
}
