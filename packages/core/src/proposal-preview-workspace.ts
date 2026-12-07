/**
 * The working copy of one preview (`Workspace`): the base of the model for what no step changes, its own copies of
 * what the steps change, and the operations the steps use on it (places and names of types, members moved, the
 * relations between districts and projects). The step previews read and change it; it knows nothing of the steps.
 */

import { namespaceId } from "./ids.js";
import { normalizeEdgeKind, type Member } from "./model.js";
import type { EffectAfter } from "./proposal-effect.js";
import { plainTypeName, typeArity } from "./proposal.js";
import type { MemberIndex } from "./proposal-member.js";
import { pairAfter, pairShift, type PairShift } from "./proposal-member-shift.js";
import { anywhereKeyOf, districtRowOf, nameKeyOf, type SortedNames, type WorkspaceBase } from "./proposal-preview-base.js";
import type { ChainRule } from "./proposal-preview-chain.js";
import { neighboursOf, type Csr, type LevelGraph } from "./proposal-preview-graph.js";
import { PREVIEW_LIST_MAX, type PreviewReferrer, type PreviewType } from "./proposal-preview-types.js";
import { compareStrings } from "./text.js";
import type { UsageReading } from "./usage.js";

const EFFECTIVE_PUBLIC = "public";

/**
 * The working copy of one preview: the base of the model for everything no step changes, and its own copies of what
 * the steps change (places and names of the types, removals, the relations between districts and projects, the
 * chain, the members a step touched, the edges a member move made or took away).
 */
export class Workspace {
  readonly n: number;
  readonly ids: string[];
  readonly index: Map<string, number>;
  readonly qualified: string[];
  /** Current state, changed by the steps. */
  readonly project: string[];
  readonly ns: string[];
  readonly name: string[];
  readonly removed: Uint8Array;
  readonly outer: Int32Array;
  readonly root: Int32Array;
  readonly children: number[][];
  readonly loc: Float64Array;
  readonly access: string[];
  readonly files: string[][];
  readonly firstLine: number[];
  readonly inTest: Uint8Array;
  readonly kept: Uint8Array;
  /** District and project row per type, kept up to date by moves. */
  private districtRow: Int32Array;
  private projectRow: Int32Array;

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

  readonly projectIndex: Map<string, number>;
  readonly projectName: string[];
  readonly projectTest: Uint8Array;
  readonly projectFriends: Set<string>[];
  readonly projectPath: string[];
  readonly rank: Int32Array;

  readonly districtIndex: Map<string, number>;
  readonly districtProject: number[];
  readonly districtNs: string[];
  readonly districts: LevelGraph;
  readonly projects: LevelGraph;
  /** Live top-level types by project, namespace, plain name and arity; nested ones by outer type. Only keys used so far. */
  private names = new Map<string, Set<number>>();
  /** Live top-level types by namespace, plain name and arity, over all projects. Only keys used so far. */
  private namesAnywhere = new Map<string, Set<number>>();
  readonly chain: ChainRule;
  readonly unanalysedProjects: number;
  readonly reading: UsageReading;

  readonly kind: string[];
  /** Types a step moved or removed. */
  readonly touched = new Set<number>();
  /** Members removed by earlier steps: they no longer call anything. */
  readonly goneMembers = new Set<string>();
  /** Members an earlier step moved: the type row they are in now. */
  readonly movedMembers = new Map<string, number>();
  /** Members an earlier step renamed: their name and signature now. */
  readonly renamedMembers = new Map<string, { name: string; signature: string }>();

  // --- type edges a member move changed: the edges of the model stay, these lie over them -----------------------------
  /** Edges of the model a member move took away, by index; null until the first one. */
  private edgeGone: Uint8Array | null = null;
  /** Edges of the model whose certainty a member move changed. */
  private edgeUncertainNow = new Map<number, boolean>();
  /** Edges a member move made, with indexes from `edgeCount` on; `gone` while no member relation makes one. */
  private extra: { from: number; to: number; count: number; kind: string; uncertain: boolean; gone: boolean }[] = [];
  private extraOut = new Map<number, number[]>();
  private extraIn = new Map<number, number[]>();
  /** Per pair of types and kind that a member move touched (`a>b>kind`): the places that left and came. */
  private shifts = new Map<string, PairShift>();

  /** Members and their relations, built on the first step on a member. */
  get members(): MemberIndex {
    return this.base.members;
  }

  edgeFrom(e: number): number {
    return e < this.edgeCount ? this.eFrom[e]! : this.extra[e - this.edgeCount]!.from;
  }
  edgeTo(e: number): number {
    return e < this.edgeCount ? this.eTo[e]! : this.extra[e - this.edgeCount]!.to;
  }
  edgeCountOf(e: number): number {
    return e < this.edgeCount ? this.eCount[e]! : this.extra[e - this.edgeCount]!.count;
  }
  edgeKind(e: number): string {
    return e < this.edgeCount ? this.eKind[e]! : this.extra[e - this.edgeCount]!.kind;
  }
  edgeUncertain(e: number): boolean {
    if (e >= this.edgeCount) return this.extra[e - this.edgeCount]!.uncertain;
    return this.edgeUncertainNow.get(e) ?? this.eUncertain[e] === 1;
  }

  /** Live type edges out of v (the model's, without those member moves took away, and those they made). */
  outOf(v: number): ArrayLike<number> & Iterable<number> {
    return this.overlaid(neighboursOf(this.outEdges, v), this.extraOut.get(v));
  }

  /** Live type edges into v. */
  inOf(v: number): ArrayLike<number> & Iterable<number> {
    return this.overlaid(neighboursOf(this.inEdges, v), this.extraIn.get(v));
  }

  private overlaid(base: Int32Array, more: number[] | undefined): ArrayLike<number> & Iterable<number> {
    if (!this.edgeGone && !more) return base;
    const out: number[] = [];
    for (const e of base) if (!this.edgeGone?.[e]) out.push(e);
    if (more) for (const e of more) if (!this.extra[e - this.edgeCount]!.gone) out.push(e);
    return out;
  }

  /** The working copy as the comparison of before and after reads it (`proposal-effect.ts`). */
  after(): EffectAfter {
    return {
      touched: this.touched,
      removed: this.removed,
      district: (i) => this.district(i),
      project: (i) => this.projectOf(i),
      ns: this.ns,
      districts: this.districts,
      projects: this.projects,
      districtCount: this.districtProject.length,
      districtId: (d) => this.districtId(d),
      districtLabel: (d) => this.districtLabel(d),
      movedMembers: this.movedMembers,
    };
  }

  /**
   * Moves member `id` into type row `to`: every relation of the member leaves the pair of types it is on and
   * comes to the pair it is on afterwards; the relations of the types follow (`pairAfter`), and so do the level graphs.
   * The steps after see the member where it went: a type move takes the relations it made along, a removal counts them
   * among its referrers. Relations of removed members are counted as the comparison counts them: they stay.
   */
  moveMember(id: string, to: number): void {
    const mi = this.members;
    const relations = new Set([...mi.callees(id), ...mi.callers(id)]);
    const changes: { places: number; certain: boolean; home: PairShift | null; from: PairShift | null; into: PairShift | null; back: boolean; away: boolean }[] = [];
    const touched = new Set<PairShift>();
    const shiftOf = (a: number, b: number, kind: string): PairShift | null => {
      if (a === b) return null;
      const s = this.shiftAt(a, b, kind);
      touched.add(s);
      return s;
    };
    for (const e of relations) {
      const x = mi.byId.get(e.from)!;
      const y = mi.byId.get(e.to)!;
      const a0 = this.index.get(x.type);
      const b0 = this.index.get(y.type);
      const a1 = this.memberRow(x);
      const b1 = this.memberRow(y);
      if (a0 === undefined || b0 === undefined || a1 === undefined || b1 === undefined) continue;
      const a2 = e.from === id ? to : a1;
      const b2 = e.to === id ? to : b1;
      if (a1 === a2 && b1 === b2) continue;
      const kind = normalizeEdgeKind(e.kind);
      const wasHome = a1 === a0 && b1 === b0;
      const goesHome = a2 === a0 && b2 === b0;
      changes.push({
        places: Math.max(1, e.count || 1),
        certain: !e.uncertain,
        home: wasHome || goesHome ? shiftOf(a0, b0, kind) : null,
        from: wasHome ? null : shiftOf(a1, b1, kind),
        into: goesHome ? null : shiftOf(a2, b2, kind),
        back: goesHome,
        away: wasHome,
      });
    }
    // The relations as they were leave the level graphs, and come back as they are after the move.
    for (const s of touched) this.contribute(s, -1);
    for (const c of changes) {
      const certain = c.certain ? c.places : 0;
      if (c.away && c.home) {
        c.home.homeAll -= c.places;
        c.home.homeCertain -= certain;
      } else if (c.from) {
        c.from.inAll -= c.places;
        c.from.inCertain -= certain;
      }
      if (c.back && c.home) {
        c.home.homeAll += c.places;
        c.home.homeCertain += certain;
      } else if (c.into) {
        c.into.inAll += c.places;
        c.into.inCertain += certain;
      }
    }
    this.movedMembers.set(id, to);
    for (const s of touched) {
      this.settle(s);
      this.contribute(s, 1);
    }
  }

  /** The record of a pair and kind, made on first use with every member relation of it still in place. */
  private shiftAt(a: number, b: number, kind: string): PairShift {
    const key = `${a}>${b}>${kind}`;
    let s = this.shifts.get(key);
    if (s) return s;
    const edges: number[] = [];
    let places = 0;
    let anyCertain = false;
    for (const e of neighboursOf(this.outEdges, a)) {
      if (this.eTo[e] !== b || this.eKind[e] !== kind) continue;
      edges.push(e);
      places += this.eCount[e]!;
      if (!this.eUncertain[e]) anyCertain = true;
    }
    const members = this.base.memberPlaces(a).get(`${b}>${kind}`);
    s = pairShift(a, b, kind, edges, places, anyCertain, members?.all ?? 0, members?.certain ?? 0);
    this.shifts.set(key, s);
    return s;
  }

  /** The live edges of a pair as the overlay has them now. */
  private liveEdges(s: PairShift): number[] {
    const out = s.edges.filter((e) => !this.edgeGone?.[e]);
    if (s.made >= 0 && !this.extra[s.made - this.edgeCount]!.gone) out.push(s.made);
    return out;
  }

  /** Adds (1) or takes away (-1) what the live edges of a pair give the level graphs, unless a type of it is removed. */
  private contribute(s: PairShift, sign: 1 | -1): void {
    if (this.removed[s.a] || this.removed[s.b]) return;
    for (const e of this.liveEdges(s)) this.addEdge(e, sign);
  }

  /** Lays the relation of a pair as it is now over the edges of the model. */
  private settle(s: PairShift): void {
    const now = pairAfter(s);
    const gone = now.is === "gone";
    for (const e of s.edges) {
      if (gone) (this.edgeGone ??= new Uint8Array(this.edgeCount))[e] = 1;
      else if (this.edgeGone) this.edgeGone[e] = 0;
      if (now.is === "kept" && now.certain === (this.eUncertain[e] === 1)) this.edgeUncertainNow.set(e, !now.certain);
      else this.edgeUncertainNow.delete(e);
    }
    if (now.is !== "made") {
      if (s.made >= 0) this.extra[s.made - this.edgeCount]!.gone = true;
      return;
    }
    if (s.made < 0) {
      s.made = this.edgeCount + this.extra.length;
      this.extra.push({ from: s.a, to: s.b, count: now.places, kind: s.kind, uncertain: !now.certain, gone: false });
      for (const [map, v] of [[this.extraOut, s.a], [this.extraIn, s.b]] as const) {
        const list = map.get(v);
        if (list) list.push(s.made);
        else map.set(v, [s.made]);
      }
      return;
    }
    const x = this.extra[s.made - this.edgeCount]!;
    x.count = now.places;
    x.uncertain = !now.certain;
    x.gone = false;
  }

  /** The type row a member is in now (an earlier step may have moved it); undefined when its type has no row. */
  memberRow(m: Member): number | undefined {
    return this.movedMembers.get(m.id) ?? this.index.get(m.type);
  }

  /** The members of type row t now: without those removed or moved away, with those moved in. */
  membersOf(t: number): Member[] {
    const mi = this.members;
    const out = mi.of(this.ids[t]!).filter((m) => !this.goneMembers.has(m.id) && (this.movedMembers.get(m.id) ?? t) === t);
    for (const [id, row] of this.movedMembers) if (row === t && mi.byId.get(id)!.type !== this.ids[t] && !this.goneMembers.has(id)) out.push(mi.byId.get(id)!);
    return out;
  }

  /** Name and signature of a member now (an earlier step may have renamed it). */
  memberNow(m: Member): { name: string; signature: string } {
    return this.renamedMembers.get(m.id) ?? { name: m.name, signature: this.members.signature(m) };
  }

  constructor(private readonly base: WorkspaceBase) {
    // What no step changes is the base's; what a step changes starts as a copy of it.
    this.n = base.n;
    this.ids = base.ids;
    this.index = base.index;
    this.qualified = base.qualified;
    this.project = base.project.slice();
    this.ns = base.ns.slice();
    this.name = base.name.slice();
    this.kind = base.kind;
    this.removed = new Uint8Array(base.n);
    this.outer = base.outer;
    this.children = base.children;
    this.root = base.root;
    this.loc = base.loc;
    this.access = base.access;
    this.files = base.files;
    this.firstLine = base.firstLine;
    this.projectRow = base.projectRow.slice();
    this.inTest = base.inTest;
    this.reading = base.reading;
    this.kept = base.kept;
    this.districtRow = base.districtRow.slice();
    this.districtIndex = new Map(base.districtTable.index);
    this.districtProject = base.districtTable.project.slice();
    this.districtNs = base.districtTable.ns.slice();

    this.edgeCount = base.edgeCount;
    this.eFrom = base.eFrom;
    this.eTo = base.eTo;
    this.eCount = base.eCount;
    this.eUncertain = base.eUncertain;
    this.eKind = base.eKind;
    this.outEdges = base.outEdges;
    this.inEdges = base.inEdges;
    this.refOut = base.refOut;
    this.refIn = base.refIn;

    this.projectIndex = base.projectIndex;
    this.projectName = base.projectName;
    this.projectTest = base.projectTest;
    this.projectFriends = base.projectFriends;
    this.projectPath = base.projectPath;
    this.unanalysedProjects = base.unanalysedProjects;
    this.rank = base.rank;

    this.districts = base.districts.fork();
    this.projects = base.projects.fork();
    this.chain = base.chain.fork();
  }

  /** Kinds of the notes a type has in the model. */
  noteKinds(i: number): Set<string> {
    return new Set(this.reading.types.get(this.ids[i]!)?.notes.map((note) => note.kind) ?? []);
  }

  /** Types per file (the files of a type never change). */
  get fileTypes(): Map<string, number[]> {
    return this.base.fileTypes;
  }

  // --- names ---------------------------------------------------------------------------------------

  private namesBuilt = false;
  /**
   * The name indexes are built on first use, from the state as it is then; claims and releases keep them. They start
   * from the indexes of the base: the keys of the types that earlier steps renamed, moved or removed are built anew
   * here, in ascending order of the type as a full build gives them; every other key is copied from the base when it
   * is first used.
   */
  private ensureNames(): void {
    if (this.namesBuilt) return;
    this.namesBuilt = true;
    const b = this.base;
    const dirty = new Set<number>();
    for (let i = 0; i < this.n; i++) if (this.removed[i] || this.name[i] !== b.name[i] || this.ns[i] !== b.ns[i] || this.project[i] !== b.project[i]) dirty.add(i);
    if (dirty.size === 0) return;
    const rebuild = (own: Map<string, Set<number>>, from: SortedNames, before: (i: number) => string | null, now: (i: number) => string | null) => {
      const keys = new Set<string>();
      for (const i of dirty) {
        const k = before(i);
        if (k !== null) keys.add(k);
        const c = this.removed[i] ? null : now(i);
        if (c !== null) keys.add(c);
      }
      for (const key of keys) {
        const list = (from.list(key) ?? []).filter((i) => !dirty.has(i));
        for (const i of dirty) if (!this.removed[i] && now(i) === key) list.push(i);
        list.sort((x, y) => x - y);
        own.set(key, new Set(list));
      }
    };
    const { names, anywhere } = b.names;
    rebuild(this.names, names, (i) => nameKeyOf(b.outer[i]!, b.project[i]!, b.ns[i]!, b.name[i]!), (i) => this.nameKey(i));
    rebuild(this.namesAnywhere, anywhere, (i) => anywhereKeyOf(b.outer[i]!, b.ns[i]!, b.name[i]!), (i) => this.anywhereKey(i));
  }

  /** The set of a key as this preview has it: the base's list, copied the first time it is used or changed here. */
  private nameSet(own: Map<string, Set<number>>, from: SortedNames, key: string): Set<number> | undefined {
    let set = own.get(key);
    if (!set) {
      const list = from.list(key);
      if (!list) return undefined;
      own.set(key, (set = new Set(list)));
    }
    return set;
  }

  private nameKey(i: number): string {
    return nameKeyOf(this.outer[i]!, this.project[i]!, this.ns[i]!, this.name[i]!);
  }

  private anywhereKey(i: number): string | null {
    return anywhereKeyOf(this.outer[i]!, this.ns[i]!, this.name[i]!);
  }

  claimName(i: number): void {
    if (!this.namesBuilt) return;
    const { names, anywhere } = this.base.names;
    const put = (own: Map<string, Set<number>>, from: SortedNames, key: string | null) => {
      if (key === null) return;
      const set = this.nameSet(own, from, key);
      if (set) set.add(i);
      else own.set(key, new Set([i]));
    };
    put(this.names, names, this.nameKey(i));
    put(this.namesAnywhere, anywhere, this.anywhereKey(i));
  }

  releaseName(i: number): void {
    if (!this.namesBuilt) return;
    const { names, anywhere } = this.base.names;
    this.nameSet(this.names, names, this.nameKey(i))?.delete(i);
    const k = this.anywhereKey(i);
    if (k !== null) this.nameSet(this.namesAnywhere, anywhere, k)?.delete(i);
  }

  /** Live types that would clash with type i under a new name, namespace or project (i itself left out). */
  clashes(i: number, name: string, ns: string, project: string): { same: number[]; elsewhere: number[] } {
    this.ensureNames();
    const { names, anywhere } = this.base.names;
    const plain = plainTypeName(name);
    const arity = typeArity(name);
    const nested = this.outer[i]! >= 0;
    const sameKey = nested ? `o${this.outer[i]}|${plain}|${arity}` : `${project}|${ns}|${plain}|${arity}`;
    const same = [...(this.nameSet(this.names, names, sameKey) ?? [])].filter((j) => j !== i && !this.removed[j]);
    const elsewhere = nested ? [] : [...(this.nameSet(this.namesAnywhere, anywhere, `${ns}|${plain}|${arity}`) ?? [])].filter((j) => j !== i && !this.removed[j] && this.project[j] !== project);
    return { same, elsewhere };
  }

  // --- levels --------------------------------------------------------------------------------------

  district(i: number): number {
    return this.districtRow[i]!;
  }

  /** Moves type i (and nothing else) to a project and namespace, with its cached district. */
  place(i: number, project: string, ns: string): void {
    this.touched.add(i);
    this.project[i] = project;
    this.ns[i] = ns;
    this.projectRow[i] = this.projectIndex.get(project)!;
  }

  /** Recomputes the cached districts of a group after a move (their root must be placed first). */
  replace(group: number[]): void {
    for (const g of group) this.districtRow[g] = this.districtOfRoot(this.root[g]!);
  }

  private districtOfRoot(r: number): number {
    return districtRowOf({ index: this.districtIndex, project: this.districtProject, ns: this.districtNs }, this.projectIndex, this.project[r]!, this.ns[r]!);
  }

  projectOf(i: number): number {
    return this.projectRow[i]!;
  }

  /** Adds (sign 1) or takes away (sign -1) the contribution of edge e to the level graphs. */
  addEdge(e: number, sign: 1 | -1): void {
    const a = this.edgeFrom(e);
    const b = this.edgeTo(e);
    const da = this.district(a);
    const db = this.district(b);
    const count = this.edgeCountOf(e);
    if (da !== db) {
      if (sign > 0) this.districts.add(da, db, 1, count);
      else this.districts.sub(da, db, 1, count);
    }
    if (this.edgeUncertain(e)) return;
    const pa = this.projectOf(a);
    const pb = this.projectOf(b);
    if (pa !== pb) {
      if (sign > 0) this.projects.add(pa, pb, 1, count);
      else this.projects.sub(pa, pb, 1, count);
    }
  }

  districtLabel(d: number): string {
    const ns = this.districtNs[d]!;
    return `${ns === "" ? "(global)" : ns} in ${this.projectName[this.districtProject[d]!]}`;
  }

  districtId(d: number): string {
    return namespaceId(this.projectIdOf(this.districtProject[d]!), this.districtNs[d]!);
  }

  projectIdOf(p: number): string {
    return this.base.projectIdOf(p);
  }

  // --- helpers ------------------------------------------------------------------------------------

  /** Type i and its nested types, outer first. */
  subtree(i: number): number[] {
    const out = [i];
    const seen = new Set(out);
    // The set guards against a model whose outer types form a loop (checkModel reports it).
    for (let q = 0; q < out.length; q++) for (const c of this.children[out[q]!]!) if (!seen.has(c)) seen.add(c), out.push(c);
    return out;
  }

  currentQualified(i: number): string {
    const o = this.outer[i]!;
    if (o >= 0) return `${this.currentQualified(o)}.${this.name[i]}`;
    return this.ns[i] === "" ? this.name[i]! : `${this.ns[i]}.${this.name[i]}`;
  }

  previewType(i: number): PreviewType {
    return { id: this.ids[i]!, name: this.qualified[i]!, lines: this.loc[i]! };
  }

  /** Lines of a set of types, a nested type counted with its outer type when that is in the set too. */
  lines(set: Iterable<number>, inSet: (i: number) => boolean): number {
    let sum = 0;
    for (const i of set) {
      let counted = true;
      for (let o = this.outer[i]!; o >= 0; o = this.outer[o]!) if (inSet(o)) counted = false;
      if (counted) sum += this.loc[i]!;
    }
    return sum;
  }

  /** Live types outside `group` with edges into it, by places. */
  referrers(group: number[]): { list: PreviewReferrer[]; total: number; places: number; byKind: Record<string, number>; all: number[] } {
    const inGroup = new Set(group);
    const per = new Map<number, PreviewReferrer>();
    const byKind: Record<string, number> = {};
    let places = 0;
    for (const g of group) {
      for (const e of this.inOf(g)) {
        const f = this.edgeFrom(e);
        if (inGroup.has(f) || this.removed[f]) continue;
        const kind = this.edgeKind(e);
        const c = this.edgeCountOf(e);
        let r = per.get(f);
        if (!r) per.set(f, (r = { id: this.ids[f]!, name: this.qualified[f]!, places: 0, byKind: {}, test: this.inTest[f] === 1 }));
        r.places += c;
        r.byKind[kind] = (r.byKind[kind] ?? 0) + c;
        byKind[kind] = (byKind[kind] ?? 0) + c;
        places += c;
      }
    }
    const all = [...per.keys()];
    const list = [...per.values()].sort((a, b) => b.places - a.places || compareStrings(a.name, b.name));
    return { list: list.slice(0, PREVIEW_LIST_MAX), total: list.length, places, byKind, all };
  }

  /** Public, and so is every type it is nested in. */
  isPublic(t: number): boolean {
    for (let i = t; i >= 0; i = this.outer[i]!) if (this.access[i] !== EFFECTIVE_PUBLIC) return false;
    return true;
  }

  /** Can code in project `user` see type t of project `owner`? */
  visible(t: number, owner: number, user: number): boolean {
    if (owner === user) return true;
    return this.isPublic(t) || this.projectFriends[owner]!.has(this.projectName[user]!);
  }
}
