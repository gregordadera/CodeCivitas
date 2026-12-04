/**
 * Lists with one Tab stop: the keys of a list, the stop after a drawing and when the focus goes back into it.
 */
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { restoresFocus, rovingKey, rovingStop, rowsPerPage } from "../src/ui/roving.js";

describe("the keys of a list", () => {
  it("move by a row, to the ends and by a page, and stop at the edges", () => {
    expect(rovingKey({ key: "ArrowDown" }, 3, 10)).toEqual({ focus: 4 });
    expect(rovingKey({ key: "ArrowUp" }, 3, 10)).toEqual({ focus: 2 });
    expect(rovingKey({ key: "ArrowDown" }, 9, 10)).toEqual({ focus: 9 });
    expect(rovingKey({ key: "ArrowUp" }, 0, 10)).toEqual({ focus: 0 });
    expect(rovingKey({ key: "Home" }, 7, 10)).toEqual({ focus: 0 });
    expect(rovingKey({ key: "End" }, 2, 10)).toEqual({ focus: 9 });
    expect(rovingKey({ key: "PageDown" }, 2, 10, 4)).toEqual({ focus: 6 });
    expect(rovingKey({ key: "PageDown" }, 8, 10, 4)).toEqual({ focus: 9 });
    expect(rovingKey({ key: "PageUp" }, 2, 10, 4)).toEqual({ focus: 0 });
  });

  it("ends at the last row drawn: a list of 500 rows and \"N more\" goes no further than row 500", () => {
    expect(rovingKey({ key: "End" }, 0, 500)).toEqual({ focus: 499 });
    expect(rovingKey({ key: "ArrowDown" }, 499, 500)).toEqual({ focus: 499 });
  });

  it("acts with Enter and Space as a click on the row", () => {
    expect(rovingKey({ key: "Enter" }, 4, 10)).toEqual({ activate: 4 });
    expect(rovingKey({ key: " " }, 4, 10)).toEqual({ activate: 4 });
    expect(rovingKey({ key: "Spacebar" }, 0, 1)).toEqual({ activate: 0 });
  });

  it("starts at the first row when no row has the focus, and acts on none", () => {
    expect(rovingKey({ key: "ArrowDown" }, -1, 10)).toEqual({ focus: 0 });
    expect(rovingKey({ key: "ArrowUp" }, -1, 10)).toEqual({ focus: 0 });
    expect(rovingKey({ key: "Enter" }, -1, 10)).toBeNull();
  });

  it("leaves every other key to the window: Tab, Esc, letters, Backspace, the side arrows and keys with a modifier", () => {
    for (const key of ["Tab", "Escape", "c", "1", "Backspace", "ArrowLeft", "ArrowRight", "F6", "Delete"]) expect(rovingKey({ key }, 2, 10)).toBeNull();
    expect(rovingKey({ key: "Home", ctrl: true }, 2, 10)).toBeNull();
    expect(rovingKey({ key: "ArrowDown", alt: true }, 2, 10)).toBeNull();
    expect(rovingKey({ key: "ArrowDown", meta: true }, 2, 10)).toBeNull();
    expect(rovingKey({ key: "ArrowDown", shift: true }, 2, 10)).toBeNull();
    expect(rovingKey({ key: "Enter", ctrl: true }, 2, 10)).toBeNull();
  });

  it("does nothing in an empty list", () => {
    expect(rovingKey({ key: "ArrowDown" }, -1, 0)).toBeNull();
    expect(rovingKey({ key: "End" }, -1, 0)).toBeNull();
  });

  it("moves at least one row with a page key", () => {
    expect(rovingKey({ key: "PageDown" }, 0, 10, 0)).toEqual({ focus: 1 });
    expect(rowsPerPage(400, 20)).toBe(19);
    expect(rowsPerPage(15, 20)).toBe(1);
    expect(rowsPerPage(0, 20)).toBe(10);
    expect(rowsPerPage(400, 0)).toBe(10);
  });
});

describe("the stop of a list drawn anew", () => {
  const keys = ["a", "b", "c", "d"];

  it("is the remembered row where it still is, wherever it went (another sorting)", () => {
    expect(rovingStop(keys, { key: "c", index: 0 })).toBe(2);
    expect(rovingStop(["d", "c", "b", "a"], { key: "c", index: 2 })).toBe(1);
  });

  it("is the row at the remembered place when that row went (the last one in a shorter list)", () => {
    expect(rovingStop(keys, { key: "x", index: 1 })).toBe(1);
    expect(rovingStop(["a", "b"], { key: "x", index: 3 })).toBe(1);
  });

  it("is the current row (the member being read) before a row at the old place, and the remembered row before both", () => {
    expect(rovingStop(keys, { key: null, index: -1 }, 3)).toBe(3);
    expect(rovingStop(keys, { key: "x", index: 1 }, 3)).toBe(3);
    expect(rovingStop(keys, { key: "a", index: 0 }, 3)).toBe(0);
  });

  it("is the first row of a list that never had the focus, none of an empty one", () => {
    expect(rovingStop(keys, { key: null, index: -1 })).toBe(0);
    expect(rovingStop([], { key: "a", index: 0 })).toBe(-1);
  });
});

describe("the focus after a drawing", () => {
  const base = { inside: true, lost: true, found: true, byKeys: false };

  it("goes back to the same row, also after a click", () => {
    expect(restoresFocus(base)).toBe(true);
  });

  it("goes to the row at its place only for who works with the keys", () => {
    expect(restoresFocus({ ...base, found: false, byKeys: true })).toBe(true);
    expect(restoresFocus({ ...base, found: false, byKeys: false })).toBe(false);
  });

  it("stays where it is when it was not on a row, or is still on something", () => {
    expect(restoresFocus({ ...base, inside: false })).toBe(false);
    expect(restoresFocus({ ...base, lost: false })).toBe(false);
  });
});

describe("the list on the page", () => {
  const source = readFileSync(new URL("../src/ui/roving-list.ts", import.meta.url), "utf8");

  it("stops the keys it takes, so Home does not frame the city as well, and leaves a button's Enter to the button", () => {
    expect(source).toMatch(/if \(acts\(row\)\) return;\s+e\.preventDefault\(\);\s+e\.stopPropagation\(\);\s+row\.click\(\);/);
    expect(source).toMatch(/e\.preventDefault\(\);\s+e\.stopPropagation\(\);\s+const to = rows\[cmd\.focus\];/);
  });

  it("marks its container, so the window can tell that the focus is in a list", () => {
    expect(source).toContain('export const ROVING_ATTR = "data-roving-list";');
    expect(source).toContain("container.setAttribute(ROVING_ATTR, \"\");");
  });

  it("sets the stop again after every drawing", () => {
    expect(source).toMatch(/new Observer\(\(\) => this\.refresh\(\)\)\.observe\(container, \{ childList: true, subtree: true \}\)/);
  });
});
