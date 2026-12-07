import { describe, expect, it } from "vitest";
import {
  buildCity,
  decodeCity,
  encodeCity,
  MERMAID_LIMITS,
  mermaidFlowchart,
  mermaidLabel,
  neighbourhoodDiagram,
  pathBetween,
  projectsDiagram,
  wayDiagram,
  type CityPackage,
  type Diagram,
  type Model,
} from "../src/index.js";
import { generateModel } from "../../sample/src/generator.js";
import { checkMermaid, decodeLabel, readMermaid, type ReadDiagram } from "./mermaid-check.js";
import { makeModel, nodeIndex, tid, type EdgeSpec, type TypeSpec } from "./model-builder.js";

const city = (m: Model) => buildCity(m).city;
/** The ID of a type "Project|Namespace.Name", of a district "~n:p:Project|Namespace", of a project "p:Project". */
const t = (ref: string) => tid(ref);
const ns = (project: string, namespace: string) => `~n:p:${project}|${namespace}`;

/** Selection → Mermaid text, checked against the grammar and read back. */
function draw(c: CityPackage, select: string[], options = {}): { text: string; read: ReadDiagram } {
  const d = neighbourhoodDiagram(c, select, options);
  if (!d) throw new Error("no diagram");
  const text = mermaidFlowchart(d);
  return { text, read: readMermaid(text) };
}
const idOfLabel = (r: ReadDiagram, label: string) => {
  const hits = [...r.nodes].filter(([, n]) => n.label === label).map(([id]) => id);
  if (hits.length !== 1) throw new Error(`${hits.length} nodes labelled ${label}`);
  return hits[0]!;
};
const arrow = (r: ReadDiagram, from: string, to: string) => r.arrows.find((a) => a.from === idOfLabel(r, from) && a.to === idOfLabel(r, to));

/** A small shop: Billing calls Data, Web uses Billing, an uncertain call, an inheritance. */
function shop(): CityPackage {
  const types: TypeSpec[] = [
    { project: "Shop", ns: "Shop.Billing", name: "InvoiceService" },
    { project: "Shop", ns: "Shop.Billing", name: "Invoice" },
    { project: "Shop", ns: "Shop.Data", name: "Repository" },
    { project: "Shop", ns: "Shop", name: "Startup" },
    { project: "Web", ns: "Web.Pages", name: "InvoicePage" },
    { project: "Web", ns: "Web.Pages", name: "PageBase" },
    { project: "Web", ns: "Web.Pages", name: "Plugin" },
  ];
  const edges: EdgeSpec[] = [
    ["Shop|Shop.Billing.InvoiceService", "Shop|Shop.Data.Repository", "call", 4],
    ["Shop|Shop.Billing.InvoiceService", "Shop|Shop.Data.Repository", "use", 1],
    ["Shop|Shop.Billing.InvoiceService", "Shop|Shop.Billing.Invoice", "use", 2],
    ["Web|Web.Pages.InvoicePage", "Shop|Shop.Billing.InvoiceService", "call", 3],
    ["Web|Web.Pages.InvoicePage", "Web|Web.Pages.PageBase", "inherit", 1],
    ["Shop|Shop.Billing.InvoiceService", "Web|Web.Pages.Plugin", "call", 1, true],
    ["Shop|Shop.Startup", "Shop|Shop.Billing.InvoiceService", "inject", 1],
  ];
  return city(makeModel([{ name: "Shop" }, { name: "Web" }], types, edges));
}

describe("Mermaid labels", () => {
  it("writes every character Mermaid or HTML would read as an entity code, and nothing else", () => {
    expect(mermaidLabel("List<T>")).toBe("List#lt;T#gt;");
    expect(mermaidLabel('Say "hi"')).toBe("Say #quot;hi#quot;");
    expect(mermaidLabel("C# | [x] {y} (z) a&b `q` k:v;")).toBe("C#35; #124; #91;x#93; #123;y#125; #40;z#41; a#amp;b #96;q#96; k#58;v#59;");
    expect(mermaidLabel("Dictionary<TKey, TValue>")).toBe("Dictionary#lt;TKey, TValue#gt;");
    expect(mermaidLabel("Straße.Größe")).toBe("Straße.Größe");
  });

  it("keeps a label on one line", () => {
    expect(mermaidLabel("a\nb\r\tc\u2028d")).toBe("a b c d");
  });

  it("reads back as the name it was made from", () => {
    const names = ['List<T>', 'A"B', "#lt;", "x#35;y", "Map<K, List<V>>", "[]{}()|`", "&amp;", "end", "%%{init}"];
    for (const name of names) expect(decodeLabel(mermaidLabel(name))).toBe(name);
  });
});

describe("the neighbourhood of a selection", () => {
  it("draws a type with its direct dependencies and dependants, arrows from the dependant to the dependency", () => {
    const c = shop();
    const { read } = draw(c, [t("Shop|Shop.Billing.InvoiceService")]);
    expect([...read.nodes.values()].map((n) => n.label).sort()).toEqual(["Invoice", "InvoicePage", "InvoiceService", "Plugin", "Repository", "Startup"]);
    // InvoiceService depends on Repository: the arrow starts at InvoiceService.
    expect(arrow(read, "InvoiceService", "Repository")).toBeDefined();
    expect(arrow(read, "Repository", "InvoiceService")).toBeUndefined();
    // InvoicePage depends on InvoiceService: the arrow ends there.
    expect(arrow(read, "InvoicePage", "InvoiceService")).toBeDefined();
    expect(arrow(read, "InvoiceService", "InvoicePage")).toBeUndefined();
    // Two neighbours' own relations (InvoicePage inherits PageBase) are not part of it, nor is PageBase.
    expect([...read.nodes.values()].some((n) => n.label === "PageBase")).toBe(false);
    expect(read.marked).toEqual([idOfLabel(read, "InvoiceService")]);
  });

  it("names the kinds of relation on the arrow and dots an uncertain one", () => {
    const { read } = draw(shop(), [t("Shop|Shop.Billing.InvoiceService")]);
    expect(arrow(read, "InvoiceService", "Repository")).toMatchObject({ words: "call, use", dotted: false });
    expect(arrow(read, "InvoiceService", "Plugin")).toMatchObject({ words: "call", dotted: true });
    expect(arrow(read, "Startup", "InvoiceService")).toMatchObject({ words: "inject", dotted: false });
  });

  it("follows only the kinds asked for", () => {
    const { read } = draw(shop(), [t("Shop|Shop.Billing.InvoiceService")], { kinds: ["call"] });
    expect([...read.nodes.values()].map((n) => n.label).sort()).toEqual(["InvoicePage", "InvoiceService", "Plugin", "Repository"]);
    expect(arrow(read, "InvoiceService", "Repository")!.words).toBe("call");
    expect(read.comments[0]).toContain("Only call.");
  });

  it("groups by project and namespace, with one box where a project shows one namespace or one named like it", () => {
    const { read } = draw(shop(), [t("Shop|Shop.Billing.InvoiceService")]);
    const boxes = (label: string) => read.nodes.get(idOfLabel(read, label))!.boxes;
    expect(boxes("InvoiceService")).toEqual(["Shop", "Shop.Billing"]);
    expect(boxes("Repository")).toEqual(["Shop", "Shop.Data"]);
    expect(boxes("Startup")).toEqual(["Shop"]);
    // Web shows only Web.Pages: one box, named by the namespace that begins with the name of the project.
    expect(boxes("InvoicePage")).toEqual(["Web.Pages"]);
    expect(read.comments[0]).toBe("Neighbourhood of InvoiceService, its direct dependencies and dependants.");
  });

  it("draws a selected district as its types, with their neighbours outside", () => {
    const c = shop();
    const { read } = draw(c, [ns("Shop", "Shop.Billing")]);
    expect(read.marked.map((id) => read.nodes.get(id)!.label).sort()).toEqual(["Invoice", "InvoiceService"]);
    // The relation inside the district is drawn, and those to the outside.
    expect(arrow(read, "InvoiceService", "Invoice")).toBeDefined();
    expect(arrow(read, "InvoicePage", "InvoiceService")).toBeDefined();
    expect(read.comments[0]).toContain("Neighbourhood of Shop.Billing");
  });

  it("gives the projects for an empty selection or the land, and nothing for what it does not know", () => {
    const c = shop();
    const r = readMermaid(mermaidFlowchart(neighbourhoodDiagram(c, [])!));
    expect([...r.nodes.values()].map((n) => n.label).sort()).toEqual(["Shop", "Web"]);
    // Web depends on Shop, and Shop (uncertainly) on Web.
    expect(arrow(r, "Web", "Shop")).toBeDefined();
    expect(mermaidFlowchart(neighbourhoodDiagram(c, ["~root"])!)).toBe(mermaidFlowchart(projectsDiagram(c)!));
    expect(neighbourhoodDiagram(c, ["t:Nowhere|X"])).toBeNull();
  });

  it("says nothing without relations in the package", () => {
    const c = shop();
    const bare = decodeCity(encodeCity(c));
    delete bare.relations;
    expect(neighbourhoodDiagram(bare, [t("Shop|Shop.Billing.InvoiceService")])).toBeNull();
    expect(projectsDiagram(bare)).toBeNull();
  });

  it("gives the same text for a decoded package as for the one built", () => {
    const c = shop();
    const select = [t("Shop|Shop.Billing.InvoiceService")];
    expect(mermaidFlowchart(neighbourhoodDiagram(decodeCity(encodeCity(c)), select)!)).toBe(mermaidFlowchart(neighbourhoodDiagram(c, select)!));
  });
});

describe("node IDs", () => {
  it("are ASCII, unique, never a keyword, and the same for the same input", () => {
    // Two types named alike in two namespaces, a type named "end", a generic one and one with umlauts.
    const types: TypeSpec[] = [
      { project: "App", ns: "App.A", name: "Item" },
      { project: "App", ns: "App.B", name: "Item" },
      { project: "App", ns: "App", name: "end" },
      { project: "App", ns: "App", name: "List<T>" },
      { project: "App", ns: "App", name: "Größe" },
      { project: "App", ns: "App", name: "Hub" },
    ];
    const edges: EdgeSpec[] = types.slice(0, 5).map((x): EdgeSpec => ["App|App.Hub", `App|${x.ns}.${x.name}`, "call", 1]);
    const c = city(makeModel([{ name: "App" }], types, edges));
    const { text, read } = draw(c, [t("App|App.Hub")]);
    const ids = [...read.nodes.keys()];
    expect(new Set(ids.map((x) => x.toLowerCase())).size).toBe(6);
    for (const id of ids) expect(id).toMatch(/^n_[A-Za-z0-9_]+$/);
    expect(ids).toContain("n_Item");
    expect(ids).toContain("n_Item_2");
    expect(ids).toContain("n_end");
    expect(ids).toContain("n_List_T");
    expect([...read.nodes.values()].map((n) => n.label)).toContain("List<T>");
    expect(text).toContain('["List#lt;T#gt;"]');
    expect(mermaidFlowchart(neighbourhoodDiagram(c, [t("App|App.Hub")])!)).toBe(text);
  });

  it("are given in the order of the text, so a second ID never depends on the order of the input", () => {
    const d: Diagram = {
      comments: [],
      nodes: [
        { key: "b", label: "Same", idHint: "Same", group: ["Z"], focus: false, shape: "type" },
        { key: "a", label: "Same", idHint: "Same", group: ["A"], focus: false, shape: "type" },
      ],
      edges: [],
      more: 0,
    };
    const one = mermaidFlowchart(d);
    expect(mermaidFlowchart({ ...d, nodes: [...d.nodes].reverse() })).toBe(one);
    const r = readMermaid(one);
    expect(r.nodes.get("n_Same")!.boxes).toEqual(["A"]);
    expect(r.nodes.get("n_Same_2")!.boxes).toEqual(["Z"]);
  });

  it("join a box that holds only one other box, with both titles when the inner one does not begin with the outer", () => {
    const node = (key: string, group: string[]) => ({ key, label: key, idHint: key, group, focus: false, shape: "type" as const });
    const r = readMermaid(mermaidFlowchart({ comments: [], nodes: [node("a", ["Lib", "Tools"]), node("b", ["Lib", "Tools"]), node("c", ["App", "App.X"]), node("d", ["App", "App.Y"])], edges: [], more: 0 }));
    expect(r.nodes.get("n_a")!.boxes).toEqual(["Lib / Tools"]);
    expect(r.nodes.get("n_c")!.boxes).toEqual(["App", "App.X"]);
    expect([...r.boxes.values()].sort()).toEqual(["App", "App.X", "App.Y", "Lib / Tools"]);
  });

  it("keep boxes apart from nodes of the same name", () => {
    const d: Diagram = {
      comments: ["{not a directive"],
      nodes: [{ key: "x", label: "Shop", idHint: "Shop", group: ["Shop", "Shop"], focus: true, shape: "type" }],
      edges: [],
      more: 0,
    };
    const text = mermaidFlowchart(d);
    expect(checkMermaid(text)).toEqual([]);
    expect(text).not.toContain("%%{");
  });
});

describe("the limit", () => {
  /**
   * A hub used by `n` types, the k-th with k locations; `place(k)` gives the project and namespace of the k-th user.
   */
  function star(n: number, place: (k: number) => [string, string]): CityPackage {
    const types: TypeSpec[] = [{ project: "App", ns: "App", name: "Hub" }];
    const edges: EdgeSpec[] = [];
    const projects = new Set(["App"]);
    for (let k = 1; k <= n; k++) {
      const [project, space] = place(k);
      projects.add(project);
      types.push({ project, ns: space, name: `User${k}` });
      edges.push([`${project}|${space}.User${k}`, "App|App.Hub", "call", k]);
    }
    return city(makeModel([...projects].map((name) => ({ name })), types, edges));
  }
  const labels = (r: ReadDiagram) => [...r.nodes.values()].map((n) => n.label);

  it("keeps the strongest neighbours and draws the others together by namespace, so nothing is left out", () => {
    // 60 users in two namespaces: 37 stay themselves, the other 23 are drawn as their two namespaces (37 + 2 + hub).
    const c = star(60, (k) => ["App", `App.N${k % 2}`]);
    const { read } = draw(c, [t("App|App.Hub")]);
    expect(read.nodes.size).toBe(MERMAID_LIMITS.nodes);
    expect([...read.nodes.values()].some((n) => n.shape === "more")).toBe(false);
    expect(labels(read)).toContain("User60");
    expect(labels(read)).toContain("User24");
    expect(labels(read)).not.toContain("User23");
    const groups = [...read.nodes].filter(([, n]) => n.shape === "group");
    // User1 … User23: the even ones in N0, the odd ones in N1.
    expect(groups.map(([, n]) => [n.label, n.boxes])).toEqual([
      ["11 other types", ["App", "App.N0"]],
      ["12 other types", ["App", "App.N1"]],
    ]);
    // A group keeps its arrow, with the kinds of the relations behind it.
    expect(read.arrows.find((a) => a.from === groups[0]![0])).toMatchObject({ to: idOfLabel(read, "Hub"), words: "call", dotted: false });
    expect(read.arrows).toHaveLength(39);
  });

  it("says just 'types' for a namespace none of whose types is drawn as itself", () => {
    const c = star(60, (k) => ["App", `App.N${k % 2}`]);
    const { read } = draw(c, [t("App|App.Hub")], { maxNodes: 3 });
    expect(labels(read).sort()).toEqual(["30 types", "30 types", "Hub"]);
  });

  it("draws the others together by project when their namespaces are too many", () => {
    // 60 users in 60 namespaces of one other project: 38 stay themselves, 22 are one node in the box of their project.
    const c = star(60, (k) => ["Ui", `Ui.N${k}`]);
    const { read } = draw(c, [t("App|App.Hub")]);
    expect(read.nodes.size).toBe(MERMAID_LIMITS.nodes);
    const groups = [...read.nodes.values()].filter((n) => n.shape === "group");
    expect(groups.map((n) => [n.label, n.boxes])).toEqual([["22 other types", ["Ui"]]]);
  });

  it("leaves out the weakest only when even the projects are too many, and counts them in one node", () => {
    // 60 users in 60 projects: the hub and the 39 strongest users (User22 … User60), 21 left out.
    const c = star(60, (k) => [`P${k}`, `P${k}`]);
    const { read } = draw(c, [t("App|App.Hub")]);
    const shown = [...read.nodes.values()].filter((n) => n.shape !== "more");
    expect(shown).toHaveLength(MERMAID_LIMITS.nodes);
    expect([...read.nodes.values()].filter((n) => n.shape === "more").map((n) => n.label)).toEqual(["… 21 more types"]);
    expect(labels(read)).toContain("Hub");
    expect(labels(read)).toContain("User60");
    expect(labels(read)).toContain("User22");
    expect(labels(read)).not.toContain("User21");
    expect(read.arrows).toHaveLength(39);
  });

  it("keeps a small neighbourhood whole", () => {
    const c = star(39, (k) => [`P${k}`, `P${k}`]);
    const { read } = draw(c, [t("App|App.Hub")]);
    expect(read.nodes.size).toBe(40);
    expect([...read.nodes.values()].every((n) => n.shape === "type")).toBe(true);
  });

  it("draws the types of a large selected district together by namespace, kept apart from neighbours", () => {
    // A district with 50 types in 5 sub-namespaces, each type used by one type of another project.
    const types: TypeSpec[] = [];
    const edges: EdgeSpec[] = [];
    for (let k = 0; k < 50; k++) {
      types.push({ project: "Core", ns: `Core.Part${k % 5}`, name: `T${k}` }, { project: "Ui", ns: `Ui.Area${k}`, name: `U${k}` });
      edges.push([`Ui|Ui.Area${k}.U${k}`, `Core|Core.Part${k % 5}.T${k}`, "use", 1]);
    }
    const c = city(makeModel([{ name: "Core" }, { name: "Ui" }], types, edges));
    const { read } = draw(c, ["p:Core"]);
    const nodes = [...read.nodes.values()];
    expect(nodes.filter((n) => n.shape !== "more").length).toBeLessThanOrEqual(MERMAID_LIMITS.nodes);
    // Focus and neighbours never share a node: every arrow runs from Ui to Core.
    for (const a of read.arrows) {
      expect(read.nodes.get(a.from)!.boxes[0]).toBe("Ui");
      expect(read.nodes.get(a.to)!.boxes[0]).toBe("Core");
    }
    expect(read.marked.every((id) => read.nodes.get(id)!.boxes[0] === "Core")).toBe(true);
  });

  it("limits the arrows", () => {
    const nodes = Array.from({ length: 30 }, (_, k) => ({ key: `k${k}`, label: `T${k}`, idHint: `T${k}`, group: [], focus: false, shape: "type" as const }));
    const edges = nodes.flatMap((a, i) => nodes.filter((_, j) => j !== i).map((b, j) => ({ from: a.key, to: b.key, label: "use", uncertain: false, weight: i + j })));
    const text = mermaidFlowchart({ comments: [], nodes, edges, more: 0 });
    const read = readMermaid(text);
    expect(read.arrows).toHaveLength(MERMAID_LIMITS.edges);
    expect(read.comments).toContain(`${30 * 29 - MERMAID_LIMITS.edges} weaker arrows left out.`);
  });
});

describe("a way of the lens Path", () => {
  function chain(n: number): CityPackage {
    const types: TypeSpec[] = Array.from({ length: n }, (_, k) => ({ project: "App", ns: k < n / 2 ? "App.Front" : "App.Back", name: `S${k}` }));
    const edges: EdgeSpec[] = [];
    for (let k = 0; k + 1 < n; k++) edges.push([`App|${types[k]!.ns}.S${k}`, `App|${types[k + 1]!.ns}.S${k + 1}`, k === 1 ? "use" : "call", 1, k === 2]);
    return city(makeModel([{ name: "App" }], types, edges));
  }
  const ref = (n: number, k: number) => t(`App|${k < n / 2 ? "App.Front" : "App.Back"}.S${k}`);

  it("draws the stations in the order of the way, with the kind of each step, the ends marked", () => {
    const c = chain(5);
    const way = pathBetween(c, ref(5, 0), ref(5, 4)).ways[0]!;
    const read = readMermaid(mermaidFlowchart(wayDiagram(c, way)));
    expect(read.arrows.map((a) => `${read.nodes.get(a.from)!.label}>${read.nodes.get(a.to)!.label}:${a.words}${a.dotted ? "?" : ""}`).sort()).toEqual(["S0>S1:call", "S1>S2:use", "S2>S3:call?", "S3>S4:call"]);
    expect(read.marked.map((id) => read.nodes.get(id)!.label).sort()).toEqual(["S0", "S4"]);
    expect(read.nodes.get(idOfLabel(read, "S0"))!.boxes).toEqual(["App", "App.Front"]);
    expect(read.comments[0]).toBe("Way from S0 to S4, 4 steps. Arrows follow the way, dotted steps are uncertain.");
  });

  it("keeps the first and last stations of a long way and draws the middle as one node", () => {
    const n = 50;
    const c = chain(n);
    const way = pathBetween(c, ref(n, 0), ref(n, n - 1)).ways[0]!;
    expect(way.stations).toHaveLength(n);
    const read = readMermaid(mermaidFlowchart(wayDiagram(c, way)));
    expect(read.nodes.size).toBe(MERMAID_LIMITS.nodes);
    const middle = [...read.nodes].find(([, x]) => x.shape === "more")!;
    expect(middle[1].label).toBe("… 11 more stations");
    const labels = [...read.nodes.values()].map((x) => x.label);
    expect(labels).toContain("S0");
    expect(labels).toContain("S19");
    expect(labels).not.toContain("S20");
    expect(labels).toContain("S31");
    expect(labels).toContain("S49");
    // The way runs on through the middle: S19 → … → S31, both dotted.
    expect(read.arrows.filter((a) => a.from === middle[0] || a.to === middle[0]).map((a) => [read.nodes.get(a.from)!.label, read.nodes.get(a.to)!.label, a.dotted])).toEqual([
      ["S19", middle[1].label, true],
      [middle[1].label, "S31", true],
    ]);
  });
});

describe("every text is valid", () => {
  it("for every selection of a generated solution, and its projects", () => {
    const c = city(generateModel({ types: 600, seed: 11 }));
    const index = nodeIndex(c);
    let checked = 0;
    for (const [id, v] of index) {
      if (v % 7 !== 0) continue;
      const d = neighbourhoodDiagram(c, [id]);
      if (!d) continue;
      const text = mermaidFlowchart(d);
      expect(checkMermaid(text)).toEqual([]);
      expect([...readMermaid(text).nodes.values()].filter((n) => n.shape !== "more").length).toBeLessThanOrEqual(MERMAID_LIMITS.nodes);
      checked++;
    }
    expect(checked).toBeGreaterThan(50);
    expect(checkMermaid(mermaidFlowchart(projectsDiagram(c)!))).toEqual([]);
  });
});
