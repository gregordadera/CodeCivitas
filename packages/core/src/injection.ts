/**
 * Readers and lens data for dependency injection (`include: ["injection"]`, AICB 0.5.530.215): the registrations of the
 * container (service → implementation, lifetime, the call) and, on each
 * `inject` edge, the implementations its registrations bind.
 *
 * Reader rules:
 * - `verdict: "notRun"`: the registrations are not known (no live solution was scanned), never "none";
 * - an inject edge without `implementations` is not known to be unbound (a registration in a form not read, or by the
 *   framework); `implementationsPartial` says a registration binds something the model has no type for, and is kept;
 * - lifetimes, forms and verdicts a reader does not know are kept as written and counted apart.
 * Pure functions; the model is never changed.
 */

import { INJECTION_VERDICTS, LIFETIMES, type Edge, type Model, type Registration } from "./model.js";

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const isCount = (v: unknown): v is number => typeof v === "number" && Number.isInteger(v) && v >= 0;
const isText = (v: unknown): v is string => typeof v === "string" && v !== "";
const WORD = /^[a-z][a-zA-Z0-9]*$/;

/** One registration as written; null when it names neither a service nor a form of one (foreign). */
export function readRegistration(raw: unknown): Registration | null {
  if (!isObject(raw)) return null;
  const r: Registration = {};
  for (const k of ["service", "serviceName", "implementation", "implementationName", "file", "member", "declaringMethod", "project", "note"] as const) {
    if (isText(raw[k])) r[k] = raw[k];
  }
  for (const k of ["serviceForm", "implementationForm", "lifetime"] as const) {
    const v = raw[k];
    if (typeof v === "string" && WORD.test(v)) r[k] = v;
  }
  if (typeof raw.key === "string") r.key = raw.key;
  if (raw.keyMayBeNull === true) r.keyMayBeNull = true;
  if (raw.test === true) r.test = true;
  if (isCount(raw.line) && raw.line >= 1) r.line = raw.line;
  if (!r.service && !r.serviceName && !r.serviceForm) return null;
  return r;
}

/** What an inject edge says about the implementations behind it; null when it says nothing. */
export interface EdgeImplementations {
  /** Type IDs, at most 10, as listed. */
  ids: string[];
  /** All bound implementations, never fewer than listed. */
  total: number;
  /** A registration binds something the model has no type for: the list is not the whole story. */
  partial: boolean;
}

/** The implementations of an edge (`implementations`, `implementationsTotal`, `implementationsPartial`). */
export function readImplementations(edge: Pick<Edge, "implementations" | "implementationsTotal" | "implementationsPartial">): EdgeImplementations | null {
  const ids: string[] = [];
  if (Array.isArray(edge.implementations)) for (const id of edge.implementations) if (isText(id) && !ids.includes(id)) ids.push(id);
  const partial = edge.implementationsPartial === true;
  if (ids.length === 0 && !partial) return null;
  const total = isCount(edge.implementationsTotal) && edge.implementationsTotal >= ids.length ? edge.implementationsTotal : ids.length;
  return { ids, total, partial };
}

/** The key a registration's service is grouped by: its type ID, else its name, else its form. */
export function serviceKeyOf(r: Registration): string {
  if (r.service) return r.service;
  if (r.serviceName) return `name:${r.serviceName}`;
  return `form:${r.serviceForm ?? "unknown"}`;
}

export interface InjectionLens {
  /** `complete`, `notRun`, a verdict the reader does not know (kept as written), or `unstated` without one. */
  verdict: string;
  /** The verdict is one the reader knows. */
  verdictKnown: boolean;
  reason?: string;
  /** Null with `notRun`: not known. In the provider's order (service, implementation, location). */
  registrations: Registration[] | null;
  /** Per service key (`serviceKeyOf`): the indices into `registrations`. */
  byService: Record<string, number[]>;
  /** Per implementation type ID: the indices into `registrations`. */
  byImplementation: Record<string, number[]>;
  /** Per inject edge `from|to` with something known. */
  edges: Record<string, EdgeImplementations>;
  /** Registrations per lifetime (production and test together); unknown lifetimes under their own name, none as "unstated". */
  lifetimes: Record<string, number>;
  /** Registrations in test projects (they bind no edge). */
  tests: number;
  /** Inject edges, of them with implementations, partial ones, and those the model says nothing for. */
  injectEdges: { total: number; bound: number; partial: number; notKnown: number };
}

/** The key of an edge in {@link InjectionLens.edges}. */
export const injectEdgeKey = (from: string, to: string): string => `${from}|${to}`;

/** The lens data of injection; null without `analyses.injection`. */
export function injectionLens(model: Pick<Model, "edges" | "analyses">): InjectionLens | null {
  const a = model.analyses?.injection;
  if (!isObject(a) || !isCount(a.version) || a.version < 1) return null;
  // A verdict that is absent or foreign is not guessed: "unstated", and the registrations are read as listed.
  const verdict = typeof a.verdict === "string" && WORD.test(a.verdict) ? a.verdict : "unstated";
  const verdictKnown = (INJECTION_VERDICTS as readonly string[]).includes(verdict);
  const out: InjectionLens = {
    verdict,
    verdictKnown,
    registrations: null,
    byService: {},
    byImplementation: {},
    edges: {},
    lifetimes: {},
    tests: 0,
    injectEdges: { total: 0, bound: 0, partial: 0, notKnown: 0 },
  };
  if (isText(a.reason)) out.reason = a.reason;
  if (verdict !== "notRun") {
    const regs: Registration[] = [];
    for (const raw of Array.isArray(a.registrations) ? a.registrations : []) {
      const r = readRegistration(raw);
      if (r) regs.push(r);
    }
    out.registrations = regs;
    for (const l of LIFETIMES) out.lifetimes[l] = 0;
    regs.forEach((r, i) => {
      (out.byService[serviceKeyOf(r)] ??= []).push(i);
      if (r.implementation) (out.byImplementation[r.implementation] ??= []).push(i);
      const life = r.lifetime ?? "unstated";
      out.lifetimes[life] = (out.lifetimes[life] ?? 0) + 1;
      if (r.test) out.tests++;
    });
  }
  for (const e of model.edges) {
    if (e.kind !== "inject") continue;
    out.injectEdges.total++;
    // With notRun no edge carries implementations; whatever one carries is foreign then.
    const impl = verdict === "notRun" ? null : readImplementations(e);
    if (!impl) {
      out.injectEdges.notKnown++;
      continue;
    }
    out.edges[injectEdgeKey(e.from, e.to)] = impl;
    if (impl.ids.length > 0) out.injectEdges.bound++;
    if (impl.partial) out.injectEdges.partial++;
  }
  return out;
}

/** The registrations of a service type (by ID), or of a service named so; [] when none, null when not known. */
export function registrationsOf(lens: InjectionLens, service: string): Registration[] | null {
  if (!lens.registrations) return null;
  const regs = lens.registrations;
  return (lens.byService[service] ?? lens.byService[`name:${service}`] ?? []).map((i) => regs[i]!);
}

/** "singleton", "scoped", "transient", "dynamic", "lifetime not stated", or an unknown one as written. */
export function lifetimeText(r: Registration): string {
  return r.lifetime ?? "lifetime not stated";
}

/** "OrderService", "a factory", "computed at runtime", "not parsed": the implementation as a card names it. */
export function implementationText(r: Registration, nameOf: (id: string) => string | undefined = () => undefined): string {
  if (r.implementation) return nameOf(r.implementation) ?? r.implementationName ?? r.implementation;
  if (r.implementationName) return r.implementationName;
  switch (r.implementationForm) {
    case "factory":
      return "a factory";
    case "dynamic":
      return "computed at runtime";
    case "unknown":
      return "not parsed";
    default:
      return r.implementationForm ?? "not named";
  }
}
