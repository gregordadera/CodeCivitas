import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { findSolutions, MAX_SUBFOLDERS, type Entry, type ListDir } from "../src/find.js";

/** A folder tree in memory: paths with a trailing slash are folders. */
function tree(paths: string[]): ListDir {
  const norm = (p: string) => p.replace(/\\/g, "/").replace(/^\.\/?/, "").replace(/\/$/, "");
  return (dir) => {
    const at = norm(dir);
    const entries = new Map<string, Entry>();
    for (const p of paths) {
      const base = at === "" ? "" : `${at}/`;
      if (!p.startsWith(base) || p === base) continue;
      const rest = p.slice(base.length);
      const slash = rest.indexOf("/");
      const name = slash < 0 ? rest : rest.slice(0, slash);
      entries.set(name, { name, directory: slash >= 0 });
    }
    return entries.size > 0 || at === "" ? [...entries.values()] : null;
  };
}

describe("findSolutions", () => {
  it("takes the one solution of the folder", () => {
    expect(findSolutions(".", tree(["Shop.sln", "README.md", "src/Shop.Core/Shop.Core.csproj"]))).toEqual({ kind: "one", path: "Shop.sln" });
  });

  it("lists several, sorted, and does not look further down", () => {
    expect(findSolutions(".", tree(["b.slnx", "A.sln", "src/Other.sln"]))).toEqual({ kind: "many", paths: ["A.sln", "b.slnx"] });
  });

  it("treats a .sln and a .slnx of the same name as one solution and takes the .slnx", () => {
    expect(findSolutions(".", tree(["Shop.sln", "Shop.slnx"]))).toEqual({ kind: "one", path: "Shop.slnx", twin: "Shop.sln" });
    expect(findSolutions(".", tree(["Shop.SLN", "shop.slnx", "Tools.sln"]))).toEqual({ kind: "many", paths: ["shop.slnx", "Tools.sln"] });
  });

  it("looks one level down when the folder has none", () => {
    expect(findSolutions(".", tree(["README.md", "src/Shop.sln", "docs/"]))).toEqual({ kind: "one", path: "src/Shop.sln" });
    expect(findSolutions(".", tree(["src/Shop.sln", "tools/Build.slnx"]))).toEqual({ kind: "many", paths: ["src/Shop.sln", "tools/Build.slnx"] });
  });

  it("passes over build output, packages and hidden folders, and stops at one level", () => {
    const list = tree(["bin/Old.sln", "obj/x.sln", "node_modules/y.sln", ".git/z.sln", "packages/p.sln", "src/deep/Deep.sln"]);
    expect(findSolutions(".", list)).toEqual({ kind: "none", models: [] });
  });

  it("names model files of the folder when there is no solution", () => {
    expect(findSolutions(".", tree(["Shop-1a2b.model.json", "data.json"]))).toEqual({ kind: "none", models: ["Shop-1a2b.model.json"] });
  });

  it("looks into at most MAX_SUBFOLDERS folders", () => {
    const many = Array.from({ length: MAX_SUBFOLDERS + 5 }, (_, i) => `d${String(i).padStart(4, "0")}/`);
    expect(findSolutions(".", tree([...many, `d${String(MAX_SUBFOLDERS + 2).padStart(4, "0")}/Late.sln`]))).toEqual({ kind: "none", models: [] });
  });

  it("takes the solution, not a filter beside it, and names the filters", () => {
    expect(findSolutions(".", tree(["Roslyn.slnx", "Compilers.slnf", "Ide.slnf"]))).toEqual({ kind: "one", path: "Roslyn.slnx", filters: ["Compilers.slnf", "Ide.slnf"] });
    expect(findSolutions(".", tree(["Shop.sln", "Shop.slnx", "Core.SLNF"]))).toEqual({ kind: "one", path: "Shop.slnx", twin: "Shop.sln", filters: ["Core.SLNF"] });
    expect(findSolutions(".", tree(["src/Shop.sln", "src/Core.slnf", "tools/x.txt"]))).toEqual({ kind: "one", path: "src/Shop.sln", filters: ["src/Core.slnf"] });
  });

  it("opens a filter where there is no solution, and lists several to choose from", () => {
    expect(findSolutions(".", tree(["Compilers.slnf", "README.md"]))).toEqual({ kind: "one", path: "Compilers.slnf" });
    expect(findSolutions(".", tree(["b.slnf", "a.slnf"]))).toEqual({ kind: "many", paths: ["a.slnf", "b.slnf"] });
    expect(findSolutions(".", tree(["src/Compilers.slnf"]))).toEqual({ kind: "one", path: "src/Compilers.slnf" });
    // Several solutions: the filters are offered with them.
    expect(findSolutions(".", tree(["A.sln", "B.sln", "A.Core.slnf"]))).toEqual({ kind: "many", paths: ["A.sln", "B.sln", "A.Core.slnf"] });
    // A filter in the folder itself comes before a solution one level down.
    expect(findSolutions(".", tree(["Part.slnf", "src/Whole.sln"]))).toEqual({ kind: "one", path: "Part.slnf" });
  });

  it("survives a folder it cannot read", () => {
    expect(findSolutions(".", () => null)).toEqual({ kind: "none", models: [] });
  });
});

describe("findSolutions on disk", () => {
  let dir = "";
  afterEach(() => {
    if (dir) rmSync(dir, { recursive: true, force: true });
  });

  it("finds the solution in a real folder", () => {
    dir = mkdtempSync(join(tmpdir(), "cc-find-"));
    mkdirSync(join(dir, "src"));
    writeFileSync(join(dir, "src", "Shop.slnx"), "<Solution />");
    writeFileSync(join(dir, "README.md"), "");
    expect(findSolutions(dir)).toEqual({ kind: "one", path: "src/Shop.slnx" });
    writeFileSync(join(dir, "Root.sln"), "");
    expect(findSolutions(dir)).toEqual({ kind: "one", path: "Root.sln" });
  });
});
