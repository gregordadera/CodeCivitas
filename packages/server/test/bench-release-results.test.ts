/**
 * The numbers of the release benchmark (`scripts/bench-release-results.mjs`): only valid clicks go into the median, the
 * counts name requested, valid and timed-out clicks, and `--compare` takes results without a click median and files
 * written before the counts existed.
 */

import { describe, expect, it } from "vitest";
// @ts-expect-error: a script module without types
import { clickLine, compare, compareLine, summarizeClicks } from "../scripts/bench-release-results.mjs";

const target = { id: "t:Shop.Core|Shop.Billing.Invoice", name: "Invoice" };
const shown = (shownMs: number, selectedMs = 5) => ({ status: "shown", selectedMs, shownMs, arcs: 7 });
const timeout = (stage = "frame") => ({ status: "timeout", stage, selectedMs: 4, shownMs: null, arcs: 7, waitedMs: 3000 });

/** A result file as `bench-release.mjs` writes it, with the clicks given. */
function result(version: string, click: unknown, fps = 60, hidden = false) {
  return {
    schema: "codecivitas-bench-release/1",
    codecivitas: { version, commit: "abc" },
    model: { id: "preset-S-seed-7", sha256: "0".repeat(64) },
    settings: { size: "1600x900", detail: "3", mode: "display", seconds: 8, headless: false, gpu: "default" },
    graphics: { gpu: "ANGLE (test)", level: 3 },
    buildMs: 100,
    flights: { overview: { avgFps: fps, low1Fps: fps - 10 }, low: { avgFps: fps - 2, low1Fps: fps - 20 } },
    click,
    hidden,
  };
}

describe("the clicks of a run", () => {
  it("measures a run where every click was drawn", () => {
    const c = summarizeClicks(target, 3, [shown(40), shown(50), shown(45)]);
    expect(c).toMatchObject({ requested: 3, valid: 3, timedOut: 0, medianMs: 45, selectedMedianMs: 5, arcs: 7 });
    expect(c.timeouts).toBeUndefined();
    expect(clickLine(c)).toContain("median 45 ms of 3 valid (3 requested, 3 valid, 0 timed out");
  });

  it("takes only the valid clicks into the median when some timed out", () => {
    const c = summarizeClicks(target, 5, [shown(40), timeout(), shown(60), timeout("relations"), shown(50)]);
    expect(c).toMatchObject({ requested: 5, valid: 3, timedOut: 2, timeouts: { frame: 1, relations: 1 }, medianMs: 50 });
    expect(clickLine(c)).toContain("median 50 ms of 3 valid (5 requested, 3 valid, 2 timed out (waiting for: frame 1, relations 1)");
  });

  it("counts a click that could not be made apart, and measures the others", () => {
    const c = summarizeClicks(target, 3, [shown(40), { status: "failed", stage: "aim", selectedMs: null, shownMs: null, arcs: 0 }, shown(50)]);
    expect(c).toMatchObject({ requested: 3, valid: 2, timedOut: 0, failed: 1, medianMs: 45 });
    expect(clickLine(c)).toContain("(3 requested, 2 valid, 0 timed out, 1 could not be clicked;");
  });

  it("gives no median when every click timed out (no frame drawn)", () => {
    const c = summarizeClicks(target, 4, [timeout(), timeout(), timeout(), timeout()]);
    expect(c).toMatchObject({ requested: 4, valid: 0, timedOut: 4, medianMs: null, selectedMedianMs: null });
    expect(JSON.parse(JSON.stringify(c)).medianMs).toBeNull();
    expect(clickLine(c)).toBe("click to visible (Invoice): no valid measurement; 4 requested, 0 valid, 4 timed out (waiting for: frame 4)");
  });
});

describe("--compare", () => {
  it("compares with a result without a click median: no change, and a warning", () => {
    const base = result("0.2.1", summarizeClicks(target, 3, [shown(40), shown(42), shown(44)]));
    const next = result("0.2.1", summarizeClicks(target, 3, [timeout(), timeout(), timeout()]));
    const out = compare(base, next);
    const row = out.rows.find((r: { metric: string }) => r.metric === "click.medianMs");
    expect(row).toEqual({ metric: "click.medianMs", base: 42, next: null, delta: null, percent: null, better: null, unrated: "no-value" });
    expect(compareLine(row)).toBe("click.medianMs                42 → none");
    expect(out.warnings).toContain("0.2.1: none of 3 clicks gave a valid measurement (3 timed out): no click median");
    expect(out.next.clicks).toEqual({ requested: 3, valid: 0, timedOut: 3, known: true });
  });

  it("reads a file of 0.2.0 (count, no status) and says its clicks did not tell a timeout apart", () => {
    const old = result("0.2.0", { target, count: 7, medianMs: 42.6, selectedMedianMs: 3.1, arcs: 12, samples: [{ selectedMs: 3.1, shownMs: 42.6, arcs: 12 }] });
    const now = result("0.2.1", summarizeClicks(target, 7, [shown(40), shown(41), timeout(), shown(39), shown(44), shown(42), shown(40)]));
    const out = compare(old, now);
    expect(out.base.clicks).toEqual({ requested: 7, valid: 7, timedOut: 0, known: false });
    expect(out.warnings).toContain("0.2.0: its click times are from before 0.2.1, which did not tell a click without a drawn frame from a measured one");
    expect(out.warnings).toContain("0.2.1: 1 of 7 clicks timed out; the click median counts the 6 valid ones");
    // Its click median may hold a wait that ran out: the numbers stay, the rating does not.
    const row = out.rows.find((r: { metric: string }) => r.metric === "click.medianMs");
    expect(row).toMatchObject({ base: 42.6, next: 40.5, delta: -2.1, better: null, unrated: "legacy-clicks" });
    expect(compareLine(row)).toContain("not rated (clicks before 0.2.1)");
    // The frame rates of both are rated as before.
    expect(out.rows.find((r: { metric: string }) => r.metric === "overview.avgFps")).toMatchObject({ better: null, unrated: "noise" });
  });

  const fpsRows = (out: { rows: { metric: string }[] }) => out.rows.filter((r) => /Fps$/.test(r.metric));
  const clicks = () => summarizeClicks(target, 3, [shown(40), shown(42), shown(44)]);

  it.each([
    ["the base run", true, false],
    ["the compared run", false, true],
  ])("keeps the frame rates but rates none of them when %s was hidden", (_which, baseHidden, nextHidden) => {
    const out = compare(result("0.2.0", clicks(), 60, baseHidden), result("0.2.1", clicks(), 20, nextHidden));
    expect(out.warnings).toContain("a page was hidden during a run: its frame rates do not count");
    const rows = fpsRows(out);
    expect(rows).toHaveLength(4);
    for (const r of rows) expect(r).toMatchObject({ better: null, unrated: "hidden-page" });
    expect(rows[0]).toEqual({ metric: "overview.avgFps", base: 60, next: 20, delta: -40, percent: -66.7, better: null, unrated: "hidden-page" });
    expect(compareLine(rows[0])).toBe("overview.avgFps               60 → 20        -40 (-66.7 %)  not rated (page hidden)");
    // Other metrics keep their own rules: the same click median is noise, not unrated for the hidden page.
    expect(out.rows.find((r: { metric: string }) => r.metric === "click.medianMs")).toMatchObject({ better: null, unrated: "noise" });
  });

  it("still calls a clear loss of frame rate worse when both pages stayed visible, and a small one noise", () => {
    const worse = compare(result("0.2.0", clicks(), 60), result("0.2.1", clicks(), 20));
    expect(worse.warnings).not.toContain("a page was hidden during a run: its frame rates do not count");
    for (const r of fpsRows(worse)) expect(r).toMatchObject({ better: false });
    expect((fpsRows(worse)[0] as { unrated?: string }).unrated).toBeUndefined();
    expect(compareLine(fpsRows(worse)[0])).toBe("overview.avgFps               60 → 20        -40 (-66.7 %)  worse");
    const same = compare(result("0.2.0", clicks(), 60), result("0.2.1", clicks(), 59));
    expect(fpsRows(same)[0]).toMatchObject({ better: null, unrated: "noise" });
  });

  it("refuses a file that is no result", () => {
    expect(() => compare({ schema: "other" }, result("0.2.1", null))).toThrow(/codecivitas-bench-release\/1/);
  });
});
