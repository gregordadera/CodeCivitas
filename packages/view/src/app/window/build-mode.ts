/**
 * The build mode: its switch and its bar, the build section of the card, undo, redo, reset and surveying anew.
 *
 * It is one part of `startWindow` (`../window.ts`), run once in the order of the page; what it shares with the other
 * parts goes through the context (`context.ts`).
 */

import { BUILDING_FORMS, NodeKind } from "@codecivitas/core";
import { formOf } from "../../render/building-shape.js";
import { domainFieldNode } from "../domain-edit.js";
import { buildingSection, districtSection } from "../../ui/build-panel.js";
import { button, h } from "../../ui/dom.js";
import { surveyButtons, surveyChoices, surveyQuestion } from "../city-actions.js";
import { adoptQuestion, repositoryChangedNote, zoningOriginLine } from "../zoning-origin.js";
import { shareWords } from "../share-requests.js";
import { localeVersion } from "../../i18n/i18n.js";
import { formWordOfKey } from "../../i18n/core/townscape.js";
import { w } from "../window-text.js";
import { share, type WindowContext } from "./context.js";

export function setupBuildMode(ctx: WindowContext): void {
  const { doc, $, lacks, unavailable, app, city, say, agentName } = ctx;
  share(ctx, {
    get resetAsked() { return resetAsked; },
    set resetAsked(value) { resetAsked = value; },
    get surveyAsked() { return surveyAsked; },
    set surveyAsked(value) { surveyAsked = value; },
    get surveyNote() { return surveyNote; },
    set surveyNote(value) { surveyNote = value; },
    get buildKeyOf() { return buildKeyOf; },
    get shortName() { return shortName; },
    get buildSection() { return buildSection; },
    get toggleBuild() { return toggleBuild; },
    get openDomainField() { return openDomainField; },
    get askSurvey() { return askSurvey; },
    get undoSurvey() { return undoSurvey; },
    get buildUndo() { return buildUndo; },
    get buildRedo() { return buildRedo; },
    get askReset() { return askReset; },
    get buildBarKey() { return buildBarKey; },
    set buildBarKey(value) { buildBarKey = value; },
    get renderBuild() { return renderBuild; },
  });

  // --- build mode: palette, place, ring, swap, undo; the server keeps every change ------------------------------

  const buildToggle = $<HTMLButtonElement>("build-toggle");
  const buildBar = $("build-bar");
  /** The question before "reset to rules" is on screen. */
  let resetAsked = false;
  /** Its tick: the suggestions of the agent go too (off each time the question comes). */
  let resetAgentToo = false;
  /** The question before surveying the city anew is on screen. */
  let surveyAsked = false;
  /** The question before adopting the zoning of the repository is on screen. */
  let adoptAsked = false;
  /** The question before "Share with the team" writes the zoning into the repository is on screen. */
  let shareAsked = false;
  /** The earlier zonings set aside are listed in the row about the origin. */
  let earlierShown = false;
  /**
   * The note when the repository's zoning changed on disk (a pull): at the top of the city while the build mode is off;
   * the bar of the build mode asks the same while it is on.
   */
  const changedBox = $("zoning-notice");
  let changedKey = "";
  const renderChangedNotice = () => {
    const note = app.build.on || ctx.presenting || city()?.stage !== "full" ? null : repositoryChangedNote(app.zoningOrigin.current, app.zoningOrigin.asking);
    const key = note ? `${JSON.stringify(note)}|${localeVersion()}` : "";
    if (key === changedKey) return;
    changedKey = key;
    changedBox.hidden = note === null;
    changedBox.textContent = "";
    if (!note) return;
    changedBox.setAttribute("aria-label", note.text);
    const apply = button(doc, note.apply.label, () => app.zoningOrigin.adopt(), { cls: "primary", title: note.title });
    apply.disabled = note.apply.disabled;
    const later = button(doc, note.later.label, () => app.zoningOrigin.later(), { title: note.later.title });
    later.disabled = note.later.disabled;
    changedBox.append(h(doc, "span", { cls: note.busy ? "words muted busy" : "words", text: note.busy ?? note.text, title: note.title }), h(doc, "span", { cls: "actions" }, apply, later));
  };
  /**
   * What the last resurvey or its undo did, said in the bar of the build mode until the next step there (a note that
   * only flashes as a toast is easily missed). `mark` is the step to undo at that moment.
   */
  let surveyNote: { text: string; mark: unknown } | null = null;
  /** What the build section of the card shows for a node; the card is rebuilt when it changes. */
  const buildKeyOf = (id: string | undefined) => {
    if (id === undefined) return "";
    // Outside the build mode the card of a district still names its ring.
    if (!app.build.on) return id.startsWith("~") ? JSON.stringify(app.build.info(id)?.user?.ring ?? null) + JSON.stringify(app.build.info(id)?.agent ?? null) : "";
    const moving = app.build.moving === id ? `|move:${app.build.freeLots ? app.build.freeLots.lots.length : "asking"}` : "";
    return `${JSON.stringify(app.build.info(id) ?? null)}|${app.build.swapping ?? ""}${moving}`;
  };
  const shortName = (id: string) => {
    const i = app.indexOf(id);
    return i === undefined ? id : app.labelOf(i);
  };
  /** The build section of the card for a building or a district; null for other nodes. */
  const buildSection = (i: number, kind: NodeKind): HTMLElement | null => {
    const c = city();
    if (!c || c.stage !== "full" || (kind !== NodeKind.Building && kind !== NodeKind.District)) return null;
    const id = app.idOf(i);
    const info = app.build.info(id);
    if (!info) app.build.request(id);
    const name = app.labelOf(i);
    const change = (changes: Parameters<typeof app.build.change>[0], label: string) => {
      app.noteBuild(id);
      app.build.change(changes, label);
    };
    const back = () => change([{ target: id, clear: kind === NodeKind.District ? ["ring"] : ["form", "place"] }], w("undoBack", { name }));
    if (kind === NodeKind.District) {
      return districtSection(doc, info, app.agent, {
        ring: (ring) => change([{ target: id, ring }], ring === "core" ? w("undoRingCore", { name }) : ring === "edge" ? w("undoRingEdge", { name }) : w("undoRingMiddle", { name })),
        back,
      });
    }
    const shown = BUILDING_FORMS[formOf(c, i)]?.key;
    return buildingSection(doc, info, shown, app.agent, app.build.swapping === id, {
      form: (key) => change([{ target: id, form: key }], w("undoForm", { name, form: formWordOfKey(key) })),
      place: (place) => change([{ target: id, place }], place === "square" ? w("undoSquare", { name }) : place === "edge" ? w("undoEdge", { name }) : w("undoLaidOut", { name })),
      back,
      swap: (on) => {
        if (on) app.build.startMove(null);
        app.build.startSwap(on ? id : null);
        if (on) say(w("swapNow"));
      },
      moveList: (on) => {
        if (on) app.build.startSwap(null);
        app.build.startMove(on ? id : null);
      },
      moveTo: (lot, words) => {
        app.noteBuild(id);
        app.build.moveTo(id, lot.x, lot.z, w("undoMoved", { name, words }));
      },
    }, app.build.moving === id ? app.build.freeLots : undefined);
  };
  const toggleBuild = (on = !app.build.on, note?: string) => {
    if (on && lacks("save")) return unavailable("save");
    resetAsked = false;
    surveyAsked = false;
    adoptAsked = false;
    surveyNote = null;
    ctx.crossing = null;
    // Tour and build mode never run together: building pauses a tour that plays.
    const tour = app.tour;
    const pause = on && !app.build.on && ctx.playback.active && (tour?.state === "playing" || tour?.state === "waiting");
    app.build.setOn(on);
    if (pause) ctx.playback.control("pause");
    say(note ?? (pause ? `${w("buildOn")} ${w("tourPausedForBuild")}` : on ? w("buildOn") : w("buildOff")));
  };
  /**
   * "Give domains in the build mode": opens the build mode and selects the district of the selection
   * (itself when it is a district or city), whose card has the field, focused. Without a selection it says what to do.
   */
  const openDomainField = () => {
    if (lacks("save")) return unavailable("save");
    if (!app.build.on) toggleBuild(true);
    const c = city();
    const at = app.scene.select[0] !== undefined ? app.indexOf(app.scene.select[0]) : undefined;
    const node = c ? domainFieldNode(c, at) : null;
    if (node === null) return say(w("domainInBuild"));
    ctx.domainFocus = app.idOf(node);
    app.select(node, { fly: true });
  };
  /** "Survey anew…": the question in the bar of the build mode first (it opens the build mode). */
  const askSurvey = () => {
    if (lacks("analyse")) return unavailable("analyse");
    if (!app.build.on) toggleBuild(true);
    resetAsked = false;
    adoptAsked = false;
    surveyAsked = true;
    surveyNote = null;
    renderBuild();
  };
  const undoSurvey = () => {
    surveyNote = null;
    app.cityActions.undoResurvey();
    renderBuild();
  };
  /** The land of the city shown, metres (the lot of node 0). */
  const landSize = () => {
    const c = city();
    return c && c.nodeCount > 0 ? { width: c.lot[2]!, depth: c.lot[3]! } : null;
  };
  const buildUndo = () => {
    if (!app.build.undo()) say(app.build.busy ? w("buildBusy") : w("nothingUndo"));
  };
  const buildRedo = () => {
    if (!app.build.redo()) say(app.build.busy ? w("buildBusy") : w("nothingRedo"));
  };
  const askReset = () => {
    if (lacks("save")) return unavailable("save");
    if (!app.build.on) app.build.setOn(true);
    adoptAsked = false;
    resetAsked = true;
    resetAgentToo = false;
    renderBuild();
  };
  buildToggle.onclick = () => toggleBuild();
  if (lacks("save")) buildToggle.style.display = "none";
  // The filter bar stands below the bar of the build mode, which would cover its first chip.
  const buildRoom = () => doc.documentElement.style.setProperty("--build-h", buildBar.hidden ? "0px" : `${buildBar.offsetHeight + 6}px`);
  if (typeof ResizeObserver === "function") new ResizeObserver(buildRoom).observe(buildBar);
  let buildBarKey = "";
  /** The bar of the build mode and the button in the location bar. */
  const renderBuild = () => {
    renderChangedNotice();
    const on = app.build.on;
    buildToggle.setAttribute("aria-pressed", String(on));
    buildToggle.classList.toggle("on", on);
    doc.body.classList.toggle("building", on);
    // The outline of a building dragged across a district border stands as long as its question does.
    ctx.buildDrag?.sync(ctx.crossing !== null);
    const hist = app.build.history;
    const survey = surveyButtons(app.status, app.cityActions);
    // The build switch says when a fresh layout would be markedly more compact (the server measured it).
    buildToggle.classList.toggle("suggest", survey.survey?.suggested === true);
    // The note of the last resurvey stands until the next step of the build mode.
    if (surveyNote && (hist.nextUndo() ?? null) !== surveyNote.mark) surveyNote = null;
    // Where the zoning comes from, and the way between the repository's and the user's own.
    const origin = app.zoningOrigin.current;
    const originLine = zoningOriginLine(origin, app.zoningOrigin.asking);
    const changed = repositoryChangedNote(origin, app.zoningOrigin.asking);
    // "Share with the team" for the zoning: the user's own plan, where the server names the repository's file.
    const shareFile = origin?.plan !== "repository" ? (app.teamShare.files?.zoning ?? null) : null;
    if (shareFile === null) shareAsked = false;
    const shareKey = `${shareAsked}|${earlierShown}|${shareFile ?? ""}|${app.teamShare.asking ?? ""}|${app.teamShare.note("zoning")?.text ?? ""}|${JSON.stringify(changed)}`;
    const key = `${shareKey}|${on}|${resetAsked}|${resetAgentToo}|${surveyAsked}|${adoptAsked}|${JSON.stringify(survey)}|${JSON.stringify(originLine)}|${surveyNote?.text ?? ""}|${ctx.crossing?.question ?? ""}|${hist.nextUndo()?.label ?? ""}|${hist.nextRedo()?.label ?? ""}|${app.build.busy}|${app.build.swapping ?? ""}|${app.agent}|${localeVersion()}`;
    if (key === buildBarKey) return;
    buildBarKey = key;
    buildBar.hidden = !on;
    buildBar.textContent = "";
    if (!on) return;
    if (adoptAsked && origin && originLine?.adopt && !originLine.adopt.disabled) {
      const question = adoptQuestion(origin);
      buildBar.append(
        h(doc, "span", { cls: "question", text: question.text }),
        button(doc, question.confirm, () => {
          adoptAsked = false;
          app.zoningOrigin.adopt();
          renderBuild();
        }, { cls: "primary" }),
        button(doc, question.keep, () => {
          adoptAsked = false;
          renderBuild();
        }),
      );
      return;
    }
    adoptAsked = false;
    if (shareAsked && shareFile !== null) {
      // The question names the file before anything is written.
      const words = shareWords("zoning", shareFile);
      buildBar.append(
        h(doc, "span", { cls: "question", text: words.question }),
        button(doc, words.confirm, () => {
          shareAsked = false;
          app.teamShare.share("zoning");
          renderBuild();
        }, { cls: "primary" }),
        button(doc, words.cancel, () => {
          shareAsked = false;
          renderBuild();
        }),
      );
      return;
    }
    if (surveyAsked && survey.survey && !survey.survey.disabled) {
      const choices = surveyChoices();
      buildBar.append(
        h(doc, "span", { cls: "question survey" }, ...surveyQuestion(app.status, landSize()).map((text) => h(doc, "span", { text }))),
        button(doc, choices.confirm, () => {
          surveyAsked = false;
          app.cityActions.resurvey();
          renderBuild();
        }, { cls: "primary" }),
        button(doc, choices.keep, () => {
          surveyAsked = false;
          renderBuild();
        }),
      );
      return;
    }
    surveyAsked = false;
    if (ctx.crossing) {
      const offer = ctx.crossing;
      buildBar.append(
        h(doc, "span", { cls: "question", text: offer.question }),
        button(doc, w("makeDraft"), () => {
          ctx.crossing = null;
          app.proposals.create(offer.proposal);
          renderBuild();
        }, { cls: "primary", title: app.agent ? w("crossDraftHint", { agent: app.agent }) : w("crossDraftHintYours") }),
        button(doc, w("no"), () => {
          ctx.crossing = null;
          renderBuild();
        }),
      );
      return;
    }
    if (resetAsked) {
      const who = agentName();
      // The tick "also the agent's suggestions" starts off each time the question is asked.
      const also = resetAgentToo;
      buildBar.append(
        h(doc, "span", {
          cls: "question",
          text: also ? w("resetAllQuestion", { agent: who }) : w("resetQuestion", { agent: who }),
        }),
        button(doc, `${also ? "☑" : "☐"} ${w("resetAlso", { agent: who })}`, () => {
          resetAgentToo = !resetAgentToo;
          renderBuild();
        }, { title: w("resetAlsoHint", { agent: who }), attrs: { role: "checkbox", "aria-checked": String(also) } }),
        button(doc, w("resetRules"), () => {
          resetAsked = false;
          resetAgentToo = false;
          app.noteBuild();
          app.build.reset(also ? w("resetRulesWith", { agent: who }) : w("resetRules"), also);
          renderBuild();
        }, { cls: "primary" }),
        button(doc, w("keep"), () => {
          resetAsked = false;
          renderBuild();
        }),
      );
      return;
    }
    const undo = button(doc, w("undo"), buildUndo, { title: hist.canUndo ? w("undoTitle", { what: hist.nextUndo()!.label }) : w("undoNone") });
    undo.disabled = !hist.canUndo || app.build.busy;
    const redo = button(doc, w("redo"), buildRedo, { title: hist.canRedo ? w("redoTitle", { what: hist.nextRedo()!.label }) : w("redoNone") });
    redo.disabled = !hist.canRedo || app.build.busy;
    // Surveying anew: the button, or its undo while the server keeps the plan before.
    let surveyButton: HTMLButtonElement | null = null;
    if (survey.undo) {
      surveyButton = button(doc, survey.undo.label, undoSurvey, { title: survey.undo.title });
      surveyButton.disabled = survey.undo.disabled;
    } else if (survey.survey) {
      surveyButton = button(doc, survey.survey.label, askSurvey, { title: survey.survey.title, ...(survey.survey.suggested ? { cls: "suggested" } : {}) });
      surveyButton.disabled = survey.survey.disabled;
    }
    buildBar.append(
      h(doc, "strong", { text: w("buildMode") }),
      h(doc, "span", {
        cls: survey.running ? "muted busy" : surveyNote && !app.build.swapping ? "survey-note" : "muted",
        text: survey.running ?? (app.build.swapping ? w("swapWith", { name: shortName(app.build.swapping) }) : (surveyNote?.text ?? w("buildHint"))),
        attrs: { "aria-live": "polite" },
      }),
      undo,
      redo,
      button(doc, w("resetRulesAsk"), askReset, { title: w("resetRulesHint") }),
      ...(surveyButton ? [surveyButton] : []),
      button(doc, w("done"), () => toggleBuild(false), { cls: "primary", title: w("doneHint") }),
    );
    if (originLine || shareFile !== null) buildBar.append(originRow(originLine, changed, shareFile));
  };
  /**
   * The row about the origin of the zoning, below the buttons of the bar: where the plan comes from, "Adopt the
   * repository's zoning…" (with its question first) and "Back to my zoning".
   */
  const originRow = (line: ReturnType<typeof zoningOriginLine>, changed: ReturnType<typeof repositoryChangedNote>, shareFile: string | null) => {
    const row = h(doc, "div", { cls: "zoning-origin" });
    // A row of its own in the wrapping bar.
    row.style.flexBasis = "100%";
    row.style.display = "flex";
    row.style.flexWrap = "wrap";
    row.style.gap = "6px";
    row.style.alignItems = "center";
    if (changed) {
      // The repository's zoning changed on disk: the question of the note at the top of the city, asked here.
      const apply = button(doc, changed.apply.label, () => {
        app.zoningOrigin.adopt();
        renderBuild();
      }, { cls: "primary", title: changed.title });
      apply.disabled = changed.apply.disabled;
      const later = button(doc, changed.later.label, () => {
        app.zoningOrigin.later();
        renderBuild();
      }, { title: changed.later.title });
      later.disabled = changed.later.disabled;
      row.append(h(doc, "span", { cls: "question", text: changed.text, title: changed.title }), apply, later);
      return row;
    }
    if (line) appendOrigin(row, line);
    if (shareFile !== null) {
      const words = shareWords("zoning", shareFile);
      const share = button(doc, words.button, () => {
        resetAsked = false;
        surveyAsked = false;
        adoptAsked = false;
        shareAsked = true;
        renderBuild();
      }, { title: words.title });
      share.disabled = app.teamShare.asking !== null;
      row.append(share);
      const said = app.teamShare.asking === "zoning" ? app.teamShare.busyText : (app.teamShare.note("zoning")?.text ?? null);
      if (said) row.append(h(doc, "span", { cls: "muted", text: said, attrs: { "aria-live": "polite" } }));
    }
    return row;
  };
  /** Where the zoning comes from, adopting, and the zonings set aside, each with its date. */
  const appendOrigin = (row: HTMLElement, line: NonNullable<ReturnType<typeof zoningOriginLine>>) => {
    row.append(h(doc, "span", { cls: line.busy ? "muted busy" : "muted", text: line.busy ?? line.text, title: line.title, attrs: { "aria-live": "polite" } }));
    if (line.adopt) {
      const adopt = button(doc, line.adopt.label, () => {
        resetAsked = false;
        surveyAsked = false;
        adoptAsked = true;
        renderBuild();
      }, { title: line.adopt.title });
      adopt.disabled = line.adopt.disabled;
      row.append(adopt);
    }
    if (line.back) {
      const at = line.back.at;
      const back = button(doc, line.back.label, () => {
        app.zoningOrigin.back(at);
        renderBuild();
      }, { title: line.back.title });
      back.disabled = line.back.disabled;
      row.append(back);
    }
    if (line.earlier.length > 0) {
      // The earlier ones on request: up to four more buttons would crowd the bar.
      const toggle = button(doc, line.earlierLabel, () => {
        earlierShown = !earlierShown;
        renderBuild();
      }, { attrs: { "aria-expanded": String(earlierShown) } });
      row.append(toggle);
      if (earlierShown) {
        for (const p of line.earlier) {
          const b = button(doc, p.label, () => {
            app.zoningOrigin.back(p.at);
            renderBuild();
          }, { title: p.title });
          b.disabled = p.disabled;
          row.append(b);
        }
      }
    }
  };
}
