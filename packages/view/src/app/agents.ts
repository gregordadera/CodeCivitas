/**
 * Which agents are connected and whether they work, as the view can tell without new data from the server. Pure
 * logic; the renderer shows it at the airport (`render/airport.ts`).
 *
 * - **Connected.** The server names the agent it talks to in `hello` and again in `agent` whenever it comes or goes
 *   (`ViewApp.agent`). It is connected while this view is connected to the server and the server named one.
 * - **Working.** A server that says so in `hello` (`activity`) signals every tool call of the agent
 *   (`agent.activity`); the agent counts as working for `SIGNAL_WORKING_MS` after the last one. With an older server
 *   it counts as working for `WORKING_MS` after a scene of its own arrived, whether the view applied it or held it
 *   back as a suggestion.
 */

import type { AgentPresence } from "../render/airport.js";
import { messages } from "../i18n/i18n.js";

const m = messages("agents", {
  connected: { en: "{name} · connected", de: "{name} · verbunden" },
  since: { en: "{name} · connected since {time}", de: "{name} · verbunden seit {time}" },
  sinceBefore: { en: "{name} · connected since before {time}", de: "{name} · schon vor {time} verbunden" },
  callsRun: {
    en: { one: "{name} · {count} tool call, still running", other: "{name} · {count} tool calls, {running} still running" },
    de: { one: "{name} · {count} Werkzeugaufruf, läuft noch", other: "{name} · {count} Werkzeugaufrufe, {running} laufen noch" },
  },
  callsOneRuns: {
    en: { one: "{name} · {count} tool call, still running", other: "{name} · {count} tool calls, one still running" },
    de: { one: "{name} · {count} Werkzeugaufruf, läuft noch", other: "{name} · {count} Werkzeugaufrufe, einer läuft noch" },
  },
  callsDone: {
    en: { one: "{name} · {count} tool call, finished", other: "{name} · {count} tool calls, all finished" },
    de: { one: "{name} · {count} Werkzeugaufruf, beendet", other: "{name} · {count} Werkzeugaufrufe, alle beendet" },
  },
});

/**
 * How long an agent counts as working after its last scene: 20 seconds.
 *
 * A scene is one call of a tool. Between two calls the agent reads the report and decides what to show next,
 * which takes a few seconds up to about a quarter of a minute. With 20 seconds the light stays on through a row
 * of scenes instead of going out between them, and it goes out soon after the last one: well before somebody who
 * waits for the answer would call the agent idle. Much shorter and the light flickers between two calls; much
 * longer and it claims work that is over.
 */
export const WORKING_MS = 20_000;

/**
 * How long an agent counts as working after the last signal of the server (`agent.activity`, one per tool call,
 * at most one a second): 8 seconds.
 *
 * The signal comes with every call, reading ones too, so the gaps are those between two calls of one task: the agent
 * reads the answer and writes the next call, which takes about two to eight seconds. With 8 seconds the light stays
 * on through a row of calls and goes out soon after the last one; while the agent only writes its answer or works
 * with other tools, it is not working with the city, and the light says so. The server sends the last call of a
 * burst too, so the 8 seconds start at the true end.
 */
export const SIGNAL_WORKING_MS = 8_000;

/**
 * Remembers when the agent last showed work. Times are milliseconds of a clock that only runs forward. A server that
 * signals every tool call (`hello.activity`) is followed by its signals; with an older one the scenes of the agent
 * are the only sign, and the 20-second rule holds.
 */
export class AgentActivity {
  private last = -Infinity;
  private signals = false;

  /** The server says whether it signals tool calls; then a scene alone no longer counts, its call already did. */
  useSignals(on: boolean): void {
    if (on === this.signals) return;
    this.signals = on;
    this.last = -Infinity;
  }

  /** The server signalled a tool call of the agent. */
  signal(now: number): void {
    this.signals = true;
    this.last = now;
  }

  /** A scene of the agent arrived: applied, or held back as a suggestion. Counts only without signals. */
  sceneArrived(now: number): void {
    if (!this.signals) this.last = now;
  }

  private get span(): number {
    return this.signals ? SIGNAL_WORKING_MS : WORKING_MS;
  }

  working(now: number): boolean {
    return now - this.last < this.span;
  }

  /** Milliseconds until `working` turns false; 0 if the agent does not work. */
  remaining(now: number): number {
    return this.working(now) ? this.last + this.span - now : 0;
  }

  /** The agent is gone: what it did before does not count for the next one. */
  clear(): void {
    this.last = -Infinity;
  }
}

/** The agents the view knows of: the one the server named, while the view is connected to the server. */
export function presentAgents(name: string | null, connected: boolean, working: boolean): AgentPresence[] {
  return connected && name !== null && name !== "" ? [{ name, working }] : [];
}

/** What a click on a small aircraft says: whose tool calls it carries, how many, and how many still run. */
export function agentCallsLine(name: string, calls: number, running: number): string {
  return m(running <= 0 ? "callsDone" : running === 1 ? "callsOneRuns" : "callsRun", { name, count: Math.max(1, calls), running });
}

/** What a click on the aircraft of an agent says: its name and since when it has been here. */
export function agentLine(name: string, since: { at: number; seenArriving: boolean } | null, format: (at: number) => string): string {
  if (!since) return m("connected", { name });
  // An agent that was there when the window opened connected before; the window only knows since when it has seen it.
  return m(since.seenArriving ? "since" : "sinceBefore", { name, time: format(since.at) });
}
