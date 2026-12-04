// Readers and lens data for AICB 0.5.530.210 and .211: domain map, external files, cycles,
// method kinds, attributes and authorization, tests per building.
import { describe, expect, it } from "vitest";
import {
  buildCity,
  checkModel,
  computeTypeCycles,
  cycleOfType,
  domainLens,
  domainRulesFor,
  domainRulesJson,
  encodeCity,
  exportIncludeFor,
  externalFiles,
  matchDomainRule,
  methodKindClass,
  methodKinds,
  modelEvidence,
  namespaceId,
  previewDomains,
  readAttributes,
  readAuthorization,
  readCycles,
  readDomainRules,
  readReturnsSemantic,
  readTestedBy,
  securityLens,
  testedByLens,
  testedByTotal,
  testsCountText,
  testsNotMembers,
  typeCycles,
  EXPORT_INCLUDE,
  EXPORT_PARTS,
  type DomainRule,
  type Model,
} from "../src/index.js";
import { readJson } from "./helpers.js";

const example = () => readJson<Model>("schema/examples/cycles.model.json");
const INVOICE = "t:Shop.Web|Shop.Web.Billing.Invoice";
const LEDGER = "t:Shop.Web|Shop.Web.Billing.Ledger";
const PAYMENT = "t:Shop.Web|Shop.Web.Billing.Payment";
const CONTROLLER = "t:Shop.Web|Shop.Web.OrdersController";

describe("the example of AICB 0.5.530.211", () => {
  it("passes checkModel", () => {
    expect(checkModel(example())).toEqual([]);
  });

  it("is counted by modelEvidence", () => {
    const e = modelEvidence(example());
    expect(e.domainMap).toEqual({ rules: 2, types: 3 });
    expect(e.externalFiles).toBe(1);
    expect(e.cycles).toEqual({ count: 1, types: 3, largest: 3 });
    expect(e.returnsSemantic).toEqual({ query: 2, command: 2, predicate: 1 });
    expect(e.attributes).toEqual({ types: 1, members: 5, required: 1, anonymous: 1 });
    expect(e.testedBy).toEqual({ types: 1, members: 1, cap: 2, capped: 1 });
  });

  it("an old model says none of it", () => {
    const m = example();
    delete m.analyses;
    const e = modelEvidence(m);
    expect([e.domainMap, e.cycles, e.returnsSemantic, e.attributes, e.testedBy]).toEqual([null, null, null, null, null]);
  });
});

describe("readers", () => {
  it("reads the domain map of semantics version 2 only", () => {
    const m = example();
    expect(readDomainRules(m)).toEqual([
      { namespace: "Shop.Web.Billing", domain: "Billing", rule: "namespace=Shop.Web.Billing" },
      { project: "Shop.Tests", domain: "Tests", rule: "project=Shop.Tests" },
    ]);
    m.analyses!.semantics!.domainRules = [{ domain: "X" } as DomainRule, { namespace: "A", domain: "" }, { namespace: "A", domain: "Y" }, 7 as unknown as DomainRule];
    expect(readDomainRules(m)).toEqual([{ namespace: "A", domain: "Y" }]);
    delete m.analyses!.semantics!.domainRules;
    expect(readDomainRules(m)).toEqual([]);
    m.analyses!.semantics!.version = 1;
    expect(readDomainRules(m)).toBeNull();
  });

  it("reads external files and notMembers as a number", () => {
    const m = example();
    expect([...externalFiles(m)]).toHaveLength(1);
    expect(testsNotMembers(m)).toBe(12);
    m.analyses!.tests!.notMembers = "Constructors are not judged.";
    expect(testsNotMembers(m)).toBeNull();
  });

  it("reads cycles and drops foreign ones", () => {
    const m = example();
    expect(readCycles(m)).toHaveLength(1);
    m.analyses!.cycles!.types!.push(
      { nodes: [INVOICE, "t:x"], cycle: [] }, // overlaps the first
      { nodes: ["t:a"], cycle: ["t:a"] }, // one node
      { nodes: ["t:a", "t:b"], cycle: ["t:b", "t:a"] }, // path not from nodes[0]: kept, path not known
    );
    const read = readCycles(m)!;
    expect(read.map((c) => c.nodes)).toEqual([[INVOICE, LEDGER, PAYMENT], ["t:a", "t:b"]]);
    expect(read[1]!.cycle).toEqual([]);
    delete m.analyses!.cycles;
    expect(readCycles(m)).toBeNull();
  });

  it("reads method kinds, attributes, authorization and tests as written", () => {
    expect(readReturnsSemantic("query")).toBe("query");
    expect(readReturnsSemantic("newKind")).toBe("newKind");
    expect(readReturnsSemantic("Not a kind")).toBeNull();
    expect(readReturnsSemantic(3)).toBeNull();
    expect(readAttributes([{ name: "Fact" }, { full: "X" }, { name: "Route", args: "\"a\"" }, { name: "Long", args: "x".repeat(500) }])).toEqual([
      { name: "Fact" },
      { name: "Route", args: "\"a\"" },
      { name: "Long" },
    ]);
    expect(readAuthorization({ effective: "required", from: "type" })).toEqual({ effective: "required", from: "type" });
    expect(readAuthorization({ effective: "anonymous", from: "base" })).toEqual({ effective: "anonymous" });
    expect(readAuthorization({ effective: "open" })).toBeNull();
    expect(readTestedBy([{ testType: "t:T", testMethod: "m:T.A()", reason: "invokes-via" }, { testType: "t:T", testMethod: "m:T.B()", reason: "Bad reason" }, { testMethod: "m:T.C()", reason: "invokes" }])).toEqual([
      { testType: "t:T", testMethod: "m:T.A()", reason: "invokes-via" },
    ]);
    expect(testedByTotal({ testedBy: [{ testType: "t:T", testMethod: "m:T.A()", reason: "invokes" }], testedByTotal: 0 })).toBe(1);
    expect(testedByTotal({ testedBy: [{ testType: "t:T", testMethod: "m:T.A()", reason: "invokes" }], testedByTotal: 37 })).toBe(37);
  });
});

describe("export parts", () => {
  it("asks for cycles, method kinds and attributes, testedBy only on request", () => {
    expect(EXPORT_PARTS).toContain("testedBy");
    expect(EXPORT_INCLUDE).toEqual(expect.arrayContaining(["cycles", "returnsSemantic", "attributes"]));
    expect(EXPORT_INCLUDE).not.toContain("testedBy");
    expect(exportIncludeFor()).toEqual([...EXPORT_INCLUDE]);
    expect(exportIncludeFor({ testedBy: true })).toEqual([...EXPORT_INCLUDE, "testedBy"]);
  });
});

describe("lens Cycles", () => {
  it("takes the provider's cycles, per city and per building", () => {
    const c = typeCycles(example());
    expect(c.source).toBe("provider");
    expect(c.cycles).toHaveLength(1);
    expect(c.cycles[0]).toMatchObject({ types: [INVOICE, LEDGER, PAYMENT], path: [INVOICE, PAYMENT, LEDGER], projects: ["p:Shop.Web"], relations: 3, nested: false });
    expect(c.typesInCycles).toBe(3);
    expect(c.largest).toBe(3);
    expect(c.byCity).toEqual({ "p:Shop.Web": [0] });
    expect(cycleOfType(c, LEDGER)).toBe(c.cycles[0]);
    expect(cycleOfType(c, CONTROLLER)).toBeNull();
  });

  it("computes the same cycles from the relations of a model without the analysis", () => {
    const m = example();
    const given = typeCycles(m);
    delete m.analyses!.cycles;
    const computed = typeCycles(m);
    expect(computed.source).toBe("computed");
    // The relation only a cref makes (Ledger → OrdersController) would close a ring of four; it is no relation.
    expect({ ...computed, source: "provider" }).toEqual(given);
  });

  it("marks a cycle of a type and its nested types and leaves self-relations out", () => {
    const m = example();
    delete m.analyses!.cycles;
    const outer = m.types[0]!;
    m.types.push({ ...outer, id: "t:Shop.Web|Shop.Web.OrdersController.Row", name: "Row", qualifiedName: "Shop.Web.OrdersController.Row", outer: outer.id });
    m.edges.push(
      { from: outer.id, to: "t:Shop.Web|Shop.Web.OrdersController.Row", kind: "use", count: 1 },
      { from: "t:Shop.Web|Shop.Web.OrdersController.Row", to: outer.id, kind: "use", count: 1 },
      { from: outer.id, to: outer.id, kind: "call", count: 1 },
    );
    const c = typeCycles(m);
    expect(c.cycles.map((x) => [x.types.length, x.nested])).toEqual([[3, false], [2, true]]);
  });

  it("finds a ring of 100,000 types without running out of stack", () => {
    const n = 100_000;
    const types = Array.from({ length: n }, (_, i) => ({ id: `t:${String(i).padStart(6, "0")}`, project: "p:A", outer: null }));
    const edges = types.map((t, i) => ({ from: t.id, to: types[(i + 1) % n]!.id, kind: "call", count: 1 }));
    const [ring] = computeTypeCycles({ types, edges } as unknown as Model);
    expect(ring!.types).toHaveLength(n);
    expect(ring!.path).toHaveLength(n);
    expect(ring!.relations).toBe(n);
    expect(ring!.edges).toHaveLength(50);
  });
});

const BILLING = namespaceId("p:Shop.Web", "Shop.Web.Billing");

describe("lens Domain", () => {
  it("gives each building its domain and each district and city the dominant one", () => {
    const d = domainLens(example())!;
    expect(d.byType[INVOICE]).toEqual({ value: "Billing", source: "rule", rule: "namespace=Shop.Web.Billing" });
    expect(d.byType[PAYMENT]).toEqual({ value: "Payments", source: "explicit" });
    expect(d.byType[CONTROLLER]).toBeUndefined();
    expect(d.values).toEqual([{ value: "Billing", types: 2 }, { value: "Payments", types: 1 }, { value: "Tests", types: 1 }]);
    const billing = d.districts[namespaceId("p:Shop.Web", "Shop.Web.Billing")]!;
    expect(billing).toMatchObject({ dominant: "Billing", withDomain: 3, types: 3 });
    expect(billing.share).toBeCloseTo(2 / 3);
    // A district counts the types below it as well; the controller has none.
    expect(d.districts[namespaceId("p:Shop.Web", "Shop.Web")]).toMatchObject({ dominant: "Billing", withDomain: 3, types: 4, share: 0.5 });
    expect(d.cities["p:Shop.Tests"]).toMatchObject({ dominant: "Tests", share: 1 });
  });

  it("derives no domain, and says nothing without semantics", () => {
    const m = example();
    for (const t of m.types) delete t.domain;
    m.types[0]!.domainExplicitlyNone = true;
    const d = domainLens(m)!;
    expect(d.byType).toEqual({});
    expect(d.explicitlyNone).toEqual([CONTROLLER]);
    expect(d.cities["p:Shop.Web"]).toMatchObject({ dominant: null, share: 0, withDomain: 0, types: 4 });
    delete m.analyses;
    expect(domainLens(m)).toBeNull();
  });

  it("matches rules like the provider: segment boundaries, longest prefix, project at a tie, then the first", () => {
    const rules: DomainRule[] = [
      { namespace: "Shop", domain: "A" },
      { namespace: "Shop.Billing", domain: "B" },
      { namespace: "Shop.Billing", project: "Shop", domain: "C" },
      { namespace: "Shop.Billing", project: "Shop", domain: "D" },
      { project: "Other", domain: "E" },
    ];
    expect(matchDomainRule(rules, "Shop", "Shop.Billing.Invoices")).toBe(2);
    expect(matchDomainRule(rules, "Lib", "Shop.Billing")).toBe(1);
    expect(matchDomainRule(rules, "Lib", "Shop.BillingX")).toBe(0);
    expect(matchDomainRule(rules, "Lib", "Shopping")).toBe(-1);
    // A project rule is a prefix of length 0: any namespace rule that matches wins over it.
    expect(matchDomainRule(rules, "Other", "Shop.Web")).toBe(0);
    expect(matchDomainRule(rules, "Other", "Elsewhere")).toBe(4);
    expect(matchDomainRule([{ project: "Other", domain: "E" }, { namespace: "", domain: "F" } as DomainRule], "Other", "")).toBe(0);
  });

  it("previews a map; an author's tag wins", () => {
    const m = example();
    const preview = previewDomains(m, [{ project: "Shop.Web", domain: "Shop" }]);
    expect(preview.get(CONTROLLER)).toEqual({ value: "Shop", rule: 0 });
    expect(preview.get(INVOICE)).toEqual({ value: "Shop", rule: 0 });
    expect(preview.has(PAYMENT)).toBe(false);
  });

  it("turns domains per district and city into the provider's map", () => {
    const m = example();
    const base = readDomainRules(m)!;
    const { rules, refused } = domainRulesFor(
      m,
      [
        { node: BILLING, domain: "  Invoicing " },
        { node: "p:Shop.Web", domain: "Shop" },
        { node: "p:Shop.Tests", domain: null },
        { node: namespaceId("p:Shop.Web", ""), domain: "Root" },
        { node: "t:Shop.Web|Shop.Web.OrdersController", domain: "Orders" },
        { node: "p:Shop.Web", domain: "x".repeat(61) },
      ],
      base,
    );
    // The base rule of the namespace without a project covers only types of Shop.Web: the district pick replaces it.
    expect(rules).toEqual([
      { project: "Shop.Web", domain: "Shop" },
      { namespace: "Shop.Web.Billing", project: "Shop.Web", domain: "Invoicing" },
    ]);
    expect(refused).toEqual([
      { node: namespaceId("p:Shop.Web", ""), reason: "unknown" },
      { node: "t:Shop.Web|Shop.Web.OrdersController", reason: "unknown" },
      { node: "p:Shop.Web", reason: "tooLong" },
    ]);
    expect(domainRulesJson(rules)).toBe('[{"project":"Shop.Web","domain":"Shop"},{"namespace":"Shop.Web.Billing","project":"Shop.Web","domain":"Invoicing"}]');
    expect(domainRulesJson([])).toBe("[]");
    expect(previewDomains(m, rules).get(INVOICE)).toEqual({ value: "Invoicing", rule: 1 });
  });

  it("keeps a namespace rule without a project that covers types of another project as well", () => {
    const m = example();
    m.types.push({ ...m.types[4]!, id: "t:Shop.Tests|Shop.Web.Billing.Fake", ns: "Shop.Web.Billing", name: "Fake", qualifiedName: "Shop.Web.Billing.Fake" });
    const { rules } = domainRulesFor(m, [{ node: BILLING, domain: null }], readDomainRules(m)!);
    expect(rules).toEqual([
      { namespace: "Shop.Web.Billing", domain: "Billing" },
      { project: "Shop.Tests", domain: "Tests" },
    ]);
  });
});

describe("lens Method kind", () => {
  it("tallies reading, writing and other floors per building, test projects left out", () => {
    const k = methodKinds(example())!;
    expect(k.source).toBe("inferred");
    expect(k.byMember["m:Shop.Web|Shop.Web.OrdersController.Get(int)"]).toBe("query");
    expect(k.byType[CONTROLLER]).toEqual({ reading: 1, writing: 1, other: 0, unlabelled: 1, methods: 3 });
    expect(k.byType[PAYMENT]).toEqual({ reading: 1, writing: 0, other: 0, unlabelled: 0, methods: 1 });
    expect(k.byType["t:Shop.Tests|Shop.Tests.InvoiceTests"]).toBeUndefined();
    expect(k.values.map((v) => [v.value, v.members, v.class])).toEqual([["command", 2], ["query", 2], ["predicate", 1]].map(([v, n]) => [v, n, methodKindClass(v as string)]));
    expect(methodKindClass("factory")).toBe("other");
    expect(methodKindClass("somethingNew")).toBe("other");
  });

  it("says nothing without the analysis", () => {
    const m = example();
    delete m.analyses!.returnsSemantic;
    expect(methodKinds(m)).toBeNull();
  });
});

describe("lens Security", () => {
  it("lists the entrances with their access; unknown stays apart from anonymous", () => {
    const s = securityLens(example())!;
    expect(s.attributesRead).toBe(true);
    expect(s.entrances).toEqual([
      { member: "m:Shop.Web|Shop.Web.OrdersController.Get(int)", type: CONTROLLER, access: "required", from: "member", by: ["HttpGet", "action"], verbs: ["GET"], route: "{id}" },
      { member: "m:Shop.Web|Shop.Web.OrdersController.Status()", type: CONTROLLER, access: "anonymous", from: "member", by: ["HttpGet", "action"], verbs: ["GET"], route: "status" },
      { member: "m:Shop.Web|Shop.Web.OrdersController.Cancel(int)", type: CONTROLLER, access: "unknown", by: ["action"], verbs: [] },
    ]);
    expect(s.totals).toEqual({ required: 1, anonymous: 1, unknown: 1 });
    expect(s.byType).toEqual({ [CONTROLLER]: { required: 1, anonymous: 1, unknown: 1 } });
  });

  it("without attributes every access is unknown; without attributes and use there is no lens", () => {
    const m = example();
    delete m.analyses!.attributes;
    for (const x of m.members!) delete x.authorization;
    const s = securityLens(m)!;
    expect(s.attributesRead).toBe(false);
    expect(s.totals.unknown).toBe(3);
    delete m.analyses!.usage;
    expect(securityLens(m)).toBeNull();
  });
});

describe("lens Tests per building", () => {
  it("shows the cap", () => {
    const t = testedByLens(example())!;
    expect(t.cap).toBe(2);
    expect(t.byType[INVOICE]).toMatchObject({ total: 3, capped: true });
    expect(testsCountText(t.byType[INVOICE]!)).toBe("2 of 3 tests");
    expect(testsCountText(t.byMember["m:Shop.Web|Shop.Web.Billing.Invoice.Total()"]!)).toBe("1 test");
    const m = example();
    delete m.analyses!.testedBy;
    expect(testedByLens(m)).toBeNull();
  });
});

describe("old models", () => {
  it("the new fields leave the city as it is", () => {
    const m = example();
    const strip = structuredClone(m);
    delete strip.analyses!.cycles;
    delete strip.analyses!.returnsSemantic;
    delete strip.analyses!.attributes;
    delete strip.analyses!.testedBy;
    for (const n of [...strip.types, ...strip.members!]) {
      delete n.attributes;
      delete n.testedBy;
      delete n.testedByTotal;
      delete (n as { returnsSemantic?: string }).returnsSemantic;
      delete (n as { authorization?: unknown }).authorization;
    }
    expect(JSON.stringify(encodeCity(buildCity(m).city))).toBe(JSON.stringify(encodeCity(buildCity(strip).city)));
  });
});
