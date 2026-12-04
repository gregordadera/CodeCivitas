/**
 * How long the view by folders waits for the server's folders and files before it falls back to
 * namespaces, and that a dropped connection is no silence of the server. Logic only (Node), with a clock of its own.
 */

import { describe, expect, it } from "vitest";
import type { FileTree } from "@codecivitas/core";
import {
  FILES_PATIENCE_BASE_MS,
  FILES_PROMISED_FACTOR,
  FilesAsk,
  filesPatienceMs,
  filesPromisedMs,
} from "../src/ui/structure-files-ask.js";

type City = { nodeCount: number; name: string };

function setup(connected = true) {
  const sent: string[] = [];
  let now = 0;
  let changes = 0;
  const timers = new Map<number, { at: number; fn: () => void }>();
  let timerNo = 0;
  const ask = new FilesAsk<City>(
    {
      send: (requestId) => void sent.push(requestId),
      setTimer: (fn, ms) => {
        timers.set(++timerNo, { at: now + ms, fn });
        return timerNo;
      },
      clearTimer: (handle) => void timers.delete(handle as number),
      changed: () => void changes++,
    },
    connected,
  );
  /** Lets the clock run; timers that are due fire in order. */
  const tick = (ms: number) => {
    const end = now + ms;
    for (;;) {
      const due = [...timers.entries()].filter(([, t]) => t.at <= end).sort((a, b) => a[1].at - b[1].at)[0];
      if (!due) break;
      timers.delete(due[0]);
      now = due[1].at;
      due[1].fn();
    }
    now = end;
  };
  return { ask, sent, tick, changes: () => changes, pending: () => timers.size };
}

const tree = { strings: [], rows: [], typeRows: [], types: [], files: [] } as unknown as FileTree;
const small: City = { nodeCount: 300, name: "small" };
const large: City = { nodeCount: 110_000, name: "L" };

describe("the folders and files asked of the server", () => {
  it("waits only as long as a server needs for a solution of this size, far below 30 s", () => {
    expect(filesPatienceMs(0)).toBe(FILES_PATIENCE_BASE_MS);
    expect(filesPatienceMs(small.nodeCount)).toBeLessThan(4_000);
    // Preset L: made in about 1.2 s and 12.5 MB (measured); the patience leaves several times that.
    expect(filesPatienceMs(large.nodeCount)).toBeGreaterThan(6_000);
    expect(filesPatienceMs(large.nodeCount)).toBeLessThan(12_000);
  });

  it("says an older server is silent once the patience ran out, and a late answer still counts", () => {
    const s = setup();
    s.ask.ask(small);
    expect(s.sent).toEqual(["F1"]);
    expect(s.ask.onItsWay).toBe(true);
    expect(s.ask.cannot(small)).toBe(false);
    s.tick(filesPatienceMs(small.nodeCount) - 1);
    expect(s.ask.slow).toBe(false);
    s.tick(1);
    expect(s.ask.slow).toBe(true);
    // The default view goes back to namespaces now, not after 30 s.
    expect(s.ask.cannot(small)).toBe(true);
    expect(s.changes()).toBe(1);
    expect(s.ask.answer("F1", tree, "sln")).toBe(true);
    expect(s.ask.tree).toBe(tree);
    expect(s.ask.treeFor).toBe(small);
    expect(s.ask.cannot(small)).toBe(false);
  });

  it("drops an answer to an older request and ends the waiting with a refusal", () => {
    const s = setup();
    s.ask.ask(small);
    s.ask.ask(large);
    expect(s.sent).toEqual(["F1", "F2"]);
    expect(s.ask.answer("F1", tree, "sln")).toBe(false);
    expect(s.ask.tree).toBeNull();
    expect(s.ask.refuse("F2", { code: "no-model", message: "No model" })).toBe(true);
    expect(s.ask.onItsWay).toBe(false);
    expect(s.ask.cannot(large)).toBe(true);
    expect(s.pending()).toBe(0);
  });

  it("does not take a dropped connection for a silent server", () => {
    const s = setup();
    s.ask.ask(large);
    s.tick(1_000);
    s.ask.connection(false);
    // However long the connection is gone: no fallback, the request counts as on its way.
    s.tick(60_000);
    expect(s.ask.slow).toBe(false);
    expect(s.ask.onItsWay).toBe(true);
    expect(s.ask.cannot(large)).toBe(false);
    // Back: the server sends the city after its hello, and the next city asks anew.
    s.ask.connection(true);
    const next: City = { nodeCount: large.nodeCount, name: "L again" };
    s.ask.ask(next);
    expect(s.sent).toEqual(["F1", "F2"]);
    expect(s.ask.answer("F2", tree, "sln")).toBe(true);
    expect(s.ask.treeFor).toBe(next);
  });

  it("asks again after a reconnect that brings no new city, and only then", () => {
    const s = setup();
    s.ask.ask(small);
    s.ask.connection(false);
    s.ask.connection(true);
    s.tick(filesPatienceMs(small.nodeCount) - 1);
    expect(s.sent).toEqual(["F1"]);
    s.tick(1);
    expect(s.sent).toEqual(["F1", "F2"]);
    expect(s.ask.slow).toBe(false);
    s.tick(filesPatienceMs(small.nodeCount));
    expect(s.ask.slow).toBe(true);
  });

  it("asks nothing without a connection and waits for it", () => {
    const s = setup(false);
    s.ask.ask(small);
    expect(s.sent).toEqual([]);
    expect(s.ask.onItsWay).toBe(true);
    s.tick(60_000);
    expect(s.ask.slow).toBe(false);
    s.ask.connection(true);
    s.ask.ask({ ...small });
    expect(s.sent).toEqual(["F1"]);
  });

  it("keeps the tree of the city before only while the new one is on its way for the same solution", () => {
    const s = setup();
    s.ask.ask(small);
    s.ask.answer("F1", tree, "sln");
    const next: City = { nodeCount: 310, name: "next" };
    s.ask.ask(next);
    expect(s.ask.usable(next, "sln")).toBe(true);
    expect(s.ask.usable(next, "other")).toBe(false);
    s.ask.refuse("F2", { code: "internal", message: "broken" });
    expect(s.ask.usable(next, "sln")).toBe(false);
    expect(s.ask.usable(small, "sln")).toBe(true);
  });
});

/** The server says in `hello.files` whether it answers `files.request`. */
describe("a server that says whether it sends the folders and files", () => {
  it("waits far longer for a server that announced them, and only a fault ends the wait", () => {
    expect(filesPromisedMs(small.nodeCount)).toBe(filesPatienceMs(small.nodeCount) * FILES_PROMISED_FACTOR);
    expect(filesPromisedMs(0)).toBeGreaterThanOrEqual(30_000);
    const s = setup();
    s.ask.server(true);
    s.ask.ask(large);
    expect(s.sent).toEqual(["F1"]);
    // Past the patience of an older server: still waiting, the default view stays by folders.
    s.tick(filesPatienceMs(large.nodeCount) * 3);
    expect(s.ask.slow).toBe(false);
    expect(s.ask.cannot(large)).toBe(false);
    expect(s.changes()).toBe(0);
    // An answer that really never comes: the guard ends the wait, marked as a fault, not as an older server.
    s.tick(filesPromisedMs(large.nodeCount));
    expect(s.ask.slow).toBe(true);
    expect(s.ask.broke).toBe(true);
    expect(s.ask.cannot(large)).toBe(true);
    // A late answer still counts.
    expect(s.ask.answer("F1", tree, "sln")).toBe(true);
    expect(s.ask.cannot(large)).toBe(false);
  });

  it("asks nothing of a server that says it does not send them, and falls back at once", () => {
    const s = setup();
    s.ask.server(false);
    expect(s.ask.unsupported).toBe(true);
    s.ask.ask(small);
    expect(s.sent).toEqual([]);
    expect(s.ask.onItsWay).toBe(false);
    expect(s.ask.cannot(small)).toBe(true);
    expect(s.pending()).toBe(0);
    // No reconnect asks it either.
    s.ask.connection(false);
    s.ask.connection(true);
    s.tick(60_000);
    expect(s.sent).toEqual([]);
  });

  it("gives up a request on its way when the server says it does not answer", () => {
    const s = setup();
    s.ask.ask(small);
    s.ask.server(false);
    expect(s.ask.onItsWay).toBe(false);
    expect(s.ask.cannot(small)).toBe(true);
    expect(s.changes()).toBe(1);
    expect(s.pending()).toBe(0);
  });

  it("keeps the old patience for an older server without the field", () => {
    const s = setup();
    s.ask.server(undefined);
    s.ask.ask(small);
    s.tick(filesPatienceMs(small.nodeCount));
    expect(s.ask.slow).toBe(true);
    expect(s.ask.broke).toBe(false);
  });

  it("follows a new hello: a server that now announces them is asked again and waited for", () => {
    const s = setup();
    s.ask.server(false);
    s.ask.ask(small);
    s.ask.connection(false);
    s.ask.connection(true);
    s.ask.server(true);
    expect(s.ask.cannot(small)).toBe(false);
    const next: City = { nodeCount: small.nodeCount, name: "again" };
    s.ask.ask(next);
    expect(s.sent).toEqual(["F1"]);
    s.tick(filesPatienceMs(small.nodeCount) * 2);
    expect(s.ask.slow).toBe(false);
  });
});
