import { describe, expect, it } from "vitest";
import { NodeKind, VIEW_PANELS, PANELS } from "@codecivitas/core";
import { NodeState } from "../src/render/types.js";
import {
  countBelow,
  findByPrefix,
  namespaceSource,
  scrollToShow,
  StructureTree,
  treeKey,
  TypeAhead,
  virtualWindow,
  type TreeEntry,
  type TreeSource,
} from "../src/ui/structure-tree.js";
import { buildingDot, legendWords, lensLeavesOut, lensShows } from "../src/ui/structure-paint.js";
import { AREA_ICONS, areas, isPanel } from "../src/ui/cockpit.js";
import { KEYS } from "../src/app/window-text.js";
import { gridCity, sampleCity } from "./helpers.js";

const idOf = (city: ReturnType<typeof gridCity>["city"], i: number) => city.strings[city.idRef[i]!]!;

describe("the namespace source", () => {
  const { city, cities, districts, buildings } = gridCity();
  const src = namespaceSource(city);

  it("starts at the land and orders places before buildings, each by name", () => {
    expect(src.roots()).toEqual([idOf(city, 0)]);
    expect(src.children(idOf(city, 0))).toEqual(cities.map((c) => idOf(city, c)));
    const kids = src.children(idOf(city, districts[0]!))!;
    expect(kids.length).toBe(9);
    const labels = kids.map((k) => src.entry(k)!.label);
    expect([...labels].sort((a, b) => a.localeCompare(b, "en", { numeric: true }))).toEqual(labels);
    expect(src.entry(idOf(city, buildings[0]![0]!))).toMatchObject({ kind: "building", branch: false });
    expect(src.entry(idOf(city, cities[0]!))).toMatchObject({ kind: "city", branch: true });
  });

  it("knows parents and points every entry at its own model ID", () => {
    const b = idOf(city, buildings[2]![1]!);
    expect(src.parent(b)).toBe(idOf(city, districts[2]!));
    expect(src.parent(idOf(city, 0))).toBeNull();
    expect(src.entriesOf(b)).toEqual([b]);
    expect(src.entriesOf("nothing")).toEqual([]);
    expect(src.entry(b)!.target).toBe(b);
  });

  it("folds a namespace named like its project into the project, as the path bar does", () => {
    const big = sampleCity("S");
    const s = namespaceSource(big);
    let folded = 0;
    for (let i = 1; i < big.nodeCount; i++) {
      const p = big.parent[i]!;
      if (big.kind[i] !== NodeKind.District || big.strings[big.labelRef[i]!] !== big.strings[big.labelRef[p]!]) continue;
      folded++;
      const id = idOf(big, i);
      expect(s.entry(id)).toBeUndefined();
      expect(s.entriesOf(id)).toEqual([idOf(big, p)]);
      // Its children stand under the project.
      for (let c = i + 1; c < big.subtreeEnd[i]!; c = big.subtreeEnd[c]!) expect(s.parent(idOf(big, c))).toBe(idOf(big, p));
    }
    expect(folded).toBeGreaterThan(0);
    const t = new StructureTree();
    t.setSource(s);
    const b = [...Array(big.nodeCount).keys()].find((i) => big.kind[i] === NodeKind.Building)!;
    const at = t.reveal(idOf(big, b));
    expect(t.rows()[at]!.key).toBe(idOf(big, b));
  });

  it("puts districts before the buildings of the same parent", () => {
    const big = sampleCity("S");
    const s = namespaceSource(big);
    for (let i = 0; i < big.nodeCount; i++) {
      if (big.kind[i] === NodeKind.Building) continue;
      const kinds = (s.children(idOf(big, i)) ?? []).map((k) => s.entry(k)!.kind);
      const firstBuilding = kinds.indexOf("building");
      if (firstBuilding >= 0) expect(kinds.slice(firstBuilding).every((k) => k === "building")).toBe(true);
    }
  });
});

describe("the rows of the tree", () => {
  const { city, cities, districts, buildings } = gridCity();
  const fresh = () => {
    const t = new StructureTree();
    t.setSource(namespaceSource(city));
    return t;
  };

  it("shows the land open and its projects closed at first, with ARIA positions", () => {
    const t = fresh();
    const rows = t.rows();
    expect(rows.map((r) => r.key)).toEqual([idOf(city, 0), ...cities.map((c) => idOf(city, c))]);
    expect(rows[0]).toMatchObject({ level: 1, posinset: 1, setsize: 1, open: true });
    expect(rows[2]).toMatchObject({ level: 2, posinset: 2, setsize: 2, open: false });
  });

  it("opens down to a building and finds its row (selection in the city)", () => {
    const t = fresh();
    const b = idOf(city, buildings[3]![4]!);
    const at = t.reveal(b);
    expect(at).toBeGreaterThan(0);
    expect(t.rows()[at]!.key).toBe(b);
    expect(t.rows()[at]).toMatchObject({ level: 4, open: null });
    expect(t.isOpen(idOf(city, districts[3]!))).toBe(true);
    // The other districts stay closed.
    expect(t.isOpen(idOf(city, districts[2]!))).toBe(false);
    expect(t.reveal("no such id")).toBe(-1);
  });

  it("keeps what is open across a new analysis by ID, and computes rows only when something changes", () => {
    const t = fresh();
    t.reveal(idOf(city, buildings[0]![0]!));
    const before = t.rows();
    const v = t.version;
    expect(t.rows()).toBe(before);
    expect(t.version).toBe(v);
    // A new package of the same model (a new analysis): same IDs, new arrays.
    t.setSource(namespaceSource(gridCity().city));
    expect(t.rows().map((r) => r.key)).toEqual(before.map((r) => r.key));
  });

  it("filters by name: matches with their ancestors, all open; ends without losing what the user opened", () => {
    const t = fresh();
    t.setOpen(idOf(city, cities[1]!), true);
    const userRows = t.rows().map((r) => r.key);
    const target = city.strings[city.labelRef[buildings[1]![5]!]!]!;
    expect(t.setFilter({ text: target.toUpperCase(), keep: null })).toBe(true);
    const rows = t.rows();
    const matches = rows.filter((r) => r.match);
    expect(matches.length).toBeGreaterThan(0);
    for (const r of matches) expect(r.entry.label.toLowerCase()).toContain(target.toLowerCase());
    // Every shown row is a match or an ancestor of one.
    expect(rows.every((r) => r.match || r.open === true)).toBe(true);
    expect(t.matchCount).toBe(matches.length);
    t.setFilter({ text: "", keep: null });
    expect(t.rows().map((r) => r.key)).toEqual(userRows);
  });

  it("filters by a switch (only these types); folders without kept types go", () => {
    const t = fresh();
    const keepIds = new Set([idOf(city, buildings[0]![0]!), idOf(city, buildings[3]![8]!)]);
    t.setFilter({ text: "", keep: (e: TreeEntry) => e.kind === "building" && keepIds.has(e.key), version: 1 });
    const keys = t.rows().map((r) => r.key);
    expect(keys.filter((k) => keepIds.has(k)).length).toBe(2);
    expect(keys).toContain(idOf(city, districts[0]!));
    expect(keys).not.toContain(idOf(city, districts[1]!));
    // The same filter again changes nothing, though the window hands a new function each time; a new version computes anew.
    expect(t.setFilter({ text: "", keep: (e: TreeEntry) => e.kind === "building" && keepIds.has(e.key), version: 1 })).toBe(false);
    expect(t.setFilter({ text: "", keep: (e: TreeEntry) => e.kind === "building" && keepIds.has(e.key), version: 2 })).toBe(true);
    const keep = t.rows();
    expect(t.setFilter({ text: "", keep: null })).toBe(true);
    expect(t.rows()).not.toBe(keep);
  });

  it("opens all siblings with *", () => {
    const t = fresh();
    t.setOpen(idOf(city, cities[0]!), true);
    t.expandSiblings(idOf(city, districts[0]!));
    expect(t.isOpen(idOf(city, districts[0]!))).toBe(true);
    expect(t.isOpen(idOf(city, districts[1]!))).toBe(true);
    expect(t.isOpen(idOf(city, districts[2]!))).toBe(false);
  });

  it("asks a lazy source for children and shows the entry as loading until they come", () => {
    const loaded = new Map<string, string[]>();
    const entries: Record<string, TreeEntry> = {
      root: { key: "root", label: "Project", kind: "city", target: null, branch: true },
      f: { key: "f", label: "Billing.cs", kind: "file", target: "T:Billing", branch: true },
      m: { key: "m", label: "Pay()", kind: "member", target: null, branch: false },
    };
    const asked: string[] = [];
    const lazy: TreeSource = {
      id: "files",
      roots: () => ["root"],
      entry: (k) => entries[k],
      children: (k) => (k === "root" ? ["f"] : (loaded.get(k) ?? null)),
      load: (k) => asked.push(k),
      parent: (k) => (k === "m" ? "f" : k === "f" ? "root" : null),
      entriesOf: (t) => (t === "T:Billing" ? ["f"] : []),
      all: () => Object.keys(entries),
    };
    const t = new StructureTree();
    t.setSource(lazy);
    t.setOpen("f", true);
    expect(asked).toEqual(["f"]);
    expect(t.rows()[1]).toMatchObject({ key: "f", open: true, loading: true });
    loaded.set("f", ["m"]);
    t.invalidate();
    expect(t.rows().map((r) => r.key)).toEqual(["root", "f", "m"]);
    expect(t.rows()[2]).toMatchObject({ level: 3, loading: false, open: null });
  });

  it("counts below folders", () => {
    const src = namespaceSource(city);
    const counts = countBelow(src, [idOf(city, buildings[0]![0]!), idOf(city, buildings[0]![1]!), idOf(city, buildings[2]![0]!)]);
    expect(counts.get(idOf(city, districts[0]!))).toBe(2);
    expect(counts.get(idOf(city, cities[0]!))).toBe(2);
    expect(counts.get(idOf(city, cities[1]!))).toBe(1);
    expect(counts.get(idOf(city, 0))).toBe(3);
    expect(counts.has(idOf(city, buildings[0]![0]!))).toBe(false);
  });
});

describe("keys of the tree", () => {
  const { city, cities } = gridCity();
  const t = new StructureTree();
  t.setSource(namespaceSource(city));
  t.setOpen(idOf(city, cities[0]!), true);
  const rows = t.rows();

  it("moves with the arrows, Home, End and the page keys", () => {
    expect(treeKey({ key: "ArrowDown" }, rows, 0)).toEqual({ focus: 1 });
    expect(treeKey({ key: "ArrowUp" }, rows, 0)).toEqual({ focus: 0 });
    expect(treeKey({ key: "End" }, rows, 0)).toEqual({ focus: rows.length - 1 });
    expect(treeKey({ key: "Home" }, rows, 3)).toEqual({ focus: 0 });
    expect(treeKey({ key: "PageDown" }, rows, 0, 2)).toEqual({ focus: 2 });
    expect(treeKey({ key: "ArrowDown" }, rows, -1)).toEqual({ focus: 0 });
  });

  it("opens, enters, closes and goes to the parent with right and left", () => {
    const city0 = rows.findIndex((r) => r.key === idOf(city, cities[0]!));
    const city1 = rows.findIndex((r) => r.key === idOf(city, cities[1]!));
    expect(treeKey({ key: "ArrowRight" }, rows, city1)).toEqual({ open: rows[city1]!.key, value: true });
    expect(treeKey({ key: "ArrowRight" }, rows, city0)).toEqual({ focus: city0 + 1 });
    expect(treeKey({ key: "ArrowLeft" }, rows, city0)).toEqual({ open: rows[city0]!.key, value: false });
    expect(treeKey({ key: "ArrowLeft" }, rows, city0 + 1)).toEqual({ focus: city0 });
  });

  it("selects with Enter (flight) and Space (none), Ctrl+Space adds; * opens siblings; letters type ahead", () => {
    expect(treeKey({ key: "Enter" }, rows, 1)).toEqual({ select: rows[1]!.key, fly: true, toggle: false });
    expect(treeKey({ key: " " }, rows, 1)).toEqual({ select: rows[1]!.key, fly: false, toggle: false });
    expect(treeKey({ key: " ", ctrl: true }, rows, 1)).toEqual({ select: rows[1]!.key, fly: false, toggle: true });
    expect(treeKey({ key: "*" }, rows, 1)).toEqual({ expandSiblings: rows[1]!.key });
    expect(treeKey({ key: "w" }, rows, 1)).toEqual({ type: "w" });
    expect(treeKey({ key: "ContextMenu" }, rows, 1)).toEqual({ menu: rows[1]!.key });
    expect(treeKey({ key: "F10", shift: true }, rows, 1)).toEqual({ menu: rows[1]!.key });
  });

  it("leaves Tab, F6, Esc and shortcuts with Ctrl or Alt to the window", () => {
    for (const k of ["Tab", "F6", "Escape", "Shift"]) expect(treeKey({ key: k }, rows, 1)).toBeNull();
    expect(treeKey({ key: "k", ctrl: true }, rows, 1)).toBeNull();
    expect(treeKey({ key: "ArrowLeft", alt: true }, rows, 1)).toBeNull();
  });

  it("types ahead: a prefix, the same letter walks on, a pause starts anew", () => {
    const ta = new TypeAhead(500);
    expect(ta.feed("D", 0)).toBe("d");
    expect(ta.feed("i", 100)).toBe("di");
    expect(ta.feed("c", 1000)).toBe("c");
    expect(ta.feed("c", 1100)).toBe("c");
    const labels = rows.map((r) => r.entry.label.toLowerCase());
    const first = findByPrefix(rows, "d", 0);
    expect(labels[first]!.startsWith("d")).toBe(true);
    const next = findByPrefix(rows, "d", first);
    expect(next).not.toBe(first);
    expect(labels[next]!.startsWith("d")).toBe(true);
    expect(findByPrefix(rows, "zzz", 0)).toBe(-1);
  });
});

describe("the virtual list", () => {
  it("draws only the rows in view, with a margin", () => {
    expect(virtualWindow(0, 240, 24, 10_000, 5)).toEqual({ start: 0, end: 16 });
    const w = virtualWindow(24_000, 240, 24, 10_000, 5);
    expect(w.start).toBe(995);
    expect(w.end - w.start).toBeLessThan(30);
    expect(virtualWindow(0, 240, 24, 0)).toEqual({ start: 0, end: 0 });
    expect(virtualWindow(1e9, 240, 24, 50, 5).end).toBe(50);
  });

  it("scrolls as little as needed to show a row", () => {
    expect(scrollToShow(5, 0, 240, 24)).toBeNull();
    expect(scrollToShow(20, 0, 240, 24)).toBe(21 * 24 - 240);
    expect(scrollToShow(2, 240, 240, 24)).toBe(48);
  });

  it("builds the rows of a large city fast and only on change", () => {
    const big = sampleCity("M");
    const t = new StructureTree();
    const src = namespaceSource(big);
    t.setSource(src);
    const t0 = performance.now();
    for (let i = 0; i < big.nodeCount; i++) if (big.kind[i] !== NodeKind.Building) t.setOpen(idOf(big, i), true);
    const rows = t.rows();
    expect(rows.length).toBe([...src.all()].length);
    expect(performance.now() - t0).toBeLessThan(2000);
    expect(t.rows()).toBe(rows);
  });
});

describe("the lens in the tree", () => {
  const { city, buildings } = gridCity();
  const b = buildings[0]![0]!;

  it("gives a building the colour of the lens with the legend's word, never colour alone", () => {
    const colors = new Uint16Array(city.nodeCount);
    colors[b] = 1;
    const paint = { colors, palette: ["#000000", "#E05A47"], states: null };
    const dot = buildingDot(city, b, paint, null, legendWords([{ swatch: "box", color: "#e05a47", text: "high" }]), "Complexity");
    expect(dot).toEqual({ color: "#E05A47", faint: false, word: "high" });
    // Without a legend word the lens names it.
    expect(buildingDot(city, b, paint, null, new Map(), "Complexity")!.word).toContain("Complexity");
    // What the lens says of the building comes first; dimmed adds to it.
    expect(buildingDot(city, b, paint, "cyclomatic 24 · high", new Map(), "Complexity")!.word).toBe("cyclomatic 24 · high");
    // No dot for places.
    expect(buildingDot(city, 0, paint, null, new Map(), null)).toBeNull();
  });

  it("marks a dimmed or hidden building and says so", () => {
    const states = new Uint8Array(city.nodeCount);
    states[b] = NodeState.Dimmed;
    const dot = buildingDot(city, b, { colors: null, palette: null, states }, null, new Map(), "Relations")!;
    expect(dot.faint).toBe(true);
    expect(dot.word).toBe("dimmed by the lens");
    expect(lensLeavesOut(city, states)).toBe(true);
    expect(lensLeavesOut(city, new Uint8Array(city.nodeCount))).toBe(false);
    expect(lensShows(states, b)).toBe(false);
    expect(lensShows(null, b)).toBe(true);
  });

  it("names the project in the overview", () => {
    expect(buildingDot(city, b, { colors: null, palette: null, states: null }, null, new Map(), null)!.word).toContain("City0");
  });
});

describe("the area Structure", () => {
  it("is an area of the window with a key, an icon and a line in the key help, but not in the agent's panels", () => {
    const a = areas(null).find((x) => x.id === "structure");
    expect(a).toMatchObject({ name: "Structure", key: "O" });
    expect(VIEW_PANELS).toContain("structure");
    expect(PANELS as readonly string[]).not.toContain("structure");
    expect(isPanel("structure")).toBe(true);
    expect(AREA_ICONS.structure.length).toBeGreaterThan(0);
    expect(KEYS().some(([k]) => k === "O")).toBe(true);
  });
});
