/**
 * The panel Structure by folders and files, members as its last level in both views, and what
 * it keeps across a reload. Logic only (Node): the source from a `files` answer, stable keys, members per file, the
 * reveal of a selection, the filter over members, and the memory with a broken or missing store.
 */

import { describe, expect, it } from "vitest";
import {
  buildCity,
  buildFileTree,
  MODEL_SCHEMA,
  type Model,
  type Project,
  type SourceSpan,
  type TypeDetails,
  type TypeNode,
} from "@codecivitas/core";
import { generateModel, PRESETS } from "../../sample/src/generator.js";
import { FOLDER_ROOT, folderSource } from "../src/ui/structure-files.js";
import { memberKey, membersIn, withMembers, type MemberLayer } from "../src/ui/structure-members.js";
import {
  loadStructureMemory,
  MAX_KEYS,
  MAX_SOLUTIONS,
  saveStructureMemory,
  saveStructureOpen,
  STRUCTURE_STORAGE_KEY,
  type KeyValueStore,
} from "../src/ui/structure-state.js";
import { countBelow, namespaceSource, StructureTree, type TreeSource } from "../src/ui/structure-tree.js";
import { fileFlagWords } from "../src/ui/structure-panel.js";
import { filesMessage, folderGroupLabel, membersFilterNote, memberAskKind } from "../src/ui/structure-paint.js";
import { setLocale } from "../src/i18n/i18n.js";

function project(name: string, folder: string | null = null): Project {
  return { id: `p:${name}`, name, path: `src/${name}/${name}.csproj`, folder, isTest: false, analyzed: true };
}

function type(projectName: string, name: string, files: (string | SourceSpan)[], extra: Partial<TypeNode> = {}): TypeNode {
  return {
    id: `t:${projectName}|Acme.${name}`,
    project: `p:${projectName}`,
    ns: "Acme",
    name,
    qualifiedName: `Acme.${name}`,
    kind: "class",
    access: "public",
    outer: null,
    generated: false,
    files: files.map((f, i) => (typeof f === "string" ? { path: f, start: 1 + i * 10, end: 9 + i * 10 } : f)),
    metrics: { loc: 10, members: 1 },
    ...extra,
  };
}

function model(types: TypeNode[], sourceFiles?: Model["source"]["files"]): Model {
  return {
    schema: MODEL_SCHEMA,
    source: { provider: "test", solution: "Acme.sln", ...(sourceFiles ? { files: sourceFiles } : {}) },
    projects: [project("Shop", "Apps"), project("Core")],
    types,
    edges: [],
  };
}

const shopModel = () =>
  model(
    [
      type("Shop", "Invoice", ["src/Shop/Billing/Invoice.cs", "src/Shop/Billing/Invoice.Print.cs"]),
      type("Shop", "Order", ["src/Shop/Order.cs"]),
      type("Shop", "Gen", [{ path: "src/Shop/Gen.g.cs", start: 1, end: 5, generated: true }]),
      type("Shop", "Ghost", []),
      type("Core", "Clock", ["src/Core/Clock.cs"]),
    ],
    [{ path: "src/Shop/README.cs" }],
  );

const groupLabel = (g: string) => `<${g}>`;
const sourceOf = (m: Model) => folderSource(buildFileTree(m), { root: { label: "Acme", target: "land" }, groupLabel });

/** The visible rows as indented labels. */
const outline = (tree: StructureTree) => tree.rows().map((r) => `${"  ".repeat(r.level - 1)}${r.entry.label}`);

function details(id: string, files: string[], members: { id: string; name: string; file: number | null; start: number; kind?: TypeDetails["members"][number]["kind"] }[]): TypeDetails {
  return {
    id,
    qualifiedName: `Acme.${id.split(".").pop()}`,
    kind: "class",
    access: "public",
    modifiers: [],
    files: files.map((path) => ({ path, start: 1, end: 100 })),
    metrics: { loc: 100, members: members.length } as TypeDetails["metrics"],
    members: members.map((m) => ({ id: m.id, name: m.name, kind: m.kind ?? "method", access: "public", file: m.file, start: m.start, end: m.start + 2, loc: 3 })),
    counts: { incoming: 0, outgoing: 0 },
  };
}

/** A layer over a map of details, counting the requests. */
function layer(known: Map<string, TypeDetails>, failed = new Set<string>()): MemberLayer & { asked: string[] } {
  const asked: string[] = [];
  return {
    asked,
    details: (id) => known.get(id) ?? null,
    failed: (id) => failed.has(id),
    loaded: () => known.keys(),
    version: () => known.size * 1000 + failed.size,
    request: (id) => {
      if (!asked.includes(id)) asked.push(id);
    },
  };
}

describe("the folder source", () => {
  it("shows solution, solution folders, projects, folders, files and types as the explorer does", () => {
    const src = sourceOf(shopModel());
    const tree = new StructureTree();
    tree.setSource(src);
    for (const key of src.all()) if (src.entry(key)?.branch) tree.setOpen(key, true);
    expect(outline(tree)).toEqual([
      "Acme",
      "  Apps",
      "    Shop",
      "      Billing",
      "        Invoice.cs",
      "          Invoice",
      "        Invoice.Print.cs",
      "          Invoice",
      "      Gen.g.cs",
      "        Gen",
      "      Order.cs",
      "        Order",
      "      README.cs",
      "      <noFile>",
      "        Ghost",
      "  Core",
      "    Clock.cs",
      "      Clock",
    ]);
    const kinds = tree.rows().map((r) => r.entry.kind);
    expect(kinds.slice(0, 6)).toEqual(["land", "region", "city", "folder", "file", "building"]);
  });

  it("marks the files' flags and translates the groups", () => {
    const src = sourceOf(shopModel());
    const all = [...src.all()].map((k) => src.entry(k)!);
    expect(all.find((e) => e.label === "Gen.g.cs")!.flags).toBe(1);
    expect(all.find((e) => e.label === "README.cs")!.flags).toBe(4);
    expect(all.find((e) => e.group === "noFile")!.label).toBe("<noFile>");
    setLocale("de");
    try {
      expect(fileFlagWords(1 | 2 | 4)).toEqual(["generiert", "Markup", "keine Typen"]);
      expect(folderGroupLabel("noFile")).toBe("(keine Quelldatei)");
    } finally {
      setLocale("en");
    }
    expect(fileFlagWords(0)).toEqual([]);
    expect(folderGroupLabel("outside")).toBe("(outside the project folder)");
  });

  it("gives a partial type one entry per file, each naming its part, and reveals the first", () => {
    const src = sourceOf(shopModel());
    const id = "t:Shop|Acme.Invoice";
    const keys = src.entriesOf(id);
    expect(keys).toHaveLength(2);
    expect(keys.map((k) => src.entry(k)!.parts)).toEqual([
      { at: 1, of: 2 },
      { at: 2, of: 2 },
    ]);
    expect(keys.map((k) => src.entry(k)!.file)).toEqual([0, 1]);
    expect(src.entry(src.entriesOf("t:Core|Acme.Clock")[0]!)!.parts).toBeUndefined();
    const tree = new StructureTree();
    tree.setSource(src);
    const at = tree.reveal(id);
    expect(tree.rows()[at]!.key).toBe(keys[0]);
    expect(tree.rows()[at]!.entry.target).toBe(id);
    expect(tree.indexOf(keys[1]!)).toBe(-1);
    // As the panel does it: every file of the partial type opens, the first entry stays the one revealed.
    const all = new StructureTree();
    all.setSource(src);
    const first = all.reveal(id, 8);
    expect(all.rows()[first]!.key).toBe(keys[0]);
    expect(keys.every((k) => all.indexOf(k) >= 0)).toBe(true);
    // The land of the city stands for the solution at the top.
    expect(src.entriesOf("land")).toEqual([FOLDER_ROOT]);
  });

  it("counts a partial type under each of its files, and once where its files meet", () => {
    const m = shopModel();
    m.types.push(type("Shop", "Report", ["src/Shop/Billing/Report.cs", "src/Shop/Print/Report.Print.cs"]));
    const src = sourceOf(m);
    const ids = ["t:Shop|Acme.Invoice", "t:Shop|Acme.Report"];
    const counts = countBelow(src, ids);
    const at = (id: string, part: number) => src.entriesOf(id)[part]!;
    const above = (key: string) => {
      const out: string[] = [];
      for (let p = src.parent(key); p !== null; p = src.parent(p)) out.push(p);
      return out;
    };
    // The second file of a partial type and the folder it lies in count it too, not only the first.
    expect(counts.get(src.parent(at("t:Shop|Acme.Invoice", 1))!)).toBe(1);
    expect(counts.get(src.parent(at("t:Shop|Acme.Report", 1))!)).toBe(1);
    const print = above(at("t:Shop|Acme.Report", 1)).find((k) => src.entry(k)!.label === "Print")!;
    expect(counts.get(print)).toBe(1);
    // Where both files of a type meet (the folder Billing for Invoice, the project for both) each type counts once.
    const billing = above(at("t:Shop|Acme.Invoice", 0)).find((k) => src.entry(k)!.label === "Billing")!;
    expect(counts.get(billing)).toBe(2);
    expect(counts.get(FOLDER_ROOT)).toBe(2);
    // A type with one entry, as before; the leaves get no count of their own.
    expect(countBelow(src, ["t:Core|Acme.Clock"]).get(FOLDER_ROOT)).toBe(1);
    expect(counts.has(at("t:Shop|Acme.Invoice", 0))).toBe(false);
  });

  it("does not count the row under a markup file as a part of the type", () => {
    const m = shopModel();
    m.types.push(type("Shop", "MainPage", ["src/Shop/Code/MainPage.cs"], { markupFile: "src/Shop/Views/Main.xaml" }));
    const src = sourceOf(m);
    const keys = src.entriesOf("t:Shop|Acme.MainPage");
    expect(keys).toHaveLength(2);
    expect(keys.map((k) => src.entry(k)!.file)).toEqual([0, -1]);
    expect(keys.map((k) => src.entry(k)!.parts)).toEqual([undefined, undefined]);
  });

  it("keeps its keys when the tree is made anew from another analysis: paths, never row numbers", () => {
    const a = sourceOf(shopModel());
    const m = shopModel();
    // A new type before the others moves every row number.
    m.types.unshift(type("Shop", "Aardvark", ["src/Shop/Aardvark.cs"]));
    const b = sourceOf(m);
    const key = a.entriesOf("t:Shop|Acme.Order")[0]!;
    expect(b.entriesOf("t:Shop|Acme.Order")[0]).toBe(key);
    const tree = new StructureTree();
    tree.setSource(a);
    tree.reveal("t:Shop|Acme.Order");
    const open = [...tree.expanded];
    tree.setSource(b);
    expect([...tree.expanded]).toEqual(open);
    expect(tree.indexOf(key)).toBeGreaterThan(0);
  });

  it("finds the first type of a file for its code", () => {
    const src = sourceOf(shopModel());
    const all = [...src.all()];
    const print = all.find((k) => src.entry(k)?.label === "Invoice.Print.cs")!;
    expect(src.firstTypeIn(print)).toEqual({ target: "t:Shop|Acme.Invoice", file: 1 });
    const readme = all.find((k) => src.entry(k)?.label === "README.cs")!;
    expect(src.firstTypeIn(readme)).toBeNull();
    expect(src.firstTypeIn(FOLDER_ROOT)).toBeNull();
  });

  it("opens a component's code from its .ts and its template from the .html nested under it", () => {
    const dir = "apps/admin/src/app/orders";
    const component = type("Shop", "OrderListComponent", [
      { path: `${dir}/order-list.component.ts`, start: 4, end: 14 },
      { path: `${dir}/order-list.component.html`, start: 1, end: 8 },
    ]);
    const m: Model = { schema: MODEL_SCHEMA, source: { provider: "test", solution: "ng" }, projects: [{ id: "p:Shop", name: "Shop", path: "apps/admin/package.json", folder: null, isTest: false, analyzed: true }], types: [component], edges: [] };
    const src = sourceOf(m);
    const all = [...src.all()];
    const ts = all.find((k) => src.entry(k)?.label === "order-list.component.ts")!;
    const html = all.find((k) => src.entry(k)?.label === "order-list.component.html")!;
    expect(src.firstTypeIn(ts)).toEqual({ target: component.id, file: 0 });
    expect(src.firstTypeIn(html)).toEqual({ target: component.id, file: 1 });
  });

  it("builds the tree of preset L (100,000 types) in a moment and reveals deep entries at once", () => {
    const m = generateModel({ ...PRESETS.L, seed: 7, members: false });
    const files = buildFileTree(m);
    const t0 = performance.now();
    const src = sourceOf(m);
    const keys = [...src.all()].length;
    const built = performance.now() - t0;
    const tree = new StructureTree();
    tree.setSource(src);
    const t1 = performance.now();
    for (const t of m.types.slice(0, 200)) tree.reveal(t.id);
    const rows = tree.rows().length;
    const revealed = performance.now() - t1;
    console.info(`[lane 97] preset L: ${m.types.length} types, ${files.typeRows} type rows, ${keys} entries; source ${built.toFixed(0)} ms; 200 reveals + ${rows} rows ${revealed.toFixed(0)} ms`);
    expect(keys).toBeGreaterThan(m.types.length);
    expect(built).toBeLessThan(3000);
    expect(revealed).toBeLessThan(3000);
    // Generating preset L alone takes 5 to 9 s on a busy machine; the limits above are what is measured.
  }, 60_000);
});

describe("members as the last level", () => {
  const id = "t:Shop|Acme.Invoice";
  const invoice = details(id, ["src/Shop/Billing/Invoice.cs", "src/Shop/Billing/Invoice.Print.cs"], [
    { id: "m:Print", name: "Print", file: 1, start: 20 },
    { id: "m:Total", name: "Total", file: 0, start: 30, kind: "property" },
    { id: "m:ctor", name: ".ctor", file: 0, start: 10, kind: "constructor" },
    { id: "m:Preview", name: "Preview", file: 1, start: 5 },
  ]);

  it("orders by source text and takes only the members of one file where asked", () => {
    expect(membersIn(invoice).map((m) => m.id)).toEqual(["m:ctor", "m:Total", "m:Preview", "m:Print"]);
    expect(membersIn(invoice, 1).map((m) => m.id)).toEqual(["m:Preview", "m:Print"]);
    const none = details("x", [], [{ id: "a", name: "A", file: null, start: 1 }]);
    expect(membersIn(none, -1).map((m) => m.id)).toEqual(["a"]);
    // The row under a markup file stands for the whole type.
    expect(membersIn(invoice, -1)).toHaveLength(4);
    // A member without a known file stands under the type's first file only.
    const loose = details("y", ["a.cs", "b.cs"], [
      { id: "l", name: "L", file: null, start: 1 },
      { id: "b", name: "B", file: 1, start: 1 },
    ]);
    expect(membersIn(loose, 0, true).map((m) => m.id)).toEqual(["l"]);
    expect(membersIn(loose, 1, false).map((m) => m.id)).toEqual(["b"]);
  });

  it("asks for them when a type opens, shows it loading, then the members of that file", () => {
    const known = new Map<string, TypeDetails>();
    const l = layer(known);
    const base = sourceOf(shopModel());
    const src = withMembers(base, l);
    const tree = new StructureTree();
    tree.setSource(src);
    const [first, second] = src.entriesOf(id);
    tree.reveal(id);
    expect(src.entry(first!)!.branch).toBe(true);
    tree.setOpen(first!, true);
    expect(l.asked).toEqual([id]);
    expect(tree.rows()[tree.indexOf(first!)]!.loading).toBe(true);
    known.set(id, invoice);
    tree.invalidate(true);
    const kids = src.children(first!)!;
    expect(kids.map((k) => src.entry(k)!.label)).toEqual(["Invoice", "Total"]);
    const ctor = src.entry(kids[0]!)!;
    expect(ctor).toMatchObject({ kind: "member", target: "m:ctor", owner: id, file: 0, member: { kind: "constructor", access: "public" } });
    expect(src.parent(kids[0]!)).toBe(first);
    expect(src.children(second!)!.map((k) => src.entry(k)!.target)).toEqual(["m:Preview", "m:Print"]);
    expect(memberKey(first!, "m:ctor")).toBe(kids[0]);
    expect(tree.rows()[tree.indexOf(first!)]!.loading).toBe(false);
  });

  it("asks again for a type kept open across a reload, and a refusal ends the waiting", () => {
    const known = new Map<string, TypeDetails>();
    const failed = new Set<string>();
    const l = layer(known, failed);
    const src = withMembers(sourceOf(shopModel()), l);
    const key = src.entriesOf("t:Core|Acme.Clock")[0]!;
    const tree = new StructureTree();
    // Kept from before: the project and the file open, and the type.
    for (let k: string | null = key; k !== null; k = src.parent(k)) tree.expanded.add(k);
    tree.setSource(src);
    tree.rows();
    expect(l.asked).toEqual(["t:Core|Acme.Clock"]);
    failed.add("t:Core|Acme.Clock");
    tree.invalidate(true);
    const row = tree.rows()[tree.indexOf(key)]!;
    expect(row.loading).toBe(false);
    expect(row.open).toBeNull();
  });

  it("filters members only where they are loaded, and the filter says so", () => {
    const known = new Map([[id, invoice]]);
    const src = withMembers(sourceOf(shopModel()), layer(known));
    const tree = new StructureTree();
    tree.setSource(src);
    tree.setFilter({ text: "preview", keep: null });
    expect(tree.matchCount).toBe(1);
    const match = tree.rows().find((r) => r.match)!;
    expect(match.entry).toMatchObject({ kind: "member", target: "m:Preview" });
    // The members of Clock are not loaded: nothing of them matches.
    tree.setFilter({ text: "tick", keep: null });
    expect(tree.matchCount).toBe(0);
    expect(membersFilterNote(0)).toMatch(/none loaded/);
    expect(membersFilterNote(3)).toBe("members only of the 3 types loaded");
  });

  it("works in the namespace view too, with all members of the type", () => {
    const m = shopModel();
    const city = buildCity(m).city;
    const known = new Map([[id, invoice]]);
    const src = withMembers(namespaceSource(city), layer(known));
    const kids = src.children(id)!;
    expect(kids.map((k) => src.entry(k)!.target)).toEqual(["m:ctor", "m:Total", "m:Preview", "m:Print"]);
    // A type whose members are not known is a branch that loads.
    expect(src.entry("t:Core|Acme.Clock")!.branch).toBe(true);
    expect(src.children("t:Core|Acme.Clock")).toBeNull();
  });

  it("says a member's kind for the question to the agent in both languages", () => {
    expect(memberAskKind("method")).toBe("method");
    setLocale("de");
    try {
      expect(memberAskKind("method")).toBe("die Methode");
      expect(memberAskKind("field")).toBe("das Feld");
      expect(memberAskKind("constructor")).toBe("den Konstruktor");
    } finally {
      setLocale("en");
    }
  });

  it("explains why the folders are missing", () => {
    expect(filesMessage({ kind: "loading" })).toMatch(/Loading/);
    expect(filesMessage({ kind: "error", code: "no-model", message: "x" })).toMatch(/once an analysis/);
    expect(filesMessage({ kind: "error", code: "internal", message: "disk full" })).toMatch(/disk full/);
    expect(filesMessage({ kind: "old" })).toMatch(/older server/);
  });
});

describe("the memory across a reload", () => {
  const memoryStore = (): KeyValueStore & { data: Map<string, string> } => {
    const data = new Map<string, string>();
    return { data, getItem: (k) => data.get(k) ?? null, setItem: (k, v) => void data.set(k, v) };
  };

  it("keeps open, view and expanded entries per solution", () => {
    const store = memoryStore();
    expect(loadStructureMemory(store, "a")).toEqual({ open: false, view: "", expanded: [] });
    expect(saveStructureMemory(store, "a", { open: true, view: "folder", expanded: ["x", "y"] }, 1)).toBe(true);
    saveStructureMemory(store, "b", { open: false, view: "namespace", expanded: ["z"] }, 2);
    expect(loadStructureMemory(store, "a")).toEqual({ open: false, view: "folder", expanded: ["x", "y"] });
    expect(loadStructureMemory(store, "b").expanded).toEqual(["z"]);
    expect(saveStructureOpen(store, true)).toBe(true);
    expect(loadStructureMemory(store, "b").open).toBe(true);
  });

  it("works without a store, with one that throws, and with a broken value", () => {
    expect(loadStructureMemory(null, "a").expanded).toEqual([]);
    expect(saveStructureMemory(null, "a", { open: true, view: "", expanded: [] }, 1)).toBe(false);
    const throwing: KeyValueStore = {
      getItem: () => {
        throw new Error("denied");
      },
      setItem: () => {
        throw new Error("full");
      },
    };
    expect(loadStructureMemory(throwing, "a")).toEqual({ open: false, view: "", expanded: [] });
    expect(saveStructureMemory(throwing, "a", { open: true, view: "folder", expanded: ["x"] }, 1)).toBe(false);
    expect(saveStructureOpen(throwing, true)).toBe(false);
    for (const bad of ["{", "null", "[]", '{"v":2}', '{"v":1,"solutions":{"a":{"expanded":"no"}}}', '{"v":1,"solutions":{"a":{"at":1,"expanded":[1,"k",null]}}}']) {
      const store = memoryStore();
      store.data.set(STRUCTURE_STORAGE_KEY, bad);
      const kept = loadStructureMemory(store, "a");
      expect(kept.expanded.every((k) => typeof k === "string")).toBe(true);
      expect(saveStructureMemory(store, "a", { open: false, view: "namespace", expanded: ["ok"] }, 5)).toBe(true);
      expect(loadStructureMemory(store, "a").expanded).toEqual(["ok"]);
    }
  });

  it("stays bounded: the newest entries of a solution, the solutions used most recently", () => {
    const store = memoryStore();
    const many = Array.from({ length: MAX_KEYS + 500 }, (_, i) => `k${i}`);
    saveStructureMemory(store, "big", { open: false, view: "", expanded: many }, 1);
    const kept = loadStructureMemory(store, "big").expanded;
    expect(kept).toHaveLength(MAX_KEYS);
    expect(kept[kept.length - 1]).toBe(`k${MAX_KEYS + 499}`);
    // Another solution later: the old one goes as a whole once the budget is used up.
    saveStructureMemory(store, "small", { open: false, view: "", expanded: ["s"] }, 2);
    expect(loadStructureMemory(store, "small").expanded).toEqual(["s"]);
    expect(loadStructureMemory(store, "big").expanded).toEqual([]);
    for (let i = 0; i < MAX_SOLUTIONS + 5; i++) saveStructureMemory(store, `s${i}`, { open: false, view: "", expanded: ["a"] }, 10 + i);
    const stored = JSON.parse(store.data.get(STRUCTURE_STORAGE_KEY)!) as { solutions: Record<string, unknown> };
    expect(Object.keys(stored.solutions)).toHaveLength(MAX_SOLUTIONS);
    expect(stored.solutions[`s${MAX_SOLUTIONS + 4}`]).toBeDefined();
    expect(stored.solutions.s0).toBeUndefined();
    expect(store.data.get(STRUCTURE_STORAGE_KEY)!.length).toBeLessThan(200_000);
  });

  it("restores the tree from kept keys before the source arrives", () => {
    const src: TreeSource = sourceOf(shopModel());
    const tree = new StructureTree();
    const key = src.entriesOf("t:Core|Acme.Clock")[0]!;
    for (let k = src.parent(key); k !== null; k = src.parent(k)) tree.expanded.add(k);
    let saved = 0;
    tree.onExpandedChange = () => saved++;
    tree.setSource(src);
    expect(tree.indexOf(key)).toBeGreaterThan(0);
    tree.setOpen(FOLDER_ROOT, false);
    expect(saved).toBe(1);
  });
});
