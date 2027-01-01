import { useEffect, useState, type ReactElement } from "react";
import { BottomSheet } from "./BottomSheet";
import { formatInstant, spokeId } from "./format";
import { Icon } from "./Icon";
import { CHANGES } from "./replay";
import { useIsPhone } from "./Shell";

export const SPEEDS = [1, 4, 16] as const;
export type Speed = (typeof SPEEDS)[number];

export interface ReplayBarProps {
  /** What is being replayed, e.g. "SPOKE-5 Spokes" or "the whole tree". */
  scope: string;
  /** Steps played so far (0 = before the first). */
  step: number;
  total: number;
  playing: boolean;
  speed: Speed;
  /** When the step just played happened (RFC 3339), and who did it. */
  at: string | null;
  agent: string | null;
  caption: string;
  firstAt: string | null;
  timeZone: string;
  truncated: boolean;
  onStep: (step: number) => void;
  onPlay: (playing: boolean) => void;
  onSpeed: (speed: Speed) => void;
  /** Keep the full (blurred) glow at 4× and 16× too; it costs frames on slow machines. Null where
   *  there is no such choice. */
  fullGlow: boolean | null;
  onFullGlow: (on: boolean) => void;
  onExit: () => void;
}

const TRUNCATED_NOTE =
  "This history is very large: only its first part was loaded, so the replay ends early.";

function isTyping(target: EventTarget | null): boolean {
  const el = target as HTMLElement | null;
  if (!el) return false;
  const tag = el.tagName;
  // The scrubber handles its own arrow keys.
  return tag === "INPUT" || tag === "SELECT" || tag === "TEXTAREA" || el.isContentEditable;
}

/** A key pressed inside a dialog (a sheet, find) belongs to that dialog. */
function inDialog(target: EventTarget | null): boolean {
  return target instanceof Element && target.closest('[role="dialog"]') !== null;
}

/**
 * The replay controls over the tree. Desktop: a floating bar at the top with every
 * control. Phone: a bar docked above the tab bar; jumps, the speed list, the glow switch
 * and the colour key are in a sheet behind "more".
 */
export function ReplayBar(p: ReplayBarProps): ReactElement {
  const { step, total, playing, onStep, onPlay, onExit } = p;
  const phone = useIsPhone();
  const [moreOpen, setMoreOpen] = useState(false);

  // Space plays and pauses, arrows step, Home and End jump; Escape leaves replay.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (moreOpen || isTyping(e.target) || inDialog(e.target)) return;
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      if ((e.target as Element | null)?.closest("[data-id]") && e.key === " ") return;
      if (e.key === " ") {
        e.preventDefault();
        onPlay(!playing);
      } else if (e.key === "ArrowRight") {
        onPlay(false);
        onStep(Math.min(total, step + 1));
      } else if (e.key === "ArrowLeft") {
        onPlay(false);
        onStep(Math.max(0, step - 1));
      } else if (e.key === "Home") {
        onPlay(false);
        onStep(0);
      } else if (e.key === "End") {
        onPlay(false);
        onStep(total);
      } else if (e.key === "Escape") {
        e.stopImmediatePropagation();
        onExit();
      }
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [step, total, playing, moreOpen, onStep, onPlay, onExit]);

  const when = p.at
    ? formatInstant(p.at, p.timeZone)
    : p.firstAt
      ? `before ${formatInstant(p.firstAt, p.timeZone)}`
      : "";
  if (phone) return <PhoneBar p={p} when={when} moreOpen={moreOpen} setMoreOpen={setMoreOpen} />;
  const what = step === 0 ? "the start" : p.caption;
  return (
    <section className="replay" aria-label="Replay">
      <div className="replay-row">
        <span className="replay-title">
          Replay · <strong>{p.scope}</strong>
        </span>
        <div className="replay-controls" role="group" aria-label="Playback">
          <button
            type="button"
            className="icon-btn replay-glyph"
            title="Back to the start (Home)"
            aria-label="Back to the start"
            onClick={() => {
              onPlay(false);
              onStep(0);
            }}
            disabled={step === 0}
          >
            ⏮
          </button>
          <button
            type="button"
            className="icon-btn replay-glyph"
            title="Step back (←)"
            aria-label="Step back"
            onClick={() => {
              onPlay(false);
              onStep(Math.max(0, step - 1));
            }}
            disabled={step === 0}
          >
            ◀
          </button>
          <PlayButton p={p} className="icon-btn replay-glyph replay-play" />
          <button
            type="button"
            className="icon-btn replay-glyph"
            title="Step forward (→)"
            aria-label="Step forward"
            onClick={() => {
              onPlay(false);
              onStep(Math.min(total, step + 1));
            }}
            disabled={step >= total}
          >
            ▶❘
          </button>
          <button
            type="button"
            className="icon-btn replay-glyph"
            title="Jump to now (End)"
            aria-label="Jump to now"
            onClick={() => {
              onPlay(false);
              onStep(total);
            }}
            disabled={step >= total}
          >
            ⏭
          </button>
          <label className="replay-speed">
            <span className="sr-only">Speed</span>
            <select
              value={p.speed}
              onChange={(e) => {
                const v = SPEEDS.find((s) => String(s) === e.target.value);
                if (v) p.onSpeed(v);
              }}
            >
              {SPEEDS.map((s) => (
                <option key={s} value={s}>
                  {s}×
                </option>
              ))}
            </select>
          </label>
        </div>
        <button type="button" className="btn" onClick={onExit} title="Back to the live tree (Esc)">
          Exit replay
        </button>
      </div>
      <Scrubber p={p} when={when} />
      <div className="replay-caption" aria-live={playing ? "off" : "polite"}>
        <span className="replay-pos">
          {String(step)}/{String(total)}
        </span>
        <span className="replay-when">{when}</span>
        {p.agent && <span className="replay-agent">{p.agent}</span>}
        <span className="replay-what" title={what}>
          {what}
        </span>
      </div>
      <div className="replay-foot">
        <GlowKey />
        {p.fullGlow !== null && (
          <label
            className="replay-option"
            title="The blurred glow at 4× and 16× too. It can make playback choppy on slower machines."
          >
            <input
              type="checkbox"
              role="switch"
              className="switch"
              checked={p.fullGlow}
              onChange={(e) => p.onFullGlow(e.target.checked)}
            />
            Full glow at 4×/16×
          </label>
        )}
      </div>
      {p.truncated && <div className="replay-note">{TRUNCATED_NOTE}</div>}
    </section>
  );
}

/** Play or pause; playing again from the end starts over. */
function PlayButton({ p, className }: { p: ReplayBarProps; className: string }): ReactElement {
  const { step, total, playing, onStep, onPlay } = p;
  return (
    <button
      type="button"
      className={className}
      title={playing ? "Pause (Space)" : "Play (Space)"}
      aria-label={playing ? "Pause" : "Play"}
      onClick={() => {
        if (!playing && step >= total) onStep(0);
        onPlay(!playing);
      }}
      disabled={total === 0}
    >
      {playing ? "⏸" : "▶"}
    </button>
  );
}

function Scrubber({ p, when }: { p: ReplayBarProps; when: string }): ReactElement {
  return (
    <input
      className="replay-scrub"
      type="range"
      min={0}
      max={p.total}
      step={1}
      value={p.step}
      aria-label="Position in the history"
      aria-valuetext={`step ${String(p.step)} of ${String(p.total)}${when ? `, ${when}` : ""}`}
      onChange={(e) => {
        p.onPlay(false);
        p.onStep(Number(e.target.value));
      }}
    />
  );
}

function GlowKey(): ReactElement {
  return (
    <ul className="replay-key" aria-label="Glow colours">
      {CHANGES.map((c) => (
        <li key={c.change}>
          <span className={`key-dot c-${c.change}`} aria-hidden="true" />
          {c.label}
        </li>
      ))}
    </ul>
  );
}

/**
 * The phone's bar: docked above the tab bar, with a scrubber and big touch targets. What
 * does not fit (jump to start or end, the speed list, the glow switch, the colour key) is
 * in a sheet behind the "more" button.
 */
function PhoneBar({
  p,
  when,
  moreOpen,
  setMoreOpen,
}: {
  p: ReplayBarProps;
  when: string;
  moreOpen: boolean;
  setMoreOpen: (open: boolean) => void;
}): ReactElement {
  const { step, total, playing, onStep, onPlay } = p;
  const what = step === 0 ? "the start" : p.caption;
  const line = [what, when, p.agent].filter((x): x is string => !!x).join(" · ");
  const nextSpeed = SPEEDS[(SPEEDS.indexOf(p.speed) + 1) % SPEEDS.length] ?? SPEEDS[0];
  return (
    <>
      <section className="replay replay-phone" aria-label="Replay">
        <div className="rp-caption" aria-live={playing ? "off" : "polite"}>
          <span className="rp-what">{line}</span>
          <span className="rp-pos">
            {String(step)} / {String(total)}
          </span>
        </div>
        <Scrubber p={p} when={when} />
        <div className="rp-row">
          <button
            type="button"
            className="rp-btn"
            aria-label="Step back"
            onClick={() => {
              onPlay(false);
              onStep(Math.max(0, step - 1));
            }}
            disabled={step === 0}
          >
            ◀
          </button>
          <PlayButton p={p} className="rp-btn rp-play" />
          <button
            type="button"
            className="rp-btn"
            aria-label="Step forward"
            onClick={() => {
              onPlay(false);
              onStep(Math.min(total, step + 1));
            }}
            disabled={step >= total}
          >
            ▶❘
          </button>
          <button
            type="button"
            className="rp-btn rp-speed"
            aria-label={`Speed ${String(p.speed)}×, tap for ${String(nextSpeed)}×`}
            onClick={() => p.onSpeed(nextSpeed)}
          >
            {p.speed}×
          </button>
          <button
            type="button"
            className="rp-btn"
            aria-label="More replay options"
            aria-haspopup="dialog"
            aria-expanded={moreOpen}
            aria-controls="replay-options"
            onClick={() => setMoreOpen(true)}
          >
            <Icon name="more" />
          </button>
          <button type="button" className="rp-btn" aria-label="Exit replay" onClick={p.onExit}>
            <Icon name="close" />
          </button>
        </div>
        {p.truncated && <div className="replay-note">{TRUNCATED_NOTE}</div>}
      </section>
      <BottomSheet
        id="replay-options"
        open={moreOpen}
        title="Replay options"
        onClose={() => setMoreOpen(false)}
      >
        <div className="rs-head">Replay · {p.scope}</div>
        <div className="rs-jump">
          <button
            type="button"
            className="btn"
            disabled={step === 0}
            onClick={() => {
              onPlay(false);
              onStep(0);
            }}
          >
            ⏮ Start
          </button>
          <button
            type="button"
            className="btn"
            disabled={step >= total}
            onClick={() => {
              onPlay(false);
              onStep(total);
            }}
          >
            End ⏭
          </button>
        </div>
        <div className="rs-speed" role="group" aria-label="Speed">
          {SPEEDS.map((s) => (
            <button
              key={s}
              type="button"
              className="btn"
              aria-pressed={p.speed === s}
              onClick={() => p.onSpeed(s)}
            >
              {s}×
            </button>
          ))}
        </div>
        {p.fullGlow !== null && (
          <label className="side-switch">
            <span>Full glow at 4×/16×</span>
            <input
              type="checkbox"
              role="switch"
              className="switch"
              checked={p.fullGlow}
              onChange={() => p.onFullGlow(!p.fullGlow)}
            />
          </label>
        )}
        <GlowKey />
      </BottomSheet>
    </>
  );
}

/** "SPOKE-5 Spokes", or "the whole tree" for the root. */
export function scopeLabel(id: number, title: string | undefined, isRoot: boolean): string {
  return isRoot ? "the whole tree" : `${spokeId(id)} ${title ?? ""}`.trim();
}
