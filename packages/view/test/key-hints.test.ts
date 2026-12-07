/**
 * Key hints at the buttons (M, 1 to 5, Ctrl K) only where a key can be pressed:
 * a phone or a tablet leaves them out, a laptop with a touch screen and a mouse keeps
 * them, the list of keys in Help stays, numbers in the same frame stay.
 */
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { readWindowSource } from "./window-source.js";

const html = readFileSync(new URL("../window/index.html", import.meta.url), "utf8");
const css = /<style>([\s\S]*?)<\/style>/.exec(html)?.[1] ?? "";
const windowSource = readWindowSource();

/** The media queries of the page whose block hides key hints, with that block. */
function hintBlocks(): { query: string; body: string }[] {
  const out: { query: string; body: string }[] = [];
  for (const m of css.matchAll(/@media ([^{]+)\{((?:[^{}]*\{[^{}]*\})*)\s*\}/g)) {
    if (/kbd/.test(m[2]!)) out.push({ query: m[1]!.trim(), body: m[2]! });
  }
  return out;
}

/** The pointers of a device: what `any-pointer` matches. */
type Device = { coarse: boolean; fine: boolean };

/** Evaluates the query on a device: terms joined by "and", each `(any-pointer: x)` or `(not (any-pointer: x))`. */
function matches(query: string, device: Device): boolean {
  return query.split(/\s+and\s+/).every((term) => {
    const m = /^\((not \()?any-pointer: (coarse|fine)\)?\)$/.exec(term.trim());
    if (!m) throw new Error(`unknown term ${term}`);
    const has = m[2] === "coarse" ? device.coarse : device.fine;
    return m[1] ? !has : has;
  });
}

describe("key hints on touch devices", () => {
  const blocks = hintBlocks();

  it("are hidden by exactly one media query, which hides the hints in buttons and the keys line of the guide", () => {
    expect(blocks).toHaveLength(1);
    const { body } = blocks[0]!;
    expect(body).toMatch(/button kbd:not\(\.count\)/);
    expect(body).toMatch(/#guide \.g-keys/);
    expect(body).toMatch(/display: none/);
  });

  it("hide them on a phone or a tablet and keep them on a laptop with a touch screen and a mouse", () => {
    const { query } = blocks[0]!;
    expect(matches(query, { coarse: true, fine: false })).toBe(true); // phone, tablet
    expect(matches(query, { coarse: true, fine: true })).toBe(false); // laptop with touch screen and touchpad
    expect(matches(query, { coarse: false, fine: true })).toBe(false); // desktop with a mouse
    expect(matches(query, { coarse: false, fine: false })).toBe(false); // no pointer at all: keys are all there is
  });

  it("keep the list of keys in Help: its keys stand in a table, not in a button", () => {
    expect(windowSource).toMatch(/h\(doc, "td", \{\}, h\(doc, "kbd", \{ text: keys \}\)\)/);
  });

  it("keep the numbers that share the frame of a key", () => {
    // A row of the list with a count: the number is no key and is marked so.
    expect(windowSource).toContain('{ count: formatNumber(r.count) }');
    expect(windowSource).toContain('h(doc, "kbd", { cls: "count", text: options.count })');
    expect(windowSource).toContain('h(doc, "kbd", { cls: "count", text: formatNumber(r.count) })');
    expect(windowSource).not.toMatch(/key: formatNumber/);
  });
});
