/**
 * The comparison of before and after of a proposal against the lens itself: the lens Architecture on the city of the
 * model after the steps. The generator lives in the sample package, so this test sits with the server tests.
 */

import { describe, expect, it } from "vitest";
import {
  architectureOf,
  buildCity,
  previewProposal,
  type Model,
  type Proposal,
  type ProposalEffect,
  type ProposalStep,
} from "@codecivitas/core";
import { generateModel } from "@codecivitas/sample";

const proposal = (steps: ProposalStep[]): Proposal => ({ schema: "codecivitas.proposal/0.1", title: "Tidy", origin: "user", steps });

function effectOf(model: Model, ...steps: ProposalStep[]): ProposalEffect {
  const p = previewProposal(model, proposal(steps));
  expect(p.problems.filter((x) => x.severity === "error")).toEqual([]);
  return p.effect!;
}

const LAYERS = ["Presentation", "Application", "Domain"];

/** A sample whose layers come from namespace rules, written as a provider writes them. */
function ruled(seed: number): { model: Model; layerOf: (ns: string) => { value: string; rule: number } } {
  const model = generateModel({ types: 300, seed, shape: "layered" });
  const names = [...new Set(model.types.map((t) => t.ns))].sort();
  const layerOf = (ns: string) => {
    const rule = names.indexOf(ns);
    return { value: LAYERS[rule % LAYERS.length]!, rule };
  };
  model.analyses = { ...model.analyses, layers: { version: 1, rules: names.map((ns) => ({ pattern: ns, matchType: "Exact", layer: layerOf(ns).value })) } };
  for (const t of model.types) {
    t.layer = { value: layerOf(t.ns).value, source: "rule" };
    t.layerRule = layerOf(t.ns).rule;
  }
  return { model, layerOf };
}

describe("before and after agrees with the lens Architecture", () => {
  const view = (model: Model) => {
    const city = buildCity(model).city;
    const result = architectureOf(city)!;
    const id = (v: number) => city.strings[city.idRef[v]!]!;
    return {
      relations: result.layerTotals.relations,
      order: city.layerInfo!.layers.map((l) => l.value).join(","),
      against: result.cityAgainst.map((r) => `${id(r.from)}>${id(r.to)}`).sort().join(","),
    };
  };

  it("in the number of relations against the layers after moves", () => {
    let compared = 0;
    let changed = 0;
    for (let seed = 1; seed <= 40; seed++) {
      const { model, layerOf } = ruled(seed);
      const tests = new Set(model.projects.filter((p) => p.isTest).map((p) => p.id));
      const free = model.types.filter((t) => !tests.has(t.project) && !t.outer && !model.types.some((x) => x.outer === t.id));
      const steps: ProposalStep[] = [];
      const moves: { id: string; project: string; ns: string; layer: { value: string; rule: number } }[] = [];
      for (let k = 0; k < 5; k++) {
        const type = free[(seed * 31 + k * 47) % free.length]!;
        // Mostly within the project: a move across projects often turns a project reference.
        const near = free.filter((t) => t.project === type.project && t.ns !== type.ns);
        const pool = k === 4 || near.length === 0 ? free : near;
        const target = pool[(seed * 17 + k * 89 + 5) % pool.length]!;
        if (moves.some((m) => m.id === type.id) || (type.ns === target.ns && type.project === target.project)) continue;
        if (model.types.some((t) => t.project === target.project && t.ns === target.ns && t.name === type.name)) continue;
        steps.push({ op: "move", target: type.id, to: target.ns, project: target.project });
        moves.push({ id: type.id, project: target.project, ns: target.ns, layer: layerOf(target.ns) });
      }
      const by = new Map(moves.map((m) => [m.id, m]));
      // The model as the next analysis would write it after the moves: same IDs, new places, the layer of the rules.
      const next: Model = {
        ...model,
        types: model.types.map((t) => {
          const m = by.get(t.id);
          return m ? { ...t, project: m.project, ns: m.ns, qualifiedName: `${m.ns}.${t.name}`, layer: { value: m.layer.value, source: "rule" as const }, layerRule: m.layer.rule } : t;
        }),
        edges: [...model.edges],
      };
      const before = view(model);
      const after = view(next);
      // A move that turns the order of the layers or the direction of a project reference changes more than the
      // comparison claims to know: it keeps today's (an assumption it states).
      if (before.order !== after.order || before.against !== after.against) continue;
      const effect = effectOf(model, ...steps);
      // The same for a new dependency the preview calls against the layering and the next ranking would not.
      if (effect.flow.some((f) => f.change === "new")) continue;
      const layers = effect.layers!;
      compared++;
      changed += layers.gone + layers.came;
      // A relation the lens is not sure about afterwards is unjudged, never claimed gone.
      expect(before.relations - layers.gone - layers.unjudged + layers.came).toBe(after.relations);
    }
    expect(compared).toBeGreaterThan(10);
    expect(changed).toBeGreaterThan(20);
  });

  it("in the cycles between types after removals", () => {
    const sample = (seed: number) => generateModel({ types: 300, seed, shape: "layered" });
    let dissolvedOrSmaller = 0;
    for (let seed = 1; seed <= 12; seed++) {
      const model = sample(seed);
      const city = buildCity(model).city;
      const before = architectureOf(city)!;
      const idOf = (c: ReturnType<typeof buildCity>["city"], v: number) => c.strings[c.idRef[v]!]!;
      const cyclesBefore = before.types.cycles.map((c) => c.members.map((v) => idOf(city, v)));
      if (cyclesBefore.length === 0) continue;
      const nested = new Set(model.types.flatMap((t) => (t.outer ? [t.outer] : [])));
      const steps: ProposalStep[] = cyclesBefore.slice(0, 3).flatMap((members) => {
        const victim = members.find((id) => !nested.has(id));
        return victim ? [{ op: "remove" as const, target: victim }] : [];
      });
      const gone = new Set(steps.map((s) => (s as { target: string }).target));
      const rest: Model = { ...model, types: model.types.filter((t) => !gone.has(t.id)), edges: model.edges.filter((e) => !gone.has(e.from) && !gone.has(e.to)), members: [], memberEdges: [] };
      const cityAfter = buildCity(rest).city;
      const after = architectureOf(cityAfter)!.types.cycles.map((c) => c.members.map((v) => idOf(cityAfter, v)));
      const effect = effectOf(model, ...steps);
      const of = effect.cycles.filter((c) => c.level === "type");
      for (const c of of) {
        dissolvedOrSmaller++;
        const ids = new Set(c.members.map((m) => m.id));
        const left = after.filter((a) => a.some((id) => ids.has(id))).map((a) => a.length).sort((a, b) => b - a);
        if (c.change === "dissolved") expect(left).toEqual([]);
        else expect(left).toEqual(c.left);
      }
      // And every cycle the lens loses or shrinks is in the comparison.
      const key = (list: string[]) => [...list].sort().join("|");
      const stays = new Set(after.map(key));
      const lost = cyclesBefore.filter((c) => !stays.has(key(c))).length;
      expect(of.length).toBe(lost);
    }
    expect(dissolvedOrSmaller).toBeGreaterThan(10);
  });
});
