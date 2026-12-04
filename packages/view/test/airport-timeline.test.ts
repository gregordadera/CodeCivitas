import { describe, expect, it } from "vitest";
import type { TimelineEntry, TimelineLane, TimelineWire } from "@codecivitas/core";
import { agentCallsLine } from "../src/app/agents.js";
import { AIRPORT_RECENT_MS, airportCalls } from "../src/app/timeline.js";
import { setLocale } from "../src/i18n/i18n.js";
import { airportKey, cityKey } from "../src/ui/panels.js";

const AT = 1_000_000;
const lane = (key: string, label: string, unnamed = false): TimelineLane => ({ key, label, sources: ["agent"], first: 0, last: AT, ...(unnamed ? { unnamed: true as const } : {}) });
const entry = (id: string, more: Partial<TimelineEntry> = {}): TimelineEntry => ({ id, lane: "claude", source: "agent", tool: "Read", state: "ok", start: AT - 5000, end: AT - 4000, ...more });
const wire = (entries: TimelineEntry[], lanes: TimelineLane[] = [lane("claude", "Claude")]): TimelineWire => ({
  at: AT,
  horizonMs: 3_600_000,
  lanes,
  entries,
  has: {} as TimelineWire["has"],
  counts: { calls: entries.length, otherSolution: 0 },
  names: {},
});

describe("the calls of the timeline at the airport", () => {
  it("names what runs, and what ended a moment ago", () => {
    const running = entry("r", { state: "running" });
    delete running.end;
    const calls = airportCalls(wire([running, entry("just"), entry("old", { end: AT - AIRPORT_RECENT_MS - 1 }), entry("edge", { end: AT - AIRPORT_RECENT_MS })]));
    expect(calls).toEqual([
      { id: "r", agent: "claude", name: "Claude", running: true },
      { id: "just", agent: "claude", name: "Claude", running: false },
      { id: "edge", agent: "claude", name: "Claude", running: false },
    ]);
  });

  it("leaves out what never ran and what has no time", () => {
    const noEnd = entry("lost", { state: "noEnd" });
    delete noEnd.end;
    expect(airportCalls(wire([entry("no", { state: "refused" }), noEnd, entry("failed", { state: "failed" })])).map((c) => c.id)).toEqual(["failed"]);
  });

  it("counts a call that failed: the agent worked", () => {
    expect(airportCalls(wire([entry("f", { state: "failed" })]))).toEqual([{ id: "f", agent: "claude", name: "Claude", running: false }]);
  });

  it("tells agents and their subagents apart, each by a name", () => {
    const lanes = [lane("claude", "Claude"), lane("codex", "Codex #2"), lane("x", "An agent", true)];
    const calls = airportCalls(wire([entry("a"), entry("b", { subagent: "Explore" }), entry("c", { lane: "codex" }), entry("d", { lane: "x" }), entry("e", { lane: "gone" })], lanes));
    expect(calls.map((c) => c.name)).toEqual(["Claude", "Claude · Explore", "Codex #2", "An agent", "An agent"]);
    expect(new Set(calls.map((c) => c.agent)).size).toBe(5);
    expect(calls[0]!.agent).toBe("claude");
  });

  it("is empty without a timeline", () => {
    expect(airportCalls(null)).toEqual([]);
    expect(airportCalls(wire([]))).toEqual([]);
  });
});

describe("what a click on a small aircraft says", () => {
  it("names the agent, the calls and how many still run", () => {
    expect(agentCallsLine("Claude", 1, 1)).toBe("Claude · 1 tool call, still running");
    expect(agentCallsLine("Claude", 1, 0)).toBe("Claude · 1 tool call, finished");
    expect(agentCallsLine("Claude", 3, 2)).toBe("Claude · 3 tool calls, 2 still running");
    expect(agentCallsLine("Claude", 3, 1)).toBe("Claude · 3 tool calls, one still running");
    expect(agentCallsLine("Codex #2", 4, 0)).toBe("Codex #2 · 4 tool calls, all finished");
  });

  it("says it in German too", () => {
    setLocale("de");
    try {
      expect(agentCallsLine("Claude", 1, 1)).toBe("Claude · 1 Werkzeugaufruf, läuft noch");
      expect(agentCallsLine("Claude", 3, 2)).toBe("Claude · 3 Werkzeugaufrufe, 2 laufen noch");
      expect(agentCallsLine("Claude", 2, 0)).toBe("Claude · 2 Werkzeugaufrufe, alle beendet");
    } finally {
      setLocale("en");
    }
  });
});

describe("the traffic of the airport in the key", () => {
  it("says in one sentence what a small aircraft means", () => {
    const small = airportKey()[2]!;
    expect(small.word).toBe("small aircraft across the runway");
    expect(small.meaning).toBe("a small aircraft lands when an agent begins to call tools and takes off when those calls have ended: the busier the agents, the denser the traffic");
    expect(airportKey()[1]!.meaning).toMatch(/one of its tool calls runs/);
  });

  it("says what stands where nothing moves by itself: on the map and with motion off", () => {
    const still = "a small aircraft stands here while an agent calls tools, lit while a call runs; with motion on it lands and takes off";
    expect(airportKey(false, true, true)[2]!.meaning).toBe(still);
    const last = (flat: boolean, calm: boolean) => cityKey(null, false, true, false, flat, true, calm).at(-1)!.entries[2]!.meaning;
    expect(last(true, false)).toBe(still);
    expect(last(false, true)).toBe(still);
    expect(last(false, false)).toMatch(/^a small aircraft lands/);
  });

  it("is left out where no agent can connect", () => {
    expect(airportKey(false, false).map((e) => e.word)).toEqual(["airport"]);
  });
});
