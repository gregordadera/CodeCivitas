import { describe, expect, it } from "vitest";
import type { CodeSignEntry } from "@codecivitas/core";
import { floorSigns } from "../src/app/floor-signs.js";
import { layoutFloors, paintFloors } from "../src/app/floors.js";
import { SIGN_ERROR_INK } from "../src/app/type-facts.js";
import { buildCityIndex } from "../src/render/city-index.js";
import { floorSignCandidates, FLOOR_SIGNS_MAX, LabelKind } from "../src/render/labels-layout.js";
import type { Floor } from "../src/ui/code.js";
import { gridCity } from "./helpers.js";

function member(name: string, start: number, lines: number, more: Partial<Floor> = {}): Floor {
  return { id: `m:${name}`, name, kind: "method", access: "public", file: 0, start, end: start + lines - 1, loc: lines, ...more };
}

const floors = [member("Mix", 10, 20), member("Blend", 32, 20), member("Clamp", 54, 20), member("Log", 76, 20)];
const stack = layoutFloors(floors);

describe("signs at the floors of an opened building", () => {
  it("says on each floor what its member carries, as code writes it", () => {
    const signs: CodeSignEntry[] = [
      { kind: "obsolete", via: "Obsolete", error: true, member: "m:Mix", memberName: "Mix" },
      { kind: "task", via: "HACK", member: "m:Blend" },
      { kind: "task", via: "TODO", member: "m:Clamp" },
      { kind: "task", via: "todo", member: "m:Clamp" },
      { kind: "obsolete", via: "Obsolete", member: "m:Clamp" },
      // A sign on the type itself stands on the building's sign, not on a floor.
      { kind: "task", via: "FIXME" },
    ];
    const marks = floorSigns(stack, signs);
    expect(marks.get(0)).toEqual({ text: "[Obsolete]", color: SIGN_ERROR_INK, colorNight: expect.any(Array) });
    expect(marks.get(1)).toEqual({ text: "HACK" });
    expect(marks.get(2)).toEqual({ text: "[Obsolete] TODO ×2" });
    expect(marks.has(3)).toBe(false);
  });

  it("falls back to the counts of the member when the type's list is not there", () => {
    const withFacts = [member("A", 10, 20, { facts: { signs: { tasks: 3 } } }), member("B", 32, 20, { facts: { signs: { obsolete: "warning" } } })];
    const marks = floorSigns(layoutFloors(withFacts), undefined);
    expect(marks.get(0)?.text).toBe("TODO ×3");
    expect(marks.get(1)?.text).toBe("[Obsolete]");
    expect(floorSigns(null, [])).toEqual(new Map());
    expect(floorSigns(stack, [])).toEqual(new Map());
  });

  it("adds up the members of a merged slab", () => {
    const many = Array.from({ length: 200 }, (_, k) => member(`F${k}`, 10 + 2 * k, 1));
    const merged = layoutFloors(many);
    expect(merged.merged).toBe(true);
    const signs: CodeSignEntry[] = [{ kind: "task", via: "TODO", member: "m:F0" }, { kind: "task", via: "TODO", member: "m:F1" }];
    const marks = floorSigns(merged, signs);
    expect([...marks.values()].map((m) => m.text)).toEqual(["TODO ×2"]);
  });

  it("hands the signs to the renderer on the slabs, in every lens", () => {
    const signs = floorSigns(stack, [{ kind: "task", via: "TODO", member: "m:Blend" }]);
    for (const lens of ["overview", "unused", "complexity", "changes"] as const) {
      const cut = paintFloors(stack, { node: 5, height: 40, lens, file: 0, chosen: null, reading: null, hover: null, relations: null, typeId: "t", signs });
      expect(cut.slabs.map((s) => s.sign?.text ?? null)).toEqual([null, "TODO", null, null]);
    }
    // Without signs, the slabs are as before.
    const plain = paintFloors(stack, { node: 5, height: 40, lens: "overview", file: 0, chosen: null, reading: null, hover: null, relations: null, typeId: "t" });
    expect(plain.slabs.every((s) => !("sign" in s))).toBe(true);
  });

  it("puts a plate at the facade of each signed slab that faces the eye, at its foot", () => {
    const { city, buildings } = gridCity();
    const index = buildCityIndex(city);
    const node = buildings[0]![0]!;
    const o = node * 4;
    const slabs = [
      { bottom: 20, top: 30, color: "#000000", sign: { text: "TODO" } },
      { bottom: 10, top: 20, color: "#000000" },
      { bottom: 0, top: 10, color: "#000000", sign: { text: "[Obsolete]", color: [1, 2, 3] as const } },
    ];
    const cx = city.lot[o]! + city.lot[o + 2]! / 2;
    const cz = city.lot[o + 1]! + city.lot[o + 3]! / 2;
    // The eye south of the building: the plates stand on the south facade.
    const south = floorSignCandidates(index, node, slabs, [cx, 50, cz + 200]);
    // The obsolete one that is an error first: where plates collide, it wins its place.
    expect(south.map((c) => c.text)).toEqual(["[Obsolete]", "TODO"]);
    expect(south.every((c) => c.kind === LabelKind.Selected && c.node === node)).toBe(true);
    expect(south[1]!.anchor[2]).toBeGreaterThan(city.lot[o + 1]! + city.lot[o + 3]!);
    expect(south[1]!.anchor[1]).toBeGreaterThanOrEqual(20);
    expect(south[1]!.anchor[1]).toBeLessThan(25);
    expect(south[0]!.color).toEqual([1, 2, 3]);
    // The eye east of it: the east facade.
    const east = floorSignCandidates(index, node, slabs, [cx + 200, 50, cz]);
    expect(east[0]!.anchor[0]).toBeGreaterThan(city.lot[o]! + city.lot[o + 2]!);
    // Not a building, or too many: none, or the first ones.
    expect(floorSignCandidates(index, 0, slabs, [0, 0, 0])).toEqual([]);
    const lots = Array.from({ length: 40 }, (_, k) => ({ bottom: k, top: k + 1, color: "#000000", sign: { text: "TODO" } }));
    expect(floorSignCandidates(index, node, lots, [cx, 50, cz + 200])).toHaveLength(FLOOR_SIGNS_MAX);
  });
});
