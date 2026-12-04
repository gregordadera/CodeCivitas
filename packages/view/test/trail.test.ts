// The agent's trail in the window, without DOM: the picture the renderers draw, aged by the
// window's clock, one kept colour per agent, the card and legend words; and the card's line for a layer rule.
import { describe, expect, it } from "vitest";
import type { TrailWire } from "@codecivitas/core";
import { layerFromLine } from "../src/app/layer-edit.js";
import {
  AgentColors,
  TRAIL_AGENT_COLORS,
  agoWords,
  trailAgents,
  trailCardText,
  trailLegend,
  trailPicture,
} from "../src/app/trail.js";
import {
  TRAIL_GLOW_REACH,
  TRAIL_GLOW_RISE,
  TRAIL_GLOW_STRENGTH,
  TRAIL_RAY_STRENGTH,
  TRAIL_RAYS_FULL,
  trailAlpha,
  trailColor,
  trailPulses,
  trailRayFade,
} from "../src/render/trail.js";

const T0 = Date.parse("2026-11-28T18:00:00.000Z");
const MIN = 60_000;
const agent = (key: string, label: string, last: number) => ({ key, label, client: key, session: key, last, age: "fresh", calls: 2, lastRead: ["t:a"], lastTool: "review_context" });
const wire = (): TrailWire =>
  ({
    view: {
      at: T0,
      agents: [agent("s1", "Claude", T0), agent("s2", "Codex", T0 - 30 * MIN)],
      buildings: [
        { type: "t:a", agents: ["s1", "s2"], count: 3, last: T0, age: "fresh", floors: [{ member: "m:a.x", last: T0 }] },
        { type: "t:b", agents: ["s2"], count: 1, last: T0 - 30 * MIN, age: "earlier", floors: [], earlier: true },
      ],
      counts: { calls: 4, failed: 0, otherSolution: 0 },
    },
    cone: { seeds: ["t:a"], buildings: [{ type: "t:a", distance: 0 }, { type: "t:b", distance: 1 }, { type: "t:gone", distance: 2 }] },
    names: { "m:a.x": "x", "t:a": "Mixer" },
    tools: { "t:a": ["review_context"] },
    floors: { "m:a.x": [0.25, 0.5] },
  }) as unknown as TrailWire;
const nodeOf = (id: string) => new Map([["t:a", 1], ["t:b", 2]]).get(id);

describe("the picture of the trail", () => {
  it("draws rings, floors and light by node, ages them, and forgets those older than two hours", () => {
    const colors = new AgentColors();
    const picture = trailPicture(wire(), T0, colors, nodeOf)!;
    expect(picture.prints.map((p) => [p.node, p.age, p.stale])).toEqual([[1, "fresh", false], [2, "earlier", true]]);
    expect(picture.prints[0]!.color2).toBeDefined();
    expect(picture.glows.map((g) => [g.node, g.distance])).toEqual([[1, 0], [2, 1]]);
    expect(picture.floors).toEqual([expect.objectContaining({ node: 1, from: 0.25, to: 0.5 })]);
    expect(trailPulses(picture)).toBe(true);
    const later = trailPicture(wire(), T0 + 3 * MIN, colors, nodeOf)!;
    expect(later.prints[0]!.age).toBe("recent");
    expect(trailPulses(later)).toBe(false);
    expect(trailPicture(wire(), T0 + 3 * 60 * MIN, colors, nodeOf)).toBe(null);
  });

  it("says which building that was read the light of the cone came from, for the rays on the ground", () => {
    const w = wire();
    // The cone names its seeds: a type, or a member that was read (then the ray starts at the member's building).
    w.cone = {
      seeds: ["m:a.x", "t:c"],
      buildings: [
        { type: "t:a", distance: 0, from: "m:a.x" },
        { type: "t:c", distance: 0, from: "t:c" },
        { type: "t:b", distance: 1, from: "m:a.x", via: "call" },
        { type: "t:d", distance: 2, from: "t:c", via: "inject" },
        { type: "t:e", distance: 1, from: "m:nowhere.y", via: "call" },
      ],
      overMax: 0,
      overFanout: 0,
    };
    const nodes = new Map([["t:a", 1], ["t:b", 2], ["t:c", 3], ["t:d", 4], ["t:e", 5]]);
    const picture = trailPicture(w, T0, new AgentColors(), (id) => nodes.get(id))!;
    expect(picture.glows).toEqual([
      { node: 1, distance: 0 },
      { node: 3, distance: 0 },
      { node: 2, distance: 1, from: 1 },
      { node: 4, distance: 2, from: 3 },
      // A seed whose building the window does not know: the light is drawn, the ray is not.
      { node: 5, distance: 1 },
    ]);
    // A cone of an older server names no seed: the light as before, without rays.
    const old = wire();
    expect(trailPicture(old, T0, new AgentColors(), nodeOf)!.glows).toEqual([{ node: 1, distance: 0 }, { node: 2, distance: 1 }]);
  });

  it("keeps the three strengths of the light apart, by brightness, by reach and by what rises", () => {
    for (const steps of [TRAIL_GLOW_STRENGTH, TRAIL_GLOW_REACH]) {
      expect(steps[0]).toBeGreaterThan(steps[1]);
      expect(steps[1]).toBeGreaterThan(steps[2]);
      expect(steps[2]).toBeGreaterThan(0);
    }
    // What was read glows up into the air (and carries the beam), one step away a little, two steps away not.
    expect(TRAIL_GLOW_RISE[0]).toBe(1);
    expect(TRAIL_GLOW_RISE[1]).toBeGreaterThan(0);
    expect(TRAIL_GLOW_RISE[1]).toBeLessThan(0.5);
    expect(TRAIL_GLOW_RISE[2]).toBe(0);
    // No ray ends at what was read itself; a ray two steps away is the fainter one.
    expect(TRAIL_RAY_STRENGTH[0]).toBe(0);
    expect(TRAIL_RAY_STRENGTH[1]).toBeGreaterThan(TRAIL_RAY_STRENGTH[2]);
  });

  it("draws many rays fainter, never fewer and never less than half", () => {
    expect(trailRayFade(0)).toBe(1);
    expect(trailRayFade(TRAIL_RAYS_FULL)).toBe(1);
    expect(trailRayFade(TRAIL_RAYS_FULL * 2)).toBeCloseTo(Math.SQRT1_2, 9);
    expect(trailRayFade(200)).toBe(0.5);
    for (let n = 1; n < 200; n++) expect(trailRayFade(n + 1)).toBeLessThanOrEqual(trailRayFade(n));
  });

  it("keeps one colour per agent, given in name order to those first met together", () => {
    const colors = new AgentColors();
    colors.meet(wire().view.agents);
    expect(colors.colorOf("s1")).toBe(TRAIL_AGENT_COLORS[0]);
    expect(colors.colorOf("s2")).toBe(TRAIL_AGENT_COLORS[1]);
    // A restarted agent keeps the colour of its earlier run; is that one at work after all, the later one changes.
    const again = new AgentColors();
    again.meet([{ key: "r1", label: "Codex" }]);
    again.meet([{ key: "r2", label: "Codex", before: ["r1"] }]);
    expect(again.colorOf("r2")).toBe(again.colorOf("r1"));
    again.meet([{ key: "r1", label: "Codex #1" }, { key: "r2", label: "Codex #2" }]);
    expect(again.colorOf("r1")).toBe(TRAIL_AGENT_COLORS[0]);
    expect(again.colorOf("r2")).not.toBe(TRAIL_AGENT_COLORS[0]);
    colors.meet([{ key: "s0", label: "Aider" }]);
    expect(colors.colorOf("s1")).toBe(TRAIL_AGENT_COLORS[0]);
    expect(colors.colorOf("s0")).toBe(TRAIL_AGENT_COLORS[2]);
  });

  it("greys an earlier state and fades with age", () => {
    expect(trailColor("#e2672c", true)).not.toBe("#e2672c");
    expect(trailColor("#e2672c", false)).toBe("#e2672c");
    expect(trailAlpha("earlier")).toBeLessThan(trailAlpha("recent"));
  });

  it("says who read what and when, and lists agents for the legend", () => {
    const colors = new AgentColors();
    const rows = trailAgents(wire(), T0, colors, (id) => id);
    expect(rows.map((r) => r.label)).toEqual(["Claude", "Codex"]);
    expect(rows[0]!.target).toBe("t:a");
    const card = Object.values(trailCardText(wire(), "t:a", T0 + 2 * MIN, colors)!).join(" ");
    expect(card).toContain("3 times");
    expect(card).toContain("2 min ago");
    expect(card).toContain("review_context");
    expect(trailCardText(wire(), "t:b", T0, colors)!.earlier).toMatch(/earlier state/);
    expect(trailCardText(wire(), "t:other", T0, colors)).toBe(null);
    expect(trailLegend(rows, { glows: true, stale: false }).map((i) => i.text)).toEqual(["Claude", "Codex", "likely next"]);
    expect(trailLegend([], { glows: true, stale: true })).toEqual([]);
    // An agent with no footprint on a building colours nothing: no swatch for it.
    const asked = trailLegend(rows.map((r, i) => ({ ...r, inCity: i === 0 })), { glows: false, stale: false });
    expect(asked.map((i) => i.text)).toEqual(["Claude"]);
    expect([agoWords(T0, T0 + 3000), agoWords(T0, T0 + 40_000), agoWords(T0, T0 + 2 * 60 * MIN)]).toEqual(["just now", "40 s ago", "2 h ago"]);
  });
});

describe("the card's line for a layer", () => {
  it("names the rule with its project, or says the name gave it", () => {
    expect(layerFromLine(undefined)).toBe(null);
    expect(layerFromLine({ by: "rule", index: 1, pattern: "Billing", matchType: "Exact", project: "Shop.Core" } as never)).toMatch(/2.*Exact Billing.*Shop\.Core/);
    expect(layerFromLine({ by: "projectName", rules: 0 } as never)).toEqual(expect.any(String));
  });
});
