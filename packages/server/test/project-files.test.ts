import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { checkModel, type Model, type Project } from "@codecivitas/core";
import {
  diskFiles,
  findRepositoryRoot,
  normalizePath,
  readProjectFiles,
  withProjectFiles,
  type SolutionFiles,
} from "../src/project-files.js";
import { parseXml, XmlError } from "../src/xml.js";

const fixture = fileURLToPath(new URL("./fixtures/abroad/", import.meta.url));

function project(name: string, path: string): Project {
  return { id: `p:${name}`, name, path, folder: "src", isTest: false, analyzed: true };
}

/** The projects of the fixture solution, plus one whose file is gone and one outside the solution folder. */
function abroadModel(): Model {
  return {
    schema: "codecivitas.model/0.1",
    source: { provider: "test", solution: "Abroad.slnx" },
    projects: [
      project("App", "src/App/App.csproj"),
      project("Lib", "src/Lib/Lib.csproj"),
      project("Broken", "src/Broken/Broken.csproj"),
      project("Old", "src/Old/Old.csproj"),
      project("Gone", "src/Gone/Gone.csproj"),
      project("Far", "../Far/Far.csproj"),
    ],
    types: [],
    edges: [],
  };
}

/**
 * Files in memory; records every path asked for, to prove nothing outside is touched. `existing`: files that are only
 * there for `exists` (projects outside the solution), `repo`: the repository root relative to the solution.
 */
function memoryFiles(
  files: Record<string, string>,
  { root = "C:/work/sol", repo = "", existing = [] as string[] } = {},
): SolutionFiles & { asked: string[]; checked: string[] } {
  const asked: string[] = [];
  const checked: string[] = [];
  const keyed = new Map(Object.entries(files).map(([k, v]) => [k.toLowerCase(), v]));
  const there = new Set([...keyed.keys(), ...existing.map((e) => e.toLowerCase())]);
  const above = (path: string) => normalizePath(path).split("/").filter((p) => p === "..").length > (repo === "" ? 0 : repo.split("/").length);
  return {
    asked,
    checked,
    root: repo,
    read(path) {
      asked.push(path);
      return above(path) ? null : (keyed.get(path.toLowerCase()) ?? null);
    },
    stat(path) {
      asked.push(path);
      if (above(path)) return "outside";
      return keyed.has(path.toLowerCase()) ? "file" : "missing";
    },
    exists(path) {
      checked.push(path);
      return there.has(path.replaceAll("\\", "/").toLowerCase()) ? "file" : "missing";
    },
    relative(absolute) {
      const a = absolute.replaceAll("\\", "/");
      if (!a.toLowerCase().startsWith("c:/")) return null;
      const from = root.split("/");
      const to = a.split("/");
      let i = 0;
      while (i < from.length && i < to.length && from[i]!.toLowerCase() === to[i]!.toLowerCase()) i++;
      return [...from.slice(i).map(() => ".."), ...to.slice(i)].join("/");
    },
  };
}

describe("parseXml", () => {
  it("reads elements, attributes, text, entities, comments and CDATA", () => {
    const root = parseXml('\uFEFF<?xml version="1.0"?>\n<!-- c --><Project a="1 &amp; 2" b=\'x\'><V>&lt;3&#33;</V><C><![CDATA[a<b]]></C><E/></Project>');
    expect(root.name).toBe("Project");
    expect(root.attrs).toEqual({ a: "1 & 2", b: "x" });
    expect(root.children.map((c) => [c.name, c.text])).toEqual([["V", "<3!"], ["C", "a<b"], ["E", ""]]);
  });

  it("refuses what is not well formed", () => {
    for (const bad of ["<a><b></a>", "<a>", "<a/><b/>", "<a>x & y</a>", "text", "<a b=1/>", "", "<a></b>"]) {
      expect(() => parseXml(bad), bad).toThrow(XmlError);
    }
  });

  it("reads a large file in linear time", () => {
    const body = Array.from({ length: 20_000 }, (_, i) => `<PackageReference Include="P${i}" Version="1.0.${i}" />`).join("\n");
    const started = performance.now();
    const root = parseXml(`<Project><ItemGroup>${body}</ItemGroup></Project>`);
    expect(root.children[0]!.children).toHaveLength(20_000);
    expect(performance.now() - started).toBeLessThan(2000);
  });
});

describe("normalizePath", () => {
  it("folds backslashes, dots and climbs, and keeps what lies above", () => {
    expect(normalizePath("src\\App\\..\\lib\\.\\LIB.csproj")).toBe("src/lib/LIB.csproj");
    expect(normalizePath("src/../../x/y.csproj")).toBe("../x/y.csproj");
    expect(normalizePath("./a//b/")).toBe("a/b");
  });
});

/** The fixture inside the solution folder only, whatever repository it lies in. */
const fixtureFiles = () => diskFiles(fixture, { repositoryRoot: null });

describe("readProjectFiles on the fixture solution", () => {
  const { references, analysis, report } = readProjectFiles(abroadModel(), fixtureFiles());
  const of = (name: string) => references.get(`p:${name}`)!;

  it("reads packages with central versions, overrides, imports, Directory.Build.props and conditions", () => {
    expect(of("App").packages).toEqual([
      // The import stands above the ItemGroup in Directory.Build.props.
      { name: "Meziantou.Analyzer", version: "2.0.180", via: "build/common.props" },
      { name: "Microsoft.SourceLink.GitHub", version: "8.0.0", central: true, via: "Directory.Build.props" },
      { name: "Serilog", version: "3.1.1", central: true },
      { name: "Newtonsoft.Json", version: "12.0.1" },
      { name: "System.ValueTuple", version: "4.5.0", conditional: true },
      { name: "Nerdbank.GitVersioning", version: "3.6.143", central: true, via: "Directory.Packages.props" },
    ]);
  });

  it("expands properties in versions, honours Remove, and ignores items inside targets", () => {
    const names = of("Lib").packages.map((p) => p.name);
    expect(names).not.toContain("Meziantou.Analyzer");
    expect(of("Lib").packages.find((p) => p.name === "Polly")).toEqual({ name: "Polly", version: "8.4.0" });
    expect(of("Old").packages.map((p) => p.name)).not.toContain("NotEvaluated");
  });

  it("reads packages.config beside an old-style project", () => {
    expect(of("Old").packages.filter((p) => p.via === "src/Old/packages.config")).toEqual([
      { name: "log4net", version: "2.0.15", via: "src/Old/packages.config" },
      { name: "Newtonsoft.Json", version: "12.0.3", via: "src/Old/packages.config" },
    ]);
  });

  it("tells projects of the solution (backslashes, other case) from outside ones, found and missing", () => {
    expect(of("App").outsideProjects).toEqual([
      { name: "Shared.Contracts", path: "shared/Shared.Contracts/Shared.Contracts.csproj", found: true },
      { name: "Legacy.Core", path: "src/Legacy.Core/Legacy.Core.csproj", found: false },
      // Outside the solution folder: checked for existence only, and it is not there.
      { name: "Far.Away", path: "../../Elsewhere/Far.Away.csproj", found: false },
    ]);
    expect(of("Old").outsideProjects).toEqual([
      { name: "Shared.Contracts", path: "shared/Shared.Contracts/Shared.Contracts.csproj", found: true, conditional: true },
    ]);
  });

  it("finds assemblies whose file is missing, and leaves package folders and framework assemblies alone", () => {
    expect(of("Lib").unresolved).toEqual([{ kind: "assembly", name: "Foo", path: "old/Foo.dll", reason: "fileMissing" }]);
    expect(of("Old").unresolved).toEqual([{ kind: "assembly", name: "Gone", path: "libs/Gone.dll", reason: "fileMissing" }]);
  });

  it("skips broken, missing and outside project files and counts what it could not see", () => {
    expect(report.notRead.map((n) => [n.name, n.reason])).toEqual([
      ["Broken", "broken"],
      ["Gone", "missing"],
      ["Far", "outside"],
    ]);
    expect(report.notRead[0]!.detail).toMatch(/does not match/);
    expect(analysis).toMatchObject({ version: 1, source: "rule", by: "projectFiles", notRead: ["p:Broken", "p:Gone", "p:Far"] });
    // xunit's central version, System.ValueTuple, the ProjectReference in Choose: each element once.
    expect(analysis.conditional).toBe(3);
    // $(ThirdPartyDir) in Old; Far.Away outside the folder is checked now.
    expect(analysis.notChecked).toBe(1);
    expect(report).toMatchObject({ projects: 6, read: 3, outsideProjects: 4, unresolved: 2, brokenImports: [], root: "", filesAbove: 0 });
    expect(analysis.limits?.[1]).toMatch(/inside the solution directory only/);
    expect(report.packages).toBe(8);
    expect(report.files).toBe(8);
  });

  it("without a repository root, never reads above the solution directory and only checks the outside project", () => {
    const files = fixtureFiles();
    const asked: string[] = [];
    const checked: string[] = [];
    const spy: SolutionFiles = {
      root: files.root,
      read: (p) => (asked.push(p), files.read(p)),
      stat: (p) => (asked.push(p), files.stat(p)),
      exists: (p) => (checked.push(p), files.exists(p)),
      relative: (a) => files.relative(a),
    };
    readProjectFiles(abroadModel(), spy);
    expect(asked.length).toBeGreaterThan(5);
    expect(asked.filter((p) => p.startsWith("..") || p.startsWith("/") || /^[a-z]:/i.test(p))).toEqual([]);
    expect(checked).toContain("../../Elsewhere/Far.Away.csproj");
    expect(asked.filter((p) => /Far\.Away|Shared\.Contracts|Legacy\.Core|\.dll$/i.test(p))).toEqual([]);
    expect(files.stat("../outside.props")).toBe("outside");
    expect(files.read("src/../../outside.props")).toBeNull();
  });
});

describe("readProjectFiles: special cases", () => {
  it("follows GetPathOfFileAbove to the parent props and stays inside the solution directory", () => {
    const files = memoryFiles({
      "Directory.Build.props": '<Project><ItemGroup><PackageReference Include="Root.Analyzer" Version="1.0.0" /></ItemGroup></Project>',
      "src/Directory.Build.props":
        "<Project><Import Project=\"$([MSBuild]::GetPathOfFileAbove('Directory.Build.props', '$(MSBuildThisFileDirectory)../'))\" />" +
        '<ItemGroup><PackageReference Include="Src.Analyzer" Version="2.0.0" /></ItemGroup></Project>',
      "src/A/A.csproj":
        '<Project Sdk="Microsoft.NET.Sdk"><ItemGroup>' +
        '<ProjectReference Include="C:\\work\\sol\\src\\B\\B.csproj" />' +
        '<ProjectReference Include="C:\\work\\other\\X\\X.csproj" />' +
        '<ProjectReference Include="D:\\far\\Y.csproj" />' +
        '<ProjectReference Include="$(Unknown)\\Z.csproj" />' +
        "</ItemGroup></Project>",
      "src/B/B.csproj": "<Project />",
    }, { existing: ["../other/X/X.csproj"] });
    const model: Model = { ...abroadModel(), projects: [project("A", "src\\A\\A.csproj")] };
    const { references, analysis } = readProjectFiles(model, files);
    const a = references.get("p:A")!;
    expect(a.packages.map((p) => `${p.name} ${p.via}`)).toEqual(["Root.Analyzer Directory.Build.props", "Src.Analyzer src/Directory.Build.props"]);
    expect(a.outsideProjects).toEqual([
      { name: "B", path: "src/B/B.csproj", found: true },
      { name: "X", path: "../other/X/X.csproj", found: true },
      // Another drive: checked as written, the model keeps only the file name.
      { name: "Y", path: "Y.csproj", found: false },
    ]);
    // $(Unknown) only.
    expect(analysis.notChecked).toBe(1);
    expect(files.asked.filter((p) => p.startsWith(".."))).toEqual([]);
    expect(files.checked).toEqual(["src/B/B.csproj", "../other/X/X.csproj", "D:\\far\\Y.csproj"]);
  });

  it("leaves central versions and global references alone when central package management is off", () => {
    const files = memoryFiles({
      "Directory.Packages.props":
        '<Project><ItemGroup><PackageVersion Include="Serilog" Version="3.1.1" /><GlobalPackageReference Include="Nerdbank.GitVersioning" Version="3.6.143" /></ItemGroup></Project>',
      "A/A.csproj": '<Project><ItemGroup><PackageReference Include="Serilog" /></ItemGroup></Project>',
    });
    const { references } = readProjectFiles({ ...abroadModel(), projects: [project("A", "A/A.csproj")] }, files);
    expect(references.get("p:A")!.packages).toEqual([{ name: "Serilog" }]);
  });

  it("merges central versions of two levels when the file name is not quoted (as large solutions write it)", () => {
    const files = memoryFiles({
      "Directory.Packages.props":
        "<Project><PropertyGroup><ManagePackageVersionsCentrally>true</ManagePackageVersionsCentrally></PropertyGroup>" +
        '<ItemGroup><PackageVersion Include="Serilog" Version="4.4.0" /><GlobalPackageReference Include="StyleCop.Analyzers" Version="1.2.0-beta.556" /></ItemGroup></Project>',
      "tests/Directory.Packages.props":
        '<Project><Import Project="$([MSBuild]::GetPathOfFileAbove(Directory.Packages.props, $(MSBuildThisFileDirectory)..))" />' +
        '<ItemGroup><PackageVersion Include="Moq" Version="4.20.72" /></ItemGroup></Project>',
      "tests/T/T.csproj": '<Project><ItemGroup><PackageReference Include="Moq" /><PackageReference Include="Serilog" /></ItemGroup></Project>',
    });
    const { references } = readProjectFiles({ ...abroadModel(), projects: [project("T", "tests/T/T.csproj")] }, files);
    expect(references.get("p:T")!.packages).toEqual([
      { name: "Moq", version: "4.20.72", central: true },
      { name: "Serilog", version: "4.4.0", central: true },
      { name: "StyleCop.Analyzers", version: "1.2.0-beta.556", central: true, via: "Directory.Packages.props" },
    ]);
  });

  it("reads a default value of a property, the one condition that is evaluated", () => {
    const files = memoryFiles({
      "A/A.csproj":
        "<Project><PropertyGroup>" +
        "<IcuVersion Condition=\"'$(IcuVersion)' == ''\">72.1.0.3</IcuVersion>" +
        "<IcuVersion Condition=\"'$(IcuVersion)' == ''\">0.0.0</IcuVersion>" +
        "<Other Condition=\"'$(Configuration)' == 'Debug'\">1.0.0</Other>" +
        "</PropertyGroup><ItemGroup>" +
        '<PackageReference Include="Icu" Version="$(IcuVersion)" /><PackageReference Include="Other" Version="$(Other)" />' +
        "</ItemGroup></Project>",
    });
    const { references } = readProjectFiles({ ...abroadModel(), projects: [project("A", "A/A.csproj")] }, files);
    expect(references.get("p:A")!.packages).toEqual([
      { name: "Icu", version: "72.1.0.3" },
      { name: "Other", version: "$(Other)" },
    ]);
  });

  it("reports a broken shared file and keeps reading the project", () => {
    const files = memoryFiles({
      "Directory.Build.props": "<Project><ItemGroup></Project>",
      "A/A.csproj": '<Project><ItemGroup><PackageReference Include="Serilog" Version="3.1.1" /></ItemGroup></Project>',
    });
    const { references, report } = readProjectFiles({ ...abroadModel(), projects: [project("A", "A/A.csproj")] }, files);
    expect(references.get("p:A")!.packages).toEqual([{ name: "Serilog", version: "3.1.1" }]);
    expect(report.brokenImports).toEqual(["Directory.Build.props"]);
  });
});

/**
 * A solution two folders below a repository root, built at run time (a real `.git` cannot be checked in):
 *
 *   top/Directory.Build.props            above the repository root: never read
 *   top/far/Far.csproj                   an outside project above the root: only checked
 *   top/repo/.git                        folder, or a file as in a worktree
 *   top/repo/Directory.Packages.props    central versions above the solution
 *   top/repo/common.props                imported by the project file
 *   top/repo/sibling/Directory.Build.props   beside the way up: never looked at
 *   top/repo/lib/Ext/Ext.csproj, lib/Ext.dll outside the solution, present: only checked
 *   top/repo/apps/sol/src/A/A.csproj     the project of the solution
 */
function repositoryTree(gitAsFile = false): { top: string; solution: string } {
  const top = mkdtempSync(join(tmpdir(), "codecivitas-repo-"));
  const put = (path: string, text: string) => {
    mkdirSync(dirname(join(top, path)), { recursive: true });
    writeFileSync(join(top, path), text);
  };
  put("Directory.Build.props", '<Project><ItemGroup><PackageReference Include="Above.Root" Version="9.9.9" /></ItemGroup></Project>');
  put("far/Far.csproj", "<Project />");
  if (gitAsFile) put("repo/.git", "gitdir: ../elsewhere/.git/worktrees/repo\n");
  else mkdirSync(join(top, "repo/.git"), { recursive: true });
  put(
    "repo/Directory.Packages.props",
    "<Project><PropertyGroup><ManagePackageVersionsCentrally>true</ManagePackageVersionsCentrally></PropertyGroup>" +
      '<Import Project="..\\Directory.Build.props" />' +
      '<ItemGroup><PackageVersion Include="Serilog" Version="4.0.0" /><PackageVersion Include="Polly" Version="8.5.0" /></ItemGroup></Project>',
  );
  put("repo/common.props", '<Project><ItemGroup><PackageReference Include="Repo.Analyzer" Version="1.0.0" /></ItemGroup></Project>');
  put("repo/sibling/Directory.Build.props", '<Project><ItemGroup><PackageReference Include="Sibling" Version="1.0.0" /></ItemGroup></Project>');
  // Broken on purpose: were it opened, the reader would say so.
  put("repo/lib/Ext/Ext.csproj", "<Project><ItemGroup></Project>");
  put("repo/lib/Ext.dll", "not a real assembly");
  put(
    "repo/apps/sol/src/A/A.csproj",
    '<Project Sdk="Microsoft.NET.Sdk"><Import Project="..\\..\\..\\..\\common.props" /><ItemGroup>' +
      '<PackageReference Include="Serilog" /><PackageReference Include="Polly" /><PackageReference Include="Unknown.Package" />' +
      '<ProjectReference Include="..\\..\\..\\..\\lib\\Ext\\Ext.csproj" />' +
      '<ProjectReference Include="..\\..\\..\\..\\lib\\Gone\\Gone.csproj" />' +
      '<ProjectReference Include="..\\..\\..\\..\\..\\far\\Far.csproj" />' +
      '<ProjectReference Include="..\\..\\..\\..\\..\\far\\Missing.csproj" />' +
      '<Reference Include="Ext"><HintPath>..\\..\\..\\..\\lib\\Ext.dll</HintPath></Reference>' +
      '<Reference Include="Lost"><HintPath>..\\..\\..\\..\\lib\\Lost.dll</HintPath></Reference>' +
      "</ItemGroup></Project>",
  );
  return { top, solution: join(top, "repo/apps/sol") };
}

describe("readProjectFiles up to the repository root", () => {
  const model = (): Model => ({ ...abroadModel(), projects: [project("A", "src/A/A.csproj")] });

  /** diskFiles with every path recorded: read and stat may open, exists only asks whether the file is there. */
  function recorded(solution: string, options?: Parameters<typeof diskFiles>[1]) {
    const files = diskFiles(solution, options);
    const opened: string[] = [];
    const checked: string[] = [];
    const spy: SolutionFiles = {
      root: files.root,
      read: (p) => (opened.push(p), files.read(p)),
      stat: (p) => (opened.push(p), files.stat(p)),
      exists: (p) => (checked.push(p), files.exists(p)),
      relative: (a) => files.relative(a),
    };
    return { spy, opened, checked };
  }

  it("finds the root by its .git folder, reads central versions and imports there, and nothing above it", () => {
    const { solution } = repositoryTree();
    const { spy, opened, checked } = recorded(solution);
    expect(spy.root).toBe("../..");
    const { references, analysis, report } = readProjectFiles(model(), spy);
    const a = references.get("p:A")!;
    expect(a.packages).toEqual([
      { name: "Repo.Analyzer", version: "1.0.0", via: "../../common.props" },
      { name: "Serilog", version: "4.0.0", central: true },
      { name: "Polly", version: "8.5.0", central: true },
      { name: "Unknown.Package" },
    ]);
    expect(report).toMatchObject({ root: "../..", files: 3, filesAbove: 2, brokenImports: [] });
    expect(analysis.limits?.[1]).toContain("up to the repository root ../..");

    // Read or stat: only the project, the shared files on the way up and their imports, never above the root.
    expect(opened.every((p) => normalizePath(p).split("/").filter((x) => x === "..").length <= 2)).toBe(true);
    expect(opened.filter((p) => /sibling|Ext|Gone|Far|Missing|Lost/i.test(p))).toEqual([]);
    expect(new Set(opened.filter((p) => p.startsWith("..")))).toEqual(
      new Set(["../Directory.Build.props", "../../Directory.Build.props", "../Directory.Packages.props", "../../Directory.Packages.props", "../../common.props", "../Directory.Build.targets", "../../Directory.Build.targets"]),
    );
    // The import of ../Directory.Build.props from the root climbs above it and is left out.
    expect(a.packages.map((p) => p.name)).not.toContain("Above.Root");
    expect(checked.sort()).toEqual(["../../../far/Far.csproj", "../../../far/Missing.csproj", "../../lib/Ext.dll", "../../lib/Ext/Ext.csproj", "../../lib/Gone/Gone.csproj", "../../lib/Lost.dll"]);
  });

  it("checks outside projects and assemblies for existence: present, missing, also above the root", () => {
    const { solution } = repositoryTree();
    const { references, analysis } = readProjectFiles(model(), diskFiles(solution));
    const a = references.get("p:A")!;
    expect(a.outsideProjects).toEqual([
      { name: "Ext", path: "../../lib/Ext/Ext.csproj", found: true },
      { name: "Gone", path: "../../lib/Gone/Gone.csproj", found: false },
      { name: "Far", path: "../../../far/Far.csproj", found: true },
      { name: "Missing", path: "../../../far/Missing.csproj", found: false },
    ]);
    expect(a.unresolved).toEqual([{ kind: "assembly", name: "Lost", path: "../../lib/Lost.dll", reason: "fileMissing" }]);
    expect(analysis.notChecked).toBeUndefined();
  });

  it("takes a .git file (a worktree) as the root too, and keeps to the solution folder when told so", () => {
    const { top, solution } = repositoryTree(true);
    expect(findRepositoryRoot(solution)).toBe(join(top, "repo"));
    expect(diskFiles(solution).root).toBe("../..");
    const inside = diskFiles(solution, { repositoryRoot: null });
    expect(inside.root).toBe("");
    expect(inside.stat("../../Directory.Packages.props")).toBe("outside");
    const { references, report } = readProjectFiles(model(), inside);
    expect(report.root).toBe("");
    expect(references.get("p:A")!.packages.map((p) => p.name)).toEqual(["Serilog", "Polly", "Unknown.Package"]);
    // A root beside the solution folder is not one.
    expect(diskFiles(solution, { repositoryRoot: join(top, "repo/sibling") }).root).toBe("");
  });

  it("refuses paths above the root, as written and after following links", () => {
    const { solution } = repositoryTree();
    const files = diskFiles(solution);
    expect(files.stat("../../Directory.Packages.props")).toBe("file");
    expect(files.stat("../../../Directory.Build.props")).toBe("outside");
    expect(files.read("src/../../../../Directory.Build.props")).toBeNull();
    expect(files.read("../../common.props")).toContain("Repo.Analyzer");
  });
});

describe("withProjectFiles", () => {
  it("adds the fields to the model, only where there is something, and the result passes checkModel", () => {
    const { model, report } = withProjectFiles(abroadModel(), fixtureFiles());
    expect(report).not.toBeNull();
    const byName = new Map(model.projects.map((p) => [p.name, p]));
    expect(byName.get("App")!.packages?.length).toBe(6);
    expect(byName.get("App")!.unresolved).toBeUndefined();
    expect(byName.get("Broken")!.packages).toBeUndefined();
    expect(model.analyses?.references?.by).toBe("projectFiles");
    expect(checkModel(model).filter((i) => i.level === "error")).toEqual([]);
    expect(checkModel(model).map((i) => i.code)).not.toContain("references-without-analysis");
  });

  it("keeps what the provider delivered", () => {
    const fromProvider = abroadModel();
    fromProvider.analyses = { references: { version: 1, source: "fact", by: "aicb" } };
    fromProvider.projects[0]!.packages = [{ name: "Exact", version: "1.2.3", resolved: "1.2.3" }];
    const kept = withProjectFiles(fromProvider, fixtureFiles());
    expect(kept.report).toBeNull();
    expect(kept.model).toBe(fromProvider);

    const onlyFields = abroadModel();
    onlyFields.projects[1]!.unresolved = [{ kind: "project", name: "X", reason: "loadFailed" }];
    expect(withProjectFiles(onlyFields, fixtureFiles()).model).toBe(onlyFields);
  });

  it("claims nothing when not one project file can be read", () => {
    const sourcesOnly: Model = { ...abroadModel(), projects: [project("Gone", "src/Gone/Gone.csproj"), project("Far", "../Far/Far.csproj")] };
    const { model, report } = withProjectFiles(sourcesOnly, fixtureFiles());
    expect(model).toBe(sourcesOnly);
    expect(report).toMatchObject({ read: 0, notRead: [{ name: "Gone", reason: "missing" }, { name: "Far", reason: "outside" }] });
  });

  it("does not mutate the model it is given", () => {
    const input = abroadModel();
    const before = JSON.stringify(input);
    withProjectFiles(input, fixtureFiles());
    expect(JSON.stringify(input)).toBe(before);
  });
});
