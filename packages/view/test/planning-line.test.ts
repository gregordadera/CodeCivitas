import { describe, expect, it } from "vitest";
import type { PlanningState } from "@codecivitas/core";
import { planningLine } from "../src/ui/planning-line.js";

const state = (s: Partial<PlanningState>): PlanningState => ({ districts: 12, openDistricts: 12, types: 1200, openTypes: 1200, tokens: 84_840, active: false, ...s });

describe("the planning line of the window", () => {
  it("offers the planning before it starts and names the agent and the cost", () => {
    expect(planningLine(state({}), "Claude")).toEqual({
      text: "The city is not planned yet (about 85,000 tokens). Ask Claude to plan it.",
      title: "Planning what is open costs Claude about 85,000 tokens; it plans only when you ask.",
      short: "City not planned yet",
    });
    expect(planningLine(state({}), null)!.text).toBe("The city is not planned yet (about 85,000 tokens). Ask your agent to plan it.");
  });

  it("has a short form for a footer without room, none for the progress", () => {
    expect(planningLine(state({ openDistricts: 2, openTypes: 1, tokens: 70 }), "Claude")!.short).toBe("2 districts and 1 type not planned yet");
    expect(planningLine(state({ active: true, openDistricts: 9 }), "Codex")!.short).toBeUndefined();
  });

  it("shows the progress while the agent plans: districts first, then types", () => {
    expect(planningLine(state({ active: true, openDistricts: 9 }), "Codex")!.text).toBe("Codex is planning the city: 3 of 12 districts");
    expect(planningLine(state({ active: true, openDistricts: 0, openTypes: 860 }), "Codex")!.text).toBe("Codex is planning the city: 340 of 1,200 types");
    expect(planningLine(state({ active: true, openDistricts: 0, openTypes: 860 }), null)!.text).toBe("Your agent is planning the city: 340 of 1,200 types");
  });

  it("says what is left when the agent stopped halfway, and nothing when all is planned or unknown", () => {
    expect(planningLine(state({ openDistricts: 0, openTypes: 3, tokens: 210 }), "Claude")!.text).toBe("3 types not planned yet (about 200 tokens). Ask Claude to plan them.");
    expect(planningLine(state({ openDistricts: 1, openTypes: 0, tokens: 70 }), "Claude")!.text).toBe("1 district not planned yet (about 100 tokens). Ask Claude to plan it.");
    expect(planningLine(state({ openDistricts: 0, openTypes: 0, tokens: 0 }), "Claude")).toBeNull();
    expect(planningLine(undefined, "Claude")).toBeNull();
  });
});
