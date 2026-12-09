/**
 * The comparison of two models in short English sentences, for `look` and the panel of the comparison city:
 * "12 types changed (3 renamed; 3 moved: 3 to Shop.Tax), 2 removed, 4 new." Facts only; it names a few things and
 * counts the rest.
 */

import { cityChangesSummary, cityChangesTotal, type CityChangeCounts } from "./changes-city.js";
import type { CycleChange, ModelComparison, PackageChange, TypeChanges } from "./compare.js";
import { compareStrings } from "./text.js";

export interface SummaryOptions {
  /** Names given per list before "and n more". Default 3. */
  names?: number;
  /**
   * The counts of the lens Changes for the same comparison (`CityChanges.counts`). With them the first sentence counts
   * as the lens and the status line of the window do: "4 changes: 1 new, 1 renamed, 2 changed; besides, 1 type with
   * other relations only." Without them it counts the pairs of the comparison ("3 types changed (1 renamed) and 1 new").
   */
  city?: CityChangeCounts;
}

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

function list(items: readonly string[], max: number): string {
  const shown = items.slice(0, max);
  const rest = items.length - shown.length;
  if (rest > 0) return `${shown.join(", ")} and ${rest} more`;
  if (shown.length <= 1) return shown.join("");
  return `${shown.slice(0, -1).join(", ")} and ${shown[shown.length - 1]}`;
}

/** A range ("[1.0,2.0)", "(,2.0]") as NuGet writes one, else a version or a property. */
const isRange = (v: string) => /^[[(]/.test(v.trim());

/** "declared range", "declared version", or "declared" when one side is a range and the other is not. */
function declaredWord(values: readonly (string | undefined)[]): string {
  const known = values.filter((v) => v !== undefined);
  if (known.length > 0 && known.every(isRange)) return "declared range";
  if (known.every((v) => !isRange(v))) return "declared version";
  return "declared";
}

/**
 * One package whose versions changed in a project, the version as written and the restored one apart:
 * "Example.Lib in Paint.Core: restored version 1.2.0 → 1.3.0 (declared range [1.0,2.0) unchanged)". Its only commas
 * stand inside a version range ("[1.0,2.0)", no space after them): the sentence lists several with ", ".
 */
export function packageChangeText(x: PackageChange, project: string): string {
  const parts: string[] = [];
  if (x.declared) parts.push(`${declaredWord([x.declared.before, x.declared.after])} ${x.declared.before ?? "(none)"} → ${x.declared.after ?? "(none)"}`);
  if (x.resolved) parts.push(`restored version ${x.resolved.before} → ${x.resolved.after}`);
  let text = `${x.name} in ${project}: ${parts.join(" and ")}`;
  if (x.declaredUnchanged !== undefined) text += ` (${declaredWord([x.declaredUnchanged])} ${x.declaredUnchanged} unchanged)`;
  else if (x.resolvedUnchanged !== undefined) text += ` (restored version ${x.resolvedUnchanged} unchanged)`;
  return text;
}

/** Counts per label, largest first, then by label. */
function tally(labels: readonly string[]): [string, number][] {
  const m = new Map<string, number>();
  for (const l of labels) m.set(l, (m.get(l) ?? 0) + 1);
  return [...m].sort((x, y) => y[1] - x[1] || compareStrings(x[0], y[0]));
}

/** Short label of a district key `~n:<project>|<namespace>`. */
function districtLabel(key: string, projectName: (id: string) => string): string {
  const bar = key.lastIndexOf("|");
  const ns = bar < 0 ? key : key.slice(bar + 1);
  return ns !== "" ? ns : `${projectName(key.slice(3, bar))} (global)`;
}

/**
 * The changes counted as the lens counts them, without the relation-only ones (`total` of them, more than 0). Of one
 * kind, a sentence of its own with the noun ("1 type changed", "2 new types", "3 types renamed"); of several kinds,
 * "4 changes: 1 new, 1 renamed, 2 changed" ("1 change: 1 changed" read oddly).
 */
function countedChanges(k: CityChangeCounts, total: number): string {
  const kinds: [number, (noun: string) => string][] = [
    [k.added, (noun) => `new ${noun}`],
    [k.renamed, (noun) => `${noun} renamed`],
    [k.moved, (noun) => `${noun} moved`],
    [k.changed, (noun) => `${noun} changed`],
    [k.removed, (noun) => `${noun} removed`],
    [k.ambiguous, (noun) => `${noun} without a sure successor`],
  ];
  const present = kinds.filter(([v]) => v > 0);
  if (present.length === 1) {
    const [v, phrase] = present[0]!;
    return `${v.toLocaleString("en-US")} ${phrase(v === 1 ? "type" : "types")}`;
  }
  return `${plural(total, "change", "changes")}: ${cityChangesSummary(k)}`;
}

export function comparisonSummary(c: ModelComparison, options: SummaryOptions = {}): string[] {
  const max = Math.max(1, options.names ?? 3);
  const project = (id: string) => c.projectNames[id] ?? id;
  const district = (key: string) => districtLabel(key, project);
  const out: string[] = [];
  const t = c.counts.types;

  // --- types ---
  const k = options.city;
  if (k && cityChangesTotal(k) > 0) {
    // As the lens and the status line count: every type changed in any way and every type gone, the types whose only
    // change is in their relations apart.
    const total = cityChangesTotal(k) - k.relations;
    const besides = k.relations > 0 ? `${total > 0 ? "; besides, " : ""}${plural(k.relations, "type", "types")} with other relations only` : "";
    out.push(`${total > 0 ? countedChanges({ ...k, relations: 0 }, total) : ""}${besides}.`);
    if (t.uncertain > 0) out.push(`${plural(t.uncertain, "match rests", "matches rest")} on weak evidence.`);
    if (t.ambiguous > 0) out.push(`${plural(t.ambiguous, "old type has", "old types have")} several equally good successors and nothing is carried over: ${list(c.types.ambiguous.map((a) => a.before.name), max)}.`);
    const reused = c.types.added.filter((a) => a.reusesId);
    if (reused.length > 0) out.push(`${plural(reused.length, "new type took", "new types took")} the name of a renamed one: ${list(reused.map((a) => a.name), max)}.`);
  } else if (t.changed === 0 && t.removed === 0 && t.added === 0 && t.ambiguous === 0) {
    out.push(`No type changed (${plural(t.after, "type", "types")}).`);
  } else {
    const parts: string[] = [];
    if (t.changed > 0) {
      const details: string[] = [];
      if (t.renamed > 0) details.push(`${t.renamed} renamed`);
      if (t.moved > 0) {
        const targets = tally(c.types.matched.filter((p) => p.moved).map((p) => (p.moved === "project" ? project(p.changes.project!.after) : p.changes.namespace!.after || "(global)")));
        const shown = targets.slice(0, max).map(([to, n]) => `${n} to ${to}`);
        const rest = targets.slice(max).reduce((s, [, n]) => s + n, 0);
        if (rest > 0) shown.push(`${rest} elsewhere`);
        details.push(`${t.moved} moved: ${shown.join(", ")}`);
      }
      parts.push(`${plural(t.changed, "type", "types")} changed${details.length > 0 ? ` (${details.join("; ")})` : ""}`);
    }
    if (t.removed > 0) parts.push(parts.length === 0 ? `${plural(t.removed, "type", "types")} removed` : `${t.removed} removed`);
    if (t.added > 0) parts.push(parts.length === 0 ? `${t.added} new ${t.added === 1 ? "type" : "types"}` : `${t.added} new`);
    if (parts.length > 0) out.push(`${list(parts, parts.length)}.`);
    if (t.uncertain > 0) out.push(`${plural(t.uncertain, "match rests", "matches rest")} on weak evidence.`);
    if (t.ambiguous > 0) {
      out.push(`${plural(t.ambiguous, "old type has", "old types have")} several equally good successors and nothing is carried over: ${list(c.types.ambiguous.map((a) => a.before.name), max)}.`);
    }
    const reused = c.types.added.filter((a) => a.reusesId);
    if (reused.length > 0) out.push(`${plural(reused.length, "new type took", "new types took")} the name of a renamed one: ${list(reused.map((a) => a.name), max)}.`);
  }

  // --- projects ---
  const pc = c.counts.projects;
  if (pc.added + pc.removed + pc.renamed > 0) {
    const parts: string[] = [];
    if (pc.added > 0) parts.push(`${pc.added} new (${list(c.projects.added.map((p) => p.name), max)})`);
    if (pc.removed > 0) parts.push(`${pc.removed} removed (${list(c.projects.removed.map((p) => p.name), max)})`);
    if (pc.renamed > 0) parts.push(`${pc.renamed} renamed (${list(c.projects.matched.filter((p) => p.changes.name).map((p) => `${p.changes.name!.before} → ${p.changes.name!.after}`), max)})`);
    out.push(`Projects: ${parts.join(", ")}.`);
  }

  // --- relations ---
  const r = c.relations;
  const rel: string[] = [];
  const both = (added: number, removed: number, where: string) => {
    if (added + removed === 0) return;
    const bits = [added > 0 ? `${added} new` : "", removed > 0 ? `${removed} gone` : ""].filter(Boolean).join(" and ");
    rel.push(`${bits} between ${where}`);
  };
  both(r.types.added.length, r.types.removed.length, "types");
  both(r.districts.added.length, r.districts.removed.length, "districts");
  if (r.projects.added.length + r.projects.removed.length > 0) {
    const named = (xs: { from: string; to: string }[]) => list(xs.map((x) => `${project(x.from)} → ${project(x.to)}`), max);
    const bits: string[] = [];
    if (r.projects.added.length > 0) bits.push(`${r.projects.added.length} new (${named(r.projects.added)})`);
    if (r.projects.removed.length > 0) bits.push(`${r.projects.removed.length} gone (${named(r.projects.removed)})`);
    rel.push(`${bits.join(" and ")} between projects`);
  }
  if (rel.length > 0) out.push(`Relations: ${rel.join(", ")}.`);

  // --- cycles ---
  const cycles = (items: readonly CycleChange[], where: string, label: (k: string) => string) => {
    const words: Record<CycleChange["state"], [string, string]> = {
      new: [`new cycle between ${where}`, `new cycles between ${where}`],
      changed: [`cycle between ${where} changed`, `cycles between ${where} changed`],
      gone: [`cycle between ${where} resolved`, `cycles between ${where} resolved`],
    };
    for (const state of ["new", "changed", "gone"] as const) {
      const of = items.filter((x) => x.state === state);
      if (of.length === 0) continue;
      const [one, many] = words[state];
      const named = of.slice(0, max).map((x) => list(x.members.map(label), 4));
      const more = of.length > max ? `; and ${of.length - max} more` : "";
      out.push(`${of.length} ${of.length === 1 ? one : many}: ${named.join("; ")}${more}.`);
    }
  };
  cycles(c.cycles.projects, "projects", project);
  cycles(c.cycles.districts, "districts", district);

  // --- layering ---
  if (c.layering.length > 0) {
    out.push(`${plural(c.layering.length, "new dependency runs", "new dependencies run")} against the layer direction: ${list(c.layering.map((v) => `${project(v.from)} → ${project(v.to)}`), max)}.`);
  }

  // --- references ---
  if (c.projects.referencesCompared) {
    const pkgs: string[] = [];
    const refs: string[] = [];
    for (const p of c.projects.matched) {
      const ch = p.changes;
      for (const x of ch.packages?.added ?? []) pkgs.push(`${x.name} added in ${p.name}`);
      for (const x of ch.packages?.removed ?? []) pkgs.push(`${x.name} removed from ${p.name}`);
      for (const x of ch.packages?.changed ?? []) pkgs.push(packageChangeText(x, p.name));
      for (const x of ch.outsideProjects?.added ?? []) refs.push(`outside project ${x.name} added in ${p.name}`);
      for (const x of ch.outsideProjects?.removed ?? []) refs.push(`outside project ${x.name} removed from ${p.name}`);
      for (const x of ch.unresolved?.added ?? []) refs.push(`${x.name} no longer resolves in ${p.name}`);
      for (const x of ch.unresolved?.removed ?? []) refs.push(`${x.name} resolves again in ${p.name}`);
    }
    if (pkgs.length > 0) out.push(`Packages: ${list(pkgs, max)}.`);
    if (refs.length > 0) out.push(`References: ${list(refs, max)}.`);
  }

  // --- use ---
  if (c.usageCompared) {
    let unused = 0;
    let testsOnly = 0;
    let used = 0;
    for (const p of c.types.matched) {
      const u = p.changes.usage;
      if (!u) continue;
      if (u.after === "unused") unused++;
      else if (u.after === "testsOnly") testsOnly++;
      else if (u.before === "unused" || u.before === "testsOnly") used++;
    }
    const parts: string[] = [];
    if (unused > 0) parts.push(`${plural(unused, "type", "types")} became unused`);
    if (testsOnly > 0) parts.push(`${plural(testsOnly, "type is", "types are")} now used by tests only`);
    if (used > 0) parts.push(`${plural(used, "type is", "types are")} used again`);
    if (parts.length > 0) out.push(`Use: ${parts.join(", ")}.`);
  }
  return out;
}

/** Words of the fields of `TypeChanges` for `typeChangesText`. */
const CHANGE_FIELD_WORDS: Record<string, string> = {
  name: "name",
  namespace: "namespace",
  project: "project",
  kind: "kind",
  access: "access",
  role: "role",
  modifiers: "modifiers",
  files: "files",
  usage: "state of use",
  memberAccess: "access of members",
};

/**
 * What changed in a matched type, in words instead of field names: "2 members added, 1 removed; lines 40 → 52; access
 * and files". For lists of changed types (`look` with changes, the acceptance of an order).
 */
export function typeChangesText(ch: TypeChanges): string {
  const parts: string[] = [];
  const added = ch.membersAdded?.length ?? 0;
  const removed = ch.membersRemoved?.length ?? 0;
  if (added > 0 || removed > 0) parts.push([added > 0 ? `${plural(added, "member", "members")} added` : "", removed > 0 ? `${added > 0 ? removed : plural(removed, "member", "members")} removed` : ""].filter(Boolean).join(", "));
  else if (ch.members) parts.push(`members ${ch.members.before} → ${ch.members.after}`);
  if (ch.loc) parts.push(`lines ${ch.loc.before} → ${ch.loc.after}`);
  const known = new Set(["membersAdded", "membersRemoved", "members", "loc"]);
  const rest = Object.keys(ch).filter((f) => !known.has(f)).map((f) => CHANGE_FIELD_WORDS[f] ?? f);
  if (rest.length > 0) parts.push(list(rest, rest.length));
  return parts.join("; ") || "no change";
}

/**
 * The districts that followed their types (`ModelComparison.districts`) in one sentence, or null when none did:
 * "2 districts followed their types: Shop.Billing → Shop.Invoicing and Shop.Billing.Internal → Shop.Invoicing.Internal."
 * A district that only went with its renamed project (same namespace) is left out; the project says it.
 */
export function districtSummary(c: ModelComparison, options: SummaryOptions = {}): string | null {
  const max = Math.max(1, options.names ?? 3);
  const project = (id: string) => c.projectNames[id] ?? id;
  const ns = (key: string) => key.slice(key.lastIndexOf("|") + 1);
  const pairs = (c.districts ?? []).filter((d) => ns(d.before) !== ns(d.after));
  if (pairs.length === 0) return null;
  const names = pairs.map((d) => `${districtLabel(d.before, project)} → ${districtLabel(d.after, project)}`);
  return `${plural(pairs.length, "district", "districts")} followed ${pairs.length === 1 ? "its" : "their"} types: ${list(names, max)}.`;
}
