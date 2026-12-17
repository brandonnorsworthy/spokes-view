import { useEffect, useRef, type MouseEvent, type PointerEvent, type ReactElement } from "react";
import { backlogUrl } from "./backlog";
import { BottomSheet } from "./BottomSheet";
import { ContextMenu, type MenuItem } from "./ContextMenu";
import { DOC_KINDS, docViewUrl, hasDoc, kindLabel } from "./docs";
import { spokeId } from "./format";
import { LONG_PRESS_MS, type MenuVia } from "./Graph";
import { Icon, type IconName } from "./Icon";
import { kanbanUrl } from "./kanban";
import { isolateUrl, nodeTreeUrl } from "./urlState";

/** One thing you can do with a node. Every action only views; none changes the tree. */
export type Action = MenuItem & { hint?: string; icon?: IconName };

/** Copy text, falling back to a hidden textarea: the clipboard API needs HTTPS, the LAN has HTTP. */
export function copyText(text: string): boolean {
  try {
    if (window.isSecureContext) {
      void navigator.clipboard.writeText(text);
      return true;
    }
    const area = document.createElement("textarea");
    area.value = text;
    area.setAttribute("readonly", "");
    area.style.position = "fixed";
    area.style.opacity = "0";
    document.body.appendChild(area);
    area.select();
    // The only way to copy from a plain-HTTP page (the viewer runs on the LAN without TLS).
    // eslint-disable-next-line @typescript-eslint/no-deprecated
    const ok = document.execCommand("copy");
    area.remove();
    return ok;
  } catch {
    return false;
  }
}

/** A short message at the bottom of the screen that fades by itself. */
export function toast(text: string): void {
  document.querySelector(".toast")?.remove();
  const el = document.createElement("div");
  el.className = "toast";
  el.setAttribute("role", "status");
  el.textContent = text;
  document.body.appendChild(el);
  window.setTimeout(() => el.remove(), 1800);
}

/** Copying a node's id, or a link to it centred on the tree. */
export function copyActions(server: string, node: { id: number }): Action[] {
  const id = spokeId(node.id);
  return [
    {
      label: "Copy ID",
      icon: "copy",
      onPick: () => toast(copyText(id) ? `Copied ${id}` : "Couldn't copy"),
    },
    {
      label: "Copy link",
      icon: "link",
      onPick: () =>
        toast(
          copyText(new URL(nodeTreeUrl(server, node.id), window.location.href).href)
            ? "Link copied"
            : "Couldn't copy",
        ),
    },
  ];
}

/** "View roadmap" / "View takeaway" for the pages a node has; each opens that view and focuses the node. */
export function docActions(
  server: string,
  node: { id: number; has_roadmap?: boolean; has_takeaway?: boolean },
): Action[] {
  return DOC_KINDS.filter((k) => hasDoc(node, k)).map((k) => ({
    label: `View ${k}`,
    hint: `${kindLabel(k)} page of ${spokeId(node.id)}`,
    icon: k,
    href: docViewUrl(server, node.id, k),
  }));
}

/** The view actions every node has: its board and backlog, its pages, the tree, and copying it. */
export function linkActions(
  server: string,
  node: { id: number; child_count: number; has_roadmap?: boolean; has_takeaway?: boolean },
  opts: { tree?: boolean; isolate?: boolean } = {},
): Action[] {
  return [
    ...(node.child_count > 0
      ? [
          {
            label: "View board",
            hint: "Every task below, by status",
            icon: "board" as const,
            href: kanbanUrl(server, node.id),
          },
          {
            label: "View backlog",
            hint: "Indented outline with filters",
            icon: "backlog" as const,
            href: backlogUrl(server, node.id),
          },
        ]
      : []),
    ...docActions(server, node),
    ...(opts.tree === false
      ? []
      : [
          {
            label: "Show in tree",
            hint: "Centre the tree on it",
            icon: "tree" as const,
            href: nodeTreeUrl(server, node.id),
          },
        ]),
    ...(opts.isolate === false || node.child_count === 0 || node.id === 1
      ? []
      : [
          {
            label: "Isolate",
            hint: "Only this branch, with a way back",
            icon: "focus" as const,
            href: isolateUrl(server, node.id),
          },
        ]),
    ...copyActions(server, node),
  ];
}

/** Whether actions open as a bottom sheet: touch, or a narrow or touch-first screen. */
export function wantsSheet(via: MenuVia): boolean {
  if (via === "touch") return true;
  if (via === "key") return false;
  return window.matchMedia("(pointer: coarse), (max-width: 760px)").matches;
}

interface Props {
  via: MenuVia;
  /** Where a pointer menu opens, in viewport pixels. */
  x: number;
  y: number;
  /** The node's id and title, shown at the top. */
  id: number;
  title: string;
  items: Action[];
  onClose: () => void;
}

/**
 * A node's actions: a bottom sheet for touch, a menu at the pointer for a mouse or keys.
 */
export function NodeActions({ via, x, y, id, title, items, onClose }: Props): ReactElement {
  const heading = `${spokeId(id)} ${title}`;
  const sheet = wantsSheet(via);
  useSwallowReleaseClick(sheet && via === "touch");
  if (!sheet) {
    return <ContextMenu x={x} y={y} heading={heading} items={items} onClose={onClose} />;
  }
  return (
    <BottomSheet open title={heading} onClose={onClose}>
      <div className="action-list">
        {items.map((item) => {
          const body = (
            <>
              <span className="action-icon" aria-hidden="true">
                {item.icon && <Icon name={item.icon} size="1.25rem" />}
              </span>
              <span className="action-text">
                <span>{item.label}</span>
                {item.hint && <small>{item.hint}</small>}
              </span>
            </>
          );
          return "href" in item ? (
            <a key={item.label} className="action" href={item.href} onClick={onClose}>
              {body}
            </a>
          ) : (
            <button
              key={item.label}
              type="button"
              className="action"
              onClick={() => {
                onClose();
                item.onPick();
              }}
            >
              {body}
            </button>
          );
        })}
      </div>
    </BottomSheet>
  );
}

/**
 * A long-press opens the sheet while the finger is still down, so the click that ends the
 * press lands on the sheet's backdrop and would close it at once. While `armed`, that one
 * click (and the browser's own long-press menu) is swallowed; a new press disarms it.
 */
function useSwallowReleaseClick(armed: boolean): void {
  useEffect(() => {
    if (!armed) return;
    let pending = true;
    const onDown = (): void => {
      pending = false;
    };
    const onClick = (e: Event): void => {
      if (!pending) return;
      pending = false;
      e.preventDefault();
      e.stopPropagation();
    };
    const onContextMenu = (e: Event): void => {
      if (pending) e.preventDefault();
    };
    window.addEventListener("pointerdown", onDown, true);
    window.addEventListener("click", onClick, true);
    window.addEventListener("contextmenu", onContextMenu, true);
    return () => {
      window.removeEventListener("pointerdown", onDown, true);
      window.removeEventListener("click", onClick, true);
      window.removeEventListener("contextmenu", onContextMenu, true);
    };
  }, [armed]);
}

/**
 * Long-press and right-click on a card or row: `onMenu` gets the point and how it was
 * asked for. The click that ends a long-press is swallowed so it doesn't also open details.
 */
export function useNodeMenu(onMenu: (x: number, y: number, via: MenuVia) => void): {
  onPointerDown: (e: PointerEvent) => void;
  onPointerMove: (e: PointerEvent) => void;
  onPointerUp: () => void;
  onPointerCancel: () => void;
  onClickCapture: (e: MouseEvent) => void;
  onContextMenu: (e: MouseEvent) => void;
} {
  const timer = useRef<number | undefined>(undefined);
  const start = useRef<{ x: number; y: number } | null>(null);
  const fired = useRef(0);
  const cancel = (): void => {
    window.clearTimeout(timer.current);
    timer.current = undefined;
    start.current = null;
  };
  return {
    onPointerDown: (e) => {
      cancel();
      if (e.pointerType === "mouse") return;
      const { clientX: x, clientY: y } = e;
      start.current = { x, y };
      timer.current = window.setTimeout(() => {
        cancel();
        fired.current = Date.now();
        if ("vibrate" in navigator) navigator.vibrate(10);
        onMenu(x, y, "touch");
      }, LONG_PRESS_MS);
    },
    onPointerMove: (e) => {
      const s = start.current;
      if (s && Math.hypot(e.clientX - s.x, e.clientY - s.y) > 8) cancel();
    },
    onPointerUp: cancel,
    onPointerCancel: cancel,
    onClickCapture: (e) => {
      if (Date.now() - fired.current < 1000) {
        e.preventDefault();
        e.stopPropagation();
      }
    },
    onContextMenu: (e) => {
      e.preventDefault();
      if (Date.now() - fired.current < 1000) return;
      onMenu(e.clientX, e.clientY, "pointer");
    },
  };
}
