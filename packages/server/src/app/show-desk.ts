/**
 * `show`: a scene of the agent with what the window confirms and the sentence of its lens, bookmarks as scenes, and
 * the built-in tours the tour player asks for.
 */

import {
  type PanelId,
  type Scene,
  lensMetricOf,
  refactorList,
  type Lens,
  type LensMetric,
  type HealthView,
  type RepairCandidate,
  type RepairTourInput,
  type Tour,
  churnFits,
  churnWindowText,
  plainLine,
  repairTour,
  reviewTour,
  REVIEW_TOUR_NAME,
  type ResolvedScene,
  type ViewReport,
} from "@codecivitas/core";
import { codeFactsOf, codeFactsReady } from "../code-facts.js";
import { bookmarkNamesText } from "../bookmark-look.js";
import { findingsLensLines } from "../facts-215.js";
import type { ViewHub, ShowOutcome } from "../hub.js";
import type { ModelStore } from "../store.js";
import { lensShowLine, metricMismatch } from "../lens-look.js";
import { FACT_LENSES, factLensLines, healthViewShown } from "../facts-look.js";
import { codePanelLook } from "../view-look.js";
import type { ShowResult } from "../tools.js";
import { WINDOW_START_MS } from "./common.js";
import type { ServerOptions } from "./options.js";
import type { ServerHost } from "./host.js";

/** What this part reads and calls of the server and its other parts (`host.ts`). */
export type ShowDeskHost = Pick<
  ServerHost,
  | "architectureFor"
  | "browserOpenedAt"
  | "churn"
  | "coverage"
  | "layerStyle"
  | "live"
  | "partsWay"
  | "tours"
  | "url"
>;

export class ShowDesk {
  constructor(private readonly host: ShowDeskHost, private readonly hub: ViewHub, private readonly options: ServerOptions) {}

  /** The last scene of the agent the window confirmed, with what it said it shows (for `look` in the lens Relations). */
  lastShown: { scene: ResolvedScene; report: ViewReport; at: number } | null = null;

  // --- show --------------------------------------------------------------------------------------

  /**
   * `bookmark` names a saved view; the fields of `scene` apply on top of it. `panel` is a panel of the cockpit to
   * open with it, a hint beside the scene: with a suggestion it opens only when the user accepts.
   */
  async show(scene: Scene, bookmark?: string, panel?: PanelId): Promise<ShowResult> {
    let bookmarkNote = "";
    // The metric the agent gave itself; one a bookmark brings is checked there (`bookmarkMetric`).
    const ownMetric = scene.metric;
    if (bookmark !== undefined) {
      const bookmarks = this.hub.bookmarks;
      const b = bookmarks?.find(bookmark);
      if (!b) {
        const all = bookmarks?.list() ?? [];
        return { text: all.length > 0 ? `No bookmark "${bookmark}". Bookmarks: ${bookmarkNamesText(all)}` : `No bookmark "${bookmark}"; this solution has none yet.`, confirmed: false };
      }
      // Symbols that are gone since the bookmark was saved are left out instead of failing the whole view.
      const store = this.hub.modelStore;
      const known = (id: string) => store !== null && (store.nodeOf.has(id) || store.index.label(id) !== undefined);
      // The bookmark's metric comes back as the window keeps it, also in a lens without metrics (it stays for the lens it
      // belongs to). In a lens with metrics of its own it applies only when it is one of them; otherwise the lens shows
      // its default, and the agent hears so: a bookmark never makes show fail.
      const lens: Lens = scene.lens ?? b.lens;
      const metric = bookmarkMetric(lens, b.metric, scene.metric);
      // One the repository shares is the team's, not the user's own: the agent can say so.
      bookmarkNote = [b.fromRepository ? "The bookmark is shared in the repository (the team's)." : "", metric.note ?? ""].filter(Boolean).join(" ");
      scene = { select: b.select.filter(known), lens: b.lens, focus: b.focus, camera: { frame: b.frame.filter(known) }, ...(metric.value !== undefined ? { metric: metric.value } : {}), ...(b.path ? { path: b.path } : {}), ...(b.healthView ? { healthView: b.healthView } : {}), ...scene };
    }
    // An agent usually calls show right after open, while the browser is still starting and loading the window.
    // Instead of losing that scene, wait for the window the server just opened.
    const sinceOpened = Date.now() - this.host.browserOpenedAt;
    if (this.hub.viewCount === 0 && this.host.browserOpenedAt > 0 && sinceOpened < WINDOW_START_MS) {
      await this.hub.waitForView(WINDOW_START_MS - sinceOpened);
    }
    // A metric of another lens would have no effect; the agent hears it instead of a silent default (lens-look.ts).
    const mismatch = metricMismatch(scene.lens ?? this.hub.scene.lens, ownMetric);
    if (mismatch) return { text: mismatch, confirmed: false };
    // A scene of the agent's own during a tour is a detour: the tour pauses instead of moving on under it. Notes
    // alone change nothing the tour shows, so the tour plays on (found with OpenCode and Codex).
    const notesOnly = Object.keys(scene).every((k) => k === "marks");
    if (!notesOnly) this.host.tours.agentShowed();
    const outcome = await this.hub.show(scene, "llm", panel);
    const applied = outcome.kind === "ack" && outcome.report.status === "applied";
    // What the window said it shows for this scene, for `look` while the scene stays (the lens Relations).
    if (outcome.kind === "ack" && applied) this.lastShown = { scene: outcome.scene, report: outcome.report, at: Date.now() };
    // One sentence with what the lens shows, when the scene set the lens or its metric; in the lenses Impact and Path
    // also when it changed what they are asked about (the selection, the focus or the question of the path).
    const lensNow = outcome.kind === "ack" ? outcome.scene.lens : undefined;
    const asks = (lensNow === "impact" || lensNow === "path") &&(scene.select !== undefined || scene.focus !== undefined || scene.path !== undefined);
    const city = this.hub.modelStore?.city ?? null;
    const lensAsked = applied && (scene.lens !== undefined || scene.metric !== undefined || scene.healthView !== undefined || asks);
    // The findings of the lens Architecture may be on their way from the model worker.
    if (lensAsked && lensNow === "architecture") await this.host.architectureFor(city);
    const store = this.hub.modelStore;
    if (lensAsked && store && lensNow !== undefined && FACT_LENSES.includes(lensNow)) await codeFactsReady(store.model);
    const lensLine = !lensAsked ? null : lensNow === "health" ? (store ? await this.healthShowLine(store, outcome.kind === "ack" ? outcome.scene.healthView : undefined) : null) : lensNow !== undefined && FACT_LENSES.includes(lensNow) ? (store ? factLensLines(store.model, lensNow, this.host.partsWay, outcome.kind === "ack" ? outcome.scene.metric : undefined).join(" ") || null : null) : lensShowLine(city, outcome.scene, this.hub.lead?.capabilities.lenses, this.host.churn?.forCity(city) ?? null, this.host.layerStyle);
    // A view of the lens Health asked for in another lens is kept for it (as a metric is), and said.
    const healthNote = applied && scene.healthView !== undefined && lensNow !== "health" ? ` The sight ${scene.healthView} shows once the lens is health.` : "";
    const text = this.reportText(outcome) + (panel && applied ? ` Panel: ${panel}.` : "") + (lensLine ? ` ${lensLine}` : "") + healthNote + (bookmarkNote ? ` ${bookmarkNote}` : "");
    return { text, confirmed: applied };
  }

  /**
   * What `show` says of the lens Health: the view shown first, then its lines; the view coverage
   * by the coverage file (or why there is none), the others by the lens data.
   */
  private async healthShowLine(store: ModelStore, asked: HealthView | undefined): Promise<string | null> {
    const view = healthViewShown(store.model, asked, this.host.coverage.info?.state === "ready");
    if (view === "coverage") {
      await this.host.coverage.lookFresh();
      const [line] = this.host.coverage.lookLines((id) => store.label(id), []);
      return `Sight coverage. ${line ?? "Coverage: not read yet."}`;
    }
    if (view === "findings") return `Sight findings. ${findingsLensLines(codeFactsOf(store.model)).join(" ")}`;
    const lines = factLensLines(store.model, "health", this.host.partsWay);
    return `Sight ${view === "refactor" ? "refactor list" : "compiler"}. ${lines.join(" ")}`;
  }

  /**
   * The built-in tour "Where to repair first?" (`core/src/tour-repair.ts`): the refactor list of
   * the model shown, each method with its measured coverage and the changes of its type from Git. Why it cannot be
   * made, when it cannot.
   */
  repairTour(): Tour | string {
    const store = this.hub.modelStore;
    if (!store) return "No model is shown, so there is no refactor list to tour.";
    const list = refactorList(store.model);
    if (!list) return "The tour needs the refactor list of the analysis (the part refactorPriority, AICB 0.5.530.212 or later).";
    const entries = list.entries.filter((e) => e.type !== null && store.nodeOf.has(e.type));
    if (entries.length === 0) return "The refactor list names no method of the model shown: nothing to repair first.";
    const churn = this.host.churn?.forCity(store.city) ?? null;
    const fits = churnFits(store.city, churn);
    const candidates = entries.map((e): RepairCandidate => {
      const type = e.type!;
      const c: RepairCandidate = { member: e.member, type, name: `${store.label(type)}.${e.name ?? e.member}`, rank: e.rank, complexity: e.complexity, testState: e.testState };
      if (e.depth !== undefined) c.depth = e.depth;
      const measured = this.host.coverage.measuredOf(e.member);
      if (measured !== undefined) c.measured = measured;
      if (fits) c.changes = churn.changes[store.nodeOf.get(type)!] ?? 0;
      return c;
    });
    const history: RepairTourInput["history"] = fits ? { known: true, window: churnWindowText(churn.info) } : { known: false, ...(churn?.info.state === "pending" ? { why: "it is still being read" } : {}) };
    return repairTour({ candidates, listed: list.candidates, coverage: this.host.coverage.repairBasis(), history }) ?? "The refactor list names no method of the model shown: nothing to repair first.";
  }

  /** The built-in tour over the changed places by risk, from the last review. */
  changedByRiskTour(): Tour | string {
    const review = this.host.live?.reviewInfo;
    if (!review) return "No review of the changed places yet: the window's button \"Check changed places\" asks the provider (way 2).";
    if (review.state !== "ready") return `The review of the changed places failed: ${plainLine(review.message ?? "", 200)}`;
    return reviewTour(review) ?? "The review found no changed member of the code outside tests.";
  }

  /** The agent asks for that tour before a review ran: it starts one, if the provider can. */
  startReviewForTour(): string | null {
    if (!this.host.live.can("review")) return null;
    if (this.host.live.info()?.running.some((r) => r.kind === "review")) return "The review of the changed places runs; look says when it is done, then start the tour again.";
    if (this.host.live.reviewInfo) return null;
    void this.host.live.runReview("branch").catch((e: unknown) => this.options.log?.(`review failed: ${(e as Error).message}`));
    return `Asking the provider about the changed places now (it may take a while). look says when it is done; then start ${REVIEW_TOUR_NAME} again.`;
  }


  /** Waits for the window the server has just opened (as `show` does), so a tour started right after `open` is seen. */
  async windowStarting(): Promise<void> {
    const sinceOpened = Date.now() - this.host.browserOpenedAt;
    if (this.hub.viewCount === 0 && this.host.browserOpenedAt > 0 && sinceOpened < WINDOW_START_MS) await this.hub.waitForView(WINDOW_START_MS - sinceOpened);
  }

  reportText(o: ShowOutcome): string {
    const store = this.hub.modelStore;
    const name = (id: string) => {
      if (!store) return id;
      const where = store.location(id);
      return where ? `${store.label(id)} (${where})` : store.label(id);
    };
    switch (o.kind) {
      case "error":
        return o.candidates && o.candidates.length > 0 ? `${o.message} Candidates: ${o.candidates.join(", ")}` : o.message;
      case "no-view":
        return `No view is open. Ask the user to open ${this.host.url}`;
      case "timeout":
        return "The view did not confirm in time (window hidden or busy?). The scene may not be visible.";
      case "ack": {
        const r = o.report;
        if (r.status === "suggested") {
          return "The user is working in the view, so this was shown as a suggestion. Nothing moved; the user decides.";
        }
        if (r.status === "rejected") return `The view rejected the scene${r.reason ? ` (${r.reason})` : ""}.`;
        const parts: string[] = [];
        const focus = r.focus.slice(0, 3).map(name);
        if (focus.length > 0) parts.push(`Focus: ${focus.join(", ")}${r.focus.length > 3 ? ` and ${r.focus.length - 3} more` : ""}.`);
        if (o.scene.lens !== "overview") parts.push(`Lens: ${o.scene.lens}.`);
        if (r.visible.incoming + r.visible.outgoing > 0) parts.push(`Visible: ${r.visible.incoming} incoming, ${r.visible.outgoing} outgoing relations.`);
        if (r.visible.truncated) parts.push("There are more relations than the view draws; it shows the nearest and strongest.");
        if (r.visible.dimmed > 0) parts.push(`${r.visible.dimmed.toLocaleString("en")} buildings dimmed.`);
        // A file that is gone since the analysis: the panel shows no source, and the confirmation says so.
        const panel = o.scene.open && store ? codePanelLook(store, o.scene.open) : null;
        if (o.scene.open) parts.push(`Code panel: ${panel ? panel.text : o.scene.open.symbol}.`);
        // The notes pinned to buildings, so a call that only marks hears that it did (found with OpenCode).
        const marks = o.scene.marks ?? [];
        if (marks.length > 0) {
          const at = [...new Set(marks.map((k) => k.at))];
          parts.push(`Your notes: ${marks.length} on ${at.slice(0, 3).map((id) => store?.label(id) ?? id).join(", ")}${at.length > 3 ? ` and ${at.length - 3} more` : ""}.`);
        }
        parts.push(panel?.missing ? `Confirmed after ${(r.durationMs / 1000).toFixed(1)} s, except the code panel: it shows no source.` : `Confirmed after ${(r.durationMs / 1000).toFixed(1)} s.`);
        return parts.join(" ");
      }
    }
  }
}

/**
 * The metric a bookmark brings to `show`: the agent's own wins (it is checked as given); the bookmark's when the lens
 * shown has no metrics (it is kept for the lens it belongs to, as the window keeps it) or when it is one of the lens's.
 * In a lens with other metrics the lens's default instead (`null`), with a sentence for the agent.
 */
export function bookmarkMetric(lens: Lens, saved: LensMetric | undefined, own: LensMetric | null | undefined): { value?: LensMetric | null; note?: string } {
  if (own !== undefined || !saved) return {};
  const shown = lensMetricOf(lens, saved);
  if (shown === null || shown === saved) return { value: saved };
  return { value: null, note: `The bookmark's metric "${saved}" is not one of the lens ${lens}; it shows ${shown}.` };
}
