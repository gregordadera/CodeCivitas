/**
 * Cases of the comparison of two models that no other test pins down: relations merged per kind, a project that became
 * a test project, a cycle that grew against one that is new, two candidates closer than the margin, and an ID that
 * now names a stranger while its members went elsewhere.
 */
import { describe, expect, it } from "vitest";
import { compareModels, namespaceId, projectId, type Member, type Model } from "../src/index.js";
import { makeModel, tid, type EdgeSpec, type TypeSpec } from "./model-builder.js";

/** Members with the recommended IDs: per "Project|Ns.Name" its signatures. */
function withMembers(model: Model, spec: Record<string, string[]>): Model {
  model.members = [];
  for (const [ref, sigs] of Object.entries(spec)) {
    const [project, key] = ref.split("|") as [string, string];
    for (const sig of sigs) {
      const m: Member = { id: `m:${project}|${key}.${sig}`, type: tid(ref), name: sig.replace(/\(.*$/, ""), kind: "method", access: "public", file: 0, start: 1, end: 1, loc: 1 };
      model.members.push(m);
    }
  }
  return model;
}

describe("compareModels: cases", () => {
  it("sums the places of edges of one kind between the same two types", () => {
    const types: TypeSpec[] = [
      { project: "Lib", ns: "Lib", name: "A" },
      { project: "Lib", ns: "Lib", name: "B" },
    ];
    const before = makeModel([{ name: "Lib" }], types);
    const after = makeModel([{ name: "Lib" }], types, [
      ["Lib|Lib.A", "Lib|Lib.B", "call", 2],
      ["Lib|Lib.A", "Lib|Lib.B", "call", 3],
      ["Lib|Lib.A", "Lib|Lib.B", "use", 1],
    ]);
    expect(compareModels(before, after).relations.types.added).toEqual([
      { from: tid("Lib|Lib.A"), to: tid("Lib|Lib.B"), kind: "call", count: 5 },
      { from: tid("Lib|Lib.A"), to: tid("Lib|Lib.B"), kind: "use", count: 1 },
    ]);
  });

  it("notices a project that became a test project", () => {
    const types: TypeSpec[] = [{ project: "Lib", ns: "Lib", name: "A" }];
    const c = compareModels(makeModel([{ name: "Lib" }], types), makeModel([{ name: "Lib", isTest: true }], types));
    expect(c.projects.matched.map((p) => [p.after, p.changes])).toEqual([[projectId("Lib"), { isTest: { before: false, after: true } }]]);
  });

  it("tells a cycle between districts that grew from one that is new", () => {
    const types: TypeSpec[] = [
      { project: "Lib", ns: "Lib.N1", name: "A" },
      { project: "Lib", ns: "Lib.N2", name: "B" },
      { project: "Lib", ns: "Lib.N3", name: "C" },
      { project: "Lib", ns: "Lib.N4", name: "D" },
      { project: "Lib", ns: "Lib.N5", name: "E" },
    ];
    const old: EdgeSpec[] = [
      ["Lib|Lib.N1.A", "Lib|Lib.N2.B"],
      ["Lib|Lib.N2.B", "Lib|Lib.N1.A"],
    ];
    const added: EdgeSpec[] = [
      ["Lib|Lib.N2.B", "Lib|Lib.N3.C"],
      ["Lib|Lib.N3.C", "Lib|Lib.N1.A"],
      ["Lib|Lib.N4.D", "Lib|Lib.N5.E"],
      ["Lib|Lib.N5.E", "Lib|Lib.N4.D"],
    ];
    const c = compareModels(makeModel([{ name: "Lib" }], types, old), makeModel([{ name: "Lib" }], types, [...old, ...added]));
    const d = (ns: string) => namespaceId(projectId("Lib"), ns);
    expect(c.cycles.districts.map((x) => [x.members, x.state, x.added.length])).toEqual([
      [[d("Lib.N1"), d("Lib.N2"), d("Lib.N3")], "changed", 2],
      [[d("Lib.N4"), d("Lib.N5")], "new", 2],
    ]);
  });

  it("leaves a type ambiguous whose two candidates are closer than the margin", () => {
    const sigs = ["Map(int)", "Map(string)", "Reset()", "Load()"];
    const before = withMembers(makeModel([{ name: "Lib" }], [{ project: "Lib", ns: "Lib.Old", name: "Mapper", loc: 40 }]), { "Lib|Lib.Old.Mapper": sigs });
    // Both are the same but for size: 0.5 × size ratio gives 0.5 against 0.125, closer than the margin of 1.
    const after = withMembers(
      makeModel(
        [{ name: "Lib" }],
        [
          { project: "Lib", ns: "Lib.First", name: "Mapper", loc: 40 },
          { project: "Lib", ns: "Lib.Second", name: "Mapper", loc: 10 },
        ],
      ),
      { "Lib|Lib.First.Mapper": sigs, "Lib|Lib.Second.Mapper": sigs },
    );
    const c = compareModels(before, after);
    expect(c.types.matched).toEqual([]);
    expect(c.types.ambiguous.map((a) => [a.before.id, a.candidates.map((x) => x.id)])).toEqual([[tid("Lib|Lib.Old.Mapper"), [tid("Lib|Lib.First.Mapper"), tid("Lib|Lib.Second.Mapper")]]]);
  });

  it("gives an ID that now names a type with few of its members to the type that has them", () => {
    const old = ["A()", "B()", "C()", "D()", "E()"];
    const before = withMembers(makeModel([{ name: "Lib" }], [{ project: "Lib", ns: "Lib", name: "X" }]), { "Lib|Lib.X": old });
    // X keeps one of its five members and gets four new ones: 1 of 9 the same, below 30 %. Y has all five.
    const after = withMembers(
      makeModel(
        [{ name: "Lib" }],
        [
          { project: "Lib", ns: "Lib", name: "X" },
          { project: "Lib", ns: "Lib", name: "Y" },
        ],
      ),
      { "Lib|Lib.X": ["A()", "F()", "G()", "H()", "I()"], "Lib|Lib.Y": old },
    );
    const c = compareModels(before, after);
    expect(c.types.matched.map((p) => [p.before, p.after, p.match.by])).toEqual([[tid("Lib|Lib.X"), tid("Lib|Lib.Y"), "evidence"]]);
    expect(c.types.added.map((t) => [t.id, t.reusesId])).toEqual([[tid("Lib|Lib.X"), true]]);
  });
});
