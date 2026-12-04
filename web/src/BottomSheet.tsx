import {
  useEffect,
  useId,
  useRef,
  type KeyboardEvent,
  type MouseEvent,
  type ReactElement,
  type ReactNode,
} from "react";
import { createPortal } from "react-dom";

export interface BottomSheetProps {
  open: boolean;
  /** The sheet's heading; it also labels the dialog. */
  title: string;
  /** Called on Escape, a backdrop click, Done, or a click on a `closeOn` match. */
  onClose: () => void;
  children: ReactNode;
  /** The sheet's element id, for the opener's `aria-controls`. */
  id?: string;
  /** A click inside the sheet on an element matching this selector closes it (a link, a pick). */
  closeOn?: string;
}

const FOCUSABLE =
  'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

/** The focusable elements inside `root` that are actually on screen. */
export function focusables(root: HTMLElement): HTMLElement[] {
  return Array.from(root.querySelectorAll<HTMLElement>(FOCUSABLE)).filter((el) =>
    el.checkVisibility({ checkVisibilityCSS: true }),
  );
}

/**
 * Where Tab should go to stay inside a dialog: the last item on Shift+Tab from the first
 * (or from outside), the first on Tab from the last (or from outside); null to let it be.
 */
export function trapTarget<T>(
  items: readonly T[],
  active: unknown,
  shiftKey: boolean,
  inside: boolean,
): T | null {
  const first = items[0];
  const last = items[items.length - 1];
  if (first === undefined || last === undefined) return null;
  if (shiftKey && (active === first || !inside)) return last;
  if (!shiftKey && (active === last || !inside)) return first;
  return null;
}

/**
 * A modal sheet that slides up from the bottom of the screen, over a backdrop. Escape, the
 * backdrop and Done close it; Tab stays inside while it is open, and closing it returns focus
 * to whatever had it before.
 */
export function BottomSheet({
  open,
  title,
  onClose,
  children,
  id,
  closeOn,
}: BottomSheetProps): ReactElement {
  const sheet = useRef<HTMLDivElement>(null);
  const titleId = useId();

  // Opening moves focus into the sheet; closing returns it to the opener.
  useEffect(() => {
    if (!open) return;
    const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const root = sheet.current;
    if (root) focusables(root)[0]?.focus();
    return () => {
      if (opener?.isConnected) opener.focus();
    };
  }, [open]);

  const onKey = (e: KeyboardEvent<HTMLDivElement>) => {
    if (!open || !sheet.current) return;
    if (e.key === "Escape") {
      // a control inside that handles its own Escape marks it
      if (e.defaultPrevented) return;
      e.preventDefault();
      onClose();
      return;
    }
    if (e.key !== "Tab") return;
    const at = document.activeElement;
    const target = trapTarget(
      focusables(sheet.current),
      at,
      e.shiftKey,
      sheet.current.contains(at),
    );
    if (target) {
      e.preventDefault();
      target.focus();
    }
  };

  const onClick = (e: MouseEvent<HTMLDivElement>) => {
    if (!open || !closeOn) return;
    if (e.target instanceof Element && e.target.closest(closeOn)) onClose();
  };

  return createPortal(
    <>
      <div className="bottom-sheet-backdrop" hidden={!open} onClick={onClose} />
      <div
        id={id}
        ref={sheet}
        className={`bottom-sheet ${open ? "open" : ""}`}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        inert={!open}
        onKeyDown={onKey}
        onClick={onClick}
      >
        <div className="bottom-sheet-head">
          <h2 id={titleId} className="bottom-sheet-title">
            {title}
          </h2>
          <button type="button" className="btn bottom-sheet-done" onClick={onClose}>
            Done
          </button>
        </div>
        <div className="bottom-sheet-body">{children}</div>
      </div>
    </>,
    document.body,
  );
}
