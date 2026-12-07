// The chip of a page without a server (the online demo, an exported city): a standing button in the location bar that
// says what the page is and opens a popup about it.
import { onLocaleChange } from "../src/i18n/i18n.js";
import { h, openPopup } from "../src/ui/dom.js";

export interface PageChip {
  /** The chip's word in a narrow window, e.g. "Demo". */
  short(): string;
  /** The chip's words in a wide window, e.g. "Demo: generated example". */
  long(): string;
  /** The title of the popup. */
  title(): string;
  /** Fills the popup. */
  about(box: HTMLElement): void;
}

const STYLE = `
  #demo-chip { flex: none; border-color: var(--accent); color: var(--accent-text); white-space: nowrap; font-weight: 600; }
  body[data-layout="medium"] #demo-chip .long, body[data-layout="narrow"] #demo-chip .long, body[data-layout="wide"] #demo-chip .short { display: none; }
  body[data-layout="narrow"] #demo-chip { padding: 2px 5px; }
  .demo-about p { margin: 0 0 8px; }
  .demo-about ul { margin: 0 0 8px; padding-left: 18px; }
  .demo-failed { position: fixed; z-index: 50; left: 16px; right: 16px; top: 60px; padding: 12px; }
  body.presenting #demo-chip { display: none; }
`;

/** Puts the chip beside the data state of the location bar, there in every size of the window. Returns it. */
export function addPageChip(doc: Document, chip: PageChip): HTMLButtonElement {
  const style = doc.createElement("style");
  style.textContent = STYLE;
  doc.head.append(style);

  const button = h(doc, "button", { attrs: { id: "demo-chip", type: "button", "aria-haspopup": "dialog" } });
  const label = () => {
    button.textContent = "";
    button.append(h(doc, "span", { cls: "long", text: chip.long() }), h(doc, "span", { cls: "short", text: chip.short() }));
    button.title = `${chip.long()}. ${chip.title()}`;
    button.setAttribute("aria-label", button.title);
  };
  label();
  onLocaleChange(label);
  button.onclick = () => openPopup(doc, button, chip.title(), (box) => {
    box.classList.add("demo-about");
    chip.about(box);
  });
  doc.getElementById("data")?.before(button);
  return button;
}

/** A message over the city that a part of the page could not be loaded. Replaces the one before. */
export function showFailure(doc: Document, text: string): void {
  doc.querySelector(".demo-failed")?.remove();
  doc.body.append(h(doc, "div", { cls: "panel demo-failed", text, attrs: { role: "alert" } }));
}
