/**
 * What the user did in the build mode since the agent last looked: swaps of lots, moves to a free
 * lot and "reset to rules", with or without the agents' suggestions. `codecivitas_look` gives one short line per kind
 * and then counts them as read, so the agent learns that its suggestions are gone without asking.
 *
 * Undo takes back what it undoes, by the effect rather than by the request, because the window's undo and redo are
 * plain requests (`restore`):
 * - A swap is undone by the same swap: a pair swapped twice is as before and is not named.
 * - A move remembers the corner the building first left; a building back on it is not named.
 * - A reset remembers which targets lost the user's layer and which lost the agents'; undo (`zoning.set` with
 *   `restore`) puts layers back and they no longer count, redo takes them away again and they count again. A restore
 *   on a target the reset did not touch is the undo of a single change and is not a reset.
 *
 * What `look` said stays known (`take`): an undo after it is named as an undo ("undid 1 swap you were told of"), not
 * as a new change and not left out. The lines say what changed against what the agent was told last.
 *
 * Pure: the server feeds it after a request succeeded; nothing here reads the zoning or the plan.
 */

import type { ZoningInfo } from "@codecivitas/core";

/** Pairs or buildings named in full in a line; the rest are counted. */
const NAMES_MAX = 3;

type Corner = { x: number; z: number };

const near = (a: Corner, b: Corner) => Math.abs(a.x - b.x) < 0.5 && Math.abs(a.z - b.z) < 0.5;

export class BuildLog {
  /** Pairs swapped an odd number of times, by "a\nb" with a < b. */
  private swaps = new Map<string, [string, string]>();
  /** Buildings moved: the corner they first left and where they are now. */
  private moves = new Map<string, { from: Corner; at: Corner }>();
  /** Targets a reset took the user's layer from: true while it is still gone. */
  private userTaken = new Map<string, boolean>();
  /** Targets a reset took the agents' layer from, with the agent's name when it gave one: `gone` while still gone. */
  private agentTaken = new Map<string, { gone: boolean; agent?: string }>();
  /** Resets since the last look, with and without the agents' suggestions. */
  private resets = { user: 0, agent: 0 };
  /** What the last `look` was told: the swapped pairs, where moved buildings stood, the layers a reset had taken. */
  private told = { swaps: new Map<string, [string, string]>(), moves: new Map<string, Corner>(), user: new Set<string>(), agent: new Map<string, string | undefined>() };

  /** Two buildings traded lots (`lots.swap`, or `lots.move` onto a building of the same footprint). */
  swapped(a: string, b: string): void {
    const [x, y] = a < b ? [a, b] : [b, a];
    const key = `${x}\n${y}`;
    if (this.swaps.has(key)) this.swaps.delete(key);
    else this.swaps.set(key, [x, y]);
  }

  /** A building moved to a free lot (`lots.move`): from the corner it left to the new one. */
  moved(id: string, from: Corner, to: Corner): void {
    const known = this.moves.get(id);
    const first = known ? known.from : from;
    if (near(first, to)) this.moves.delete(id);
    else this.moves.set(id, { from: first, at: to });
  }

  /** "Reset to rules" (`zoning.reset`): `before` as the answer names it, `agent` when the suggestions went too. */
  reset(before: readonly ZoningInfo[], agent: boolean): void {
    if (before.length === 0) return;
    if (agent) this.resets.agent++;
    else this.resets.user++;
    for (const e of before) {
      // A layer this reset takes was there again: whatever the agent was told about it before, this is news.
      if (e.user) {
        this.userTaken.set(e.id, true);
        this.told.user.delete(e.id);
      }
      if (agent && e.agent) {
        this.agentTaken.set(e.id, e.agent.agent ? { gone: true, agent: e.agent.agent } : { gone: true });
        this.told.agent.delete(e.id);
      }
    }
  }

  /** `zoning.set` with `restore` (undo or redo): `after` as the answer names it. Only targets of a reset count. */
  restored(after: readonly ZoningInfo[]): void {
    for (const e of after) {
      if (this.userTaken.has(e.id)) this.userTaken.set(e.id, e.user === undefined);
      const a = this.agentTaken.get(e.id);
      if (a) a.gone = e.agent === undefined;
    }
  }

  /**
   * The lines for `look`, one per kind, in the user's words; `name` gives the short name of a building, `agent` the
   * agent that reads them (its suggestions are "yours"). Changes against what the last `look` was told, undo included.
   */
  lines(name: (id: string) => string, agent: string | null): string[] {
    const out: string[] = [];
    const listed = (items: string[]) => `${items.slice(0, NAMES_MAX).join("; ")}${items.length > NAMES_MAX ? `; and ${items.length - NAMES_MAX} more` : ""}`;
    const pairs = (list: [string, string][]) => list.map(([a, b]) => `${name(a)} and ${name(b)}`);
    const swaps = [...this.swaps].filter(([key]) => !this.told.swaps.has(key)).map(([, pair]) => pair);
    if (swaps.length > 0) out.push(`Build mode: the user swapped the lots of ${swaps.length === 1 ? "1 pair" : `${swaps.length} pairs`} of buildings (${listed(pairs(swaps))}).`);
    const unswapped = [...this.told.swaps].filter(([key]) => !this.swaps.has(key)).map(([, pair]) => pair);
    if (unswapped.length > 0) out.push(`Build mode: the user undid ${unswapped.length === 1 ? "1 swap" : `${unswapped.length} swaps`} you were told of (${listed(pairs(unswapped))}): those buildings are back on their lots.`);
    const moves = [...this.moves].filter(([id, m]) => {
      const was = this.told.moves.get(id);
      return !was || !near(was, m.at);
    }).map(([id]) => id);
    if (moves.length > 0) out.push(`Build mode: the user moved ${moves.length === 1 ? "1 building to a free lot" : `${moves.length} buildings to free lots`} of their district (${listed(moves.map(name))}).`);
    const back = [...this.told.moves.keys()].filter((id) => !this.moves.has(id));
    if (back.length > 0) out.push(`Build mode: the user moved ${back.length === 1 ? "1 building" : `${back.length} buildings`} you were told of back to where ${back.length === 1 ? "it" : "they"} stood (${listed(back.map(name))}).`);
    const yoursOrNot = (list: (string | undefined)[]) => {
      const yours = agent !== null && list.every((a) => a === undefined || a === agent);
      return yours ? `${list.length} of your suggestions` : `${list.length} ${list.length === 1 ? "suggestion of an agent" : "suggestions of agents"}`;
    };
    const user = [...this.userTaken].filter(([id, gone]) => gone && !this.told.user.has(id)).length;
    const gone = [...this.agentTaken].filter(([id, a]) => a.gone && !this.told.agent.has(id)).map(([, a]) => a.agent);
    if (user > 0 || gone.length > 0) {
      const parts: string[] = [];
      if (user > 0) parts.push(`${user} of their own choices`);
      if (gone.length > 0) parts.push(yoursOrNot(gone));
      const kept = this.resets.agent === 0 ? "; the suggestions of agents stayed" : "";
      out.push(`Build mode: the user reset the zoning to the rules, ${parts.join(" and ")} taken away${kept}.`);
    }
    const userBack = [...this.told.user].filter((id) => this.userTaken.get(id) === false).length;
    const agentBack = [...this.told.agent].filter(([id]) => this.agentTaken.get(id)?.gone === false).map(([, a]) => a);
    if (userBack > 0 || agentBack.length > 0) {
      const parts: string[] = [];
      if (userBack > 0) parts.push(`${userBack} of their own choices`);
      if (agentBack.length > 0) parts.push(yoursOrNot(agentBack));
      out.push(`Build mode: the user undid the reset you were told of, ${parts.join(" and ")} ${userBack + agentBack.length === 1 ? "is" : "are"} back.`);
    }
    return out;
  }

  /** The lines, then they count as read: what they say is what the agent knows now. */
  take(name: (id: string) => string, agent: string | null): string[] {
    const lines = this.lines(name, agent);
    this.told = {
      swaps: new Map(this.swaps),
      moves: new Map([...this.moves].map(([id, m]) => [id, m.at])),
      user: new Set([...this.userTaken].filter(([, gone]) => gone).map(([id]) => id)),
      agent: new Map([...this.agentTaken].filter(([, a]) => a.gone).map(([id, a]) => [id, a.agent])),
    };
    // The targets of a reset stay known, so a redo after this look still counts.
    this.resets = { user: 0, agent: 0 };
    return lines;
  }

  /** Everything forgotten, also what `look` was told (another solution). */
  clear(): void {
    this.swaps.clear();
    this.moves.clear();
    this.userTaken.clear();
    this.agentTaken.clear();
    this.resets = { user: 0, agent: 0 };
    this.told = { swaps: new Map(), moves: new Map(), user: new Set(), agent: new Map() };
  }
}
