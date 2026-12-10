/**
 * The cockpit: the bar of areas, the one open panel and its width, the free rectangle of the city, the lens chip, and
 * the building blocks the panels are drawn with.
 *
 * It is one part of `startWindow` (`../window.ts`), run once in the order of the page; what it shares with the other
 * parts goes through the context (`context.ts`).
 */

import { isOpenOrder, type Lens, type ViewPanelId } from "@codecivitas/core";
import { coverageFileTexts } from "../coverage-lens.js";
import { understoodWords } from "../understood.js";
import { exportPartsSection } from "../facts-panel.js";
import { partStateWord } from "../facts-panel.js";
import { fitPlaceBar } from "../../ui/place-bar-fit.js";
import {
  AREA_ICONS,
  areas,
  badges,
  lensInfo,
  panelWidthFor,
  panelWidthRange,
  RAIL_WIDTH,
  railKey,
  zones,
  type Zones,
} from "../../ui/cockpit.js";
import { widthSplitter } from "../../ui/splitter.js";
import { button, h } from "../../ui/dom.js";
import { todoCounts } from "../todos.js";
import { complexityChipName, shownMetric } from "../complexity.js";
import { layersRoleChipName } from "../layers.js";
import { hotspotsChipName, shownHotspotMetric } from "../hotspots.js";
import { suggestedDrafts } from "../proposals.js";
import { tourBadge } from "../../ui/tour-text.js";
import { w } from "../window-text.js";
import { share, type WindowContext } from "./context.js";

/** Cookie with the width the panel was dragged to. */
const PANEL_WIDTH_COOKIE = "codecivitas_panel_width";

export function setupCockpit(ctx: WindowContext): void {
  const {
    doc, $, prefs, bridge, lacks, app, cockpit, panelOpen, city, path, code, appearanceButton, renderCard, listBody,
    listRowCount, win, renderMap, structurePanel,
  } = ctx;
  share(ctx, {
    get top() { return top; },
    get rail() { return rail; },
    get panelBox() { return panelBox; },
    get panelTitle() { return panelTitle; },
    get panelBody() { return panelBody; },
    get panelPin() { return panelPin; },
    get codeBox() { return codeBox; },
    get lensChip() { return lensChip; },
    get areaList() { return areaList; },
    get areaName() { return areaName; },
    get railButtons() { return railButtons; },
    get railFor() { return railFor; },
    set railFor(value) { railFor = value; },
    get bodies() { return bodies; },
    get panelKeys() { return panelKeys; },
    get layoutZones() { return layoutZones; },
    get setPanel() { return setPanel; },
    get panelChanged() { return panelChanged; },
    get togglePanel() { return togglePanel; },
    get openPanel() { return openPanel; },
    get closePanel() { return closePanel; },
    get renderRail() { return renderRail; },
    get renderLensChip() { return renderLensChip; },
    get chipFitFor() { return chipFitFor; },
    set chipFitFor(value) { chipFitFor = value; },
    get fitTopBar() { return fitTopBar; },
    get rebuild() { return rebuild; },
    get section() { return section; },
    get item() { return item; },
    get para() { return para; },
    get sentenceBox() { return sentenceBox; },
    get radios() { return radios; },
    get partSwitch() { return partSwitch; },
    get partsSection() { return partsSection; },
    get coverageFileSection() { return coverageFileSection; },
  });

  // --- cockpit: bar of areas, one panel, the free rectangle ---------------------------------------------------

  /** What took room beside the city at the last layout, and the latest check of the framing it asked for. */
  let roomNow: { code: boolean; panel: boolean } | null = null;
  let reframeToken = 0;
  /** Width the user dragged the panel to. */
  let panelWidth: number | null = Number(prefs.getItem(PANEL_WIDTH_COOKIE)) || null;
  const top = $("top");
  const rail = $("rail");
  const panelBox = $("panel");
  const panelTitle = $("panel-title");
  const panelBody = $("panel-body");
  const panelPin = $<HTMLButtonElement>("panel-pin");
  const codeBox = $("code");
  const lensChip = $<HTMLButtonElement>("lens-chip");
  const announce = $("announce");
  // Upkeep comes with the city chronicle: a server that keeps the visits of the solution shown.
  const areaList = () => areas(app.agent, { upkeep: app.chronicle !== null });
  const areaName = (id: ViewPanelId) => areaList().find((a) => a.id === id)?.name ?? id;
  const railButtons = new Map<ViewPanelId, HTMLButtonElement>();
  let railFor = "";
  /** The button of the bar that takes the Tab stop (roving tabindex). */
  let railCurrent: HTMLElement | null = null;
  const bodies: Record<ViewPanelId, HTMLElement> = {
    lenses: h(doc, "div"),
    places: h(doc, "div"),
    list: listBody,
    tours: h(doc, "div"),
    agent: h(doc, "div"),
    settings: h(doc, "div"),
    upkeep: h(doc, "div"),
    structure: structurePanel.root,
  };
  for (const body of Object.values(bodies)) {
    body.hidden = true;
    panelBody.append(body);
  }
  const panelKeys = new Map<ViewPanelId, string>();

  const SVG = "http://www.w3.org/2000/svg";
  const icon = (id: ViewPanelId) => {
    const svg = doc.createElementNS(SVG, "svg");
    svg.setAttribute("viewBox", "0 0 24 24");
    svg.setAttribute("aria-hidden", "true");
    for (const shape of AREA_ICONS[id]) {
      if ("path" in shape) {
        const p = doc.createElementNS(SVG, "path");
        p.setAttribute("d", shape.path);
        svg.append(p);
      } else {
        const c = doc.createElementNS(SVG, "circle");
        c.setAttribute("cx", String(shape.circle[0]));
        c.setAttribute("cy", String(shape.circle[1]));
        c.setAttribute("r", String(shape.circle[2]));
        svg.append(c);
      }
    }
    return svg;
  };

  /** Lays out the zones: the panel and the code take room, the city gets the rest (`--city-*`). */
  function layoutZones() {
    const win = doc.defaultView;
    // The visible part of the window, unzoomed. Not `innerWidth`: on a phone the layout viewport widens to content
    // that is too wide, and a city laid out for a wider window would keep it that wide.
    const vv = win?.visualViewport;
    const width = vv ? Math.round(vv.width * vv.scale) : (win?.innerWidth ?? 1280);
    const height = vv ? Math.round(vv.height * vv.scale) : (win?.innerHeight ?? 800);
    const dragged = parseInt(doc.documentElement.style.getPropertyValue("--code-width"), 10);
    const laid = zones({ width, height, panel: cockpit.panel !== null, panelWidth, code: code.isOpen, codeWidth: dragged > 0 ? dragged : null });
    // Presenting a tour, the city takes the whole window; the bars stay laid out underneath, out of sight.
    const z: Zones = ctx.presenting ? { ...laid, city: { left: 0, top: 0, width, height } } : laid;
    // The code panel or a panel opened or closed and the city got another room: what was framed and is covered
    // afterwards glides back into view (`keepFramed`). Measured now, while canvas and panels are as they were; checked
    // once the canvas has its new size. A window that is only resized, or a code column dragged wider, moves nothing.
    const room = { code: code.isOpen, panel: cockpit.panel !== null };
    const before = ctx.zonesNow?.city;
    const toggled = roomNow !== null && (roomNow.code !== room.code || roomNow.panel !== room.panel);
    roomNow = room;
    if (toggled && before && !ctx.presenting && (before.width !== z.city.width || before.height !== z.city.height || before.left !== z.city.left || before.top !== z.city.top)) {
      const framed = app.framedNow();
      const token = ++reframeToken;
      if (framed) requestAnimationFrame(() => requestAnimationFrame(() => token === reframeToken && app.keepFramed(framed)));
    }
    ctx.zonesNow = z;
    ctx.layout = z.layout;
    const body = doc.body;
    body.dataset.layout = z.layout;
    body.classList.toggle("panel-open", cockpit.panel !== null);
    body.classList.toggle("code-below", z.codeBelow);
    // In a narrow window the panel has the sheet; the code waits underneath until it closes.
    codeBox.style.visibility = code.isOpen && !z.code ? "hidden" : "";
    const style = doc.documentElement.style;
    style.setProperty("--city-l", `${z.city.left}px`);
    style.setProperty("--city-t", `${z.city.top}px`);
    style.setProperty("--city-w", `${z.city.width}px`);
    style.setProperty("--city-h", `${z.city.height}px`);
    style.setProperty("--city-r", `${width - z.city.left - z.city.width}px`);
    style.setProperty("--city-b", `${height - z.city.top - z.city.height}px`);
    const place = (el: HTMLElement, r: Zones["panel"]) => {
      if (!r) return;
      el.style.left = `${r.left}px`;
      el.style.top = `${r.top}px`;
      el.style.width = `${r.width}px`;
      el.style.height = `${r.height}px`;
    };
    place(panelBox, z.panel);
    place(codeBox, z.code);
  }

  /** Opens a panel (null: closes it). `byUser`: the user did it, which counts as activity; else the agent asked. */
  function setPanel(next: ViewPanelId | null, byUser = true) {
    const before = cockpit.panel;
    if (next) cockpit.open(next);
    else cockpit.close();
    panelChanged(before, byUser);
  }
  function panelChanged(before: ViewPanelId | null, byUser: boolean) {
    const now = cockpit.panel;
    if (now === before) return;
    if (now) {
      panelKeys.delete(now);
      panelBody.scrollTop = 0;
      const b = railButtons.get(now);
      if (b) railCurrent = b;
      if (!before) {
        panelBox.classList.remove("opening");
        void panelBox.offsetWidth;
        panelBox.classList.add("opening");
      }
    }
    // Focus inside a panel that closed goes back to its symbol in the bar.
    const focusInPanel = panelBox.contains(doc.activeElement);
    app.notePanel(now, byUser);
    ctx.refresh();
    if (focusInPanel && !now && before) railButtons.get(before)?.focus();
  }
  /** Opens `id`, or closes it if open; null: the last panel (`P`). */
  function togglePanel(id: ViewPanelId | null, byUser = true) {
    if (id === null) return setPanel(cockpit.panel ? null : cockpit.last, byUser);
    setPanel(cockpit.panel === id ? null : id, byUser);
  }
  function openPanel(id: ViewPanelId) {
    setPanel(id);
  }
  const closePanel = () => setPanel(null);
  $("panel-close").onclick = closePanel;
  panelPin.onclick = () => {
    cockpit.pinned = !cockpit.pinned;
    panelPin.setAttribute("aria-pressed", String(cockpit.pinned));
    // A pinned panel keeps the card beside it in a medium window; an unpinned one may make it wait (`cardYields`).
    renderCard();
  };
  lensChip.onclick = () => togglePanel("lenses");

  // The panel can be dragged wider, for a long list.
  const grip = $("panel-grip");
  grip.addEventListener("pointerdown", (e) => {
    e.preventDefault();
    grip.setPointerCapture(e.pointerId);
    const move = (m: PointerEvent) => {
      panelWidth = panelWidthFor(ctx.layout, doc.defaultView?.innerWidth ?? 1280, m.clientX - RAIL_WIDTH);
      layoutZones();
      renderMap();
    };
    // The drag ends with the button, and also when the browser takes the pointer (a touch turned into a scroll, a pen
    // out of range): the listeners go either way, and the width reached so far is kept.
    const up = () => {
      grip.removeEventListener("pointermove", move);
      grip.removeEventListener("pointerup", up);
      grip.removeEventListener("pointercancel", up);
      grip.removeEventListener("lostpointercapture", up);
      if (panelWidth) prefs.setItem(PANEL_WIDTH_COOKIE, String(panelWidth));
    };
    grip.addEventListener("pointermove", move);
    grip.addEventListener("pointerup", up);
    grip.addEventListener("pointercancel", up);
    grip.addEventListener("lostpointercapture", up);
  });
  // And with the keys (V9d): the grip is a separator, ← and → move it, the width is kept as after a drag.
  widthSplitter(grip, {
    name: "panel",
    controls: "panel",
    pane: "before",
    range: () => panelWidthRange(ctx.layout, doc.defaultView?.innerWidth ?? 1280, panelWidth),
    set: (width) => {
      panelWidth = width;
      layoutZones();
      renderMap();
      prefs.setItem(PANEL_WIDTH_COOKIE, String(width));
    },
  });

  const renderRail = () => {
    const list = areaList();
    const key = `${list.map((a) => `${a.id}:${a.name}`).join("|")}|${ctx.layout}`;
    if (key !== railFor) {
      railFor = key;
      rail.textContent = "";
      railButtons.clear();
      rail.setAttribute("aria-orientation", ctx.layout === "narrow" ? "horizontal" : "vertical");
      for (const a of list) {
        if (a.foot) rail.append(h(doc, "span", { cls: "gap", attrs: { "aria-hidden": "true" } }), appearanceButton);
        const b = button(doc, "", () => togglePanel(a.id), { title: a.title, attrs: { "aria-label": a.title, "aria-controls": "panel", "aria-expanded": "false" } });
        b.append(icon(a.id), h(doc, "span", { cls: "name", text: a.name, attrs: { "aria-hidden": "true" } }));
        railButtons.set(a.id, b);
        rail.append(b);
      }
      if (railCurrent && !rail.contains(railCurrent)) railCurrent = null;
    }
    const station = app.firstStart.caption;
    const counts = badges({
      listRows: city()?.stage === "full" ? listRowCount() : null,
      // A tour of the agent or from a file counts its stations; else the first flight while it runs.
      tour: tourBadge(app.tour) ?? (station ? { step: station.step, of: station.of } : null),
      marks: app.scene.marks.length,
      suggestion: app.pendingSuggestion,
      orders: app.orders.orders.filter(isOpenOrder).length + suggestedDrafts(app.proposals.list) + app.proposals.list.filter((p) => p.state === "ordered" || p.state === "deviates").length,
      todos: todoCounts(app.todos).open,
      upkeep: ctx.chronicleUnseen(),
    });
    for (const [id, b] of railButtons) {
      b.setAttribute("aria-expanded", String(cockpit.panel === id));
      const badge = counts[id];
      let el = b.querySelector<HTMLElement>(".badge");
      if (!badge) el?.remove();
      else {
        if (!el) {
          el = h(doc, "span", { attrs: { "aria-hidden": "true" } });
          b.append(el);
        }
        el.className = badge.agent ? "badge agent" : "badge";
        el.textContent = badge.text;
      }
    }
    const current = railCurrent ?? railButtons.values().next().value ?? null;
    for (const b of rail.querySelectorAll<HTMLElement>("button")) b.tabIndex = b === current ? 0 : -1;
  };
  rail.addEventListener("focusin", (e) => {
    if (e.target instanceof HTMLButtonElement) {
      railCurrent = e.target;
      for (const b of rail.querySelectorAll<HTMLElement>("button")) b.tabIndex = b === railCurrent ? 0 : -1;
    }
  });
  // The arrow keys move inside the bar; the keys stay out of the city (driving, Home).
  rail.addEventListener("keydown", (e) => {
    // Only the buttons on screen: the narrow bar hides the appearance button, which would trap the focus.
    const all = [...rail.querySelectorAll<HTMLButtonElement>("button")];
    const shown = all.filter((b) => b.getClientRects().length > 0);
    const buttons = shown.length > 0 ? shown : all;
    const at = buttons.indexOf(doc.activeElement as HTMLButtonElement);
    if (at < 0) return;
    const next = railKey(e.key, at, buttons.length, ctx.layout);
    if (next === null) return;
    e.preventDefault();
    e.stopPropagation();
    buttons[next]!.focus();
  });

  let chipLens: Lens | null = null;
  let chipMetric: string | null = null;
  const renderLensChip = () => {
    const info = lensInfo(app.scene.lens);
    // A lens with a metric names it: "Complexity · lines", "Layers · by role".
    const metric = app.metric;
    const name = app.scene.lens === "complexity" && metric ? complexityChipName(shownMetric(city(), metric)) : app.scene.lens === "hotspots" ? hotspotsChipName(shownHotspotMetric(city(), metric)) : app.scene.lens === "layers" && metric === "role" ? layersRoleChipName() : info.name;
    lensChip.querySelector(".name")!.textContent = name;
    // The lens Changes since the last visit asks its own question; a long question has a short form for the chip.
    const question = app.scene.lens === "changes" && app.changesFilter.visit ? w("sinceVisitQuestion") : info.question;
    lensChip.querySelector(".question")!.textContent = app.scene.lens === "changes" && app.changesFilter.visit ? question : (info.chip ?? info.question);
    lensChip.title = w("chipTitle", { name: info.name, question });
    lensChip.setAttribute("aria-label", w("chipLabel", { name: info.name, question }));
    if (app.understoodShown) {
      const words = understoodWords();
      lensChip.querySelector(".name")!.textContent = words.chip;
      lensChip.querySelector(".question")!.textContent = words.chipQuestion;
      lensChip.title = w("chipTitle", { name: words.chip, question: words.chipQuestion });
      lensChip.setAttribute("aria-label", w("chipLabel", { name: words.chip, question: words.chipQuestion }));
    }
    lensChip.setAttribute("aria-expanded", String(panelOpen("lenses")));
    // A change of lens is announced.
    if (chipLens !== null && chipLens !== app.scene.lens) announce.textContent = w("announceLens", { name, question: info.question });
    else if (chipMetric !== null && chipLens === app.scene.lens && chipMetric !== (metric ?? "")) announce.textContent = w("announceMetric", { name });
    chipLens = app.scene.lens;
    chipMetric = metric ?? "";
  };
  /**
   * The question of the lens chip gives way before the path is cut, the parts before the current place before its
   * name (`ui/place-bar-fit.ts`): one step after another, measured after each. Only when the bar's
   * words or the window changed; a narrow window never shows the question and shows the current place alone (its CSS).
   */
  let chipFitFor = "";
  const fitTopBar = () => {
    const shown = [...top.children].map((el) => ((el as HTMLElement).hidden ? "0" : "1")).join("");
    const key = `${ctx.layout}|${win.innerWidth}|${shown}|${top.textContent}`;
    if (key === chipFitFor) return;
    chipFitFor = key;
    lensChip.classList.remove("no-question");
    path.classList.remove("squeeze-parts", "squeeze");
    if (ctx.layout === "narrow") return;
    const widths = (el: HTMLElement) => ({ scrollWidth: el.scrollWidth, clientWidth: el.clientWidth });
    fitPlaceBar(
      () => ({ path: widths(path), bar: widths(top) }),
      (step) => (step === "question" ? lensChip.classList.add("no-question") : path.classList.add(step === "parts" ? "squeeze-parts" : "squeeze")),
    );
  };

  /** Rebuilds a panel body; the focus stays on the same control if it was inside. */
  const rebuild = (id: ViewPanelId, key: string, build: (body: HTMLElement) => void) => {
    if (panelKeys.get(id) === key) return;
    panelKeys.set(id, key);
    const body = bodies[id];
    const focusables = () => [...body.querySelectorAll<HTMLElement>("button, [tabindex='0'], input")];
    const focused = focusables().indexOf(doc.activeElement as HTMLElement);
    body.textContent = "";
    build(body);
    if (focused >= 0) focusables()[Math.min(focused, focusables().length - 1)]?.focus();
  };
  const section = (body: HTMLElement, title: string) => body.append(h(doc, "h3", { text: title }));
  /** `key`: the key of the item, a hint a touch-only device leaves out; `count`: a number in the same frame, always shown. */
  const item = (title: string, sub: string, onClick: () => void, options: { pressed?: boolean; key?: string; count?: string; hint?: string } = {}) => {
    const b = button(doc, "", onClick, { cls: "item", title: options.hint ?? `${title}${sub ? `: ${sub}` : ""}`, ...(options.pressed !== undefined ? { attrs: { "aria-pressed": String(options.pressed) } } : {}) });
    b.append(h(doc, "span", { cls: "t" }, h(doc, "b", { text: title }), sub ? h(doc, "span", { text: sub }) : null));
    if (options.key) b.append(h(doc, "kbd", { text: options.key }));
    if (options.count) b.append(h(doc, "kbd", { cls: "count", text: options.count }));
    return b;
  };
  const para = (text: string, cls = "muted") => h(doc, "p", { cls, text });
  /**
   * Sentences under a label as a real list (`<ul>`, one item per sentence): a screen reader says
   * how many there are, a long sentence wraps under itself and not under its bullet, and the bullet is no character in
   * the text. A group named by `name` (the label when not given). Text only by `textContent`.
   */
  const sentenceBox = (cls: string, label: string, sentences: readonly string[], name = label): HTMLElement => {
    const list = h(doc, "ul", { cls: "plist" });
    for (const text of sentences) list.append(h(doc, "li", { text }));
    return h(doc, "div", { cls, attrs: { role: "group", "aria-label": name } }, h(doc, "span", { cls: "plabel", text: label }), list);
  };
  const radios = (label: string, options: { text: string; on: boolean; title?: string; disabled?: boolean; pick: () => void }[]) => {
    const group = h(doc, "div", { cls: "opts", attrs: { role: "radiogroup", "aria-label": label } });
    for (const o of options) {
      const b = button(doc, o.text, o.pick, { ...(o.title ? { title: o.title } : {}), attrs: { role: "radio", "aria-checked": String(o.on) } });
      if (o.disabled) b.disabled = true;
      group.append(b);
    }
    return group;
  };

  /** One switch of a part on request; `changed` redraws where it stands. */
  function partSwitch(sw: NonNullable<ReturnType<typeof exportPartsSection>>["switches"][number], changed: () => void): HTMLButtonElement {
    const b = button(doc, `${sw.label}: ${partStateWord(sw)}`, () => {
      if (app.codeFacts.setPart(sw.part, !sw.on)) changed();
    }, { title: sw.title, attrs: { role: "checkbox", "aria-checked": String(sw.on), "aria-label": sw.label }, ...(sw.waiting ? { cls: "busy" } : {}) });
    b.disabled = sw.disabled;
    return b;
  }

  /** The switches of the parts on request; `only` shows one of them (the lens Health: the compiler). */
  const partsSection = (body: HTMLElement, only?: "testedBy" | "diagnostics" | "insights") => {
    if (lacks("analyse")) {
      if (!only) {
        section(body, exportPartsSection(app.status, app.codeFacts)?.title ?? w("data"));
        body.append(para(bridge.limits!.note("analyse"), "muted"));
      }
      return;
    }
    const s = exportPartsSection(app.status, app.codeFacts);
    if (!s) return;
    if (!only) {
      section(body, s.title);
      body.append(para(s.intro));
    }
    const checks = h(doc, "div", { cls: "opts parts" });
    for (const sw of s.switches.filter((x) => !only || x.part === only)) checks.append(partSwitch(sw, ctx.renderPanel));
    if (checks.childElementCount > 0) body.append(checks);
    if (s.note) body.append(para(s.note, "muted"));
  };

  /**
   * The coverage file of the view Coverage: which one is read, a field to name another (an absolute
   * path; a browser cannot hand the server a path), and the way back to the newest under the solution.
   */
  let coverageDraft = "";
  const coverageFileSection = (body: HTMLElement) => {
    const info = app.codeFacts.coverage;
    const t = coverageFileTexts(info, app.codeFacts.coverageAsking);
    section(body, t.label);
    if (lacks("analyse")) return void body.append(para(bridge.limits!.note("analyse"), "muted"));
    if (t.now) body.append(para(t.now, "muted"));
    const field = h(doc, "input", { cls: "todo-text coverage-path", attrs: { type: "text", maxlength: "2000", placeholder: t.placeholder, "aria-label": t.label, spellcheck: "false" } }) as HTMLInputElement;
    field.value = coverageDraft;
    const use = () => {
      const path = field.value.trim();
      if (path.length === 0) return;
      coverageDraft = path;
      app.codeFacts.useCoverage(path);
    };
    field.addEventListener("input", () => (coverageDraft = field.value));
    field.addEventListener("keydown", (e) => {
      if (e.key === "Enter") use();
    });
    body.append(field);
    const opts = h(doc, "div", { cls: "opts" });
    opts.append(button(doc, t.use, use));
    if (info?.named) opts.append(button(doc, t.auto, () => app.codeFacts.useCoverage(null)));
    else opts.append(button(doc, t.again, () => app.codeFacts.useCoverage(undefined)));
    body.append(opts);
  };
}
