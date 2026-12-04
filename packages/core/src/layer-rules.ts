/**
 * Layer rules written back to the provider (AICB 0.5.530.216): the layers a
 * user gives cities and districts become the `layerRules` of the solution's `.aicb.json`, so AICB itself, every agent
 * and every later export see the same layers (source `rule`).
 *
 * How AICB reads the rules (measured on AICB 0.5.530.216 and .220): a rule matches the namespace of a type, without
 * regard to case, by `matchType` (`Contains` when absent, `StartsWith`, `EndsWith`, `Exact`); the first rule in the
 * list that matches wins; an `<ai layer>` tag goes before every rule; a type no rule matches takes its layer from its
 * project's name, else from its role, as without rules. Since 0.5.530.220 a rule may name a `project`: then it applies
 * only to types of the project with that name (without regard to case; a target framework the project's name carries,
 * "(net8.0)", is not part of it, while one written in the rule matches nothing). The global namespace has no name a
 * rule could match. Types of test projects carry no layer. `layerRulesJson` replaces the rules of the file; `[]`
 * removes them; an entry without pattern or layer, with another matchType or with an empty or non-string project is
 * refused with its index and nothing is written.
 *
 * Which rules a plan builds on (`layerRulesBase`): those of the model (`analyses.layers.rules`, AICB 0.5.530.219), which
 * the city shown was judged by; the solution's `.aicb.json` where the model carries none (an older AICB) or where the
 * file has changed since the analysis, because a write replaces the file and the next analysis reads it.
 *
 * `layerRulesFor` turns picks (a layer per city or district) into rules on top of the rules the file holds:
 * - per picked namespace the shortest prefix on segment boundaries that holds only namespaces with that layer (across
 *   all projects, since a rule cannot tell them apart): `StartsWith "Shop.Billing"` when no other namespace of the
 *   model starts with that text, else `Exact "Shop.Billing"` and `StartsWith "Shop.Billing."`;
 * - where every namespace under a prefix has a layer from the picks but not one, one rule for the layer most of them
 *   have and, before it, the rules of the others, when that takes fewer rules than one per uniform prefix;
 * - a district pick is more specific than its city's pick; for the same place the later pick wins;
 * - the new rules come first (the first match wins, so a pick decides its namespaces), the longer pattern first, Exact
 *   before StartsWith, then by text; the rules of the file follow in their order. A rule of the file is dropped only when a new rule has the same pattern and match
 *   (`replaced`) or a pick removes the layer of its place (`removed`); every other rule is kept, and the plan says
 *   whether it still decides a type (`active`), is now covered by the new rules (`shadowed`), or matches no namespace
 *   of the model (`idle`). Nothing is removed silently.
 * - with `projectRules` (a provider that keeps `project`), a namespace whose projects do not all get the same layer from
 *   the picks gets one `Exact` rule per picked project, limited to it, before the others; every other rule stays without
 *   `project` (readable by every provider, and still true after a project is renamed). Without it, such a namespace
 *   gives its types of other projects the layer as well (`spills`), since the rule cannot tell the projects apart.
 * - a type with an `<ai layer>` tag keeps the tag's layer (`tagged`); a type that loses the rule that gave its layer
 *   goes back to its project's name or role (`fallbacks`, known only where the model carries the rules).
 *
 * Pure functions on the model; IDs are model IDs and the derived district IDs (`namespaceId`).
 */

import { namespaceChain } from "./ids.js";
import { ordinal } from "./lens-cycles.js";
import type { Model, Project } from "./model.js";

export const LAYER_MATCH_TYPES = ["Contains", "StartsWith", "EndsWith", "Exact"] as const;
export type LayerMatchType = (typeof LAYER_MATCH_TYPES)[number];

/** A rule of the file. `matchType` absent is `Contains`, as AICB reads it. */
export interface LayerRule {
  pattern: string;
  matchType?: LayerMatchType;
  layer: string;
  /** Only types of the project with this name (AICB 0.5.530.220); absent: types of every project. */
  project?: string;
}

/** The name of AICB's layer profile made from the solution's `.aicb.json` (`analyses.layers.profile`). */
export const SIDECAR_LAYER_PROFILE = "Sidecar layer profile";

const TARGET_SUFFIX = /\(net[a-z0-9.\-]*\)$/i;
/** The name a rule's `project` matches a project by: without a target framework the name carries ("App(net8.0)"). */
export const projectRuleName = (name: string): string => name.replace(TARGET_SUFFIX, "").trim();
const projectRuleKey = (name: string): string => projectRuleName(name).toLowerCase();
const ruleProjectKey = (rule: LayerRule): string => (rule.project === undefined ? "" : rule.project.trim().toLowerCase());

/** The longest layer a pick may carry: a short name, like a domain. */
export const LAYER_CHARS_MAX = 60;

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

/**
 * One rule as the file holds it, or null when it is no rule a writer may keep (no pattern, no layer, another matchType,
 * a `project` that is no string). An empty or `null` `project` is read as none, as AICB reads a file with one.
 */
export function readLayerRule(raw: unknown): LayerRule | null {
  if (!isObject(raw) || typeof raw.pattern !== "string" || raw.pattern === "" || typeof raw.layer !== "string" || raw.layer.trim() === "") return null;
  const rule: LayerRule = { pattern: raw.pattern, layer: raw.layer };
  if (raw.matchType !== undefined) {
    if (!(LAYER_MATCH_TYPES as readonly unknown[]).includes(raw.matchType)) return null;
    rule.matchType = raw.matchType as LayerMatchType;
  }
  if (raw.project !== undefined && raw.project !== null) {
    if (typeof raw.project !== "string") return null;
    if (raw.project.trim() !== "") rule.project = raw.project.trim();
  }
  return rule;
}

/** The `layerRules` of a file: the rules, and the indices of entries that are no rule (a file must not be written then). */
export function readLayerRules(raw: unknown): { rules: LayerRule[]; foreign: number[] } {
  const rules: LayerRule[] = [];
  const foreign: number[] = [];
  if (!Array.isArray(raw)) return { rules, foreign };
  raw.forEach((r, i) => {
    const rule = readLayerRule(r);
    if (rule) rules.push(rule);
    else foreign.push(i);
  });
  return { rules, foreign };
}

/** The rules a model carries (`analyses.layers.rules`), or null when it carries none (an older provider). */
export function readModelLayerRules(model: Pick<Model, "analyses">): { rules: LayerRule[]; foreign: number[]; profile: string | null } | null {
  const layers = model.analyses?.layers;
  if (!layers || !Array.isArray(layers.rules)) return null;
  return { ...readLayerRules(layers.rules), profile: typeof layers.profile === "string" && layers.profile !== "" ? layers.profile : null };
}

/** The rules a plan builds on, and where they come from. */
export interface LayerRulesBase {
  rules: LayerRule[];
  /** Indices of entries that are no rule a writer may keep: do not write then. */
  foreign: number[];
  /** `unknown`: neither the model nor a file says; do not write then, the file may hold rules. */
  from: "model" | "file" | "unknown";
  /** The file holds other rules than the analysis was made with: it changed since. */
  differs: boolean;
  /** The layer profile of the analysis, when the model names one. */
  profile: string | null;
  /** One sentence to show where the choice needs saying; null otherwise. */
  note: string | null;
}

const sameRules = (a: readonly LayerRule[], b: readonly LayerRule[]): boolean =>
  a.length === b.length && a.every((r, i) => sameMatch(r, b[i]!) && r.layer === b[i]!.layer);

/**
 * The base of a plan. `file` is the solution's `.aicb.json` as read now (its `layerRules` entries; null or absent: not
 * read). The model's rules are the ones the layers shown were judged by; they are the base when the file says the same
 * or was not read. When the file differs, it changed after the analysis: the file is the base, since a write replaces it
 * and the next analysis reads it. Rules of another profile than the file (a file without rules) are kept, so writing
 * the file does not lose them. A model without rules (an older provider) takes the file.
 */
export function layerRulesBase(model: Pick<Model, "analyses">, file?: { rules: unknown } | null): LayerRulesBase {
  const judged = readModelLayerRules(model);
  const now = file ? readLayerRules(file.rules) : null;
  if (!judged) {
    if (now) return { ...now, from: "file", differs: false, profile: null, note: null };
    return { rules: [], foreign: [], from: "unknown", differs: false, profile: null, note: "The layer rules of the solution are not known: neither the analysis nor its .aicb.json says." };
  }
  const { rules, foreign, profile } = judged;
  if (!now) return { rules, foreign, from: "model", differs: false, profile, note: "The rules are those of this analysis; the solution's .aicb.json was not read, so a later change to it is not seen." };
  if (now.foreign.length === 0 && foreign.length === 0 && sameRules(rules, now.rules)) return { rules: now.rules, foreign: [], from: "model", differs: false, profile, note: null };
  if (now.rules.length === 0 && now.foreign.length === 0 && rules.length > 0 && profile !== SIDECAR_LAYER_PROFILE) {
    return { rules, foreign, from: "model", differs: false, profile, note: `The layers come from ${profile ? `the profile "${profile}"` : "a profile"}, not from the solution's .aicb.json; writing there keeps these rules and adds the new ones.` };
  }
  return { ...now, from: "file", differs: true, profile, note: "The solution's .aicb.json holds other layer rules than this analysis was made with. The city shows the analysis; a write builds on the file, and the next analysis reads it." };
}

/**
 * Does a rule match a namespace, as AICB matches it (case does not matter)? A rule with a `project` matches only when
 * the type's project is given and is that one.
 */
export function layerRuleMatches(rule: LayerRule, ns: string, project?: string): boolean {
  if (rule.project !== undefined && (project === undefined || projectRuleKey(project) !== ruleProjectKey(rule))) return false;
  const p = rule.pattern.toLowerCase();
  const n = ns.toLowerCase();
  switch (rule.matchType ?? "Contains") {
    case "Exact":
      return n === p;
    case "StartsWith":
      return n.startsWith(p);
    case "EndsWith":
      return n.endsWith(p);
    default:
      return n.includes(p);
  }
}

/** The first rule that matches a namespace (of a type of `project`, its name), or -1. */
export function matchLayerRule(rules: readonly LayerRule[], ns: string, project?: string): number {
  for (let i = 0; i < rules.length; i++) if (layerRuleMatches(rules[i]!, ns, project)) return i;
  return -1;
}

/** A layer for one city (project ID) or district (`namespaceId`); `null` or "" removes the rules of its place. */
export interface LayerPick {
  node: string;
  layer: string | null;
}

export interface LayerPickRefusal {
  node: string;
  /** `unknown`: no city or district of the model; `global`: the global namespace, which no rule can name; `test`: a city of tests, which carries no layer; `tooLong`; `empty`: its city or district holds no type a rule can reach. */
  reason: "unknown" | "global" | "test" | "tooLong" | "empty";
}

/**
 * What a kept rule of the file does now: `active` it decides types; `shadowed` it did before, now the new rules decide
 * them; `covered` earlier rules of the file decide every namespace it matches (before and now); `idle` it matches no
 * namespace of the model.
 */
export type KeptRuleStatus = "active" | "shadowed" | "covered" | "idle";

export interface LayerRulesPlan {
  /** What to write, in order: the new rules, then the kept ones of the file. */
  rules: LayerRule[];
  generated: LayerRule[];
  /** Rules of the file that stay, with their index in the file and what they still do. */
  kept: { rule: LayerRule; index: number; status: KeptRuleStatus }[];
  /** Rules of the file a new rule with the same pattern and match takes the place of. */
  replaced: { rule: LayerRule; index: number }[];
  /** Rules of the file a pick without a layer removed. */
  removed: { rule: LayerRule; index: number }[];
  /** Types of a project no pick named that the new rules reach (a namespace shared between projects). */
  spills: { project: string; namespace: string; types: number; layer: string }[];
  /** Places two picks gave different layers; the more specific (or, at the same place, the later) one won. With
   * `projectRules` picks of different projects do not conflict. */
  conflicts: { namespace: string; layers: string[] }[];
  refused: LayerPickRefusal[];
  /** Types of picked places in the global namespace: no rule can reach them. */
  unreachable: number;
  /** Layers of picks that are not in the model's order (`analyses.layers.order`): such a layer is not judged. */
  unranked: string[];
  /** Per non-test type ID the layer the rules give and the rule's index in `rules`; types no rule matches and types
   * with an `<ai layer>` tag are absent. */
  preview: Map<string, { layer: string; rule: number }>;
  /** Types whose layer would change: their rule gives another layer than the model shows, or they fall back to another
   * layer of their project's name. */
  changed: number;
  /** Types a new rule matches that keep the layer of their `<ai layer>` tag. */
  tagged: number;
  /**
   * Types whose layer a rule gives now (`types[].layerRule`) that no rule of `rules` matches any more: `projectName`, the
   * layer their project's name gives; `role`, the name gives none, so their role decides (`layer` null: known only
   * after the next analysis); `unknown`, no type of the project says what the name gives.
   */
  fallbacks: Map<string, LayerFallback>;
  /** The model carries the rules, so `fallbacks` is complete; false: a type that loses its rule cannot be told. */
  fallbacksKnown: boolean;
  /** Rules with `project` among `rules` that this provider would not keep (`projectRules` off): do not write. */
  needsProjectRules: boolean;
}

export interface LayerFallback {
  layer: string | null;
  by: "projectName" | "role" | "unknown";
}

export interface LayerRulesForOptions {
  /** The provider keeps a rule's `project` (AICB 0.5.530.220): limit a rule to a project where it would else reach
   * types of another one. */
  projectRules?: boolean;
}

/** Does the analysis state `layerByName` for its projects (AICB 0.5.530.223)? Then a project without it gives none. */
function statesNameLayers(model: Pick<Model, "projects"> & { source?: Model["source"] }): boolean {
  if (model.projects.some((p) => typeof p.layerByName === "string")) return true;
  if (model.source?.provider !== undefined && model.source.provider !== "aicb") return false;
  const v = /^(\d+)\.(\d+)\.(\d+)\.(\d+)/.exec(model.source?.providerVersion ?? "")?.slice(1).map(Number);
  if (!v) return false;
  const since = [0, 5, 530, 223];
  for (let k = 0; k < 4; k++) if (v[k] !== since[k]) return v[k]! > since[k]!;
  return true;
}

/**
 * Per project ID the layer its name gives. From AICB 0.5.530.223 the analysis states it (`projects[].layerByName`) and
 * the map holds every project that is no test project. Else as the types show it: one with layer source "rule" and no
 * `layerRule` took it from the name; one with only a role (or nothing) says the name gives none; projects without such
 * a type are absent. Empty when the model carries no rules.
 */
export function projectNameLayers(model: Pick<Model, "projects" | "types" | "analyses"> & { source?: Model["source"] }): Map<string, string | null> {
  const out = new Map<string, string | null>();
  if (!readModelLayerRules(model)) return out;
  const tests = new Set(model.projects.filter((p) => p.isTest).map((p) => p.id));
  if (statesNameLayers(model)) {
    for (const p of model.projects) if (!p.isTest) out.set(p.id, typeof p.layerByName === "string" && p.layerByName !== "" ? p.layerByName : null);
    return out;
  }
  for (const t of model.types) {
    if (tests.has(t.project) || typeof t.layerRule === "number" || t.layer?.source === "explicit") continue;
    if (t.layer?.source === "rule") out.set(t.project, t.layer.value);
    else if (!out.has(t.project)) out.set(t.project, null);
  }
  return out;
}

/** The canonical rules of a place: one `StartsWith`, or `Exact` and `StartsWith "<ns>."` when the text is not unique. */
function rulesOfPlace(ns: string, layer: string, hasOwn: boolean, unique: boolean): LayerRule[] {
  if (unique) return [{ pattern: ns, matchType: "StartsWith", layer }];
  const out: LayerRule[] = [];
  if (hasOwn) out.push({ pattern: ns, matchType: "Exact", layer });
  out.push({ pattern: `${ns}.`, matchType: "StartsWith", layer });
  return out;
}

const sameMatch = (a: LayerRule, b: LayerRule) =>
  a.pattern.toLowerCase() === b.pattern.toLowerCase() && (a.matchType ?? "Contains") === (b.matchType ?? "Contains") && ruleProjectKey(a) === ruleProjectKey(b);

/**
 * Layer rules from picks on top of the rules of the file (`base`, from `layerRulesBase`; absent: the model's rules, or
 * none). See the module comment for what happens to the rules of the file.
 */
export function layerRulesFor(
  model: Pick<Model, "projects" | "types" | "analyses"> & { source?: Model["source"] },
  picks: readonly LayerPick[],
  base: readonly LayerRule[] = readModelLayerRules(model)?.rules ?? [],
  options: LayerRulesForOptions = {},
): LayerRulesPlan {
  const projects = new Map(model.projects.map((p) => [p.id, p]));
  /** Non-test namespaces of the model, with the projects whose types stand in each. */
  const nsProjects = new Map<string, Map<string, number>>();
  const allNs = new Set<string>();
  for (const t of model.types) {
    const p = projects.get(t.project);
    if (!p) continue;
    allNs.add(t.ns);
    if (p.isTest || t.ns === "") continue;
    let m = nsProjects.get(t.ns);
    if (!m) nsProjects.set(t.ns, (m = new Map()));
    m.set(t.project, (m.get(t.project) ?? 0) + 1);
  }
  const refused: LayerPickRefusal[] = [];
  const order = Array.isArray(model.analyses?.layers?.order) ? model.analyses!.layers!.order!.map((v) => v.toLowerCase()) : [];
  const unranked = new Set<string>();
  // Places of the picks: a city covers its namespaces, a district its namespace and those below, in its project.
  interface Place {
    project: string;
    prefix: string | null;
    layer: string | null;
    depth: number;
    seq: number;
  }
  const places: Place[] = [];
  let unreachable = 0;
  picks.forEach((pick, seq) => {
    const place = placeOf(pick.node, projects);
    if (!place) return refused.push({ node: pick.node, reason: "unknown" });
    if (projects.get(place.project)!.isTest) return refused.push({ node: pick.node, reason: "test" });
    if (place.prefix === "") return refused.push({ node: pick.node, reason: "global" });
    const layer = (pick.layer ?? "").replace(/\s+/g, " ").trim();
    if (layer.length > LAYER_CHARS_MAX) return refused.push({ node: pick.node, reason: "tooLong" });
    const covers = (ns: string) => place.prefix === null || ns === place.prefix || ns.startsWith(`${place.prefix}.`);
    const own = model.types.filter((t) => t.project === place.project && covers(t.ns));
    unreachable += own.filter((t) => t.ns === "").length;
    if (own.every((t) => t.ns === "")) return refused.push({ node: pick.node, reason: "empty" });
    if (layer !== "" && order.length > 0 && !order.includes(layer.toLowerCase())) unranked.add(layer);
    places.push({ project: place.project, prefix: place.prefix, layer: layer === "" ? null : layer, depth: place.prefix === null ? 0 : place.prefix.split(".").length, seq });
  });
  // A city first, then districts by depth; at the same place the later pick wins.
  places.sort((a, b) => a.depth - b.depth || a.seq - b.seq);
  /** With project rules the projects are told apart by the name a rule would match; without, they are one. */
  const keyOf = (project: string) => (options.projectRules ? projectRuleKey(projects.get(project)!.name) : "");
  /** Per namespace and key the layer the picks give (null: removed), and the projects the picks named for it. */
  const wanted = new Map<string, Map<string, string | null>>();
  const named = new Map<string, Set<string>>();
  /** "project name, namespace" whose layer a pick removed, for the rules of the file limited to a project. */
  const removedOfProject = new Map<string, string | null>();
  /** Per namespace and key the depth of the place that set it, and the layers places of that depth gave it. */
  const setBy = new Map<string, { namespace: string; depth: number; layers: Set<string> }>();
  for (const pl of places) {
    for (const [ns, inProjects] of nsProjects) {
      if (!inProjects.has(pl.project)) continue;
      if (pl.prefix !== null && !(ns === pl.prefix || ns.startsWith(`${pl.prefix}.`))) continue;
      const key = keyOf(pl.project);
      (wanted.get(ns) ?? wanted.set(ns, new Map()).get(ns)!).set(key, pl.layer);
      removedOfProject.set(`${projectRuleKey(projects.get(pl.project)!.name)}\u0000${ns}`, pl.layer);
      (named.get(ns) ?? named.set(ns, new Set()).get(ns)!).add(pl.project);
      // A deeper place wins on purpose; two places of one depth that disagree (two cities sharing a namespace, or a
      // place picked twice) are a conflict, and the later pick wins.
      const at = `${ns}\u0000${key}`;
      const had = setBy.get(at);
      if (!had || had.depth < pl.depth) setBy.set(at, { namespace: ns, depth: pl.depth, layers: new Set(pl.layer === null ? [] : [pl.layer]) });
      else if (pl.layer !== null) had.layers.add(pl.layer);
    }
  }
  const clashes = new Map<string, Set<string>>();
  for (const s of setBy.values()) {
    if (s.layers.size < 2) continue;
    const set = clashes.get(s.namespace) ?? clashes.set(s.namespace, new Set()).get(s.namespace)!;
    for (const l of s.layers) set.add(l);
  }
  const conflicts = [...clashes].map(([namespace, layers]) => ({ namespace, layers: [...layers].sort(ordinal) })).sort((a, b) => ordinal(a.namespace, b.namespace));
  /**
   * Per namespace the layer every project in it gets (what a rule without project may say), and the rules limited to a
   * project for the namespaces whose projects do not agree (empty without project rules).
   */
  const desired = new Map<string, string | null>();
  const limited: LayerRule[] = [];
  for (const [ns, byKey] of wanted) {
    const holders = new Map<string, string>();
    for (const id of nsProjects.get(ns)!.keys()) holders.set(keyOf(id), projectRuleName(projects.get(id)!.name));
    const values = new Set([...holders.keys()].map((k) => (byKey.has(k) ? byKey.get(k)! : undefined)));
    const [only] = values;
    if (values.size === 1 && only !== undefined) {
      desired.set(ns, only);
      continue;
    }
    for (const [key, name] of holders) {
      const layer = byKey.get(key);
      if (typeof layer === "string") limited.push({ pattern: ns, matchType: "Exact", layer, project: name });
    }
  }
  // Limited rules are Exact, so they cannot take a namespace from one another; the longer pattern first all the same.
  limited.sort((a, b) => b.pattern.length - a.pattern.length || ordinal(a.pattern.toLowerCase(), b.pattern.toLowerCase()) || ordinal(a.project!.toLowerCase(), b.project!.toLowerCase()));
  // The cut: from the root segments down, the shortest prefix whose namespaces all have one layer.
  const generated: LayerRule[] = [];
  const prefixes = new Set<string>();
  for (const ns of nsProjects.keys()) for (const p of namespaceChain(ns)) prefixes.add(p);
  const children = new Map<string, string[]>();
  for (const p of prefixes) {
    const dot = p.lastIndexOf(".");
    const parent = dot < 0 ? "" : p.slice(0, dot);
    (children.get(parent) ?? children.set(parent, []).get(parent)!).push(p);
  }
  for (const list of children.values()) list.sort(ordinal);
  /** The one layer all namespaces under a prefix get, undefined when they differ or one gets none. */
  const uniform = new Map<string, string | undefined>();
  const layerUnder = (p: string): string | undefined => {
    if (uniform.has(p)) return uniform.get(p);
    let layer: string | undefined;
    let ok = true;
    const take = (l: string | null | undefined) => {
      if (typeof l !== "string" || (layer !== undefined && l !== layer)) return false;
      layer = l;
      return true;
    };
    if (nsProjects.has(p)) ok = take(desired.get(p));
    if (ok) for (const c of children.get(p) ?? []) if (!take(layerUnder(c))) {
      ok = false;
      break;
    }
    const result = ok ? layer : undefined;
    uniform.set(p, result);
    return result;
  };
  const allLower = [...allNs].map((n) => n.toLowerCase());
  const uniqueText = (p: string) => {
    const lp = p.toLowerCase();
    return !allLower.some((n) => n.startsWith(lp) && n !== lp && !n.startsWith(`${lp}.`));
  };
  const withDesired = new Set<string>();
  for (const ns of desired.keys()) for (const p of namespaceChain(ns)) withDesired.add(p);
  /** Every namespace under a prefix has a layer from the picks (none left to the rules of the file or the names). */
  const assigned = new Map<string, Map<string, number> | null>();
  const layersUnder = (p: string): Map<string, number> | null => {
    if (assigned.has(p)) return assigned.get(p)!;
    let out: Map<string, number> | null = new Map();
    if (nsProjects.has(p)) {
      const own = desired.get(p);
      if (typeof own === "string") out.set(own, 1);
      else out = null;
    }
    for (const c of children.get(p) ?? []) {
      if (out === null) break;
      const sub = layersUnder(c);
      if (sub === null) out = null;
      else for (const [l, n] of sub) out.set(l, (out.get(l) ?? 0) + n);
    }
    assigned.set(p, out);
    return out;
  };
  /**
   * A prefix whose namespaces all have a layer, but not one: a rule for the layer most of them have, and before it
   * (more specific, so first) the rules of the namespaces with another one. Fewer rules than one per namespace.
   */
  const cover = (p: string, inherited: string | null): LayerRule[] => {
    const counts = layersUnder(p)!;
    const major = [...counts].sort((a, b) => b[1] - a[1] || ordinal(a[0], b[0]))[0]![0];
    const own = desired.get(p);
    const ownDiffers = nsProjects.has(p) && own !== major;
    const out: LayerRule[] = [];
    if (major !== inherited) out.push(...rulesOfPlace(p, major, nsProjects.has(p) && !ownDiffers, uniqueText(p) && !ownDiffers));
    if (ownDiffers && typeof own === "string") out.push({ pattern: p, matchType: "Exact", layer: own });
    for (const c of children.get(p) ?? []) {
      const l = layerUnder(c);
      if (l === major) continue;
      out.push(...(typeof l === "string" ? rulesOfPlace(c, l, nsProjects.has(c), uniqueText(c)) : fewest(c, major)));
    }
    return out;
  };
  /** One rule set per uniform prefix, side by side (what a prefix with unassigned namespaces gets). */
  const disjoint = (p: string): LayerRule[] => {
    if (!withDesired.has(p)) return [];
    const l = layerUnder(p);
    if (typeof l === "string") return rulesOfPlace(p, l, nsProjects.has(p), uniqueText(p));
    const out: LayerRule[] = [];
    const own = desired.get(p);
    if (nsProjects.has(p) && typeof own === "string") out.push({ pattern: p, matchType: "Exact", layer: own });
    for (const c of children.get(p) ?? []) out.push(...fewest(c, null));
    return out;
  };
  /** The shorter of both where every namespace under the prefix has a layer from the picks; side by side at a tie. */
  const memo = new Map<string, LayerRule[]>();
  const fewest = (p: string, inherited: string | null): LayerRule[] => {
    const key = `${p}\u0000${inherited ?? ""}`;
    const had = memo.get(key);
    if (had) return had;
    const side = disjoint(p);
    let best = side;
    if (layersUnder(p) !== null && typeof layerUnder(p) !== "string") {
      const covered = cover(p, inherited);
      if (covered.length < side.length) best = covered;
    }
    memo.set(key, best);
    return best;
  };
  for (const root of children.get("") ?? []) generated.push(...fewest(root, null));
  // The first match wins: a longer prefix (more specific) before a shorter one, Exact before StartsWith, then by text.
  generated.sort((a, b) => b.pattern.length - a.pattern.length || (a.matchType === "Exact" ? 0 : 1) - (b.matchType === "Exact" ? 0 : 1) || ordinal(a.pattern.toLowerCase(), b.pattern.toLowerCase()));
  generated.unshift(...limited);
  // The rules of the file: replaced, removed, or kept in their order.
  const removedPlaces = new Set([...wanted].filter(([, byKey]) => [...byKey.values()].includes(null)).map(([ns]) => ns));
  /** The namespaces a rule of the file may be removed for: for a limited rule, those its project's picks removed. */
  const removedFor = (rule: LayerRule): string[] =>
    rule.project === undefined ? [...removedPlaces] : [...removedPlaces].filter((ns) => removedOfProject.get(`${ruleProjectKey(rule)}\u0000${ns}`) === null);
  /**
   * A StartsWith or Exact rule above the removed namespaces, as `fewest` writes it for a place whose own namespace
   * holds no type (a project "A.Core" with types only in "A.Core.Models"): removed when every namespace it matches
   * lies under its pattern and had its layer removed.
   */
  const coversOnlyRemoved = (rule: LayerRule): boolean => {
    const type = rule.matchType ?? "Contains";
    if (type !== "StartsWith" && type !== "Exact") return false;
    const p = rule.pattern.toLowerCase().replace(/\.$/, "");
    const gone = new Set(removedFor(rule));
    let any = false;
    for (const [ns, inProjects] of nsProjects) {
      if (![...inProjects.keys()].some((id) => layerRuleMatches(rule, ns, projects.get(id)!.name))) continue;
      const n = ns.toLowerCase();
      if (!gone.has(ns) || !(n === p || n.startsWith(`${p}.`))) return false;
      any = true;
    }
    return any;
  };
  const replaced: LayerRulesPlan["replaced"] = [];
  const removed: LayerRulesPlan["removed"] = [];
  const keptRules: { rule: LayerRule; index: number }[] = [];
  base.forEach((rule, index) => {
    if (generated.some((g) => sameMatch(g, rule))) return replaced.push({ rule, index });
    const canonical = removedFor(rule).some((ns) =>
      [{ pattern: ns, matchType: "StartsWith" }, { pattern: ns, matchType: "Exact" }, { pattern: `${ns}.`, matchType: "StartsWith" }].some((c) => sameMatch({ ...c, ...(rule.project !== undefined ? { project: rule.project } : {}) } as LayerRule, rule)),
    );
    if (canonical || coversOnlyRemoved(rule)) return removed.push({ rule, index });
    keptRules.push({ rule, index });
  });
  const rules = [...generated, ...keptRules.map((k) => k.rule)];
  // What the rules give, and what the kept rules still do: per namespace and project, since a rule may be limited.
  const pairs: { ns: string; project: string; name: string }[] = [];
  for (const [ns, inProjects] of nsProjects) for (const id of inProjects.keys()) pairs.push({ ns, project: id, name: projects.get(id)!.name });
  const decides = new Set<number>();
  const matchesAny = new Set<number>();
  const preview = new Map<string, { layer: string; rule: number }>();
  const pairRule = new Map<string, number>();
  for (const { ns, project, name } of pairs) {
    const i = matchLayerRule(rules, ns, name);
    pairRule.set(`${project}\u0000${ns}`, i);
    if (i >= 0) decides.add(i);
    for (let k = generated.length; k < rules.length; k++) if (layerRuleMatches(rules[k]!, ns, name)) matchesAny.add(k);
  }
  let changed = 0;
  let tagged = 0;
  const fallbacks = new Map<string, LayerFallback>();
  const fallbacksKnown = readModelLayerRules(model) !== null;
  const nameLayers = projectNameLayers(model);
  const spillCount = new Map<string, { project: string; namespace: string; types: number; layer: string }>();
  for (const t of model.types) {
    const p = projects.get(t.project);
    if (!p || p.isTest || t.ns === "") continue;
    const i = pairRule.get(`${t.project}\u0000${t.ns}`) ?? -1;
    if (t.layer?.source === "explicit") {
      if (i >= 0 && i < generated.length) tagged++;
      continue;
    }
    if (i < 0) {
      // A rule gave this layer and none does any more: the layer of the project's name, else the role.
      if (!fallbacksKnown || typeof t.layerRule !== "number") continue;
      const byName = nameLayers.get(t.project);
      const fallback: LayerFallback = typeof byName === "string" ? { layer: byName, by: "projectName" } : { layer: null, by: byName === null ? "role" : "unknown" };
      fallbacks.set(t.id, fallback);
      if (fallback.layer !== null && (t.layer?.value ?? "").toLowerCase() !== fallback.layer.toLowerCase()) changed++;
      continue;
    }
    const layer = rules[i]!.layer;
    preview.set(t.id, { layer, rule: i });
    if ((t.layer?.value ?? "").toLowerCase() !== layer.toLowerCase()) changed++;
    if (i < generated.length && !named.get(t.ns)?.has(t.project)) {
      const key = `${t.project}\u0000${t.ns}`;
      const s = spillCount.get(key) ?? { project: t.project, namespace: t.ns, types: 0, layer };
      s.types++;
      spillCount.set(key, s);
    }
  }
  // What the rules of the file decided before, to tell a rule the new ones cover from one earlier rules of the file did.
  const decidedBefore = new Set<number>();
  for (const { ns, name } of pairs) {
    const i = matchLayerRule(base, ns, name);
    if (i >= 0) decidedBefore.add(i);
  }
  const kept = keptRules.map((k, j) => {
    const at = generated.length + j;
    const status: KeptRuleStatus = decides.has(at) ? "active" : !matchesAny.has(at) ? "idle" : decidedBefore.has(k.index) ? "shadowed" : "covered";
    return { rule: k.rule, index: k.index, status };
  });
  return {
    rules,
    generated,
    kept,
    replaced,
    removed,
    spills: [...spillCount.values()].sort((a, b) => ordinal(a.namespace, b.namespace) || ordinal(a.project, b.project)),
    conflicts,
    refused,
    unreachable,
    unranked: [...unranked].sort(ordinal),
    preview,
    changed,
    tagged,
    fallbacks,
    fallbacksKnown,
    needsProjectRules: !options.projectRules && rules.some((r) => r.project !== undefined),
  };
}

/** The place a city or district ID stands for: its project, and its namespace (null for a whole city). */
function placeOf(node: string, projects: ReadonlyMap<string, Project>): { project: string; prefix: string | null } | null {
  if (projects.has(node)) return { project: node, prefix: null };
  if (!node.startsWith("~n:")) return null;
  const bar = node.lastIndexOf("|");
  if (bar < 3) return null;
  const project = node.slice(3, bar);
  return projects.has(project) ? { project, prefix: node.slice(bar + 1) } : null;
}

/**
 * The text the provider takes (`layerRulesJson`): a JSON array; `[]` removes the rules. `matchType` always written,
 * `project` only where a rule has one (a provider before AICB 0.5.530.220 refuses such a write).
 */
export function layerRulesJson(rules: readonly LayerRule[]): string {
  return JSON.stringify(rules.map((r) => ({ pattern: r.pattern, matchType: r.matchType ?? "Contains", layer: r.layer, ...(r.project !== undefined ? { project: r.project } : {}) })));
}

/** What a plan does, in sentences for the window and `look`. */
export function layerRulesPlanLines(plan: LayerRulesPlan, nameOf: (id: string) => string = (id) => id): string[] {
  const out: string[] = [];
  const n = (x: number, one: string, many = `${one}s`) => `${x.toLocaleString("en-US")} ${x === 1 ? one : many}`;
  out.push(`${n(plan.generated.length, "new rule")}, ${n(plan.kept.length, "rule")} of the file kept; ${n(plan.changed, "type")} change their layer.`);
  if (plan.replaced.length > 0) out.push(`Replaced by a new rule with the same pattern: ${plan.replaced.map((r) => ruleText(r.rule)).join("; ")}.`);
  if (plan.removed.length > 0) out.push(`Removed by your choice: ${plan.removed.map((r) => ruleText(r.rule)).join("; ")}.`);
  const shadowed = plan.kept.filter((k) => k.status === "shadowed");
  if (shadowed.length > 0) out.push(`Kept, but now covered by the new rules (they decide no type): ${shadowed.map((k) => ruleText(k.rule)).join("; ")}.`);
  const covered = plan.kept.filter((k) => k.status === "covered");
  if (covered.length > 0) out.push(`Kept, decided by earlier rules of the file already: ${covered.map((k) => ruleText(k.rule)).join("; ")}.`);
  const idle = plan.kept.filter((k) => k.status === "idle");
  if (idle.length > 0) out.push(`Kept, matching no namespace of this solution: ${idle.map((k) => ruleText(k.rule)).join("; ")}.`);
  const limitedRules = plan.generated.filter((r) => r.project !== undefined);
  if (limitedRules.length > 0) out.push(`${n(limitedRules.length, "new rule")} limited to one project, so the other projects in the same namespace keep their layer.`);
  const byName = [...plan.fallbacks.values()].filter((f) => f.by === "projectName");
  if (byName.length > 0) out.push(`${n(byName.length, "type")} ${byName.length === 1 ? "loses its rule and takes" : "lose their rule and take"} the layer of the project's name (${[...new Set(byName.map((f) => f.layer!))].sort(ordinal).join(", ")}).`);
  const open = plan.fallbacks.size - byName.length;
  if (open > 0) out.push(`${n(open, "type")} ${open === 1 ? "loses its" : "lose their"} rule; the layer then (from the project's name or the role) is known only after the next analysis.`);
  if (plan.tagged > 0) out.push(`${n(plan.tagged, "type")} ${plan.tagged === 1 ? "keeps the layer of its" : "keep the layer of their"} <ai layer> tag: a tag goes before every rule.`);
  if (plan.needsProjectRules) out.push("Rules of the file are limited to a project, which this provider would not keep: they cannot be written with it.");
  for (const s of plan.spills) out.push(`${s.namespace} also holds ${n(s.types, "type")} of ${nameOf(s.project)}: they get ${s.layer} too (a rule cannot tell projects apart).`);
  if (plan.unreachable > 0) out.push(`${n(plan.unreachable, "type")} in the global namespace: no rule can name them; they keep the layer of their project's name.`);
  if (plan.unranked.length > 0) out.push(`Not in the layer order, so not judged against other layers: ${plan.unranked.join(", ")}.`);
  return out;
}

/** "StartsWith Shop.Billing → Application", with "(only Shop.Web)" for a rule limited to a project. */
export function ruleText(r: LayerRule): string {
  return `${r.matchType ?? "Contains"} ${r.pattern} → ${r.layer}${r.project !== undefined ? ` (only ${r.project})` : ""}`;
}
