import { describe, expect, it } from "vitest";
import type { MemberRelation, MemberRelations } from "@codecivitas/core";
import {
  FLOOR_COLORS,
  FLOOR_MIN_SHARE,
  floorLines,
  floorTarget,
  floorTitle,
  layoutFloors,
  paintFloors,
  slabOfMember,
  type FloorPaintOptions,
} from "../src/app/floors.js";
import type { Floor } from "../src/ui/code.js";

/** A member at lines `start`..`start + lines - 1` of file 0. */
function member(name: string, start: number, lines: number, more: Partial<Floor> = {}): Floor {
  return { id: `m:${name}`, name, kind: "method", access: "public", file: 0, start, end: start + lines - 1, loc: lines, ...more };
}

/** Members one after the other, each with the given number of lines. */
function members(...lines: number[]): Floor[] {
  let at = 10;
  return lines.map((n, k) => {
    const m = member(`M${k}`, at, n);
    at += n + 2; // a blank line and a comment between two members
    return m;
  });
}

const shares = (floors: Floor[], options = {}) => layoutFloors(floors, options).slabs.map((s) => s.to - s.from);
const sum = (list: number[]) => list.reduce((a, b) => a + b, 0);

describe("floors of an opened building", () => {
  it("stacks the members in source order, top first, as thick as their lines", () => {
    const stack = layoutFloors(members(10, 30, 20, 40));
    expect(stack.slabs.map((s) => s.members.map((m) => m.name))).toEqual([["M0"], ["M1"], ["M2"], ["M3"]]);
    expect(stack.lines).toBe(100);
    expect(stack.merged).toBe(false);
    expect(stack.slabs.map((s) => [+s.from.toFixed(6), +s.to.toFixed(6)])).toEqual([[0, 0.1], [0.1, 0.4], [0.4, 0.6], [0.6, 1]]);
    // Blank lines and comments between members are not floors: the slabs fill the whole height.
    expect(stack.slabs[0]!.from).toBe(0);
    expect(stack.slabs.at(-1)!.to).toBe(1);
  });

  it("is empty for a type without members", () => {
    expect(layoutFloors([])).toEqual({ slabs: [], lines: 0, merged: false });
  });

  it("raises thin floors to the minimum and takes the room from the thick ones in proportion", () => {
    // Three one-line fields next to two long methods: 1 % each.
    const s = shares(members(1, 1, 1, 150, 147));
    for (const thin of s.slice(0, 3)) expect(thin).toBeCloseTo(FLOOR_MIN_SHARE, 12);
    expect(sum(s)).toBeCloseTo(1, 10);
    expect(s[3]! / s[4]!).toBeCloseTo(150 / 147, 10);
    expect(layoutFloors(members(1, 1, 1, 150, 147)).merged).toBe(false);
  });

  it("keeps raising until no floor is below the minimum", () => {
    // After the first round the 7-line floor would fall below the minimum as well.
    const s = shares(members(...new Array<number>(14).fill(1), 7, 240));
    expect(Math.min(...s)).toBeGreaterThanOrEqual(FLOOR_MIN_SHARE - 1e-12);
    expect(sum(s)).toBeCloseTo(1, 10);
  });

  it("merges thin floors into slabs of several members when there are too many", () => {
    // 200 one-line members: 200 hairlines would be unreadable.
    const stack = layoutFloors(members(...new Array<number>(200).fill(1)));
    expect(stack.merged).toBe(true);
    expect(stack.slabs.length).toBeLessThanOrEqual(16);
    expect(sum(stack.slabs.map((s) => s.members.length))).toBe(200);
    // Groups of nearly equal size, in source order.
    const sizes = stack.slabs.map((s) => s.members.length);
    expect(Math.max(...sizes) - Math.min(...sizes)).toBeLessThanOrEqual(1);
    expect(stack.slabs.flatMap((s) => s.members.map((m) => m.name))).toEqual(members(...new Array<number>(200).fill(1)).map((m) => m.name));
    expect(Math.min(...stack.slabs.map((s) => s.to - s.from))).toBeGreaterThanOrEqual(FLOOR_MIN_SHARE - 1e-12);
  });

  it("keeps thick floors on their own between merged runs", () => {
    const lines = [...new Array<number>(30).fill(1), 400, ...new Array<number>(30).fill(1)];
    const stack = layoutFloors(members(...lines));
    const thick = stack.slabs.findIndex((s) => s.lines === 400);
    expect(stack.slabs[thick]!.members).toHaveLength(1);
    expect(stack.slabs.slice(0, thick).every((s) => s.members.length > 1)).toBe(true);
    expect(stack.slabs.slice(thick + 1).every((s) => s.members.length > 1)).toBe(true);
    expect(sum(stack.slabs.map((s) => s.to - s.from))).toBeCloseTo(1, 10);
  });

  it("gives every floor the same thickness when even the minimum does not fit", () => {
    // Three thick floors and a thin one: four times the minimum is more than the height.
    const s = shares(members(31, 31, 31, 7), { minShare: 0.3 });
    expect(s).toEqual([0.25, 0.25, 0.25, 0.25]);
  });

  it("stacks the files of a partial type one after the other, with a gap between them", () => {
    const floors = [member("A", 10, 20), member("B", 40, 20), member("C", 5, 40, { file: 1 })];
    const stack = layoutFloors(floors);
    expect(stack.slabs.map((s) => s.file)).toEqual([0, 0, 1]);
    const gap = stack.slabs[2]!.from - stack.slabs[1]!.to;
    expect(gap).toBeGreaterThan(0);
    expect(stack.slabs[1]!.from).toBe(stack.slabs[0]!.to);
    // Thickness still follows the lines: 20 : 20 : 40.
    const s = stack.slabs.map((x) => x.to - x.from);
    expect(s[2]! / s[0]!).toBeCloseTo(2, 10);
    expect(stack.slabs.at(-1)!.to).toBe(1);
    // Thin floors of two files are never merged into one slab.
    const many = [...members(...new Array<number>(60).fill(1)), ...members(...new Array<number>(60).fill(1)).map((m) => ({ ...m, id: `${m.id}b`, file: 1 }))];
    expect(layoutFloors(many).slabs.every((slab) => new Set(slab.members.map((m) => m.file)).size === 1)).toBe(true);
  });

  it("puts members without known lines last, with their lines of code as thickness", () => {
    const lost = member("Lost", 0, 0, { file: null, start: 0, end: 0, loc: 12 });
    const noLines = member("NoLines", 0, 0, { file: 0, start: 0, end: 0, loc: 0 });
    expect(floorLines(lost)).toBe(12);
    expect(floorLines(noLines)).toBe(1);
    const stack = layoutFloors([noLines, member("A", 10, 40), member("B", 60, 48), lost]);
    expect(stack.slabs.map((s) => s.members.map((m) => m.name).join("+"))).toEqual(["A", "B", "NoLines", "Lost"]);
    expect(stack.slabs.map((s) => s.file)).toEqual([0, 0, null, null]);
    // A slab of members without a place has no member to go to.
    expect(floorTarget(stack, 0)?.name).toBe("A");
    expect(floorTarget(stack, 2)).toBeNull();
    expect(floorTarget(stack, 3)).toBeNull();
    expect(floorTarget(stack, 9)).toBeNull();
  });
});

describe("what the renderer gets for the floors", () => {
  const floors = [member("Open", 10, 30), member("Hidden", 50, 30, { access: "private" }), member("Other", 5, 40, { file: 1 })];
  const stack = layoutFloors(floors);
  const base: FloorPaintOptions = { node: 7, height: 40, lens: "visibility", file: 0, chosen: null, reading: null, hover: null, relations: null, typeId: "t:T" };

  it("turns shares into metres from the top down and colours by visibility", () => {
    const cut = paintFloors(stack, base);
    expect(cut.node).toBe(7);
    expect(cut.slabs[0]!.top).toBe(40);
    expect(cut.slabs.at(-1)!.bottom).toBeCloseTo(0, 10);
    for (let k = 1; k < cut.slabs.length; k++) expect(cut.slabs[k]!.top).toBeLessThanOrEqual(cut.slabs[k - 1]!.bottom + 1e-9);
    expect(cut.slabs.map((s) => s.color)).toEqual([FLOOR_COLORS.public, FLOOR_COLORS.internal, FLOOR_COLORS.public]);
    // The other file of the partial type is subdued, the file the panel shows is not.
    expect(cut.slabs.map((s) => s.muted === true)).toEqual([false, false, true]);
    expect(cut.seam).toBeGreaterThan(0);
    expect(cut.seam).toBeLessThan((cut.slabs[0]!.top - cut.slabs[0]!.bottom) / 4);
    // Showing the other file swaps what is subdued.
    expect(paintFloors(stack, { ...base, file: 1 }).slabs.map((s) => s.muted === true)).toEqual([true, true, false]);
  });

  it("puts the mark on the floor the code panel reports, and none above the first member", () => {
    expect(paintFloors(stack, { ...base, reading: "m:Hidden" }).mark).toBe(1);
    expect(paintFloors(stack, { ...base, reading: null }).mark).toBeNull();
    expect(paintFloors(stack, { ...base, reading: "m:Gone" }).mark).toBeNull();
    // In a merged slab the mark is on the slab that holds the member.
    const merged = layoutFloors(members(...new Array<number>(100).fill(1)));
    const at = slabOfMember(merged, "m:M57");
    expect(merged.slabs[at]!.members.some((m) => m.name === "M57")).toBe(true);
    expect(paintFloors(merged, { ...base, reading: "m:M57" }).mark).toBe(at);
  });

  it("passes the slab under the pointer on, if there is such a slab", () => {
    expect(paintFloors(stack, { ...base, hover: 2 }).hover).toBe(2);
    expect(paintFloors(stack, { ...base, hover: 9 }).hover).toBeNull();
  });

  it("goes to the member of a slab on a click", () => {
    expect(floorTarget(stack, 1)?.id).toBe("m:Hidden");
    // A merged slab goes to its first member.
    const merged = layoutFloors(members(...new Array<number>(100).fill(1)));
    expect(floorTarget(merged, 2)).toBe(merged.slabs[2]!.members[0]);
  });

  const rel = (id: string, type: string, count = 1): MemberRelation => ({ id, type, owner: "T", name: id.slice(2), kind: "method", access: "public", file: 0, line: 1, edge: "call", count });
  const relations = (callers: MemberRelation[], callees: MemberRelation[], known = true): MemberRelations => ({ id: "m:Open", known, callers, callees, moreCallers: 0, moreCallees: 0 });

  it("colours the floors by their part in the relations of the chosen member", () => {
    const r = relations([rel("m:Other", "t:T"), rel("m:Far", "t:Elsewhere")], [rel("m:Hidden", "t:T", 3)]);
    const cut = paintFloors(stack, { ...base, lens: "relations", chosen: "m:Open", relations: r });
    // The chosen floor, the one it uses (warm), the one that uses it (cool).
    expect(cut.slabs.map((s) => s.color)).toEqual([FLOOR_COLORS.chosen, FLOOR_COLORS.dependency, FLOOR_COLORS.dependent]);
    // Used in both directions: both.
    const both = relations([rel("m:Hidden", "t:T")], [rel("m:Hidden", "t:T")]);
    expect(paintFloors(stack, { ...base, lens: "relations", chosen: "m:Open", relations: both }).slabs[1]!.color).toBe(FLOOR_COLORS.mutual);
  });

  it("shows which floors have relations at all when the model says so, and stays neutral when it does not", () => {
    const counted = [member("Busy", 10, 30, { callers: 2, callees: 0 }), member("Quiet", 50, 30, { callers: 0, callees: 0 })];
    const cut = paintFloors(layoutFloors(counted), { ...base, lens: "relations" });
    expect(cut.slabs.map((s) => s.color)).toEqual([FLOOR_COLORS.active, FLOOR_COLORS.idle]);
    // Without `memberEdges` nothing is known: one neutral colour, no floor is singled out.
    const plain = paintFloors(stack, { ...base, lens: "relations", chosen: null, relations: relations([], [], false) });
    expect(new Set(plain.slabs.map((s) => s.color))).toEqual(new Set([FLOOR_COLORS.plain]));
  });

  it("names a floor under the pointer", () => {
    expect(floorTitle(stack, 0, "T")).toBe("Open · public method · 30 lines");
    expect(floorTitle(stack, 2, "T", { files: ["src/T.cs", "src/T.Other.cs"], shownFile: 0 })).toBe("Other · public method · 40 lines · in T.Other.cs");
    const merged = layoutFloors(members(...new Array<number>(100).fill(1)));
    expect(floorTitle(merged, 0, "T")).toMatch(/^M0 … M\d+ · \d+ members · \d+ lines$/);
    const ctor = layoutFloors([member(".ctor", 10, 5, { kind: "constructor" })]);
    expect(floorTitle(ctor, 0, "Invoice")).toBe("Invoice · public ctor · 5 lines");
    const lost = layoutFloors([member("A", 10, 40), member("Lost", 0, 0, { file: null, start: 0, end: 0, loc: 1 })]);
    expect(floorTitle(lost, 1, "T")).toBe("Lost · public method · 1 line · place in the source unknown");
    const r = relations([], [rel("m:Hidden", "t:T", 3)]);
    expect(floorTitle(stack, 1, "T", { relations: r, typeId: "t:T" })).toBe("Hidden · private method · 30 lines · used by the chosen member 3×");
    expect(floorTitle(stack, 9, "T")).toBe("");
  });

  it("names the template of a component by its own word and its file, never as a destructor", () => {
    const component = layoutFloors([
      member("open", 11, 3),
      member("~template", 1, 8, { nativeKind: "template", file: 1 }),
    ]);
    const files = ["src/app/orders/order-list.component.ts", "src/app/orders/order-list.component.html"];
    const slab = component.slabs.findIndex((s) => s.members[0]!.name === "~template");
    expect(floorTitle(component, slab, "OrderListComponent", { files, shownFile: 0 })).toBe("~template · public template · 8 lines · in order-list.component.html");
    expect(floorTitle(component, slab, "OrderListComponent", { files, shownFile: 1 })).toBe("~template · public template · 8 lines");
  });
});
