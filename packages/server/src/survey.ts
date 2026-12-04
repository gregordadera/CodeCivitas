/**
 * The survey of the city planning by the agent: what an agent may plan, in which order, in batches it
 * can read in one go. Pure logic over a loaded model; no I/O.
 *
 * What is asked for, and in this order:
 *
 * 1. Districts that have siblings (a ring is a place among siblings; a district alone has none to take).
 * 2. Types whose form the rules only guessed (inferred role, project) or left at the office. Types whose form a
 *    fact decides are never asked for: the kind (interface, enum, delegate), the test project, a role the model
 *    states, records and structs (houses) and static classes (sheds). Neither are generated types, nor types whose
 *    form a name rule gives ("…Repository" a warehouse): the user decided to take those as settled for the planning,
 *    which halves its cost. They stay a guess in the picture, and an agent may still zone them.
 *
 * Anything with an entry in the zoning, of the user or of an agent, counts as planned and is not asked for again.
 *
 * The order is a function of the model alone (grouped by parent, then by ID or full name), so a cursor ("after this
 * ID") stays valid while the agent writes suggestions and the city is laid out again between two batches.
 */

import {
  BuildingForm,
  buildingFormWord,
  classifyBuilding,
  Flag,
  formIsFixed,
  isUiProject,
  NodeKind,
  type FormResult,
  type Model,
  type Project,
  type TypeKind,
  type TypeNode,
} from "@codecivitas/core";
import type { ModelStore } from "./store.js";

/** Rough cost per planned item, there and back (60 to 80 tokens per type). */
export const TOKENS_PER_ITEM = 70;
/** Budget of one batch in tokens (characters / 4). */
export const BATCH_TOKENS = 2_500;
/** At most this many items per batch, whatever their size. */
export const BATCH_MAX = 40;

/** Forms an agent may give a type, with a few words each for the survey. Frame, kiosk and school are facts of the kind. */
export const AGENT_FORMS: readonly (readonly [string, string])[] = [
  ["office", "service, logic, the rest"],
  ["hall", "takes requests"],
  ["station", "entry point"],
  ["warehouse", "stores data"],
  ["factory", "does the work: handler, worker, job"],
  ["house", "holds data"],
  ["shop", "user interface"],
  ["shed", "tools, helpers"],
  ["police", "security, access"],
  ["fire", "errors, retries, fallbacks"],
  ["hospital", "health, diagnostics"],
  ["post", "messages, events, mail"],
  ["power", "configuration, wiring, start-up"],
  ["customs", "calls to foreign systems"],
];
export const AGENT_FORM_KEYS: ReadonlySet<string> = new Set(AGENT_FORMS.map(([k]) => k));

export interface DistrictCandidate {
  id: string;
  node: number;
  /** Node of the parent (city or district); siblings share it. */
  parent: number;
  /** Namespace of the district. */
  ns: string;
  /** Buildings in the district and its sub-districts. */
  types: number;
  /** Most common forms as the city shows them now, at most three. */
  forms: [string, number][];
  /** Districts this one depends on, by code locations, at most three. */
  uses: [string, number][];
  /** Code locations in other districts that depend on this one. */
  usedBy: number;
}

export interface TypeCandidate {
  id: string;
  node: number;
  /** Node of the district (or city) the building stands in. */
  home: number;
  type: TypeNode;
  rule: FormResult;
}

export interface Candidates {
  districts: DistrictCandidate[];
  types: TypeCandidate[];
  /** First member names per type ID, at most four. */
  members: Map<string, string[]>;
  /** Base types per type ID (simple names), at most two. */
  bases: Map<string, string[]>;
  /** Distinct types that depend on a type, and that it depends on. */
  fanIn: Map<string, number>;
  fanOut: Map<string, number>;
  /** Position in the whole order (districts, then types) per ID. */
  position: Map<string, number>;
}

/** True if the rules only guessed the form or left it at the office, and nothing fixed decides it. A name rule counts as settled. */
export function isUncertain(rule: FormResult, kind: TypeKind): boolean {
  if (formIsFixed(rule, kind)) return false;
  if (rule.by === "role" && !rule.guessed) return false;
  if (rule.by === "name") return false;
  // A record or a struct holds data by its kind: a guess that agrees (house) leaves nothing to ask.
  if ((kind === "record" || kind === "struct" || kind === "recordStruct") && rule.form === BuildingForm.House) return false;
  return rule.guessed || rule.by === "default";
}

/** The form the rules give a type, with the same inputs as the layout. */
export function ruleOf(t: TypeNode, project: Project | undefined): FormResult {
  return classifyBuilding({
    kind: t.kind,
    name: t.name,
    role: t.role ? { value: t.role.value, source: t.role.source } : undefined,
    isStatic: t.modifiers?.includes("static") === true,
    inTest: project?.isTest === true,
    inUi: project ? isUiProject(project.name) : false,
  });
}

/** The namespace in a district ID (`~n:<project>|<namespace>`), or null. */
export function namespaceOfDistrict(id: string): string | null {
  if (!id.startsWith("~n:")) return null;
  const bar = id.lastIndexOf("|");
  return bar < 0 ? null : id.slice(bar + 1);
}

const cache = new WeakMap<ModelStore, Candidates>();

/** What an agent may plan in the model of `store`, computed once per store. */
export function candidatesOf(store: ModelStore): Candidates {
  return runToEnd(candidateSteps(store));
}

/**
 * `candidatesOf` in steps of a few thousand rows (at 100,000 types the first store of a model takes 0.6 s, a store laid
 * out again 0.1 s): a server that must stay responsive after a load runs it in short turns before it shows the store,
 * and `candidatesOf` then finds it. One code path, so both give the same candidates.
 */
export function* candidateSteps(store: ModelStore): Generator<void, Candidates, undefined> {
  let c = cache.get(store);
  if (!c) {
    c = yield* computeCandidates(store);
    const first = cache.get(store);
    if (first) return first;
    cache.set(store, c);
  }
  return c;
}

/**
 * The part of the candidates that depends on the model alone, in steps (0.45 s at 100,000 types): made while the city
 * of a new analysis is still laid out elsewhere, so only the part of the city is left when it comes.
 */
export function* candidateModelSteps(model: Model): Generator<void, void, undefined> {
  yield* modelPartOf(model);
}

/** Rows between two yields of the steps of the candidates. */
const CANDIDATE_STEP_ROWS = 8192;

function runToEnd<T>(steps: Generator<void, T, undefined>): T {
  for (;;) {
    const r = steps.next();
    if (r.done) return r.value;
  }
}

/**
 * What the candidates read from the model alone, computed once per model: a store laid out again (`relaid`, after a
 * zoning or a move in the build mode) keeps its model, so only the part that depends on the city is computed again.
 * Nothing in it is changed after it is made; the maps are shared by the candidates of every store of the model.
 */
interface ModelPart {
  fanIn: Map<string, number>;
  fanOut: Map<string, number>;
  bases: Map<string, string[]>;
  /** Every type of the model (duplicates as they come) that is not generated and whose rule is uncertain, with that rule. */
  uncertain: { type: TypeNode; rule: FormResult }[];
  /** First member names of the types in `uncertain`, in the order of the model's members. */
  members: Map<string, string[]>;
  /** The IDs of the types; edges refer to them by slot. */
  slotIds: string[];
  /** Edges between two different types of the model, in model order: their slots and their weight (count, at least 1). */
  edgeFrom: Int32Array;
  edgeTo: Int32Array;
  edgeWeight: Float64Array;
}

const modelParts = new WeakMap<Model, ModelPart>();

function* modelPartOf(model: Model): Generator<void, ModelPart, undefined> {
  let part = modelParts.get(model);
  if (!part) {
    part = yield* computeModelPart(model);
    // Made meanwhile by a caller that could not wait (`candidatesOf`): that one is the model's.
    const first = modelParts.get(model);
    if (first) return first;
    modelParts.set(model, part);
  }
  return part;
}

function* computeModelPart(model: Model): Generator<void, ModelPart, undefined> {
  let rows = 0;
  const projects = new Map(model.projects.map((p) => [p.id, p]));
  const slot = new Map<string, number>();
  const slotIds: string[] = [];
  // The last type of an ID decides its name, as a map of the types does.
  const lastOfSlot: number[] = [];
  for (let row = 0; row < model.types.length; row++) {
    const t = model.types[row]!;
    let s = slot.get(t.id);
    if (s === undefined) {
      slot.set(t.id, (s = slotIds.length));
      slotIds.push(t.id);
    }
    lastOfSlot[s] = row;
    if (++rows % CANDIDATE_STEP_ROWS === 0) yield;
  }
  const slots = slotIds.length;

  // --- relations between two types: fan-in and fan-out, base types ---
  const edges = model.edges;
  const edgeFrom = new Int32Array(edges.length);
  const edgeTo = new Int32Array(edges.length);
  const edgeWeight = new Float64Array(edges.length);
  const bases = new Map<string, string[]>();
  let k = 0;
  for (const e of edges) {
    if (++rows % CANDIDATE_STEP_ROWS === 0) yield;
    const a = slot.get(e.from);
    const b = slot.get(e.to);
    // One slot per ID: the same slot is an edge of a type to itself.
    if (a === undefined || b === undefined || a === b) continue;
    edgeFrom[k] = a;
    edgeTo[k] = b;
    edgeWeight[k] = e.count > 0 ? e.count : 1;
    k++;
    if (e.kind === "inherit") {
      const name = model.types[lastOfSlot[b]!]!.name;
      const list = bases.get(e.from) ?? [];
      if (list.length < 2 && !list.includes(name)) list.push(name);
      bases.set(e.from, list);
    }
  }
  const from = edgeFrom.subarray(0, k);
  const to = edgeTo.subarray(0, k);
  const fanOut = yield* distinctCounts(from, to, slots, slotIds);
  const fanIn = yield* distinctCounts(to, from, slots, slotIds);

  // --- types whose form the rules only guessed ---
  const uncertain: ModelPart["uncertain"] = [];
  for (const t of model.types) {
    if (++rows % CANDIDATE_STEP_ROWS === 0) yield;
    if (t.generated) continue;
    const rule = ruleOf(t, projects.get(t.project));
    if (isUncertain(rule, t.kind)) uncertain.push({ type: t, rule });
  }

  // --- their first member names ---
  const wanted = new Set(uncertain.map((u) => u.type.id));
  const members = new Map<string, string[]>();
  for (const m of model.members ?? []) {
    if (++rows % CANDIDATE_STEP_ROWS === 0) yield;
    if (!wanted.has(m.type) || m.kind === "constructor" || m.kind === "destructor" || m.kind === "operator") continue;
    const list = members.get(m.type) ?? [];
    if (list.length < 4 && !list.includes(m.name)) list.push(m.name);
    members.set(m.type, list);
  }
  return { fanIn, fanOut, bases, uncertain, members, slotIds, edgeFrom: from, edgeTo: to, edgeWeight: edgeWeight.subarray(0, k) };
}

/**
 * Per key slot the number of distinct other slots it has edges to, as a map from ID to count whose keys come in the
 * order of their first edge (what counting with a set per key gives).
 */
function* distinctCounts(keys: Int32Array, others: Int32Array, slots: number, ids: string[]): Generator<void, Map<string, number>, undefined> {
  // The array loops are cheap per row; the map at the end is not.
  const many = CANDIDATE_STEP_ROWS * 16;
  const start = new Int32Array(slots + 1);
  for (let i = 0; i < keys.length; i++) {
    start[keys[i]! + 1]!++;
    if ((i + 1) % many === 0) yield;
  }
  for (let s = 0; s < slots; s++) start[s + 1]! += start[s]!;
  const list = new Int32Array(keys.length);
  const cursor = start.slice(0, slots);
  for (let i = 0; i < keys.length; i++) {
    list[cursor[keys[i]!]!++] = others[i]!;
    if ((i + 1) % many === 0) yield;
  }
  const stamp = new Int32Array(slots).fill(-1);
  const count = new Int32Array(slots);
  for (let s = 0; s < slots; s++) {
    let n = 0;
    for (let i = start[s]!; i < start[s + 1]!; i++) {
      const o = list[i]!;
      if (stamp[o] === s) continue;
      stamp[o] = s;
      n++;
    }
    count[s] = n;
    if ((s + 1) % CANDIDATE_STEP_ROWS === 0) yield;
  }
  const out = new Map<string, number>();
  const seen = new Uint8Array(slots);
  for (let i = 0; i < keys.length; i++) {
    if ((i + 1) % CANDIDATE_STEP_ROWS === 0) yield;
    const s = keys[i]!;
    if (seen[s]) continue;
    seen[s] = 1;
    out.set(ids[s]!, count[s]!);
  }
  return out;
}

/**
 * The three places a district depends on most, by code locations, then by name: what sorting all of them and taking
 * the first three gives (the names are distinct, so the order is total).
 */
function topUses(m: Map<number, number>, names: string[]): [string, number][] {
  const before = (x: [string, number], y: [string, number]) => y[1] - x[1] || cmp(x[0], y[0]);
  const top: [string, number][] = [];
  for (const [no, n] of m) {
    const entry: [string, number] = [names[no]!, n];
    if (top.length === 3 && before(entry, top[2]!) >= 0) continue;
    let at = top.length < 3 ? top.length : 2;
    top[at] = entry;
    for (; at > 0 && before(top[at]!, top[at - 1]!) < 0; at--) [top[at - 1], top[at]] = [top[at]!, top[at - 1]!];
  }
  return top;
}

function* computeCandidates(store: ModelStore): Generator<void, Candidates, undefined> {
  const { city, model } = store;
  const idOf = (node: number) => city.strings[city.idRef[node]!]!;
  const part = yield* modelPartOf(model);
  let rows = 0;

  // --- districts with siblings ---
  const districtChildren = new Map<number, number>();
  for (let i = 0; i < city.nodeCount; i++) if (city.kind[i] === NodeKind.District) districtChildren.set(city.parent[i]!, (districtChildren.get(city.parent[i]!) ?? 0) + 1);
  yield;
  const districts: DistrictCandidate[] = [];
  const districtAt = new Map<number, DistrictCandidate>();
  for (let i = 0; i < city.nodeCount; i++) {
    if ((i + 1) % CANDIDATE_STEP_ROWS === 0) yield;
    if (city.kind[i] !== NodeKind.District || (districtChildren.get(city.parent[i]!) ?? 0) < 2) continue;
    // Tests are a zone of their own; a ring there tells nothing.
    if (city.flags[i]! & Flag.Test) continue;
    const id = idOf(i);
    const formCount = new Map<number, number>();
    let types = 0;
    let generated = 0;
    for (let j = i + 1; j < city.subtreeEnd[i]!; j++) {
      if (city.kind[j] !== NodeKind.Building) continue;
      types++;
      if (city.flags[j]! & Flag.Generated) generated++;
      if (city.form) formCount.set(city.form[j]!, (formCount.get(city.form[j]!) ?? 0) + 1);
    }
    // Generated code only: nobody shaped it, so where it lies tells nothing worth asking an agent about.
    if (types > 0 && generated === types) continue;
    const forms = [...formCount].sort((a, b) => b[1] - a[1] || a[0] - b[0]).slice(0, 3).map(([f, n]): [string, number] => [buildingFormWord(f), n]);
    const d: DistrictCandidate = { id, node: i, parent: city.parent[i]!, ns: namespaceOfDistrict(id) ?? store.label(id), types, forms, uses: [], usedBy: 0 };
    districts.push(d);
  }
  // A ring is a place among siblings: a district whose siblings are all left out (tests, generated code) has none to
  // be placed among, so it is not asked about.
  const kept = new Map<number, number>();
  for (const d of districts) kept.set(d.parent, (kept.get(d.parent) ?? 0) + 1);
  for (let k = districts.length - 1; k >= 0; k--) if ((kept.get(districts[k]!.parent) ?? 0) < 2) districts.splice(k, 1);
  for (const d of districts) districtAt.set(d.node, d);
  districts.sort((a, b) => cmp(idOf(a.parent), idOf(b.parent)) || cmp(a.id, b.id));
  yield;

  // --- dependencies between districts, over the edges of the model part ---
  if (districts.length > 0) {
    const { slotIds, edgeFrom, edgeTo, edgeWeight } = part;
    const nodeOfSlot = new Int32Array(slotIds.length);
    for (let s = 0; s < slotIds.length; s++) {
      nodeOfSlot[s] = store.nodeOf.get(slotIds[s]!) ?? -1;
      if ((s + 1) % CANDIDATE_STEP_ROWS === 0) yield;
    }
    const districtNo = new Int32Array(city.nodeCount).fill(-1);
    const byNo: DistrictCandidate[] = [];
    for (const [node, d] of districtAt) {
      districtNo[node] = byNo.length;
      byNo.push(d);
    }
    // Code locations per district and name of the place it depends on; the names are numbered (two homes may share one).
    const uses: (Map<number, number> | undefined)[] = new Array(byNo.length);
    const names: string[] = [];
    const nameNo = new Map<string, number>();
    // The number of the name of the district (or city) a building stands in, once per home.
    const homeNos = new Int32Array(city.nodeCount).fill(-1);
    const homeNo = (node: number) => {
      const home = city.parent[node]!;
      let no = homeNos[home]!;
      if (no < 0) {
        const id = idOf(home);
        const name = namespaceOfDistrict(id) ?? store.label(id);
        no = nameNo.get(name) ?? -1;
        if (no < 0) {
          no = names.length;
          names.push(name);
          nameNo.set(name, no);
        }
        homeNos[home] = no;
      }
      return no;
    };
    const usedBy = new Float64Array(byNo.length);
    const { parent, subtreeEnd } = city;
    for (let k = 0; k < edgeFrom.length; k++) {
      if (++rows % CANDIDATE_STEP_ROWS === 0) yield;
      const a = nodeOfSlot[edgeFrom[k]!]!;
      const b = nodeOfSlot[edgeTo[k]!]!;
      if (a < 0 || b < 0) continue;
      const n = edgeWeight[k]!;
      for (let p = parent[a]!; p > 0; p = parent[p]!) {
        const d = districtNo[p]!;
        if (d < 0 || inside(subtreeEnd, p, b)) continue;
        const m = (uses[d] ??= new Map<number, number>());
        const no = homeNo(b);
        m.set(no, (m.get(no) ?? 0) + n);
      }
      for (let p = parent[b]!; p > 0; p = parent[p]!) {
        const d = districtNo[p]!;
        if (d >= 0 && !inside(subtreeEnd, p, a)) usedBy[d]! += n;
      }
    }
    for (let d = 0; d < byNo.length; d++) {
      const m = uses[d];
      if (m) byNo[d]!.uses = topUses(m, names);
      byNo[d]!.usedBy = usedBy[d]!;
    }
  }

  // --- uncertain types that stand in the city ---
  const types: TypeCandidate[] = [];
  for (const { type: t, rule } of part.uncertain) {
    if (++rows % CANDIDATE_STEP_ROWS === 0) yield;
    const node = store.nodeOf.get(t.id);
    if (node === undefined || city.kind[node] !== NodeKind.Building) continue;
    types.push({ id: t.id, node, home: city.parent[node]!, type: t, rule });
  }
  // By the ID of the home, then by name: the homes are ranked once by their IDs, so equal homes compare as numbers.
  const homes = [...new Set(types.map((t) => t.home))].sort((a, b) => cmp(idOf(a), idOf(b)));
  const homeRank = new Map<number, number>();
  homes.forEach((h, i) => homeRank.set(h, i > 0 && idOf(h) === idOf(homes[i - 1]!) ? homeRank.get(homes[i - 1]!)! : i));
  yield;
  types.sort((a, b) => homeRank.get(a.home)! - homeRank.get(b.home)! || cmp(a.type.qualifiedName, b.type.qualifiedName) || cmp(a.id, b.id));
  yield;

  // --- first member names of the candidates: those of the model part, for the types that stand in the city ---
  let members = part.members;
  if (types.length !== part.uncertain.length) {
    const wanted = new Set(types.map((t) => t.id));
    members = new Map([...part.members].filter(([id]) => wanted.has(id)));
  }

  const position = new Map<string, number>();
  districts.forEach((d, i) => position.set(d.id, i));
  types.forEach((t, i) => position.set(t.id, districts.length + i));
  return { districts, types, members, bases: part.bases, fanIn: part.fanIn, fanOut: part.fanOut, position };
}

/** What is planned and what is open, and the rough cost of the rest. */
export interface PlanningCounts {
  districts: number;
  openDistricts: number;
  types: number;
  openTypes: number;
  tokens: number;
}

export function planningCounts(c: Candidates, planned: (id: string) => boolean): PlanningCounts {
  const openDistricts = c.districts.filter((d) => !planned(d.id)).length;
  const openTypes = c.types.filter((t) => !planned(t.id)).length;
  return { districts: c.districts.length, openDistricts, types: c.types.length, openTypes, tokens: estimateTokens(openDistricts + openTypes) };
}

export function estimateTokens(items: number): number {
  return items * TOKENS_PER_ITEM;
}

/** "about 81,000 tokens": rounded to hundreds below a thousand, else to thousands. */
export function aboutTokens(tokens: number): string {
  const rounded = tokens < 1000 ? Math.max(100, Math.round(tokens / 100) * 100) : Math.round(tokens / 1000) * 1000;
  return `about ${rounded.toLocaleString("en-US")} tokens`;
}

export interface SurveyOptions {
  /** Continue after this ID (the last ID of the previous batch). Unknown IDs start from the beginning. */
  after?: string | undefined;
  /** Only what lies inside this district (its sub-districts and types): "plan this district". A district ID. */
  within?: number | undefined;
  /** Budget in tokens (characters / 4); default `BATCH_TOKENS`. */
  budget?: number;
  /** At most this many items; default `BATCH_MAX`. */
  max?: number;
}

export interface SurveyBatch {
  /** The batch as the agent reads it. */
  text: string;
  /** IDs in the batch, in order. */
  ids: string[];
  /** Districts or types. */
  part: "districts" | "types" | "none";
  /** True when the batch went back to the start to pick up what was passed over. */
  wrapped: boolean;
}

/** One batch of what is still open, by the order above, within the budget. */
export function surveyBatch(store: ModelStore, c: Candidates, planned: (id: string) => boolean, options: SurveyOptions = {}): SurveyBatch {
  const { city } = store;
  const budget = (options.budget ?? BATCH_TOKENS) * 4;
  const max = options.max ?? BATCH_MAX;
  const within = options.within;
  const inScope = (node: number) => within === undefined || (node > within && node < city.subtreeEnd[within]!);
  const total = c.districts.length + c.types.length;
  const at = (i: number) => (i < c.districts.length ? c.districts[i]!.id : c.types[i - c.districts.length]!.id);
  const nodeAt = (i: number) => (i < c.districts.length ? c.districts[i]!.node : c.types[i - c.districts.length]!.node);
  const open = (i: number) => !planned(at(i)) && inScope(nodeAt(i));

  const start = options.after !== undefined ? (c.position.get(options.after) ?? -1) + 1 : 0;
  let first = -1;
  for (let i = start; i < total; i++) if (open(i)) { first = i; break; }
  let wrapped = false;
  if (first < 0 && start > 0) {
    for (let i = 0; i < start && i < total; i++) if (open(i)) { first = i; wrapped = true; break; }
  }
  const counts = scopedCounts(c, planned, inScope);
  if (first < 0) return { text: `Nothing open${within !== undefined ? " in this district" : ""}: every district and uncertain type is planned.`, ids: [], part: "none", wrapped: false };

  const part = first < c.districts.length ? "districts" : "types";
  const end = part === "districts" ? c.districts.length : total;
  const lines: string[] = [];
  const ids: string[] = [];
  let used = 0;
  let group: Group | null = null;
  for (let i = first; i < end && ids.length < max; i++) {
    if (!open(i) || (wrapped && i >= start)) continue;
    const d = part === "districts" ? c.districts[i]! : null;
    const t = part === "types" ? c.types[i - c.districts.length]! : null;
    const parent = d ? d.parent : t!.home;
    const next: Group = group?.node === parent ? group : groupOf(store, parent, t);
    const header = next !== group ? headerOf(next, part) : null;
    const line = d ? districtLine(d, next) : typeLine(c, t!, next);
    const size = line.length + (header?.length ?? 0) + 1;
    if (ids.length > 0 && used + size > budget) break;
    if (header) lines.push(header);
    group = next;
    lines.push(line);
    ids.push(at(i));
    used += size;
  }

  const head: string[] = [];
  const openWord = `${counts.openDistricts.toLocaleString("en-US")} ${counts.openDistricts === 1 ? "district" : "districts"} and ${counts.openTypes.toLocaleString("en-US")} uncertain ${counts.openTypes === 1 ? "type" : "types"} open`;
  if (part === "districts") {
    head.push(`Districts first: ${ids.length} here; ${openWord}${within !== undefined ? " in this district" : ""} (${aboutTokens(counts.tokens)} for all).`);
    head.push("Give each a ring among its siblings: core = the domain, the heart of the application; middle = workflows and services; edge = technology, connections outside, tools.");
  } else {
    head.push(`Uncertain types: ${ids.length} here; ${openWord}${within !== undefined ? " in this district" : ""} (${aboutTokens(counts.tokens)} for all). Form by the rules in brackets.`);
    // The key to the forms once, with the first batch of types.
    if (options.after === undefined || options.after.startsWith("~") || wrapped) {
      head.push(`Forms: ${AGENT_FORMS.map(([k, w]) => `${k} (${w})`).join(", ")}.`);
      head.push("Place in the district (optional): square = important, at its centre; edge = at its border, e.g. customs; normal.");
    }
  }
  if (wrapped) head.push("Back at the start: these were passed over before.");
  const last = ids[ids.length - 1]!;
  const send = part === "districts" ? "codecivitas_zone with {id, ring, reason}" : "codecivitas_zone with {id, form or keep: true, place, reason}; keep = the rule is right";
  const tail = `Send ${send}. Next batch: codecivitas_survey with after "${last}"${within !== undefined ? " and the same district" : ""}.`;
  return { text: [...head, ...lines, tail].join("\n"), ids, part, wrapped };
}

function scopedCounts(c: Candidates, planned: (id: string) => boolean, inScope: (node: number) => boolean): PlanningCounts {
  const openDistricts = c.districts.filter((d) => inScope(d.node) && !planned(d.id)).length;
  const openTypes = c.types.filter((t) => inScope(t.node) && !planned(t.id)).length;
  return { districts: c.districts.length, openDistricts, types: c.types.length, openTypes, tokens: estimateTokens(openDistricts + openTypes) };
}

/** The parent that items of a batch share: siblings of districts, or the district types stand in. */
interface Group {
  node: number;
  /** Namespace of the district, or the label of the city. */
  name: string;
  /** Label of the city (project) around it. */
  city: string;
  /** The parent is the city itself, not a district in it. */
  isCity: boolean;
  /** Folder of the first type's file, with a trailing slash; files in it named like their type are not repeated. */
  folder: string;
}

function groupOf(store: ModelStore, node: number, first: TypeCandidate | null): Group {
  const id = store.city.strings[store.city.idRef[node]!]!;
  const name = namespaceOfDistrict(id) ?? store.label(id);
  let cityNode = node;
  while (cityNode > 0 && store.city.kind[cityNode] !== NodeKind.City) cityNode = store.city.parent[cityNode]!;
  const city = cityNode > 0 ? store.label(store.city.strings[store.city.idRef[cityNode]!]!) : "";
  const file = first?.type.files[0]?.path ?? "";
  const slash = Math.max(file.lastIndexOf("/"), file.lastIndexOf("\\"));
  return { node, name, city, isCity: store.city.kind[node] === NodeKind.City, folder: slash >= 0 ? file.slice(0, slash + 1) : "" };
}

function headerOf(g: Group, part: "districts" | "types"): string {
  // A city and its root namespace often share a name: the heading says which of the two holds them.
  const place = g.isCity ? `city ${g.name}` : g.city && g.city !== g.name ? `${g.name} (${g.city})` : g.city ? `namespace ${g.name}` : g.name;
  return part === "districts" ? `Siblings in ${place}:` : `In ${place}${g.folder ? `, files in ${g.folder}` : ""}:`;
}

/** A namespace as short as it can be read: ".Services" inside the city "Shop.Web", else in full. */
function shortNamespace(ns: string, city: string): string {
  return city && ns.startsWith(`${city}.`) ? ns.slice(city.length) : ns;
}

function districtLine(d: DistrictCandidate, g: Group): string {
  const forms = d.forms.length > 0 ? ` (${d.forms.map(([w, n]) => `${w} ${n}`).join(", ")})` : "";
  const uses = d.uses.length > 0 ? `; uses ${d.uses.map(([w, n]) => `${shortNamespace(w, g.city)} ${n}`).join(", ")}` : "";
  const used = d.usedBy > 0 ? `; used by others ${d.usedBy}` : "";
  // The namespace is in the ID when it has the recommended form.
  const name = d.id.endsWith(`|${d.ns}`) ? "" : ` ${d.ns},`;
  return `${d.id}:${name} ${d.types} ${d.types === 1 ? "type" : "types"}${forms}${uses}${used}`;
}

function typeLine(c: Candidates, t: TypeCandidate, g: Group): string {
  const rule = `${buildingFormWord(t.rule.form)}, ${t.rule.by}${t.rule.by === "role" && t.type.role ? ` ${t.type.role.value}` : ""}`;
  // The name is in the ID when it has the recommended form ("t:<project>|<namespace>.<name>").
  const named = t.id.endsWith(`.${t.type.name}`) || t.id.endsWith(`|${t.type.name}`);
  const parts = [`${t.id}: ${t.type.kind}${named ? "" : ` ${t.type.name}`} [${rule}]`];
  const bases = c.bases.get(t.id);
  if (bases && bases.length > 0) parts.push(`base ${bases.join(", ")}`);
  const members = c.members.get(t.id);
  if (members && members.length > 0) parts.push(`members ${members.slice(0, 3).join(", ")}`);
  parts.push(`in ${c.fanIn.get(t.id) ?? 0}, out ${c.fanOut.get(t.id) ?? 0}`);
  const file = t.type.files[0]?.path;
  const plain = t.type.name.replace(/<.*$/, "").replace(/`\d+$/, "");
  if (file && file !== `${g.folder}${plain}.cs`) parts.push(file);
  return parts.join("; ");
}

function inside(subtreeEnd: Int32Array, root: number, node: number): boolean {
  return node >= root && node < subtreeEnd[root]!;
}

function cmp(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}
