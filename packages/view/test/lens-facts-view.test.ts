// The lenses Domain, Security and Health, the cycles of the analysis in Architecture, the floors by kind and the card
// facts, over the example with the parts of AICB 0.5.530.210 to .213.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  buildCity,
  NodeKind,
  type CityPackage,
  type CodeFacts,
  type DomainRulesAnswer,
  type Model,
  type ModelStatus,
  type ServerMessage,
  type TypeDetails,
  type ViewMessage,
} from "@codecivitas/core";
import { CodeFactsSource, type CodeFactsNote } from "../src/app/code-facts.js";
import { codeFactsOf } from "../../server/src/code-facts.js";
import { setLocale } from "../src/i18n/i18n.js";
import { factLensAvailable, factsMissing, isFactLens, type FactInput } from "../src/app/fact-lens.js";
import {
  domainCard,
  domainChips,
  domainList,
  domainMissing,
  paintDomain,
  searchDomains,
} from "../src/app/domain-lens.js";
import {
  buildingAccess,
  packageAuditLines,
  paintSecurity,
  securityChips,
  securityMissing,
} from "../src/app/security-lens.js";
import { healthChoices, healthMissing, healthViewOf, paintHealth, rankBand } from "../src/app/health-lens.js";
import { analysisCycleOf, analysisCyclesSection } from "../src/app/cycles-facts.js";
import { domainEditor, domainSaveText, draftPicks, ownRule, placeOfNode, refusedText } from "../src/app/domain-edit.js";
import { entrancesView, kindsLine, testClassesLine, testClassShortName, testMethodName, testsView } from "../src/app/card-facts.js";
import { factFloorClass, hasKinds } from "../src/app/floor-facts.js";
import { withTypeFacts } from "../../server/src/details-facts.js";
import { ModelStore } from "../../server/src/store.js";
import { surveyedText } from "../src/app/city-actions.js";
import type { RelationPaint } from "../src/app/relations.js";

const exampleModel = () => JSON.parse(readFileSync(new URL("../../../schema/examples/cycles.model.json", import.meta.url), "utf8")) as Model;
const shopModel = () => JSON.parse(readFileSync(new URL("../../../schema/examples/shop.model.json", import.meta.url), "utf8")) as Model;

/** The city built last by `inputOf`: what `tint` compares a paint with. */
let shown: CityPackage | null = null;

/** The colour a lens gives node `i`, or undefined where it keeps the base colour. */
function tint(paint: RelationPaint, i: number): string | undefined {
  if (!paint.colors || !paint.palette || !shown || paint.colors[i] === shown.color[i]) return undefined;
  return paint.palette[paint.colors[i]!];
}

function inputOf(model: Model, facts: CodeFacts | null = codeFactsOf(model)): FactInput & { city: CityPackage } {
  const city = buildCity(model).city;
  shown = city;
  const byId = new Map<string, number>();
  for (let i = 0; i < city.kind.length; i++) byId.set(city.strings[city.idRef[i]!]!, i);
  return { city, facts, state: facts ? "ready" : "none", indexOf: (id) => byId.get(id) };
}

const INVOICE = "t:Shop.Web|Shop.Web.Billing.Invoice";
const ORDERS = "t:Shop.Web|Shop.Web.OrdersController";

describe("the lens data of a model", () => {
  it("leaves out the relations of a cycle and the kind per member, and is built once per model", () => {
    const m = exampleModel();
    const f = codeFactsOf(m);
    expect(codeFactsOf(m)).toBe(f);
    expect(f.cycles.cycles.every((c) => !("edges" in c))).toBe(true);
    expect(f.methodKinds && "byMember" in f.methodKinds).toBe(false);
    expect([f.domain, f.security, f.refactor, f.diagnostics].every((x) => x !== null)).toBe(true);
  });

  it("is null part by part for a model without them, so no lens shows an empty city", () => {
    const f = codeFactsOf(shopModel());
    expect([f.domain, f.security, f.refactor, f.diagnostics, f.testedBy]).toEqual([null, null, null, null, null]);
    for (const lens of ["domain", "security", "health"] as const) expect(factLensAvailable(lens, f)).toBe(false);
    for (const lens of ["domain", "security", "health"] as const) expect(factLensAvailable(lens, codeFactsOf(exampleModel()))).toBe(true);
    expect(isFactLens("domain") && !isFactLens("architecture")).toBe(true);
  });
});

describe("why a lens has nothing to show", () => {
  it("says the data is on its way, from an older server, or what the model does not carry", () => {
    setLocale("en");
    const base = inputOf(exampleModel());
    expect(factsMissing(base)).toBeNull();
    expect(factsMissing({ ...base, facts: null, state: "pending" })).toMatch(/on its way/);
    expect(factsMissing({ ...base, facts: null, state: "unsupported" })).toMatch(/older/);
    const old = inputOf(shopModel());
    expect(domainMissing(old)).toMatch(/domain/i);
    expect(securityMissing(old)).toMatch(/attributes/);
    expect(healthMissing(old, "refactor")).not.toBeNull();
    expect(healthMissing(old, "compiler")).not.toBeNull();
  });
});

describe("lens Domain", () => {
  it("paints each building in its domain and keeps the city in daylight without data", () => {
    setLocale("en");
    const input = inputOf(exampleModel());
    const paint = paintDomain(input);
    const inv = input.indexOf(INVOICE)!;
    const orders = input.indexOf(ORDERS)!;
    expect(tint(paint, inv)).toBeDefined();
    expect(tint(paint, orders)).toBeUndefined();
    expect(tint(paint, inv)).toBe(tint(paint, input.indexOf("t:Shop.Web|Shop.Web.Billing.Ledger")!));
    expect(tint(paint, inv)).not.toBe(tint(paint, input.indexOf("t:Shop.Web|Shop.Web.Billing.Payment")!));
    expect(paintDomain(input)).toBe(paint);
    expect(domainCard(input, inv)?.join(" ")).toMatch(/Billing/);
    expect(domainChips(input).map((c) => c.text).join(" ")).toBe("3 domains 80 % of types");
    expect(domainList(input)?.rows.length).toBe(3);
  });

  it("previews drafts without the server's answer changing the colours of the city it painted before", () => {
    const input = inputOf(exampleModel());
    const before = paintDomain(input);
    const after = paintDomain(input, { [INVOICE]: "Payments" });
    const pay = input.indexOf("t:Shop.Web|Shop.Web.Billing.Payment")!;
    expect(tint(after, input.indexOf(INVOICE)!)).toBe(tint(after, pay));
    expect(tint(before, input.indexOf(INVOICE)!)).not.toBe(tint(before, pay));
  });

  it("finds a domain by its name, with or without domain:", () => {
    const input = inputOf(exampleModel());
    expect(searchDomains(input.facts, "bill", input.indexOf).map((d) => [d.value, d.nodes.length])).toEqual([["Billing", 2]]);
    expect(searchDomains(input.facts, "domain:Pay", input.indexOf).map((d) => d.value)).toEqual(["Payments"]);
    expect(searchDomains(input.facts, "b", input.indexOf)).toEqual([]);
    expect(searchDomains(null, "Billing", input.indexOf)).toEqual([]);
  });
});

describe("giving a domain in the build plan", () => {
  it("names the place as a rule does and shows its own rule, never the dominant domain, in the field", () => {
    setLocale("en");
    const input = inputOf(exampleModel());
    const billing = input.indexOf("~n:p:Shop.Web|Shop.Web.Billing");
    expect(billing).toBeDefined();
    expect(placeOfNode(input.city, billing!)).toEqual({ project: "Shop.Web", namespace: "Shop.Web.Billing" });
    const rules = input.facts!.domain!.rules;
    expect(ownRule(rules, { project: "Shop.Web", namespace: "Shop.Web.Billing" })?.domain).toBe("Billing");
    const field = domainEditor(input, billing!, new Map(), false)!;
    expect(field).toMatchObject({ value: "Billing", disabled: false });
    expect(domainEditor(input, billing!, new Map([["~n:p:Shop.Web|Shop.Web.Billing", "Accounting"]]), false)?.value).toBe("Accounting");
    expect(domainEditor(input, billing!, new Map(), true)).toMatchObject({ disabled: true });
    expect(domainEditor(input, input.indexOf(INVOICE)!, new Map(), false)).toBeNull();
  });

  it("sends an empty draft as the removal of the place's rule", () => {
    expect(draftPicks(new Map([["a", " Billing "], ["b", ""]]))).toEqual([{ node: "a", domain: "Billing" }, { node: "b", domain: null }]);
  });

  it("says what was written, the call for the agent, and what was not taken", () => {
    setLocale("en");
    const base: DomainRulesAnswer = { written: true, json: "{}", rules: [{ namespace: "A", domain: "X" }], refused: [], count: 1, sidecarPath: "Shop.aicb.json", message: "" };
    expect(domainSaveText(base)).toMatch(/1 rule.*Shop\.aicb\.json.*version control/);
    expect(domainSaveText({ ...base, written: false, call: "apply_solution_config(…)" })).toMatch(/apply_solution_config/);
    expect(domainSaveText({ ...base, written: false, blocked: true })).toMatch(/0\.5\.530\.210/);
    expect(refusedText({ ...base, refused: [{ node: "n1", reason: "tooLong" }] }, () => "Billing")).toMatch(/Billing \(too long/);
    expect(refusedText(base, () => "")).toBeNull();
    setLocale("de");
    expect(domainSaveText(base)).toMatch(/gespeichert/);
    setLocale("en");
  });
});

describe("lens Security", () => {
  it("shows the most open entrance of a building, and unknown is not open", () => {
    expect(buildingAccess({ required: 2, anonymous: 1, unknown: 0 })).toBe("anonymous");
    expect(buildingAccess({ required: 1, anonymous: 0, unknown: 3 })).toBe("unknown");
    expect(buildingAccess({ required: 1, anonymous: 0, unknown: 0 })).toBe("required");
    expect(buildingAccess({ required: 0, anonymous: 0, unknown: 0 })).toBeNull();
  });

  it("paints the controller and leaves buildings without an entrance in daylight", () => {
    setLocale("en");
    const input = inputOf(exampleModel());
    const paint = paintSecurity(input);
    expect(tint(paint, input.indexOf(ORDERS)!)).toBeDefined();
    expect(tint(paint, input.indexOf("t:Shop.Web|Shop.Web.Billing.Ledger")!)).toBeUndefined();
    expect(securityChips(input).length).toBeGreaterThan(0);
  });

  it("names vulnerable packages on the card of their harbour lot, and nothing for a clean one", () => {
    setLocale("en");
    const facts = codeFactsOf(exampleModel());
    const vulnerable = facts.audit?.packages?.find?.(() => true);
    if (vulnerable) expect(packageAuditLines(facts, vulnerable.name).lines.length).toBeGreaterThan(0);
    expect(packageAuditLines(facts, "No.Such.Package")).toEqual({ lines: [] });
    expect(packageAuditLines(null, "Any")).toEqual({ lines: [] });
  });
});

describe("lens Health", () => {
  it("chooses the compiler when it ran, else the refactor list, and offers both", () => {
    setLocale("en");
    const input = inputOf(exampleModel());
    expect(healthViewOf(input.facts, null)).toBe("compiler");
    expect(healthViewOf(input.facts, "refactor")).toBe("refactor");
    expect(healthViewOf({ ...input.facts!, diagnostics: null }, null)).toBe("refactor");
    // The view Coverage is offered too, with why it has nothing without a coverage file.
    expect(healthChoices(input, "compiler").map((c) => [c.view, c.on])).toEqual([["compiler", true], ["refactor", false], ["coverage", false], ["findings", false]]);
    expect(rankBand(1)).toBe(0);
    expect(rankBand(11)).toBe(1);
    expect(rankBand(40)).toBe(2);
  });

  it("marks the building with the compiler's error and ranks the refactor list", () => {
    const input = inputOf(exampleModel());
    const inv = input.indexOf(INVOICE)!;
    expect(tint(paintHealth(input, "compiler"), inv)).toBeDefined();
    expect(tint(paintHealth(input, "compiler"), input.indexOf("t:Shop.Web|Shop.Web.Billing.Ledger")!)).toBeUndefined();
    const refactor = paintHealth(input, "refactor");
    expect(tint(refactor, inv)).toBeDefined();
    expect(tint(refactor, input.indexOf(ORDERS)!)).toBeDefined();
  });

  it("keeps an out-of-date restore apart from real errors", () => {
    setLocale("en");
    const m = exampleModel();
    const d = m.analyses!.diagnostics!;
    d.staleRestore = [{ project: "p:Shop.Web", packages: ["Newtonsoft.Json"] }];
    d.inStaleRestore = { errors: 1, warnings: 0, infos: 0 };
    d.files![0]!.items![0]!.staleRestore = true;
    const facts = codeFactsOf(m);
    expect(facts.diagnostics?.staleRestore).toEqual([{ project: "p:Shop.Web", packages: ["Newtonsoft.Json"] }]);
    expect(facts.diagnostics?.inStaleRestore).toEqual({ errors: 1, warnings: 0, infos: 0 });
    expect(facts.diagnostics?.staleByType[INVOICE]).toBe(1);
  });
});

describe("cycles of the analysis in the lens Architecture", () => {
  it("finds the cycle of a building and lists them", () => {
    const input = inputOf(exampleModel());
    const f = input.facts!;
    const inCycle = f.cycles.cycles[0]?.types[0];
    if (inCycle) expect(analysisCycleOf(f.cycles, inCycle)).not.toBeNull();
    expect(analysisCycleOf(f.cycles, "t:No|No.Such")).toBeNull();
    const section = analysisCyclesSection(input.city, f, input.indexOf);
    expect(section === null ? f.cycles.cycles.length : section.rows.length).toBe(f.cycles.cycles.length);
  });
});

describe("card facts", () => {
  const details = (id: string): TypeDetails => {
    const store = new ModelStore(exampleModel(), null);
    return withTypeFacts(store.details(id), store.model);
  };

  it("reads the method name of a test from its member ID", () => {
    expect(testMethodName("m:Shop.Tests|Shop.Tests.InvoiceTests.Pays_in_full()")).toBe("Pays_in_full");
  });

  it("lists the tests that reach a building, and says nothing where the part is missing", () => {
    setLocale("en");
    const inv = testsView(details(INVOICE), (id) => id.split(".").pop()!);
    expect(inv?.rows.length).toBeGreaterThan(0);
    expect(inv?.rows[0]?.name).toMatch(/^InvoiceTests\./);
    const store = new ModelStore(shopModel(), null);
    const old = withTypeFacts(store.details(store.model.types[0]!.id), store.model);
    expect(testsView(old, (id) => id)).toBeNull();
    expect(kindsLine(old)).toBeNull();
    expect(entrancesView(old)).toBeNull();
  });

  it("names the kinds of methods and the entrances of the controller, most open first", () => {
    setLocale("en");
    const orders = details(ORDERS);
    expect(kindsLine(orders)?.text).toMatch(/^Methods by name/);
    const e = entrancesView(orders)!;
    expect(e.rows.length).toBeGreaterThan(0);
    expect(e.rows.map((r) => r.access)).toEqual([...e.rows.map((r) => r.access)].sort((a, b) => ["anonymous", "unknown", "required"].indexOf(a) - ["anonymous", "unknown", "required"].indexOf(b)));
    const floor = factFloorClass("security", orders, null);
    expect(floor).not.toBeNull();
    expect(factFloorClass("kinds", orders, null)).not.toBeNull();
    expect(hasKinds(orders)).toBe(true);
    expect(hasKinds(null)).toBe(false);
  });

  describe("the test classes of the tests that reach it", () => {
    const test = { testType: "t:Mix.Tests|Mix.Tests.MixerTests", testMethod: "m:Mix.Tests|Mix.Tests.MixerTests.Mixes()", reason: "invokes" };
    const types = [
      { testType: "t:Mix.Tests|Mix.Tests.MixerTests", methods: 12 },
      { testType: "t:Mix.Tests|Mix.Tests.ColorTests", methods: 9 },
      { testType: "t:Mix.Tests|Mix.Tests.PaletteTests", methods: 4 },
      { testType: "t:Mix.Tests|Mix.Tests.BlendTests", methods: 2 },
      { testType: "t:Mix.Tests|Global", methods: 1 },
    ];
    // The city holds MixerTests under its own label; the others are named from their IDs.
    const name = (id: string) => (id === "t:Mix.Tests|Mix.Tests.MixerTests" ? "MixerTests" : testClassShortName(id));

    it("names the first three with their counts, most first, and counts the rest", () => {
      setLocale("en");
      const line = testClassesLine({ tests: [test], total: 37, types }, name);
      expect(line?.text).toBe("From 5 test classes: MixerTests (12), ColorTests (9), PaletteTests (4) and 2 more");
      expect(line?.title).toMatch(/^The test classes/);
      expect(testClassesLine({ tests: [test], total: 12, types: types.slice(0, 2) }, name)?.text).toBe("From 2 test classes: MixerTests (12) and ColorTests (9)");
      expect(testClassesLine({ tests: [test], total: 12, types: types.slice(0, 1) }, name)?.text).toBe("From 1 test class: MixerTests (12)");
    });

    it("counts all classes with typesTotal where the list is capped", () => {
      setLocale("en");
      expect(testClassesLine({ tests: [test], total: 5000, types, typesTotal: 1200 }, name)?.text).toBe(
        "From 1,200 test classes: MixerTests (12), ColorTests (9), PaletteTests (4) and 1,197 more",
      );
    });

    it("says nothing without the classes (an older AICB), and the tests stay as they were", () => {
      setLocale("en");
      expect(testClassesLine({ tests: [test], total: 37 }, name)).toBeNull();
      expect(testClassesLine({ tests: [test], total: 37, types: [] }, name)).toBeNull();
      expect(testClassesLine(undefined, name)).toBeNull();
      const inv = testsView(details(INVOICE), testClassShortName)!;
      expect(details(INVOICE).tests?.types).toBeUndefined();
      expect(testClassesLine(details(INVOICE).tests, testClassShortName)).toBeNull();
      expect(inv.rows[0]?.name).toMatch(/^InvoiceTests\./);
    });

    it("says it in German", () => {
      setLocale("de");
      try {
        expect(testClassesLine({ tests: [test], total: 37, types }, name)?.text).toBe("Aus 5 Testklassen: MixerTests (12), ColorTests (9), PaletteTests (4) und 2 weitere");
        expect(testClassesLine({ tests: [test], total: 37, types: types.slice(0, 4) }, name)?.text).toBe("Aus 4 Testklassen: MixerTests (12), ColorTests (9), PaletteTests (4) und 1 weitere");
        expect(testClassesLine({ tests: [test], total: 5000, types, typesTotal: 1200 }, name)?.text).toBe(
          "Aus 1.200 Testklassen: MixerTests (12), ColorTests (9), PaletteTests (4) und 1.197 weitere",
        );
        expect(testClassesLine({ tests: [test], total: 12, types: types.slice(0, 1) }, name)?.text).toBe("Aus 1 Testklasse: MixerTests (12)");
      } finally {
        setLocale("en");
      }
    });

    it("names a test class outside the city by the part after the last dot of its key", () => {
      expect(testClassShortName("t:Shop.Tests|Shop.Tests.InvoiceTests")).toBe("InvoiceTests");
      expect(testClassShortName("t:Mix.Tests|Global")).toBe("Global");
      expect(testClassShortName("Shop.Tests.InvoiceTests")).toBe("InvoiceTests");
    });
  });
});

describe("surveying anew", () => {
  it("says districts and ways when the server counts them, and keeps the old sentence without them", () => {
    setLocale("en");
    const info = { kind: "resurvey" as const, at: "", moved: 3, buildings: 10, before: { width: 1, depth: 1 }, after: { width: 1, depth: 1 } };
    expect(surveyedText(info)).toBe("City surveyed anew: 3 of 10 buildings moved.");
    expect(surveyedText({ ...info, groups: 2, ways: 1 })).toBe("City surveyed anew: 3 of 10 buildings moved. 2 districts, cities or regions moved too. 1 way runs otherwise.");
    expect(surveyedText({ ...info, moved: 0, groups: 1 })).toBe("No building moved, but 1 district, city or region did.");
    expect(surveyedText({ ...info, moved: 0 })).toBe("Nothing moved: the city is laid out fresh already, so there is nothing to undo.");
  });
});

describe("the lens data from the server", () => {
  const harness = () => {
    const sent: ViewMessage[] = [];
    const notes: (CodeFactsNote | undefined)[] = [];
    const timers: (() => void)[] = [];
    let n = 0;
    const s = new CodeFactsSource(
      (m) => sent.push(m),
      (p) => `${p}${++n}`,
      (note) => notes.push(note),
      (run) => {
        timers.push(run);
        return () => {};
      },
    );
    return { s, sent, notes, timers };
  };
  const idOf = (m: ViewMessage | undefined) => (m as { requestId: string }).requestId;

  it("asks once per full city, takes only the answer to its last request, and keeps the old data meanwhile", () => {
    const { s, sent } = harness();
    s.cityChanged(true);
    expect(s.state).toBe("pending");
    const facts = codeFactsOf(exampleModel());
    s.receive({ type: "codeFacts", requestId: "f0", facts } as ServerMessage);
    expect(s.facts).toBeNull();
    s.receive({ type: "codeFacts", requestId: idOf(sent[0]), facts } as ServerMessage);
    expect([s.state, s.facts]).toEqual(["ready", facts]);
    s.cityChanged(true);
    expect([s.state, s.facts]).toEqual(["ready", facts]);
    s.cityChanged(false);
    expect([s.state, s.facts]).toEqual(["none", null]);
  });

  it("calls a server that does not answer or refuses older, never an empty city", () => {
    const quiet = harness();
    quiet.s.cityChanged(true);
    quiet.timers[0]!();
    expect(quiet.s.state).toBe("unsupported");
    const refusing = harness();
    refusing.s.cityChanged(true);
    refusing.s.receive({ type: "error", code: "invalid", message: "unknown type", requestId: idOf(refusing.sent[0]) } as ServerMessage);
    expect(refusing.s.state).toBe("unsupported");
  });

  it("sends a part on request once, shows the value asked while it waits, and says when no answer came", () => {
    const { s, sent, notes, timers } = harness();
    expect(s.setPart("diagnostics", true)).toBe(false);
    const status = { state: "ready", solution: "S.sln", exportParts: { testedBy: false, diagnostics: false } } as unknown as ModelStatus;
    s.statusChanged(status);
    expect(s.setPart("diagnostics", false)).toBe(false);
    expect(s.setPart("diagnostics", true)).toBe(true);
    expect(sent.at(-1)).toMatchObject({ type: "exportParts", diagnostics: true });
    expect(s.partAsked("diagnostics")).toBe(true);
    expect(s.setPart("testedBy", true)).toBe(false);
    s.statusChanged({ ...status, exportParts: { testedBy: false, diagnostics: true } });
    expect(s.partAsked("diagnostics")).toBeNull();
    expect(s.setPart("testedBy", true)).toBe(true);
    timers.at(-1)!();
    expect(notes.at(-1)).toEqual({ kind: "partsNoAnswer" });
    expect(s.partAsked("testedBy")).toBeNull();
  });

  it("takes the preview and the write of a domain map by their requests", () => {
    const { s, sent, notes } = harness();
    s.preview([{ node: "n", domain: "X" }]);
    const answer = { written: false, json: "[]", rules: [], refused: [], message: "", preview: { byType: {}, changed: 0 } };
    s.receive({ type: "domainRules", requestId: idOf(sent.at(-1)), answer } as ServerMessage);
    expect(s.domainPreview).toBe(answer);
    expect(s.write([])).toBe(false);
    expect(s.write([{ node: "n", domain: "X" }])).toBe(true);
    expect(s.write([{ node: "n", domain: "Y" }])).toBe(false);
    s.receive({ type: "error", code: "x", message: "no provider", requestId: idOf(sent.at(-1)) } as ServerMessage);
    expect(notes.at(-1)).toEqual({ kind: "domainFailed", message: "no provider" });
    expect(s.writing).toBe(false);
  });
});

void NodeKind;
