import type { ReactElement, ReactNode } from "react";
import { Icon } from "./Icon";
import { TypeChip, RefinementChip } from "./TypeRefinementChips";
import { NODE_TYPES, REFINEMENTS } from "./format";
import {
  guideLines,
  lanesOf,
  lineKind,
  linkSegments,
  metaOf,
  parseChildren,
  parseGet,
  parseNext,
  parseRecent,
  parseSearch,
  type NextItem,
} from "./agent";
import type { NodeType, Refinement } from "./types";

type Open = (id: number) => void;

const asType = (t: string | null): NodeType | null => NODE_TYPES.find((x) => x === t) ?? null;
const asRef = (r: string | null): Refinement | null => REFINEMENTS.find((x) => x === r) ?? null;

/** A `SPOKE-n` that opens that node's details. */
function IdLink({ id, onOpen }: { id: number; onOpen: Open }): ReactElement {
  return (
    <button
      type="button"
      className="ag-idlink"
      data-open={id}
      onClick={() => {
        onOpen(id);
      }}
    >
      SPOKE-{id}
    </button>
  );
}

/** Text with every `SPOKE-n` turned into a link. */
export function Linked({ text, onOpen }: { text: string; onOpen: Open }): ReactElement {
  return (
    <>
      {linkSegments(text).map((s, i) =>
        s.id === undefined ? (
          <span key={i}>{s.text}</span>
        ) : (
          <IdLink key={i} id={s.id} onOpen={onOpen} />
        ),
      )}
    </>
  );
}

function PrioChip({ p }: { p: number | null }): ReactElement | null {
  return p === null ? null : <span className={`chip prio-chip p${String(p)}`}>P{p}</span>;
}

/** Priority, type, refinement and the other words as chips. */
function MetaChips({ words }: { words: readonly string[] }): ReactElement {
  const m = metaOf(words);
  const type = asType(m.type);
  const ref = asRef(m.ref);
  return (
    <>
      <PrioChip p={m.p} />
      {type && <TypeChip type={type} />}
      {ref && <RefinementChip refinement={ref} />}
      {m.rest.map((w, i) => (
        <span key={i} className="chip">
          {w}
        </span>
      ))}
    </>
  );
}

function Card({
  id,
  onOpen,
  children,
}: {
  id: number;
  onOpen: Open;
  children: ReactNode;
}): ReactElement {
  return (
    <div
      className="ag-card"
      role="button"
      tabIndex={0}
      data-open={id}
      onClick={() => {
        onOpen(id);
      }}
      onKeyDown={(e) => {
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          onOpen(id);
        }
      }}
    >
      {children}
    </div>
  );
}

function NextCard({ it, onOpen }: { it: NextItem; onOpen: Open }): ReactElement {
  const type = asType(it.type);
  const ref = asRef(it.ref);
  const extra = metaOf(it.meta).rest;
  return (
    <Card id={it.id} onOpen={onOpen}>
      <div className="ag-card-top">
        <span className="mono ag-id">SPOKE-{it.id}</span>
        {type && <TypeChip type={type} />}
        {ref && <RefinementChip refinement={ref} />}
        {it.section !== "UP NEXT" && (
          <span className="chip ag-sec">{it.section.toLowerCase()}</span>
        )}
        {extra.map((w, i) => (
          <span key={i} className="chip">
            {w}
          </span>
        ))}
        {it.prog && <span className="mono ag-prog">{it.prog}</span>}
      </div>
      <div className="ag-card-title">{it.title}</div>
      {it.held && <div className="ag-card-sub">{it.held}</div>}
      {it.step && (
        <button
          type="button"
          className="ag-step"
          onClick={(e) => {
            e.stopPropagation();
            if (it.step) onOpen(it.step.id);
          }}
        >
          → SPOKE-{it.step.id} {it.step.title}
        </button>
      )}
    </Card>
  );
}

function RenderNext({ text, onOpen }: { text: string; onOpen: Open }): ReactElement {
  const p = parseNext(text);
  if (p.empty) {
    return (
      <div className="ag-empty">
        <span className="ag-empty-icon" aria-hidden="true">
          <Icon name="tracked" size="1.6rem" />
        </span>
        <strong>Empty queue</strong>
        <p>{p.empty}</p>
      </div>
    );
  }
  return (
    <>
      <div className="ag-lanes">
        {lanesOf(p).map((lane) => (
          <section key={lane.label} className="ag-lane">
            <header>
              <span className={`ag-dot ${lane.p ? `p${String(lane.p)}` : ""}`} />
              <span className="ag-lane-name">{lane.label}</span>
              <span className="ag-count">{lane.items.length}</span>
            </header>
            <div className="ag-lane-body">
              {lane.items.map((it) => (
                <NextCard key={it.id} it={it} onOpen={onOpen} />
              ))}
            </div>
          </section>
        ))}
      </div>
      {p.footer.length > 0 && (
        <p className="ag-note">{p.footer.map((f) => f.replace(/[()]/g, "")).join(" · ")}</p>
      )}
      {p.hints.length > 0 && (
        <div className="ag-hint">
          <b>Next:</b> {p.hints.join(" ")}
        </div>
      )}
    </>
  );
}

function RenderSearch({ text, onOpen }: { text: string; onOpen: Open }): ReactElement {
  const s = parseSearch(text);
  return (
    <>
      <div className="ag-note ag-note-top">{s.head}</div>
      <div className="ag-stack">
        {s.items.map((it) => (
          <Card key={it.id} id={it.id} onOpen={onOpen}>
            <div className="ag-card-top">
              <span className="mono ag-id">SPOKE-{it.id}</span>
              <MetaChips words={it.meta.split(" ").filter((w) => w !== "")} />
            </div>
            <div className="ag-card-title">{it.title}</div>
            {it.path && (
              <div className="ag-card-sub">in {it.path.replace(/\s*\(SPOKE-\d+\)/g, "")}</div>
            )}
            {it.why && <div className="ag-card-sub ag-why">{it.why}</div>}
          </Card>
        ))}
      </div>
      {s.notes.length > 0 && (
        <p className="ag-note">
          {s.notes.map((n, i) => (
            <span key={i}>
              {n.replace(/[()]/g, "")}
              <br />
            </span>
          ))}
        </p>
      )}
    </>
  );
}

function RenderGet({ text, onOpen }: { text: string; onOpen: Open }): ReactElement {
  const g = parseGet(text);
  if (!g) {
    return <pre className="ag-plain">{text}</pre>;
  }
  const kids = parseChildren(text);
  return (
    <>
      <div className="ag-detail">
        {g.path.length > 0 && (
          <div className="ag-path">
            {g.path.map((c, i) => (
              <span key={i}>
                {i > 0 && " / "}
                {c.id === null ? (
                  c.title
                ) : (
                  <button
                    type="button"
                    className="ag-pathbtn"
                    onClick={() => {
                      if (c.id !== null) onOpen(c.id);
                    }}
                  >
                    {c.title}
                  </button>
                )}
              </span>
            ))}
          </div>
        )}
        <div className="ag-detail-title">{g.title}</div>
        <div className="ag-chips">
          <span className="chip">{g.kind}</span>
          <MetaChips words={g.meta} />
        </div>
        {g.facts.length > 0 && <div className="ag-card-sub">{g.facts.join(" · ")}</div>}
        <button
          type="button"
          className="btn ag-open"
          onClick={() => {
            onOpen(g.id);
          }}
        >
          Open details
        </button>
      </div>
      {kids.length > 0 && (
        <>
          <h4 className="ag-h">Outline · {kids.length}</h4>
          <div className="ag-list">
            {kids.map((k) => (
              <button
                key={k.id}
                type="button"
                className="ag-row"
                style={{ paddingLeft: `calc(var(--sp-3) + ${String(k.depth * 16)}px)` }}
                onClick={() => {
                  onOpen(k.id);
                }}
              >
                <span className={`status-dot s-${k.status}`} aria-hidden="true" />
                <span className="ag-row-body">
                  <span className="ag-row-title">{k.title}</span>
                  <span className="mono ag-row-meta">
                    SPOKE-{k.id} {k.status} {k.meta}
                    {k.isNext && <b className="ag-next"> next</b>}
                  </span>
                </span>
              </button>
            ))}
          </div>
        </>
      )}
      {g.hints.length > 0 && (
        <div className="ag-hint">
          <b>Next:</b> <Linked text={g.hints.join(" ")} onOpen={onOpen} />
        </div>
      )}
    </>
  );
}

function RenderRecent({ text, onOpen }: { text: string; onOpen: Open }): ReactElement {
  const items = parseRecent(text);
  if (items.length === 0) return <pre className="ag-plain">{text}</pre>;
  return (
    <div className="ag-stack">
      {items.map((it) => (
        <Card key={it.id} id={it.id} onOpen={onOpen}>
          <div className="ag-card-top">
            <span className="mono ag-id">SPOKE-{it.id}</span>
            <span className="ag-when">{it.when}</span>
          </div>
          <div className="ag-card-title">{it.title}</div>
          {it.path && <div className="ag-card-sub">in {it.path}</div>}
        </Card>
      ))}
    </div>
  );
}

function RenderGuide({ text, onOpen }: { text: string; onOpen: Open }): ReactElement {
  return (
    <div className="ag-guide">
      {guideLines(text).map((l, i) => {
        if (l.kind === "blank") return null;
        if (l.kind === "heading") return <h4 key={i}>{l.text}</h4>;
        return (
          <p key={i} className={l.kind === "code" ? "ag-guide-code" : ""}>
            <Linked text={l.text} onOpen={onOpen} />
          </p>
        );
      })}
    </div>
  );
}

/** The red card for a tool refusal (`is_error`) or a failed call. */
export function ErrorReply({ title, text }: { title: string; text: string }): ReactElement {
  return (
    <div className="ag-error" role="alert">
      <strong>{title}</strong>
      <pre>{text}</pre>
    </div>
  );
}

/** A clean rendering of the reply a model would get from `tool`. */
export function Rendered({
  tool,
  text,
  isError,
  onOpen,
}: {
  tool: string;
  text: string;
  isError: boolean;
  onOpen: Open;
}): ReactElement {
  if (isError) return <ErrorReply title="Spokes refused this call" text={text} />;
  switch (tool) {
    case "next":
      return <RenderNext text={text} onOpen={onOpen} />;
    case "search":
      return <RenderSearch text={text} onOpen={onOpen} />;
    case "get":
      return <RenderGet text={text} onOpen={onOpen} />;
    case "recent":
      return <RenderRecent text={text} onOpen={onOpen} />;
    case "guide":
      return <RenderGuide text={text} onOpen={onOpen} />;
    default:
      return <pre className="ag-plain">{text}</pre>;
  }
}

/** The exact reply text, with every `SPOKE-n` a link and hints and headers coloured. */
export function RawText({ text, onOpen }: { text: string; onOpen: Open }): ReactElement {
  return (
    <pre className="ag-raw nowrap">
      {text.split("\n").map((line, i, all) => (
        <span key={i} className={`ag-line-${lineKind(line)}`}>
          <Linked text={line} onOpen={onOpen} />
          {i < all.length - 1 ? "\n" : ""}
        </span>
      ))}
    </pre>
  );
}

/** Loading placeholder. */
export function Skeleton({ rows = 4 }: { rows?: number }): ReactElement {
  return (
    <div className="ag-skel" aria-busy="true" aria-label="Loading">
      {Array.from({ length: rows }, (_, i) => (
        <div key={i} className="ag-skel-card">
          <div className="ag-skel-bar short" />
          <div className={`ag-skel-bar ${i % 2 ? "mid" : "long"}`} />
          <div className="ag-skel-bar third" />
        </div>
      ))}
    </div>
  );
}
