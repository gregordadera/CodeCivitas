/**
 * The data of the lens Wiring (AICB 0.5.530.215): how each building
 * comes to life. Two sights:
 *
 * - **made** (the lifecycle of a type): who creates it, who hands it out, which types take it injected, which
 *   refer to it ("10 of 117", "none", "not known"). A building is coloured by the first that holds: created by code,
 *   provided by a factory, injected (made by the container), never made though referenced (a closer look), else other.
 * - **container** (dependency injection): the registrations of the container with their lifetime (singleton,
 *   scoped, transient, dynamic), test registrations apart, and the inject relations with the implementation the
 *   registrations bind. A relation whose registration binds something the model has no type for is `partial`, one the
 *   model says nothing for is `notKnown`, never "unbound" (a framework service, a form of registration not read).
 *
 * A hint on a typical mistake is given only when it follows from the data for sure: a singleton that takes a service
 * every registration of which is scoped (a captive dependency). Keyed registrations, factories and dynamic lifetimes
 * give no hint; `notRun` gives none at all.
 *
 * Pure functions on the model and the readers (`lifecycle.ts`, `injection.ts`); IDs are model IDs.
 */

import { injectEdgeKey, injectionLens, implementationText, serviceKeyOf, type InjectionLens } from "./injection.js";
import {
  lifecycleCountText,
  lifecycleLens,
  type LifecycleLens,
  type LifecycleList,
  type TypeLifecycleReading,
} from "./lifecycle.js";
import { ordinal } from "./lens-cycles.js";
import { LIFETIMES, type Model, type Registration } from "./model.js";

export const WIRING_SIGHTS = ["made", "container"] as const;
export type WiringSight = (typeof WIRING_SIGHTS)[number];

/** How a building is made (sight `made`), first that holds. */
export const MADE_STAGES = ["created", "provided", "injected", "neverMade", "other", "notKnown"] as const;
export type MadeStage = (typeof MADE_STAGES)[number];

/**
 * The part of a building in the container (sight `container`): a lifetime (as written, an unknown one included),
 * `mixed` (registrations with different lifetimes), `unstated` (no lifetime written), `injectedNotKnown` (taken
 * injected, no registration known: a framework service or a form not read, never "unbound"), `none` (no part), and
 * `notKnown` (the registrations were not read: `notRun`).
 */
export type ContainerStage = (typeof LIFETIMES)[number] | "mixed" | "unstated" | "injectedNotKnown" | "none" | "notKnown" | (string & {});

export interface TypeWiringFact {
  /** Absent: the model has no lifecycle for it (not known). */
  lifecycle?: TypeLifecycleReading;
  made: MadeStage;
  container: ContainerStage;
  /** Production registrations that name it as implementation, and as service (indices into `registrations`). */
  asImplementation: number[];
  asService: number[];
  /** Test registrations that name it (stubs), apart. */
  inTests: number[];
}

export type InjectWayState = "bound" | "partial" | "notKnown";

/** An inject relation: `from` takes `service` in its constructor; the registrations bind `implementations`. */
export interface InjectWay {
  from: string;
  service: string;
  /** Type IDs, at most 10. Empty with `notKnown` and with a partial relation that binds no type of the model. */
  implementations: string[];
  total: number;
  state: InjectWayState;
}

export interface CaptiveHint {
  kind: "scopedInSingleton";
  /** The singleton that takes the service. */
  consumer: string;
  service: string;
  /** Indices into `registrations`: the consumer's and the service's. */
  consumerRegistrations: number[];
  serviceRegistrations: number[];
}

export interface WiringFacts {
  /** The lifecycle part was read (`analyses.lifecycle`). */
  lifecycleRead: boolean;
  /** As `analyses.injection.verdict`; null without the part. */
  injectionVerdict: string | null;
  /** Null without the part or with `notRun` (not known, never "none"). */
  registrations: Registration[] | null;
  /** Per type ID that takes part in either sight. */
  byType: Record<string, TypeWiringFact>;
  /** Buildings per stage of each sight, over all types of the model. */
  madeCounts: Record<MadeStage, number>;
  containerCounts: Record<string, number>;
  /** Registrations per lifetime, production and tests apart; `unstated` without one. */
  lifetimes: { production: Record<string, number>; tests: Record<string, number> };
  ways: InjectWay[];
  waysCounts: Record<InjectWayState, number>;
  hints: CaptiveHint[];
  /** Most IDs listed per lifecycle bucket. */
  cap: number | null;
}

const lensCache = new WeakMap<object, { life: LifecycleLens | null; inj: InjectionLens | null }>();

function readers(model: Pick<Model, "types" | "edges" | "analyses">) {
  let r = lensCache.get(model);
  if (!r) lensCache.set(model, (r = { life: lifecycleLens(model), inj: injectionLens(model) }));
  return r;
}

/** The made stage of a type's lifecycle. */
export function madeStage(l: TypeLifecycleReading | undefined, neverMade: boolean): MadeStage {
  if (!l) return "notKnown";
  const n = (x: LifecycleList) => x.total ?? 0;
  if (n(l.createdBy) > 0) return "created";
  if (n(l.providedBy) > 0) return "provided";
  if (n(l.injectedInto) > 0) return "injected";
  if (neverMade) return "neverMade";
  return "other";
}

const lifetimeOf = (r: Registration): string => r.lifetime ?? "unstated";

function stageOfLifetimes(lifetimes: string[]): ContainerStage {
  const set = [...new Set(lifetimes)];
  return set.length === 1 ? set[0]! : "mixed";
}

const factsCache = new WeakMap<object, WiringFacts | null>();

/** The lens data of Wiring; null when the model carries neither lifecycle nor injection. Kept per model. */
export function wiringFacts(model: Pick<Model, "types" | "edges" | "analyses">): WiringFacts | null {
  if (factsCache.has(model)) return factsCache.get(model)!;
  const { life, inj } = readers(model);
  if (!life && !inj) {
    factsCache.set(model, null);
    return null;
  }
  const regs = inj?.registrations ?? null;
  const notRun = !!inj && inj.registrations === null;
  const never = new Set(life?.neverMade ?? []);
  const byType: Record<string, TypeWiringFact> = {};
  const injectedTo = new Set<string>();
  for (const e of model.edges) if (e.kind === "inject") injectedTo.add(e.to);
  const madeCounts = Object.fromEntries(MADE_STAGES.map((s) => [s, 0])) as Record<MadeStage, number>;
  const containerCounts: Record<string, number> = {};
  const asImpl = new Map<string, number[]>();
  const asService = new Map<string, number[]>();
  const inTests = new Map<string, number[]>();
  regs?.forEach((r, i) => {
    const push = (m: Map<string, number[]>, id: string | undefined) => {
      if (id) (m.get(id) ?? m.set(id, []).get(id)!).push(i);
    };
    if (r.test) {
      push(inTests, r.implementation);
      if (r.service !== r.implementation) push(inTests, r.service);
      return;
    }
    push(asImpl, r.implementation);
    push(asService, r.service);
  });
  for (const t of model.types) {
    const l = life?.byType[t.id];
    const made: MadeStage = life ? madeStage(l, never.has(t.id)) : "notKnown";
    const impl = asImpl.get(t.id) ?? [];
    const serv = asService.get(t.id) ?? [];
    let container: ContainerStage;
    if (!inj || notRun) container = "notKnown";
    else if (impl.length > 0) container = stageOfLifetimes(impl.map((i) => lifetimeOf(regs![i]!)));
    else if (serv.length > 0) container = stageOfLifetimes(serv.map((i) => lifetimeOf(regs![i]!)));
    else if (injectedTo.has(t.id)) container = "injectedNotKnown";
    else container = "none";
    madeCounts[made]++;
    containerCounts[container] = (containerCounts[container] ?? 0) + 1;
    const tests = inTests.get(t.id) ?? [];
    if (!l && impl.length + serv.length + tests.length === 0 && container !== "injectedNotKnown") continue;
    const f: TypeWiringFact = { made, container, asImplementation: impl, asService: serv, inTests: tests };
    if (l) f.lifecycle = l;
    byType[t.id] = f;
  }
  const lifetimes = { production: {} as Record<string, number>, tests: {} as Record<string, number> };
  for (const r of regs ?? []) {
    const into = r.test ? lifetimes.tests : lifetimes.production;
    into[lifetimeOf(r)] = (into[lifetimeOf(r)] ?? 0) + 1;
  }
  const ways: InjectWay[] = [];
  const waysCounts: Record<InjectWayState, number> = { bound: 0, partial: 0, notKnown: 0 };
  for (const e of model.edges) {
    if (e.kind !== "inject") continue;
    const impl = inj?.edges[injectEdgeKey(e.from, e.to)];
    const state: InjectWayState = !impl ? "notKnown" : impl.partial ? "partial" : "bound";
    ways.push({ from: e.from, service: e.to, implementations: impl?.ids ?? [], total: impl?.total ?? 0, state });
    waysCounts[state]++;
  }
  const hints = regs ? captiveHints(model, regs, inj!) : [];
  const out: WiringFacts = {
    lifecycleRead: !!life,
    injectionVerdict: inj ? inj.verdict : null,
    registrations: regs,
    byType,
    madeCounts,
    containerCounts,
    lifetimes,
    ways,
    waysCounts,
    hints,
    cap: life?.cap ?? null,
  };
  factsCache.set(model, out);
  return out;
}

/**
 * Singletons that take a service every production registration of which is scoped. Sure only when: the verdict is
 * complete (the caller passes registrations), the consumer is built by the container from its type (it is the
 * implementation of at least one production registration, every one of them singleton, none keyed), and the service
 * has at least one production registration, every one scoped and none keyed. A factory, a dynamic lifetime or a key
 * leaves it open, so no hint.
 */
function captiveHints(model: Pick<Model, "edges">, regs: Registration[], inj: InjectionLens): CaptiveHint[] {
  if (inj.verdict !== "complete") return [];
  const production = (ids: number[] | undefined) => (ids ?? []).filter((i) => !regs[i]!.test);
  const consumerRegs = new Map<string, number[]>();
  for (const [impl, ids] of Object.entries(inj.byImplementation)) consumerRegs.set(impl, production(ids));
  const out: CaptiveHint[] = [];
  const seen = new Set<string>();
  for (const e of model.edges) {
    if (e.kind !== "inject") continue;
    const key = `${e.from}\u0000${e.to}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const mine = consumerRegs.get(e.from) ?? [];
    if (mine.length === 0 || !mine.every((i) => regs[i]!.lifetime === "singleton" && regs[i]!.key === undefined)) continue;
    const theirs = production(inj.byService[e.to]);
    if (theirs.length === 0 || !theirs.every((i) => regs[i]!.lifetime === "scoped" && regs[i]!.key === undefined)) continue;
    out.push({ kind: "scopedInSingleton", consumer: e.from, service: e.to, consumerRegistrations: mine, serviceRegistrations: theirs });
  }
  return out.sort((a, b) => ordinal(a.consumer, b.consumer) || ordinal(a.service, b.service));
}

// --- rows and words --------------------------------------------------------------------------------------------------

/** One row of the registrations list. */
export interface RegistrationRow {
  index: number;
  /** The service as a card names it (type name, name as written, or its form). */
  service: string;
  serviceId?: string;
  implementation: string;
  implementationId?: string;
  lifetime: string;
  /** "src/Web/Program.cs:31", when the call's place is known. */
  where?: string;
  key?: string;
  test: boolean;
}

/**
 * The registrations as list rows: production first, then tests; each by service name, then implementation, then
 * place. `nameOf` names a type ID (the city's label); absent, the provider's names are used.
 */
export function registrationRows(facts: WiringFacts, nameOf: (id: string) => string | undefined = () => undefined): RegistrationRow[] {
  const regs = facts.registrations ?? [];
  const rows = regs.map((r, index): RegistrationRow => {
    const row: RegistrationRow = {
      index,
      service: (r.service ? nameOf(r.service) : undefined) ?? r.serviceName ?? (r.serviceForm === "dynamic" ? "a service computed at runtime" : r.serviceForm ?? serviceKeyOf(r)),
      implementation: implementationText(r, nameOf),
      lifetime: lifetimeOf(r),
      test: r.test === true,
    };
    if (r.service) row.serviceId = r.service;
    if (r.implementation) row.implementationId = r.implementation;
    if (r.file) row.where = r.line ? `${r.file}:${r.line}` : r.file;
    if (r.key !== undefined) row.key = r.key;
    return row;
  });
  return rows.sort((a, b) => Number(a.test) - Number(b.test) || ordinal(a.service, b.service) || ordinal(a.implementation, b.implementation) || ordinal(a.where ?? "", b.where ?? ""));
}

/** "created by 3, provided by none, injected into 10 of 117, referenced by not known": the made line of a card. */
export function madeCardLine(l: TypeLifecycleReading | undefined): string {
  if (!l) return "Made: not known (the analysis has no lifecycle for it).";
  return `Made: created by ${lifecycleCountText(l.createdBy)}, provided by ${lifecycleCountText(l.providedBy)}, injected into ${lifecycleCountText(l.injectedInto)}, referenced by ${lifecycleCountText(l.referencedBy)}.`;
}

/** The container line of a card: "registered scoped (src/Web/Program.cs:31)", "no registration known", "not read". */
export function containerCardLine(facts: WiringFacts, id: string): string {
  if (facts.injectionVerdict === null) return "Container: the analysis has no registrations.";
  if (facts.registrations === null) return "Container: the registrations were not read (not known, not none).";
  const f = facts.byType[id];
  const regs = facts.registrations;
  const place = (i: number) => {
    const r = regs[i]!;
    return r.file ? ` (${r.line ? `${r.file}:${r.line}` : r.file})` : "";
  };
  if (f && f.asImplementation.length > 0) return `Container: registered ${f.asImplementation.map((i) => `${lifetimeOf(regs[i]!)}${place(i)}`).join(", ")}.`;
  if (f && f.asService.length > 0) return `Container: registered as a service, ${f.asService.map((i) => `${lifetimeOf(regs[i]!)}${place(i)}`).join(", ")}.`;
  if (f?.container === "injectedNotKnown") return "Container: taken injected, but no registration is known (a framework service or a form of registration not read; not unbound).";
  return "Container: no registration names it.";
}

/** The sentence of a hint, with type names from `nameOf`. */
export function captiveHintText(h: CaptiveHint, nameOf: (id: string) => string = (id) => id): string {
  return `${nameOf(h.consumer)} is registered singleton but takes ${nameOf(h.service)}, which is registered scoped: the singleton keeps one instance for the whole run of the app (a captive dependency). ASP.NET Core refuses this when it validates scopes.`;
}
