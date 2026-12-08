/**
 * The agents of the 3D city and their tool calls: the aircraft at the airport in the land beyond the land, brought to
 * the time of each frame.
 */

import type { AgentCall, AgentPresence } from "../../airport.js";
import { reducedMotion } from "../../motion-pref.js";
import type { RendererHost } from "./host.js";
import type { RendererState } from "./state.js";

/** What this part reads and calls of the renderer and its other parts (`host.ts`). */
export type ThreeAgentsHost = Pick<
  RendererHost,
  | "applyAgentTags"
  | "canAnimate"
  | "invalidate"
>;

/** The agents at the airport. */
export class ThreeAgents {
  constructor(
    private readonly st: RendererState,
    private readonly host: ThreeAgentsHost,
  ) {}

  setAgents(agents: readonly AgentPresence[], transition: "fly" | "cut" = "fly"): void {
    this.st.agents = agents.map((a) => ({ name: String(a.name), working: a.working === true }));
    if (!this.st.traffic) return;
    const now = performance.now();
    this.st.traffic.setStill(this.airportStill, now);
    // Without frames nothing lands: aircraft then stand at their gates, or are gone, at once.
    this.st.traffic.set(this.st.agents, now, transition === "fly" && this.host.canAnimate() && !this.plainAirport);
    this.host.invalidate();
  }

  setAgentCalls(calls: readonly AgentCall[], transition: "fly" | "cut" = "fly"): void {
    this.st.agentCalls = calls.map((c) => ({ id: String(c.id), agent: String(c.agent), name: String(c.name), running: c.running === true }));
    if (!this.st.traffic) return;
    const now = performance.now();
    this.st.traffic.setStill(this.airportStill, now);
    this.st.traffic.setCalls(this.st.agentCalls, now, transition === "fly" && this.host.canAnimate());
    this.host.invalidate();
  }

  /** The lowest graphics level shows the airport without motion: surfaces and plain aircraft at their gates. */
  get plainAirport(): boolean {
    return this.st.level === 1;
  }

  /** Nothing moves at the airport by itself: motion is reduced, or the graphics level is the lowest. */
  get airportStill(): boolean {
    return this.plainAirport || reducedMotion();
  }

  /**
   * Brings the aircraft to the time of this frame and hands what changed to the layers. Returns true while the
   * next frame shows something new: an aircraft moves or a light changes, where it can be seen.
   */
  updateAirport(now: number): boolean {
    const { traffic, airport } = this.st;
    if (!traffic || !airport) return false;
    traffic.setStill(this.airportStill, now);
    const busy = traffic.update(now);
    if (traffic.wakeAt !== this.st.airportWakeAt) {
      // A small aircraft that only stands needs no frames; the one in which it is gone is asked for.
      clearTimeout(this.st.airportWake);
      this.st.airportWakeAt = traffic.wakeAt;
      if (Number.isFinite(traffic.wakeAt)) {
        this.st.airportWake = setTimeout(() => {
          this.st.airportWakeAt = Infinity;
          this.host.invalidate();
        }, Math.max(0, traffic.wakeAt - now) + 30);
      }
    }
    if (traffic.version !== this.st.trafficVersion) {
      this.st.trafficVersion = traffic.version;
      airport.sync(traffic);
      if (airport.seen) this.st.dirty = true;
    }
    if (traffic.standing !== this.st.trafficStanding) {
      this.st.trafficStanding = traffic.standing;
      this.host.applyAgentTags();
    }
    return busy && airport.seen;
  }
}
