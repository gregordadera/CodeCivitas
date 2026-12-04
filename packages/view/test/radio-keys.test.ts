import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { radioStep, tabStopOf } from "../src/ui/radio-keys.js";

describe("arrow keys in a choice group", () => {
  it("go to the next and the previous entry, round at both ends", () => {
    expect(radioStep("ArrowRight", 0, 3)).toBe(1);
    expect(radioStep("ArrowDown", 2, 3)).toBe(0);
    expect(radioStep("ArrowLeft", 0, 3)).toBe(2);
    expect(radioStep("ArrowUp", 1, 3)).toBe(0);
  });

  it("leave other keys, and an empty group, alone", () => {
    expect(radioStep("Home", 1, 3)).toBeNull();
    expect(radioStep(" ", 1, 3)).toBeNull();
    expect(radioStep("Tab", 1, 3)).toBeNull();
    expect(radioStep("ArrowRight", 0, 0)).toBeNull();
  });

  it("start at an end when the focused entry cannot be chosen", () => {
    expect(radioStep("ArrowRight", -1, 3)).toBe(0);
    expect(radioStep("ArrowLeft", -1, 3)).toBe(2);
  });
});

describe("the Tab stop of a choice group", () => {
  const e = (checked: boolean, disabled = false) => ({ checked, disabled });

  it("is the chosen entry", () => {
    expect(tabStopOf([e(false), e(true), e(false)])).toBe(1);
  });

  it("is the first entry that can be chosen when none is chosen, or the chosen one is off", () => {
    expect(tabStopOf([e(false), e(false)])).toBe(0);
    expect(tabStopOf([e(false, true), e(false), e(false)])).toBe(1);
    expect(tabStopOf([e(true, true), e(false)])).toBe(1);
    expect(tabStopOf([e(false, true)])).toBe(-1);
    expect(tabStopOf([])).toBe(-1);
  });

  it("is kept by the window for every group of the page", () => {
    const windowTs = readFileSync(new URL("../src/app/window.ts", import.meta.url), "utf8");
    expect(windowTs).toContain("attachRadioGroups(doc);");
  });
});
