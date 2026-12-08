/**
 * Previews in the 3D city: the opened building, a drag in the build mode, a proposal and the glide of its ghosts to
 * the place that settled, and the frames a lens puts on lots.
 */

import { NodeKind } from "@codecivitas/core";
import type { Cutaway } from "../../cutaway.js";
import { dragPicture, type GroundLot } from "../../lots.js";
import { glidePlan, planPicture, plansGlide, samePlan, type PlanPreview } from "../../plan.js";
import { lotMarks, pictureOfDrag } from "../../preview.js";
import type { DragPreviewState, LotMark } from "../../types.js";
import type { RendererHost } from "./host.js";
import type { RendererState } from "./state.js";

/** How long a ghost glides to the place that settled, in milliseconds. */
const PLAN_GLIDE_MS = 340;

/** What this part reads and calls of the renderer and its other parts (`host.ts`). */
export type ThreePreviewsHost = Pick<
  RendererHost,
  | "applyArcLabels"
  | "applyCutaway"
  | "applyStates"
  | "canAnimate"
  | "colorOfNode"
  | "invalidate"
>;

/** Previews. */
export class ThreePreviews {
  constructor(
    private readonly st: RendererState,
    private readonly host: ThreePreviewsHost,
  ) {}

  setCutaway(cut: Cutaway | null): void {
    const index = this.st.index;
    const valid = cut !== null && index !== null && Number.isInteger(cut.node) && cut.node > 0 && cut.node < index.city.nodeCount && index.city.kind[cut.node] === NodeKind.Building && cut.slabs.length > 0;
    this.st.cut = valid ? cut : null;
    this.host.applyCutaway(this.host.canAnimate());
    this.host.invalidate();
  }

  dragPreview(node: number, target: { x: number; z: number } | null, state: DragPreviewState = "ok", lots?: ReadonlyArray<GroundLot>): void {
    if (!this.st.index) return;
    if (target === null) {
      if (!this.st.drag) return;
      this.st.drag = null;
      return this.applyDrag();
    }
    const d = this.st.drag;
    // The pointer moved within the same lot: the picture stands, and no frame is drawn.
    if (d && d.node === node && d.x === target.x && d.z === target.z && d.state === state && d.lots === lots) return;
    this.st.drag = { node, x: target.x, z: target.z, state, lots };
    this.applyDrag();
  }

  planPreview(plan: PlanPreview | null, options: { glide?: boolean } = {}): void {
    const index = this.st.index;
    if (!index) return;
    // The same plan again: the picture stands, and no frame is drawn.
    if (samePlan(this.st.plan, plan)) return;
    // A place that settled: its ghost glides there from where it stands now (also from the middle of a glide).
    const from = this.st.plan && this.st.planGlide ? glidePlan(this.st.planGlide.from, this.st.plan, this.glideShare(performance.now())) : this.st.plan;
    this.st.planGlide = options.glide && from && plan && this.host.canAnimate() && this.st.picture === null && plansGlide(from, plan) ? { from, t0: performance.now() } : null;
    this.st.plan = plan;
    this.st.planPic = planPicture(index.city, this.st.planGlide && plan ? glidePlan(this.st.planGlide.from, plan, 0) : plan);
    if (!this.st.planPic) {
      this.st.plan = null;
      this.st.planGlide = null;
    }
    this.applyPreview();
  }

  /** How far a gliding ghost has come, 0 to 1, eased at both ends. */
  private glideShare(now: number): number {
    const t = this.st.planGlide ? Math.min(1, Math.max(0, (now - this.st.planGlide.t0) / PLAN_GLIDE_MS)) : 1;
    return t * t * (3 - 2 * t);
  }

  /** Moves a gliding ghost on. Returns true while it is on its way: the next frame shows it further. */
  updatePlanGlide(now: number): boolean {
    const { planGlide, plan, index } = this.st;
    if (!planGlide || !plan || !index) return false;
    const k = this.glideShare(now);
    if (k >= 1) this.st.planGlide = null;
    this.st.planPic = planPicture(index.city, glidePlan(planGlide.from, plan, k));
    this.applyPreview();
    return this.st.planGlide !== null;
  }

  setLotMarks(marks: ReadonlyArray<LotMark> | null): void {
    const index = this.st.index;
    if (!index) return;
    const next = lotMarks(index.city, marks);
    if (next.length === 0 && this.st.lensMarks.length === 0) return;
    this.st.lensMarks = next;
    this.st.dragLayer?.set(this.st.shown, this.st.lensMarks, (node) => this.host.colorOfNode(node));
    this.host.invalidate();
  }

  /** Builds the picture of the drag anew and shows it; buildings it shows as ghosts leave their places. */
  private applyDrag(): void {
    const { index, drag } = this.st;
    const picture = index && drag ? dragPicture(index.city, drag.node, drag, drag.state, drag.lots) : null;
    if (!picture) this.st.drag = null;
    this.st.picture = picture;
    this.applyPreview();
  }

  /**
   * Hands the layer the one picture on screen: that of a drag while one runs (the user holds a building in the
   * hand), else that of the plan. Buildings a picture shows as ghosts leave their places, and its words go to the
   * labels.
   */
  private applyPreview(): void {
    const shown = this.st.picture ? pictureOfDrag(this.st.picture) : this.st.planPic;
    const words = (this.st.shown?.labels.length ?? 0) + (shown?.labels.length ?? 0) > 0;
    this.st.shown = shown;
    const hidden = shown?.hidden ?? [];
    const changed = hidden.length !== this.st.dragHidden.length || hidden.some((n, k) => n !== this.st.dragHidden[k]);
    this.st.dragHidden = hidden;
    if (changed) {
      this.host.applyStates(true);
      this.st.viewDirty = true;
      this.st.labelsStale = true;
    }
    if (words) this.host.applyArcLabels();
    this.st.dragLayer?.set(shown, this.st.lensMarks, (node) => this.host.colorOfNode(node));
    this.host.invalidate();
  }
}
