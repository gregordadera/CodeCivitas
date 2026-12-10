import { describe, expect, it } from "vitest";
import { EDGE_KINDS, normalizeModel, ProjectFlag, TypeFlag, TYPE_KINDS, type Model } from "@codecivitas/core";
import { readJson } from "./helpers.js";
import { makeModel, tid, type EdgeSpec } from "./model-builder.js";

describe("normalizeModel", () => {
  const shop = readJson<Model>("schema/examples/shop.model.json");
  const n = normalizeModel(shop);
  const text = (i: number) => n.strings[i]!;

  it("keeps every row of a conformant model", () => {
    expect(n.projects.count).toBe(shop.projects.length);
    expect(n.types.count).toBe(shop.types.length);
    expect(n.edges.count).toBe(shop.edges.length);
    expect(n.members?.count).toBe(shop.members?.length);
    expect(n.skipped).toEqual({ projects: 0, types: 0, members: 0, edges: 0 });
  });

  it("stores names once in the shared string table", () => {
    expect(new Set(n.strings).size).toBe(n.strings.length);
    const billing = shop.types.map((t, i) => (t.ns === "Shop.Billing" ? n.types.ns[i]! : -1)).filter((i) => i >= 0);
    expect(billing.length).toBeGreaterThan(1);
    expect(new Set(billing).size).toBe(1);
    expect(text(billing[0]!)).toBe("Shop.Billing");
  });

  it("turns fields into columns", () => {
    const service = n.typeIndex.get("t:Shop.Core|Shop.Billing.InvoiceService")!;
    const line = n.typeIndex.get("t:Shop.Core|Shop.Billing.InvoiceService.Line")!;
    const routes = n.typeIndex.get("t:Shop.Web|Shop.Web.Generated.RouteTable")!;
    expect(text(n.types.name[service]!)).toBe("InvoiceService");
    expect(TYPE_KINDS[n.types.kind[line]!]).toBe("recordStruct");
    expect(n.types.outer[line]).toBe(service);
    expect(n.types.outer[service]).toBe(-1);
    expect(n.types.loc[service]).toBe(412);
    expect(n.types.flags[service]! & TypeFlag.Sealed).toBeTruthy();
    expect(n.types.flags[service]! & TypeFlag.Partial).toBeTruthy();
    expect(n.types.flags[routes]! & TypeFlag.Generated).toBeTruthy();
    expect(n.types.fileStart[service + 1]! - n.types.fileStart[service]!).toBe(2);
    expect(text(n.files.path[n.types.fileStart[service]!]!)).toBe("src/Shop.Core/Billing/InvoiceService.cs");
    const reports = n.projectIndex.get("p:Shop.Reports")!;
    expect(n.projects.flags[reports]! & ProjectFlag.Analyzed).toBe(0);
    expect(n.projects.flags[n.projectIndex.get("p:Shop.Core.Tests")!]! & ProjectFlag.Test).toBeTruthy();
    expect(text(n.projects.folder[reports]!)).toBe("src");
  });

  it("sorts edges by source, target, kind and indexes them", () => {
    for (let e = 1; e < n.edges.count; e++) {
      const a = [n.edges.from[e - 1]!, n.edges.to[e - 1]!, n.edges.kind[e - 1]!];
      const b = [n.edges.from[e]!, n.edges.to[e]!, n.edges.kind[e]!];
      expect(a[0]! < b[0]! || (a[0] === b[0] && (a[1]! < b[1]! || (a[1] === b[1] && a[2]! < b[2]!)))).toBe(true);
    }
    const service = n.typeIndex.get("t:Shop.Core|Shop.Billing.InvoiceService")!;
    expect(n.edges.outStart[service + 1]! - n.edges.outStart[service]!).toBe(4);
    for (let e = n.edges.outStart[service]!; e < n.edges.outStart[service + 1]!; e++) expect(n.edges.from[e]).toBe(service);
  });

  it("groups members by type", () => {
    if (!n.members) throw new Error("the shop example has members");
    for (let t = 0; t < n.types.count; t++) {
      for (let m = n.types.memberStart[t]!; m < n.types.memberStart[t + 1]!; m++) expect(n.members.type[m]).toBe(t);
    }
    expect(n.types.memberStart[n.types.count]).toBe(n.members.count);
  });

  it("skips what it cannot resolve instead of failing", () => {
    const model = makeModel(
      [{ name: "A" }],
      [
        { project: "A", ns: "A", name: "X" },
        { project: "A", ns: "A", name: "Y" },
        { project: "A", ns: "A", name: "X" }, // duplicate ID
        { project: "Ghost", ns: "G", name: "Z" }, // unknown project
      ],
      [
        ["A|A.X", "A|A.Y", "call", 2],
        ["A|A.X", "A|A.Y", "weird", 3], // unknown kind counts as use
        ["A|A.X", "A|A.Y", "use", 4, true],
        ["A|A.X", "A|A.X", "call"], // self-edge
        ["A|A.X", "A|A.Missing", "call"], // dangling
      ],
    );
    const result = normalizeModel(model);
    expect(result.types.count).toBe(2);
    expect(result.skipped.types).toBe(2);
    expect(result.skipped.edges).toBe(2);
    expect(result.edges.count).toBe(2);
    const use = [...result.edges.kind].indexOf(EDGE_KINDS.indexOf("use"));
    expect(result.edges.locations[use]).toBe(7);
    expect(result.edges.uncertain[use]).toBe(0); // one of the merged edges is certain
  });

  it("breaks cycles of outer types", () => {
    const model = makeModel([{ name: "A" }], [
      { project: "A", ns: "A", name: "X", outer: "Y" },
      { project: "A", ns: "A", name: "Y", outer: "X" },
      { project: "A", ns: "A", name: "Z", outer: "Z" },
    ]);
    const result = normalizeModel(model);
    const outer = [...result.types.outer];
    expect(outer.filter((o) => o === -1).length).toBeGreaterThanOrEqual(2);
    for (let t = 0; t < result.types.count; t++) {
      let steps = 0;
      for (let cur = t; cur >= 0; cur = result.types.outer[cur]!) expect(steps++).toBeLessThan(5);
    }
    expect(result.typeIndex.has(tid("A|A.X"))).toBe(true);
  });
});

describe("edges of a hub type", () => {
  /**
   * The edges as the plain way gives them: every edge sorted by (from, to, kind), edges of the same key in the order of
   * the model, then the duplicates merged. The fast way sorts the edges of each type in place; a type with thousands of
   * outgoing edges took quadratic time (1.6 to 2.7 s for 60,000).
   */
  function reference(model: Model, typeIndex: Map<string, number>) {
    // Only known kinds here.
    const kindOf = (k: string) => (EDGE_KINDS as readonly string[]).indexOf(k);
    const rows = model.edges.map((e, i) => ({ i, from: typeIndex.get(e.from)!, to: typeIndex.get(e.to)!, kind: kindOf(e.kind), locations: e.count, uncertain: e.uncertain ? 1 : 0 }));
    rows.sort((a, b) => a.from - b.from || a.to - b.to || a.kind - b.kind || a.i - b.i);
    const out: { from: number; to: number; kind: number; locations: number; uncertain: number }[] = [];
    for (const r of rows) {
      const last = out.at(-1);
      if (last && last.from === r.from && last.to === r.to && last.kind === r.kind) {
        last.locations += r.locations;
        last.uncertain &= r.uncertain;
      } else out.push({ from: r.from, to: r.to, kind: r.kind, locations: r.locations, uncertain: r.uncertain });
    }
    return out;
  }

  it("sorts 60,000 outgoing edges in reverse order of their targets like the plain way, and fast", () => {
    const targets = 20_000;
    const types = [{ project: "A", ns: "A", name: "Hub" }, { project: "A", ns: "A", name: "Small" }];
    for (let i = 0; i < targets; i++) types.push({ project: "A", ns: "A", name: `T${i}` });
    const edges: EdgeSpec[] = [];
    // Last target first, and per target the kinds from last to first: the worst order for an insertion sort.
    for (let i = targets - 1; i >= 0; i--) {
      edges.push(["A|A.Hub", `A|A.T${i}`, "event", 1], ["A|A.Hub", `A|A.T${i}`, "use", 2, i % 2 === 0], ["A|A.Hub", `A|A.T${i}`, "call", 3]);
      // Every tenth relation twice: merged into one, uncertain only if both parts are.
      if (i % 10 === 0) edges.push(["A|A.Hub", `A|A.T${i}`, "use", 5, true]);
    }
    // A small bucket still sorts by insertion.
    for (let i = 5; i >= 0; i--) edges.push(["A|A.Small", `A|A.T${i}`, "inherit", 1], ["A|A.Small", `A|A.T${i}`, "call", 1]);
    const model = makeModel([{ name: "A" }], types, edges);
    const t0 = performance.now();
    const result = normalizeModel(model);
    const elapsed = performance.now() - t0;
    const expected = reference(model, result.typeIndex);
    const e = result.edges;
    const actual = Array.from({ length: e.count }, (_, k) => ({ from: e.from[k]!, to: e.to[k]!, kind: e.kind[k]!, locations: e.locations[k]!, uncertain: e.uncertain[k]! }));
    expect(actual).toEqual(expected);
    expect(e.count).toBe(3 * targets + 12);
    expect(elapsed).toBeLessThan(1000);
  });
});
