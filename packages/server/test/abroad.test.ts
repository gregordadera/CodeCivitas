import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it } from "vitest";
import type { Model, TypeNode } from "@codecivitas/core";
import { abroadLook } from "../src/abroad-look.js";
import { CodeCivitasServer } from "../src/app.js";
import { ModelStore } from "../src/store.js";

const fixture = fileURLToPath(new URL("./fixtures/abroad/", import.meta.url));

function type(project: string): TypeNode {
  return {
    id: `t:${project}|${project}.Main`,
    project: `p:${project}`,
    ns: project,
    name: "Main",
    qualifiedName: `${project}.Main`,
    kind: "class",
    access: "public",
    outer: null,
    generated: false,
    files: [{ path: `src/${project}/Main.cs`, start: 1, end: 20 }],
    metrics: { loc: 20, members: 2 },
  };
}

/** The fixture solution as a provider without references would export it. */
function fixtureModel(): Model {
  const names = ["App", "Lib", "Broken", "Old"];
  return {
    schema: "codecivitas.model/0.1",
    source: { provider: "test", solution: join(fixture, "Abroad.slnx") },
    projects: names.map((n) => ({ id: `p:${n}`, name: n, path: `src/${n}/${n}.csproj`, folder: "src", isTest: false, analyzed: true })),
    types: names.map(type),
    edges: [{ from: "t:App|App.Main", to: "t:Lib|Lib.Main", kind: "call", count: 2 }],
  };
}

const servers: CodeCivitasServer[] = [];
afterEach(async () => {
  await Promise.all(servers.splice(0).map((s) => s.close()));
});

describe("references in the model store", () => {
  it("reads the project files when the solution directory is known", () => {
    const store = new ModelStore(fixtureModel(), fixture);
    expect(store.projectFiles).toMatchObject({ projects: 4, read: 3, packages: 8 });
    expect(store.projectFiles!.ms).toBeGreaterThanOrEqual(0);
    expect(store.model.projects.find((p) => p.name === "App")!.packages?.length).toBe(6);
    expect(store.model.analyses?.references?.source).toBe("rule");
  });

  it("does nothing without a solution directory, when switched off, or when the provider gave them", () => {
    expect(new ModelStore(fixtureModel(), null).model.analyses?.references).toBeUndefined();
    expect(new ModelStore(fixtureModel(), fixture, { projectFiles: false }).projectFiles).toBeNull();
    const exact = fixtureModel();
    exact.analyses = { references: { version: 1, source: "fact", by: "aicb" } };
    exact.projects[0]!.packages = [{ name: "Serilog", version: "3.*", resolved: "3.1.1" }];
    const store = new ModelStore(exact, fixture);
    expect(store.projectFiles).toBeNull();
    expect(store.model.projects[0]!.packages).toEqual([{ name: "Serilog", version: "3.*", resolved: "3.1.1" }]);
    expect(store.model.projects[1]!.packages).toBeUndefined();
  });

  it("keeps working when the solution directory does not exist", () => {
    const store = new ModelStore(fixtureModel(), join(fixture, "no-such-dir"));
    expect(store.projectFiles).toBeNull();
    expect(store.model.analyses?.references).toBeUndefined();
  });
});

/** The fixture lies in this repository; whether a `.git` is found above it depends on the checkout, so both are allowed. */
const fromTheProjectFiles = String.raw`\(from the project files( up to the repository root (\.\.\/)*\.\.)?, approximate\)`;

describe("abroadLook", () => {
  it("says in one short line how much lies beyond the solution, and how to get the list", () => {
    const store = new ModelStore(fixtureModel(), fixture);
    expect(abroadLook(store.model, store.projectFiles)).toEqual([
      "Abroad: 8 packages, 3 outside projects (2 missing), 2 unresolved (from the project files, approximate); call codecivitas_look with abroad: true for the list.",
    ]);
  });

  it("says what lies beyond the solution in at most four lines when asked, largest first", () => {
    const store = new ModelStore(fixtureModel(), fixture);
    const lines = abroadLook(store.model, store.projectFiles, { full: true });
    expect(lines).toHaveLength(4);
    expect(lines[0]).toMatch(
      new RegExp(
        `^Abroad ${fromTheProjectFiles}: 8 packages in 3 of 4 projects; most used Microsoft\\.SourceLink\\.GitHub \\(3 projects\\), Nerdbank\\.GitVersioning \\(3\\), Meziantou\\.Analyzer \\(2\\), Newtonsoft\\.Json \\(2\\), Serilog \\(2\\) and 3 more\\.$`,
      ),
    );
    expect(lines.slice(1)).toEqual([
      "3 projects outside the solution (1 found, 2 missing): Far.Away = ../../Elsewhere/Far.Away.csproj (missing, used by App); Legacy.Core = src/Legacy.Core/Legacy.Core.csproj (missing, used by App); Shared.Contracts = shared/Shared.Contracts/Shared.Contracts.csproj (found, used by 2 projects).",
      "2 unresolved references: Lib -> old/Foo.dll (file missing); Old -> libs/Gone.dll (file missing).",
      "1 project file not read (Broken: broken XML); 3 entries under a condition not evaluated; 1 reference behind a property or not accessible, not checked.",
    ]);
  });

  it("names the repository root it read up to", () => {
    const report = { ...new ModelStore(fixtureModel(), fixture).projectFiles!, root: "../.." };
    const m = fixtureModel();
    m.analyses = { references: { version: 1, source: "rule", by: "projectFiles" } };
    m.projects[0]!.packages = [{ name: "Serilog" }];
    const lines = abroadLook(m, report, { full: true });
    expect(lines[0]).toBe("Abroad (from the project files up to the repository root ../.., approximate): 1 package in 1 of 4 projects; most used Serilog (1 project).");
    expect(lines.at(-1)).toContain("1 package reference without a version (none found up to the repository root ../..)");
    expect(abroadLook(m, { ...report, root: "" }, { full: true }).at(-1)).toContain(
      "1 package reference without a version (no repository root above the solution folder, so central versions above it are not read)",
    );
  });

  it("names the provider when it gave the references, and says nothing without them", () => {
    const m = fixtureModel();
    expect(abroadLook(m, null)).toEqual([]);
    expect(abroadLook(m, null, { full: true })).toEqual([]);
    m.analyses = { references: { version: 1, source: "fact", by: "aicb", notRead: ["p:Broken"] } };
    // Nothing beyond the solution: no short line.
    expect(abroadLook(m, null)).toEqual([]);
    m.projects[0]!.packages = [{ name: "Serilog", version: "3.1.1" }];
    m.projects[1]!.unresolved = [{ kind: "project", name: "Legacy.Core", reason: "loadFailed", message: "The project file could not be loaded." }];
    expect(abroadLook(m, null)).toEqual(["Abroad: 1 package, 0 outside projects, 1 unresolved (from aicb); call codecivitas_look with abroad: true for the list."]);
    expect(abroadLook(m, null, { full: true })).toEqual([
      "Abroad (from aicb): 1 package in 1 of 4 projects; most used Serilog (1 project).",
      "1 unresolved reference: Lib -> Legacy.Core (failed to load: The project file could not be loaded.).",
      "References of 1 project unknown (Broken).",
    ]);
    m.projects[0]!.packages = [];
    expect(abroadLook(m, null, { full: true })[0]).toBe("Abroad (from aicb): no packages.");
    m.analyses.references!.by = "projectFiles";
    m.analyses.references!.source = "rule";
    m.projects[0]!.packages = [{ name: "Serilog" }, { name: "Polly" }];
    expect(abroadLook(m, null, { full: true }).at(-1)).toBe(
      "References of 1 project unknown (Broken); 2 package references without a version (none found in the files read).",
    );
  });
});

describe("look with a solution that references the world", () => {
  it("adds the short line, the full lines on request, and names no absolute path", async () => {
    const dir = mkdtempSync(join(tmpdir(), "codecivitas-abroad-"));
    // Among the server's own model files, as an export for the solution would be: a model file elsewhere may not use
    // the folder of a solution it names (security-files.test.ts).
    const modelPath = join(dir, ".home", "models", "abroad.model.json");
    mkdirSync(join(dir, ".home", "models"), { recursive: true });
    writeFileSync(modelPath, JSON.stringify(fixtureModel()));
    const app = new CodeCivitasServer({ home: join(dir, ".home"), openBrowser: false, pollMs: 50 });
    servers.push(app);
    const opened = await app.open(modelPath);
    expect(opened.status.state).toBe("ready");
    const short = (await app.look()).text;
    expect(short).toContain("Abroad: 8 packages, 3 outside projects (2 missing), 2 unresolved (from the project files, approximate); call codecivitas_look with abroad: true for the list.");
    expect(short).not.toContain("Lib -> old/Foo.dll");
    const full = (await app.look(undefined, { abroad: true })).text;
    expect(full).toMatch(new RegExp(`Abroad ${fromTheProjectFiles}: 8 packages`));
    expect(full).toContain("Lib -> old/Foo.dll (file missing)");
    expect(full).not.toContain("call codecivitas_look with abroad");
    for (const text of [short, full]) {
      expect(text).not.toContain(fixture.replace(/[\\/]$/, ""));
      expect(text).not.toMatch(/(^|[\s(=])[A-Za-z]:[\\/]/m);
    }
  });
});
