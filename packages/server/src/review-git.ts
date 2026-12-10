/**
 * What a branch changed, for the review of the changed places: the base the branch is compared
 * with and its diff with the working tree, which is what the analysis shows. Git is only read, through the checked
 * repository of `source-git.ts` (argument lists, no shell, no program of the repository, nothing fetched).
 *
 * Decisions:
 *
 * - **The base** (`branch`): the merge base with the default branch, of the candidates (`origin/HEAD`, `origin/main`,
 *   `main`, `origin/master`, `master`, `origin/develop`, `develop`, `origin/dev`, `dev`, never the current branch or its
 *   remote) the one closest to HEAD that has commits on top. Without one the branch has nothing of its own: then only
 *   uncommitted work counts (`uncommitted`), said as such.
 * - **The working tree, not HEAD**: saved but uncommitted work is in the analysis too, so it is in the diff; untracked
 *   source files count whole.
 * - **Bounded**: the diff is read up to `REVIEW_DIFF_BYTES`; more is cut at the end of the last whole file block, Git
 *   is stopped there, and it is said (`BoundedDiff`).
 */

import { gitChanges, openRepo, recheckRepo, runGit, type GitRepo, type GitRun } from "./source-git.js";

export const REVIEW_DIFF_BYTES = 16 * 1024 * 1024;
const BASES = ["origin/main", "main", "origin/master", "master", "origin/develop", "develop", "origin/dev", "dev"];
/** A ref name Git may be given: no option, no range, no spaces. */
const REF = /^(?!-)(?!.*\.\.)[A-Za-z0-9._\/-]{1,200}$/;
const HASH = /^[0-9a-f]{40,64}$/;

export type ReviewScope = "branch" | "uncommitted";

export interface ReviewDiff {
  base: { kind: ReviewScope; ref?: string; commit: string };
  /** The unified diff (`-U0`), paths relative to the solution directory. */
  text: string;
  /** Source files Git does not track yet, relative to the solution directory. */
  untracked: string[];
  truncated: boolean;
}

export class ReviewGitError extends Error {}

/** How Git begins the block of a file in a diff. */
const BLOCK_START = "diff --git ";

/**
 * A diff read in chunks up to a limit. The first chunk that does not fit ends it: the text is cut back to the end of
 * the last whole file block (`diff --git`), so no half block is read and no later hunk is credited to the file before
 * the gap; nothing after it is taken, and `add` answers false so Git can be stopped.
 */
export class BoundedDiff {
  text = "";
  truncated = false;

  constructor(private readonly limit: number) {}

  /** Takes a chunk; false once the limit was reached (this chunk and all after it are left out). */
  add(chunk: string): boolean {
    if (this.truncated) return false;
    if (this.text.length + chunk.length <= this.limit) {
      this.text += chunk;
      return true;
    }
    this.truncated = true;
    // The block that crosses the limit is incomplete: the text ends before it, on the newline that ends the last whole
    // one (a block whose newline is the last character within the limit is whole).
    const head = (this.text + chunk).slice(0, this.limit + BLOCK_START.length);
    const cut = head.lastIndexOf(`\n${BLOCK_START}`);
    this.text = cut < 0 ? "" : head.slice(0, cut + 1);
    return false;
  }
}

async function call(repo: GitRepo, args: string[], timeoutMs: number, onChunk?: (s: string) => void | "stop"): Promise<GitRun> {
  const refused = await recheckRepo(repo);
  if (refused) throw new ReviewGitError("Git is not used in this repository any more (its settings changed).");
  return runGit(repo.git, repo.cwd, args, timeoutMs, onChunk);
}

async function line(repo: GitRepo, args: string[], timeoutMs: number): Promise<string | null> {
  const r = await call(repo, args, timeoutMs);
  return r.code === 0 ? r.stdout.trim().split(/\r?\n/)[0]! : null;
}

/** The base the branch is compared with: a ref and the commit they share; null: compare with HEAD only. */
async function branchBase(repo: GitRepo, head: string, timeoutMs: number): Promise<{ ref: string; commit: string } | null> {
  const current = await line(repo, ["symbolic-ref", "-q", "--short", "HEAD"], timeoutMs);
  const remoteHead = await line(repo, ["symbolic-ref", "-q", "--short", "refs/remotes/origin/HEAD"], timeoutMs);
  const candidates = [...new Set([...(remoteHead && REF.test(remoteHead) ? [remoteHead] : []), ...BASES])].filter((r) => r !== current && r !== `origin/${current}`);
  let best: { ref: string; commit: string; ahead: number } | null = null;
  for (const ref of candidates) {
    const commit = await line(repo, ["rev-parse", "--verify", "-q", "--end-of-options", `${ref}^{commit}`], timeoutMs);
    if (!commit || !HASH.test(commit)) continue;
    const base = await line(repo, ["merge-base", head, commit], timeoutMs);
    if (!base || !HASH.test(base) || base === head) continue;
    const ahead = Number(await line(repo, ["rev-list", "--count", `${base}..${head}`], timeoutMs));
    if (!Number.isFinite(ahead) || ahead <= 0) continue;
    if (!best || ahead < best.ahead) best = { ref, commit: base, ahead };
  }
  return best ? { ref: best.ref, commit: best.commit } : null;
}

/** The diff of the working tree against the base of the branch (or HEAD). Throws `ReviewGitError` with the reason. */
export async function reviewDiff(git: string, solutionDir: string, scope: ReviewScope, timeoutMs = 30_000): Promise<ReviewDiff> {
  const { repo, refused } = await openRepo(git, solutionDir, timeoutMs);
  if (refused) throw new ReviewGitError(`Git is not used in this repository: its settings name a program or a network path (${refused.setting}).`);
  if (!repo) throw new ReviewGitError("The solution lies in no Git repository, or Git is not installed: there is nothing to compare with.");
  if (!repo.hasHead) throw new ReviewGitError("The repository has no commit yet: there is nothing to compare with.");
  const head = await line(repo, ["rev-parse", "--verify", "-q", "HEAD"], timeoutMs);
  if (!head || !HASH.test(head)) throw new ReviewGitError("Git could not name the last commit.");
  const branch = scope === "branch" ? await branchBase(repo, head, timeoutMs) : null;
  const commit = branch?.commit ?? head;
  const diff = new BoundedDiff(REVIEW_DIFF_BYTES);
  const r = await call(
    repo,
    ["--literal-pathspecs", "diff", "--no-color", "--no-ext-diff", "--no-textconv", "--ignore-submodules=all", ...(repo.promisor ? ["--no-renames"] : []), "-U0", "--relative", "--src-prefix=a/", "--dst-prefix=b/", commit, "--", "."],
    timeoutMs,
    (s) => (diff.add(s) ? undefined : "stop"),
  );
  // Stopped because the diff was full: Git's exit code is that of a killed process.
  if (r.code !== 0 && !r.stopped) throw new ReviewGitError(`git diff failed (${r.code}).`);
  const { text, truncated } = diff;
  const { status } = await gitChanges(repo, null, timeoutMs);
  // Build output that a repository without an ignore file shows as untracked is no work of the branch.
  const untracked = [...status].filter(([path, change]) => change === "added" && /\.cs$/i.test(path) && !/(^|\/)(bin|obj)\//i.test(path) && !text.includes(` b/${path}\n`)).map(([path]) => path);
  return {
    base: { kind: branch ? "branch" : "uncommitted", ...(branch ? { ref: branch.ref } : {}), commit: commit.slice(0, 10) },
    text,
    untracked: untracked.slice(0, 1000),
    truncated,
  };
}
