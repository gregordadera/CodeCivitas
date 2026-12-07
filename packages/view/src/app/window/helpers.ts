/**
 * Small helpers of the window: the city and the one selected node, going to a place, the toast, the focus of the
 * relations, the settings of the lists of three lenses, the drafts of domains and layers, the sights of the filter bar,
 * back and forward.
 *
 * It is one part of `startWindow` (`../window.ts`), run once in the order of the page; what it shares with the other
 * parts goes through the context (`context.ts`).
 */

import { DEFAULT_FOCUS, type Focus, type Lens, type LensMetric } from "@codecivitas/core";
import { factLensAvailable, isFactLens } from "../fact-lens.js";
import type { DomainListTab } from "../domain-lens.js";
import { securityChoices } from "../security-lens.js";
import { effectChoices } from "../effects-lens.js";
import { wiringChoices } from "../wiring-lens.js";
import { draftPicks } from "../domain-edit.js";
import { layerPicks } from "../layer-edit.js";
import { DRAWN_LENSES } from "../../ui/cockpit.js";
import { button } from "../../ui/dom.js";
import { liveSayer } from "../../ui/live-say.js";
import { viewOf } from "../../ui/history.js";
import { placeText } from "../../ui/places.js";
import { SELECT_MEMBERS_MAX } from "../architecture.js";
import type { PathAction } from "../path.js";
import { w } from "../window-text.js";
import { share, type WindowContext } from "./context.js";

export function setupHelpers(ctx: WindowContext): void {
  const { doc, $, app, history } = ctx;
  share(ctx, {
    get city() { return city; },
    get single() { return single; },
    get whereOf() { return whereOf; },
    get go() { return go; },
    get say() { return say; },
    get focusOf() { return focusOf; },
    get withoutKinds() { return withoutKinds; },
    get selectMembers() { return selectMembers; },
    get metricKey() { return metricKey; },
    get domainTab() { return domainTab; },
    set domainTab(value) { domainTab = value; },
    get domainDrafts() { return domainDrafts; },
    get previewDrafts() { return previewDrafts; },
    get layerDrafts() { return layerDrafts; },
    get previewLayerDrafts() { return previewLayerDrafts; },
    get catalogLenses() { return catalogLenses; },
    get sightChoices() { return sightChoices; },
    get pathAction() { return pathAction; },
    get setLens() { return setLens; },
    get back() { return back; },
    get forward() { return forward; },
    get restore() { return restore; },
  });

  // --- small helpers ------------------------------------------------------------------------------------------

  const city = () => app.cityPackage;
  /** The one selected node, or null for none or several. */
  const single = (): number | null => {
    const s = app.scene.select;
    return s.length === 1 ? (app.indexOf(s[0]!) ?? null) : null;
  };
  const whereOf = (i: number) => (city() ? placeText(city()!, i) : "");
  const go = (index: number | null) => {
    if (index === null || index === 0) {
      app.select(null);
      app.frameLand();
    } else app.select(index, { fly: true });
  };
  const toast = $("toast");
  let toastTimer: ReturnType<typeof setTimeout> | undefined;
  let toastMs = 2600;
  // Screen readers hear the note from a live region that is in the page from the start (`live-say.ts`): the toast
  // itself comes with its text, and a region that comes so is often not said.
  const sayToast = liveSayer($("toast-say"));
  /** Says something for a moment; with `action` a button in it (the undo of a survey), and 12 s. */
  const say = (text: string, action?: { label: string; run: () => void }) => {
    toast.textContent = text;
    sayToast(text);
    if (action) {
      toast.append(
        " ",
        button(doc, action.label, () => {
          toast.hidden = true;
          action.run();
        }, { cls: "toast-action" }),
      );
    }
    toast.hidden = false;
    // Long enough to read: a longer note (a refusal with its reason) stays longer, up to 8 s.
    toastMs = action ? 12_000 : Math.min(8000, Math.max(2600, text.length * 60));
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => (toast.hidden = true), toastMs);
  };
  // A note the pointer rests on stays; it goes a moment after the pointer left.
  toast.addEventListener("pointerenter", () => clearTimeout(toastTimer));
  toast.addEventListener("pointerleave", () => {
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => (toast.hidden = true), Math.min(toastMs, 4000));
  });
  const focusOf = (): Focus => app.scene.focus ?? { ...DEFAULT_FOCUS };
  const withoutKinds = (f: Focus): Focus => {
    const { kinds: _kinds, ...rest } = f;
    return rest;
  };
  /** A cycle of the lens Architecture from the list: its members selected and framed; a large one framed only. */
  const selectMembers = (members: readonly number[]) => {
    if (members.length <= SELECT_MEMBERS_MAX) return app.setSelection(members.map((v) => app.idOf(v)), { fly: true });
    app.frameNodes(members);
    say(w("tooManyFramed", { count: members.length }));
  };
  /** What the lens on screen shows besides lens and selection: its metric, or the settings of Impact and Architecture. */
  const metricKey = () => {
    const lens = app.scene.lens;
    if (lens === "impact") return `impact:${JSON.stringify(app.impactFilter)}:${app.scene.focus?.kinds?.join(",") ?? ""}`;
    if (lens === "architecture") return `architecture:${JSON.stringify(app.architectureFilter)}:${app.architecture === "pending"}:${app.codeFacts.version}`;
    if (lens === "hotspots") return `hotspots:${app.metric ?? ""}:${app.churnVersion}`;
    if (lens === "path") return `path:${app.scene.path ?? ""}:${JSON.stringify(app.pathView)}:${app.scene.focus?.kinds?.join(",") ?? ""}:${app.scene.select.join(",")}`;
    // The lenses of the lens data follow its answers, the view of Health and the preview.
    // The lens Health lays the diagnostics after a save over its data: it follows them too.
    if (isFactLens(lens)) return `${lens}:${app.codeFacts.version}:${app.codeFacts.state}:${app.healthView}:${app.scene.metric ?? ""}:${app.domainPreview ? "p" : ""}:${domainTab}:${lens === "health" ? app.live.version : ""}`;
    return `${lens}:${app.metric ?? ""}`;
  };
  /** The tab of the list of the lens Domain (a setting of the list). */
  let domainTab: DomainListTab = "domains";
  /** Domains typed in the build plan and not saved yet, per district or city ID. */
  const domainDrafts = new Map<string, string>();
  let domainPreviewTimer: ReturnType<typeof setTimeout> | null = null;
  /** The drafts changed: the preview of the server is asked for a moment after the last key. */
  const previewDrafts = () => {
    if (domainPreviewTimer) clearTimeout(domainPreviewTimer);
    domainPreviewTimer = setTimeout(() => {
      domainPreviewTimer = null;
      app.codeFacts.preview(draftPicks(domainDrafts));
      app.setDomainPreview(domainDrafts.size > 0);
    }, 250);
  };
  /** Layers typed for districts and cities and not saved yet, per district or city ID. */
  const layerDrafts = new Map<string, string>();
  let layerPreviewTimer: ReturnType<typeof setTimeout> | null = null;
  const previewLayerDrafts = () => {
    if (layerPreviewTimer) clearTimeout(layerPreviewTimer);
    layerPreviewTimer = setTimeout(() => {
      layerPreviewTimer = null;
      app.codeFacts.previewLayers(layerPicks(layerDrafts));
    }, 250);
  };
  /** The lenses of the catalog: those of the lens data only with their data (an older model has none of them). */
  const catalogLenses = () => DRAWN_LENSES.filter((l) => !isFactLens(l) || factLensAvailable(l, app.facts, app.codeFacts.coverage) || app.scene.lens === l);
  /**
   * The sights of the lenses of AICB 0.5.530.215 in the filter bar: the token of Effects, the
   * sight of Wiring, the sight of Security (with routes). Each sets `scene.metric`.
   */
  const sightChoices = (): { label: string; options: { text: string; title: string; on: boolean; pick: () => void }[] }[] => {
    if (city()?.stage !== "full") return [];
    const lens = app.scene.lens;
    const pick = (metric: LensMetric) => () => app.setMetric(metric);
    if (lens === "effects") {
      const c = effectChoices(app.factInput, app.scene.metric);
      return c.length > 1 ? [{ label: w("effectsShows"), options: c.map((o) => ({ text: o.label, title: o.label, on: o.on, pick: pick(o.metric) })) }] : [];
    }
    if (lens === "wiring" && app.codeFacts.facts?.wiring) return [{ label: w("wiringShows"), options: wiringChoices(app.factInput, app.scene.metric).map((o) => ({ text: o.label, title: o.title, on: o.on, pick: pick(o.metric) })) }];
    if (lens === "security" && app.codeFacts.facts?.routes) return [{ label: w("securityShows"), options: securityChoices(app.factInput, app.scene.metric).map((o) => ({ text: o.label, title: o.title, on: o.on, pick: pick(o.metric) })) }];
    return [];
  };
  /** What a chip or a setting of the lens Path asks for. */
  const pathAction = (a: PathAction) => {
    if ("select" in a) return app.setSelection(a.select);
    if ("path" in a) return app.setPath(a.path);
    if ("way" in a) return app.setPathWay(a.way);
    if ("kinds" in a) return app.setFocus(withoutKinds(focusOf()));
    if (!app.walkPath()) say(w("noWay"));
  };
  const setLens = (lens: Lens) => app.setLens(lens);
  const back = () => {
    const v = history.back();
    if (v) restore(v);
  };
  const forward = () => {
    const v = history.forward();
    if (v) restore(v);
  };
  const restore = (v: ReturnType<typeof viewOf>) => {
    ctx.restoring = true;
    try {
      app.restoreView(v);
    } finally {
      ctx.restoring = false;
    }
  };
}
