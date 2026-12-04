// look for AICB 0.5.530.210 and .211, and writing the domain map.
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { namespaceId, type Model } from "@codecivitas/core";
import type { ModelProvider } from "@codecivitas/provider-aicb";
import { evidenceLines } from "../src/evidence-look.js";
import { factLines, selectionFactLines } from "../src/facts-look.js";
import { domainRulesCall, writeDomainRules } from "../src/domain-rules.js";

const example = (): Model => JSON.parse(readFileSync(fileURLToPath(new URL("../../../schema/examples/cycles.model.json", import.meta.url)), "utf8")) as Model;
const facts = (): Model => JSON.parse(readFileSync(fileURLToPath(new URL("../../../schema/examples/facts.model.json", import.meta.url)), "utf8")) as Model;
const label = (m: Model) => (id: string) => [...m.types, ...m.members!].find((n) => n.id === id)?.name ?? id;
const BILLING = namespaceId("p:Shop.Web", "Shop.Web.Billing");

describe("what look says about the analyses of AICB 0.5.530.211", () => {
  it("one short line per analysis, after the lines", () => {
    const m = example();
    const lines = factLines(m);
    expect(lines).toEqual([
      "Type cycles: 1 over 3 types, the largest of 3. The lens architecture counts them otherwise: it merges nested types into their outer type and leaves tests apart.",
      "Method kinds by name (a hint, not read from the body): 2 command, 2 query, 1 predicate of 5 methods with a kind.",
      "Entrances: 3 controller actions; 1 requires authorization, 1 allows anonymous callers, 1 unknown (no attribute says; a base class or a global policy may still require it).",
      "Tests per building: 2 tests reach 1 type and 1 member (at most 2 listed each); from recorded calls, no test was run.",
      "Refactor list: 3 complex methods no test aims at, by complexity (3 down to 2); first Pay (it runs under tests that do not aim at it).",
      "Compiler (in memory, no build): 2 errors, 1 warning, 0 infos: 2 on 1 type, 1 on no type.",
      "Vulnerable packages: 2 (worst severity: 1 critical, 1 high), direct and transitive; 1 project not audited.",
      expect.stringMatching(/^Domain map: 2 rules give 3 of 5 types a domain\. To change it, call apply_solution_config with sessionId \(the solution\) and domainRulesJson/),
    ]);
    expect(evidenceLines(m).slice(-lines.length)).toEqual(lines);
  });

  it("names the call when the provider knows a map but the solution has none", () => {
    const m = example();
    m.analyses!.semantics!.domainRules = [];
    expect(factLines(m).at(-1)).toMatch(/^No domain map yet: to give districts a business domain, call apply_solution_config with sessionId \(the solution\) and domainRulesJson, e\.g\. '\[/);
  });

  it("keeps a compiler run that did not happen apart from no errors, and names a clean audit", () => {
    const m = example();
    m.analyses!.diagnostics = { version: 1, verdict: "notRun", reason: "The session was restored from a snapshot." };
    for (const p of m.projects) { delete p.vulnerablePackages; for (const k of p.packages ?? []) delete k.vulnerabilities; }
    const lines = factLines(m);
    expect(lines).toContain('Compiler diagnostics were not run: The session was restored from a snapshot. That is not "no errors": nothing was compiled.');
    expect(lines).toContain("Package audit: no known vulnerabilities in 1 audited project; 1 project not audited.");
    m.analyses!.references!.audit!.audited = 0;
    expect(factLines(m)).toContain("Package audit: no project could be audited (no restore output with audit data), so nothing is known about vulnerable packages.");
  });

  it("says when no entrance carries an authorization attribute", () => {
    const m = example();
    for (const x of m.members!) delete x.authorization;
    expect(factLines(m)[2]).toBe("Entrances: 3 controller actions; none carries [Authorize] or [AllowAnonymous], so whether a caller must be authorized is not known (a base class or a global policy may require it).");
  });

  it("stays as it was for a model of before", () => {
    expect(factLines(facts())).toEqual([]);
    const m = example();
    for (const k of ["cycles", "returnsSemantic", "attributes", "testedBy", "semantics", "refactorPriority", "diagnostics", "references"] as const) delete m.analyses![k];
    expect(factLines(m)).toEqual([]);
  });

  it("says how many diagnostics come from out-of-date restore output, which dotnet restore clears", () => {
    const m = example();
    const d = m.analyses!.diagnostics!;
    d.staleRestore = [{ project: "Shop.Web", packages: ["xunit 2.9.3: the restore has [2.9.2, )"] }];
    d.inStaleRestore = { errors: 2, warnings: 1, infos: 0 };
    expect(factLines(m).find((l) => l.startsWith("Compiler"))).toBe(
      "Compiler (in memory, no build): 2 errors, 1 warning, 0 infos: 2 on 1 type, 1 on no type. All of them come from out-of-date restore output in 1 project (a package version differs from the project file), likely not errors of the code: dotnet restore clears them.",
    );
    const some = example();
    some.analyses!.diagnostics!.staleRestore = [{ project: "Shop.Web", packages: [] }];
    some.analyses!.diagnostics!.inStaleRestore = { errors: 1, warnings: 0, infos: 0 };
    expect(factLines(some).find((l) => l.startsWith("Compiler"))).toContain(" 1 of them (1 error) comes from out-of-date restore output in 1 project");
  });

  it("names only a closed path through the selected type", () => {
    const m = example();
    expect(selectionFactLines(m, ["t:Shop.Web|Shop.Web.Billing.Ledger"], label(m))[0]).toBe("Ledger stands in a type cycle of 3 types: Ledger → Invoice → Payment → Ledger.");
    // A provider's path that misses the selected type (it runs through the first type of the cycle): one is found.
    const short = example();
    short.analyses!.cycles!.types![0]!.cycle = ["t:Shop.Web|Shop.Web.Billing.Invoice"];
    expect(selectionFactLines(short, ["t:Shop.Web|Shop.Web.Billing.Ledger"], label(short))[0]).toBe("Ledger stands in a type cycle of 3 types: Ledger → Invoice → Payment → Ledger.");
    const none = example();
    none.analyses!.cycles!.types![0]!.cycle = ["t:Shop.Web|Shop.Web.Billing.Invoice"];
    none.edges = none.edges.filter((e) => e.from !== "t:Shop.Web|Shop.Web.Billing.Ledger");
    expect(selectionFactLines(none, ["t:Shop.Web|Shop.Web.Billing.Ledger"], label(none))[0]).toBe("Ledger stands in a type cycle of 3 types.");
  });

  it("says per selection the cycle, the domain, the tests and the entrance", () => {
    const m = example();
    expect(selectionFactLines(m, ["t:Shop.Web|Shop.Web.Billing.Invoice"], label(m))).toEqual([
      "Invoice stands in a type cycle of 3 types: Invoice → Payment → Ledger → Invoice.",
      "Domain of Invoice: Billing (from the domain map, rule namespace=Shop.Web.Billing).",
      "Tests that reach Invoice: 2 of 3 tests (Totals, Pays).",
      "Compiler on Invoice: 1 error, 1 warning, 0 infos (first: CS0103 line 20: The name 'rate' does not exist in the current context).",
    ]);
    expect(selectionFactLines(m, ["m:Shop.Web|Shop.Web.OrdersController.Status()"], label(m))).toEqual(["Status is an entrance (HttpGet, action, GET status); allows anonymous callers."]);
    expect(selectionFactLines(m, ["m:Shop.Web|Shop.Web.OrdersController.Cancel(int)"], label(m))).toEqual([
      "Cancel is number 2 of the refactor list: complexity 2, no test reaches it.",
      "Cancel is an entrance (action); authorization unknown (no attribute says).",
    ]);
    expect(selectionFactLines(m, [], label(m))).toEqual([]);
    expect(selectionFactLines(facts(), [facts().types[0]!.id], label(facts()))).toEqual([]);
  });
});

describe("writing the domain map", () => {
  const picks = [{ node: BILLING, domain: "Invoicing" }];

  it("way 2: the provider writes the whole map, then the solution is analysed again", async () => {
    const calls: [string, string][] = [];
    const provider = {
      applyDomainRules: async (solution: string, json: string) => {
        calls.push([solution, json]);
        return { domainRuleCount: 2, sidecarPath: "C:/repo/Shop.aicb.json" };
      },
    } as unknown as ModelProvider;
    let again = 0;
    const r = await writeDomainRules({ solution: "C:/repo/Shop.sln", model: example(), provider: async () => provider, reanalyse: () => (again++, null) }, picks);
    expect(calls).toEqual([
      ["C:/repo/Shop.sln", '[{"project":"Shop.Tests","domain":"Tests"},{"namespace":"Shop.Web.Billing","project":"Shop.Web","domain":"Invoicing"}]'],
    ]);
    expect(r).toMatchObject({ written: true, count: 2, sidecarPath: "C:/repo/Shop.aicb.json", refused: [] });
    expect(r.message).toBe("The domain map holds 2 rules (C:/repo/Shop.aicb.json, commit it with the solution); the solution is analysed again to bring the domains.");
    expect(again).toBe(1);
  });

  it("way 2: says why the analysis does not start at once, and passes a failure on", async () => {
    const ok = { applyDomainRules: async () => ({ domainRuleCount: 0 }) } as unknown as ModelProvider;
    const r = await writeDomainRules({ solution: "S.sln", model: example(), provider: async () => ok, reanalyse: () => "A new analysis runs already; it has every change saved before it started." }, [{ node: "p:Shop.Tests", domain: null }]);
    expect(r.message).toBe("The domain map was removed; a new analysis runs already; it has every change saved before it started.");
    const bad = { applyDomainRules: async () => { throw new Error("AICB said no."); } } as unknown as ModelProvider;
    const f = await writeDomainRules({ solution: "S.sln", model: example(), provider: async () => bad }, picks);
    expect(f).toMatchObject({ written: false, message: "The domain map was not written: AICB said no." });
  });

  it("way 1: names the call for the agent and writes nothing", async () => {
    const r = await writeDomainRules({ solution: "C:/repo/Shop.sln", model: example(), provider: null }, picks);
    expect(r.written).toBe(false);
    expect(r.call).toBe(domainRulesCall("C:/repo/Shop.sln", r.json));
    expect(r.call).toMatch(/^apply_solution_config \{"sessionId":"C:\/repo\/Shop.sln","domainRulesJson":"\[\{\\"project\\":\\"Shop.Tests\\"/);
    expect(r.call).not.toMatch(/export/);
    expect(r.message).toBe(`The agent writes the domain map with its provider: ${r.call}. Then it analyses again (export_model). The agent's next look names both calls.`);
  });

  it("writes nothing when the model does not show the map it would change", async () => {
    const m = example();
    m.analyses!.semantics!.version = 1;
    const provider = { applyDomainRules: async () => { throw new Error("must not be called"); } } as unknown as ModelProvider;
    const r = await writeDomainRules({ solution: "S.sln", model: m, provider: async () => provider }, picks);
    expect(r.written).toBe(false);
    expect(r.message).toMatch(/does not carry the solution's domain map/);
    expect((await writeDomainRules({ solution: null, model: example(), provider: null }, picks)).message).toMatch(/^No solution is open/);
  });
});
