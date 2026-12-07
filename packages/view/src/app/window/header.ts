/**
 * The location bar: back and forward, and the path bar from the land down to the selection with its menus.
 *
 * It is one part of `startWindow` (`../window.ts`), run once in the order of the page; what it shares with the other
 * parts goes through the context (`context.ts`).
 */

import { NodeKind } from "@codecivitas/core";
import { button, h, openMenu } from "../../ui/dom.js";
import { childrenOf, compactPath, KIND_NAMES, labelOf, pathSegments, siblingsOf } from "../../ui/places.js";
import { w } from "../window-text.js";
import { share, type WindowContext } from "./context.js";

export function setupHeader(ctx: WindowContext): void {
  const { doc, $, app, city, single, go, back, forward } = ctx;
  share(ctx, {
    get backButton() { return backButton; },
    get forwardButton() { return forwardButton; },
    get path() { return path; },
    get pathKey() { return pathKey; },
    set pathKey(value) { pathKey = value; },
    get renderPath() { return renderPath; },
  });

  // --- header: history, path bar, search ---------------------------------------------------------------------

  const backButton = $<HTMLButtonElement>("back");
  const forwardButton = $<HTMLButtonElement>("forward");
  const path = $("path");
  backButton.onclick = back;
  forwardButton.onclick = forward;

  let pathKey = "";
  const renderPath = () => {
    const c = city();
    const sel = app.scene.select;
    const key = `${app.generation}|${c?.nodeCount ?? 0}|${c?.stage}|${sel.join(",")}`;
    if (key === pathKey) return;
    pathKey = key;
    path.textContent = "";
    if (!c) {
      path.append(h(doc, "span", { cls: "muted", text: app.connected ? w("waitingSolution") : w("connecting") }));
      return;
    }
    const i = single();
    const { shown, hidden } = compactPath(pathSegments(c, i ?? 0));
    shown.forEach((s, k) => {
      if (k === 1 && hidden.length > 0) {
        const more = button(doc, "› … ›", () => openMenu(doc, more, hidden.map((x) => ({ label: x.label, hint: KIND_NAMES[x.kind], onPick: () => go(x.index) })), w("placesBetween")), {
          cls: "sep",
          title: hidden.map((x) => x.label).join(" › "),
          attrs: { "aria-haspopup": "menu", "aria-label": w("placesBetween") },
        });
        path.append(more);
      } else if (k > 0) {
        const parent = c.parent[s.index]!;
        const sep = button(doc, "›", () => showChildren(sep, parent, s.index), { cls: "sep", title: w("otherParts", { name: labelOf(c, parent) }), attrs: { "aria-haspopup": "menu", "aria-label": w("otherParts", { name: labelOf(c, parent) }) } });
        path.append(sep);
      }
      const label = k === 0 && c.stage === "site" ? w("buildingLand", { name: s.label }) : s.label;
      path.append(button(doc, label, () => go(s.index), { cls: k === shown.length - 1 ? "seg current" : "seg", title: `${KIND_NAMES[s.kind]} ${s.label}` }));
    });
    const segments = shown;
    const last = segments[segments.length - 1]!.index;
    if (sel.length > 1) path.append(h(doc, "span", { cls: "muted", text: w("selectedCount", { count: sel.length }) }));
    else if (c.kind[last] !== NodeKind.Building && childrenOf(c, last).length > 0) {
      const more = button(doc, "›", () => showChildren(more, last, null), { cls: "sep", title: w("partsOf", { name: labelOf(c, last) }), attrs: { "aria-haspopup": "menu", "aria-label": w("partsOf", { name: labelOf(c, last) }) } });
      path.append(more);
    }
  };
  const showChildren = (anchor: HTMLElement, parent: number, current: number | null) => {
    const c = city();
    if (!c) return;
    const items = (current !== null ? siblingsOf(c, current) : childrenOf(c, parent)).slice(0, 400);
    openMenu(
      doc,
      anchor,
      items.map((i) => ({ label: labelOf(c, i), hint: KIND_NAMES[c.kind[i] as NodeKind], current: i === current, onPick: () => go(i) })),
      w("partsOf", { name: labelOf(c, parent) }),
    );
  };
}
