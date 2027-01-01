// Mouse, touch and wheel on the globe, with the 2D map's rules: a click selects, a double-click
// opens or closes a branch, a right-click or a resting finger opens the node's actions.
import type { MenuVia } from "../Graph";

const LONG_PRESS_MS = 450;
const DRAG_PX = 4;

export interface GestureHandlers {
  /** The node at a place in the box; labels name theirs. */
  nodeAt: (x: number, y: number, touch: boolean) => number | null;
  onGrab: () => void;
  onTurn: (dx: number, dy: number) => void;
  onRelease: () => void;
  /** Slides the picture: a drag with shift held, or with two fingers. */
  onPan: (dx: number, dy: number) => void;
  /** Zooms at a place in the box. */
  onZoom: (factor: number, at: { x: number; y: number }) => void;
  /** Where the mouse rests, or null when it left or is dragging. */
  onPoint: (at: { x: number; y: number; label: number | null } | null) => void;
  onClick: (id: number) => void;
  onToggle: (id: number) => void;
  onMenu: (id: number, x: number, y: number, via: MenuVia) => void;
}

function labelId(target: EventTarget | null): number | null {
  const el = target instanceof Element ? target.closest("[data-id]") : null;
  const id = el ? Number(el.getAttribute("data-id")) : NaN;
  return Number.isFinite(id) ? id : null;
}

/** Over the zoom buttons: theirs, not for the node behind them. */
const onButtons = (target: EventTarget | null): boolean =>
  target instanceof Element && target.closest(".zoom-buttons") !== null;

/** What the buttons keep to themselves. Letting go is not in it: a drag may end over them. */
const BUTTONS_KEEP = new Set(["pointerdown", "click", "dblclick", "contextmenu"]);

export function listen(box: HTMLElement, on: GestureHandlers): () => void {
  const pointers = new Map<number, { x: number; y: number }>();
  let start: { x: number; y: number } | null = null;
  let dragged = false;
  let pinch = 0;
  let press: number | undefined;
  let longPressAt = 0;
  let clicked: number | null = null;

  const local = (e: MouseEvent): { x: number; y: number } => {
    const r = box.getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top };
  };
  const nodeOf = (e: MouseEvent, touch: boolean): number | null => {
    const label = labelId(e.target);
    if (label !== null) return label;
    const p = local(e);
    return on.nodeAt(p.x, p.y, touch);
  };
  const cancelPress = (): void => {
    window.clearTimeout(press);
    press = undefined;
  };
  const apart = (): number => {
    const [a, b] = [...pointers.values()];
    return a && b ? Math.hypot(a.x - b.x, a.y - b.y) : 0;
  };

  const handlers: { [K in keyof HTMLElementEventMap]?: (e: HTMLElementEventMap[K]) => void } = {
    wheel: (e) => {
      e.preventDefault();
      const delta = e.deltaMode === 1 ? e.deltaY * 16 : e.deltaY;
      on.onZoom(Math.exp(-delta * 0.0015), local(e));
    },
    pointerdown: (e) => {
      if (e.button !== 0) return;
      pointers.set(e.pointerId, local(e));
      start = local(e);
      dragged = false;
      cancelPress();
      if (e.pointerType !== "mouse" && pointers.size === 1) {
        const { clientX, clientY } = e;
        const id = nodeOf(e, true);
        if (id !== null)
          press = window.setTimeout(() => {
            press = undefined;
            if (pointers.size !== 1 || dragged) return;
            // Swallow the click that ends this press.
            dragged = true;
            longPressAt = Date.now();
            if ("vibrate" in navigator) navigator.vibrate(10);
            on.onMenu(id, clientX, clientY, "touch");
          }, LONG_PRESS_MS);
      }
      if (pointers.size === 2) {
        cancelPress();
        pinch = apart();
      }
    },
    pointermove: (e) => {
      const p = local(e);
      const before = pointers.get(e.pointerId);
      if (!before) {
        if (e.pointerType !== "mouse") return;
        if (onButtons(e.target)) on.onPoint(null);
        else on.onPoint({ ...p, label: labelId(e.target) });
        return;
      }
      pointers.set(e.pointerId, p);
      if (start && !dragged && Math.hypot(p.x - start.x, p.y - start.y) > DRAG_PX) {
        cancelPress();
        dragged = true;
        on.onPoint(null);
        on.onGrab();
        try {
          box.setPointerCapture(e.pointerId);
        } catch {
          // The pointer is already gone; the drag still works without capture.
        }
        box.classList.add("dragging");
      }
      if (!dragged) return;
      if (pointers.size === 2) {
        const now = apart();
        const [a, b] = [...pointers.values()] as [typeof p, typeof p];
        const middle = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
        if (pinch > 0 && now > 0) on.onZoom(now / pinch, middle);
        pinch = now;
      }
      // Two fingers slide the picture by their middle; one turns the globe.
      const [dx, dy] = [(p.x - before.x) / pointers.size, (p.y - before.y) / pointers.size];
      if (pointers.size > 1 || e.shiftKey) on.onPan(dx, dy);
      else on.onTurn(dx, dy);
    },
    pointerup: (e) => up(e),
    pointercancel: (e) => up(e),
    pointerleave: () => on.onPoint(null),
    click: (e) => {
      if (dragged) return;
      // The first click of a double-click already turned the globe: the second means the same node.
      if (e.detail > 1) return;
      const id = nodeOf(e, false);
      clicked = id;
      if (id === null) return;
      if (e.target instanceof Element && e.target.closest("[data-toggle]")) {
        clicked = null;
        on.onToggle(id);
      } else on.onClick(id);
    },
    dblclick: () => {
      if (clicked !== null) on.onToggle(clicked);
    },
    contextmenu: (e) => {
      const id = nodeOf(e, false);
      if (id === null) return;
      e.preventDefault();
      if (Date.now() - longPressAt < 1000) return;
      on.onMenu(id, e.clientX, e.clientY, "pointer");
    },
  };
  const up = (e: PointerEvent): void => {
    cancelPress();
    if (!pointers.delete(e.pointerId)) return;
    pinch = 0;
    if (pointers.size > 0) return;
    start = null;
    box.classList.remove("dragging");
    if (dragged) on.onRelease();
  };

  const stop = new AbortController();
  for (const [type, handler] of Object.entries(handlers))
    box.addEventListener(
      type,
      (e) => {
        if (!BUTTONS_KEEP.has(type) || !onButtons(e.target)) (handler as EventListener)(e);
      },
      { passive: false, signal: stop.signal },
    );
  return () => {
    cancelPress();
    stop.abort();
  };
}
