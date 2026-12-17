import { describe, expect, it } from "vitest";
import {
  buildCity,
  buildFileTree,
  compareNatural,
  FILE_TREE_STRIDE,
  FileTreeFlag,
  FileTreeKind,
  fileTreePath,
  fileTreeRows,
  fileTreeRowsOf,
  MODEL_SCHEMA,
  NodeKind,
  NO_FILE_LABEL,
  normalizePath,
  OUTSIDE_LABEL,
  type FileTreeRow,
  type Model,
  type Project,
  type SourceSpan,
  type TypeNode,
} from "../src/index.js";
import { generateModel } from "../../sample/src/generator.js";
import { readJson } from "./helpers.js";

const KIND_NAMES = ["sln", "proj", "dir", "file", "type", "nofile", "outside"];

/** The tree as indented lines: kind, name, and for a type the index of its file. */
function outline(rows: FileTreeRow[]): string[] {
  const depth = (r: FileTreeRow): number => (r.parent < 0 ? 0 : 1 + depth(rows[r.parent]!));
  return rows.map((r) => `${"  ".repeat(depth(r))}${KIND_NAMES[r.kind]} ${r.name}${r.kind === FileTreeKind.Type ? ` [${r.file}]` : ""}${r.flags ? ` +${r.flags}` : ""}`);
}

function project(name: string, path = `src/${name}/${name}.csproj`, folder: string | null = null): Project {
  return { id: `p:${name}`, name, path, folder, isTest: false, analyzed: true };
}

function type(projectName: string, name: string, files: (string | SourceSpan)[], extra: Partial<TypeNode> = {}): TypeNode {
  return {
    id: `t:${projectName}|Acme.${extra.outer ? `${extra.outer.split(".").pop()}.` : ""}${name}`,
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

function model(projects: Project[], types: TypeNode[], sourceFiles: Model["source"]["files"] = undefined): Model {
  return { schema: MODEL_SCHEMA, source: { provider: "test", solution: "Acme.sln", ...(sourceFiles ? { files: sourceFiles } : {}) }, projects, types, edges: [] };
}

describe("the file tree", () => {
  it("lists folders before files, by name as the Explorer sorts them, below each project's own folder", () => {
    const m = model(
      [project("Billing"), project("Api")],
      [
        type("Billing", "Item10", ["src/Billing/Items/Item10.cs"]),
        type("Billing", "Item2", ["src/Billing/Items/Item2.cs"]),
        type("Billing", "invoice", ["src/Billing/invoice.cs"]),
        type("Billing", "Order", ["src/Billing/Order.cs"]),
        type("Billing", "Zeta", ["src/Billing/Zeta/Zeta.cs"]),
        type("Api", "Program", ["src/Api/Program.cs"]),
      ],
    );
    const tree = buildFileTree(m);
    expect(tree.rows.length).toBe(FILE_TREE_STRIDE * fileTreeRows(tree).length);
    expect(outline(fileTreeRows(tree))).toEqual([
      "proj Api",
      "  file Program.cs",
      "    type Program [0]",
      "proj Billing",
      "  dir Items",
      "    file Item2.cs",
      "      type Item2 [0]",
      "    file Item10.cs",
      "      type Item10 [0]",
      "  dir Zeta",
      "    file Zeta.cs",
      "      type Zeta [0]",
      "  file invoice.cs",
      "    type invoice [0]",
      "  file Order.cs",
      "    type Order [0]",
    ]);
    const rows = fileTreeRows(tree);
    expect(rows.find((r) => r.name === "Billing")).toMatchObject({ kind: FileTreeKind.Project, id: "p:Billing", dir: "src/Billing" });
    expect(tree).toMatchObject({ types: 6, typeRows: 6, files: 6 });
  });

  it("puts a partial type under each of its files, with the index of that file", () => {
    const m = model(
      [project("Billing")],
      [type("Billing", "Invoice", ["src/Billing/Invoice.cs", "src/Billing/Invoice.Print.cs", "src/Billing/Generated/Invoice.g.cs"].map((path, i) => ({ path, start: 1, end: 5, ...(i === 2 ? { generated: true } : {}) })))],
    );
    const tree = buildFileTree(m);
    const rows = fileTreeRows(tree);
    expect(outline(rows)).toEqual([
      "proj Billing",
      "  dir Generated",
      "    file Invoice.g.cs +1",
      "      type Invoice [2]",
      "  file Invoice.cs",
      "    type Invoice [0]",
      "  file Invoice.Print.cs",
      "    type Invoice [1]",
    ]);
    expect(fileTreeRowsOf(rows, "t:Billing|Acme.Invoice").map((r) => r.file)).toEqual([2, 0, 1]);
    expect(tree).toMatchObject({ types: 1, typeRows: 3, files: 3 });
  });

  it("nests a type under its outer type in the same file, in source order", () => {
    const outer = type("Billing", "Invoice", [{ path: "src/Billing/Invoice.cs", start: 1, end: 50 }, { path: "src/Billing/Invoice.More.cs", start: 1, end: 20 }]);
    const inner = type("Billing", "Line", [{ path: "src/Billing/Invoice.cs", start: 30, end: 40 }], { outer: outer.id, id: "t:Billing|Acme.Invoice.Line" });
    const first = type("Billing", "Note", [{ path: "src/Billing/Invoice.cs", start: 10, end: 20 }], { outer: outer.id, id: "t:Billing|Acme.Invoice.Note" });
    // Nested twice: under the nearest outer type of the file.
    const deep = type("Billing", "Part", [{ path: "src/Billing/Invoice.cs", start: 32, end: 35 }], { outer: inner.id, id: "t:Billing|Acme.Invoice.Line.Part" });
    // Its outer type is not in this file: directly under the file.
    const away = type("Billing", "Away", [{ path: "src/Billing/Away.cs", start: 1, end: 5 }], { outer: outer.id, id: "t:Billing|Acme.Invoice.Away" });
    const after = type("Billing", "Helper", [{ path: "src/Billing/Invoice.cs", start: 60, end: 70 }]);
    const rows = fileTreeRows(buildFileTree(model([project("Billing")], [after, deep, inner, outer, first, away])));
    expect(outline(rows)).toEqual([
      "proj Billing",
      "  file Away.cs",
      "    type Away [0]",
      "  file Invoice.cs",
      "    type Invoice [0]",
      "      type Note [0]",
      "      type Line [0]",
      "        type Part [0]",
      "    type Helper [0]",
      "  file Invoice.More.cs",
      "    type Invoice [1]",
    ]);
  });

  it("keeps types without a source file in a group of their project, and files outside the project folder in another", () => {
    const m = model(
      [project("Billing"), project("Tests", "tests/Tests/Tests.csproj", "Testing/Unit")],
      [
        type("Billing", "Invoice", ["src/Billing/Invoice.cs"]),
        type("Billing", "Shared", ["src/Shared/Common/Shared.cs"]),
        type("Billing", "Linked", ["../Other/Linked.cs"]),
        type("Billing", "Regex_1", [], { generated: true }),
        type("Billing", "Regex_0", [], { generated: true }),
        type("Tests", "AutoGeneratedProgram", ["C:/Users/someone/.nuget/packages/test.sdk/1.0.0/build/Program.cs"]),
      ],
    );
    const rows = fileTreeRows(buildFileTree(m));
    expect(outline(rows)).toEqual([
      "sln Testing",
      "  sln Unit",
      "    proj Tests",
      `      outside ${OUTSIDE_LABEL}`,
      "        dir C:/Users/someone/.nuget/packages/test.sdk/1.0.0/build",
      "          file Program.cs",
      "            type AutoGeneratedProgram [0]",
      "proj Billing",
      "  file Invoice.cs",
      "    type Invoice [0]",
      `  outside ${OUTSIDE_LABEL}`,
      "    dir ../Other",
      "      file Linked.cs",
      "        type Linked [0]",
      "    dir src/Shared/Common",
      "      file Shared.cs",
      "        type Shared [0]",
      `  nofile ${NO_FILE_LABEL}`,
      "    type Regex_0 [-1]",
      "    type Regex_1 [-1]",
    ]);
    expect(fileTreePath(rows, rows.findIndex((r) => r.name === "Linked.cs"))).toBe("../Other/Linked.cs");
    expect(fileTreePath(rows, rows.findIndex((r) => r.name === "Invoice.cs"))).toBe("src/Billing/Invoice.cs");
    expect(fileTreePath(rows, rows.findIndex((r) => r.name === "Invoice"))).toBeNull();
  });

  it("nests a code-behind file under its markup file, and lists a markup class without one there", () => {
    const m = model(
      [project("App")],
      [
        type("App", "MainWindow", ["src/App/Views/MainWindow.xaml.cs"], { markupFile: "src/App/Views/MainWindow.xaml" }),
        type("App", "Index", [], { markupFile: "src/App/Pages/Index.razor" }),
        type("App", "Counter", ["src/App/Pages/Counter.razor.cs"], { markupFile: "src/App/Pages/Counter.razor" }),
      ],
    );
    const rows = fileTreeRows(buildFileTree(m));
    expect(outline(rows)).toEqual([
      "proj App",
      "  dir Pages",
      "    file Counter.razor +2",
      "      file Counter.razor.cs",
      "        type Counter [0]",
      "    file Index.razor +2",
      "      type Index [-1]",
      "  dir Views",
      "    file MainWindow.xaml +2",
      "      file MainWindow.xaml.cs",
      "        type MainWindow [0]",
    ]);
    // A nested code-behind file still has its own path.
    expect(fileTreePath(rows, rows.findIndex((r) => r.name === "Counter.razor.cs"))).toBe("src/App/Pages/Counter.razor.cs");
  });

  it("nests the template of a component under its code file, as editors nest an Angular component", () => {
    const dir = "apps/admin/src/app/orders";
    const m = model(
      [project("admin", "apps/admin/package.json")],
      [
        type("admin", "order-list.component", [{ path: `${dir}/order-list.component.ts`, start: 1, end: 14 }]),
        type("admin", "OrderListComponent", [
          { path: `${dir}/order-list.component.ts`, start: 4, end: 14 },
          { path: `${dir}/order-list.component.html`, start: 1, end: 8 },
        ]),
        type("admin", "order.service", [{ path: `${dir}/order.service.ts`, start: 1, end: 9 }]),
      ],
    );
    const rows = fileTreeRows(buildFileTree(m));
    expect(outline(rows)).toEqual([
      "proj admin",
      "  dir src",
      "    dir app",
      "      dir orders",
      "        file order-list.component.ts",
      "          file order-list.component.html",
      "            type OrderListComponent [1]",
      "          type order-list.component [0]",
      "          type OrderListComponent [0]",
      "        file order.service.ts",
      "          type order.service [0]",
    ]);
    // The nested template still has its own path, and the type a row in each of its files.
    expect(fileTreePath(rows, rows.findIndex((r) => r.name === "order-list.component.html"))).toBe(`${dir}/order-list.component.html`);
    expect(fileTreeRowsOf(rows, "t:admin|Acme.OrderListComponent").map((r) => r.file).sort()).toEqual([0, 1]);
  });

  it("leaves a template where it lies when it is in another folder, shared by two components, or the only file", () => {
    const app = "apps/admin/src/app";
    const m = model(
      [project("admin", "apps/admin/package.json")],
      [
        // templateUrl: "../shared/list.html"
        type("admin", "OrdersComponent", [{ path: `${app}/orders/orders.component.ts`, start: 3, end: 9 }, { path: `${app}/shared/list.html`, start: 1, end: 5 }]),
        // Two components with one templateUrl.
        type("admin", "AComponent", [{ path: `${app}/pair/a.component.ts`, start: 3, end: 9 }, { path: `${app}/pair/pair.html`, start: 1, end: 4 }]),
        type("admin", "BComponent", [{ path: `${app}/pair/b.component.ts`, start: 3, end: 9 }, { path: `${app}/pair/pair.html`, start: 1, end: 4 }]),
        type("admin", "Page", [{ path: `${app}/page.html`, start: 1, end: 3 }]),
      ],
    );
    expect(outline(fileTreeRows(buildFileTree(m)))).toEqual([
      "proj admin",
      "  dir src",
      "    dir app",
      "      dir orders",
      "        file orders.component.ts",
      "          type OrdersComponent [0]",
      "      dir pair",
      "        file a.component.ts",
      "          type AComponent [0]",
      "        file b.component.ts",
      "          type BComponent [0]",
      "        file pair.html",
      "          type AComponent [1]",
      "          type BComponent [1]",
      "      dir shared",
      "        file list.html",
      "          type OrdersComponent [1]",
      "      file page.html",
      "        type Page [0]",
    ]);
  });

  it("keeps a markup file of .NET as it was, beside a template rule that does not touch it", () => {
    const m = model(
      [project("App")],
      [type("App", "MainWindow", ["src/App/Views/MainWindow.xaml.cs", "src/App/Views/MainWindow.g.cs"], { markupFile: "src/App/Views/MainWindow.xaml" })],
    );
    expect(outline(fileTreeRows(buildFileTree(m)))).toEqual([
      "proj App",
      "  dir Views",
      "    file MainWindow.g.cs",
      "      type MainWindow [1]",
      "    file MainWindow.xaml +2",
      "      file MainWindow.xaml.cs",
      "        type MainWindow [0]",
    ]);
  });

  it("lists files the analysis read that declare no type, and nothing it did not read", () => {
    const m = model(
      [project("Billing"), project("Billing.Inner", "src/Billing/Inner/Billing.Inner.csproj")],
      [type("Billing", "Invoice", ["src/Billing/Invoice.cs"])],
      [
        { path: "src/Billing/Invoice.cs", hash: "x" },
        { path: "src/Billing/GlobalUsings.cs", hash: "x" },
        { path: "src/Billing/Inner/AssemblyInfo.cs", hash: "x" },
        { path: "build/Shared.cs", hash: "x" },
        { path: "../../.nuget/packages/x/Program.cs", hash: "x", external: true },
      ],
    );
    const rows = fileTreeRows(buildFileTree(m));
    expect(outline(rows)).toEqual([
      "proj Billing",
      "  file GlobalUsings.cs +4",
      "  file Invoice.cs",
      "    type Invoice [0]",
      "proj Billing.Inner",
      "  file AssemblyInfo.cs +4",
      "outside (other source files)",
      "  dir build",
      "    file Shared.cs +4",
    ]);
    expect(rows.filter((r) => r.kind === FileTreeKind.File && r.flags! & FileTreeFlag.NoTypes)).toHaveLength(3);
  });

  it("holds every building of the city, for the shop example and a generated solution", () => {
    const shop = readJson<Model>("schema/examples/shop.model.json");
    const generated = generateModel({ types: 600, seed: 7 });
    for (const m of [shop, generated]) {
      const tree = buildFileTree(m);
      const ids = new Set(fileTreeRows(tree).filter((r) => r.kind === FileTreeKind.Type).map((r) => r.id));
      const { city } = buildCity(m);
      for (let i = 0; i < city.nodeCount; i++) if (city.kind[i] === NodeKind.Building) expect(ids.has(city.strings[city.idRef[i]!]!)).toBe(true);
      expect(tree.types).toBe(m.types.length);
      // Every string is used once, and the same model gives the same tree.
      expect(new Set(tree.strings).size).toBe(tree.strings.length);
      expect(buildFileTree(m)).toEqual(tree);
      // Parents come before their children.
      for (const r of fileTreeRows(tree)) expect(r.parent).toBeLessThan(r.index);
    }
  });
});

describe("helpers of the file tree", () => {
  it("normalises paths", () => {
    expect(normalizePath("a\\b/./c/../d")).toBe("a/b/d");
    expect(normalizePath("../../x/y.cs")).toBe("../../x/y.cs");
    expect(normalizePath("/abs/x.cs")).toBe("/abs/x.cs");
  });

  it("sorts names as the Explorer does", () => {
    const names = ["item10.cs", "Item2.cs", "item1.cs", "b.cs", "A.cs", "Item02.cs", "_x.cs"];
    expect([...names].sort(compareNatural)).toEqual(["_x.cs", "A.cs", "b.cs", "item1.cs", "Item02.cs", "Item2.cs", "item10.cs"]);
  });
});
