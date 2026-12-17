/**
 * The few Git calls for the buildings under construction and the history of the lens Hotspots (`churn.ts`),
 * as child processes with a time limit. No library: `git` on the PATH does what is needed, and without it the server
 * follows the sources by file time alone and the lens says it has no history.
 *
 * Every call reads; none runs a program of the repository: no fsmonitor, no pager, no external diff or textconv, no
 * signature check (`gpg`), no hooks (reading commands have none), and `GIT_OPTIONAL_LOCKS=0`, so not even the index is
 * written. Nothing is fetched (`GIT_NO_LAZY_FETCH=1`: a partial clone does not load a missing object from its remote,
 * so no `uploadpack` or SSH command starts and no connection is made; its history is read without renames). And
 * before the first call the repository's own files are read without Git (`git-trust.ts`): where they name a program
 * Git could start (a filter's `clean` runs on `git status`) or a network path, no Git is called at all. Before every
 * later call they are looked at again (`recheckRepo`): edited while the server runs, they are read again, and Git is
 * not called any more once they name such a thing.
 *
 * The environment of the server reaches Git without Git's own variables (`gitEnv`): a `GIT_DIR`, `GIT_INDEX_FILE` or
 * `GIT_CONFIG_PARAMETERS` of the shell the server was started from (a hook, a script of another repository) must not
 * make Git read another repository, another index or settings nobody checked.
 */

import { spawn } from "node:child_process";
import { realpath } from "node:fs/promises";
import { constants, setPriority } from "node:os";
import { isAbsolute, resolve } from "node:path";
import { DiffReader, parseStatus, type FileHunks } from "./construction.js";
import { inspectionChanged, inspectRepository, isNetworkPath, type GitInspection } from "./git-trust.js";
import type { ConstructionChange, GitRefusal } from "@codecivitas/core";
import { programPath } from "@codecivitas/provider-aicb";

export interface GitRepo {
  /** The Git binary. */
  git: string;
  /** The solution directory (the working directory of every call). */
  cwd: string;
  /** `git rev-parse --show-prefix`: the solution directory below the top of the work tree, "" or ending in "/". */
  prefix: string;
  /** Absolute Git directory of this work tree (a linked work tree has its own). */
  gitDir: string;
  /** Absolute common Git directory (refs, packed-refs). */
  commonDir: string;
  /** False in a repository without a commit yet: everything in it is new. */
  hasHead: boolean;
  /** A partial clone: objects may be missing, and none is loaded (no renames in the history, no lines without them). */
  promisor?: boolean;
  /** The check of the repository's own files (`openRepo`), looked at again before every call (`recheckRepo`). */
  trust?: RepoTrust;
}

/** The check of a repository's own files (`git-trust.ts`) as it was made, and what came of looking again. */
export interface RepoTrust {
  /** The directory it was made for (the solution directory). */
  readonly dir: string;
  /** The last inspection that allowed Git, with how its files looked then. */
  seen: GitInspection;
  /** Set once the files forbid Git: it stays (opening the solution again checks anew). */
  refused: GitRefusal | null;
  /** Set once the directory lies in another repository than the one opened (a `.git` came or went). */
  changed: boolean;
  /** The look running now; the calls that come meanwhile wait for it. */
  running: Promise<void> | null;
  /** For measuring: looks, and how many of them read the files again. */
  checks: number;
  rereads: number;
}

/** Thrown by a Git call when the repository's own files forbid Git since they were last checked (`recheckRepo`). */
export class GitRefusedError extends Error {
  constructor(readonly refused: GitRefusal) {
    super(`Git is not used here any more (${refused.kind}: ${refused.setting})`);
  }
}

/** Thrown by a Git call when the directory lies in another repository than the one opened: open it again. */
export class GitRepositoryChangedError extends Error {
  constructor() {
    super("the directory lies in another repository now");
  }
}

/**
 * The variables of Git that reach its calls from the environment: only where the user's own configuration is
 * (`GIT_CONFIG_GLOBAL`, `GIT_CONFIG_SYSTEM`, `GIT_CONFIG_NOSYSTEM`), trusted like `HOME` and `XDG_CONFIG_HOME`.
 * Every other `GIT_*` is left out, whatever its case: those that choose the repository, the index or the objects
 * (`GIT_DIR`, `GIT_WORK_TREE`, `GIT_COMMON_DIR`, `GIT_INDEX_FILE`, `GIT_OBJECT_DIRECTORY`,
 * `GIT_ALTERNATE_OBJECT_DIRECTORIES`, `GIT_NAMESPACE`, `GIT_CEILING_DIRECTORIES`, `GIT_DISCOVERY_ACROSS_FILESYSTEM`,
 * `GIT_REFERENCE_BACKEND`, `GIT_REPLACE_REF_BASE`, `GIT_NO_REPLACE_OBJECTS`, `GIT_GRAFT_FILE`, `GIT_SHALLOW_FILE`,
 * `GIT_QUARANTINE_PATH`, `GIT_ATTR_SOURCE`), settings nobody checked (`GIT_CONFIG_COUNT` with `GIT_CONFIG_KEY_n` and
 * `GIT_CONFIG_VALUE_n`, `GIT_CONFIG_PARAMETERS`, `GIT_CONFIG`), what changes the output read here (`GIT_DIFF_OPTS`
 * overrides `-U0`, `GIT_GLOB_PATHSPECS` and its kin, `GIT_EXTERNAL_DIFF`), programs (`GIT_EXEC_PATH`: the reading calls
 * are built in, and the binary knows its own; `GIT_SSH*`, `GIT_ASKPASS`, `GIT_EDITOR`, `GIT_PAGER`), traces that would
 * write the server's background calls into the user's files (`GIT_TRACE*`, `GIT_REDIRECT_*`), Git's internal ones
 * (`GIT_PREFIX`, `GIT_INTERNAL_*`, `GIT_TEST_*`) and any a later Git adds. Then CodeCivitas' own.
 */
export const GIT_ENV_KEPT: ReadonlySet<string> = new Set(["GIT_CONFIG_GLOBAL", "GIT_CONFIG_SYSTEM", "GIT_CONFIG_NOSYSTEM"]);

/** The environment of a Git call (`GIT_ENV_KEPT`). */
export function gitEnv(env: NodeJS.ProcessEnv = process.env): NodeJS.ProcessEnv {
  const out: NodeJS.ProcessEnv = {};
  for (const [key, value] of Object.entries(env)) {
    if (value === undefined) continue;
    // Windows reads the names of variables without regard to case.
    if (/^git_/i.test(key) && !GIT_ENV_KEPT.has(key.toUpperCase())) continue;
    out[key] = value;
  }
  // Without optional locks `git status` does not refresh the index, so following the index never sees its own call.
  // No lazy fetch: a partial clone would start its remote's `uploadpack` (a program of the repository) to load a
  // missing object, or connect to its host.
  return { ...out, GIT_OPTIONAL_LOCKS: "0", GIT_TERMINAL_PROMPT: "0", GIT_PAGER: "cat", GIT_NO_LAZY_FETCH: "1", LC_ALL: "C" };
}

export interface GitRun {
  stdout: string;
  code: number | null;
  /** `onChunk` wanted no more output: Git was stopped there, so `code` says nothing about the call. */
  stopped?: true;
}

/** Settings that keep the output stable whatever the user configured, and stop `status` from writing the index. */
// `core.fsmonitor` names a program Git runs on `status`; a `.git/config` from an unpacked archive must not start one.
const STABLE = ["--no-pager", "-c", "core.fsmonitor=false", "-c", "core.quotepath=false", "-c", "color.ui=false", "-c", "diff.noprefix=false", "-c", "diff.mnemonicPrefix=false", "-c", "status.relativePaths=false"];

/**
 * The Git to start: a bare name ("git") found on the absolute folders of the PATH once and started by its path, since
 * Git runs in the folder of the solution, and a `git.exe` there must not run instead (`programPath`). A path as given.
 */
function gitProgram(git: string): string {
  if (git.includes("/") || git.includes("\\")) return git;
  const key = `${git}\u0000${process.env.PATH ?? process.env.Path ?? ""}`;
  let found = gitPrograms.get(key);
  if (found === undefined) gitPrograms.set(key, (found = programPath(git)));
  return found;
}
const gitPrograms = new Map<string, string>();

/** A message of `runGit` when the time ran out (the output read so far may still be used). */
export const GIT_TIMEOUT = "took longer than";

/**
 * Runs Git and gives its output; `onChunk` reads it as it comes instead (a large diff is never held whole). Rejects
 * when Git is missing (ENOENT) or the time runs out (the process is killed). `onChunk` returning `"stop"` wants no
 * more: Git is killed and the call resolves with `stopped`. `low`: the process runs below normal priority (a long read
 * of the history must not slow the machine the user works on).
 */
export function runGit(git: string, cwd: string, args: string[], timeoutMs: number, onChunk?: (s: string) => void | "stop", low = false): Promise<GitRun> {
  return new Promise((resolve, reject) => {
    let child;
    try {
      child = spawn(gitProgram(git), [...STABLE, ...args], {
        cwd,
        windowsHide: true,
        stdio: ["ignore", "pipe", "ignore"],
        env: gitEnv(),
      });
    } catch (e) {
      reject(e as Error);
      return;
    }
    if (low && child.pid !== undefined) {
      try {
        setPriority(child.pid, constants.priority.PRIORITY_BELOW_NORMAL);
      } catch {
        // Not allowed here: it runs at normal priority.
      }
    }
    let out = "";
    let stopped = false;
    child.stdout.setEncoding("utf8");
    child.stdout.on("data", (s: string) => {
      if (stopped) return;
      if (!onChunk) {
        out += s;
        return;
      }
      if (onChunk(s) === "stop") {
        stopped = true;
        child.kill();
      }
    });
    const timer = setTimeout(() => {
      child.kill();
      reject(new Error(`git ${args[0]} ${GIT_TIMEOUT} ${timeoutMs} ms`));
    }, timeoutMs);
    child.on("error", (e) => {
      clearTimeout(timer);
      reject(e);
    });
    child.on("close", (code) => {
      clearTimeout(timer);
      resolve(stopped ? { stdout: out, code, stopped: true } : { stdout: out, code });
    });
  });
}

/**
 * The repository the directory lies in, or null (no repository, Git missing or failing); `refused` when its own files
 * keep Git from being called (`git-trust.ts`): then no Git process was started.
 */
export async function openRepo(git: string, cwd: string, timeoutMs: number): Promise<{ repo: GitRepo | null; refused: GitRefusal | null }> {
  const seen = await inspectRepository(cwd);
  if (seen.refused) return { repo: null, refused: seen.refused };
  // No `.git` found: none Git would find either (its environment is left out), and none that was checked.
  if (!seen.found) return { repo: null, refused: null };
  const repo = await findGitRepo(git, cwd, timeoutMs);
  if (!repo) return { repo: null, refused: null };
  // Git must read the repository that was checked: where it found another one (a way of finding it the check does not
  // know), nothing more is called there. rev-parse reads no configuration that starts a program.
  if (!(await sameDirectory(repo.gitDir, seen.gitDir)) || !(await sameDirectory(repo.commonDir, seen.commonDir ?? seen.gitDir))) {
    return { repo: null, refused: { kind: "unreadable", setting: ".git (Git reads another repository than the one checked)" } };
  }
  const trust: RepoTrust = { dir: cwd, seen, refused: null, changed: false, running: null, checks: 0, rereads: 0 };
  return { repo: { ...repo, ...(seen.promisor ? { promisor: true } : {}), trust }, refused: null };
}

/**
 * Looks again at the repository's own files before a call (`git-trust.ts`): a stat of each file the last check read,
 * and the check again when one of them changed (a configuration edited while the server runs, an include that came, a
 * `.git` that came between the directory and the repository). Null while Git may be used; the refusal once it may not
 * (it stays); "changed" when the directory lies in another repository now (open it again). Calls at the same time
 * share one look. A repository without a check (made by hand) is not looked at.
 */
export async function recheckRepo(repo: GitRepo): Promise<GitRefusal | "changed" | null> {
  const t = repo.trust;
  if (!t) return null;
  if (!t.refused && !t.changed) {
    t.running ??= (async () => {
      t.checks++;
      if (!(await inspectionChanged(t.seen))) return;
      t.rereads++;
      const again = await inspectRepository(t.dir);
      if (again.refused) t.refused = again.refused;
      else if (!again.found || again.gitDir !== t.seen.gitDir || again.commonDir !== t.seen.commonDir) t.changed = true;
      else {
        t.seen = again;
        if (again.promisor) repo.promisor = true;
      }
    })().finally(() => (t.running = null));
    await t.running;
  }
  return t.refused ?? (t.changed ? "changed" : null);
}

/** The same folder, by its real path (without regard to case on Windows); never a network path. */
async function sameDirectory(a: string | undefined, b: string | undefined): Promise<boolean> {
  if (!a || !b || isNetworkPath(a) || isNetworkPath(b)) return false;
  // The promise API resolves through the system (8.3 names, links, case), as `realpath.native` does.
  const real = (p: string) => realpath(p).catch(() => null);
  const [ra, rb] = await Promise.all([real(a), real(b)]);
  if (ra === null || rb === null) return false;
  return process.platform === "win32" ? ra.toLowerCase() === rb.toLowerCase() : ra === rb;
}

/** Before a call in a repository: throws `GitRefusedError` or `GitRepositoryChangedError` where it must not be made. */
async function trusted(repo: GitRepo): Promise<void> {
  const r = await recheckRepo(repo);
  if (r === "changed") throw new GitRepositoryChangedError();
  if (r) throw new GitRefusedError(r);
}

/** The repository the directory lies in, or null (no repository, Git missing or failing, or refused: `openRepo`). */
export async function findRepo(git: string, cwd: string, timeoutMs: number): Promise<GitRepo | null> {
  return (await openRepo(git, cwd, timeoutMs)).repo;
}

async function findGitRepo(git: string, cwd: string, timeoutMs: number): Promise<GitRepo | null> {
  try {
    const r = await runGit(git, cwd, ["rev-parse", "--show-prefix", "--absolute-git-dir", "--git-common-dir", "--is-bare-repository"], timeoutMs);
    if (r.code !== 0) return null;
    const [prefix = "", gitDir = "", commonRaw = "", bare = ""] = r.stdout.split(/\r?\n/);
    if (bare.trim() === "true" || gitDir === "") return null;
    const head = await runGit(git, cwd, ["rev-parse", "--verify", "-q", "HEAD"], timeoutMs);
    const commonDir = isAbsolute(commonRaw) ? commonRaw : resolve(cwd, commonRaw);
    return { git, cwd, prefix: prefix.trim(), gitDir: gitDir.trim(), commonDir, hasHead: head.code === 0 };
  } catch {
    return null;
  }
}

/** More modified files than this, and no diff is asked for: every changed file counts for all its types. */
export const DIFF_FILES_MAX = 1000;

/** Path args after `--`, read literally (a file called "[a].cs" is not a pattern). */
function pathArgs(paths: readonly string[] | null): string[] {
  return paths === null ? ["--", "."] : ["--", ...paths];
}

/**
 * What changed since the last commit, for the whole solution directory (`paths` null) or for some files of it: the
 * change of every file, and for modified files the hunks. Paths relative to the solution directory.
 */
export async function gitChanges(
  repo: GitRepo,
  paths: readonly string[] | null,
  timeoutMs: number,
): Promise<{ status: Map<string, ConstructionChange>; hunks: Map<string, FileHunks> }> {
  await trusted(repo);
  const literal = ["--literal-pathspecs"];
  const st = await runGit(repo.git, repo.cwd, [...literal, "status", "--porcelain=v1", "-z", "--no-renames", "--untracked-files=all", "--ignore-submodules=all", ...pathArgs(paths)], timeoutMs);
  if (st.code !== 0) throw new Error(`git status failed (${st.code})`);
  const status = parseStatus(st.stdout, repo.prefix);
  const modified = [...status].filter(([, c]) => c === "modified").map(([p]) => p);
  // So many files (a format run, a branch with large changes): the districts are summarized anyway, and lines would
  // cost seconds of diff for nothing. Each file then counts for all its types.
  if (!repo.hasHead || modified.length === 0 || modified.length > DIFF_FILES_MAX) return { status, hunks: new Map() };
  const reader = new DiffReader();
  // All at once for the whole directory (one process), else only the modified ones asked for.
  const diffPaths = paths === null ? null : modified;
  const r = await runGit(
    repo.git,
    repo.cwd,
    [...literal, "diff", "--no-color", "--no-ext-diff", "--no-textconv", "--no-renames", "--ignore-submodules=all", "-U0", "--relative", "--src-prefix=a/", "--dst-prefix=b/", "HEAD", ...pathArgs(diffPaths)],
    timeoutMs,
    (s) => reader.push(s),
  );
  // A partial clone may lack the blob of the last commit, and none is loaded: the files count whole.
  if (r.code !== 0 && repo.promisor) return { status, hunks: new Map() };
  if (r.code !== 0) throw new Error(`git diff failed (${r.code})`);
  return { status, hunks: reader.end() };
}

// --- the history (lens Hotspots) --------------------------------------------------------------------------------

/**
 * Settings for reading the history: no signature check (it would start `gpg`), a bounded rename search, paths from the
 * top of the work tree whatever `diff.relative` says, UTF-8 output.
 */
const HISTORY = ["-c", "log.showSignature=false", "-c", "diff.renameLimit=1000", "-c", "diff.relative=false", "-c", "i18n.logOutputEncoding=UTF-8"];

/**
 * Fields of one commit in `gitLog`: record separator, full hash, author time, parents (none: the first commit), author
 * e-mail (last; hashed by the reader, never kept).
 */
export const LOG_FORMAT = "--format=%x1e%H%x1f%at%x1f%P%x1f%aE";

/** The last commit: full hash and committer time (s); null without one. */
export async function gitHead(repo: GitRepo, timeoutMs: number): Promise<{ hash: string; at: number } | null> {
  await trusted(repo);
  const r = await runGit(repo.git, repo.cwd, [...HISTORY, "log", "-1", "--no-color", "--format=%H%x1f%ct", "HEAD", "--"], timeoutMs);
  if (r.code !== 0) return null;
  const [hash = "", at = ""] = r.stdout.trim().split("\x1f");
  return isHash(hash) && Number.isFinite(Number(at)) ? { hash, at: Number(at) } : null;
}

/** Is the repository a shallow clone (its history ends early)? */
export async function gitShallow(repo: GitRepo, timeoutMs: number): Promise<boolean> {
  await trusted(repo);
  const r = await runGit(repo.git, repo.cwd, ["rev-parse", "--is-shallow-repository"], timeoutMs);
  return r.code === 0 && r.stdout.trim() === "true";
}

/** Is `ancestor` an ancestor of `of` (so the history after it can be read on top)? */
export async function gitIsAncestor(repo: GitRepo, ancestor: string, of: string, timeoutMs: number): Promise<boolean> {
  await trusted(repo);
  const r = await runGit(repo.git, repo.cwd, ["merge-base", "--is-ancestor", ancestor, of], timeoutMs);
  return r.code === 0;
}

/** A commit as Git names it in full (`gitHead`), so it can stand as an argument: never an option or a range. */
const isHash = (s: string) => /^[0-9a-f]{40,64}$/.test(s);

/**
 * The files of a commit (`at`, a full hash from `gitHead`; else the last one) below the solution directory,
 * NUL-separated, paths from the top of the work tree (`--full-name`, as `gitLog` gives them). Read as it comes.
 */
export async function gitTree(repo: GitRepo, timeoutMs: number, onChunk: (s: string) => void, at?: string): Promise<void> {
  if (at !== undefined && !isHash(at)) throw new Error("git ls-tree: not a commit");
  await trusted(repo);
  const r = await runGit(repo.git, repo.cwd, ["ls-tree", "-r", "-z", "--name-only", "--full-name", at ?? "HEAD"], timeoutMs, onChunk, true);
  if (r.code !== 0) throw new Error(`git ls-tree failed (${r.code})`);
}

export interface LogQuery {
  /** Commits authored or committed before this (s) are not walked: `--since`. */
  since?: number;
  /** At most this many commits, the newest. */
  maxCount: number;
  /** Only the commits after this one (a new commit on top of what was read): `<after>..<head>`. */
  after?: string;
  /**
   * The commit to read back from (a full hash from `gitHead`), so that a commit made while the history is read is not
   * in it (it is read on top with the next one, not twice); else HEAD as Git sees it then.
   */
  head?: string;
}

/**
 * The commits below the solution directory, newest first, merges left out, each with the files it changed and how
 * (`--name-status`, renames found), NUL-separated (`LOG_FORMAT`; `churn.ts` reads it). Read as it comes, at low
 * priority. Rejects on the time limit; what came until then has been read.
 */
export async function gitLog(repo: GitRepo, query: LogQuery, timeoutMs: number, onChunk: (s: string) => void): Promise<void> {
  if ((query.head !== undefined && !isHash(query.head)) || (query.after !== undefined && !isHash(query.after))) throw new Error("git log: not a commit");
  await trusted(repo);
  const head = query.head ?? "HEAD";
  const args = [
    ...HISTORY,
    "--literal-pathspecs",
    "log",
    "--no-merges",
    "-z",
    "--name-status",
    // Renames compare the content of blobs, which a partial clone may lack (and must not load).
    repo.promisor ? "--no-renames" : "-M",
    "--no-color",
    "--no-ext-diff",
    "--no-textconv",
    "--no-notes",
    "--no-abbrev",
    LOG_FORMAT,
    `--max-count=${Math.max(1, Math.floor(query.maxCount))}`,
    ...(query.since !== undefined ? [`--since=@${Math.floor(query.since)}`] : []),
    query.after ? `${query.after}..${head}` : head,
    "--",
    ".",
  ];
  const r = await runGit(repo.git, repo.cwd, args, timeoutMs, onChunk, true);
  if (r.code !== 0) throw new Error(`git log failed (${r.code})`);
}

/** Is Git there at all (to tell "no Git" from "no repository")? */
export async function gitFound(git: string, cwd: string, timeoutMs: number): Promise<boolean> {
  try {
    const r = await runGit(git, cwd, ["--version"], timeoutMs);
    return r.code === 0;
  } catch {
    return false;
  }
}
