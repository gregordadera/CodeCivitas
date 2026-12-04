/**
 * What the interface guide asks of the window (`GuideWindowHost`): what it shows now, where its
 * controls are, the view a chapter starts with and what "Show me" does. The window shell passes the few parts of
 * itself the guide needs (`GuideHostParts`); everything else of the guide lives in `guide.ts`, `guide-window.ts` and
 * `ui/guide-card.ts`.
 *
 * - **The example building** is the most central type of the solution (key figures), else the first building.
 * - **Reduced motion:** every framing of the guide fades over instead of flying, and "Show me" never turns the camera.
 * - **A chapter's view** closes the search, the draft, the code and the panel, goes back to the lens Overview, and
 *   shows the whole land or the example building.
 * - **The draft of the guide** never reaches the agent's chat (`openDraft`, an example), and closes when the guide
 *   ends (`ended`).
 */

import { NodeKind, type Lens, type ViewPanelId } from "@codecivitas/core";
import type { CityRenderer } from "../render/types.js";
import {
  guideExample,
  type GuideAbsent,
  type GuideScene,
  type GuideShow,
  type GuideShowResult,
  type GuideTarget,
} from "./guide.js";
import type { GuideWindowHost } from "./guide-window.js";
import type { ViewApp } from "./view-app.js";

export interface GuideHostParts {
  app: ViewApp;
  renderer: Pick<CityRenderer, "frame" | "orbit" | "viewAzimuth">;
  canvas: HTMLElement;
  /**
   * Elements of the page: `compass`, `search-open`, the path bar, the lens chip, the filter bar, the card, the code, and
   * the box of compass and map at the bottom left (`mapbox`); the card of the guide keeps clear of the box and of the
   * filter bar, and avoids the building card when it moves (`ui/guide-place.ts`).
   */
  elements: { compass: HTMLElement; search: HTMLElement; path: HTMLElement; lensChip: HTMLElement; filters: HTMLElement; card: HTMLElement; code: HTMLElement; mapbox: HTMLElement };
  /** The button of an area at the bar (the panel Agent). */
  rail(id: ViewPanelId): HTMLElement | null;
  draft: HTMLDialogElement;
  search: { readonly isOpen: boolean; open(text?: string): void; close(): void };
  code: { readonly isOpen: boolean };
  panel(): ViewPanelId | null;
  openPanel(id: ViewPanelId): void;
  closePanel(): void;
  setLens(lens: Lens): void;
  /** Opens a building: its code beside the city, the camera at its floors. */
  openBuilding(index: number): void;
  /** The draft of the question about the selection, as an example: never into the chat. */
  openDraft(): void;
  /** The labels of the card's buttons "Code" and "Ask …". */
  codeLabel(): string;
  askLabel(): string;
  lacksAgent(): boolean;
  reducedMotion(): boolean;
  /** What would stand in front of the guide goes (card after the first flight, the flight, a tour). */
  begin(): void;
  agent(): string | null;
}

/** How long "Show me" turns the camera, and how fast (seconds per turn). */
const TURN_SHOW_MS = 2600;
const TURN_SHOW_SECONDS = 16;

export function windowGuideHost(parts: GuideHostParts): GuideWindowHost {
  const { app, renderer, canvas, elements: e } = parts;
  const city = () => app.cityPackage;
  const transition = (): "fly" | "fade" => (parts.reducedMotion() ? "fade" : "fly");
  const single = (): number | null => {
    const s = app.scene.select;
    return s.length === 1 ? (app.indexOf(s[0]!) ?? null) : null;
  };
  const example = (): number | null => {
    const c = city();
    const central = app.status.facts?.central?.id;
    return c ? guideExample(c.kind, NodeKind.Building, central ? app.indexOf(central) : undefined) : null;
  };
  const frame = (nodes: number[], distance?: "building" | "district" | "floors", cut = false) =>
    void renderer.frame({ nodes, ...(distance ? { distance } : {}), transition: cut ? "cut" : transition() }).catch(() => {});
  /** The example building selected; with `distance` also framed. */
  const selectExample = (distance?: "building" | "district"): number | null => {
    const i = example();
    if (i === null) return null;
    if (single() !== i) app.select(i);
    if (distance) frame([i], distance);
    return i;
  };
  const cardButton = (label: string) => [...e.card.querySelectorAll<HTMLButtonElement>("button")].find((b) => b.textContent === label) ?? null;
  const element = (t: GuideTarget): HTMLElement | null => {
    switch (t) {
      case "city":
        return canvas;
      case "compass":
        return e.compass;
      case "land":
        return e.path.querySelector<HTMLElement>("button:not(.sep)");
      case "search":
        return e.search;
      case "path":
        return e.path;
      case "lensChip":
        return e.lensChip;
      case "filters":
        return e.filters;
      case "card":
        return e.card;
      case "codeButton":
        return cardButton(parts.codeLabel());
      case "code":
        return parts.code.isOpen ? e.code : null;
      case "agentArea":
        return parts.rail("agent");
      case "askButton":
        return parts.lacksAgent() ? null : cardButton(parts.askLabel());
      case "draft":
        return parts.draft.open ? parts.draft : null;
    }
  };
  const onScreen = (el: HTMLElement | null) => {
    if (!el || el.hidden || el.getClientRects().length === 0) return false;
    const r = el.getBoundingClientRect();
    const view = el.ownerDocument.defaultView;
    return r.width > 0 && r.height > 0 && r.bottom > 0 && r.right > 0 && r.top < (view?.innerHeight ?? Infinity) && r.left < (view?.innerWidth ?? Infinity);
  };

  const prepare = (scene: GuideScene) => {
    if (parts.search.isOpen) parts.search.close();
    if (parts.draft.open) parts.draft.close();
    if (parts.code.isOpen) app.closeCode();
    if (parts.panel()) parts.closePanel();
    if (app.scene.lens !== "overview") parts.setLens("overview");
    if (scene === "example") return void selectExample("district");
    app.select(null);
    frame([]);
  };

  const show = (action: GuideShow): GuideShowResult => {
    switch (action) {
      case "zoom": {
        const i = example();
        if (i === null) return "unavailable";
        frame([i], "district");
        return "ok";
      }
      case "turn":
        if (parts.reducedMotion()) return "reduced";
        if (app.map2d || app.mapView) return "unavailable";
        void renderer.orbit(TURN_SHOW_SECONDS);
        setTimeout(() => void renderer.orbit(null), TURN_SHOW_MS);
        return "ok";
      case "land":
        app.select(null);
        frame([]);
        return "ok";
      case "search": {
        const i = example();
        parts.search.open(i === null ? "" : app.labelOf(i));
        return "ok";
      }
      case "select":
        return selectExample("building") === null ? "unavailable" : "ok";
      case "relations":
        if (selectExample() === null) return "unavailable";
        parts.setLens("relations");
        return "ok";
      case "arcs":
        return selectExample("district") === null ? "unavailable" : "ok";
      case "overview":
        parts.setLens("overview");
        return "ok";
      case "code": {
        const i = selectExample();
        if (i === null) return "unavailable";
        if (!parts.reducedMotion()) parts.openBuilding(i);
        else {
          app.openCode(app.idOf(i));
          frame([i], "floors", true);
        }
        return "ok";
      }
      case "closeCode":
        if (parts.code.isOpen) app.closeCode();
        return "ok";
      case "agentPanel":
        parts.openPanel("agent");
        return "ok";
      case "draft":
        if (parts.draft.open) return "ok";
        if (selectExample() === null) return "unavailable";
        parts.openDraft();
        return "ok";
    }
  };

  return {
    ready: () => city()?.stage === "full",
    // Compass and map at the bottom left, the filter bar at the top left: the card stands on neither when it moves,
    // and rather not on the building card either.
    keepClear: () => ({ obstacles: [e.mapbox, e.filters], within: canvas, soft: [e.card] }),
    searching: () => parts.search.isOpen,
    begin: parts.begin,
    observe: () => {
      const i = single();
      return {
        azimuth: app.map2d || app.mapView ? null : (renderer.viewAzimuth?.() ?? null),
        selected: i !== null && city()?.kind[i] === NodeKind.Building ? app.idOf(i) : null,
        lens: app.scene.lens,
        codeOpen: parts.code.isOpen,
        searchOpen: parts.search.isOpen,
        panel: parts.panel(),
        draftOpen: parts.draft.open,
      };
    },
    element,
    absent: (t): GuideAbsent | null => {
      if (t === "draft") return null;
      if (t === "compass" && (app.map2d || app.mapView)) return "map";
      if (t === "askButton" && parts.lacksAgent()) return "agent";
      if ((t === "card" || t === "codeButton" || t === "askButton") && single() === null) return "selection";
      return onScreen(element(t)) ? null : "hidden";
    },
    prepare,
    show,
    focus: (t) => {
      const el = element(t);
      const into = el instanceof HTMLButtonElement ? el : (el?.querySelector<HTMLElement>("button") ?? null);
      (t === "city" || !into ? canvas : into).focus();
    },
    example: () => {
      const i = example();
      return i === null ? null : app.labelOf(i);
    },
    agent: parts.agent,
    askLabel: parts.askLabel,
    // The guide's drafts are examples (they never reach the chat): ending the guide closes one that is still open.
    ended: () => {
      if (parts.draft.open) parts.draft.close();
    },
  };
}
