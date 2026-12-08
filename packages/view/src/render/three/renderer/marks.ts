/**
 * The agent's trail and the mark of pointing in the 3D city, and whether they may pulse: only where a frame costs
 * little.
 */

import { reducedMotion } from "../../motion-pref.js";
import type { TrailPicture } from "../../trail.js";
import { PULSE_SLOW_FRAMES, PULSE_MAX_TRIANGLES } from "./common.js";
import type { RendererHost } from "./host.js";
import type { RendererState } from "./state.js";

/** What this part reads and calls of the renderer and its other parts (`host.ts`). */
export type ThreeMarksHost = Pick<
  RendererHost,
  | "applyPointer"
  | "invalidate"
>;

/** The agent's trail and the mark of pointing. */
export class ThreeMarks {
  constructor(
    private readonly st: RendererState,
    private readonly host: ThreeMarksHost,
  ) {}

  setTrail(trail: TrailPicture | null): void {
    if (trail === null && this.st.trail === null) return;
    this.st.trail = trail;
    // A new picture may pulse again, also after frames that were too slow.
    this.st.slowPulseFrames = 0;
    this.st.trailLayer?.set(trail, this.st.drawnStates);
    this.host.invalidate();
  }

  /** Pulse only where it costs little: seen, motion wanted, above the lowest level, and a city that draws quickly. */
  get mayPulse(): boolean {
    return (this.st.trailLayer?.pulsing ?? false) && this.pulseCheap;
  }

  /** The ping of the pointer's mark runs under the same rule as the pulse of the trail; without it the ring stands. */
  get mayPing(): boolean {
    return (this.st.pointerLayer?.target ?? null) !== null && this.pulseCheap;
  }

  private get pulseCheap(): boolean {
    return this.st.onScreen && !this.st.bench && this.st.level > 1 && !reducedMotion() && this.st.slowPulseFrames < PULSE_SLOW_FRAMES && this.st.triangles < PULSE_MAX_TRIANGLES;
  }

  setPointer(node: number | null): void {
    const next = node !== null && Number.isInteger(node) ? node : null;
    if (next === this.st.pointerNode) return;
    this.st.pointerNode = next;
    // A new mark may ping again, also after frames that were too slow.
    this.st.slowPulseFrames = 0;
    if (this.host.applyPointer()) this.host.invalidate();
  }
}
