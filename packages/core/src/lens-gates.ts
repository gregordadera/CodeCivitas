/**
 * City gates: the entry points of the solution, where a call chain starts. They are the natural
 * start of the lens Path and of every tour, and the roots of "why is this used?". Places lists them, the view draws
 * them at the edge of their city.
 *
 * Where a gate comes from, per city, in this order:
 * 1. The provider's analysis of use (`usage`, stage 2 of the lens Unused): its roots, with their kind. A root of kind
 *    `entryPoint` or `framework` is a gate; the role (or the name) only says which kind of gate ("request" for a
 *    controller the framework calls). A `markup` root is a gate (`page`, a view) when it is the class of a markup
 *    file (code behind it, `ROOT_WITH_MARKUP_FILE`); a type the markup only names (a converter, a view model it binds
 *    to, an enum) is another root (`markup`). `publicApi`, `declared` and `generated` are roots too, but no gates:
 *    they are starts for "why is this used?", counted apart and not drawn as gates (a library has hundreds of public
 *    types). A city the analysis did not judge (a project it left out) falls back to 2.
 *    Top-level statements have no type: the analysis counts each production file of them as an `entryPoint` that no
 *    node carries (`CityUsageInfo.unplaced`). `topLevel` says how many, and which types they most likely start: types
 *    the analysis calls used that no production type of the solution refers to.
 * 2. Roles of the model (`role`, `EntryPoint`, `Controller`, `Handler`, `Hub`, background services), with their origin:
 *    certain (`fact`, `explicit`) or derived by the provider (`rule`, `inferred`).
 * 3. Names, where the type has no role: `Program`, `Startup`, `...Controller`, `...Hub`, `...Endpoint(s)`, the
 *    handlers of messages (`...CommandHandler`, `...Consumer`), background services (`...BackgroundService`,
 *    `...Worker`, `...Job`). A rule of CodeCivitas, always called "from names".
 * Types in test projects are no gates: they are the starts of tests, a kind of their own (`tests`), so "used only by
 * tests" can be told apart from "used".
 *
 * From roles and names (2 and 3) a handler or a background service counts only while at most `GATE_FAN_IN_MAX` types
 * depend on it: a registration (`AddHostedService<Worker>()`) and a test are usual, a "Handler" that ten services
 * call is a helper, not an entry. Abstract types, interfaces, nested and generated types are never gates by role or
 * name.
 *
 * Everything here reads columns of the city package only (`role`, `usage`, `usageWhy`, `flags`, `fanIn`, labels), so
 * the window and `look` find the same gates, also in a package without relations.
 */

import { Flag, NodeKind, Roof, type CityPackage } from "./city.js";
import { cityGraph } from "./lens-graph.js";
import { classOf } from "./lens-layers.js";
import type { KnownRootKind } from "./model.js";
import { hasUsage, rootHasMarkupFile, rootKindOf, usageCodeOf, UsageCode } from "./usage-city.js";

/**
 * Kinds of starts. The first six are gates (`isGateKind`): `entry` a program starts here (`Main`, `Program`), `request`
 * requests from outside (controller, endpoint, hub), `message` handlers of messages, commands and events, `background`
 * hosted services and jobs, `page` a view: the class of a markup file (page, window, user control, component),
 * `framework` other code the framework calls. The other four are roots of the analysis that are not gates: `markup`
 * a type markup names without being its class (a converter, a view model it binds to, an enum), `publicApi` used from
 * outside the solution, `declared` declared as used by an attribute, `generated` used by generated code.
 */
export const START_KINDS = ["entry", "request", "message", "background", "page", "framework", "markup", "publicApi", "declared", "generated"] as const;
export type StartKind = (typeof START_KINDS)[number];
export const GATE_KINDS = ["entry", "request", "message", "background", "page", "framework"] as const satisfies readonly StartKind[];
export type GateKind = (typeof GATE_KINDS)[number];
export const isGateKind = (k: StartKind): k is GateKind => (GATE_KINDS as readonly string[]).includes(k);
/** The kinds of starts that are roots of the analysis but no gates. */
export const ROOT_KINDS_ONLY = ["markup", "publicApi", "declared", "generated"] as const satisfies readonly StartKind[];

/** Words of the kinds, for legend, Places and `look` (singular, plural). */
export const START_KIND_TEXT: Record<StartKind, { one: string; many: string; what: string }> = {
  entry: { one: "entry point", many: "entry points", what: "a program starts here" },
  request: { one: "request gate", many: "request gates", what: "requests from outside arrive here (controller, endpoint, hub)" },
  message: { one: "message handler", many: "message handlers", what: "messages, commands or events arrive here" },
  background: { one: "background service", many: "background services", what: "the host starts it and it runs on its own" },
  page: { one: "view", many: "views", what: "the class of a markup file: a page, window, user control or component" },
  framework: { one: "framework gate", many: "framework gates", what: "the framework calls it" },
  markup: { one: "type named in markup", many: "types named in markup", what: "markup names it (a binding, a converter, a resource), it is no view itself" },
  publicApi: { one: "public API type", many: "public API types", what: "used from outside the solution" },
  declared: { one: "declared root", many: "declared roots", what: "declared as used by an attribute" },
  generated: { one: "root of generated code", many: "roots of generated code", what: "used by generated code" },
};

/** Where a start comes from: the analysis of use, a role of the model, or a name (a rule of CodeCivitas). */
export type StartSource = "usage" | "role" | "name";

/** "from the analysis of use", "certain role", "role derived by the provider", "from names". */
export function startOriginText(s: Pick<Start, "source" | "certain">): string {
  if (s.source === "usage") return "from the analysis of use";
  if (s.source === "role") return s.certain ? "certain role" : "role derived by the provider";
  return "from names";
}

/** From roles and names, a handler or background service counts while at most this many types depend on it. */
export const GATE_FAN_IN_MAX = 2;

export interface Start {
  node: number;
  kind: StartKind;
  source: StartSource;
  /** Usage: the analysis decided; role: `fact` or `explicit`; name: never. */
  certain: boolean;
  /** City (project) of the building. */
  city: number;
  /** The kind of entry the model names for this root (`usage.entry`, e.g. `topLevel`, `controller`), when it names one. */
  entry?: string;
}

/** Counts of one city (or of the whole solution). */
export interface GateCounts {
  /** Gates (`GATE_KINDS`). */
  gates: number;
  /** Roots that are no gates (`publicApi`, `declared`, `generated`). */
  roots: number;
  /** Types in test projects: the starts of tests. */
  tests: number;
  /** Starts per kind. */
  byKind: Partial<Record<StartKind, number>>;
  /** Starts per source. */
  bySource: Partial<Record<StartSource, number>>;
}

export interface CityGates extends GateCounts {
  node: number;
  /** Where the starts of this city come from: the analysis, or roles and names (not judged, or no analysis). */
  basis: "usage" | "roles";
}

/**
 * Top-level statements (C# 9): the program starts in a file without a type of its own. The analysis counts each
 * production file of them as an `entryPoint` no node carries; the city has no building for it.
 */
export interface TopLevelStart {
  /** Entry points of the analysis that no type or member carries. */
  files: number;
  /**
   * The types they most likely start, in node order: outside tests, not generated, not nested, called used by the
   * analysis, and no type of the solution outside tests refers to them. So something outside the type relations
   * reaches them, and with top-level statements that is most likely those. Empty without relations in the package.
   */
  entered: number[];
}

export interface GatesResult {
  /** All starts (gates and other roots), by city in node order, gates first within a city. */
  starts: Start[];
  /** Per node: index into `starts` plus one; 0 = no start. */
  startOf: Int32Array;
  /** Per node: 1 for a building in a test project (a start of tests). */
  test: Uint8Array;
  total: GateCounts;
  /** Cities with at least one start or test, in node order. */
  cities: CityGates[];
  /** The model carries an analysis of use; cities it did not judge use roles and names. */
  usage: boolean;
  /** Entry points without a type (top-level statements); null when the analysis counts none. */
  topLevel: TopLevelStart | null;
}

const ROLE_WORDS: Record<string, StartKind> = {};
const words = (kind: StartKind, list: string[]) => list.forEach((w) => (ROLE_WORDS[w] = kind));
words("entry", ["entrypoint", "program", "startup", "main"]);
words("request", ["controller", "apicontroller", "endpoint", "endpoints", "hub", "signalrhub", "minimalapi", "grpcservice"]);
words("message", ["handler", "messagehandler", "commandhandler", "eventhandler", "requesthandler", "notificationhandler", "queryhandler", "consumer", "messageconsumer"]);
words("background", ["backgroundservice", "hostedservice", "worker", "job", "backgroundjob", "scheduledjob"]);
words("page", ["page", "pagemodel", "razorpage", "view", "window", "usercontrol"]);

/** Endings of a type name that make it a gate by name (longest first), and the whole names. */
const NAME_ENDINGS: [string, StartKind][] = (
  [
    ["BackgroundService", "background"],
    ["HostedService", "background"],
    ["NotificationHandler", "message"],
    ["CommandHandler", "message"],
    ["MessageHandler", "message"],
    ["RequestHandler", "message"],
    ["EventHandler", "message"],
    ["QueryHandler", "message"],
    ["Controller", "request"],
    ["Endpoints", "request"],
    ["Endpoint", "request"],
    ["Consumer", "message"],
    ["Worker", "background"],
    ["Hub", "request"],
    ["Job", "background"],
  ] as [string, StartKind][]
).sort((a, b) => b[0].length - a[0].length);
const NAME_WHOLE: Record<string, StartKind> = { Program: "entry", Startup: "entry" };

const norm = (s: string) => s.toLowerCase().replace(/[^a-z]/g, "");
const bare = (label: string) => {
  const lt = label.indexOf("<");
  return lt >= 0 ? label.slice(0, lt) : label;
};

/** The kind a role value names, or null. */
export function startKindOfRole(role: string): StartKind | null {
  return ROLE_WORDS[norm(role)] ?? null;
}

/** The kind a type name names (`OrdersController`, `Program`), or null. The ending must follow a word ("Hub" alone is no gate). */
export function startKindOfName(label: string): StartKind | null {
  const name = bare(label);
  if (NAME_WHOLE[name]) return NAME_WHOLE[name]!;
  for (const [ending, kind] of NAME_ENDINGS) {
    if (name.length > ending.length && name.endsWith(ending) && /[a-z0-9]/.test(name[name.length - ending.length - 1]!)) return kind;
  }
  return null;
}

/**
 * The gate kind an entry kind of the model names (`usage.entry.kind`, AICB 0.5.530.209 and later), or null where it says no more
 * than the root (`role`: an entry by its role, which the role itself refines; an unknown kind). A fact of the provider,
 * so it comes before the role and the name.
 */
export function startKindOfEntry(kind: string): GateKind | null {
  switch (kind) {
    case "main":
    case "topLevel":
      return "entry";
    case "controller":
    case "action":
    case "pageHandler":
    case "hubMethod":
    case "mcpTool":
    case "mcpResource":
      return "request";
    case "hostedService":
      return "background";
    case "page":
    case "view":
    case "viewComponent":
      return "page";
    case "middleware":
    case "filter":
    case "httpModule":
    case "migration":
    case "generatorHost":
    case "mefPart":
    case "attribute":
    case "override":
    case "implementation":
    case "pattern":
      return "framework";
    default:
      return null;
  }
}

/** A gate kind for a root of the analysis, refined by the role or the name where they say more. */
function kindOfRoot(root: KnownRootKind | null, refined: StartKind | null, markupFile = false): StartKind | null {
  switch (root) {
    case "entryPoint":
      return refined && isGateKind(refined) ? refined : "entry";
    case "framework":
      return refined && isGateKind(refined) ? refined : "framework";
    case "markup":
      // A view: the class of a markup file. Otherwise a type the markup only names: a root, no gate.
      return markupFile ? "page" : "markup";
    case "publicApi":
      return "publicApi";
    case "declared":
      return "declared";
    case "generated":
      return "generated";
    case "test":
      return null;
    default:
      // A root of a kind this reader does not know: a root all the same, not a gate.
      return refined && isGateKind(refined) ? refined : "declared";
  }
}

const ORDER = new Map(START_KINDS.map((k, i) => [k, i]));

const cache = new WeakMap<CityPackage, GatesResult>();

/** The gates of a package, built once and kept. Null for building land. */
export function gatesOf(city: CityPackage | null): GatesResult | null {
  if (!city || city.stage !== "full") return null;
  const known = cache.get(city);
  if (known) return known;
  const r = computeGates(city);
  cache.set(city, r);
  return r;
}

function computeGates(city: CityPackage): GatesResult {
  const n = city.nodeCount;
  const usage = hasUsage(city) ? city.usage : null;
  const why = hasUsage(city) ? city.usageWhy : null;
  // Cities the analysis judged: at least one building with a verdict.
  const judged = new Uint8Array(n);
  const cityOf = new Int32Array(n).fill(-1);
  for (let i = 0; i < n; i++) {
    const k = city.kind[i]!;
    const p = city.parent[i]!;
    if (k === NodeKind.City) cityOf[i] = i;
    else if (p >= 0 && (k === NodeKind.District || k === NodeKind.Building)) cityOf[i] = cityOf[p]!;
    if (usage && k === NodeKind.Building && cityOf[i]! >= 0) {
      const c = usageCodeOf(usage[i]!);
      if (c === UsageCode.Used || c === UsageCode.Root || c === UsageCode.Unused || c === UsageCode.TestsOnly) judged[cityOf[i]!] = 1;
    }
  }
  const fanIn = city.fanIn;
  // The kind of entry per root building, where the model names one.
  const entryOf = new Map<number, string>();
  if (hasUsage(city)) for (const e of city.usageInfo.entries ?? []) if (typeof e?.kind === "string") entryOf.set(e.node, e.kind);
  const starts: Start[] = [];
  const test = new Uint8Array(n);
  for (let i = 0; i < n; i++) {
    if (city.kind[i] !== NodeKind.Building) continue;
    const flags = city.flags[i]!;
    if (flags & Flag.Test) {
      test[i] = 1;
      continue;
    }
    const c = cityOf[i]!;
    const role = classOf(city, "role", i);
    const byRole = role ? startKindOfRole(role.entry.value) : null;
    const label = city.strings[city.labelRef[i]!]!;
    if (usage && c >= 0 && judged[c]) {
      if (usageCodeOf(usage[i]!) !== UsageCode.Root) continue;
      const entry = entryOf.get(i);
      const byEntry = entry !== undefined ? startKindOfEntry(entry) : null;
      const kind = kindOfRoot(rootKindOf(why![i]!), byEntry ?? byRole ?? startKindOfName(label), rootHasMarkupFile(why![i]!) || byEntry === "page");
      if (kind) starts.push(entry !== undefined ? { node: i, kind, source: "usage", certain: true, city: c, entry } : { node: i, kind, source: "usage", certain: true, city: c });
      continue;
    }
    if (flags & (Flag.Abstract | Flag.Generated | Flag.Nested) || city.roof[i] === Roof.Truss) continue;
    let kind = byRole;
    let source: StartSource = "role";
    let certain = !!role && role.certain;
    if (!kind && !role) {
      kind = startKindOfName(label);
      source = "name";
      certain = false;
    }
    if (!kind) continue;
    if ((kind === "message" || kind === "background") && (fanIn?.[i] ?? 0) > GATE_FAN_IN_MAX) continue;
    starts.push({ node: i, kind, source, certain, city: c });
  }
  // By city in node order, gates first, then by kind.
  starts.sort((a, b) => a.city - b.city || Number(isGateKind(b.kind)) - Number(isGateKind(a.kind)) || ORDER.get(a.kind)! - ORDER.get(b.kind)! || a.node - b.node);
  const startOf = new Int32Array(n);
  starts.forEach((s, k) => (startOf[s.node] = k + 1));
  const zero = (): GateCounts => ({ gates: 0, roots: 0, tests: 0, byKind: {}, bySource: {} });
  const total = zero();
  const perCity = new Map<number, CityGates>();
  const of = (c: number) => {
    let g = perCity.get(c);
    if (!g) perCity.set(c, (g = { node: c, basis: usage && judged[c] ? "usage" : "roles", ...zero() }));
    return g;
  };
  for (const s of starts) {
    for (const t of s.city >= 0 ? [total, of(s.city)] : [total]) {
      if (isGateKind(s.kind)) t.gates++;
      else t.roots++;
      t.byKind[s.kind] = (t.byKind[s.kind] ?? 0) + 1;
      t.bySource[s.source] = (t.bySource[s.source] ?? 0) + 1;
    }
  }
  for (let i = 0; i < n; i++) {
    if (!test[i]) continue;
    total.tests++;
    if (cityOf[i]! >= 0) of(cityOf[i]!).tests++;
  }
  const cities = [...perCity.values()].sort((a, b) => a.node - b.node);
  const files = hasUsage(city) ? (city.usageInfo.unplaced?.["entryPoint"] ?? 0) : 0;
  const topLevel = files > 0 ? { files, entered: enteredByTopLevel(city, judged, cityOf) } : null;
  return { starts, startOf, test, total, cities, usage: !!usage, topLevel };
}

/**
 * The types top-level statements most likely start (`TopLevelStart.entered`): used, outside tests, not generated, not
 * nested, in a city the analysis judged, and no type outside tests refers to them (a nested type counts as its outer
 * one). Needs the relations of the package; without them none.
 */
function enteredByTopLevel(city: CityPackage, judged: Uint8Array, cityOf: Int32Array): number[] {
  const graph = cityGraph(city);
  if (!graph || !hasUsage(city)) return [];
  const out: number[] = [];
  for (let v = 0; v < city.nodeCount; v++) {
    if (city.kind[v] !== NodeKind.Building || city.flags[v]! & (Flag.Test | Flag.Generated | Flag.Nested)) continue;
    if (cityOf[v]! < 0 || !judged[cityOf[v]!] || usageCodeOf(city.usage[v]!) !== UsageCode.Used) continue;
    let referred = false;
    for (let i: number = graph.inStart[v]!, end: number = graph.inStart[v + 1]!; i < end && !referred; i++) {
      const from = graph.inFrom[i]!;
      if (!(city.flags[from]! & Flag.Test) && graph.outermost[from] !== v) referred = true;
    }
    if (!referred) out.push(v);
  }
  return out;
}

/** The start of a node (gate or other root), or null. */
export function startAt(r: GatesResult, node: number): Start | null {
  const k = r.startOf[node]!;
  return k > 0 ? r.starts[k - 1]! : null;
}

/** The gates (not the other roots), in the order of `starts`; `city` keeps those of one city. */
export function gateList(r: GatesResult, city?: number): Start[] {
  return r.starts.filter((s) => isGateKind(s.kind) && (city === undefined || s.city === city));
}

const fmt = (n: number) => n.toLocaleString("en-US");

/** "9 entry points, 151 request gates and 44 message handlers" for the kinds in `which` (default: the gates). */
export function startKindsText(c: GateCounts, which: readonly StartKind[] = GATE_KINDS): string {
  const parts = which.filter((k) => (c.byKind[k] ?? 0) > 0).map((k) => `${fmt(c.byKind[k]!)} ${c.byKind[k] === 1 ? START_KIND_TEXT[k].one : START_KIND_TEXT[k].many}`);
  if (parts.length <= 1) return parts[0] ?? "";
  return `${parts.slice(0, -1).join(", ")} and ${parts[parts.length - 1]}`;
}

/**
 * The sentence of the legend and of `show`: "204 gates in 12 cities (9 entry points, 151 request gates and 44 message
 * handlers); 184 other roots; from the analysis of use".
 */
export function gatesSummaryText(r: GatesResult): string {
  const t = r.total;
  const withGates = r.cities.filter((c) => c.gates > 0).length;
  const top = r.topLevel ? topLevelText(r.topLevel) : "";
  if (t.gates === 0 && t.roots === 0) {
    if (top) return `no gate a type carries; ${top}`;
    return r.usage ? "no gates: the analysis of use names no roots" : "no gates: no roles or names of entry points in this model";
  }
  const parts = [t.gates > 0 ? `${fmt(t.gates)} ${t.gates === 1 ? "gate" : "gates"} in ${fmt(withGates)} ${withGates === 1 ? "city" : "cities"} (${startKindsText(t)})` : "no gates"];
  if (t.roots > 0) parts.push(`${fmt(t.roots)} other ${t.roots === 1 ? "root" : "roots"} (${startKindsText(t, ROOT_KINDS_ONLY)})`);
  const sources: string[] = [];
  if (t.bySource.usage) sources.push("the analysis of use");
  if (t.bySource.role) sources.push("roles");
  if (t.bySource.name) sources.push("names");
  return `${parts.join("; ")}; from ${sources.join(", ").replace(/, ([^,]*)$/, " and $1")}${top ? `; ${top}` : ""}`;
}

/** "the analysis of use counts 1 entry point without a type (top-level statements)". */
export function topLevelText(t: TopLevelStart): string {
  return `the analysis of use counts ${fmt(t.files)} ${t.files === 1 ? "entry point" : "entry points"} without a type (top-level statements)`;
}
