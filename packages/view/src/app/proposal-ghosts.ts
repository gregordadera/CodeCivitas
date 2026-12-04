/**
 * Ghost buildings for proposals: keeps the city in step with the proposal the card shows. No DOM; what is
 * shown is decided in `proposal-city.ts`, how it is drawn in the renderer (`CityRenderer.planPreview`).
 *
 * The window tells this class which proposal the user picked (`pick`) and asks it which proposals the card of a type
 * lists (`at`, the first in full). Everything else follows from the state of the view: the selection, the list of
 * proposals, the opened building and the map from above. Nothing moves by itself: the picture appears with the
 * proposal and goes with it, and the renderer draws no frame for a plan that did not change.
 */

import type { CityPackage, ProposalEntry } from "@codecivitas/core";
import type { PlanPreview } from "../render/plan.js";
import type { CityRenderer } from "../render/types.js";
import { onLocaleChange } from "../i18n/i18n.js";
import type { FloorStack } from "./floors.js";
import { keepPick, planCaption, planFrame, proposalPlan, proposalsAt, shownProposal } from "./proposal-city.js";

/** What the class reads of the view app; `ViewApp` fits. */
export interface GhostHost {
  readonly cityPackage: CityPackage | null;
  readonly scene: { select: readonly string[] };
  readonly proposals: { readonly list: readonly ProposalEntry[] };
  readonly mapView: boolean;
  readonly floors: { type: string; node: number; stack: FloorStack } | null;
  indexOf(id: string): number | undefined;
  subscribe(listener: (event: { type: string }) => void): () => void;
}

export class ProposalGhosts {
  private pickedId: number | null = null;
  private plan: PlanPreview | null = null;
  private entry: ProposalEntry | null = null;
  private readonly unsubscribe: () => void;

  constructor(
    private readonly app: GhostHost,
    private readonly renderer: Pick<CityRenderer, "planPreview">,
  ) {
    // The selection, the proposals, the opened building: every change of the view may change the picture.
    const off = app.subscribe(() => this.sync());
    // The words at the ghosts follow the language of the window.
    const offLocale = onLocaleChange(() => this.sync());
    this.unsubscribe = () => {
      off();
      offLocale();
    };
  }

  /** The proposal the user picked, while the selection is one of its types. */
  get picked(): number | null {
    return this.pickedId;
  }

  /** The user chose a proposal, in the card or in the list; null gives the choice up. */
  pick(id: number | null): void {
    this.pickedId = id;
    this.sync();
  }

  /** The open proposals the card of a type lists, the one shown in full first. */
  at(type: string | undefined): ProposalEntry[] {
    return proposalsAt(this.app.proposals.list, type, this.pickedId);
  }

  /** The proposal the city shows, or null. */
  get shown(): ProposalEntry | null {
    return this.entry;
  }

  /** How to read what the city shows of it, one line for the card; null when it shows nothing. */
  get caption(): string | null {
    return planCaption(this.entry, this.plan);
  }

  /** What the camera frames for the proposal shown: where it starts and where it ends (`planFrame`). */
  frameNodes(): number[] {
    return planFrame(this.app.cityPackage, this.plan);
  }

  /** Part of the key of the card and of the list: they are drawn again when the pick or the picture changes. */
  key(): string {
    return `${this.pickedId}|${this.entry?.id ?? ""}|${this.caption ?? ""}`;
  }

  /** Brings the city in step with the view. Cheap when nothing changed. */
  sync(): void {
    const { app } = this;
    const select = app.scene.select;
    this.pickedId = keepPick(app.proposals.list, this.pickedId, select);
    const before = this.entry;
    this.entry = shownProposal(app.proposals.list, select, this.pickedId);
    const floors = app.mapView ? null : app.floors;
    this.plan = proposalPlan(app.cityPackage, this.entry, { indexOf: (id) => app.indexOf(id), floors });
    // The server settled the places of the proposal shown (`placing` is gone): its ghosts glide there, once. Any
    // other change of the picture (another proposal, another selection) appears at once.
    const glide = before !== null && this.entry !== null && before.id === this.entry.id && before.placing === true && !this.entry.placing;
    this.renderer.planPreview?.(this.plan, glide ? { glide: true } : undefined);
  }

  dispose(): void {
    this.unsubscribe();
    this.renderer.planPreview?.(null);
  }
}
