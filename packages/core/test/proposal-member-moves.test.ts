/**
 * Several member moves in one proposal: each step preview has to say what the relations become on the state the
 * steps before left. The reference here applies the steps to a copy of the model (members into their new types, types
 * into their new places, removed types gone) and counts the relations between types again from scratch:
 *
 * - a relation of two types of one kind is what the members make (their relations, wherever the members are now) plus
 *   what no member makes (the places of the model's relation beyond those of its member relations);
 * - it is certain when a certain member relation makes it now, or a part no member makes is certain.
 *
 * The random models are exported as an analyser would: the relations between types sum up the member relations, plus
 * some places no member makes (inheritance, a field), which are certain unless no member relation shares their pair.
 * Each step preview is compared with the reference: relations between districts and between projects that begin and
 * end, new cycles, project references. A test that only looks at the numbers of one step would not see a relation an
 * earlier step left standing, so every step is compared on the whole state.
 */

import { describe, expect, it } from "vitest";
import {
  checkProposal,
  namespaceId,
  previewProposal,
  type Edge,
  type Member,
  type Model,
  type MovePreview,
  type ProposalStep,
  type ResolvedStep,
} from "../src/index.js";
import { pairAfter, pairShift } from "../src/proposal-member-shift.js";
import { makeModel, tid, type TypeSpec } from "./model-builder.js";

const proposal = (steps: ProposalStep[]) => ({ schema: "codecivitas.proposal/0.1" as const, title: "Members", origin: "user" as const, steps });

function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// --- models ---------------------------------------------------------------------------------------

const PROJECTS = ["App", "Core", "Data"];
const NAMESPACES = ["A", "B", "C"];

/** Adds members `m0()`, `m1()`, ... to each type of a model. */
function addMembers(model: Model, perType: (typeId: string) => number): Member[] {
  const members: Member[] = [];
  for (const t of model.types) {
    for (let k = 0; k < perType(t.id); k++) {
      members.push({ id: `${t.id}.m${k}()`, type: t.id, name: `m${k}`, kind: "method", access: "public", file: 0, start: 10 * k + 1, end: 10 * k + 5, loc: 5 });
    }
  }
  model.members = members;
  return members;
}

/**
 * The relations between types as an export has them: per pair and kind, the places of the member relations plus those
 * no member makes (`fixed`). Certain when one member relation or a fixed place is.
 */
function typeEdges(model: Model, memberEdges: Edge[], fixed: Edge[]): Edge[] {
  const typeOf = new Map(model.members!.map((m) => [m.id, m.type]));
  const out = new Map<string, Edge>();
  const add = (from: string, to: string, kind: string, places: number, uncertain: boolean) => {
    if (from === to) return;
    const key = `${from}>${to}>${kind}`;
    const e = out.get(key);
    if (e) {
      e.count = (e.count ?? 1) + places;
      if (!uncertain) delete e.uncertain;
    } else {
      const made: Edge = { from, to, kind: kind as Edge["kind"], count: places };
      if (uncertain) made.uncertain = true;
      out.set(key, made);
    }
  };
  for (const e of memberEdges) add(typeOf.get(e.from)!, typeOf.get(e.to)!, e.kind, Math.max(1, e.count || 1), !!e.uncertain);
  for (const e of fixed) add(e.from, e.to, e.kind, Math.max(1, e.count || 1), !!e.uncertain);
  return [...out.values()];
}

function randomModel(seed: number): Model {
  const next = rng(seed);
  const types: TypeSpec[] = [];
  for (let i = 0; i < 14; i++) {
    const project = PROJECTS[Math.floor(next() * PROJECTS.length)]!;
    types.push({ project, ns: `${project}.${NAMESPACES[Math.floor(next() * NAMESPACES.length)]}`, name: `T${i}` });
  }
  const model = makeModel(PROJECTS.map((name) => ({ name })), types);
  const members = addMembers(model, () => 2 + Math.floor(next() * 3));
  const memberEdges = new Map<string, Edge>();
  for (let i = 0; i < 75; i++) {
    const x = members[Math.floor(next() * members.length)]!;
    // Calls inside a type now and then: they cross a border once one end moves.
    const sameType = next() < 0.15 ? members.filter((m) => m.type === x.type && m !== x) : [];
    const y = sameType.length > 0 ? sameType[Math.floor(next() * sameType.length)]! : members[Math.floor(next() * members.length)]!;
    if (x === y) continue;
    // Layered, as solutions are: App uses Core, Core uses Data; rarely the other way.
    const layer = (m: Member) => PROJECTS.indexOf(m.type.slice(2, m.type.indexOf("|")));
    if (layer(y) < layer(x) && next() < 0.9) continue;
    const kind = next() < 0.7 ? "call" : "use";
    const e: Edge = { from: x.id, to: y.id, kind, count: 1 + Math.floor(next() * 3) };
    if (next() < 0.15) e.uncertain = true;
    memberEdges.set(`${x.id}>${y.id}>${kind}`, e);
  }
  model.memberEdges = [...memberEdges.values()];
  // Places no member makes: certain where member relations share the pair (so what stays of a pair is known to be
  // certain), sometimes uncertain on a pair of their own.
  const shared = new Set(typeEdges(model, model.memberEdges, []).map((e) => `${e.from}>${e.to}>${e.kind}`));
  const fixed: Edge[] = [];
  for (let i = 0; i < 18; i++) {
    const a = model.types[Math.floor(next() * model.types.length)]!;
    const b = model.types[Math.floor(next() * model.types.length)]!;
    if (a === b) continue;
    const kind = next() < 0.3 ? "inherit" : next() < 0.5 ? "call" : "use";
    const e: Edge = { from: a.id, to: b.id, kind, count: 1 + Math.floor(next() * 2) };
    if (!shared.has(`${a.id}>${b.id}>${kind}`) && next() < 0.25) e.uncertain = true;
    fixed.push(e);
  }
  model.edges = typeEdges(model, model.memberEdges, fixed);
  return model;
}

/**
 * Steps that touch one another: member moves mostly, of members related to those already moved, into types earlier
 * steps came from or went to; now and then a type moves or goes. Only steps the check takes.
 */
function randomSteps(model: Model, seed: number, count: number): ProposalStep[] {
  const next = rng(seed);
  const members = model.members!;
  const pick = <T,>(list: readonly T[]) => list[Math.floor(next() * list.length)]!;
  const steps: ProposalStep[] = [];
  const movedMembers: string[] = [];
  const near = new Set<string>();
  const usedTypes = new Set<string>();
  for (let attempt = 0; attempt < 200 && steps.length < count; attempt++) {
    const r = next();
    let step: ProposalStep;
    if (r < 0.75) {
      let m: Member;
      const related = members.filter((x) => !movedMembers.includes(x.id) && model.memberEdges!.some((e) => (e.from === x.id && movedMembers.includes(e.to)) || (e.to === x.id && movedMembers.includes(e.from))));
      m = related.length > 0 && next() < 0.6 ? pick(related) : pick(members);
      if (movedMembers.includes(m.id)) continue;
      const into = near.size > 0 && next() < 0.45 ? pick([...near]) : pick(model.types).id;
      if (into === m.type) continue;
      step = { op: "move", target: m.id, to: into };
    } else {
      const t = pick(model.types);
      if (usedTypes.has(t.id)) continue;
      if (r < 0.93) {
        const project = pick(PROJECTS);
        const to = `${project}.${pick(NAMESPACES)}`;
        if (`p:${project}` === t.project && to === t.ns) continue;
        step = { op: "move", target: t.id, to, project };
      } else step = { op: "remove", target: t.id };
    }
    const check = checkProposal(proposal([...steps, step]), model);
    if (check.problems.some((p) => p.severity === "error")) continue;
    steps.push(step);
    if (step.op === "move" && step.target.endsWith("()")) {
      movedMembers.push(step.target);
      near.add(members.find((x) => x.id === step.target)!.type);
      near.add(step.to);
    } else usedTypes.add(step.target);
  }
  return steps;
}

// --- reference: the steps applied to a copy of the model, the relations counted again -----------------------

interface State {
  memberType: Map<string, string>;
  project: Map<string, string>;
  ns: Map<string, string>;
  removed: Set<string>;
}

function apply(s: State, step: ResolvedStep): void {
  if (step.op === "remove") s.removed.add(step.targetId);
  else if (step.op === "move" && step.memberId !== undefined) s.memberType.set(step.memberId, step.toTypeId!);
  else if (step.op === "move") {
    s.project.set(step.targetId, step.projectId!);
    s.ns.set(step.targetId, step.to);
  }
}

/** Type relations after the steps: per "from>to>kind", whether there is one and whether it is certain. */
function relations(model: Model, s: State): Map<string, { from: string; to: string; certain: boolean }> {
  const typeOf = new Map(model.members!.map((m) => [m.id, m.type]));
  const parts = new Map<string, { from: string; to: string; fixed: number; fixedCertain: boolean; members: number; membersCertain: boolean }>();
  const at = (from: string, to: string, kind: string) => {
    const key = `${from}>${to}>${kind}`;
    let p = parts.get(key);
    if (!p) parts.set(key, (p = { from, to, fixed: 0, fixedCertain: false, members: 0, membersCertain: false }));
    return p;
  };
  // What no member makes: the places of the model beyond those of its member relations (where the members were).
  for (const e of model.edges) {
    if (e.from === e.to) continue;
    const p = at(e.from, e.to, e.kind);
    p.fixed += Math.max(1, e.count || 1);
    p.fixedCertain = !e.uncertain;
  }
  for (const e of model.memberEdges!) {
    const a = typeOf.get(e.from)!;
    const b = typeOf.get(e.to)!;
    if (a !== b) at(a, b, e.kind).fixed -= Math.max(1, e.count || 1);
  }
  // What the members make now.
  for (const e of model.memberEdges!) {
    const a = s.memberType.get(e.from)!;
    const b = s.memberType.get(e.to)!;
    if (a === b) continue;
    const p = at(a, b, e.kind);
    p.members += Math.max(1, e.count || 1);
    if (!e.uncertain) p.membersCertain = true;
  }
  const out = new Map<string, { from: string; to: string; certain: boolean }>();
  for (const [key, p] of parts) {
    if (s.removed.has(p.from) || s.removed.has(p.to) || (p.fixed <= 0 && p.members === 0)) continue;
    out.set(key, { from: p.from, to: p.to, certain: (p.fixed > 0 && p.fixedCertain) || p.membersCertain });
  }
  return out;
}

function links(model: Model, s: State, level: "district" | "project"): Set<string> {
  const group = (id: string) => (level === "district" ? namespaceId(s.project.get(id)!, s.ns.get(id)!) : s.project.get(id)!);
  const out = new Set<string>();
  for (const r of relations(model, s).values()) {
    if (level === "project" && !r.certain) continue;
    const a = group(r.from);
    const b = group(r.to);
    if (a !== b) out.add(`${a}>${b}`);
  }
  return out;
}

/** Components per node (Tarjan, recursive: the graphs here are small). */
function components(nodes: string[], edges: Set<string>): Map<string, number> {
  const out = new Map<string, string[]>(nodes.map((n) => [n, []]));
  for (const l of edges) {
    const [a, b] = l.split(">") as [string, string];
    out.get(a)!.push(b);
  }
  const index = new Map<string, number>();
  const low = new Map<string, number>();
  const comp = new Map<string, number>();
  const stack: string[] = [];
  let i = 0;
  let c = 0;
  const visit = (v: string) => {
    index.set(v, i);
    low.set(v, i++);
    stack.push(v);
    for (const w of out.get(v)!) {
      if (!index.has(w)) {
        visit(w);
        low.set(v, Math.min(low.get(v)!, low.get(w)!));
      } else if (!comp.has(w)) low.set(v, Math.min(low.get(v)!, index.get(w)!));
    }
    if (low.get(v) === index.get(v)) {
      let w: string;
      do {
        w = stack.pop()!;
        comp.set(w, c);
      } while (w !== v);
      c++;
    }
  };
  for (const n of nodes) if (!index.has(n)) visit(n);
  return comp;
}

/** Cycles that a step closes: groups in one cycle after it that were not all in one before. */
function newCycles(before: Set<string>, after: Set<string>): string[][] {
  const added = [...after].filter((l) => !before.has(l));
  const nodes = [...new Set([...after, ...before].flatMap((l) => l.split(">")))];
  const ca = components(nodes, after);
  const cb = components(nodes, before);
  const found = new Map<number, string[]>();
  for (const l of added) {
    const [a, b] = l.split(">") as [string, string];
    if (ca.get(a) !== ca.get(b) || found.has(ca.get(a)!)) continue;
    const members = nodes.filter((n) => ca.get(n) === ca.get(a));
    if (new Set(members.map((m) => cb.get(m))).size > 1) found.set(ca.get(a)!, members.sort());
  }
  return [...found.values()].sort((x, y) => x.join().localeCompare(y.join()));
}

const sorted = (xs: Iterable<string>) => [...xs].sort();
const named = (list: { from: string; to: string }[]) => sorted(list.map((l) => `${l.from}>${l.to}`));

/** What the comparisons met, so it is known they compare something. */
const found = { memberSteps: 0, districtAdded: 0, districtRemoved: 0, projectAdded: 0, projectRemoved: 0, cycles: 0 };

function startState(model: Model): State {
  return {
    memberType: new Map(model.members!.map((m) => [m.id, m.type])),
    project: new Map(model.types.map((t) => [t.id, t.project])),
    ns: new Map(model.types.map((t) => [t.id, t.ns])),
    removed: new Set(),
  };
}

/** Compares every step preview of `steps` with the reference; returns the preview. */
function compare(model: Model, steps: ProposalStep[]) {
  const preview = previewProposal(model, proposal(steps));
  expect(preview.problems.filter((p) => p.severity === "error")).toEqual([]);
  const resolved = checkProposal(proposal(steps), model).steps;
  expect(resolved).toHaveLength(steps.length);
  const state = startState(model);
  resolved.forEach((step, i) => {
    const before: State = { memberType: new Map(state.memberType), project: new Map(state.project), ns: new Map(state.ns), removed: new Set(state.removed) };
    apply(state, step);
    if (step.op !== "move") return;
    const p = preview.steps[i] as MovePreview;
    const what = `step ${i + 1} (${step.target} → ${step.to})`;
    if (p.member) found.memberSteps++;
    for (const level of ["district", "project"] as const) {
      const was = links(model, before, level);
      const is = links(model, state, level);
      const added = [...is].filter((l) => !was.has(l));
      const removed = [...was].filter((l) => !is.has(l));
      const change = level === "district" ? p.districts : p.projects;
      expect(named(change.added), `${what}: ${level} relations that begin`).toEqual(sorted(added));
      expect(named(change.removed), `${what}: ${level} relations that end`).toEqual(sorted(removed));
      expect([change.addedTotal, change.removedTotal], `${what}: ${level} totals`).toEqual([added.length, removed.length]);
      const cycles = p.newCycles
        .filter((c) => c.level === level)
        .map((c) => c.members.map((x) => x.id).sort())
        .sort((x, y) => x.join().localeCompare(y.join()));
      expect(cycles, `${what}: new ${level} cycles`).toEqual(newCycles(was, is));
      if (level === "district") {
        found.districtAdded += added.length;
        found.districtRemoved += removed.length;
      } else {
        found.projectAdded += added.length;
        found.projectRemoved += removed.length;
        expect(named(p.newProjectReferences), `${what}: new project references`).toEqual(sorted(added));
        expect(named(p.unusedProjectReferences), `${what}: unused project references`).toEqual(sorted(removed));
      }
      found.cycles += cycles.length;
    }
  });
  return preview;
}

// --- hand-made cases --------------------------------------------------------------------------------

/**
 * One project, each type in a namespace of its own (a district per type). `calls` are member relations "A.p>C.n";
 * `fixed` are type relations no member makes.
 */
function world(calls: string[], fixed: [string, string, Edge["kind"]][] = [], extra: string[] = []): Model {
  const parsed = calls.map((c) => c.split(">").map((x) => x.split(".") as [string, string]) as [[string, string], [string, string]]);
  const names = [...new Set([...parsed.flat().map(([t]) => t), ...fixed.flatMap(([a, b]) => [a, b]), ...extra])].sort();
  const ref = (n: string) => `Shop|Shop.${n}Space.${n}`;
  const model = makeModel([{ name: "Shop" }], names.map((n): TypeSpec => ({ project: "Shop", ns: `Shop.${n}Space`, name: n })));
  const id = ([t, m]: [string, string]) => `${tid(ref(t))}.${m}()`;
  const members = new Map<string, Member>();
  for (const [x, y] of parsed) for (const m of [x, y]) members.set(id(m), { id: id(m), type: tid(ref(m[0])), name: m[1], kind: "method", access: "public", file: 0, start: 1, end: 3, loc: 3 });
  model.members = [...members.values()];
  model.memberEdges = parsed.map(([x, y]) => ({ from: id(x), to: id(y), kind: "call", count: 1 }));
  model.edges = typeEdges(model, model.memberEdges, fixed.map(([a, b, kind]) => ({ from: tid(ref(a)), to: tid(ref(b)), kind, count: 1 })));
  return model;
}
const take = (member: string, into: string): ProposalStep => {
  const [type, name] = member.split(".");
  return { op: "move", target: `Shop.${type}Space.${type}.${name}`, to: `Shop.${into}Space.${into}` };
};
const shortLinks = (list: { fromLabel: string; toLabel: string }[]) => list.map((l) => `${l.fromLabel.split(" in ")[0]!.replace(/^Shop\.|Space$/g, "")}>${l.toLabel.split(" in ")[0]!.replace(/^Shop\.|Space$/g, "")}`).sort();

describe("several member moves: each step on the state the steps before left", () => {
  it("ends a relation when a second member takes the rest of it", () => {
    // A.p and A.q both call C.n. A.p goes to B: A → C stays (A.q). A.q goes to D: now nothing of A → C is left.
    const model = world(["A.p>C.n", "A.q>C.n"], [], ["B", "D"]);
    const p = compare(model, [take("A.p", "B"), take("A.q", "D")]);
    const [first, second] = p.steps as MovePreview[];
    expect(shortLinks(first!.districts.removed)).toEqual([]);
    expect(shortLinks(first!.districts.added)).toEqual(["B>C"]);
    expect(shortLinks(second!.districts.removed)).toEqual(["A>C"]);
    expect(shortLinks(second!.districts.added)).toEqual(["D>C"]);
  });

  it("keeps what no member makes when the members of a pair have all gone", () => {
    // A inherits from C besides calling it: A → C stays after both calls left.
    const model = world(["A.p>C.n", "A.q>C.n"], [["A", "C", "inherit"]], ["B", "D"]);
    const p = compare(model, [take("A.p", "B"), take("A.q", "D")]);
    expect((p.steps as MovePreview[]).flatMap((s) => shortLinks(s.districts.removed))).toEqual([]);
  });

  it("follows a member that moved before: a member that uses it moves after", () => {
    // U.u calls T.a. T.a goes to X: U → T ends, U → X begins. Then U.u goes to Y: U → X ends, Y → X begins.
    const model = world(["U.u>T.a"], [], ["X", "Y"]);
    const p = compare(model, [take("T.a", "X"), take("U.u", "Y")]);
    const [first, second] = p.steps as MovePreview[];
    expect([shortLinks(first!.districts.added), shortLinks(first!.districts.removed)]).toEqual([["U>X"], ["U>T"]]);
    expect([shortLinks(second!.districts.added), shortLinks(second!.districts.removed)]).toEqual([["Y>X"], ["U>X"]]);
  });

  it("takes back in a later step what an earlier one made, and a cycle comes and goes", () => {
    // C.k calls B.z (C → B). A.p calls C.n. A.p goes to B: B → C begins and closes a cycle with C → B. Then C.n goes
    // to B as well: B → C ends again, and so does the cycle; before and after shows no new cycle.
    const model = world(["C.k>B.z", "A.p>C.n"]);
    const p = compare(model, [take("A.p", "B"), take("C.n", "B")]);
    const [first, second] = p.steps as MovePreview[];
    expect(shortLinks(first!.districts.added)).toEqual(["B>C"]);
    expect(first!.newCycles.map((c) => c.members.map((m) => m.label.split(" in ")[0]))).toEqual([["Shop.BSpace", "Shop.CSpace"]]);
    expect(shortLinks(second!.districts.removed)).toEqual(["B>C"]);
    expect(second!.newCycles).toEqual([]);
    expect(p.effect!.cycleCounts.new).toBe(0);
    expect(p.effect!.passing).toBe(true);
  });

  it("lets a relation that ended begin again when another member brings it back", () => {
    // A.p is all of A → C; it goes to B. Then X.r, which calls C.n too, goes into A: A → C is back.
    const model = world(["A.p>C.n", "X.r>C.n"], [], ["B"]);
    const p = compare(model, [take("A.p", "B"), take("X.r", "A")]);
    const [first, second] = p.steps as MovePreview[];
    expect(shortLinks(first!.districts.removed)).toEqual(["A>C"]);
    expect(shortLinks(second!.districts.added)).toEqual(["A>C"]);
    expect(shortLinks(second!.districts.removed)).toEqual(["X>C"]);
  });

  it("does not end a relation a member brought along when the member that was there before leaves", () => {
    // A.p calls C.n; X.r calls C.n too and goes into A first. Then A.p leaves for B: X.r still makes A → C.
    const model = world(["A.p>C.n", "X.r>C.n"], [], ["B"]);
    const p = compare(model, [take("X.r", "A"), take("A.p", "B")]);
    expect(shortLinks((p.steps[1] as MovePreview).districts.removed)).toEqual([]);
  });

  it("sees a type move after a member move take the relations the member made along", () => {
    // T.a goes to X (U → X begins); then X moves into U's namespace: U → X no longer crosses districts.
    const model = world(["U.u>T.a"], [], ["X"]);
    compare(model, [take("T.a", "X"), { op: "move", target: "Shop.XSpace.X", to: "Shop.USpace" }]);
  });
});

describe("several member moves against the steps applied to the model", () => {
  for (let seed = 1; seed <= 80; seed++) {
    it(`agrees on random model ${seed}`, () => {
      const model = randomModel(seed * 7919);
      const steps = randomSteps(model, seed * 104729, 9);
      expect(steps.length).toBeGreaterThan(2);
      compare(model, steps);
    });
  }

  it("met relations that begin and end on both levels, and cycles, in the random cases", () => {
    expect(found.memberSteps).toBeGreaterThan(100);
    expect(found.districtAdded).toBeGreaterThan(50);
    expect(found.districtRemoved).toBeGreaterThan(30);
    expect(found.projectAdded).toBeGreaterThan(10);
    expect(found.projectRemoved).toBeGreaterThan(5);
    expect(found.cycles).toBeGreaterThan(5);
  });
});

describe("one pair of types as member moves leave it", () => {
  // A pair with one certain edge of 3 places, 2 of them from member relations (one certain place).
  const fresh = () => pairShift(0, 1, "call", [7], 3, true, 2, 1);

  it("is the model's relation while nothing moved, or all that moved came back", () => {
    const p = fresh();
    expect(pairAfter(p)).toEqual({ is: "asModel" });
    p.homeAll -= 2;
    p.homeCertain -= 1;
    p.homeAll += 2;
    p.homeCertain += 1;
    expect(pairAfter(p)).toEqual({ is: "asModel" });
  });

  it("keeps what no member makes, certain, when the member relations all went", () => {
    const p = fresh();
    p.homeAll = 0;
    p.homeCertain = 0;
    expect(pairAfter(p)).toEqual({ is: "kept", certain: true });
  });

  it("ends only when every place went and none came", () => {
    const p = pairShift(0, 1, "call", [7], 2, true, 2, 2);
    p.homeAll = 0;
    p.homeCertain = 0;
    expect(pairAfter(p)).toEqual({ is: "gone" });
    p.inAll = 1;
    expect(pairAfter(p)).toEqual({ is: "kept", certain: false });
    p.inCertain = 1;
    expect(pairAfter(p)).toEqual({ is: "kept", certain: true });
  });

  it("takes nothing when the member relations have more places than the relation of the types", () => {
    const p = pairShift(0, 1, "call", [7], 1, true, 4, 4);
    p.homeAll = 0;
    p.homeCertain = 0;
    expect(pairAfter(p)).toEqual({ is: "kept", certain: true });
  });

  it("is uncertain when only uncertain member relations stay", () => {
    // The certain place went, the uncertain one stays.
    const p = pairShift(0, 1, "call", [7], 2, true, 2, 1);
    p.homeAll = 1;
    p.homeCertain = 0;
    expect(pairAfter(p)).toEqual({ is: "kept", certain: false });
  });

  it("makes a relation where the model has none as long as member relations came, certain when one is", () => {
    const p = pairShift(0, 1, "use", [], 0, false, 0, 0);
    expect(pairAfter(p)).toEqual({ is: "none" });
    p.inAll = 3;
    expect(pairAfter(p)).toEqual({ is: "made", places: 3, certain: false });
    p.inCertain = 1;
    expect(pairAfter(p)).toEqual({ is: "made", places: 3, certain: true });
    p.inAll = 0;
    p.inCertain = 0;
    expect(pairAfter(p)).toEqual({ is: "none" });
  });
});
