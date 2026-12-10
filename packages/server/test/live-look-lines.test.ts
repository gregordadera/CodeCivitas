// What look says of the provider's answers, the same as the window: an unreliable diagnostics answer is a lower bound,
// a review row of a namesake union counts at most and says when the name stands for several symbols, and a check that
// compiled no project says so instead of "no new compile error".
import { describe, expect, it } from "vitest";
import type { LiveDiagnosticsInfo, LiveEvaluation, LiveReviewInfo, ReviewRow } from "@codecivitas/core";
import { diagnosticsLine, evaluationLine, reviewLine } from "../src/live-look.js";

const label = (id: string) => id.replace(/^t:[^|]*\|/, "");
const diagnostics = (over: Partial<LiveDiagnosticsInfo> = {}): LiveDiagnosticsInfo => ({
  state: "ready",
  at: 0,
  after: "asked",
  counts: { errors: 0, warnings: 0, infos: 0 },
  complete: true,
  byBuilding: {},
  unplaced: 0,
  ...over,
});

describe("diagnosticsLine", () => {
  it("says the count of a complete, reliable answer as exact", () => {
    const text = diagnosticsLine(diagnostics(), label);
    expect(text).toContain(": 0 errors, 0 warnings");
    expect(text).not.toContain("at least");
  });

  it("says a listed but unreliable or inconclusive answer as a lower bound, as the window does", () => {
    for (const over of [{ reliable: false }, { verdict: "inconclusive" }]) {
      const text = diagnosticsLine(diagnostics(over), label);
      expect(text).toContain("at least 0 errors");
      expect(text).toContain("the answer is not reliable");
      expect(text).toContain("a building without an error here is not known to compile");
    }
    expect(diagnosticsLine(diagnostics({ complete: false }), label)).toContain("the answer is incomplete");
  });
});

describe("reviewLine", () => {
  const review = (row: Partial<ReviewRow>): LiveReviewInfo => ({
    state: "ready",
    at: 0,
    rows: [{ typeId: "t:A|A.B", label: "A.B", lines: 2, risk: "high", fanIn: 3, transitive: 5, tests: 2, ...row }],
    changed: { members: 1, types: 0, testMembers: 0, files: 1, unplacedFiles: 0, outsideLines: 0 },
    cut: 0,
  });

  it("says the counts of a namesake union as an upper bound", () => {
    expect(reviewLine(review({}))).toContain("1. A.B high, 3 users, 2 tests");
    expect(reviewLine(review({ countsUnion: true }))).toContain("1. A.B high, at most 3 users, at most 2 tests");
  });

  it("says that a name of several symbols may count another one", () => {
    expect(reviewLine(review({ ambiguous: true, candidates: ["A.B", "C.B"] }))).toContain("3 users, 2 tests (the name stands for several symbols: the numbers may mean another one)");
    expect(reviewLine(review({}))).not.toContain("several symbols");
  });
});

describe("evaluationLine", () => {
  const check = (projects: number, introducedCount = 0): LiveEvaluation => ({
    proposal: 4,
    title: "Remove X",
    state: "ready",
    at: 0,
    result: "pass",
    compiled: true,
    findings: [],
    declarationOnly: false,
    compile: { projects, errorsBefore: 0, introducedCount, introduced: [] },
  });

  it("says that nothing was compiled when no project was, never 'no new compile error'", () => {
    const text = evaluationLine(check(0), label);
    expect(text).toContain("nothing was compiled (no project), so it says nothing about compile errors");
    expect(text).not.toContain("no new compile error");
  });

  it("says no new compile error of the projects it compiled", () => {
    expect(evaluationLine(check(2), label)).toContain("no new compile error in 2 projects compiled");
    expect(evaluationLine(check(2, 1), label)).toContain("1 new compile error");
  });
});
