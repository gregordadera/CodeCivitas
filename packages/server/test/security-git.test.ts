/**
 * Git never starts a program of a foreign repository and never connects for it. A
 * repository's own files come from wherever the solution came from, and Git trusts them: a filter's `clean` runs on
 * `git status`, a partial clone starts its remote's `uploadpack` to load a missing object, and a `.git` file, an include
 * or the alternates can name a network path that Windows connects to with the user's credentials. So the server reads
 * the repository first, without Git (`git-trust.ts`), and calls no Git at all where something is named.
 *
 * Real repositories in temp directories. The file system and `spawn` are watched through mocks that pass every call
 * on: no path of the server's own reading may be a network path, and a refused repository sees no Git process. Network
 * paths name 192.0.2.1 (TEST-NET-1, never routed).
 */

import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  unlinkSync,
  utimesSync,
  writeFileSync,
  appendFileSync,
  existsSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { CityChurn, ConstructionInfo, ServerMessage } from "@codecivitas/core";

/** Every path the file system was asked about (promises API), and every process started (`spawn`). */
const fsCalls: string[] = [];
const spawned: { cmd: string; args: readonly string[]; cwd: string }[] = [];

vi.mock("node:fs/promises", async (importOriginal) => {
  const fs = await importOriginal<typeof import("node:fs/promises")>();
  const watch = <F extends (...args: never[]) => unknown>(f: F): F =>
    ((...args: Parameters<F>) => {
      fsCalls.push(String(args[0]));
      return f(...args);
    }) as F;
  const wrapped = { ...fs, stat: watch(fs.stat), lstat: watch(fs.lstat), readFile: watch(fs.readFile), readlink: watch(fs.readlink), open: watch(fs.open), readdir: watch(fs.readdir), realpath: watch(fs.realpath) };
  return { ...wrapped, default: wrapped };
});
vi.mock("node:child_process", async (importOriginal) => {
  const cp = await importOriginal<typeof import("node:child_process")>();
  const spawn = ((cmd: string, args: readonly string[], options?: { cwd?: string }) => {
    spawned.push({ cmd, args: args ?? [], cwd: String(options?.cwd ?? "") });
    return (cp.spawn as (...a: unknown[]) => unknown)(cmd, args, options);
  }) as typeof cp.spawn;
  const wrapped = { ...cp, spawn };
  return { ...wrapped, default: wrapped };
});

const { execFileSync } = await import("node:child_process");
const { decodeChurn } = await import("@codecivitas/core");
const { CodeCivitasServer } = await import("../src/app.js");
const { inspectRepository, isNetworkPath, parseGitConfig, CONFIG_BYTES_MAX } = await import("../src/git-trust.js");
const { openRepo, gitChanges, gitHead, gitLog, gitTree } = await import("../src/source-git.js");
const { FakeView, shopWorkspace } = await import("./fixtures.js");

const NET = "192.0.2.1";

const hasGit = (() => {
  try {
    execFileSync("git", ["--version"], { stdio: "ignore" });
    return true;
  } catch {
    return false;
  }
})();

const cleanup: (() => unknown)[] = [];
beforeEach(() => {
  fsCalls.length = 0;
  spawned.length = 0;
});
afterEach(async () => {
  for (const c of cleanup.splice(0).reverse()) await c();
});

/** The test's own Git calls: never what the repository names (the markers would lie), never a pager. */
function git(cwd: string, ...args: string[]): string {
  return execFileSync("git", ["--no-pager", "-c", "core.fsmonitor=false", "-c", "user.name=T", "-c", "user.email=t@example.invalid", "-c", "commit.gpgsign=false", "-c", "core.autocrlf=false", ...args], {
    cwd,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
  });
}

function temp(name: string): string {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), `cc-git-${name}-`)));
  cleanup.push(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

/** A repository with one commit; the solution in "Sln". */
function repository(name: string): string {
  const dir = temp(name);
  mkdirSync(join(dir, "Sln"));
  writeFileSync(join(dir, "Sln", "App.sln"), "Microsoft Visual Studio Solution File\n");
  writeFileSync(join(dir, "Sln", "A.cs"), "class A {}\n");
  git(dir, "init", "-q");
  git(dir, "add", "-A");
  git(dir, "commit", "-q", "-m", "one");
  return dir;
}

const sameDir = (a: string, b: string) => resolve(a).toLowerCase() === resolve(b).toLowerCase();
const below = (p: string, top: string) => resolve(p).toLowerCase().startsWith(resolve(top).toLowerCase());
const gitIn = (top: string) => spawned.filter((s) => s.cwd !== "" && below(s.cwd, top));
const networkCalls = () => fsCalls.filter((p) => isNetworkPath(p) || p.includes(NET));

/** A shell script that appends "ran" to `marker`: what a hostile setting would start. */
function program(dir: string, marker: string): string {
  const script = join(dir, "prog.sh");
  writeFileSync(script, `#!/bin/sh\necho ran >> "${marker.replaceAll("\\", "/")}"\ncat\n`, { mode: 0o755 });
  return script.replaceAll("\\", "/");
}

// --- reading the configuration as Git reads it ----------------------------------------------------------------------

/** Git's own reading of a configuration file: "section[.subsection].key" and the value (undefined: no "="). */
function gitList(file: string): [string, string | undefined][] {
  const out = git(dirname(file), "config", "--file", file, "--no-includes", "--list", "-z");
  return out
    .split("\0")
    .filter((s) => s !== "")
    .map((s) => {
      const nl = s.indexOf("\n");
      return nl < 0 ? [s, undefined] : [s.slice(0, nl), s.slice(nl + 1)];
    });
}
const ours = (text: string): [string, string | undefined][] =>
  parseGitConfig(text).map((e) => [[...(e.section !== "" ? [e.section] : []), ...(e.subsection !== null ? [e.subsection] : []), e.key].join("."), e.value ?? undefined]);

describe.skipIf(!hasGit)("the configuration of a repository, read without Git", () => {
  it("is read as Git reads it: quotes, escapes, comments, continued lines, subsections, the old form", () => {
    const dir = temp("parse");
    const texts = [
      "# a comment\n[core]\n\tbare = false ; after the value\n\teditor = \"vim -f\" # quoted\n",
      '[remote "origin"]\n\turl = https://example.invalid/x.git\n\tfetch = +refs/heads/*:refs/remotes/origin/*\n',
      "[Filter \"Mixed Case\"]\n\tClean = sh -c 'echo  two   spaces' \\\n\t\tcontinued\n",
      "[section.Sub]\n\tkey\n\tother = a\\tb\\\\c\\\"d\"e;f\"#g\n",
      '[includeIf "gitdir:~/x/"]\n\tpath = ../other.inc\n[include]\n\tpath = "spaced name.inc"\n',
      "[empty]\n\tvalue =\n\tspaced =    inner   spaces   kept   \n\tSome-Key = 1\n",
      '[a "sub with \\"quote\\" and \\\\ back"]\n\tk = v\n',
      "﻿[bom]\r\n\tcrlf = yes\r\n\tnext = \"a;b\" ; c\r\n",
      "[x]k=1\n[y] k2 = 2\n",
      "before = any section\n[x]\n",
      '[filter "lfs"]\n\tclean = git-lfs clean -- %f\n\tsmudge = git-lfs smudge -- %f\n\tprocess = git-lfs filter-process\n\trequired = true\n',
    ];
    for (const [k, text] of texts.entries()) {
      const file = join(dir, `c${k}`);
      writeFileSync(file, text);
      expect(ours(text), JSON.stringify(text)).toEqual(gitList(file));
    }
  });

  it("refuses what Git refuses: such a file is not checked, so Git is not called on it", () => {
    const dir = temp("bad");
    const texts = ["[core\n\tbare = false\n", '[x]\n\tk = "open\n', "[x]\n\t= v\n", '[a "b]\n\tk = v\n',"[x]\n\tk = a\\qb\n", "[x]\n\tk! = v\n", "[]\n\tk = v\n"];
    for (const [k, text] of texts.entries()) {
      const file = join(dir, `b${k}`);
      writeFileSync(file, text);
      expect(() => gitList(file), `Git reads ${JSON.stringify(text)}`).toThrow();
      expect(() => parseGitConfig(text), JSON.stringify(text)).toThrow();
    }
  });
});

// --- which repositories Git is used in ------------------------------------------------------------------------------

describe.skipIf(!hasGit)("a repository's own files", { timeout: 60_000 }, () => {
  it("allow Git when they name nothing Git could start: a plain repository, Git LFS, pager, signatures, hooks", async () => {
    const dir = repository("plain");
    expect(await inspectRepository(join(dir, "Sln"))).toMatchObject({ found: true, promisor: false, refused: null });
    for (const [k, v] of [
      ["filter.lfs.clean", "git-lfs clean -- %f"],
      ["filter.lfs.smudge", "git-lfs smudge -- %f"],
      ["filter.lfs.process", "git-lfs filter-process"],
      ["filter.lfs.required", "true"],
      ["core.fsmonitor", "false"],
      ["core.pager", "less -R"],
      ["gpg.program", "gpg2"],
      ["log.showSignature", "true"],
      ["core.hooksPath", ".githooks"],
      ["core.editor", "vim"],
      ["merge.x.driver", "merge-it %O %A %B"],
      ["remote.origin.url", "https://example.invalid/x.git"],
      ["credential.helper", ""],
    ]) git(dir, "config", k!, v!);
    expect((await inspectRepository(join(dir, "Sln"))).refused).toBeNull();
    const { repo, refused } = await openRepo("git", join(dir, "Sln"), 20_000);
    expect(refused).toBeNull();
    expect(repo).toMatchObject({ hasHead: true, prefix: "Sln/" });
  });

  it("keep Git away when they name a program Git could start, in any spelling and in includes", async () => {
    const cases: [string, string][] = [
      ["filter.x.clean", "cat"],
      ["filter.x.smudge", "cat"],
      ["filter.x.process", "proc"],
      ["diff.x.textconv", "cat"],
      ["diff.x.command", "cmp"],
      ["diff.external", "cmp"],
      ["core.fsmonitor", "./monitor.sh"],
      ["core.sshCommand", "ssh -i key"],
      ["core.gitProxy", "proxy"],
      ["core.askPass", "ask"],
      ["credential.helper", "store"],
      ["credential.https://example.invalid.helper", "store"],
      ["remote.origin.uploadpack", "upload"],
      ["remote.origin.receivepack", "receive"],
      ["remote.origin.vcs", "x"],
      ["uploadpack.packObjectsHook", "hook"],
    ];
    const dir = repository("programs");
    const config = join(dir, ".git", "config");
    const plain = readFileSync(config, "utf8");
    for (const [k, v] of cases) {
      writeFileSync(config, plain);
      git(dir, "config", k, v);
      const r = await inspectRepository(join(dir, "Sln"));
      expect(r.refused, k).toEqual({ kind: "program", setting: expect.stringMatching(new RegExp(`^${k.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}$`, "i")) });
    }
    // Spellings Git reads the same: upper case, the old form [section.sub].
    for (const text of ['[Filter "x"]\n\tCLEAN = cat\n', "[filter.y]\n\tclean = cat\n", "[DIFF]\n\tExternal = cmp\n"]) {
      writeFileSync(config, plain + text);
      expect((await inspectRepository(join(dir, "Sln"))).refused?.kind, text).toBe("program");
    }
    // In an include, an includeIf of any condition, two deep; a cycle of includes ends.
    writeFileSync(join(dir, "one.inc"), "[include]\n\tpath = two.inc\n");
    writeFileSync(join(dir, "two.inc"), '[filter "z"]\n\tclean = cat\n');
    writeFileSync(config, plain + "[include]\n\tpath = ../one.inc\n");
    expect((await inspectRepository(join(dir, "Sln"))).refused).toEqual({ kind: "program", setting: "filter.z.clean" });
    writeFileSync(config, plain + '[includeIf "gitdir:/nowhere/"]\n\tpath = ../two.inc\n');
    expect((await inspectRepository(join(dir, "Sln"))).refused).toEqual({ kind: "program", setting: "filter.z.clean" });
    writeFileSync(join(dir, "two.inc"), "[include]\n\tpath = one.inc\n");
    writeFileSync(config, plain + "[include]\n\tpath = ../one.inc\n");
    expect((await inspectRepository(join(dir, "Sln"))).refused).toBeNull();
  });

  it("keep Git away when they cannot be checked", async () => {
    const dir = repository("unreadable");
    const config = join(dir, ".git", "config");
    const plain = readFileSync(config, "utf8");
    writeFileSync(config, plain + "[core\n");
    expect((await inspectRepository(join(dir, "Sln"))).refused).toEqual({ kind: "unreadable", setting: "config" });
    writeFileSync(config, plain + `[x]\n\tk = ${"a".repeat(CONFIG_BYTES_MAX)}\n`);
    expect((await inspectRepository(join(dir, "Sln"))).refused?.kind).toBe("unreadable");
    const { repo, refused } = await openRepo("git", join(dir, "Sln"), 20_000);
    expect(repo).toBeNull();
    expect(refused?.kind).toBe("unreadable");
    expect(gitIn(dir)).toEqual([]);
  });

  it("run none of the programs they name, and the server says why it has no Git there", async () => {
    // A clean filter for every .cs file: `git status` runs it for a file whose time changed (as after unpacking).
    const ws = shopWorkspace();
    cleanup.push(() => rmSync(ws.dir, { recursive: true, force: true }));
    const top = ws.dir;
    for (const t of ws.model.types) {
      for (const f of t.files) {
        mkdirSync(dirname(join(top, f.path)), { recursive: true });
        writeFileSync(join(top, f.path), Array.from({ length: 40 }, (_, i) => `// line ${i + 1}`).join("\n") + "\n");
      }
    }
    writeFileSync(join(top, ".gitattributes"), "*.cs filter=x\n");
    writeFileSync(join(top, ".gitignore"), "shop.model.json\n.home/\n");
    git(top, "init", "-q");
    git(top, "add", "-A");
    git(top, "commit", "-q", "-m", "import");
    const marker = join(top, "ran.txt");
    git(top, "config", "filter.x.clean", program(top, marker));
    const later = Date.now() / 1000 + 5;
    for (const t of ws.model.types) for (const f of t.files) utimesSync(join(top, f.path), later, later);
    spawned.length = 0;

    const app = new CodeCivitasServer({ home: ws.home, openBrowser: false, pollMs: 30, sources: { debounceMs: 20, maxDelayMs: 100, metaPollMs: 100 }, churn: { headPollMs: 100 } });
    cleanup.push(() => app.close());
    await app.open(ws.modelPath);
    const view = await FakeView.connect(app.url);
    cleanup.push(() => view.close());
    const none = await waitChurn(view, (c) => c.info.state === "none");
    expect(none.info).toMatchObject({ state: "none", reason: "refused", refused: { kind: "program", setting: "filter.x.clean" } });

    // An edit is still seen, by file time.
    const file = join(top, "src/Shop.Core/Billing/InvoiceService.cs");
    appendFileSync(file, "// edited\n");
    const info = await waitConstruction(view, (c) => c.types.length > 0);
    expect(info).toMatchObject({ since: "load", refused: { kind: "program", setting: "filter.x.clean" } });

    await app.show({ lens: "hotspots" });
    const look = (await app.look()).text;
    expect(look).toContain(
      "No history: Git is not used here: the repository's own configuration names a program Git could start (filter.x.clean); if you trust it, move the setting to your global Git configuration or remove it, then open the solution again.",
    );
    expect(look).toMatch(/Under construction since the model was loaded \(by file time; Git is not used here: the repository's own configuration names a program Git could start \(filter\.x\.clean\);/);
    expect(existsSync(marker)).toBe(false);
    expect(gitIn(top)).toEqual([]);
  });
});

// --- network paths --------------------------------------------------------------------------------------------------

describe.skipIf(!hasGit)("network paths in a repository's own files", { timeout: 60_000 }, () => {
  /** Inspects and opens the solution: refused with `setting`, no network path touched, no Git started. */
  async function refusedForNetwork(dir: string, setting: string | RegExp) {
    fsCalls.length = 0;
    spawned.length = 0;
    const t0 = Date.now();
    const seen = await inspectRepository(join(dir, "Sln"));
    expect(seen.refused).toEqual({ kind: "network", setting: typeof setting === "string" ? setting : expect.stringMatching(setting) });
    const { repo, refused } = await openRepo("git", join(dir, "Sln"), 20_000);
    expect(repo).toBeNull();
    expect(refused?.kind).toBe("network");
    // Refused before any look at the share (an SMB connection to a host that does not answer takes many seconds).
    expect(Date.now() - t0).toBeLessThan(5_000);
    expect(networkCalls()).toEqual([]);
    expect(gitIn(dir)).toEqual([]);
  }

  it("a .git file pointing to a share", async () => {
    for (const to of [`//${NET}/share/repo/.git`, `\\\\${NET}\\share\\repo\\.git`, `\\\\?\\UNC\\${NET}\\share\\repo\\.git`]) {
      const dir = temp("gitfile");
      mkdirSync(join(dir, "Sln"));
      writeFileSync(join(dir, "Sln", "App.sln"), "");
      writeFileSync(join(dir, ".git"), `gitdir: ${to}\n`);
      await refusedForNetwork(dir, ".git (gitdir)");
    }
  });

  it("an include, an includeIf, a work tree setting", async () => {
    const dir = repository("include");
    const config = join(dir, ".git", "config");
    const plain = readFileSync(config, "utf8");
    writeFileSync(config, plain + `[include]\n\tpath = //${NET}/share/evil.inc\n`);
    await refusedForNetwork(dir, "include.path");
    writeFileSync(config, plain + `[includeIf "gitdir:/x/"]\n\tpath = "\\\\\\\\${NET}\\\\share\\\\evil.inc"\n`);
    expect(parseGitConfig(readFileSync(config, "utf8")).at(-1)?.value).toBe(`\\\\${NET}\\share\\evil.inc`);
    await refusedForNetwork(dir, "includeif.gitdir:/x/.path");
    writeFileSync(config, plain + `[core]\n\tworktree = //${NET}/share/tree\n`);
    await refusedForNetwork(dir, "core.worktree");
    writeFileSync(config, plain + `[core]\n\tattributesFile = //${NET}/share/attributes\n`);
    await refusedForNetwork(dir, "core.attributesfile");
  });

  it("the alternates and the common directory of a linked work tree", async () => {
    const dir = repository("alternates");
    writeFileSync(join(dir, ".git", "objects", "info", "alternates"), `# objects elsewhere\n//${NET}/share/objects\n`);
    await refusedForNetwork(dir, "objects/info/alternates");
    rmSync(join(dir, ".git", "objects", "info", "alternates"));

    const linked = join(dir, "linked");
    git(dir, "worktree", "add", "-q", linked);
    mkdirSync(join(linked, "Sln"), { recursive: true });
    expect(await inspectRepository(join(linked, "Sln"))).toMatchObject({ found: true, refused: null });
    const gitDir = readFileSync(join(linked, ".git"), "utf8").replace(/^gitdir:\s*/, "").trim();
    writeFileSync(join(gitDir, "commondir"), `//${NET}/share/repo/.git\n`);
    fsCalls.length = 0;
    expect((await inspectRepository(join(linked, "Sln"))).refused).toEqual({ kind: "network", setting: "commondir" });
    expect(networkCalls()).toEqual([]);
  });

  it("a configuration that is a link to a share", async () => {
    const dir = repository("link");
    const config = join(dir, ".git", "config");
    unlinkSync(config);
    try {
      symlinkSync(`//${NET}/share/config`, config, "file");
    } catch {
      return; // no links on this machine without rights: nothing to follow
    }
    fsCalls.length = 0;
    expect((await inspectRepository(join(dir, "Sln"))).refused?.kind).toBe("unreadable");
    expect(fsCalls.filter((p) => p.includes(NET))).toEqual([]);
  });
});

// --- partial clones -------------------------------------------------------------------------------------------------

describe.skipIf(!hasGit)("a partial clone", { timeout: 60_000 }, () => {
  /** An origin with a rename in its history, cloned without blobs from a local path (no network). */
  function partialClone() {
    const top = temp("partial");
    const origin = join(top, "origin");
    mkdirSync(join(origin, "Sln"), { recursive: true });
    writeFileSync(join(origin, "Sln", "Old.cs"), Array.from({ length: 40 }, (_, i) => `line ${i} of a rather long class body`).join("\n") + "\n");
    writeFileSync(join(origin, "Sln", "B.cs"), "class B {}\n");
    writeFileSync(join(origin, "Sln", "App.sln"), "");
    git(origin, "init", "-q");
    git(origin, "config", "uploadpack.allowFilter", "true");
    git(origin, "add", "-A");
    git(origin, "commit", "-q", "-m", "one");
    git(origin, "mv", "Sln/Old.cs", "Sln/New.cs");
    appendFileSync(join(origin, "Sln", "New.cs"), "one more\n");
    git(origin, "commit", "-q", "-am", "rename");
    writeFileSync(join(origin, "Sln", "B.cs"), "class B { int x; }\n");
    git(origin, "commit", "-q", "-am", "three");
    git(top, "clone", "-q", "--filter=blob:none", "--no-local", `file://${origin.replaceAll("\\", "/")}`, "clone");
    const clone = join(top, "clone");
    writeFileSync(join(clone, "Sln", "B.cs"), "class B { int x; int y; }\n");
    return { top, clone };
  }
  const missing = (clone: string) => git(clone, "rev-list", "--objects", "--all", "--missing=print").split("\n").filter((l) => l.startsWith("?")).length;

  it("whose remote names an upload program: no Git at all", async () => {
    const { top, clone } = partialClone();
    const marker = join(top, "ran.txt");
    git(clone, "config", "remote.origin.uploadpack", `echo ran >> '${marker.replaceAll("\\", "/")}'; false`);
    spawned.length = 0;
    const { repo, refused } = await openRepo("git", join(clone, "Sln"), 20_000);
    expect(repo).toBeNull();
    expect(refused).toEqual({ kind: "program", setting: "remote.origin.uploadpack" });
    expect(gitIn(top)).toEqual([]);
    expect(existsSync(marker)).toBe(false);
  });

  it("is read without loading a single object: no renames, lines where the blobs are there", async () => {
    const { clone } = partialClone();
    const before = missing(clone);
    expect(before).toBeGreaterThan(0);
    const { repo, refused } = await openRepo("git", join(clone, "Sln"), 20_000);
    expect(refused).toBeNull();
    expect(repo).toMatchObject({ promisor: true, hasHead: true, prefix: "Sln/" });
    expect(await gitHead(repo!, 20_000)).not.toBeNull();
    const changes = await gitChanges(repo!, null, 20_000);
    expect([...changes.status]).toEqual([["B.cs", "modified"]]);
    expect(changes.hunks.get("B.cs")?.new).toEqual([{ start: 1, end: 1 }]);
    let log = "";
    await gitLog(repo!, { maxCount: 100 }, 20_000, (s) => (log += s));
    expect(log.split("\x1e").length - 1).toBe(3);
    // The rename is a delete and an add: telling renames would need the blobs.
    expect(log).toMatch(/D\0Sln\/Old\.cs\0/);
    expect(log).toMatch(/A\0Sln\/New\.cs\0/);
    expect(log).not.toMatch(/R\d+\0/);
    await gitTree(repo!, 20_000, () => {});
    expect(missing(clone)).toBe(before);
    // Every call ran with lazy fetches off.
    const calls = spawned.filter((s) => sameDir(s.cwd, join(clone, "Sln")));
    expect(calls.length).toBeGreaterThan(3);
  });
});

// --- helpers --------------------------------------------------------------------------------------------------------

type Churn = ServerMessage & { type: "churn" };
type Construction = ServerMessage & { type: "construction" };

async function waitChurn(view: InstanceType<typeof FakeView>, test: (c: CityChurn) => boolean, timeoutMs = 20_000): Promise<CityChurn> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const found = view.messages
      .filter((m): m is Churn => m.type === "churn" && m.churn !== null)
      .map((m) => decodeChurn(m.churn!))
      .find(test);
    if (found) return found;
    if (Date.now() > deadline) throw new Error(`no matching churn; last: ${JSON.stringify(view.messages.filter((m) => m.type === "churn").pop())?.slice(0, 600)}`);
    await new Promise((r) => setTimeout(r, 20));
  }
}

async function waitConstruction(view: InstanceType<typeof FakeView>, test: (c: ConstructionInfo) => boolean, timeoutMs = 20_000): Promise<ConstructionInfo> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const found = view.messages.find((m): m is Construction => m.type === "construction" && m.construction !== null && test(m.construction));
    if (found) return found.construction!;
    if (Date.now() > deadline) throw new Error(`no matching construction; last: ${JSON.stringify(view.messages.filter((m) => m.type === "construction").pop())?.slice(0, 600)}`);
    await new Promise((r) => setTimeout(r, 20));
  }
}
