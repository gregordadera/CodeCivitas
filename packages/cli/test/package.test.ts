/**
 * What `npm pack` would put into the tarball of `codecivitas`, checked without running it: the files npm always takes
 * (package.json, README, LICENSE) plus the `files` list, walked on disk. The bundle must be complete (every chunk an
 * entry imports is there, no workspace package left unresolved) and must hold nothing private. The checks on the
 * bundle need `pnpm build`; without it they are skipped, the checks on package.json run always.
 *
 * The last part does run `npm pack`: it installs the tarball into an empty folder outside the repository and calls
 * `codecivitas validate` there, as a provider does in its own tests. That finds what the repository would hide, such as
 * schema files that are not in the package.
 */
import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { builtinModules } from "node:module";
import { tmpdir } from "node:os";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { beforeAll, describe, expect, it } from "vitest";

const pkgDir = fileURLToPath(new URL("..", import.meta.url));
const repo = join(pkgDir, "..", "..");
const manifest = JSON.parse(readFileSync(join(pkgDir, "package.json"), "utf8")) as {
  name: string;
  license: string;
  type: string;
  bin: Record<string, string>;
  files: string[];
  engines: { node: string };
  dependencies?: Record<string, string>;
  peerDependencies?: Record<string, string>;
  optionalDependencies?: Record<string, string>;
};
const built = existsSync(join(pkgDir, "dist", "cli.js"));

/** Paths always private to the repository: they must never be in a published package. */
const PRIVATE = [/(^|\/)konzept(\/|$)/, /(^|\/)prompts(\/|$)/, /(^|\/)\.claude(\/|$)/, /(^|\/)UEBERGABE_[^/]*$/, /(^|\/)CLAUDE\.md$/i, /(^|\/)Codeopolis_[^/]*$/];

function* walk(dir: string): Generator<string> {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) yield* walk(path);
    else yield path;
  }
}

/** The tarball's file list by npm's rules, relative to the package, with forward slashes. */
function packList(): string[] {
  const out = new Set<string>(["package.json"]);
  for (const name of readdirSync(pkgDir)) if (/^(readme|license|licence)(\.[a-z]+)?$/i.test(name)) out.add(name);
  for (const entry of [...manifest.files, ...Object.values(manifest.bin)]) {
    const full = join(pkgDir, entry);
    if (!existsSync(full)) continue;
    if (statSync(full).isDirectory()) for (const f of walk(full)) out.add(relative(pkgDir, f).replace(/\\/g, "/"));
    else out.add(relative(pkgDir, full).replace(/\\/g, "/"));
  }
  return [...out].sort();
}

describe("package.json of codecivitas", () => {
  it("is the one installable package, under the project's license", () => {
    expect(manifest.name).toBe("codecivitas");
    expect(manifest.license).toBe("Apache-2.0");
    expect(manifest.type).toBe("module");
    expect(manifest.bin).toEqual({ codecivitas: "bin/codecivitas.mjs" });
    expect(manifest.engines.node).toBe(">=24");
  });

  it("needs nothing installed beside it: everything is bundled", () => {
    // `workspace:*` cannot be resolved by npx, and every npm dependency is inside the bundle.
    expect(manifest.dependencies ?? {}).toEqual({});
    expect(manifest.peerDependencies ?? {}).toEqual({});
    expect(manifest.optionalDependencies ?? {}).toEqual({});
  });

  it("ships only what it lists, and the bin is among it", () => {
    expect(manifest.files).toEqual(["bin", "dist", "NOTICE"]);
    for (const bin of Object.values(manifest.bin)) expect(manifest.files.some((f) => bin === f || bin.startsWith(`${f}/`))).toBe(true);
  });

  it("checks the Node version in syntax an old Node parses, with the same minimum as engines", () => {
    const bin = readFileSync(join(pkgDir, "bin", "codecivitas.mjs"), "utf8");
    expect(bin.startsWith("#!/usr/bin/env node\n")).toBe(true);
    expect(bin).toContain(`var NEEDED = ${manifest.engines.node.replace(">=", "")};`);
    expect(bin).not.toMatch(/^\s*import\s/m); // only the dynamic import(), after the check
    expect(bin).not.toMatch(/\?\.|\?\?|=>|\bconst\b|\blet\b/);
  });
});

describe.skipIf(!built)("the tarball's files (after pnpm build)", () => {
  const files = built ? packList() : [];

  it("holds the command, the worker, the window, the licenses and the README", () => {
    for (const needed of [
      "package.json",
      "README.md",
      "LICENSE",
      "NOTICE",
      "bin/codecivitas.mjs",
      "dist/cli.js",
      "dist/model-thread.js",
      "dist/THIRD_PARTY_LICENSES.txt",
      "dist/window/index.html",
      "dist/window/THIRD_PARTY_LICENSES.txt",
    ]) {
      expect(files).toContain(needed);
    }
    expect(files.some((f) => /^dist\/window\/assets\/index-[^/]+\.js$/.test(f))).toBe(true);
  });

  it("holds every schema of the public formats", () => {
    const schemas = readdirSync(join(repo, "schema")).filter((f) => f.endsWith(".schema.json"));
    expect(schemas.length).toBeGreaterThan(0);
    expect(files.filter((f) => f.startsWith("dist/schema/"))).toEqual(schemas.map((f) => `dist/schema/${f}`).sort());
  });

  it("holds nothing private and no sources or source maps", () => {
    expect(files.filter((f) => PRIVATE.some((p) => p.test(f)))).toEqual([]);
    expect(files.filter((f) => /\.(map|ts|tsx|tsbuildinfo|tgz)$/.test(f))).toEqual([]);
  });

  it("loads every chunk it imports, and nothing from outside but Node's own modules", () => {
    const js = files.filter((f) => f.startsWith("dist/") && !f.startsWith("dist/window/") && f.endsWith(".js"));
    const problems: string[] = [];
    for (const file of js) {
      const text = readFileSync(join(pkgDir, file), "utf8");
      for (const m of text.matchAll(/^(?:import|export)\s[^;]*?\sfrom\s+"([^"]+)"|^import\s+"([^"]+)"/gm)) {
        const spec = (m[1] ?? m[2])!;
        if (spec.startsWith("node:")) continue;
        if (spec.startsWith("./")) {
          if (!files.includes(`dist/${spec.slice(2)}`)) problems.push(`${file}: ${spec} missing`);
          continue;
        }
        problems.push(`${file}: imports ${spec}`);
      }
      // ws asks for its optional native helpers by require and does without them; nothing else is left to require.
      for (const m of text.matchAll(/__require\("([^"]+)"\)/g)) {
        const spec = m[1]!;
        const builtin = spec.startsWith("node:") || builtinModules.includes(spec);
        if (!builtin && !["bufferutil", "utf-8-validate"].includes(spec)) problems.push(`${file}: requires ${spec}`);
      }
      if (/["']@codecivitas\//.test(text)) problems.push(`${file}: names a workspace package`);
    }
    expect(problems).toEqual([]);
  });

  it("carries no local path of the machine that built it", () => {
    const roots = [repo, dirname(repo)].flatMap((p) => [p, p.replace(/\\/g, "/"), p.replace(/\\/g, "\\\\")]).filter((p) => p.length > 3);
    const hits: string[] = [];
    for (const file of files) {
      if (!/\.(js|mjs|html|txt|json|css|md)$/.test(file) && file !== "LICENSE" && file !== "NOTICE") continue;
      const text = readFileSync(join(pkgDir, file), "utf8");
      for (const root of roots) if (text.includes(root)) hits.push(`${file}: ${root}`);
    }
    expect(hits).toEqual([]);
  });

  it("runs: --version and --help from the bundle", () => {
    const run = (arg: string) => spawnSync(process.execPath, [join(pkgDir, "bin", "codecivitas.mjs"), arg], { encoding: "utf8", timeout: 20_000 });
    const version = run("--version");
    expect(version.status).toBe(0);
    expect(version.stdout.trim()).toBe((JSON.parse(readFileSync(join(pkgDir, "package.json"), "utf8")) as { version: string }).version);
    const help = run("--help");
    expect(help.status).toBe(0);
    expect(help.stdout).toContain("codecivitas mcp");
  });

  it("carries the recipes for agents in the bundle", () => {
    const r = spawnSync(process.execPath, [join(pkgDir, "bin", "codecivitas.mjs"), "recipes", "can-it-go"], { encoding: "utf8", timeout: 20_000 });
    expect(r.status).toBe(0);
    expect(r.stdout).toContain("**Never answer yes.**");
  });
});

/** npm is a .cmd file on Windows and needs a shell there. */
function npm(args: string[], cwd: string): void {
  const options = { cwd, encoding: "utf8", timeout: 120_000 } as const;
  const r = process.platform === "win32" ? spawnSync(["npm", ...args.map((a) => `"${a}"`)].join(" "), { ...options, shell: true }) : spawnSync("npm", args, options);
  if (r.status !== 0) throw new Error(`npm ${args[0]} failed (exit ${r.status}): ${r.stderr}${r.error?.message ?? ""}`);
}

describe.skipIf(!built)("codecivitas validate from the installed package, outside the repository", () => {
  /** A project of somebody else: the package as its only dependency, a model and the answer of the provider. */
  let project = "";
  const write = (name: string, data: unknown) => writeFileSync(join(project, name), typeof data === "string" ? data : JSON.stringify(data));
  const read = (name: string) => JSON.parse(readFileSync(join(project, name), "utf8")) as Record<string, any>;
  const validate = (...args: string[]) =>
    spawnSync(process.execPath, [join(project, "node_modules", "codecivitas", "bin", "codecivitas.mjs"), "validate", ...args], { cwd: project, encoding: "utf8", timeout: 30_000 });

  beforeAll(() => {
    project = mkdtempSync(join(tmpdir(), "codecivitas-package-"));
    write("package.json", { name: "somebody-else", private: true });
    npm(["pack", "--ignore-scripts", "--pack-destination", project], pkgDir);
    const tarball = readdirSync(project).find((f) => f.endsWith(".tgz"))!;
    npm(["install", "--offline", "--ignore-scripts", "--no-audit", "--no-fund", "--save-dev", join(project, tarball)], project);

    // The reference provider writes the model and prints the answer of `export_model`.
    const provider = join(repo, "examples", "reference-provider");
    const r = spawnSync(process.execPath, [join(provider, "provider.mjs"), join(provider, "sample"), "--out", "App.model.json", "--include", "members,memberEdges,httpCalls"], { cwd: project, encoding: "utf8", timeout: 30_000 });
    if (r.status !== 0) throw new Error(`the reference provider failed: ${r.stderr}`);
    write("answer.json", r.stdout);
  }, 240_000);

  it("passes what the reference provider writes, without a finding", () => {
    const text = validate("App.model.json", "--strict");
    expect(text.stderr).toBe("");
    expect(text.status).toBe(0);
    expect(text.stdout).toMatch(/^ok {3}App\.model\.json \(model: 2 projects, 9 types/);
    const json = validate("App.model.json", "--strict", "--json");
    expect(json.status).toBe(0);
    expect(JSON.parse(json.stdout)).toMatchObject({ ok: true, strict: true, errors: 0, warnings: 0, infos: 0, files: [{ file: "App.model.json", format: "model", ok: true, findings: [] }] });
  });

  it("answers a faulty model with exit code 1 and exactly one JSON object on stdout", () => {
    const model = read("App.model.json");
    model.types[0].kind = "klass";
    write("bad.model.json", model);
    const r = validate("bad.model.json", "--json");
    expect(r.status).toBe(1);
    expect(r.stderr).toBe("");
    // JSON.parse takes the whole of stdout: nothing stands before or after the object.
    const run = JSON.parse(r.stdout) as Record<string, any>;
    // The field names docs/contracts.md promises to providers: new ones may come, none of these may go.
    for (const name of ["ok", "strict", "errors", "warnings", "infos", "files"]) expect(run).toHaveProperty(name);
    for (const name of ["file", "format", "ok", "errors", "warnings", "infos", "findings", "summary", "bytes", "ms"]) expect(run.files[0]).toHaveProperty(name);
    expect(run).toMatchObject({ ok: false, errors: 1, files: [{ file: "bad.model.json", format: "model", ok: false, errors: 1 }] });
    expect(run.files[0].findings[0]).toMatchObject({ level: "error", code: "schema-enum", path: "/types/0/kind", message: expect.any(String), expected: expect.any(String), actual: '"klass"' });
  });

  it("compares the model with the answer of the export", () => {
    const same = validate("App.model.json", "--strict", "--json", "--result", "answer.json");
    expect(same.status).toBe(0);
    expect(JSON.parse(same.stdout).files[0].findings).toEqual([]);
    const answer = read("answer.json");
    write("other.json", { ...answer, counts: { ...answer.counts, types: answer.counts.types + 1 } });
    const other = validate("App.model.json", "--json", "--result", "other.json");
    expect(other.status).toBe(1);
    expect(JSON.parse(other.stdout).files[0].findings).toEqual([expect.objectContaining({ level: "error", code: "count-mismatch", path: "/counts/types" })]);
  });

  it("answers a call that lacks something with exit code 2 and nothing on stdout", () => {
    for (const args of [[], ["App.model.json", "--json", "--result", "missing.json"], ["App.model.json", "--nonsense"]]) {
      const r = validate(...args);
      expect(r.status, args.join(" ")).toBe(2);
      expect(r.stdout, args.join(" ")).toBe("");
      expect(r.stderr, args.join(" ")).not.toBe("");
    }
  });

  it("runs the example for a provider's tests as schema/README.md prints it", () => {
    const guide = readFileSync(join(repo, "schema", "README.md"), "utf8").replace(/\r\n/g, "\n");
    const examples = [...guide.matchAll(/^```js\n([\s\S]*?)^```$/gm)].map((m) => m[1]!).filter((code) => code.includes('"validate"'));
    expect(examples).toHaveLength(1);
    write("model.test.mjs", examples[0]!);
    const run = () => spawnSync(process.execPath, ["model.test.mjs"], { cwd: project, encoding: "utf8", timeout: 30_000 });
    const good = run();
    expect(good.stderr).toBe("");
    expect(good.status).toBe(0);
    const answer = readFileSync(join(project, "answer.json"), "utf8");
    write("answer.json", { ...JSON.parse(answer), counts: { projects: 1, types: 1, members: 1, edges: 1, memberEdges: 1 } });
    const bad = run();
    write("answer.json", answer);
    expect(bad.status).not.toBe(0);
    expect(bad.stderr).toContain("count-mismatch");
  });
});
