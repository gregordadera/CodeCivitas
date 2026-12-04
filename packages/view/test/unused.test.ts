import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { buildCity, NodeKind, UnusedState, type CityPackage, type Model } from "@codecivitas/core";
import {
  DEFAULT_UNUSED_FILTER,
  paintUnused,
  UNUSED_COLORS,
  unusedCard,
  unusedChips,
  unusedLegend,
  unusedOf,
  unusedReason,
  unusedRows,
} from "../src/app/unused.js";
import { NodeState } from "../src/render/types.js";

const model = JSON.parse(readFileSync(new URL("../../../schema/examples/shop.model.json", import.meta.url), "utf8")) as Model;
const base = model.types.find((t) => t.name === "InvoiceService")!;
for (const [name, access] of [["Forgotten", "internal"], ["PublicHelper", "public"]] as const) {
  model.types.push({ ...base, id: `t:Shop.Core|Shop.Billing.${name}`, name, qualifiedName: `Shop.Billing.${name}`, access, modifiers: [], role: undefined as never, files: [{ path: `src/${name}.cs`, start: 1, end: 60 }], metrics: { ...base.metrics, loc: 60 } });
}
const city: CityPackage = buildCity(model).city;
const node = (name: string) => {
  for (let i = 0; i < city.nodeCount; i++) if (city.kind[i] === NodeKind.Building && city.strings[city.labelRef[i]!] === name) return i;
  throw new Error(name);
};

describe("lens Unused in the view", () => {
  it("lets types without incoming relations glow, public ones lighter and hatched, and dims the rest", () => {
    const p = paintUnused(city);
    expect(p.daylight).toBe("dusk");
    expect(p.arcs).toEqual([]);
    const forgotten = node("Forgotten");
    const helper = node("PublicHelper");
    expect(p.palette![p.colors![forgotten]!]).toBe(UNUSED_COLORS.noIncoming);
    expect(p.states![forgotten]).toBe(NodeState.Highlighted);
    expect(p.palette![p.colors![helper]!]).toBe(UNUSED_COLORS.noIncomingPublic);
    expect(p.states![helper]).toBe(NodeState.Highlighted | NodeState.Hatched);
    expect(p.states![node("InvoiceService")]).toBe(NodeState.Dimmed);
    // Not buildings: the ground stays as it is.
    expect(p.states![0]).toBe(0);
  });

  it("hides public types on request: dimmed, out of the list and the legend", () => {
    const filter = { ...DEFAULT_UNUSED_FILTER, showPublic: false };
    expect(paintUnused(city, filter).states![node("PublicHelper")]).toBe(NodeState.Dimmed);
    expect(unusedRows(city, filter)!.rows.map((r) => r.cells.name)).not.toContain("PublicHelper");
    expect(unusedLegend(city, filter).map((i) => i.swatch)).not.toContain("hatch");
  });

  it("lists the types without incoming relations, largest first, with their lines", () => {
    const list = unusedRows(city)!;
    const a = unusedOf(city)!;
    expect(list.rows).toHaveLength(a.noIncoming + a.noIncomingPublic);
    expect(list.columns.map((c) => c.key)).toEqual(["name", "where", "access", "lines"]);
    const lines = list.rows.map((r) => r.cells.lines as number);
    expect([...lines].sort((x, y) => y - x)).toEqual(lines);
    expect(list.rows.find((r) => r.cells.name === "PublicHelper")!.cells.access).toBe("public");
    expect(list.title).toMatch(/^\d+ types? without incoming relations · about [\d,]+ lines$/);
    for (const r of list.rows) expect([UnusedState.NoIncoming, UnusedState.NoIncomingPublic]).toContain(a.state[r.index!]);
  });

  it("says in the legend that it is a fact from relations, and what it does not see", () => {
    const texts = unusedLegend(city).map((i) => i.text);
    expect(texts).toContain("no other type refers to it");
    expect(texts.some((t) => /from type relations only/.test(t))).toBe(true);
    expect(texts.some((t) => /dead|likely/.test(t))).toBe(false);
    // The shop has a project that could not be analysed.
    expect(texts.some((t) => /^1 project not analysed: its uses are missing$/.test(t))).toBe(true);
    expect(unusedLegend({ ...city, stage: "site" })[0]!.text).toBe("waiting for the buildings");
  });

  it("gives the card one sentence why", () => {
    expect(unusedReason(city, node("Forgotten"))).toBe("No other type in the solution refers to it.");
    expect(unusedReason(city, node("PublicHelper"))).toMatch(/public: code outside may use it/);
    expect(unusedReason(city, node("InvoiceService"))).toMatch(/^Used by \d+ types?\.$/);
    expect(unusedReason(city, 0)).toBeNull();
    // The card takes it as its one line; the filter bar says the count and how to get the public types back.
    expect(unusedCard(city, node("Forgotten"))).toEqual(["No other type in the solution refers to it."]);
    expect(unusedCard(city, 0)).toBeNull();
    expect(unusedChips(city).map((c) => c.text)).toEqual([expect.stringMatching(/types without incoming relations/)]);
    const hidden = unusedChips(city, { ...DEFAULT_UNUSED_FILTER, showPublic: false });
    expect(hidden[1]).toMatchObject({ text: "public types hidden", without: DEFAULT_UNUSED_FILTER });
  });
});
