/**
 * The provider's analysis of use in the city package (lens "Unused", stage 2).
 *
 * The view knows only the city package, so the verdict travels in it: two columns with one value per node (`usage`,
 * `usageWhy`) and a small table beside them (`usageInfo`: source, islands, notes, unused members). `attachUsage`
 * writes them from the reading of a model (`readUsage`); the functions below read them again, for the view and for
 * `look` on the server alike, so both tell the same story in the same words.
 *
 * Rules:
 * - Nothing is written for a model without `analyses.usage`. A view then shows stage 1 (`unused.ts`): a fact from
 *   the type relations, never a verdict.
 * - The verdict stays as the provider wrote it. A `keep` note stands beside it (`UsageBit.Kept`), so "kept on
 *   purpose" is a third level of confidence next to `likely` and `possible`, not a different state.
 * - Unknown reasons and doubts have no bit: the reader of the model left them out, nothing here invents a text.
 * - Candidates, not proof: every sentence here says what the analysis found, not that code is dead.
 */

import {
  Flag,
  NodeKind,
  type CityKeepNote,
  type CityPackage,
  type CityUsageInfo,
  type CityUsageMember,
} from "./city.js";
import {
  ROOT_KINDS,
  USAGE_DOUBTS,
  USAGE_DOUBTS_NEXT,
  USAGE_REASONS,
  type KnownRootKind,
  type KnownUsageDoubt,
  type KnownUsageReason,
  type Model,
} from "./model.js";
import type { NormalizedModel } from "./normalize.js";
import type { CodeOrder, LocalNote } from "./protocol.js";
import { linesAreFloor, linesOf } from "./unused.js";
import { isCandidate, readUsage, type NodeUsage, type UsageReading, type Verdict } from "./usage.js";

/** What the analysis says about a node: the low three bits of `CityPackage.usage`. */
export const UsageCode = {
  /** Not a building, or a type the model did not carry. */
  None: 0,
  /** No judgement: a test project, generated code, or a project the analysis left out. */
  NotJudged: 1,
  /** Reached from a root. */
  Used: 2,
  /** A root itself; its kind is in `usageWhy`. */
  Root: 3,
  /** Candidate: no root reaches it. */
  Unused: 4,
  /** Candidate: only tests reach it. */
  TestsOnly: 5,
} as const;
export type UsageCode = (typeof UsageCode)[keyof typeof UsageCode];
export const USAGE_CODE_MASK = 0x07;

/** Bits of `CityPackage.usage` above the code. */
export const UsageBit = {
  /** A candidate with at least one doubt: `possible` instead of `likely`. */
  Possible: 1 << 3,
  /** A `keep` note stands on it: kept on purpose. On a candidate, or on a root declared by an attribute. */
  Kept: 1 << 4,
  /** A candidate that only kept code reaches: it is needed as long as that code is kept. */
  Held: 1 << 5,
  /** A `keep` note on code that is used again: the note is no longer needed. */
  NoteNotNeeded: 1 << 6,
} as const;

const REASON_SHIFT = 0;
const DOUBT_SHIFT = 4;
/** `usageWhy` holds up to four reasons and twelve doubts. */
export const USAGE_WHY_REASONS_MAX = DOUBT_SHIFT - REASON_SHIFT;
export const USAGE_WHY_DOUBTS_MAX = 16 - DOUBT_SHIFT;

export const usageCodeOf = (value: number): UsageCode => (value & USAGE_CODE_MASK) as UsageCode;
export const isCandidateCode = (value: number): boolean => usageCodeOf(value) === UsageCode.Unused || usageCodeOf(value) === UsageCode.TestsOnly;

/** Reasons of a candidate from its `usageWhy`. */
export function reasonsOf(why: number): KnownUsageReason[] {
  return USAGE_REASONS.filter((_, i) => i < USAGE_WHY_REASONS_MAX && why & (1 << (REASON_SHIFT + i)));
}

/** Doubts of a candidate from its `usageWhy`. */
export function doubtsOf(why: number): KnownUsageDoubt[] {
  return USAGE_DOUBTS.filter((_, i) => i < USAGE_WHY_DOUBTS_MAX && why & (1 << (DOUBT_SHIFT + i)));
}

/** The low byte of a root's `usageWhy`: its kind plus one. */
const ROOT_KIND_MASK = 0xff;
/**
 * A bit of a root's `usageWhy` above its kind: a root of kind `markup` that is the class of a markup file, with code
 * behind it (`MainWindow.xaml.cs`, `Counter.razor.cs`): a page, window, view or component, not just a type the
 * markup names (a converter, a view model it binds to, an enum).
 */
export const ROOT_WITH_MARKUP_FILE = 1 << 8;
/** File names of the code behind a markup file. */
const CODE_BEHIND = /\.(xaml|axaml|razor|cshtml)\.cs$/i;

/** Kind of a root from its `usageWhy`; null for a kind the reader did not know. */
export function rootKindOf(why: number): KnownRootKind | null {
  return ROOT_KINDS[(why & ROOT_KIND_MASK) - 1] ?? null;
}

/** The root is the class of a markup file (`ROOT_WITH_MARKUP_FILE`). */
export const rootHasMarkupFile = (why: number): boolean => (why & ROOT_WITH_MARKUP_FILE) !== 0;

function whyOf(verdict: Verdict): number {
  if (verdict.state === "root") return verdict.root === null ? 0 : ROOT_KINDS.indexOf(verdict.root) + 1;
  if (!isCandidate(verdict)) return 0;
  let bits = 0;
  for (const r of verdict.reasons) {
    const i = USAGE_REASONS.indexOf(r);
    if (i >= 0 && i < USAGE_WHY_REASONS_MAX) bits |= 1 << (REASON_SHIFT + i);
  }
  for (const d of verdict.doubts) {
    const i = USAGE_DOUBTS.indexOf(d);
    if (i >= 0 && i < USAGE_WHY_DOUBTS_MAX) bits |= 1 << (DOUBT_SHIFT + i);
  }
  return bits;
}

/** The note that keeps a node: the provider's own comment first, then a suppressed rule, then an attribute. */
function keepNote(u: NodeUsage): CityKeepNote | null {
  const keeps = u.notes.filter((n) => n.kind === "keep");
  const note = keeps.find((n) => n.form === "comment") ?? keeps.find((n) => n.form === "suppression") ?? keeps[0];
  if (!note) return null;
  const out: CityKeepNote = { form: note.form };
  if (note.text !== undefined) out.text = note.text;
  if (note.via !== undefined) out.via = note.via;
  return out;
}

function codeOf(u: NodeUsage, note: CityKeepNote | null): number {
  const v = u.verdict;
  const stale = u.noteNotNeeded ? UsageBit.NoteNotNeeded : 0;
  switch (v.state) {
    case "notJudged":
      return UsageCode.NotJudged;
    case "used":
      return UsageCode.Used | stale;
    case "root":
      return UsageCode.Root | stale | (note && !u.noteNotNeeded ? UsageBit.Kept : 0);
    default:
      return (
        (v.state === "testsOnly" ? UsageCode.TestsOnly : UsageCode.Unused) |
        (v.confidence === "possible" ? UsageBit.Possible : 0) |
        (note ? UsageBit.Kept : 0) |
        (u.heldBy !== undefined && !note ? UsageBit.Held : 0)
      );
  }
}

/** True when the package carries the provider's verdict (stage 2). */
export function hasUsage(city: CityPackage | null): city is CityPackage & { usage: Uint8Array; usageWhy: Uint16Array; usageInfo: CityUsageInfo } {
  return !!city && city.stage === "full" && !!city.usage && !!city.usageWhy && !!city.usageInfo && city.usage.length === city.nodeCount && city.usageWhy.length === city.nodeCount;
}

/**
 * Writes the verdict of the analysis into a city package of the same model. Does nothing for building land and for
 * a model without `analyses.usage`. `reading` is the reading of the model when the caller has it already, and so is
 * `normalized` (`normalizeModel`): its relations as numbers find the islands faster than the IDs of the model.
 */
export function attachUsage(city: CityPackage, model: Model, reading: UsageReading = readUsage(model), normalized?: NormalizedModel): void {
  if (city.stage !== "full" || !reading.judged || !reading.source) return;
  const n = city.nodeCount;
  const usage = new Uint8Array(n);
  const why = new Uint16Array(n);
  const nodeOf = new Map<string, number>();
  for (let i = 0; i < n; i++) if (city.kind[i] === NodeKind.Building) nodeOf.set(city.strings[city.idRef[i]!]!, i);

  // Names only for what kept code holds, which is rare: the tables are made when the first is asked for.
  let names: { types: Map<string, string>; members: Map<string, string> } | null = null;
  const nameOf = (id: string): string => {
    if (!names) {
      const types = new Map<string, string>();
      for (const t of model.types) types.set(t.id, t.name);
      const members = new Map<string, string>();
      for (const m of model.members ?? []) members.set(m.id, `${types.get(m.type) ?? ""}.${m.name}`);
      names = { types, members };
    }
    return names.types.get(id) ?? names.members.get(id) ?? id;
  };

  const info: CityUsageInfo = {
    provider: reading.source.provider,
    analysis: reading.source.analysis,
    roots: { ...reading.roots },
    limits: [...reading.limits],
    notJudgedProjects: 0,
    islands: [],
    kept: [],
    held: [],
    members: [],
  };
  if (reading.source.version !== undefined) info.providerVersion = reading.source.version;
  if (model.source.analyzedAt !== undefined) info.analyzedAt = model.source.analyzedAt;
  const projects = new Set(model.projects.map((p) => p.id));
  for (const id of model.analyses?.usage?.notJudged ?? []) if (projects.has(id)) info.notJudgedProjects++;

  // Roots the analysis counts that no type or member carries: each production file of top-level statements is one
  // `entryPoint` without a node (`UsageAnalysis.roots`).
  const carried = new Map<string, number>();
  const carry = (u: NodeUsage) => {
    if (u.verdict.state === "root" && u.verdict.root !== null) carried.set(u.verdict.root, (carried.get(u.verdict.root) ?? 0) + 1);
  };
  for (const u of reading.types.values()) carry(u);
  for (const u of reading.members.values()) carry(u);
  const unplaced: Record<string, number> = {};
  for (const [kind, count] of Object.entries(reading.roots)) {
    const rest = (count ?? 0) - (carried.get(kind) ?? 0);
    if (rest > 0) unplaced[kind] = rest;
  }
  if (Object.keys(unplaced).length > 0) info.unplaced = unplaced;
  // The files of the types with a markup root, to tell a page or window (code behind a markup file) from a type the
  // markup only names.
  let files: Map<string, Model["types"][number]["files"]> | null = null;
  const filesOf = (id: string) => {
    if (!files) {
      files = new Map();
      for (const t of model.types) if (Array.isArray(t.files)) files.set(t.id, t.files);
    }
    return files.get(id) ?? [];
  };

  // Types: one verdict per building; the kind of entry of a root where the model names one.
  const entries: NonNullable<CityUsageInfo["entries"]> = [];
  for (const [id, u] of reading.types) {
    const node = nodeOf.get(id);
    if (node === undefined) continue;
    const note = keepNote(u);
    const code = codeOf(u, note);
    usage[node] = code;
    why[node] = whyOf(u.verdict);
    if (u.verdict.state === "root" && u.verdict.entry) entries.push({ node, ...u.verdict.entry });
    if (u.verdict.state === "root" && u.verdict.root === "markup" && filesOf(id).some((f) => typeof f?.path === "string" && CODE_BEHIND.test(f.path))) why[node]! |= ROOT_WITH_MARKUP_FILE;
    if (note && code & UsageBit.Kept) info.kept.push({ node, ...note });
    if (code & UsageBit.Held) info.held.push({ node, by: nameOf(u.heldBy!) });
  }
  if (entries.length > 0) info.entries = entries.sort((a, b) => a.node - b.node);
  info.kept.sort((a, b) => a.node - b.node);
  info.held.sort((a, b) => a.node - b.node);

  // Members: only those the analysis judged on their own, inside a type that is used.
  for (const m of model.members ?? []) {
    const u = reading.members.get(m.id);
    const owner = reading.types.get(m.type);
    const node = nodeOf.get(m.type);
    if (!u || !owner || node === undefined || !isCandidate(u.verdict) || isCandidate(owner.verdict)) continue;
    const note = keepNote(u);
    const row: CityUsageMember = { id: m.id, name: m.name, kind: m.kind, node, verdict: codeOf(u, note), why: whyOf(u.verdict), lines: Math.max(1, m.loc) };
    if (note) row.note = note;
    if (u.heldBy !== undefined && !note) row.heldBy = nameOf(u.heldBy);
    info.members.push(row);
  }

  info.islands = islandsOf(model, nodeOf, usage, normalized);
  city.usage = usage;
  city.usageWhy = why;
  city.usageInfo = info;
}

/**
 * Islands: unused types joined by relations among themselves. Whatever refers to an unused type is unused too (else
 * a root would reach it), so nothing outside such a group refers into it. Groups of two or more, nodes ascending.
 *
 * The groups depend only on which two unused buildings a relation joins, not on the order or the number of the
 * relations. So the relations of the normalized model (type rows, self-relations and dangling ends left out,
 * duplicates merged) give the same islands as those of the model, one lookup per type instead of two per relation.
 */
function islandsOf(model: Model, nodeOf: Map<string, number>, usage: Uint8Array, normalized?: NormalizedModel): number[][] {
  let any = false;
  for (let i = 0; i < usage.length && !any; i++) any = usageCodeOf(usage[i]!) === UsageCode.Unused;
  if (!any) return [];
  const parent = new Map<number, number>();
  const find = (x: number): number => {
    let root = x;
    while (parent.get(root) !== root) root = parent.get(root)!;
    for (let cur = x; cur !== root; ) {
      const next = parent.get(cur)!;
      parent.set(cur, root);
      cur = next;
    }
    return root;
  };
  const unused = (id: string): number | undefined => {
    const node = nodeOf.get(id);
    return node !== undefined && usageCodeOf(usage[node]!) === UsageCode.Unused ? node : undefined;
  };
  const join = (a: number | undefined, b: number | undefined): void => {
    if (a === undefined || b === undefined || a === b) return;
    if (!parent.has(a)) parent.set(a, a);
    if (!parent.has(b)) parent.set(b, b);
    const ra = find(a);
    const rb = find(b);
    if (ra !== rb) parent.set(Math.max(ra, rb), Math.min(ra, rb));
  };
  if (normalized) {
    const { types, edges, strings } = normalized;
    const nodeOfType = new Array<number | undefined>(types.count);
    for (let t = 0; t < types.count; t++) nodeOfType[t] = unused(strings[types.id[t]!]!);
    for (let e = 0; e < edges.count; e++) join(nodeOfType[edges.from[e]!], nodeOfType[edges.to[e]!]);
  } else for (const e of model.edges) join(unused(e.from), unused(e.to));
  const groups = new Map<number, number[]>();
  for (const node of parent.keys()) {
    const root = find(node);
    const list = groups.get(root);
    if (list) list.push(node);
    else groups.set(root, [node]);
  }
  return [...groups.values()].map((g) => g.sort((a, b) => a - b)).sort((a, b) => a[0]! - b[0]!);
}

// ---------------------------------------------------------------------------------------------------------
// Words: one sentence per reason and doubt, for the card, the list and `look`

/** Why something is a candidate: a sentence for the card, a few words for the list. */
export const USAGE_REASON_TEXT: Record<KnownUsageReason, { sentence: string; short: string }> = {
  noReferences: { sentence: "Nothing in the solution refers to it.", short: "no references" },
  unreachable: { sentence: "Only unused code refers to it.", short: "only unused code refers to it" },
  testsOnly: { sentence: "Only tests refer to it.", short: "only tests refer to it" },
};

/** What speaks against it: a sentence for the card, a few words for the list. */
export const USAGE_DOUBT_TEXT: Record<KnownUsageDoubt, { sentence: string; short: string }> = {
  nameInText: { sentence: "Its name appears as text (in a string, or in a file that is not C#): it may be loaded by name.", short: "name in text" },
  registeredByScan: { sentence: "A dependency injection scan of its assembly may register it.", short: "DI scan" },
  publicInLibrary: { sentence: "It is public in a library: code outside the solution may use it.", short: "public in a library" },
  friendAssembly: { sentence: "An assembly outside the solution may see it (InternalsVisibleTo).", short: "friend assembly" },
  serialized: { sentence: "A serializer may read or write it.", short: "serialized" },
  boundByName: { sentence: "Markup or a designer may bind to it by name.", short: "bound by name" },
  dynamicUse: { sentence: "Its type is used through `dynamic`: such uses are not visible to the analysis.", short: "dynamic use" },
  otherConfiguration: { sentence: "Its name appears in code of another build configuration (#if).", short: "other build configuration" },
  usedByDoubtful: { sentence: "A candidate with a doubt refers to it: what may run that candidate may run this one too.", short: "used by doubtful code" },
};

/** The words of the doubts in `USAGE_DOUBTS_NEXT` (none at present), for the lane that adds them to `USAGE_DOUBT_TEXT` with the window. */
export const USAGE_DOUBT_NEXT_TEXT: Readonly<Record<(typeof USAGE_DOUBTS_NEXT)[number], { sentence: string; short: string }>> = {};

/** What a root is, after "It is a root: ". */
export const ROOT_KIND_TEXT: Record<KnownRootKind, string> = {
  entryPoint: "an entry point",
  test: "a test",
  publicApi: "public API of a library used outside the solution",
  framework: "called by the framework",
  markup: "named in markup",
  declared: "declared as used by an attribute",
  generated: "used by generated code",
};

/** "note in the code", "attribute UsedImplicitly", "suppressed rule CA1812". */
export function keepNoteHow(note: CityKeepNote): string {
  if (note.form === "comment") return "note in the code";
  if (note.form === "attribute") return note.via ? `attribute ${note.via}` : "attribute";
  return note.via ? `suppressed rule ${note.via}` : "suppressed rule";
}

// ---------------------------------------------------------------------------------------------------------
// Candidates: what the list shows and the legend counts

export type Confidence = "likely" | "possible" | "kept";
const CONFIDENCE_RANK: Record<Confidence, number> = { likely: 0, possible: 1, kept: 2 };

/** One candidate of the analysis: a type (a building) or a member of a used type (a floor). */
export interface UsageCandidate {
  level: "type" | "member";
  /** Node of the building: the type, or the type the member belongs to. */
  node: number;
  /** ID of the type or member. */
  id: string;
  /** Simple name of the type; `Type.Member` for a member. */
  name: string;
  state: "unused" | "testsOnly";
  /** `kept` when a note keeps it, or kept code needs it; otherwise as the analysis says. */
  confidence: Confidence;
  reasons: KnownUsageReason[];
  doubts: KnownUsageDoubt[];
  /** Lines that would go: of a member exactly, of a type from the height of its building. */
  lines: number;
  /** A type: its building is capped, so `lines` is a lower bound. */
  linesAtLeast?: boolean;
  /** A type on an island: how many types the island has. */
  island?: number;
  /** For `kept`: why, in a few words ("Loaded by name from plugins.json.", "needed by PluginLoader, which is kept"). */
  note?: string;
  /** For `kept`: by a note of the model, because only kept code reaches it, or by the user outside the model. */
  keptBy?: "note" | "held" | "user";
  /** For a member: its row in `usageInfo.members`. */
  member?: CityUsageMember;
}

/**
 * Further ways code is kept that the model does not know yet: a local note of the user, or a note line already in
 * the file but not analysed. ID of the type or member → a few words for the list.
 */
export type KeptElsewhere = ReadonlyMap<string, string>;

/**
 * What the user keeps beyond the notes of the model: a local note, and an order whose line is in the file
 * already but in no analysis yet. An order the model confirmed needs no entry: the model carries its note.
 */
export function keptByUser(orders: readonly CodeOrder[], localNotes: readonly LocalNote[]): Map<string, string> {
  const out = new Map<string, string>();
  for (const o of orders) if (o.action === "add" && o.kind === "keep" && o.state === "found") out.set(o.target, `${o.reason} (line in the file, not yet analysed)`);
  for (const n of localNotes) if (n.kind === "keep") out.set(n.target, `${n.reason} (local note)`);
  return out;
}

function noteText(note: CityKeepNote): string {
  return note.text !== undefined && note.text !== "" ? note.text : keepNoteHow(note);
}

/**
 * All candidates of a package, in the order of the list: by confidence (likely, possible, kept), then
 * lines, largest first. Empty without a verdict in the package.
 */
export function usageCandidates(city: CityPackage | null, keptElsewhere?: KeptElsewhere): UsageCandidate[] {
  if (!hasUsage(city)) return [];
  const info = city.usageInfo;
  const out: UsageCandidate[] = [];
  const islandSize = new Map<number, number>();
  for (const island of info.islands) for (const node of island) islandSize.set(node, island.length);
  const keptNote = new Map<number, { text: string; by: "note" | "held" }>();
  for (const k of info.kept) keptNote.set(k.node, { text: noteText(k), by: "note" });
  for (const h of info.held) keptNote.set(h.node, { text: `needed by ${h.by}, which is kept`, by: "held" });
  const keep = (c: UsageCandidate, model: { text: string; by: "note" | "held" } | undefined) => {
    const user = model ? undefined : keptElsewhere?.get(c.id);
    if (!model && user === undefined) return;
    c.note = model ? model.text : user!;
    c.keptBy = model ? model.by : "user";
    c.confidence = "kept";
  };

  const confidenceOf = (verdict: number): Confidence => (verdict & (UsageBit.Kept | UsageBit.Held) ? "kept" : verdict & UsageBit.Possible ? "possible" : "likely");
  for (let i = 1; i < city.nodeCount; i++) {
    const verdict = city.usage[i]!;
    if (!isCandidateCode(verdict)) continue;
    const id = city.strings[city.idRef[i]!]!;
    const c: UsageCandidate = {
      level: "type",
      node: i,
      id,
      name: city.strings[city.labelRef[i]!]!,
      state: usageCodeOf(verdict) === UsageCode.TestsOnly ? "testsOnly" : "unused",
      confidence: confidenceOf(verdict),
      reasons: reasonsOf(city.usageWhy[i]!),
      doubts: doubtsOf(city.usageWhy[i]!),
      lines: linesOf(city, i) ?? 0,
    };
    if (linesAreFloor(city, i)) c.linesAtLeast = true;
    const size = islandSize.get(i);
    if (size !== undefined) c.island = size;
    keep(c, keptNote.get(i));
    out.push(c);
  }
  for (const m of info.members) {
    const c: UsageCandidate = {
      level: "member",
      node: m.node,
      id: m.id,
      name: `${city.strings[city.labelRef[m.node]!]!}.${m.name}`,
      state: usageCodeOf(m.verdict) === UsageCode.TestsOnly ? "testsOnly" : "unused",
      confidence: confidenceOf(m.verdict),
      reasons: reasonsOf(m.why),
      doubts: doubtsOf(m.why),
      lines: m.lines,
      member: m,
    };
    keep(c, m.note ? { text: noteText(m.note), by: "note" } : m.heldBy !== undefined ? { text: `needed by ${m.heldBy}, which is kept`, by: "held" } : undefined);
    out.push(c);
  }
  return out.sort((a, b) => CONFIDENCE_RANK[a.confidence] - CONFIDENCE_RANK[b.confidence] || b.lines - a.lines || (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
}

/** The counts of the lens: candidates by confidence and level, what is kept, and what was not judged. */
export interface UsageSummary {
  /** Candidates that are not kept, types and members together. */
  candidates: number;
  likely: number;
  possible: number;
  /** Of the candidates: those only tests refer to. */
  testsOnly: number;
  /** Of the candidates: types, and members of used types. */
  types: number;
  members: number;
  /** Used types that hold at least one such member. */
  typesWithMembers: number;
  kept: number;
  /** Lines of the candidates that are not kept. */
  lines: number;
  linesAtLeast: boolean;
  /** Buildings without a judgement: tests, generated code, projects the analysis left out. */
  notJudged: number;
  islands: number;
}

export function summarizeUsage(city: CityPackage | null, candidates: readonly UsageCandidate[] = usageCandidates(city)): UsageSummary {
  const s: UsageSummary = { candidates: 0, likely: 0, possible: 0, testsOnly: 0, types: 0, members: 0, typesWithMembers: 0, kept: 0, lines: 0, linesAtLeast: false, notJudged: 0, islands: 0 };
  if (!hasUsage(city)) return s;
  const withMembers = new Set<number>();
  for (const c of candidates) {
    if (c.confidence === "kept") {
      s.kept++;
      continue;
    }
    s.candidates++;
    s[c.confidence]++;
    if (c.state === "testsOnly") s.testsOnly++;
    if (c.level === "type") s.types++;
    else {
      s.members++;
      withMembers.add(c.node);
    }
    s.lines += c.lines;
    if (c.linesAtLeast) s.linesAtLeast = true;
  }
  s.typesWithMembers = withMembers.size;
  for (let i = 1; i < city.nodeCount; i++) if (usageCodeOf(city.usage[i]!) === UsageCode.NotJudged) s.notJudged++;
  s.islands = city.usageInfo.islands.length;
  return s;
}

const number = (n: number) => n.toLocaleString("en-US");

/** The total of the list: "37 candidates · about 1,840 lines · 4 kept". */
export function usageSummaryText(s: UsageSummary): string {
  const parts = [`${number(s.candidates)} ${s.candidates === 1 ? "candidate" : "candidates"}`];
  if (s.lines > 0) parts.push(`${s.linesAtLeast ? "at least" : "about"} ${number(s.lines)} ${s.lines === 1 ? "line" : "lines"}`);
  if (s.kept > 0) parts.push(`${number(s.kept)} kept`);
  return parts.join(" · ");
}

/** Where the verdict comes from: "analysis by aicb 0.5.530.157, 2026-11-26". */
export function usageSourceText(info: CityUsageInfo): string {
  const who = `analysis by ${info.provider}${info.providerVersion ? ` ${info.providerVersion}` : ""}`;
  const day = info.analyzedAt?.slice(0, 10);
  return day && /^\d{4}-\d{2}-\d{2}$/.test(day) ? `${who}, ${day}` : who;
}

/** What the window lets through of the candidates: the filter of the lens Unused, without stage 1. */
export interface UnusedBuildingFilter {
  level: "all" | "types" | "members";
  likelyOnly: boolean;
  hideTests: boolean;
}

/** The window's filter when the user changed nothing. */
export const DEFAULT_UNUSED_BUILDING_FILTER: UnusedBuildingFilter = { level: "all", likelyOnly: false, hideTests: false };

/** A building the lens Unused names: a candidate type, or a used type with unused members. */
export interface UnusedBuilding {
  node: number;
  /** The candidate type, or null for a used type with unused members. */
  type: UsageCandidate | null;
  /** Its unused members the filter lets through (none for a candidate type). */
  members: UsageCandidate[];
  /** Lines of the type, or of its unused members together. */
  lines: number;
  likely: boolean;
}

/**
 * The buildings of the lens Unused, largest first: a candidate type by its lines, a used type by
 * the lines of its unused members together; ties by confidence (likely first), then by name. Kept code is left out.
 * The window labels the first of them in the dusk, and `look` names the same ones.
 */
export function unusedBuildings(city: CityPackage, candidates: readonly UsageCandidate[], filter: UnusedBuildingFilter = DEFAULT_UNUSED_BUILDING_FILTER): UnusedBuilding[] {
  const passes = (c: UsageCandidate) =>
    c.confidence !== "kept" &&
    !(filter.level === "types" && c.level !== "type") &&
    !(filter.level === "members" && c.level !== "member") &&
    !(c.confidence === "possible" && filter.likelyOnly) &&
    !(c.state === "testsOnly" && filter.hideTests);
  const types = new Map<number, UsageCandidate>();
  const members = new Map<number, UsageCandidate[]>();
  for (const c of candidates) {
    if (c.level === "type") {
      // A candidate type is one building, even when the filter hides it: its members are not counted apart.
      types.set(c.node, c);
      continue;
    }
    if (!passes(c)) continue;
    const list = members.get(c.node);
    if (list) list.push(c);
    else members.set(c.node, [c]);
  }
  const out: UnusedBuilding[] = [];
  for (const [node, c] of types) if (passes(c)) out.push({ node, type: c, members: [], lines: c.lines, likely: c.confidence === "likely" });
  for (const [node, list] of members) {
    if (types.has(node)) continue;
    out.push({ node, type: null, members: list, lines: list.reduce((s, c) => s + c.lines, 0), likely: list.some((c) => c.confidence === "likely") });
  }
  const label = (i: number) => city.strings[city.labelRef[i]!]!;
  out.sort((a, b) => b.lines - a.lines || Number(b.likely) - Number(a.likely) || (label(a.node) < label(b.node) ? -1 : label(a.node) > label(b.node) ? 1 : a.node - b.node));
  return out;
}
