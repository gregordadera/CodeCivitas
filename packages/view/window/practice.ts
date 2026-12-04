// The practice tab of the interface guide: the window on the demo bridge, with the practice city that the build
// writes beside the page (`scripts/practice.mjs`), and the guide started at the topic the address names.
//
// Nothing of it reaches the project view: no socket, no token, and the cookies and `localStorage` of the origin are
// read but written only in memory (`CookieJar`, `MemoryStore` of `guide-practice.ts`), so a setting changed while
// practising is gone with the tab. A question to the agent stays a draft (the window never hands it to the chat here).
import type { ViewCapabilities } from "@codecivitas/core";
import { withUncertainReasons } from "../../server/src/details-facts.js";
import { searchMembers } from "../../server/src/member-search.js";
import {
  MemoryStore,
  PRACTICE_DATA,
  PRACTICE_PAGE,
  practiceCookies,
  practiceText,
  type PracticeStart,
} from "../src/app/guide-practice.js";
import { startWindow } from "../src/app/window.js";
import { DemoBridge } from "../src/bridge/demo.js";
import type { HostLimits } from "../src/bridge/types.js";
import { onLocaleChange } from "../src/i18n/i18n.js";
import { h, openPopup } from "../src/ui/dom.js";

/** Cookies and `localStorage` of this tab in memory, filled from the page's own at the start. */
function isolate(): void {
  const jar = practiceCookies(document.cookie);
  Object.defineProperty(document, "cookie", {
    configurable: true,
    get: () => jar.text,
    set: (value: string) => jar.set(String(value)),
  });
  let seed: [string, string][] = [];
  try {
    const real = window.localStorage;
    seed = Array.from({ length: real.length }, (_, k) => real.key(k)).filter((k): k is string => k !== null).map((k) => [k, real.getItem(k) ?? ""]);
  } catch {
    // Storage blocked: the tab starts empty.
  }
  const store = new MemoryStore(seed);
  Object.defineProperty(window, "localStorage", { configurable: true, get: () => store });
}

/** The demo bridge with the words of the practice city: here a question to the agent is allowed, as a draft. */
class PracticeBridge extends DemoBridge {
  override readonly limits: HostLimits = { lacks: new Set(["save", "analyse"]), note: (topic) => practiceText(topic) };
}

/** Reads a file of the practice city, beside the built window whatever the address of the page. */
async function load(path: string): Promise<unknown> {
  const response = await fetch(new URL(PRACTICE_DATA + path, new URL(PRACTICE_PAGE, location.origin)));
  if (!response.ok) throw new Error(`HTTP ${response.status} for ${path}`);
  return response.json();
}

let failure: HTMLElement | null = null;
const failed = (file: string, error: unknown) => {
  console.error(`[codecivitas practice] ${file}: ${error instanceof Error ? error.message : String(error)}`);
  failure?.remove();
  failure = h(document, "div", { cls: "panel practice-failed", text: practiceText("missing"), attrs: { role: "alert" } });
  document.body.append(failure);
};

export function startPractice(start: PracticeStart): void {
  isolate();
  startWindow(document, {
    bridge: (capabilities: ViewCapabilities) => new PracticeBridge({ capabilities, load, failed, logic: { searchMembers, withUncertainReasons } }),
    guide: start,
  });

  // A chip beside the data state says where the user is, and closes the tab.
  const chip = h(document, "button", { attrs: { id: "practice-chip", type: "button", "aria-haspopup": "dialog" } });
  const label = () => {
    chip.textContent = "";
    chip.append(h(document, "span", { cls: "long", text: practiceText("chipLong") }), h(document, "span", { cls: "short", text: practiceText("chip") }));
    chip.title = `${practiceText("chipLong")}. ${practiceText("aboutTitle")}`;
    chip.setAttribute("aria-label", chip.title);
    document.title = `${practiceText("chipLong")} · CodeCivitas`;
  };
  label();
  onLocaleChange(label);
  chip.onclick = () =>
    openPopup(document, chip, practiceText("aboutTitle"), (box) => {
      box.classList.add("practice-about");
      const close = h(document, "button", { text: practiceText("closeTab"), attrs: { type: "button" } });
      close.onclick = () => {
        window.close();
        setTimeout(() => close.replaceWith(h(document, "p", { cls: "muted", text: practiceText("closeFailed") })), 300);
      };
      box.append(h(document, "p", { text: practiceText("about") }), h(document, "p", { text: practiceText("untouched") }), close);
    });
  document.getElementById("data")?.before(chip);
}
