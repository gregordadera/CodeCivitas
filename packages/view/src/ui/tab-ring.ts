/**
 * The focus ring of the city and the code for who moves with the Tab key.
 *
 * The city (a canvas) and the code (its scroller, the editor) hide the browser's ring: a click there, or a shortcut such
 * as Ctrl+K that hands the focus back, would else frame them for a mouse user. A user who moves with Tab still has to
 * see where the keys go. So the page carries `TAB_RING_CLASS` on its body from a Tab on until the next pointer press,
 * and the window's style frames the city and the code only then. Other keys leave the class as it is.
 */

/** The class on the body while the user moves with the Tab key. */
export const TAB_RING_CLASS = "tab-nav";

/** The parts of the document `followTabKey` uses, so a test can pass a fake. */
export interface TabRingDocument {
  addEventListener(type: "keydown", listener: (e: { key: string }) => void, capture: boolean): void;
  addEventListener(type: "pointerdown", listener: () => void, capture: boolean): void;
  body: { classList: { toggle(name: string, on: boolean): unknown } };
}

/** Sets `TAB_RING_CLASS` on the body with a Tab and takes it off with a press of the mouse, a pen or a finger. */
export function followTabKey(doc: TabRingDocument): void {
  // Capture: a panel that stops a key (a dialog, the search) must not keep the class from being set.
  doc.addEventListener("keydown", (e) => {
    if (e.key === "Tab") doc.body.classList.toggle(TAB_RING_CLASS, true);
  }, true);
  doc.addEventListener("pointerdown", () => doc.body.classList.toggle(TAB_RING_CLASS, false), true);
}
