import { describe, expect, it } from "vitest";
import {
  buildCity,
  compareModels,
  comparisonIndex,
  followPlan,
  MODEL_SCHEMA,
  projectId,
  typeId,
  type Model,
  type ModelComparison,
  type TypeKind,
  type TypeNode,
} from "@codecivitas/core";
import { generateModel } from "../../sample/src/generator.js";
import { shuffled } from "./compare-mutations.js";
import { nodeIndex } from "./model-builder.js";

// Matching step 4: a type that keeps nothing to be found by (no members, no relations) follows
// its district when a project or namespace is renamed, by the same simple name and kind at the same place.

interface Spec {
  ns: string;
  name: string;
  kind?: TypeKind;
  /** Member signatures; none for an enum or delegate without members. */
  members?: string[];
  loc?: number;
}

/**
 * One project; IDs, the file (`<project>/<namespace as folders>/<name>.cs`, as an IDE keeps it) and the member IDs
 * follow from project, namespace and name, so a rename is the same specs built again. Edges by simple name.
 */
function build(project: string, specs: Spec[], edges: [string, string][] = [], opts: { members?: boolean } = {}): Model {
  const types: TypeNode[] = [];
  const members: NonNullable<Model["members"]> = [];
  const byName = new Map<string, string>();
  for (const s of specs) {
    const qualifiedName = `${s.ns}.${s.name}`;
    const id = typeId(project, qualifiedName);
    byName.set(s.name, id);
    const loc = s.loc ?? 40;
    types.push({
      id,
      project: projectId(project),
      ns: s.ns,
      name: s.name,
      qualifiedName,
      kind: s.kind ?? "class",
      access: "public",
      outer: null,
      generated: false,
      files: [{ path: `${project}/${s.ns.replaceAll(".", "/")}/${s.name}.cs`, start: 1, end: loc + 1 }],
      metrics: { loc, members: s.members?.length ?? 0 },
    });
    for (const sig of s.members ?? []) {
      members.push({ id: `m:${project}|${qualifiedName}.${sig}`, type: id, name: sig.replace(/\(.*$/, ""), kind: sig.includes("(") ? "method" : "property", access: "public", file: 0, start: 1, end: 1, loc: 1 });
    }
  }
  const model: Model = {
    schema: MODEL_SCHEMA,
    source: { provider: "test", solution: "Test.sln" },
    projects: [{ id: projectId(project), name: project, path: `${project}/${project}.csproj`, folder: null, isTest: false, analyzed: true }],
    types,
    edges: edges.map(([from, to]) => ({ from: byName.get(from)!, to: byName.get(to)!, kind: "use", count: 1 })),
  };
  if (opts.members !== false) model.members = members;
  return model;
}

const sigs = (name: string, n = 4) => Array.from({ length: n }, (_, k) => `${name}Step${k}(int)`);
const BILLING = ["Invoice", "InvoiceService", "Ledger", "Payment", "Receipt", "Refund"];
const TAX = ["RateProvider", "Region", "TaxRule"];

/** Shop.Billing with six classes, an enum and a delegate without members; Shop.Tax with three classes. */
function specs(billing = "Shop.Billing", tax = "Shop.Tax"): Spec[] {
  return [
    ...BILLING.map((name, k) => ({ ns: billing, name, members: sigs(name), loc: 40 + k * 20 })),
    { ns: billing, name: "PaymentState", kind: "enum" as const, loc: 8 },
    { ns: billing, name: "PaymentHandler", kind: "delegate" as const, loc: 1 },
    ...TAX.map((name, k) => ({ ns: tax, name, members: sigs(name, 3), loc: 50 + k * 10 })),
  ];
}
const EDGES: [string, string][] = [
  ["InvoiceService", "Invoice"],
  ["Refund", "Payment"],
  ["InvoiceService", "RateProvider"],
];

const T = (project: string, qualified: string) => typeId(project, qualified);
const D = (project: string, ns: string) => `~n:${projectId(project)}|${ns}`;
const pairOf = (c: ModelComparison, before: string) => c.types.matched.find((p) => p.before === before);

function lotOf(before: Model, after: Model) {
  const old = buildCity(before);
  const c = compareModels(before, after);
  const now = buildCity(after, { plan: followPlan(old.plan, comparisonIndex(c)) });
  const lot = (city: typeof old.city, id: string) => {
    const k = nodeIndex(city).get(id);
    if (k === undefined) throw new Error(`${id} is not in the city`);
    return [...city.lot.subarray(k * 4, k * 4 + 4)];
  };
  return { c, before: (id: string) => lot(old.city, id), after: (id: string) => lot(now.city, id), report: now.report };
}

describe("compareModels: the same place inside a followed district (matching step 4)", () => {
  it("lets an enum and a delegate without members follow a renamed project, as an IDE renames it", () => {
    const before = build("Shop", specs(), EDGES);
    // Project, root namespace and folder renamed at once: the full name and the file of every type change.
    const after = build("Store", specs("Store.Billing", "Store.Tax"), EDGES);
    const { c, before: lotB, after: lotA, report } = lotOf(before, after);
    expect(c.counts.types).toMatchObject({ matched: 11, removed: 0, added: 0, ambiguous: 0 });
    for (const name of ["PaymentState", "PaymentHandler"]) {
      const p = pairOf(c, T("Shop", `Shop.Billing.${name}`))!;
      expect(p.after).toBe(T("Store", `Store.Billing.${name}`));
      expect(p.match.evidence).toContain("district");
      expect(p.match.confidence).toBe("high");
      expect(lotA(T("Store", `Store.Billing.${name}`))).toEqual(lotB(T("Shop", `Shop.Billing.${name}`)));
    }
    // The classes found by their members do not carry the new signal.
    expect(pairOf(c, T("Shop", "Shop.Billing.Invoice"))!.match.evidence).not.toContain("district");
    expect(c.districts!.find((d) => d.before === D("Shop", "Shop.Billing"))).toEqual({ before: D("Shop", "Shop.Billing"), after: D("Store", "Store.Billing"), types: 8, counted: 8, sure: true });
    expect(report).toMatchObject({ placed: 0, moved: 0 });
  });

  it("lets them follow a renamed namespace whose folder was renamed too", () => {
    const before = build("Shop", specs(), EDGES);
    const after = build("Shop", specs("Shop.Invoicing"), EDGES);
    const { c, before: lotB, after: lotA } = lotOf(before, after);
    expect(c.counts.types).toMatchObject({ matched: 11, removed: 0, added: 0 });
    for (const name of ["PaymentState", "PaymentHandler"]) {
      const p = pairOf(c, T("Shop", `Shop.Billing.${name}`))!;
      expect(p.after).toBe(T("Shop", `Shop.Invoicing.${name}`));
      expect(p.match).toMatchObject({ by: "evidence", confidence: "high" });
      expect(lotA(T("Shop", `Shop.Invoicing.${name}`))).toEqual(lotB(T("Shop", `Shop.Billing.${name}`)));
    }
    expect(comparisonIndex(c).afterOf(T("Shop", "Shop.Billing.PaymentState"))).toBe(T("Shop", "Shop.Invoicing.PaymentState"));
  });

  it("pairs them by the simple name and the place alone: step 3 had nothing else to go by", () => {
    const before = build("Shop", specs(), EDGES);
    const after = build("Shop", specs("Shop.Invoicing"), EDGES);
    const c = compareModels(before, after);
    const p = pairOf(c, T("Shop", "Shop.Billing.PaymentState"))!;
    // No full name, file, folder, members or relations: before step 4 the enum was removed and a new one added.
    expect(p.match.evidence).toEqual(["name", "size", "project", "district"]);
    expect(p.match.score).toBe(4.5);
  });

  it("takes a district along that holds nothing but such types: it follows the district above it", () => {
    const extra: Spec[] = [
      { ns: "Shop.Billing.Enums", name: "Currency", kind: "enum", loc: 6 },
      { ns: "Shop.Billing.Enums", name: "Channel", kind: "enum", loc: 5 },
    ];
    const before = build("Shop", [...specs(), ...extra], EDGES);
    const after = build("Shop", [...specs("Shop.Invoicing"), ...extra.map((s) => ({ ...s, ns: "Shop.Invoicing.Enums" }))], EDGES);
    const { c, before: lotB, after: lotA } = lotOf(before, after);
    expect(c.counts.types).toMatchObject({ matched: 13, removed: 0 });
    expect(pairOf(c, T("Shop", "Shop.Billing.Enums.Currency"))!.after).toBe(T("Shop", "Shop.Invoicing.Enums.Currency"));
    // Counted again with the new pairs, the district of the enums follows too and keeps its lot.
    expect(c.districts!.find((d) => d.before === D("Shop", "Shop.Billing.Enums"))).toMatchObject({ after: D("Shop", "Shop.Invoicing.Enums"), sure: true });
    expect(lotA(D("Shop", "Shop.Invoicing.Enums"))).toEqual(lotB(D("Shop", "Shop.Billing.Enums")));
    expect(lotA(T("Shop", "Shop.Invoicing.Enums.Channel"))).toEqual(lotB(T("Shop", "Shop.Billing.Enums.Channel")));
  });

  it("decides nothing when the district it went to has two of that name and kind", () => {
    const before = build("Shop", specs(), EDGES);
    const after = build("Shop", [...specs("Shop.Invoicing"), { ns: "Shop.Invoicing", name: "PaymentHandler<T>", kind: "delegate", loc: 1 }], EDGES);
    const c = compareModels(before, after);
    expect(pairOf(c, T("Shop", "Shop.Billing.PaymentHandler"))).toBeUndefined();
    const amb = c.types.ambiguous.find((x) => x.before.id === T("Shop", "Shop.Billing.PaymentHandler"))!;
    expect(amb.candidates.map((x) => x.id).sort()).toEqual([T("Shop", "Shop.Invoicing.PaymentHandler"), T("Shop", "Shop.Invoicing.PaymentHandler<T>")]);
    expect(comparisonIndex(c).afterOf(T("Shop", "Shop.Billing.PaymentHandler"))).toBeUndefined();
    // The enum next to it is not affected.
    expect(pairOf(c, T("Shop", "Shop.Billing.PaymentState"))!.after).toBe(T("Shop", "Shop.Invoicing.PaymentState"));
  });

  it("decides nothing when two old types of that name and kind would go to the same place", () => {
    const before = build("Shop", [...specs(), { ns: "Shop.Billing", name: "PaymentHandler<T>", kind: "delegate", loc: 1 }], EDGES);
    const after = build("Shop", specs("Shop.Invoicing"), EDGES);
    const c = compareModels(before, after);
    expect(c.types.ambiguous.map((x) => x.before.id).sort()).toEqual([T("Shop", "Shop.Billing.PaymentHandler"), T("Shop", "Shop.Billing.PaymentHandler<T>")]);
    expect(c.types.added.map((t) => t.id)).toEqual([T("Shop", "Shop.Invoicing.PaymentHandler")]);
  });

  it("does not pair a type removed in one district with one of the same name new in another", () => {
    // Shop.Billing became Shop.Invoicing; PaymentState is gone there, and a new PaymentState appears in Shop.Tax.
    const before = build("Shop", specs(), EDGES);
    const after = build("Shop", [...specs("Shop.Invoicing").filter((s) => s.name !== "PaymentState"), { ns: "Shop.Tax", name: "PaymentState", kind: "enum", loc: 8 }], EDGES);
    const c = compareModels(before, after);
    expect(c.districts!.find((d) => d.before === D("Shop", "Shop.Billing"))!.after).toBe(D("Shop", "Shop.Invoicing"));
    expect(c.types.removed.map((t) => t.id)).toEqual([T("Shop", "Shop.Billing.PaymentState")]);
    expect(c.types.added.map((t) => t.id)).toEqual([T("Shop", "Shop.Tax.PaymentState")]);
    expect(c.types.ambiguous).toEqual([]);
    // Without any rename the same: a simple name alone never makes a move.
    const still = compareModels(before, build("Shop", [...specs().filter((s) => s.name !== "PaymentState"), { ns: "Shop.Tax", name: "PaymentState", kind: "enum", loc: 8 }], EDGES));
    expect(still.types.removed.map((t) => t.id)).toEqual([T("Shop", "Shop.Billing.PaymentState")]);
    expect(still.types.added.map((t) => t.id)).toEqual([T("Shop", "Shop.Tax.PaymentState")]);
  });

  it("does not pair in a district that split and followed neither part", () => {
    const before = build("Shop", specs(), EDGES);
    const half = new Set(["Payment", "Receipt", "Refund", "PaymentState", "PaymentHandler"]);
    const after = build("Shop", specs().map((s) => (s.ns !== "Shop.Billing" ? s : { ...s, ns: half.has(s.name) ? "Shop.Payments" : "Shop.Invoicing" })), EDGES);
    const c = compareModels(before, after);
    expect(c.districts!.find((d) => d.before === D("Shop", "Shop.Billing"))).toBeUndefined();
    expect(c.types.removed.map((t) => t.id).sort()).toEqual([T("Shop", "Shop.Billing.PaymentHandler"), T("Shop", "Shop.Billing.PaymentState")]);
    expect(c.types.added.map((t) => t.id).sort()).toEqual([T("Shop", "Shop.Payments.PaymentHandler"), T("Shop", "Shop.Payments.PaymentState")]);
  });

  it("keeps a type apart whose members all differ", () => {
    const before = build("Shop", specs().map((s) => (s.name === "PaymentState" ? { ...s, members: ["Open", "Paid"] } : s)), EDGES);
    const after = build("Shop", specs("Shop.Invoicing").map((s) => (s.name === "PaymentState" ? { ...s, members: ["Red", "Green"] } : s)), EDGES);
    const c = compareModels(before, after);
    expect(c.types.removed.map((t) => t.id)).toEqual([T("Shop", "Shop.Billing.PaymentState")]);
    expect(pairOf(c, T("Shop", "Shop.Billing.PaymentHandler"))!.after).toBe(T("Shop", "Shop.Invoicing.PaymentHandler"));
  });

  it("is low where the district's majority holds with low matches only", () => {
    // No members in the model: the classes are found by their relations alone, which makes them low.
    const related: [string, string][] = BILLING.flatMap((name) => [
      [name, "RateProvider"],
      [name, "Region"],
    ]);
    const before = build("Shop", specs(), related, { members: false });
    const after = build("Shop", specs("Shop.Invoicing"), related, { members: false });
    const c = compareModels(before, after);
    expect(pairOf(c, T("Shop", "Shop.Billing.Invoice"))!.match.confidence).toBe("low");
    expect(c.districts!.find((d) => d.before === D("Shop", "Shop.Billing"))).toMatchObject({ after: D("Shop", "Shop.Invoicing"), sure: false });
    const p = pairOf(c, T("Shop", "Shop.Billing.PaymentState"))!;
    expect(p.match).toMatchObject({ confidence: "low", evidence: expect.arrayContaining(["district"]) });
    // Zoning and notes follow only sure districts; the lot follows every match.
    expect(comparisonIndex(c).groupAfterOf(D("Shop", "Shop.Billing"), true)).toBe(D("Shop", "Shop.Billing"));
  });
});

// --- generated models --------------------------------------------------------------------------------

/**
 * Renames a project as an IDE does: name and ID, the namespaces that start with its name, and the folder in every
 * file path. Returns the model and old ID → new ID of every type.
 */
function renameProjectFully(model: Model, from: string, to: string): { model: Model; ids: Map<string, string> } {
  const m = structuredClone(model);
  const p = m.projects.find((x) => x.name === from)!;
  const oldPid = p.id;
  p.id = projectId(to);
  p.name = to;
  p.path = p.path.replaceAll(from, to);
  const ids = new Map<string, string>();
  const keys = new Map<string, [string, string]>();
  const swap = (ns: string) => (ns === from || ns.startsWith(`${from}.`) ? to + ns.slice(from.length) : ns);
  for (const t of m.types) {
    if (t.project !== oldPid) continue;
    const ns = swap(t.ns);
    const qualifiedName = ns + t.qualifiedName.slice(t.ns.length);
    const id = typeId(to, qualifiedName);
    keys.set(t.id, [`${t.id.slice(2)}.`, `${id.slice(2)}.`]);
    ids.set(t.id, id);
    Object.assign(t, { id, ns, qualifiedName, project: p.id });
    for (const f of t.files ?? []) f.path = f.path.replaceAll(`/${from}/`, `/${to}/`);
  }
  for (const t of m.types) if (t.outer) t.outer = ids.get(t.outer) ?? t.outer;
  for (const e of m.edges) {
    e.from = ids.get(e.from) ?? e.from;
    e.to = ids.get(e.to) ?? e.to;
  }
  const memberIds = new Map<string, string>();
  for (const x of m.members ?? []) {
    const k = keys.get(x.type);
    if (!k) continue;
    const id = x.id.startsWith(`m:${k[0]}`) ? `m:${k[1]}${x.id.slice(2 + k[0].length)}` : x.id;
    memberIds.set(x.id, id);
    x.id = id;
    x.type = ids.get(x.type)!;
  }
  for (const e of m.memberEdges ?? []) {
    e.from = memberIds.get(e.from) ?? e.from;
    e.to = memberIds.get(e.to) ?? e.to;
  }
  for (const x of m.projects) if (x.friends) x.friends = x.friends.map((f) => (f === oldPid ? p.id : f));
  return { model: m, ids };
}

describe("compareModels: step 4 on generated models", () => {
  for (const [seed, members] of [
    [1, true],
    [2, true],
    [3, false],
    [5, true],
  ] as const) {
    it(`a project renamed as an IDE does keeps every type, seed ${seed} ${members ? "with" : "without"} members`, () => {
      const model = generateModel({ types: 1500, seed, members });
      const counts = new Map<string, number>();
      for (const t of model.types) counts.set(t.project, (counts.get(t.project) ?? 0) + 1);
      // The largest project whose namespaces start with its name.
      const project = model.projects.filter((p) => model.types.some((t) => t.project === p.id && t.ns.startsWith(p.name))).sort((x, y) => counts.get(y.id)! - counts.get(x.id)!)[0]!;
      const { model: after, ids } = renameProjectFully(model, project.name, `${project.name}Renamed`);
      const c = compareModels(model, after);
      const index = comparisonIndex(c);
      const wrong: string[] = [];
      for (const t of model.types) {
        const expected = ids.get(t.id) ?? t.id;
        const got = index.afterOf(t.id);
        if (got !== expected && (members || got !== undefined)) wrong.push(`${t.id} → ${got ?? "nothing"}`);
      }
      // With members every type is found; without, some may stay unmatched, but none goes to a stranger.
      expect(wrong).toEqual([]);
      const afters = c.types.matched.map((p) => p.after);
      expect(new Set(afters).size).toBe(afters.length);
      expect(JSON.stringify(compareModels(shuffled(model, seed), shuffled(after, seed + 7)))).toBe(JSON.stringify(c));
    });
  }

  it("does not pair a removed type with a namesake new in a district that is not where it went", () => {
    const model = generateModel({ types: 1500, seed: 4 });
    const counts = new Map<string, number>();
    for (const t of model.types) counts.set(t.project, (counts.get(t.project) ?? 0) + 1);
    const project = model.projects.filter((p) => model.types.some((t) => t.project === p.id && t.ns.startsWith(p.name))).sort((x, y) => counts.get(y.id)! - counts.get(x.id)!)[0]!;
    const { model: after, ids } = renameProjectFully(model, project.name, `${project.name}Renamed`);
    // Every top-level enum and delegate of the renamed project is deleted; a namesake of the same kind appears in
    // another project.
    const other = after.projects.find((p) => p.id !== projectId(`${project.name}Renamed`) && after.types.some((t) => t.project === p.id))!;
    const host = after.types.find((t) => t.project === other.id && !t.outer)!;
    const victims = model.types.filter((t) => t.project === project.id && !t.outer && (t.kind === "enum" || t.kind === "delegate"));
    expect(victims.length).toBeGreaterThan(0);
    const gone = new Set(victims.map((t) => ids.get(t.id)!));
    after.types = after.types.filter((t) => !gone.has(t.id));
    after.edges = after.edges.filter((e) => !gone.has(e.from) && !gone.has(e.to));
    if (after.members) after.members = after.members.filter((x) => !gone.has(x.type));
    if (after.memberEdges) {
      const live = new Set(after.members!.map((x) => x.id));
      after.memberEdges = after.memberEdges.filter((e) => live.has(e.from) && live.has(e.to));
    }
    for (const v of victims) {
      const qualifiedName = `${host.ns}.${v.name}`;
      if (after.types.some((t) => t.qualifiedName === qualifiedName)) continue;
      after.types.push({ ...structuredClone(v), id: typeId(other.name, qualifiedName), project: other.id, ns: host.ns, qualifiedName, files: [{ path: `elsewhere/${v.name}.cs`, start: 1, end: 9 }] });
    }
    const c = compareModels(model, after);
    const index = comparisonIndex(c);
    for (const v of victims) expect(index.afterOf(v.id)).toBeUndefined();
  });
});
