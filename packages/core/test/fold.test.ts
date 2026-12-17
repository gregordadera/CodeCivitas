/**
 * Pure data types folded into the building of their file (`fold.ts`, `konzept/19`, package B0e): what folds where,
 * what the city looks like folded, and that a C# city does not change.
 */
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  buildCity,
  checkCity,
  encodeCity,
  Flag,
  foldedRowsOf,
  foldedTypes,
  NodeKind,
  nodeIdIndex,
  normalizeModel,
  queryArcs,
  deriveModel,
  cityGraphFrom,
  MODEL_SCHEMA,
  type CityPackage,
  type Model,
  type TypeNode,
} from "../src/index.js";
import { generateModel } from "../../sample/src/generator.js";

const tsShop = JSON.parse(readFileSync(new URL("./fixtures/ts-shop/shop.model.json", import.meta.url), "utf8")) as Model;
const colorMixer = JSON.parse(readFileSync(new URL("../../server/test/fixtures/colormixer/ColorMixer.SelectionLab.model.json", import.meta.url), "utf8")) as Model;

interface Spec {
  id: string;
  kind?: TypeNode["kind"];
  nativeKind?: string;
  files: string[];
  ns?: string;
  outer?: string;
  complexity?: number;
  project?: string;
  /** Members: name, kind and complexity (absent: no code). */
  members?: [name: string, kind: "method" | "field", complexity?: number][];
}

/** A model of one package `p` (or more) in the form EcmaScope writes. */
function tsModel(specs: Spec[], edges: [string, string][] = []): Model {
  const projects = [...new Set(specs.map((s) => s.project ?? "p"))];
  return {
    schema: MODEL_SCHEMA,
    source: { provider: "test", solution: "ts" },
    projects: projects.map((p) => ({ id: `p:${p}`, name: p, path: `${p}/package.json`, folder: null, isTest: false, analyzed: true, language: "typescript" })),
    types: specs.map((s) => {
      const module = s.nativeKind === "module";
      return {
        id: `t:${s.project ?? "p"}|${s.id}`,
        project: `p:${s.project ?? "p"}`,
        ns: s.ns ?? "src",
        name: s.id.replace(/^.*[#/]/, ""),
        qualifiedName: `${s.project ?? "p"}|${s.id}`,
        kind: s.kind ?? (module || s.nativeKind === "namespace" ? "class" : "interface"),
        ...(s.nativeKind && s.nativeKind !== "interface" ? { nativeKind: s.nativeKind } : {}),
        access: "public",
        ...(module || s.nativeKind === "namespace" ? { modifiers: ["static"] } : {}),
        outer: s.outer ? `t:${s.project ?? "p"}|${s.outer}` : null,
        generated: false,
        files: s.files.map((path) => ({ path, start: 1, end: 10 })),
        metrics: { loc: module ? 10 : 2, members: 2, complexity: s.complexity ?? (module ? 3 : 0) },
      } as TypeNode;
    }),
    edges: edges.map(([from, to]) => ({ from: `t:p|${from}`, to: `t:p|${to}`, kind: "use" as const, count: 1 })),
    ...(specs.some((s) => s.members)
      ? {
          members: specs.flatMap((s) =>
            (s.members ?? []).map(([name, kind, complexity]) => ({
              id: `m:${s.project ?? "p"}|${s.id}.${name}(static)`,
              type: `t:${s.project ?? "p"}|${s.id}`,
              name,
              kind,
              nativeKind: kind === "method" ? "function" : "constant",
              access: "public" as const,
              modifiers: ["static"],
              file: 0,
              start: 1,
              end: 2,
              loc: 1,
              ...(complexity !== undefined ? { complexity } : {}),
            })),
          ),
        }
      : {}),
  } as Model;
}

function hostsOf(model: Model): Record<string, string | null> {
  const n = normalizeModel(model);
  const out: Record<string, string | null> = {};
  for (let t = 0; t < n.types.count; t++) {
    const h = n.types.foldHost[t]!;
    out[n.strings[n.types.id[t]!]!] = h < 0 ? null : n.strings[n.types.id[h]!]!;
  }
  return out;
}

function buildingIds(city: CityPackage): string[] {
  const out: string[] = [];
  for (let i = 0; i < city.nodeCount; i++) if (city.kind[i] === NodeKind.Building) out.push(city.strings[city.idRef[i]!]!);
  return out.sort();
}

describe("what folds where", () => {
  it("folds the data types of the shop into their module; classes, modules and a namespace with code stay", () => {
    expect(hostsOf(tsShop)).toEqual({
      "t:@shop/ui|src/button": null,
      "t:@shop/ui|src/button#ButtonProps": "t:@shop/ui|src/button",
      "t:@shop/web|app/(admin)/users/page": null,
      "t:@shop/web|app/(shop)/page": null,
      "t:@shop/web|app/layout": null,
      "t:@shop/web|next.config": null,
      "t:@shop/web|src/orders/order.service": null,
      "t:@shop/web|src/orders/order.service#OrderService": null,
      "t:@shop/web|src/orders/order.service#Pricing": null,
      "t:@shop/web|src/orders/status": null,
      "t:@shop/web|src/orders/status#Shipment": "t:@shop/web|src/orders/status",
      "t:@shop/web|src/orders/status#Status": "t:@shop/web|src/orders/status",
    });
  });

  it("follows the rules for nesting, code, files and districts", () => {
    const model = tsModel([
      { id: "src/a", nativeKind: "module", files: ["src/a.ts", "src/a.d.ts"] },
      { id: "src/a#Plain", files: ["src/a.ts"] },
      { id: "src/a#Alias", nativeKind: "type alias", files: ["src/a.ts"] },
      { id: "src/a#Color", kind: "enum", files: ["src/a.ts"] },
      { id: "src/a#Both", files: ["src/a.ts", "src/a.d.ts"] },
      { id: "src/a#WithCode", files: ["src/a.ts"], complexity: 2 },
      // declare global { interface Window } : a namespace of data, folded with what it holds
      { id: "src/a#[global]", nativeKind: "namespace", files: ["src/a.ts"] },
      { id: "src/a#[global].Window", files: ["src/a.ts"], outer: "src/a#[global]" },
      // a namespace with code stays; its data types fold into it
      { id: "src/a#Api", nativeKind: "namespace", files: ["src/a.ts"], complexity: 1 },
      { id: "src/a#Api.Options", files: ["src/a.ts"], outer: "src/a#Api" },
      // a namespace that holds a class stays, and so does the class
      { id: "src/a#Holder", nativeKind: "namespace", files: ["src/a.ts"] },
      { id: "src/a#Holder.Thing", kind: "class", files: ["src/a.ts"], outer: "src/a#Holder", complexity: 1 },
      // no module for the file, a module in another namespace, files of two modules
      { id: "src/lonely#Alone", files: ["src/lonely.d.ts"] },
      { id: "src/b", nativeKind: "module", files: ["src/b.ts"], ns: "src.other" },
      { id: "src/b#Elsewhere", files: ["src/b.ts"] },
      { id: "src/c", nativeKind: "module", files: ["src/c.ts"] },
      { id: "src/c#Split", files: ["src/c.ts", "src/a.ts"] },
      { id: "src/d", nativeKind: "module", files: ["src/d.ts"], project: "q" },
      { id: "src/d#OtherPackage", files: ["src/a.ts"], project: "q" },
    ]);
    const hosts = hostsOf(model);
    expect(hosts).toMatchObject({
      "t:p|src/a#Plain": "t:p|src/a",
      "t:p|src/a#Alias": "t:p|src/a",
      "t:p|src/a#Color": "t:p|src/a",
      "t:p|src/a#Both": "t:p|src/a",
      "t:p|src/a#WithCode": null,
      "t:p|src/a#[global]": "t:p|src/a",
      "t:p|src/a#[global].Window": "t:p|src/a",
      "t:p|src/a#Api": null,
      "t:p|src/a#Api.Options": "t:p|src/a#Api",
      "t:p|src/a#Holder": null,
      "t:p|src/a#Holder.Thing": null,
      "t:p|src/lonely#Alone": null,
      "t:p|src/b#Elsewhere": null,
      "t:p|src/c#Split": null,
      "t:q|src/d#OtherPackage": null,
    });
  });

  it("folds a namespace only when no member has code, whatever its metric says", () => {
    const model = tsModel([
      { id: "src/n", nativeKind: "module", files: ["src/n.ts"] },
      // declare namespace Api { function get(): void; const base: string } : signatures without a body
      { id: "src/n#Declared", nativeKind: "namespace", files: ["src/n.ts"], members: [["get", "method"], ["base", "field"]] },
      // a function with a body in a namespace, even where the type's metric says 0
      { id: "src/n#WithBody", nativeKind: "namespace", files: ["src/n.ts"], members: [["run", "method", 1]] },
      // the same, as the metric says it
      { id: "src/n#Counted", nativeKind: "namespace", files: ["src/n.ts"], complexity: 2, members: [["run", "method", 2]] },
      // an interface with an abstract method (complexity 0) is data
      { id: "src/n#Shape", files: ["src/n.ts"], members: [["area", "method", 0]] },
    ]);
    expect(hostsOf(model)).toMatchObject({
      "t:p|src/n#Declared": "t:p|src/n",
      "t:p|src/n#WithBody": null,
      "t:p|src/n#Counted": null,
      "t:p|src/n#Shape": "t:p|src/n",
    });
    // Without members only the metric tells: the namespace whose metric hides its code is then taken for data.
    expect(hostsOf({ ...model, members: undefined })["t:p|src/n#Counted"]).toBeNull();
  });

  it("finds nothing to fold in a C# model", () => {
    for (const model of [colorMixer, generateModel({ types: 800, seed: 3 })]) {
      const n = normalizeModel(model);
      expect(n.types.foldHost.every((h) => h < 0)).toBe(true);
    }
  });
});

describe("the folded city", () => {
  it("leaves a C# city the same, byte for byte, with and without the option", () => {
    for (const model of [colorMixer, generateModel({ types: 800, seed: 3 })]) {
      const plain = buildCity(model);
      const folded = buildCity(model, { fold: true });
      expect(folded.city.folded).toBeUndefined();
      expect(JSON.stringify(encodeCity(folded.city))).toBe(JSON.stringify(encodeCity(plain.city)));
      expect(JSON.stringify(folded.plan)).toBe(JSON.stringify(plain.plan));
      // With the plan of today, as it lies on disk: the same city and the same plan, landmarks and users included.
      const today = () => JSON.parse(JSON.stringify(plain.plan)) as typeof plain.plan;
      const again = buildCity(model, { plan: today() });
      const againFolded = buildCity(model, { plan: today(), fold: true });
      expect(againFolded.city.folded).toBeUndefined();
      expect(JSON.stringify(encodeCity(againFolded.city))).toBe(JSON.stringify(encodeCity(again.city)));
      expect(JSON.stringify(againFolded.plan)).toBe(JSON.stringify(again.plan));
    }
  });

  it("shows the shop without its data types and names them with their host", () => {
    const plain = buildCity(tsShop);
    const built = buildCity(tsShop, { fold: true });
    expect(checkCity(built.city)).toEqual([]);
    expect(buildingIds(plain.city)).toHaveLength(12);
    expect(buildingIds(built.city)).toEqual(buildingIds(plain.city).filter((id) => !/#(ButtonProps|Shipment|Status)$/.test(id)));
    const folded = foldedTypes(built.city).map((f) => [f.id, f.name, f.what, built.city.strings[built.city.idRef[f.host]!]]);
    expect([...folded].sort()).toEqual([
      ["t:@shop/ui|src/button#ButtonProps", "ButtonProps", "type alias", "t:@shop/ui|src/button"],
      ["t:@shop/web|src/orders/status#Shipment", "Shipment", "interface", "t:@shop/web|src/orders/status"],
      ["t:@shop/web|src/orders/status#Status", "Status", "enum", "t:@shop/web|src/orders/status"],
    ]);
    // Ordered by the node of the host.
    const hosts = foldedTypes(built.city).map((f) => f.host);
    expect(hosts).toEqual([...hosts].sort((a, b) => a - b));
    // The plan of the folded city knows only its buildings.
    expect(built.plan.ids.some((id) => id.endsWith("#Shipment"))).toBe(false);
    // Whoever holds a folded type by its ID finds its host.
    const index = nodeIdIndex(built.city);
    expect(built.city.strings[built.city.idRef[index.get("t:@shop/web|src/orders/status#Status")!]!]).toBe("t:@shop/web|src/orders/status");
    // The package travels with the column.
    expect(JSON.stringify(encodeCity(built.city))).toContain("folded");
  });

  it("is the same city for the same model and plan, whatever the row order", () => {
    const built = buildCity(tsShop, { fold: true });
    const reversed = buildCity({ ...tsShop, types: [...tsShop.types].reverse() }, { fold: true, plan: built.plan });
    expect(JSON.stringify(encodeCity(reversed.city))).toBe(JSON.stringify(encodeCity(built.city)));
  });

  it("gives a host one footprint more per folded type, its height stays", () => {
    const specs: Spec[] = [{ id: "src/types", nativeKind: "module", files: ["src/types.ts"] }];
    for (let i = 0; i < 30; i++) specs.push({ id: `src/types#T${i}`, files: ["src/types.ts"] });
    const model = tsModel(specs);
    const plain = buildCity(model);
    const built = buildCity(model, { fold: true });
    const hostOf = (city: CityPackage) => nodeIdIndex(city).get("t:p|src/types")!;
    const a = hostOf(plain.city);
    const b = hostOf(built.city);
    expect(built.city.lot[b * 4 + 2]!).toBeGreaterThan(plain.city.lot[a * 4 + 2]!);
    expect(built.city.height[b]).toBe(plain.city.height[a]);
    expect(buildingIds(built.city)).toEqual(["t:p|src/types"]);
  });

  it("hands a folded landmark to its host, which counts the users of its folded types", () => {
    const model = tsModel(
      [
        { id: "src/a", nativeKind: "module", files: ["src/a.ts"] },
        { id: "src/a#Data", files: ["src/a.ts"] },
        { id: "src/a#Other", files: ["src/a.ts"] },
        { id: "src/b", nativeKind: "module", files: ["src/b.ts"] },
        { id: "src/b#Props", files: ["src/b.ts"] },
        { id: "src/c", nativeKind: "module", files: ["src/c.ts"] },
        { id: "src/d", nativeKind: "module", files: ["src/d.ts"] },
        { id: "src/e", nativeKind: "module", files: ["src/e.ts"] },
      ],
      [
        ["src/b", "src/a#Data"],
        ["src/b#Props", "src/a#Data"],
        ["src/c", "src/a#Data"],
        ["src/b", "src/a#Other"],
        ["src/c", "src/a#Other"],
        ["src/c", "src/d"],
        ["src/b", "src/e"],
        // inside the file: no user of the building
        ["src/a", "src/a#Data"],
        ["src/a#Other", "src/a#Data"],
      ],
    );
    const at = (city: CityPackage, id: string) => {
      const i = nodeIdIndex(city).get(id)!;
      return { landmark: (city.flags[i]! & Flag.Landmark) !== 0, fanIn: city.fanIn![i]!, own: city.strings[city.idRef[i]!] === id };
    };
    const landmarks = (city: CityPackage) => {
      const out: string[] = [];
      for (let i = 0; i < city.nodeCount; i++) if (city.kind[i] === NodeKind.Building && city.flags[i]! & Flag.Landmark) out.push(city.strings[city.idRef[i]!]!);
      return out.sort();
    };
    const plain = buildCity(model).city;
    expect(at(plain, "t:p|src/a#Data")).toEqual({ landmark: true, fanIn: 5, own: true });
    expect(at(plain, "t:p|src/a")).toMatchObject({ landmark: false, fanIn: 0 });
    // Three landmarks, the most central: both data types of src/a and, of src/d and src/e, the first by name.
    expect(landmarks(plain)).toEqual(["t:p|src/a#Data", "t:p|src/a#Other", "t:p|src/d"]);
    const folded = buildCity(model, { fold: true }).city;
    // src/b and its Props count once, src/a and its own types not at all.
    expect(at(folded, "t:p|src/a")).toEqual({ landmark: true, fanIn: 2, own: true });
    expect(at(folded, "t:p|src/a#Data")).toMatchObject({ landmark: true, own: false });
    expect(at(folded, "t:p|src/b")).toMatchObject({ landmark: false, fanIn: 0 });
    // Both landmarks of src/a fall into one building: src/e takes the place left.
    expect(landmarks(folded)).toEqual(["t:p|src/a", "t:p|src/d", "t:p|src/e"]);
  });

  it("does not make a file of many small data types a landmark, and counts each of its users once", () => {
    // src/types holds 50 data types, each used by one module of its own; src/v uses five of them. Three modules are
    // used by eight modules each: they are the landmarks, folded or not. Summed up, the data types would outweigh them.
    const specs: Spec[] = [{ id: "src/types", nativeKind: "module", files: ["src/types.ts"] }];
    const edges: [string, string][] = [];
    for (let i = 0; i < 50; i++) {
      specs.push({ id: `src/types#T${i}`, files: ["src/types.ts"] }, { id: `src/u${i}`, nativeKind: "module", files: [`src/u${i}.ts`] });
      edges.push([`src/u${i}`, `src/types#T${i}`]);
    }
    specs.push({ id: "src/v", nativeKind: "module", files: ["src/v.ts"] });
    for (let i = 0; i < 5; i++) edges.push(["src/v", `src/types#T${i}`]);
    for (let i = 0; i < 8; i++) specs.push({ id: `src/w${i}`, nativeKind: "module", files: [`src/w${i}.ts`] });
    for (const s of ["s1", "s2", "s3"]) {
      specs.push({ id: `src/${s}`, nativeKind: "module", files: [`src/${s}.ts`] });
      for (let i = 0; i < 8; i++) edges.push([`src/w${i}`, `src/${s}`]);
    }
    const model = tsModel(specs, edges);
    const landmarks = (city: CityPackage) => {
      const out: string[] = [];
      for (let i = 0; i < city.nodeCount; i++) if (city.kind[i] === NodeKind.Building && city.flags[i]! & Flag.Landmark) out.push(city.strings[city.idRef[i]!]!);
      return out.sort();
    };
    const strong = ["t:p|src/s1", "t:p|src/s2", "t:p|src/s3"];
    expect(landmarks(buildCity(model).city)).toEqual(strong);
    const folded = buildCity(model, { fold: true }).city;
    expect(landmarks(folded)).toEqual(strong);
    // Its users: the 50 modules and src/v, which uses five of its types and counts once.
    expect(folded.fanIn![nodeIdIndex(folded).get("t:p|src/types")!]).toBe(51);
  });
});

describe("relations of the folded city", () => {
  const model = tsModel(
    [
      { id: "src/types", nativeKind: "module", files: ["src/types.ts"] },
      { id: "src/types#Song", files: ["src/types.ts"] },
      { id: "src/types#Album", files: ["src/types.ts"] },
      { id: "src/player", nativeKind: "module", files: ["src/player.ts"] },
      { id: "src/player#Player", kind: "class", files: ["src/player.ts"], complexity: 4 },
    ],
    [
      ["src/player#Player", "src/types#Song"],
      ["src/player#Player", "src/types#Album"],
      ["src/types#Song", "src/types#Album"],
      ["src/player", "src/player#Player"],
    ],
  );

  it("point to the host, one per pair, and none inside a building", () => {
    const built = buildCity(model, { fold: true });
    const graph = cityGraphFrom(built.city, built.derived);
    const index = nodeIdIndex(built.city);
    const types = index.get("t:p|src/types")!;
    const player = index.get("t:p|src/player#Player")!;
    const into = [...graph.inFrom.subarray(graph.inStart[types]!, graph.inStart[types + 1]!)];
    expect(into).toEqual([player]);
    expect(graph.inLocations[graph.inStart[types]!]).toBe(2);
    expect(graph.relations).toBe(2);
  });

  it("make the arcs of the server end at the host", () => {
    const built = buildCity(model, { fold: true });
    const derived = deriveModel(normalizeModel(model));
    const into = foldedRowsOf(built.city, derived.model);
    expect(into).not.toBeNull();
    const query = { from: ["t:p|src/player#Player"], depth: 1, direction: "out" as const, collapse: "building" as const };
    const plain = queryArcs(derived, query);
    expect(plain.arcs.map((a) => a.to).sort()).toEqual(["t:p|src/types#Album", "t:p|src/types#Song"]);
    const folded = queryArcs(derived, query, { foldedInto: into });
    expect(folded.arcs.map((a) => [a.to, a.count, a.edges])).toEqual([["t:p|src/types", 2, 2]]);
    // A folded type as the focus: its relations, drawn at its host; the one to its own file falls away.
    const focus = queryArcs(derived, { ...query, from: ["t:p|src/types#Song"], direction: "both" }, { foldedInto: into });
    expect(focus.arcs.map((a) => [a.from, a.to])).toEqual([["t:p|src/player#Player", "t:p|src/types"]]);
  });

  it("are those of V3: every file a building, only classes on their own", () => {
    // V3 of EcmaScope's probe A0 (`konzept/a0/README.md`): interfaces, enums, aliases and namespaces are storeys of
    // their file. For a model whose namespaces have no code, folding gives the same buildings and relations.
    const built = buildCity(tsShop, { fold: true });
    const graph = cityGraphFrom(built.city, built.derived);
    const v3Of = (id: string): string => {
      const t = tsShop.types.find((x) => x.id === id)!;
      if (t.kind === "class" && t.nativeKind !== "namespace") return id;
      if (t.nativeKind === "namespace" && (t.metrics.complexity ?? 0) > 0) return id; // the exception: a namespace with code
      return tsShop.types.find((x) => x.nativeKind === "module" && x.project === t.project && x.files[0]!.path === t.files[0]!.path)!.id;
    };
    const v3 = new Set<string>();
    for (const e of tsShop.edges) {
      const a = v3Of(e.from);
      const b = v3Of(e.to);
      if (a !== b) v3.add(`${a} -> ${b}`);
    }
    const shown = new Set<string>();
    const idOf = (node: number) => built.city.strings[built.city.idRef[node]!]!;
    for (let v = 0; v < built.city.nodeCount; v++) {
      for (let k = graph.inStart[v]!; k < graph.inStart[v + 1]!; k++) shown.add(`${idOf(graph.inFrom[k]!)} -> ${idOf(v)}`);
    }
    expect([...shown].sort()).toEqual([...v3].sort());
    expect(new Set(buildingIds(built.city))).toEqual(new Set(tsShop.types.map((t) => v3Of(t.id))));
  });
});
