import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import type { ReactElement } from "react";
import { createPortal } from "react-dom";
import { fetchInfo } from "./api";
import { nudgeHelp, nudgeText } from "./docs";

/** Where the tooltip sits, in viewport pixels: above its button, kept on screen. */
function place(btn: HTMLElement, tip: HTMLElement): { left: number; bottom: number } {
  const r = btn.getBoundingClientRect();
  const width = tip.offsetWidth;
  const left = Math.max(8, Math.min(r.left, window.innerWidth - width - 8));
  return { left, bottom: window.innerHeight - r.top + 6 };
}

/**
 * A read-only line beside the "Updated" timer: whether the Spokes server nudges agents to write
 * pages ("Roadmap nudges: on"). Its explanation shows on hover and on keyboard focus, and a tap
 * or Enter pins it open (touch has no hover); Escape or a tap elsewhere closes it. It asks
 * `/api/info` again whenever `tick` changes (each poll), and shows nothing for a server without it.
 */
export function NudgeLine({
  name,
  tick,
}: {
  name: string | null | undefined;
  /** Changes on every poll (the "Updated" caption). */
  tick: string;
}): ReactElement | null {
  const [got, setGot] = useState<{ name: string; on: boolean } | null>(null);
  useEffect(() => {
    if (!name) return;
    const ctl = new AbortController();
    fetchInfo(name, ctl.signal)
      .then((info) => {
        setGot(info ? { name, on: info.encourage_documents } : null);
      })
      .catch(() => undefined);
    return () => ctl.abort();
  }, [name, tick]);

  const [hover, setHover] = useState(false);
  const [focus, setFocus] = useState(false);
  const [pinned, setPinned] = useState(false);
  const open = hover || focus || pinned;
  const btn = useRef<HTMLButtonElement>(null);
  const tip = useRef<HTMLDivElement>(null);
  const [at, setAt] = useState<{ left: number; bottom: number } | null>(null);
  const id = useId();

  useLayoutEffect(() => {
    if (!open || !btn.current || !tip.current) return;
    setAt(place(btn.current, tip.current));
  }, [open, got]);

  const close = useCallback(() => {
    setPinned(false);
    setHover(false);
  }, []);
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      close();
    };
    const onDown = (e: PointerEvent) => {
      if (e.target instanceof Node && btn.current?.contains(e.target)) return;
      close();
    };
    window.addEventListener("keydown", onKey);
    window.addEventListener("pointerdown", onDown);
    return () => {
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("pointerdown", onDown);
    };
  }, [open, close]);

  const current = got && got.name === name ? got : null;
  const text = nudgeText(current ? { encourage_documents: current.on } : null);
  if (!current || !text) return null;
  return (
    <>
      <button
        ref={btn}
        type="button"
        className="side-nudge"
        aria-describedby={open ? id : undefined}
        aria-expanded={open}
        onMouseEnter={() => setHover(true)}
        onMouseLeave={() => setHover(false)}
        onFocus={() => setFocus(true)}
        onBlur={() => setFocus(false)}
        onClick={() => setPinned((p) => !p)}
      >
        {text}
        <span className="side-nudge-i" aria-hidden="true">
          i
        </span>
      </button>
      {open &&
        createPortal(
          <div
            ref={tip}
            id={id}
            role="tooltip"
            className="nudge-tip"
            style={at ? { left: at.left, bottom: at.bottom } : { visibility: "hidden" }}
          >
            {nudgeHelp(current.on)}
          </div>,
          document.body,
        )}
    </>
  );
}
