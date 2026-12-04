/**
 * The changed lines of a source text the code panel shows (idea 3: the diff at the station of the review tour). Git
 * is only read, through the checked repository of `source-git.ts` (argument lists, no shell, no program of the
 * repository, nothing fetched); the repository's own files are looked at again before every call.
 *
 * Decisions:
 *
 * - **Compared with what.** While a review of the changed places compares with the base of the branch, with the merge
 *   base of HEAD and that branch, asked anew (a merge of it or a switch since the review moves it); else with the last
 *   commit (as the scaffolds of the buildings).
 * - **Asked when the text is asked.** The diff is made against the file as it is now, and only kept when its lines
 *   read like the text sent and the file did not change meanwhile (`core/line-changes.ts`).
 * - **A file Git is told not to look at** (assume-unchanged, skip-worktree) is not compared: Git would answer from
 *   its index, not from the file.
 * - **Renames** are looked for only when the file is new to the base: Git needs both paths, and finding them costs a
 *   diff of the whole solution folder.
 */

import { realpathSync } from "node:fs";
import {
  markedLines,
  parseFileDiffs,
  type FileDiff,
  type LiveReviewInfo,
  type SourceChanges,
  type SourceChangesBase,
  type SourceText,
} from "@codecivitas/core";
import { pathKey } from "./construction.js";
import { readInside } from "./inside.js";
import { openRepo, recheckRepo, runGit, type GitRepo } from "./source-git.js";
import { MAX_SOURCE_BYTES } from "./store.js";

/** A diff of one file longer than this is not read. */
export const FILE_DIFF_BYTES = 4 * 1024 * 1024;
/** Other files of a partial type looked at, at most. */
const OTHERS_MAX = 100;
const TIMEOUT_MS = 10_000;
const HASH = /^[0-9a-f]{40,64}$/;
/** A ref name Git may be given: no option, no range, no spaces (as in `review-git.ts`). */
const REF = /^(?!-)(?!.*\.\.)[A-Za-z0-9._\/-]{1,200}$/;

export interface FileChangesInput {
  git: string;
  solutionDir: string;
  /** The file shown, relative to the solution directory. */
  path: string;
  /** The text sent to the view and the number of its first line. */
  shown: { startLine: number; text: string };
  /** The other files of the type. */
  others?: { index: number; path: string }[];
  /** The branch a review compares with (`origin/main`). */
  reviewRef?: string;
}

const repos = new Map<string, GitRepo>();

/** The repository of the folder, kept while its files stay as checked; null without one Git may be used in. */
async function repoOf(git: string, dir: string): Promise<GitRepo | null> {
  const key = `${git}\0${dir}`;
  const known = repos.get(key);
  if (known && known.hasHead && (await recheckRepo(known)) === null) return known;
  repos.delete(key);
  const { repo } = await openRepo(git, dir, TIMEOUT_MS);
  if (!repo || !repo.hasHead) return null;
  if (repos.size >= 8) repos.clear();
  repos.set(key, repo);
  return repo;
}

class TooLarge extends Error {}

async function call(repo: GitRepo, args: string[]): Promise<{ code: number | null; stdout: string }> {
  if (await recheckRepo(repo)) throw new Error("Git is not used here any more");
  let out = "";
  let cut = false;
  const r = await runGit(repo.git, repo.cwd, args, TIMEOUT_MS, (s) => {
    if (out.length + s.length <= FILE_DIFF_BYTES) out += s;
    else cut = true;
  });
  if (cut) throw new TooLarge();
  return { code: r.code, stdout: out };
}

/** Git's output of a call that must succeed. */
async function out(repo: GitRepo, args: string[]): Promise<string> {
  const r = await call(repo, args);
  if (r.code !== 0) throw new Error(`git failed (${r.code})`);
  return r.stdout;
}

const DIFF = ["diff", "--no-color", "--no-ext-diff", "--no-textconv", "--ignore-submodules=all", "--relative"];
// One line of context around each change: it is checked against the text, and places a removal.
const PATCH = ["-U1", "--inter-hunk-context=0", "--src-prefix=a/", "--dst-prefix=b/"];
/** Git spells a path as its index does, which may differ in case from the disk where case does not matter. */
const anyCase = process.platform === "win32" || process.platform === "darwin";

async function baseOf(repo: GitRepo, ref: string | undefined): Promise<{ base: SourceChangesBase; commit: string }> {
  const head = (await out(repo, ["rev-parse", "--verify", "-q", "HEAD"])).trim();
  if (!HASH.test(head)) throw new Error("no commit");
  if (ref !== undefined && REF.test(ref)) {
    const tip = (await call(repo, ["rev-parse", "--verify", "-q", "--end-of-options", `${ref}^{commit}`])).stdout.trim();
    const fork = HASH.test(tip) ? (await call(repo, ["merge-base", head, tip])).stdout.trim() : "";
    // Nothing of its own on top (the branch itself, or merged into it): only the uncommitted work is left.
    if (HASH.test(fork) && fork !== head) return { base: { kind: "branch", ref, commit: fork.slice(0, 10) }, commit: fork };
  }
  return { base: { kind: "uncommitted", commit: head.slice(0, 10) }, commit: head };
}

const listed = async (repo: GitRepo, args: string[]) => (await out(repo, args)).split("\0").filter((p) => p !== "");
const untrackedOf = (repo: GitRepo, specs: string[]) => listed(repo, ["ls-files", "-z", "--others", "--exclude-standard", "--", ...specs]);
/** Pathspecs that take the paths as they are written, in any case where the file system does. */
const specsOf = (paths: readonly string[]) => paths.map((p) => `:(${anyCase ? "icase," : ""}literal)${p}`);

/** How Git knows a file: its spelling in the index, and whether Git was told not to look at it. */
async function indexEntry(repo: GitRepo, path: string): Promise<{ path: string; hidden: boolean } | null> {
  let entries = await listed(repo, ["--literal-pathspecs", "ls-files", "-v", "-z", "--", path]);
  if (entries.length === 0 && anyCase) entries = await listed(repo, ["ls-files", "-v", "-z", "--", ...specsOf([path])]);
  const entry = entries[0];
  // "H path"; a small letter: assume-unchanged; "S": skip-worktree.
  return entry === undefined ? null : { path: entry.slice(2), hidden: /^[a-zS]/.test(entry) };
}

interface FileAnswer {
  diff: FileDiff | null;
  known: "tracked" | "untracked" | "unknown";
  renamedFrom?: string;
}

/** The diff of one file against the commit, with how Git knows the file: "untracked" (new), "unknown" (not followed). */
async function fileDiff(repo: GitRepo, commit: string, path: string): Promise<FileAnswer> {
  const entry = await indexEntry(repo, path);
  if (entry?.hidden) return { diff: null, known: "unknown" };
  const spelled = entry?.path ?? path;
  const diff = parseFileDiffs(await out(repo, ["--literal-pathspecs", ...DIFF, "--no-renames", ...PATCH, commit, "--", spelled]))[0] ?? null;
  if (!diff) return { diff: null, known: entry ? "tracked" : (await untrackedOf(repo, specsOf([path]))).length > 0 ? "untracked" : "unknown" };
  if (!diff.newFile || repo.promisor) return { diff, known: "tracked" };
  const names = (await out(repo, [...DIFF, "--name-status", "-z", "-M", "--diff-filter=R", commit, "--", "."])).split("\0");
  for (let k = 0; k + 2 < names.length; k += 3) {
    if (pathKey(names[k + 2]!) !== pathKey(spelled)) continue;
    const from = names[k + 1]!;
    const both = parseFileDiffs(await out(repo, ["--literal-pathspecs", ...DIFF, "-M", ...PATCH, commit, "--", from, names[k + 2]!]));
    const renamed = both.find((d) => !d.deleted);
    // Git paired them only in the wider diff: the file counts as new then.
    if (renamed && !renamed.newFile) return { diff: renamed, known: "tracked", renamedFrom: from };
    break;
  }
  return { diff, known: "tracked" };
}

/** The lines of a file as the code panel numbers them. */
function linesOf(text: string): string[] {
  const lines = text.split("\n");
  if (lines.length > 1 && lines[lines.length - 1] === "") lines.pop();
  return lines;
}

/** Does the text sent to the view still stand at its place in the file? */
function stillShown(lines: readonly string[], shown: FileChangesInput["shown"]): boolean {
  const sent = shown.text.split("\n");
  return sent.every((s, k) => (lines[shown.startLine - 1 + k] ?? "").replace(/\r$/, "") === s);
}

/**
 * The changes of one file against the base, for the text shown. Null when there is nothing to compare with (no Git, no
 * repository, no commit, or Git is not used there).
 */
export async function fileChanges(input: FileChangesInput): Promise<SourceChanges | null> {
  let repo: GitRepo | null;
  let base: SourceChangesBase;
  let commit: string;
  try {
    repo = await repoOf(input.git, input.solutionDir);
    if (!repo) return null;
    ({ base, commit } = await baseOf(repo, input.reviewRef));
  } catch {
    return null;
  }
  const result: SourceChanges = { base, state: "unavailable", added: [], changed: [], removed: [] };
  try {
    const root = realpathSync(input.solutionDir);
    const read = () => {
      const r = readInside(root, input.path, { maxBytes: MAX_SOURCE_BYTES });
      return r.ok ? r.text : null;
    };
    const text = read();
    const lines = text === null ? null : linesOf(text);
    if (!lines || !stillShown(lines, input.shown)) return { ...result, state: "unmatched" };
    const { diff, known, renamedFrom } = await fileDiff(repo, commit, input.path);
    if (renamedFrom !== undefined) result.renamedFrom = renamedFrom;
    if (!diff) {
      result.state = known === "tracked" ? "unchanged" : known === "untracked" ? "new" : "untracked";
      if (result.state === "new" && text !== "") result.added = [[1, lines.length]];
    } else if (diff.deleted) result.state = "untracked";
    else if (diff.binary) result.state = "binary";
    else {
      const marks = markedLines(diff, lines);
      if (typeof marks === "string") result.state = marks;
      else {
        Object.assign(result, marks);
        result.state = diff.newFile ? "new" : diff.runs.length > 0 ? "changed" : "unchanged";
      }
    }
    // Saved while Git read it: the marks may belong to the newer text.
    if (read() !== text) return { base, state: "unmatched", added: [], changed: [], removed: [] };
    const others = (input.others ?? []).slice(0, OTHERS_MAX);
    if (others.length > 0) {
      const specs = specsOf(others.map((o) => o.path));
      const changed = await listed(repo, [...DIFF, "--name-only", "--no-renames", "-z", commit, "--", ...specs]);
      const differs = new Set([...changed, ...(await untrackedOf(repo, specs))].map(pathKey));
      const indices = others.filter((o) => differs.has(pathKey(o.path))).map((o) => o.index);
      if (indices.length > 0) result.otherFiles = indices;
    }
    return result;
  } catch (e) {
    return { ...result, state: e instanceof TooLarge ? "too-large" : "unavailable" };
  }
}

export interface ShownSourceInput {
  git: string | false;
  store: { solutionDir: string | null; model: { types: readonly { id: string; files: readonly { path: string }[] }[] } } | null;
  source: SourceText;
  review: LiveReviewInfo | null;
  /** Files saved after the analysis shown (`FreshnessTracker.changedPaths`). */
  savedSince: readonly string[];
}

/** `fileChanges` for a source answer of the city shown; null when nothing is to be said. */
export async function changesOfSource(input: ShownSourceInput): Promise<SourceChanges | null> {
  const { git, store, source, review } = input;
  if (git === false || !store?.solutionDir) return null;
  const files = source.type === undefined ? undefined : store.model.types.find((t) => t.id === source.type)?.files;
  const shownFile = source.file ?? 0;
  const ref = review?.state === "ready" && review.base?.kind === "branch" ? review.base.ref : undefined;
  const changes = await fileChanges({
    git,
    solutionDir: store.solutionDir,
    path: source.path,
    shown: { startLine: source.startLine, text: source.text },
    others: (files ?? []).map((f, index) => ({ index, path: f.path })).filter((f) => f.index !== shownFile && pathKey(f.path) !== pathKey(source.path)),
    ...(ref !== undefined ? { reviewRef: ref } : {}),
  });
  if (changes && input.savedSince.some((p) => pathKey(p) === pathKey(source.path))) changes.stale = true;
  return changes;
}
