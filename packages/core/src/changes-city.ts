/**
 * The changes since the previous analysis, per building (lens "changes"): what the comparison of two models
 * (`compareModels`) means for each type of the new city, and where the types that went used to stand. Plain data that
 * serializes to JSON; the server sends it to the views (`changes` message), the view paints the lens from it, and the
 * same sentences go into the selection card.
 *
 * One kind per type of the new model, strongest first:
 *
 * - `added`: new since the previous analysis (also a new type under the old ID of a renamed one, `took`).
 * - `moved`: matched with a type of another district: it got a lot there, its old lot was left free.
 * - `renamed`: matched, the ID or the name changed, the building kept its lot (also when its namespace or project was
 *   renamed and the district followed).
 * - `changed`: same ID, the type itself changed (members, lines, access, kind, files …).
 * - `relations`: nothing in the type changed, but its relations to other types did (it uses others, or others use it).
 *
 * Facts and estimates stay apart: a match of confidence `low` is marked `weak`; the view hatches it and the card
 * says "probably". Unchanged types are not listed. Types that went (`gone`) carry their place and lot in the previous
 * city, so a view can find the brownfield they left.
 *
 * Pure logic, no DOM.
 */

import { comparisonIndex, memberSignature, type ModelComparison, type TypePair } from "./compare.js";
import { namespaceId } from "./ids.js";
import type { Model, TypeKind, TypeNode } from "./model.js";
import { signatureHash } from "./signature-hash.js";

export const CHANGE_KINDS = ["added", "moved", "renamed", "changed", "relations"] as const;
export type ChangeKind = (typeof CHANGE_KINDS)[number];

/** A lot of the previous city: x, z, width, depth in world metres (one decimal), as in `CityPackage.lot`. */
export type LotBox = [number, number, number, number];

/** A type of the new model that changed since the previous analysis. Only fields that say something are present. */
export interface ChangedType {
  /** ID in the new model. */
  id: string;
  kind: ChangeKind;
  /** The match rests on weak evidence (confidence `low`): an estimate, not a fact. Renamed and moved only. */
  weak?: true;
  /**
   * With `weak` and a new ID: the ID in the previous model. The selection of a window follows sure matches only
   * (`city.follow`); with this, a window can offer the probable successor of a selected type that is gone.
   */
  fromId?: string;
  /** Renamed or moved, and the name changed (not only its namespace or project): the qualified name before. */
  from?: string;
  /** Renamed or moved, and the namespace or project changed: where it was ("Shop.Billing in Shop.Core"). */
  fromPlace?: string;
  /** Moved: its lot in the previous city, a brownfield now unless something else took it. */
  lot?: LotBox;
  /** Other changes of the type itself, names of `TypeChanges` fields: kind, access, role, modifiers, files, usage, memberAccess. */
  fields?: string[];
  /** Member signatures added and removed (both models have members). */
  members?: [number, number];
  /** Number of members before and after, when it changed and signatures were not compared. */
  memberCount?: [number, number];
  /** Lines of code before and after. */
  lines?: [number, number];
  /** Relations of this type to other types, added and gone (one per other type and kind). Not for new types. */
  uses?: [number, number];
  /** Relations of other types to this one, added and gone. */
  usedBy?: [number, number];
  /** Evidence matches: the signals that agreed, and the doubts (`compare.ts`). */
  evidence?: string[];
  doubts?: string[];
  /** A new type under an ID that belonged to a type that was renamed: that type's qualified name now. */
  took?: string;
  /** Which members are new, changed or gone (both models have members, `CityChanges.members`). Not for new types. */
  memberChanges?: MemberChanges;
}

/**
 * The members of a matched type that changed, by their signature relative to the type (`memberSignature`, e.g.
 * "Issue(Shop.Billing.Invoice)", which a rename of the type keeps), so a view finds them on the floors of the
 * building. `changed`: same signature, other lines or access. Against a print of the chronicle the signatures are its
 * hashes (`hashed`, `signatureHash`): new and gone can be told, changed ones not. At most `CITY_MEMBERS_LISTED` per
 * list; `more` counts those left out.
 */
export interface MemberChanges {
  added?: string[];
  removed?: string[];
  changed?: string[];
  hashed?: true;
  more?: number;
}

/** At most this many members per list and type travel in `MemberChanges`. */
export const CITY_MEMBERS_LISTED = 200;

/** A type of the previous model that is gone: removed, or several new types could be it (nobody inherited). */
export interface GoneType {
  /** ID in the previous model. */
  id: string;
  qualifiedName: string;
  kind: TypeKind;
  /** Where it stood: "Shop.Billing in Shop.Core". */
  place: string;
  lines: number;
  /** Several equally good successors (IDs in the new model, at most 3): nothing was carried over. */
  candidates?: string[];
  /** Its lot in the previous city. */
  lot?: LotBox;
}

export interface CityChangeCounts {
  added: number;
  moved: number;
  renamed: number;
  changed: number;
  relations: number;
  /** Moved and renamed ones on weak evidence (counted in `moved` and `renamed` as well). */
  weak: number;
  removed: number;
  ambiguous: number;
}

/** The changes per building, for the lens "changes". */
export interface CityChanges {
  /** When the previous analysis was made (ISO). */
  since: string;
  /** Changed types of the new model, sorted by ID. */
  types: ChangedType[];
  /** Types of the previous model that are gone, sorted by ID. */
  gone: GoneType[];
  /** All of them, also those left out beyond `CITY_CHANGES_MAX`. */
  counts: CityChangeCounts;
  /** Entries left out: relation-only ones first, then changed ones. */
  omitted?: number;
  /**
   * Both models have members, so the members were compared: a changed type without `memberChanges` kept its members
   * as they were. Absent: what the floors of a building changed is not known.
   */
  members?: true;
}

/**
 * At most this many entries (types and gone) travel to a view (20,000 were up to 4.4 MB at L). A change of 10 % of
 * a large solution (100,000 types) has some 30,000 relation-only entries; those go first.
 */
export const CITY_CHANGES_MAX = 10_000;

export interface CityChangesOptions {
  since: string;
  /** The lot a type of the previous model had in the previous city. */
  lotOf?: (beforeId: string) => LotBox | undefined;
  /** Default `CITY_CHANGES_MAX`. */
  max?: number;
  /** The members of `before` are the hashes of a print (`modelOfPrint`): `MemberChanges.hashed`, no changed members. */
  memberHashes?: boolean;
}

/** Fields of `TypeChanges` that the other columns of `ChangedType` already say, or that the kind says. */
const SAID = new Set(["name", "namespace", "project", "members", "membersAdded", "membersRemoved", "loc"]);

/** "Shop.Billing in Shop.Core"; the global namespace by name; the namespace alone where it is named like its project. */
function placeOf(ns: string, project: string): string {
  if (ns === project) return ns;
  return `${ns === "" ? "the global namespace" : ns} in ${project}`;
}

/** The changes per building of a comparison of `before` with `after` (the models `compareModels` was given). */
export function cityChanges(c: ModelComparison, before: Model, after: Model, options: CityChangesOptions): CityChanges {
  const index = comparisonIndex(c);
  // Only the types the comparison names are looked up.
  const wantBefore = new Set<string>();
  const wantAfter = new Set<string>();
  for (const p of c.types.matched) {
    wantBefore.add(p.before);
    wantAfter.add(p.after);
  }
  for (const t of c.types.removed) wantBefore.add(t.id);
  for (const a of c.types.ambiguous) wantBefore.add(a.before.id);
  const old = new Map<string, TypeNode>();
  const now = new Map<string, TypeNode>();
  for (const t of before.types) if (wantBefore.has(t.id)) old.set(t.id, t);
  for (const t of after.types) if (wantAfter.has(t.id)) now.set(t.id, t);
  const oldProject = new Map(before.projects.map((p) => [p.id, p.name]));
  const newProject = new Map(after.projects.map((p) => [p.id, p.name]));
  const oldPlace = (t: TypeNode) => placeOf(t.ns, oldProject.get(t.project) ?? t.project);
  const lot = (id: string): LotBox | undefined => {
    const l = options.lotOf?.(id);
    return l ? [round(l[0]), round(l[1]), round(l[2]), round(l[3])] : undefined;
  };

  const entries = new Map<string, ChangedType>();
  const counts: CityChangeCounts = { added: 0, moved: 0, renamed: 0, changed: 0, relations: 0, weak: 0, removed: c.types.removed.length, ambiguous: c.types.ambiguous.length };

  // New types; one under the old ID of a renamed type names it.
  const renamedFrom = new Map<string, TypePair>();
  for (const p of c.types.matched) if (p.before !== p.after) renamedFrom.set(p.before, p);
  for (const t of c.types.added) {
    const e: ChangedType = { id: t.id, kind: "added" };
    const took = t.reusesId ? renamedFrom.get(t.id) : undefined;
    if (took) e.took = took.qualifiedName;
    entries.set(t.id, e);
  }

  // Members: both models have them, so the comparison told new and gone ones apart; lines and access per signature
  // tell the changed ones (not against the hashes of a print, which keep neither).
  const membersCompared = before.members !== undefined && after.members !== undefined;
  const sizes = membersCompared && options.memberHashes !== true ? memberSizes(before, after, wantBefore, wantAfter) : null;

  for (const p of c.types.matched) {
    const b = old.get(p.before);
    const a = now.get(p.after);
    const e: ChangedType = { id: p.after, kind: "changed" };
    // Moved: its district now is not where its old district went (a renamed namespace or project takes its types along).
    const fromDistrict = b ? namespaceId(b.project, b.ns) : null;
    const toDistrict = a ? namespaceId(a.project, a.ns) : null;
    const otherDistrict = fromDistrict !== null && toDistrict !== null && index.groupAfterOf(fromDistrict) !== toDistrict;
    const placeChanged = !!b && !!a && (b.ns !== a.ns || (oldProject.get(b.project) ?? b.project) !== (newProject.get(a.project) ?? a.project));
    if (otherDistrict) e.kind = "moved";
    else if (p.before !== p.after || p.changes.name || placeChanged) e.kind = "renamed";
    if (e.kind !== "changed") {
      // The old name when the name itself changed; a new namespace or project alone is said by the old place.
      const was = b?.qualifiedName;
      if (b && (placeChanged || otherDistrict)) e.fromPlace = oldPlace(b);
      if (was !== undefined && was !== p.qualifiedName && (p.changes.name || !e.fromPlace)) e.from = was;
      if (p.match.confidence === "low") {
        e.weak = true;
        if (p.before !== p.after) e.fromId = p.before;
      }
      if (p.match.by === "evidence") {
        if (p.match.evidence.length > 0) e.evidence = [...p.match.evidence];
        if (p.match.doubts && p.match.doubts.length > 0) e.doubts = [...p.match.doubts];
      }
      if (e.kind === "moved") {
        const l = lot(p.before);
        if (l) e.lot = l;
      }
    }
    const ch = p.changes;
    const fields = Object.keys(ch).filter((k) => !SAID.has(k));
    if (fields.length > 0) e.fields = fields;
    if (ch.membersAdded || ch.membersRemoved) e.members = [ch.membersAdded?.length ?? 0, ch.membersRemoved?.length ?? 0];
    else if (ch.members) e.memberCount = [ch.members.before, ch.members.after];
    if (ch.loc) e.lines = [ch.loc.before, ch.loc.after];
    // A pair that only kept its ID and changed nothing says nothing (the comparison does not list those).
    if (e.kind === "changed" && !contentChanged(e)) continue;
    if (membersCompared) {
      const mc = memberChangesOf(p, sizes, options.memberHashes === true);
      if (mc) e.memberChanges = mc;
    }
    entries.set(p.after, e);
  }

  // Relations: by the new IDs; old relations of types that went count for the type at the other end.
  const relation = (id: string | undefined, side: "uses" | "usedBy", slot: 0 | 1) => {
    if (id === undefined) return;
    let e = entries.get(id);
    if (e?.kind === "added") return;
    if (!e) {
      e = { id, kind: "relations" };
      entries.set(id, e);
    }
    const pair = (e[side] ??= [0, 0]);
    pair[slot]++;
  };
  for (const r of c.relations.types.added) {
    relation(r.from, "uses", 0);
    if (r.to !== r.from) relation(r.to, "usedBy", 0);
  }
  for (const r of c.relations.types.removed) {
    const from = index.afterOf(r.from);
    const to = index.afterOf(r.to);
    relation(from, "uses", 1);
    if (to !== from) relation(to, "usedBy", 1);
  }

  for (const e of entries.values()) {
    counts[e.kind]++;
    if (e.weak) counts.weak++;
  }

  const gone: GoneType[] = [];
  const goneOf = (id: string, fallback: { qualifiedName: string; kind: TypeKind; project: string }): GoneType => {
    const b = old.get(id);
    const g: GoneType = {
      id,
      qualifiedName: b?.qualifiedName ?? fallback.qualifiedName,
      kind: b?.kind ?? fallback.kind,
      place: b ? oldPlace(b) : placeOf("", oldProject.get(fallback.project) ?? fallback.project),
      lines: b?.metrics.loc ?? 0,
    };
    const l = lot(id);
    if (l) g.lot = l;
    return g;
  };
  for (const t of c.types.removed) gone.push(goneOf(t.id, t));
  for (const a of c.types.ambiguous) {
    const g = goneOf(a.before.id, a.before);
    g.candidates = a.candidates.slice(0, 3).map((x) => x.id);
    gone.push(g);
  }
  gone.sort((x, y) => (x.id < y.id ? -1 : x.id > y.id ? 1 : 0));

  // Too many for a view: the gone ones and the strongest kinds stay, relation-only ones go first.
  const max = Math.max(0, options.max ?? CITY_CHANGES_MAX);
  let types = [...entries.values()];
  let omitted = 0;
  if (types.length + gone.length > max) {
    const rank = (e: ChangedType) => CHANGE_KINDS.indexOf(e.kind);
    types.sort((x, y) => rank(x) - rank(y) || (x.id < y.id ? -1 : 1));
    const room = Math.max(0, max - Math.min(gone.length, max));
    omitted = types.length - room + Math.max(0, gone.length - max);
    types = types.slice(0, room);
    gone.length = Math.min(gone.length, max);
  }
  types.sort((x, y) => (x.id < y.id ? -1 : x.id > y.id ? 1 : 0));
  const out: CityChanges = { since: options.since, types, gone, counts };
  if (omitted > 0) out.omitted = omitted;
  if (membersCompared) out.members = true;
  return out;
}

/** Lines and access of the members of the types wanted, per type ID and signature; `before` and `after` apart. */
interface MemberSizes {
  before: Map<string, Map<string, [number, string]>>;
  after: Map<string, Map<string, [number, string]>>;
}

function memberSizes(before: Model, after: Model, wantBefore: ReadonlySet<string>, wantAfter: ReadonlySet<string>): MemberSizes {
  const of = (model: Model, want: ReadonlySet<string>) => {
    const out = new Map<string, Map<string, [number, string]>>();
    for (const m of model.members ?? []) {
      if (!want.has(m.type)) continue;
      let byType = out.get(m.type);
      if (!byType) out.set(m.type, (byType = new Map()));
      byType.set(memberSignature(m.id, m.type, m.name), [m.loc ?? 0, m.access]);
    }
    return out;
  };
  return { before: of(before, wantBefore), after: of(after, wantAfter) };
}

/** The members of a matched type that came, went or changed (`MemberChanges`); undefined when none did. */
function memberChangesOf(p: TypePair, sizes: MemberSizes | null, hashed: boolean): MemberChanges | undefined {
  const added = p.changes.membersAdded ?? [];
  const removed = p.changes.membersRemoved ?? [];
  const changed = new Set<string>((p.changes.memberAccess ?? []).map((x) => x.member));
  if (sizes) {
    const b = sizes.before.get(p.before);
    const a = sizes.after.get(p.after);
    if (b && a) for (const [sig, [loc]] of a) {
      const was = b.get(sig);
      if (was && was[0] !== loc) changed.add(sig);
    }
  }
  if (added.length + removed.length + changed.size === 0) return undefined;
  const out: MemberChanges = {};
  let more = 0;
  const cut = (list: readonly string[]) => {
    more += Math.max(0, list.length - CITY_MEMBERS_LISTED);
    return list.length > CITY_MEMBERS_LISTED ? list.slice(0, CITY_MEMBERS_LISTED) : [...list];
  };
  if (added.length > 0) out.added = cut(added);
  if (removed.length > 0) out.removed = cut(removed);
  if (changed.size > 0) out.changed = cut([...changed].sort(compareSignatures));
  if (hashed) out.hashed = true;
  if (more > 0) out.more = more;
  return out;
}

const compareSignatures = (x: string, y: string) => (x < y ? -1 : x > y ? 1 : 0);

/**
 * How a member of a type (by ID and name, as the floors of its building have them) fared in the changes of its type:
 * `added`, `changed`, `same`, or `unknown` when the members were not compared. `typeId` is its type in the new model.
 */
export function memberChangeOf(e: ChangedType | undefined, members: boolean, typeId: string): (memberId: string, name: string) => "added" | "changed" | "same" | "unknown" {
  if (!e) return () => "same";
  if (e.kind === "added") return () => "added";
  const mc = e.memberChanges;
  // Compared and nothing listed: the members stayed as they were. Not compared: only a type that changed in itself
  // leaves its members open.
  if (!mc) return () => (members || !contentChanged(e) ? "same" : "unknown");
  const added = new Set(mc.added ?? []);
  const changed = new Set(mc.changed ?? []);
  return (memberId, name) => {
    const sig = memberSignature(memberId, typeId, name);
    const key = mc.hashed ? signatureHash(sig) : sig;
    return added.has(key) ? "added" : changed.has(key) ? "changed" : "same";
  };
}

function round(v: number): number {
  return Math.round(v * 10) / 10;
}

/** The type itself changed (not only its name, place or relations): the view draws a grid on its walls. */
export function contentChanged(e: ChangedType): boolean {
  return !!(e.fields || e.members || e.memberCount || e.lines);
}

/** Types changed in any way and types gone: the number the window and `look` name. */
export function cityChangesTotal(counts: CityChangeCounts): number {
  return counts.added + counts.moved + counts.renamed + counts.changed + counts.relations + counts.removed + counts.ambiguous;
}

const n = (v: number) => v.toLocaleString("en-US");
const plural = (v: number, one: string, many: string) => `${n(v)} ${v === 1 ? one : many}`;

/** "2 new, 3 renamed, 1 moved, 4 changed, 6 with other relations, 1 removed" (zeros left out); "" when nothing changed. */
export function cityChangesSummary(counts: CityChangeCounts): string {
  const parts: string[] = [];
  if (counts.added > 0) parts.push(`${n(counts.added)} new`);
  if (counts.renamed > 0) parts.push(`${n(counts.renamed)} renamed`);
  if (counts.moved > 0) parts.push(`${n(counts.moved)} moved`);
  if (counts.changed > 0) parts.push(`${n(counts.changed)} changed`);
  if (counts.relations > 0) parts.push(`${n(counts.relations)} with other relations only`);
  if (counts.removed > 0) parts.push(`${n(counts.removed)} removed`);
  if (counts.ambiguous > 0) parts.push(`${n(counts.ambiguous)} without a sure successor`);
  return parts.join(", ");
}

/** One line of the card: a fact from the comparison, or an estimate (a weak match). */
export interface ChangeLine {
  text: string;
  estimate?: true;
}

const EVIDENCE_WORDS: Record<string, string> = {
  fullName: "the full name",
  name: "the name",
  file: "its file",
  folder: "its folder",
  members: "its members",
  relations: "its relations",
  size: "its size",
  namespace: "its namespace",
  project: "its project",
  outer: "its outer type",
};

function words(list: readonly string[]): string {
  if (list.length <= 1) return list.join("");
  return `${list.slice(0, -1).join(", ")} and ${list[list.length - 1]}`;
}

function pairText(pair: [number, number], more: string, fewer: string): string | null {
  const parts: string[] = [];
  if (pair[0] > 0) parts.push(`${n(pair[0])} ${more}`);
  if (pair[1] > 0) parts.push(`${n(pair[1])} ${fewer}`);
  return parts.length > 0 ? parts.join(", ") : null;
}

/**
 * What the selection card says about a changed type, the statement first. A weak match is an estimate and says so;
 * what changed in the type itself is a fact of the comparison either way.
 */
export function changedTypeLines(e: ChangedType): ChangeLine[] {
  const out: ChangeLine[] = [];
  const how = e.from ? `from ${e.from}` : e.fromPlace ? `with its namespace or project, from ${e.fromPlace}` : "";
  switch (e.kind) {
    case "added":
      out.push({ text: "New since the last analysis." });
      if (e.took) out.push({ text: `Its ID belonged to a type that was renamed: now ${e.took}.` });
      break;
    case "moved":
      if (e.weak) out.push({ text: `Probably moved here from ${e.fromPlace ?? "another district"}${e.from ? ` (was ${e.from})` : ""}.`, estimate: true });
      else out.push({ text: `Moved here from ${e.fromPlace ?? "another district"}${e.from ? ` (was ${e.from})` : ""}.` });
      out.push({ text: e.lot ? "It got a lot in this district; its old lot is free now." : "It got a lot in this district." });
      break;
    case "renamed":
      if (e.weak) out.push({ text: `Probably renamed ${how || "since the last analysis"}.`, estimate: true });
      else out.push({ text: e.from ? `Renamed ${how}.` : e.fromPlace ? `Its namespace or project was renamed: before in ${e.fromPlace}.` : "Renamed since the last analysis." });
      out.push({ text: "It kept its lot." });
      break;
    case "changed":
      out.push({ text: "Changed since the last analysis." });
      break;
    case "relations":
      out.push({ text: "The type is unchanged; its relations to other types changed." });
      break;
  }
  if (e.weak) {
    const by = (e.evidence ?? []).map((x) => EVIDENCE_WORDS[x] ?? x);
    out.push({ text: `An estimate on weak evidence${by.length > 0 ? `: ${words(by)} agree` : ""}${e.doubts && e.doubts.length > 0 ? `, with doubts` : ""}. Zoning, to-do list and notes did not follow it.`, estimate: true });
  }
  if (e.members) {
    const t = pairText(e.members, e.members[0] === 1 ? "member added" : "members added", e.members[1] === 1 ? "member removed" : "members removed");
    if (t) out.push({ text: `${t}.` });
  } else if (e.memberCount) out.push({ text: `Members: ${n(e.memberCount[0])} → ${n(e.memberCount[1])}.` });
  if (e.lines) out.push({ text: `Lines: ${n(e.lines[0])} → ${n(e.lines[1])}.` });
  if (e.fields && e.fields.length > 0) out.push({ text: `Also changed: ${words(e.fields.map((f) => FIELD_WORDS[f] ?? f))}.` });
  if (e.uses) {
    const t = pairText(e.uses, e.uses[0] === 1 ? "new relation to another type" : "new relations to other types", "gone");
    if (t) out.push({ text: `Uses: ${t}.` });
  }
  if (e.usedBy) {
    const t = pairText(e.usedBy, e.usedBy[0] === 1 ? "type more uses it" : "types more use it", "fewer");
    if (t) out.push({ text: `Used by: ${t}.` });
  }
  return out;
}

const FIELD_WORDS: Record<string, string> = {
  kind: "kind",
  access: "access",
  role: "role",
  modifiers: "modifiers",
  files: "files",
  usage: "state of use",
  memberAccess: "access of members",
};

/** What the list and a toast say about a type that went. */
export function goneTypeLine(g: GoneType): string {
  if (g.candidates && g.candidates.length > 0) {
    return `${g.qualifiedName} is gone without a sure successor: ${plural(g.candidates.length, "new type", "new types")} could be it, nothing was carried over. It stood in ${g.place}.`;
  }
  return `${g.qualifiedName} was removed. It stood in ${g.place}.`;
}

/** The word of a kind for lists and the legend. */
export const CHANGE_WORDS: Record<ChangeKind, string> = {
  added: "new",
  moved: "moved",
  renamed: "renamed",
  changed: "changed",
  relations: "relations only",
};
