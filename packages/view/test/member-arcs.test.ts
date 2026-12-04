import { describe, expect, it } from "vitest";
import {
  DEFAULT_FOCUS,
  EMPTY_SCENE,
  type Focus,
  type MemberRelation,
  type MemberRelations,
  type ResolvedScene,
} from "@codecivitas/core";
import { paintMemberRelations, relationName, type MemberFocus } from "../src/app/member-arcs.js";
import { RELATION_COLORS, roleOfColor, type RelationsContext } from "../src/app/relations.js";
import { NodeState } from "../src/render/types.js";
import { gridCity } from "./helpers.js";

const { city, buildings, districts } = gridCity();
const id = (i: number) => city.strings[city.idRef[i]!]!;
const byId = new Map<string, number>();
for (let i = 0; i < city.nodeCount; i++) byId.set(id(i), i);

/** The opened building, two buildings of its district and one in the other city. */
const FOCUS = buildings[0]![4]!;
const NEAR = buildings[0]![5]!;
const NEXT = buildings[0]![2]!;
const FAR = buildings[2]![0]!;

function ctx(focus: Partial<Focus> = {}): RelationsContext {
  const scene: ResolvedScene = { ...EMPTY_SCENE, lens: "relations", focus: { ...DEFAULT_FOCUS, ...focus }, select: [id(FOCUS)] };
  return { city, indexOf: (x) => byId.get(x), scene };
}

function rel(name: string, node: number, more: Partial<MemberRelation> = {}): MemberRelation {
  return { id: `m:${name}`, type: id(node), owner: id(node), name, kind: "method", access: "public", file: 0, line: 1, edge: "call", count: 1, ...more };
}

function relations(callers: MemberRelation[], callees: MemberRelation[], more: Partial<MemberRelations> = {}): MemberRelations {
  return { id: "m:Chosen", known: true, callers, callees, moreCallers: 0, moreCallees: 0, ...more };
}

function focus(r: MemberRelations, height: number | null = 12): MemberFocus {
  return { node: FOCUS, typeId: id(FOCUS), label: "Focus.Chosen", relations: r, ...(height !== null ? { height } : {}) };
}

describe("arcs from a floor", () => {
  it("draws callers towards the floor and callees away from it, attached at its height", () => {
    const paint = paintMemberRelations(ctx(), focus(relations([rel("Post", NEAR, { count: 2 })], [rel("Save", FAR, { edge: "use", count: 3, uncertain: true })])))!;
    expect(paint.mode).toBe("focus");
    expect(paint.daylight).toBe("dusk");
    expect(paint.arcs).toHaveLength(2);
    const incoming = paint.arcs.find((a) => a.to === FOCUS)!;
    const outgoing = paint.arcs.find((a) => a.from === FOCUS)!;
    // The arc points from what depends to what it depends on; the end at the opened building is the floor.
    expect(incoming).toMatchObject({ from: NEAR, to: FOCUS, toHeight: 12, arc: { from: id(NEAR), to: id(FOCUS), kind: "call", count: 2, uncertain: false, distance: 1 } });
    expect(incoming.fromHeight).toBeUndefined();
    expect(outgoing).toMatchObject({ from: FOCUS, to: FAR, fromHeight: 12, arc: { kind: "use", count: 3, uncertain: true } });
    expect(outgoing.toHeight).toBeUndefined();
    expect([paint.incoming, paint.outgoing]).toEqual([1, 1]);
    expect(paint.truncated).toBe(false);
  });

  it("is one arc per building, direction and kind, with the places in the code added up", () => {
    const callers = [rel("A", NEAR, { count: 2 }), rel("B", NEAR, { count: 5, uncertain: true }), rel("C", NEAR, { edge: "event", count: 1 }), rel("D", NEXT)];
    const paint = paintMemberRelations(ctx(), focus(relations(callers, [])))!;
    expect(paint.arcs.map((a) => [a.from, a.arc.kind, a.arc.count, a.arc.edges, a.arc.uncertain])).toEqual([
      [NEAR, "call", 7, 2, false], // uncertain only if every part is
      [NEXT, "call", 1, 1, false],
      [NEAR, "event", 1, 1, false],
    ]);
    // A click on the far end opens the member with the most places in the code.
    expect(paint.ends.get(NEAR)?.name).toBe("B");
    expect(paint.ends.get(NEXT)?.name).toBe("D");
    expect(paint.ends.has(FOCUS)).toBe(false);
    // Labels: the member at the focus, then the far ends, strongest first; several members are counted.
    expect(paint.labels.map((l) => [l.node, l.text])).toEqual([
      [FOCUS, "Focus.Chosen"],
      [NEAR, `${id(NEAR)} · 3 members`],
      [NEXT, `${id(NEXT)}.D`],
    ]);
  });

  it("draws no arcs inside the type; those relations are floor colours", () => {
    const own = rel("Helper", FOCUS, { count: 4 });
    const paint = paintMemberRelations(ctx(), focus(relations([own, rel("Post", NEAR)], [own, rel("Chosen", FOCUS, { id: "m:Chosen" })])))!;
    expect(paint.arcs).toHaveLength(1);
    expect(paint.arcs[0]!.from).toBe(NEAR);
    // The member itself (recursion) is not counted as a relation to another floor.
    expect(paint.within).toEqual({ callers: 1, callees: 1 });
    expect(paint.ends.has(FOCUS)).toBe(false);
  });

  it("says nothing without relations between members in the model", () => {
    expect(paintMemberRelations(ctx(), focus(relations([], [], { known: false })))).toBeNull();
    // Known but empty: a focus without arcs, the rest is dimmed.
    const empty = paintMemberRelations(ctx(), focus(relations([], [])))!;
    expect(empty.arcs).toEqual([]);
    expect(empty.states![NEAR]).toBe(NodeState.Dimmed);
    expect(empty.states![FOCUS]).toBe(NodeState.Highlighted);
  });

  it("lights what takes part in the colour of its role and dims the rest", () => {
    const paint = paintMemberRelations(ctx(), focus(relations([rel("Post", NEAR), rel("Both", NEXT)], [rel("Save", FAR), rel("Both2", NEXT)])))!;
    expect(roleOfColor(paint, city, FAR)).toEqual({ role: "dependency", far: false }); // the member uses it: warm
    expect(roleOfColor(paint, city, NEAR)).toEqual({ role: "dependent", far: false }); // it uses the member: cool
    expect(roleOfColor(paint, city, NEXT)).toEqual({ role: "mutual", far: false });
    expect(paint.palette![paint.colors![FAR]!]).toBe(RELATION_COLORS.dependency);
    expect(paint.states![FAR]).toBe(NodeState.Highlighted);
    // Districts and cities above an end stay lit; an unrelated building is dimmed.
    expect(paint.states![districts[2]!]).toBe(0);
    expect(paint.states![buildings[3]![0]!]).toBe(NodeState.Dimmed);
    expect(paint.states![districts[3]!]).toBe(NodeState.Dimmed);
    // "Hide the rest" hides buildings, not ground.
    const isolated = paintMemberRelations(ctx({ rest: "isolate" }), focus(relations([rel("Post", NEAR)], [])))!;
    expect(isolated.states![buildings[3]![0]!]).toBe(NodeState.Hidden);
    expect(isolated.states![districts[3]!]).toBe(NodeState.Hidden);
  });

  it("follows direction and kinds of the focus settings", () => {
    const r = relations([rel("Post", NEAR)], [rel("Save", FAR, { edge: "use" })]);
    expect(paintMemberRelations(ctx({ direction: "in" }), focus(r))!.arcs.map((a) => a.from)).toEqual([NEAR]);
    expect(paintMemberRelations(ctx({ direction: "out" }), focus(r))!.arcs.map((a) => a.to)).toEqual([FAR]);
    expect(paintMemberRelations(ctx({ kinds: ["use"] }), focus(r))!.arcs.map((a) => a.arc.kind)).toEqual(["use"]);
  });

  it("attaches at the roof while the floors are not known, and reports what the server left out", () => {
    const paint = paintMemberRelations(ctx(), focus(relations([rel("Post", NEAR)], [], { moreCallers: 12 }), null))!;
    expect(paint.arcs[0]!.toHeight).toBeUndefined();
    expect(paint.truncated).toBe(true);
    // A member of a type the city does not show is left out.
    const gone = paintMemberRelations(ctx(), focus(relations([{ ...rel("Post", NEAR), type: "t:gone" }], [])))!;
    expect(gone.arcs).toEqual([]);
  });

  it("names a related member", () => {
    expect(relationName({ owner: "InvoiceService", name: "Issue", kind: "method" })).toBe("InvoiceService.Issue");
    expect(relationName({ owner: "Invoice", name: ".ctor", kind: "constructor" })).toBe("new Invoice");
  });
});
