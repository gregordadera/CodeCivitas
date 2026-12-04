import { describe, expect, it } from "vitest";
import {
  approximateUnused,
  buildCity,
  canApproximateUnused,
  Flag,
  linesAreFloor,
  linesOf,
  NodeKind,
  UnusedState,
  unusedSummary,
  type CityPackage,
  type Model,
} from "../src/index.js";
import { readJson } from "./helpers.js";

const shop = () => readJson<Model>("schema/examples/shop.model.json");

/** The shop with a type for each case: nothing refers to them. */
function withCases(): Model {
  const model = shop();
  const base = model.types.find((t) => t.name === "InvoiceService")!;
  const add = (name: string, extra: Partial<typeof base>) =>
    model.types.push({
      ...base,
      id: `t:Shop.Core|Shop.Billing.${name}`,
      name,
      qualifiedName: `Shop.Billing.${name}`,
      access: "internal",
      modifiers: [],
      role: undefined as never,
      layer: undefined as never,
      files: [{ path: `src/Shop.Core/Billing/${name}.cs`, start: 1, end: 40 }],
      metrics: { ...base.metrics, loc: 40, members: 2 },
      ...extra,
    });
  add("Forgotten", {});
  add("PublicHelper", { access: "public" });
  add("Program", { role: { value: "EntryPoint", source: "inferred" } });
  add("Generated", { generated: true });
  add("AppBootstrapper", {});
  return model;
}

const nodeOf = (city: CityPackage, name: string) => {
  for (let i = 0; i < city.nodeCount; i++) if (city.kind[i] === NodeKind.Building && city.strings[city.labelRef[i]!] === name) return i;
  throw new Error(`no building ${name}`);
};

describe("unused, stage 1: no incoming relations", () => {
  it("shows types nothing refers to, public ones apart, and leaves out entry points and generated code", () => {
    const city = buildCity(withCases()).city;
    const a = approximateUnused(city)!;
    const state = (name: string) => a.state[nodeOf(city, name)];
    expect(state("Forgotten")).toBe(UnusedState.NoIncoming);
    expect(state("PublicHelper")).toBe(UnusedState.NoIncomingPublic);
    expect(state("Program")).toBe(UnusedState.NotCounted);
    expect(state("Generated")).toBe(UnusedState.NotCounted);
    // A power plant wires the services at start; it is found by scanning or called once, like an entry point.
    expect(state("AppBootstrapper")).toBe(UnusedState.NotCounted);
    // Something refers to it: not shown.
    expect(state("InvoiceService")).toBe(UnusedState.None);
    // Lines from the heights: the 40 lines of the cases are about right.
    expect(linesOf(city, nodeOf(city, "Forgotten"))).toBeGreaterThanOrEqual(38);
    expect(linesOf(city, nodeOf(city, "Forgotten"))).toBeLessThanOrEqual(42);
    expect(a.lines).toBeGreaterThan(0);
  });

  it("agrees with the fan-in of the package and counts what it shows", () => {
    const city = buildCity(withCases()).city;
    const a = approximateUnused(city)!;
    let candidates = 0;
    let notCounted = 0;
    for (let i = 0; i < city.nodeCount; i++) {
      const s = a.state[i]!;
      if (s !== UnusedState.None) expect(city.kind[i] === NodeKind.Building && city.fanIn![i] === 0).toBe(true);
      if (s === UnusedState.NoIncoming || s === UnusedState.NoIncomingPublic) candidates++;
      if (s === UnusedState.NotCounted) notCounted++;
    }
    expect(a.noIncoming + a.noIncomingPublic).toBe(candidates);
    expect(a.notCounted).toBe(notCounted);
    // The shop has a project that could not be analysed: its uses are missing, and the approximation says so.
    expect(a.notAnalysed).toBe(1);
  });

  it("does not count tests", () => {
    const city = buildCity(withCases()).city;
    const a = approximateUnused(city)!;
    for (let i = 0; i < city.nodeCount; i++) {
      if (city.kind[i] === NodeKind.Building && city.flags[i]! & 4 /* Flag.Test */) expect([UnusedState.None, UnusedState.NotCounted]).toContain(a.state[i]);
    }
  });

  it("says nothing without buildings or without fan-in", () => {
    const city = buildCity(shop()).city;
    expect(approximateUnused({ ...city, stage: "site" })).toBeNull();
    const { fanIn: _drop, ...older } = city;
    expect(canApproximateUnused(older as CityPackage)).toBe(false);
    expect(approximateUnused(null)).toBeNull();
  });

  it("sums up in one line, as a fact", () => {
    expect(unusedSummary({ state: new Uint8Array(0), noIncoming: 25, noIncomingPublic: 12, notCounted: 3, lines: 1840, linesAtLeast: false, notAnalysed: 0 })).toBe(
      "37 types without incoming relations (12 public), about 1,840 lines",
    );
    expect(unusedSummary({ state: new Uint8Array(0), noIncoming: 1, noIncomingPublic: 0, notCounted: 0, lines: 900, linesAtLeast: true, notAnalysed: 0 })).toBe(
      "1 type without incoming relations, at least 900 lines",
    );
    expect(unusedSummary({ state: new Uint8Array(0), noIncoming: 1, noIncomingPublic: 0, notCounted: 0, lines: 1, linesAtLeast: false, notAnalysed: 0 })).toBe(
      "1 type without incoming relations, about 1 line",
    );
  });
});

describe("lines of a capped building", () => {
  const city = (over: Partial<CityPackage>) => ({ metresPerLine: 0.1875, height: [60], flags: [Flag.Spire], ...over }) as unknown as CityPackage;

  it("takes the exact count the package carries, not what the capped height stands for", () => {
    const exact = city({ lines: Uint16Array.of(439) });
    expect(linesOf(exact, 0)).toBe(439);
    expect(linesAreFloor(exact, 0)).toBe(false);
  });

  it("says floor when only the height is known, or the count is at its top", () => {
    expect(linesOf(city({}), 0)).toBe(320);
    expect(linesAreFloor(city({}), 0)).toBe(true);
    expect(linesAreFloor(city({ lines: Uint16Array.of(65534) }), 0)).toBe(true);
    expect(linesOf(city({ lines: Uint16Array.of(65535) }), 0)).toBe(320);
  });
});
