/**
 * The planning of the city by the agent: the offer in `look`, the batches of `codecivitas_survey`,
 * the check and the writing of the suggestions of `codecivitas_zone`, and the state the window shows.
 *
 * Offered, never automatic: nothing here starts by itself. `look` says once per need what is open and what it
 * would cost, and asks the agent to ask the user first; only `survey` and `zone`, which the agent calls, plan.
 *
 * Targets are IDs from the survey, never names: a namespace named like its project would resolve to the project.
 * What the user set stays: a suggestion for a field the user chose is not taken, and the answer says so.
 */

import {
  buildingFormWord,
  formIsFixed,
  formOfKey,
  NodeKind,
  ZONE_PLACES,
  ZONE_RINGS,
  type PlanningState,
} from "@codecivitas/core";
import type { ModelStore } from "./store.js";
import {
  aboutTokens,
  AGENT_FORM_KEYS,
  candidatesOf,
  planningCounts,
  ruleOf,
  surveyBatch,
  type PlanningCounts,
} from "./survey.js";
import { simpleName, ZoningError, type ZoningChange, type ZoningStore, type ZoningTarget } from "./zoning.js";

/** An agent counts as planning for this long after its last survey or suggestion. */
export const PLANNING_ACTIVE_MS = 120_000;
/** Suggestions per call. */
export const PROPOSALS_MAX = 100;
/** Lines about suggestions that were not taken, per answer. */
const REJECTED_LINES_MAX = 15;

/** One suggestion as the tool takes it; every field is checked here. */
export interface Proposal {
  id?: unknown;
  form?: unknown;
  place?: unknown;
  ring?: unknown;
  keep?: unknown;
  reason?: unknown;
}

export interface ProposeResult {
  text: string;
  /** Suggestions written (wholly or in part). */
  written: number;
}

const RING_WORDS: Record<string, string> = { core: "in the core", middle: "in the middle", edge: "at the edge" };
const PLACE_WORDS: Record<string, string> = { square: "at the square", normal: "where the layout puts it", edge: "at the edge" };
const KIND_FORMS: Record<string, string> = { interface: "an interface", enum: "an enum", delegate: "a delegate" };

function article(word: string): string {
  return /^[aeiou]/i.test(word) ? `an ${word}` : `a ${word}`;
}

function openWords(c: Pick<PlanningCounts, "openDistricts" | "openTypes">): string {
  const d = `${c.openDistricts.toLocaleString("en-US")} ${c.openDistricts === 1 ? "district" : "districts"}`;
  const t = `${c.openTypes.toLocaleString("en-US")} uncertain ${c.openTypes === 1 ? "type" : "types"}`;
  if (c.openDistricts === 0 && c.openTypes > 0) return t;
  if (c.openTypes === 0 && c.openDistricts > 0) return d;
  return `${d} and ${t}`;
}

export class CityPlanning {
  /** The agent asked for a batch in this run of the server; from then on `look` says only the numbers. */
  private surveyed = false;
  /** What was open after the agent's last survey or suggestion; more now means new types (a new analysis). */
  private knownOpen: number | null = null;
  private activeUntil = 0;

  constructor(private readonly now: () => number = Date.now) {}

  private planned(zoning: ZoningStore | null): (id: string) => boolean {
    const targets = new Set((zoning?.list() ?? []).map((e) => e.target));
    return (id) => targets.has(id);
  }

  counts(store: ModelStore, zoning: ZoningStore | null): PlanningCounts {
    return planningCounts(candidatesOf(store), this.planned(zoning));
  }

  /** What the window shows (`ModelStatus.planning`). */
  state(store: ModelStore, zoning: ZoningStore | null): PlanningState {
    const c = this.counts(store, zoning);
    return { ...c, active: this.isActive() && c.openDistricts + c.openTypes > 0 };
  }

  isActive(): boolean {
    return this.now() < this.activeUntil;
  }

  /** When the agent stops counting as planning, in ms from now; 0 when it does not plan. */
  get activeFor(): number {
    return Math.max(0, this.activeUntil - this.now());
  }

  private touch(store: ModelStore, zoning: ZoningStore | null): void {
    this.activeUntil = this.now() + PLANNING_ACTIVE_MS;
    const c = this.counts(store, zoning);
    this.knownOpen = c.openDistricts + c.openTypes;
  }

  /**
   * The lines of `look`: the offer, or the numbers while planning goes on; nothing when all is planned. `agreed`: the
   * user agreed in the window's start check that the agent plans now, so it need not ask again.
   */
  lookLines(store: ModelStore, zoning: ZoningStore | null, options: { agreed?: boolean } = {}): string[] {
    const c = this.counts(store, zoning);
    const open = c.openDistricts + c.openTypes;
    if (open === 0) return [];
    const cost = aboutTokens(c.tokens);
    const ask = (what: string) => (options.agreed ? "The user agreed in the window: start now (codecivitas_survey)." : `Ask the user before you ${what} (codecivitas_survey).`);
    if (this.surveyed && this.knownOpen !== null && open > this.knownOpen) {
      const more = open - this.knownOpen;
      return [`Planning: ${more.toLocaleString("en-US")} more open than when you last planned (a new analysis, or the user set some back); now ${openWords(c)}, ${cost}. ${ask("plan them")}`];
    }
    if (this.surveyed) return [`Planning: ${openWords(c)} open (${cost}); codecivitas_survey continues.`];
    if (c.openDistricts === c.districts && c.openTypes === c.types) {
      return [`The city is not planned yet: ${c.districts.toLocaleString("en-US")} districts, ${c.types.toLocaleString("en-US")} uncertain types, ${cost}. ${ask("start")}`];
    }
    return [`The city is partly planned: ${openWords(c)} open, ${cost}. ${ask("go on")}`];
  }

  /** One batch to plan. `district` is a district ID: only what lies inside it. */
  survey(store: ModelStore, zoning: ZoningStore | null, input: { after?: string | undefined; district?: string | undefined } = {}): string {
    let within: number | undefined;
    if (input.district !== undefined && input.district !== "") {
      const node = store.nodeOf.get(input.district);
      if (node === undefined || store.city.kind[node] !== NodeKind.District) return `"${input.district}" is not a district ID. Use an ID that starts with "~n:" from a survey, or leave district out.`;
      within = node;
    }
    this.surveyed = true;
    const batch = surveyBatch(store, candidatesOf(store), this.planned(zoning), { after: input.after, within });
    this.touch(store, zoning);
    return batch.text;
  }

  /** Checks the suggestions and writes those that may be written, as the agent, in one write of the file. */
  propose(store: ModelStore, zoning: ZoningStore, agent: string | null, proposals: readonly Proposal[]): ProposeResult {
    const types = new Map(store.model.types.map((t) => [t.id, t]));
    const projects = new Map(store.model.projects.map((p) => [p.id, p]));
    const rejected: string[] = [];
    const partly: string[] = [];
    let written = 0;
    zoning.batch(() => {
      for (const p of proposals.slice(0, PROPOSALS_MAX)) {
        const id = typeof p.id === "string" ? p.id.trim() : "";
        const no = (why: string) => rejected.push(`${id || "(no id)"}: ${why}`);
        if (id === "") {
          no("give the ID from codecivitas_survey.");
          continue;
        }
        const node = store.nodeOf.get(id);
        if (node === undefined) {
          const found = store.index.resolve(id);
          no(found.ok ? "that is a name, not an ID; use the ID from codecivitas_survey." : "not in the model now.");
          continue;
        }
        const user = zoning.get(id)?.user;
        const notes: string[] = [];
        const change: ZoningChange = {};
        let target: ZoningTarget;
        if (store.city.kind[node] === NodeKind.District) {
          if (p.form !== undefined || p.place !== undefined || p.keep !== undefined) {
            no("a district takes a ring (core, middle, edge), not a form or a place.");
            continue;
          }
          if (p.ring === undefined) {
            no("give a ring: core, middle or edge.");
            continue;
          }
          if (!(ZONE_RINGS as readonly unknown[]).includes(p.ring)) {
            no(`a ring is one of: ${ZONE_RINGS.join(", ")}.`);
            continue;
          }
          if (user?.ring) {
            no(`the user put it ${RING_WORDS[user.ring]}; that stays.`);
            continue;
          }
          change.ring = p.ring;
          target = { id, name: store.label(id), kind: "district" };
        } else {
          const t = types.get(id);
          if (!t) {
            no("neither a type nor a district.");
            continue;
          }
          const name = simpleName(t.qualifiedName);
          if (p.ring !== undefined) {
            no("a type takes a form and a place, not a ring.");
            continue;
          }
          if (p.keep !== undefined && p.keep !== true && p.keep !== false) {
            no("keep is true or left out.");
            continue;
          }
          const keep = p.keep === true;
          if (keep && p.form !== undefined) {
            no("give a form or keep, not both.");
            continue;
          }
          if (p.form !== undefined && (typeof p.form !== "string" || !AGENT_FORM_KEYS.has(p.form))) {
            no(`unknown form "${String(p.form)}"; forms: ${[...AGENT_FORM_KEYS].join(", ")}.`);
            continue;
          }
          if (p.place !== undefined && !(ZONE_PLACES as readonly unknown[]).includes(p.place)) {
            no(`a place is one of: ${ZONE_PLACES.join(", ")}.`);
            continue;
          }
          if (p.form === undefined && p.place === undefined && !keep) {
            no("give a form, keep: true or a place.");
            continue;
          }
          const rule = ruleOf(t, projects.get(t.project));
          let form = p.form as string | undefined;
          let wantsKeep = keep;
          // The kind, the test project or a stated role decides the form; the agent does not overrule it.
          if (form !== undefined || wantsKeep) {
            const fixed = formIsFixed(rule, t.kind)
              ? rule.by === "test"
                ? `${name} is in a test project; its form stays a school.`
                : `${name} is ${KIND_FORMS[t.kind] ?? t.kind}; its form stays ${article(buildingFormWord(rule.form))}.`
              : rule.by === "role" && !rule.guessed
                ? `the model states its role (${t.role?.value ?? "role"}); its form stays ${article(buildingFormWord(rule.form))}.`
                : null;
            if (fixed) {
              if (p.place === undefined) {
                no(fixed);
                continue;
              }
              notes.push(fixed);
              form = undefined;
              wantsKeep = false;
            }
          }
          if ((form !== undefined || wantsKeep) && user?.form !== undefined) {
            const word = buildingFormWord(formOfKey(user.form) ?? 0);
            if (p.place === undefined || user.place !== undefined) {
              no(`the user chose ${article(word)}${user.place ? ` ${PLACE_WORDS[user.place]}` : ""}; that stays.`);
              continue;
            }
            notes.push(`the user chose ${article(word)}; that stays.`);
            form = undefined;
            wantsKeep = false;
          }
          let place = p.place as string | undefined;
          if (place !== undefined && user?.place !== undefined) {
            if (form === undefined && !wantsKeep) {
              no(`the user put it ${PLACE_WORDS[user.place]}; that stays.`);
              continue;
            }
            notes.push(`the user put it ${PLACE_WORDS[user.place]}; that stays.`);
            place = undefined;
          }
          if (form !== undefined) change.form = form;
          if (wantsKeep) change.keep = true;
          if (place !== undefined) change.place = place;
          target = { id, name: t.qualifiedName, kind: t.kind };
        }
        const reason = typeof p.reason === "string" ? p.reason.trim() : "";
        if (reason === "" && (change.form !== undefined || change.place !== undefined || change.ring !== undefined)) {
          no("give a short reason; the user reads it in the card.");
          continue;
        }
        if (reason !== "") change.reason = reason;
        try {
          zoning.set(target, { by: "agent", agent }, change, new Date(this.now()));
          written++;
          if (notes.length > 0) partly.push(`${id}: taken in part; ${notes.join(" ")}`);
        } catch (e) {
          if (!(e instanceof ZoningError)) throw e;
          no(e.message);
        }
      }
    });
    this.touch(store, zoning);
    const given = Math.min(proposals.length, PROPOSALS_MAX);
    const lines = [`Taken ${written} of ${given}.${proposals.length > PROPOSALS_MAX ? ` Only the first ${PROPOSALS_MAX} were read; send the rest again.` : ""}`];
    const notes = [...rejected.map((r) => `Not taken: ${r}`), ...partly];
    lines.push(...notes.slice(0, REJECTED_LINES_MAX));
    if (notes.length > REJECTED_LINES_MAX) lines.push(`… and ${notes.length - REJECTED_LINES_MAX} more.`);
    const c = this.counts(store, zoning);
    const open = c.openDistricts + c.openTypes;
    lines.push(open === 0 ? "Nothing open: the city is planned." : `Open now: ${openWords(c)} (${aboutTokens(c.tokens)}).`);
    if (written > 0) lines.push("The city rebuilds in a moment.");
    return { text: lines.join("\n"), written };
  }
}
