/**
 * The selection card: title and fold, facts with their source, why a type is used, understood, changed together, domain
 * and layer fields, and the sections of notes, to-dos, proposals and the build mode.
 *
 * It is one part of `startWindow` (`../window.ts`), run once in the order of the page; what it shares with the other
 * parts goes through the context (`context.ts`).
 */

import { Flag, foldedTypes, memberShortOfId, mermaidFlowchart, neighbourhoodDiagram, NodeKind, wayDiagram, type FoldedType, type TypeDetails } from "@codecivitas/core";
import { formOf } from "../../render/building-shape.js";
import {
  accessWord,
  complexityText,
  memberKindMark,
  memberHeadline,
  memberLabel,
  memberRows,
  memberTestText,
} from "../../ui/code.js";
import { readableName } from "../../ui/generated-names.js";
import {
  generatedLines,
  markupLine,
  semanticsParts,
  signsView,
  statedNoneTitle,
  summaryOf,
  testReachText,
  whyUsedView,
  type WhyView,
} from "../type-facts.js";
import { domainCard } from "../domain-lens.js";
import { cityAuditLines, routesCard, securityCard, securitySightOf } from "../security-lens.js";
import { effectsCard } from "../effects-lens.js";
import { wiringCard } from "../wiring-lens.js";
import { healthCard } from "../health-lens.js";
import { checkCardLines, diagnosticsCardLines, reviewCardLines, usagesCardLine } from "../live.js";
import { liveCardElements, liveTools } from "../../ui/live-blocks.js";
import { coverageCardLine, coverageDot } from "../coverage-lens.js";
import { analysisCycleCard } from "../cycles-facts.js";
import { entrancesView, kindsLine, testClassesLine, testClassShortName, testsLoadText, testsMoreText, testsView } from "../card-facts.js";
import { togetherButton, togetherCard, togetherHostLine } from "../together.js";
import { understoodCard, understoodWords, type UnderstoodAction } from "../understood.js";
import { domainEditWords, domainEditor, draftPicks, draftsLine, refusedText } from "../domain-edit.js";
import {
  layerDraftsLine,
  layerEditor,
  layerEditWords,
  layerFromLine,
  layerSaidByName,
  layerPicks,
  layerPlanLines,
  layerSuggestions,
} from "../layer-edit.js";
import { CardFold, type CardFoldState } from "../../ui/card-fold.js";
import { cardYields } from "../../ui/cockpit.js";
import { breakAtDots, button, h } from "../../ui/dom.js";
import { KIND_NAMES, summarize, summaryLine } from "../../ui/places.js";
import { cardFiles } from "../../ui/type-files.js";
import { unusedCard } from "../unused.js";
import { cardReasons } from "../card-lens.js";
import { complexityCard, shownMetric } from "../complexity.js";
import { layersCard, shownLayerMetric } from "../layers.js";
import { impactCard, impactSelectionCard, impactTestsOfDetails } from "../impact.js";
import { architectureCard, architectureSelectionCard } from "../architecture.js";
import { hotspotsCard, shownHotspotMetric } from "../hotspots.js";
import { frontIndex, pathCard, pathSelectionCard, shownWays } from "../path.js";
import { changesCard, oldLotOf } from "../changes.js";
import { ringCardLine } from "../build-mode.js";
import { constructionCardLines, districtCardLine } from "../construction.js";
import { aliveInfo, FLOOR_VERDICT_WORDS, floorVerdicts } from "../unused-verdict.js";
import { formWord } from "../../i18n/core/townscape.js";
import { zoningCardLines } from "../../i18n/core/zoning.js";
import { modifierWord, sourceWord, typeKindWord, usedByText, w } from "../window-text.js";
import { ROW_KEY } from "../../ui/roving-list.js";
import { share, type WindowContext } from "./context.js";

/** How many folded data types the card of their building lists before the rest goes behind one line. */
const FOLDED_NAMES_SHOWN = 8;

export function setupCard(ctx: WindowContext): void {
  const {
    doc, renderer, lacks, app, cockpit, detailsOf, city, whereOf, go, say, metricKey, domainDrafts, previewDrafts,
    layerDrafts, previewLayerDrafts, setLens, askLabel, ask, cardMembers, code, openMember, openBuilding, labelOfId,
    swatch, card, notesKeyOf, goTo, openNote, closeNote, noteList, noteForm, todosKeyOf, openTodo, closeTodo, todoList,
    todoForm, ghosts, proposalsKeyOf, floorProposals, openProposal, closeProposal, proposalSection, proposalForm,
    buildKeyOf, buildSection,
  } = ctx;
  share(ctx, {
    get markUnderstood() { return markUnderstood; },
    get memberLabelOf() { return memberLabelOf; },
    get domainFocus() { return domainFocus; },
    set domainFocus(value) { domainFocus = value; },
    get renderCard() { return renderCard; },
    get copyDiagram() { return copyDiagram; },
  });

  /**
   * What "Copy as diagram" copies now, as Mermaid in a Markdown block: under the lens Path the way in front, else the
   * selection with its direct neighbours (the kinds of relation the scene follows), or the projects without a selection.
   */
  const diagramNow = (): { text: string; said: string } | null => {
    const c = city();
    if (!c || c.stage !== "full") return null;
    const sel = app.scene.select;
    const fenced = (text: string) => `\`\`\`mermaid\n${text}\`\`\`\n`;
    if (app.scene.lens === "path" && sel.length > 0) {
      const r = app.pathAnswer;
      const front = frontIndex(r, app.pathView);
      const way = front >= 0 ? shownWays(r)[front]!.way : null;
      if (way && way.stations.length >= 2) return { text: fenced(mermaidFlowchart(wayDiagram(c, way))), said: w("diagramCopiedWay", { count: way.stations.length }) };
    }
    const d = neighbourhoodDiagram(c, sel, { kinds: app.scene.focus?.kinds ?? null });
    if (!d) return null;
    return { text: fenced(mermaidFlowchart(d)), said: d.what === "projects" ? w("diagramCopiedProjects") : w("diagramCopiedNeighbourhood") };
  };
  /** Copies the diagram; the note comes only once the clipboard took it. */
  const copyDiagram = async () => {
    const d = diagramNow();
    if (!d) return say(w("diagramNone"));
    try {
      await navigator.clipboard.writeText(d.text);
      say(d.said);
    } catch {
      say(w("copyFailed"));
    }
  };
  const diagramButton = () =>
    button(doc, w("diagram"), () => void copyDiagram(), { cls: "diagram-copy", title: app.scene.lens === "path" ? w("diagramWayHint") : w("diagramHint") });


  /** The type whose chain "Why used" shows every step (a click on the fold); null: long chains fold their middle. */
  let whyExpanded: string | null = null;
  /** The line "Why used:": from the root to the type, every step a link but the type itself. */
  const whyLine = (why: WhyView, d: TypeDetails, showWay = false): HTMLElement => {
    const typeId = d.id;
    const line = h(doc, "div", { cls: "alive why", title: why.title }, h(doc, "span", { cls: "lead", text: `${why.lead} ` }));
    why.items.forEach((item, k) => {
      if (k > 0) line.append(h(doc, "span", { cls: "arrow", text: " → ", ...(item.via ? { title: item.via } : {}) }));
      if (item.kind === "step") {
        // A member step selects the building of its type, as every step does.
        const name = item.self ? h(doc, "span", { cls: "self", text: item.name, title: item.title }) : button(doc, item.name, () => goTo(item.type), { cls: "link", title: item.title });
        line.append(name);
        if (item.note) line.append(h(doc, "span", { cls: "muted", text: ` ${item.note}` }));
      } else if (item.kind === "end") {
        line.append(item.go ? button(doc, item.text, () => goTo(item.go!.id), { cls: "link", title: item.title }) : h(doc, "span", { cls: "muted end", text: item.text, title: item.title }));
      } else {
        line.append(button(doc, item.text, () => {
          whyExpanded = typeId;
          renderCard();
        }, { cls: "link", title: item.title }));
      }
    });
    // The lens Unused shows the way in the city with the lens Relations, as it did for the way along the relations.
    const types = [...new Set([...(d.whyUsed?.steps ?? []).map((s) => s.type), ...(d.whyUsed?.userType ? [d.whyUsed.userType.id] : [])])].filter((id) => app.indexOf(id) !== undefined);
    if (showWay && types.length >= 2) {
      const view = { select: types.reverse(), lens: "relations" as const, focus: { direction: "out" as const, depth: 1, rest: "dim" as const } };
      line.append(doc.createTextNode(" "), button(doc, w("showWay"), () => app.restoreView(view), { title: w("showWayHint") }));
    }
    return line;
  };
  /**
   * The facts of AICB up to 0.5.530.209 on the card of a building, each only where the model
   * carries it: semantics, why used (outside the lens Unused, which says it first), tests, signs, generated code, markup.
   */
  const appendFacts = (d: TypeDetails, why: WhyView | null, withWhy: boolean) => {
    const sem = semanticsParts(d);
    if (sem.length > 0) {
      // Stated values can be long sentences: at most three lines, the whole of it in the title.
      const line = h(doc, "div", { cls: "muted more semantics", title: sem.map((p) => p.text).join("\n") });
      sem.forEach((p, k) => {
        if (k > 0) line.append(doc.createTextNode(" · "));
        line.append(h(doc, "span", { text: p.text, title: `${p.text}\n${p.none ? statedNoneTitle() : w("source", { source: sourceWord(p.source!) })}` }));
      });
      card.append(line);
    }
    if (withWhy && why) {
      const line = whyLine(why, d);
      line.classList.add("more");
      card.append(line);
    }
    const tests = testReachText(d);
    if (tests) card.append(h(doc, "div", { cls: "muted more tests", text: tests.text, title: tests.title }));
    // Measured coverage from the coverage file, apart from the static reach above; the view
    // Coverage of the lens Health says it first already.
    if (!(app.scene.lens === "health" && app.healthView === "coverage")) {
      const v = app.indexOf(d.id);
      const measured = coverageCardLine(app.codeFacts.coverage, d.id, v !== undefined && ((city()?.flags[v] ?? 0) & Flag.Test) !== 0);
      measured?.forEach((text, k) => {
        const line = h(doc, "div", { cls: "muted more coverage", text });
        if (k === 0) bandDot(line, d.id);
        card.append(line);
      });
    }
    // The tests that reach it ("10 of 37 tests") and their classes; without the part an offer to load them.
    const testClassName = (id: string) => {
      const v = app.indexOf(id);
      return v === undefined ? testClassShortName(id) : app.labelOf(v);
    };
    const listed = testsView(d, testClassName);
    if (listed && listed.rows.length > 0) {
      const box = h(doc, "details", { cls: "tests-by more" }, h(doc, "summary", { text: listed.summary, title: listed.title }));
      for (const r of listed.rows) {
        const v = app.indexOf(r.testType);
        box.append(v === undefined ? h(doc, "div", { text: `${r.name} · ${r.reason}` }) : button(doc, `${r.name} · ${r.reason}`, () => go(v), { cls: "link", title: w("goTo", { name: r.name }) }));
      }
      if (listed.more > 0) box.append(h(doc, "div", { cls: "muted", text: testsMoreText(listed.more) }));
      card.append(box);
      const classes = testClassesLine(d.tests, testClassName);
      if (classes) card.append(h(doc, "div", { cls: "muted more tests test-classes", text: classes.text, title: classes.title }));
    } else if (listed) card.append(h(doc, "div", { cls: "muted more tests", text: listed.summary, title: listed.title }));
    else if (app.status.exportParts && !app.status.exportParts.testedBy && app.status.way === "provider") {
      const t = testsLoadText();
      const asked = app.codeFacts.partAsked("testedBy");
      card.append(h(doc, "div", { cls: "more tests" }, asked ? h(doc, "span", { cls: "muted busy", text: t.waiting }) : button(doc, t.label, () => app.codeFacts.setPart("testedBy", true), { cls: "link", title: t.title })));
    }
    // The kinds of its methods by name and its entrances from outside.
    const kinds = kindsLine(d);
    if (kinds) card.append(h(doc, "div", { cls: "muted more kinds", text: kinds.text, title: kinds.title }));
    const entrances = entrancesView(d);
    if (entrances) {
      const box = h(doc, "details", { cls: "entrances more" }, h(doc, "summary", { text: entrances.summary, title: entrances.title }));
      for (const r of entrances.rows) box.append(r.floor.file !== null ? button(doc, r.text, () => openMember(d.id, r.floor), { cls: `link entrance a-${r.access}`, title: r.text }) : h(doc, "div", { cls: `entrance a-${r.access}`, text: r.text }));
      if (app.scene.lens === "security") box.open = true;
      card.append(box);
    }
    const signs = signsView(d);
    if (signs) {
      const box = h(doc, "details", { cls: `signs more s-${signs.level}` }, h(doc, "summary", { text: signs.summary, title: signs.title }));
      const floors = memberRows(d);
      for (const r of signs.rows) {
        const floor = r.member ? floors.find((f) => f.id === r.member) : undefined;
        box.append(
          floor && floor.file !== null
            ? button(doc, r.text, () => openMember(d.id, floor), { cls: `link sign s-${r.level}`, title: r.text })
            : h(doc, "div", { cls: `sign s-${r.level}`, text: r.text }),
        );
      }
      card.append(box);
    }
    for (const g of generatedLines(d)) card.append(h(doc, "div", { cls: "muted more generated", text: g.text, ...(g.title ? { title: g.title } : {}) }));
    const markup = markupLine(d);
    if (markup) card.append(h(doc, "div", { cls: "muted more markup", text: markup.text, title: markup.title }));
  };

  /** "What do I know already?": the mark of the selected type. Only the user sets it (`understood.ts`). */
  const markUnderstood = (id: string, action: UnderstoodAction) => {
    // The message that it is done follows the answer of the server, never the click.
    if (!app.changeUnderstood(id, action)) say(understoodWords().offline);
  };
  const understoodSection = (id: string, d: TypeDetails | null): HTMLElement | null => {
    const data = app.understood;
    if (!data) return null;
    const view = understoodCard(data, id, {
      changedFiles: app.status.freshness?.changedFiles ?? 0,
      moved: app.understoodMoved(id),
      fingerprint: d ? d.fingerprint !== undefined : undefined,
    });
    const box = h(doc, "div", { cls: `understood s-${view.state}`, attrs: { role: "group", "aria-label": understoodWords().switchLabel, tabindex: "-1", "data-type": id } });
    if (view.text) box.append(h(doc, "div", { cls: "understood-text", text: view.text }));
    for (const n of view.notes) box.append(h(doc, "div", { cls: "muted understood-note", text: n }));
    const row = h(doc, "div", { cls: "understood-buttons" });
    for (const b of view.buttons) {
      row.append(button(doc, b.label, () => markUnderstood(id, b.action), { title: b.title, cls: b.action === "mark" ? "" : "link", attrs: { "data-understood": b.action } }));
    }
    box.append(row);
    return box;
  };

  /** The building whose list of "changed together" the user opened: it stays open while the card is written anew. */
  let togetherOpen: string | null = null;
  /** Types often committed with this one without a code relation (`together.ts`): a hint from the Git history. */
  const appendTogether = (node: number, id: string) => {
    const { churn, carried } = app.togetherHistory;
    const name = (v: number) => app.labelOf(v);
    const view = togetherCard(city(), churn, carried, node, name);
    if (!view) {
      const host = togetherHostLine(city(), churn, carried, node, name);
      if (host) card.append(h(doc, "div", { cls: "muted more together-host" }, button(doc, host.text, () => go(host.node), { cls: "link", title: w("goTo", { name: name(host.node) }) })));
      return;
    }
    const box = h(doc, "details", { cls: "together more" }, h(doc, "summary", { text: view.summary, title: view.title }));
    const toggle = togetherButton(app.togetherShown);
    box.append(button(doc, toggle.label, () => app.setTogether(!app.togetherShown), { cls: "together-show", title: toggle.title, attrs: { "aria-pressed": String(app.togetherShown) } }));
    for (const r of view.rows) {
      box.append(button(doc, r.text, () => go(r.node), { cls: "link together-row", title: r.title }), h(doc, "div", { cls: "muted together-detail", text: r.detail }));
    }
    if (view.more) box.append(h(doc, "div", { cls: "muted", text: view.more }));
    if (view.period) box.append(h(doc, "div", { cls: "muted together-period", text: view.period, title: view.title }));
    box.open = app.togetherShown || togetherOpen === id;
    box.addEventListener("toggle", () => {
      if (box.isConnected) togetherOpen = box.open ? id : null;
    });
    card.append(box);
  };

  /** "OrdersController.Get" from a member ID ("m:Shop.Web|Shop.Web.OrdersController.Get(int)"). */
  const memberLabelOf = (id: string): string => {
    const path = memberShortOfId(id);
    if (path !== null) return readableName(path);
    const key = id.slice(id.lastIndexOf("|") + 1);
    const head = key.includes("(") ? key.slice(0, key.indexOf("(")) : key;
    return readableName(head.split(".").slice(-2).join("."));
  };
  /** A dot in the colour of a building's measured coverage band, before a card line; nothing when not measured. */
  const bandDot = (line: HTMLElement, id: string): void => {
    const color = coverageDot(app.codeFacts.coverage, id);
    if (color === null) return;
    const dot = h(doc, "span", { cls: "trail-dot", attrs: { "aria-hidden": "true" } });
    dot.style.background = color;
    dot.style.borderColor = color;
    line.prepend(dot);
  };
  /** What the lenses of the lens data say first on the card; null for any other lens. */
  const factCard = (i: number): string[] | null => {
    const lens = app.scene.lens;
    if (lens === "domain") return domainCard(app.factInput, i, app.domainPreview);
    if (lens === "security") return securitySightOf(app.scene.metric) === "routes" ? routesCard(app.factInput, i) : securityCard(app.factInput, i);
    if (lens === "health") return healthCard(app.factInput, i, app.healthView, detailsOf(app.idOf(i)));
    // AICB 0.5.530.215: with the chain of a token and the lifecycle by name from the details.
    if (lens === "effects") return effectsCard(app.factInput, i, detailsOf(app.idOf(i)), (id) => app.label(id));
    if (lens === "wiring") return wiringCard(app.factInput, i, app.scene.metric, detailsOf(app.idOf(i)), (id) => app.label(id));
    return null;
  };
  /** The field "Domain" of a district or city in the build plan, with the drafts, the preview and the save. */
  let domainFocus: string | null = null;
  const domainSection = (i: number): HTMLElement | null => {
    const c = city();
    if (!c || lacks("analyse")) return null;
    const field = domainEditor(app.factInput, i, domainDrafts, app.codeFacts.domainPreview?.blocked === true);
    if (!field) return null;
    const words = domainEditWords();
    const id = app.idOf(i);
    const box = h(doc, "div", { cls: "build domain-edit" }, h(doc, "h3", { text: words.title }));
    const listId = "domain-values";
    const input = h(doc, "input", { cls: "domain-field", attrs: { type: "text", maxlength: "60", list: listId, "aria-label": field.label, placeholder: field.placeholder, spellcheck: "false" } }) as HTMLInputElement;
    input.value = field.value;
    input.disabled = field.disabled;
    input.oninput = () => {
      domainDrafts.set(id, input.value);
      domainFocus = id;
      previewDrafts();
    };
    input.onkeydown = (e) => e.stopPropagation();
    const values = h(doc, "datalist", { attrs: { id: listId } });
    for (const v of field.suggestions) values.append(h(doc, "option", { attrs: { value: v } }));
    box.append(h(doc, "label", { cls: "muted", text: field.label }), input, values, h(doc, "div", { cls: "muted", text: field.hint }));
    if (domainDrafts.size > 0) {
      const preview = app.codeFacts.domainPreview;
      box.append(h(doc, "div", { cls: "note", text: draftsLine(domainDrafts.size, preview) }));
      const refused = preview ? refusedText(preview, (node) => { const v = app.indexOf(node); return v === undefined ? node : app.labelOf(v); }) : null;
      if (refused) box.append(h(doc, "div", { cls: "note warn", text: refused }));
      const agentWay = app.status.way === "agent";
      const save = button(doc, app.codeFacts.writing ? words.saving : agentWay ? words.saveAgent : words.save, () => {
        if (app.codeFacts.write(draftPicks(domainDrafts))) renderCard();
      }, { cls: "primary", title: agentWay ? words.saveAgentTitle : words.saveTitle });
      save.disabled = app.codeFacts.writing || field.disabled;
      const actions = h(doc, "div", { cls: "opts" }, save, button(doc, words.discard, () => {
        domainDrafts.clear();
        app.setDomainPreview(false);
        renderCard();
      }));
      if (app.scene.lens !== "domain") actions.append(button(doc, words.showLens, () => setLens("domain")));
      box.append(actions);
    }
    const written = app.codeFacts.domainWritten;
    if (written?.call) box.append(h(doc, "div", { cls: "muted", text: words.agent }), h(doc, "code", { cls: "call", text: written.call }), h(doc, "div", { cls: "muted", text: words.agentAfter }));
    if (domainFocus === id) queueMicrotask(() => {
      if (!input.disabled && doc.activeElement !== input) {
        input.focus();
        input.setSelectionRange(input.value.length, input.value.length);
      }
    });
    return box;
  };

  /** The field "Layer" of a district or city: in the build plan and in the lens Layers, with drafts, preview and save. */
  let layerFocus: string | null = null;
  const layerSection = (i: number): HTMLElement | null => {
    const c = city();
    if (!c || lacks("analyse")) return null;
    const field = layerEditor(c, i, layerDrafts, layerSuggestions(c));
    if (!field) return null;
    const words = layerEditWords();
    const id = app.idOf(i);
    const box = h(doc, "div", { cls: "build domain-edit layer-edit" }, h(doc, "h3", { text: words.title }));
    const listId = "layer-values";
    const input = h(doc, "input", { cls: "domain-field", attrs: { type: "text", maxlength: "60", list: listId, "aria-label": field.label, placeholder: field.placeholder, spellcheck: "false" } }) as HTMLInputElement;
    input.value = field.value;
    input.disabled = field.disabled;
    input.oninput = () => {
      layerDrafts.set(id, input.value);
      layerFocus = id;
      previewLayerDrafts();
    };
    input.onkeydown = (e) => e.stopPropagation();
    const values = h(doc, "datalist", { attrs: { id: listId } });
    for (const v of field.suggestions) values.append(h(doc, "option", { attrs: { value: v } }));
    box.append(h(doc, "label", { cls: "muted", text: field.label }), input, values, h(doc, "div", { cls: "muted", text: field.hint }));
    if (layerDrafts.size > 0) {
      const preview = app.codeFacts.layerPreview;
      box.append(h(doc, "div", { cls: "note", text: layerDraftsLine(layerDrafts, app.codeFacts.layersPreviewing) }));
      const nameOf = (node: string) => labelOfId(node) ?? node;
      // The head of the preview (warnings first, the file, the counts) stands above the buttons, the rules below: in a
      // short card the save stays in view.
      const lines = preview ? layerPlanLines(preview, nameOf) : [];
      const headEnd = lines.findIndex((line) => line.kind === "head") + 1;
      const planOf = (part: typeof lines) => {
        const plan = h(doc, "div", { cls: "layer-plan" });
        for (const line of part) plan.append(h(doc, line.kind === "rule" ? "code" : "div", { cls: line.kind === "rule" ? "call rule" : line.kind === "warn" ? "note warn" : line.kind === "head" ? "note" : "muted", text: line.text }));
        return plan;
      };
      const above = headEnd > 0 ? lines.slice(0, headEnd) : lines;
      if (above.length > 0) box.append(planOf(above));
      const agentWay = app.status.way === "agent";
      const save = button(doc, app.codeFacts.layersWriting ? words.saving : agentWay ? words.saveAgent : words.save, () => {
        if (app.codeFacts.writeLayers(layerPicks(layerDrafts))) renderCard();
      }, { cls: "primary", title: agentWay ? words.saveAgentTitle : words.saveTitle });
      save.disabled = app.codeFacts.layersWriting || field.disabled || preview?.blocked !== undefined || preview?.needsProjectRules === true;
      const actions = h(doc, "div", { cls: "opts" }, save, button(doc, words.discard, () => {
        layerDrafts.clear();
        app.codeFacts.previewLayers([]);
        renderCard();
      }));
      if (app.scene.lens !== "layers") actions.append(button(doc, words.showLens, () => setLens("layers")));
      box.append(actions);
      if (headEnd > 0 && headEnd < lines.length) box.append(planOf(lines.slice(headEnd)));
    }
    const written = app.codeFacts.layersWritten;
    if (written?.call) box.append(h(doc, "div", { cls: "muted", text: words.agent }), h(doc, "code", { cls: "call", text: written.call }), h(doc, "div", { cls: "muted", text: words.agentAfter }));
    if (layerFocus === id) queueMicrotask(() => {
      if (!input.disabled && doc.activeElement !== input) {
        input.focus();
        input.setSelectionRange(input.value.length, input.value.length);
      }
    });
    return box;
  };

  /**
   * The card folds to its title and its buttons while the code lies below a low city (`ui/card-fold.ts`): the title is
   * then a button that unfolds it, for the selection shown.
   */
  const cardFold = new CardFold();
  const cardFoldRoom = () => (ctx.zonesNow ? { layout: ctx.zonesNow.layout, codeBelow: ctx.zonesNow.codeBelow, cityHeight: ctx.zonesNow.city.height } : null);
  const cardFoldState = (): CardFoldState => cardFold.state(cardFoldRoom(), app.scene.select.join(","));
  const syncCardFold = () => {
    const state = cardFoldState();
    card.classList.toggle("folded", state === "folded");
    const fold = card.querySelector<HTMLButtonElement>(":scope > h2 > .card-fold");
    if (!fold) return;
    fold.setAttribute("aria-expanded", String(state !== "folded"));
    fold.title = state === "folded" ? w("cardUnfold") : w("cardFold");
  };
  /** The title of the card; where it folds, a button around the same words. */
  const cardTitle = (content: Node[]): HTMLElement => {
    if (cardFoldState() === "full") return h(doc, "h2", {}, ...content);
    const fold = button(doc, "", () => {
      cardFold.toggle(cardFoldRoom(), app.scene.select.join(","));
      syncCardFold();
    }, { cls: "card-fold", attrs: { "aria-controls": "card" } });
    fold.append(h(doc, "span", { cls: "words" }, ...content), h(doc, "span", { cls: "chev", attrs: { "aria-hidden": "true" } }));
    return h(doc, "h2", {}, fold);
  };
  const renderCard = () => {
    buildCard();
    syncCardFold();
  };
  const buildCard = () => {
    const c = city();
    const sel = app.scene.select;
    // The city shows the proposal the card shows: both follow the selection, the floor being read and the pick.
    ghosts.sync();
    // A narrow window has one sheet: panel and selection take turns; a medium one too, when both would leave only a
    // strip of the city.
    const sheetTaken = ctx.zonesNow ? cardYields(ctx.zonesNow, cockpit.pinned) : ctx.layout === "narrow" && cockpit.panel !== null;
    const key = `${c?.nodeCount}|${sel.join(",")}|${ctx.detailsVersion}|${app.scene.lens}|${c?.stage}|${code.showing?.type ?? ""}|${sheetTaken}|${app.agent}|${notesKeyOf(sel[0])}|${todosKeyOf(sel[0])}|${proposalsKeyOf(sel[0])}|${app.scene.lens === "unused" ? [...app.keptElsewhere.keys()].join(",") : ""}|${app.scene.lens === "changes" ? app.changesVersion : ""}|${metricKey()}|${buildKeyOf(sel[0])}|${floorProposals.key()}|${app.constructionVersion}:${ctx.constructionTick}|${whyExpanded ?? ""}|${app.codeFacts.version}|${domainDrafts.size}|${app.codeFacts.writing}|${layerDrafts.size}:${app.codeFacts.layersWriting}:${app.codeFacts.layersPreviewing}|${app.status.exportParts?.testedBy ?? ""}|${app.codeFacts.partAsked("testedBy")}|${app.trailVersion}:${ctx.trailTick}|${app.live.version}|${app.churnVersion}:${app.togetherShown}|${app.understoodVersion}:${app.status.freshness?.changedFiles ?? 0}|${cardFoldState() !== "full"}`;
    if (key === ctx.cardKey) return;
    ctx.cardKey = key;
    // A rebuild while the reason is being typed keeps the caret in the field.
    if (doc.activeElement instanceof HTMLTextAreaElement && card.contains(doc.activeElement)) ctx.noteFocus = true;
    if (doc.activeElement instanceof HTMLInputElement && doc.activeElement.classList.contains("todo-text") && card.contains(doc.activeElement)) ctx.todoFocus = true;
    if (ctx.noteDraft && ctx.noteDraft.target !== sel[0]) ctx.noteDraft = null;
    if (ctx.todoDraft && ctx.todoDraft.target !== sel[0]) ctx.todoDraft = null;
    if (ctx.proposalDraft && ctx.proposalDraft.target !== sel[0]) ctx.proposalDraft = null;
    if (doc.activeElement instanceof HTMLInputElement && doc.activeElement.closest(".proposalform") && card.contains(doc.activeElement)) ctx.proposalFocus = true;
    floorProposals.keepFocus();
    // A mark set by keyboard keeps the focus at the mark, but on no button (a second Enter must not take it back), and
    // only while the card shows the same type: the agent or a tour may have selected another one meanwhile.
    const focused = doc.activeElement instanceof HTMLElement ? doc.activeElement.closest<HTMLElement>("#card .understood")?.dataset.type : undefined;
    if (focused !== undefined && focused === sel[0]) queueMicrotask(() => card.querySelector<HTMLElement>(".understood")?.focus());
    card.textContent = "";
    cardMembers.clear();
    card.hidden = !c || sel.length === 0 || sheetTaken;
    if (card.hidden || !c) return;
    const actions = h(doc, "div", { cls: "actions card-actions" });
    const relationsAction = () => {
      if (app.scene.lens !== "relations") actions.append(button(doc, w("relations"), () => setLens("relations"), { title: w("relationsHint") }));
    };
    if (sel.length > 1) {
      card.append(cardTitle([doc.createTextNode(w("bookmarkSeveral", { count: sel.length }))]));
      // What the lens says about the whole selection: the impact of all together, the cycle they form.
      const nodes = sel.map((id) => app.indexOf(id)).filter((v): v is number => v !== undefined);
      const together =
        nodes.length === 0
          ? null
          : app.scene.lens === "impact"
            ? impactSelectionCard(c, app.impact)
            : app.scene.lens === "architecture"
              ? architectureSelectionCard(c, app.architecture, nodes)
              : app.scene.lens === "path"
                ? pathSelectionCard(c, app.pathAnswer)
                : null;
      together?.forEach((text, k) => card.append(h(doc, "div", { cls: k === 0 ? "reason" : "reason detail", text })));
      const list = h(doc, "ul");
      for (const id of sel) {
        const i = app.indexOf(id);
        list.append(h(doc, "li", {}, i === undefined ? h(doc, "span", { text: id }) : button(doc, app.labelOf(i), () => go(i), { cls: "link", title: whereOf(i) })));
      }
      card.append(list, actions);
      relationsAction();
      actions.append(diagramButton());
      actions.append(button(doc, w("list"), ctx.toggleList, { title: w("listKey") }));
      if (!lacks("agent")) actions.append(button(doc, askLabel(), (e) => void ask(e.currentTarget as HTMLElement), { title: w("askSelectionHint") }));
      return;
    }
    const i = app.indexOf(sel[0]!);
    if (i === undefined) return;
    const kind = c.kind[i] as NodeKind;
    const d = detailsOf(sel[0]);
    card.append(cardTitle(breakAtDots(doc, d ? d.qualifiedName : app.labelOf(i))));
    // A folded type (`CityPackage.folded`) is selected by its own ID and lies in the building of its file.
    const foldedSelected = kind === NodeKind.Building && app.idOf(i) !== sel[0];
    const place = foldedSelected ? [whereOf(i), app.labelOf(i)].filter((t) => t).join(" › ") : whereOf(i);
    card.append(h(doc, "div", { cls: "muted where", text: [d ? [d.nativeKind ?? typeKindWord(d.kind), accessWord(d.access), ...d.modifiers.map(modifierWord)].join(" · ") : KIND_NAMES[kind], place].filter((t) => t).join(w("inPlace")) }));
    // The purpose in one sentence, as its author wrote it; nothing when there is none.
    const purpose = summaryOf(d);
    if (purpose) card.append(h(doc, "div", { cls: "summary more", text: purpose, title: purpose }));
    // The data types folded into the building, each a button: it selects the type and opens its code at its line.
    const foldedHere = kind === NodeKind.Building && !foldedSelected ? foldedTypes(c).filter((f) => f.host === i) : [];
    if (foldedHere.length > 0) {
      const host = i;
      const open = (f: FoldedType) => button(doc, f.name, () => {
        app.setSelection([f.id]);
        openBuilding(host, f.id);
      }, { cls: "link folded-type", title: w("foldedOpen", { name: f.name, what: typeKindWord(f.what) }) });
      const box = h(doc, "div", { cls: "folded-types" }, h(doc, "div", { cls: "muted", text: w("foldedHere") }));
      for (const f of foldedHere.slice(0, FOLDED_NAMES_SHOWN)) box.append(open(f));
      if (foldedHere.length > FOLDED_NAMES_SHOWN) {
        const rest = h(doc, "details", { cls: "folded-types" }, h(doc, "summary", { text: w("foldedMore", { count: foldedHere.length - FOLDED_NAMES_SHOWN }) }));
        for (const f of foldedHere.slice(FOLDED_NAMES_SHOWN)) rest.append(open(f));
        box.append(rest);
      }
      card.append(box);
    }
    const understood = kind === NodeKind.Building ? understoodSection(sel[0]!, d) : null;
    if (understood) card.append(understood);
    // The build mode comes first: it is what the user came for while it is on.
    const build = app.build.on ? buildSection(i, kind) : null;
    if (build) card.append(build);
    // The lens decides what the card says first: in Unused the verdict (or the fact), then why. Asked once
    // for a building and for a place alike (`card-lens.ts`): a district or city in Complexity says how many of its
    // types are high or above.
    const reasons = cardReasons(app.scene.lens, {
      unused: () => unusedCard(c, i, app.keptElsewhere),
      complexity: () => complexityCard(c, i, shownMetric(c, app.scene.metric)),
      hotspots: () => hotspotsCard(c, app.hotspotHistory, i, shownHotspotMetric(c, app.scene.metric)),
      layers: () => layersCard(c, i, shownLayerMetric(app.scene.metric)),
      // The test classes the provider maps to the selected type and its members: known only with its details.
      impact: () => impactCard(c, app.impact, i, impactTestsOfDetails(c, app.impact, d, sel[0]!)),
      architecture: () => architectureCard(c, app.architecture, i),
      path: () => pathCard(c, app.pathAnswer, i, app.pathView),
      facts: () => factCard(i),
    });
    reasons?.forEach((text, k) => card.append(h(doc, "div", { cls: k === 0 ? "reason" : "reason detail", text })));
    // The view Coverage says the building's share first: its band's colour stands beside it.
    if (reasons && reasons.length > 0 && kind === NodeKind.Building && app.scene.lens === "health" && app.healthView === "coverage") {
      const first = card.querySelectorAll<HTMLElement>(":scope > .reason:not(.detail)");
      const line = first[first.length - 1];
      if (line) bandDot(line, sel[0]!);
    }
    // The provider's runtime calls on this building, whatever the lens; the view Compiler says the
    // diagnostics after a save itself (`healthCard`).
    if (kind === NodeKind.Building) {
      const id = sel[0]!;
      const usages = usagesCardLine(app.live.info, id);
      card.append(
        ...liveCardElements(doc, [
          ...(app.scene.lens === "health" && app.healthView === "compiler" ? [] : diagnosticsCardLines(app.live.info, id)),
          ...checkCardLines(app.live.info, id),
          ...reviewCardLines(app.live.info, id),
          ...(usages ? [usages] : []),
        ]),
      );
    }
    // The cycle as the analysis states it, with its closed path.
    if (app.scene.lens === "architecture") analysisCycleCard(c, app.codeFacts.facts, i, (id) => app.indexOf(id))?.forEach((text) => card.append(h(doc, "div", { cls: "reason detail", text })));
    // In Changes what changed since the last analysis; an estimate (a weak match) says so in its own style.
    const changed = app.scene.lens === "changes" ? changesCard(c, i, app.changes, app.changesFilter.visit === true) : null;
    changed?.forEach((line, k) => card.append(h(doc, "div", { cls: `${k === 0 ? "reason" : "reason detail"}${line.estimate ? " estimate" : ""}`, text: line.text, ...(line.estimate ? { title: w("weakEstimate") } : {}) })));
    const oldLot = app.scene.lens === "changes" ? oldLotOf(c, i, app.changes) : null;
    if (oldLot) {
      card.append(
        h(doc, "div", { cls: "reason detail" }, button(doc, w("oldLot"), () => {
          renderer.lookAtGround(oldLot.x, oldLot.z);
          ctx.noteCamera();
        }, { cls: "link", title: w("oldLotHint") })),
      );
    }
    // Under construction since the last commit: what changed where, and how long ago. Whatever the lens.
    const site = constructionCardLines(app.construction, sel[0]!, d ? d.files.map((f) => f.path) : null, Date.now());
    site?.forEach((line, k) => card.append(k === 0 ? h(doc, "div", { cls: "construction" }, swatch("scaffold"), doc.createTextNode(line.text)) : h(doc, "div", { cls: "construction detail", text: line.text })));
    // The agent's trail: who read this building, how often and when; whatever the lens.
    const trail = kind === NodeKind.Building ? app.trailCard(sel[0]!) : null;
    if (trail) {
      const dot = h(doc, "span", { cls: "trail-dot", attrs: { "aria-hidden": "true" } });
      dot.style.background = trail.color;
      dot.style.borderColor = trail.color;
      card.append(h(doc, "div", { cls: "trail-card" }, dot, doc.createTextNode(trail.text)));
      for (const line of [trail.members, trail.earlier]) if (line) card.append(h(doc, "div", { cls: "trail-card detail", text: line }));
    }
    // "Why is it alive?": the way from the nearest root; a click shows it with the lens Relations.
    const why = whyUsedView(d, whyExpanded === d?.id);
    // The verdict of the lens Unused says a root itself already; the chain only says how the others are reached.
    const selfRoot = d?.whyUsed?.end === "root" && d.whyUsed.steps.length === 1;
    if (app.scene.lens === "unused" && why && d && !selfRoot) card.append(whyLine(why, d, true));
    const alive = app.scene.lens === "unused" && !why ? aliveInfo(d) : null;
    if (alive) {
      const way = h(doc, "div", { cls: "alive", text: `${alive.lead} ` });
      alive.steps.forEach((s, k) => {
        if (k > 0) way.append(doc.createTextNode(s.inherits ? " ⇢ " : " → "));
        const title = k === 0 ? w("aliveRoot") : s.inherits ? w("aliveInherits") : w("aliveRefers");
        way.append(k === alive.steps.length - 1 ? h(doc, "span", { text: s.name, title }) : button(doc, s.name, () => goTo(s.id), { cls: "link", title }));
      });
      way.append(doc.createTextNode(" "), button(doc, w("showWay"), () => app.restoreView(alive.view), { title: w("showWayHint") }));
      card.append(way);
    }
    if (kind === NodeKind.Building) {
      if (!d) card.append(h(doc, "div", { cls: "note", text: w("loadingDetails") }));
      else {
        const metrics = [w("lines", { count: d.metrics.loc }), w("members", { count: d.metrics.members })];
        if (d.metrics.complexity !== undefined) metrics.push(w("complexityValue", { value: d.metrics.complexity }));
        // With a fleeting panel open in a medium window only title, place and actions stay (`.more` is hidden).
        // Where the figures come from is in the title: the same model for every card, so no line of its own.
        const figures = app.status.revision ? w("figuresFromRevision", { revision: app.status.revision }) : w("figuresFromModel");
        card.append(h(doc, "div", { cls: "facts more", title: figures }, h(doc, "div", { text: metrics.join(" · ") }), h(doc, "div", usedByText(d.counts))));
        // Source of the figures: derived values are marked as such.
        if (d.role) card.append(h(doc, "div", { cls: "muted more", text: w("role", { value: d.role.value }), title: w("source", { source: sourceWord(d.role.source) }) }, h(doc, "span", { cls: "note", text: ` (${sourceWord(d.role.source)})` })));
        const byName = d.layer ? layerSaidByName(d.layerFrom) : null;
        if (d.layer) {
          const source = byName?.source ?? sourceWord(d.layer.source);
          card.append(h(doc, "div", { cls: "muted more", text: w("layer", { value: d.layer.value }), title: w("source", { source }) }, h(doc, "span", { cls: "note", text: ` (${source})` })));
        }
        const fromRule = byName?.line ?? layerFromLine(d.layerFrom);
        if (fromRule) card.append(h(doc, "div", { cls: "muted more layer-from", text: fromRule }));
        appendFacts(d, why, app.scene.lens !== "unused");
        appendTogether(i, d.id);
        // Zoning: who chose the form and the place; a suggestion of the agent is drawn as its word.
        if (d.zoning) {
          const box = h(doc, "div", { cls: "notes more zoning" });
          for (const z of zoningCardLines(d.zoning, formWord(formOf(c, i)), app.agent)) {
            box.append(h(doc, "div", { cls: z.agent ? "noteline order" : "noteline", text: z.text, title: z.agent ? w("agentSuggestion") : w("yourChoice") }));
          }
          card.append(box);
        }
        // A partial type in many files: the main file, the others folded by their names.
        const files = cardFiles(d.files, d.qualifiedName);
        for (const f of files.shown) card.append(h(doc, "div", { cls: "muted path more", text: f.text }));
        if (files.folded.length > 0) {
          const list = h(doc, "details", { cls: "files more" }, h(doc, "summary", { text: w("moreFiles", { count: files.folded.length }) }));
          for (const f of files.folded) list.append(h(doc, "div", { cls: "muted path", text: f.text, title: f.title }));
          card.append(list);
        }
        const notes = noteList(d);
        if (notes) card.append(notes);
      }
      const todos = todoList(sel[0]!);
      if (todos) card.append(todos);
      const proposals = proposalSection(sel[0]!);
      if (proposals) card.append(proposals);
      card.append(actions);
      actions.append(button(doc, w("code"), () => openBuilding(i), { title: w("codeHint") }));
      // "Explain" and "Callers": of the floor being read where the code of this type is open.
      const reading = code.showing?.type === sel[0] ? ctx.readingMember : null;
      const readingName = reading ? memberRows(d).find((f) => f.id === reading)?.name : undefined;
      for (const t of liveTools(app.live, readingName ? reading! : sel[0]!, readingName ? `${app.labelOf(i)}.${readingName}` : app.labelOf(i))) actions.append(button(doc, t.label, t.run, { title: t.title }));
      relationsAction();
      actions.append(diagramButton());
      if (!lacks("agent")) actions.append(button(doc, askLabel(), (e) => void ask(e.currentTarget as HTMLElement), { title: w("askTypeHint") }));
      // A code note needs a file to stand in (none in generated code).
      const keeps = !lacks("save");
      if (keeps && d && d.files.length > 0 && !d.files[0]!.path.endsWith(".g.cs")) {
        const unused = app.scene.lens === "unused";
        actions.append(button(doc, unused ? w("keepAction") : w("noteAction"), () => (ctx.noteDraft?.target === d.id ? closeNote() : openNote(d.id, "keep")), {
          title: unused ? w("keepActionHint") : w("noteActionHint"),
          attrs: { "aria-expanded": String(ctx.noteDraft?.target === d.id) },
        }));
      }
      const target = sel[0]!;
      const drafting = ctx.todoDraft?.target === target && ctx.todoDraft.id === undefined;
      if (keeps) actions.append(button(doc, w("todoAction"), () => (drafting ? closeTodo() : openTodo(target)), {
        title: w("todoActionHint"),
        attrs: { "aria-expanded": String(drafting) },
      }));
      // Proposals: a planned change as data; the server previews it, the user orders it.
      const simple = app.labelOf(i);
      for (const [op, word, title] of [
        ["remove", w("pRemove"), w("pRemoveHint")],
        ["rename", w("pRename"), w("pRenameHint")],
        ["move", w("pMove"), w("pMoveHint")],
      ] as const) {
        if (!keeps) break;
        const drafting = ctx.proposalDraft?.target === target && ctx.proposalDraft.op === op;
        actions.append(button(doc, word, () => (drafting ? closeProposal() : openProposal(target, op, simple)), { title, attrs: { "aria-expanded": String(drafting) } }));
      }
      if (d && ctx.noteDraft?.target === d.id) card.append(noteForm(d));
      if (ctx.todoDraft?.target === target) card.append(todoForm(target));
      if (ctx.proposalDraft?.target === target) card.append(proposalForm(i, simple));
      const floor = keeps ? floorProposals.section() : null;
      if (floor) card.append(floor);
      // With the code of this type open the list is left out: the code panel lists the same members right next to
      // the card, and the card would cover the opened building, whose floors are the members a third time.
      if (d && d.members.length > 0 && code.showing?.type !== d.id) {
        // The floors of the building: members in source order; a click opens the code there.
        const rows = memberRows(d);
        const typeId = d.id;
        const simple = app.labelOf(i);
        // Lens Unused: the members the analysis of use marks.
        const marks = app.scene.lens === "unused" ? floorVerdicts(c, i, rows, app.keptElsewhere) : null;
        card.append(h(doc, "h3", { cls: "more", text: w("membersTitle", { count: rows.length }) }));
        const list = h(doc, "div", { cls: "members more", attrs: { role: "list" } });
        let file: number | null | undefined;
        for (const m of rows) {
          if (d.files.length > 1 && m.file !== file) {
            file = m.file;
            const path = m.file === null ? w("placeUnknown") : (d.files[m.file]?.path.split(/[\\/]/).pop() ?? w("fileN", { n: m.file + 1 }));
            list.append(h(doc, "div", { cls: "file muted", text: path }));
          }
          const mark = marks?.get(m.id);
          const extra = [complexityText(m, false), memberTestText(m.facts?.testReach)].filter((t): t is string => t !== null);
          const b = button(doc, memberLabel(m.name, m.kind, simple), () => openMember(typeId, m), {
            cls: `member${m.id === ctx.readingMember ? " current" : ""}${mark ? ` v-${mark}` : ""}${m.facts?.summary ? " has-summary" : ""}${m.facts?.signs?.obsolete ? " obsolete" : ""}`,
            title: `${memberHeadline(m)}\n${[w("lines", { count: m.loc }), ...(m.file === null ? [] : [w("lineN", { n: m.start })]), ...(m.facts ? extra : []), ...(mark ? [FLOOR_VERDICT_WORDS[mark]] : [])].join(" · ")}`,
            attrs: { role: "listitem", [ROW_KEY]: m.id },
          });
          b.prepend(h(doc, "span", memberKindMark(m)));
          b.append(h(doc, "span", { cls: "loc", text: String(m.loc) }));
          if (m.facts?.summary) b.append(h(doc, "span", { cls: "summary", text: m.facts.summary }));
          if (m.file === null) b.disabled = true;
          cardMembers.set(m.id, b);
          list.append(b);
        }
        card.append(list);
      }
      return;
    }
    // City, district, region: figures from the city package.
    const s = summarize(c, i);
    // The package audit of a city, whatever the lens but Security (which says it first): never "no findings" unaudited.
    if (app.scene.lens !== "security") cityAuditLines(app.factInput, i).forEach((text) => card.append(h(doc, "div", { cls: "muted more audit", text })));
    // The domain of a district or city in the build plan.
    if (app.build.on && c.stage === "full") {
      const editor = domainSection(i);
      if (editor) card.append(editor);
    }
    // The layer of a district or city: in the build plan and in the lens Layers.
    if ((app.build.on || app.scene.lens === "layers") && c.stage === "full") {
      const editor = layerSection(i);
      if (editor) card.append(editor);
    }
    card.append(h(doc, "div", { cls: "facts", text: summaryLine(s) }));
    // The ring of a district: who chose it, like the line about the kind of a building.
    if (kind === NodeKind.District && c.stage === "full" && !lacks("save")) {
      const id = sel[0]!;
      if (!app.build.info(id)) app.build.request(id);
      const ring = ringCardLine(app.build.info(id), app.agent);
      if (ring) card.append(h(doc, "div", { cls: "notes more zoning" }, h(doc, "div", { cls: ring.agent ? "noteline order" : "noteline", text: ring.text, title: ring.agent ? w("agentSuggestion") : w("yourChoice") })));
    }
    districtCardLine(app.construction, sel[0]!)?.forEach((line, k) => card.append(k === 0 ? h(doc, "div", { cls: "construction" }, swatch("scaffold"), doc.createTextNode(line.text)) : h(doc, "div", { cls: "construction detail", text: line.text })));
    if (s.notAnalysed > 0) card.append(h(doc, "div", { cls: "note", text: w("notAnalysed", { count: s.notAnalysed }) }));
    card.append(actions);
    relationsAction();
    actions.append(diagramButton());
    actions.append(button(doc, w("list"), ctx.toggleList, { title: w("listContains") }));
    if (!lacks("agent")) actions.append(button(doc, askLabel(), (e) => void ask(e.currentTarget as HTMLElement), { title: w("askPlaceHint") }));
    if (s.tallest.length > 0) {
      card.append(h(doc, "h3", { cls: "more", text: w("tallest") }));
      const list = h(doc, "ul", { cls: "more" });
      for (const b of s.tallest) list.append(h(doc, "li", {}, button(doc, app.labelOf(b), () => go(b), { cls: "link", title: whereOf(b) })));
      card.append(list);
    }
  };
}
