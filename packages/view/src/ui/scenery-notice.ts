/**
 * The note that offers the landscape when a solution is opened for the first time, drawn. What it says and when it
 * shows is decided in `app/scenery-choice.ts`; this fills its box: a title, two short lines, and one button per
 * scenery with three samples of its ground (open land, the belt around a city, water), so the choice can be seen
 * before it is made.
 */

import type { Scenery } from "@codecivitas/core";
import type { SceneryNoticeView } from "../app/scenery-choice.js";
import { themePair } from "../render/theme-data.js";
import { landPair } from "../render/town-colors.js";
import { button, h } from "./dom.js";

/** The three samples of a scenery: open land, the belt around a city, water; by day or at night. */
export function scenerySamples(scenery: Scenery, night: boolean): [string, string, string] {
  const of = (pair: { day: string; night: string }) => (night ? pair.night : pair.day);
  return [of(themePair("meadow", scenery)), of(landPair("forest", scenery)), of(themePair("water", scenery))];
}

/** Fills the box of the note. `pick` takes the scenery of the button that was pressed. */
export function fillSceneryNotice(doc: Document, box: HTMLElement, view: SceneryNoticeView, night: boolean, pick: (scenery: Scenery) => void): void {
  box.textContent = "";
  box.setAttribute("aria-label", view.title);
  const actions = h(doc, "div", { cls: "actions" });
  for (const option of view.options) {
    const b = button(doc, "", () => pick(option.scenery), { title: option.title });
    const samples = h(doc, "span", { cls: "samples", attrs: { "aria-hidden": "true" } });
    for (const color of scenerySamples(option.scenery, night)) {
      const chip = h(doc, "i", {});
      chip.style.background = color;
      samples.append(chip);
    }
    b.append(samples, doc.createTextNode(option.label));
    actions.append(b);
  }
  box.append(
    h(doc, "b", { text: view.title }),
    h(doc, "div", { cls: "words", attrs: { role: "status", "aria-live": "polite" } }, h(doc, "div", { text: view.why }), h(doc, "div", { cls: "muted", text: view.where })),
    actions,
  );
}
