/**
 * The map from above (M), the mini map and the compass; what lies over the city for labels and framing; the arrow at
 * the edge that points to a place outside the picture.
 *
 * It is one part of `startWindow` (`../window.ts`), run once in the order of the page; what it shares with the other
 * parts goes through the context (`context.ts`).
 */

import type { CityPackage } from "@codecivitas/core";
import { cardYields } from "../../ui/cockpit.js";
import { h } from "../../ui/dom.js";
import { minimapFits, minimapSize } from "../../ui/minimap.js";
import { MinimapPanel } from "../../ui/minimap-panel.js";
import { changeLotPoints } from "../changes-lots.js";
import { ChangeMarks } from "../changes-marks.js";
import { constructionSites } from "../construction.js";
import type { ConstructionSites } from "../../render/construction.js";
import type { CoverRect } from "../../render/framing.js";
import { edgeArrow, freeRect } from "../pointer-edge.js";
import { map2dNote, map2dTitle } from "../view-mode.js";
import { share, type WindowContext } from "./context.js";

/** Cookie that remembers a hidden mini map ("0"); a cookie, because the port of the server changes. */
const MINIMAP_COOKIE = "codecivitas_minimap";

export function setupMap(ctx: WindowContext): void {
  const {
    doc, $, canvas, prefs, renderer, app, cockpit, city, toggleMap, filters, card, caption, welcome, tourBox,
  } = ctx;
  share(ctx, {
    get minimapWanted() { return minimapWanted; },
    set minimapWanted(value) { minimapWanted = value; },
    get changeMarks() { return changeMarks; },
    get minimap() { return minimap; },
    get toggleMinimap() { return toggleMinimap; },
    get renderMap() { return renderMap; },
    get placePointerEdge() { return placePointerEdge; },
    get pointAt() { return pointAt; },
  });

  // --- map from above (M) and mini map ----------------------------------------------------------------------

  let minimapWanted = prefs.getItem(MINIMAP_COOKIE) !== "0";
  const mapButton = $<HTMLButtonElement>("map-toggle");
  const minimapButton = $<HTMLButtonElement>("minimap-toggle");
  const compassDial = $<HTMLElement>("compass-dial");
  const updateCompass = () => {
    const azimuth = renderer.viewAzimuth?.() ?? 0;
    compassDial.style.transform = `rotate(${Number.isFinite(azimuth) ? azimuth : 0}rad)`;
  };
  const indices = (ids: readonly string[]) => ids.map((id) => app.indexOf(id)).filter((i): i is number => i !== undefined);
  /** The brownfields of the lens Changes: frames in the city, squares on the mini map, a card on a click. */
  const changeMarks = new ChangeMarks(app, renderer);
  /** The building sites of the last `construction` message, as the city draws them; again only after a new one. */
  let minimapConstruction: { city: CityPackage | null; version: number; sites: ConstructionSites | null } | null = null;
  const minimap = new MinimapPanel(doc, $<HTMLCanvasElement>("minimap"), {
    city,
    lots: () => changeLotPoints(changeMarks.lots),
    footprints: () => app.trailPrints,
    construction: () => {
      const c = city();
      const version = app.constructionVersion;
      if (minimapConstruction?.city !== c || minimapConstruction.version !== version) {
        minimapConstruction = { city: c, version, sites: constructionSites(c, app.construction, (id) => app.indexOf(id)) };
      }
      return minimapConstruction;
    },
    paint: () => {
      const p = app.lensPaint;
      return { version: p.version, dusk: p.daylight === "dusk", night: p.night, colors: p.colors, palette: p.palette, states: p.states, strongest: p.strongest };
    },
    selection: () => indices(app.scene.select),
    marks: () => indices(app.scene.marks.map((m) => m.at)),
    groundView: () => renderer.groundView(),
    // Moving the view with the mini map is a user activity like dragging the city.
    lookAt: (x, z, transition) => {
      renderer.lookAtGround(x, z, transition);
      ctx.noteCamera();
    },
  });
  renderer.onCameraChange(() => {
    minimap.cameraChanged();
    updateCompass();
  });
  updateCompass();
  function toggleMinimap() {
    minimapWanted = !minimapWanted;
    prefs.setItem(MINIMAP_COOKIE, minimapWanted ? "1" : "0");
    renderMap();
  }
  mapButton.onclick = toggleMap;
  // The 2D map says so in place of the switch of the map: why, and a click leads to the settings of the view.
  const view2d = $<HTMLButtonElement>("view-2d");
  view2d.onclick = () => ctx.openPanel("settings");
  minimapButton.onclick = toggleMinimap;
  const renderMap = () => {
    const free = ctx.zonesNow?.city;
    doc.body.classList.toggle("map-view", app.mapView);
    doc.body.classList.toggle("welcome-open", !welcome.hidden);
    mapButton.setAttribute("aria-pressed", String(app.mapView));
    const flat = app.map2d;
    mapButton.hidden = flat !== null;
    view2d.hidden = flat === null;
    if (flat) {
      view2d.textContent = map2dNote(flat, renderer.mode.detail).headline;
      view2d.title = map2dTitle(flat, renderer.mode.detail);
    }
    minimapButton.setAttribute("aria-pressed", String(minimapWanted));
    // The map from above is its own overview.
    minimapButton.disabled = app.mapView;
    // Where the city has no room for the mini map, its button would look switched on and show nothing.
    minimapButton.hidden = !minimapFits(free?.width ?? 1280, free?.height ?? 800);
    minimap.setSize(
      minimapSize({
        wanted: minimapWanted,
        city: city()?.stage === "full",
        mapView: app.mapView,
        // The free rectangle: panels and code already took their room.
        width: free?.width ?? 1280,
        height: free?.height ?? 800,
        // The tour bar lies at the bottom centre too.
        captionOpen: !welcome.hidden || !caption.hidden || ctx.tourShown,
      }),
    );
    minimap.refresh();
    keepLabelsClear();
  };
  // Labels keep clear of what the window lays over the city (the mini map with its buttons, the filter bar, the
  // selection card, the bars of build mode and of a tour, the caption): a label would otherwise run under it, half
  // hidden ("ColorMixer.SelectionL" at the edge of the card).
  const mapbox = $("mapbox");
  // In a narrow window the card spans the city at its lower edge: the map buttons stand above it (`--card-h`).
  if (typeof ResizeObserver === "function") {
    new ResizeObserver(() => doc.documentElement.style.setProperty("--card-h", `${card.hidden ? 0 : card.offsetHeight + 8}px`)).observe(card);
  }
  const buildBarBox = $("build-bar");
  const overCity = [mapbox, filters, card, buildBarBox, tourBox, caption];
  const keepLabelsClear = () => {
    const box = canvas.getBoundingClientRect();
    const rects = overCity
      .filter((el) => !el.hidden && el.getClientRects().length > 0)
      .map((el) => {
        const r = el.getBoundingClientRect();
        return { x: r.left - box.left, y: r.top - box.top, width: r.width, height: r.height };
      });
    renderer.setLabelKeepOut?.(rects);
  };
  // What the camera frames keeps clear of the panels over the city: the selection card on the right, the
  // buttons of the mini map, the filter bar, the bars of build mode and of a tour, the caption. Asked for at the
  // moment of each framing, so a card that opened with the selection a moment before counts.
  /** `forecast`: the card about to open counts as well (for a framing); the arrow of pointing takes what is there. */
  const coverNow = (forecast = true): CoverRect[] => {
    const box = canvas.getBoundingClientRect();
    const covers: CoverRect[] = [];
    // A flight that starts with a new selection starts before the card of that selection is drawn: the card that
    // is about to open counts, on the right edge, as wide as the stylesheet makes it (`--card-w`).
    if (forecast && card.hidden && app.scene.select.length > 0 && ctx.layout !== "narrow" && !(ctx.zonesNow && cardYields(ctx.zonesNow, cockpit.pinned)) && !ctx.tourShown && !ctx.presenting) {
      const cardWidth = Math.min(Math.min(340, Math.max(240, box.width * 0.45)), box.width - 16);
      covers.push({ x: box.width - 8 - cardWidth, y: 8, width: cardWidth, height: 1, side: "right" });
    }
    for (const el of overCity) {
      if (el.hidden || el.getClientRects().length === 0) continue;
      const r = el.getBoundingClientRect();
      // The card belongs to the right edge, however tall it is just now; in a narrow window it is a sheet.
      const side = el === card && ctx.layout !== "narrow" ? ("right" as const) : undefined;
      covers.push({ x: r.left - box.left, y: r.top - box.top, width: r.width, height: r.height, ...(side ? { side } : {}) });
    }
    return covers;
  };
  renderer.setFrameCover?.(() => coverNow());

  // Pointing from the structure tree: the renderer marks the place (`setPointer`); where it lies
  // outside the free part of the picture, an arrow at the edge points to it with its name (`pointer-edge.ts`). The
  // camera never moves for it. Placed again with every move of the camera and every refresh (a lens that hides it).
  const edgeLayer = h(doc, "div", { attrs: { id: "pointer-edge", "aria-hidden": "true" } });
  const edgeArrowEl = h(doc, "div", { cls: "pointer-edge-arrow" }, h(doc, "span"));
  const edgeName = h(doc, "div", { cls: "pointer-edge-name" });
  edgeLayer.append(edgeArrowEl, edgeName);
  edgeLayer.hidden = true;
  canvas.after(edgeLayer);
  let edgeNameSize = { width: 0, height: 0 };
  const placePointerEdge = () => {
    const i = app.pointedAt;
    const aim = i === null ? null : (renderer.screenAim?.(i) ?? null);
    const box = canvas.getBoundingClientRect();
    // The arrow stands at the real edge of the canvas and steps aside for the boxes over it as they are (card, mini
    // map); the insets of framing would give a corner box its whole edge and set the arrow far inside the picture.
    const free = freeRect(box.width, box.height, { left: 0, top: 0, right: 0, bottom: 0 });
    const covers = coverNow(false).map((c) => ({ x0: c.x, y0: c.y, x1: c.x + c.width, y1: c.y + c.height }));
    const local = aim ? { x: aim.x - box.left, y: aim.y - box.top, behind: aim.behind } : null;
    if (i === null || !edgeArrow(local, free, { covers })) {
      edgeLayer.hidden = true;
      return;
    }
    edgeLayer.hidden = false;
    // The name is measured once per name: its size keeps it inside the free part.
    const name = app.labelOf(i);
    if (edgeName.textContent !== name) {
      edgeName.textContent = name;
      edgeNameSize = { width: edgeName.offsetWidth, height: edgeName.offsetHeight };
    }
    const arrow = edgeArrow(local, free, { covers, labelWidth: edgeNameSize.width, labelHeight: edgeNameSize.height })!;
    edgeArrowEl.style.left = `${Math.round(arrow.x)}px`;
    edgeArrowEl.style.top = `${Math.round(arrow.y)}px`;
    // The arrow points to the right with its tip at its right middle; it turns about the tip.
    edgeArrowEl.style.transform = `translate(-100%, -50%) rotate(${arrow.angle.toFixed(3)}rad)`;
    edgeName.style.left = `${Math.round(arrow.labelX)}px`;
    edgeName.style.top = `${Math.round(arrow.labelY)}px`;
  };
  const pointAt = (i: number | null) => {
    app.point(i);
    placePointerEdge();
  };
  renderer.onCameraChange(placePointerEdge);
  if (typeof ResizeObserver !== "undefined") {
    const watch = new ResizeObserver(() => keepLabelsClear());
    for (const el of overCity) watch.observe(el);
  }
  // A new size can change the stage of the cockpit (wide, medium, narrow).
  doc.defaultView?.addEventListener("resize", () => ctx.refresh());
  doc.defaultView?.visualViewport?.addEventListener("resize", () => ctx.refresh());
}
