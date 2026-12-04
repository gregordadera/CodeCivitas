/**
 * The build mode of the window: what the user changes by hand in the zoning and in the city plan.
 *
 * - `zoningInfo`: the zoning of one type or district as the window shows it, with both layers and, for a type whose
 *   kind or test project decides the form, why no form can be chosen.
 * - `setUserZoning`: changes of the user's own layer, all or none, IDs only, known forms only, no form for a type whose
 *   kind decides it. Answers with the state before and after, so the window can undo exactly.
 * - `resetUserZoning`: takes away everything the user set ("reset to rules"); the suggestions of agents stay, or go
 *   too when the user ticks it. Undo puts both layers back (`setUserZoning` with `restore` and `agents`).
 * - `swapPrecheck`, `placesAfterSwap`, `swapRefusalText`: whether two buildings may trade lots, the zoning that goes
 *   with it (a building at the square or the edge becomes normal in the same step), and why not in the words of the
 *   window.
 *
 * Pure apart from the zoning store it writes; the server lays the city out again afterwards.
 */

import {
  BUILDING_FORMS,
  buildingFormWord,
  formIsFixed,
  formOfKey,
  NodeKind,
  ZONE_PLACES,
  ZONE_RINGS,
  ZONING_FORM_KEYS,
  type MoveRefusal,
  type SwapRefusal,
  type TypeNode,
  type ZoningInfo,
  type ZoningUserChange,
  type ZoningUserLayer,
} from "@codecivitas/core";
import type { ModelStore } from "./store.js";
import { ruleOf } from "./survey.js";
import {
  simpleName,
  ZONING_REASON_MAX,
  ZoningError,
  type ZoningEntry,
  type ZoningLayer,
  type ZoningStore,
  type ZoningTarget,
} from "./zoning.js";

/**
 * Forms the user can choose: the same as an agent (`ZONING_FORM_KEYS`). Framework, kiosk and school say a fact of the
 * code (an interface, an enum, a test); a class drawn as one of them would lie about what it is.
 */
export const USER_FORM_KEYS: ReadonlySet<string> = new Set(ZONING_FORM_KEYS);
/** At most this many changes per message: far more than anyone sets by hand, and the message stays below 1 MB. */
export const USER_CHANGES_MAX = 5000;

const FIELDS = ["form", "place", "ring"] as const;
const KIND_WORDS: Record<string, string> = { interface: "an interface", enum: "an enum", delegate: "a delegate" };

function article(word: string): string {
  return /^[aeiou]/i.test(word) ? `an ${word}` : `a ${word}`;
}

/** The fields of a stored layer the window needs, without its time. */
function layerOf(layer: ZoningLayer | undefined): ZoningUserLayer | undefined {
  if (!layer) return undefined;
  const out: ZoningUserLayer = {};
  if (layer.form !== undefined) out.form = layer.form;
  if (layer.place !== undefined) out.place = layer.place;
  if (layer.ring !== undefined) out.ring = layer.ring;
  if (layer.reason) out.reason = layer.reason;
  return out;
}

/** Why the form of a type is fixed (its kind or its test project decides), or null. */
export function fixedFormReason(store: ModelStore, t: TypeNode): string | null {
  const project = store.model.projects.find((p) => p.id === t.project);
  const rule = ruleOf(t, project);
  if (!formIsFixed(rule, t.kind)) return null;
  const name = simpleName(t.qualifiedName);
  return rule.by === "test" ? `${name} is in a test project, so it stays a school.` : `${name} is ${KIND_WORDS[t.kind] ?? t.kind}, so it stays ${article(buildingFormWord(rule.form))}.`;
}

/** The type of an ID, if the model has one. */
function typeOf(store: ModelStore, id: string): TypeNode | undefined {
  return store.model.types.find((t) => t.id === id);
}

/** The zoning of one ID as the window reads it; null when the ID is neither a type nor a district of the model. */
export function zoningInfo(store: ModelStore, zoning: ZoningStore, id: string, types?: ReadonlyMap<string, TypeNode>): ZoningInfo | null {
  const entry = zoning.get(id);
  const t = types ? types.get(id) : typeOf(store, id);
  let info: ZoningInfo;
  if (t) {
    info = { id, kind: t.kind };
    const project = store.model.projects.find((p) => p.id === t.project);
    const rule = ruleOf(t, project);
    info.rule = BUILDING_FORMS[rule.form]?.key ?? "office";
    const fixed = fixedFormReason(store, t);
    if (fixed) info.fixed = fixed;
  } else {
    const node = store.nodeOf.get(id);
    if (node !== undefined && store.city.kind[node] === NodeKind.District) info = { id, kind: "district" };
    else if (entry) info = { id, kind: entry.kind };
    else return null;
  }
  return withLayers(info, entry);
}

function withLayers(info: ZoningInfo, entry: ZoningEntry | undefined): ZoningInfo {
  const user = layerOf(entry?.user);
  if (user) info.user = user;
  if (entry?.agent) {
    const agent: NonNullable<ZoningInfo["agent"]> = layerOf(entry.agent)!;
    if (entry.agent.keep) agent.keep = true;
    if (entry.agent.agent) agent.agent = entry.agent.agent;
    info.agent = agent;
  }
  return info;
}

/**
 * Writes changes of the user's layer: all of them, or none when one is bad (`ZoningError` with the reason). IDs only:
 * a type or a district of the model, or with `restore` also an entry whose target the model no longer has. A form
 * must be one the user can choose and not for a type whose kind decides it; `restore` lets through what was stored
 * before (undo, redo). With `restore`, `agents` also puts back the agents' layers an earlier answer named (undo and
 * redo of a reset that took the suggestions too), in the same step. Returns the zoning of every target before and after.
 */
export function setUserZoning(store: ModelStore, zoning: ZoningStore, raw: unknown, restore: boolean, agents?: unknown): { before: ZoningInfo[]; after: ZoningInfo[] } {
  if (agents !== undefined && !restore) throw new ZoningError("Only undo and redo put back the layers of agents.");
  const types = new Map(store.model.types.map((t) => [t.id, t]));
  const agentLayers = agents === undefined ? [] : agentRestores(store, zoning, agents, types);
  if (!Array.isArray(raw) || (raw.length === 0 && agentLayers.length === 0)) throw new ZoningError("Give at least one change.");
  if (raw.length > USER_CHANGES_MAX) throw new ZoningError(`At most ${USER_CHANGES_MAX} changes at once.`);
  const planned: { target: ZoningTarget; change: ZoningUserChange }[] = [];
  for (const c of raw as unknown[]) {
    if (!c || typeof c !== "object") throw new ZoningError("A change is an object with a target.");
    const change = c as Record<string, unknown>;
    const id = change.target;
    if (typeof id !== "string" || id === "") throw new ZoningError("A change needs the ID of a type or district.");
    const t = types.get(id);
    const node = store.nodeOf.get(id);
    const entry = zoning.get(id);
    let target: ZoningTarget;
    if (t) target = { id, name: t.qualifiedName, kind: t.kind };
    else if (node !== undefined && store.city.kind[node] === NodeKind.District) target = { id, name: store.label(id), kind: "district" };
    else if (restore && entry) target = { id, name: entry.name, kind: entry.kind };
    else throw new ZoningError(`"${id}" is neither a type nor a district of the model. Use an ID.`);
    const district = target.kind === "district";
    const shown = district ? target.name : simpleName(target.name);
    const out: ZoningUserChange = { target: id };
    if (change.form !== undefined) {
      if (district) throw new ZoningError(`${shown} is a district: it takes a ring, not a form.`);
      const known = typeof change.form === "string" && formOfKey(change.form) !== undefined;
      if (!known || (!restore && !USER_FORM_KEYS.has(change.form as string))) throw new ZoningError(`Choose one of: ${[...USER_FORM_KEYS].join(", ")}.`);
      if (!restore && t) {
        const fixed = fixedFormReason(store, t);
        if (fixed) throw new ZoningError(fixed);
      }
      out.form = change.form as string;
    }
    if (change.place !== undefined) {
      if (district) throw new ZoningError(`${shown} is a district: it takes a ring, not a place.`);
      if (!(ZONE_PLACES as readonly unknown[]).includes(change.place)) throw new ZoningError(`A place is one of: ${ZONE_PLACES.join(", ")}.`);
      out.place = change.place as NonNullable<ZoningUserChange["place"]>;
    }
    if (change.ring !== undefined) {
      if (!district) throw new ZoningError(`${shown} is a building: it takes a form and a place, not a ring.`);
      if (!(ZONE_RINGS as readonly unknown[]).includes(change.ring)) throw new ZoningError(`A ring is one of: ${ZONE_RINGS.join(", ")}.`);
      out.ring = change.ring as NonNullable<ZoningUserChange["ring"]>;
    }
    if (change.clear !== undefined) {
      if (!Array.isArray(change.clear) || !change.clear.every((f) => (FIELDS as readonly unknown[]).includes(f))) throw new ZoningError(`clear lists fields: ${FIELDS.join(", ")}.`);
      out.clear = change.clear as NonNullable<ZoningUserChange["clear"]>;
    }
    if (change.reason !== undefined) {
      if (typeof change.reason !== "string" || change.reason.length > ZONING_REASON_MAX) throw new ZoningError(`A reason is a text of at most ${ZONING_REASON_MAX} characters.`);
      out.reason = change.reason;
    }
    if (out.form === undefined && out.place === undefined && out.ring === undefined && (out.clear?.length ?? 0) === 0) throw new ZoningError(`Nothing to change for ${shown}.`);
    planned.push({ target, change: out });
  }
  const ids = [...new Set([...planned.map((p) => p.target.id), ...agentLayers.map((a) => a.target.id)])];
  const kindOf = (id: string) => planned.find((p) => p.target.id === id)?.target.kind ?? agentLayers.find((a) => a.target.id === id)!.target.kind;
  const before = ids.map((id) => zoningInfo(store, zoning, id, types) ?? withLayers({ id, kind: kindOf(id) }, zoning.get(id)));
  zoning.batch(() => {
    for (const { target, change } of planned) {
      const { target: _id, ...rest } = change;
      zoning.set(target, { by: "user" }, rest);
    }
    for (const a of agentLayers) writeAgentLayer(zoning, a);
  });
  const after = ids.map((id) => zoningInfo(store, zoning, id, types) ?? { id, kind: kindOf(id) });
  return { before, after };
}

/** The checked agents' layers of `zoning.set` with `restore` (undo and redo of a reset that took the suggestions too). */
interface AgentRestore {
  target: ZoningTarget;
  layer: { form?: string; place?: string; ring?: string; keep?: true; reason?: string; agent?: string } | null;
}

function agentRestores(store: ModelStore, zoning: ZoningStore, raw: unknown, types: ReadonlyMap<string, TypeNode>): AgentRestore[] {
  if (!Array.isArray(raw)) throw new ZoningError("agents lists the agents' layers to put back.");
  if (raw.length > USER_CHANGES_MAX) throw new ZoningError(`At most ${USER_CHANGES_MAX} changes at once.`);
  const out: AgentRestore[] = [];
  for (const r of raw as unknown[]) {
    if (!r || typeof r !== "object") throw new ZoningError("An agent's layer to put back is an object with a target.");
    const item = r as Record<string, unknown>;
    const id = item.target;
    if (typeof id !== "string" || id === "") throw new ZoningError("An agent's layer needs the ID of a type or district.");
    const t = types.get(id);
    const node = store.nodeOf.get(id);
    const entry = zoning.get(id);
    let target: ZoningTarget;
    if (t) target = { id, name: t.qualifiedName, kind: t.kind };
    else if (node !== undefined && store.city.kind[node] === NodeKind.District) target = { id, name: store.label(id), kind: "district" };
    else if (entry) target = { id, name: entry.name, kind: entry.kind };
    else throw new ZoningError(`"${id}" is neither a type nor a district of the model. Use an ID.`);
    if (item.layer === undefined || item.layer === null) {
      out.push({ target, layer: null });
      continue;
    }
    if (typeof item.layer !== "object") throw new ZoningError("An agent's layer is an object.");
    const l = item.layer as Record<string, unknown>;
    const district = target.kind === "district";
    const layer: NonNullable<AgentRestore["layer"]> = {};
    if (l.form !== undefined) {
      if (district || typeof l.form !== "string" || formOfKey(l.form) === undefined) throw new ZoningError("An agent's layer names a known form, for a type only.");
      layer.form = l.form;
    }
    if (l.place !== undefined) {
      if (district || !(ZONE_PLACES as readonly unknown[]).includes(l.place)) throw new ZoningError(`A place is one of: ${ZONE_PLACES.join(", ")}.`);
      layer.place = l.place as string;
    }
    if (l.ring !== undefined) {
      if (!district || !(ZONE_RINGS as readonly unknown[]).includes(l.ring)) throw new ZoningError(`A ring is one of: ${ZONE_RINGS.join(", ")}.`);
      layer.ring = l.ring as string;
    }
    if (l.keep !== undefined && l.keep !== false) {
      if (l.keep !== true || district || layer.form !== undefined) throw new ZoningError("keep is true, for a type without a form.");
      layer.keep = true;
    }
    if (l.reason !== undefined) {
      if (typeof l.reason !== "string" || l.reason.length > ZONING_REASON_MAX) throw new ZoningError(`A reason is a text of at most ${ZONING_REASON_MAX} characters.`);
      layer.reason = l.reason;
    }
    if (l.agent !== undefined) {
      if (typeof l.agent !== "string" || l.agent.length > 60) throw new ZoningError("The name of an agent is a text of at most 60 characters.");
      layer.agent = l.agent;
    }
    const empty = layer.form === undefined && layer.place === undefined && layer.ring === undefined && !layer.keep;
    out.push({ target, layer: empty ? null : layer });
  }
  return out;
}

/** Puts an agent's layer back as it was named: what it had goes, then what it said is written under its name. */
function writeAgentLayer(zoning: ZoningStore, r: AgentRestore): void {
  if (zoning.get(r.target.id)?.agent) zoning.set(r.target, { by: "agent" }, { clear: [...FIELDS] });
  const l = r.layer;
  if (!l) return;
  const { agent, ...change } = l;
  zoning.set(r.target, { by: "agent", agent: agent ?? null }, change);
}

/**
 * Takes the user's layer away from every entry ("reset to rules"); the suggestions of agents stay and count
 * again where the user had chosen. With `agent` the suggestions of agents go too and the rules decide everywhere.
 * Only entries of types and districts the model has: an entry of a type the model no longer has shows nowhere, and
 * undo could not name its target. Returns the zoning of every target it touched, before (both layers) and after.
 */
export function resetUserZoning(store: ModelStore, zoning: ZoningStore, options: { agent?: boolean } = {}): { before: ZoningInfo[]; after: ZoningInfo[] } {
  const types = new Map(store.model.types.map((t) => [t.id, t]));
  const inModel = (e: ZoningEntry) => types.has(e.target) || (e.kind === "district" && store.nodeOf.has(e.target));
  const mine = zoning.list().filter((e) => (e.user || (options.agent && e.agent)) && inModel(e));
  const info = (e: ZoningEntry) => zoningInfo(store, zoning, e.target, types) ?? withLayers({ id: e.target, kind: e.kind }, zoning.get(e.target));
  const before = mine.map(info);
  zoning.batch(() => {
    for (const e of mine) {
      const target = { id: e.target, name: e.name, kind: e.kind };
      if (e.user) zoning.set(target, { by: "user" }, { clear: [...FIELDS] });
      if (options.agent && e.agent) zoning.set(target, { by: "agent" }, { clear: [...FIELDS] });
    }
  });
  const after = mine.map((e) => zoningInfo(store, zoning, e.target, types) ?? { id: e.target, kind: e.kind });
  return { before, after };
}

/** The place in force for a type: the user's, else the agent's, else normal. */
function placeOf(zoning: ZoningStore, id: string): string {
  const e = zoning.get(id);
  return e?.user?.place ?? e?.agent?.place ?? "normal";
}

/**
 * Why two buildings may not trade lots, before the plan is asked: both must be types of the model. Null when the
 * plan may decide. A building at the square or the edge may swap: `placesAfterSwap` sets it to normal.
 */
export function swapPrecheck(store: ModelStore, a: unknown, b: unknown): string | null {
  if (typeof a !== "string" || typeof b !== "string") return "Name two buildings by their IDs.";
  for (const id of [a, b]) if (!typeOf(store, id)) return `"${id}" is not a building of the model.`;
  return null;
}

/**
 * The zoning that goes with a swap or a move: a building the zoning puts at the square or the edge would go
 * back there with the next layout, so its place becomes normal in the user's layer, in the same step. `restore`
 * (undo, redo of such a step) instead puts the user's layer back as an earlier answer named it. All or none, like
 * `setUserZoning`; call it once the plan has agreed and keep the plan only when it returns.
 */
export function placesAfterSwap(store: ModelStore, zoning: ZoningStore, ids: readonly string[], restore: unknown): { before: ZoningInfo[]; after: ZoningInfo[] } {
  if (restore !== undefined) {
    if (!Array.isArray(restore)) throw new ZoningError("restore lists changes of the user's layer.");
    return restore.length === 0 ? { before: [], after: [] } : setUserZoning(store, zoning, restore, true);
  }
  const off = [...new Set(ids)].filter((id) => placeOf(zoning, id) !== "normal");
  if (off.length === 0) return { before: [], after: [] };
  return setUserZoning(store, zoning, off.map((target) => ({ target, place: "normal" })), false);
}

/** What the window says when the plan refuses a move to another lot (`moveLot`). */
export function moveRefusalText(store: ModelStore, id: string, why: MoveRefusal): string {
  const name = simpleName(typeOf(store, id)?.qualifiedName ?? store.label(id));
  switch (why) {
    case "same":
      return `${name} stands there already.`;
    case "unknown":
    case "not-buildings":
      return "Only a building can move to another lot.";
    case "other-district":
      // Across the border it is a proposal for the agent.
      return `That lot lies in another district. Moving ${name} there moves the class to another namespace: a proposal for your agent, not a move.`;
    case "outside":
      return `${name} can move only within the building land of its district.`;
    case "occupied":
      return `That lot is taken or too close to another building; ${name} keeps its lot. A building of the same size there swaps with it.`;
  }
}

/** What the window says when the plan refuses a trade of lots (`swapLots`). */
export function swapRefusalText(store: ModelStore, a: string, b: string, why: SwapRefusal): string {
  const name = (id: string) => simpleName(typeOf(store, id)?.qualifiedName ?? store.label(id));
  switch (why) {
    case "same":
      return "Choose another building to swap with.";
    case "unknown":
    case "not-buildings":
      return "Only two buildings can swap their lots.";
    case "other-district":
      // Across the border it is a proposal for the agent; the window offers to make one.
      return `${name(b)} stands in another district. Moving ${name(a)} there moves the class to another namespace: a proposal for your agent, not a swap.`;
    case "other-footprint":
      return `${name(a)} and ${name(b)} have different footprints; only buildings of the same size can swap their lots.`;
  }
}
