/**
 * Previews and marks handed to the 2D map: the agent's trail and the mark of pointing (and whether they pulse), the
 * agents and their tool calls at the airport, drags and plans, frames of a lens on lots, marks on signs, building sites.
 */

import type { AgentCall, AgentPresence } from "../../airport.js";
import { sitePicture, type ConstructionSites } from "../../construction.js";
import type { SignMark } from "../../labels-layout.js";
import { dragPicture, type GroundLot } from "../../lots.js";
import { planPicture, samePlan, type PlanPreview } from "../../plan.js";
import { pointerTarget, samePointer, type PointerTarget } from "../../pointer-mark.js";
import { lotMarks } from "../../preview.js";
import { trailPulses, type TrailPicture } from "../../trail.js";
import type { DragPreviewState, LotMark } from "../../types.js";
import type { FlatHost } from "./host.js";
import type { MapState } from "./state.js";

/** The trail pulses, and the mark of pointing pings, only while a frame of the map takes less than this. */
const PULSE_FROM_MS = 8;

/** What this part reads and calls of the renderer and its other parts (`host.ts`). */
export type FlatMarksHost = Pick<
  FlatHost,
  | "applyPreview"
  | "canAnimate"
  | "invalidate"
  | "lastFrameMs"
>;

/** Previews and marks. */
export class FlatMarks {
  constructor(
    private readonly map: MapState,
    private readonly host: FlatMarksHost,
  ) {}

  setTrail(trail: TrailPicture | null): void {
    if (trail === null && this.map.trail === null) return;
    this.map.trail = trail;
    if (trail === null) this.map.trailDrawn = { prints: 0, floors: 0, glows: 0 };
    this.host.invalidate();
  }

  /** Pulse only where it costs little: motion wanted, the window seen, and a frame of the map that is quick. */
  get mayPulse(): boolean {
    return (trailPulses(this.map.trail) || this.pointerTarget() !== null) && this.host.canAnimate() && this.host.lastFrameMs < PULSE_FROM_MS;
  }

  /** The ping of the pointer's mark, under the rule of the trail's pulse. */
  get mayPing(): boolean {
    return this.pointerTarget() !== null && this.host.canAnimate() && this.host.lastFrameMs < PULSE_FROM_MS;
  }

  /** What the mark of `setPointer` stands on now: nothing for a hidden node. */
  pointerTarget(): PointerTarget | null {
    return pointerTarget(this.map.index?.city ?? null, this.map.drawnStates, this.map.pointerNode);
  }

  setPointer(node: number | null): void {
    const next = node !== null && Number.isInteger(node) ? node : null;
    if (next === this.map.pointerNode) return;
    this.map.pointerNode = next;
    // Painted over the map: no picture of the city is painted anew, one frame shows it.
    if (!samePointer(this.map.pointerDrawn, this.pointerTarget())) this.host.invalidate();
  }

  setAgents(agents: readonly AgentPresence[]): void {
    this.map.agents = agents.map((a) => ({ name: String(a.name), working: a.working === true }));
    // On the map aircraft stand at their gates or are gone at once: nothing moves by itself.
    this.map.traffic?.set(this.map.agents, performance.now(), false);
    this.watchAirport();
    this.host.invalidate();
  }

  setAgentCalls(calls: readonly AgentCall[]): void {
    this.map.agentCalls = calls.map((c) => ({ id: String(c.id), agent: String(c.agent), name: String(c.name), running: c.running === true }));
    // On the map a small aircraft stands on its pad while its agent calls tools, and a while after: nothing flies.
    this.map.traffic?.setCalls(this.map.agentCalls, performance.now(), false);
    this.watchAirport();
    this.host.invalidate();
  }

  /** Draws again at the time the airport changes by itself: a small aircraft that stood after its calls is gone. */
  watchAirport(): void {
    clearTimeout(this.map.airportWake);
    const at = this.map.traffic?.wakeAt ?? Infinity;
    if (!Number.isFinite(at)) return;
    this.map.airportWake = setTimeout(() => {
      this.map.traffic?.update(performance.now());
      this.watchAirport();
      this.host.invalidate();
    }, Math.max(0, at - performance.now()) + 30);
  }

  dragPreview(node: number, target: { x: number; z: number } | null, state: DragPreviewState = "ok", lots?: ReadonlyArray<GroundLot>): void {
    const index = this.map.index;
    if (!index) return;
    if (target === null) {
      if (!this.map.drag) return;
      this.map.drag = null;
      this.map.dragPic = null;
      return this.host.applyPreview();
    }
    const d = this.map.drag;
    if (d && d.node === node && d.x === target.x && d.z === target.z && d.state === state && d.lots === lots) return;
    this.map.drag = { node, x: target.x, z: target.z, state, lots };
    this.map.dragPic = dragPicture(index.city, node, target, state, lots);
    if (!this.map.dragPic) this.map.drag = null;
    this.host.applyPreview();
  }

  planPreview(plan: PlanPreview | null): void {
    const index = this.map.index;
    if (!index || samePlan(this.map.plan, plan)) return;
    this.map.plan = plan;
    this.map.planPic = planPicture(index.city, plan);
    if (!this.map.planPic) this.map.plan = null;
    this.host.applyPreview();
  }

  setLotMarks(marks: ReadonlyArray<LotMark> | null): void {
    const index = this.map.index;
    if (!index) return;
    const next = lotMarks(index.city, marks);
    if (next.length === 0 && this.map.lensMarks.length === 0) return;
    this.map.lensMarks = next;
    this.host.invalidate();
  }

  setSignMarks(marks: ReadonlyMap<number, SignMark> | null): void {
    const next = marks && marks.size > 0 ? marks : null;
    if (next === null && this.map.signMarks === null) return;
    this.map.signMarks = next;
    this.host.invalidate();
  }

  setConstruction(sites: ConstructionSites | null): void {
    const index = this.map.index;
    if (!index) return;
    const some = sites !== null && (sites.buildings.length > 0 || sites.districts.length > 0);
    if (!some && !this.map.sites) return;
    this.map.sites = some ? sites : null;
    // The map shows where work goes on, not how far it has come: one picture, no courses, no workers.
    this.map.sitePic = this.map.sites ? sitePicture(index.city, this.map.sites, Date.now()) : null;
    this.host.invalidate();
  }
}
