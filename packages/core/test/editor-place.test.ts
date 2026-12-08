import { describe, expect, it } from "vitest";
import { editorPlaceOf, PlaceIndex, type Member, type Model, type SourceSpan, type TypeNode } from "@codecivitas/core";

type PlaceModel = Pick<Model, "types" | "members"> & { source?: Pick<Model["source"], "files"> };

function type(id: string, files: SourceSpan[], outer: string | null = null): TypeNode {
  return {
    id,
    project: "p:Shop",
    ns: "Shop",
    name: id.slice(id.lastIndexOf(".") + 1),
    qualifiedName: id,
    kind: "class",
    access: "public",
    outer,
    generated: false,
    files,
    metrics: { loc: 10, members: 1 },
  };
}

function member(id: string, typeId: string, file: number, start: number, end: number): Member {
  return { id, type: typeId, name: id.slice(id.lastIndexOf(".") + 1), kind: "method", access: "public", file, start, end, loc: end - start + 1 };
}

/**
 * Cart.cs: Cart 5-60 with Add 10-20, nested Cart.Line 25-40 with Total 30-35, and Cart.Clear 45-50.
 * Cart.Partial.cs: the second part of Cart 3-30 with Remove 8-12. Order.cs: Order 4-9 and OrderId 12-14.
 * AssemblyInfo.cs: read, no types. Tests/Cart.cs: another file of the same name, not analysed.
 */
const model: PlaceModel = {
  types: [
    type("Shop.Cart", [
      { path: "src/Shop/Cart.cs", start: 5, end: 60 },
      { path: "src/Shop/Cart.Partial.cs", start: 3, end: 30 },
    ]),
    type("Shop.Cart.Line", [{ path: "src/Shop/Cart.cs", start: 25, end: 40 }], "Shop.Cart"),
    type("Shop.Order", [{ path: "src/Shop/Order.cs", start: 4, end: 9 }]),
    type("Shop.OrderId", [{ path: "src/Shop/Order.cs", start: 12, end: 14 }]),
  ],
  members: [
    member("Shop.Cart.Add", "Shop.Cart", 0, 10, 20),
    member("Shop.Cart.Clear", "Shop.Cart", 0, 45, 50),
    member("Shop.Cart.Remove", "Shop.Cart", 1, 8, 12),
    member("Shop.Cart.Line.Total", "Shop.Cart.Line", 0, 30, 35),
  ],
  source: { files: [{ path: "src/Shop/Properties/AssemblyInfo.cs", hash: "0" }] },
};

describe("editorPlaceOf: a place of the editor in the city", () => {
  it("finds the innermost member and type that hold the line", () => {
    expect(editorPlaceOf(model, { path: "src/Shop/Cart.cs", line: 12 })).toEqual({ state: "found", file: "src/Shop/Cart.cs", typeId: "Shop.Cart", memberId: "Shop.Cart.Add", how: "member" });
    expect(editorPlaceOf(model, { path: "src/Shop/Cart.cs", line: 22 })).toEqual({ state: "found", file: "src/Shop/Cart.cs", typeId: "Shop.Cart", how: "type" });
  });

  it("takes a nested type for its own lines, and the outer type around it", () => {
    expect(editorPlaceOf(model, { path: "src/Shop/Cart.cs", line: 32 })).toMatchObject({ typeId: "Shop.Cart.Line", memberId: "Shop.Cart.Line.Total", how: "member" });
    expect(editorPlaceOf(model, { path: "src/Shop/Cart.cs", line: 26 })).toMatchObject({ typeId: "Shop.Cart.Line", how: "type" });
    expect(editorPlaceOf(model, { path: "src/Shop/Cart.cs", line: 41 })).toMatchObject({ typeId: "Shop.Cart", how: "type" });
    expect(editorPlaceOf(model, { path: "src/Shop/Cart.cs", line: 46 })).toMatchObject({ typeId: "Shop.Cart", memberId: "Shop.Cart.Clear" });
  });

  it("answers each file of a partial type with its own members", () => {
    expect(editorPlaceOf(model, { path: "src/Shop/Cart.Partial.cs", line: 9 })).toEqual({ state: "found", file: "src/Shop/Cart.Partial.cs", typeId: "Shop.Cart", memberId: "Shop.Cart.Remove", how: "member" });
    // Line 12 of Cart.cs is in Add; of Cart.Partial.cs in Remove: the file decides, not the line alone.
    expect(editorPlaceOf(model, { path: "src/Shop/Cart.cs", line: 12 })).toMatchObject({ memberId: "Shop.Cart.Add" });
    expect(editorPlaceOf(model, { path: "src/Shop/Cart.Partial.cs", line: 25 })).toMatchObject({ typeId: "Shop.Cart", how: "type" });
  });

  it("ignores case and separators, as Windows does, and a leading ./", () => {
    expect(editorPlaceOf(model, { path: "SRC\\shop\\cart.CS", line: 12 })).toMatchObject({ state: "found", file: "src/Shop/Cart.cs", memberId: "Shop.Cart.Add" });
    expect(editorPlaceOf(model, { path: "./src//Shop/Order.cs", line: 5 })).toMatchObject({ typeId: "Shop.Order" });
  });

  it("takes the nearest type of the file for a line outside every type, the outer one of two as near", () => {
    // Line 1: a using above Order (4-9).
    expect(editorPlaceOf(model, { path: "src/Shop/Order.cs", line: 1 })).toEqual({ state: "found", file: "src/Shop/Order.cs", typeId: "Shop.Order", how: "nearest" });
    // Line 11 lies 2 after Order and 1 before OrderId.
    expect(editorPlaceOf(model, { path: "src/Shop/Order.cs", line: 11 })).toMatchObject({ typeId: "Shop.OrderId", how: "nearest" });
    // Past the end of the file as the analysis knew it.
    expect(editorPlaceOf(model, { path: "src/Shop/Order.cs", line: 900 })).toMatchObject({ typeId: "Shop.OrderId", how: "nearest" });
    // Line 70 of Cart.cs: Cart (5-60) and nothing else near; Cart.Line lies inside it.
    expect(editorPlaceOf(model, { path: "src/Shop/Cart.cs", line: 70 })).toMatchObject({ typeId: "Shop.Cart", how: "nearest" });
  });

  it("takes the first type of the file when no line is given, the outer one of two", () => {
    expect(editorPlaceOf(model, { path: "src/Shop/Cart.cs" })).toEqual({ state: "found", file: "src/Shop/Cart.cs", typeId: "Shop.Cart", how: "file" });
    expect(editorPlaceOf(model, { path: "src/Shop/Order.cs" })).toMatchObject({ typeId: "Shop.Order", how: "file" });
    // A line of 0 or less is no line.
    expect(editorPlaceOf(model, { path: "src/Shop/Order.cs", line: 0 })).toMatchObject({ typeId: "Shop.Order", how: "file" });
  });

  it("says when a file declares no type, and when the analysis does not know it", () => {
    expect(editorPlaceOf(model, { path: "src/Shop/Properties/AssemblyInfo.cs", line: 3 })).toEqual({ state: "noTypes", file: "src/Shop/Properties/AssemblyInfo.cs" });
    expect(editorPlaceOf(model, { path: "src/Shop/New.cs", line: 3 })).toEqual({ state: "unknownFile" });
    expect(editorPlaceOf({ types: model.types, members: model.members }, { path: "src/Shop/Properties/AssemblyInfo.cs" })).toEqual({ state: "unknownFile" });
  });

  it("never matches a file by its tail, nor a path that leaves the solution's folder", () => {
    // tests/Shop/Cart.cs is not analysed: it never lands on src/Shop/Cart.cs.
    expect(editorPlaceOf(model, { path: "tests/Shop/Cart.cs", line: 12 })).toEqual({ state: "unknownFile" });
    expect(editorPlaceOf(model, { path: "Cart.cs", line: 12 })).toEqual({ state: "unknownFile" });
    for (const path of ["../src/Shop/Cart.cs", "src/../../x/src/Shop/Cart.cs", "/src/Shop/Cart.cs", "C:/src/Shop/Cart.cs", "", "..", "."]) {
      expect(editorPlaceOf(model, { path, line: 12 }), path).toEqual({ state: "unknownFile" });
    }
    // A model that lists a file outside the folder ("../") never answers for it either.
    const outside: PlaceModel = { ...model, types: [...model.types, type("Shop.Linked", [{ path: "../Shared/Linked.cs", start: 1, end: 9 }])] };
    expect(editorPlaceOf(outside, { path: "../Shared/Linked.cs", line: 2 })).toEqual({ state: "unknownFile" });
  });

  it("uses a place index the caller keeps", () => {
    const index = new PlaceIndex(model);
    expect(editorPlaceOf(model, { path: "src/Shop/Cart.cs", line: 32 }, index)).toMatchObject({ memberId: "Shop.Cart.Line.Total" });
  });

  it("is quick on a large model", () => {
    const types: TypeNode[] = [];
    const members: Member[] = [];
    for (let i = 0; i < 20_000; i++) {
      types.push(type(`Big.T${i}`, [{ path: `src/F${i % 4000}.cs`, start: (i % 5) * 100 + 1, end: (i % 5) * 100 + 90 }]));
      for (let k = 0; k < 5; k++) members.push(member(`Big.T${i}.M${k}`, `Big.T${i}`, 0, (i % 5) * 100 + 2 + k * 15, (i % 5) * 100 + 14 + k * 15));
    }
    const big: PlaceModel = { types, members };
    const t0 = performance.now();
    const answer = editorPlaceOf(big, { path: "src/F17.cs", line: 220 });
    expect(answer).toMatchObject({ state: "found", how: "member" });
    expect(performance.now() - t0).toBeLessThan(1500);
  });
});
