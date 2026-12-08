/**
 * The commands of the search (Ctrl+K): what can be run now with its key, and running one.
 *
 * It is one part of `startWindow` (`../window.ts`), run once in the order of the page; what it shares with the other
 * parts goes through the context (`context.ts`).
 */

import type { Focus, Lens, LensMetric, PathMode } from "@codecivitas/core";
import { UNDERSTOOD_COMMANDS } from "../understood.js";
import { isPanel } from "../../ui/cockpit.js";
import { surveyButtons } from "../city-actions.js";
import type { Command } from "../../ui/search.js";
import { APPEARANCE_SETTINGS, appearanceCommandLabel, type AppearanceSetting } from "../appearance.js";
import { MOTION_SETTINGS, motionCommandLabel, parseMotionSetting } from "../motion.js";
import { GRAPHICS_SETTINGS, graphicsCommandLabel, parseGraphicsSetting } from "../graphics.js";
import { unusedSwitches } from "../unused.js";
import { complexityCommandLabel, metricOptions, shownMetric } from "../complexity.js";
import { layerOptions, layersCommandLabel, shownLayerMetric } from "../layers.js";
import { toggleImpactList } from "../impact.js";
import { architectureSwitches } from "../architecture.js";
import { hotspotMetricOptions, hotspotsCommandLabel, shownHotspotMetric } from "../hotspots.js";
import { frontIndex, pathChoices, shownWays } from "../path.js";
import { changesBasisChoice, changesSwitches } from "../changes.js";
import { chronicleHasNews } from "../chronicle.js";
import { isGrowthPeriod, newGrowthCommand } from "../new-growth.js";
import { shiftDigitOf } from "../lens-keys.js";
import type { TourBarAction } from "../tour-player.js";
import { w } from "../window-text.js";
import { LANGUAGE_SETTINGS, languageCommandLabel, type LanguageSetting } from "../language.js";
import { VIEW_SETTINGS, viewCommandLabel, type ViewSetting } from "../view-mode.js";
import { share, type WindowContext } from "./context.js";

export function setupCommands(ctx: WindowContext): void {
  const {
    language, graphics, viewSetting, bridge, lacks, noChanges, appearance, motion, app, cockpit, panelOpen, city, say,
    focusOf, catalogLenses, pathAction, setLens, back, forward, ask, code, toggleCode,
  } = ctx;
  share(ctx, {
    get commands() { return commands; },
    get runCommand() { return runCommand; },
  });

  /** "Sound on/off" of what runs now (first flight, guide, tour), the same as the key V; none when nothing runs. */
  const soundCommand = (): Command[] => {
    const owner = ctx.tourSound.soundOwner();
    if (owner === null) return [];
    const on = owner === "flight" ? ctx.tourSound.flight.sound : owner === "guide" ? ctx.guide.guide.view().sound.on : ctx.playback.snapshot.sound;
    const key = owner === "flight" ? (on ? "cmdSoundOffFlight" : "cmdSoundOnFlight") : owner === "guide" ? (on ? "cmdSoundOffGuide" : "cmdSoundOnGuide") : on ? "cmdSoundOffTour" : "cmdSoundOnTour";
    return [{ id: "sound", label: w(key), keys: "V" }];
  };
  /** What "Copy as diagram" copies now, as the card does: the way in front under the lens Path, the selection, or the projects. */
  const diagramLabel = () => {
    const select = app.scene.select;
    if (select.length === 0) return w("cmdDiagramProjects");
    const r = app.pathAnswer;
    const front = app.scene.lens === "path" ? frontIndex(r, app.pathView) : -1;
    return front >= 0 && shownWays(r)[front]!.way.stations.length >= 2 ? w("cmdDiagramWay") : w("cmdDiagram");
  };
  const commands = (): Command[] => {
    const list: Command[] = [
      { id: "lens:overview", label: w("cmdOverview"), keys: "1" },
      { id: "lens:relations", label: w("cmdRelations"), keys: "2" },
      { id: "lens:complexity", label: w("cmdComplexity"), keys: "3" },
      { id: "lens:layers", label: w("cmdLayers"), keys: "4" },
      { id: "lens:impact", label: w("cmdImpact"), keys: "6" },
      { id: "lens:architecture", label: w("cmdArchitecture"), keys: "7" },
      { id: "lens:hotspots", label: w("cmdHotspots"), keys: "8" },
      { id: "lens:path", label: w("cmdPath"), keys: "5" },
      { id: "lens:unused", label: w("cmdUnused"), keys: "0" },
      { id: "lens:changes", label: w("cmdChanges"), keys: "9" },
      // The lenses of the lens data, as the catalog shows them: only with their data.
      ...(["domain", "health", "security", "effects", "wiring"] as const).filter((l) => catalogLenses().includes(l)).map((l) => ({ id: `lens:${l}`, label: w(l === "domain" ? "cmdDomain" : l === "health" ? "cmdHealth" : l === "security" ? "cmdSecurity" : l === "effects" ? "cmdEffects" : "cmdWiring"), keys: w("keyShiftDigit", { digit: shiftDigitOf(l) ?? "" }) })),
      { id: "land", label: w("cmdLand"), keys: w("keyHome") },
      { id: "frame", label: w("cmdFrame"), keys: "F" },
      { id: "list", label: panelOpen("list") ? w("cmdListClose") : w("cmdList"), keys: "L" },
      { id: "panel", label: cockpit.panel ? w("cmdPanelClose") : w("cmdPanelOpen", { name: ctx.areaName(cockpit.last) }), keys: "P" },
      ...ctx.areaList().map((a) => ({ id: `panel:${a.id}`, label: w("cmdPanel", { name: a.name }) })),
      { id: "code", label: code.isOpen ? w("cmdCodeClose") : w("cmdCode"), keys: "C" },
      { id: "map", label: app.mapView ? w("cmdMapBack") : w("cmdMap"), keys: "M" },
      { id: "minimap", label: ctx.minimapWanted ? w("cmdMinimapHide") : w("cmdMinimapShow") },
      ...APPEARANCE_SETTINGS.map((s) => ({ id: `appearance:${s}`, label: appearanceCommandLabel(s, appearance.system) + (s === appearance.setting ? " ✓" : "") })),
      ...MOTION_SETTINGS.map((s) => ({ id: `motion:${s}`, label: motionCommandLabel(s, motion.systemReduced) + (s === motion.setting ? " ✓" : "") })),
      ...VIEW_SETTINGS.map((s) => ({ id: `view:${s}`, label: viewCommandLabel(s) + (s === viewSetting.setting ? " ✓" : "") })),
      ...(app.map2d ? [] : GRAPHICS_SETTINGS.map((s) => ({ id: `graphics:${s}`, label: graphicsCommandLabel(s, ctx.graphicsLevel()) + (s === graphics.setting ? " ✓" : "") }))),
      ...LANGUAGE_SETTINGS.map((s) => ({ id: `language:${s}`, label: languageCommandLabel(s, language.browser) + (s === language.setting ? " ✓" : "") })),
      ...(city()?.stage === "full" ? [{ id: "postcard", label: w("cmdPostcard") }, { id: "diagram", label: diagramLabel() }] : []),
      { id: "back", label: w("back"), keys: "Alt+←" },
      { id: "forward", label: w("forward"), keys: "Alt+→" },
      { id: "flight", label: w("cmdFlight"), keys: "I" },
      ...soundCommand(),
      ctx.guide.command(),
      { id: "ask", label: app.agent ? w("cmdAsk", { agent: app.agent }) : w("cmdAskYours") },
      { id: "bookmark", label: w("cmdBookmark"), keys: "B" },
      { id: "todo", label: w("cmdTodo"), keys: "T" },
      ...(app.understood && city()?.stage === "full" ? [{ id: "understood", label: app.understoodShown ? UNDERSTOOD_COMMANDS.hide() : UNDERSTOOD_COMMANDS.show() }] : []),
      { id: "build", label: app.build.on ? w("cmdBuildLeave") : w("cmdBuild"), keys: "Z" },
    ];
    if (app.build.on) {
      if (app.build.history.canUndo) list.push({ id: "build-undo", label: w("cmdUndo", { what: app.build.history.nextUndo()!.label }), keys: w("keyUndo") });
      if (app.build.history.canRedo) list.push({ id: "build-redo", label: w("cmdRedo", { what: app.build.history.nextRedo()!.label }), keys: w("keyRedo") });
      list.push({ id: "build-reset", label: w("cmdReset") });
    }
    const survey = surveyButtons(app.status, app.cityActions);
    if (survey.undo && !survey.undo.disabled) list.push({ id: "resurvey-undo", label: survey.undo.label });
    else if (survey.survey && !survey.survey.disabled && !lacks("analyse")) list.push({ id: "resurvey", label: w("cmdResurvey") });
    if (app.status.state === "ready" && app.status.freshness?.auto && !app.status.freshness.running) list.push({ id: "reanalyze", label: w("cmdReanalyze") });
    // Only the user's own: one the repository shares is changed in its file, not here.
    for (const b of app.bookmarks.filter((x) => !x.fromRepository).slice(0, 50)) list.push({ id: `unbookmark:${b.name}`, label: w("cmdUnbookmark", { name: b.name }) });
    if (app.scene.select.length > 0) list.push({ id: "clear", label: w("cmdClear"), keys: "Esc" });
    const tour = app.tour;
    if (tour && ctx.playback.active) {
      if (tour.state === "playing" || tour.state === "waiting") list.push({ id: "tour:pause", label: w("cmdTourPause"), keys: w("keySpace") });
      else if (tour.state === "paused") list.push({ id: "tour:resume", label: w("cmdTourResume"), keys: w("keySpace") });
      else list.push({ id: "tour:again", label: w("cmdTourAgain"), keys: w("keySpace") });
      if (tour.state !== "ended") list.push({ id: "tour:next", label: w("cmdTourNext"), keys: "→" }, { id: "tour:back", label: w("cmdTourBack"), keys: "←" }, { id: "tour:stop", label: w("cmdTourStop"), keys: "Esc" });
      list.push({ id: "tour:present", label: ctx.presenting ? w("cmdTourUnpresent") : w("cmdTourPresent") });
    }
    for (const f of app.tourFiles.slice(0, 30)) list.push({ id: `tourfile:${f.name}`, label: w("cmdTourFile", { title: f.title }) });
    if (app.scene.lens === "unused") unusedSwitches(city(), app.unusedFilter).forEach((s, k) => list.push({ id: `unused:${k}`, label: w("cmdUnusedSwitch", { what: s.label }) + (s.on ? " ✓" : "") }));
    if (app.scene.lens === "complexity") {
      for (const o of metricOptions(city(), shownMetric(city(), app.scene.metric))) if (o.available) list.push({ id: `metric:${o.metric}`, label: complexityCommandLabel(o.metric) + (o.on ? " ✓" : "") });
    }
    if (app.scene.lens === "hotspots") {
      for (const o of hotspotMetricOptions(city(), shownHotspotMetric(city(), app.scene.metric))) if (o.available) list.push({ id: `metric:${o.metric}`, label: hotspotsCommandLabel(o.metric as Parameters<typeof hotspotsCommandLabel>[0]) + (o.on ? " ✓" : "") });
    }
    if (app.scene.lens === "layers") {
      for (const o of layerOptions(city(), shownLayerMetric(app.scene.metric))) if (o.available) list.push({ id: `metric:${o.metric}`, label: layersCommandLabel(o.metric) + (o.on ? " ✓" : "") });
    }
    if (app.scene.lens === "changes") {
      changesSwitches(app.changesFilter).forEach((s, k) => list.push({ id: `changes:${k}`, label: w("cmdChangesSwitch", { what: s.label }) + (s.on ? " ✓" : "") }));
      if (!noChanges()) for (const o of changesBasisChoice(app.changesFilter, app.visitBasis).options) if (!o.disabled) list.push({ id: `since:${o.next.visit ? "visit" : "analysis"}`, label: w("cmdChangesSince", { what: o.text }) + (o.on ? " ✓" : "") });
    }
    if (chronicleHasNews(app.chronicle?.report)) list.push({ id: "chronicle", label: w("cmdChronicle") });
    // "Grown anew": for each period the data of the window gives, with the number of new buildings (0 says so).
    if (app.newGrowthBlocked === null) for (const c of app.newGrowthChoices) if (c.available) list.push({ id: `grownew:${c.period}`, label: newGrowthCommand(c, app.newGrowth.still) });
    if (app.scene.lens === "impact") {
      const fi = app.impactFilter;
      list.push({ id: "impact:tests", label: w("cmdImpactTests") + (fi.tests ? " ✓" : "") }, { id: "impact:uncertain", label: w("cmdImpactUncertain") + (fi.uncertain ? " ✓" : "") });
    }
    if (app.scene.lens === "architecture") architectureSwitches(app.architecture, app.architectureFilter).forEach((s, k) => list.push({ id: `architecture:${k}`, label: w("cmdArchitectureSwitch", { what: s.label }) + (s.on ? " ✓" : "") }));
    if (app.scene.lens === "path" && app.scene.select.length > 0) {
      for (const [ci, choice] of pathChoices(city(), app.scene.select, app.pathAnswer, app.pathView).entries()) {
        choice.options.forEach((o, k) => list.push({ id: ci === 1 ? `pathway:${k}` : `path:${"path" in o.pick ? (o.pick.path ?? "auto") : ""}`, label: (ci === 1 ? w("cmdPathWay", { n: o.text, title: o.title }) : w("cmdPathQuestion", { question: o.text, title: o.title })) + (o.on ? " ✓" : "") }));
      }
      if (shownWays(app.pathAnswer).length > 0) list.push({ id: "walk", label: w("cmdWalk") });
    }
    if (app.scene.lens === "relations") {
      list.push(
        { id: "dir:both", label: w("cmdDirBoth") },
        { id: "dir:in", label: w("cmdDirIn") },
        { id: "dir:out", label: w("cmdDirOut") },
        { id: "depth:1", label: w("cmdDepth1") },
        { id: "depth:2", label: w("cmdDepth2") },
        { id: "rest:isolate", label: w("cmdRestIsolate") },
        { id: "rest:dim", label: w("cmdRestDim") },
      );
    }
    return bridge.limits ? list.filter((c) => !((lacks("agent") && c.id === "ask") || (lacks("save") && ["bookmark", "todo", "build", "understood"].includes(c.id)))) : list;
  };
  const runCommand = (id: string) => {
    const colon = id.indexOf(":");
    const what = colon < 0 ? id : id.slice(0, colon);
    const arg = colon < 0 ? "" : id.slice(colon + 1);
    const f = focusOf();
    switch (what) {
      case "lens":
        return setLens(arg as Lens);
      case "metric":
        return app.setMetric(arg as LensMetric);
      case "unused": {
        const s = unusedSwitches(city(), app.unusedFilter)[Number(arg)];
        return s ? app.setUnusedFilter(s.next) : undefined;
      }
      case "changes": {
        const s = changesSwitches(app.changesFilter)[Number(arg)];
        return s ? app.setChangesFilter(s.next) : undefined;
      }
      case "since":
        return app.setChangesFilter({ ...app.changesFilter, visit: arg === "visit" });
      case "chronicle":
        return ctx.openChronicle();
      case "grownew":
        return isGrowthPeriod(arg) ? ctx.growNew(arg) : undefined;
      case "impact":
        return app.setImpactFilter(toggleImpactList(app.impactFilter, `impact:${arg}`));
      case "architecture": {
        const s = architectureSwitches(app.architecture, app.architectureFilter)[Number(arg)];
        return s ? app.setArchitectureFilter(s.next) : undefined;
      }
      case "path":
        return app.setPath(arg === "auto" ? null : (arg as PathMode));
      case "pathway":
        return app.setPathWay(Number(arg));
      case "walk":
        return pathAction({ walk: true });
      case "land":
        return app.frameLand();
      case "frame":
        return app.frameSelection();
      case "list":
        return ctx.toggleList();
      case "panel":
        return arg && isPanel(arg) ? ctx.togglePanel(arg) : ctx.togglePanel(null);
      case "code":
        return toggleCode();
      case "map":
        return ctx.toggleMap();
      case "minimap":
        return ctx.toggleMinimap();
      case "appearance":
        return appearance.set(arg as AppearanceSetting);
      case "motion":
        return motion.set(parseMotionSetting(arg));
      case "graphics":
        return ctx.setGraphics(parseGraphicsSetting(arg));
      case "view":
        return ctx.setView(arg as ViewSetting);
      case "language":
        return ctx.setLanguage(arg as LanguageSetting);
      case "postcard":
        return ctx.openPostcard();
      case "diagram":
        return void ctx.copyDiagram();
      case "back":
        return back();
      case "forward":
        return forward();
      case "sound":
        return void ctx.tourSound.toggleSound();
      case "flight":
        return app.replayFirstFlight();
      case "guide":
        return ctx.guide.start();
      case "ask":
        return void ask();
      case "bookmark":
        return ctx.openBookmarkForm();
      case "todo":
        return ctx.openTodoForSelection();
      case "understood":
        return app.setUnderstoodShown(!app.understoodShown);
      case "build":
        return ctx.toggleBuild();
      case "build-undo":
        return ctx.buildUndo();
      case "build-redo":
        return ctx.buildRedo();
      case "build-reset":
        return ctx.askReset();
      case "resurvey":
        return ctx.askSurvey();
      case "resurvey-undo":
        return ctx.undoSurvey();
      case "reanalyze":
        return ctx.reanalyze();
      case "unbookmark":
        app.deleteBookmark(arg);
        return say(w("bookmarkDeleted", { name: arg }));
      case "clear":
        return app.select(null);
      case "tour":
        return arg === "present" ? ctx.setPresenting(!ctx.presenting) : ctx.playback.control(arg as TourBarAction);
      case "tourfile":
        return ctx.startTour(arg);
      case "dir":
        return app.setFocus({ ...f, direction: arg as Focus["direction"] });
      case "depth":
        return app.setFocus({ ...f, depth: Number(arg) });
      case "rest":
        return app.setFocus({ ...f, rest: arg as Focus["rest"] });
    }
  };
}
