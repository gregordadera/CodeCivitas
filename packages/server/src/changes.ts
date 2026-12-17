/**
 * The changes between two analyses of the same model file: the comparison of `core` (`compareModels`), what
 * follows from it for the stores that hang on type IDs, and what `look` says about it.
 *
 * Which store follows which match:
 *
 * - The city plan follows every match (`comparisonIndex(c).afterOf`), weak ones too: a lot is a place, not a judgement,
 *   and a building that stays where it was is easy to see and to move.
 * - Zoning, to-do list, bookmarks and local notes follow only `certain` and `high` matches (`sureSuccessor`). A weak
 *   match (`low`) is named in `look` and carries nothing over, with one exception: when the new model gives the old ID
 *   to another type (`reusesId`), the entry follows even a weak match, because staying would hang it on a stranger.
 * - A type the comparison saw go (removed, or several equally good successors) leaves its entries where they are; the
 *   zoning then no longer looks for it by name (`ZoningEntry.lost`).
 */

import {
  CHANGES_LINES_MAX,
  cityChanges,
  cityChangesSummary,
  cityChangesTotal,
  compareModels,
  comparisonIndex,
  comparisonSummary,
  districtSummary,
  typeChangesText,
  type CityChanges,
  type ComparisonIndex,
  type LotBox,
  type Model,
  type ModelChangesInfo,
  type ModelComparison,
  type TypePair,
} from "@codecivitas/core";
import { TOOL_LOOK } from "./tools.js";

/** The changes since the previous analysis of the model now shown. */
export interface ModelChanges {
  comparison: ModelComparison;
  index: ComparisonIndex;
  /** When the previous analysis was made: `analyzedAt` of its model, else when the server read it (ISO). */
  since: string;
  /** How long the comparison took, in ms. */
  ms: number;
  /** What followed the renamed and moved types: entries per store. */
  followed: Followed;
  /** The changes per building, for the lens "changes" (`cityChanges`). */
  city: CityChanges;
  /** How long `city` took, in ms. */
  cityMs: number;
}

export interface Followed {
  /** Buildings whose lot followed their type. */
  plan: number;
  zoning: number;
  todos: number;
  bookmarks: number;
  notes: number;
  /** Districts and cities whose lot followed a renamed namespace or project (counted apart from the buildings). */
  districts?: number;
  cities?: number;
  /** Regions whose lot followed a renamed solution folder. */
  regions?: number;
}

/** Where stores that inherit only sure matches find a type of the previous analysis. */
export type Succession = (oldId: string) => string | null | undefined;

/**
 * True when the new model lacks a type ID of the old one: then a type may have been renamed or moved, and the city plan
 * has to follow it before the layout. Otherwise only content changed (or a type took over the ID of a renamed one,
 * which the comparison after the layout finds). Cheap: one pass over the types.
 */
export function typesVanished(before: Model, after: Model): boolean {
  return runAll(typesVanishedSteps(before, after));
}

/** Types between two yields of `idsVanishedSteps` (at 100,000 types the whole pass takes 20 to 30 ms). */
const VANISHED_STEP_TYPES = 16_384;

function* typesVanishedSteps(before: Model, after: Model): Generator<void, boolean, undefined> {
  const now = new Set<string>();
  for (let i = 0; i < after.types.length; i++) {
    now.add(after.types[i]!.id);
    if ((i + 1) % VANISHED_STEP_TYPES === 0) yield;
  }
  for (let i = 0; i < before.types.length; i++) {
    if (!now.has(before.types[i]!.id)) return true;
    if ((i + 1) % VANISHED_STEP_TYPES === 0) yield;
  }
  return false;
}

function runAll<T>(steps: Generator<void, T, undefined>): T {
  for (;;) {
    const r = steps.next();
    if (r.done) return r.value;
  }
}

/** The solution folders (regions) of a model, with every folder above them. */
function foldersOf(model: Model): Set<string> {
  const out = new Set<string>();
  for (const p of model.projects) {
    if (!p.folder) continue;
    const parts = p.folder.split("/");
    for (let k = 1; k <= parts.length; k++) out.add(parts.slice(0, k).join("/"));
  }
  return out;
}

/**
 * Did an ID of the city go that a rename may have given another: a type ID, or a solution folder (a region, `~r:…`)?
 * Namespaces and projects are part of every type ID below them; a solution folder is not, so a renamed folder
 * alone leaves every type ID as it was. Then the comparison runs before the layout, so the plan follows first.
 */
export function idsVanished(before: Model, after: Model): boolean {
  return runAll(idsVanishedSteps(before, after));
}

/** `idsVanished` in steps, for a server that must not block for it; one code path. */
export function* idsVanishedSteps(before: Model, after: Model): Generator<void, boolean, undefined> {
  if (yield* typesVanishedSteps(before, after)) return true;
  const now = foldersOf(after);
  for (const f of foldersOf(before)) if (!now.has(f)) return true;
  return false;
}

/** Compares the previous analysis with the new one. `lotOf` gives the lot a type had in the previous city. */
export function compareAnalyses(before: Model, after: Model, since: string, lotOf?: (beforeId: string) => LotBox | undefined): ModelChanges {
  const start = performance.now();
  const comparison = compareModels(before, after);
  const ms = performance.now() - start;
  const city = cityChanges(comparison, before, after, { since, ...(lotOf ? { lotOf } : {}) });
  const cityMs = performance.now() - start - ms;
  return changesFrom(comparison, city, since, ms, cityMs);
}

/** The changes of a comparison made elsewhere (the model worker), as `compareAnalyses` gives them. */
export function changesFrom(comparison: ModelComparison, city: CityChanges, since: string, ms: number, cityMs: number): ModelChanges {
  return { comparison, index: comparisonIndex(comparison), since, ms, followed: { plan: 0, zoning: 0, todos: 0, bookmarks: 0, notes: 0 }, city, cityMs };
}

/**
 * The lot of every type of `model` in its city, by the type's index in `model.types` (NaN where it has none): what the
 * comparison in the model worker (`ModelWorker.compare`) takes of the previous city.
 */
export function typeLots(model: Model, city: { lot: Float32Array }, nodeOf: ReadonlyMap<string, number>): Float32Array {
  const out = new Float32Array(model.types.length * 4).fill(Number.NaN);
  model.types.forEach((t, k) => {
    const i = nodeOf.get(t.id);
    if (i !== undefined) out.set(city.lot.subarray(i * 4, i * 4 + 4), k * 4);
  });
  return out;
}

/** The lot of a node in a city package (`CityPackage.lot`), by ID. */
export function lotsOf(city: { lot: Float32Array }, nodeOf: ReadonlyMap<string, number>): (id: string) => LotBox | undefined {
  return (id) => {
    const i = nodeOf.get(id);
    if (i === undefined) return undefined;
    const l = city.lot;
    return [l[i * 4]!, l[i * 4 + 1]!, l[i * 4 + 2]!, l[i * 4 + 3]!];
  };
}

/**
 * What `look` says in the lens "changes": what the colours on screen stand for, with numbers, and the first few by
 * name and ID. Without a previous analysis it says that there is nothing to compare yet.
 */
export function changesLensLook(changes: ModelChanges | null, label: (id: string) => string): string[] {
  if (!changes) return ["The lens changes shows nothing yet: there is no earlier analysis of this model to compare with. The next analysis fills it."];
  const city = changes.city;
  const total = cityChangesTotal(city.counts);
  const when = shortTime(changes.since);
  if (total === 0) return [`The lens changes shows the city dimmed: nothing changed since the previous analysis (${when}).`];
  const out = [`The lens changes colours what changed since the previous analysis (${when}): ${cityChangesSummary(city.counts)}; the rest is dimmed.`];
  const c = city.counts;
  if (c.weak > 0) out.push(`${c.weak} of them ${c.weak === 1 ? "is a weak match" : "are weak matches"}, hatched: an estimate, not a fact.`);
  if (c.removed + c.ambiguous > 0) out.push("Types that went are not drawn; their lots are free (gravel), the window lists them.");
  const order = ["added", "moved", "renamed", "changed"] as const;
  const shown = city.types.filter((t) => t.kind !== "relations").sort((x, y) => order.indexOf(x.kind as (typeof order)[number]) - order.indexOf(y.kind as (typeof order)[number]));
  if (shown.length > 0) {
    const first = shown.slice(0, 5).map((t) => `${label(t.id)} = ${t.id} (${t.kind}${t.weak ? ", weak" : ""}${t.from ? `, was ${t.from}` : ""})`);
    out.push(`For example: ${first.join("; ")}${shown.length > 5 ? `; and ${shown.length - 5} more` : ""}.`);
  }
  if (city.omitted) out.push(`${city.omitted} more were not sent to the window.`);
  return out;
}

/**
 * For the stores that inherit only sure matches: the new ID of an old type when the match is `certain` or `high` (or a
 * weak one whose old ID now names another type); null when the type is gone, ambiguous or only weakly matched; undefined
 * when the comparison does not know the ID as one that changed (it stayed, or it was not in the old model either).
 */
export function sureSuccessor(c: ModelComparison): Succession {
  const pairs = new Map<string, TypePair>();
  for (const p of c.types.matched) pairs.set(p.before, p);
  const gone = new Set<string>([...c.types.removed.map((t) => t.id), ...c.types.ambiguous.map((a) => a.before.id)]);
  const reused = new Set(c.types.added.filter((a) => a.reusesId).map((a) => a.id));
  return (id) => {
    const p = pairs.get(id);
    if (p) return p.after === id ? undefined : p.match.confidence !== "low" || reused.has(id) ? p.after : null;
    return gone.has(id) ? null : undefined;
  };
}

/**
 * For the zoning of districts (rings): the new ID of a district whose majority went there by sure matches alone
 * (`DistrictPair.sure`); undefined otherwise. A district that only weakly followed keeps its entry where it is.
 */
export function sureDistrictSuccessor(c: ModelComparison): (oldId: string) => string | undefined {
  const next = new Map<string, string>();
  for (const d of c.districts ?? []) if (d.sure) next.set(d.before, d.after);
  return (id) => next.get(id);
}

/**
 * IDs the selection of a window follows (the scene in the hub and every view, `city.follow`): sure matches of types
 * (as `sureSuccessor`), districts that followed by sure matches, matched projects. Pairs whose ID stays are left out.
 * `next` also takes member IDs of the recommended form (`m:<P>|<TypeKey>.<rest>`) along with their type.
 */
export interface IdFollow {
  pairs: [string, string][];
  next(id: string): string | undefined;
}

export function idFollow(c: ModelComparison): IdFollow {
  const sure = sureSuccessor(c);
  const index = comparisonIndex(c);
  const map = new Map<string, string>();
  for (const p of c.types.matched) {
    if (p.before === p.after) continue;
    const to = sure(p.before);
    if (typeof to === "string") map.set(p.before, to);
  }
  for (const p of c.projects.matched) if (p.before !== p.after) map.set(p.before, p.after);
  for (const d of c.districts ?? []) if (d.sure) map.set(d.before, index.groupAfterOf(d.before, true));
  const next = (id: string): string | undefined => {
    const direct = map.get(id);
    if (direct !== undefined) return direct;
    if (!id.startsWith("m:")) return undefined;
    // A member of a renamed type: its ID is the type key and the rest (`memberSignature`); the rest stays.
    const bar = id.indexOf("|");
    for (let cut = id.lastIndexOf("."); cut > bar; cut = id.lastIndexOf(".", cut - 1)) {
      const owner = map.get(`t:${id.slice(2, cut)}`);
      if (owner?.startsWith("t:")) return `m:${owner.slice(2)}${id.slice(cut)}`;
    }
    // In path form a function of a module hangs at the module with "#" ("m:<package>|<module>#<name>"): a moved file
    // takes it along. C# IDs hold no "#".
    const hash = id.indexOf("#", bar);
    if (hash > bar) {
      const owner = map.get(`t:${id.slice(2, hash)}`);
      if (owner?.startsWith("t:")) return `m:${owner.slice(2)}${id.slice(hash)}`;
    }
    return undefined;
  };
  return { pairs: [...map], next };
}

/** Pairs of the comparison whose ID changed. */
function movedPairs(c: ModelComparison): TypePair[] {
  return c.types.matched.filter((p) => p.before !== p.after);
}

/** Weak matches that change the ID: zoning, to-do list and notes did not follow them. */
function weakPairs(c: ModelComparison): TypePair[] {
  const reused = new Set(c.types.added.filter((a) => a.reusesId).map((a) => a.id));
  return movedPairs(c).filter((p) => p.match.confidence === "low" && !reused.has(p.before));
}

/** "2026-11-26 10:42" in the local time of the server, which is the time of the user. */
export function shortTime(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  const two = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())} ${two(d.getHours())}:${two(d.getMinutes())}`;
}

/** The name of the old type of a pair, as the user knew it. */
function oldName(p: TypePair): string {
  return p.changes.name?.before ?? p.name;
}

const ENTRIES_MAX = 100;
const NAMES_MAX = 50;

function names(list: readonly string[], max: number): string {
  return list.length <= max ? list.join(", ") : `${list.slice(0, max).join(", ")} and ${list.length - max} more`;
}

function followedText(f: Followed): string | null {
  const parts: string[] = [];
  const add = (n: number, one: string, many: string) => n > 0 && parts.push(`${n} ${n === 1 ? one : many}`);
  add(f.plan, "lot", "lots");
  add(f.districts ?? 0, "district", "districts");
  add(f.cities ?? 0, "city", "cities");
  add(f.regions ?? 0, "region", "regions");
  add(f.zoning, "zoning entry", "zoning entries");
  add(f.todos, "to-do", "to-dos");
  add(f.bookmarks, "bookmark", "bookmarks");
  add(f.notes, "local note", "local notes");
  return parts.length > 0 ? `Carried over to the new names: ${parts.join(", ")}.` : null;
}

/** The counts of the lens Changes for `comparisonSummary`, when the changes per building are made. */
function cityCounts(changes: ModelChanges): { city?: CityChanges["counts"] } {
  const k = changes.city?.counts;
  return k ? { city: k } : {};
}

/**
 * The changes for the window (`ModelStatus.changes`): the count of types and the list in plain sentences, names without
 * IDs, at most `CHANGES_LINES_MAX` lines. The count leaves out the types whose only change is in their relations; the
 * window takes their number from the lens (`changes` message).
 */
export function changesInfo(changes: ModelChanges): ModelChangesInfo {
  const c = changes.comparison;
  const t = c.counts.types;
  // The first sentence counts as the lens Changes and the status line do.
  const lines = comparisonSummary(c, { names: 5, ...cityCounts(changes) });
  const districts = districtSummary(c, { names: 5 });
  if (districts) lines.push(districts);
  const moved = movedPairs(c);
  const room = () => CHANGES_LINES_MAX - lines.length;
  if (moved.length > 0 && room() > 1) {
    lines.push(`Renamed or moved (${moved.length}):`);
    const shown = moved.slice(0, Math.max(0, room() - 1));
    for (const p of shown) lines.push(`${oldName(p)} → ${p.qualifiedName}${p.match.confidence === "low" ? " (weak evidence)" : ""}`);
    if (moved.length > shown.length) lines.push(`and ${moved.length - shown.length} more`);
  }
  if (c.types.removed.length > 0 && room() > 0) lines.push(`Removed: ${names(c.types.removed.map((x) => x.qualifiedName), 20)}.`);
  if (c.types.added.length > 0 && room() > 0) lines.push(`New: ${names(c.types.added.map((x) => x.qualifiedName), 20)}.`);
  const followed = followedText(changes.followed);
  if (followed && room() > 0) lines.push(followed);
  // Counted like the lens "changes" without its relation-only entries, so the line of the window and the lens agree;
  // the comparison alone where there are no changes per building.
  const k = changes.city?.counts;
  const types = k ? cityChangesTotal(k) - k.relations : t.changed + t.removed + t.added + t.ambiguous;
  return { since: changes.since, types, lines: lines.slice(0, CHANGES_LINES_MAX) };
}

/**
 * How the lists of `look changes` name a type, by ID: the short name when it names this type alone, else the full
 * name, else the full name with the ID. `names` says whether a name leads to the type in the model shown (as `show`
 * and `look` read names); without it, a name must be unique among the entries. A type that is gone keeps a name only
 * when it is unique among the gone and no type of the model shown answers to it (`taken`): "Removed: Copy" beside
 * another Copy that stays would mislead.
 */
function shortNames(entries: readonly { name: string; qualifiedName: string; id: string }[], resolves: ((name: string, id: string) => boolean) | null | undefined, taken?: (name: string) => boolean): (id: string) => string {
  const count = (key: (e: { name: string; qualifiedName: string }) => string) => {
    const m = new Map<string, number>();
    for (const e of entries) m.set(key(e), (m.get(key(e)) ?? 0) + 1);
    return m;
  };
  const short = count((e) => e.name);
  const full = count((e) => e.qualifiedName);
  const byId = new Map<string, string>();
  for (const e of entries) {
    const unique = (k: string, m: Map<string, number>) => (m.get(k) ?? 0) === 1 && (resolves ? resolves(k, e.id) : true) && !(taken?.(k) ?? false);
    byId.set(e.id, unique(e.name, short) ? e.name : unique(e.qualifiedName, full) ? e.qualifiedName : `${e.qualifiedName} = ${e.id}`);
  }
  return (id) => byId.get(id) ?? id;
}

/**
 * What `look` says about the changes since the previous analysis. Short: the line about the types, the weak matches and
 * what followed them, and a pointer to the rest. `full`: every sentence of the summary and the types by name and ID.
 */
export function changesLook(
  changes: ModelChanges,
  options: { full?: boolean; names?: (name: string, id: string) => boolean; taken?: (name: string) => boolean } = {},
): string[] {
  const c = changes.comparison;
  const when = shortTime(changes.since);
  const summary = comparisonSummary(c, { names: options.full ? 5 : 3, ...cityCounts(changes) });
  const out: string[] = [];
  const weak = weakPairs(c);
  const weakLine =
    weak.length > 0
      ? `Weak ${weak.length === 1 ? "match" : "matches"} (the lot followed; zoning, to-do list and notes did not): ${names(
          weak.map((p) => `${oldName(p)} → ${p.name} = ${p.after}`),
          options.full ? ENTRIES_MAX : 3,
        )}.`
      : null;
  const followed = followedText(changes.followed);
  if (!options.full) {
    // The first sentence is about the types; the one on weak evidence is said by the line of weak matches.
    const rest = summary.slice(1).filter((s) => !/on weak evidence\.$/.test(s));
    out.push(`Changes since the previous analysis (${when}): ${summary[0] ?? "nothing compared."}${rest.length > 0 ? ` More (relations, cycles, layers, references): ${TOOL_LOOK} with changes.` : ""}`);
    const districts = districtSummary(c);
    if (districts) out.push(districts);
    if (weakLine) out.push(weakLine);
    if (followed) out.push(followed);
    return out;
  }
  out.push(`Changes since the previous analysis (${when}), compared in ${Math.round(changes.ms)} ms:`);
  out.push(...summary);
  const districts = districtSummary(c, { names: ENTRIES_MAX });
  if (districts) out.push(districts);
  const moved = movedPairs(c);
  if (moved.length > 0) {
    out.push(`Renamed or moved (${moved.length}):`);
    for (const p of moved.slice(0, ENTRIES_MAX)) {
      const how = p.match.by === "evidence" ? ` (${p.match.confidence === "low" ? "weak evidence" : "evidence"}: ${p.match.evidence.join(", ")})` : p.match.by === "hint" ? " (hint)" : "";
      out.push(`- ${oldName(p)} → ${p.qualifiedName} = ${p.after}, was ${p.before}${how}`);
    }
    if (moved.length > ENTRIES_MAX) out.push(`- and ${moved.length - ENTRIES_MAX} more`);
  }
  const edited = c.types.matched.filter((p) => p.before === p.after);
  // One way of naming in all three lists: the short name where it says which type, the full name
  // where the short one is shared, the ID only where the full name is shared too.
  const inModel = shortNames(
    edited.map((p) => ({ name: p.name, qualifiedName: p.qualifiedName, id: p.after })).concat(c.types.added),
    options.names,
  );
  const gone = shortNames(c.types.removed, null, options.taken);
  if (edited.length > 0) {
    out.push(`Changed in place (${edited.length}): ${names(edited.map((p) => `${inModel(p.after)} (${typeChangesText(p.changes)})`), NAMES_MAX)}.`);
  }
  if (c.types.removed.length > 0) out.push(`Removed (${c.types.removed.length}): ${names(c.types.removed.map((t) => gone(t.id)), NAMES_MAX)}.`);
  if (c.types.added.length > 0) out.push(`New (${c.types.added.length}): ${names(c.types.added.map((t) => `${inModel(t.id)}${t.reusesId ? " (the old name of a renamed type)" : ""}`), NAMES_MAX)}.`);
  if (c.types.ambiguous.length > 0) {
    out.push(`Several equally good successors, nothing carried over (${c.types.ambiguous.length}):`);
    for (const a of c.types.ambiguous.slice(0, ENTRIES_MAX)) out.push(`- ${a.before.qualifiedName} = ${a.before.id}: ${a.candidates.map((x) => x.id).join(", ")}`);
  }
  if (weakLine) out.push(weakLine);
  if (followed) out.push(followed);
  return out;
}
