import { describe, expect, it } from "vitest";
import { allocateCity, checkCity, decodeCity, encodeCity, NodeKind, Roof, type CityPackage } from "@codecivitas/core";

/** land(0) → city(1) → district(2) → building(3), building(4) */
function tinyCity(): CityPackage {
  const c = allocateCity(5, { provider: "test", solution: "T.sln" }, "full");
  c.strings = ["~root", "p:A", "~n:p:A|A", "t:A|A.X", "t:A|A.Y", "T", "A", "X", "Y"];
  c.palette = ["#888888", "#4477aa"];
  const rows: [NodeKind, number, number, number, number, [number, number, number, number], number][] = [
    [NodeKind.Land, -1, 5, 0, 5, [0, 0, 100, 100], 0],
    [NodeKind.City, 0, 5, 1, 6, [10, 10, 50, 50], 0],
    [NodeKind.District, 1, 5, 2, 6, [12, 12, 40, 40], 0],
    [NodeKind.Building, 2, 4, 3, 7, [14, 14, 5, 5], 20],
    [NodeKind.Building, 2, 5, 4, 8, [22, 14, 5, 5], 8],
  ];
  rows.forEach(([kind, parent, end, id, label, lot, h], i) => {
    c.kind[i] = kind;
    c.parent[i] = parent;
    c.subtreeEnd[i] = end;
    c.idRef[i] = id;
    c.labelRef[i] = label;
    c.lot.set(lot, i * 4);
    c.height[i] = h;
    c.color[i] = kind === NodeKind.Building ? 1 : 0;
    c.roof[i] = Roof.Flat;
  });
  c.bounds = { minX: 0, minZ: 0, maxX: 100, maxZ: 100, maxHeight: 20 };
  return c;
}

describe("city package", () => {
  it("accepts a well-formed package", () => {
    expect(checkCity(tinyCity())).toEqual([]);
  });

  it("detects lots outside their parent and broken pre-order", () => {
    const c = tinyCity();
    c.lot[4 * 4] = 90;
    c.parent[3] = 4;
    const problems = checkCity(c);
    expect(problems.some((p) => p.includes("not inside parent"))).toBe(true);
    expect(problems.some((p) => p.includes("must come before"))).toBe(true);
  });

  it("round-trips through the transport encoding", () => {
    const c = tinyCity();
    const wire = JSON.parse(JSON.stringify(encodeCity(c)));
    const back = decodeCity(wire);
    expect(back.nodeCount).toBe(5);
    expect([...back.lot]).toEqual([...c.lot]);
    expect([...back.parent]).toEqual([...c.parent]);
    expect([...back.height]).toEqual([...c.height]);
    expect(checkCity(back)).toEqual([]);
  });
});
