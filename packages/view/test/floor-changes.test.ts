import { describe, expect, it } from "vitest";
import type { ChangedType, CityChanges } from "@codecivitas/core";
import {
  FLOOR_CHANGE_COLORS,
  floorChanges,
  floorChangesLegend,
  removedText,
  slabChange,
} from "../src/app/floor-changes.js";
import { memberChangeLines } from "../src/app/changes.js";
import { floorTitle, layoutFloors, paintFloors } from "../src/app/floors.js";
import type { Floor } from "../src/ui/code.js";

const TYPE = "t:Shop.Core|Shop.Billing.InvoiceService";

/** A member of the type with its recommended ID, so its signature is the rest of the ID. */
function member(sig: string, start: number, lines: number): Floor {
  return { id: `m:Shop.Core|Shop.Billing.InvoiceService.${sig}`, name: sig.replace(/\(.*$/, ""), kind: "method", access: "public", file: 0, start, end: start + lines - 1, loc: lines };
}

const floors = [member("Issue(Shop.Billing.Invoice)", 10, 20), member("Export(System.IO.Stream)", 32, 10), member("Refund(int)", 44, 8), member("Total()", 54, 6)];
const changed: ChangedType = {
  id: TYPE,
  kind: "changed",
  members: [1, 1],
  memberChanges: { added: ["Refund(int)"], removed: ["Cancel(int)"], changed: ["Issue(Shop.Billing.Invoice)"] },
};
const changes = (types: ChangedType[], members = true): CityChanges => ({
  since: "2026-11-26T10:00:00.000Z",
  types,
  gone: [],
  counts: { added: 0, moved: 0, renamed: 0, changed: types.length, relations: 0, weak: 0, removed: 0, ambiguous: 0 },
  ...(members ? { members: true as const } : {}),
});

const paint = (fc: ReturnType<typeof floorChanges>) =>
  paintFloors(layoutFloors(floors), { node: 1, height: 40, lens: "changes", file: 0, chosen: null, reading: null, hover: null, relations: null, typeId: TYPE, changes: fc });

describe("floors in the lens Changes", () => {
  it("shows the new and the changed members in the colours of the lens, the rest dark", () => {
    const fc = floorChanges(changes([changed]), changed, TYPE);
    const cut = paint(fc);
    expect(cut.slabs.map((s) => s.color)).toEqual([FLOOR_CHANGE_COLORS.changed, FLOOR_CHANGE_COLORS.same, FLOOR_CHANGE_COLORS.added, FLOOR_CHANGE_COLORS.same]);
    expect(cut.slabs.some((s) => s.hatched)).toBe(false);
    const stack = layoutFloors(floors);
    expect(floorTitle(stack, 2, "InvoiceService", { changes: fc })).toContain("new member");
    expect(floorTitle(stack, 0, "InvoiceService", { changes: fc })).toContain("changed (lines or access)");
    expect(floorTitle(stack, 1, "InvoiceService", { changes: fc })).toContain("unchanged");
    // The legend names what this building shows, and the member that went (no floor for it).
    expect(floorChangesLegend(stack.slabs, fc).map((i) => i.text)).toEqual(["floor: new member", "floor: changed (lines or access)", "unchanged", "1 member removed: Cancel(int)"]);
    // The card names them too.
    expect(memberChangeLines(changed)).toEqual(["New members: Refund(int).", "Changed members (lines or access): Issue(Shop.Billing.Invoice).", "Removed members: Cancel(int)."]);
  });

  it("gives a merged slab the strongest state of its members", () => {
    const fc = floorChanges(changes([changed]), changed, TYPE);
    const slab = { members: [floors[1]!, floors[2]!, floors[3]!], from: 0, to: 1, file: 0, lines: 24 };
    expect(slabChange(slab, fc)).toBe("added");
  });

  it("paints every floor of a new type new, none of an unchanged one, and hatches a weak match", () => {
    const added: ChangedType = { id: TYPE, kind: "added" };
    expect(new Set(paint(floorChanges(changes([added]), added, TYPE)).slabs.map((s) => s.color))).toEqual(new Set([FLOOR_CHANGE_COLORS.added]));
    expect(new Set(paint(floorChanges(changes([]), undefined, TYPE)).slabs.map((s) => s.color))).toEqual(new Set([FLOOR_CHANGE_COLORS.same]));
    const weak: ChangedType = { ...changed, kind: "renamed", weak: true };
    const cut = paint(floorChanges(changes([weak]), weak, TYPE));
    expect(cut.slabs.map((s) => s.hatched === true)).toEqual([true, false, true, false]);
  });

  it("says plainly when the members were not compared, and names gone members by count only against hashes", () => {
    const lines: ChangedType = { id: TYPE, kind: "changed", lines: [40, 60] };
    const fc = floorChanges(changes([lines], false), lines, TYPE);
    expect(fc.unknown).toBe(true);
    expect(new Set(paint(fc).slabs.map((s) => s.color))).toEqual(new Set([FLOOR_CHANGE_COLORS.unknown]));
    expect(floorChangesLegend(layoutFloors(floors).slabs, fc)[0]!.text).toMatch(/not compared/);
    const hashed: ChangedType = { id: TYPE, kind: "changed", members: [0, 2], memberChanges: { removed: ["AAAA", "BBBB"], hashed: true } };
    const h = floorChanges(changes([hashed]), hashed, TYPE);
    expect(removedText(h)).toBe("2 members removed (no floor any more)");
    expect(memberChangeLines(hashed)).toEqual([]);
  });
});
