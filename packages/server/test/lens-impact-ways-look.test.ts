import { describe, expect, it } from "vitest";
import type { Model } from "@codecivitas/core";
import { impactLook, impactTestsOfModel } from "../src/lens-look.js";
import { ModelStore } from "../src/store.js";
import { makeModel, tid } from "../../core/test/model-builder.js";

/**
 * X → Y reads "X uses Y"; A is selected. S → A certain; C → A uncertain with C → B → A certain; U → A uncertain only;
 * Lone unreachable. In the test project OrderTests → B and the helper Fixture → A.
 */
function ways(): Model {
  return makeModel(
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
  );
}

const A = tid("Core|Core.A");
const ORDER_TESTS = tid("Core.Tests|Core.Tests.OrderTests");

describe("look in the lens Impact: what the agent reads is what the card says", () => {
  it("marks a direct use that only an uncertain relation claims, with the certain way the search found", () => {
    const store = new ModelStore(ways(), null);
    const lines = impactLook(store.city, [A], null, (id) => store.label(id));
    const c = `C = ${tid("Core|Core.C")}`;
    const b = `B = ${tid("Core|Core.B")}`;
    const direct = lines.find((x) => x.startsWith("Direct dependents:"))!;
    expect(direct).toContain(`${c} (direct only uncertain, certain in 2 steps)`);
    expect(direct).toContain(`U = ${tid("Core|Core.U")} (only uncertain)`);
    expect(direct).toContain(`S = ${tid("Core|Core.S")};`);
    expect(lines).toContain(
      `1 of them is certainly affected, but nearer only through an uncertain relation: ${c}: Direct use possible (through an uncertain relation). A dependency is established in 2 steps (via ${b}).`,
    );
    // Only U is counted as reached only through uncertain relations.
    expect(lines).toContain("1 of them only through relations the provider marks uncertain (reflection, dynamic calls, unresolved injection).");
    expect(lines.join("\n")).not.toContain("Lone");
  });

  it("counts the types in test projects by their project, and names a mapped test class apart from a helper", () => {
    // Without `testedBy` in the model: by their project only.
    const reduced = new ModelStore(ways(), null);
    const plain = impactLook(reduced.city, [A], null, (id) => reduced.label(id), impactTestsOfModel(reduced.model));
    expect(plain.some((x) => x.startsWith("2 types in test projects, counted by their project: which of them are tests, fixtures or helpers the model does not say. Nearest of them:"))).toBe(true);
    expect(plain.join("\n")).not.toMatch(/\btests? of the change\b|Tests among the dependents/);
    // With it: the test method of OrderTests reaches A; Fixture is a helper the provider maps nothing for.
    const model = ways();
    model.analyses = { ...model.analyses, testedBy: { version: 1, tests: 1, cap: 10 } };
    model.members = [
      ...(model.members ?? []),
      { id: "m:Core|Core.A.Place()", type: A, name: "Place", kind: "method", access: "public", files: [{ path: "Core/A.cs", start: 3, end: 9 }], metrics: { loc: 7 }, testedBy: [{ testType: ORDER_TESTS, testMethod: "m:Core.Tests|Core.Tests.OrderTests.Places_order()", reason: "invokes-via" }], testedByTotal: 1 },
    ] as Model["members"];
    const full = new ModelStore(model, null);
    const lines = impactLook(full.city, [A], null, (id) => full.label(id), impactTestsOfModel(full.model));
    expect(lines.some((x) => x.startsWith(`2 types in test projects: OrderTests = ${ORDER_TESTS} holds test methods the provider maps to the selection; 1 other is counted by its project only`))).toBe(true);
  });
});
