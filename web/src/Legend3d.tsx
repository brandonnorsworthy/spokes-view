import type { ReactElement, ReactNode } from "react";
import {
  MARKER_LEGEND,
  NODE_TYPES,
  REFINEMENTS,
  REFINEMENT_LABEL,
  STATUS_LABEL,
  TYPE_LABEL,
} from "./format";
import { Icon } from "./Icon";
import { TypeIcon } from "./TypeIcon";

const Row = ({ sign, children }: { sign: ReactNode; children: ReactNode }): ReactElement => (
  <li>
    {sign}
    {children}
  </li>
);

/** A node as a point of light, with anything drawn round it. */
function Point({ cls = "s-open", r = 3.5, children }: PointProps): ReactElement {
  return (
    <svg width="16" height="16" aria-hidden="true">
      <circle className={`legend-shape ${cls}`} cx="8" cy="8" r={r} />
      {children}
    </svg>
  );
}
interface PointProps {
  cls?: string;
  r?: number;
  children?: ReactNode;
}

const Ring = ({ cls, r = 6.5 }: { cls: string; r?: number }): ReactElement => (
  <circle className={cls} cx="8" cy="8" r={r} />
);

/** What the 3D globe shows, in place of the 2D map's legend. */
export function Legend3d(): ReactElement {
  return (
    <>
      <h4>Colour</h4>
      <ul>
        <Row sign={<Point cls="legend-area" r={4.5} />}>open: the colour of its area</Row>
        {(["in_progress", "waiting", "done", "dropped"] as const).map((s) => (
          <Row key={s} sign={<Point cls={`s-${s}`} r={4.5} />}>
            {STATUS_LABEL[s]}
          </Row>
        ))}
        <Row
          sign={
            <Point cls="legend-alert" r={4}>
              <circle className="alert-dot" cx="12.5" cy="3.5" r="2.6" />
            </Point>
          }
        >
          red, with a red dot: needs you (question, stalled, overdue)
        </Row>
        <Row sign={<Point cls="s-open deferred" r={4.5} />}>faded: deferred</Row>
      </ul>
      <h4>Size and rings</h4>
      <ul>
        <Row sign={<Point cls="legend-area" r={7} />}>area or epic: larger than other to-dos</Row>
        <Row
          sign={
            <svg width="16" height="16" aria-hidden="true">
              <circle className="legend-track" cx="8" cy="8" r="5.5" />
              <circle
                className="legend-arc"
                cx="8"
                cy="8"
                r="5.5"
                transform="rotate(-90 8 8)"
                strokeDasharray="13 35"
              />
            </svg>
          }
        >
          has steps: the green arc is the share done
        </Row>
        <Row
          sign={
            <Point>
              <Ring cls="legend-next" />
            </Point>
          }
        >
          next step of an ordered parent
        </Row>
        {[1, 2, 3, 4].map((p) => (
          <Row
            key={p}
            sign={
              <Point>
                <Ring cls={`prio p${String(p)} own`} />
              </Point>
            }
          >
            priority {p}
          </Row>
        ))}
        <Row
          sign={
            <Point>
              <Ring cls="prio p2 inherited" />
            </Point>
          }
        >
          dashed: priority from above it
        </Row>
        <Row
          sign={
            <Point>
              <Ring cls="legend-halo" />
            </Point>
          }
        >
          collapsed, with <b>+N</b> hidden beneath
        </Row>
      </ul>
      <p className="small muted">Rings show once a node is large enough: zoom in.</p>
      <h4>Before a name: refinement</h4>
      <ul>
        {REFINEMENTS.map((r) => (
          <Row key={r} sign={<span className={`refinement-dot st-${r}`} aria-hidden="true" />}>
            {REFINEMENT_LABEL[r]}
          </Row>
        ))}
      </ul>
      <h4>Before a name: type and pages</h4>
      <ul>
        {NODE_TYPES.map((t) => (
          <Row
            key={t}
            sign={
              <span className="legend-glyph" style={{ color: `var(--t-${t})` }}>
                <TypeIcon type={t} />
              </span>
            }
          >
            {TYPE_LABEL[t]}
          </Row>
        ))}
        {(["roadmap", "takeaway"] as const).map((kind) => (
          <Row
            key={kind}
            sign={
              <span className={`legend-glyph doc-ind-${kind}`}>
                <Icon name={kind} size="14px" />
              </span>
            }
          >
            has a {kind} page
          </Row>
        ))}
      </ul>
      <h4>After a name</h4>
      <ul>
        {MARKER_LEGEND.map((m) => (
          <Row key={m.key} sign={<span className={`marker ${m.cls} legend-glyph`}>{m.glyph}</span>}>
            {m.title}
          </Row>
        ))}
      </ul>
      <h4>Links</h4>
      <ul>
        {(["related", "blocks"] as const).map((kind) => (
          <Row
            key={kind}
            sign={
              <svg width="26" height="16" aria-hidden="true">
                <path className={`link-line ${kind} legend-link solid`} d="M1 8H25" />
                {kind === "blocks" && (
                  <path className="link-arrow" d="M-5 -4L5 0L-5 4Z" transform="translate(14 8)" />
                )}
              </svg>
            }
          >
            {kind === "related" ? "related items" : "the first blocks the second"}
          </Row>
        ))}
      </ul>
      <p className="small muted">
        Links show on the node you point at or select. Drag to turn, scroll or pinch to zoom, click
        a node for details. Click its +/− badge, double-click, or press Space to expand or collapse.
      </p>
    </>
  );
}
