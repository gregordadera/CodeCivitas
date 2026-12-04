import { describe, expect, it } from "vitest";
import {
  readTour,
  REPAIR_TOUR_NAME,
  repairOrder,
  repairTour,
  tourFileName,
  type RepairCandidate,
  type RepairTourInput,
} from "../src/index.js";
import { validators } from "./helpers.js";

const { tour: validTour } = validators();

/** Three methods: the most complex is well covered and never changed; the second never ran and changes all the time. */
const candidates = (measured: boolean): RepairCandidate[] => [
  { member: "m:A.Parse()", type: "t:A", name: "A.Parse", rank: 1, complexity: 40, testState: "indirect", depth: 2, ...(measured ? { measured: [38, 40, 10, 10] as [number, number, number, number] } : {}), changes: 0 },
  { member: "m:B.Run()", type: "t:B", name: "B.Run", rank: 2, complexity: 30, testState: "none", ...(measured ? { measured: [0, 25, 0, 4] as [number, number, number, number] } : {}), changes: 20 },
  { member: "m:C.Map()", type: "t:C", name: "C.Map", rank: 3, complexity: 12, testState: "unknown", ...(measured ? { measured: "absent" as const } : {}), changes: 5 },
];
const measuredInput = (): RepairTourInput => ({
  candidates: candidates(true),
  listed: 120,
  coverage: { state: "ready", file: "tests/A.Tests/TestResults/1/coverage.cobertura.xml", age: "measured 2 h ago", ageDe: "gemessen vor 2 h" },
  history: { known: true, window: "the 12 months before the last commit (abc1234, 2026-11-27)" },
});

describe("the tour where to repair first", () => {
  it("puts complex, often changed and badly covered first, not only the most complex", () => {
    const order = repairOrder(measuredInput());
    expect(order.map((s) => s.candidate.name)).toEqual(["B.Run", "C.Map", "A.Parse"]);
    expect(order[0]).toMatchObject({ gap: 1, measured: true });
    // Not in the coverage file: not known (one half), never 0 %.
    expect(order[1]).toMatchObject({ gap: 0.5, measured: false });
    // Without a history the changes weigh nothing; without a file the static reach stands in.
    const plain = repairOrder({ candidates: candidates(false), history: { known: false } });
    expect(plain.map((s) => s.candidate.name)).toEqual(["B.Run", "A.Parse", "C.Map"]);
  });

  it("is a valid generated tour with a German text beside every station", () => {
    const tour = repairTour(measuredInput())!;
    expect(validTour(tour)).toBe(true);
    expect(readTour(JSON.parse(JSON.stringify(tour))).problems).toEqual([]);
    expect(tour).toMatchObject({ title: "Where to repair first?", origin: "generated", lang: "en" });
    expect(tour.stations).toHaveLength(5);
    for (const s of tour.stations) expect(s.texts?.[0]?.lang).toBe("de");
    // The name can never be a saved file's.
    expect(tourFileName(REPAIR_TOUR_NAME)).not.toBe(REPAIR_TOUR_NAME);
  });

  it("says what it rests on with a coverage file, and shows the view coverage with the method open", () => {
    const tour = repairTour(measuredInput())!;
    const [intro, first, second, , last] = tour.stations;
    expect(intro!.text).toContain("names 3 complex methods no test aims at (of 120 the rule finds). This tour stops at the 3 where a change is riskiest");
    expect(intro!.text).toContain("Coverage is measured: `tests/A.Tests/TestResults/1/coverage.cobertura.xml`, measured 2 h ago; 2 of these 3 methods are in it.");
    expect(intro!.text).toContain("Changes are counted from Git over the 12 months before the last commit");
    expect(intro!.texts![0]!.text).toContain("**Wo zuerst sanieren?**");
    expect(intro!.texts![0]!.text).toContain("gemessen vor 2 h");
    expect(first!.scene).toMatchObject({ select: ["t:B"], lens: "health", healthView: "coverage", open: { symbol: "m:B.Run()" }, camera: { frame: ["t:B"], distance: "building" } });
    expect(first!.text).toBe("**1. `B.Run`**, place 2 of the refactor list: complexity 30. The tests never ran it: 0 % of its 25 lines, 0 of 4 branches. Its type changed in 20 commits, the most of these methods.");
    expect(second!.text).toContain("It is not in the coverage file: not measured, which is not 0 %.");
    expect(last!.text).toContain("an estimate: complexity × the share the tests leave out × changes");
    expect(last!.text).toContain("with the measured share beside each row");
  });

  it("is honest without a coverage file and without a history", () => {
    const tour = repairTour({ candidates: candidates(false), listed: 3, coverage: { state: "none", why: "no coverage file under the solution" }, history: { known: false } })!;
    const [intro, first] = tour.stations;
    expect(intro!.text).toContain("There is no measured coverage (no coverage file under the solution): how well a method is tested rests on the static test reach of the analysis");
    expect(intro!.text).toContain('after `dotnet test --collect:"XPlat Code Coverage"` this tour weighs what the tests really ran');
    expect(intro!.text).toContain("The Git history is not known, so changes are not weighed.");
    expect(intro!.text).not.toContain("(of 3 the rule finds)");
    expect(first!.scene.healthView).toBe("refactor");
    expect(first!.text).toContain("No test reaches it (the static test reach of the analysis).");
    expect(first!.text).not.toContain("commit");
    expect(tour.stations.at(-1)!.text).toContain("(estimated from the static test reach)");
  });

  it("stops at five at most, and gives nothing without a method", () => {
    const many = Array.from({ length: 12 }, (_, i): RepairCandidate => ({ member: `m:T${i}.M()`, type: `t:T${i}`, name: `T${i}.M`, rank: i + 1, complexity: 50 - i, testState: "none" }));
    expect(repairTour({ candidates: many, listed: null, coverage: { state: "none" }, history: { known: false } })!.stations).toHaveLength(7);
    expect(repairTour({ candidates: [], listed: null, coverage: { state: "none" }, history: { known: false } })).toBeNull();
  });
});
