import { describe, expect, it } from "vitest";
import { changesLine, localTime } from "../src/ui/changes-line.js";

describe("the line about changes since the last analysis", () => {
  it("counts the changed types and puts the list behind it", () => {
    const line = changesLine({ since: "2026-11-26T09:05:00Z", types: 3, lines: ["3 types changed (1 renamed).", "Renamed or moved (1):", "Invoice → Shop.Billing.Bill"] })!;
    expect(line.text).toBe("3 changes since the last analysis");
    expect(line.title).toBe(`Types changed, removed or new since the analysis of ${localTime("2026-11-26T09:05:00Z")}. Click for the list.`);
    expect(line.lines).toEqual([`Since the analysis of ${localTime("2026-11-26T09:05:00Z")}:`, "3 types changed (1 renamed).", "Renamed or moved (1):", "Invoice → Shop.Billing.Bill"]);
    expect(changesLine({ since: "x", types: 1, lines: [] })!.text).toBe("1 change since the last analysis");
    expect(changesLine({ since: "x", types: 12_000, lines: [] })!.text).toBe("12,000 changes since the last analysis");
  });

  it("names the relation-only changes of the lens apart, once they came, without changing the first number", () => {
    const info = { since: "2026-11-26T09:05:00Z", types: 7, lines: [] };
    const lens = { since: info.since, counts: { relations: 15 } };
    expect(changesLine(info)!.text).toBe("7 changes since the last analysis");
    const line = changesLine(info, lens)!;
    expect(line.text).toBe("7 changes since the last analysis, plus 15 with relations only");
    expect(line.text.startsWith(changesLine(info)!.text)).toBe(true);
    expect(line.title).toContain("15 more types changed only in their relations to other types (lens Changes, key 9).");
    expect(changesLine(info, { since: info.since, counts: { relations: 1 } })!.text).toBe("7 changes since the last analysis, plus 1 with relations only");
    // Only relations changed: the line still says so.
    expect(changesLine({ ...info, types: 0 }, lens)!.text).toBe("15 with relations only since the last analysis");
    // The lens of another analysis (still the old one, or none) is not counted.
    expect(changesLine(info, { since: "2026-11-20T09:05:00Z", counts: { relations: 15 } })!.text).toBe("7 changes since the last analysis");
    expect(changesLine(info, null)!.text).toBe("7 changes since the last analysis");
    expect(changesLine(info, { since: info.since, counts: { relations: 0 } })!.text).toBe("7 changes since the last analysis");
  });

  it("has a short form for a line whose room the legend needs", () => {
    const info = { since: "2026-11-26T09:05:00Z", types: 208, lines: [] };
    expect(changesLine(info)!.short).toBe("208 changes");
    expect(changesLine({ ...info, types: 1 })!.short).toBe("1 change");
    expect(changesLine(info, { since: info.since, counts: { relations: 154 } })!.short).toBe("208 changes + 154 relations only");
    expect(changesLine({ ...info, types: 0 }, { since: info.since, counts: { relations: 154 } })!.short).toBe("154 with relations only");
    for (const types of [1, 208, 12_000]) expect(changesLine({ ...info, types }, { since: info.since, counts: { relations: 154 } })!.short.length).toBeLessThan(40);
  });

  it("says nothing when nothing changed or the server does not say", () => {
    expect(changesLine({ since: "2026-11-26T09:05:00Z", types: 0, lines: ["No type changed (6 types)."] })).toBeNull();
    expect(changesLine(undefined)).toBeNull();
    expect(localTime("not a time")).toBe("not a time");
    expect(localTime("2026-11-26T09:05:00Z")).toMatch(/^2026-11-26 \d\d:05$/);
  });
});
