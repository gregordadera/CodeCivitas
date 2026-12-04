/**
 * The data of the lens Domain (AICB 0.5.530.209 and .210): the business area of
 * each building and the dominant one of each district and city, and the domain map written back to the provider.
 *
 * A domain is what the model says: an author's `<ai domain>` (`explicit`) or a rule of the solution's domain map
 * (`rule`, the `domainRules` of the provider's `.aicb.json` beside the solution). A type without one has none known;
 * CodeCivitas never derives a domain itself (no guess from names or folders).
 *
 * The domain map follows the provider's rules (`matchDomainRule`): a namespace prefix on segment boundaries, the
 * longest matching prefix wins, at a tie the rule that names a project, then the first; a rule with a project only
 * counts as a prefix of length 0. An author's tag (a value or none) wins over the map. Rules give types a domain, never
 * members. `domainRulesFor` turns a domain per district or city into such a map; `domainRulesJson` is the text the
 * provider takes (`apply_solution_config` with `domainRulesJson`).
 *
 * Pure functions on the model; IDs are model IDs and the derived district IDs (`namespaceId`).
 */

import { namespaceChain, namespaceId } from "./ids.js";
import { readClassified, readDomainRules } from "./model-facts.js";
import type { DomainRule, Model, Origin } from "./model.js";
import { ordinal } from "./lens-cycles.js";

export interface TypeDomain {
  value: string;
  source: Origin;
  /** With source `rule`: the name of the rule of the map that gives it (`analyses.semantics.domainRules[].rule`). */
  rule?: string;
}

/** The domains of the types of a district or a city. */
export interface DomainShare {
  /** The value most of its types carry (at a tie the first in ordinal order); null when none carries one. */
  dominant: string | null;
  /** Types with the dominant value, of all its types (0 to 1). */
  share: number;
  /** Types with any domain. */
  withDomain: number;
  /** All its types, with a domain or without. */
  types: number;
  /** Types per value, most first. */
  values: { value: string; types: number }[];
}

export interface DomainLens {
  /** Values over the whole model, most types first. */
  values: { value: string; types: number }[];
  /** Per type ID its domain; a type without one is absent. */
  byType: Record<string, TypeDomain>;
  /** Types whose author stated that they have no domain. */
  explicitlyNone: string[];
  /**
   * Per district ID (`namespaceId(project, namespace)`, every level of a namespace, the global one left out) the share
   * of the types in it and below it.
   */
  districts: Record<string, DomainShare>;
  /** Per project ID. */
  cities: Record<string, DomainShare>;
  /** The domain map the provider read; null when the model does not say (semantics version 1). */
  rules: (DomainRule & { rule?: string })[] | null;
}

/** The lens Domain of a model; null without `analyses.semantics` (the model says nothing about domains). */
export function domainLens(model: Pick<Model, "types" | "projects" | "analyses">): DomainLens | null {
  if (!model.analyses?.semantics) return null;
  const rules = readDomainRules(model);
  const projectName = new Map(model.projects.map((p) => [p.id, p.name]));
  const byType: Record<string, TypeDomain> = {};
  const explicitlyNone: string[] = [];
  const total = new Map<string, number>();
  const tally = new Map<string, Map<string, number>>();
  const count = (key: string, value: string | null) => {
    total.set(key, (total.get(key) ?? 0) + 1);
    if (value === null) return;
    let t = tally.get(key);
    if (!t) tally.set(key, (t = new Map()));
    t.set(value, (t.get(value) ?? 0) + 1);
  };
  const districtKeys = new Set<string>();
  for (const t of model.types) {
    const d = readClassified(t.domain);
    let value: string | null = null;
    if (d) {
      value = d.value;
      const entry: TypeDomain = { value: d.value, source: d.source };
      if (d.source === "rule" && rules) {
        const i = matchDomainRule(rules, projectName.get(t.project) ?? "", t.ns);
        if (i >= 0 && rules[i]!.domain === d.value && rules[i]!.rule) entry.rule = rules[i]!.rule!;
      }
      byType[t.id] = entry;
    } else if (t.domainExplicitlyNone === true) explicitlyNone.push(t.id);
    count(`*`, value);
    count(`p\u0000${t.project}`, value);
    for (const ns of namespaceChain(t.ns)) {
      const key = namespaceId(t.project, ns);
      districtKeys.add(key);
      count(key, value);
    }
  }
  const share = (key: string): DomainShare => {
    const values = [...(tally.get(key) ?? new Map<string, number>())].map(([value, types]) => ({ value, types })).sort((a, b) => b.types - a.types || ordinal(a.value, b.value));
    const types = total.get(key) ?? 0;
    const withDomain = values.reduce((n, v) => n + v.types, 0);
    const top = values[0] ?? null;
    return { dominant: top?.value ?? null, share: top && types > 0 ? top.types / types : 0, withDomain, types, values };
  };
  const districts: Record<string, DomainShare> = {};
  for (const key of districtKeys) districts[key] = share(key);
  const cities: Record<string, DomainShare> = {};
  for (const p of model.projects) if (total.has(`p\u0000${p.id}`)) cities[p.id] = share(`p\u0000${p.id}`);
  return { values: share("*").values, byType, explicitlyNone, districts, cities, rules };
}

/**
 * The rule of a domain map that gives a type of project `project` (its name) and namespace `ns` its domain, by the
 * provider's rules; -1 when none matches. A rule with neither a namespace nor a project matches nothing.
 */
export function matchDomainRule(rules: readonly DomainRule[], project: string, ns: string): number {
  let best = -1;
  let bestLength = -1;
  let bestProject = false;
  rules.forEach((r, i) => {
    if (r.project !== undefined && r.project !== project) return;
    let length = 0;
    if (r.namespace !== undefined) {
      if (!(ns === r.namespace || ns.startsWith(`${r.namespace}.`))) return;
      length = r.namespace.length;
    } else if (r.project === undefined) return;
    const withProject = r.project !== undefined;
    if (length > bestLength || (length === bestLength && withProject && !bestProject)) {
      best = i;
      bestLength = length;
      bestProject = withProject;
    }
  });
  return best;
}

/**
 * What a domain map would give each type, by the provider's rules: per type ID the domain and the index of its rule.
 * An author's `<ai domain>` (`explicit`, or none stated) wins over the map, so those types are left out.
 */
export function previewDomains(model: Pick<Model, "types" | "projects">, rules: readonly DomainRule[]): Map<string, { value: string; rule: number }> {
  const projectName = new Map(model.projects.map((p) => [p.id, p.name]));
  const out = new Map<string, { value: string; rule: number }>();
  for (const t of model.types) {
    if (t.domainExplicitlyNone === true || readClassified(t.domain)?.source === "explicit") continue;
    const i = matchDomainRule(rules, projectName.get(t.project) ?? "", t.ns);
    if (i >= 0) out.set(t.id, { value: rules[i]!.domain, rule: i });
  }
  return out;
}

/** The longest domain a rule may carry: a short business name, like a building form. */
export const DOMAIN_CHARS_MAX = 60;

/**
 * A domain for one district or city: a district ID (`namespaceId`, not the global namespace: no rule can name it
 * alone) or a project ID; `null` or "" removes its rule.
 */
export interface DomainPick {
  node: string;
  domain: string | null;
}

/** Why `domainRulesFor` did not take a pick. */
export interface DomainPickRefusal {
  node: string;
  reason: "unknown" | "tooLong";
}

/**
 * A domain map from domains per district or city, on top of a map (the one the provider read, `readDomainRules`): a
 * district gives a rule of its namespace and project, a city one of its project alone. A pick for the place of an
 * existing rule replaces it; an empty domain removes it. The rules come out in ordinal order of project and namespace
 * (a city's before its districts), so the same map always gives the same text. Rules of the base map that no pick
 * touches stay as they are, with names the model does not know.
 *
 * A base rule of the same namespace without a project (as an agent may write it) is the district's rule as well when
 * every type of that namespace and below lies in the district's project: a pick then replaces or removes it too, so
 * no rule is left that the pick has made dead.
 */
export function domainRulesFor(
  model: Pick<Model, "projects" | "types">,
  picks: readonly DomainPick[],
  base: readonly DomainRule[] = [],
): { rules: DomainRule[]; refused: DomainPickRefusal[] } {
  const projects = new Map(model.projects.map((p) => [p.id, p.name]));
  /** Per namespace prefix the names of the projects whose types lie in it or below it. */
  const projectsOf = new Map<string, Set<string>>();
  for (const t of model.types) {
    const name = projects.get(t.project);
    if (name === undefined) continue;
    for (const ns of namespaceChain(t.ns)) {
      let set = projectsOf.get(ns);
      if (!set) projectsOf.set(ns, (set = new Set()));
      set.add(name);
    }
  }
  const key = (r: Pick<DomainRule, "project" | "namespace">) => `${r.project ?? ""}\u0000${r.namespace ?? "\u0001"}`;
  const map = new Map<string, DomainRule>();
  for (const r of base) {
    const rule: DomainRule = { domain: r.domain };
    if (r.namespace !== undefined) rule.namespace = r.namespace;
    if (r.project !== undefined) rule.project = r.project;
    map.set(key(rule), rule);
  }
  const refused: DomainPickRefusal[] = [];
  for (const pick of picks) {
    const place = placeOfNode(pick.node, projects);
    if (!place) {
      refused.push({ node: pick.node, reason: "unknown" });
      continue;
    }
    const domain = (pick.domain ?? "").replace(/\s+/g, " ").trim();
    if (domain.length > DOMAIN_CHARS_MAX) {
      refused.push({ node: pick.node, reason: "tooLong" });
      continue;
    }
    if (place.namespace !== undefined) {
      const inside = projectsOf.get(place.namespace);
      if (inside && inside.size === 1 && inside.has(place.project!)) map.delete(key({ namespace: place.namespace }));
    }
    if (domain === "") map.delete(key(place));
    else map.set(key(place), { ...place, domain });
  }
  const rules = [...map.values()].sort((a, b) => ordinal(a.project ?? "", b.project ?? "") || (a.namespace === undefined ? -1 : b.namespace === undefined ? 1 : ordinal(a.namespace, b.namespace)));
  return { rules, refused };
}

/** The place a district or city ID stands for, as a rule names it; null for any other ID. */
function placeOfNode(node: string, projects: ReadonlyMap<string, string>): Pick<DomainRule, "project" | "namespace"> | null {
  const name = projects.get(node);
  if (name !== undefined) return { project: name };
  if (!node.startsWith("~n:")) return null;
  // `~n:<projectId>|<namespace>`: the project ID may itself contain "|", the namespace never does.
  const bar = node.lastIndexOf("|");
  if (bar < 3) return null;
  const projectName = projects.get(node.slice(3, bar));
  const ns = node.slice(bar + 1);
  if (projectName === undefined) return null;
  // The global namespace has no prefix a rule could name (a project rule would cover the whole project).
  return ns === "" ? null : { namespace: ns, project: projectName };
}

/** The text the provider takes for a domain map (`domainRulesJson`): a JSON array, `[]` removes the map. */
export function domainRulesJson(rules: readonly DomainRule[]): string {
  return JSON.stringify(rules.map((r) => ({ ...(r.namespace !== undefined ? { namespace: r.namespace } : {}), ...(r.project !== undefined ? { project: r.project } : {}), domain: r.domain })));
}
