// The line of look on AICB's shared mode. The traps: no line when shared mode was asked for but
// AICB works alone, and none on way 1, where the agent brings its own AICB and CodeCivitas does not know how it runs.
import { describe, expect, it } from "vitest";
import type { LiveInfo } from "@codecivitas/core";
import { sharedAicbLines } from "../src/live-look.js";

const base: LiveInfo = { way: "provider", calls: [], running: [], evaluations: [], usages: [] };

describe("sharedAicbLines", () => {
  it("says in one line that AICB is shared, and what that means for the agent's own AICB", () => {
    const lines = sharedAicbLines({ ...base, aicb: { shared: true, pid: 4711 } });
    expect(lines).toHaveLength(1);
    expect(lines[0]).toMatch(/^AICB is shared with the user's other sessions: /);
    expect(lines[0]).toContain("AICB_SHARED=1");
    expect(lines[0]).toContain("loads the solution a second time");
    // The process ID helps no agent.
    expect(lines[0]).not.toContain("4711");
  });

  it("says nothing when AICB works alone, on way 1, or without a solution", () => {
    expect(sharedAicbLines(base)).toEqual([]);
    expect(sharedAicbLines({ ...base, way: "agent", aicb: { shared: true } })).toEqual([]);
    expect(sharedAicbLines({ ...base, aicb: { shared: false } as never })).toEqual([]);
    expect(sharedAicbLines(null)).toEqual([]);
  });
});
