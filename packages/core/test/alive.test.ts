import { describe, expect, it } from "vitest";
import { readUsage, whyAlive, type Model, type TypeNode } from "../src/index.js";
import { readJson } from "./helpers.js";

const full = () => readJson<Model>("packages/core/test/fixtures/notes/notes-usage-members.model.json");
const names = (model: Model, id: string) => model.types.find((t) => t.id === id)!.name;

describe("why is it alive", () => {
  const model = full();
  const why = whyAlive(model, readUsage(model));
  const id = (name: string) => model.types.find((t) => t.name === name)!.id;
  const way = (name: string) => why(id(name))?.steps.map((s) => names(model, s.id));

  it("gives the shortest way from the nearest root along the type relations", () => {
    expect(way("OrderService")).toEqual(["Program", "OrderService"]);
    expect(way("PriceTable")).toEqual(["Program", "OrderService", "PriceTable"]);
    expect(why(id("PriceTable"))!.root).toBe("entryPoint");
    // A root is its own answer.
    expect(why(id("Program"))).toEqual({ root: "entryPoint", steps: [{ id: id("Program") }] });
    expect(why(id("Reflected"))!.root).toBe("declared");
  });

  it("starts at the tests for what only tests reach", () => {
    expect(why(id("OnlyTests"))).toEqual({ root: "test", steps: [{ id: id("OnlyTestsCheck") }, { id: id("OnlyTests") }] });
  });

  it("has no answer for candidates, for code that was not judged and for unknown types", () => {
    for (const name of ["Forgotten", "IslandA", "PluginLoader", "PluginHelper"]) expect(why(id(name))).toBeNull();
    expect(why(id("OnlyTestsCheck"))).toBeNull();
    expect(why("t:nothing")).toBeNull();
    // What a declared root refers to lives through it.
    expect(why(id("UsedImplicitlyAttribute"))).toEqual({ root: "declared", steps: [{ id: id("Reflected") }, { id: id("UsedImplicitlyAttribute") }] });
  });

  it("has no answer at all without an analysis of use", () => {
    const plain = readJson<Model>("packages/core/test/fixtures/notes/plain.model.json");
    const none = whyAlive(plain, readUsage(plain));
    for (const t of plain.types) expect(none(t.id)).toBeNull();
  });

  it("goes from an interface to what implements it, when nothing refers to the implementation itself", () => {
    const m = full();
    const base = m.types.find((t) => t.name === "PriceTable")!;
    const add = (name: string, kind: TypeNode["kind"]): TypeNode => {
      const t: TypeNode = { ...base, id: `t:Lib|Notes.Lib.${name}`, name, qualifiedName: `Notes.Lib.${name}`, kind };
      delete t.usage;
      delete t.notes;
      m.types.push(t);
      return t;
    };
    const store = add("IStore", "interface");
    const sql = add("SqlStore", "class");
    const lonely = add("Lonely", "class");
    const service = m.types.find((t) => t.name === "OrderService")!;
    m.edges.push({ from: service.id, to: store.id, kind: "use", count: 1 }, { from: sql.id, to: store.id, kind: "inherit", count: 1 });
    const answer = whyAlive(m, readUsage(m));
    expect(answer(sql.id)).toEqual({
      root: "entryPoint",
      steps: [{ id: m.types.find((t) => t.name === "Program")!.id }, { id: service.id }, { id: store.id }, { id: sql.id, inherits: true }],
    });
    // Used by the verdict, but the type relations show no way: null instead of a guess.
    expect(answer(lonely.id)).toBeNull();
  });

  it("takes a used type with a root member as a root", () => {
    const m = full();
    const service = m.types.find((t) => t.name === "OrderService")!;
    m.edges = m.edges.filter((e) => e.to !== service.id);
    m.members!.find((x) => x.name === "Total")!.usage = { state: "root", root: "publicApi" };
    const answer = whyAlive(m, readUsage(m));
    expect(answer(service.id)).toEqual({ root: "publicApi", steps: [{ id: service.id }] });
    expect(answer(m.types.find((t) => t.name === "PriceTable")!.id)!.steps).toHaveLength(2);
  });
});
