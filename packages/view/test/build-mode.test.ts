import { describe, expect, it } from "vitest";
import { ZONING_FORM_KEYS, type ServerMessage, type ViewMessage, type ZoningInfo } from "@codecivitas/core";
import {
  backLabel,
  BUILD_HISTORY_MAX,
  BuildHistory,
  BuildMode,
  formChoices,
  freeLotLabel,
  inForce,
  placedNormal,
  RESTORE_CHUNK_TARGETS,
  restoreChanges,
  restoreRequests,
  ringCardLine,
  type BuildNote,
} from "../src/app/build-mode.js";
import { followIds, followScene, keepKnown } from "../src/app/follow.js";
import { ViewHistory } from "../src/ui/history.js";
import { FORM_ICONS } from "../src/ui/build-panel.js";

const T = "t:Shop.Core|Shop.Billing.InvoiceService";
const D = "~n:Shop.Core|Shop.Billing";

function mode() {
  const sent: ViewMessage[] = [];
  const notes: BuildNote[] = [];
  let n = 0;
  const build = new BuildMode((m) => sent.push(m), () => `z${++n}`, (note) => note && notes.push(note));
  const last = () => sent[sent.length - 1] as ViewMessage & { requestId: string };
  const answer = (m: Omit<Extract<ServerMessage, { type: "zoning" }>, "type" | "requestId">) => build.receive({ type: "zoning", requestId: last().requestId, ...m });
  return { build, sent, notes, last, answer };
}

describe("build mode: undo and redo as a stack", () => {
  it("takes back and brings back in order, and a new step drops what was taken back", () => {
    const h = new BuildHistory();
    const step = (label: string) => ({ kind: "swap" as const, label, a: "a", b: "b" });
    h.push(step("1"));
    h.push(step("2"));
    expect(h.nextUndo()!.label).toBe("2");
    h.undoneOne();
    expect(h.nextUndo()!.label).toBe("1");
    expect(h.nextRedo()!.label).toBe("2");
    h.redoneOne();
    expect(h.canRedo).toBe(false);
    h.undoneOne();
    h.push(step("3"));
    expect(h.canRedo).toBe(false);
    expect(h.nextUndo()!.label).toBe("3");
    for (let k = 0; k < BUILD_HISTORY_MAX + 10; k++) h.push(step(String(k)));
    let count = 0;
    while (h.canUndo) {
      h.undoneOne();
      count++;
    }
    expect(count).toBe(BUILD_HISTORY_MAX);
  });

  it("puts a layer back exactly: given fields set, the others cleared, the reason kept", () => {
    expect(restoreChanges([{ id: T, kind: "class" }])).toEqual([{ target: T, clear: ["form", "place"] }]);
    expect(restoreChanges([{ id: T, kind: "class", user: { form: "post", reason: "mine" } }])).toEqual([{ target: T, form: "post", reason: "mine", clear: ["place"] }]);
    expect(restoreChanges([{ id: T, kind: "class", user: { form: "post", place: "edge" } }])).toEqual([{ target: T, form: "post", place: "edge" }]);
    expect(restoreChanges([{ id: D, kind: "district" }, { id: D, kind: "district", user: { ring: "core" } }])).toEqual([
      { target: D, clear: ["ring"] },
      { target: D, ring: "core" },
    ]);
  });
});

describe("build mode: what the card offers", () => {
  const info: ZoningInfo = { id: T, kind: "class", rule: "office", agent: { form: "factory", reason: "does the work", agent: "Claude" } };

  it("offers every form a user may choose, with its meaning, and none of the forms of facts", () => {
    const choices = formChoices(info, "factory");
    expect(choices.map((c) => c.key)).toEqual([...ZONING_FORM_KEYS]);
    expect(choices.map((c) => c.key)).not.toContain("frame");
    expect(choices.map((c) => c.key)).not.toContain("kiosk");
    expect(choices.map((c) => c.key)).not.toContain("school");
    expect(choices.find((c) => c.key === "factory")).toMatchObject({ current: true, suggested: true, rule: false, meaning: expect.stringContaining("does the work") });
    expect(choices.find((c) => c.key === "office")!.rule).toBe(true);
    // Every form has a pictogram.
    for (const c of choices) expect(FORM_ICONS[c.key]?.length).toBeGreaterThan(0);
  });

  it("says who decides: the user before the agent before the rules", () => {
    expect(inForce(info, "form")).toEqual({ value: "factory", by: "agent" });
    expect(inForce({ ...info, user: { form: "post" } }, "form")).toEqual({ value: "post", by: "user" });
    expect(inForce({ id: T, kind: "class", rule: "house" }, "form")).toEqual({ value: "house", by: "rules" });
    expect(inForce({ id: T, kind: "class" }, "place")).toEqual({ value: "normal", by: "rules" });
    expect(inForce({ id: D, kind: "district" }, "ring")).toEqual({ value: undefined, by: "rules" });
  });

  it("names the way back: to the suggestion where the agent made one, else to the rules", () => {
    expect(backLabel(info, null)).toBeNull();
    expect(backLabel({ ...info, user: { form: "post" } }, null)).toBe("Back to the suggestion of Claude");
    expect(backLabel({ id: T, kind: "class", user: { place: "edge" } }, "Codex")).toBe("Back to the rules");
    expect(backLabel({ id: D, kind: "district", user: { ring: "core" }, agent: { ring: "edge" } }, "Codex")).toBe("Back to the suggestion of Codex");
  });
});

describe("build mode: requests and answers", () => {
  it("asks once per target, keeps the answer, and forgets it with a new city", () => {
    const { build, sent, answer } = mode();
    build.request(T);
    build.request(T);
    expect(sent).toHaveLength(1);
    answer({ entries: [{ id: T, kind: "class", rule: "office" }] });
    expect(build.info(T)).toEqual({ id: T, kind: "class", rule: "office" });
    build.request(T);
    expect(sent).toHaveLength(1);
    build.cityChanged();
    expect(build.info(T)).toBeUndefined();
  });

  it("does, undoes and redoes a change with what the server said before and after", () => {
    const { build, last, answer, notes } = mode();
    build.change([{ target: T, form: "post" }], "InvoiceService: post office");
    answer({ before: [{ id: T, kind: "class", rule: "office" }], entries: [{ id: T, kind: "class", rule: "office", user: { form: "post" } }] });
    expect(build.history.canUndo).toBe(true);
    expect(build.undo()).toBe(true);
    expect(last()).toMatchObject({ type: "zoning.set", restore: true, changes: [{ target: T, clear: ["form", "place"] }] });
    // While the undo is on its way, another press is left out.
    expect(build.busy).toBe(true);
    expect(build.undo()).toBe(false);
    answer({ before: [], entries: [{ id: T, kind: "class", rule: "office" }] });
    expect(build.history.canRedo).toBe(true);
    expect(build.redo()).toBe(true);
    expect(last()).toMatchObject({ type: "zoning.set", restore: true, changes: [{ target: T, form: "post", clear: ["place"] }] });
    answer({ before: [], entries: [{ id: T, kind: "class", rule: "office", user: { form: "post" } }] });
    expect(notes.map((n) => n.kind)).toEqual(["done", "undone", "redone"]);
    expect(build.info(T)?.user).toEqual({ form: "post" });
  });

  it("takes a refusal as no step, with the server's reason for the user", () => {
    const { build, last, notes } = mode();
    build.change([{ target: T, form: "frame" }], "x");
    build.receive({ type: "error", requestId: last().requestId, code: "bad-zoning", message: "Choose one of: office, …" });
    expect(build.history.canUndo).toBe(false);
    expect(notes).toEqual([{ kind: "error", text: "Choose one of: office, …" }]);
    // An error that answers nothing of the build mode is not taken.
    expect(build.receive({ type: "error", requestId: "d7", code: "x", message: "y" })).toBe(false);
  });

  it("swaps with the next building chosen, and undoes a swap by swapping again", () => {
    const { build, last, answer } = mode();
    build.setOn(true);
    expect(build.swapWith("b", "")).toBe(false);
    build.startSwap("a");
    expect(build.swapping).toBe("a");
    build.swapWith("b", "A and B swapped lots");
    expect(build.swapping).toBeNull();
    expect(last()).toMatchObject({ type: "lots.swap", a: "a", b: "b" });
    answer({ entries: [], before: [], swapped: ["a", "b"] });
    expect(build.history.nextUndo()).toEqual({ kind: "swap", label: "A and B swapped lots", a: "a", b: "b" });
    build.undo();
    expect(last()).toMatchObject({ type: "lots.swap", a: "a", b: "b" });
    // Leaving the mode drops a swap being chosen; the way back stays.
    build.startSwap("a");
    build.setOn(false);
    expect(build.swapping).toBeNull();
  });

  it("makes no step of a reset that found nothing", () => {
    const { build, answer, notes } = mode();
    build.reset();
    answer({ entries: [], before: [] });
    expect(build.history.canUndo).toBe(false);
    expect(notes[0]!.kind).toBe("info");
    build.reset("Reset to rules", true);
    answer({ entries: [], before: [] });
    expect(notes[1]!.text).toBe("Nothing to reset: neither you nor your agent set anything yet.");
  });
});

describe("build mode: reset with the agent's suggestions", () => {
  const agent = { form: "factory", reason: "does the work", agent: "Codex" };
  const before: ZoningInfo[] = [
    { id: T, kind: "class", rule: "office", user: { form: "police", place: "square" }, agent },
    { id: "t:x", kind: "class", rule: "office", agent: { keep: true, reason: "fine", agent: "Codex" } },
    { id: D, kind: "district", agent: { ring: "edge", agent: "Codex" } },
  ];
  const after: ZoningInfo[] = [
    { id: T, kind: "class", rule: "office" },
    { id: "t:x", kind: "class", rule: "office" },
    { id: D, kind: "district" },
  ];

  it("asks the server to take the suggestions too only with the tick, and names both numbers", () => {
    const { build, last, answer, notes } = mode();
    build.reset();
    expect(last()).toEqual({ type: "zoning.reset", requestId: last().requestId });
    answer({ entries: [{ id: T, kind: "class", rule: "office", agent }], before: [before[0]!] });
    expect(notes[0]).toEqual({ kind: "done", text: "Reset to rules: 1 choice of yours taken away. Undo brings it back." });
    expect(build.history.nextUndo()).not.toHaveProperty("agent");

    build.reset("Reset to rules, with the suggestions of Codex", true);
    expect(last()).toMatchObject({ type: "zoning.reset", agent: true });
    answer({ entries: after, before });
    expect(notes[1]!.text).toBe("Reset to rules: 1 choice of yours and 3 suggestions of Codex taken away; the rules decide everywhere. Undo brings them back.");
    expect(build.history.nextUndo()).toMatchObject({ kind: "zoning", agent: true, label: "Reset to rules, with the suggestions of Codex" });
  });

  it("undoes such a reset with both layers and redoes it with both, so neither stays behind", () => {
    const { build, last, answer, notes } = mode();
    build.reset("Reset", true);
    answer({ entries: after, before });
    build.undo();
    expect(last()).toMatchObject({
      type: "zoning.set",
      restore: true,
      changes: [{ target: T, form: "police", place: "square" }, { target: "t:x", clear: ["form", "place"] }, { target: D, clear: ["ring"] }],
      agents: [
        { target: T, layer: agent },
        { target: "t:x", layer: { keep: true, reason: "fine", agent: "Codex" } },
        { target: D, layer: { ring: "edge", agent: "Codex" } },
      ],
    });
    answer({ entries: before, before: after });
    expect(notes.at(-1)!.kind).toBe("undone");
    build.redo();
    expect(last()).toMatchObject({ type: "zoning.set", restore: true, agents: [{ target: T }, { target: "t:x" }, { target: D }] });
    expect((last() as { agents: { layer?: unknown }[] }).agents.every((a) => a.layer === undefined)).toBe(true);
    // A change of the user alone does not touch the agents' layers on undo.
    answer({ entries: after, before });
    build.change([{ target: T, form: "post" }], "post");
    answer({ entries: [{ ...after[0]!, user: { form: "post" } }], before: [after[0]!] });
    build.undo();
    expect(last()).not.toHaveProperty("agents");
  });

  it("puts a large reset back in several requests and counts the step once the last one is confirmed", () => {
    const { build, sent, last, answer, notes } = mode();
    const many: ZoningInfo[] = Array.from({ length: 5001 }, (_, k) => ({ id: `t:${k}`, kind: "class", user: { form: "post" }, agent: { form: "factory", reason: "x".repeat(150), agent: "Codex" } }));
    expect(restoreRequests(many, true).length).toBeGreaterThan(2);
    for (const r of restoreRequests(many, true)) {
      expect(r.changes.length).toBeLessThanOrEqual(RESTORE_CHUNK_TARGETS);
      expect(r.agents!.length).toBe(r.changes.length);
      expect(JSON.stringify(r).length).toBeLessThan(1024 * 1024);
    }
    expect(restoreRequests(many, false).every((r) => r.agents === undefined)).toBe(true);
    build.reset("Reset", true);
    answer({ entries: many.map((i) => ({ id: i.id, kind: i.kind })), before: many });
    const start = sent.length;
    build.undo();
    const parts = restoreRequests(many, true).length;
    for (let k = 0; k < parts; k++) {
      expect(build.busy).toBe(true);
      expect(build.history.canRedo).toBe(false);
      answer({ entries: [], before: [] });
    }
    expect(sent.length - start).toBe(parts);
    expect(build.busy).toBe(false);
    expect(build.history.canRedo).toBe(true);
    expect(notes.at(-1)).toEqual({ kind: "undone", text: "Undone: Reset" });
    // A refusal halfway keeps the step: a second try puts back the rest.
    build.redo();
    answer({ entries: [], before: [] });
    build.receive({ type: "error", requestId: last().requestId, code: "bad-zoning", message: "No." });
    expect(notes.at(-1)!.text).toBe("No. Only part of it was put back; try again.");
    expect(build.history.canRedo).toBe(true);
    expect(build.busy).toBe(false);
  });
});

describe("build mode: a swap at the square or the edge", () => {
  it("keeps the places the server set to normal with the swap, says so, and puts them back with undo in one request", () => {
    const { build, last, answer, notes } = mode();
    build.swap("a", "b", "A and B swapped lots");
    const placesBefore: ZoningInfo[] = [
      { id: "a", kind: "class", user: { place: "square" } },
      { id: "b", kind: "class", agent: { place: "edge", agent: "Codex" } },
    ];
    const placesAfter: ZoningInfo[] = [
      { id: "a", kind: "class", user: { place: "normal" } },
      { id: "b", kind: "class", user: { place: "normal" }, agent: { place: "edge", agent: "Codex" } },
    ];
    answer({ entries: placesAfter, before: placesBefore, swapped: ["a", "b"] });
    expect(notes[0]).toEqual({ kind: "done", text: "A and B swapped lots", placed: [{ id: "a", was: "square" }, { id: "b", was: "edge" }] });
    expect(build.history.nextUndo()).toEqual({ kind: "swap", label: "A and B swapped lots", a: "a", b: "b", before: placesBefore, after: placesAfter });
    build.undo();
    expect(last()).toMatchObject({ type: "lots.swap", a: "a", b: "b", restore: [{ target: "a", place: "square", clear: ["form"] }, { target: "b", clear: ["form", "place"] }] });
    answer({ entries: placesBefore, before: placesAfter, swapped: ["a", "b"] });
    build.redo();
    expect(last()).toMatchObject({ type: "lots.swap", restore: [{ target: "a", place: "normal" }, { target: "b", place: "normal" }] });
    // A swap of two buildings as laid out carries nothing with it.
    answer({ entries: placesAfter, before: placesBefore, swapped: ["a", "b"] });
    build.swap("c", "d", "C and D swapped lots");
    answer({ entries: [], before: [], swapped: ["c", "d"] });
    expect(notes.at(-1)).toEqual({ kind: "done", text: "C and D swapped lots" });
    build.undo();
    expect(last()).not.toHaveProperty("restore");
    expect(placedNormal([{ id: "x", kind: "class" }, { id: "y", kind: "class", agent: { place: "square" }, user: { place: "normal" } }])).toEqual([]);
  });

  it("does the same for a move to a free lot", () => {
    const { build, last, answer } = mode();
    build.moveTo("a", 10, 20, "A moved 18 m north");
    const was: ZoningInfo[] = [{ id: "a", kind: "class", user: { place: "edge" } }];
    answer({ entries: [{ id: "a", kind: "class", user: { place: "normal" } }], before: was, moved: { id: "a", x: 10, z: 20, from: { x: 1, z: 2 } } });
    expect(build.history.nextUndo()).toMatchObject({ kind: "move", before: was });
    build.undo();
    expect(last()).toMatchObject({ type: "lots.move", id: "a", x: 1, z: 2, restore: [{ target: "a", place: "edge", clear: ["form"] }] });
  });
});

describe("build mode: moving to a free lot", () => {
  const free = {
    id: T,
    district: D,
    field: { x: 100, z: 200, w: 60, d: 40 },
    lot: { x: 110, z: 210, w: 6, d: 6 },
    lots: [
      { x: 140, z: 210, w: 6, d: 6, brownfield: true },
      { x: 110, z: 230, w: 6, d: 6, brownfield: false },
    ],
    more: false,
  };

  it("asks for the free lots, moves, and undoes and redoes the move by its corners", () => {
    const { build, last, answer } = mode();
    build.setOn(true);
    build.startMove(T);
    expect(build.moving).toBe(T);
    expect(build.freeLots).toBeNull();
    expect(last()).toMatchObject({ type: "lots.free", id: T });
    expect(build.receive({ type: "lots", requestId: last().requestId, free })).toBe(true);
    expect(build.freeLots).toEqual(free);
    build.moveTo(T, 140, 210, "InvoiceService moved 30 m east, brownfield");
    expect(build.moving).toBeNull();
    expect(last()).toMatchObject({ type: "lots.move", id: T, x: 140, z: 210 });
    answer({ entries: [], before: [], moved: { id: T, x: 140, z: 210, from: { x: 110, z: 210 } } });
    expect(build.history.nextUndo()).toEqual({ kind: "move", label: "InvoiceService moved 30 m east, brownfield", id: T, x: 140, z: 210, from: { x: 110, z: 210 } });
    build.undo();
    expect(last()).toMatchObject({ type: "lots.move", id: T, x: 110, z: 210 });
    answer({ entries: [], before: [], moved: { id: T, x: 110, z: 210, from: { x: 140, z: 210 } } });
    build.redo();
    expect(last()).toMatchObject({ type: "lots.move", id: T, x: 140, z: 210 });
  });

  it("keeps a move that turned into a swap as a swap, and says a refusal", () => {
    const { build, last, answer, notes } = mode();
    build.moveTo(T, 140, 210, "moved");
    answer({ entries: [], before: [], swapped: [T, "t:other"] });
    expect(build.history.nextUndo()).toEqual({ kind: "swap", label: "moved", a: T, b: "t:other" });
    build.startMove(T);
    build.receive({ type: "error", requestId: last().requestId, code: "bad-move", message: "not a building" });
    expect(build.moving).toBeNull();
    expect(notes[notes.length - 1]).toEqual({ kind: "error", text: "not a building" });
  });

  it("renames the steps and the building being moved when a new analysis renamed them", () => {
    const { build, last, answer } = mode();
    build.moveTo(T, 140, 210, "moved");
    answer({ entries: [], before: [], moved: { id: T, x: 140, z: 210, from: { x: 110, z: 210 } } });
    build.startSwap(T);
    build.follow((id) => (id === T ? "t:new" : undefined));
    expect(build.swapping).toBe("t:new");
    expect(build.history.nextUndo()).toMatchObject({ kind: "move", id: "t:new" });
    build.undo();
    expect(last()).toMatchObject({ type: "lots.move", id: "t:new", x: 110, z: 210 });
  });

  it("says where a free lot lies from the building", () => {
    expect(freeLotLabel(free.lot, free.lots[0]!)).toBe("30 m east, brownfield");
    expect(freeLotLabel(free.lot, free.lots[1]!)).toBe("20 m south");
    expect(freeLotLabel(free.lot, { x: 90, z: 190, w: 6, d: 6 })).toBe("28 m north-west");
  });
});

describe("following renames in the window", () => {
  it("renames selection, marks, frame and open code, and drops what the new city lost", () => {
    const next = followIds([["a", "A"], ["m", "M"]])!;
    const scene = { select: ["a", "b"], lens: "overview" as const, focus: null, camera: { frame: ["a"] }, open: { symbol: "m" }, marks: [{ at: "a", text: "x" }] };
    const out = followScene(scene, next);
    expect(out).toEqual({ ...scene, select: ["A", "b"], camera: { frame: ["A"] }, open: { symbol: "M" }, marks: [{ at: "A", text: "x" }] });
    expect(followScene(out, next)).toBe(out);
    expect(keepKnown(out, (id) => id !== "b").select).toEqual(["A"]);
    expect(followIds([])).toBeNull();
    const history = new ViewHistory();
    history.record({ select: ["a"], lens: "overview", focus: null, map: false, open: "m" });
    history.follow(next);
    expect(history.current).toMatchObject({ select: ["A"], open: "M" });
  });
});

describe("the ring in the card of a district", () => {
  const D = "~n:App|App.Billing";
  it("says who chose the ring, like the line about the kind of a building", () => {
    expect(ringCardLine(undefined, "Claude")).toBeNull();
    expect(ringCardLine({ id: D, kind: "district" }, "Claude")).toBeNull();
    expect(ringCardLine({ id: D, kind: "district", user: { ring: "core", reason: "our domain" } }, "Claude")).toEqual({ text: "Ring: core, set by you (our domain)", agent: false });
    expect(ringCardLine({ id: D, kind: "district", agent: { ring: "edge", reason: "talks to the payment provider", agent: "Codex" } }, "Claude")).toEqual({
      text: "✦ Ring: edge, suggested by Codex: talks to the payment provider",
      agent: true,
    });
    // The choice of the user is in force over a suggestion.
    expect(ringCardLine({ id: D, kind: "district", user: { ring: "middle" }, agent: { ring: "edge" } }, null)!.text).toBe("Ring: middle, set by you");
    expect(ringCardLine({ id: D, kind: "district", agent: { ring: "edge" } }, null)!.text).toBe("✦ Ring: edge, suggested by your agent");
  });
});
