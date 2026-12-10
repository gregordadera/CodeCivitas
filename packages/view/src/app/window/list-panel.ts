/**
 * The panel List (L): the result of the lens on screen as a sortable table, its count for the bar, copying it as text.
 *
 * It is one part of `startWindow` (`../window.ts`), run once in the order of the page; what it shares with the other
 * parts goes through the context (`context.ts`).
 */

import { NodeKind, type HealthView } from "@codecivitas/core";
import { domainList } from "../domain-lens.js";
import { routesList, securityList, securitySightOf } from "../security-lens.js";
import { effectsList } from "../effects-lens.js";
import { wiringList } from "../wiring-lens.js";
import { healthList } from "../health-lens.js";
import { analysisCyclesSection } from "../cycles-facts.js";
import { exportPartsSection } from "../facts-panel.js";
import { button, h } from "../../ui/dom.js";
import {
  contentRows,
  memberRelationRows,
  relationRows,
  listRowKey,
  sortRows,
  type ListModel,
  type SortDirection,
} from "../../ui/panels.js";
import { unusedOf, unusedRows } from "../unused.js";
import {
  complexityRowCount,
  complexityRows,
  DEFAULT_COMPLEXITY_LIST,
  shownMetric,
  toggleComplexityList,
  type ComplexityListState,
} from "../complexity.js";
import {
  DEFAULT_LAYERS_LIST,
  layersRowCount,
  layersRows,
  shownLayerMetric,
  toggleLayersList,
  type LayersListState,
} from "../layers.js";
import { impactList, impactRowCount, toggleImpactList } from "../impact.js";
import { architectureList } from "../architecture.js";
import {
  DEFAULT_HOTSPOTS_LIST,
  hotspotsRowCount,
  hotspotsRows,
  shownHotspotMetric,
  toggleHotspotsList,
  type HotspotsListState,
} from "../hotspots.js";
import { pathList, pathRowCount } from "../path.js";
import { changesRows, type GroundRow } from "../changes.js";
import { formatNumber } from "../../ui/number.js";
import { w } from "../window-text.js";
import { RovingList, ROW_KEY } from "../../ui/roving-list.js";
import { share, type WindowContext } from "./context.js";

const LIST_ROWS_MAX = 500;

export function setupListPanel(ctx: WindowContext): void {
  const {
    doc, renderer, app, cockpit, panelOpen, city, single, go, say, selectMembers, metricKey, openBuilding,
    memberLabelOf,
  } = ctx;
  share(ctx, {
    get listBody() { return listBody; },
    get listKey() { return listKey; },
    set listKey(value) { listKey = value; },
    get listCache() { return listCache; },
    set listCache(value) { listCache = value; },
    get countCache() { return countCache; },
    set countCache(value) { countCache = value; },
    get listRowCount() { return listRowCount; },
    get toggleList() { return toggleList; },
    get toggleStructure() { return toggleStructure; },
    get renderList() { return renderList; },
  });

  // --- list (L): the panel List -------------------------------------------------------------------------------

  /** Settings of the lists of Complexity and Layers: tab and filters, not part of the scene. */
  let complexityList: ComplexityListState = { ...DEFAULT_COMPLEXITY_LIST };
  let layersList: LayersListState = { ...DEFAULT_LAYERS_LIST };
  let hotspotsList: HotspotsListState = { ...DEFAULT_HOTSPOTS_LIST };
  let listSort: { key: string; direction: SortDirection } | null = null;
  const listBody = h(doc, "div", { cls: "list" });
  // One Tab stop for the rows, the arrows move in them.
  new RovingList(listBody, { rows: ".list-table tbody tr" });
  let listKey = "";
  /** What the list shows, kept as long as the view did not change: the bar counts its rows on every refresh. */
  let listCache: { key: string; model: ListModel | null } | null = null;
  const listViewKey = () => `${app.scene.select.join(",")}|${app.scene.lens}|${app.scene.lens === "unused" ? JSON.stringify(app.unusedFilter) + [...app.keptElsewhere.keys()].join(",") : ""}|${app.scene.lens === "changes" ? `${app.changesVersion}${JSON.stringify(app.changesFilter)}` : ""}|${app.arcs.length}|${JSON.stringify(app.scene.focus)}|${app.cityNo}:${city()?.nodeCount}|${city()?.stage}|${app.memberFocusRelations?.id ?? ""}|${metricKey()}|${JSON.stringify(complexityList)}|${JSON.stringify(layersList)}|${JSON.stringify(hotspotsList)}`;
  const listModel = (): ListModel | null => {
    const key = listViewKey();
    if (listCache?.key === key) return listCache.model;
    const c = city();
    let model: ListModel | null = null;
    if (c) {
      // The arcs start at a floor: the list names the members behind them.
      const member = app.memberFocusRelations;
      const i = single();
      if (member) model = memberRelationRows(member, app.relationsInfo.member ?? w("theMember"), (id) => app.indexOf(id));
      else if (app.scene.lens === "unused" && unusedOf(c)) model = unusedRows(c, app.unusedFilter, app.keptElsewhere);
      else if (app.scene.lens === "changes" && app.changes) model = changesRows(c, app.changes, app.changesFilter);
      else if (app.scene.lens === "complexity" && c.stage === "full") model = complexityRows(c, shownMetric(c, app.scene.metric), complexityList);
      else if (app.scene.lens === "hotspots" && c.stage === "full") model = hotspotsRows(c, app.hotspotHistory, shownHotspotMetric(c, app.scene.metric), hotspotsList);
      else if (app.scene.lens === "layers" && c.stage === "full") model = layersRows(c, shownLayerMetric(app.scene.metric), layersList);
      else if (app.scene.lens === "impact" && c.stage === "full") model = impactList(c, app.impact, app.impactFilter);
      else if (app.scene.lens === "architecture" && c.stage === "full") {
        model = architectureList(c, app.architecture, app.architectureFilter);
        // The cycles as the analysis states them, a section of their own.
        const extra = analysisCyclesSection(c, app.codeFacts.facts, (id) => app.indexOf(id));
        if (model && extra) model = { ...model, sections: [...(model.sections ?? []), extra] };
      } else if (app.scene.lens === "domain" && c.stage === "full") model = domainList(app.factInput, ctx.domainTab, app.domainPreview);
      else if (app.scene.lens === "security" && c.stage === "full") model = securitySightOf(app.scene.metric) === "routes" ? routesList(app.factInput) : securityList(app.factInput, (id) => memberLabelOf(id));
      else if (app.scene.lens === "effects" && c.stage === "full") model = effectsList(app.factInput, app.scene.metric);
      else if (app.scene.lens === "wiring" && c.stage === "full") model = wiringList(app.factInput, (id) => app.label(id));
      else if (app.scene.lens === "health" && c.stage === "full") model = healthList(app.factInput, app.healthView);
      else if (app.scene.lens === "path" && c.stage === "full") model = pathList(c, app.pathAnswer, app.pathView);
      else if (app.scene.lens === "relations" && app.scene.select.length > 0 && app.relationsInfo.mode === "focus") {
        model = relationRows(app.arcs, app.scene.select, (id) => app.indexOf(id), (id) => app.label(id));
      } else model = contentRows(c, i !== null && c.kind[i] !== NodeKind.Building ? i : i !== null ? c.parent[i]! : 0);
    }
    listCache = { key, model };
    return model;
  };
  /**
   * Rows of the list for the badge on the rail. The lenses that list every type of a large city count them while
   * the list is closed (building and sorting 100,000 rows on every change of the metric would cost a frame).
   */
  let countCache: { key: string; count: number | null } | null = null;
  const listRowCount = (): number | null => {
    const c = city();
    const lens = app.scene.lens;
    if (lens === "impact" && c && !app.memberFocusRelations) return c.stage === "full" ? impactRowCount(app.impact, app.impactFilter) : null;
    if (lens === "path" && c && !app.memberFocusRelations) return c.stage === "full" ? pathRowCount(c, app.pathAnswer, app.pathView) : null;
    if (!c || panelOpen("list") || app.memberFocusRelations || (lens !== "complexity" && lens !== "layers" && lens !== "hotspots")) {
      const model = listModel();
      // A list that shows only its first entries counts all of them.
      return model ? (model.total ?? model.rows.length) : null;
    }
    const key = listViewKey();
    if (countCache?.key === key) return countCache.count;
    const count = lens === "complexity" ? complexityRowCount(c, shownMetric(c, app.scene.metric), complexityList) : lens === "hotspots" ? hotspotsRowCount(c, app.hotspotHistory, shownHotspotMetric(c, app.scene.metric), hotspotsList) : layersRowCount(c, shownLayerMetric(app.scene.metric), layersList);
    countCache = { key, count };
    return count;
  };
  function toggleList() {
    listSort = null;
    listKey = "";
    ctx.togglePanel("list");
  }
  /** `O`: the panel Structure; opened by key, the focus goes into the tree, on the selected entry. */
  function toggleStructure() {
    ctx.togglePanel("structure");
    if (cockpit.panel === "structure") ctx.structurePanel.focusTree();
  }
  /** The list as tab-separated text, for a table program or the chat. */
  const copyList = () => {
    const model = listModel();
    if (!model) return;
    const rows = listSort ? sortRows(model.rows, listSort.key, listSort.direction) : model.rows;
    const clean = (v: unknown) => String(v ?? "").replace(/[\t\r\n]+/g, " ");
    const text = [model.columns.map((c) => c.label), ...rows.map((r) => model.columns.map((c) => clean(r.shown?.[c.key] ?? r.cells[c.key])))].map((r) => r.join("\t")).join("\n");
    navigator.clipboard.writeText(text).then(
      () => say(w("rowsCopied", { count: rows.length })),
      () => say(w("copyFailed")),
    );
  };
  const renderList = () => {
    if (!panelOpen("list")) return;
    const model = listModel();
    const key = `${listViewKey()}|${listSort?.key}${listSort?.direction}`;
    if (key === listKey) return;
    listKey = key;
    listBody.textContent = "";
    if (!model) {
      listBody.append(h(doc, "p", { cls: "muted", text: w("nothingToList") }));
      return;
    }
    const rows = listSort ? sortRows(model.rows, listSort.key, listSort.direction) : model.rows;
    listBody.append(h(doc, "div", { cls: "list-head" }, h(doc, "span", { text: model.title, title: model.title }), button(doc, w("copy"), copyList, { title: w("copyListHint") })));
    // Tabs and switches of a lens list (Complexity: types or districts, high or above, without tests).
    const toggle = (id: string) => {
      if (app.scene.lens === "complexity") complexityList = toggleComplexityList(complexityList, id);
      else if (app.scene.lens === "layers") layersList = toggleLayersList(layersList, id);
      else if (app.scene.lens === "hotspots") hotspotsList = toggleHotspotsList(hotspotsList, id);
      else if (app.scene.lens === "impact") return app.setImpactFilter(toggleImpactList(app.impactFilter, id));
      else if (app.scene.lens === "health" && (id === "health:compiler" || id === "health:refactor" || id === "health:coverage" || id === "health:findings")) return app.setHealthView(id.slice("health:".length) as HealthView);
      else if (app.scene.lens === "domain" && (id === "domains" || id === "districts")) ctx.domainTab = id;
      // Another tab has other columns: its own default order.
      if (id === "types" || id === "districts" || id === "hotspots" || id === "changed" || id === "cities") listSort = null;
      renderList();
      ctx.renderRail();
    };
    if (model.tabs && model.tabs.length > 0) {
      const tabs = h(doc, "div", { cls: "opts list-tabs", attrs: { role: "radiogroup", "aria-label": w("listShows") } });
      for (const t of model.tabs) tabs.append(button(doc, t.label, () => toggle(t.id), { ...(t.title ? { title: t.title } : {}), attrs: { role: "radio", "aria-checked": String(t.on) } }));
      listBody.append(tabs);
    }
    if (model.chips && model.chips.length > 0) {
      const chips = h(doc, "div", { cls: "opts list-chips" });
      for (const t of model.chips) chips.append(button(doc, t.label, () => toggle(t.id), { ...(t.title ? { title: t.title } : {}), attrs: { role: "checkbox", "aria-checked": String(t.on) } }));
      listBody.append(chips);
    }
    if (model.empty && rows.length === 0) listBody.append(h(doc, "p", { cls: "muted", text: model.empty }));
    // The views of Health whose data come on request say "turn them on below": the switch stands right here too.
    if (app.scene.lens === "health" && rows.length === 0 && (app.healthView === "findings" || app.healthView === "compiler")) {
      const part = app.healthView === "findings" ? "insights" : "diagnostics";
      const sw = exportPartsSection(app.status, app.codeFacts)?.switches.find((x) => x.part === part);
      if (sw && !sw.on) listBody.append(h(doc, "div", { cls: "opts parts" }, ctx.partSwitch(sw, () => {
        listKey = "";
        renderList();
      })));
    }
    if (model.columns.length === 0) return;
    const cellText = (row: { cells: Record<string, string | number>; shown?: Record<string, string> }, key: string) => {
      const shown = row.shown?.[key];
      if (shown !== undefined) return shown;
      const v = row.cells[key];
      return typeof v === "number" ? formatNumber(v) : (v ?? "");
    };
    const table = h(doc, "table", { cls: "list-table" });
    const head = h(doc, "tr");
    for (const col of model.columns) {
      const sorted = listSort?.key === col.key ? listSort.direction : null;
      const th = h(doc, "th", { attrs: { "aria-sort": sorted === "asc" ? "ascending" : sorted === "desc" ? "descending" : "none" } });
      th.append(
        button(doc, col.label + (sorted === "asc" ? " ▲" : sorted === "desc" ? " ▼" : ""), () => {
          listSort = { key: col.key, direction: sorted === "asc" ? "desc" : sorted === "desc" ? "asc" : col.numeric ? "desc" : "asc" };
          renderList();
        }, { cls: col.numeric ? "num" : "" }),
      );
      head.append(th);
    }
    const body = h(doc, "tbody");
    for (const row of rows.slice(0, LIST_ROWS_MAX)) {
      const tr = h(doc, "tr", { attrs: { tabindex: "-1", [ROW_KEY]: listRowKey(row, model.columns) } });
      for (const col of model.columns) {
        // A long name is cut with "…" so the numbers stay in view (narrow panel): the whole name under the pointer.
        const text = cellText(row, col.key);
        tr.append(h(doc, "td", { cls: col.numeric ? "num" : "", text, attrs: { "data-label": col.label }, ...(!col.numeric && text.length > 18 ? { title: text } : {}) }));
      }
      const ground = (row as GroundRow).ground;
      if (row.index === null && ground) {
        // A type that went (lens Changes): no building to select, the brownfield it left to look at.
        const act = () => {
          renderer.lookAtGround(ground.x, ground.z);
          ctx.noteCamera();
          say(ground.text);
        };
        tr.onclick = act;
      }
      if (row.members && row.members.length > 1) {
        // A cycle (lens Architecture): its members are selected and framed; a large one is framed only.
        const members = row.members;
        const act = () => selectMembers(members);
        tr.onclick = act;
      } else if (row.index !== null) {
        const index = row.index;
        // A row that stands for a member also opens its code: the building shows its floors, the member is read. A
        // station of the lens Path is only flown to: selecting it would ask another question.
        const act = () => {
          if (row.look) return app.lookAt(index);
          go(index);
          if (row.open !== undefined) openBuilding(index, row.open);
        };
        tr.onclick = act;
      }
      body.append(tr);
    }
    if (rows.length > LIST_ROWS_MAX) body.append(h(doc, "tr", {}, h(doc, "td", { cls: "muted", text: w("moreRows", { count: rows.length - LIST_ROWS_MAX }), attrs: { colspan: String(model.columns.length) } })));
    table.append(h(doc, "thead", {}, head), body);
    const scroll = h(doc, "div", { cls: "list-scroll" }, table);
    if (model.footer) scroll.append(h(doc, "p", { cls: "list-foot muted", text: model.footer }));
    // Further tables of the lens (Layers: the cities with more than one layer); a click selects as above.
    for (const [n, section] of (model.sections ?? []).entries()) {
      const t = h(doc, "table", { cls: "list-table" });
      const hr = h(doc, "tr");
      for (const col of section.columns) hr.append(h(doc, "th", {}, h(doc, "span", { cls: col.numeric ? "num" : "", text: col.label })));
      const b = h(doc, "tbody");
      for (const row of section.rows.slice(0, LIST_ROWS_MAX)) {
        const tr = h(doc, "tr", { attrs: { tabindex: "-1", [ROW_KEY]: `${n}:${listRowKey(row, section.columns)}` } });
        for (const col of section.columns) tr.append(h(doc, "td", { cls: col.numeric ? "num" : "", text: cellText(row, col.key), attrs: { "data-label": col.label } }));
        if (row.index !== null) {
          const index = row.index;
          const act = () => (row.look ? app.lookAt(index) : go(index));
          tr.onclick = act;
        }
        b.append(tr);
      }
      t.append(h(doc, "thead", {}, hr), b);
      scroll.append(h(doc, "h4", { cls: "list-section", text: section.title }), t);
    }
    listBody.append(scroll);
    fitListTables();
  };
  /**
   * A table wider than the panel (320 px: lifetime, building or place outside, only a scroll bar) is laid out in two
   * lines per row instead: the first column as the name, the rest with their column names under it. Measured, so tables
   * of numbers stay tables; again when the panel changes its width.
   */
  const fitListTables = () => {
    for (const table of listBody.querySelectorAll<HTMLTableElement>(".list-table")) {
      table.classList.remove("stacked");
      const room = table.parentElement?.clientWidth ?? 0;
      if (room > 0 && table.scrollWidth > room + 1) table.classList.add("stacked");
    }
  };
  let listWidth = 0;
  const listObserver = doc.defaultView && "ResizeObserver" in doc.defaultView ? new doc.defaultView.ResizeObserver(() => {
    // Only a new width matters: stacking changes the height, which must not measure again.
    if (listBody.clientWidth === listWidth) return;
    listWidth = listBody.clientWidth;
    fitListTables();
  }) : null;
  listObserver?.observe(listBody);
}
