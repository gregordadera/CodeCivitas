// Readers and lens data for AICB 0.5.530.212: refactor list, compiler diagnostics, package audit,
// and the user of an accessor in the chain of why code is used.
import { describe, expect, it } from "vitest";
import {
  auditLens,
  checkModel,
  diagnosticsLens,
  exportIncludeFor,
  modelEvidence,
  readDiagnostics,
  readPackageAudit,
  readReachedVia,
  readRefactorPriority,
  readVulnerabilities,
  refactorList,
  witnessChain,
  witnessIndex,
  worstSeverity,
  EXPORT_INCLUDE,
  type Model,
} from "../src/index.js";
import { readJson } from "./helpers.js";

const example = () => readJson<Model>("schema/examples/cycles.model.json");
const INVOICE = "t:Shop.Web|Shop.Web.Billing.Invoice";

describe("the example with the parts of AICB 0.5.530.212", () => {
  it("passes checkModel", () => {
    expect(checkModel(example())).toEqual([]);
  });

  it("asks for refactorPriority and packageAudit, diagnostics only on request", () => {
    expect(EXPORT_INCLUDE).toEqual(expect.arrayContaining(["refactorPriority", "packageAudit"]));
    expect(EXPORT_INCLUDE).not.toContain("diagnostics");
    expect(exportIncludeFor({ diagnostics: true }).slice(-1)).toEqual(["diagnostics"]);
    expect(exportIncludeFor({ testedBy: true, diagnostics: true }).slice(-2)).toEqual(["testedBy", "diagnostics"]);
  });

  it("is counted by modelEvidence", () => {
    const e = modelEvidence(example());
    expect(e.refactor).toEqual({ listed: 2, candidates: 2 });
    expect(e.diagnostics).toEqual({ verdict: "complete", counts: { errors: 2, warnings: 1, infos: 0 }, types: 1 });
    expect(e.audit).toEqual({ audited: 1, notChecked: 1, findings: 2, bySeverity: { low: 0, moderate: 0, high: 1, critical: 1 } });
  });
});

describe("refactor list", () => {
  it("resolves each member to its building and keeps the provider's order", () => {
    // A member the model does not list (the example has none: it passes --strict) keeps its rank, without a building.
    const m = example();
    m.analyses!.refactorPriority!.items!.push({ member: "m:Shop.Web|Shop.Web.Gone.Method()", complexity: 2, parameters: 0, testState: "unknown", why: ["unfollowedAccessor"] });
    m.analyses!.refactorPriority!.candidates = 3;
    const r = refactorList(m)!;
    expect(r.candidates).toBe(3);
    expect(r.entries.map((x) => [x.rank, x.type, x.name, x.testState])).toEqual([
      [1, INVOICE, "Pay", "indirect"],
      [2, "t:Shop.Web|Shop.Web.OrdersController", "Cancel", "none"],
      [3, null, null, "unknown"],
    ]);
    expect(r.byType).toEqual({ [INVOICE]: [1], "t:Shop.Web|Shop.Web.OrdersController": [2] });
  });

  it("drops foreign items and says nothing without the analysis", () => {
    const m = example();
    m.analyses!.refactorPriority!.items!.push({ member: "", complexity: 1, testState: "none" }, { member: "m:x", complexity: -1, testState: "none" });
    expect(readRefactorPriority(m)).toHaveLength(2);
    delete m.analyses!.refactorPriority;
    expect(refactorList(m)).toBeNull();
  });
});

describe("compiler diagnostics", () => {
  it("counts per building and places the listed items on the innermost type", () => {
    const d = diagnosticsLens(example())!;
    expect(d.verdict).toBe("complete");
    expect(d.counts).toEqual({ errors: 2, warnings: 1, infos: 0 });
    expect(d.byType).toEqual({ [INVOICE]: { errors: 1, warnings: 1, infos: 0 } });
    expect(d.itemsByType[INVOICE]!.map((i) => i.id)).toEqual(["CS0103", "CS0168"]);
    expect(d.outside).toEqual([]);
    expect(d.unlocated).toMatchObject({ errors: 1, items: [{ id: "CS1705" }] });
  });

  it("keeps notRun apart from no errors", () => {
    const m = example();
    m.analyses!.diagnostics = { version: 1, verdict: "notRun", reason: "The session was restored from a snapshot.", errorCount: 0, warningCount: 0, infoCount: 0 };
    const d = diagnosticsLens(m)!;
    expect(d).toMatchObject({ verdict: "notRun", counts: null, byType: {}, reason: "The session was restored from a snapshot." });
    expect(modelEvidence(m).diagnostics).toEqual({ verdict: "notRun", counts: null, types: 0, reason: "The session was restored from a snapshot." });
    m.analyses!.diagnostics = { version: 1, verdict: "somethingNew", errorCount: 1, warningCount: 0, infoCount: 0 };
    expect(readDiagnostics(m)!.verdict).toBe("inconclusive");
    delete m.analyses!.diagnostics;
    expect(diagnosticsLens(m)).toBeNull();
  });
});

describe("package audit", () => {
  it("lists direct and transitive findings per city, worst first, and what was not audited", () => {
    const a = auditLens(example())!;
    expect(a.byProject["p:Shop.Web"]!.map((f) => [f.name, f.direct, f.worst])).toEqual([
      ["System.Text.RegularExpressions", false, "critical"],
      ["Newtonsoft.Json", true, "high"],
    ]);
    expect(a.worstByProject).toEqual({ "p:Shop.Web": "critical" });
    expect(a.notChecked).toEqual(["p:Shop.Tests"]);
  });

  it("reads only the audit of references version 3 and drops unknown severities", () => {
    expect(readVulnerabilities([{ severity: "high" }, { severity: "severe" }, { advisoryUrl: "x" }])).toEqual([{ severity: "high" }]);
    expect(worstSeverity([{ severity: "low" }, { severity: "moderate" }])).toBe("moderate");
    expect(worstSeverity([])).toBeNull();
    const m = example();
    m.analyses!.references!.version = 2;
    expect(readPackageAudit(m)).toBeNull();
    expect(auditLens(m)).toBeNull();
  });
});

describe("why used: the user of an accessor", () => {
  it("follows userNode to the member the accessor belongs to", () => {
    const m = example();
    const chain = witnessChain(witnessIndex(m), "m:Shop.Web|Shop.Web.Billing.Ledger.Record(Shop.Web.Billing.Invoice)")!;
    expect(chain.steps.map((s) => s.id)).toEqual([
      "m:Shop.Web|Shop.Web.Billing.Ledger.Record(Shop.Web.Billing.Invoice)",
      "m:Shop.Web|Shop.Web.Billing.Invoice.Amount",
      "m:Shop.Web|Shop.Web.OrdersController.Get(int)",
    ]);
    expect(chain.end).toBe("root");
    expect(chain.steps[0]!.via).toMatchObject({ kind: "user", userForm: "accessor" });
  });

  it("ends at the user as before when userNode names no node of the model", () => {
    const m = example();
    const record = m.members!.find((x) => x.id.includes("Ledger.Record"))!;
    record.reachedVia = { kind: "user", user: "Shop.Web.Billing.Invoice.Amount.get", userForm: "accessor", userNode: "m:gone" };
    const chain = witnessChain(witnessIndex(m), record.id)!;
    expect(chain).toMatchObject({ end: "user", user: "Shop.Web.Billing.Invoice.Amount.get" });
    expect(chain.steps).toHaveLength(1);
    expect(readReachedVia({ kind: "user", userNode: "m:a", userForm: "Bad form" })).toEqual({ kind: "user", userNode: "m:a" });
  });
});
