/**
 * `look` and the lines `open` adds: what the user sees and selected, gathered from every part of the server. A part
 * of its own because it reads all the others and changes little; `LookHost` lists what it reads.
 */

import {
  keptByUser,
  type Scene,
  lensMetricOf,
  refactorList,
  solutionPathOf,
} from "@codecivitas/core";
import { changesLensLook, changesLook } from "../changes.js";
import { codeFactsOf, codeFactsReady } from "../code-facts.js";
import { findingsLensLines } from "../facts-215.js";
import { leftOutLine } from "../export-size.js";
import type { ViewHub } from "../hub.js";
import type { StaleAnalysis } from "../chronicle.js";
import { todoLines } from "../todos.js";
import { bookmarkLookLines } from "../bookmark-look.js";
import { understoodLines } from "../understood.js";
import type { ModelStore } from "../store.js";
import { unusedLook } from "../unused-look.js";
import { impactTestsOfModel, lensLook } from "../lens-look.js";
import { abroadLook } from "../abroad-look.js";
import { abroadLayoutLook } from "../abroad-layout-look.js";
import { landscapeLook } from "../landscape-look.js";
import { carParkLook } from "../car-park-look.js";
import { specialLook } from "../special-look.js";
import { zoningLook } from "../zoning-look.js";
import { agentExport, analysisNotesLines, freshnessLook } from "../freshness-look.js";
import { evidenceLines, whyUsedLines } from "../evidence-look.js";
import { factLensLines, healthViewShown, selectionFactLines } from "../facts-look.js";
import { liveLookLines, sharedAicbLines } from "../live-look.js";
import { codePanelLook, inViewLine, mapLine, relationsLook, sameShownScene } from "../view-look.js";
import { togetherLook } from "../together-look.js";
import { constructionLook } from "../construction-look.js";
import type { LookInput, LookResult } from "../tools.js";
import type { ServerOptions } from "./options.js";
import type { ServerHost } from "./host.js";

/** What `look` says in place of the lines about the land around the cities while they are as it named them last. */
export const CITY_PICTURE_SAME = "Abroad, landscape, harbour, special places and car parks: as in your previous look.";

/** What this part reads and calls of the server and its other parts (`host.ts`). */
export type LookDeskHost = Pick<
  ServerHost,
  | "acceptanceSettled"
  | "analysisNo"
  | "architectureFor"
  | "askedUnread"
  | "buildLog"
  | "changesSettled"
  | "chronicle"
  | "churn"
  | "compactsNext"
  | "coverage"
  | "domainAskLines"
  | "editorJumpLine"
  | "endpoint"
  | "exportInclude"
  | "exportParts"
  | "freshness"
  | "lastShown"
  | "layerAskLines"
  | "layerStyle"
  | "live"
  | "loadedFile"
  | "modelNotes"
  | "modelPathFor"
  | "orderLines"
  | "partsWay"
  | "planning"
  | "planningAgreed"
  | "proposalLines"
  | "resurveyLines"
  | "settings"
  | "sizePlanNow"
  | "solution"
  | "sources"
  | "startAskLook"
  | "tours"
  | "trail"
  | "url"
  | "watch"
  | "zoningStore"
>;

export class LookDesk {
  constructor(private readonly host: LookDeskHost, private readonly hub: ViewHub, private readonly options: ServerOptions) {}

  /** The analysis (`analysisNo`) whose notes of the analyser `look` named last; they are named once per analysis. */
  notesToldNo = -1;

  // --- look --------------------------------------------------------------------------------------

  /**
   * `abroad`: the full lines about packages and references beside the solution instead of the short one. `changes`: the
   * full list of what changed since the previous analysis instead of its first line.
   */
  async look(search?: string, options: Omit<LookInput, "search"> = {}): Promise<LookResult> {
    if (search !== undefined && search.trim() !== "") {
      const store = this.hub.modelStore;
      if (!store) return { text: "No model loaded yet." };
      const hits = store.search(search, 10);
      return { text: hits.length === 0 ? `No type matches "${search}".` : hits.map((h) => `${h.qualifiedName} [${h.kind}]`).join("\n") };
    }
    // Only the selection: what "this" or "here" means, in a few lines. Nothing is waited for or marked read.
    if (options.selection === true) return { text: this.selectionLook().join("\n") };
    // An acceptance that waits is made now: the agent reads the result of its work, not the state before it.
    await this.host.acceptanceSettled();
    // A comparison that runs in a worker is waited for (the windows are answered meanwhile); then the store is read.
    const known = this.hub.modelStore ? await this.host.changesSettled() : null;
    const store = this.hub.modelStore;
    const changes = store ? known : null;
    const s = this.hub.status;
    const lines: string[] = [];
    // With `ready` the message only repeats the counts (and a note of CodeCivitas); the analyser's notes come once below.
    const note = s.state === "ready" ? (store?.solutionNote ?? null) : (s.message ?? null);
    lines.push(`Model: ${s.state}${s.counts ? ` (${s.counts.projects} projects, ${s.counts.types} types)` : ""}${note ? `; ${note.replace(/\.$/, "")}` : ""}.`);
    if (s.state === "waiting" && s.expectedModelPath) lines.push(`Expected model file: ${s.expectedModelPath}`);
    // Whether the analysis shown is older than the code, and what comes next.
    lines.push(...(await this.freshnessLines()));
    // AICB's shared mode on way 2: other sessions see the same analysis; also before the city stands.
    lines.push(...sharedAicbLines(this.host.live.info()));
    // Way 1: a domain map the user saved for the agent to write; with the parts above, what the user asked for.
    lines.push(...this.host.domainAskLines());
    lines.push(...this.host.layerAskLines());
    this.host.askedUnread = false;
    // What the user asked in the start check: to check AICB and analyse, to plan the city now.
    lines.push(...this.host.startAskLook());
    // The lens data of a large model come from the model worker: waited for, so look never makes them here.
    if (store) await codeFactsReady(store.model);
    if (store && s.state === "ready" && this.notesToldNo !== this.host.analysisNo) {
      this.notesToldNo = this.host.analysisNo;
      lines.push(...analysisNotesLines(this.host.modelNotes(store.model, this.host.loadedFile?.path)));
      // What the analysis knows beyond structure (why used, test reach, fingerprints, signs), once per analysis.
      lines.push(...evidenceLines(store.model));
    }
    // What changed since the user's last visit: once when the city opens, in full with `changes`.
    if (store && this.host.chronicle) lines.push(...(await this.host.chronicle.lookLines(options.changes === true, this.staleAnalysis())));
    if (changes) lines.push(...changesLook(changes, { full: options.changes === true, ...(store ? { names: (name: string, id: string) => resolvesTo(store, name, id), taken: (name: string) => answers(store, name) } : {}) }));
    else if (options.changes === true) lines.push("No earlier analysis of this model to compare with: changes show from the next analysis on.");
    // Files changed since the last commit: a save just before this call is in it.
    if (store && this.host.sources) lines.push(...constructionLook(await this.host.sources.settled(), (id) => store.label(id)));
    // What the agents read last: the footprints in the city.
    if (this.host.trail) lines.push(...(await this.host.trail.lookLines()));
    lines.push(...this.host.orderLines());
    // The provider's runtime calls: diagnostics after a save, checks, the review.
    if (store) lines.push(...liveLookLines(this.host.live.info(), (id) => store.label(id), this.host.sources?.info?.files ?? 0));
    lines.push(...this.host.proposalLines());
    lines.push(...todoLines(this.hub.todos?.list() ?? [], (id) => store?.typeName(id) != null));
    // What the user marked as understood, and whether it changed since. Read only.
    lines.push(...understoodLines(this.hub.understood?.records() ?? [], store, this.hub.lead ? this.hub.scene.select : []));
    if (store && this.host.zoningStore) lines.push(...zoningLook(this.host.zoningStore.list(), (id) => store.nodeOf.has(id), this.host.zoningStore.origin()));
    // Surveying the city anew: what the user did, and whether a fresh layout would be more compact.
    if (store) lines.push(...(await this.host.resurveyLines()));
    // What the user changed in the build mode since the last look, one line per kind; then it counts as read.
    if (store) lines.push(...this.host.buildLog.take((id) => store.label(id), this.hub.agent));
    if (store && s.state === "ready") lines.push(...this.host.planning.lookLines(store, this.host.zoningStore, { agreed: this.host.planningAgreed }));
    const picture = store ? this.cityPictureLines(store, options) : null;
    if (picture) lines.push(...picture.lines);
    const told = picture ? { cityTold: picture.told } : {};
    // The running tour, a question of the user at a station (then read), the saved tours.
    lines.push(...this.host.tours.lookLines());
    const lead = this.hub.lead;
    if (!lead) {
      lines.push(this.host.endpoint.listening ? `No view connected. Window: ${this.host.url}` : "Not opened yet; call codecivitas_open.");
      return { text: lines.join("\n"), ...told };
    }
    const scene = this.hub.scene;
    lines.push(...this.selectionLines(store, scene.select));
    // Types often committed with the selected ones without a code relation, from the same history as Hotspots.
    if (store && this.host.churn && scene.select.some((id) => store.typeName(id) != null)) {
      await this.host.churn.settled();
      lines.push(...togetherLook(store.city, this.host.churn.forCity(store.city), store.nodeOf, scene.select, (id) => store.label(id)));
    }
    // Measured test coverage: the file, its age, what it gives and what it could not map.
    if (store) {
      await this.host.coverage.lookFresh();
      lines.push(...this.host.coverage.lookLines((id) => store.label(id), scene.select));
    }
    // The view of the lens Health the user sees, as the window chooses it.
    const healthView = scene.lens === "health" && store ? `, sight ${healthViewShown(store.model, scene.healthView, this.host.coverage.info?.state === "ready")}` : "";
    // The sight of the lenses Effects, Wiring and Security: the filter or sight the user sees.
    const sight = scene.lens === "effects" || scene.lens === "wiring" || scene.lens === "security" ? `, metric ${lensMetricOf(scene.lens, scene.metric)}` : "";
    lines.push(`Lens: ${scene.lens}${healthView}${sight}${scene.focus ? `, focus ${scene.focus.direction} depth ${scene.focus.depth}` : ""}.`);
    if (scene.lens === "changes" && store) lines.push(...changesLensLook(changes, (id) => store.label(id)));
    // What the user keeps on purpose outside the model, for the lines of Unused and the sentence on the selection.
    const kept = scene.lens === "unused" ? keptByUser(this.hub.notes?.orders() ?? [], this.hub.notes?.localNotes() ?? []) : undefined;
    if (scene.lens === "unused" && store) lines.push(...unusedLook(store.city, (id) => store.label(id), kept));
    // The lens Hotspots waits a moment for a reading of the history that runs now (at most 3 s).
    const churn = scene.lens === "hotspots" && store && this.host.churn ? (await this.host.churn.settled(), this.host.churn.forCity(store.city)) : null;
    // The findings of the lens Architecture may be on their way from the model worker. The lens Impact does not wait:
    // the cycles among the dependents it names cost the main thread 40 to 60 ms at 100,000 types, once per city.
    if (store && scene.lens === "architecture") await this.host.architectureFor(store.city);
    if (store) lines.push(...lensLook(store.city, scene, lead.capabilities.lenses, (id) => store.label(id), churn, this.host.layerStyle, kept, scene.lens === "impact" ? impactTestsOfModel(store.model) : null));
    // The lenses Domain, Security and Health, from the lens data of the model.
    if (store) lines.push(...factLensLines(store.model, scene.lens, this.host.partsWay, scene.metric));
    if (store && scene.lens === "health" && healthViewShown(store.model, scene.healthView, this.host.coverage.info?.state === "ready") === "findings") lines.push(...findingsLensLines(codeFactsOf(store.model)));
    if (store && scene.lens === "health") {
      const measured = this.host.coverage.refactorLine(refactorList(store.model)?.entries.map((e) => e.member) ?? []);
      if (measured) lines.push(measured);
    }
    // The lens Relations: what is related to the selection, and what the window draws (its own report, else its answer
    // to the agent's last scene while that is still the scene).
    if (store && scene.lens === "relations") {
      const shown = this.host.lastShown && sameShownScene(this.host.lastShown.scene, scene) && (lead.stateAt ?? 0) <= this.host.lastShown.at ? this.host.lastShown.report.visible : null;
      const own = lead.state?.relations;
      const drawn = own ? { ...own, from: "state" as const } : shown ? { incoming: shown.incoming, outgoing: shown.outgoing, ...(shown.truncated ? { truncated: true } : {}), from: "scene" as const } : null;
      lines.push(...relationsLook(store, scene, drawn));
    }
    if (scene.open) lines.push(this.codePanelLine(store, scene.open));
    lines.push(...bookmarkLookLines(this.hub.bookmarks?.list() ?? []));
    const state = lead.state;
    if (state) {
      const map = mapLine(state);
      if (map) lines.push(map);
      if (state.panel) lines.push(`Panel: ${state.panel} (open on the left of the window).`);
      const inView = inViewLine(store, state, lead.stateAt ?? 0, this.hub.cameraShown);
      if (inView) lines.push(inView);
      const recent = state.lastActions.slice(0, 5).map((a) => {
        const ago = Math.max(0, Math.round((Date.now() - a.at) / 1000));
        return `${a.action}${a.target ? ` ${store?.label(a.target) ?? a.target}` : ""} (${ago}s ago)`;
      });
      if (recent.length > 0) lines.push(`User recently: ${recent.join(", ")}`);
    }
    return { text: lines.join("\n"), ...told };
  }

  /**
   * The lines about the land around the cities: abroad (in full with `abroad`), landscape, harbour and neighbours,
   * special places, car parks. They do not change while the user looks at code: given `cityTold` (what this agent was
   * told last), one line says they are as before, unless they changed (a new analysis, another state of the window) or
   * `abroad` asks for the full list. `told` is what to pass next time.
   */
  private cityPictureLines(store: ModelStore, options: LookInput): { lines: string[]; told: string } {
    const state = this.hub.lead?.state;
    const around = [...landscapeLook(store.city, this.host.settings()?.scenery ?? undefined), ...abroadLayoutLook(store.city), ...specialLook(store.city, state?.specialPlaces, state?.specialHidden), ...carParkLook(store.city, state?.carParks)];
    const short = abroadLook(store.model, store.projectFiles, { full: false });
    const picture = [...(options.abroad === true ? abroadLook(store.model, store.projectFiles, { full: true }) : short), ...around];
    // Compared in the short form: asking for the full list of abroad does not make the next look name it all again.
    const told = [...short, ...around].join("\n");
    const same = options.cityTold !== undefined && options.cityTold === told && options.abroad !== true && picture.length > 0;
    return { lines: same ? [CITY_PICTURE_SAME] : picture, told };
  }

  /** "Selected: …" with IDs, why the first is used and its facts, where the model says; "Nothing selected." */
  private selectionLines(store: ModelStore | null, select: readonly string[]): string[] {
    const label = (id: string) => (store ? `${store.label(id)} = ${id}` : id);
    const out = [select.length > 0 ? `Selected: ${select.slice(0, 5).map(label).join("; ")}` : "Nothing selected."];
    // The user jumped here from their editor (`codecivitas show`): the file and line they are at.
    const fromEditor = this.host.editorJumpLine(select);
    if (fromEditor) out.push(fromEditor);
    // Why the selection is used, as the analysis of use reached it (`reachedVia`), where the model says.
    if (store) out.push(...whyUsedLines(store.model, select, (id) => store.label(id)));
    if (store) out.push(...selectionFactLines(store.model, select, (id) => store.label(id)));
    return out;
  }

  private codePanelLine(store: ModelStore | null, open: NonNullable<Scene["open"]>): string {
    return `Code panel: ${store ? codePanelLook(store, open).text : open.symbol}`;
  }

  /** `look` with `selection`: the selection and the code panel, nothing else. */
  private selectionLook(): string[] {
    const store = this.hub.modelStore;
    if (!this.hub.lead) return [this.host.endpoint.listening ? `No view connected. Window: ${this.host.url}` : "Not opened yet; call codecivitas_open."];
    const scene = this.hub.scene;
    const out = this.selectionLines(store, scene.select);
    if (scene.open) out.push(this.codePanelLine(store, scene.open));
    return out;
  }

  /**
   * Whether the analysis shown is older than the code (and no new one runs): the chronicle then says that it compared
   * that analysis (on way 1). Read after `freshnessLines`, which waits for the count.
   */
  private staleAnalysis(): StaleAnalysis | null {
    const f = this.hub.status.state === "ready" ? this.host.freshness?.info() : null;
    if (!f || f.running || f.changedFiles === 0) return null;
    return { auto: f.auto };
  }

  /**
   * What `look` and `open` say about the analysis shown: a new one running, one that failed, or that the code is newer
   * (with the call to make on way 1). Waits a moment for the first look at the files of a new analysis.
   */
  private async freshnessLines(): Promise<string[]> {
    const f = this.host.freshness;
    if (this.hub.status.state !== "ready") return [];
    if (f) await f.settled(2000);
    const shown = this.hub.modelStore?.model.source;
    const solution = this.host.solution?.path ?? (shown ? solutionPathOf(shown) : null);
    const outputPath = this.host.solution ? this.host.modelPathFor(this.host.solution.path) : (this.host.watch?.path ?? null);
    // Way 1: the call names the parts the user turned on in the window, and those the analysis shown lacks.
    const parts = this.options.modelProvider ? {} : agentExport(this.hub.modelStore?.model ?? null, this.host.exportParts, outputPath !== null && this.host.watch?.path === outputPath, this.host.exportInclude());
    // What the analysis leaves out because of its size, and how to get it anyway.
    const plan = this.host.solution ? this.host.sizePlanNow() : null;
    const model = this.hub.modelStore?.model;
    const size = plan ? [leftOutLine(plan, this.options.modelProvider ? "provider" : "agent", model !== undefined && !Array.isArray(model.memberEdges), this.host.compactsNext())] : [];
    return [...freshnessLook(f?.info() ?? null, { solution, outputPath, ...parts }), ...size];
  }

  /**
   * The lines `codecivitas_open` adds once the city stands: the state of the analysis, the analyser's notes (once per
   * analysis) and what changed since the user's last visit, or that it follows (never "nothing changed" about an
   * analysis older than the code while the new one runs).
   */
  async openLines(): Promise<string[]> {
    const store = this.hub.modelStore;
    if (!store || this.hub.status.state !== "ready") return [];
    const out = await this.freshnessLines();
    await codeFactsReady(store.model);
    if (this.notesToldNo !== this.host.analysisNo) {
      this.notesToldNo = this.host.analysisNo;
      out.push(...analysisNotesLines(this.host.modelNotes(store.model, this.host.loadedFile?.path)));
      out.push(...evidenceLines(store.model));
    }
    const chronicle = await this.host.chronicle?.openLine(undefined, this.staleAnalysis());
    if (chronicle) out.push(chronicle);
    return out;
  }
}

/** Does a name lead to this type alone in the model shown, as `show` and `look` read names? */
function resolvesTo(store: ModelStore, name: string, id: string): boolean {
  const r = store.index.resolve(name);
  return r.ok && r.ids.length === 1 && r.ids[0] === id;
}

/** Whether a name leads to anything in the model shown, one type or several (`look changes` names the gone apart). */
function answers(store: ModelStore, name: string): boolean {
  const r = store.index.resolve(name);
  return r.ok ? r.ids.length > 0 : r.reason === "ambiguous";
}
