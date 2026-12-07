/**
 * The filter bar over the city: what the view shows and why, each restriction with its way back, the choices of a lens.
 *
 * It is one part of `startWindow` (`../window.ts`), run once in the order of the page; what it shares with the other
 * parts goes through the context (`context.ts`).
 */

import { domainChips } from "../domain-lens.js";
import { routesChips, securityChips, securitySightOf } from "../security-lens.js";
import { effectsChips } from "../effects-lens.js";
import { wiringChips } from "../wiring-lens.js";
import { healthChips } from "../health-lens.js";
import { button, h } from "../../ui/dom.js";
import { filterChips, relationTotals } from "../../ui/panels.js";
import { unusedChips } from "../unused.js";
import { complexityChips, shownMetric } from "../complexity.js";
import { layersChips, shownLayerMetric } from "../layers.js";
import { impactChips } from "../impact.js";
import { architectureChips } from "../architecture.js";
import { hotspotsChips, shownHotspotMetric } from "../hotspots.js";
import { pathChips, pathChoices } from "../path.js";
import { changesBasisChoice, changesChips } from "../changes.js";
import { newTourWords as nw } from "../../ui/tour-new-text.js";
import { w } from "../window-text.js";
import { share, type WindowContext } from "./context.js";

export function setupFilterBar(ctx: WindowContext): void {
  const { doc, $, lacks, noChanges, app, detailsById, city, focusOf, withoutKinds, sightChoices, pathAction } = ctx;
  share(ctx, {
    get filters() { return filters; },
    get filtersKey() { return filtersKey; },
    set filtersKey(value) { filtersKey = value; },
    get renderFilters() { return renderFilters; },
  });

  // --- filter bar -------------------------------------------------------------------------------------------

  const filters = $("filters");
  let filtersKey = "";
  const renderFilters = () => {
    // Capped arcs: the counts of the one selected building are those of its card, all relations.
    const info = app.relationsInfo;
    const one = app.scene.select.length === 1 && !info.member ? detailsById.get(app.scene.select[0]!) : undefined;
    const totals = one ? relationTotals(one.counts) : undefined;
    // While "changed together" is shown no arc of a relation is drawn: a count of them would say there are none.
    const chips = app.togetherShown ? [] : filterChips(app.scene, totals ? { ...info, totals } : info, (id) => app.label(id));
    // The lens Unused: what it counts, and every restriction with its way back.
    const extra: { text: string; title: string; remove?: () => void; pick?: () => void }[] =
      app.scene.lens === "unused"
        ? unusedChips(city(), app.unusedFilter, app.keptElsewhere).map((c) => ({ text: c.text, title: c.title, ...(c.without ? { remove: () => app.setUnusedFilter(c.without!) } : {}) }))
        : app.scene.lens === "changes"
          ? (noChanges() ? [] : changesChips(app.changes, app.changesPending, app.changesFilter, app.visitBasis)).map((c) => ({ text: c.text, title: c.title, ...(c.without ? { remove: () => app.setChangesFilter(c.without!) } : {}) }))
          : app.scene.lens === "complexity"
            ? complexityChips(city(), shownMetric(city(), app.scene.metric))
            : app.scene.lens === "hotspots"
            ? hotspotsChips(city(), app.hotspotHistory, shownHotspotMetric(city(), app.scene.metric))
            : app.scene.lens === "layers"
              ? layersChips(city(), shownLayerMetric(app.scene.metric))
              : app.scene.lens === "impact"
                ? impactChips(city(), app.scene.select, app.impact, app.impactFilter, (id) => app.label(id)).map((c) => {
                    const r = c.remove;
                    const remove = !r ? undefined : "select" in r ? () => app.setSelection(r.select) : "filter" in r ? () => app.setImpactFilter(r.filter) : () => app.setFocus(withoutKinds(focusOf()));
                    return { text: c.text, title: c.title, ...(remove ? { remove } : {}) };
                  })
                : app.scene.lens === "architecture"
                  ? architectureChips(city(), app.architecture, app.architectureFilter).map((c) => ({ text: c.text, title: c.title, ...(c.without ? { remove: () => app.setArchitectureFilter(c.without!) } : {}) }))
                  : app.scene.lens === "path"
                    ? pathChips(city(), app.scene.select, app.pathAnswer, (id) => app.label(id), app.pathView).map((c) => ({ text: c.text, title: c.title, ...(c.remove ? { remove: () => pathAction(c.remove!) } : {}), ...(c.pick ? { pick: () => pathAction(c.pick!) } : {}) }))
                    : app.scene.lens === "domain"
                      ? domainChips(app.factInput, app.domainPreview)
                      : app.scene.lens === "security"
                        ? securitySightOf(app.scene.metric) === "routes"
                          ? routesChips(app.factInput)
                          : securityChips(app.factInput)
                        : app.scene.lens === "health"
                          ? healthChips(app.factInput, app.healthView)
                          : app.scene.lens === "effects"
                            ? effectsChips(app.factInput, app.scene.metric)
                            : app.scene.lens === "wiring"
                              ? wiringChips(app.factInput, app.scene.metric)
                              : [];
    // A walk of the lens Path that plays (or just ended) can become the user's own tour, right
    // beside "Walk this path"; the panel Tours goes on with it.
    if (app.walkShown && !lacks("save")) {
      extra.push({ text: nw("takeWalk"), title: nw("takeWalkHint"), pick: () => {
        ctx.setPanel("tours");
        void ctx.tourNew.takeWalk();
      } });
    }
    // The lens Path asks one of three questions and shows up to three ways: each a group of choices.
    // The lens Changes counts since the last analysis or since the user's last visit: a choice of two.
    type Choice = { label: string; options: { text: string; title: string; on: boolean; disabled?: boolean; pick: () => void }[] };
    const choices: Choice[] =
      app.scene.lens === "path" && city()?.stage === "full"
        ? pathChoices(city(), app.scene.select, app.pathAnswer, app.pathView).map((c) => ({ label: c.label, options: c.options.map((o) => ({ text: o.text, title: o.title, on: o.on, pick: () => pathAction(o.pick) })) }))
        : app.scene.lens === "changes" && city()?.stage === "full"
          ? (noChanges() ? [] : [changesBasisChoice(app.changesFilter, app.visitBasis)]).map((c) => ({ label: c.label, options: c.options.map((o) => ({ text: o.text, title: o.title, on: o.on, ...(o.disabled ? { disabled: true } : {}), pick: () => app.setChangesFilter(o.next) })) }))
          : sightChoices();
    if (app.scene.lens === "relations" && city()?.stage === "full" && !app.togetherShown) {
      const focus = focusOf();
      choices.unshift({ label: w("rest"), options: (["dim", "isolate"] as const).map((rest) => {
        const text = w(rest === "dim" ? "restDim" : "restHidden");
        return { text, title: text, on: focus.rest === rest, pick: () => app.setFocus({ ...focus, rest }) };
      }) });
    }
    const key = JSON.stringify(chips) + JSON.stringify(extra) + JSON.stringify(choices);
    if (key === filtersKey) return;
    filtersKey = key;
    filters.textContent = "";
    filters.hidden = chips.length + extra.length + choices.length === 0;
    for (const choice of choices) {
      const group = h(doc, "span", { cls: "chip choice", attrs: { role: "radiogroup", "aria-label": choice.label } });
      group.append(h(doc, "span", { cls: "muted", text: choice.label }));
      for (const o of choice.options) {
        const b = button(doc, o.text, o.pick, { title: o.title, attrs: { role: "radio", "aria-checked": String(o.on) } });
        // Off with its reason in the tooltip: the button says why it cannot be chosen.
        if (o.disabled) {
          b.disabled = true;
          b.setAttribute("aria-disabled", "true");
        }
        group.append(b);
      }
      filters.append(group);
      // On a phone the group is one line that is swiped: the chosen one stays in sight when the bar is drawn anew.
      const chosen = group.querySelector<HTMLElement>('[aria-checked="true"]');
      if (chosen && group.scrollWidth > group.clientWidth) group.scrollLeft = chosen.offsetLeft - group.offsetLeft - group.clientWidth / 3;
    }
    for (const chip of extra) {
      if (chip.pick) {
        filters.append(button(doc, chip.text, chip.pick, { cls: "chip act", title: chip.title }));
        continue;
      }
      const el = h(doc, "span", { cls: chip.remove ? "chip" : "chip info", text: chip.text, title: chip.title });
      if (chip.remove) el.append(button(doc, "×", chip.remove, { title: chip.title, attrs: { "aria-label": `${chip.title}: ${chip.text}` } }));
      filters.append(el);
    }
    for (const chip of chips) {
      const el = h(doc, "span", { cls: chip.remove ? "chip" : "chip info", text: chip.text, ...(chip.title && !chip.remove ? { title: chip.title } : {}) });
      const removal = chip.remove;
      if (removal) {
        el.append(
          button(doc, "×", () => ("select" in removal ? app.setSelection(removal.select) : app.setFocus(removal.focus)), {
            title: chip.title ?? w("remove"),
            attrs: { "aria-label": `${chip.title ?? w("remove")}: ${chip.text}` },
          }),
        );
      }
      filters.append(el);
    }
  };
}
