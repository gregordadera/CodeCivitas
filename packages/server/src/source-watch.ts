/**
 * Follows the source files of the solution shown: which files changed since the last commit, and a
 * watcher that hears new changes at once. "Currency from the file system, accuracy from the analysis": nothing here
 * waits for an analysis; the model only says which types a changed line belongs to (`construction.ts`).
 *
 * - With Git: `git status` and `git diff -U0 HEAD` (modified, new, deleted, staged or not). The watcher's paths are
 *   asked for alone (one short Git call each); many at once (a branch switch, a format run), a folder, or a change of
 *   the index, HEAD or its log (commit, checkout, reset, stage) ask for the whole directory again.
 * - Without Git (no repository, Git missing or failing): changes since the model was loaded, by file time.
 *
 * Never more than one Git call at a time; whatever comes meanwhile is gathered and asked for after it.
 *
 * Nothing here reads the disk synchronously in a loop: at 100,000 types a pass over every file of the model takes
 * seconds, so file times and folders are read asynchronously, and only for what a change can concern. A folder whose
 * content changed ("change") is no event of its own: the file in it has one. Only a folder that came, went or was
 * renamed ("rename") is looked into.
 */

import { readFileSync, realpathSync, statSync, watch, type FSWatcher } from "node:fs";
import { readdir, stat } from "node:fs/promises";
import { join } from "node:path";
import type { CityPackage, ConstructionInfo, GitRefusal, Model } from "@codecivitas/core";
import { mapConstruction, pathKey, sourceIndexOf, type FileChange, type SourceIndex } from "./construction.js";
import {
  findRepo,
  gitChanges,
  GitRefusedError,
  GitRepositoryChangedError,
  openRepo,
  recheckRepo,
  type GitRepo,
} from "./source-git.js";

/** What the tracker needs of the model shown (a `ModelStore`). */
export interface TrackedModel {
  readonly model: Model;
  readonly city: CityPackage;
  readonly nodeOf: ReadonlyMap<string, number>;
  readonly solutionDir: string | null;
}

export interface SourceTrackerOptions {
  /** The Git binary, or false: never Git (changes since the load by file time). Default "git". */
  git?: string | false;
  /** Quiet time before a batch of changes is asked for. Default 30 ms. */
  debounceMs?: number;
  /** A batch is asked for at the latest this long after its first change, however busy the disk is. Default 150 ms. */
  maxDelayMs?: number;
  /** Time limit of one Git call. Default 20 s. */
  gitTimeoutMs?: number;
  /** How often index, HEAD and its log are looked at for a commit, checkout or reset. Default 1 s. */
  metaPollMs?: number;
  /** Without a file watcher (it failed to start): how often everything is asked for again. Default 3 s. */
  fallbackPollMs?: number;
  /** More paths in one batch than this, and the whole directory is asked for (one call instead of a long list). */
  incrementalMax?: number;
  log?: (line: string) => void;
}

/** Folders never followed: build output, Git, packages, the IDE's own files. Compared without regard to case. */
export const IGNORED_FOLDERS = new Set(["bin", "obj", ".git", "node_modules", ".vs"]);

/** Is a path (relative, either slash) inside an ignored folder? */
export function isIgnored(path: string): boolean {
  for (const part of path.split(/[\\/]/)) if (IGNORED_FOLDERS.has(part.toLowerCase())) return true;
  return false;
}

export class SourceTracker {
  /** Called with the new state whenever it changed (not when a batch changed nothing). */
  onChange: (info: ConstructionInfo | null) => void = () => {};
  /** Called after every batch of changed files (the orders look at their files then). */
  onFiles: (() => void) | null = null;
  /**
   * Called when HEAD moved (a commit, checkout, reset, rebase or merge; staging alone does not count), from the next
   * look at the repository's files (`metaPollMs`). Not without Git.
   */
  onHead: (() => void) | null = null;

  private dir: string | null = null;
  private store: TrackedModel | null = null;
  private index: SourceIndex | null = null;
  /** Undefined while it is being found out. */
  private repo: GitRepo | null | undefined = undefined;
  /** The repository's own files keep Git from being called (`git-trust.ts`): by file time, and `look` says why. */
  private refused: GitRefusal | null = null;
  private probe: Promise<void> | null = null;
  /** Changed files by path key. */
  private files = new Map<string, FileChange>();
  private watcher: FSWatcher | null = null;
  private pollTimer: NodeJS.Timeout | null = null;
  private metaTimer: NodeJS.Timeout | null = null;
  private metaSig = "";
  /** HEAD, its log, the branch it names and the packed refs, without the index: what moves with HEAD only. */
  private headSig = "";
  /** The look at the repository's own files running now (`checkTrust`). */
  private trustLook: Promise<void> | null = null;
  private readonly pending = new Set<string>();
  private pendingFull = false;
  private timer: NodeJS.Timeout | null = null;
  private firstAt = 0;
  private running: Promise<void> | null = null;
  /** Folders being read for the source files in them (without Git: a folder that came). */
  private readonly walks = new Set<Promise<void>>();
  /** Bumped with every new directory and on close, so a Git answer for an older one is dropped. */
  private generation = 0;
  private baseline = 0;
  private modelTime = 0;
  private current: ConstructionInfo | null = null;
  private currentJson = "";
  /** For measuring: when the last batch was asked for and how long its Git calls took. */
  lastBatch: { paths: number; full: boolean; ms: number; at: number } | null = null;

  constructor(private readonly options: SourceTrackerOptions = {}) {}

  /** The state as last computed; null before the first answer or without a solution directory. */
  get info(): ConstructionInfo | null {
    return this.current;
  }

  /**
   * The changed files as last asked for, by path: with Git every file that differs from HEAD (with its file time, or
   * when a deletion was noticed), without Git the files changed since the baseline. Read only; it changes with the
   * next batch.
   */
  changes(): IterableIterator<FileChange> {
    return this.files.values();
  }

  /** The solution directory followed (its real path), or null. */
  get directory(): string | null {
    return this.dir;
  }

  /** The source index of the model followed, or null. */
  get sourceIndex(): SourceIndex | null {
    return this.index;
  }

  /** True with Git, false without, undefined while it is found out or nothing is followed. */
  get withGit(): boolean | undefined {
    return this.repo === undefined ? undefined : this.repo !== null;
  }

  /**
   * The model shown changed (a new analysis, a re-layout, another solution). `modelTime` is the time of its model file:
   * a change older than that is in the analysis. Without Git a new analysis starts the count again (there is no
   * commit to count from); with Git a change stays under construction until it is committed ("since the last
   * commit"), and the analysis only makes the mapping exact.
   */
  use(store: TrackedModel | null, modelTime: number, newAnalysis: boolean): void {
    let dir: string | null = null;
    if (store?.solutionDir) {
      try {
        dir = realpathSync(store.solutionDir);
      } catch {
        dir = null;
      }
    }
    if (!store || !dir) {
      this.stop();
      this.store = null;
      this.index = null;
      if (this.current !== null) this.publish(null);
      return;
    }
    if (!this.index || this.store?.city !== store.city || this.store.model !== store.model) this.index = sourceIndexOf(store.model, store.city, store.nodeOf);
    this.store = store;
    this.modelTime = modelTime;
    if (dir !== this.dir) {
      this.start(dir);
      return;
    }
    if (newAnalysis && this.repo === null) {
      this.baseline = Date.now();
      this.files.clear();
    }
    if (this.repo !== undefined) this.emit();
  }

  /**
   * Waits until what the disk said is asked for and answered (a batch waiting for its quiet time is asked for at
   * once), at most `maxMs`; then the state. For `look` and tests.
   */
  async settled(maxMs = 3000): Promise<ConstructionInfo | null> {
    const deadline = Date.now() + maxMs;
    while (Date.now() < deadline) {
      if (this.probe) await race(this.probe, deadline);
      else if (this.walks.size > 0) await race(Promise.all(this.walks), deadline);
      else if (this.running) await race(this.running, deadline);
      else if (this.timer) {
        clearTimeout(this.timer);
        this.timer = null;
        this.flush();
      } else break;
    }
    return this.current;
  }

  close(): void {
    this.stop();
    this.store = null;
    this.index = null;
  }

  // --- following a directory --------------------------------------------------------------------------------

  private stop(): void {
    this.generation++;
    this.watcher?.close();
    this.watcher = null;
    if (this.pollTimer) clearInterval(this.pollTimer);
    if (this.metaTimer) clearInterval(this.metaTimer);
    if (this.timer) clearTimeout(this.timer);
    this.pollTimer = this.metaTimer = this.timer = null;
    this.pending.clear();
    this.pendingFull = false;
    this.walks.clear();
    this.files.clear();
    this.repo = undefined;
    this.refused = null;
    this.probe = null;
    this.dir = null;
  }

  private start(dir: string): void {
    this.stop();
    // What was under construction in another directory is not this one's; until Git answered nothing is known.
    if (this.current !== null) this.publish(null);
    const generation = this.generation;
    this.dir = dir;
    this.baseline = Date.now();
    this.startWatcher(dir);
    const git = this.options.git ?? "git";
    this.probe = (async () => {
      // Never synchronous, so `probe` is set before it is cleared below.
      await Promise.resolve();
      const { repo, refused } = git === false ? { repo: null, refused: null } : await openRepo(git, dir, this.options.gitTimeoutMs ?? 20_000);
      if (generation !== this.generation) return;
      this.repo = repo;
      this.refused = refused;
      this.probe = null;
      this.options.log?.(
        repo ? `sources: following ${dir} with Git` : refused ? `sources: following ${dir} by file time (Git is not used: ${refused.kind}, ${refused.setting})` : `sources: following ${dir} by file time (no Git repository)`,
      );
      if (repo) {
        this.metaSig = this.readMeta();
        this.headSig = this.readHead();
        this.metaTimer = setInterval(() => this.checkMeta(), this.options.metaPollMs ?? 1000);
        this.metaTimer.unref();
        this.pendingFull = true;
        this.flush();
      } else this.emit();
    })();
  }

  private startWatcher(dir: string): void {
    try {
      const w = watch(dir, { recursive: true }, (event, filename) => this.heard(filename, event));
      w.on("error", (e) => {
        this.options.log?.(`sources: the watcher stopped (${(e as Error).message}); asking every ${this.options.fallbackPollMs ?? 3000} ms instead`);
        w.close();
        if (this.watcher === w) this.watcher = null;
        this.startPolling();
      });
      this.watcher = w;
    } catch (e) {
      this.options.log?.(`sources: no file watcher (${(e as Error).message}); asking every ${this.options.fallbackPollMs ?? 3000} ms instead`);
      this.startPolling();
    }
  }

  private startPolling(): void {
    if (this.pollTimer) return;
    this.pollTimer = setInterval(() => {
      this.pendingFull = true;
      this.schedule();
    }, this.options.fallbackPollMs ?? 3000);
    this.pollTimer.unref();
  }

  /**
   * A path the watcher named (relative to the directory, or null when it could not say which), and what happened to
   * it: "rename" when it came, went or was renamed, "change" when its content (for a folder: a file in it) changed.
   */
  private heard(filename: string | Buffer | null, event: string = "rename"): void {
    if (filename === null) {
      this.pendingFull = true;
      return this.schedule();
    }
    const path = String(filename).replace(/\\/g, "/");
    if (isIgnored(path) || !this.index) return;
    if (this.index.isSource(path)) {
      this.pending.add(path);
      return this.schedule();
    }
    // A folder renamed, moved in or deleted as a whole names only the folder. A folder that merely changed (a file in
    // it was written or renamed, the model file next to the sources, say) is not one: that file has its own event,
    // and asking for the whole directory then cost seconds at 100,000 types after every save.
    if (event !== "rename") return;
    const known = this.index.holdsFolder(path);
    if (!known && !isDirectory(join(this.dir!, path))) return;
    if (this.repo === null) {
      // Without Git: the files of the model in that folder (gone, or back), and the source files that came with it.
      if (known) for (const p of this.index.pathsUnder(path)) this.pending.add(p);
      this.walk(path);
      if (this.pending.size > 0) this.schedule();
      return;
    }
    this.pendingFull = true;
    this.schedule();
  }

  /** Without Git: the source files of a folder that came, as changes to ask for (bounded), read asynchronously. */
  private walk(folder: string): void {
    const generation = this.generation;
    const dir = this.dir!;
    const run = (async () => {
      const stack = [folder];
      const found: string[] = [];
      let seen = 0;
      while (stack.length > 0 && seen < 5000) {
        const f = stack.pop()!;
        let entries;
        try {
          entries = await readdir(join(dir, f), { withFileTypes: true });
        } catch {
          continue;
        }
        if (generation !== this.generation) return;
        for (const e of entries) {
          seen++;
          const p = `${f}/${e.name}`;
          if (isIgnored(e.name)) continue;
          if (e.isDirectory()) stack.push(p);
          else if (this.index?.isSource(p)) found.push(p);
        }
      }
      if (generation !== this.generation || found.length === 0) return;
      for (const p of found) this.pending.add(p);
      this.schedule();
    })();
    this.walks.add(run);
    void run.finally(() => this.walks.delete(run));
  }

  private schedule(): void {
    const now = Date.now();
    if (!this.timer) this.firstAt = now;
    else clearTimeout(this.timer);
    const wait = Math.max(0, Math.min(this.options.debounceMs ?? 30, this.firstAt + (this.options.maxDelayMs ?? 150) - now));
    this.timer = setTimeout(() => {
      this.timer = null;
      this.flush();
    }, wait);
    this.timer.unref();
  }

  /** Index, HEAD, its log and the packed refs: a commit, checkout, reset or stage changes one of them. */
  private readMeta(): string {
    const repo = this.repo;
    if (!repo) return "";
    return [join(repo.gitDir, "index"), join(repo.gitDir, "HEAD"), join(repo.gitDir, "logs", "HEAD"), join(repo.commonDir, "packed-refs")]
      .map((p) => {
        try {
          const s = statSync(p);
          return `${s.mtimeMs}:${s.size}`;
        } catch {
          return "-";
        }
      })
      .join("|");
  }

  /**
   * What moves when HEAD does: the file HEAD, its log, the file of the branch it names (a commit changes only that one
   * and the log) and the packed refs. Staging changes none of them.
   */
  private readHead(): string {
    const repo = this.repo;
    if (!repo) return "";
    const files = [join(repo.gitDir, "HEAD"), join(repo.gitDir, "logs", "HEAD"), join(repo.commonDir, "packed-refs")];
    let head = "";
    try {
      head = readFileSync(join(repo.gitDir, "HEAD"), "utf8").trim();
      const ref = /^ref: (refs\/\S+)$/.exec(head)?.[1];
      if (ref && !ref.split("/").includes("..")) files.push(join(repo.commonDir, ref));
    } catch {
      // No HEAD to read: the stats say so.
    }
    const stats = files.map((p) => {
      try {
        const s = statSync(p);
        return `${s.mtimeMs}:${s.size}`;
      } catch {
        return "-";
      }
    });
    return `${head}|${stats.join("|")}`;
  }

  private checkMeta(): void {
    this.checkTrust();
    const sig = this.readMeta();
    if (sig === this.metaSig) return;
    this.metaSig = sig;
    const head = this.readHead();
    if (head !== this.headSig) {
      this.headSig = head;
      this.onHead?.();
    }
    this.pendingFull = true;
    this.schedule();
  }

  /**
   * The repository's own files, looked at with the index (`recheckRepo`; a stat each): once they forbid Git, or the
   * directory lies in another repository, a batch is asked for, whose Git call then refuses itself, so `look` says so
   * within a second, not only after the next save.
   */
  private checkTrust(): void {
    const repo = this.repo;
    if (!repo || this.trustLook) return;
    const generation = this.generation;
    this.trustLook = recheckRepo(repo)
      .then((r) => {
        if (r === null || generation !== this.generation || this.repo !== repo) return;
        this.pendingFull = true;
        this.schedule();
      })
      .catch(() => {})
      .finally(() => (this.trustLook = null));
  }

  /** Asks for what came; one at a time, the next batch after it. */
  private flush(): void {
    if (this.running || this.probe || this.repo === undefined || !this.dir) return;
    const generation = this.generation;
    const paths = [...this.pending];
    const full = this.pendingFull || paths.length > (this.options.incrementalMax ?? 200) || paths.reduce((n, p) => n + p.length + 1, 0) > 20_000;
    this.pending.clear();
    this.pendingFull = false;
    if (!full && paths.length === 0) return;
    const started = performance.now();
    this.running = (async () => {
      try {
        if (this.repo) await this.askGit(full ? null : paths, generation);
        else await this.askDisk(full ? null : paths, generation);
      } catch (e) {
        if (generation !== this.generation) return;
        // The directory lies in another repository now (a `.git` came or went): followed anew, checked anew.
        if (e instanceof GitRepositoryChangedError) {
          this.options.log?.(`sources: ${this.dir} lies in another repository now; following it anew`);
          this.start(this.dir!);
          return;
        }
        if (e instanceof GitRefusedError) {
          // The repository's own files were changed to name a program or a network path: no Git from now on.
          this.refused = e.refused;
          this.options.log?.(`sources: Git is not used for ${this.dir} any more (${e.refused.kind}, ${e.refused.setting}); following by file time`);
        } else {
          // Git failed (gone, a broken repository, too slow): by file time from now on, never a crash.
          this.options.log?.(`sources: Git failed (${(e as Error).message}); following by file time`);
        }
        this.repo = null;
        if (this.metaTimer) clearInterval(this.metaTimer);
        this.metaTimer = null;
        this.files.clear();
        this.baseline = Date.now();
      }
      if (generation !== this.generation) return;
      this.lastBatch = { paths: paths.length, full, ms: performance.now() - started, at: Date.now() };
      this.emit();
      this.onFiles?.();
    })().finally(() => {
      this.running = null;
      // Also for a call of a directory before: what the directory now followed asked for meanwhile (its first batch,
      // when another solution came while this call ran) waited for this one, as only one Git call runs at a time.
      if (this.dir !== null && (this.pending.size > 0 || this.pendingFull)) this.schedule();
    });
  }

  private async askGit(paths: string[] | null, generation: number): Promise<void> {
    const repo = this.repo!;
    if (!repo.hasHead && paths === null) {
      const again = await findRepo(repo.git, repo.cwd, this.options.gitTimeoutMs ?? 20_000);
      if (again) repo.hasHead = again.hasHead;
    }
    const { status, hunks } = await gitChanges(repo, paths, this.options.gitTimeoutMs ?? 20_000);
    if (generation !== this.generation || !this.index) return;
    const hunksByKey = new Map([...hunks].map(([p, h]) => [pathKey(p), h]));
    // Git may follow build output the watcher leaves out (obj not in .gitignore); it is never construction.
    const list = [...status].filter(([path]) => !isIgnored(path) && this.index!.isSource(path));
    // File times without blocking: thousands of files after a branch switch take a while to stat.
    const dir = this.dir!;
    const times = await fileTimes(list.length, (k) => (list[k]![1] === "deleted" ? null : join(dir, list[k]![0])));
    if (generation !== this.generation || !this.index) return;
    const next = paths === null ? new Map<string, FileChange>() : new Map(this.files);
    if (paths !== null) for (const p of paths) next.delete(pathKey(p));
    list.forEach(([path, change], k) => {
      const key = pathKey(path);
      const was = this.files.get(key);
      const at = change === "deleted" ? (was?.change === "deleted" ? was.at : Date.now()) : (times[k] ?? Date.now());
      const h = change === "modified" ? hunksByKey.get(key) : undefined;
      next.set(key, { path, change, at, ...(h ? { hunks: h } : {}) });
    });
    this.files = next;
  }

  /**
   * Without Git: a file counts when it changed after the load, or when a file of the model is gone. The whole
   * directory (`paths` null) is every file of the model and every file counted now; their times are read
   * asynchronously (100,000 files take seconds), in turns of a few thousand, and the result is taken in one go at the
   * end, so no half state is ever shown. A new analysis meanwhile (a new baseline) asks for the whole directory again.
   */
  private async askDisk(paths: string[] | null, generation: number): Promise<void> {
    const index = this.index!;
    const dir = this.dir!;
    const baseline = this.baseline;
    const list: [string, string][] = [];
    if (paths === null) {
      for (const [key, path] of index.paths) list.push([key, path]);
      for (const [key, f] of this.files) if (!index.paths.has(key)) list.push([key, f.path]);
    } else for (const path of paths) list.push([pathKey(path), path]);
    const times = await fileTimes(list.length, (k) => join(dir, list[k]![1]));
    const next = new Map(this.files);
    for (let k = 0; k < list.length; k++) {
      if (k > 0 && k % YIELD_EVERY === 0) await new Promise((r) => setImmediate(r));
      const [key, path] = list[k]!;
      const t = times[k] ?? null;
      const known = index.spans.has(key);
      if (t === null) {
        if (known) next.set(key, { path: index.paths.get(key) ?? path, change: "deleted", at: next.get(key)?.at ?? Date.now() });
        else next.delete(key);
      } else if (t > baseline) next.set(key, { path: index.paths.get(key) ?? path, change: known ? "modified" : "added", at: t });
      else next.delete(key);
    }
    if (generation !== this.generation || this.index !== index) return;
    if (this.baseline !== baseline) {
      this.pendingFull = true;
      return;
    }
    this.files = next;
  }

  private emit(): void {
    if (!this.index || this.repo === undefined) return;
    const info = mapConstruction(this.index, this.files.values(), {
      since: this.repo ? "commit" : "load",
      baseline: this.baseline,
      modelTime: this.modelTime,
    });
    this.publish(this.refused && !this.repo ? { ...info, refused: this.refused } : info);
  }

  private publish(info: ConstructionInfo | null): void {
    const json = JSON.stringify(info);
    if (json === this.currentJson) return;
    this.currentJson = json;
    this.current = info;
    this.onChange(info);
  }
}

/** Files handled in one turn of the event loop where there are many (a pass over every file of the model). */
const YIELD_EVERY = 4096;

/**
 * File times of `count` files, 256 at a time; null for a path that is null, gone or no file. The paths are made one
 * stretch at a time (`pathOf`), so making 100,000 of them never holds the event loop.
 */
async function fileTimes(count: number, pathOf: (k: number) => string | null): Promise<(number | null)[]> {
  const out: (number | null)[] = new Array(count).fill(null);
  for (let k = 0; k < count; k += 256) {
    const jobs: Promise<void>[] = [];
    for (let j = k; j < Math.min(count, k + 256); j++) {
      const p = pathOf(j);
      if (p === null) continue;
      jobs.push(
        stat(p).then(
          (s) => {
            if (s.isFile()) out[j] = s.mtimeMs;
          },
          () => {
            // gone meanwhile
          },
        ),
      );
    }
    await Promise.all(jobs);
  }
  return out;
}

function isDirectory(full: string): boolean {
  try {
    return statSync(full).isDirectory();
  } catch {
    return false;
  }
}

function race(p: Promise<unknown>, deadline: number): Promise<unknown> {
  return Promise.race([p.catch(() => {}), new Promise((r) => setTimeout(r, Math.max(0, deadline - Date.now())).unref())]);
}
