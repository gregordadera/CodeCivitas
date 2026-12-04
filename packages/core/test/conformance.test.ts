import { readdirSync } from "node:fs";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { checkConformance, type Issue, type Model } from "@codecivitas/core";
import { readJson, validators } from "./helpers.js";

const root = fileURLToPath(new URL("../../../", import.meta.url));
const shop = () => readJson<Model>("schema/examples/shop.model.json");
const codes = (issues: Issue[], level?: Issue["level"]) => issues.filter((i) => !level || i.level === level).map((i) => i.code);

/** Every model, scene and tour file of the examples and of the test fixtures of all packages. */
function dataFiles(dir: string): string[] {
  let entries;
  try {
    entries = readdirSync(dir, { withFileTypes: true });
  } catch {
    return [];
  }
  return entries.flatMap((e) => (e.isDirectory() ? dataFiles(join(dir, e.name)) : /\.(model|scene|tour)\.json$/.test(e.name) ? [join(dir, e.name)] : []));
}

describe("every example and test file", () => {
  const { model, scene, tour } = validators();
  const files = [
    ...dataFiles(join(root, "schema", "examples")),
    ...readdirSync(join(root, "packages")).flatMap((p) => dataFiles(join(root, "packages", p, "test", "fixtures"))),
  ];

  it("finds the files", () => {
    expect(files.length).toBeGreaterThanOrEqual(9);
  });

  for (const file of files) {
    const name = relative(root, file).replaceAll("\\", "/");
    it(`${name} passes the schema${file.endsWith(".model.json") ? " and the conformance check" : ""}`, () => {
      const data = readJson<unknown>(name);
      const validate = file.endsWith(".tour.json") ? tour : file.endsWith(".scene.json") ? scene : model;
      expect(validate(data), JSON.stringify(validate.errors?.slice(0, 3))).toBe(true);
      if (file.endsWith(".model.json")) expect(codes(checkConformance(data as Model), "error")).toEqual([]);
    });
  }
});

describe("checkConformance", () => {
  it("passes the shop example without errors or warnings", () => {
    expect(checkConformance(shop())).toEqual([]);
  });

  it("includes everything checkModel finds", () => {
    const m = shop();
    m.types.push({ ...m.types[0]! });
    m.edges.push({ from: "t:Nowhere|X", to: m.types[0]!.id, kind: "use", count: 1 });
    expect(codes(checkConformance(m), "error")).toEqual(expect.arrayContaining(["duplicate-id", "unknown-edge-end"]));
  });

  it("compares the counts of export_model with the file", () => {
    const m = shop();
    const counts = { projects: m.projects.length, types: m.types.length, members: m.members!.length, edges: m.edges.length };
    expect(checkConformance(m, { counts })).toEqual([]);
    const off = checkConformance(m, { counts: { ...counts, types: counts.types + 1, edges: counts.edges - 1 } });
    expect(off.map((i) => [i.code, i.at])).toEqual([
      ["count-mismatch", "/counts/types"],
      ["count-mismatch", "/counts/edges"],
    ]);
    expect(off[0]!.message).toBe(`export_model counted ${counts.types + 1} types, the file has ${counts.types}`);
    // Without members in the file the count is 0.
    const bare = { ...shop(), members: undefined, memberEdges: undefined };
    expect(codes(checkConformance(bare, { counts: { ...counts, members: 0 } }))).toEqual([]);
    expect(codes(checkConformance(bare, { counts }))).toEqual(["count-mismatch"]);
    expect(codes(checkConformance(m, { counts: { projects: 4, types: 10, edges: 10 } as never }))).toEqual(["count-missing"]);
  });

  it("warns about members beyond the count, outside their type's span, or longer than their lines", () => {
    const m = shop();
    const member = m.members![0]!;
    const type = m.types.find((t) => t.id === member.type)!;
    const file = type.files[member.file ?? 0]!;

    const tooMany = structuredClone(m);
    tooMany.types.find((t) => t.id === member.type)!.metrics.members = 0;
    expect(checkConformance(tooMany).map((i) => [i.level, i.code])).toEqual([["warning", "members-over-count"]]);

    const outside = structuredClone(m);
    Object.assign(outside.members![0]!, { start: file.end + 1, end: file.end + 3, loc: 2 });
    expect(codes(checkConformance(outside))).toEqual(["member-outside-span"]);

    const long = structuredClone(m);
    long.members![0]!.loc = long.members![0]!.end - long.members![0]!.start + 2;
    expect(codes(checkConformance(long))).toEqual(["member-loc-over-span"]);
  });

  it("refuses negative or non-finite metrics", () => {
    const m = shop();
    m.types[0]!.metrics.loc = -1;
    m.types[1]!.metrics.complexity = Number.NaN;
    expect(checkConformance(m).filter((i) => i.code === "bad-metric").map((i) => i.at)).toEqual(["/types/0/metrics/loc", "/types/1/metrics/complexity"]);
  });

  it("checks the roots of the usage analysis against the nodes marked as roots", () => {
    const m = readJson<Model>("packages/core/test/fixtures/notes/notes-usage-members.model.json");
    expect(checkConformance(m)).toEqual([]);
    const fewer = structuredClone(m);
    fewer.analyses!.usage!.roots.declared = 0;
    fewer.analyses!.usage!.notJudged = ["p:Nowhere"];
    expect(codes(checkConformance(fewer))).toEqual(["usage-roots-count", "unknown-not-judged-project"]);
  });
});
