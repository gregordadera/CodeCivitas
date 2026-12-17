/**
 * Model store: one loaded model with everything derived from it that the server needs.
 *
 * The city comes from the layout in core (`buildCity`), arcs from `queryArcs` on the derived model.
 * The store keeps the city plan of its layout; handing it to the next store of the same solution carries the
 * city forward, so buildings stay where they are when the model changes.
 */

import { readFileSync, realpathSync, statSync } from "node:fs";
import { getHeapStatistics } from "node:v8";
import { dirname, isAbsolute, relative as relativePath, resolve, sep } from "node:path";
import {
  endsAtPart,
  pathMemberRef,
  BUILDING_FORMS,
  buildCity,
  checkModel,
  cityGraph,
  encodeCity,
  Flag,
  NodeKind,
  normalizeEdgeKind,
  nativeKindOf,
  limitMemberRelations,
  MEMBER_RELATION_GROUPS,
  memberRelationGroup,
  type MemberRelationGroup,
  readSummary,
  solutionPathOf,
  layerRuleOrigin,
  overviewArcs,
  queryArcs,
  readUsage,
  spellingOf,
  symbolIndexOf,
  type Arc,
  type ArcGroup,
  type ArcQuery,
  type CityPackage,
  type CityPlan,
  type Derived,
  type Edge,
  type EncodedCityPackage,
  type LayoutReport,
  type Member,
  type MemberHit,
  type MemberRelation,
  type MemberRelations,
  type Model,
  type ModelFacts,
  type Note,
  type NoteNotNeeded,
  type NoteOrderKind,
  type SourceText,
  type SymbolIndex,
  typeFingerprint as fingerprintOfType,
  type TypeDetails,
  type TypeFingerprint,
  type TypeNode,
  type UsageReading,
  languageOfPath,
  whyAlive,
  withMemberEdges,
  withoutDocRefs,
  MEMBER_EDGES_COMPACT_SINCE,
  type AlivePath,
  FOLDED_STRIDE,
  foldedRowsOf,
  foldableCount,
} from "@codecivitas/core";
import type { OrderTarget } from "./orders.js";
import type { ZoningSnapshot } from "./zoning.js";
import { diskFiles, withProjectFiles, type ProjectFilesReport } from "./project-files.js";
import { jsonProblem, jsonProblemInBytes, readInside, resolveInside } from "./inside.js";
import { parseSlnf, solutionDirOf } from "./solution.js";
import { JSON_WHOLE_BYTES, jsonOfBytes } from "./model-text.js";

export class StoreError extends Error {
  constructor(
    readonly code: string,
    message: string,
  ) {
    super(message);
  }
}

const MAX_ARCS = 500;
export const MAX_SOURCE_BYTES = 2 * 1024 * 1024;
/** At most this many lines per source answer; a longer type is cut around the line asked for. */
export const SOURCE_MAX_LINES = 3000;
/** A type that starts within the first lines of its file comes with the file head (usings, namespace). */
const SOURCE_HEAD_LINES = 60;
const SOURCE_CONTEXT = 3;

export interface SourceOptions {
  /** 1-based line in the file to bring into view. */
  line?: number | undefined;
  /** Index into the files of the type; default: the file of the member, else the first. */
  file?: number | undefined;
  /** Add the absolute path (window on the same machine only). */
  fullPath?: boolean;
}

export interface SearchHit {
  id: string;
  qualifiedName: string;
  kind: string;
}

export interface StoreOptions {
  /**
   * City plan of an earlier layout of the same solution. The layout carries it forward. As a function it is asked for
   * once the model is read and checked, after the zoning, so the caller can follow renamed types first.
   */
  plan?: CityPlan | null | ((model: Model) => CityPlan | null);
  /**
   * Read packages and references from the project files when the provider gave none. Default true;
   * needs the solution directory.
   */
  projectFiles?: boolean;
  /**
   * The zoning of the solution for this model (`zoning.ts`), asked for once the model is read: an input of the
   * layout beside the plan, and what the card says about who chose a form. Missing or null: no zoning.
   */
  zoning?: ((model: Model) => ZoningSnapshot | null) | null;
  /**
   * Whether the city folds its pure data types into the building of their file (`LayoutOptions.fold`, `konzept/19`),
   * asked for once the model is read, after the zoning and before the plan (whose key depends on it). Default false.
   */
  fold?: boolean | ((model: Model) => boolean);
  /**
   * `fromFile` only: gets the model file as it was read, once it parsed as a model. The store keeps nothing of it; the
   * server moves it to the model worker (`ModelWorker.hold`), which reads the model from it instead of the file.
   */
  fileBytes?: (bytes: Uint8Array, model: Model) => void;
  /**
   * `fromFile` without a solution directory: the folder of the server's own model files (`<home>/models`), whose files
   * may name their solution anywhere (the provider wrote them for a solution the agent opened). A model file elsewhere
   * is foreign data: its `source.solution` counts only when the model file and that solution lie in one folder tree.
   */
  modelsDir?: string;
  /** Set by `fromFile`: why the solution the model names is not used (`SOLUTION_OUTSIDE_NOTE`). */
  solutionNote?: string | null;
  /**
   * Set by `fromFile` when the model may not use the solution it names: the model file, the key of what the server keeps
   * for this model. With `solutionNote`, or without it when the caller gave a folder for the source text.
   */
  solutionKey?: string;
}

/** Why the store has no solution directory although the model names one; for the status and the window. */
export const SOLUTION_OUTSIDE_NOTE =
  "Source text is off: the model file lies outside the folder of the solution it names, so CodeCivitas reads nothing there. Open the .sln or .slnx instead, or keep the model file within the solution folder.";

/** The same when the model names no solution file CodeCivitas knows, as that of another language. */
export const SOURCE_FOLDER_UNKNOWN =
  "The solution directory is unknown, so source text is not available. To see it, open the model file with its source folder: codecivitas <file> --source <folder>.";

/** The words of `describeOpen` for each side and group of member relations. */
const RELATION_WORDS: Record<"callers" | "callees", Record<MemberRelationGroup, string>> = {
  callers: { call: "called by", use: "used by", event: "subscribed to by" },
  callees: { call: "calls", use: "uses", event: "subscribes to" },
};

/** `TypeDetails.fingerprint`. */
const fingerprintText = (f: TypeFingerprint | null): { fingerprint?: string } => (f ? { fingerprint: `${f.version}:${f.hash}` } : {});

export class ModelStore {
  readonly city: CityPackage;
  readonly encodedCity: EncodedCityPackage;
  /** Where everything lies, to be handed to the next layout of the same solution. */
  readonly plan: CityPlan;
  /** What the layout did with the plan it was given. */
  readonly layout: LayoutReport;
  private readonly derived: Derived;
  /** Node index in the city package per ID (model or derived). */
  readonly nodeOf: Map<string, number>;
  /**
   * What the store reads from the model alone, each part built on its first use (the city goes out without them) and
   * shared by every store laid out again from this one (`relaid`).
   */
  private readonly shared: ModelShared;
  /** Warnings of the provider; first, when the model may not use the solution it names, `SOLUTION_OUTSIDE_NOTE`. */
  readonly warnings: string[];
  /** `SOLUTION_OUTSIDE_NOTE` when `fromFile` did not take the solution the model names; else null. */
  readonly solutionNote: string | null;
  /**
   * The key of what the server keeps per solution for this model (bookmarks, notes, to-dos, proposals, zoning): the
   * solution the model names, or the model file when it may not use that solution (`solutionKeyOf`).
   */
  readonly solutionKey: string;
  /** The model as the provider gave it, with the references from the project files added when it had none. */
  readonly model: Model;
  /** What reading the project files found; null when the provider gave the references or nothing was read. */
  readonly projectFiles: ProjectFilesReport | null;
  /** The zoning the city was laid out with; null without one. */
  readonly zoning: ZoningSnapshot | null;

  /**
   * The bytes of the message `{ type: "city", city: encodedCity }` as the model worker wrote them (`JSON.stringify`,
   * UTF-8), so the main thread does not write the 20 MB again (60 to 80 ms at 100,000 types); null when the city was
   * laid out here.
   */
  readonly cityText: Uint8Array | null;

  constructor(
    model: Model,
    /** Directory the model's relative paths refer to; null if unknown (no source text then). */
    readonly solutionDir: string | null,
    options: StoreOptions = {},
    /** What was made before or elsewhere: a store of the same model (`relaid`), a checked model, a built city. */
    from: StoreFrom = {},
  ) {
    const same = from.same;
    if (same) {
      this.model = same.model;
      this.projectFiles = same.projectFiles;
      this.shared = same.shared;
    } else if (from.prepared) {
      // Checked, with its references read (`prepareModel`, in the model worker).
      this.model = model;
      this.projectFiles = from.prepared.projectFiles;
      this.shared = { index: null, lookup: null, lookupWork: null, memberNames: null, facts: null };
    } else {
      checkOrThrow(model);
      const read = solutionDir && options.projectFiles !== false ? readReferences(model, solutionDir) : null;
      this.model = read?.model ?? model;
      this.projectFiles = read?.report ?? null;
      this.shared = { index: null, lookup: null, lookupWork: null, memberNames: null, facts: null };
    }
    model = this.model;
    this.solutionNote = same ? same.solutionNote : solutionDir === null ? (options.solutionNote ?? null) : null;
    this.solutionKey = same ? same.solutionKey : (options.solutionKey ?? keyPathOf(model.source));
    this.warnings = this.solutionNote ? [this.solutionNote, ...(model.warnings ?? [])] : (model.warnings ?? []);
    this.zoning = from.zoning !== undefined ? from.zoning : (options.zoning?.(model) ?? null);
    const given = from.built;
    if (given) {
      // Laid out in the model worker with this zoning and the plan the caller gave it (`buildCityOn`).
      this.derived = given.derived;
      this.usageReading = given.usage;
      this.city = given.city;
      this.plan = given.plan;
      this.layout = given.report;
      this.encodedCity = given.encodedCity;
      this.nodeOf = given.nodeOf;
      this.cityText = given.cityText;
      return;
    }
    const fold = typeof options.fold === "function" ? options.fold(model) : options.fold === true;
    const plan = typeof options.plan === "function" ? options.plan(model) : (options.plan ?? null);
    const built = buildCity(model, { plan, zoning: this.zoning?.layout ?? null, fold });
    this.derived = built.derived;
    this.usageReading = built.usage;
    this.city = built.city;
    this.plan = built.plan;
    this.layout = built.report;
    this.encodedCity = encodeCity(this.city);
    this.cityText = null;
    this.nodeOf = nodeIndexOf(this.city);
  }

  /**
   * The same model laid out again with another plan or zoning: reading, checking and indexing the model are
   * left out, everything the layout gives is new. Same model, plan and zoning give the same city as `fromFile`.
   * Only for a model whose file did not change since this store was made; the caller makes sure of that.
   */
  relaid(options: Omit<StoreOptions, "projectFiles"> = {}): ModelStore {
    return new ModelStore(this.model, this.solutionDir, options, { same: this });
  }

  /**
   * The same model with a city the model worker laid out again (`relaid` without the layout here): what the store
   * reads from the model alone (derived model, analysis of use) is this store's, which a layout never changes.
   */
  relaidWith(built: Omit<BuiltCity, "derived" | "usage">, zoning: ZoningSnapshot | null): ModelStore {
    return new ModelStore(this.model, this.solutionDir, {}, { same: this, zoning, built: { ...built, derived: this.derived, usage: this.usageReading } });
  }

  /** Names of types, namespaces and projects to IDs (`resolve`), built on first use. */
  get index(): SymbolIndex {
    // The one index of this model, also the one the checks of its proposals use (`symbolIndexOf`).
    return (this.shared.index ??= symbolIndexOf(this.model));
  }

  private get lookup(): ModelLookup {
    // A warm-up that has not finished is finished here: the same work, so the same lookups.
    if (!this.shared.lookup) warmShared(this.shared, this.model, () => true);
    return this.shared.lookup!;
  }

  /**
   * A function that builds the lookups of the model (types, members and member relations by ID, edge counts: 0.2 s in
   * one block at 100,000 types, on the first `open` of a type or member) while `more()` says so, a few thousand rows
   * at a time, and says true once they are built. A server calls it in short turns after a load, behind the symbol
   * index; whoever asks for a lookup before it is done builds the rest at once and gets the same lookups. It holds the
   * model and what its stores share, not this store: turns held after a re-layout must not keep the city before it.
   */
  lookupWarmer(): (more: () => boolean) => boolean {
    const shared = this.shared;
    const model = this.model;
    return (more) => warmShared(shared, model, more);
  }

  private get types(): Map<string, TypeNode> {
    return this.lookup.types;
  }
  private get outgoing(): Map<string, number> {
    return this.lookup.outgoing;
  }
  private get incoming(): Map<string, number> {
    return this.lookup.incoming;
  }
  private get members(): Map<string, Member[]> {
    return this.lookup.members;
  }
  private get memberById(): Map<string, Member> {
    return this.lookup.memberById;
  }
  private get memberOut(): Map<string, Edge[]> {
    return this.lookup.memberOut;
  }
  private get memberIn(): Map<string, Edge[]> {
    return this.lookup.memberIn;
  }

  /**
   * Reads a model file. Its messages never quote the file (it may be any file the agent named, and they reach the
   * agent): where the JSON broke, the schema only when it looks like one, the error code when it cannot be read.
   */
  static fromFile(path: string, solutionDir?: string | null, options: StoreOptions = {}): ModelStore {
    let bytes: Buffer;
    try {
      bytes = readFileSync(path);
    } catch (e) {
      throw unreadableModel(e, fileSize(path));
    }
    const model = modelOfBytes(bytes);
    options.fileBytes?.(new Uint8Array(bytes.buffer, bytes.byteOffset, bytes.byteLength), model);
    // The folder given says where the source text lies, not whose lists the model may have: its key stays guarded.
    const guess = guessSolutionDir(model, path, options.modelsDir);
    const keyed = keyedByFile(model, guess) ? { solutionKey: resolve(path) } : {};
    return new ModelStore(model, solutionDir || guess.dir, guess.note ? { ...options, solutionNote: guess.note, ...keyed } : { ...options, ...keyed });
  }

  get counts() {
    return {
      projects: this.model.projects.length,
      types: this.model.types.length,
      members: this.model.members?.length ?? 0,
      edges: this.model.edges.length,
    };
  }

  /**
   * Key figures for the first flight of the view: total lines and the most central type with its dependants. Read from
   * the model alone, so made once (some 10 ms at 100,000 types) and shared by every store laid out again from this one;
   * each call returns a copy of its own.
   */
  get facts(): ModelFacts {
    const known = this.shared.facts ?? (this.shared.facts = this.factsOfModel());
    return known.central ? { ...known, central: { ...known.central } } : { ...known };
  }

  private factsOfModel(): ModelFacts {
    let lines = 0;
    for (const t of this.model.types) lines += t.metrics.loc;
    const facts: ModelFacts = { lines };
    const { landmarks, inStart, inEdge, model } = this.derived;
    const top = landmarks[0];
    if (top !== undefined) {
      const sources = new Set<number>();
      for (let i = inStart[top]!; i < inStart[top + 1]!; i++) {
        const from = model.edges.from[inEdge[i]!]!;
        if (from !== top) sources.add(from);
      }
      const id = model.strings[model.types.id[top]!]!;
      facts.central = { id, dependents: sources.size };
      // What it is for, in its author's words: the first flight may say it.
      const summary = readSummary(this.model.types.find((t) => t.id === id)?.summary);
      if (summary) facts.central.summary = summary;
    }
    return facts;
  }

  label(id: string): string {
    const i = this.nodeOf.get(id);
    if (i !== undefined) return this.city.strings[this.city.labelRef[i]!]!;
    return this.index.label(id) ?? id;
  }

  /** Where a node lies, without the node itself: "Shop.Core › Billing". Empty for top-level nodes. */
  location(id: string): string {
    const parts: string[] = [];
    const start = this.nodeOf.get(id);
    if (start === undefined) return "";
    for (let i = this.city.parent[start]!; i > 0; i = this.city.parent[i]!) {
      const label = this.city.strings[this.city.labelRef[i]!]!;
      // A root-namespace district often carries the project name again; show it once.
      if (this.city.kind[i] !== NodeKind.Region && parts[0] !== label) parts.unshift(label);
    }
    return parts.join(" › ");
  }

  /** Case-insensitive search over type names; simple-name prefix matches first. */
  search(query: string, limit = 10): SearchHit[] {
    const q = query.trim().toLowerCase();
    if (q === "") return [];
    const scored: { t: TypeNode; score: number }[] = [];
    for (const t of this.model.types) {
      const simple = t.name.toLowerCase();
      const qualified = t.qualifiedName.toLowerCase();
      let score = -1;
      if (simple === q) score = 0;
      else if (simple.startsWith(q)) score = 1;
      else if (simple.includes(q)) score = 2;
      else if (qualified.includes(q)) score = 3;
      if (score >= 0) scored.push({ t, score });
    }
    scored.sort((a, b) => a.score - b.score || a.t.qualifiedName.length - b.t.qualifiedName.length || a.t.qualifiedName.localeCompare(b.t.qualifiedName));
    return scored.slice(0, limit).map(({ t }) => ({ id: t.id, qualifiedName: t.qualifiedName, kind: t.kind }));
  }

  /** The type a member belongs to; null for an unknown ID. */
  memberTypeId(id: string): string | null {
    return this.memberById.get(id)?.type ?? null;
  }

  /** The members of a type, as the model lists them. */
  membersOf(typeId: string): readonly Member[] {
    return this.members.get(typeId) ?? [];
  }

  /** The fingerprint of a type with its version, or null when the model cannot tell (`understood.ts`). */
  typeFingerprint(id: string): TypeFingerprint | null {
    return fingerprintOfType(this.model, this.types.get(id));
  }

  details(id: string): TypeDetails {
    const t = this.types.get(id);
    if (!t) throw new StoreError("unknown-symbol", `"${id}" is not a type`);
    const known = this.model.memberEdges !== undefined;
    const details: TypeDetails = {
      id: t.id,
      qualifiedName: t.qualifiedName,
      kind: t.kind,
      ...nativeKindOf(t),
      access: t.access,
      modifiers: t.modifiers ?? [],
      ...fingerprintText(fingerprintOfType(this.model, t)),
      files: t.files,
      metrics: t.metrics,
      members: (this.members.get(id) ?? []).map((m) => ({
        id: m.id, name: m.name, kind: m.kind, ...nativeKindOf(m), access: m.access, file: m.file, start: m.start, end: m.end, loc: m.loc,
        // With relations between members in the model: how many members are on either side of this one.
        ...(known ? { callers: this.memberIn.get(m.id)?.length ?? 0, callees: this.memberOut.get(m.id)?.length ?? 0 } : {}),
      })),
      counts: { incoming: this.incoming.get(id) ?? 0, outgoing: this.outgoing.get(id) ?? 0, ...this.dependentsOf(id) },
    };
    if (t.role) details.role = t.role;
    if (t.layer) details.layer = t.layer;
    const from = layerRuleOrigin(this.model, t);
    if (from) {
      details.layerFrom =
        from.by === "projectName"
          ? { by: "projectName", rules: from.rules }
          : { by: "rule", index: from.index, ...(from.rule ? { matchType: from.rule.matchType ?? "Contains", pattern: from.rule.pattern, ...(from.rule.project !== undefined ? { project: from.rule.project } : {}) } : {}) };
    }
    const alive = this.aliveOf(id);
    if (alive) {
      details.alive = {
        ...(alive.root !== null ? { root: alive.root } : {}),
        path: alive.steps.map((s) => ({ id: s.id, name: this.types.get(s.id)?.name ?? s.id, ...(s.inherits ? { inherits: true } : {}) })),
      };
    }
    const notes = this.notesOf(id);
    if (notes && notes.length > 0) details.notes = notes.map((n) => ({ kind: n.kind, form: n.form, ...(n.text !== undefined ? { text: n.text } : {}), ...(n.via !== undefined ? { via: n.via } : {}) }));
    if (this.zoning) {
      const node = this.nodeOf.get(id);
      const shown = node !== undefined && this.city.form ? BUILDING_FORMS[this.city.form[node]!]?.key : undefined;
      const zoning = this.zoning.details(id, shown);
      if (zoning) details.zoning = zoning;
    }
    return details;
  }

  /**
   * The distinct buildings that refer to a type's building, those in test projects apart: what the lens Impact counts
   * as its direct stage. Nothing for a type without a building of its own or a city without relations.
   */
  private dependentsOf(id: string): { dependents?: { types: number; tests: number; nested?: { types: number; tests: number } } } {
    const node = this.nodeOf.get(id);
    // A folded type (`CityPackage.folded`) has no building: the users of the one it is folded into are not its users.
    if (node === undefined || this.city.strings[this.city.idRef[node]!] !== id) return {};
    const graph = this.city.kind[node] === NodeKind.Building ? cityGraph(this.city) : null;
    if (!graph) return {};
    const seen = new Set<number>();
    let types = 0;
    let tests = 0;
    const nested = { types: 0, tests: 0 };
    for (let k = graph.inStart[node]!, end = graph.inStart[node + 1]!; k < end; k++) {
      const from = graph.inFrom[k]!;
      if (seen.has(from)) continue;
      seen.add(from);
      const test = (this.city.flags[from]! & Flag.Test) !== 0;
      if (test) tests++;
      else types++;
      // Its own nested types refer to it from inside: counted, and named apart.
      if (graph.outermost[from] === node && from !== node) {
        if (test) nested.tests++;
        else nested.types++;
      }
    }
    return { dependents: { types, tests, ...(nested.types + nested.tests > 0 ? { nested } : {}) } };
  }

  /**
   * The source file the code panel opens for a type or member, and whether it is on disk: `found` null when that cannot
   * be told (no solution folder, or the path leads outside it). Null for an unknown symbol or one without a file.
   */
  openFile(symbol: string): { path: string; found: boolean | null } | null {
    const member = this.memberById.get(symbol);
    const type = this.types.get(member ? member.type : symbol);
    if (!type) return null;
    const file = member && member.file !== null ? type.files[member.file] : type.files[0];
    if (!file) return null;
    const root = this.realRoot();
    if (!root) return { path: file.path, found: null };
    const r = resolveInside(root, file.path);
    // Gone (renamed, moved, deleted): false. A path outside the folder is never served, but it is not "gone": null.
    if (!r.ok) return { path: file.path, found: r.code === "missing-file" ? false : null };
    try {
      return { path: file.path, found: statSync(r.full).isFile() };
    } catch {
      return { path: file.path, found: false };
    }
  }

  /**
   * Aggregated relations for a focus; see `queryArcs` in core for how a query is read. A query without a focus
   * (`from` empty) gives the main connections between cities instead.
   */
  arcs(query: ArcQuery): { arcs: Arc[]; truncated: boolean; groups: ArcGroup[] } {
    if (query.from.length === 0) {
      const { arcs, truncated } = overviewArcs(this.derived, query.kinds?.length ? { kinds: query.kinds } : {});
      return { arcs, truncated, groups: [] };
    }
    if (this.foldedRows === undefined) this.foldedRows = foldedRowsOf(this.city, this.derived.model);
    const { arcs, truncated, groups } = queryArcs(this.derived, query, { limit: MAX_ARCS, foldedInto: this.foldedRows });
    return { arcs, truncated, groups };
  }

  /** How many types of the model a folding layout folds into the building of their file (`fold.ts`); 0 for C#. */
  get foldableTypes(): number {
    return foldableCount(this.derived.model.types.foldHost);
  }

  /** The folded types of the city shown, as rows of the model (`foldedRowsOf`); made on the first query of arcs. */
  private foldedRows: Int32Array | null | undefined = undefined;

  /**
   * Source text of a type or member: the whole span of the type in one of its files, with the file head when the
   * type starts near the top, at most `SOURCE_MAX_LINES` lines. Paths are restricted to the solution directory.
   */
  source(id: string, options: SourceOptions = {}): SourceText {
    if (!this.solutionDir) throw new StoreError("no-source", this.solutionNote ?? SOURCE_FOLDER_UNKNOWN);
    const member = this.types.has(id) ? undefined : this.memberById.get(id);
    const type = this.types.get(member ? member.type : id);
    if (!type) throw new StoreError("unknown-symbol", `"${id}" is neither a type nor a member`);
    const fileIndex = options.file ?? (member && member.file !== null ? member.file : 0);
    const span = type.files[fileIndex];
    if (!span) throw new StoreError("no-source", `No source file known for "${id}"`);

    const root = this.realRoot();
    if (!root) throw new StoreError("no-source", "The solution folder cannot be found any more, so source text is not available");
    const read = readInside(root, span.path, { maxBytes: MAX_SOURCE_BYTES });
    if (!read.ok) throw new StoreError(read.code, read.message);
    const full = read.full;
    const lines = read.text.split(/\r?\n/);
    if (lines.length > 1 && lines[lines.length - 1] === "") lines.pop();
    const total = lines.length;
    const here = member && member.file === fileIndex ? member : undefined;
    const focus = Math.max(1, Math.min(total, options.line ?? here?.start ?? span.start));

    let from = span.start <= SOURCE_HEAD_LINES ? 1 : Math.max(1, span.start - SOURCE_CONTEXT);
    let to = Math.min(total, Math.max(span.end, here?.end ?? 0) + SOURCE_CONTEXT);
    if (focus < from) from = Math.max(1, focus - SOURCE_CONTEXT);
    if (focus > to) to = Math.min(total, focus + SOURCE_CONTEXT);
    if (to - from + 1 > SOURCE_MAX_LINES) {
      // Too long: a window around the focus, a third of it above.
      from = Math.max(from, Math.min(focus - Math.floor(SOURCE_MAX_LINES / 3), to - SOURCE_MAX_LINES + 1));
      to = from + SOURCE_MAX_LINES - 1;
    }
    const out: SourceText = {
      path: span.path,
      language: languageOfPath(span.path),
      startLine: from,
      text: lines.slice(from - 1, to).join("\n"),
      type: type.id,
      file: fileIndex,
      files: type.files.length,
      focus,
      totalLines: total,
    };
    if (here) out.highlight = { start: here.start, end: here.end };
    else if (options.line !== undefined) out.highlight = { start: focus, end: focus };
    if (member) out.member = member.id;
    if (options.fullPath) out.fullPath = full;
    return out;
  }

  /** Resolve a local file action through the current model, never through a client-supplied path. */
  localSource(id: string, file: number): { root: string; path: string } {
    const type = this.types.get(id);
    const span = type?.files[file];
    const root = this.realRoot();
    if (!root || !span) throw new StoreError("no-source", "The source file is no longer available");
    return { root, path: span.path };
  }

  /**
   * Members by name, case-insensitive: exact, prefix, start of a word ("Async" in "IssueAsync"), contained.
   * "InvoiceService.Issue" narrows to types whose name is or ends with "InvoiceService" or starts with it.
   * Ties: public first, shorter name, then model order (source order within a type).
   */
  findMembers(query: string, limit = 20): MemberHit[] {
    const q = query.trim();
    if (q === "" || this.memberById.size === 0) return [];
    const all = this.model.members ?? [];
    const names = (this.shared.memberNames ??= all.map((m) => m.name.toLowerCase()));
    // In path form the owner ends at "#" or at the last dot after it ("order.service#calc", "cart#Cart.empty"), never
    // at a dot of the file name. Without "#" as before.
    const hash = q.indexOf("#");
    const path = hash > 0 ? pathMemberRef(q) : null;
    const dot = q.lastIndexOf(".");
    const owner = path ? path.owner.toLowerCase() : hash > 0 ? q.slice(0, hash).toLowerCase() : dot > 0 ? q.slice(0, dot).toLowerCase() : "";
    const n = path ? path.name.toLowerCase() : hash > 0 ? q.slice(hash + 1).toLowerCase() : (dot > 0 ? q.slice(dot + 1) : q).toLowerCase();
    const ownerOk = new Map<string, boolean>();
    const fits = (typeId: string) => {
      let ok = ownerOk.get(typeId);
      if (ok === undefined) {
        const t = this.types.get(typeId);
        const qualified = t ? t.qualifiedName.toLowerCase() : "";
        ok = !!t && (qualified === owner || qualified.endsWith("." + owner) || t.name.toLowerCase().startsWith(owner) || (hash > 0 && endsAtPart(qualified, owner)));
        ownerOk.set(typeId, ok);
      }
      return ok;
    };
    const buckets: number[][] = [[], [], [], []];
    for (let k = 0; k < all.length; k++) {
      const name = names[k]!;
      let score: number;
      if (n === "" || name.startsWith(n)) score = name === n ? 0 : 1;
      else if (!name.includes(n)) continue;
      else score = wordStartMatch(all[k]!.name, n) ? 2 : 3;
      if (owner && !fits(all[k]!.type)) continue;
      buckets[score]!.push(k);
    }
    const out: MemberHit[] = [];
    for (const bucket of buckets) {
      if (out.length >= limit) break;
      bucket.sort((a, b) => {
        const ma = all[a]!;
        const mb = all[b]!;
        return Number(ma.access !== "public") - Number(mb.access !== "public") || ma.name.length - mb.name.length || a - b;
      });
      for (const k of bucket) {
        if (out.length >= limit) return out;
        const m = all[k]!;
        out.push({ id: m.id, type: m.type, name: m.name, kind: m.kind, ...nativeKindOf(m), access: m.access, file: m.file, line: m.start });
      }
    }
    return out;
  }

  /**
   * Who calls or uses a member and what it calls or uses (from `memberEdges`), most frequent first, at most `limit`
   * per group (calls, uses, events) of each side. A model without member edges answers with `known: false` and empty
   * lists.
   */
  memberRelations(id: string, limit = 30): MemberRelations {
    if (!this.memberById.has(id)) throw new StoreError("unknown-symbol", `"${id}" is not a member`);
    const known = this.model.memberEdges !== undefined;
    const list = (edges: Edge[] | undefined, end: "from" | "to") => {
      const out: MemberRelation[] = [];
      for (const e of edges ?? []) {
        const m = this.memberById.get(e[end]);
        if (!m) continue;
        const r: MemberRelation = {
          id: m.id,
          type: m.type,
          owner: this.types.get(m.type)?.name ?? "",
          name: m.name,
          kind: m.kind,
          ...nativeKindOf(m),
          access: m.access,
          file: m.file,
          line: m.start,
          edge: normalizeEdgeKind(e.kind),
          count: e.count,
        };
        if (e.uncertain) {
          r.uncertain = true;
          // Why, as the provider names it; a word only, the window says it in its language.
          if (typeof e.uncertainReason === "string" && /^[a-z][a-zA-Z0-9]*$/.test(e.uncertainReason)) r.uncertainReason = e.uncertainReason;
        }
        out.push(r);
      }
      return out.sort((a, b) => b.count - a.count || a.owner.localeCompare(b.owner) || a.name.localeCompare(b.name));
    };
    const callers = limitMemberRelations(list(this.memberIn.get(id), "from"), limit);
    const callees = limitMemberRelations(list(this.memberOut.get(id), "to"), limit);
    return {
      id,
      known,
      callers: callers.shown,
      callees: callees.shown,
      moreCallers: callers.more,
      moreCallees: callees.more,
      moreByGroup: { callers: callers.byGroup, callees: callees.byGroup },
    };
  }

  /**
   * What the code panel shows, for the LLM: "InvoiceService.Issue = m:…, src/…/InvoiceService.cs:88", for a member
   * with its relations: "; called by InvoiceController.Post (2); calls InvoiceService.Export (1); uses
   * InvoiceService.Total (1)". Calls, uses and event subscriptions are told apart, at most five of each.
   */
  describeOpen(symbol: string, line?: number): string {
    const member = this.memberById.get(symbol);
    const type = this.types.get(member ? member.type : symbol);
    if (!type) return symbol;
    const file = member && member.file !== null ? type.files[member.file] : type.files[0];
    const at = line ?? member?.start ?? file?.start;
    const name = member ? `${type.name}.${member.name}` : type.name;
    let text = `${name} = ${symbol}${file ? `, ${file.path}${at !== undefined ? `:${at}` : ""}` : ""}`;
    if (member && this.model.memberEdges) {
      const r = this.memberRelations(member.id, 5);
      const names = (list: MemberRelation[], more: number) =>
        list.map((x) => `${x.owner}${x.kind === "constructor" ? " constructor" : `.${x.name}`} (${x.count})`).join(", ") + (more > 0 ? ` and ${more} more` : "");
      for (const [side, list] of [["callers", r.callers], ["callees", r.callees]] as const) {
        for (const group of MEMBER_RELATION_GROUPS) {
          const shown = list.filter((x) => memberRelationGroup(x.edge) === group);
          if (shown.length > 0) text += `; ${RELATION_WORDS[side][group]} ${names(shown, r.moreByGroup[side][group] ?? 0)}`;
        }
      }
    }
    return text;
  }

  /** A member ID (exactly) or "Type.Member" (first overload in the model) to the member ID; null if it names no member. */
  resolveMember(ref: string): string | null {
    if (typeof ref !== "string") return null;
    if (this.memberById.has(ref)) return ref;
    // A member ID names one overload: exactly, never another of that name.
    if (ref.startsWith("m:")) return null;
    // In path form ("…/order.service#calculateTotal", "…#OrderService.create(static)") the owner ends at "#" or at the
    // last dot after it; a dot or parenthesis of the module path is part of it.
    const path = pathMemberRef(ref);
    const dot = ref.lastIndexOf(".");
    if (!path && dot <= 0) return null;
    const owner = this.index.resolve(path ? path.owner : ref.slice(0, dot));
    if (!owner.ok || owner.ids.length !== 1 || !this.types.has(owner.ids[0]!)) return null;
    const name = path ? path.name : ref.slice(dot + 1).replace(/\(.*$/, "");
    const list = this.members.get(owner.ids[0]!) ?? [];
    const m = list.find((x) => x.name === name) ?? list.find((x) => x.name.toLowerCase() === name.toLowerCase());
    return m?.id ?? null;
  }

  // --- code notes and orders -----------------------------------------------------------------------

  private usageReading: UsageReading | null = null;

  /** The analyser's verdicts and notes, read on first use. */
  get usage(): UsageReading {
    return (this.usageReading ??= readUsage(this.model));
  }

  private alive: ((typeId: string) => AlivePath | null) | null = null;

  /** Why the analysis counts a type as used: the shortest way from a root along the type relations, or null. */
  aliveOf(id: string): AlivePath | null {
    return (this.alive ??= whyAlive(this.model, this.usage))(id);
  }

  /** Per kind the example line of the analyser; empty when the model names no spelling for code notes. */
  get noteSpelling(): Partial<Record<NoteOrderKind, string>> {
    return spellingOf(this.model.analyses?.notes);
  }

  /** Did the analyser look for notes? Only then can a model confirm or deny an order. */
  get notesAnalysed(): boolean {
    return this.model.analyses?.notes !== undefined;
  }

  /** The notes the model knows on a type or member; undefined for an unknown ID. */
  notesOf(id: string): Note[] | undefined {
    return (this.usage.types.get(id) ?? this.usage.members.get(id))?.notes;
  }

  /** Full name of a type, or null when the model has no type of that ID. */
  typeName(id: string): string | null {
    return this.types.get(id)?.qualifiedName ?? null;
  }

  /**
   * Name and place of the declaration an order is about; null for an unknown ID, generated code (no note possible
   * there) and code without a known file.
   */
  orderTarget(id: string): OrderTarget | null {
    const member = this.types.has(id) ? undefined : this.memberById.get(id);
    const type = this.types.get(member ? member.type : id);
    if (!type || type.generated) return null;
    if (!member) {
      const span = type.files[0];
      return span ? { name: type.qualifiedName, file: span.path, line: span.start } : null;
    }
    const span = member.file !== null ? type.files[member.file] : undefined;
    return span ? { name: `${type.qualifiedName}.${member.name}`, file: span.path, line: member.start } : null;
  }

  /** `keep` notes on code that is used again: they may go. */
  notNeeded(): NoteNotNeeded[] {
    const out: NoteNotNeeded[] = [];
    const add = (id: string, name: string, notes: Note[]) => {
      const keep = notes.find((n) => n.kind === "keep" && n.form === "comment") ?? notes.find((n) => n.kind === "keep");
      out.push(keep?.text !== undefined ? { target: id, name, text: keep.text } : { target: id, name });
    };
    // One pass over each map, without copying it first: the copies held the first load of M about 15 ms.
    const flagged = <U extends { noteNotNeeded?: boolean }>(map: Map<string, U>): [string, U][] => {
      const found: [string, U][] = [];
      for (const entry of map) if (entry[1].noteNotNeeded) found.push(entry);
      return found;
    };
    const types = flagged(this.usage.types);
    const members = flagged(this.usage.members);
    if (types.length === 0 && members.length === 0) return out;
    // The orders go out as a store is shown, before the lookups are warm (built in turns after a load). Building them
    // here held the server 0.7 s in one block at 161,251 members: a few IDs take one pass instead.
    const warm = this.shared.lookup !== null;
    const memberOf = warm ? (id: string) => this.memberById.get(id) : byId(this.model.members ?? [], new Set(members.map(([id]) => id)));
    const typeIds = new Set(types.map(([id]) => id));
    const memberList = members.map(([id, u]) => ({ id, u, m: memberOf(id) }));
    for (const { m } of memberList) if (m) typeIds.add(m.type);
    const typeOf = warm ? (id: string) => this.types.get(id) : byId(this.model.types, typeIds);
    for (const [id, u] of types) add(id, typeOf(id)?.qualifiedName ?? id, u.notes);
    for (const { id, u, m } of memberList) {
      const t = m ? typeOf(m.type) : undefined;
      add(id, t && m ? `${t.qualifiedName}.${m.name}` : id, u.notes);
    }
    return out;
  }

  /** The lines of a source file of the solution, or null when it cannot be read (no directory, gone, too large). */
  readLines(relative: string): string[] | null {
    const root = this.realRoot();
    if (!root) return null;
    const read = readInside(root, relative, { maxBytes: MAX_SOURCE_BYTES });
    return read.ok ? read.text.split(/\r?\n/) : null;
  }

  /** The full path of a source file of the solution, or null. For watching its time of change; nothing is read. */
  fullPath(relative: string): string | null {
    const root = this.realRoot();
    if (!root) return null;
    const r = resolveInside(root, relative);
    return r.ok ? r.full : null;
  }

  /** The solution folder as a real path; null without one or when it is gone. */
  private realRoot(): string | null {
    if (!this.solutionDir) return null;
    try {
      return realpathSync(this.solutionDir);
    } catch {
      return null;
    }
  }
}

/** Does `query` (lower case) start at a word inside `name`: at a capital after a non-capital, or after "_"? */
function wordStartMatch(name: string, query: string): boolean {
  for (let k = 1; k < name.length; k++) {
    const c = name.charCodeAt(k);
    const before = name.charCodeAt(k - 1);
    const capital = c >= 65 && c <= 90;
    const boundary = (capital && !(before >= 65 && before <= 90)) || before === 95;
    if (boundary && name.slice(k, k + query.length).toLowerCase() === query) return true;
  }
  return false;
}

/** What the stores of one model share; each part is built on its first use. */
interface ModelShared {
  index: SymbolIndex | null;
  lookup: ModelLookup | null;
  /** The lookups while they are built in steps (`warmLookups`); whoever needs them first finishes the same work. */
  lookupWork: LookupWork | null;
  /** Lower-case member names, built on the first member search. */
  memberNames: string[] | null;
  /** The key figures of the model (`facts`), made on their first use. */
  facts: ModelFacts | null;
}

/** Lookups that depend on the model alone, not on its layout. */
interface ModelLookup {
  types: Map<string, TypeNode>;
  /** Number of edges per type as the model lists them. */
  outgoing: Map<string, number>;
  incoming: Map<string, number>;
  members: Map<string, Member[]>;
  memberById: Map<string, Member>;
  /** Relations between members, per source and per target member. */
  memberOut: Map<string, Edge[]>;
  memberIn: Map<string, Edge[]>;
}

type LookupWork = Generator<undefined, ModelLookup, undefined>;

/** Rows (types, edges, members, member edges) between two looks at the clock while the lookups are built in steps. */
const LOOKUP_STEP_ROWS = 4096;

/**
 * Builds the lookups of a model, row by row, and yields every `LOOKUP_STEP_ROWS` rows: run to its end at once on first
 * use, or in short turns after a load (`ModelStore.warmLookups`). One code path, so both give the same lookups.
 */
function* lookupWork(model: Model): LookupWork {
  const l: ModelLookup = { types: new Map(), outgoing: new Map(), incoming: new Map(), members: new Map(), memberById: new Map(), memberOut: new Map(), memberIn: new Map() };
  let rows = 0;
  for (const t of model.types) {
    l.types.set(t.id, t);
    if (++rows % LOOKUP_STEP_ROWS === 0) yield;
  }
  for (const e of model.edges) {
    l.outgoing.set(e.from, (l.outgoing.get(e.from) ?? 0) + 1);
    l.incoming.set(e.to, (l.incoming.get(e.to) ?? 0) + 1);
    if (++rows % LOOKUP_STEP_ROWS === 0) yield;
  }
  for (const m of model.members ?? []) {
    push(l.members, m.type, m);
    l.memberById.set(m.id, m);
    if (++rows % LOOKUP_STEP_ROWS === 0) yield;
  }
  for (const e of model.memberEdges ?? []) {
    push(l.memberOut, e.from, e);
    push(l.memberIn, e.to, e);
    if (++rows % LOOKUP_STEP_ROWS === 0) yield;
  }
  return l;
}

/** Builds the shared lookups while `more()` says so (at least one step); true once they are built. */
function warmShared(s: ModelShared, model: Model, more: () => boolean): boolean {
  if (s.lookup) return true;
  const work = (s.lookupWork ??= lookupWork(model));
  for (;;) {
    const r = work.next();
    if (r.done) {
      s.lookup = r.value;
      s.lookupWork = null;
      return true;
    }
    if (!more()) return false;
  }
}

/** The rows with these IDs by one pass over the list, for a few IDs before the lookups are built. */
function byId<T extends { id: string }>(rows: readonly T[], ids: ReadonlySet<string>): (id: string) => T | undefined {
  const found = new Map<string, T>();
  // The last row of an ID wins, as in the lookups (`lookupWork`).
  if (ids.size > 0) for (const row of rows) if (ids.has(row.id)) found.set(row.id, row);
  return (id) => found.get(id);
}

function push<K, V>(map: Map<K, V[]>, key: K, value: V) {
  const list = map.get(key);
  if (list) list.push(value);
  else map.set(key, [value]);
}

/** The references from the project files; a directory that cannot be read leaves the model as it is. */
function readReferences(model: Model, solutionDir: string): { model: Model; report: ProjectFilesReport | null } | null {
  try {
    return withProjectFiles(model, diskFiles(solutionDir));
  } catch {
    return null;
  }
}

/** The size of a file, or undefined when it cannot be found out. */
export function fileSize(path: string): number | undefined {
  try {
    return statSync(path).size;
  } catch {
    return undefined;
  }
}

/** Why a model file could not be read, without anything of the file. */
export function unreadableModel(e: unknown, size?: number): StoreError {
  // Larger than Node.js reads from one file (2 GiB): too large, not broken.
  if ((e as NodeJS.ErrnoException).code === "ERR_FS_FILE_TOO_LARGE") return new StoreError("model-too-large", modelTooLargeText(size ?? 2 ** 31, "file"));
  return new StoreError("unreadable-model", `The model file cannot be read (${(e as NodeJS.ErrnoException).code ?? "error"})`);
}

/** The model in the bytes of a model file: valid JSON with a schema of a CodeCivitas model, not checked further. */
export function modelOfBytes(bytes: Buffer): Model {
  const model = modelJsonOf(bytes);
  const schema = typeof model === "object" && model !== null && !Array.isArray(model) ? (model as { schema?: unknown }).schema : undefined;
  if (typeof schema !== "string" || !schema.startsWith("codecivitas.model/0.")) {
    // A schema of CodeCivitas is told back (a newer model, a tour opened by mistake); any other value is the file's own text.
    const named = typeof schema === "string" && /^codecivitas\.[a-z]+\/[0-9][0-9.]{0,10}$/.test(schema) ? `"${schema}"` : null;
    throw new StoreError("unsupported-schema", named ? `Unsupported model schema ${named}` : "The file is no CodeCivitas model (no codecivitas.model schema)");
  }
  return heldModelOf(model);
}

/**
 * The model as the server holds it, from what its file parses to: the relations between members in their long form
 * (`withMemberEdges`, first of all: the compact form names members by their place in the file), and without the relations
 * only a documentation cref makes (they keep nothing in use: no relation for the city, the lenses and look). Every reading of a model file goes through
 * here, `modelOfBytes` and the readings beside it (the model worker's thread, the main thread's own copy while the
 * worker builds the city), so a model read twice from one file is one model, and its fingerprints agree (the main
 * thread's copy kept these relations, so on every model with them the worker's city was refused).
 */
export function heldModelOf(model: Model): Model {
  const held = withMemberEdges(model);
  return Array.isArray(held.edges) ? withoutDocRefs(held) : held;
}

/** Throws `invalid-model` when the model has conformance errors (`checkModel`). */
function checkOrThrow(model: Model): void {
  let issues: ReturnType<typeof checkModel>;
  try {
    issues = checkModel(model);
  } catch (e) {
    // Under the model's schema but not in its shape (a type without its files, a value of another kind): said as that,
    // not as the error of the code that tripped over it.
    throw new StoreError("invalid-model", `The model file does not have the shape of a CodeCivitas model (${(e as Error).message}). Analyse the solution again; if it stays that way, update the analyser`);
  }
  const errors = issues.filter((i) => i.level === "error");
  if (errors.length > 0) {
    const first = errors.slice(0, 3).map((e) => `${e.at}: ${e.message}`).join("; ");
    throw new StoreError("invalid-model", `Model has ${errors.length} conformance errors, e.g. ${first}`);
  }
}

/**
 * A model file read and checked as `ModelStore.fromFile` reads and checks it, up to the layout: its solution folder
 * (given, or the one the model names when it may use it), the conformance check, the references from the project files.
 * The model worker does this for a large model while the main thread reads its own copy; throws
 * the same `StoreError`s.
 */
export interface PreparedModel {
  model: Model;
  solutionDir: string | null;
  /** `SOLUTION_OUTSIDE_NOTE` when there is no source text because the solution the model names is not used. */
  solutionNote: string | null;
  /** The model file when the model may not use the solution it names, also with a folder given; else null. */
  solutionKey: string | null;
  projectFiles: ProjectFilesReport | null;
  /** The projects and the analysis of references read from the project files (`withReferences`); null when none were. */
  references: { projects: Model["projects"]; analysis: NonNullable<NonNullable<Model["analyses"]>["references"]> } | null;
}

export function prepareModel(bytes: Buffer, path: string, solutionDir: string | null | undefined, options: Pick<StoreOptions, "modelsDir" | "projectFiles"> = {}): PreparedModel {
  let model = modelOfBytes(bytes);
  const guess = guessSolutionDir(model, path, options.modelsDir);
  const dir = solutionDir || guess.dir;
  const note = dir ? null : guess.note;
  const key = keyedByFile(model, guess) ? resolve(path) : null;
  checkOrThrow(model);
  const read = dir && options.projectFiles !== false ? readReferences(model, dir) : null;
  let references: PreparedModel["references"] = null;
  if (read && read.model !== model) {
    references = { projects: read.model.projects, analysis: read.model.analyses!.references! };
    model = read.model;
  }
  return { model, solutionDir: dir, solutionNote: note, solutionKey: key, projectFiles: read?.report ?? null, references };
}

/** What `ModelStore` takes from elsewhere instead of making it (see its constructor). */
export interface StoreFrom {
  /** A store of the same model (`relaid`): its checked model, references, lookups and solution. */
  same?: ModelStore;
  /** The model was checked and its references were read (`prepareModel`). */
  prepared?: { projectFiles: ProjectFilesReport | null };
  /** The zoning, asked for before the city was laid out elsewhere with it. */
  zoning?: ZoningSnapshot | null;
  /** The city as the model worker laid it out (`buildCityOn`), with the index of its nodes. */
  built?: BuiltCity;
}

export interface BuiltCity {
  city: CityPackage;
  plan: CityPlan;
  report: LayoutReport;
  derived: Derived;
  /** The analysis of use; null: read on first use. */
  usage: UsageReading | null;
  encodedCity: EncodedCityPackage;
  nodeOf: Map<string, number>;
  cityText: Uint8Array | null;
}

/** Node index in the city package per ID; a folded type (`CityPackage.folded`) has the node of its host. */
export function nodeIndexOf(city: CityPackage): Map<string, number> {
  const steps = nodeIndexSteps(city);
  for (;;) {
    const r = steps.next();
    if (r.done) return r.value;
  }
}

/** `nodeIndexOf` in steps of a few thousand nodes (100,000 nodes and more at 100,000 types: 10 to 20 ms in one block). */
export function* nodeIndexSteps(city: CityPackage): Generator<void, Map<string, number>, undefined> {
  const out = new Map<string, number>();
  for (let i = 0; i < city.nodeCount; i++) {
    out.set(city.strings[city.idRef[i]!]!, i);
    if ((i + 1) % 8192 === 0) yield;
  }
  const folded = city.folded;
  if (folded) for (let k = 0; k + FOLDED_STRIDE <= folded.length; k += FOLDED_STRIDE) {
    const id = city.strings[folded[k]!]!;
    if (!out.has(id)) out.set(id, folded[k + 3]!);
  }
  return out;
}

/** How a model that is too large to read begins its message (`modelTooLargeText`). */
export const MODEL_TOO_LARGE = "The model file is too large to read";

/**
 * Memory a model takes in a thread per byte of its file while it is read and held (`jsonOfBytes`): measured 1.2 to 1.4
 * at RavenDB (297 MB) and Roslyn's compilers (453 MB). A little more, so that what follows the
 * reading (the lookups, the city) still has room.
 */
export const MODEL_HEAP_PER_BYTE = 1.5;

/** What a model file needs that this process cannot give: memory (`need` and `room` in bytes), or a file too large to read at all. */
export type ModelTooLargeWhy = { need: number; room: number; limit: number } | "file";

/**
 * Why a model file of this many bytes cannot be read, and what to do: an export without the heaviest parts, a part of
 * the solution, or more memory for Node.js. The sizes are the file's and the estimate's, never anything of the file.
 */
export function modelTooLargeText(bytes: number, why: ModelTooLargeWhy): string {
  const mb = (n: number) => `${Math.round(n / 1e6)} MB`;
  const reason = why === "file"
    ? `${mb(bytes)}; Node.js reads at most 2 GB from one file`
    : `${mb(bytes)}; reading it needs about ${mb(why.need)} of memory, this process has ${mb(Math.max(0, why.room))} left of its ${mb(why.limit)}`;
  const more = why === "file" ? "" : `, or give Node.js more memory (NODE_OPTIONS=--max-old-space-size=${Math.ceil((why.limit + why.need - why.room) / 1048576 / 1024) * 1024})`;
  return `${MODEL_TOO_LARGE} (${reason}). `
    + `Export it with the relations between members in their compact form (include memberEdgesCompact instead of memberEdges, AICB ${MEMBER_EDGES_COMPACT_SINCE} or later) or without them, analyse a part of the solution (a solution filter, .slnf)${more}.`;
}

/**
 * Throws `model-too-large` when this thread has not the memory to read a model file of `bytes` (`MODEL_HEAP_PER_BYTE`,
 * against what is left below its heap limit). `heap`: for tests.
 */
export function checkModelHeap(bytes: number, heap: { limit: number; used: number } = heapNow()): void {
  const need = Math.round(bytes * MODEL_HEAP_PER_BYTE);
  const room = heap.limit - heap.used;
  if (need > room) throw new StoreError("model-too-large", modelTooLargeText(bytes, { need, room, limit: heap.limit }));
}

function heapNow(): { limit: number; used: number } {
  const h = getHeapStatistics();
  return { limit: h.heap_size_limit, used: h.used_heap_size };
}

/**
 * The JSON value in the bytes of a model file, as the server reads every model (`modelOfBytes`, the model worker's
 * thread, the chronicle): never as one string beyond `JSON_WHOLE_BYTES` (V8 holds at most 2^29 - 24
 * characters in one string, about 537 MB of text, and the string would be held beside the model while it is parsed).
 * Throws `model-too-large` when the thread lacks the memory (`checkModelHeap`), `unreadable-model` on invalid JSON.
 */
export function modelJsonOf(bytes: Uint8Array): Model {
  const buffer = Buffer.isBuffer(bytes) ? bytes : Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  checkModelHeap(buffer.byteLength);
  try {
    return jsonOfBytes(buffer) as Model;
  } catch (e) {
    throw new StoreError("unreadable-model", `The model file is not valid JSON${buffer.byteLength <= JSON_WHOLE_BYTES ? jsonProblem(e, buffer.toString("utf8")) : jsonProblemInBytes(e, buffer)}`);
  }
}

/**
 * The folder of the solution a model file names in `source.solution`, which is foreign data: taken only when it names
 * an existing .sln, .slnx or .slnf and the model file and that folder lie in one tree (one within the other), or the model file
 * is one of the server's own (`modelsDir`). Otherwise a model could have the window read any folder of the machine.
 */
function guessSolutionDir(model: Model, modelPath: string, modelsDir?: string): { dir: string | null; note: string | null } {
  const s = typeof model.source?.solution === "string" ? model.source.solution : "";
  // A network path from the model is not touched: on Windows a stat alone connects and sends credentials (NTLM).
  if (!isAbsolute(s) || /^[\\/]{2}/.test(s)) return { dir: null, note: null };
  let dir: string;
  try {
    if (!statSync(s).isFile()) return { dir: null, note: null };
    // A solution filter: the folder of the solution it filters.
    dir = realpathSync(solutionDirOf(s));
  } catch {
    return { dir: null, note: null };
  }
  let modelDir: string;
  try {
    modelDir = realpathSync(dirname(resolve(modelPath)));
  } catch {
    return { dir: null, note: SOLUTION_OUTSIDE_NOTE };
  }
  const own = modelsDir !== undefined && sameOrWithin(modelDir, modelsDir);
  const related = /\.sln[xf]?$/i.test(s) && (sameOrWithin(modelDir, dir) || sameOrWithin(dir, modelDir));
  return own || related ? { dir, note: null } : { dir: null, note: SOLUTION_OUTSIDE_NOTE };
}

/**
 * The key of what the server keeps per solution (bookmarks, notes, to-dos, proposals, zoning) for a model file opened on
 * its own: the solution it names, unless `fromFile` refused it (`SOLUTION_OUTSIDE_NOTE`); then the model file itself.
 * A model from elsewhere that names a real solution of the user must not get that solution's lists to read and change.
 */
export function solutionKeyOf(model: Model, modelPath: string, modelsDir?: string): string {
  return keyedByFile(model, guessSolutionDir(model, modelPath, modelsDir)) ? resolve(modelPath) : keyPathOf(model.source);
}

/**
 * Are the lists of a model file keyed by the file itself? When the model may not use the solution it names
 * (`SOLUTION_OUTSIDE_NOTE`), and when its `source.solution` is no absolute path but a name (a provider without a
 * solution file, as for TypeScript): a name from the model is never a key, or two projects of that name would share
 * their lists. A model naming a solution by its path keeps that solution's lists, as always.
 */
function keyedByFile(model: Model, guess: { note: string | null }): boolean {
  const s = model.source?.solution;
  return guess.note !== null || typeof s !== "string" || !isAbsolute(s);
}

/** A solution filter larger than this is not read to check it (a real one lists project paths). */
const SLNF_MAX_BYTES = 1024 * 1024;

/**
 * The path of the solution a model's lists belong to: its solution filter where it names one
 * (`source.filter`, core `solutionPathOf`), else its solution. The model is foreign data: the filter counts only when
 * it is a local absolute path to a file that filters exactly `source.solution`; else the solution, as before. A network
 * path is never touched.
 */
export function keyPathOf(source: Model["source"]): string {
  const path = solutionPathOf(source);
  const solution = typeof source?.solution === "string" ? source.solution : "";
  if (path === solution) return solution;
  if (!isAbsolute(path) || /^[\\/]{2}/.test(path)) return solution;
  try {
    const stat = statSync(path);
    if (!stat.isFile() || stat.size > SLNF_MAX_BYTES) return solution;
    const filtered = resolve(parseSlnf(readFileSync(path, "utf8"), path).solution);
    const fold = (p: string) => (process.platform === "win32" || process.platform === "darwin" ? p.toLowerCase() : p);
    return fold(filtered) === fold(resolve(solution)) ? path : solution;
  } catch {
    return solution;
  }
}

/** Is `path` the folder `root` or within it? Both are real paths (or `root` is resolved here). */
function sameOrWithin(path: string, root: string): boolean {
  let base: string;
  try {
    base = realpathSync(root);
  } catch {
    base = resolve(root);
  }
  const rel = relativePath(base, path);
  return rel === "" || (rel !== ".." && !rel.startsWith(`..${sep}`) && !isAbsolute(rel));
}
