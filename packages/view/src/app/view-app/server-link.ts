/**
 * The link of the view app (`ViewApp`) to the server: the connection, the view that leads, the status of the model and
 * the agent at the airport (whether it is connected and works).
 */

import type { ModelStatus } from "@codecivitas/core";
import type { ServerLost } from "../../bridge/types.js";
import { AgentActivity, presentAgents } from "../agents.js";
import { layerStyleOf, type LayerStyle } from "../status-fields.js";
import type { ViewAppHost } from "./host.js";

/** What this part reads and calls of the view app and its other parts (`host.ts`). */
export type ServerLinkHost = Pick<
  ViewAppHost,
  | "firstStart"
  | "monotonic"
  | "now"
  | "renderer"
>;

export class ServerLink {
  modelStatus: ModelStatus = { state: "none", solution: null };
  viewId: string | null = null;
  generationNo = 0;
  agentName: string | null = null;
  /**
   * The agent at the airport (`agents.ts`): whether a `hello` of the server came over the connection that is open,
   * when its last scene arrived, and since when this view has known it (`seenArriving`: it came while the window
   * was open; else it was there before).
   */
  helloCount = 0;
  linked = false;
  readonly activity = new AgentActivity();
  private agentKnown: { name: string; at: number; seenArriving: boolean } | null = null;
  workTimer: ReturnType<typeof setTimeout> | undefined;
  leading = true;
  private suspended = false;
  online = false;
  /** The connection was open once: a closed one since then is a drop, not the start. */
  everOnline = false;
  lost: ServerLost | null = null;
  /** When the phase of the model status began (`statusPhase`), ms since 1970. */
  statusSinceAt: number | null = null;

  constructor(private readonly host: ServerLinkHost) {}

  get status(): ModelStatus {
    return this.modelStatus;
  }

  /** The layer direction the server holds for the solution ("auto" when the status does not say). */
  get layerStyle(): LayerStyle {
    return layerStyleOf(this.modelStatus);
  }

  /** When the phase of the status began (waiting for the agent, a relayout …), ms since 1970; null before any. */
  get statusSince(): number | null {
    return this.statusSinceAt;
  }

  get connected(): boolean {
    return this.online;
  }

  /** The connection dropped and is not back yet: what is sent now goes nowhere (the bridge drops it). */
  get offline(): boolean {
    return this.everOnline && !this.online;
  }

  /** The server is gone for more than a moment, and why (`ServerLost`); null while connected or still just retrying. */
  get serverLost(): ServerLost | null {
    return this.online ? null : this.lost;
  }

  get isLeading(): boolean {
    return this.leading;
  }

  /** Display name of the agent the server talks to ("Claude", "OpenCode", "Codex"); null when unknown. */
  get agent(): string | null {
    return this.agentName;
  }

  /**
   * Since when this view has known the agent that is connected (wall clock), or null without one. `seenArriving`
   * is false for an agent that was there when the window opened: it connected some time before.
   */
  get agentSince(): { at: number; seenArriving: boolean } | null {
    return this.agentKnown ? { at: this.agentKnown.at, seenArriving: this.agentKnown.seenArriving } : null;
  }

  /** True while the agent counts as working: a scene of its own arrived a moment ago (`WORKING_MS`). */
  get agentWorking(): boolean {
    return this.agentKnown !== null && this.activity.working(this.host.monotonic());
  }

  get generation(): number {
    return this.generationNo;
  }

  /**
   * Tells the renderer which agents are connected and whether they work, for the airport. Asks again when the
   * time an agent counts as working runs out.
   */
  syncAgents(transition: "fly" | "cut"): void {
    const now = this.host.monotonic();
    const agents = presentAgents(this.agentName, this.linked, this.activity.working(now));
    const name = agents[0]?.name ?? null;
    if (name !== (this.agentKnown?.name ?? null)) {
      this.agentKnown = name === null ? null : { name, at: this.host.now(), seenArriving: transition === "fly" };
      // What the agent before did says nothing about this one.
      if (name === null) this.activity.clear();
    }
    this.host.renderer.setAgents?.(agents, transition);
    clearTimeout(this.workTimer);
    const left = this.activity.remaining(now);
    if (agents.length > 0 && left > 0) {
      this.workTimer = setTimeout(() => this.syncAgents("fly"), left + 20);
      // Under Node (tests) a light that is still on must not keep the process alive.
      (this.workTimer as { unref?: () => void }).unref?.();
    }
  }

  setLeading(leading: boolean): void {
    this.leading = leading;
    if (!leading) this.host.firstStart.cancel();
    if (!leading && !this.suspended) {
      this.host.renderer.suspend();
      this.suspended = true;
    } else if (leading && this.suspended) {
      this.host.renderer.resume();
      this.suspended = false;
    }
  }
}
