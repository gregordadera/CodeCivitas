import { describe, expect, it } from "vitest";
import { formatNumber } from "../src/ui/number.js";

describe("numbers in the window", () => {
  it("say what toLocaleString in en-US says, with one formatter for all", () => {
    for (const n of [0, 7, -12, 999, 1000, -1000, 12345, 1234567.891, 0.5, -0.25, 100000, 2 ** 40]) expect(formatNumber(n), String(n)).toBe(n.toLocaleString("en-US"));
  });
});
