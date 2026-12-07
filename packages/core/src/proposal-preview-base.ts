/**
 * The base of the previews of a model (`WorkspaceBase`): what a preview reads from the model before its first step,
 * built once per model and kept while the model lives (`workspaceBase`), with the name indexes it keeps. It never
 * changes; the working copy of each preview (`proposal-preview-workspace.ts`) copies only what its steps change.
 */

import { dependencyRank } from "./graph.js";
import { normalizeEdgeKind, type Model } from "./model.js";
import type { EffectBase } from "./proposal-effect.js";
import { plainTypeName, typeArity } from "./proposal.js";
import { MemberIndex } from "./proposal-member.js";
import { AnalysisChain, ApproximationChain, type ChainRule } from "./proposal-preview-chain.js";
import { csr, key2, LevelGraph, neighboursOf, SEP, type Csr } from "./proposal-preview-graph.js";
import { compareLabels, compareStrings } from "./text.js";
import { BuildingForm, classifyBuilding, isUiProject } from "./townscape.js";
import { readUsage, type UsageReading } from "./usage.js";

/** Forms the lens does not count: nothing refers to them by design (`unused.ts`). */
const NOT_COUNTED_FORMS: ReadonlySet<number> = new Set([BuildingForm.Station, BuildingForm.Hall, BuildingForm.Power, BuildingForm.School]);

/** Districts as a working copy numbers them: by project and namespace of the outermost type. */
interface DistrictTable {
  index: Map<string, number>;
  project: number[];
  ns: string[];
}

export function districtRowOf(table: DistrictTable, projectIndex: Map<string, number>, project: string, ns: string): number {
  const key = `${project}\u0000${ns}`;
  let d = table.index.get(key);
  if (d === undefined) {
    d = table.project.length;
    table.index.set(key, d);
    table.project.push(projectIndex.get(project)!);
    table.ns.push(ns);
  }
  return d;
}

/** Key of the name index of type i: live top-level types by project, namespace, plain name and arity; nested ones by outer type. */
export function nameKeyOf(outer: number, project: string, ns: string, name: string): string {
  const plain = plainTypeName(name);
  const arity = typeArity(name);
  return outer >= 0 ? `o${outer}|${plain}|${arity}` : `${project}|${ns}|${plain}|${arity}`;
}

/** Key of the name index over all projects; null for a nested type. */
export function anywhereKeyOf(outer: number, ns: string, name: string): string | null {
  return outer >= 0 ? null : `${ns}|${plainTypeName(name)}|${typeArity(name)}`;
}

/**
 * What a preview reads from a model before its first step: the types and their places, the edges and their graphs,
 * the relations between districts and projects, the rank of the projects, the analysis of use and the chain as it
 * starts. It is built once per model (`workspaceBase`) and never changed: every preview works on its own `Workspace`,
 * which copies only what its steps change. The lists built on first use (members, files, names) are kept here too.
 */
export class WorkspaceBase implements EffectBase {
  readonly n: number;
  readonly ids: string[];
  readonly index = new Map<string, number>();
  readonly qualified: string[];
  /** The state before any step; a workspace starts from copies of these. */
  readonly project: string[];
  readonly ns: string[];
  readonly name: string[];
  readonly districtRow: Int32Array;
  readonly projectRow: Int32Array;
  readonly districtTable: DistrictTable = { index: new Map(), project: [], ns: [] };
  readonly outer: Int32Array;
  readonly root: Int32Array;
  readonly children: number[][];
  readonly loc: Float64Array;
  readonly access: string[];
  readonly files: string[][];
  readonly firstLine: number[];
  readonly inTest: Uint8Array;
  readonly kept: Uint8Array;
  readonly kind: string[];

  readonly edgeCount: number;
  readonly eFrom: Int32Array;
  readonly eTo: Int32Array;
  readonly eCount: Float64Array;
  readonly eKind: string[];
  readonly eUncertain: Uint8Array;
  readonly outEdges: Csr;
  readonly inEdges: Csr;
  readonly refOut: Csr;
  readonly refIn: Csr;

  readonly projectIndex = new Map<string, number>();
  readonly projectName: string[];
  readonly projectTest: Uint8Array;
  readonly projectFriends: Set<string>[];
  readonly projectPath: string[];
  readonly rank: Int32Array;
  readonly unanalysedProjects: number;
  readonly projectCount: number;
  readonly districtCount: number;
  /** Direction of the project relations as the city ranks them, keyed `from * projectCount + to`. */
  readonly flow = new Map<number, "down" | "against" | "cycle">();

  /** The relations between districts and between projects before any step; a workspace forks them. */
  readonly districts = new LevelGraph();
  readonly projects = new LevelGraph();
  /** The chain before any removal; a workspace forks it. */
  readonly chain: ChainRule;
  readonly reading: UsageReading;

  /** What the base was built from, to notice a model that was changed after its first preview. */
  private readonly shape: readonly unknown[];

  constructor(readonly model: Model) {
    this.shape = shapeOf(model);
    // --- projects -------------------------------------------------------------------------------
    const seenProjects = new Set<string>();
    const projects = model.projects.filter((p) => !seenProjects.has(p.id) && !!seenProjects.add(p.id));
    projects.forEach((p, i) => this.projectIndex.set(p.id, i));
    this.projectName = projects.map((p) => p.name);
    this.projectPath = projects.map((p) => p.path);
    this.projectTest = Uint8Array.from(projects, (p) => (p.isTest || p.outputKind === "test" ? 1 : 0));
    this.projectFriends = projects.map((p) => new Set(p.friends ?? []));
    this.unanalysedProjects = projects.filter((p) => !p.analyzed).length;

    // --- types ----------------------------------------------------------------------------------
    const types = model.types.filter((t) => {
      if (this.index.has(t.id) || !this.projectIndex.has(t.project)) return false;
      this.index.set(t.id, this.index.size);
      return true;
    });
    const n = (this.n = types.length);
    this.ids = types.map((t) => t.id);
    this.qualified = types.map((t) => t.qualifiedName);
    this.project = types.map((t) => t.project);
    this.ns = types.map((t) => t.ns);
    this.name = types.map((t) => t.name);
    this.kind = types.map((t) => t.kind);
    this.outer = Int32Array.from(types, (t) => (t.outer !== null ? (this.index.get(t.outer) ?? -1) : -1));
    this.children = Array.from({ length: n }, () => []);
    for (let i = 0; i < n; i++) if (this.outer[i]! >= 0) this.children[this.outer[i]!]!.push(i);
    this.root = new Int32Array(n);
    for (let i = 0; i < n; i++) {
      let r = i;
      for (let guard = 0; this.outer[r]! >= 0 && guard < 64; guard++) r = this.outer[r]!;
      this.root[i] = r;
    }
    this.loc = Float64Array.from(types, (t) => t.metrics?.loc ?? 0);
    this.access = types.map((t) => t.access);
    this.files = types.map((t) => (t.files ?? []).map((f) => f.path));
    this.firstLine = types.map((t) => t.files?.[0]?.start ?? 1);
    this.projectRow = Int32Array.from(types, (t) => this.projectIndex.get(t.project)!);
    this.inTest = Uint8Array.from(this.projectRow, (p) => this.projectTest[p]!);
    this.reading = readUsage(model);
    const keeps = (id: string) => this.reading.types.get(id)?.notes.some((note) => note.kind === "keep" && note.form !== "attribute") ?? false;
    this.kept = Uint8Array.from(this.ids, (id) => (keeps(id) ? 1 : 0));
    this.districtRow = new Int32Array(n);
    for (let i = 0; i < n; i++) {
      const r = this.root[i]!;
      this.districtRow[i] = districtRowOf(this.districtTable, this.projectIndex, this.project[r]!, this.ns[r]!);
    }

    // --- edges ----------------------------------------------------------------------------------
    const ec = model.edges.length;
    const eFrom = new Int32Array(ec);
    const eTo = new Int32Array(ec);
    const eCount = new Float64Array(ec);
    const eUncertain = new Uint8Array(ec);
    const eKind: string[] = [];
    let k = 0;
    for (const e of model.edges) {
      const a = this.index.get(e.from);
      const b = this.index.get(e.to);
      if (a === undefined || b === undefined || a === b) continue;
      eFrom[k] = a;
      eTo[k] = b;
      eCount[k] = Math.max(1, e.count || 1);
      eUncertain[k] = e.uncertain ? 1 : 0;
      eKind.push(normalizeEdgeKind(e.kind));
      k++;
    }
    this.edgeCount = k;
    this.eFrom = eFrom.subarray(0, k);
    this.eTo = eTo.subarray(0, k);
    this.eCount = eCount.subarray(0, k);
    this.eUncertain = eUncertain.subarray(0, k);
    this.eKind = eKind;
    const edgeIds = Int32Array.from({ length: k }, (_, i) => i);
    this.outEdges = csr(n, [this.eFrom, edgeIds], k, false);
    this.inEdges = csr(n, [this.eTo, edgeIds], k, false);
    this.refOut = csr(n, [this.eFrom, this.eTo], k, true);
    this.refIn = csr(n, [this.eTo, this.eFrom], k, true);

    // --- levels: each edge's share, as `Workspace.addEdge` adds it -------------------------------------------
    for (let e = 0; e < k; e++) {
      const a = this.eFrom[e]!;
      const b = this.eTo[e]!;
      const da = this.districtRow[a]!;
      const db = this.districtRow[b]!;
      const count = this.eCount[e]!;
      if (da !== db) this.districts.add(da, db, 1, count);
      if (this.eUncertain[e]) continue;
      const pa = this.projectRow[a]!;
      const pb = this.projectRow[b]!;
      if (pa !== pb) this.projects.add(pa, pb, 1, count);
    }

    // --- rank of the projects, as the city computes it ----------------------------------------------
    const pc = projects.length;
    const weights = new Map<number, number>();
    for (let e = 0; e < k; e++) {
      const a = this.projectRow[this.eFrom[e]!]!;
      const b = this.projectRow[this.eTo[e]!]!;
      if (a !== b) weights.set(key2(a, b), (weights.get(key2(a, b)) ?? 0) + this.eCount[e]!);
    }
    const rankEdges = [...weights].sort((x, y) => x[0] - y[0]).map(([key, weight]) => ({ from: Math.floor(key / SEP), to: key % SEP, weight }));
    const lower = this.projectName.map((s) => s.toLowerCase());
    const order = Array.from({ length: pc }, (_, p) => p).sort(
      (a, b) => compareLabels(lower[a]!, this.projectName[a]!, lower[b]!, this.projectName[b]!) || compareStrings(projects[a]!.id, projects[b]!.id),
    );
    const ranked = dependencyRank(pc, rankEdges, order);
    this.rank = ranked.rank;
    rankEdges.forEach((e, i) => this.flow.set(e.from * pc + e.to, ranked.flow[i]!));
    this.projectCount = pc;
    this.districtCount = this.districtTable.project.length;

    // --- chain ----------------------------------------------------------------------------------
    if (this.reading.judged) {
      const live: [number[], number[]] = [[], []];
      for (let e = 0; e < k; e++) {
        live[0].push(this.eFrom[e]!);
        live[1].push(this.eTo[e]!);
        if (this.eKind[e] === "inherit") {
          live[0].push(this.eTo[e]!);
          live[1].push(this.eFrom[e]!);
        }
      }
      for (let i = 0; i < n; i++) {
        if (this.outer[i]! < 0) continue;
        live[0].push(this.outer[i]!);
        live[1].push(i);
      }
      const from = Int32Array.from(live[0]);
      const to = Int32Array.from(live[1]);
      const liveOut = csr(n, [from, to], from.length, true);
      const liveIn = csr(n, [to, from], from.length, true);
      this.chain = new AnalysisChain(n, liveOut, liveIn, this.refOut, this.refIn, this.inTest, this.reading, this.ids, this.kept);
    } else {
      const counted = new Uint8Array(n);
      const ui = this.projectName.map((p) => isUiProject(p));
      for (let i = 0; i < n; i++) {
        const t = types[i]!;
        if (t.generated || this.inTest[i] || this.kept[i]) continue;
        const form = classifyBuilding({
          kind: t.kind,
          name: t.name,
          role: t.role,
          isStatic: t.modifiers?.includes("static") === true,
          inTest: false,
          inUi: ui[this.projectIndex.get(t.project)!] === true,
        }).form;
        if (!NOT_COUNTED_FORMS.has(form)) counted[i] = 1;
      }
      this.chain = new ApproximationChain(n, this.refOut, this.refIn, counted);
    }
  }

  /** False when the model's lists were replaced or grew or shrank since the base was built: then it is built anew. */
  fits(model: Model): boolean {
    const now = shapeOf(model);
    return now.length === this.shape.length && now.every((x, i) => x === this.shape[i]);
  }

  readonly projectId = (p: number): string => this.projectIdOf(p);
  readonly edgesOut = (v: number): Int32Array => neighboursOf(this.outEdges, v);
  readonly edgesIn = (v: number): Int32Array => neighboursOf(this.inEdges, v);

  private memberIndex: MemberIndex | null = null;
  /** Members and their relations, built on the first step on a member of any preview. */
  get members(): MemberIndex {
    return (this.memberIndex ??= new MemberIndex(this.model));
  }

  private memberPlaces_ = new Map<number, Map<string, { all: number; certain: number }>>();
  /**
   * Places of the member relations out of the members of type row a, per `<type row of the other member>>kind`
   * (relations inside a left out), all and certain ones; built per type on first use.
   */
  memberPlaces(a: number): ReadonlyMap<string, { all: number; certain: number }> {
    let out = this.memberPlaces_.get(a);
    if (out) return out;
    out = new Map();
    const mi = this.members;
    for (const m of mi.of(this.ids[a]!)) {
      for (const e of mi.callees(m.id)) {
        const y = mi.byId.get(e.to)!;
        const b = this.index.get(y.type);
        if (b === undefined || b === a) continue;
        const key = `${b}>${normalizeEdgeKind(e.kind)}`;
        let p = out.get(key);
        if (!p) out.set(key, (p = { all: 0, certain: 0 }));
        const places = Math.max(1, e.count || 1);
        p.all += places;
        if (!e.uncertain) p.certain += places;
      }
    }
    this.memberPlaces_.set(a, out);
    return out;
  }

  private files_: Map<string, number[]> | null = null;
  /** Types per file, built on first use. */
  get fileTypes(): Map<string, number[]> {
    if (!this.files_) {
      this.files_ = new Map();
      for (let i = 0; i < this.n; i++) {
        for (const f of new Set(this.files[i])) {
          const list = this.files_.get(f);
          if (list) list.push(i);
          else this.files_.set(f, [i]);
        }
      }
    }
    return this.files_;
  }

  private projectIds: string[] | null = null;
  projectIdOf(p: number): string {
    if (!this.projectIds) {
      this.projectIds = [];
      for (const [id, i] of this.projectIndex) this.projectIds[i] = id;
    }
    return this.projectIds[p]!;
  }

  private nameIndex: { names: SortedNames; anywhere: SortedNames } | null = null;
  /** The name indexes before any step; built on the first use of a preview. */
  get names(): { names: SortedNames; anywhere: SortedNames } {
    return (this.nameIndex ??= {
      names: new SortedNames(this.n, (i) => nameKeyOf(this.outer[i]!, this.project[i]!, this.ns[i]!, this.name[i]!)),
      anywhere: new SortedNames(this.n, (i) => anywhereKeyOf(this.outer[i]!, this.ns[i]!, this.name[i]!)),
    });
  }
}

/**
 * A name index before any step, kept small for the life of the model: the types sorted by key and then by row, so the
 * types of one key are one run, found by binary search, in ascending order of the type. The keys are made again from
 * the base on each search instead of being kept (at 100,000 types that is 40 MB less).
 */
export class SortedNames {
  private readonly order: Int32Array;

  constructor(n: number, private readonly keyOf: (i: number) => string | null) {
    const keys: (string | null)[] = new Array(n);
    const rows: number[] = [];
    for (let i = 0; i < n; i++) {
      keys[i] = keyOf(i);
      if (keys[i] !== null) rows.push(i);
    }
    rows.sort((a, b) => (keys[a]! < keys[b]! ? -1 : keys[a]! > keys[b]! ? 1 : a - b));
    this.order = Int32Array.from(rows);
  }

  /** The types of a key in ascending order, or undefined when no type has it. */
  list(key: string): number[] | undefined {
    const { order } = this;
    let lo = 0;
    let hi = order.length;
    while (lo < hi) {
      const mid = (lo + hi) >>> 1;
      if (this.keyOf(order[mid]!)! < key) lo = mid + 1;
      else hi = mid;
    }
    const out: number[] = [];
    for (let i = lo; i < order.length && this.keyOf(order[i]!) === key; i++) out.push(order[i]!);
    return out.length > 0 ? out : undefined;
  }
}

/** The lists of a model and their lengths: replacing or resizing one makes the base of its previews stale. */
function shapeOf(model: Model): unknown[] {
  return [
    model.types, model.types.length, model.edges, model.edges.length, model.projects, model.projects.length,
    model.members, model.members?.length, model.memberEdges, model.memberEdges?.length, model.analyses, model.analyses?.usage,
  ];
}

const bases = new WeakMap<Model, WorkspaceBase>();

/**
 * The base of the previews of a model, built on its first preview and kept as long as the model lives. A model is
 * taken to stay as it is once previewed (the server never changes a loaded model); one whose lists were replaced or
 * changed in size gets a new base.
 */
export function workspaceBase(model: Model): WorkspaceBase {
  let base = bases.get(model);
  if (!base || !base.fits(model)) {
    base = new WorkspaceBase(model);
    bases.set(model, base);
  }
  return base;
}
