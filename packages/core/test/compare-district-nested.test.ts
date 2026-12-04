import { describe, expect, it } from "vitest";
import {
  buildCity,
  checkCity,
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
import { lotsById, siblingConflicts } from "./model-builder.js";

// After matching step 4: nested types of the types step 4 paired get the evidence step once more, and a weak pair of
// the evidence step at the same place inside a sure district becomes `high`.

interface Spec {
  ns: string;
  name: string;
  kind?: TypeKind;
  /** Name of the outer type in the same namespace, with its own outer types ("Messages.Response"). */
  outer?: string;
  members?: string[];
  loc?: number;
}

/** One project as an IDE keeps it: IDs, files (`<project>/<namespace as folders>/<file>.cs`) and members from the specs. */
function build(project: string, specs: Spec[], edges: [string, string][] = [], opts: { members?: boolean } = {}): Model {
  const types: TypeNode[] = [];
  const members: NonNullable<Model["members"]> = [];
  const byName = new Map<string, string>();
  for (const s of specs) {
    const path = s.outer ? `${s.outer}.${s.name}` : s.name;
    const qualifiedName = `${s.ns}.${path}`;
    const id = typeId(project, qualifiedName);
    byName.set(path, id);
    const loc = s.loc ?? 40;
    const file = (s.outer ?? s.name).split(".")[0]!;
    types.push({
      id,
      project: projectId(project),
      ns: s.ns,
      name: s.name,
      qualifiedName,
      kind: s.kind ?? "class",
      access: "public",
      outer: s.outer ? typeId(project, `${s.ns}.${s.outer}`) : null,
      generated: false,
      files: [{ path: `${project}/${s.ns.replaceAll(".", "/")}/${file}.cs`, start: 1, end: loc + 1 }],
      metrics: { loc, members: s.members?.length ?? 0 },
    });
    for (const sig of s.members ?? []) {
      members.push({ id: `m:${project}|${qualifiedName}.${sig}`, type: id, name: sig.replace(/\(.*$/, ""), kind: "method", access: "public", file: 0, start: 1, end: 1, loc: 1 });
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
const BILLING = ["Invoice", "InvoiceService", "Payment", "Receipt", "Refund"];

/** Shop.Billing with five classes and a container class without members holding nested types; Shop.Tax. */
function specs(billing = "Shop.Billing", tax = "Shop.Tax", extra: Spec[] = []): Spec[] {
  return [
    ...BILLING.map((name, k) => ({ ns: billing, name, members: sigs(name), loc: 40 + k * 20 })),
    { ns: billing, name: "Messages", loc: 14 },
    { ns: billing, name: "Request", outer: "Messages", loc: 4 },
    { ns: billing, name: "Response", outer: "Messages", loc: 6 },
    { ns: billing, name: "Status", outer: "Messages.Response", kind: "enum", loc: 3 },
    { ns: tax, name: "RateProvider", members: sigs("RateProvider", 3), loc: 50 },
    { ns: tax, name: "TaxRule", members: sigs("TaxRule", 3), loc: 60 },
    ...extra,
  ];
}
const EDGES: [string, string][] = [
  ["InvoiceService", "Invoice"],
  ["Refund", "Payment"],
];

const T = (project: string, qualified: string) => typeId(project, qualified);
const pairOf = (c: ModelComparison, before: string) => c.types.matched.find((p) => p.before === before);

function followed(before: Model, after: Model) {
  const old = buildCity(before);
  const c = compareModels(before, after);
  const now = buildCity(after, { plan: followPlan(old.plan, comparisonIndex(c)) });
  return { c, old: lotsById(old.city), now: lotsById(now.city) };
}

describe("compareModels: nested types of the types matching step 4 paired", () => {
  it("pairs them inside the outer type step 4 matched, nested ones within them too", () => {
    const before = build("Shop", specs(), EDGES);
    // Project, root namespace and folder renamed at once, as an IDE does.
    const after = build("Store", specs("Store.Billing", "Store.Tax"), EDGES);
    const { c, old, now } = followed(before, after);
    expect(c.counts.types).toMatchObject({ matched: 11, removed: 0, added: 0, ambiguous: 0 });
    expect(pairOf(c, T("Shop", "Shop.Billing.Messages"))!.match.evidence).toContain("district");
    for (const path of ["Messages.Request", "Messages.Response", "Messages.Response.Status"]) {
      const p = pairOf(c, T("Shop", `Shop.Billing.${path}`))!;
      expect(p.after).toBe(T("Store", `Store.Billing.${path}`));
      expect(p.match.evidence).toContain("outer");
      expect(now.get(p.after)).toBe(old.get(p.before));
    }
    // The scores are those of the evidence step (name 1.5, outer 1, size 0.5, project 0.5); the place in a sure
    // district makes them high.
    expect(pairOf(c, T("Shop", "Shop.Billing.Messages.Request"))!.match).toMatchObject({ score: 3.5, confidence: "high", evidence: ["name", "size", "project", "outer", "district"] });
  });

  it("does not pair a nested type whose outer type found no partner, though a namesake nests in a new type", () => {
    const before = build("Shop", specs(), EDGES);
    // Messages is gone; a new Envelope holds a Request of its own.
    const next = specs("Store.Billing", "Store.Tax").filter((s) => s.name !== "Messages" && !s.outer);
    next.push({ ns: "Store.Billing", name: "Envelope", loc: 9 }, { ns: "Store.Billing", name: "Request", outer: "Envelope", loc: 4 });
    const c = compareModels(before, build("Store", next, EDGES));
    expect(c.types.removed.map((t) => t.id)).toEqual(
      ["Messages", "Messages.Request", "Messages.Response", "Messages.Response.Status"].map((x) => T("Shop", `Shop.Billing.${x}`)),
    );
    expect(c.types.added.map((t) => t.id).sort()).toEqual([T("Store", "Store.Billing.Envelope"), T("Store", "Store.Billing.Envelope.Request")]);
  });

  it("decides nothing between two nested namesakes inside the matched outer type", () => {
    const before = build("Shop", specs(), EDGES);
    const after = build("Store", specs("Store.Billing", "Store.Tax", [{ ns: "Store.Billing", name: "Request<T>", outer: "Messages", loc: 4 }]), EDGES);
    const c = compareModels(before, after);
    expect(pairOf(c, T("Shop", "Shop.Billing.Messages.Request"))).toBeUndefined();
    const amb = c.types.ambiguous.find((x) => x.before.id === T("Shop", "Shop.Billing.Messages.Request"))!;
    expect(amb.candidates.map((x) => x.id).sort()).toEqual([T("Store", "Store.Billing.Messages.Request"), T("Store", "Store.Billing.Messages.Request<T>")]);
    // Its sibling is not affected.
    expect(pairOf(c, T("Shop", "Shop.Billing.Messages.Response"))!.after).toBe(T("Store", "Store.Billing.Messages.Response"));
  });
});

describe("compareModels: a weak pair at the same place inside a sure district", () => {
  // Ledger keeps three of its four members and gains two: found by its members (similarity 0.5), but below
  // MATCH_HIGH_SCORE once the project, the namespace and the file are renamed.
  const ledger = (ns: string, now: boolean): Spec => ({ ns, name: "Ledger", members: now ? [...sigs("Ledger").slice(0, 3), "Close(int)", "Open(int)"] : sigs("Ledger"), loc: 70 });
  // One class more, so that the district is sure without Ledger and the container (sure: more than half of 11).
  const account = (ns: string): Spec => ({ ns, name: "Account", members: sigs("Account"), loc: 30 });

  it("becomes high, with the signal district, its score unchanged", () => {
    const before = build("Shop", specs("Shop.Billing", "Shop.Tax", [ledger("Shop.Billing", false), account("Shop.Billing")]), EDGES);
    const after = build("Store", specs("Store.Billing", "Store.Tax", [ledger("Store.Billing", true), account("Store.Billing")]), EDGES);
    const { c, old, now } = followed(before, after);
    const p = pairOf(c, T("Shop", "Shop.Billing.Ledger"))!;
    expect(p.after).toBe(T("Store", "Store.Billing.Ledger"));
    expect(p.match).toMatchObject({ by: "evidence", confidence: "high", score: 4, evidence: ["name", "members", "size", "district"] });
    expect(c.counts.types.uncertain).toBe(0);
    expect(now.get(p.after)).toBe(old.get(p.before));
    // The district was sure without it, and is counted as before.
    expect(c.districts!.find((d) => d.before === `~n:${projectId("Shop")}|Shop.Billing`)).toMatchObject({ sure: true });
    // Without a rename the same pair keeps its ID: nothing to raise.
    const still = compareModels(before, build("Shop", specs("Shop.Billing", "Shop.Tax", [ledger("Shop.Billing", true), account("Shop.Billing")]), EDGES));
    expect(still.types.matched.find((x) => x.before === T("Shop", "Shop.Billing.Ledger"))!.match.by).toBe("id");
  });

  it("never makes a district sure with the pair it would raise", () => {
    // Without Account: 5 of 10 counted types are sure, not more than half. Raised and counted again, Ledger would
    // make it 6 of 10 and so raise itself.
    const before = build("Shop", specs("Shop.Billing", "Shop.Tax", [ledger("Shop.Billing", false)]), EDGES);
    const after = build("Store", specs("Store.Billing", "Store.Tax", [ledger("Store.Billing", true)]), EDGES);
    const c = compareModels(before, after);
    expect(c.districts!.find((d) => d.before === `~n:${projectId("Shop")}|Shop.Billing`)).toMatchObject({ types: 10, counted: 10, sure: false });
    expect(pairOf(c, T("Shop", "Shop.Billing.Ledger"))!.match).toMatchObject({ confidence: "low", score: 4 });
    expect(pairOf(c, T("Shop", "Shop.Billing.Messages.Request"))!.match.confidence).toBe("low");
  });

  it("stays low in a district its old district did not follow", () => {
    // Shop.Billing became Shop.Invoicing, but Ledger went to Shop.Tax.
    const before = build("Shop", specs("Shop.Billing", "Shop.Tax", [ledger("Shop.Billing", false), account("Shop.Billing")]), EDGES);
    const after = build("Shop", specs("Shop.Invoicing", "Shop.Tax", [ledger("Shop.Tax", true), account("Shop.Invoicing")]), EDGES);
    const c = compareModels(before, after);
    expect(c.districts!.find((d) => d.before === `~n:${projectId("Shop")}|Shop.Billing`)!.after).toBe(`~n:${projectId("Shop")}|Shop.Invoicing`);
    const p = pairOf(c, T("Shop", "Shop.Billing.Ledger"))!;
    expect(p.after).toBe(T("Shop", "Shop.Tax.Ledger"));
    expect(p.match.confidence).toBe("low");
    expect(p.match.evidence).not.toContain("district");
  });

  it("stays low in a district that followed with weak pairs only", () => {
    // No members: the classes are found by their relations alone, all low; the district follows, but is not sure.
    const related: [string, string][] = BILLING.flatMap((name) => [
      [name, "RateProvider"],
      [name, "TaxRule"],
    ]);
    const before = build("Shop", specs(), related, { members: false });
    const after = build("Shop", specs("Shop.Invoicing"), related, { members: false });
    const c = compareModels(before, after);
    expect(c.districts!.find((d) => d.before === `~n:${projectId("Shop")}|Shop.Billing`)).toMatchObject({ after: `~n:${projectId("Shop")}|Shop.Invoicing`, sure: false });
    for (const name of BILLING) {
      const p = pairOf(c, T("Shop", `Shop.Billing.${name}`))!;
      expect(p.match.confidence).toBe("low");
      expect(p.match.evidence).not.toContain("district");
    }
  });

  it("stays low with doubts", () => {
    // The kind changed (class → record, one kind group): a doubt, never high.
    const before = build("Shop", specs("Shop.Billing", "Shop.Tax", [ledger("Shop.Billing", false), account("Shop.Billing")]), EDGES);
    const after = build("Store", specs("Store.Billing", "Store.Tax", [{ ...ledger("Store.Billing", true), kind: "record" }, account("Store.Billing")]), EDGES);
    const p = pairOf(compareModels(before, after), T("Shop", "Shop.Billing.Ledger"))!;
    expect(p.match).toMatchObject({ confidence: "low", doubts: ["kindChanged"] });
    expect(p.match.evidence).not.toContain("district");
  });
});

// --- generated models --------------------------------------------------------------------------------

/** As `renameProjectFully` in compare-district-place.test.ts: name, ID, root namespace and folder of a project. */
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

/** A container class without members with two nested classes and a nested enum, in every namespace given. */
function withContainers(model: Model, namespaces: { project: string; ns: string }[]): Model {
  const m = structuredClone(model);
  for (const { project, ns } of namespaces) {
    const name = project.slice(2);
    const add = (simple: string, path: string, kind: TypeKind, outer: string | null, loc: number) =>
      m.types.push({ id: typeId(name, `${ns}.${path}`), project, ns, name: simple, qualifiedName: `${ns}.${path}`, kind, access: "public", outer: outer ? typeId(name, `${ns}.${outer}`) : null, generated: false, files: [{ path: `src/${name}/${ns.replaceAll(".", "/")}/Messages.cs`, start: 1, end: loc }], metrics: { loc, members: 0 } });
    add("Messages", "Messages", "class", null, 14);
    add("Request", "Messages.Request", "class", "Messages", 4);
    add("Response", "Messages.Response", "class", "Messages", 6);
    add("Status", "Messages.Response.Status", "enum", "Messages.Response", 3);
  }
  return m;
}

describe("compareModels: nested types and raised pairs on generated models", () => {
  for (const [seed, members] of [
    [1, true],
    [2, true],
    [3, false],
    [6, true],
  ] as const) {
    it(`a project renamed as an IDE does, with nested types in containers, seed ${seed} ${members ? "with" : "without"} members`, () => {
      const plain = generateModel({ types: 1500, seed, members });
      const counts = new Map<string, number>();
      for (const t of plain.types) counts.set(t.project, (counts.get(t.project) ?? 0) + 1);
      const project = plain.projects.filter((p) => plain.types.some((t) => t.project === p.id && t.ns.startsWith(p.name))).sort((x, y) => counts.get(y.id)! - counts.get(x.id)!)[0]!;
      const spaces = [...new Set(plain.types.filter((t) => t.project === project.id && !t.outer).map((t) => t.ns))].slice(0, 3);
      const model = withContainers(plain, spaces.map((ns) => ({ project: project.id, ns })));
      const { model: after, ids } = renameProjectFully(model, project.name, `${project.name}Renamed`);
      const c = compareModels(model, after);
      const index = comparisonIndex(c);
      const wrong: string[] = [];
      for (const t of model.types) {
        const expected = ids.get(t.id) ?? t.id;
        const got = index.afterOf(t.id);
        if (got !== undefined && got !== expected) wrong.push(`${t.id} → ${got}`);
      }
      // Never a stranger; every nested type of a container found.
      expect(wrong).toEqual([]);
      for (const t of model.types.filter((x) => x.qualifiedName.includes(".Messages"))) expect(index.afterOf(t.id), t.id).toBe(ids.get(t.id));
      const afters = c.types.matched.map((p) => p.after);
      expect(new Set(afters).size).toBe(afters.length);
      // A raised pair sits in a sure district, at the same place, without doubts.
      for (const p of c.types.matched) {
        if (!p.match.evidence.includes("district")) continue;
        expect(p.match.doubts ?? []).toEqual([]);
        if (p.match.confidence === "high") expect(p.after).toBe(ids.get(p.before));
      }
      // The city: no lot twice, and the same lots as before.
      const old = buildCity(model);
      const now = buildCity(after, { plan: followPlan(old.plan, index) });
      expect(siblingConflicts(now.city)).toBe(0);
      expect(checkCity(now.city).filter((i) => i.level === "error")).toEqual([]);
      const a = lotsById(old.city);
      const b = lotsById(now.city);
      for (const t of model.types) if (index.afterOf(t.id) !== undefined) expect(b.get(index.afterOf(t.id)!), t.id).toBe(a.get(t.id));
      expect(JSON.stringify(compareModels(shuffled(model, seed), shuffled(after, seed + 7)))).toBe(JSON.stringify(c));
    });
  }
});
