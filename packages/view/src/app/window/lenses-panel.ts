/**
 * The panel Lenses: the catalog of the lenses, the settings of the active one, its parts on request and the key.
 *
 * It is one part of `startWindow` (`../window.ts`), run once in the order of the page; what it shares with the other
 * parts goes through the context (`context.ts`).
 */

import { layerUndirectedOf, REPAIR_TOUR_NAME } from "@codecivitas/core";
import { isFactLens } from "../fact-lens.js";
import { routesHowTo, securityChoices, securityHowTo, securitySightOf } from "../security-lens.js";
import { effectChoices, effectsHowTo } from "../effects-lens.js";
import { wiringChoices, wiringHowTo } from "../wiring-lens.js";
import { healthChoices } from "../health-lens.js";
import { compileNow, reviewSection } from "../../ui/live-blocks.js";
import { understoodWords } from "../understood.js";
import { hasKinds, kindsToggleText } from "../floor-facts.js";
import { domainFieldNode } from "../domain-edit.js";
import { lensCatalog, lensInfo } from "../../ui/cockpit.js";
import { button, h } from "../../ui/dom.js";
import { layerStyleLensItem } from "../layer-style.js";
import { unusedLimits, unusedNotes, unusedSwitches } from "../unused.js";
import { metricOptions, shownMetric } from "../complexity.js";
import { hasInfrastructure, layerOptions, shownLayerMetric } from "../layers.js";
import { architectureSwitches } from "../architecture.js";
import { historySentence, hotspotMetricOptions, shownHotspotMetric } from "../hotspots.js";
import { pathChoices, QUESTION_WORDS, shownWays } from "../path.js";
import { changesBasisChoice, changesNotes, changesSwitches } from "../changes.js";
import { newTourWords as nw } from "../../ui/tour-new-text.js";
import { w } from "../window-text.js";
import { share, type WindowContext } from "./context.js";

export function setupLensesPanel(ctx: WindowContext): void {
  const {
    doc, bridge, lacks, noChanges, app, night, city, metricKey, catalogLenses, pathAction, setLens, goToMember,
    focusSettings, showBuildings, openDomainField, legendSection, renderKeyContent, startTour, setPanel, rebuild,
    section, item, para, radios, partsSection, coverageFileSection,
  } = ctx;
  share(ctx, {
    get renderLenses() { return renderLenses; },
  });

  const renderLenses = () => {
    const info = app.relationsInfo;
    const key = `${metricKey()}|${app.layerStyle}|${JSON.stringify(app.scene.focus)}|${JSON.stringify(app.unusedFilter)}|${app.changesVersion}|${app.chronicleVersion}|${JSON.stringify(app.changesFilter)}|${app.scene.lens === "unused" ? app.keptElsewhere.size : 0}|${app.scene.select.length > 0}|${app.scene.lens === "domain" ? `${app.build.on}:${app.scene.select[0] ?? ""}` : ""}|${night()}|${city()?.nodeCount}|${city()?.stage}|${info.mode}|${app.arcs.length}|${app.mapView}|${app.floors?.type ?? ""}|${app.codeFacts.version}|${app.floorKinds}|${JSON.stringify(app.codeFacts.exportParts)}|${app.codeFacts.partAsked("testedBy")}${app.codeFacts.partAsked("diagnostics")}|${app.status.freshness?.running ?? ""}|${app.healthView}|${app.codeFacts.coverageAsking}|${app.tourBuiltins.length}|${app.live.version}|${app.understoodShown}:${app.understood !== null}|${app.scene.lens === "path" ? `${app.walkShown}${lacks("save")}` : ""}`;
    rebuild("lenses", key, (body) => {
      for (const group of lensCatalog(catalogLenses())) {
        section(body, group.title);
        for (const l of group.lenses) body.append(item(l.name, l.question, () => setLens(l.lens), { pressed: app.scene.lens === l.lens, ...(l.key ? { key: l.key } : {}) }));
        // "What do I know already?": a switch of the overview, not a lens (`understood.ts`).
        if (app.understood && city()?.stage === "full" && group.lenses.some((l) => l.lens === "overview")) {
          const words = understoodWords();
          const toggle = item(words.switchLabel, words.switchQuestion, () => app.setUnderstoodShown(!app.understoodShown), { pressed: app.understoodShown });
          toggle.classList.add("understood-switch");
          toggle.title = `${words.switchTitle} ${words.switchHint}`;
          body.append(toggle);
        }
      }
      const active = lensInfo(app.scene.lens);
      section(body, w("lensSettings", { name: active.name }));
      if (app.scene.lens === "unused") {
        // The switches of the stage on screen: stage 1 has one, stage 2 the filters of the list.
        const switches = unusedSwitches(city(), app.unusedFilter);
        const checks = h(doc, "div", { cls: "opts" });
        for (const s of switches.filter((x) => x.kind === "check")) checks.append(button(doc, s.label, () => app.setUnusedFilter(s.next), { title: s.title, attrs: { role: "checkbox", "aria-checked": String(s.on) } }));
        body.append(checks);
        const levels = switches.filter((x) => x.kind === "choice");
        if (levels.length > 0) body.append(radios(w("level"), levels.map((s) => ({ text: s.label, on: s.on, title: s.title, pick: () => app.setUnusedFilter(s.next) }))));
        for (const text of unusedNotes(city(), app.keptElsewhere)) body.append(para(text));
        // The limits of the analysis in the provider's words: short, the whole text behind a disclosure.
        const limits = unusedLimits(city());
        if (limits) {
          const fold = h(doc, "details", { cls: "limits" }, h(doc, "summary", { text: limits.summary, title: limits.title }));
          for (const sentence of limits.sentences) fold.append(h(doc, "p", { text: sentence, attrs: { lang: "en" } }));
          body.append(fold);
        }
      } else if (noChanges() && app.scene.lens === "changes") {
        body.append(para(bridge.limits!.note("analyse")));
      } else if (app.scene.lens === "changes") {
        const checks = h(doc, "div", { cls: "opts" });
        for (const s of changesSwitches(app.changesFilter)) checks.append(button(doc, s.label, () => app.setChangesFilter(s.next), { title: s.title, attrs: { role: "checkbox", "aria-checked": String(s.on) } }));
        if (app.changes) body.append(checks);
        const since = changesBasisChoice(app.changesFilter, app.visitBasis);
        body.append(h(doc, "div", { cls: "muted label", text: since.label }), radios(since.label, since.options.map((o) => ({ text: o.text, on: o.on, title: o.title, ...(o.disabled ? { disabled: true } : {}), pick: () => app.setChangesFilter(o.next) }))));
        // Without a chronicle the second choice is off; the reason stands under it.
        const off = since.options.find((o) => o.disabled);
        if (off) body.append(para(off.title));
        for (const text of changesNotes(city(), app.changes, app.changesPending, app.changesFilter, app.visitBasis)) body.append(para(text));
        // The changed places of the branch by risk, asked of the provider on request.
        const review = reviewSection(doc, app.live, {
          open: (row) => (row.memberId ? goToMember(row.typeId, row.memberId) : showBuildings([row.typeId])),
          show: showBuildings,
          startTour,
          tours: app.tourBuiltins,
        });
        if (review) body.append(review);
      } else if (app.scene.lens === "complexity") {
        // The metric: every one of core, those the package does not carry greyed out with the reason.
        const options = metricOptions(city(), shownMetric(city(), app.scene.metric));
        const group = h(doc, "div", { cls: "opts metrics", attrs: { role: "radiogroup", "aria-label": w("colourBy") } });
        for (const o of options) {
          const b = button(doc, o.label, () => app.setMetric(o.metric), { title: o.title, attrs: { role: "radio", "aria-checked": String(o.on) } });
          if (!o.available) {
            b.disabled = true;
            b.append(h(doc, "span", { cls: "why", text: o.reason ?? "" }));
          }
          group.append(b);
        }
        body.append(h(doc, "div", { cls: "muted label", text: w("colourBy") }), group);
      } else if (app.scene.lens === "hotspots") {
        // The complexity weighed against the changes: the metrics of Complexity that say how hard a type is to change.
        const options = hotspotMetricOptions(city(), shownHotspotMetric(city(), app.scene.metric));
        const group = h(doc, "div", { cls: "opts metrics", attrs: { role: "radiogroup", "aria-label": w("complexityBy") } });
        for (const o of options) {
          const b = button(doc, o.label, () => app.setMetric(o.metric), { title: o.title, attrs: { role: "radio", "aria-checked": String(o.on) } });
          if (!o.available) {
            b.disabled = true;
            b.append(h(doc, "span", { cls: "why", text: o.reason ?? "" }));
          }
          group.append(b);
        }
        body.append(h(doc, "div", { cls: "muted label", text: w("complexityAgainst") }), group);
        // Without a history the city stays in daylight: the sentence why, and the way to the complexity alone.
        const why = historySentence(app.hotspotHistory);
        if (why) body.append(para(why), h(doc, "div", { cls: "opts" }, button(doc, w("complexityAlone"), () => setLens("complexity"), { title: w("complexityAloneHint") })));
      } else if (app.scene.lens === "layers") {
        const options = layerOptions(city(), shownLayerMetric(app.scene.metric));
        const group = h(doc, "div", { cls: "opts metrics", attrs: { role: "radiogroup", "aria-label": w("colourBy") } });
        for (const o of options) {
          const b = button(doc, o.label, () => app.setMetric(o.metric), { title: o.title, attrs: { role: "radio", "aria-checked": String(o.on) } });
          if (!o.available) b.disabled = true;
          group.append(b);
        }
        body.append(group);
        if (shownLayerMetric(app.scene.metric) === "layer" && hasInfrastructure(city())) {
          const li = layerStyleLensItem(app.layerStyle, layerUndirectedOf(city()));
          body.append(item(li.title, li.sub, ctx.openLayerStyle));
        }
      } else if (app.scene.lens === "impact") {
        // The kinds of the focus count for the impact too; tests and the uncertain ones can be hidden.
        body.append(focusSettings(true));
        const fi = app.impactFilter;
        const checks = h(doc, "div", { cls: "opts" });
        checks.append(
          button(doc, w("showTests"), () => app.setImpactFilter({ ...fi, tests: !fi.tests }), { title: w("showTestsHint"), attrs: { role: "checkbox", "aria-checked": String(fi.tests) } }),
          button(doc, w("showUncertain"), () => app.setImpactFilter({ ...fi, uncertain: !fi.uncertain }), { title: w("showUncertainHint"), attrs: { role: "checkbox", "aria-checked": String(fi.uncertain) } }),
        );
        body.append(checks);
        if (app.scene.select.length === 0) body.append(para(w("impactSelect")));
      } else if (app.scene.lens === "architecture") {
        const checks = h(doc, "div", { cls: "opts" });
        for (const sw of architectureSwitches(app.architecture, app.architectureFilter)) checks.append(button(doc, sw.label, () => app.setArchitectureFilter(sw.next), { title: sw.title, attrs: { role: "checkbox", "aria-checked": String(sw.on) } }));
        body.append(checks);
        if (hasInfrastructure(city())) {
          const li = layerStyleLensItem(app.layerStyle, layerUndirectedOf(city()));
          body.append(item(li.title, li.sub, ctx.openLayerStyle));
        }
      } else if (app.scene.lens === "path") {
        // The question, the way in front, the kinds of relations followed, and the walk along the way.
        const r = app.pathAnswer;
        for (const [ci, choice] of pathChoices(city(), app.scene.select, r, app.pathView).entries()) {
          body.append(h(doc, "div", { cls: "muted label", text: ci === 1 ? w("wayInFront") : w("question") }), radios(choice.label, choice.options.map((o) => ({ text: o.text, on: o.on, title: o.title, pick: () => pathAction(o.pick) }))));
        }
        body.append(focusSettings(true));
        if (shownWays(r).some((s) => s.way.stations.length >= 2)) {
          const opts = h(doc, "div", { cls: "opts" }, button(doc, w("walkPath"), () => pathAction({ walk: true }), { title: w("walkPathHint") }));
          // A walk that plays (or just ended) can become the user's own tour: the panel Tours
          // takes it over and opens the editor; it names a tour there that would be lost first.
          if (app.walkShown && !lacks("save")) {
            // The panel Tours shows how it goes on (taking over, a warning, the editor).
            opts.append(button(doc, nw("takeWalk"), () => {
              setPanel("tours");
              void ctx.tourNew.takeWalk();
            }, { title: nw("takeWalkHint") }));
          }
          body.append(opts);
        }
        if (app.scene.select.length === 0) body.append(para(w("pathNoSelection", { gate: QUESTION_WORDS.gate.title })));
      } else if (app.scene.lens === "relations") {
        body.append(focusSettings());
        if (app.scene.select.length === 0) body.append(para(w("relationsSelect")));
      } else if (app.scene.lens === "health") {
        // Two lists of one question: the compiler or the refactor list; the compiler on request.
        const choices = healthChoices(app.factInput, app.healthView);
        body.append(radios(w("healthShows"), choices.map((c) => ({ text: c.label, on: c.on, title: c.title, pick: () => app.setHealthView(c.view) }))));
        if (app.healthView === "coverage") coverageFileSection(body);
        else if (app.healthView === "findings") partsSection(body, "insights");
        else partsSection(body, "diagnostics");
        // The compiler on request, beside the one of the analysis.
        const compile = app.healthView === "compiler" ? compileNow(doc, app.live) : null;
        if (compile) body.append(compile);
        // The built-in tour of this question, when the server can make it.
        if (app.tourBuiltins.some((b) => b.name === REPAIR_TOUR_NAME)) {
          body.append(h(doc, "div", { cls: "opts" }, button(doc, w("repairTourButton"), () => startTour(REPAIR_TOUR_NAME), { title: w("repairTourHint") })));
        }
      } else if (app.scene.lens === "domain") {
        body.append(para(w("domainHowTo")));
        // The button leads to the field of the district: the selected one, or the district of the
        // selected building; with a district or city selected in the build mode its card has the field already.
        const c = city();
        const at = app.scene.select[0] !== undefined ? app.indexOf(app.scene.select[0]) : undefined;
        const placeSelected = c !== null && at !== undefined && domainFieldNode(c, at) === at;
        if (app.build.on && placeSelected) body.append(para(w("domainInBuild")));
        else if (lacks("analyse")) body.append(para(bridge.limits!.note("analyse"), "muted"));
        else body.append(h(doc, "div", { cls: "opts" }, button(doc, w("domainOpenBuild"), openDomainField, { title: w("domainInBuild") })));
      } else if (app.scene.lens === "security") {
        // Two sights: the entrances, and the HTTP routes as signs.
        if (app.codeFacts.facts?.routes !== undefined) body.append(radios(w("securityShows"), securityChoices(app.factInput, app.scene.metric).map((c) => ({ text: c.label, on: c.on, title: c.title, pick: () => app.setMetric(c.metric) }))));
        body.append(para(securitySightOf(app.scene.metric) === "routes" ? routesHowTo() : securityHowTo(app.factInput)));
      } else if (app.scene.lens === "effects") {
        const choices = effectChoices(app.factInput, app.scene.metric);
        if (choices.length > 0) body.append(radios(w("effectsShows"), choices.map((c) => ({ text: c.label, on: c.on, title: c.label, pick: () => app.setMetric(c.metric) }))));
        body.append(para(effectsHowTo()));
      } else if (app.scene.lens === "wiring") {
        body.append(radios(w("wiringShows"), wiringChoices(app.factInput, app.scene.metric).map((c) => ({ text: c.label, on: c.on, title: c.title, pick: () => app.setMetric(c.metric) }))));
        body.append(para(wiringHowTo(app.scene.metric)));
      } else body.append(para(w("noSettings")));
      // The floors by kind of method: wherever the floors of the opened building show their visibility.
      if (hasKinds(app.openTypeDetails) && !isFactLens(app.scene.lens)) {
        const t = kindsToggleText();
        body.append(h(doc, "div", { cls: "opts" }, button(doc, t.label, () => app.setFloorKinds(!app.floorKinds), { title: t.title, attrs: { role: "checkbox", "aria-checked": String(app.floorKinds) } })));
      }
      section(body, w("legend"));
      legendSection.textContent = "";
      renderKeyContent(legendSection);
      body.append(legendSection);
    });
  };
}
