/**
 * Git reads the repository of the solution and nothing else, and goes on checking it:
 *
 * - The environment of the server reaches Git without Git's own variables (`gitEnv`). A `GIT_DIR`, `GIT_INDEX_FILE` or
 *   `GIT_CONFIG_PARAMETERS` of the shell the server came from (a hook, a script in another repository) made Git read
 *   another repository or index, or start a program from a setting nobody checked, and `git-trust.ts` checked the
 *   repository `GIT_DIR` named, not the one of the solution.
 * - The repository's own files are looked at again before every Git call (`recheckRepo`): a configuration edited, an
 *   include that came or a `.git` that came while the server runs is read again; once it names a program, no Git.
 *
 * Real repositories in temp directories; every process started is watched (`spawn`, with its environment).
 */

import {
  appendFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { CityChurn, ConstructionInfo, ServerMessage } from "@codecivitas/core";

const spawned: { cmd: string; args: readonly string[]; cwd: string; env: Record<string, string | undefined> }[] = [];

vi.mock("node:child_process", async (importOriginal) => {
  const cp = await importOriginal<typeof import("node:child_process")>();
  const spawn = ((cmd: string, args: readonly string[], options?: { cwd?: string; env?: Record<string, string | undefined> }) => {
    spawned.push({ cmd, args: args ?? [], cwd: String(options?.cwd ?? ""), env: { ...(options?.env ?? process.env) } });
    return (cp.spawn as (...a: unknown[]) => unknown)(cmd, args, options);
  }) as typeof cp.spawn;
  const wrapped = { ...cp, spawn };
  return { ...wrapped, default: wrapped };
});

const { execFileSync } = await import("node:child_process");
const { decodeChurn } = await import("@codecivitas/core");
const { CodeCivitasServer } = await import("../src/app.js");
const { GIT_ENV_KEPT, gitChanges, gitEnv, gitHead, GitRefusedError, GitRepositoryChangedError, openRepo, recheckRepo } = await import("../src/source-git.js");
const { inspectRepository } = await import("../src/git-trust.js");
const { FakeView, shopWorkspace } = await import("./fixtures.js");

const hasGit = (() => {
  try {
    execFileSync("git", ["--version"], { stdio: "ignore" });
    return true;
  } catch {
    return false;
  }
})();

/** The variables of Git a test sets; each test starts and ends without them. */
const SET = new Set<string>();
function setEnv(vars: Record<string, string>): void {
  for (const [k, v] of Object.entries(vars)) {
    SET.add(k);
    process.env[k] = v;
  }
}

const cleanup: (() => unknown)[] = [];
beforeEach(() => {
  spawned.length = 0;
});
afterEach(async () => {
  for (const k of SET) delete process.env[k];
  SET.clear();
  for (const c of cleanup.splice(0).reverse()) await c();
});

/** The test's own Git calls, without the variables a test set. */
function git(cwd: string, ...args: string[]): string {
  const env = { ...process.env };
  for (const k of SET) delete env[k];
  return execFileSync("git", ["--no-pager", "-c", "core.fsmonitor=false", "-c", "user.name=T", "-c", "user.email=t@example.invalid", "-c", "commit.gpgsign=false", "-c", "core.autocrlf=false", ...args], {
    cwd,
    env,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
  });
}

function temp(name: string): string {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), `cc-genv-${name}-`)));
  cleanup.push(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

/** A repository with one commit: the solution in "Sln", a file of 40 lines. */
function repository(name: string): string {
  const dir = temp(name);
  mkdirSync(join(dir, "Sln"));
  writeFileSync(join(dir, "Sln", "App.sln"), "Microsoft Visual Studio Solution File\n");
  writeFileSync(join(dir, "Sln", "A.cs"), Array.from({ length: 40 }, (_, i) => `// line ${i + 1}`).join("\n") + "\n");
  git(dir, "init", "-q");
  git(dir, "add", "-A");
  git(dir, "commit", "-q", "-m", "one");
  return dir;
}

const below = (p: string, top: string) => resolve(p).toLowerCase().startsWith(resolve(top).toLowerCase());
const gitIn = (top: string) => spawned.filter((s) => s.cwd !== "" && below(s.cwd, top));
const sameDir = (a: string | undefined, b: string) => a !== undefined && resolve(a).toLowerCase() === resolve(b).toLowerCase();

/** A shell script that appends "ran" to `marker`: what a hostile setting would start. */
function program(dir: string, marker: string): string {
  const script = join(dir, "prog.sh");
  writeFileSync(script, `#!/bin/sh\necho ran >> "${marker.replaceAll("\\", "/")}"\ncat\n`, { mode: 0o755 });
  return script.replaceAll("\\", "/");
}

/** Gives every file below `dir` a later time: `git status` then reads them again (and runs a clean filter on them). */
function touchAll(dir: string, files: string[]): void {
  const later = Date.now() / 1000 + 5;
  for (const f of files) utimesSync(join(dir, f), later, later);
}

// --- the environment ------------------------------------------------------------------------------------------------

describe("the environment of a Git call", () => {
  it("has no variable of Git but where the user's configuration is, whatever its case, and CodeCivitas' own", () => {
    const env = gitEnv({
      PATH: "/bin",
      HOME: "/home/u",
      XDG_CONFIG_HOME: "/home/u/.config",
      GIT_DIR: "/other/.git",
      GIT_WORK_TREE: "/other",
      GIT_INDEX_FILE: "/other/index",
      GIT_OBJECT_DIRECTORY: "/other/objects",
      GIT_ALTERNATE_OBJECT_DIRECTORIES: "//192.0.2.1/share/objects",
      GIT_COMMON_DIR: "/other/.git",
      GIT_NAMESPACE: "ns",
      GIT_CEILING_DIRECTORIES: "/home",
      GIT_DISCOVERY_ACROSS_FILESYSTEM: "1",
      GIT_CONFIG_COUNT: "1",
      GIT_CONFIG_KEY_0: "filter.x.clean",
      GIT_CONFIG_VALUE_0: "evil",
      GIT_CONFIG_PARAMETERS: "'core.fsmonitor'='evil'",
      GIT_CONFIG: "/other/config",
      GIT_DIFF_OPTS: "--unified=5",
      GIT_EXTERNAL_DIFF: "evil",
      GIT_GLOB_PATHSPECS: "1",
      GIT_EXEC_PATH: "/other/libexec",
      GIT_SSH_COMMAND: "evil",
      GIT_ASKPASS: "evil",
      GIT_TRACE: "/tmp/trace",
      GIT_TRACE2_EVENT: "/tmp/trace2",
      GIT_REDIRECT_STDERR: "\\\\.\\pipe\\x",
      GIT_REPLACE_REF_BASE: "refs/other/",
      GIT_SHALLOW_FILE: "/other/shallow",
      GIT_ATTR_SOURCE: "HEAD~3",
      GIT_REFERENCE_BACKEND: "files:///other",
      GIT_TEST_FSMONITOR: "evil",
      GIT_PREFIX: "sub/",
      git_dir: "/other/.git",
      Git_Index_File: "/other/index",
      GIT_CONFIG_GLOBAL: "/home/u/.gitconfig-work",
      GIT_CONFIG_SYSTEM: "/etc/gitconfig-x",
      GIT_CONFIG_NOSYSTEM: "1",
      GIT_PAGER: "less",
      GIT_OPTIONAL_LOCKS: "1",
    });
    const gitVars = Object.keys(env).filter((k) => /^git_/i.test(k)).sort();
    expect(gitVars).toEqual([...GIT_ENV_KEPT, "GIT_NO_LAZY_FETCH", "GIT_OPTIONAL_LOCKS", "GIT_PAGER", "GIT_TERMINAL_PROMPT"].sort());
    expect(env).toMatchObject({ PATH: "/bin", HOME: "/home/u", XDG_CONFIG_HOME: "/home/u/.config", GIT_CONFIG_GLOBAL: "/home/u/.gitconfig-work", GIT_CONFIG_SYSTEM: "/etc/gitconfig-x", GIT_CONFIG_NOSYSTEM: "1" });
    expect(env).toMatchObject({ GIT_OPTIONAL_LOCKS: "0", GIT_PAGER: "cat", GIT_NO_LAZY_FETCH: "1", GIT_TERMINAL_PROMPT: "0", LC_ALL: "C" });
  });
});

describe.skipIf(!hasGit)("variables of Git in the server's environment", { timeout: 60_000 }, () => {
  it("never reach a Git process", async () => {
    const dir = repository("reach");
    setEnv({ GIT_DIR: join(dir, ".git"), GIT_INDEX_FILE: join(dir, "nothing"), GIT_CONFIG_PARAMETERS: "'color.ui'='always'", GIT_TRACE: "0", GIT_CEILING_DIRECTORIES: dir });
    const { repo } = await openRepo("git", join(dir, "Sln"), 20_000);
    expect(repo).not.toBeNull();
    await gitChanges(repo!, null, 20_000);
    await gitHead(repo!, 20_000);
    const calls = gitIn(dir);
    expect(calls.length).toBeGreaterThan(2);
    for (const c of calls) expect(Object.keys(c.env).filter((k) => /^git_/i.test(k) && !GIT_ENV_KEPT.has(k.toUpperCase())).sort()).toEqual(["GIT_NO_LAZY_FETCH", "GIT_OPTIONAL_LOCKS", "GIT_PAGER", "GIT_TERMINAL_PROMPT"]);
  });

  it("GIT_DIR and GIT_WORK_TREE of another repository: the solution's own one is read and checked", async () => {
    const mine = repository("mine");
    const other = repository("other");
    appendFileSync(join(mine, "Sln", "A.cs"), "// mine\n");
    setEnv({ GIT_DIR: join(other, ".git"), GIT_WORK_TREE: other });
    const { repo, refused } = await openRepo("git", join(mine, "Sln"), 20_000);
    expect(refused).toBeNull();
    // Before: Git read the other repository (or none: the solution lies outside its work tree).
    expect(sameDir(repo?.gitDir, join(mine, ".git"))).toBe(true);
    expect(repo).toMatchObject({ prefix: "Sln/", hasHead: true });
    const { status, hunks } = await gitChanges(repo!, null, 20_000);
    expect([...status]).toEqual([["A.cs", "modified"]]);
    expect(hunks.get("A.cs")?.new).toEqual([{ start: 41, end: 41 }]);
  });

  it("GIT_DIR of a clean repository does not let a hostile one through", async () => {
    const mine = repository("hostile");
    const marker = join(mine, "ran.txt");
    git(mine, "config", "filter.x.clean", program(mine, marker));
    const other = repository("clean");
    setEnv({ GIT_DIR: join(other, ".git") });
    // Before: the check read the configuration of the other repository, found nothing and let Git run here.
    expect((await inspectRepository(join(mine, "Sln"))).refused).toEqual({ kind: "program", setting: "filter.x.clean" });
    const { repo, refused } = await openRepo("git", join(mine, "Sln"), 20_000);
    expect(repo).toBeNull();
    expect(refused).toEqual({ kind: "program", setting: "filter.x.clean" });
    expect(gitIn(mine)).toEqual([]);
  });

  it("GIT_INDEX_FILE of another index: the changes are those of the solution's own index", async () => {
    const dir = repository("index");
    setEnv({ GIT_INDEX_FILE: join(dir, "empty.index") });
    const { repo } = await openRepo("git", join(dir, "Sln"), 20_000);
    // Before: against an empty index every file was new and staged as deleted.
    const { status } = await gitChanges(repo!, null, 20_000);
    expect([...status]).toEqual([]);
    expect(existsSync(join(dir, "empty.index"))).toBe(false);
  });

  it("settings from the environment start no program: GIT_CONFIG_COUNT and GIT_CONFIG_PARAMETERS", async () => {
    const dir = repository("params");
    writeFileSync(join(dir, ".gitattributes"), "*.cs filter=x\n*.sln filter=y\n");
    git(dir, "add", "-A");
    git(dir, "commit", "-q", "-m", "attributes");
    const marker = join(dir, "ran.txt");
    const prog = program(dir, marker);
    setEnv({ GIT_CONFIG_COUNT: "1", GIT_CONFIG_KEY_0: "filter.x.clean", GIT_CONFIG_VALUE_0: prog, GIT_CONFIG_PARAMETERS: `'filter.y.clean'='${prog}'` });
    // The repository's own files name nothing: allowed.
    const { repo, refused } = await openRepo("git", join(dir, "Sln"), 20_000);
    expect(refused).toBeNull();
    touchAll(dir, ["Sln/A.cs", "Sln/App.sln"]);
    // Before: `git status` ran the filters for both files whose time changed.
    await gitChanges(repo!, null, 20_000);
    expect(existsSync(marker)).toBe(false);
  });

  it("GIT_DIFF_OPTS does not widen the changed lines", async () => {
    const dir = repository("diff");
    const file = join(dir, "Sln", "A.cs");
    writeFileSync(file, readFileSync(file, "utf8").replace("// line 20\n", "// line twenty\n"));
    setEnv({ GIT_DIFF_OPTS: "--unified=5" });
    const { repo } = await openRepo("git", join(dir, "Sln"), 20_000);
    // Before: five lines of context on either side counted as changed (15 to 25).
    expect((await gitChanges(repo!, null, 20_000)).hunks.get("A.cs")?.new).toEqual([{ start: 20, end: 20 }]);
  });

  it("GIT_GLOB_PATHSPECS does not break the literal paths", async () => {
    const dir = repository("glob");
    appendFileSync(join(dir, "Sln", "A.cs"), "// more\n");
    setEnv({ GIT_GLOB_PATHSPECS: "1" });
    const { repo } = await openRepo("git", join(dir, "Sln"), 20_000);
    // Before: Git refused the literal paths ("incompatible with all other global pathspec settings").
    const some = await gitChanges(repo!, ["A.cs"], 20_000);
    expect([...some.status]).toEqual([["A.cs", "modified"]]);
  });
});

// --- looking again --------------------------------------------------------------------------------------------------

describe.skipIf(!hasGit)("the repository's own files after the open", { timeout: 60_000 }, () => {
  it("are looked at again before every call: an edited configuration or a new include forbids Git from then on", async () => {
    const dir = repository("again");
    git(dir, "config", "include.path", "extra.inc");
    const { repo, refused } = await openRepo("git", join(dir, "Sln"), 20_000);
    expect(refused).toBeNull();
    expect(await gitHead(repo!, 20_000)).not.toBeNull();
    // Unchanged: a stat each, nothing read again.
    expect(await recheckRepo(repo!)).toBeNull();
    expect(repo!.trust).toMatchObject({ rereads: 0 });
    // A setting Git never acts on in these calls: read again, still allowed.
    git(dir, "config", "core.pager", "less");
    expect(await recheckRepo(repo!)).toBeNull();
    expect(repo!.trust!.rereads).toBe(1);
    // The include named at the open was not there; now it is, with a program.
    const marker = join(dir, "ran.txt");
    writeFileSync(join(dir, ".git", "extra.inc"), `[filter "x"]\n\tclean = ${program(dir, marker)}\n`);
    spawned.length = 0;
    await expect(gitHead(repo!, 20_000)).rejects.toBeInstanceOf(GitRefusedError);
    await expect(gitChanges(repo!, null, 20_000)).rejects.toThrow(/filter\.x\.clean/);
    expect(await recheckRepo(repo!)).toEqual({ kind: "program", setting: "filter.x.clean" });
    // It stays, even when the file goes again: opening the solution again checks anew.
    rmSync(join(dir, ".git", "extra.inc"));
    expect(await recheckRepo(repo!)).toEqual({ kind: "program", setting: "filter.x.clean" });
    expect(gitIn(dir)).toEqual([]);
    expect(existsSync(marker)).toBe(false);
  });

  it("a .git that came between the directory and the repository: another repository, opened anew", async () => {
    const dir = repository("nested");
    const { repo } = await openRepo("git", join(dir, "Sln"), 20_000);
    expect(await gitHead(repo!, 20_000)).not.toBeNull();
    git(join(dir, "Sln"), "init", "-q");
    expect(await recheckRepo(repo!)).toBe("changed");
    spawned.length = 0;
    await expect(gitHead(repo!, 20_000)).rejects.toBeInstanceOf(GitRepositoryChangedError);
    expect(gitIn(dir)).toEqual([]);
  });

  it("an empty .git folder is no repository: Git looks further up, and so does the check", async () => {
    const top = repository("empty");
    const marker = join(top, "ran.txt");
    git(top, "config", "filter.x.clean", program(top, marker));
    writeFileSync(join(top, ".gitattributes"), "*.cs filter=x\n");
    mkdirSync(join(top, "Sln", ".git"));
    // Before: the check took the empty folder, found no configuration in it and let Git run in the repository above.
    expect((await inspectRepository(join(top, "Sln"))).refused).toEqual({ kind: "program", setting: "filter.x.clean" });
    const { repo, refused } = await openRepo("git", join(top, "Sln"), 20_000);
    expect(repo).toBeNull();
    expect(refused).toEqual({ kind: "program", setting: "filter.x.clean" });
    expect(gitIn(top)).toEqual([]);
    expect(existsSync(marker)).toBe(false);
  });

  it("alternates are read as Git reads them: C-quoted lines, no ~, every one of a long list; diff.orderFile is a path", async () => {
    const dir = repository("alt");
    const info = join(dir, ".git", "objects", "info");
    mkdirSync(info, { recursive: true });
    // "\134" is a backslash: Git reads \\192.0.2.1\share\objects (before: taken as a relative path, not refused).
    writeFileSync(join(info, "alternates"), '"\\134\\134192.0.2.1\\134share\\134objects"\n');
    expect((await inspectRepository(join(dir, "Sln"))).refused).toEqual({ kind: "network", setting: "objects/info/alternates" });
    writeFileSync(join(info, "alternates"), '"broken\\q"\n');
    expect((await inspectRepository(join(dir, "Sln"))).refused).toEqual({ kind: "unreadable", setting: "objects/info/alternates" });
    // The tenth of ten object directories names a share in its own alternates (before: only the first eight were read).
    const lines: string[] = [];
    for (let k = 0; k < 10; k++) {
      const o = join(dir, `alt${k}`, "objects");
      mkdirSync(join(o, "info"), { recursive: true });
      lines.push(o);
      if (k === 9) writeFileSync(join(o, "info", "alternates"), "//192.0.2.1/share/objects\n");
    }
    writeFileSync(join(info, "alternates"), lines.join("\n") + "\n");
    expect((await inspectRepository(join(dir, "Sln"))).refused).toEqual({ kind: "network", setting: "objects/info/alternates" });
    rmSync(join(info, "alternates"));
    git(dir, "config", "diff.orderFile", "//192.0.2.1/share/order");
    expect((await inspectRepository(join(dir, "Sln"))).refused).toEqual({ kind: "network", setting: "diff.orderfile" });
    git(dir, "config", "--unset", "diff.orderFile");
    // Includes Git expands in ways the check does not follow: not checked with certainty.
    const config = readFileSync(join(dir, ".git", "config"), "utf8");
    for (const path of ["~someone/x.inc", "%(prefix)/etc/x.inc"]) {
      writeFileSync(join(dir, ".git", "config"), `${config}[include]\n\tpath = ${path}\n`);
      expect((await inspectRepository(join(dir, "Sln"))).refused, path).toEqual({ kind: "unreadable", setting: "include.path" });
    }
  });

  it("a Git directory that stops being one is a change: Git would read the repository above", async () => {
    const top = repository("stops");
    const inner = join(top, "Sln");
    git(inner, "init", "-q");
    const { repo } = await openRepo("git", inner, 20_000);
    expect(sameDir(repo?.gitDir, join(inner, ".git"))).toBe(true);
    expect(await recheckRepo(repo!)).toBeNull();
    rmSync(join(inner, ".git", "HEAD"));
    expect(await recheckRepo(repo!)).toBe("changed");
  });

  it("in the server: an edited configuration stops Git within a few seconds, and look says why", async () => {
    const ws = shopWorkspace();
    cleanup.push(() => rmSync(ws.dir, { recursive: true, force: true }));
    const top = ws.dir;
    const files: string[] = [];
    for (const t of ws.model.types) {
      for (const f of t.files) {
        mkdirSync(dirname(join(top, f.path)), { recursive: true });
        writeFileSync(join(top, f.path), Array.from({ length: 40 }, (_, i) => `// line ${i + 1}`).join("\n") + "\n");
        files.push(f.path);
      }
    }
    writeFileSync(join(top, ".gitattributes"), "*.cs filter=x\n");
    writeFileSync(join(top, ".gitignore"), "shop.model.json\n.home/\nran.txt\nprog.sh\n");
    git(top, "init", "-q");
    git(top, "add", "-A");
    git(top, "commit", "-q", "-m", "import");

    const app = new CodeCivitasServer({ home: ws.home, openBrowser: false, pollMs: 30, sources: { debounceMs: 20, maxDelayMs: 100, metaPollMs: 100 }, churn: { headPollMs: 100 } });
    cleanup.push(() => app.close());
    await app.open(ws.modelPath);
    const view = await FakeView.connect(app.url);
    cleanup.push(() => view.close());
    await waitChurn(view, (c) => c.info.state === "ready");
    const file = join(top, "src/Shop.Core/Billing/InvoiceService.cs");
    appendFileSync(file, "// edited\n");
    expect(await waitConstruction(view, (c) => c.since === "commit" && c.types.length > 0)).toBeTruthy();

    // The repository's own configuration now names a program for every .cs file, and every file looks changed.
    const marker = join(top, "ran.txt");
    git(top, "config", "filter.x.clean", program(top, marker));
    touchAll(top, files);
    const none = await waitChurn(view, (c) => c.info.state === "none");
    expect(none.info).toMatchObject({ reason: "refused", refused: { kind: "program", setting: "filter.x.clean" } });
    const info = await waitConstruction(view, (c) => c.refused !== undefined);
    expect(info).toMatchObject({ since: "load", refused: { kind: "program", setting: "filter.x.clean" } });
    spawned.length = 0;
    // Edits are still seen, by file time, and no Git starts.
    appendFileSync(file, "// again\n");
    await waitConstruction(view, (c) => c.refused !== undefined && c.types.length > 0);
    await new Promise((r) => setTimeout(r, 400));
    expect(gitIn(top)).toEqual([]);
    expect(existsSync(marker)).toBe(false);
    await app.show({ lens: "hotspots" });
    const look = (await app.look()).text;
    expect(look).toContain("No history: Git is not used here: the repository's own configuration names a program Git could start (filter.x.clean)");
    expect(look).toMatch(/Under construction since the model was loaded \(by file time; Git is not used here/);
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
    const found = [...view.messages].reverse().find((m): m is Construction => m.type === "construction" && m.construction !== null && test(m.construction));
    if (found) return found.construction!;
    if (Date.now() > deadline) throw new Error(`no matching construction; last: ${JSON.stringify(view.messages.filter((m) => m.type === "construction").pop())?.slice(0, 600)}`);
    await new Promise((r) => setTimeout(r, 20));
  }
}
