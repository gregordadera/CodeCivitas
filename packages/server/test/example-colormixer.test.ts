/**
 * The example solution in `examples/ColorMixer.SelectionLab`: what a clone of the repository opens. Its plan (layer
 * rules and domain map in `ColorMixer.SelectionLab.aicb.json`), its zoning (`.codecivitas/zoning.json`) and the
 * bookmarks it shares (`.codecivitas/bookmarks.json`) must read
 * as the real readers read them, its tour must be one the server takes, and nothing in it may name a machine: no
 * absolute paths, user folders or e-mail addresses.
 */

import { mkdtempSync, readdirSync, readFileSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { matchDomainRule, matchLayerRule, modelRefExists, readLayerRules, type DomainRule, type Model } from "@codecivitas/core";
import { readLayerRulesFile, sidecarPathOf } from "@codecivitas/provider-aicb";
import { CityPlanning } from "../src/planning.js";
import { ModelStore } from "../src/store.js";
import { candidatesOf } from "../src/survey.js";
import { checkTourFolder, readTourFile } from "../src/tour-files.js";
import { readZoningFile, repositoryZoningSeed, zoningFileText } from "../src/zoning-file.js";
import { bookmarkFileText, readBookmarkFile, repositoryBookmarks } from "../src/bookmark-file.js";
import { BookmarkStore } from "../src/bookmarks.js";
import { zoningSnapshot, ZoningStore } from "../src/zoning.js";
import { validators } from "../../core/test/helpers.js";

const folder = fileURLToPath(new URL("../../../examples/ColorMixer.SelectionLab/", import.meta.url));
const solution = join(folder, "ColorMixer.SelectionLab.sln");
const P = "ColorMixer.SelectionLab";
const fixtureModel = fileURLToPath(new URL("./fixtures/colormixer/ColorMixer.SelectionLab.model.json", import.meta.url));

/**
 * Every file of the example as a clone holds it: build output, IDE folders and the agent's own worktrees
 * (`.claude/worktrees`, ignored by Git) left out.
 */
function filesOf(dir: string): string[] {
  const out: string[] = [];
  for (const name of readdirSync(dir)) {
    if (name === "bin" || name === "obj" || name === ".vs") continue;
    const full = join(dir, name);
    if (relative(folder, full).replace(/\\/g, "/") === ".claude/worktrees") continue;
    if (statSync(full).isDirectory()) out.push(...filesOf(full));
    else out.push(full);
  }
  return out;
}

describe("example ColorMixer.SelectionLab", () => {
  const files = filesOf(folder);
  const rel = (f: string) => relative(folder, f).replace(/\\/g, "/");

  it("holds the solution, its plan, the tour and the agent setup", () => {
    const names = files.map(rel);
    for (const name of [
      "ColorMixer.SelectionLab.sln",
      "ColorMixer.SelectionLab.aicb.json",
      ".codecivitas/tours/how-a-color-is-mixed.tour.json",
      ".codecivitas/zoning.json",
      ".codecivitas/bookmarks.json",
      ".mcp.json",
      ".codex/config.toml",
      "opencode.json",
      ".claude/skills/aicb-csharp-context/SKILL.md",
      ".agents/skills/aicb-csharp-context/SKILL.md",
      ".claude/settings.json",
      ".claude/hooks/aicb-symbol-guard.mjs",
      ".claude/hooks/aicb-skill-sync.mjs",
      ".claude/hooks/aicb-agent-trace.mjs",
      "README.md",
    ]) expect(names).toContain(name);
    for (const project of ["Contracts", "Core", "Application", "Infrastructure", "ConsoleApp"]) expect(names).toContain(`${P}.${project}/${P}.${project}.csproj`);
  });

  it("names no machine: no absolute paths, user folders, e-mail addresses or source-control servers", () => {
    const forbidden: [string, RegExp][] = [
      ["drive path", /\b[A-Za-z]:[\\/]/],
      ["Git Bash drive path", /(^|[\s"'`(])\/[a-z]\/[A-Za-z]/m],
      ["user folder", /[\\/](Users|home)[\\/]/i],
      ["e-mail address", /[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+\.[A-Za-z]{2,}/],
      ["source-control server", /dev\.azure\.com|visualstudio\.com|SccTeamFoundationServer|SccProjectName/i],
    ];
    // AICB's hook scripts, as `aicb init` writes them, name drive paths in comments and Windows defaults
    // (`C:\Program Files`): code, not this machine. User folders and e-mail addresses are checked there too.
    const shipped = (file: string) => rel(file).startsWith(".claude/hooks/");
    const hits: string[] = [];
    for (const file of files) {
      const text = readFileSync(file, "utf8");
      for (const [what, re] of forbidden) {
        if (shipped(file) && what.includes("drive path")) continue;
        if (re.test(text)) hits.push(`${rel(file)}: ${what}`);
      }
    }
    expect(hits).toEqual([]);
  });

  it("runs Claude Code's hooks from the project folder, wherever the clone lies", () => {
    const settings = JSON.parse(readFileSync(join(folder, ".claude/settings.json"), "utf8")) as { hooks: Record<string, { hooks: { command: string }[] }[]> };
    const commands = Object.values(settings.hooks).flatMap((groups) => groups.flatMap((g) => g.hooks.map((h) => h.command)));
    expect(commands.length).toBeGreaterThan(0);
    for (const command of commands) expect(command).toMatch(/^node "\$CLAUDE_PROJECT_DIR\/\.claude\/hooks\/aicb-[a-z-]+\.mjs"$/);
    expect(Object.keys(settings.hooks)).toEqual(expect.arrayContaining(["PreToolUse", "PostToolUse", "PostToolUseFailure", "PermissionDenied", "Stop", "SubagentStop"]));
  });

  it("starts AICB from the PATH in every agent's setup", () => {
    const mcp = JSON.parse(readFileSync(join(folder, ".mcp.json"), "utf8"));
    expect(mcp.mcpServers.aicb).toMatchObject({ command: "aicb", args: ["mcp"] });
    const opencode = JSON.parse(readFileSync(join(folder, "opencode.json"), "utf8"));
    expect(opencode.mcp.aicb.command).toEqual(["aicb", "mcp"]);
    expect(readFileSync(join(folder, ".codex/config.toml"), "utf8")).toMatch(/^\[mcp_servers\.aicb\]\r?\ncommand = "aicb"\r?\nargs = \["mcp"\]/);
  });

  it("gives every project its layer through the layer rules, as the provider reads them", () => {
    expect(sidecarPathOf(solution)).toBe(join(folder, "ColorMixer.SelectionLab.aicb.json"));
    const file = readLayerRulesFile(solution);
    expect(file.exists).toBe(true);
    const { rules, foreign } = readLayerRules(file.rules);
    expect(foreign).toEqual([]);
    const expected: [string, string][] = [
      ["Contracts", "Contracts"],
      ["Core.Services", "Domain"],
      ["Core.Models", "Domain"],
      ["Application.UseCases", "Application"],
      ["Infrastructure", "Infrastructure"],
      ["ConsoleApp", "Presentation"],
    ];
    for (const [ns, layer] of expected) {
      const project = `${P}.${ns.split(".")[0]}`;
      const i = matchLayerRule(rules, `${P}.${ns}`, project);
      expect(i, ns).toBeGreaterThanOrEqual(0);
      expect(rules[i]!.layer, ns).toBe(layer);
    }
  });

  it("gives every project its business area through the domain map", () => {
    const raw = JSON.parse(readFileSync(sidecarPathOf(solution), "utf8").replace(/^﻿/, "")) as { domainRules: DomainRule[] };
    const rules = raw.domainRules;
    const expected: [string, string][] = [
      ["Contracts", "Color mixing"],
      ["Core", "Color mixing"],
      ["Application", "Color mixing"],
      ["Infrastructure", "Presets and history"],
      ["ConsoleApp", "Demo"],
    ];
    for (const [project, domain] of expected) {
      const i = matchDomainRule(rules, `${P}.${project}`, `${P}.${project}`);
      expect(i, project).toBeGreaterThanOrEqual(0);
      expect(rules[i]!.domain, project).toBe(domain);
    }
  });

  it("has a tour the server reads without corrections and the schema takes", () => {
    const path = join(folder, ".codecivitas/tours/how-a-color-is-mixed.tour.json");
    const { tour, problems } = readTourFile(path);
    expect(problems).toEqual([]);
    expect(tour?.title).toBe("How a color is mixed");
    expect(tour?.stations).toHaveLength(8);
    expect(validators().tour(JSON.parse(readFileSync(path, "utf8")))).toBe(true);
  });

  /**
   * The fixture model carries no members: `tours check` against it names the member stations as not checked, never as
   * outdated (the methods are still in the code, e.g. ColorBlendCalculator.Blend).
   */
  it("passes the tour check against the fixture model, which has no member data", () => {
    const model = JSON.parse(readFileSync(fixtureModel, "utf8")) as Model;
    const check = checkTourFolder(folder, modelRefExists(model));
    expect(check.files).toHaveLength(1);
    const tour = check.files[0]!;
    expect(tour).toMatchObject({ name: "how-a-color-is-mixed", ok: true, outdated: [] });
    expect(tour.unchecked!.map((u) => u.station)).toEqual([2, 3, 4, 5, 6, 7]);
    expect(tour.unchecked!.find((u) => u.station === 6)!.members).toContain("ColorBlendCalculator.Blend");
  });

  /**
   * The zoning: what the start check would otherwise offer to plan. `fixtures/colormixer` holds the example's model as
   * AICB 0.5.600.1 exported it (members, analyses and the absolute solution path left out), so the candidates of the
   * planning come from the real reader.
   */
  it("brings its zoning: the server's reader takes it and it plans every district and type the start check would offer", () => {
    const read = readZoningFile(folder);
    expect(read.problem).toBeUndefined();
    expect(read.skipped).toBe(0);
    const entries = read.entries!;
    // It is what the export writes, byte for byte: no path, sorted, nothing lost.
    expect(readFileSync(join(folder, ".codecivitas/zoning.json"), "utf8")).toBe(zoningFileText(entries, P).text);
    expect(entries.every((e) => e.agent?.reason && !e.user)).toBe(true);

    const model = JSON.parse(readFileSync(fileURLToPath(new URL("./fixtures/colormixer/ColorMixer.SelectionLab.model.json", import.meta.url)), "utf8")) as Model;
    model.source.solution = solution;
    const store = new ModelStore(model, null);
    const zoning = ZoningStore.open(mkdtempSync(join(tmpdir(), "codecivitas-example-")), solution, { seed: repositoryZoningSeed(solution) });
    expect(zoning.fromRepository).toBe(true);
    const candidates = candidatesOf(store);
    expect(candidates.districts).toHaveLength(7);
    expect(candidates.types).toHaveLength(16);
    expect(new CityPlanning().state(store, zoning)).toMatchObject({ districts: 7, openDistricts: 0, types: 16, openTypes: 0 });
    // Every entry names a district or type of the model: nothing stale.
    const ids = new Set([...model.types.map((t) => t.id), ...candidates.districts.map((d) => d.id)]);
    expect(entries.filter((e) => !ids.has(e.target)).map((e) => e.target)).toEqual([]);
    // And the city follows it: the main use case is a hall at the square of its district.
    const snapshot = zoningSnapshot(zoning, model.types.map((t) => ({ id: t.id, name: t.name, qualifiedName: t.qualifiedName, kind: t.kind })))!;
    expect(snapshot.layout.types.get(`t:${P}.Application|${P}.Application.UseCases.MixColorUseCase`)).toMatchObject({ place: "square" });
    expect(snapshot.layout.districts.get(`~n:p:${P}.Core|${P}.Core.Models`)).toBe("core");
  });

  /** The bookmarks it shares: what a clone lists beside its own, as the server's reader reads them. */
  it("shares two bookmarks: the server's reader takes them, they name types of the model, and the store lists them", () => {
    const read = readBookmarkFile(folder, P);
    expect(read.problem).toBeUndefined();
    expect(read.skipped).toBe(0);
    const bookmarks = read.bookmarks!;
    expect(bookmarks.map((b) => [b.name, b.lens])).toEqual([
      ["Layers of the solution", "layers"],
      ["Mixing a color: the use case and its neighbours", "relations"],
    ]);
    // It is what the export writes, byte for byte: no path, no time, fields in their order.
    expect(readFileSync(join(folder, ".codecivitas/bookmarks.json"), "utf8")).toBe(bookmarkFileText([], bookmarks, P).text);
    const model = JSON.parse(readFileSync(fixtureModel, "utf8")) as Model;
    const ids = new Set(model.types.map((t) => t.id));
    expect(bookmarks.flatMap((b) => [...b.select, ...b.frame]).filter((id) => !ids.has(id))).toEqual([]);
    const store = BookmarkStore.open(mkdtempSync(join(tmpdir(), "codecivitas-example-")), solution, { shared: repositoryBookmarks(solution) });
    expect(store.list().map((b) => b.fromRepository)).toEqual([true, true]);
    expect(store.own()).toEqual([]);
  });
});
