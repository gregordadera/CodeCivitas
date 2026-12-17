/**
 * The panel Settings: appearance, motion, language, view, camera, graphics, sound, the data and the keys.
 *
 * It is one part of `startWindow` (`../window.ts`), run once in the order of the page; what it shares with the other
 * parts goes through the context (`context.ts`).
 */

import { afterSaveSwitch } from "../../ui/live-blocks.js";
import { button, h } from "../../ui/dom.js";
import { SINGLE_KEYS_COOKIE, singleKeysOn } from "../single-keys.js";
import { layerStyleSection } from "../layer-style.js";
import { dataState } from "../../ui/places.js";
import { APPEARANCE_SETTINGS, appearanceChoice } from "../appearance.js";
import { scenerySection } from "../scenery-choice.js";
import { foldSection } from "../fold-choice.js";
import { MOTION_SETTINGS, motionChoice, motionHint, motionSettingsLines, motionWord } from "../motion.js";
import { GRAPHICS_SETTINGS, graphicsChoice, graphicsHint, graphicsSwitch } from "../graphics.js";
import { localeVersion } from "../../i18n/i18n.js";
import { KEYS, w } from "../window-text.js";
import { LANGUAGE_SETTINGS, languageChoice, languageHint, languageWord } from "../language.js";
import { map2dParagraphs, map2dWords, VIEW_SETTINGS, viewChoice, viewHint } from "../view-mode.js";
import { share, type WindowContext } from "./context.js";

export function setupSettingsPanel(ctx: WindowContext): void {
  const {
    doc, prefs, language, showSingleKeys, graphics, viewSetting, renderer, lacks, appearance, motion, app, city,
    graphicsLevel, setGraphics, setView, setLanguage, relocalize, analysisContext, analysisNow, analysisBlock,
    tourSound, openPanel, rebuild, section, para, radios, partsSection,
  } = ctx;
  share(ctx, {
    get openLayerStyle() { return openLayerStyle; },
    get renderSettingsPanel() { return renderSettingsPanel; },
  });

  /** The heading of the layer direction in Settings, where the item of the lenses Architecture and Layers leads. */
  let layerStyleHeading: HTMLElement | null = null;
  const openLayerStyle = () => {
    openPanel("settings");
    requestAnimationFrame(() => layerStyleHeading?.scrollIntoView({ block: "start" }));
  };
  const renderSettingsPanel = () => {
    const level = graphicsLevel();
    const state = dataState(app.status, city(), app.loadedAt, Date.now(), analysisContext());
    const key = `${JSON.stringify(analysisNow())}|${app.sceneries.scenery}${app.sceneries.asking}${app.sceneries.offerable}|${app.layerStyle}|${app.layerStyles.asking}|${JSON.stringify(app.status.dataTypes ?? null)}${app.folds.asking}${app.folds.note ?? ""}|${JSON.stringify(app.codeFacts.exportParts)}${app.codeFacts.partAsked("testedBy")}${app.codeFacts.partAsked("diagnostics")}${app.status.way ?? ""}${app.status.freshness?.running ?? ""}|${app.codeFacts.version}|${appearance.setting}|${appearance.appearance}|${graphics.setting}|${level}|${state.text}|${app.status.solution}|${app.status.revision}|${language.setting}|${localeVersion()}|${viewSetting.setting}|${app.map2d}|${app.live.afterSave}|${motion.setting}|${motion.reduced}|${motion.systemReduced}|${ctx.motionSystem}`;
    rebuild("settings", key + String(ctx.autoTilt) + String(singleKeysOn()), (body) => {
      section(body, w("appearance"));
      body.append(radios(w("appearance"), APPEARANCE_SETTINGS.map((s) => ({ text: appearanceChoice(s, appearance.system), on: s === appearance.setting, title: s === "auto" ? w("appearanceAutoHint") : s === "light" ? w("appearanceLightHint") : w("appearanceDarkHint"), pick: () => appearance.set(s) }))));
      // The landscape of the solution: checked by what applies, never by the pick (`scenery-choice.ts`).
      const sc = scenerySection(app.sceneries);
      section(body, sc.title);
      body.append(radios(sc.title, sc.options.map((o) => ({ text: o.label, on: o.on, title: `${o.label}: ${o.line}`, disabled: o.disabled, pick: () => void (app.sceneries.choose(o.scenery) && ctx.renderPanel()) }))));
      body.append(para(sc.intro, "muted"));
      if (sc.note) body.append(para(sc.note, app.sceneries.asking ? "muted busy" : "muted"));
      // Data types of a land of modules: folded into the building of their file or buildings of their own.
      const fs = foldSection(app.status, app.folds);
      if (fs) {
        section(body, fs.title);
        body.append(radios(fs.title, fs.options.map((o) => ({ text: o.label, on: o.on, title: `${o.label}: ${o.line}`, disabled: o.disabled, pick: () => void (app.folds.choose(o.fold, app.status) && ctx.renderPanel()) }))));
        body.append(para(fs.intro, "muted"));
        if (fs.note) body.append(para(fs.note, app.folds.asking !== null ? "muted busy" : "muted"));
      }
      // Motion: whether cars, people and the camera move by themselves. While the system asks for less, it says so here.
      section(body, motionWord());
      body.append(radios(motionWord(), MOTION_SETTINGS.map((s) => ({ text: motionChoice(s, motion.systemReduced), on: s === motion.setting, title: motionHint(s), pick: () => motion.set(s) }))));
      for (const line of motionSettingsLines(motion.setting, motion.systemReduced, ctx.motionSystem)) body.append(para(line, "muted"));
      // The language of the window: each in its own words, so it can be found whatever the window speaks.
      section(body, languageWord());
      body.append(radios(languageWord(), LANGUAGE_SETTINGS.map((s) => ({ text: languageChoice(s, language.browser), on: s === language.setting, title: languageHint(s), pick: () => setLanguage(s) }))));
      if (!lacks("agent")) body.append(para(w("languageNote")));
      body.append(tourSound.settingsSection());
      // The view: the 3D city or the 2D map, and on the map why it shows and what it leaves out.
      section(body, map2dWords.section());
      body.append(radios(map2dWords.section(), VIEW_SETTINGS.map((s) => ({ text: viewChoice(s), on: s === viewSetting.setting, title: viewHint(s), pick: () => setView(s) }))));
      const flat = app.map2d;
      for (const sentence of map2dParagraphs(flat, renderer.mode.detail, viewSetting.setting)) body.append(para(sentence));
      if (flat && viewSetting.setting !== "2d") body.append(h(doc, "div", { cls: "acts" }, button(doc, map2dWords.reloadNow(), () => location.reload())));
      if (!flat) {
        section(body, w("cameraControls"));
        const fov = h(doc, "input", { attrs: { type: "range", min: "30", max: "75", value: String(ctx.cameraFov), "aria-label": w("cameraFov") } });
        const value = h(doc, "output", { text: ctx.cameraFov + "°" });
        fov.addEventListener("input", () => {
          ctx.cameraFov = fov.valueAsNumber;
          value.textContent = ctx.cameraFov + "°";
          renderer.setNavigation(ctx.cameraFov, ctx.autoTilt);
        });
        fov.addEventListener("change", () => prefs.setItem("codecivitas_fov", String(ctx.cameraFov)));
        body.append(h(doc, "label", { cls: "acts" }, doc.createTextNode(w("cameraFov")), fov, value));
        body.append(radios(w("cameraPitch"), [true, false].map((on) => {
          const text = w(on ? "cameraAuto" : "cameraManual");
          return { text, title: w("cameraPitch") + " · " + text, on: ctx.autoTilt === on, pick: () => {
            ctx.autoTilt = on;
            prefs.setItem("codecivitas_auto_tilt", on ? "1" : "0");
            renderer.setNavigation(ctx.cameraFov, ctx.autoTilt);
            renderSettingsPanel();
          } };
        })));
        body.append(para(w("cameraHint"), "muted"));
      }
      section(body, w("graphics"));
      if (flat) body.append(para(map2dWords.graphicsOnMap()));
      else {
        body.append(radios(w("graphics"), GRAPHICS_SETTINGS.map((s) => ({ text: s === "auto" ? w("graphicsAutoNow", { level }) : String(s), on: s === graphics.setting, title: graphicsChoice(s, level) + (graphicsHint(s) ? ` · ${graphicsHint(s)}` : ""), pick: () => setGraphics(s) }))));
        body.append(para(graphicsSwitch(graphics.setting, level, renderer.stats().detail?.costMs ?? null).title.replace(/ (Click to choose|Klicke zum Wählen)\.$/, "")));
      }
      section(body, w("data"));
      const s = app.status;
      const facts = h(doc, "div", { cls: "grid2" });
      const fact = (label: string, value: string) => facts.append(h(doc, "span", { cls: "muted", text: label }), h(doc, "span", { text: value }));
      fact(w("state"), state.text);
      if (s.solution) fact(w("solution"), s.solution);
      if (s.revision) fact(w("model"), s.revision);
      if (s.counts) fact(w("size"), w("sizeValue", { projects: s.counts.projects, projectWord: w("projectWord", { count: s.counts.projects }), types: s.counts.types, typeWord: w("typeWord", { count: s.counts.types }), relations: s.counts.edges, relationWord: w("relationWord", { count: s.counts.edges }) }));
      body.append(facts);
      // How fresh the analysis is, "Analyse again" (way 2) and the notes of the analyser.
      const analysis = h(doc, "div", { cls: "analysis" });
      analysisBlock(analysis, false);
      body.append(analysis);
      // The layer direction of the solution: checked by the server's value, never by the pick.
      const ls = layerStyleSection(app.status, app.layerStyles.asking);
      layerStyleHeading = h(doc, "h3", { text: ls.title });
      body.append(layerStyleHeading);
      // The intro promises that the choice holds for every window and the agent: not said where nothing is saved.
      if (!lacks("save")) body.append(para(ls.intro));
      const styles = h(doc, "div", { cls: "layer-styles", attrs: { role: "radiogroup", "aria-label": ls.title } });
      for (const c of ls.choices) {
        const b = button(doc, "", () => {
          if (app.layerStyles.choose(c.style, app.status)) ctx.renderPanel();
        }, { cls: "item", title: `${c.label}: ${c.line}`, attrs: { role: "radio", "aria-checked": String(c.on) } });
        b.append(h(doc, "span", { cls: "t" }, h(doc, "b", { text: c.label }), h(doc, "span", { text: c.line })));
        b.disabled = c.disabled;
        styles.append(b);
      }
      body.append(styles);
      if (ls.note) body.append(para(ls.note, app.layerStyles.asking ? "muted busy" : "muted"));
      // The parts of the analysis on request: tests per building, compiler diagnostics.
      partsSection(body);
      // The diagnostics after a save (way 2): the same switch as at "Compile now" in the lens Health.
      const afterSave = afterSaveSwitch(doc, app.live);
      if (afterSave) body.append(afterSave);
      section(body, w("keys"));
      // Single-key shortcuts can be switched off (WCAG 2.1.4); the list says so.
      const singleKeysGroup = radios(w("singleKeys"), [true, false].map((on) => ({
        text: w(on ? "singleKeysOn" : "singleKeysOff"),
        title: `${w("singleKeys")} · ${w(on ? "singleKeysOn" : "singleKeysOff")}`,
        on: singleKeysOn() === on,
        pick: () => {
          if (singleKeysOn() === on) return;
          showSingleKeys(on);
          prefs.setItem(SINGLE_KEYS_COOKIE, on ? "1" : "0");
          // The hints at single keys come and go in every text, as after a change of language.
          relocalize();
          renderSettingsPanel();
        },
      })));
      body.append(h(doc, "div", { cls: "acts" }, h(doc, "span", { text: w("singleKeys") }), singleKeysGroup));
      body.append(para(w(singleKeysOn() ? "singleKeysHint" : "singleKeysOffNote"), singleKeysOn() ? "muted" : ""));
      const table = h(doc, "table", { cls: "keys" });
      for (const [keys, what] of KEYS().filter(([k]) => !(lacks("save") && (k === "B" || k === "T")))) table.append(h(doc, "tr", {}, h(doc, "td", {}, h(doc, "kbd", { text: keys })), h(doc, "td", { text: what })));
      body.append(table);
    });
  };
}
