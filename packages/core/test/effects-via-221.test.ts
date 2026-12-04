// The provider's steps of an effect (`effectsVia`, AICB 0.5.530.221): `effectTrail` follows them
// where they are there and searches the calls where they are not. A chain that ends at a type is said to end there.
import { describe, expect, it } from "vitest";
import {
  effectStepOf,
  EFFECT_UNIT_WORDS,
  effectTrail,
  effectTrailUnit,
  EXPORT_INCLUDE,
  EXPORT_PARTS,
  type Edge,
  type Member,
  type Model,
  type TypeNode,
} from "../src/index.js";
import { readJson, validators } from "./helpers.js";

type M = Partial<Member> & { id: string; type: string };

function model(members: M[], memberEdges: Partial<Edge>[] = [], types: string[] = ["A", "B", "C", "Config"], analyses: Record<string, unknown> = { effects: { version: 1 } }): Model {
  return {
    schema: "codecivitas.model/0.1",
    source: { provider: "test", providerVersion: "0", solution: "Shop.sln", analyzedAt: "2026-11-28T00:00:00Z" },
    projects: [{ id: "p:Shop", name: "Shop", path: "Shop/Shop.csproj", folder: null, isTest: false, analyzed: true }],
    types: types.map((id) => ({ id, project: "p:Shop", ns: "Shop", name: id, qualifiedName: id, kind: "class", access: "public", outer: null, generated: false, files: [], metrics: { loc: 1 } }) as unknown as TypeNode),
    members: members.map((m) => ({ name: m.id, kind: "method", access: "public", file: null, start: 1, end: 2, loc: 1, ...m }) as Member),
    edges: [],
    memberEdges: memberEdges.map((e) => ({ count: 1, kind: "call", ...e }) as Edge),
    analyses,
  } as unknown as Model;
}

const through = (id: string, type: string, via?: string): M => ({ id, type, effects: ["database"], effectsPropagated: ["database"], ...(via ? { effectsVia: { database: via } } : {}) });
const causes = (id: string, type: string): M => ({ id, type, effects: ["database"] });

describe("effectStepOf", () => {
  it("reads a step only for a token the field names, and nothing foreign", () => {
    expect(effectStepOf({ effectsVia: { database: "m:x" } }, "database")).toBe("m:x");
    expect(effectStepOf({ effectsVia: { database: "m:x" } }, "logging")).toBeNull();
    // A token is a word: one that names something every object has is not a step.
    expect(effectStepOf({ effectsVia: {} }, "constructor")).toBeNull();
    for (const effectsVia of [undefined, null, [], "m:x", { database: 3 }, { database: "" }]) expect(effectStepOf({ effectsVia }, "database")).toBeNull();
  });
});

describe("effectTrail with the provider's steps", () => {
  it("follows the steps, not the search: the provider's cause, though another one is nearer by the calls", () => {
    // By the calls alone the nearest cause of A is Near; the provider says the token arrives through Mid.
    const m = model(
      [through("Run", "A", "Mid"), through("Mid", "B", "Far"), causes("Far", "C"), causes("Near", "C")],
      [{ from: "Run", to: "Near" }, { from: "Run", to: "Mid" }, { from: "Mid", to: "Far" }],
    );
    expect(effectTrail(m, "Run", "database")).toEqual([["Run", "Mid", "Far"]]);
    expect(effectTrailUnit(m, ["Run", "Mid", "Far"])).toBeNull();
    expect(effectTrail(m, "Run", "database", 0)).toEqual([]);
  });

  it("holds without the relations between members", () => {
    const m = model([through("Run", "A", "Save"), causes("Save", "B")]);
    delete (m as { memberEdges?: unknown }).memberEdges;
    expect(effectTrail(m, "Run", "database")).toEqual([["Run", "Save"]]);
  });

  it("puts the interface member the caller calls before the implementation the step names", () => {
    const members: M[] = [through("Run", "A", "Repo.Save"), { id: "IRepo.Save", type: "B" }, { ...causes("Repo.Save", "C"), implements: ["IRepo.Save"] }];
    expect(effectTrail(model(members, [{ from: "Run", to: "IRepo.Save" }]), "Run", "database")).toEqual([["Run", "IRepo.Save", "Repo.Save"]]);
    // It calls the implementation itself: nothing to put between.
    expect(effectTrail(model(members, [{ from: "Run", to: "IRepo.Save" }, { from: "Run", to: "Repo.Save" }]), "Run", "database")).toEqual([["Run", "Repo.Save"]]);
    // An override of an override: the caller calls the first base.
    const chain: M[] = [through("Run", "A", "Sub.Go"), { id: "Base.Go", type: "A" }, { id: "Mid.Go", type: "B", overrides: "Base.Go" }, { ...causes("Sub.Go", "C"), overrides: "Mid.Go" }];
    expect(effectTrail(model(chain, [{ from: "Run", to: "Base.Go" }]), "Run", "database")).toEqual([["Run", "Base.Go", "Sub.Go"]]);
  });

  it("ends at a type where a unit without a member node brings the token, and says so", () => {
    const m = model([through("Run", "A", "Read"), through("Read", "B", "Config")]);
    const chains = effectTrail(m, "Run", "database");
    expect(chains).toEqual([["Run", "Read", "Config"]]);
    expect(effectTrailUnit(m, chains[0]!)).toBe("Config");
    expect(EFFECT_UNIT_WORDS).toBe("through a unit of the type (static initialization or constructor)");
    // A chain over type relations ends at a type too, and that is not such a unit.
    expect(effectTrailUnit(m, ["A", "B"])).toBeNull();
    expect(effectTrailUnit(m, ["Run"])).toBeNull();
  });

  it("searches the calls where there is no step, or the steps lead nowhere", () => {
    const edges = [{ from: "Run", to: "Mid" }, { from: "Mid", to: "Save" }];
    const searched = [["Run", "Mid", "Save"]];
    // An older model: no steps at all.
    expect(effectTrail(model([through("Run", "A"), through("Mid", "B"), causes("Save", "C")], edges), "Run", "database")).toEqual(searched);
    // A step to a node the model does not have, one to a member without the token, a step missing on the way, a cycle.
    const broken: M[][] = [
      [through("Run", "A", "Gone"), through("Mid", "B", "Save"), causes("Save", "C")],
      [through("Run", "A", "Pure"), through("Mid", "B", "Save"), causes("Save", "C"), { id: "Pure", type: "C", effects: [] }],
      [through("Run", "A", "Mid"), through("Mid", "B"), causes("Save", "C")],
      [through("Run", "A", "Mid"), through("Mid", "B", "Run"), causes("Save", "C")],
    ];
    for (const members of broken) expect(effectTrail(model(members, edges), "Run", "database")).toEqual(searched);
  });

  it("answers nothing for a token that is the member's own, and without the analysis of effects", () => {
    const members: M[] = [{ ...causes("Run", "A"), effectsVia: { database: "Save" } }, causes("Save", "B")];
    expect(effectTrail(model(members), "Run", "database")).toEqual([]);
    expect(effectTrail(model([through("Run", "A", "Save"), causes("Save", "B")], [], ["A", "B"], {}), "Run", "database")).toEqual([]);
  });
});

describe("the part effectsVia", () => {
  it("is asked for by default", () => {
    expect(EXPORT_PARTS).toContain("effectsVia");
    expect(EXPORT_INCLUDE).toContain("effectsVia");
  });

  it("is accepted by the schema per token, never null, and followed in the example model", () => {
    const { model: validate } = validators();
    // The example has no relations between members: only the provider's steps can name a way between them.
    const example = readJson<Model>("schema/examples/wiring.model.json");
    expect(validate(example)).toBe(true);
    const m = structuredClone(example);
    for (const x of m.members!) delete x.effectsVia;
    const member = (end: string) => m.members!.find((x) => x.id.endsWith(end))!;
    const pay = member("Invoice.Pay(decimal)");
    const record = member("Ledger.Record(Shop.Web.Billing.Invoice)");
    expect(effectTrail(m, pay.id, "database")).toEqual([]);
    expect(effectTrail(example, member("OrdersController.Get(int)").id, "database")).toEqual([[member("OrdersController.Get(int)").id, pay.id, record.id]]);
    const stepped = structuredClone(m);
    const again = stepped.members!.find((x) => x.id === pay.id)!;
    again.effectsVia = { database: record.id };
    expect(validate(stepped)).toBe(true);
    expect(effectTrail(stepped, pay.id, "database")).toEqual([[pay.id, record.id]]);
    for (const effectsVia of [{ database: null }, { database: "" }, { "Not A Token": record.id }]) {
      (again as { effectsVia?: unknown }).effectsVia = effectsVia;
      expect(validate(stepped)).toBe(false);
    }
  });
});
