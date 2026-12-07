/**
 * How the window looks and speaks: light and dark, the graphics level, the 3D city or the 2D map, the language, and
 * the postcard of the city.
 *
 * It is one part of `startWindow` (`../window.ts`), run once in the order of the page; what it shares with the other
 * parts goes through the context (`context.ts`).
 */

import { lensInfo } from "../../ui/cockpit.js";
import { h, openMenu } from "../../ui/dom.js";
import { childrenOf } from "../../ui/places.js";
import { APPEARANCE_SETTINGS, appearanceChoice, appearanceSwitch, DARK_CLASS } from "../appearance.js";
import { GRAPHICS_SETTINGS } from "../graphics.js";
import { localeVersion } from "../../i18n/i18n.js";
import { w } from "../window-text.js";
import { applyPageTexts } from "../page-text.js";
import type { LanguageSetting } from "../language.js";
import { PostcardPanel } from "../../ui/postcard-panel.js";
import { map2dWords, VIEW_SETTINGS, type ViewSetting } from "../view-mode.js";
import { solutionName } from "../../ui/postcard.js";
import { share, type WindowContext } from "./context.js";

/** The interface fades with the city when the appearance changes; a little longer than the 260 ms of the fade. */
const APPEARANCE_FADE_MS = 320;

export function setupDisplay(ctx: WindowContext): void {
  const {
    doc, $, prefs, language, graphics, viewSetting, renderer, capabilities, appearance, app, panelOpen, city, say, code,
    search,
  } = ctx;
  share(ctx, {
    get appearanceButton() { return appearanceButton; },
    get renderAppearance() { return renderAppearance; },
    get graphicsLevel() { return graphicsLevel; },
    get setGraphics() { return setGraphics; },
    get toggleMap() { return toggleMap; },
    get setView() { return setView; },
    get setLanguage() { return setLanguage; },
    get relocalize() { return relocalize; },
    get postcard() { return postcard; },
    get openPostcard() { return openPostcard; },
  });

  // --- appearance: light and dark mode ------------------------------------------------------------------------

  // The small switch at the foot of the bar; the panel Settings has the same choice.
  const appearanceButton = h(doc, "button", { attrs: { id: "appearance", type: "button", "aria-haspopup": "menu" } });
  /** The switch shows what applies now, and says so if the system decides. */
  const renderAppearance = () => {
    const s = appearanceSwitch(appearance.setting, appearance.appearance);
    appearanceButton.textContent = s.icon;
    appearanceButton.title = s.title;
    appearanceButton.setAttribute("aria-label", s.title);
  };
  appearanceButton.onclick = () =>
    openMenu(
      doc,
      appearanceButton,
      APPEARANCE_SETTINGS.map((s) => ({
        label: appearanceChoice(s, appearance.system),
        hint: s === "auto" ? w("appearanceAutoHint") : s === "light" ? w("appearanceLightHint") : w("appearanceDarkHint"),
        current: s === appearance.setting,
        onPick: () => appearance.set(s),
      })),
      w("appearance"),
    );
  let fadeTimer: ReturnType<typeof setTimeout> | undefined;
  appearance.subscribe((look) => {
    const root = doc.documentElement;
    if (root.classList.contains(DARK_CLASS) !== (look === "dark")) {
      // Interface and city together: the panels fade while the city does (CSS drops the fade for reduced motion).
      root.classList.add("appearance-fade");
      clearTimeout(fadeTimer);
      fadeTimer = setTimeout(() => root.classList.remove("appearance-fade"), APPEARANCE_FADE_MS);
      root.classList.toggle(DARK_CLASS, look === "dark");
    }
    app.setAppearance(look);
    // Also when only the setting changed (auto and dark can look the same): the switch reads differently.
    ctx.refresh();
  });

  // --- graphics: five levels of detail and the automatic -----------------------------------------------------

  /** The level in force: with a fixed setting that level, with auto what the automatic chose. */
  const graphicsLevel = () => renderer.stats().detail?.level ?? graphics.autoLevel;
  /** The panel Settings names the setting, and with auto the level in force: "Auto · 4". */
  const renderGraphics = () => {
    if (panelOpen("settings")) ctx.renderPanel();
  };
  function setGraphics(setting: (typeof GRAPHICS_SETTINGS)[number]) {
    graphics.set(setting);
    renderer.setDetail(setting, graphics.autoLevel);
    renderGraphics();
  }
  // The automatic changed the level: the switch says so, and the next window starts there.
  renderer.onDetailChange(() => {
    graphics.noteLevel(graphicsLevel());
    renderGraphics();
  });

  // --- view: the 3D city or the 2D map ---------------------------------------------------------------------------

  /** The map from above, or on the 2D map a word that it is the view already. */
  function toggleMap() {
    if (app.map2d) return say(map2dWords.mapIsView());
    app.toggleMapView();
  }
  /**
   * Another view. The 2D map takes over at once, with the city, the lens and the selection as they are; the 3D city
   * needs a new load of the window (its context cannot follow the map on the same canvas), which Settings offers.
   */
  function setView(setting: ViewSetting) {
    if (!VIEW_SETTINGS.includes(setting)) return;
    viewSetting.set(setting);
    if (setting === "2d") renderer.showFlat("chosen");
    ctx.renderPanel();
  }
  renderer.onModeChange((mode) => {
    capabilities.webgl = mode.mode === "3d";
    app.setMap2d(mode.reason);
    if (mode.reason === "context-lost") say(map2dWords.switched());
    ctx.refresh();
  });

  // --- language: English and German --------------------------------------------------------------------------

  /**
   * Another language: the page and every part of the window speak it at once, with the city, the camera and the
   * selection as they are. What the agent reads (`look`) stays English whatever the window speaks.
   */
  function setLanguage(setting: LanguageSetting) {
    const before = localeVersion();
    language.set(setting);
    if (localeVersion() === before) return ctx.renderPanel();
    relocalize();
  }
  const relocalize = () => {
    applyPageTexts(doc);
    // Everything drawn from a key is drawn again: the keys do not know the language.
    ctx.pathKey = "";
    ctx.cardKey = "";
    ctx.filtersKey = "";
    ctx.legendKey = "";
    ctx.listKey = "";
    ctx.listCache = null;
    ctx.countCache = null;
    ctx.buildBarKey = "";
    ctx.railFor = "";
    ctx.pinKey = "";
    ctx.panelKeys.clear();
    ctx.legendMore?.remove();
    ctx.legendMore = null;
    // The hidden announcement of the last lens was said in the old language; it is not said again, so it goes
    // rather than wait in the page in the old language until the next change of lens. A live region does
    // not speak what is removed.
    $("announce").textContent = "";
    postcard.relabel();
    ctx.structurePanel.relabel();
    if (search.isOpen) search.refresh();
    code.relabel();
    // A walk of the window says its stations in the new language, a tour with texts in it shows them: at once, at
    // the station and the sentence where it is.
    app.relocalizeWalk();
    ctx.playback.relocalize();
    ctx.tourSound.relocalize();
    ctx.guide.relocalize();
    ctx.tourBar.relabel();
    ctx.refresh();
  };

  // --- postcard: a picture of the city to show ----------------------------------------------------------------

  const postcard = new PostcardPanel(doc, {
    capture: (request) => renderer.capture?.(request) ?? null,
    input: () => {
      const c = city();
      const lens = app.scene.lens;
      const legendOf = () =>
        ctx.lensLegend()
          .filter((item) => item.swatch !== "none")
          .map((item) => ({ color: item.color ?? null, text: item.text }));
      return {
        // The name, never the path of the solution file; without a solution the name of the land.
        solution: solutionName(app.status.solution) ?? (c ? app.labelOf(0) : ""),
        date: Date.now(),
        types: app.status.counts?.types ?? 0,
        projects: app.status.counts?.projects ?? (c ? childrenOf(c, 0).length : 0),
        lens: lens === "overview" ? null : { name: lensInfo(lens).name, items: legendOf() },
      };
    },
    appearance: () => app.appearance,
    storage: prefs,
    say,
  });
  function openPostcard() {
    if (city()?.stage !== "full") return say(w("postcardNeedsCity"));
    if (!renderer.capture) return say(w("postcardNoCapture"));
    search.close();
    postcard.open();
  }
}
