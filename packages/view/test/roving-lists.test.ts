/**
 * The lists that are one Tab stop now: the panel List (every lens list: Complexity, Hotspots, Unused, Changes,
 * Proposals, relations, ...), the floors of a building in its card and the members in the rail of the code. The keys
 * need a browser; as `final-polish.test.ts` does, these checks read the sources for what makes it work, and call the
 * row identity of the list for real.
 */
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { listRowKey, type ListColumn, type ListRow } from "../src/ui/panels.js";
import { readWindowSource } from "./window-source.js";

const read = (path: string): string => readFileSync(new URL(path, import.meta.url), "utf8").replace(/\r\n/g, "\n");
const windowSource = readWindowSource();
const codePanel = read("../src/ui/code-panel.ts");
const page = read("../window/index.html");

describe("a row of the list is the same row after a new drawing", () => {
  const columns: ListColumn[] = [
    { key: "name", label: "Name" },
    { key: "kind", label: "Kind" },
    { key: "count", label: "Count", numeric: true },
  ];
  const row = (cells: ListRow["cells"], more: Partial<ListRow> = {}): ListRow => ({ index: 7, cells, ...more });

  it("whatever its numbers say now (a new analysis changes them)", () => {
    expect(listRowKey(row({ name: "Shop", kind: "calls", count: 3 }), columns)).toBe(listRowKey(row({ name: "Shop", kind: "calls", count: 12 }), columns));
  });

  it("and differs from another relation to the same type, another member or another cycle", () => {
    const calls = listRowKey(row({ name: "Shop", kind: "calls", count: 3 }), columns);
    expect(listRowKey(row({ name: "Shop", kind: "inherits", count: 3 }), columns)).not.toBe(calls);
    expect(listRowKey(row({ name: "Shop", kind: "calls", count: 3 }, { open: "m1" }), columns)).not.toBe(calls);
    expect(listRowKey(row({ name: "Shop", kind: "calls", count: 3 }, { index: 8 }), columns)).not.toBe(calls);
    expect(listRowKey(row({ name: "Cycle", kind: "", count: 3 }, { index: null, members: [1, 2] }), columns)).not.toBe(listRowKey(row({ name: "Cycle", kind: "", count: 3 }, { index: null, members: [1, 3] }), columns));
  });
});

describe("the panel List", () => {
  it("is one Tab stop: its rows start outside the Tab order and carry their identity", () => {
    expect(windowSource).toContain('new RovingList(listBody, { rows: ".list-table tbody tr" });');
    expect(windowSource).toContain('h(doc, "tr", { attrs: { tabindex: "-1", [ROW_KEY]: listRowKey(row, model.columns) } })');
    expect(windowSource).toContain('h(doc, "tr", { attrs: { tabindex: "-1", [ROW_KEY]: `${n}:${listRowKey(row, section.columns)}` } })');
    expect(windowSource).not.toContain('h(doc, "tr", { attrs: { tabindex: "0" } })');
  });

  it("leaves Enter to the list, which clicks the row: a second handler would act twice", () => {
    expect(windowSource).not.toMatch(/tr\.onkeydown = \(e\) => \{\s+if \(e\.key === "Enter"\) act\(\);/);
  });
});

describe("the floors in the card", () => {
  it("are one Tab stop, the member being read first, a disabled one never", () => {
    expect(windowSource).toContain('new RovingList(card, { rows: ".members button:not(:disabled)", current: ".current" });');
    expect(windowSource).toContain('attrs: { role: "listitem", [ROW_KEY]: m.id }');
  });
});

describe("the rail of the code", () => {
  it("is one Tab stop that follows the member being read, unless the user is in it", () => {
    expect(codePanel).toContain('this.railKeys = new RovingList(this.rail, { rows: "button", current: ".current" });');
    expect(codePanel).toContain("attrs: { [ROW_KEY]: f.id }");
    expect(codePanel).toMatch(/this\.railKeys\.follow\(this\.readingFloor\?\.id \?\? null\);/);
  });

  it("names the member being read for a screen reader too", () => {
    expect(codePanel).toContain('b.setAttribute("aria-current", "true");');
  });
});

describe("the page", () => {
  it("draws the focus ring of a row inside the row, where a scrolling box would cut it", () => {
    expect(page).toMatch(/\[data-roving-list\] \[data-row-key\]:focus-visible \{\s+outline-offset: -2px;\s+\}/);
  });
});
