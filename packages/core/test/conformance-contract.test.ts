/**
 * What a provider owes beyond a loadable file (`checkConformance`): the answer of `export_model` against the file,
 * the compact member relations row by row, references of the optional analyses, lists against their totals, facts that
 * contradict each other. Each check is shown by one fault put into a valid model; a valid model, also one that leaves
 * parts out, stays without an issue.
 */

import { describe, expect, it } from "vitest";
import {
  checkConformance,
  checkModel,
  COMPACT_FIRST_ROWS,
  inspectMemberEdgesCompact,
  ISSUES_PER_CODE,
  parseExportResult,
  withMemberEdges,
  type Issue,
  type Member,
  type Model,
} from "../src/index.js";
import { generateModel } from "../../sample/src/index.js";
import { readJson } from "./helpers.js";

const shop = () => readJson<Model>("schema/examples/shop.model.json");
const codes = (issues: Issue[], level?: Issue["level"]) => issues.filter((i) => !level || i.level === level).map((i) => i.code);
const countsOf = (m: Model) => ({ projects: m.projects.length, types: m.types.length, members: m.members?.length ?? 0, edges: m.edges.length });

/** The example with its relations between members in the compact form. */
function compactShop(): Model {
  const m = shop();
  const index = new Map(m.members!.map((x, i) => [x.id, i]));
  const kinds = [...new Set(m.memberEdges!.map((e) => e.kind))].sort();
  const rows = m.memberEdges!.map((e) => [index.get(e.from)!, index.get(e.to)!, kinds.indexOf(e.kind), e.count, ...(e.generatedCount ? [e.generatedCount] : [])]);
  const { memberEdges: _memberEdges, ...rest } = m;
  return { ...rest, memberEdgesCompact: { kinds, rows } };
}

describe("the answer of export_model against the file", () => {
  const answer = (m: Model, more: Record<string, unknown> = {}) => parseExportResult(JSON.stringify({ outputPath: "/tmp/shop.model.json", schema: "codecivitas.model/0.1", revision: m.source.revision, counts: countsOf(m), warnings: [], ...more }));

  it("passes a full export whose counts match", () => {
    const m = shop();
    expect(checkConformance(m, { result: answer(m) })).toEqual([]);
  });

  it("passes an unchanged export that names its counts", () => {
    const m = shop();
    expect(checkConformance(m, { result: answer(m, { unchanged: true }) })).toEqual([]);
  });

  it("does not compare an unchanged export without counts: its zeros are not the model's", () => {
    const m = shop();
    const result = parseExportResult(JSON.stringify({ outputPath: "/tmp/shop.model.json", schema: "codecivitas.model/0.1", revision: m.source.revision, unchanged: true }));
    expect(result.countsUnknown).toBe(true);
    expect(result.counts).toEqual({ projects: 0, types: 0, members: 0, edges: 0 });
    expect(checkConformance(m, { result }).map((i) => [i.level, i.code])).toEqual([["info", "counts-not-compared"]]);
    // The same answer said before the solution was loaded.
    const before = parseExportResult(JSON.stringify({ outputPath: "/tmp/shop.model.json", schema: "codecivitas.model/0.1", unchanged: true, loaded: false }));
    expect(codes(checkConformance(m, { result: before }), "error")).toEqual([]);
    expect(codes(checkConformance(m, { result: before }), "warning")).toEqual([]);
    // Handing its counts on alone is the mistake the option `result` prevents.
    expect(codes(checkConformance(m, { counts: result.counts }), "error")).toEqual(["count-mismatch", "count-mismatch", "count-mismatch", "count-mismatch"]);
  });

  it("reports counts that really differ", () => {
    const m = shop();
    const off = answer(m, { counts: { ...countsOf(m), types: m.types.length + 2 } });
    expect(checkConformance(m, { result: off }).map((i) => [i.level, i.code, i.at])).toEqual([["error", "count-mismatch", "/counts/types"]]);
    // Also when the answer says unchanged: it named counts, so they hold.
    expect(codes(checkConformance(m, { result: answer(m, { unchanged: true, counts: { ...countsOf(m), edges: 0 } }) }))).toEqual(["count-mismatch"]);
  });

  it("compares revision and parts of the answer with the file", () => {
    const m = shop();
    m.source.parts = ["members", "memberEdges"];
    expect(checkConformance(m, { result: answer(m, { parts: ["memberEdges", "members"] }) })).toEqual([]);
    const other = checkConformance(m, { result: answer(m, { revision: "another", parts: ["members"] }) });
    expect(other.map((i) => [i.level, i.code])).toEqual([["warning", "result-revision-mismatch"], ["warning", "result-parts-mismatch"]]);
  });

  it("refuses an answer that is none", () => {
    expect(() => parseExportResult("not json")).toThrow(/did not return JSON/);
    expect(() => parseExportResult(JSON.stringify({ outputPath: "/tmp/x.json", schema: "codecivitas.model/0.1" }))).toThrow(/lacks outputPath, schema or counts/);
    expect(() => parseExportResult(JSON.stringify({ schema: "codecivitas.model/0.1", unchanged: true }))).toThrow(/lacks outputPath/);
    expect(() => parseExportResult(JSON.stringify({ outputPath: "/tmp/x.json", schema: "codecivitas.model/0.1", counts: null, loaded: false }))).toThrow(/lacks/);
  });
});

describe("the compact member relations, row by row", () => {
  const members = ["m:A|a()", "m:A|b()", "m:B|c", "m:B|d()"].map((id) => ({ id }) as Member);

  it("takes what the reader takes and says why it leaves a row out", () => {
    const rows = [
      [0, 1, 0, 1],
      [0, 4, 0, 1], // member
      [-1, 1, 0, 1], // number
      [0, 1, 9, 1], // kind
      [0, 1, 0, 0], // count
      [0, 1, 0, 1.5], // number
      [0, 1, 0], // shape
      [0, 1, 0, 1, 1, 1], // shape
      [0, 1, 0, 1, -1], // generatedCount
      ["0", 1, 0, 1], // number
      null, // shape
      [1, 0, 0, 2, 0],
      [2, 3, 1, 1], // kind: the second kind is no text
    ];
    const seen = inspectMemberEdgesCompact({ kinds: ["call", 7], rows }, members);
    expect([seen.rows, seen.valid]).toEqual([13, 2]);
    expect(Object.fromEntries(Object.entries(seen.faults).map(([k, v]) => [k, v.first]))).toEqual({ member: [1], number: [2, 5, 9], kind: [3, 12], count: [4], shape: [6, 7, 10], generatedCount: [8] });
    expect(seen.badKinds).toEqual([1]);
    // The reader leaves out exactly those rows.
    const read = withMemberEdges({ schema: "codecivitas.model/0.1", members, memberEdgesCompact: { kinds: ["call", 7], rows } } as unknown as Model);
    expect(read.memberEdges).toHaveLength(seen.valid);
  });

  it("finds relations that stand there twice, a generatedCount above its count, and kinds named twice or out of order", () => {
    const seen = inspectMemberEdgesCompact(
      { kinds: ["use", "call", "use"], rows: [[0, 1, 0, 1], [0, 1, 1, 1], [2, 3, 0, 1], [0, 1, 0, 4], [0, 1, 0, 2, 3], [2, 3, 0, 1, 1]] },
      members,
    );
    expect(seen.valid).toBe(6);
    expect(seen.duplicates).toEqual({ count: 3, first: [3, 4, 5] });
    expect(seen.generatedOverCount).toEqual({ count: 1, first: [4] });
    expect(seen.duplicateKinds).toEqual(["use"]);
    expect(seen.unsortedKinds).toBe(true);
  });

  it("names only the first rows of many", () => {
    const rows = Array.from({ length: 50 }, () => [0, 1, 0, 0]);
    const seen = inspectMemberEdgesCompact({ kinds: ["call"], rows }, members);
    expect(seen.faults.count).toEqual({ count: 50, first: [0, 1, 2, 3, 4] });
    expect(seen.faults.count!.first).toHaveLength(COMPACT_FIRST_ROWS);
  });

  it("does not read a form that is none, as the reader", () => {
    for (const bad of [null, 1, [], {}, { kinds: ["call"] }, { rows: [] }]) expect(inspectMemberEdgesCompact(bad, members).problem).toBeDefined();
    expect(inspectMemberEdgesCompact({ kinds: [], rows: [] }, undefined).problem).toBe("the file has no members");
    expect(inspectMemberEdgesCompact({ kinds: ["call"], rows: [[0, 1, 0, 1], [0, 1, 0, 1], [0, 1, 0, 1]] }, members, undefined, 2).problem).toBe("it has more than 2 rows");
  });

  it("is checked in the file like the long form: the same issues for the same relations", () => {
    const model = compactShop();
    expect(checkConformance(model)).toEqual([]);
    const rows = model.memberEdgesCompact!.rows;
    const first = rows[0]!;
    rows.push([first[0]!, first[1]!, first[2]!, 7]); // the first relation once more
    rows.push([0, 0, 0, 1]); // a member to itself
    rows.push([0, 1, 0, 2, 5]); // more in generated code than in all
    rows.push([0, 1, 0, 0], [0, 99_999, 0, 1], [0, 1]);
    const issues = checkConformance(model);
    expect(issues.filter((i) => i.level === "error").map((i) => [i.code, i.at])).toEqual([
      ["bad-member-edge-row", "/memberEdgesCompact/rows"],
      ["duplicate-edge", `/memberEdgesCompact/rows/${rows.length - 6}`],
    ]);
    expect(issues.find((i) => i.code === "bad-member-edge-row")!.message).toMatch(/^3 rows are not \[from, to, kind, count, generatedCount\?\] .*1 with no list of 4 or 5 entries \(row \d+\); 1 with fromIndex or toIndex outside members.*1 with a count below 1/);
    expect(codes(issues, "warning")).toEqual(expect.arrayContaining(["self-edge", "generated-over-count"]));
  });

  it("compares the two forms relation by relation when a file holds both", () => {
    const both = { ...shop(), memberEdgesCompact: compactShop().memberEdgesCompact } as Model;
    expect(checkConformance(both)).toEqual([]);
    // The same number of relations, but one with another count and one between other members.
    const rows = both.memberEdgesCompact!.rows.map((r) => [...r]);
    rows[0]![3] = rows[0]![3]! + 1;
    rows[1] = [rows[1]![1]!, rows[1]![0]!, rows[1]![2]!, rows[1]![3]!];
    const differ = checkConformance({ ...both, memberEdgesCompact: { kinds: both.memberEdgesCompact!.kinds, rows } });
    const found = differ.find((i) => i.code === "member-edges-forms-differ")!;
    expect(found.level).toBe("warning");
    expect(found.message).toContain("1 only in memberEdgesCompact, 1 only in memberEdges, 1 with another count or generatedCount");
  });

  it("says kinds named twice as an error and unsorted kinds as a warning", () => {
    const model = compactShop();
    const compact = model.memberEdgesCompact!;
    const twice = checkModel({ ...model, memberEdgesCompact: { kinds: [...compact.kinds, compact.kinds[0]!], rows: compact.rows } });
    expect(twice.map((i) => [i.level, i.code])).toEqual([["error", "duplicate-member-edge-kind"]]);
    if (compact.kinds.length > 1) {
      const reversed = [...compact.kinds].reverse();
      const rows = compact.rows.map((r) => [r[0]!, r[1]!, compact.kinds.length - 1 - r[2]!, ...r.slice(3)]);
      expect(checkModel({ ...model, memberEdgesCompact: { kinds: reversed, rows } }).map((i) => [i.level, i.code])).toEqual([["warning", "unsorted-member-edge-kinds"]]);
    }
  });

  it("names the first issues of a code and counts the rest", () => {
    const model = compactShop();
    const n = ISSUES_PER_CODE + 15;
    const type = model.types[0]!;
    model.members = Array.from({ length: n }, (_, i) => ({ id: `m:own|${i}`, type: type.id, name: `M${i}`, kind: "method", access: "public", file: 0, start: type.files[0]!.start, end: type.files[0]!.start, loc: 1 }));
    type.metrics.members = n;
    // Every member to itself: one warning per row, more than are listed.
    model.memberEdgesCompact = { kinds: ["call"], rows: Array.from({ length: n }, (_, i) => [i, i, 0, 1]) };
    const self = checkModel(model).filter((i) => i.code === "self-edge");
    expect(n).toBeGreaterThan(ISSUES_PER_CODE);
    expect(self).toHaveLength(ISSUES_PER_CODE + 1);
    expect(self.at(-1)!.message).toBe(`${n - ISSUES_PER_CODE} more of "self-edge" (${n} in all); the first ${ISSUES_PER_CODE} are listed`);
  });

  it("looks at two million rows without turning them into edges", () => {
    const count = 400_000;
    const many = Array.from({ length: count }, (_, i) => ({ id: `m:${i}` }) as Member);
    // Five relations per member, two of them the same.
    const rows: number[][] = [];
    for (let i = 0; i < count; i++) {
      for (let k = 1; k <= 4; k++) rows.push([i, (i + k * 7919) % count, k % 3, k]);
      rows.push([i, (i + 7919) % count, 1, 9]);
    }
    const t0 = performance.now();
    const seen = inspectMemberEdgesCompact({ kinds: ["call", "event", "use"], rows }, many);
    const ms = performance.now() - t0;
    expect([seen.rows, seen.valid, seen.duplicates.count]).toEqual([2_000_000, 2_000_000, count]);
    expect(seen.duplicates.first).toEqual([4, 9, 14, 19, 24]);
    // Some hundred milliseconds on a desktop; the bound only catches a quadratic slip.
    expect(ms).toBeLessThan(20_000);
  }, 60_000);
});

describe("what a model says against what else it says", () => {
  /** The codes of the issues a change of the example brings, warnings and errors. */
  const after = (change: (m: Model) => void): string[] => {
    const m = shop();
    change(m);
    return [...new Set(codes(checkConformance(m)))];
  };
  const typeAt = (m: Model, name: string) => m.types.find((t) => t.name === name)!;

  it("keeps a model that leaves parts out without an issue", () => {
    const bare: Model = { schema: "codecivitas.model/0.1", source: { provider: "mine", solution: "app" }, projects: [{ id: "p:App", name: "App", path: "app/app.proj", folder: null, isTest: false, analyzed: true }], types: [], edges: [] };
    expect(checkConformance(bare)).toEqual([]);
    const { members: _m, memberEdges: _e, ...withoutMembers } = shop();
    expect(checkConformance(withoutMembers)).toEqual([]);
    // References to members cannot be judged without the members: no issue.
    const refs = structuredClone(withoutMembers);
    refs.analyses = { testedBy: { version: 2 }, lifecycle: { version: 1 } };
    refs.types[0]!.testedBy = [{ testType: refs.types[9]!.id, testMethod: "m:not-in-the-file", reason: "invokes" }];
    refs.types[0]!.lifecycle = { createdBy: ["m:not-in-the-file"], createdByTotal: 1 };
    expect(checkConformance(refs)).toEqual([]);
  });

  it("finds outer types that form a loop", () => {
    const m = shop();
    const [a, b, c] = [m.types[2]!, m.types[3]!, m.types[4]!];
    a.outer = b.id;
    b.outer = c.id;
    c.outer = a.id;
    const issues = checkConformance(m).filter((i) => i.code === "outer-cycle");
    expect(issues).toHaveLength(1);
    expect(issues[0]!.level).toBe("error");
    // `checkModel` (what the server asks) stays as it was: the reader cuts such a loop.
    expect(codes(checkModel(m), "error")).toEqual([]);
  });

  it("checks overrides and implements", () => {
    expect(after((m) => (m.members![0]!.overrides = ["m:nowhere"]))).toEqual(["unknown-overrides"]);
    expect(after((m) => (m.members![0]!.overrides = m.members![0]!.id))).toEqual(["overrides-own-type"]);
    expect(after((m) => (m.members![0]!.implements = [m.members![1]!.id, "m:nowhere"]))).toEqual(["unknown-implements"]);
    expect(after((m) => (m.members![0]!.implements = [m.members!.find((x) => x.type !== m.members![0]!.type)!.id]))).toEqual([]);
  });

  it("checks the flags of a member against its kind", () => {
    expect(after((m) => (m.members![0]!.enumMember = true))).toEqual(["flag-kind-mismatch"]);
    expect(after((m) => (m.members![0]!.primary = true))).toEqual(["flag-kind-mismatch"]);
  });

  it("checks the effects and the steps they arrive by", () => {
    const withEffects = (m: Model) => {
      m.analyses = { effects: { version: 1 } };
      Object.assign(m.members![0]!, { effects: ["database", "logging"], effectsPropagated: ["database"], effectsVia: { database: m.members![1]!.id } });
    };
    expect(after(withEffects)).toEqual([]);
    expect(after((m) => (withEffects(m), (m.members![0]!.effectsPropagated = ["network"])))).toEqual(["propagated-effect-not-in-effects", "effects-via-not-propagated"]);
    expect(after((m) => (withEffects(m), (m.members![0]!.effectsVia = { database: "m:nowhere" })))).toEqual(["unknown-effects-via"]);
    // A step may name a type: the token arrives through a unit of it without a member node.
    expect(after((m) => (withEffects(m), (m.members![0]!.effectsVia = { database: m.types[2]!.id })))).toEqual([]);
    expect(after((m) => (withEffects(m), delete m.analyses))).toEqual(["facts-without-analysis"]);
  });

  it("checks the tests that reach a node, their totals and caps", () => {
    const tested = (m: Model) => {
      const test = typeAt(m, "InvoiceServiceTests");
      const method = m.members!.find((x) => x.type === test.id)?.id ?? m.members![0]!.id;
      m.analyses = { testedBy: { version: 2, cap: 1, typesCap: 5 } };
      Object.assign(m.types[0]!, { testedBy: [{ testType: test.id, testMethod: method, reason: "invokes" }], testedByTotal: 3, testedByTypes: [{ testType: test.id, methods: 3 }] });
    };
    expect(after(tested)).toEqual([]);
    expect(after((m) => (tested(m), (m.types[0]!.testedBy![0]!.testType = "t:nowhere")))).toEqual(["unknown-tested-by"]);
    expect(after((m) => (tested(m), (m.types[0]!.testedBy![0]!.testMethod = "m:nowhere")))).toEqual(["unknown-tested-by"]);
    expect(after((m) => (tested(m), (m.types[0]!.testedByTotal = 0)))).toEqual(["total-below-list"]);
    expect(after((m) => (tested(m), m.types[0]!.testedBy!.push({ ...m.types[0]!.testedBy![0]! })))).toEqual(["list-over-cap"]);
  });

  it("checks the lifecycle, the implementations of an inject relation and the reason of an uncertain one", () => {
    const life = (m: Model) => {
      m.analyses = { lifecycle: { version: 1, cap: 2 } };
      m.types[0]!.lifecycle = { createdBy: [m.members![0]!.id], createdByTotal: 4, referencedBy: [m.types[1]!.id] };
    };
    expect(after(life)).toEqual([]);
    expect(after((m) => (life(m), (m.types[0]!.lifecycle!.createdBy = ["m:nowhere"])))).toEqual(["unknown-lifecycle-ref"]);
    expect(after((m) => (life(m), (m.types[0]!.lifecycle!.referencedBy = ["t:nowhere"])))).toEqual(["unknown-lifecycle-ref"]);
    expect(after((m) => (life(m), (m.types[0]!.lifecycle!.createdByTotal = 0)))).toEqual(["total-below-list"]);

    const inject = (m: Model) => m.edges.find((e) => e.kind === "inject") ?? Object.assign(m.edges[0]!, { kind: "inject" });
    expect(after((m) => (inject(m).implementations = [m.types[0]!.id]))).toEqual([]);
    expect(after((m) => (inject(m).implementations = ["t:nowhere"]))).toEqual(["unknown-implementation"]);
    expect(after((m) => Object.assign(inject(m), { implementations: [m.types[0]!.id, m.types[1]!.id], implementationsTotal: 1 }))).toEqual(["total-below-list"]);
    expect(after((m) => (m.edges.find((e) => e.kind !== "inject")!.implementations = [m.types[0]!.id]))).toEqual(["implementations-not-inject"]);
    expect(after((m) => (m.edges[0]!.uncertainReason = "implementedOutside"))).toEqual(["reason-without-uncertain"]);
    expect(after((m) => Object.assign(m.edges[0]!, { uncertain: true, uncertainReason: "implementedOutside" }))).toEqual([]);
    expect(after((m) => (m.edges[0]!.generatedCount = m.edges[0]!.count + 1))).toEqual(["generated-over-count"]);
    expect(after((m) => (m.memberEdges![0]!.generatedCount = m.memberEdges![0]!.count + 1))).toEqual(["generated-over-count"]);
  });

  it("checks classifications that contradict each other", () => {
    expect(after((m) => (m.types[0]!.roleExplicitlyNone = true))).toEqual(["value-and-explicitly-none"]);
    expect(after((m) => ((m.analyses = { usage: { version: 4, roots: {} } as never }), (m.types[0]!.usage = { state: "root" })))).toEqual(["root-without-kind"]);
    expect(after((m) => ((m.analyses = { usage: { version: 4, roots: {} } as never }), (m.types[0]!.usage = { state: "unused", root: "test" })))).toEqual(["root-kind-without-root"]);
    expect(after((m) => (m.types[0]!.layerRule = 0))).toEqual([]);
    expect(after((m) => ((m.types[0]!.layer = { value: "Application", source: "explicit" }), (m.types[0]!.layerRule = 0)))).toEqual(["layer-rule-without-rule"]);
    expect(after((m) => ((m.analyses = { layers: { version: 1, rules: [] } }), (m.types[0]!.layerRule = 3)))).toEqual(["bad-layer-rule"]);
    expect(after((m) => (m.types[0]!.files[0]!.path = "C:/src/Shop.Core/Billing/InvoiceService.cs"))).toEqual(["absolute-path"]);
  });

  it("checks what source says about the file", () => {
    expect(after((m) => (m.source.counts = { ...countsOf(m), memberEdges: m.memberEdges!.length }))).toEqual([]);
    expect(after((m) => (m.source.counts = { types: m.types.length + 1, memberEdges: 0 }))).toEqual(["source-count-mismatch"]);
    expect(after((m) => (m.source.parts = ["members", "memberEdges"]))).toEqual([]);
    expect(after((m) => (m.source.parts = ["members", "usage", "routes"]))).toEqual(["part-without-data"]);
    // The compact form answers the part memberEdges, and the other way round.
    const compact = compactShop();
    compact.source.parts = ["members", "memberEdges"];
    compact.source.counts = { memberEdges: compact.memberEdgesCompact!.rows.length };
    expect(checkConformance(compact)).toEqual([]);
  });

  it("checks the IDs the analyses name", () => {
    const [a, b] = [shop().types[0]!.id, shop().types[2]!.id];
    expect(after((m) => (m.analyses = { cycles: { version: 1, typeCycles: 1, types: [{ nodes: [a, b], cycle: [a, b], projects: [m.projects[0]!.id], edgeCount: 2, edges: [{ from: a, to: b, kind: "use" }] }] } }))).toEqual([]);
    expect(after((m) => (m.analyses = { cycles: { version: 1, typeCycles: 0, types: [{ nodes: [a, "t:nowhere"], cycle: [b], edgeCount: 0, edges: [{ from: a, to: b, kind: "use" }] }] } }))).toEqual(["unknown-cycle-node", "cycle-path-outside-nodes", "total-below-list"]);
    expect(after((m) => (m.analyses = { routes: { version: 1, total: 0, cap: 1, items: [{ source: "controller", member: "m:nowhere", type: a }, { source: "controller", type: "t:nowhere" }] } }))).toEqual(["unknown-route-ref", "total-below-list", "list-over-cap"]);
    expect(after((m) => (m.analyses = { injection: { version: 1, verdict: "notRun", registrations: [{ service: "t:nowhere", project: "p:nowhere" }] } }))).toEqual(["unknown-registration-ref", "not-run-with-results"]);
    expect(after((m) => (m.analyses = { refactorPriority: { version: 1, limit: 1, candidates: 1, items: [{ member: "m:nowhere", complexity: 30, testState: "none" }, { member: m.members![0]!.id, complexity: 20, testState: "none" }] } }))).toEqual(["unknown-refactor-member", "list-over-cap", "total-below-list"]);
    expect(after((m) => (m.analyses = { diagnostics: { version: 1, verdict: "notRun", errorCount: 2, inStaleRestore: { errors: 3, warnings: 0, infos: 0 } } }))).toEqual(["stale-restore-over-count", "not-run-with-results"]);
    expect(after((m) => (m.analyses = { layers: { version: 1, order: ["Domain"], values: [{ value: "UI", types: 1, rankedAs: "Presentation" }] } }))).toEqual(["ranked-as-unknown-layer"]);
  });

  it("names what a reader does not know as information, never as a fault", () => {
    const m = shop();
    m.edges.push({ from: m.types[9]!.id, to: m.types[8]!.id, kind: "import", count: 1 });
    m.source.parts = ["members", "memberEdges", "ownPart"];
    (m.analyses as Record<string, unknown>) = { ownAnalysis: { version: 1 } };
    expect(checkConformance(m).map((i) => [i.level, i.code])).toEqual([["info", "other-part"], ["info", "other-analysis"], ["info", "other-edge-kind"]]);
  });

  it("stays without an issue on the generated sample models, and fast on a large one", () => {
    expect(checkConformance(generateModel({ types: 300, seed: 3 }))).toEqual([]);
    const large = generateModel({ types: 100_000, seed: 11 });
    const t0 = performance.now();
    const issues = checkConformance(large);
    const ms = performance.now() - t0;
    expect(codes(issues, "error")).toEqual([]);
    // About a second on a desktop; the bound only catches a quadratic slip.
    expect(ms).toBeLessThan(30_000);
  }, 120_000);
});
