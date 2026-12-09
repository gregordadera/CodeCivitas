import { describe, expect, it } from "vitest";
import { buildCity, decodeCity, encodeCity, ImpactBit, type CityPackage, type TypeDetails } from "@codecivitas/core";
import { withLocale } from "../src/i18n/i18n.js";
import { DEFAULT_IMPACT_FILTER, impactCard, impactChips, impactFor, impactHover, impactKey, impactList, impactRowCount, impactSelectionCard, impactTestsOfDetails, paintImpact } from "../src/app/impact.js";
import { NodeState } from "../src/render/types.js";
import { makeModel, tid } from "../../core/test/model-builder.js";

const asWindow = (city: CityPackage) => decodeCity(JSON.parse(JSON.stringify(encodeCity(city))));
const nodeOf = (city: CityPackage, id: string) => {
  for (let i = 0; i < city.nodeCount; i++) if (city.strings[city.idRef[i]!] === id) return i;
  throw new Error(`no node ${id}`);
};

/**
 * X → Y reads "X uses Y"; A is selected. S → A certain; C → A uncertain with C → B → A certain; U → A uncertain only;
 * Lone unreachable. In the test project OrderTests → B (its test method is mapped to A) and the helper Fixture → A.
 */
function ways(): CityPackage {
  return asWindow(
    buildCity(
      makeModel(
        [{ name: "Core" }, { name: "Core.Tests", isTest: true }],
        [
          { project: "Core", ns: "Core", name: "A" },
          { project: "Core", ns: "Core", name: "B" },
          { project: "Core", ns: "Core", name: "C" },
          { project: "Core", ns: "Core", name: "S" },
          { project: "Core", ns: "Core", name: "U" },
          { project: "Core", ns: "Core", name: "Lone" },
          { project: "Core.Tests", ns: "Core.Tests", name: "OrderTests" },
          { project: "Core.Tests", ns: "Core.Tests", name: "Fixture" },
        ],
        [
          ["Core|Core.S", "Core|Core.A", "use", 1],
          ["Core|Core.C", "Core|Core.A", "use", 1, true],
          ["Core|Core.C", "Core|Core.B", "call", 1],
          ["Core|Core.B", "Core|Core.A", "use", 1],
          ["Core|Core.U", "Core|Core.A", "use", 1, true],
          ["Core.Tests|Core.Tests.OrderTests", "Core|Core.B", "call", 1],
          ["Core.Tests|Core.Tests.Fixture", "Core|Core.A", "use", 1],
        ],
      ),
    ).city,
  );
}

const A = tid("Core|Core.A");
const ORDER_TESTS = tid("Core.Tests|Core.Tests.OrderTests");

/** The details of A as the server sends them; `tests` absent with `testsKnown`: no test is mapped. */
function detailsOfA(tests: { testType: string; testMethod: string; reason: string }[] | null): TypeDetails {
  return {
    id: A,
    qualifiedName: "Core.A",
    kind: "class",
    access: "public",
    modifiers: [],
    files: [{ path: "Core/A.cs", start: 1, end: 41 }],
    metrics: { loc: 40, members: 1 },
    members: [{ id: "m:Core|Core.A.Place()", name: "Place", kind: "method", access: "public", file: 0, start: 3, end: 9, loc: 7, ...(tests ? { tests: { tests, total: tests.length } } : {}) }],
    counts: { incoming: 4, outgoing: 0 },
    ...(tests !== null ? { testsKnown: true as const } : {}),
  } as TypeDetails;
}

describe("lens Impact in the window: the shortest and the certain way", () => {
  const city = ways();
  const at = (ref: string) => nodeOf(city, tid(ref));
  const r = impactFor(city, [A], null)!;

  it("says under the pointer and in the list when a direct use is only uncertain but a longer way is certain", () => {
    expect(impactHover(city, r, at("Core|Core.S"))).toBe("direct");
    expect(impactHover(city, r, at("Core|Core.U"))).toBe("direct · only through uncertain relations");
    expect(impactHover(city, r, at("Core|Core.C"))).toBe("direct · uncertain · certain at distance 2");
    expect(impactHover(city, r, at("Core|Core.Lone"))).toBe("not affected");
    const rows = impactList(city, r)!.rows;
    const cell = (name: string) => rows.find((x) => x.cells.name === name)!.cells.uncertain;
    expect(cell("S")).toBe("");
    expect(cell("U")).toBe("uncertain");
    expect(cell("C")).toBe("nearer only uncertain (certain: 2)");
    expect(rows.some((x) => x.cells.name === "Lone")).toBe(false);
  });

  it("names the certain way on the card of the dependent and of the selection, in English and German", () => {
    expect(impactCard(city, r, at("Core|Core.C"))).toEqual(["Uses the selection directly.", "Direct use possible (through an uncertain relation). A dependency is established in 2 steps (via B)."]);
    expect(impactCard(city, r, at("Core|Core.S"))).toEqual(["Uses the selection directly."]);
    expect(impactCard(city, r, at("Core|Core.U"))![1]).toBe("Only through relations the provider marks uncertain (reflection, dynamic calls, unresolved injection).");
    expect(impactCard(city, r, at("Core|Core.Lone"))).toEqual(["Not affected: it does not depend on the selection, not even through others."]);
    const own = impactCard(city, r, at("Core|Core.A"))!;
    expect(own).toContain("C: Direct use possible (through an uncertain relation). A dependency is established in 2 steps (via B).");
    expect(impactSelectionCard(city, r)).toContain("C: Direct use possible (through an uncertain relation). A dependency is established in 2 steps (via B).");
    // The legend says it once, the city stays as it was: C glows as a direct dependent, without hatching.
    expect(impactKey(city, r).notes).toContain("1 type is certainly affected, but nearer only through an uncertain relation; the list and the sign under the pointer name both distances.");
    const paint = paintImpact(city, r);
    expect(paint.states![at("Core|Core.C")]! & NodeState.Hatched).toBe(0);
    expect(paint.states![at("Core|Core.U")]! & NodeState.Hatched).toBeTruthy();
    withLocale("de", () => {
      expect(impactCard(city, r, at("Core|Core.C"))![1]).toBe("Direkte Nutzung möglich (über eine unsichere Beziehung). Eine Abhängigkeit ist in 2 Schritten belegt (über B).");
      expect(impactHover(city, r, at("Core|Core.C"))).toBe("direkt · unsicher · sicher in Entfernung 2");
      expect(impactList(city, r)!.rows.find((x) => x.cells.name === "C")!.cells.uncertain).toBe("näher nur unsicher (sicher: 2)");
    });
  });

  it("hides only what is reached only through uncertain relations: the certainly affected C stays", () => {
    expect(r.bits[at("Core|Core.C")]! & ImpactBit.Uncertain).toBe(0);
    const certainOnly = { ...DEFAULT_IMPACT_FILTER, uncertain: false };
    const names = impactList(city, r, certainOnly)!.rows.map((x) => x.cells.name);
    expect(names).toContain("C");
    expect(names).not.toContain("U");
    expect(impactRowCount(r, certainOnly)).toBe(impactRowCount(r)! - 1);
    const paint = paintImpact(city, r, certainOnly);
    expect(paint.states![at("Core|Core.C")]! & NodeState.Dimmed).toBe(0);
    expect(paint.states![at("Core|Core.U")]! & NodeState.Dimmed).toBeTruthy();
    // The chip counts only U.
    expect(impactChips(city, [A], r, DEFAULT_IMPACT_FILTER, (id) => id).map((c) => c.text)).toContain("uncertain (1)");
  });
});

describe("lens Impact in the window: types in test projects", () => {
  const city = ways();
  const at = (ref: string) => nodeOf(city, tid(ref));
  const r = impactFor(city, [A], null)!;

  it("calls a helper in a test project what it is known to be, not a test", () => {
    expect(impactCard(city, r, at("Core.Tests|Core.Tests.Fixture"))).toEqual(["Uses the selection directly · in a test project."]);
    expect(impactHover(city, r, at("Core.Tests|Core.Tests.Fixture"))).toBe("direct · in a test project");
    expect(impactChips(city, [A], r, DEFAULT_IMPACT_FILTER, (id) => id).map((c) => c.text)).toContain("2 types in test projects");
  });

  it("names the class of a mapped test method on the card of the selection, and the rest by their project", () => {
    const mapped = impactTestsOfDetails(city, r, detailsOfA([{ testType: ORDER_TESTS, testMethod: "m:Core.Tests|Core.Tests.OrderTests.Places_order()", reason: "invokes-via" }]), A);
    expect(mapped!.mapped).toEqual([at("Core.Tests|Core.Tests.OrderTests")]);
    expect(impactCard(city, r, at("Core|Core.A"), mapped)).toContain(
      "2 types in test projects: OrderTests holds test methods the provider maps to the selection; 1 other is counted by its project only (a fixture, fake, helper or a test the provider does not map).",
    );
    withLocale("de", () =>
      expect(impactCard(city, r, at("Core|Core.A"), mapped)).toContain(
        "2 Typen in Testprojekten: OrderTests enthält Testmethoden, die das Analysewerkzeug der Auswahl zuordnet; 1 weiterer zählt nur nach dem Projekt (Fixture, Fake, Hilfsklasse oder ein Test, den das Analysewerkzeug nicht zuordnet).",
      ),
    );
  });

  it("stays correct for an older or reduced model and while the details are on their way", () => {
    // The model does not carry `testedBy`.
    const none = impactTestsOfDetails(city, r, detailsOfA(null), A);
    expect(none).toBeNull();
    expect(impactCard(city, r, at("Core|Core.A"), none)).toContain("2 types in test projects, counted by their project: which of them are tests, fixtures or helpers the model does not say.");
    // It carries it, and maps nothing to A.
    const empty = impactTestsOfDetails(city, r, detailsOfA([]), A);
    expect(impactCard(city, r, at("Core|Core.A"), empty)).toContain("2 types in test projects, counted by their project: the provider maps no test method to the selection.");
    // No details yet, or those of another type: no line at all rather than a wrong one.
    expect(impactTestsOfDetails(city, r, null, A)).toBeUndefined();
    expect(impactTestsOfDetails(city, r, { ...detailsOfA([]), id: "t:other" }, A)).toBeUndefined();
    expect(impactCard(city, r, at("Core|Core.A"))!.some((x) => x.startsWith("2 types in test projects"))).toBe(false);
  });
});
