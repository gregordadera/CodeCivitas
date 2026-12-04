/**
 * A small type renamed: a class of one member renamed together with its
 * file was "1 new, 1 removed", because it has too few members (three at least) and relations (two at least) for the
 * signals beyond names and place. Now all its members the same and had by no other type, with the same related types
 * or the file renamed alongside, are such a signal; with both it is `high`. The counterexamples must stay apart.
 */
import { describe, expect, it } from "vitest";
import { compareModels, comparisonSummary, cityChanges, type Member, type Model } from "@codecivitas/core";
import { makeModel, tid, type EdgeSpec, type TypeSpec } from "./model-builder.js";

const P = "Lab.Core";
const SVC = "Lab.Core.Services";
const MODELS = "Lab.Core.Models";
const RGB = `${MODELS}.RgbColor`;

/** The model with members: per "Project|Ns.Name" its signatures (recommended member IDs). */
function withMembers(model: Model, spec: Record<string, string[]>): Model {
  const out = structuredClone(model);
  out.members = [];
  for (const [ref, sigs] of Object.entries(spec)) {
    const [project, key] = ref.split("|") as [string, string];
    for (const sig of sigs) {
      const m: Member = { id: `m:${project}|${key}.${sig}`, type: tid(ref), name: sig.replace(/\(.*$/, ""), kind: sig.includes("(") ? "method" : "property", access: "public", file: 0, start: 1, end: 1, loc: 1 };
      out.members.push(m);
    }
  }
  return out;
}

const ref = (ns: string, name: string) => `${P}|${ns}.${name}`;

/** A small solution: a colour type, a calculator, a runner with a common member, and `extra` small types. */
function lab(extra: { ns?: string; name: string; sigs: string[]; uses?: string[]; file?: string }[], more: Record<string, string[]> = {}): Model {
  const types: TypeSpec[] = [
    { project: P, ns: MODELS, name: "RgbColor", loc: 20, members: 3 },
    { project: P, ns: MODELS, name: "Palette", loc: 30, members: 2 },
    { project: P, ns: SVC, name: "ColorBlendCalculator", loc: 80, members: 3 },
    { project: P, ns: SVC, name: "Runner", loc: 10, members: 1 },
  ];
  const edges: EdgeSpec[] = [
    [ref(SVC, "ColorBlendCalculator"), `${P}|${RGB}`, "use", 3],
    [`${P}|${MODELS}.Palette`, `${P}|${RGB}`, "use", 1],
  ];
  const members: Record<string, string[]> = {
    [`${P}|${RGB}`]: ["R", "G", "B"],
    [`${P}|${MODELS}.Palette`]: ["Name", "Colors"],
    [ref(SVC, "ColorBlendCalculator")]: [`Blend(${RGB},${RGB})`, `Average(${RGB})`, "Clear()"],
    [ref(SVC, "Runner")]: ["Execute()"],
    ...more,
  };
  for (const t of extra) {
    const ns = t.ns ?? SVC;
    types.push({ project: P, ns, name: t.name, loc: 4, members: t.sigs.length });
    for (const u of t.uses ?? []) edges.push([ref(ns, t.name), `${P}|${u}`, "use", 1]);
    members[ref(ns, t.name)] = t.sigs;
  }
  const model = withMembers(makeModel([{ name: P }], types, edges), members);
  // Files where a test asks for them (a class renamed while its file keeps the old name, a file in another folder).
  for (const t of extra) {
    if (!t.file) continue;
    const row = model.types.find((x) => x.id === tid(ref(t.ns ?? SVC, t.name)))!;
    row.files = [{ path: t.file, start: 1, end: 5 }];
  }
  return model;
}

const pairOf = (c: ReturnType<typeof compareModels>, name: string) => c.types.matched.find((p) => p.before === tid(ref(SVC, name)));

describe("a small type renamed", () => {
  it("pairs a class of one member renamed with its file, surely, as ColorTemperature became WarmthCheck", () => {
    const before = lab([{ name: "ColorTemperature", sigs: [`IsWarm(${RGB})`], uses: [RGB] }]);
    const after = lab([{ name: "WarmthCheck", sigs: [`IsWarm(${RGB})`], uses: [RGB] }]);
    const c = compareModels(before, after);
    const p = pairOf(c, "ColorTemperature")!;
    expect(p).toBeDefined();
    expect(p.after).toBe(tid(ref(SVC, "WarmthCheck")));
    expect(p.renamed).toBe(true);
    expect(p.match).toMatchObject({ by: "evidence", confidence: "high" });
    expect(p.match.evidence).toEqual(expect.arrayContaining(["folder", "members", "relations", "namespace", "project"]));
    expect(c.types.added).toEqual([]);
    expect(c.types.removed).toEqual([]);
    const city = cityChanges(c, before, after, { since: "2026-11-27T12:00:00Z" });
    expect(comparisonSummary(c, { city: city.counts })[0]).toBe("1 type renamed.");
  });

  it("pairs one renamed in its own file under the old name too (the file signal there), and with two members", () => {
    const before = lab([{ name: "ColorTemperature", sigs: [`IsWarm(${RGB})`, `IsCold(${RGB})`], uses: [RGB] }]);
    const after = lab([{ name: "WarmthCheck", sigs: [`IsWarm(${RGB})`, `IsCold(${RGB})`], uses: [RGB], file: `${P}/ColorTemperature.cs` }]);
    const p = pairOf(compareModels(before, after), "ColorTemperature")!;
    expect(p.after).toBe(tid(ref(SVC, "WarmthCheck")));
    expect(p.match.confidence).toBe("high");
  });

  it("pairs weakly with only one of the two: moved to another folder with the same relations, or no relation but a file renamed alongside", () => {
    const moved = compareModels(lab([{ name: "ColorTemperature", sigs: [`IsWarm(${RGB})`], uses: [RGB] }]), lab([{ name: "WarmthCheck", sigs: [`IsWarm(${RGB})`], uses: [RGB], file: `${P}/Checks/WarmthCheck.cs` }]));
    expect(pairOf(moved, "ColorTemperature")).toMatchObject({ after: tid(ref(SVC, "WarmthCheck")), match: { confidence: "low" } });
    const alone = compareModels(lab([{ name: "ColorTemperature", sigs: ["IsWarm(int)"] }]), lab([{ name: "WarmthCheck", sigs: ["IsWarm(int)"] }]));
    expect(pairOf(alone, "ColorTemperature")).toMatchObject({ after: tid(ref(SVC, "WarmthCheck")), match: { confidence: "low" } });
  });

  it("keeps two different small classes apart: one removed, one new, other members", () => {
    const c = compareModels(lab([{ name: "WarmthProbe", sigs: [`IsWarm(${RGB})`], uses: [RGB] }]), lab([{ name: "ShadeMixer", sigs: [`Mix(${RGB})`], uses: [RGB] }]));
    expect(pairOf(c, "WarmthProbe")).toBeUndefined();
    expect(c.types.removed.map((t) => t.name)).toEqual(["WarmthProbe"]);
    expect(c.types.added.map((t) => t.name)).toEqual(["ShadeMixer"]);
  });

  it("never pairs by a common member: Execute() is had by another type, Name by another type", () => {
    const run = compareModels(lab([{ name: "ImportJob", sigs: ["Execute()"], uses: [RGB] }]), lab([{ name: "ExportJob", sigs: ["Execute()"], uses: [RGB] }]));
    expect(pairOf(run, "ImportJob")).toBeUndefined();
    const named = compareModels(lab([{ name: "CustomerDto", sigs: ["Name"], uses: [RGB] }]), lab([{ name: "ProductDto", sigs: ["Name"], uses: [RGB] }]));
    expect(pairOf(named, "CustomerDto")).toBeUndefined();
  });

  it("never pairs by a property alone: a file renamed alongside without relations is not enough for a name", () => {
    const c = compareModels(lab([{ name: "CustomerDto", sigs: ["Title"] }]), lab([{ name: "ProductDto", sigs: ["Title"] }]));
    expect(pairOf(c, "CustomerDto")).toBeUndefined();
    expect(c.types.added.map((t) => t.name)).toEqual(["ProductDto"]);
  });

  it("never pairs where the members are not the same: one added, or one of two kept", () => {
    const grown = compareModels(lab([{ name: "ColorTemperature", sigs: [`IsWarm(${RGB})`], uses: [RGB] }]), lab([{ name: "WarmthCheck", sigs: [`IsWarm(${RGB})`, `IsCold(${RGB})`], uses: [RGB] }]));
    expect(pairOf(grown, "ColorTemperature")).toBeUndefined();
    const half = compareModels(lab([{ name: "ColorTemperature", sigs: [`IsWarm(${RGB})`, `IsCold(${RGB})`], uses: [RGB] }]), lab([{ name: "WarmthCheck", sigs: [`IsWarm(${RGB})`, `IsHot(${RGB})`], uses: [RGB] }]));
    expect(pairOf(half, "ColorTemperature")).toBeUndefined();
  });

  it("never pairs where two old types have the member: removed twice, new once", () => {
    const c = compareModels(
      lab([
        { name: "ColorTemperature", sigs: [`IsWarm(${RGB})`], uses: [RGB] },
        { name: "HeatGauge", sigs: [`IsWarm(${RGB})`], uses: [RGB] },
      ]),
      lab([{ name: "WarmthCheck", sigs: [`IsWarm(${RGB})`], uses: [RGB] }]),
    );
    expect(c.types.matched.filter((p) => p.after === tid(ref(SVC, "WarmthCheck")))).toEqual([]);
    expect(c.types.removed.map((t) => t.name).sort()).toEqual(["ColorTemperature", "HeatGauge"]);
  });

  it("never pairs a small type with another kind group, nor without members in the models", () => {
    const before = lab([{ name: "ColorTemperature", sigs: [`IsWarm(${RGB})`], uses: [RGB] }]);
    const after = lab([{ name: "WarmthCheck", sigs: [`IsWarm(${RGB})`], uses: [RGB] }]);
    after.types.find((t) => t.name === "WarmthCheck")!.kind = "interface";
    expect(pairOf(compareModels(before, after), "ColorTemperature")).toBeUndefined();
    const bare = (m: Model) => {
      const out = structuredClone(m);
      delete out.members;
      return out;
    };
    expect(pairOf(compareModels(bare(before), bare(lab([{ name: "WarmthCheck", sigs: [`IsWarm(${RGB})`], uses: [RGB] }]))), "ColorTemperature")).toBeUndefined();
  });
});

describe("the first sentence of the changes, counted as the lens counts", () => {
  const counts = { added: 0, renamed: 0, moved: 0, changed: 0, relations: 0, removed: 0, ambiguous: 0, weak: 0 };
  const sentence = (k: Partial<typeof counts>) => comparisonSummary(compareModels(lab([]), lab([])), { city: { ...counts, ...k } })[0];

  it("says a change of one kind with its noun, and several kinds with their number", () => {
    expect(sentence({ changed: 1 })).toBe("1 type changed.");
    expect(sentence({ changed: 2 })).toBe("2 types changed.");
    expect(sentence({ added: 1 })).toBe("1 new type.");
    expect(sentence({ added: 3 })).toBe("3 new types.");
    expect(sentence({ renamed: 1 })).toBe("1 type renamed.");
    expect(sentence({ moved: 2 })).toBe("2 types moved.");
    expect(sentence({ removed: 1 })).toBe("1 type removed.");
    expect(sentence({ ambiguous: 1 })).toBe("1 type without a sure successor.");
    expect(sentence({ added: 1, renamed: 1, changed: 2 })).toBe("4 changes: 1 new, 1 renamed, 2 changed.");
    expect(sentence({ changed: 1, relations: 2 })).toBe("1 type changed; besides, 2 types with other relations only.");
    expect(sentence({ relations: 1 })).toBe("1 type with other relations only.");
    expect(sentence({ changed: 1234 })).toBe("1,234 types changed.");
  });
});
