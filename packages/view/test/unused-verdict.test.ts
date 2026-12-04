import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { buildCity, NodeKind, type CityPackage, type Model, type TypeDetails } from "@codecivitas/core";
import { layoutFloors, paintFloors, slabVerdict, floorTitle, FLOOR_COLORS } from "../src/app/floors.js";
import {
  DEFAULT_UNUSED_FILTER,
  paintUnused,
  unusedCard,
  unusedChips,
  unusedLegend,
  unusedLimits,
  unusedNotes,
  unusedRows,
  unusedStage,
  unusedSwitches,
  type UnusedFilter,
} from "../src/app/unused.js";
import {
  aliveInfo,
  floorVerdicts,
  shownCandidates,
  UNUSED_LABELS,
  VERDICT_COLORS,
  verdictLabels,
  verdictSwitches,
} from "../src/app/unused-verdict.js";
import { NodeState } from "../src/render/types.js";
import { floorLegend } from "../src/ui/panels.js";
import type { Floor } from "../src/ui/code.js";

// A real export with an analysis of use: one case each (core/test/fixtures/notes).
const read = (name: string) => JSON.parse(readFileSync(new URL(`../../core/test/fixtures/notes/${name}.model.json`, import.meta.url), "utf8")) as Model;
const model = read("notes-usage-members");
const city: CityPackage = buildCity(model).city;
const node = (name: string) => {
  for (let i = 0; i < city.nodeCount; i++) if (city.kind[i] === NodeKind.Building && city.strings[city.labelRef[i]!] === name) return i;
  throw new Error(name);
};
const idOf = (name: string) => city.strings[city.idRef[node(name)]!]!;
const all = DEFAULT_UNUSED_FILTER;
const with_ = (patch: Partial<UnusedFilter>): UnusedFilter => ({ ...all, ...patch });

describe("lens Unused with the verdict of an analysis (stage 2)", () => {
  it("is the stage a package with a verdict shows; without one stage 1 stays as it was", () => {
    expect(unusedStage(city)).toBe(2);
    const plain = buildCity(read("plain")).city;
    expect(unusedStage(plain)).toBe(1);
    expect(unusedLegend(plain).map((i) => i.text)).toContain("no other type refers to it");
    expect(unusedLegend(plain).some((i) => /likely|possibl/.test(i.text))).toBe(false);
    expect(unusedRows(plain)!.columns.map((c) => c.key)).toEqual(["name", "where", "access", "lines"]);
    expect(unusedSwitches(plain).map((s) => s.label)).toEqual(["Public types"]);
    expect(unusedNotes(plain).join(" ")).toMatch(/Without an analysis of use, the lens shows a fact/);
    expect(unusedStage(null)).toBe(0);
  });

  it("paints likely in the signal colour, possible lighter and hatched, tests and kept in their own, and dims the rest", () => {
    const p = paintUnused(city);
    expect(p.daylight).toBe("dusk");
    const colour = (name: string) => p.palette![p.colors![node(name)]!];
    const state = (name: string) => p.states![node(name)];
    expect(colour("Forgotten")).toBe(VERDICT_COLORS.likely);
    expect(state("Forgotten")).toBe(NodeState.Highlighted);
    expect(colour("OnlyTests")).toBe(VERDICT_COLORS.testsOnly);
    expect(state("OnlyTests")).toBe(NodeState.Highlighted);
    // Kept on purpose: calm colour, no glow. Also what only kept code reaches.
    expect(colour("PluginLoader")).toBe(VERDICT_COLORS.kept);
    expect(state("PluginLoader")).toBe(0);
    expect(colour("PluginHelper")).toBe(VERDICT_COLORS.kept);
    // Used, roots and what was not judged are dimmed.
    for (const name of ["Program", "OnlyTestsCheck", "PriceTable", "Reflected"]) expect(state(name)).toBe(NodeState.Dimmed);
    // A used type with unused members glows in its own colour, unless only types are asked for.
    expect(colour("OrderService")).toBe(VERDICT_COLORS.withMembers);
    expect(state("OrderService")).toBe(NodeState.Highlighted);
    expect(paintUnused(city, with_({ level: "types" })).states![node("OrderService")]).toBe(NodeState.Dimmed);
    // The palette rises with strength: the mini map lights a district in the colour of its strongest building.
    expect(p.strongest).toBe(true);
    const at = (c: string) => p.palette!.lastIndexOf(c);
    expect(at(VERDICT_COLORS.kept)).toBeLessThan(at(VERDICT_COLORS.withMembers));
    expect(at(VERDICT_COLORS.withMembers)).toBeLessThan(at(VERDICT_COLORS.possible));
    expect(at(VERDICT_COLORS.possible)).toBeLessThan(at(VERDICT_COLORS.likely));
    expect(p.states![0]).toBe(0);

    // A possible candidate: lighter, and hatched.
    const m = read("notes-usage-members");
    m.types.find((t) => t.name === "Forgotten")!.usage = { state: "unused", confidence: "possible", reasons: ["noReferences"], depth: 0, doubts: ["registeredByScan"] };
    const c2 = buildCity(m).city;
    const p2 = paintUnused(c2);
    const n2 = node("Forgotten");
    expect(p2.palette![p2.colors![n2]!]).toBe(VERDICT_COLORS.possible);
    expect(p2.states![n2]).toBe(NodeState.Highlighted | NodeState.Hatched);
    expect(paintUnused(c2, with_({ likelyOnly: true })).states![n2]).toBe(NodeState.Dimmed);
  });

  it("narrows by the filters of the list", () => {
    const state = (f: UnusedFilter, name: string) => paintUnused(city, f).states![node(name)];
    expect(state(with_({ hideTests: true }), "OnlyTests")).toBe(NodeState.Dimmed);
    expect(state(with_({ showKept: false }), "PluginLoader")).toBe(NodeState.Dimmed);
    // Members only: the candidates among the types are dimmed, the building that holds unused members is shown.
    const members = paintUnused(city, with_({ level: "members" }));
    expect(members.states![node("Forgotten")]).toBe(NodeState.Dimmed);
    expect(members.states![node("OrderService")]).toBe(NodeState.Highlighted);
    expect(members.palette![members.colors![node("OrderService")]!]).toBe(VERDICT_COLORS.withMembers);
    // With "likely only" the possible member alone would not light the building, the likely one does.
    expect(paintUnused(city, with_({ level: "members", likelyOnly: true })).states![node("OrderService")]).toBe(NodeState.Highlighted);

    const names = (f: UnusedFilter) => shownCandidates(city, f).map((c) => c.name);
    expect(names(with_({ level: "types" })).some((n) => n.includes("."))).toBe(false);
    expect(names(with_({ level: "members" })).sort()).toEqual(["OrderService.Rounded", "OrderService.Unused"]);
    expect(names(with_({ likelyOnly: true }))).not.toContain("OrderService.Rounded");
    expect(names(with_({ hideTests: true }))).not.toContain("OnlyTests");
    expect(names(with_({ showKept: false }))).not.toContain("PluginLoader");
  });

  it("says in the legend what the colours mean, why the rest is dimmed, and where the verdict comes from", () => {
    const items = unusedLegend(city);
    const texts = items.map((i) => i.text);
    expect(items.find((i) => i.color === VERDICT_COLORS.likely)!.text).toMatch(/^likely unused/);
    expect(items.find((i) => i.color === VERDICT_COLORS.possible)!.swatch).toBe("hatch");
    expect(items.find((i) => i.color === VERDICT_COLORS.testsOnly)!.text).toBe("used by tests only");
    expect(items.find((i) => i.color === VERDICT_COLORS.kept)!.text).toBe("kept on purpose");
    expect(texts).toContain("dimmed: used, or not judged (tests, generated code)");
    // The source follows the colours, before what the line at the bottom may cut off.
    expect(items.find((i) => i.color === VERDICT_COLORS.withMembers)!.text).toBe("1 used type with unused members");
    expect(texts[texts.indexOf("1 used type with unused members") + 1]).toBe("candidates, not proof · analysis by aicb 0.5.530.157, 2026-11-26");
    // With types only the buildings with unused members stay dimmed, and the legend says so.
    expect(unusedLegend(city, with_({ level: "types" })).map((i) => i.text)).toContain("1 used type with unused members: dimmed, the card names them");
    expect(texts.some((t) => /dead/.test(t))).toBe(false);
    // What a filter hides has no entry.
    const narrow = unusedLegend(city, with_({ likelyOnly: true, hideTests: true, showKept: false }));
    expect(narrow.some((i) => i.color === VERDICT_COLORS.possible || i.color === VERDICT_COLORS.testsOnly || i.color === VERDICT_COLORS.kept)).toBe(false);
    expect(unusedLegend(city, with_({ level: "members" }))[0]).toMatchObject({ color: VERDICT_COLORS.withMembers });
  });

  it("lists the candidates with level, confidence, reason, doubts, lines and note", () => {
    const list = unusedRows(city)!;
    expect(list.columns.map((c) => c.label)).toEqual(["Name", "Where", "Level", "Confidence", "Why", "Doubts", "Lines", "Note"]);
    expect(list.title).toMatch(/^7 candidates · about \d+ lines · 3 kept$/);
    const row = (name: string) => list.rows.find((r) => r.cells.name === name)!;
    expect(row("Forgotten").cells).toMatchObject({ level: "type", confidence: "likely", why: "no references", doubts: "", note: "" });
    expect(row("IslandA").cells.why).toBe("only unused code refers to it · island of 2");
    expect(row("OnlyTests").cells.why).toBe("only tests refer to it");
    expect(row("PluginLoader").cells).toMatchObject({ confidence: "kept", doubts: "name in text", note: "Loaded by name from plugins.json." });
    expect(row("OrderService.Rounded").cells).toMatchObject({ level: "member", confidence: "possible", doubts: "public in a library" });
    // A member row selects its building and opens the member; a type row only selects.
    expect(row("OrderService.Rounded").index).toBe(node("OrderService"));
    expect(row("OrderService.Rounded").open).toBe(model.members!.find((m) => m.name === "Rounded")!.id);
    expect(row("Forgotten").open).toBeUndefined();
    // Confidence first: likely, possible, kept.
    const order = list.rows.map((r) => r.cells.confidence as string);
    expect(order).toEqual([...order].sort((a, b) => ["likely", "possible", "kept"].indexOf(a) - ["likely", "possible", "kept"].indexOf(b)));
    // The total counts what the filter shows.
    expect(unusedRows(city, with_({ level: "members", showKept: false }))!.title).toMatch(/^2 candidates · about \d+ lines$/);
  });

  it("writes the verdict on the card, with one sentence per reason and doubt", () => {
    expect(unusedCard(city, node("Forgotten"))).toEqual(["Likely unused: nothing speaks against it.", "Nothing in the solution refers to it."]);
    expect(unusedCard(city, node("IslandA"))).toEqual([
      "Likely unused: nothing speaks against it.",
      "Only unused code refers to it.",
      "It is on an island of 2 unused types that refer only to each other: with IslandB.",
    ]);
    expect(unusedCard(city, node("OnlyTests"))).toEqual(["Used by tests only."]);
    expect(unusedCard(city, node("PluginLoader"))).toEqual([
      "Kept on purpose: Loaded by name from plugins.json.",
      "Without that, the analysis calls it possibly unused.",
      "Nothing in the solution refers to it.",
      "It is on an island of 2 unused types that refer only to each other: with PluginHelper.",
      "Doubt: Its name appears as text (in a string, or in a file that is not C#): it may be loaded by name.",
    ]);
    expect(unusedCard(city, node("PluginHelper"))![0]).toBe("Kept: needed by PluginLoader, which is kept on purpose.");
    expect(unusedCard(city, node("Program"))).toEqual(["A root of the analysis: an entry point."]);
    expect(unusedCard(city, node("Reflected"))).toEqual(["A root of the analysis: declared as used by an attribute.", "Kept on purpose (attribute UsedImplicitly)."]);
    expect(unusedCard(city, node("OnlyTestsCheck"))).toEqual(["Not judged: test code is left out of the analysis."]);
    // A used type names its unused members.
    expect(unusedCard(city, node("OrderService"))).toEqual(["Used: a root reaches it.", "2 members of it look unused (1 likely, 1 possible): Unused, Rounded."]);
    expect(unusedCard(city, node("PriceTable"))).toEqual(["Used: a root reaches it."]);
    // A place says how much of it was found; the land says nothing.
    const place = city.parent[node("Forgotten")]!;
    expect(unusedCard(city, place)![0]).toMatch(/^\d+ of \d+ types here are candidates\.$/);
    expect(unusedCard(city, 0)).toBeNull();
  });

  it("says when a keep note is no longer needed", () => {
    const m = read("notes-usage-members");
    m.types.find((t) => t.name === "PriceTable")!.notes = [{ kind: "keep", form: "comment", text: "Old reason." }];
    const c = buildCity(m).city;
    expect(unusedCard(c, node("PriceTable"))).toEqual(["Used: a root reaches it.", "It carries a keep note, but is used again: the note is no longer needed."]);
  });

  it("offers the filters as chips with a way back, and as switches", () => {
    expect(unusedChips(city).map((c) => c.text)).toEqual([expect.stringMatching(/^7 candidates · about \d+ lines · 3 kept$/)]);
    const f = with_({ likelyOnly: true, level: "types", hideTests: true, showKept: false });
    const chips = unusedChips(city, f);
    expect(chips.slice(1).map((c) => c.text)).toEqual(["likely only", "types only", "tests hidden", "kept hidden"]);
    expect(chips[1]!.without).toEqual({ ...f, likelyOnly: false });
    expect(chips[2]!.without).toEqual({ ...f, level: "all" });
    const switches = unusedSwitches(city, all);
    expect(switches.map((s) => s.label)).toEqual(["Likely only", "Hide tests", "Show kept", "Types and members", "Types", "Members"]);
    expect(switches.filter((s) => s.on).map((s) => s.label)).toEqual(["Show kept", "Types and members"]);
    expect(switches[0]!.next).toEqual({ ...all, likelyOnly: true });
    expect(verdictSwitches(with_({ level: "members" })).filter((s) => s.kind === "choice" && s.on).map((s) => s.label)).toEqual(["Members"]);
    const notes = unusedNotes(city);
    expect(notes[0]).toMatch(/6 likely, 1 possible; 1 of them used by tests only; 5 types and 2 members of 1 used type; 2 islands\. Not judged: 1 type \(tests, generated code\)\.$/);
    expect(notes[1]).toMatch(/analysis by aicb .*2 entry points, 1 declared by attribute\. These are candidates, not proof\.$/);
    // The limits stand folded under the notes: a summary, the sentences behind it.
    expect(notes.some((n) => n.startsWith("Limits of the analysis"))).toBe(false);
    const limits = unusedLimits(city)!;
    expect(limits.summary).toMatch(/^Limits of the analysis \(\d+ notes? of aicb\)$/);
    expect(limits.sentences.length).toBeGreaterThan(0);
  });

  it("counts a local note of the user and a note line found in the file as kept", () => {
    const kept = new Map([[idOf("Forgotten"), "Needed by the installer. (local note)"]]);
    const p = paintUnused(city, all, kept);
    expect(p.palette![p.colors![node("Forgotten")]!]).toBe(VERDICT_COLORS.kept);
    expect(unusedCard(city, node("Forgotten"), kept)![0]).toBe("Kept on purpose: Needed by the installer. (local note)");
    expect(unusedRows(city, all, kept)!.title).toMatch(/^6 candidates · about \d+ lines · 4 kept$/);
    // Without it everything is as before: the reading is kept per package and per what is kept.
    expect(unusedRows(city)!.title).toMatch(/^7 candidates/);
  });
});

describe("floors of an opened building in the lens Unused", () => {
  const members = model.members!.filter((m) => m.type === idOf("OrderService"));
  const floors: Floor[] = members.map((m) => ({ id: m.id, name: m.name, kind: m.kind, access: m.access, file: m.file, start: m.start, end: m.end, loc: m.loc }));
  const id = (name: string) => members.find((m) => m.name === name)!.id;

  it("marks the unused members, and every member of a type that is a candidate itself", () => {
    const marks = floorVerdicts(city, node("OrderService"), floors);
    expect([...marks]).toEqual(expect.arrayContaining([[id("Unused"), "likely"], [id("Rounded"), "possible"]]));
    expect(marks.size).toBe(2);
    expect([...floorVerdicts(city, node("Forgotten"), [{ id: "m:a" }, { id: "m:b" }]).values()]).toEqual(["likely", "likely"]);
    expect([...floorVerdicts(city, node("PluginLoader"), [{ id: "m:a" }]).values()]).toEqual(["kept"]);
    expect(floorVerdicts(city, node("PriceTable"), [{ id: "m:a" }]).size).toBe(0);
    expect(floorVerdicts(buildCity(read("plain")).city, 1, floors).size).toBe(0);
  });

  it("colours the floors by the mark, the others as used, and carries the doubt as hatching", () => {
    const stack = layoutFloors(floors);
    const marks = floorVerdicts(city, node("OrderService"), floors);
    const cut = paintFloors(stack, { node: node("OrderService"), height: 30, lens: "unused", file: 0, chosen: null, reading: null, hover: null, relations: null, typeId: idOf("OrderService"), verdicts: marks });
    const slab = (name: string) => cut.slabs[stack.slabs.findIndex((s) => s.members.some((m) => m.name === name))]!;
    expect(slab("Unused").color).toBe(VERDICT_COLORS.likely);
    expect(slab("Unused").hatched).toBeUndefined();
    expect(slab("Rounded").color).toBe(VERDICT_COLORS.possible);
    expect(slab("Rounded").hatched).toBe(true);
    expect(slab("Total").color).toBe(FLOOR_COLORS.idle);
    expect(floorTitle(stack, stack.slabs.findIndex((s) => s.members.some((m) => m.name === "Rounded")), "OrderService", { verdicts: marks })).toMatch(/possibly unused$/);
    // Without marks every floor is used.
    expect(paintFloors(stack, { node: 1, height: 30, lens: "unused", file: 0, chosen: null, reading: null, hover: null, relations: null, typeId: "t" }).slabs.every((s) => s.color === FLOOR_COLORS.idle)).toBe(true);
  });

  it("takes the mark that covers most lines for a slab of several thin members", () => {
    const f = (name: string, loc: number, start: number): Floor => ({ id: name, name, kind: "method", access: "public", file: 0, start, end: start + loc - 1, loc });
    const slab = { members: [f("a", 3, 1), f("b", 2, 5), f("c", 1, 8)], from: 0, to: 1, file: 0, lines: 6 };
    expect(slabVerdict(slab, new Map([["a", "likely"], ["b", "possible"]]))).toBe("likely");
    expect(slabVerdict(slab, new Map([["c", "likely"]]))).toBeNull();
    expect(slabVerdict(slab, null)).toBeNull();
  });

  it("names in the legend only the marks the building shows", () => {
    const items = floorLegend({ lens: "unused", marks: ["likely", "possible"], arcs: false, partial: false, counts: true });
    expect(items.map((i) => i.text)).toEqual(["floor: likely unused", "floor: possibly unused", "used", "being read"]);
    expect(items[1]!.swatch).toBe("hatch");
    expect(floorLegend({ lens: "unused", marks: [], arcs: false, partial: false, counts: true })[0]!.text).toBe("floors: all members used");
    // The legend of the lens puts the floors first.
    const legend = unusedLegend(city, all, undefined, { lens: "unused", marks: ["likely"], arcs: false, partial: false, counts: true });
    expect(legend[0]!.text).toBe("floor: likely unused");
    expect(legend.some((i) => /^candidates, not proof/.test(i.text))).toBe(true);
  });
});

describe("why is it alive, on the card", () => {
  const details = (alive: TypeDetails["alive"]): TypeDetails => ({ id: "t:c", qualifiedName: "C", kind: "class", access: "public", modifiers: [], files: [], metrics: { loc: 1, members: 0 }, members: [], counts: { incoming: 0, outgoing: 0 }, ...(alive ? { alive } : {}) });

  it("gives the way from the root and the view that shows it with the lens Relations", () => {
    const info = aliveInfo(details({ root: "entryPoint", path: [{ id: "t:a", name: "Program" }, { id: "t:b", name: "IStore" }, { id: "t:c", name: "SqlStore", inherits: true }] }))!;
    expect(info.lead).toBe("Why is it alive? Reached from a root (an entry point):");
    expect(info.steps).toEqual([
      { id: "t:a", name: "Program", inherits: false },
      { id: "t:b", name: "IStore", inherits: false },
      { id: "t:c", name: "SqlStore", inherits: true },
    ]);
    expect(info.view).toEqual({ select: ["t:a", "t:b", "t:c"], lens: "relations", focus: { direction: "out", depth: 1, rest: "dim" } });
  });

  it("says so when only tests reach it, and nothing for a root itself or without an answer", () => {
    expect(aliveInfo(details({ root: "test", path: [{ id: "t:t", name: "Check" }, { id: "t:c", name: "C" }] }))!.lead).toBe("Only tests reach it, from");
    expect(aliveInfo(details({ path: [{ id: "t:x", name: "X" }, { id: "t:c", name: "C" }] }))!.lead).toBe("Why is it alive? Reached from a root:");
    expect(aliveInfo(details({ root: "entryPoint", path: [{ id: "t:c", name: "C" }] }))).toBeNull();
    expect(aliveInfo(details(undefined))).toBeNull();
    expect(aliveInfo(null)).toBeNull();
  });
});

describe("lens Unused: the largest candidates carry their name", () => {
  it("names types by their lines and used types by the lines of their unused members, largest first", () => {
    const labels = verdictLabels(city, DEFAULT_UNUSED_FILTER);
    expect(labels.length).toBeLessThanOrEqual(UNUSED_LABELS);
    expect(labels.length).toBeGreaterThan(0);
    // Largest first: the lines a sign names fall from the first to the last.
    const order = labels.map((l) => Number(/(\d+) lines?$/.exec(l.text)![1]));
    expect(order).toEqual([...order].sort((a, b) => b - a));
    const service = labels.find((l) => l.node === node("OrderService"));
    if (service) {
      expect(service.text).toMatch(/^OrderService · 2 members, \d+ lines?$/);
      expect(service.color).toBe(VERDICT_COLORS.withMembers);
    }
    // Kept code is never named, and a filter that hides a candidate hides its name.
    expect(labels.some((l) => l.node === node("PluginLoader"))).toBe(false);
    expect(verdictLabels(city, with_({ level: "types" })).some((l) => l.node === node("OrderService"))).toBe(false);
    expect(paintUnused(city).labels).toEqual(labels);
  });
});
