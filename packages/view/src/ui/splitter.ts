/**
 * A width grip for the keyboard too (V9d): the grip of the panel and the one of the code column were for the mouse
 * only. Now a grip is a separator (WAI-ARIA "Window Splitter"): a Tab stop with a name, the width of its pane as its
 * value, and the keys of `splitter-keys.ts`. A width set with the keys is kept as one set with the mouse.
 *
 * The mouse goes on as before; the grip only reads the width again after it.
 */
import { messages, onLocaleChange } from "../i18n/i18n.js";
import { splitterKey, type SplitterRange } from "./splitter-keys.js";

const m = messages("splitter", {
  panel: { en: "Width of the panel", de: "Breite des Panels" },
  code: { en: "Width of the code", de: "Breite des Codes" },
  width: { en: "{width} pixels", de: "{width} Pixel" },
});

export interface WidthSplitterOptions {
  /** Which pane the grip sizes: its name for a screen reader. */
  name: "panel" | "code";
  /** ID of that pane. */
  controls: string;
  /** Where the pane lies from the grip: "before" (left of it), "after" (right of it). */
  pane: "before" | "after";
  /** The width of the pane now and what it may be, measured when asked: the window may have changed. */
  range(): SplitterRange;
  /** Sets the width, lays the window out again and keeps the width, as the mouse does when it lets go. */
  set(width: number): void;
}

export interface WidthSplitter {
  /** Reads the width again (after the mouse, or when the window changed it). */
  update(): void;
}

/** Makes `grip` a separator the keys can move. */
export function widthSplitter(grip: HTMLElement, options: WidthSplitterOptions): WidthSplitter {
  grip.removeAttribute("aria-hidden");
  grip.setAttribute("role", "separator");
  grip.setAttribute("aria-orientation", "vertical");
  grip.setAttribute("aria-controls", options.controls);
  grip.tabIndex = 0;
  const update = () => {
    const r = options.range();
    grip.setAttribute("aria-label", m(options.name));
    grip.setAttribute("aria-valuemin", String(Math.round(Math.min(r.min, r.max))));
    grip.setAttribute("aria-valuemax", String(Math.round(Math.max(r.min, r.max))));
    grip.setAttribute("aria-valuenow", String(Math.round(r.now)));
    grip.setAttribute("aria-valuetext", m("width", { width: Math.round(r.now) }));
  };
  grip.addEventListener("keydown", (e) => {
    const r = options.range();
    const width = splitterKey({ key: e.key, shift: e.shiftKey, ctrl: e.ctrlKey, alt: e.altKey, meta: e.metaKey }, r, options.pane);
    if (width === null) return;
    // The arrows and Home are the grip's: they neither drive the city nor frame the building land.
    e.preventDefault();
    e.stopPropagation();
    if (width !== Math.round(r.now)) options.set(width);
    update();
  });
  grip.addEventListener("focus", update);
  // After a drag with the mouse, once the window has laid itself out; and whenever the pane gets another width (a
  // window made narrower, the panel beside the code), so a screen reader that reads the page finds the width of now.
  grip.addEventListener("pointerup", () => requestAnimationFrame(update));
  const Resize = grip.ownerDocument.defaultView?.ResizeObserver;
  const pane = grip.ownerDocument.getElementById(options.controls);
  if (Resize && pane) new Resize(update).observe(pane);
  onLocaleChange(update);
  update();
  return { update };
}
