/**
 * What `npm pack` would put into the tarball of `codecivitas`, checked without running it: the files npm always takes
 * (package.json, README, LICENSE) plus the `files` list, walked on disk. The bundle must be complete (every chunk an
 * entry imports is there, no workspace package left unresolved) and must hold nothing private. The checks on the
 * bundle need `pnpm build`; without it they are skipped, the checks on package.json run always.
 */
import { spawnSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { builtinModules } from "node:module";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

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
