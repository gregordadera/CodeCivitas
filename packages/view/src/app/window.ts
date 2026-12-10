/**
 * Window shell: the page the server serves at `/` ("window" size). Wires the 3D renderer, the WebSocket
 * bridge and the ViewApp to the cockpit (laid out by `src/ui/cockpit.ts`):
 *
 *   location bar  back / forward, path bar (land › city › district › building), lens chip (the active lens as its
 *                 question), search (Ctrl+K), data state ("analysis running", "loaded 2 min ago")
 *   bar           the areas at the left edge (at the bottom of a narrow window); one panel at a time next to it:
 *     Lenses      catalog of the lenses, settings of the active one, the whole legend and the key to the city
 *     Places      the to-do list (T), bookmarks, recent views, map from above and mini map
 *     List (L)    the same result as a sortable table
 *     Tours       the tour running now, the saved tours of the solution (start one), the first flight
 *     Agent       the question for the chat, the agent's suggestion and marks
 *     Settings    appearance (auto, light, dark; also the small switch at the foot of the bar, see
 *                 `appearance.ts`), graphics level (auto, 1 to 5, see `graphics.ts`), the data, the keys
 *   filter bar    what the view shows and why; every restriction removable; floats over the city
 *   card          the selection: name, kind, place, figures with their source, actions
 *   legend        one line at the bottom, changes with the lens
 *   map           bottom left of the city: the map from above (M) and the mini map with field of view, selection
 *                 and marks; see `src/ui/minimap.ts` and `src/ui/minimap-panel.ts`
 *   tour bar      bottom of the city, only during a tour: steps, station list, subtitles, sound, evidence, a
 *                 question at the station; Space, ← → and Esc while it shows. "Present" leaves only the city and the
 *                 bar. Logic in `tour-player.ts`, words in `src/ui/tour-text.ts`, drawing in `src/ui/tour-bar.ts`
 *
 * The city is drawn in the free rectangle that bars, panel and code leave; a panel never changes the scene. `P`
 * opens and closes the last panel, `F6` walks the zones. The open panel is reported to the server (`look`), and a
 * scene from the agent may name one to open (`panel` beside the scene).
 *
 * What is shown is computed in `src/ui/` without DOM (tested in Node); this file only draws it and passes input on.
 *   code        the code panel (C, double click on a building): source text, members in source order, anchored
 *               to the building; see `src/ui/code-panel.ts`
 *   floors      the opened building shows its members as floors (`src/app/floors.ts`): the pointer names a floor,
 *               a click goes to its member in the code, the anchor ends at the floor being read
 *
 * All texts from the model are set with `textContent`, never as HTML.
 *
 * The parts live in `window/`, one module per part of the window (code panel, card, panels, input …). `startWindow`
 * makes the page's elements, the renderer, the bridge and the view app, then runs the parts in the order of the page;
 * what one part needs of another goes through one context object (`window/context.ts`), so the order of their
 * listeners is the order of this list.
 */

import type { MemberRelations, ViewPanelId, TypeDetails, ViewCapabilities } from "@codecivitas/core";
import type { Bridge, HostTopic } from "../bridge/types.js";
import { WebSocketBridge } from "../bridge/websocket.js";
import { ThreeCityRenderer } from "../render/index.js";
import { SwitchingRenderer } from "../render/switch-renderer.js";
import { webgl2Available } from "../render/view-choice.js";
import { Cockpit, DRAWN_LENSES, type Layout, type Zones } from "../ui/cockpit.js";
import { h } from "../ui/dom.js";
import { attachRadioGroups } from "../ui/radio-keys.js";
import { setSingleKeys, SINGLE_KEYS_COOKIE, singleKeysFromStore } from "./single-keys.js";
import { ViewHistory } from "../ui/history.js";
import { AppearanceControl, DARK_CLASS } from "./appearance.js";
import { browserFirstStartEnv, browserSystemAppearance, browserSystemMotion, cookieStorage } from "./browser-env.js";
import { MotionControl, REDUCED_MOTION_CLASS } from "./motion.js";
import { setMotionSource } from "../render/motion-pref.js";
import { GraphicsControl } from "./graphics.js";
import { ClickProbe, measureRelations } from "./relations-probe.js";
import type { WorkerLike } from "./architecture-source.js";
import { ViewApp } from "./view-app.js";
import type { PracticeStart } from "./guide-practice.js";
import { w } from "./window-text.js";
import { applyPageTexts } from "./page-text.js";
import { LanguageControl } from "./language.js";
import { ViewControl } from "./view-mode.js";
import { followTabKey } from "../ui/tab-ring.js";
import { setupHelpers } from "./window/helpers.js";
import { setupQuestion } from "./window/question.js";
import { setupHeader } from "./window/header.js";
import { setupCodePanel } from "./window/code-panel.js";
import { setupCommands } from "./window/commands.js";
import { setupBookmarks } from "./window/bookmarks.js";
import { setupDisplay } from "./window/display.js";
import { setupDataState } from "./window/data-state.js";
import { setupFilterBar } from "./window/filter-bar.js";
import { setupNotes } from "./window/notes.js";
import { setupTodoList } from "./window/todo-list.js";
import { setupProposals } from "./window/proposals.js";
import { setupBuildMode } from "./window/build-mode.js";
import { setupCard } from "./window/card.js";
import { setupListPanel } from "./window/list-panel.js";
import { setupLegend } from "./window/legend.js";
import { setupCaption } from "./window/caption.js";
import { setupTourBar } from "./window/tour-bar.js";
import { setupMap } from "./window/map.js";
import { setupStructure } from "./window/structure.js";
import { setupCockpit } from "./window/cockpit.js";
import { setupLensesPanel } from "./window/lenses-panel.js";
import { setupPlacesPanel } from "./window/places-panel.js";
import { setupToursPanel } from "./window/tours-panel.js";
import { setupAgentPanel } from "./window/agent-panel.js";
import { setupSettingsPanel } from "./window/settings-panel.js";
import { setupUpkeep } from "./window/upkeep.js";
import { setupMotionNotice } from "./window/motion-notice.js";
import { setupStartCheck } from "./window/start-check.js";
import { setupRefresh } from "./window/refresh.js";
import { setupInput } from "./window/input.js";
import { setupGuide } from "./window/guide.js";
import { share, type WindowContext } from "./window/context.js";

/**
 * The worker that finds the cycles of the lens Architecture (`architecture-worker.ts`, bundled by Vite); null where the
 * page cannot start one: the lens then computes on the main thread.
 */
function startArchitectureWorker(): WorkerLike | null {
  if (typeof Worker === "undefined") return null;
  return new Worker(new URL("./architecture-worker.ts", import.meta.url), { type: "module" }) as unknown as WorkerLike;
}

export interface WindowOptions {
  /** Another bridge than the socket of the server that served the page (the static demo). */
  bridge?(capabilities: ViewCapabilities): Bridge;
  /** The window is the practice tab of the interface guide (`guide-practice.ts`): the guide starts by itself. */
  guide?: PracticeStart;
  /**
   * The token of the server that served the page (`bridge/access.ts`), for its socket, `/health` and the question to
   * the agent. Absent with another bridge: nothing then asks the server.
   */
  token?: string;
}

export function startWindow(doc: Document = document, options: WindowOptions = {}): ViewApp | null {
  /** What the parts of the window share (`window/context.ts`); each part puts its own share in as it starts. */
  const ctx = {} as WindowContext;
  const $ = <T extends HTMLElement>(id: string) => {
    const element = doc.getElementById(id);
    if (!element) throw new Error(`window shell: #${id} is missing`);
    return element as T;
  };
  const canvas = $<HTMLCanvasElement>("city");
  const overlay = $("overlay");
  // The city and the code show a focus ring only to who moves with Tab (`tab-ring.ts`).
  followTabKey(doc);
  // Choice groups: one Tab stop each, the arrows move and choose (`radio-keys.ts`).
  attachRadioGroups(doc);

  // The graphics level holds from the first frame on: the setting, and what the automatic found last time.
  const prefs = cookieStorage(doc);
  // The language holds from the first word on: the setting, else the browser's; `?lang=` for this window only.
  const language = new LanguageControl(prefs, () => doc.defaultView?.navigator.languages, new URLSearchParams(location.search).get("lang"));
  // Single-key shortcuts before the first text: while off, the texts name no single key and the page hides them.
  const showSingleKeys = (on: boolean) => {
    setSingleKeys(on);
    doc.body.dataset.singleKeys = on ? "on" : "off";
  };
  showSingleKeys(singleKeysFromStore(prefs.getItem(SINGLE_KEYS_COOKIE)));
  applyPageTexts(doc);
  const graphics = new GraphicsControl(prefs);
  const savedFov = Number(prefs.getItem("codecivitas_fov"));
  let cameraFov = savedFov >= 30 && savedFov <= 75 ? savedFov : 45;
  let autoTilt = prefs.getItem("codecivitas_auto_tilt") !== "0";
  // The view: the 3D city, or the 2D map where the graphics card cannot draw it. Settled before the city is
  // loaded, so without a GPU context the map starts at once; a context lost for good turns the window to the map.
  const viewSetting = new ViewControl(prefs, new URLSearchParams(location.search).get("view"));
  const renderer = new SwitchingRenderer({
    setting: viewSetting.setting,
    create3d: () => new ThreeCityRenderer({ detail: graphics.setting, autoLevel: graphics.autoLevel }),
    webgl: () => webgl2Available(document),
  });
  try {
    renderer.mount(canvas);
    renderer.setNavigation(cameraFov, autoTilt);
  } catch (error) {
    overlay.textContent = w("noWebgl", { error: error instanceof Error ? error.message : String(error) });
    overlay.hidden = false;
    return null;
  }
  // Another window of the same server leads: a veil over this one says so, and a click anywhere on it takes the lead
  // back. Its sentence is a button, so the Tab key reaches it and a screen reader says what it does. The focus goes to
  // it when the veil comes (not out of a text field), and back to where it was when the veil goes.
  const veilButton = h(doc, "button", { attrs: { type: "button" } });
  let focusBeforeVeil: HTMLElement | null = null;
  const showVeil = (following: boolean) => {
    if (following && veilButton.textContent !== w("otherWindow")) veilButton.textContent = w("otherWindow");
    if (following === !overlay.hidden) return;
    if (following) {
      overlay.replaceChildren(veilButton);
      overlay.hidden = false;
      const active = doc.activeElement;
      focusBeforeVeil = active instanceof HTMLElement && active !== doc.body && active !== veilButton ? active : null;
      const typingIn = active instanceof HTMLInputElement || active instanceof HTMLTextAreaElement || (active instanceof HTMLElement && active.isContentEditable);
      if (!typingIn) veilButton.focus({ preventScroll: true });
      return;
    }
    const hadFocus = doc.activeElement === veilButton;
    overlay.hidden = true;
    const back = focusBeforeVeil;
    focusBeforeVeil = null;
    if (hadFocus) (back !== null && back.isConnected && back.getClientRects().length > 0 ? back : canvas).focus({ preventScroll: true });
  };

  // Speech: the tour bar can speak (Web Speech, after the user switched sound on).
  // Lenses: the window draws Complexity and Layers too, so the server no longer says it does not.
  // Tours: the window plays them (tour bar, own steps at the end of a station).
  // WebGL: false on the 2D map; a later change reaches the server with the state (`map2d`) and the next `hello`.
  // Resurvey: the window offers "Survey anew" and its undo, so `look` may suggest it.
  const capabilities: ViewCapabilities = { host: "window", webgl: renderer.mode.mode === "3d", toolCalls: false, tours: true, resurvey: true, speech: typeof (doc.defaultView as { speechSynthesis?: unknown } | null)?.speechSynthesis === "object", lenses: [...DRAWN_LENSES] };
  // A server that is gone for good is told from a short drop by asking who answers at the address of the page.
  const token = options.token ?? "";
  const bridge: Bridge = options.bridge?.(capabilities) ?? new WebSocketBridge({ url: WebSocketBridge.urlFromLocation(location, token), capabilities, whoAnswers: () => WebSocketBridge.whoAnswers(token, (url) => fetch(url, { cache: "no-store" })) });
  // A host that cannot do everything says so (`Bridge.limits`): what would run into nothing is not offered, and a key
  // or command that leads there says why.
  const lacks = (topic: HostTopic) => bridge.limits?.lacks.has(topic) ?? false;
  const unavailable = (topic: HostTopic) => ctx.say(bridge.limits!.note(topic));
  /** The lens Changes where nothing is analysed and nothing came to compare: why, instead of "the next analysis". */
  const noChanges = () => lacks("analyse") && !app.changes;
  // Light or dark: settled before the first frame, from the same cookie and media query the page itself read
  // in its head, so nothing flashes.
  const appearance = new AppearanceControl(prefs, browserSystemAppearance(doc.defaultView ?? window));
  doc.documentElement.classList.toggle(DARK_CLASS, appearance.appearance === "dark");
  // Motion: the setting decides and the system only suggests. It is the one source every part of the view asks, so it
  // is in place before the city and the first start begin; the page read the same cookie and media query in its head.
  const motion = new MotionControl(prefs, browserSystemMotion(doc.defaultView ?? window));
  setMotionSource(motion);
  doc.documentElement.classList.toggle(REDUCED_MOTION_CLASS, motion.reduced);
  const app = new ViewApp(bridge, renderer, { firstStart: browserFirstStartEnv(doc), appearance: appearance.appearance, architectureWorker: startArchitectureWorker, sceneryStorage: prefs });
  if (renderer.mode.reason) app.setMap2d(renderer.mode.reason);
  const night = () => app.appearance === "dark";
  const history = new ViewHistory();
  let restoring = false;
  const cockpit = new Cockpit();
  const panelOpen = (id: ViewPanelId) => cockpit.panel === id;
  /** Size stage and zones of the cockpit, as last laid out (`layoutZones`). */
  let layout: Layout = "wide";
  let zonesNow: Zones | null = null;
  /** Details per type ID: of the selection (card) and of the type in the code panel. Cleared with a new city. */
  const detailsById = new Map<string, TypeDetails>();
  let detailsVersion = 0;
  /** Callers and callees per member for the code panel, asked once per model. */
  const relationsById = new Map<string, MemberRelations>();
  const relationsAsked = new Set<string>();
  const detailsOf = (id: string | undefined) => (id === undefined ? null : (detailsById.get(id) ?? null));

  share(ctx, {
    get doc() { return doc; },
    get options() { return options; },
    get $() { return $; },
    get canvas() { return canvas; },
    get overlay() { return overlay; },
    get prefs() { return prefs; },
    get language() { return language; },
    get showSingleKeys() { return showSingleKeys; },
    get graphics() { return graphics; },
    get cameraFov() { return cameraFov; },
    set cameraFov(value) { cameraFov = value; },
    get autoTilt() { return autoTilt; },
    set autoTilt(value) { autoTilt = value; },
    get viewSetting() { return viewSetting; },
    get renderer() { return renderer; },
    get showVeil() { return showVeil; },
    get capabilities() { return capabilities; },
    get bridge() { return bridge; },
    get lacks() { return lacks; },
    get unavailable() { return unavailable; },
    get noChanges() { return noChanges; },
    get appearance() { return appearance; },
    get motion() { return motion; },
    get app() { return app; },
    get night() { return night; },
    get history() { return history; },
    get restoring() { return restoring; },
    set restoring(value) { restoring = value; },
    get cockpit() { return cockpit; },
    get panelOpen() { return panelOpen; },
    get layout() { return layout; },
    set layout(value) { layout = value; },
    get zonesNow() { return zonesNow; },
    set zonesNow(value) { zonesNow = value; },
    get detailsById() { return detailsById; },
    get detailsVersion() { return detailsVersion; },
    set detailsVersion(value) { detailsVersion = value; },
    get relationsById() { return relationsById; },
    get relationsAsked() { return relationsAsked; },
    get detailsOf() { return detailsOf; },
  });

  // The parts of the window, in the order of the page: the order of their listeners is this order.
  setupHelpers(ctx);
  setupQuestion(ctx);
  setupHeader(ctx);
  setupCodePanel(ctx);
  setupCommands(ctx);
  setupBookmarks(ctx);
  setupDisplay(ctx);
  setupDataState(ctx);
  setupFilterBar(ctx);
  setupNotes(ctx);
  setupTodoList(ctx);
  setupProposals(ctx);
  setupBuildMode(ctx);
  setupCard(ctx);
  setupListPanel(ctx);
  setupLegend(ctx);
  setupCaption(ctx);
  setupTourBar(ctx);
  setupMap(ctx);
  setupStructure(ctx);
  setupCockpit(ctx);
  setupLensesPanel(ctx);
  setupPlacesPanel(ctx);
  setupToursPanel(ctx);
  setupAgentPanel(ctx);
  setupSettingsPanel(ctx);
  setupUpkeep(ctx);
  setupMotionNotice(ctx);
  setupStartCheck(ctx);
  setupRefresh(ctx);
  setupInput(ctx);
  setupGuide(ctx);

  const {
    code, search, setView, setLanguage, postcard, openPostcard, toggleBuild, playback, minimap, structurePanel,
    openPanel, refresh, guide,
  } = ctx;

  // Handles for manual checks in the console and for automated browser tests.
  // `renderer` is the one that draws now (the 3D city or the 2D map); `view` switches between them.
  const handles = { app, view: renderer, search, history, code, minimap, tour: playback, guide: guide.guide, postcard, openPostcard, language, setLanguage, setView, openPanel, toggleBuild, structure: structurePanel, measureRelations: () => measureRelations(app, renderer), clickProbe: new ClickProbe(app, () => renderer) };
  Object.defineProperty(handles, "renderer", { get: () => renderer.active, enumerable: true });
  Object.assign(globalThis, { __codecivitas: handles });

  refresh();
  void app.start();
  return app;
}
