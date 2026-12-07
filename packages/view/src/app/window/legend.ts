/**
 * The legend line at the foot of the city and the whole legend with the key to the city, which opens in the panel
 * Lenses; the planning and the changes since the last analysis beside it.
 *
 * It is one part of `startWindow` (`../window.ts`), run once in the order of the page; what it shares with the other
 * parts goes through the context (`context.ts`).
 */

import type { ModelChangesInfo, PlanningState } from "@codecivitas/core";
import { isFactLens } from "../fact-lens.js";
import { domainKey, domainLegend } from "../domain-lens.js";
import { routesKey, routesLegend, securityKey, securityLegend, securitySightOf } from "../security-lens.js";
import { effectsKey, effectsLegend } from "../effects-lens.js";
import { wiringKey, wiringLegend } from "../wiring-lens.js";
import { healthKey, healthLegend } from "../health-lens.js";
import { analysisCyclesLegend, analysisCyclesNote } from "../cycles-facts.js";
import { togetherLegend } from "../together.js";
import { understoodLegend } from "../understood.js";
import { trailLegend } from "../trail.js";
import { button, h, openTextPopup } from "../../ui/dom.js";
import { cityKey, fineArcsLegend, floorLegend, legendItems, type LegendItem } from "../../ui/panels.js";
import { planningLine } from "../../ui/planning-line.js";
import { changesLine } from "../../ui/changes-line.js";
import { unusedLegend } from "../unused.js";
import { complexityKey, complexityLegendLine, shownMetric } from "../complexity.js";
import { layersKey, layersLegendLine, shownLayerMetric } from "../layers.js";
import { countText, type LensKey } from "../../ui/lens-key.js";
import { impactKey, impactLegendLine } from "../impact.js";
import { architectureKey, architectureLegendLine } from "../architecture.js";
import { hotspotsKey, hotspotsLegendLine, shownHotspotMetric } from "../hotspots.js";
import { pathKey as pathLensKey, pathLegendLine } from "../path.js";
import { changesLegend } from "../changes.js";
import { constructionLegend } from "../construction.js";
import { formatNumber } from "../../ui/number.js";
import { w } from "../window-text.js";
import { share, type WindowContext } from "./context.js";

export function setupLegend(ctx: WindowContext): void {
  const { doc, $, renderer, bridge, lacks, noChanges, app, night, city, swatch } = ctx;
  share(ctx, {
    get lensLegend() { return lensLegend; },
    get legendKey() { return legendKey; },
    set legendKey(value) { legendKey = value; },
    get legendNow() { return legendNow; },
    set legendNow(value) { legendNow = value; },
    get legendMore() { return legendMore; },
    set legendMore(value) { legendMore = value; },
    get renderLegend() { return renderLegend; },
    get legendSection() { return legendSection; },
    get renderKeyContent() { return renderKeyContent; },
  });

  // --- legend -----------------------------------------------------------------------------------------------

  const legend = $("legend-items");
  const legendBar = $("legend");
  const factsLine = $("facts");
  // The planning by the agent: the offer or the progress, one line before the facts.
  const planningText = h(doc, "span", { cls: "facts", attrs: { id: "planning" } });
  planningText.hidden = true;
  factsLine.before(planningText);
  // The changes since the last analysis: one button in the legend, the list behind it.
  let changesShown: string[] = [];
  const changesButton = button(doc, "", () => openTextPopup(doc, changesButton, changesShown, w("changesSince")), { attrs: { id: "changes" } });
  changesButton.hidden = true;
  planningText.before(changesButton);
  let lastChanges: ModelChangesInfo | undefined;
  let lastPlanning: PlanningState | undefined;
  /**
   * Buildings under construction: one entry whatever the lens, since the scaffolds are always there; with an
   * opened building whose lines changed, the floors that carry a scaffold.
   */
  const constructionItems = () => {
    if (city()?.stage !== "full" || !renderer.setConstruction) return [];
    const item = constructionLegend(app.construction);
    if (!item) return [];
    const floors = app.mapView ? null : app.floors;
    const open = floors ? app.construction?.types.find((t) => t.id === floors.type) : undefined;
    return open && open.change !== "deleted" ? [item, { swatch: "scaffold" as const, text: w("scaffoldFloor") }] : [item];
  };
  /** The agent's trail: each agent in its colour, the light of what is likely next. */
  const trailItems = () => {
    const shown = app.trailShown;
    return shown.prints > 0 || shown.glows ? trailLegend(app.trailAgentRows, shown) : [];
  };
  /** The renderer draws the landscape and the land abroad: only then the legend and the key name them. */
  const landShown = () => renderer.stats().landscape !== undefined;
  /** More arcs than the map draws in full: the legend says how many more there are, before everything else. */
  const fineArcItems = () => fineArcsLegend(renderer.stats().arcs, night());
  /** The legend of the lens on screen; an opened building puts the meaning of its floors first. */
  const lensLegend = (kinds?: ReadonlySet<string>) => {
    const floors = app.mapView ? null : app.floors;
    const lens = app.scene.lens;
    if (lens === "unused") return unusedLegend(city(), app.unusedFilter, app.keptElsewhere, floors);
    if (lens === "changes") return [...(floors ? floorLegend(floors) : []), ...(noChanges() ? [{ swatch: "none" as const, text: bridge.limits!.note("analyse") }] : changesLegend(app.changes, app.changesPending, app.changesFilter, app.visitBasis))];
    if (lens === "complexity") return [...(floors ? floorLegend(floors) : []), ...complexityLegendLine(city(), shownMetric(city(), app.scene.metric), night())];
    if (lens === "hotspots") return [...(floors ? floorLegend(floors) : []), ...hotspotsLegendLine(city(), app.hotspotHistory, shownHotspotMetric(city(), app.scene.metric), night())];
    if (lens === "layers") return [...(floors ? floorLegend(floors) : []), ...layersLegendLine(city(), shownLayerMetric(app.scene.metric), night(), app.layerStyle)];
    if (lens === "impact") return [...(floors ? floorLegend(floors) : []), ...impactLegendLine(city(), app.impact, night())];
    if (lens === "architecture") return [...(floors ? floorLegend(floors) : []), ...architectureLegendLine(city(), app.architecture, app.layerStyle), ...(city()?.stage === "full" ? analysisCyclesLegend(app.codeFacts.facts) : [])];
    if (lens === "domain") return [...(floors ? floorLegend(floors) : []), ...domainLegend(app.factInput, night(), app.domainPreview)];
    if (lens === "security") return [...(floors ? floorLegend(floors) : []), ...(securitySightOf(app.scene.metric) === "routes" ? routesLegend(app.factInput) : securityLegend(app.factInput))];
    if (lens === "effects") return [...(floors ? floorLegend(floors) : []), ...effectsLegend(app.factInput, app.scene.metric)];
    if (lens === "wiring") return [...(floors ? floorLegend(floors) : []), ...wiringLegend(app.factInput, app.scene.metric)];
    if (lens === "health") return [...(floors ? floorLegend(floors) : []), ...healthLegend(app.factInput, app.healthView)];
    if (lens === "path") return [...(floors ? floorLegend(floors) : []), ...pathLegendLine(city(), app.pathAnswer, app.pathView)];
    return legendItems(lens, app.relationsInfo.mode, city(), kinds, floors, night(), landShown(), renderer.mode.mode === "2d");
  };
  /** The whole legend of a lens that counts, as a table: sample, word, range, count with a bar of its share. */
  const renderLensKey = (into: HTMLElement, key: LensKey) => {
    into.append(h(doc, "h4", { text: key.title }));
    renderKeyRows(into, key.rows);
    // A grid of counts by two tiers (lens Hotspots): every cell in the colour of the tier it gives, with its count.
    if (key.matrix) {
      const m = key.matrix;
      const grid = h(doc, "table", { cls: "lens-matrix", attrs: { "aria-label": w("matrixLabel", { title: m.title, rows: m.rowAxis, cols: m.colAxis }) } });
      grid.append(h(doc, "caption", { cls: "muted", text: w("matrixCaption", { rows: m.rowAxis, cols: m.colAxis }), title: m.title }));
      m.cells.forEach((line, r) => {
        const tr = h(doc, "tr", {}, h(doc, "th", { cls: "axis", text: m.rows[r]!, title: `${m.rowAxis} ${m.rowWords[r]}`, attrs: { scope: "row" } }));
        line.forEach((cell, c) => {
          const td = h(doc, "td", { cls: `${cell.count === 0 ? "empty" : ""}${cell.hot ? " hot" : ""}`.trim(), text: cell.count === 0 ? "·" : formatNumber(cell.count), title: cell.title });
          td.style.background = cell.color;
          td.style.color = cell.ink;
          td.setAttribute("aria-label", w("matrixCell", { row: m.rowWords[r]!, col: m.colWords[c]!, count: cell.count }));
          tr.append(td);
        });
        grid.append(tr);
      });
      const foot = h(doc, "tr", {}, h(doc, "th", {}));
      m.cols.forEach((label, c) => foot.append(h(doc, "th", { cls: "axis", text: label, title: `${m.colAxis}: ${m.colWords[c]}`, attrs: { scope: "col" } })));
      grid.append(foot);
      into.append(grid);
    }
    for (const s of key.sections ?? []) {
      into.append(h(doc, "h4", { cls: "sub", text: s.title }));
      renderKeyRows(into, s.rows);
    }
    for (const note of key.notes) into.append(h(doc, "p", { cls: "muted", text: note }));
  };
  /** The rows of a key as a table: sample, word with its range, count with a bar of its share; explaining rows below. */
  const renderKeyRows = (into: HTMLElement, keyRows: LensKey["rows"]) => {
    if (keyRows.length > 0) {
      const table = h(doc, "table", { cls: "lens-key" });
      for (const r of keyRows.filter((x) => !x.explain)) {
        const word = h(doc, "td", { cls: "word" });
        if (r.swatch !== "none") word.append(swatch(r.swatch, r.color));
        word.append(doc.createTextNode(r.label));
        // The range or manner under the word, not in a column of its own: in a narrow panel the word keeps its width.
        if (r.detail) word.append(h(doc, "span", { cls: "detail muted", text: r.detail }));
        const amount = h(doc, "td", { cls: "count", text: r.count === undefined ? "" : formatNumber(r.count) });
        const bar = h(doc, "td", { cls: "bar" });
        if (r.share !== undefined) {
          const track = h(doc, "span", { cls: "track", attrs: { "aria-hidden": "true" } });
          const width = Math.max(r.share > 0 ? 2 : 0, Math.round(r.share * 100));
          if (r.parts && r.parts.length > 0) {
            // How the count splits up (Layers: certain, by the provider, from names), each part in its own pattern.
            for (const p of r.parts) {
              const part = h(doc, "span", { cls: `part ${p.swatch}`, title: p.title });
              part.style.width = `${Math.max(1, p.share * width)}%`;
              if (p.color) {
                part.style.background = p.color;
                part.style.color = p.color;
              }
              track.append(part);
            }
          } else {
            const part = h(doc, "span", { cls: "part box" });
            part.style.width = `${width}%`;
            const fill = r.barColor ?? r.color;
            if (fill) part.style.background = fill;
            track.append(part);
          }
          bar.append(track);
        }
        const tr = h(doc, "tr", { ...(r.title ? { title: r.title } : {}), ...(r.explain ? { cls: "explain" } : {}) }, word, amount, bar);
        if (r.count !== undefined) tr.setAttribute("aria-label", `${r.label}${r.detail ? `, ${r.detail}` : ""}: ${countText(r.count, r.share)}`);
        table.append(tr);
      }
      into.append(table);
    }
    // What the samples mean (Layers: solid, hatched, dotted): lines under the table, as in the legend.
    for (const r of keyRows.filter((x) => x.explain)) {
      const line = h(doc, "div", { cls: "legend-line" });
      if (r.swatch !== "none") line.append(swatch(r.swatch, r.color));
      line.append(doc.createTextNode(r.detail ? `${r.label}: ${r.detail}` : r.label));
      into.append(line);
    }
  };
  let legendKey = "";
  /** The items of the legend line on screen: the panel Structure names the colours of its dots with them. */
  let legendNow: readonly LegendItem[] = [];
  // "…" next to the legend line: the whole legend in the panel Lenses. Outside the line, so a long line (floors and
  // tiers of an opened building) cannot push it onto the second row that is cut off.
  let legendMore: HTMLButtonElement | null = null;
  const renderLegend = () => {
    const info = app.relationsInfo;
    const kinds = info.mode === "focus" ? new Set(app.arcs.map((a) => a.kind)) : undefined;
    // With a member chosen the arcs are those of the member: name the kinds that are on screen.
    const memberKinds = app.memberFocusRelations;
    const shownKinds = memberKinds ? new Set([...memberKinds.callers, ...memberKinds.callees].map((r) => r.edge as string)) : kinds;
    // The map from above shows no floors, so its legend names none.
    // Footprints are live and few: before what the line cuts off first.
    // "Changed together" draws only its own arcs: the legend explains those instead of the lens.
    const items = app.togetherShown
      ? [...togetherLegend(), ...trailItems(), ...constructionItems()]
      : app.understoodShown && app.understood
        ? [...understoodLegend(city(), app.understood), ...trailItems(), ...constructionItems()]
        : [...fineArcItems(), ...trailItems(), ...lensLegend(shownKinds), ...constructionItems()];
    const key = JSON.stringify(items);
    legendNow = items;
    if (key !== legendKey) {
      legendKey = key;
      legend.textContent = "";
      for (const item of items) {
        const el = h(doc, "span", item.line ? { title: item.text } : {});
        if (item.swatch !== "none") el.append(swatch(item.swatch, item.color));
        el.append(doc.createTextNode(item.line ?? item.text));
        legend.append(el);
      }
    }
    // The rest of the line first: what it takes decides how much of the legend fits.
    const s = app.status;
    const parts: string[] = [];
    if (s.counts) parts.push(w("factsCounts", { types: s.counts.types, relations: s.counts.edges, typeWord: w("typeWord", { count: s.counts.types }), relationWord: w("relationWord", { count: s.counts.edges }) }));
    if (app.scene.lens === "relations" && info.mode === "focus") parts.push(w("arcs", { count: info.shown }));
    factsLine.textContent = parts.join(" · ");
    keyButton.hidden = city()?.stage !== "full";
    // While the city is laid out again after a suggestion the status says "loading" for a moment; the line stays.
    if (s.state !== "loading") lastPlanning = s.planning;
    const plan = city()?.stage === "full" ? planningLine(lastPlanning, app.agent) : null;
    planningText.hidden = plan === null;
    planningText.textContent = plan?.text ?? "";
    // The whole sentence and the cost: the line may show only its short form or end in "…".
    planningText.title = plan ? [plan.text, plan.title].filter(Boolean).join("\n") : "";
    planningText.classList.remove("short");
    // The short form is said whole: it does not shrink any more, the legend has its "…".
    const planningShort = () => {
      if (!plan?.short || planningText.textContent === plan.short) return;
      planningText.textContent = plan.short;
      planningText.classList.add("short");
    };
    // Kept while the city is laid out again; a new model file without a comparison yet takes it away.
    if (s.state !== "loading") lastChanges = s.changes;
    // The relation-only changes from the lens of the same analysis, so the line counts like the lens.
    const changes = city()?.stage === "full" ? changesLine(lastChanges, app.analysisChanges) : null;
    // In the lens Changes since the last analysis the filter bar counts the same changes, and the legend needs the
    // room of the line for all five kinds; since the last visit the line says what the lens does not.
    const same = app.scene.lens === "changes" && app.changesFilter.visit !== true;
    changesButton.hidden = changes === null || same;
    changesButton.textContent = changes?.text ?? "";
    changesButton.title = changes?.title ?? "";
    changesShown = changes?.lines ?? [];
    // Cut off: an entry wrapped onto the second row, which the bar does not show (again after a resize).
    const first = legend.firstElementChild as HTMLElement | null;
    const last = legend.lastElementChild as HTMLElement | null;
    // A first entry wider than the room of the line (a narrow window) would show cut in the middle of a word: it
    // stays out of sight, and the "…" has it.
    const isClipped = () => first !== null && first.offsetWidth > legend.clientWidth + 1;
    const isCut = () => isClipped() || (first !== null && last !== null && last.offsetTop > first.offsetTop);
    // The legend of the lens comes first: what else the line holds gives way, step by step, until it fits (at 1280 px the
// changes, the planning and the counts left the complexity lens its title only). First the
    // changes say it in a few words (the tooltip and the list keep the rest), then the counts go, then the planning
    // line takes less room.
    factsLine.hidden = false;
    legendBar.classList.remove("tight");
    if (first !== null && isCut()) {
      if (changes && !changesButton.hidden) changesButton.textContent = changes.short;
      if (isCut()) planningShort();
      if (isCut()) factsLine.hidden = true;
      if (isCut()) legendBar.classList.add("tight");
    }
    // The planning sentence that does not fit its room says it in a few words; the tooltip keeps the sentence.
    if (!planningText.hidden && planningText.scrollWidth > planningText.clientWidth + 1) planningShort();
    const clipped = isClipped();
    if (first) first.style.visibility = clipped ? "hidden" : "";
    const legendCut = isCut();
    // The lenses that count say what is not shown on the line, and so does a line that is cut off: the whole legend
    // is one click away.
    if (!legendMore) {
      legendMore = button(doc, "…", () => {
        ctx.openPanel("lenses");
        legendSection.scrollIntoView({ block: "start" });
      }, { cls: "link legend-more", title: w("legendMoreHint") });
      legendMore.setAttribute("aria-label", w("legendMore"));
      legend.after(legendMore);
    }
    legendMore.hidden = !(legendCut || app.scene.lens === "complexity" || app.scene.lens === "layers" || app.scene.lens === "impact" || app.scene.lens === "architecture" || app.scene.lens === "path" || app.scene.lens === "hotspots" || isFactLens(app.scene.lens));
  };

  // The whole legend and the key to the city: in the panel Lenses, opened from the legend line by its button.
  const keyButton = $<HTMLButtonElement>("key-open");
  const legendSection = h(doc, "div", { cls: "key", attrs: { id: "legend-full" } });
  const renderKeyContent = (into: HTMLElement) => {
    const info = app.relationsInfo;
    const kinds = info.mode === "focus" ? new Set(app.arcs.map((a) => a.kind)) : undefined;
    // The lenses that count have a table of their own; the floors of an opened building and the sites stay lines.
    const lens = app.scene.lens;
    let counting =
      lens === "complexity"
        ? complexityKey(city(), shownMetric(city(), app.scene.metric), night())
        : lens === "hotspots"
        ? hotspotsKey(city(), app.hotspotHistory, shownHotspotMetric(city(), app.scene.metric), night())
        : lens === "layers"
          ? layersKey(city(), shownLayerMetric(app.scene.metric), night(), app.layerStyle)
          : lens === "impact"
            ? impactKey(city(), app.impact, app.impactFilter, night())
            : lens === "architecture"
              ? architectureKey(city(), app.architecture, app.architectureFilter, app.layerStyle)
              : lens === "path"
                ? pathLensKey(city(), app.pathAnswer, app.pathView)
                : lens === "domain"
                  ? domainKey(app.factInput, night(), app.domainPreview)
                  : lens === "security"
                    ? securitySightOf(app.scene.metric) === "routes"
                      ? routesKey(app.factInput)
                      : securityKey(app.factInput)
                    : lens === "health"
                      ? healthKey(app.factInput, app.healthView)
                      : lens === "effects"
                        ? effectsKey(app.factInput, app.scene.metric)
                        : lens === "wiring"
                          ? wiringKey(app.factInput, app.scene.metric, (id) => app.label(id))
                          : null;
    if (app.togetherShown || app.understoodShown) counting = null;
    // The lens Architecture names the analysis' cycles beside its own.
    if (counting && lens === "architecture" && app.codeFacts.facts && app.codeFacts.facts.cycles.cycles.length > 0) counting = { ...counting, notes: [...counting.notes, ...analysisCyclesLegend(app.codeFacts.facts).map((x) => x.text), analysisCyclesNote()] };
    const floors = app.mapView ? null : app.floors;
    const items = app.togetherShown
      ? [...togetherLegend(), ...trailItems(), ...constructionItems()]
      : app.understoodShown && app.understood
        ? [...understoodLegend(city(), app.understood), ...trailItems(), ...constructionItems()]
        : counting
        ? [...fineArcItems(), ...trailItems(), ...(floors ? floorLegend(floors) : []), ...constructionItems()]
        : [...fineArcItems(), ...trailItems(), ...lensLegend(kinds), ...constructionItems()];
    if (counting) renderLensKey(into, counting);
    for (const item of items) {
      const line = h(doc, "div", { cls: "legend-line" });
      if (item.swatch !== "none") line.append(swatch(item.swatch, item.color));
      line.append(doc.createTextNode(item.text));
      into.append(line);
    }
    // Building land has no buildings to explain yet.
    if (city()?.stage !== "full") return;
    // Where nothing moves by itself (the map, reduced motion, the lowest graphics level) the key says what stands, not what flies.
    const stats = renderer.stats();
    const calm = ctx.reducedMotion() || stats.detail?.level === 1;
    for (const section of cityKey(city(), night(), stats.airport !== undefined, landShown(), renderer.mode.mode === "2d", !lacks("agent"), calm)) {
      const table = h(doc, "table", {});
      for (const entry of section.entries) {
        const word = h(doc, "td", { cls: "word" });
        if (entry.swatch && entry.swatch !== "none") word.append(swatch(entry.swatch, entry.color));
        word.append(doc.createTextNode(entry.word));
        const meaning = h(doc, "td", { text: entry.meaning });
        if (entry.look) meaning.append(h(doc, "div", { cls: "muted", text: entry.look }));
        table.append(h(doc, "tr", {}, word, meaning, h(doc, "td", { cls: "count", text: entry.count === undefined ? "" : formatNumber(entry.count) })));
      }
      into.append(h(doc, "h4", { text: section.title }), table);
    }
  };
  keyButton.onclick = () => {
    ctx.openPanel("lenses");
    legendSection.scrollIntoView({ block: "start" });
  };
}
