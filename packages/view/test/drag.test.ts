import { describe, expect, it } from "vitest";
import type { FreeLotsInfo, ServerMessage, ViewMessage } from "@codecivitas/core";
import { BuildMode, type BuildNote } from "../src/app/build-mode.js";
import {
  decideDrag,
  DRAG_THRESHOLD_PX,
  dropAction,
  DragSession,
  snapLot,
  snapMargin,
  type DragSubject,
  type FreeLot,
} from "../src/app/drag.js";
import type { LotHit } from "../src/render/types.js";

// A district (node 3) with a field from 100 to 160 in both directions. The building in hand is 6 × 6 at (110, 110).
const subject: DragSubject = { node: 10, id: "t:A", name: "Alpha", district: 3, lot: { x: 110, z: 110, w: 6, d: 6 } };
const names: Record<number, string> = { 10: "Alpha", 11: "Beta", 12: "Gamma", 20: "Delta" };
const nameOf = (node: number) => names[node] ?? `#${node}`;
const lot = (x: number, z: number, brownfield = false): FreeLot => ({ x, z, w: 6, d: 6, brownfield });
const free = (lots: FreeLot[]): FreeLotsInfo => ({ id: "t:A", district: "~n:P|N", field: { x: 100, z: 100, w: 60, d: 60 }, lot: subject.lot, lots, more: false });
const ground = (x: number, z: number, district = 3): LotHit => ({ district, x, z, w: 0, d: 0, occupant: null, at: { x, z } });
const building = (node: number, x: number, z: number, size = 6, district = 3): LotHit => ({ district, x, z, w: size, d: size, occupant: node, at: { x: x + 1, z: z + size } });

describe("dragging a building: what letting go would do", () => {
  it("changes nothing on the building itself", () => {
    const d = decideDrag(subject, building(10, 110, 110), null, nameOf);
    expect(d).toMatchObject({ outcome: "home", state: "ok", target: { x: 110, z: 110 }, other: null });
    expect(dropAction(subject, d, nameOf)).toEqual({ kind: "none", say: null });
  });

  it("swaps with a building of the same size in the same district", () => {
    const d = decideDrag(subject, building(11, 130, 110), null, nameOf);
    expect(d).toMatchObject({ outcome: "swap", state: "swap", target: { x: 130, z: 110 }, other: 11, hint: "Swap with Beta" });
    expect(dropAction(subject, d, nameOf)).toEqual({ kind: "swap", id: "t:A", other: 11, label: "Alpha and Beta swapped lots" });
  });

  it("is blocked on a building of another size, and aims at its lot", () => {
    const d = decideDrag(subject, building(12, 130, 130, 11), null, nameOf);
    expect(d.outcome).toBe("blocked");
    expect(d.other).toBe(12);
    // The lot of the building that stands in the way: the preview marks that one.
    expect(d.target).toEqual({ x: 130, z: 130 });
    expect(d.hint).toBe("Not here: Gamma has another size");
    expect(dropAction(subject, d, nameOf)).toEqual({ kind: "none", say: "Alpha keeps its lot: Gamma has another size, and only buildings of the same size swap their lots." });
  });

  it("is a proposal, not a move, on a building or on the ground of another district", () => {
    const onBuilding = decideDrag(subject, building(20, 200, 110, 6, 4), null, nameOf);
    expect(onBuilding).toMatchObject({ outcome: "other-district", state: "other-district", other: 20, district: 4, target: { x: 200, z: 110 } });
    expect(dropAction(subject, onBuilding, nameOf)).toEqual({ kind: "offer", node: 10, other: 20, district: 4 });
    // Also of another size: the border comes first, the size does not matter for a proposal.
    expect(decideDrag(subject, building(20, 200, 110, 15, 4), null, nameOf).outcome).toBe("other-district");

    const onGround = decideDrag(subject, ground(223.2, 140.1, 4), free([lot(120, 120)]), nameOf);
    expect(onGround).toMatchObject({ outcome: "other-district", other: null, district: 4, target: { x: 220, z: 137 } });
    expect(dropAction(subject, onGround, nameOf)).toEqual({ kind: "offer", node: 10, other: null, district: 4 });
  });

  it("is blocked outside every district and off the land", () => {
    const city = decideDrag(subject, ground(300, 300, -1), free([]), nameOf);
    expect(city).toMatchObject({ outcome: "blocked", state: "blocked", target: { x: 297, z: 297 } });
    const sky = decideDrag(subject, null, free([]), nameOf);
    expect(sky).toMatchObject({ outcome: "blocked", target: null });
    expect(dropAction(subject, sky, nameOf)).toEqual({ kind: "none", say: "Alpha keeps its lot: that is outside the land." });
    // A building that stands in no district is no target either.
    expect(decideDrag(subject, building(20, 300, 300, 6, -1), null, nameOf).outcome).toBe("blocked");
  });

  it("snaps to a free lot of the server's list and moves there", () => {
    const lots = free([lot(120, 110), lot(140, 140, true)]);
    const inside = decideDrag(subject, ground(123, 113), lots, nameOf);
    expect(inside).toMatchObject({ outcome: "ok", state: "ok", target: { x: 120, z: 110 }, hint: "Move here" });
    expect(inside.lot).toEqual(lot(120, 110));
    expect(dropAction(subject, inside, nameOf)).toEqual({ kind: "move", id: "t:A", x: 120, z: 110, label: "Alpha moved 10 m east" });

    // Just outside the square, within the margin.
    expect(decideDrag(subject, ground(119.2, 113), lots, nameOf).outcome).toBe("ok");
    const brown = decideDrag(subject, ground(142, 142), lots, nameOf);
    expect(brown.hint).toBe("Move here (brownfield)");
    expect(dropAction(subject, brown, nameOf)).toMatchObject({ kind: "move", x: 140, z: 140, label: "Alpha moved 42 m south-east, brownfield" });

    // A brownfield of the package under the pointer: the pointer decides, not its rectangle.
    const hit: LotHit = { district: 3, x: 139, z: 139, w: 8, d: 8, occupant: null, at: { x: 142, z: 142 } };
    expect(decideDrag(subject, hit, lots, nameOf).target).toEqual({ x: 140, z: 140 });
  });

  it("is blocked where no free lot is near, and while the server has not answered", () => {
    const lots = free([lot(120, 110)]);
    const away = decideDrag(subject, ground(150.3, 150.3), lots, nameOf);
    expect(away).toMatchObject({ outcome: "blocked", hint: "No free lot here", target: { x: 147.5, z: 147.5 } });
    expect(decideDrag(subject, ground(150, 150), free([]), nameOf).hint).toBe("No free lot of this size in the district");
    const waiting = decideDrag(subject, ground(123, 113), null, nameOf);
    expect(waiting).toMatchObject({ outcome: "blocked", hint: "One moment: looking for free lots" });
    // A swap needs no list.
    expect(decideDrag(subject, building(11, 130, 110), null, nameOf).outcome).toBe("swap");
  });

  it("takes the nearest of two lots within reach", () => {
    const a = lot(120, 110);
    const b = lot(127, 110); // closer than the street between buildings: never both in one list, but the rule holds
    expect(snapLot({ x: 126.6, z: 113 }, [a, b], 1)).toBe(b);
    expect(snapLot({ x: 125.2, z: 113 }, [a, b], 1)).toBe(a);
    expect(snapLot({ x: 150, z: 150 }, [a, b], 1)).toBeNull();
    expect(snapLot({ x: 0, z: 0 }, [], 1)).toBeNull();
    // The margin grows with the building and stays within bounds.
    expect(snapMargin(4)).toBe(1);
    expect(snapMargin(11)).toBeCloseTo(2.2);
    expect(snapMargin(20)).toBe(2.5);
  });
});

describe("dragging a building: from press to release", () => {
  it("stays a click below the threshold", () => {
    const s = new DragSession();
    expect(s.phase).toBe("idle");
    expect(s.press(subject, 100, 100, 7)).toBe(true);
    expect(s.phase).toBe("armed");
    expect(s.pointer).toBe(7);
    expect(s.move(100 + DRAG_THRESHOLD_PX, 100)).toBe("armed");
    // No decision before it drags.
    expect(s.aim(ground(123, 113), free([lot(120, 110)]), nameOf)).toBeNull();
    expect(s.drop(nameOf)).toBeNull();
    expect(s.phase).toBe("idle");
    expect(s.subject).toBeNull();
  });

  it("becomes a drag past the threshold, once, and ends with what letting go does", () => {
    const s = new DragSession();
    s.press(subject, 100, 100, 1);
    expect(s.move(103, 104)).toBe("started");
    expect(s.move(140, 104)).toBe("dragging");
    expect(s.dragging).toBe(true);
    // A second press while one is held is left out.
    expect(s.press({ ...subject, node: 11 }, 0, 0, 2)).toBe(false);
    expect(s.subject?.node).toBe(10);
    const lots = free([lot(120, 110)]);
    expect(s.aim(ground(150, 150), lots, nameOf)?.outcome).toBe("blocked");
    expect(s.aim(ground(123, 113), lots, nameOf)?.outcome).toBe("ok");
    expect(s.decision?.target).toEqual({ x: 120, z: 110 });
    expect(s.drop(nameOf)).toMatchObject({ kind: "move", id: "t:A", x: 120, z: 110 });
    expect(s.phase).toBe("idle");
    expect(s.decision).toBeNull();
  });

  it("changes nothing when it is let go before the pointer was anywhere, or cancelled", () => {
    const s = new DragSession();
    s.press(subject, 100, 100, 1);
    s.move(120, 120);
    expect(s.drop(nameOf)).toEqual({ kind: "none", say: null });

    s.press(subject, 100, 100, 1);
    s.move(120, 120);
    s.aim(building(11, 130, 110), null, nameOf);
    expect(s.cancel()).toBe(true);
    expect(s.phase).toBe("idle");
    expect(s.drop(nameOf)).toBeNull();
    // Cancelling a press that never dragged is not a cancelled drag.
    s.press(subject, 100, 100, 1);
    expect(s.cancel()).toBe(false);
    expect(s.cancel()).toBe(false);
  });
});

describe("dragging a building: what the build mode sends", () => {
  function mode() {
    const sent: ViewMessage[] = [];
    const notes: BuildNote[] = [];
    let n = 0;
    const build = new BuildMode((m) => sent.push(m), () => `z${++n}`, (note) => note && notes.push(note));
    const last = () => sent[sent.length - 1] as ViewMessage & { requestId: string };
    return { build, sent, notes, last };
  }

  it("swaps two buildings at once, with undo as for a swap from the card", () => {
    const { build, last, notes } = mode();
    build.swap("t:A", "t:A", "nothing");
    expect(build.history.canUndo).toBe(false);
    build.swap("t:A", "t:B", "A and B swapped lots");
    expect(last()).toMatchObject({ type: "lots.swap", a: "t:A", b: "t:B" });
    build.receive({ type: "zoning", requestId: last().requestId, entries: [], swapped: ["t:A", "t:B"] } as ServerMessage);
    expect(notes).toEqual([{ kind: "done", text: "A and B swapped lots" }]);
    expect(build.history.nextUndo()).toEqual({ kind: "swap", label: "A and B swapped lots", a: "t:A", b: "t:B" });
    build.undo();
    expect(last()).toMatchObject({ type: "lots.swap", a: "t:A", b: "t:B" });
  });

  it("hands a swap across a border to the window like the one from the card", () => {
    const { build, last, notes } = mode();
    build.swap("t:A", "t:B", "swap");
    build.receive({ type: "error", requestId: last().requestId, code: "other-district", message: "another district" });
    expect(notes).toEqual([{ kind: "error", text: "another district", crossing: ["t:A", "t:B"] }]);
  });

  it("asks for the free lots without opening the list in the card", () => {
    const { build, last, notes } = mode();
    const answers: (FreeLotsInfo | null)[] = [];
    build.askFree("t:A", (f) => answers.push(f));
    expect(last()).toMatchObject({ type: "lots.free", id: "t:A" });
    expect(build.moving).toBeNull();
    const info = free([lot(120, 110)]);
    expect(build.receive({ type: "lots", requestId: last().requestId, free: info })).toBe(true);
    expect(answers).toEqual([info]);
    expect(build.freeLots).toBeNull();

    // A refusal is an answer too, and no note: the drag says what it has to say.
    build.askFree("t:A", (f) => answers.push(f));
    build.receive({ type: "error", requestId: last().requestId, code: "bad-move", message: "no" });
    expect(answers).toEqual([info, null]);
    expect(notes).toEqual([]);

    // The list of the card is its own request and keeps working beside it.
    build.startMove("t:A");
    build.askFree("t:B", (f) => answers.push(f));
    const [forCard, forDrag] = [last().requestId.replace(/\d+$/, (d) => String(Number(d) - 1)), last().requestId];
    build.receive({ type: "lots", requestId: forDrag, free: { ...info, id: "t:B" } });
    expect(build.freeLots).toBeNull();
    build.receive({ type: "lots", requestId: forCard, free: info });
    expect(build.freeLots).toEqual(info);
    expect(answers).toHaveLength(3);
  });
});
