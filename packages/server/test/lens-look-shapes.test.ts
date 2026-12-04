import { describe, expect, it } from "vitest";
import type { Model } from "@codecivitas/core";
import { architectureLook, complexityLook, lensShowLine, pathLook, pathShowText } from "../src/lens-look.js";
import { ModelStore } from "../src/store.js";
import { tid } from "../../core/test/model-builder.js";
import { spread, topLevel, withBigTests } from "../../core/test/solution-shapes.js";

const storeOf = (m: Model) => new ModelStore(m, null);

describe("look on shapes of real solutions", () => {
  it("Architecture: says what the rules leave out, and what is not sure", () => {
    const store = storeOf(spread());
    const lines = architectureLook(store.city, [], (id) => store.label(id));
    const at = lines.findIndex((l) => l.startsWith("Against the layers"));
    expect(lines[at]).toMatch(/^Against the layers \(Presentation > UI > Domain, top down as in the lens layers\): 1 relation \(1 certain\): Domain → Presentation 1 from 1 type, e\.g\. Entity = .+ → Page = .+\.$/);
    expect(lines[at + 1]).toBe(
      "No breach by rule: 1 relation between projects along their project reference (between projects the reference declares the architecture; the order above is a mean over projects), 1 between two names of one layer (such as UI and Presentation).",
    );
    expect(lines[at + 2]).toBe(
      `Not counted: 1 relation from 1 type between two layers inside one namespace, where at least one layer is only derived: the layers are not sure there, e.g. Helper = ${tid("Front|Front.Shared.Helper")} → Form = ${tid("Front|Front.Shared.Form")}.`,
    );
  });

  it("Complexity: ranks production code and counts the test classes apart", () => {
    const store = storeOf(withBigTests());
    const lines = complexityLook(store.city, "complexity", (id) => store.label(id));
    const hot = lines.find((l) => / or above \(/.test(l))!;
    expect(hot).toMatch(/^\d+ types high or above \(25 or more\), 2 of them in test projects\. Most complex outside tests: Ledger = .+ \(40, high\); Invoice = .+ \(30, high\); Rates = .+ \(30, high\); Zone = .+ \(2, low\)$/);
    expect(lines.find((l) => l.startsWith("Districts"))).toMatch(/^Districts outside tests with the most high or above: Billing = .+ \(2 of 2\); Tax = .+ \(1 of 2\)$/);
    expect(lines).toContain(
      "Test projects: 2 high or above, rated alike and left out of the rankings above (a test class grows with every test it holds).",
    );
    expect(lensShowLine(store.city, { lens: "complexity", metric: "complexity" }, ["complexity"])).toBe("Complexity by complexity: 5 high or above (2 in tests); most complex outside tests Ledger (40).");
  });

  it("Path: a program in top-level statements, and the type they most likely start", () => {
    const store = storeOf(topLevel());
    const label = (id: string) => store.label(id);
    const gates = pathLook(store.city, [], "gates", null, label);
    expect(gates.some((l) => l.includes("1 entry point without a type"))).toBe(true);
    const color = tid("App|App.Color");
    const lines = pathLook(store.city, [color], "gate", null, label);
    expect(lines[0]).toMatch(/^Path to Color = .+ from the gates: no gate a type carries reaches it\. The program starts in top-level statements \(1 entry point of the analysis without a type\)\./);
    expect(lines[1]).toMatch(/^Why it is used: the top-level statements most likely start CompositionRoot = .+ \(no type of the solution refers to it\); from there 2 steps/);
    expect(pathShowText(store.city, [color], "gate", null)).toMatch(/no gate a type carries reaches it; 2 steps from CompositionRoot, which the top-level statements most likely start/);
    const root = tid("App|App.CompositionRoot");
    expect(pathLook(store.city, [root], "gate", null, label)[0]).toMatch(/^Path to CompositionRoot = .+ from the gates: no gate a type carries reaches it, and it needs none: the top-level statements most likely start it/);
  });
});
