/**
 * `codecivitas validate`: the command line, what it finds in files of every format, how it says it (text and JSON),
 * its exit codes, and the command itself (when the package is built).
 */

import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { parseArgs } from "../src/args.js";
import { helpText } from "../src/text.js";
import { dataFilesBelow, validateFiles, VALIDATE_EXIT, ValidateUsageError, validationJson, validationText } from "../src/validate.js";

const pkgDir = fileURLToPath(new URL("..", import.meta.url));
const root = fileURLToPath(new URL("../../../", import.meta.url));
const examples = join(root, "schema", "examples");
const built = existsSync(join(pkgDir, "dist", "cli.js")) && existsSync(join(pkgDir, "dist", "schema", "model-0.1.schema.json"));
const terminal = { interactive: true };

const temp = () => mkdtempSync(join(tmpdir(), "codecivitas-validate-"));
const write = (dir: string, name: string, data: unknown): string => {
  const path = join(dir, name);
  writeFileSync(path, typeof data === "string" ? data : JSON.stringify(data));
  return path;
};
const shop = () => JSON.parse(readFileSync(join(examples, "shop.model.json"), "utf8")) as Record<string, any>;

describe("codecivitas validate: the command line", () => {
  it("takes files and its four options", () => {
    expect(parseArgs(["validate", "a.model.json"], terminal)).toEqual({ kind: "validate", files: ["a.model.json"], strict: false, json: false });
    expect(parseArgs(["validate", "a.scene.json", "b.tour.json", "--strict", "--json", "--model", "app.model.json"], terminal)).toEqual({
      kind: "validate",
      files: ["a.scene.json", "b.tour.json"],
      strict: true,
      json: true,
      model: "app.model.json",
    });
    expect(parseArgs(["validate", "a.model.json", "--result", "answer.json"], terminal)).toMatchObject({ kind: "validate", result: "answer.json" });
  });

  it("says what is wrong with a call", () => {
    for (const [args, message] of [
      [["validate"], /needs the files to check/],
      [["validate", "a.model.json", "--no-browser"], /--no-browser does not go with "codecivitas validate"/],
      [["validate", "a.model.json", "b.model.json", "--result", "r.json"], /--result/],
      [["--strict"], /--strict goes with "codecivitas validate"/],
      [["Shop.sln", "--result", "r.json"], /--result goes with "codecivitas validate"/],
    ] as const) {
      expect(parseArgs([...args], terminal), args.join(" ")).toMatchObject({ kind: "error", message: expect.stringMatching(message) });
    }
    // A folder named validate is still opened with ./validate.
    expect(parseArgs(["./validate"], terminal)).toMatchObject({ kind: "open", target: "./validate" });
    expect(helpText("1.0.0", { platform: "linux", viaNpx: false })).toContain("codecivitas validate <file>... [--strict] [--json] [--model <file>] [--result <file>]");
  });
});

describe("codecivitas validate: the files", () => {
  it("passes every example of the repository under --strict, the others checked against the shop model", async () => {
    const files = dataFilesBelow(examples);
    expect(files.length).toBeGreaterThanOrEqual(15);
    // The guide for providers shows these files to copy and says to check with --strict: not even a warning.
    const run = await validateFiles(files, { cwd: examples, strict: true });
    expect(run.files.flatMap((f) => f.findings.filter((x) => x.level !== "info").map((x) => `${f.file}: ${x.code} ${x.path}`))).toEqual([]);
    expect(run.files.filter((f) => !f.ok).map((f) => f.file)).toEqual([]);
    expect(run.errors).toBe(0);
    expect(run.ok).toBe(true);
    expect(new Set(run.files.map((f) => f.format))).toEqual(new Set(["model", "scene", "tour", "proposal"]));

    const others = readdirSync(examples).filter((f) => /\.(scene|tour|proposal)\.json$/.test(f) && f !== "open-code.scene.json");
    const against = await validateFiles(others, { cwd: examples, model: "shop.model.json" });
    expect(against.files.flatMap((f) => f.findings.filter((x) => x.level !== "info").map((x) => `${f.file}: ${x.code} ${x.path}`))).toEqual([]);
  });

  it("finds the faults of a model by schema and by the checks beyond it", async () => {
    const dir = temp();
    const model = shop();
    model.types[0].kind = "klass";
    const bySchema = write(dir, "schema.model.json", model);
    const model2 = shop();
    model2.edges.push({ ...model2.edges[0] });
    const byCheck = write(dir, "check.model.json", model2);
    const run = await validateFiles([bySchema, byCheck], { cwd: dir });
    expect(run.ok).toBe(false);
    expect(run.files[0]).toMatchObject({ file: "schema.model.json", format: "model", ok: false });
    expect(run.files[0]!.findings[0]).toMatchObject({ level: "error", code: "schema-enum", path: "/types/0/kind", actual: '"klass"' });
    expect(run.files[1]!.findings).toContainEqual(expect.objectContaining({ level: "error", code: "duplicate-edge" }));
  });

  it("treats a file it cannot read or parse as a failed file, not as a failed call", async () => {
    const dir = temp();
    const broken = write(dir, "broken.model.json", "{nope");
    const run = await validateFiles([broken, join(dir, "missing.model.json"), write(dir, "plain.json", { a: 1 })], { cwd: dir });
    expect(run.files.map((f) => f.findings[0]!.code)).toEqual(["not-json", "file-not-read", "unknown-format"]);
    expect(run.files.every((f) => !f.ok)).toBe(true);
  });

  it("fails on warnings only when strict", async () => {
    const dir = temp();
    const model = shop();
    model.colour = "red";
    model.source.parts = [...(model.source.parts ?? []), "effects"];
    const path = write(dir, "warn.model.json", model);
    const plain = await validateFiles([path], { cwd: dir });
    expect(plain.ok).toBe(true);
    expect(plain.warnings).toBeGreaterThanOrEqual(1);
    expect(plain.files[0]!.findings).toContainEqual(expect.objectContaining({ level: "info", code: "field-outside-schema", path: "/colour" }));
    const strict = await validateFiles([path], { cwd: dir, strict: true });
    expect(strict.ok).toBe(false);
    expect(strict.files[0]!.findings).toContainEqual(expect.objectContaining({ level: "warning", code: "field-outside-schema", path: "/colour" }));
  });

  it("knows source.mappingVersion: an integer from 1, absent when not said", async () => {
    const dir = temp();
    const at = (value: unknown, name: string) => {
      const model = shop();
      (model.source as Record<string, unknown>).mappingVersion = value;
      return write(dir, name, model);
    };
    const good = await validateFiles([at(1, "one.model.json"), at(3, "three.model.json")], { cwd: dir, strict: true });
    expect(good.ok).toBe(true);
    expect(good.files.flatMap((f) => f.findings).filter((f) => f.path.startsWith("/source"))).toEqual([]);
    const bad = await validateFiles([at(0, "zero.model.json"), at(1.5, "half.model.json"), at("2", "text.model.json")], { cwd: dir });
    expect(bad.files.map((f) => f.ok)).toEqual([false, false, false]);
    expect(bad.files[0]!.findings[0]).toMatchObject({ level: "error", code: "schema-minimum", path: "/source/mappingVersion" });
    expect(bad.files[1]!.findings[0]).toMatchObject({ level: "error", code: "schema-type", path: "/source/mappingVersion" });
    expect(bad.files[2]!.findings[0]).toMatchObject({ level: "error", code: "schema-type", path: "/source/mappingVersion" });
    // The field a provider kept of its own before there was this one stays its own: no finding, and no reader reads it.
    const own = shop();
    (own.source as Record<string, unknown>)["x-mappingVersion"] = 1;
    const before = await validateFiles([write(dir, "own.model.json", own)], { cwd: dir, strict: true });
    expect(before.ok).toBe(true);
  });

  it("checks a scene, a tour and a proposal against the model named", async () => {
    const dir = temp();
    write(dir, "shop.model.json", shop());
    const scene = write(dir, "gone.scene.json", { select: ["Shop.Gone"] });
    const proposal = write(dir, "gone.proposal.json", { schema: "codecivitas.proposal/0.1", title: "t", origin: "agent", steps: [{ op: "remove", target: "Shop.Gone" }] });
    const without = await validateFiles([scene, proposal], { cwd: dir });
    expect(without.ok).toBe(true);
    const run = await validateFiles([scene, proposal], { cwd: dir, model: "shop.model.json" });
    expect(run.files[0]!.findings).toContainEqual(expect.objectContaining({ level: "warning", code: "unknown-symbol", path: "/select/0" }));
    expect(run.files[1]!.ok).toBe(false);
    expect(run.files[1]!.findings[0]).toMatchObject({ level: "error", path: "/steps/0/target" });
  });

  it("compares a model with the answer of the export_model call that wrote it", async () => {
    const dir = temp();
    const model = shop();
    const path = write(dir, "shop.model.json", model);
    const counts = { projects: model.projects.length, types: model.types.length, members: model.members.length, edges: model.edges.length, memberEdges: (model.memberEdges ?? []).length };
    const good = write(dir, "good.json", { outputPath: path, schema: "codecivitas.model/0.1", counts });
    const bad = write(dir, "bad.json", { outputPath: path, schema: "codecivitas.model/0.1", counts: { ...counts, types: counts.types + 1 } });
    const unchanged = write(dir, "unchanged.json", { outputPath: path, schema: "codecivitas.model/0.1", unchanged: true, loaded: false });
    expect((await validateFiles([path], { cwd: dir, result: good })).files[0]!.findings.filter((f) => f.level !== "info")).toEqual([]);
    const differing = await validateFiles([path], { cwd: dir, result: bad });
    expect(differing.ok).toBe(false);
    expect(differing.files[0]!.findings).toContainEqual(expect.objectContaining({ level: "error", code: "count-mismatch" }));
    const same = await validateFiles([path], { cwd: dir, result: unchanged });
    expect(same.ok).toBe(true);
    expect(same.files[0]!.findings).toContainEqual(expect.objectContaining({ level: "info", code: "counts-not-compared" }));
    // The answers are files of a format too.
    const answers = await validateFiles([good, unchanged, write(dir, "nocounts.json", { outputPath: path, schema: "codecivitas.model/0.1" })], { cwd: dir });
    expect(answers.files.map((f) => [f.format, f.ok])).toEqual([["export-result", true], ["export-result", true], ["export-result", false]]);
  });

  it("checks the files a repository brings", async () => {
    const dir = join(root, "examples", "ColorMixer.SelectionLab", ".codecivitas");
    const run = await validateFiles(["zoning.json", "bookmarks.json"], { cwd: dir });
    expect(run.files.map((f) => [f.format, f.ok, f.errors])).toEqual([["zoning", true, 0], ["bookmarks", true, 0]]);
    const tmp = temp();
    const bad = write(tmp, "zoning.json", { schema: "codecivitas.zoning/0.1", solution: "C:/x/Shop.sln", entries: [{ target: "t:A|A.B", name: "A.B", kind: "class" }] });
    const found = (await validateFiles([bad], { cwd: tmp })).files[0]!;
    expect(found.ok).toBe(false);
    expect(found.findings.map((f) => f.path)).toContain("/solution");
  });

  it("refuses a call that lacks something with a usage error", async () => {
    const dir = temp();
    const path = write(dir, "shop.model.json", shop());
    await expect(validateFiles([path], { cwd: dir, model: "missing.model.json" })).rejects.toBeInstanceOf(ValidateUsageError);
    await expect(validateFiles([path], { cwd: dir, model: write(dir, "no.model.json", { schema: "codecivitas.model/0.1" }) })).rejects.toThrow(/is no valid model/);
    // Without the schema file of a format only the format's own checks run, and the report says so.
    const bare = await validateFiles([path], { cwd: dir, schemaDir: join(dir, "nowhere") });
    expect(bare.files[0]!.findings).toContainEqual(expect.objectContaining({ level: "warning", code: "no-schema" }));
    expect((await validateFiles([path], { cwd: dir, schemaDir: join(dir, "nowhere"), strict: true })).ok).toBe(false);
  });
});

describe("codecivitas validate: what it says", () => {
  it("writes one line per file and one per finding, with what was expected and found", async () => {
    const dir = temp();
    const model = shop();
    model.types[0].kind = "klass";
    const run = await validateFiles([write(dir, "a.model.json", model), write(dir, "b.model.json", shop())], { cwd: dir });
    const text = validationText(run).split("\n");
    expect(text[0]).toMatch(/^FAIL a\.model\.json \(model: /);
    expect(text[1]).toMatch(/^ {2}error {3}schema-enum at \/types\/0\/kind: .*\(expected: one of \[.*; found: "klass"\)$/);
    expect(text.find((l) => l.startsWith("ok   b.model.json"))).toBeDefined();
    expect(text.at(-1)).toBe("2 files: 1 failed; 1 error, 0 warnings");
  });

  it("shortens a long list of findings and says how many are left out", async () => {
    const dir = temp();
    const model = shop();
    // Two sorts of error: of each the first 20 are findings, the text names 30 lines.
    for (let i = 0; i < 60; i++) model.types.push({ ...model.types[0], id: `t:Shop.Core|Shop.N${i}`, qualifiedName: `Shop.N${i}`, kind: `k${i}`, name: i });
    const run = await validateFiles([write(dir, "many.model.json", model)], { cwd: dir });
    const text = validationText(run);
    expect(run.files[0]!.findings.length).toBeGreaterThan(30);
    expect(text).toMatch(/\.\.\. \d+ more \(all of them with --json\)/);
    expect(text.split("\n").length).toBeLessThan(40);
  });

  it("writes everything as JSON for a program", async () => {
    const dir = temp();
    const model = shop();
    model.types[0].kind = "klass";
    const run = await validateFiles([write(dir, "a.model.json", model)], { cwd: dir, strict: true });
    const json = JSON.parse(validationJson(run));
    expect(json).toMatchObject({ ok: false, strict: true, errors: 1, files: [{ file: "a.model.json", format: "model", ok: false, errors: 1 }] });
    expect(json.files[0].findings[0]).toEqual({ level: "error", code: "schema-enum", path: "/types/0/kind", message: expect.any(String), expected: expect.any(String), actual: '"klass"' });
    expect(VALIDATE_EXIT).toEqual({ ok: 0, failed: 1, usage: 2 });
  });
});

describe.skipIf(!built)("codecivitas validate: the command", () => {
  const run = (args: string[], cwd: string) => spawnSync(process.execPath, [join(pkgDir, "bin", "codecivitas.mjs"), "validate", ...args], { encoding: "utf8", cwd, env: { ...process.env, NO_COLOR: "1", FORCE_COLOR: "0" } });

  it("exits with 0, 1 and 2 and needs nothing but the package", () => {
    const ok = run(["shop.model.json", "rename.proposal.json", "--model", "shop.model.json"], examples);
    expect(ok.stderr).toBe("");
    expect(ok.status).toBe(0);
    expect(ok.stdout).toMatch(/^ok {3}shop\.model\.json \(model: 4 projects, 10 types/);
    expect(ok.stdout).toContain("2 files: all passed");

    const dir = temp();
    const model = shop();
    model.types[0].kind = "klass";
    write(dir, "bad.model.json", model);
    const failed = run(["bad.model.json", "--json"], dir);
    expect(failed.status).toBe(1);
    expect(JSON.parse(failed.stdout)).toMatchObject({ ok: false, files: [{ file: "bad.model.json", errors: 1 }] });

    const usage = run([], dir);
    expect(usage.status).toBe(2);
    expect(usage.stderr).toContain("needs the files to check");
    const noModel = run(["bad.model.json", "--model", "missing.model.json"], dir);
    expect(noModel.status).toBe(2);
  });
});
