/**
 * The window says quietly that AICB runs shared with the agent (`LiveInfo.aicb`), in the details
 * of the analysis and the tooltip of the data state, only when shared. Logic only (Node).
 */

import { describe, expect, it } from "vitest";
import type { LiveInfo, ModelStatus } from "@codecivitas/core";
import { withLocale } from "../src/i18n/i18n.js";
import { aicbSharedOf, readLiveInfo } from "../src/app/live.js";
import { aicbSharedSentence, aicbSharedShort, analysisDetails } from "../src/ui/analysis.js";

const base: LiveInfo = { way: "provider", calls: [], running: [], evaluations: [], usages: [] };
const status: ModelStatus = { state: "ready", solution: "S.sln", counts: { projects: 1, types: 2, members: 3, edges: 0 } };

describe("AICB's shared mode as the window reads it", () => {
  it("keeps it only when it says shared, and a process ID only as a whole positive number", () => {
    expect(readLiveInfo({ ...base, aicb: { shared: true, pid: 4711 } }).aicb).toEqual({ shared: true, pid: 4711 });
    expect(readLiveInfo({ ...base, aicb: { shared: true, pid: -3 } }).aicb).toEqual({ shared: true });
    expect(readLiveInfo({ ...base, aicb: { shared: true, pid: "1" as unknown as number } }).aicb).toEqual({ shared: true });
    expect(readLiveInfo({ ...base, aicb: { shared: false } as unknown as LiveInfo["aicb"] })).not.toHaveProperty("aicb");
    expect(readLiveInfo({ ...base, aicb: null as unknown as LiveInfo["aicb"] })).not.toHaveProperty("aicb");
    expect(readLiveInfo(base)).not.toHaveProperty("aicb");
  });

  it("shows it on way 2 only", () => {
    expect(aicbSharedOf({ ...base, aicb: { shared: true } })).toEqual({ shared: true });
    expect(aicbSharedOf({ ...base, way: "agent", aicb: { shared: true } })).toBeNull();
    expect(aicbSharedOf(base)).toBeNull();
    expect(aicbSharedOf(null)).toBeNull();
  });
});

describe("AICB's shared mode in words", () => {
  it("says it short for the tooltip, in English and German, without a thousands separator in the process ID", () => {
    expect(aicbSharedShort({ shared: true, pid: 14711 })).toBe("AICB shared · server process 14711");
    expect(aicbSharedShort({ shared: true })).toBe("AICB shared");
    expect(aicbSharedShort(null)).toBeNull();
    withLocale("de", () => {
      expect(aicbSharedShort({ shared: true, pid: 14711 })).toBe("AICB gemeinsam · Serverprozess 14711");
      expect(aicbSharedShort({ shared: true })).toBe("AICB gemeinsam");
    });
  });

  it("names the agent in the sentence of the details when it is known", () => {
    expect(aicbSharedSentence({ shared: true, pid: 4711 }, "Claude")).toBe("AICB runs shared (server process 4711): Claude and CodeCivitas work with the same AICB.");
    expect(aicbSharedSentence({ shared: true }, null)).toBe("AICB runs shared: your agent and CodeCivitas work with the same AICB.");
    withLocale("de", () => {
      expect(aicbSharedSentence({ shared: true, pid: 4711 }, "Codex")).toBe("AICB läuft gemeinsam (Serverprozess 4711): Codex und CodeCivitas arbeiten mit demselben AICB.");
      expect(aicbSharedSentence({ shared: true }, null)).toBe("AICB läuft gemeinsam: Dein Agent und CodeCivitas arbeiten mit demselben AICB.");
    });
  });

  it("puts it into the details of the analysis only when shared", () => {
    expect(analysisDetails(status, 0, { agent: "Claude", aicb: { shared: true, pid: 4711 } }).shared).toBe("AICB runs shared (server process 4711): Claude and CodeCivitas work with the same AICB.");
    expect(analysisDetails(status, 0, { agent: "Claude", aicb: null }).shared).toBeNull();
    expect(analysisDetails(status, 0).shared).toBeNull();
  });
});
