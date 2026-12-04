import { describe, expect, it } from "vitest";
import type { ZoningInfo } from "@codecivitas/core";
import { BuildLog } from "../src/build-log.js";

const name = (id: string) => id.replace(/^t:\w+\|/, "");
const info = (id: string, user: boolean, agent?: string | null): ZoningInfo => {
  const i: ZoningInfo = { id, kind: "class" };
  if (user) i.user = { form: "post" };
  if (agent !== undefined) i.agent = agent === null ? { form: "factory" } : { form: "factory", agent };
  return i;
};

describe("what the build mode tells look", () => {
  it("names swaps, moves and resets in one line each, then forgets them", () => {
    const log = new BuildLog();
    log.swapped("t:P|B", "t:P|A");
    log.moved("t:P|C", { x: 10, z: 10 }, { x: 30, z: 10 });
    log.reset([info("t:P|A", true, "Codex"), info("t:P|D", false, "Codex"), info("t:P|E", true)], true);
    expect(log.take(name, "Codex")).toEqual([
      "Build mode: the user swapped the lots of 1 pair of buildings (A and B).",
      "Build mode: the user moved 1 building to a free lot of their district (C).",
      "Build mode: the user reset the zoning to the rules, 2 of their own choices and 2 of your suggestions taken away.",
    ]);
    expect(log.take(name, "Codex")).toEqual([]);
  });

  it("lets undo take back what it undoes: the same swap, the move back, a restore of the reset", () => {
    const log = new BuildLog();
    log.swapped("t:P|A", "t:P|B");
    log.swapped("t:P|B", "t:P|A");
    log.moved("t:P|C", { x: 10, z: 10 }, { x: 30, z: 10 });
    log.moved("t:P|C", { x: 30, z: 10 }, { x: 50, z: 10 });
    log.moved("t:P|C", { x: 50, z: 10 }, { x: 10, z: 10 });
    const before = [info("t:P|A", true, "Codex"), info("t:P|D", false, "Codex")];
    log.reset(before, true);
    log.restored(before);
    expect(log.lines(name, "Codex")).toEqual([]);
    // Redo takes them away again, and they count again; a restore of a target the reset did not touch is no reset.
    log.restored([info("t:P|A", false), info("t:P|D", false), info("t:P|Z", false)]);
    expect(log.lines(name, "Codex")).toEqual(["Build mode: the user reset the zoning to the rules, 1 of their own choices and 2 of your suggestions taken away."]);
  });

  it("says when the suggestions stayed, and whose suggestions went", () => {
    const log = new BuildLog();
    log.reset([info("t:P|A", true, "Codex")], false);
    expect(log.take(name, "Codex")).toEqual(["Build mode: the user reset the zoning to the rules, 1 of their own choices taken away; the suggestions of agents stayed."]);
    log.reset([info("t:P|A", false, "Claude"), info("t:P|B", false, null)], true);
    expect(log.take(name, "Codex")).toEqual(["Build mode: the user reset the zoning to the rules, 2 suggestions of agents taken away."]);
    log.reset([info("t:P|A", false, null)], true);
    expect(log.take(name, "Codex")).toEqual(["Build mode: the user reset the zoning to the rules, 1 of your suggestions taken away."]);
    // Nothing taken: no line.
    log.reset([], true);
    expect(log.take(name, null)).toEqual([]);
  });

  it("names an undo that comes after look as an undo, not as a new change, and not at all after a redo", () => {
    const log = new BuildLog();
    log.swapped("t:P|A", "t:P|B");
    log.moved("t:P|C", { x: 10, z: 10 }, { x: 30, z: 10 });
    const before = [info("t:P|D", true, "Codex"), info("t:P|E", false, "Codex")];
    log.reset(before, true);
    expect(log.take(name, "Codex")).toHaveLength(3);
    // Undo of all three after the look.
    log.swapped("t:P|B", "t:P|A");
    log.moved("t:P|C", { x: 30, z: 10 }, { x: 10, z: 10 });
    log.restored(before);
    expect(log.take(name, "Codex")).toEqual([
      "Build mode: the user undid 1 swap you were told of (A and B): those buildings are back on their lots.",
      "Build mode: the user moved 1 building you were told of back to where it stood (C).",
      "Build mode: the user undid the reset you were told of, 1 of their own choices and 2 of your suggestions are back.",
    ]);
    expect(log.take(name, "Codex")).toEqual([]);
    // Undo and redo between two looks: as told, nothing to say.
    log.swapped("t:P|X", "t:P|Y");
    expect(log.take(name, "Codex")).toHaveLength(1);
    log.swapped("t:P|X", "t:P|Y");
    log.swapped("t:P|Y", "t:P|X");
    expect(log.take(name, "Codex")).toEqual([]);
    // A building moved on after the look is a move again.
    log.moved("t:P|M", { x: 0, z: 0 }, { x: 20, z: 0 });
    log.take(name, null);
    log.moved("t:P|M", { x: 20, z: 0 }, { x: 40, z: 0 });
    expect(log.take(name, null)).toEqual(["Build mode: the user moved 1 building to a free lot of their district (M)."]);
    // Redo of an undone reset after the look: taken away again.
    const again = [info("t:P|D", true)];
    log.reset(again, false);
    log.take(name, null);
    log.restored(again);
    log.take(name, null);
    log.restored([info("t:P|D", false)]);
    expect(log.take(name, null)).toEqual(["Build mode: the user reset the zoning to the rules, 1 of their own choices taken away; the suggestions of agents stayed."]);
  });

  it("names three and counts the rest", () => {
    const log = new BuildLog();
    for (const k of [1, 2, 3, 4, 5]) log.moved(`t:P|M${k}`, { x: 0, z: 0 }, { x: 20, z: k });
    expect(log.take(name, null)).toEqual(["Build mode: the user moved 5 buildings to free lots of their district (M1; M2; M3; and 2 more)."]);
  });
});
