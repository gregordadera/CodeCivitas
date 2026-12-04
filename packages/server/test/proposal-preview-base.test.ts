/**
 * `previewProposal` keeps what it reads from a model per model (the base of its working copies) and copies per preview
 * only what the steps change. A preview on a model previewed many times before must be exactly the preview on a fresh
 * copy of it: compared here as JSON over random proposals of all kinds of steps, with and without an analysis of use
 * and members. (The comparison with the computation before the base, over the same kind of proposals, was made by the
 * lane that built it: 1,700 proposals, no difference.)
 */
import { describe, expect, it } from "vitest";
import {
  previewProposal,
  type Member,
  type Model,
  type Proposal,
  type ProposalStep,
  type TypeNode,
} from "@codecivitas/core";
import { generateModel } from "@codecivitas/sample";

function rng(seed: number) {
  let a = seed >>> 0;
  const next = () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  return { next, pick: <T>(xs: readonly T[]): T => xs[Math.floor(next() * xs.length)]!, int: (n: number) => Math.floor(next() * n) };
}

/** Random proposals of one to six steps: removals, renames (also to a name taken), moves (also into other projects), notes, splits. */
function randomProposals(model: Model, seed: number, count: number): Proposal[] {
  const r = rng(seed);
  const top = model.types.filter((t) => !t.outer);
  const nested = model.types.filter((t) => t.outer);
  const byNs = new Map<string, TypeNode[]>();
  for (const t of top) byNs.set(`${t.project}|${t.ns}`, [...(byNs.get(`${t.project}|${t.ns}`) ?? []), t]);
  const membersOf = new Map<string, Member[]>();
  for (const m of model.members ?? []) membersOf.set(m.type, [...(membersOf.get(m.type) ?? []), m]);
  const named = (model.members ?? []).filter((m) => !["constructor", "destructor", "operator", "indexer"].includes(m.kind));
  const arity = (name: string) => (name.includes("<") ? name.slice(name.indexOf("<")) : "");
  const plain = (name: string) => name.replace(/<.*$/, "");
  const ref = (t: TypeNode) => (r.next() < 0.8 ? t.id : t.qualifiedName);
  const some = () => (r.next() < 0.15 && nested.length > 0 ? r.pick(nested) : r.pick(top));
  const step = (): ProposalStep => {
    const x = r.next();
    if (named.length > 0 && x < 0.3) {
      const m = r.pick(named);
      const y = r.next();
      if (y < 0.3) return { op: "remove", target: m.id };
      if (y < 0.6) {
        const siblings = membersOf.get(m.type) ?? [];
        return { op: "rename", target: m.id, name: r.next() < 0.4 && siblings.length > 1 ? r.pick(siblings).name : `${m.name}Next` };
      }
      if (y < 0.9) return { op: "move", target: m.id, to: r.pick(top).id };
      return { op: "note", target: m.id, kind: "keep", text: "Kept for a test." };
    }
    if (x < 0.5) return { op: "remove", target: ref(some()) };
    if (x < 0.72) {
      const t = some();
      const siblings = (byNs.get(`${t.project}|${t.ns}`) ?? []).filter((s) => arity(s.name) === arity(t.name) && s.id !== t.id);
      return { op: "rename", target: ref(t), name: r.next() < 0.4 && siblings.length > 0 ? r.pick(siblings).name : `${plain(t.name)}Next${arity(t.name)}` };
    }
    if (x < 0.95) {
      const t = r.pick(top);
      const y = r.next();
      if (y < 0.35) {
        const o = r.pick(top);
        return { op: "move", target: ref(t), to: o.ns, project: o.project };
      }
      return { op: "move", target: ref(t), to: y < 0.7 ? r.pick(top).ns : `${t.ns}.Moved${r.int(3)}` };
    }
    if (x < 0.98) return { op: "note", target: ref(r.pick(top)), kind: "keep", text: "Kept for a test." };
    const t = r.pick(top);
    const members = (membersOf.get(t.id) ?? []).slice(0, 2).map((m) => m.name);
    return { op: "split", target: ref(t), into: [{ name: `${plain(t.name)}Part`, members: members.length > 0 ? members : ["X"] }] };
  };
  return Array.from({ length: count }, (_, i) => ({ schema: "codecivitas.proposal/0.1", title: `Random ${i}`, origin: "agent", steps: Array.from({ length: 1 + r.int(6) }, step) }));
}

describe("previews on the base kept per model", () => {
  const cases: [string, Model][] = [
    ["with an analysis of use and members", generateModel({ types: 800, seed: 31 })],
    ["without an analysis of use, without members", generateModel({ types: 800, seed: 32, usage: false, members: false })],
  ];
  for (const [name, model] of cases) {
    it(`are the previews on a fresh copy, ${name}`, () => {
      const proposals = randomProposals(model, 7, 120);
      const kinds = new Set<string>();
      let conflicts = 0;
      let cycles = 0;
      for (const p of proposals) {
        const warm = JSON.stringify(previewProposal(model, p));
        const fresh = previewProposal(structuredClone(model), p);
        expect(warm === JSON.stringify(fresh)).toBe(true);
        for (const s of p.steps) kinds.add(s.op);
        if (fresh.totals.conflicts > 0) conflicts++;
        if (fresh.totals.newCycles > 0) cycles++;
      }
      // The proposals reach what the steps change: names taken, new cycles, every kind of step.
      expect(kinds.size).toBe(5);
      expect(conflicts).toBeGreaterThan(0);
      expect(cycles).toBeGreaterThan(0);
      // Run backwards on the same model: what one preview did leaves nothing behind for the next.
      for (const p of [...proposals].reverse().slice(0, 40)) expect(JSON.stringify(previewProposal(model, p)) === JSON.stringify(previewProposal(structuredClone(model), p))).toBe(true);
    }, 120_000);
  }

  it("notices a model whose lists changed after its first preview", () => {
    const model = generateModel({ types: 300, seed: 33 });
    const target = model.types.find((t) => !t.outer && !t.generated)!;
    const p: Proposal = { schema: "codecivitas.proposal/0.1", title: "Remove", origin: "agent", steps: [{ op: "remove", target: target.id }] };
    previewProposal(model, p);
    // A new type that refers to the target, and a new list of edges: the preview counts the new referrer.
    const before = previewProposal(model, p);
    model.types.push({ ...structuredClone(target), id: `${target.id}Extra`, name: `${target.name}Extra`, qualifiedName: `${target.qualifiedName}Extra`, outer: null });
    model.edges = [...model.edges, { from: `${target.id}Extra`, to: target.id, kind: "call", count: 2 }];
    const after = previewProposal(model, p);
    expect(JSON.stringify(after)).toBe(JSON.stringify(previewProposal(structuredClone(model), p)));
    expect(JSON.stringify(after)).not.toBe(JSON.stringify(before));
  });
});
