// The changed lines in the code panel (idea 3), without DOM: rows and their signs, the line above the text, the steps
// from change to change and when the text moves to the first one.
import { afterEach, describe, expect, it } from "vitest";
import type { SourceChanges } from "@codecivitas/core";
import { setLocale } from "../src/i18n/i18n.js";
import { changeNote, changeRows, rowMarkText, rowToShow, stepPlace } from "../src/ui/code-changes.js";

const changes = (more: Partial<SourceChanges> = {}): SourceChanges => ({ base: { kind: "uncommitted", commit: "abc1234567" }, state: "changed", added: [], changed: [], removed: [], ...more });

afterEach(() => setLocale("en"));

describe("changed lines onto the rows shown", () => {
  it("marks the rows of a text that starts in the middle of the file", () => {
    // Rows 0..9 are lines 11..20 of a file of 40 lines.
    const r = changeRows(changes({ added: [[18, 19]], changed: [[9, 12]], removed: [[15, 3], [21, 1], [41, 2]] }), 11, 10, 40);
    expect([...r.rows].sort((a, b) => a[0] - b[0])).toEqual([
      [0, { kind: "changed" }],
      [1, { kind: "changed" }],
      [4, { removedAbove: 3 }],
      [7, { kind: "added" }],
      [8, { kind: "added" }],
    ]);
    expect(r).toMatchObject({ places: [0, 4, 7], outside: 2, added: 2, changed: 2, removed: 3 });
  });

  it("puts lines removed after the last line of the file below the last row, and only there", () => {
    expect(changeRows(changes({ removed: [[11, 4]] }), 1, 10, 10).rows.get(9)).toEqual({ removedBelow: 4 });
    // The text shown ends before the file: the removal lies outside it.
    expect(changeRows(changes({ removed: [[11, 4]] }), 1, 10, 30)).toMatchObject({ outside: 1, removed: 0 });
  });

  it("counts the lines of an emptied file, which shows no row", () => {
    const c = changes({ removed: [[1, 3]] });
    const r = changeRows(c, 1, 0, 1);
    expect(r).toMatchObject({ removed: 3, outside: 0, places: [] });
    expect(changeNote(c, r)!.text).toContain("− 3 removed");
  });

  it("says each mark with a sign and in words, never by colour alone", () => {
    expect(rowMarkText({ kind: "added" })).toEqual({ sign: "+", words: "added line" });
    expect(rowMarkText({ kind: "changed" })).toEqual({ sign: "~", words: "changed line" });
    expect(rowMarkText({ removedAbove: 3 })).toEqual({ sign: "−3", words: "3 lines removed above" });
    expect(rowMarkText({ kind: "changed", removedBelow: 1 })).toEqual({ sign: "~ −1", words: "changed line, 1 line removed below" });
    setLocale("de");
    expect(rowMarkText({ removedAbove: 1 }).words).toBe("darüber 1 Zeile gelöscht");
  });

  it("says what is compared and what the marks do not show", () => {
    const c = changes({ added: [[2, 2]], changed: [[3, 4]], removed: [[6, 1], [90, 2]], stale: true, renamedFrom: "src/Old.cs" });
    const note = changeNote(c, changeRows(c, 1, 10, 100))!;
    expect(note.text).toBe("Changes since the last commit (abc1234567): ~ 2 changed · + 1 added · − 1 removed");
    expect(note.notes).toHaveLength(3);
    expect(note.notes[0]).toBe("1 more changed place outside the lines shown.");
    expect(note.notes[1]).toContain("src/Old.cs");
    expect(note.notes[2]).toContain("Saved after the analysis");
    setLocale("de");
    const branch = changes({ base: { kind: "branch", ref: "origin/main", commit: "abc" }, state: "unchanged" });
    expect(changeNote(branch, changeRows(branch, 1, 10, 10))!.text).toBe("Keine geänderten Zeilen in dieser Datei seit dem Abzweig von origin/main (abc).");
  });

  it("stays silent about an unchanged or unfollowed file, unless there is something to say", () => {
    const rows = changeRows(changes(), 1, 10, 10);
    expect(changeNote(changes({ state: "unchanged" }), rows)).toBeNull();
    expect(changeNote(changes({ state: "untracked" }), rows)).toBeNull();
    expect(changeNote(changes({ state: "unchanged", otherFiles: [1] }), rows)).not.toBeNull();
    for (const state of ["new", "binary", "too-large", "unmatched", "unavailable"] as const) expect(changeNote(changes({ state }), rows)?.text).toBeTruthy();
    // Changed only outside the lines shown: said, without a second note of the same.
    const far = changes({ changed: [[200, 200]] });
    const note = changeNote(far, changeRows(far, 1, 10, 300))!;
    expect(note).toEqual({ text: "This file changed since the last commit (abc1234567), but not in the lines shown.", notes: [] });
  });

  it("steps from change to change, around at the ends", () => {
    expect(stepPlace([3, 10, 40], 0, 1)).toBe(3);
    expect(stepPlace([3, 10, 40], 10, 1)).toBe(40);
    expect(stepPlace([3, 10, 40], 40, 1)).toBe(3);
    expect(stepPlace([3, 10, 40], 10, -1)).toBe(3);
    expect(stepPlace([3, 10, 40], 3, -1)).toBe(40);
    expect(stepPlace([], 3, 1)).toBe(-1);
  });

  it("moves to the first change of the highlighted member only when none of them is in view", () => {
    const c = changes({ changed: [[5, 5], [80, 80]], added: [[90, 90]] });
    const rows = changeRows(c, 1, 120, 120);
    const view = { first: 50, last: 70 };
    // A change of the member (rows 75 to 100) below the view: there.
    expect(rowToShow(rows, { from: 75, to: 100 }, view, false)).toBe(79);
    // One of them in view, or none in the member: the text stays.
    expect(rowToShow(rows, { from: 75, to: 100 }, { first: 70, last: 90 }, false)).toBe(-1);
    expect(rowToShow(rows, { from: 20, to: 30 }, view, true)).toBe(-1);
    // A type opened as a whole: only where asked (a review).
    expect(rowToShow(rows, null, view, false)).toBe(-1);
    expect(rowToShow(rows, null, view, true)).toBe(4);
  });
});
