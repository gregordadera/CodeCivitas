/**
 * The preview keeps its working copy up to date step by step (reachability on removal, relations and cycles on a
 * move). This test recomputes the same answers from scratch after every step, on random models, and compares.
 */

import { describe, expect, it } from "vitest";
import {
  previewProposal,
  type Edge,
  type Model,
  type MovePreview,
  type ProposalStep,
  type RemovePreview,
  type TypeNode,
  type Usage,
} from "../src/index.js";
import { makeModel, type TypeSpec } from "./model-builder.js";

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

const PROJECTS = ["App", "Core", "Data"];
const NAMESPACES = ["A", "B", "C", "D"];

function randomModel(seed: number, judged: boolean): Model {
  const next = rng(seed);
  const types: TypeSpec[] = [];
  for (let i = 0; i < 70; i++) {
    const project = PROJECTS[Math.floor(next() * PROJECTS.length)]!;
    types.push({ project, ns: `${project}.${NAMESPACES[Math.floor(next() * NAMESPACES.length)]}`, name: `T${i}` });
  }
  for (let i = 0; i < 6; i++) types.push({ project: "Tests", ns: "Tests", name: `Test${i}` });
  const model = makeModel([...PROJECTS.map((name) => ({ name })), { name: "Tests", isTest: true }], types);
  const edges = new Map<string, Edge>();
  for (let i = 0; i < 140; i++) {
    const a = model.types[Math.floor(next() * model.types.length)]!;
    const b = model.types[Math.floor(next() * 70)]!;
    if (a === b) continue;
    // Layered, as solutions are: App uses Core, Core uses Data; rarely the other way.
    const layer = (t: TypeNode) => PROJECTS.indexOf(t.project.slice(2));
    if (layer(a) >= 0 && layer(b) < layer(a) && next() < 0.95) continue;
    const kind = next() < 0.15 ? "inherit" : next() < 0.5 ? "call" : "use";
    const e: Edge = { from: a.id, to: b.id, kind, count: 1 + Math.floor(next() * 3) };
    if (next() < 0.1) e.uncertain = true;
    edges.set(`${a.id}>${b.id}>${kind}`, e);
  }
  model.edges = [...edges.values()];
  for (const t of model.types) {
    if (next() < 0.06) t.notes = [{ kind: "keep", form: "comment", text: "Kept." }];
    if (next() < 0.1) t.access = "internal";
  }
  if (judged) {
    model.analyses = { usage: { version: 1, roots: {} } };
    for (const t of model.types.slice(0, 70)) {
      const r = next();
      const usage: Usage | undefined = r < 0.12 ? { state: "root", root: "entryPoint" } : r < 0.25 ? { state: "unused", confidence: "likely", reasons: ["noReferences"] } : r < 0.3 ? { state: "testsOnly" } : undefined;
      if (usage) t.usage = usage;
    }
  }
  return model;
}

function randomSteps(model: Model, seed: number, count: number): ProposalStep[] {
  const next = rng(seed);
  const pool = model.types.slice(0, 70);
  const used = new Set<string>();
  const steps: ProposalStep[] = [];
  while (steps.length < count) {
    const t = pool[Math.floor(next() * pool.length)]!;
    if (used.has(t.id)) continue;
    used.add(t.id);
    if (next() < 0.5) steps.push({ op: "remove", target: t.id });
    else {
      const project = PROJECTS[Math.floor(next() * PROJECTS.length)]!;
      const to = `${project}.${NAMESPACES[Math.floor(next() * NAMESPACES.length)]}`;
      if (project === t.project.slice(2) && to === t.ns) continue;
      steps.push({ op: "move", target: t.id, to, project });
    }
  }
  return steps;
}

// --- reference: from scratch ----------------------------------------------------------------------

/** Components per node (Tarjan, recursive: the graphs here are small). */
function components(nodes: string[], links: Set<string>): Map<string, number> {
  const out = new Map<string, string[]>(nodes.map((n) => [n, []]));
  for (const l of links) {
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

interface State {
  project: Map<string, string>;
  ns: Map<string, string>;
  removed: Set<string>;
}

function links(model: Model, s: State, level: "district" | "project"): Set<string> {
  const out = new Set<string>();
  const key = (id: string) => (level === "district" ? `${s.project.get(id)}|${s.ns.get(id)}` : s.project.get(id)!);
  for (const e of model.edges) {
    if (s.removed.has(e.from) || s.removed.has(e.to)) continue;
    if (level === "project" && e.uncertain) continue;
    const a = key(e.from);
    const b = key(e.to);
    if (a !== b) out.add(`${a}>${b}`);
  }
  return out;
}

/** New cycles of a move, as sorted lists of group keys. */
function cyclesOf(model: Model, before: State, after: State, level: "district" | "project"): string[][] {
  const lb = links(model, before, level);
  const la = links(model, after, level);
  const added = [...la].filter((l) => !lb.has(l));
  const nodes = [...new Set([...la, ...lb].flatMap((l) => l.split(">")))];
  const ca = components(nodes, la);
  const cb = components(nodes, lb);
  const found = new Map<number, string[]>();
  for (const l of added) {
    const [a, b] = l.split(">") as [string, string];
    if (ca.get(a) !== ca.get(b) || found.has(ca.get(a)!)) continue;
    const members = nodes.filter((n) => ca.get(n) === ca.get(a));
    if (new Set(members.map((m) => cb.get(m))).size > 1) found.set(ca.get(a)!, members.sort());
  }
  return [...found.values()].sort((x, y) => x.join().localeCompare(y.join()));
}

/** Alive types by the analysis rules, for a set of removed types. */
function aliveSet(model: Model, removed: Set<string>, external: Set<string>): Set<string> {
  const tests = new Set(model.projects.filter((p) => p.isTest).map((p) => p.id));
  const state = (t: TypeNode) => (tests.has(t.project) ? "test" : (t.usage?.state ?? "used"));
  const enter = new Set(model.types.filter((t) => !removed.has(t.id) && ["used", "root"].includes(state(t))).map((t) => t.id));
  const kept = (t: TypeNode) => (t.notes ?? []).some((n) => n.kind === "keep" && n.form !== "attribute");
  const out = new Map<string, string[]>();
  const link = (a: string, b: string) => (out.get(a) ?? out.set(a, []).get(a)!).push(b);
  for (const e of model.edges) {
    link(e.from, e.to);
    if (e.kind === "inherit") link(e.to, e.from);
  }
  const alive = new Set<string>();
  const queue = model.types.filter((t) => enter.has(t.id) && (state(t) === "root" || kept(t) || external.has(t.id))).map((t) => t.id);
  for (const q of queue) alive.add(q);
  for (let i = 0; i < queue.length; i++) {
    for (const w of out.get(queue[i]!) ?? []) {
      if (alive.has(w) || !enter.has(w)) continue;
      alive.add(w);
      queue.push(w);
    }
  }
  return alive;
}

/** Chain of the approximation: least fixpoint of "every dependant is gone". */
function approxGone(model: Model, removed: Set<string>, counted: (t: TypeNode) => boolean): Set<string> {
  const dependants = new Map<string, Set<string>>();
  for (const e of model.edges) if (e.from !== e.to) (dependants.get(e.to) ?? dependants.set(e.to, new Set()).get(e.to)!).add(e.from);
  const gone = new Set(removed);
  for (let changed = true; changed; ) {
    changed = false;
    for (const t of model.types) {
      const deps = dependants.get(t.id);
      if (gone.has(t.id) || !deps || deps.size === 0 || !counted(t)) continue;
      if ([...deps].every((d) => gone.has(d))) {
        gone.add(t.id);
        changed = true;
      }
    }
  }
  return gone;
}

/** What the random cases found, so the comparison is known to compare something. */
const found = { chain: 0, deepChain: 0, districtCycles: 0, projectCycles: 0, references: 0 };

function check(seed: number, judged: boolean) {
  const model = randomModel(seed, judged);
  const steps = randomSteps(model, seed + 1, 14);
  const preview = previewProposal(model, { schema: "codecivitas.proposal/0.1", title: "Random", origin: "user", steps });
  expect(preview.problems.filter((p) => p.severity === "error")).toEqual([]);

  const state: State = { project: new Map(model.types.map((t) => [t.id, t.project])), ns: new Map(model.types.map((t) => [t.id, t.ns])), removed: new Set() };
  const tests = new Set(model.projects.filter((p) => p.isTest).map((p) => p.id));
  const kept = (t: TypeNode) => (t.notes ?? []).some((n) => n.kind === "keep" && n.form !== "attribute");
  // Random names are offices: every production type counts, unless generated, in tests or kept.
  const counted = (t: TypeNode) => !t.generated && !tests.has(t.project) && !kept(t);
  const external = new Set<string>();
  if (judged) {
    const reached = aliveSet(model, new Set(), new Set());
    for (const t of model.types) if (!tests.has(t.project) && (t.usage?.state ?? "used") === "used" && !reached.has(t.id)) external.add(t.id);
  }
  let alive = judged ? aliveSet(model, new Set(), external) : new Set<string>();
  let gone = new Set<string>();

  steps.forEach((step, i) => {
    const p = preview.steps[i]!;
    if (step.op === "remove") {
      const removed = new Set([...state.removed, step.target]);
      let chain: string[];
      if (judged) {
        const now = aliveSet(model, removed, external);
        chain = [...alive].filter((id) => !now.has(id) && !removed.has(id));
        alive = now;
      } else {
        const now = approxGone(model, new Set([...removed, ...gone]), counted);
        chain = [...now].filter((id) => !gone.has(id) && !removed.has(id));
        // A type that the counting already gave up counts as gone; one removed now is not part of the chain.
        gone = now;
      }
      expect((p as RemovePreview).chain.map((c) => c.id).sort(), `step ${i + 1} chain`).toEqual(chain.sort());
      found.chain += chain.length;
      found.deepChain += (p as RemovePreview).chain.filter((c) => c.depth > 1).length;
      state.removed = removed;
    } else if (step.op === "move") {
      const before: State = { project: new Map(state.project), ns: new Map(state.ns), removed: new Set(state.removed) };
      state.project.set(step.target, `p:${step.project}`);
      state.ns.set(step.target, step.to);
      const m = p as MovePreview;
      for (const level of ["district", "project"] as const) {
        const want = cyclesOf(model, before, state, level).map((c) => c.map((k) => (level === "district" ? `~n:${k}` : k)));
        const got = m.newCycles
          .filter((c) => c.level === level)
          .map((c) => c.members.map((x) => x.id).sort())
          .sort((x, y) => x.join().localeCompare(y.join()));
        expect(got, `step ${i + 1} ${level} cycles`).toEqual(want);
        if (level === "district") found.districtCycles += want.length;
        else found.projectCycles += want.length;
      }
      const want = [...links(model, state, "project")].filter((l) => !links(model, before, "project").has(l)).sort();
      expect(m.newProjectReferences.map((r) => `${r.from}>${r.to}`).sort(), `step ${i + 1} references`).toEqual(want);
      found.references += want.length;
    }
  });
}

describe("preview against a computation from scratch", () => {
  for (let seed = 1; seed <= 25; seed++) {
    it(`agrees on random model ${seed} (analysis)`, () => check(seed * 7919, true));
    it(`agrees on random model ${seed} (approximation)`, () => check(seed * 104729, false));
  }
  it("found chains over several stages, cycles on both levels and new references in the random cases", () => {
    expect(found.chain).toBeGreaterThan(20);
    expect(found.deepChain).toBeGreaterThan(0);
    expect(found.districtCycles).toBeGreaterThan(0);
    expect(found.projectCycles).toBeGreaterThan(0);
    expect(found.references).toBeGreaterThan(0);
  });
});
