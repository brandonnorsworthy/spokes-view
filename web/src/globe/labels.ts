// Names and rings over the globe: plain page elements, reused as the view moves.
import type { LabelWish } from "./picking";

export interface LabelText {
  text: string;
  /** Classes for how it looks (area, closed, link kinds). */
  cls: string;
  colour: string;
  marks: { key: string; glyph: string; cls: string }[];
  /** Nodes folded away beneath it. */
  hidden: number;
  toggle: "open" | "closed" | null;
  /** Small pictures before the name, by their names in the page's store of them. */
  icons?: readonly string[];
  /** Its refinement: a dot, by this class. */
  dot?: string | null;
  /** All of it in words, for the pointer. */
  tip?: string;
}

/** A ring round a node, `size` pixels across. */
export interface Ring {
  key: string;
  cls: string;
  x: number;
  y: number;
  size: number;
}

/** About how large a label comes out, without asking the page to measure it. */
export function labelSize(l: LabelText): { width: number; height: number } {
  const area = l.cls.includes("area");
  const chars = l.text.length + l.marks.length * 2 + (l.hidden > 0 ? 5 : 0);
  const extra = (l.icons?.length ?? 0) * 17 + (l.dot ? 12 : 0);
  return { width: chars * (area ? 7 : 5.9) + (l.toggle ? 30 : 14) + extra, height: area ? 20 : 18 };
}

function span(cls: string, text: string): HTMLSpanElement {
  const el = document.createElement("span");
  el.className = cls;
  el.textContent = text;
  return el;
}

const place = (el: HTMLElement, x: number, y: number): void => {
  el.style.transform = `translate(${x.toFixed(1)}px, ${y.toFixed(1)}px) translate(-50%, -50%)`;
};

export class LabelLayer {
  private readonly labels = new Map<number, { el: HTMLElement; text: LabelText }>();
  private readonly rings = new Map<string, HTMLElement>();
  private readonly spare: HTMLElement[] = [];

  /** `iconOf`: a fresh copy of a small picture. */
  constructor(
    private readonly host: HTMLElement,
    private readonly iconOf: (name: string) => Node | null = () => null,
  ) {}

  has(id: number): boolean {
    return this.labels.has(id);
  }

  ids(): Iterable<number> {
    return this.labels.keys();
  }

  /** Shows exactly these labels. `textOf` returning the same object keeps an element as it is. */
  show(wishes: readonly LabelWish[], textOf: (id: number) => LabelText | null): void {
    const wanted = new Set(wishes.map((w) => w.id));
    for (const [id, { el }] of this.labels) {
      if (wanted.has(id)) continue;
      this.labels.delete(id);
      el.remove();
      this.spare.push(el);
    }
    for (const w of wishes) {
      const text = textOf(w.id);
      if (!text) continue;
      const old = this.labels.get(w.id);
      const el = old?.el ?? this.spare.pop() ?? document.createElement("div");
      if (old?.text !== text) this.fill(el, w.id, text);
      if (!old) this.host.append(el);
      this.labels.set(w.id, { el, text });
      el.style.zIndex = w.always ? "2" : w.far ? "0" : "1";
      el.classList.toggle("far", w.far === true);
      place(el, w.x, w.y);
    }
  }

  move(id: number, x: number, y: number): void {
    const label = this.labels.get(id);
    if (label) place(label.el, x, y);
  }

  private fill(el: HTMLElement, id: number, l: LabelText): void {
    el.className = `globe-label ${l.cls}`;
    el.dataset.id = String(id);
    el.title = l.tip ?? "";
    el.style.setProperty("--colour", l.colour);
    el.replaceChildren();
    if (l.toggle) {
      const toggle = span("globe-toggle", l.toggle === "open" ? "−" : "+");
      toggle.dataset.toggle = "";
      el.append(toggle);
    }
    if (l.dot) el.append(span(`globe-dot ${l.dot}`, ""));
    for (const name of l.icons ?? []) {
      const icon = this.iconOf(name);
      if (icon) el.append(icon);
    }
    el.append(span("globe-label-text", l.text));
    for (const m of l.marks) el.append(span(`marker ${m.cls}`, m.glyph));
    if (l.hidden > 0) el.append(span("globe-hidden", `+${String(l.hidden)}`));
  }

  setRings(rings: readonly Ring[]): void {
    const wanted = new Set(rings.map((r) => r.key));
    for (const [key, el] of this.rings) {
      if (wanted.has(key)) continue;
      this.rings.delete(key);
      el.remove();
    }
    for (const r of rings) {
      let el = this.rings.get(r.key);
      if (!el) {
        el = document.createElement("div");
        el.className = `globe-ring ${r.cls}`;
        this.rings.set(r.key, el);
        this.host.append(el);
      }
      el.style.width = el.style.height = `${r.size.toFixed(1)}px`;
      place(el, r.x, r.y);
    }
  }
}
