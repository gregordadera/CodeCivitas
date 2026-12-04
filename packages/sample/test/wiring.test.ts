/**
 * The simulated parts of AICB 0.5.530.215 (`GenerateOptions.wiring`): the readers of core find
 * effects, lifecycles, registrations, insights and routes in a generated model, and a model without the option stays
 * as it was.
 */

import { describe, expect, it } from "vitest";
import {
  buildCity,
  checkModel,
  effectsFacts,
  effectsLens,
  effectTrail,
  injectionLens,
  insightsLens,
  lifecycleLens,
  modelEvidence,
  routesFacts,
  routesLens,
  securityLens,
  wiringFacts,
} from "@codecivitas/core";
import { generateModel, PRESETS } from "../src/generator.js";
import { validators } from "../../core/test/helpers.js";

const { model: validateModel } = validators();

describe("simulated wiring", () => {
  const model = generateModel({ ...PRESETS.S, seed: 5, wiring: true });

  it("passes the schema and checkModel", () => {
    expect(validateModel(model)).toBe(true);
    expect(checkModel(model).filter((i) => i.level === "error")).toEqual([]);
  });

  it("gives every reader something to show", () => {
    const fx = effectsLens(model)!;
    expect(fx.members.analysed).toBeGreaterThan(0);
    expect(fx.members.pure).toBeGreaterThan(0);
    expect(fx.members.notAnalysed).toBeGreaterThan(0);
    expect(Object.values(fx.byMember).some((e) => e.propagated.length > 0)).toBe(true);
    const life = lifecycleLens(model)!;
    expect(life.typesWith.referencedBy).toBeGreaterThan(0);
    expect(life.notKnown).toBe(0);
    const inj = injectionLens(model)!;
    expect(inj.registrations!.length).toBeGreaterThan(0);
    expect(inj.injectEdges.bound).toBeGreaterThan(0);
    expect(inj.injectEdges.partial).toBeGreaterThan(0);
    const ins = insightsLens(model)!;
    expect(ins.listed.open).toBeGreaterThan(0);
    expect(ins.listed.tolerated).toBeGreaterThan(0);
    const routes = routesLens(model)!;
    expect(routes.routes.length).toBeGreaterThan(0);
    expect(routes.byAccess.unknown).toBeGreaterThan(0);
    expect(modelEvidence(model).routes!.listed).toBe(routes.routes.length);
  });

  it("names the step of every token that arrives through calls", () => {
    const byId = new Map(model.members!.map((m) => [m.id, m]));
    const through = model.members!.filter((m) => m.effectsPropagated);
    expect(through.length).toBeGreaterThan(0);
    for (const m of through) {
      expect(Object.keys(m.effectsVia!)).toEqual(m.effectsPropagated);
      for (const token of m.effectsPropagated!) {
        const step = byId.get(m.effectsVia![token]!)!;
        expect(step.effects).toContain(token);
        expect(effectTrail(model, m.id, token)).toEqual([[m.id, step.id]]);
      }
    }
  });

  it("gives the lens logic something at each boundary", () => {
    const routes = routesFacts(model)!;
    expect(routes.unplaced).toHaveLength(1);
    expect(routes.unplaced[0]!.gates.map((i) => [routes.gates[i]!.text, routes.gates[i]!.access])).toEqual([
      ["GET /api/status", "unknown"],
      ["GET /health", "anonymous"],
    ]);
    expect(securityLens(model)!.unplacedTotals).toEqual({ required: 0, anonymous: 1, unknown: 1 });
    const fx = effectsFacts(model)!;
    expect(fx.ways.length).toBeGreaterThan(0);
    expect(fx.notAnalysedTypes + fx.analysedTypes).toBe(model.types.length);
    const wiring = wiringFacts(model)!;
    expect(wiring.waysCounts.bound + wiring.waysCounts.partial).toBeGreaterThan(0);
    expect(wiring.lifetimes.tests).not.toEqual({});
  });

  it("changes nothing else: the same city as without it", () => {
    const plain = generateModel({ ...PRESETS.S, seed: 5 });
    expect(JSON.stringify(buildCity(model).city)).toBe(JSON.stringify(buildCity(plain).city));
    expect(plain.analyses?.effects).toBeUndefined();
  });
});
