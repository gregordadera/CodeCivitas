/**
 * The settings and data of the lenses in the view app (`ViewApp`): the metric chosen per lens, the filters of the lenses
 * Unused, Impact and Architecture, "changed together", what the user marked as understood, the lens data of the model
 * (Domain, Security, Health) and the findings of the lens Architecture. Settings of this window, not of the scene, except
 * the metric and the view of the lens Health.
 */

import { mergeScene, type CodeFacts, type ImpactResult, type LensMetric } from "@codecivitas/core";
import type { RelationPaint } from "../relations.js";
import { liveFacts } from "../live.js";
import { DEFAULT_UNUSED_FILTER, type UnusedFilter } from "../unused.js";
import { complexityChoice, shownMetric } from "../complexity.js";
import { layerChoice, shownLayerMetric } from "../layers.js";
import { DEFAULT_IMPACT_FILTER, impactFor, type ImpactFilter } from "../impact.js";
import { DEFAULT_ARCHITECTURE_FILTER, type ArchitectureFilter, type ArchitectureState } from "../architecture.js";
import { ArchitectureSource } from "../architecture-source.js";
import { paintTogether, togetherPartners } from "../together.js";
import { Reading, type Understood, type UnderstoodAction } from "../understood.js";
import { hotspotChoice, shownHotspotMetric } from "../hotspots.js";
import { isFactLens, type FactInput } from "../fact-lens.js";
import { healthViewOf, type HealthView } from "../health-lens.js";
import type { ViewAppHost } from "./host.js";

/** What this part reads and calls of the view app and its other parts (`host.ts`). */
export type LensSettingsHost = Pick<
  ViewAppHost,
  | "bridge"
  | "byId"
  | "city"
  | "codeFacts"
  | "current"
  | "emit"
  | "flyTo"
  | "layerStyle"
  | "live"
  | "online"
  | "options"
  | "paint"
  | "paintCutaway"
  | "paintedTogether"
  | "repaint"
  | "selectedIndices"
  | "setLens"
  | "togetherHistory"
  | "understoodVersion"
  | "updateStates"
  | "userAction"
>;

export class LensSettings {
  /** What the lens Unused shows; a setting of the view, not of the scene. */
  unusedShown: UnusedFilter = { ...DEFAULT_UNUSED_FILTER };
  /** What the lenses Impact and Architecture show; settings of the view, not of the scene. */
  impactShown: ImpactFilter = { ...DEFAULT_IMPACT_FILTER };
  architectureShown: ArchitectureFilter = { ...DEFAULT_ARCHITECTURE_FILTER };
  /** The findings of the lens Architecture, computed once per package beside the city. */
  readonly architectureSource: ArchitectureSource;
  /** The types the user marked as understood, as the server last said; null: it sends none. */
  understoodData: Understood | null = null;
  /** The switch "What I know" of the overview: a choice of this window (`understood.ts`). */
  understoodOn = false;
  readonly reading = new Reading();
  /** The arcs of "changed together" are asked for: they follow the selected building (`together.ts`). */
  togetherOn = false;
  /** The question the city answered when they were asked for: another one (lens, metric, focus, path) ends them. */
  private togetherFor = "";
  /** While the build plan edits domains: the lens Domain paints its preview. */
  private domainPreviewOn = false;

  constructor(private readonly host: LensSettingsHost) {
    this.architectureSource =new ArchitectureSource(() => this.architectureReady(), this.host.options.architectureWorker ?? null);
  }

  /**
   * The metric the lens on screen shows (`scene.metric`, or the lens's default for this package); null for a lens
   * without metrics. The lenses Complexity and Layers colour by it.
   */
  get metric(): LensMetric | null {
    const lens = this.host.current.lens;
    if (lens === "complexity") return shownMetric(this.host.city, this.host.current.metric);
    if (lens === "layers") return shownLayerMetric(this.host.current.metric);
    if (lens === "hotspots") return shownHotspotMetric(this.host.city, this.host.current.metric);
    return null;
  }

  /** The city shows the types often committed with the selected building instead of the arcs of the lens. */
  get togetherShown(): boolean {
    return this.togetherOn && this.host.paintedTogether;
  }

  get understood(): Understood | null {
    return this.understoodData;
  }

  /** The switch "What I know" is on (always in the overview lens: another lens ends it). */
  get understoodShown(): boolean {
    return this.understoodOn && this.host.current.lens === "overview" && this.host.city?.stage === "full";
  }

  /** Lights what is not marked yet; turns the overview on first. Never set by a scene. */
  setUnderstoodShown(on: boolean): void {
    if (on && this.host.current.lens !== "overview") this.host.setLens("overview");
    if (on === this.understoodOn) return;
    this.understoodOn = on;
    this.host.understoodVersion++;
    this.host.repaint();
    this.host.updateStates();
    this.host.userAction("lens");
    this.host.emit({ type: "changed" });
  }

  /** The code of this type changed with a new analysis while it was selected. */
  understoodMoved(id: string): boolean {
    return this.reading.moved(id);
  }

  /**
   * The user marks a type as understood, takes the mark away, or takes that back. False without a connection: nothing
   * was sent. That it was done comes as an `understood` event.
   */
  changeUnderstood(id: string, action: UnderstoodAction): boolean {
    const data = this.understoodData;
    if (!data || !this.host.online) return false;
    this.reading.seen(id);
    this.host.understoodVersion++;
    this.host.bridge.send(action === "undo" ? { type: "understood.undo", id } : { type: "understood.set", id, on: action === "mark", basis: data.basis });
    return true;
  }

  /** Shows or hides those arcs (the button on the card). A choice of this window: neither scene nor agent knows it. */
  setTogether(on: boolean): void {
    if (on === this.togetherOn) return;
    this.togetherOn = on;
    this.togetherFor = this.togetherQuestion();
    this.host.repaint();
    this.host.updateStates();
    this.host.userAction("camera");
    // The partners may stand far away: the camera takes them all into view, as the button promises to show them.
    const arcs = on ? this.host.paint?.arcs ?? [] : [];
    if (arcs.length > 0) void this.host.flyTo([arcs[0]!.from, ...arcs.map((a) => a.to)]);
  }

  private togetherQuestion(): string {
    const { lens, metric, focus, path, healthView } = this.host.current;
    return JSON.stringify([lens, metric, focus, path, healthView]);
  }

  /** The paint of "changed together" for the one selected building, null when it is off or there is nothing to show. */
  togetherPaint(): RelationPaint | null {
    const selected = this.host.selectedIndices();
    const city = this.host.city;
    if (this.togetherOn && this.togetherQuestion() !== this.togetherFor) this.togetherOn = false;
    if (!this.togetherOn || !city || selected.length !== 1) return null;
    const { churn, carried } = this.host.togetherHistory;
    const name = (i: number) => city.strings[city.labelRef[i]!] ?? "";
    return paintTogether(city, selected[0]!, togetherPartners(city, churn, carried, selected[0]!), name);
  }

  /**
   * The user chooses what the colours of the lens show (panel Lenses, palette). It goes into the scene
   * (`scene.metric`), so the agent and `look` see it, and only colours and states are written anew.
   */
  setMetric(metric: LensMetric | null): void {
    if ((metric ?? undefined) === this.host.current.metric) return;
    this.host.current = mergeScene(this.host.current, { metric });
    this.rememberMetric();
    this.host.repaint();
    this.host.updateStates();
    this.host.userAction("lens", this.host.current.lens);
  }

  /** The last metric chosen per lens: switching back to the lens brings it back, though another lens changed it. */
  readonly metricOf: { complexity?: LensMetric; layers?: LensMetric; hotspots?: LensMetric } = {};

  rememberMetric(): void {
    const m = this.host.current.metric;
    // Hotspots weighs some of the metrics of Complexity: a choice made there is remembered for that lens.
    if (this.host.current.lens === "hotspots" && hotspotChoice(m)) this.metricOf.hotspots = m!;
    else if (complexityChoice(m)) this.metricOf.complexity = m!;
    else if (layerChoice(m)) this.metricOf.layers = m!;
  }

  get unusedFilter(): UnusedFilter {
    return this.unusedShown;
  }

  /** What the lens Impact shows of the dependents (tests, the uncertain ones). */
  get impactFilter(): ImpactFilter {
    return this.impactShown;
  }

  setImpactFilter(filter: ImpactFilter): void {
    this.togetherOn = false;
    this.impactShown = { ...filter };
    if (this.host.current.lens === "impact") {
      this.host.repaint();
      this.host.updateStates();
    }
    this.host.emit({ type: "changed" });
  }

  /**
   * The impact of the selection in the lens Impact (`impactOf` over the relations of the package), or null without a
   * full city. Computed in the window, kept for the last few selections.
   */
  get impact(): ImpactResult | null {
    return impactFor(this.host.city, this.host.current.select, this.host.current.focus?.kinds);
  }

  /** What the lens Architecture shows: which findings. */
  get architectureFilter(): ArchitectureFilter {
    return this.architectureShown;
  }

  setArchitectureFilter(filter: ArchitectureFilter): void {
    this.togetherOn = false;
    this.architectureShown = { ...filter };
    if (this.host.current.lens === "architecture") {
      this.host.repaint();
      this.host.updateStates();
    }
    this.host.emit({ type: "changed" });
  }

  /**
   * The findings of the lens Architecture for the city on screen: the result, `"pending"` while they are computed
   * (asking starts it), null without a full city.
   */
  get architecture(): ArchitectureState {
    return this.architectureSource.get(this.host.city, this.host.layerStyle);
  }

  /** Milliseconds the last findings of the lens Architecture took, from the request to the answer. */
  get architectureMs(): number | null {
    return this.architectureSource.lastMs;
  }

  /** What the lenses Domain, Security and Health read: the city shown and its lens data. */
  get factInput(): FactInput {
    return { city: this.host.city, facts: this.facts, state: this.host.codeFacts.state, indexOf: (id) => this.host.byId.get(id), coverage: this.host.codeFacts.coverage, coverageKnown: this.host.codeFacts.coverageKnown, live: this.host.live.info, ...(this.host.bridge.limits?.lacks.has("analyse") ? { hostNote: this.host.bridge.limits.note("analyse") } : {}) };
  }

  /** The lens data with the diagnostics after a save over the analysis. */
  get facts(): CodeFacts | null {
    return liveFacts(this.host.codeFacts.facts, this.host.live.info);
  }

  /**
   * The view of the lens Health shown: the one asked for, else the compiler when it ran, else the refactor list. Asked
   * for by the user (the radios) or the agent (`scene.healthView`): it is part of the scene, so
   * `look` says which view the user sees, and a tour station can show one.
   */
  get healthView(): HealthView {
    return healthViewOf(this.host.codeFacts.facts, this.host.current.healthView ?? null, this.host.codeFacts.coverage);
  }

  setHealthView(view: HealthView): void {
    if (this.host.current.healthView === view) return;
    this.host.current = mergeScene(this.host.current, { healthView: view });
    this.healthViewChanged();
    this.host.userAction("lens", "health");
  }

  /** The view of the lens Health changed: the city and the floors of an opened building show the new one. */
  private healthViewChanged(): void {
    if (this.host.current.lens === "health") {
      this.host.repaint();
      this.host.updateStates();
    }
    this.host.paintCutaway();
  }

  /** The preview of the domain map the lens Domain paints while the build plan edits domains; null otherwise. */
  get domainPreview(): Readonly<Record<string, string>> | null {
    return this.domainPreviewOn ? (this.host.codeFacts.domainPreview?.preview?.byType ?? null) : null;
  }

  /** The build plan edits domains (on) or stopped (off): the lens Domain shows the preview meanwhile. */
  setDomainPreview(on: boolean): void {
    if (this.domainPreviewOn === on) return;
    this.domainPreviewOn = on;
    if (!on) this.host.codeFacts.preview([]);
    if (this.host.current.lens === "domain") {
      this.host.repaint();
      this.host.updateStates();
    }
    this.host.emit({ type: "changed" });
  }

  /** The lens data or a preview came: what shows it is drawn again. */
  factsChanged(): void {
    if (!this.host.city) return;
    if (isFactLens(this.host.current.lens) || this.host.current.lens === "architecture") {
      this.host.repaint();
      this.host.updateStates();
    }
    this.host.paintCutaway();
  }

  private architectureReady(): void {
    if (this.host.current.lens !== "architecture") return;
    this.host.repaint();
    this.host.updateStates();
    this.host.emit({ type: "changed" });
  }

  /** Narrows the lens Unused (public types on or off). */
  setUnusedFilter(filter: UnusedFilter): void {
    this.togetherOn = false;
    this.unusedShown = { ...filter };
    if (this.host.current.lens === "unused") {
      this.host.repaint();
      this.host.updateStates();
    }
    this.host.emit({ type: "changed" });
  }
}
