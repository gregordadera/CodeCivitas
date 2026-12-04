// The agent's timeline in the window, without DOM: rows, what runs, filters, and the line about what is missing, in
// English and German.
import type { TimelineEntry, TimelineWire } from "@codecivitas/core";
import { afterEach, describe, expect, it } from "vitest";
import { durationWords, timelinePanel } from "../src/app/timeline.js";
import { AgentColors } from "../src/app/trail.js";
import { setLocale } from "../src/i18n/i18n.js";

afterEach(() => setLocale("en"));

const AT = Date.parse("2026-11-28T18:00:00.000Z");
const MIXER = "t:App|App.Mixer";

function wire(entries: TimelineEntry[], has: Partial<TimelineWire["has"]> = {}, more?: number): TimelineWire {
  return {
    at: AT,
    horizonMs: 8 * 3_600_000,
    lanes: [
      { key: "claude-code|aa", label: "Claude", trailKey: "claude-code|aa", sources: ["agent", "aicb"], first: AT - 60_000, last: AT },
      { key: "codex|bb", label: "Codex", trailKey: "codex|bb", sources: ["aicb"], first: AT - 60_000, last: AT },
    ],
    entries,
    has: { aicbEvents: true, agentEvents: true, footprints: false, ...has },
    counts: { calls: entries.length, otherSolution: 0 },
    names: { [MIXER]: "Mixer" },
    ...(more ? { more } : {}),
  };
}

const entries: TimelineEntry[] = [
  { id: "1", lane: "claude-code|aa", source: "agent", tool: "Bash", start: AT - 5_000, state: "running", detail: "Build the solution" },
  { id: "2", lane: "claude-code|aa", source: "agent", tool: "Edit", start: AT - 20_000, end: AT - 19_900, ms: 80, state: "done", paths: [{ text: "src/Mixer.cs", type: MIXER }] },
  { id: "3", lane: "codex|bb", source: "aicb", tool: "find_symbol", start: AT - 30_000, end: AT - 29_000, ms: 1000, state: "failed", asked: ["Nothing"], notThere: true },
  { id: "4", lane: "claude-code|aa", source: "aicb", tool: "get_diagnostics", start: AT - 40_000, state: "noEnd" },
  { id: "5", lane: "codex|bb", source: "aicb", tool: "review_context", end: AT - 50_000, state: "done", footprint: true, ids: [MIXER] },
];

const panelOf = (w: TimelineWire | null, filter = { lane: null as string | null, source: null as "aicb" | "agent" | null }) =>
  timelinePanel(w, AT, filter, new AgentColors(), (id) => id, (t) => t);

describe("the timeline panel", () => {
  it("puts what runs on top and the history below, newest first, with a place to go to", () => {
    const p = panelOf(wire(entries))!;
    expect(p.running.map((r) => [r.tool, r.what, r.since])).toEqual([["Bash", "Build the solution", AT - 5_000]]);
    expect(p.rows.map((r) => [r.tool, r.state, r.duration, r.stateText])).toEqual([
      ["Edit", "done", "80 ms", ""],
      ["find_symbol", "failed", "1.0 s", "failed"],
      ["get_diagnostics", "noEnd", null, "no end written"],
      ["review_context", "done", null, "end only (footprint)"],
    ]);
    expect(p.rows[0]!.what).toBe("src/Mixer.cs (Mixer)");
    expect(p.rows[0]!.target).toBe(MIXER);
    expect(p.rows[1]!.what).toBe("not found: Nothing");
    expect(p.rows[1]!.target).toBeNull();
    expect(p.rows[2]!.hint).toContain("its AICB process ended before it");
    expect(p.rows[3]!.hint).toContain("only when it ended is known");
    expect(p.lanes.map((l) => l.label)).toEqual(["Claude", "Codex"]);
    expect(p.sources).toEqual(["agent", "aicb"]);
    expect(p.note).toBeNull();
    expect(p.reach).toBe("Reaches back 8 h.");
  });

  it("filters by agent and by source", () => {
    const codex = panelOf(wire(entries), { lane: "codex|bb", source: null })!;
    expect([...codex.running, ...codex.rows].map((r) => r.tool)).toEqual(["find_symbol", "review_context"]);
    const tools = panelOf(wire(entries), { lane: null, source: "agent" })!;
    expect([...tools.running, ...tools.rows].map((r) => r.tool)).toEqual(["Bash", "Edit"]);
    const none = panelOf(wire(entries), { lane: "codex|bb", source: "agent" })!;
    expect(none.empty).toBe("No call matches the filter.");
  });

  it("says in one line what is missing and what would bring it", () => {
    expect(panelOf(wire([], { aicbEvents: false, agentEvents: false, footprints: true }))!.note).toMatch(/^Only footprints so far: .*AICB 0\.5\.600\.1 or later.*aicb init --trace/);
    expect(panelOf(wire([], { agentEvents: false }))!.note).toMatch(/^The agent's own tools .*(aicb init --trace in the project folder, then restart Claude Code)/);
    expect(panelOf(wire([], { footprints: true }))!.note).toMatch(/^Some aicb calls come from footprints only/);
    expect(panelOf(wire([], { aicbEvents: false, agentEvents: false }))!.note).toBeNull();
    expect(panelOf(wire([], { aicbEvents: false, agentEvents: false }))!.empty).toMatch(/^No calls yet/);
    expect(panelOf(wire(entries, {}, 12))!.notSent).toBe("12 earlier calls are not listed here (the newest 5 are).");
    expect(panelOf(null)).toBeNull();
  });

  it("reads in German", () => {
    setLocale("de");
    const p = panelOf(wire(entries, { agentEvents: false }, 1))!;
    expect(p.rows.map((r) => r.stateText)).toEqual(["", "fehlgeschlagen", "ohne Ende", "nur Ende (Fußspur)"]);
    expect(p.rows[1]!.duration).toBe("1,0 s");
    expect(p.rows[1]!.what).toBe("nicht gefunden: Nothing");
    expect(p.note).toMatch(/^Die eigenen Werkzeuge des Agenten .*aicb init --trace.*Claude Code neu starten/);
    expect(p.notSent).toBe("Ein früherer Aufruf steht hier nicht (die neuesten 5 schon).");
    expect(p.reach).toBe("Reicht 8 Std. zurück.");
    expect(durationWords(125_000)).toBe("2 Min. 5 s");
  });

  it("tells a refused tool apart from a failed one, in English and German", () => {
    const refused: TimelineEntry[] = [
      { id: "6", lane: "claude-code|aa", source: "agent", tool: "Bash", start: AT - 9_000, end: AT - 8_990, state: "refused", detail: "rm" },
      { id: "7", lane: "claude-code|aa", source: "agent", tool: "Grep", start: AT - 10_000, state: "refused", turnEnd: true, detail: "Mixer" },
    ];
    const p = panelOf(wire(refused))!;
    expect(p.running).toEqual([]);
    expect(p.rows.map((r) => [r.tool, r.state, r.duration, r.stateText])).toEqual([
      ["Bash", "refused", null, "refused"],
      ["Grep", "refused", null, "refused or blocked"],
    ]);
    expect(p.rows[0]!.hint).toContain("auto mode");
    expect(p.rows[1]!.hint).toContain("ended its turn");
    setLocale("de");
    const de = panelOf(wire(refused))!;
    expect(de.rows.map((r) => r.stateText)).toEqual(["abgelehnt", "abgelehnt oder blockiert"]);
    expect(de.rows[0]!.hint).toContain("Auto-Modus");
    expect(de.rows[1]!.hint).toContain("Runde");
  });

  it("words durations for people", () => {
    expect([62, 4_950, 42_000, 125_000, 3_780_000].map(durationWords)).toEqual(["62 ms", "4.9 s", "42 s", "2 min 5 s", "1 h 3 min"]);
  });
});
