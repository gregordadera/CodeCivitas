/**
 * Footprints and events of the same solution in another copy of it: a git worktree, a second clone.
 *
 * The trail folder is named by the path of the solution (`<name>-<hash>`), and the agent's AICB entry names one such
 * folder. An agent that works in a worktree (as the Claude desktop app does by default) opens the window on the
 * worktree's copy of the solution, while its AICB still writes into the folder of the copy its entry was made for. The
 * server therefore also reads the folders of solutions with the same name ("siblings"), and takes from them only what
 * belongs to the solution shown:
 *
 * - **AICB lines** that name this solution's path. A line without a path (the start of a call) only when an earlier
 *   line of the same AICB process named this solution; one that named another solution makes the process another's.
 * - **The agent's own tools** (its trace hook) only when the agent worked in the repository of this solution: the
 *   nearest `.git` above its `cwd` is the one above the solution (in a worktree, the worktree's own). An agent in the
 *   main checkout is not one in a worktree nested in it, nor the other way round.
 * - **Nothing else**: a footprint without a solution is never taken from a sibling.
 *
 * The folders are another copy's: they are read, never made, never cleaned.
 */

import { existsSync, readdirSync, statSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { trailPathKey, type TimelineLine, type TrailLine } from "@codecivitas/core";

/** How often the siblings are looked for again. */
export const TRAIL_SIBLINGS_SCAN_MS = 10_000;
/** At most this many siblings are read. */
export const TRAIL_SIBLINGS_MAX = 16;

const HASH = /^[0-9a-f]{10}$/;

/**
 * The trail folders of other solutions of the same name: `<home>/trails/<name>-<hash>` beside `own`, newest
 * changed first, at most `TRAIL_SIBLINGS_MAX`.
 */
export function siblingTrailFolders(own: string, platform: string = process.platform): string[] {
  const parent = dirname(own);
  const ownBase = own.slice(parent.length + 1);
  const cut = ownBase.lastIndexOf("-");
  if (cut <= 0) return [];
  const name = ownBase.slice(0, cut);
  const same = (a: string, b: string) => (platform === "win32" ? a.toLowerCase() === b.toLowerCase() : a === b);
  let names: string[];
  try {
    names = readdirSync(parent);
  } catch {
    return [];
  }
  const found: { path: string; mtime: number }[] = [];
  for (const n of names) {
    const at = n.lastIndexOf("-");
    if (at <= 0 || !HASH.test(n.slice(at + 1)) || !same(n.slice(0, at), name) || same(n, ownBase)) continue;
    const path = join(parent, n);
    try {
      const s = statSync(path);
      if (s.isDirectory()) found.push({ path, mtime: s.mtimeMs });
    } catch {
      // Gone meanwhile.
    }
  }
  found.sort((a, b) => b.mtime - a.mtime);
  return found.slice(0, TRAIL_SIBLINGS_MAX).map((f) => f.path);
}

/** Readers of siblings kept at most, also those not among the newest now. */
export const TRAIL_SIBLINGS_KEPT = 4 * TRAIL_SIBLINGS_MAX;

/**
 * The readers of the sibling folders (each with its files' offsets). A folder may drop out of the newest
 * `TRAIL_SIBLINGS_MAX` and come back when another changes less: its reader is kept meanwhile, as one made anew would
 * read its files again from their start. One not among them for `keepMs` (the reach of what is shown: whatever it read
 * is older by then) goes, and at most `TRAIL_SIBLINGS_KEPT` are kept.
 */
export class SiblingReaders<F> {
  private readonly known = new Map<string, { reader: F; seen: number }>();

  constructor(
    private readonly make: (path: string) => F,
    private readonly keepMs: number,
  ) {}

  /** The readers of `paths` (the siblings now), in their order. */
  update(paths: readonly string[], now: number): Map<string, F> {
    const out = new Map<string, F>();
    for (const path of paths) {
      const known = this.known.get(path);
      const reader = known?.reader ?? this.make(path);
      // Moved to the end: the map is in the order last seen.
      this.known.delete(path);
      this.known.set(path, { reader, seen: now });
      out.set(path, reader);
    }
    for (const [path, k] of this.known) {
      if (this.known.size <= TRAIL_SIBLINGS_KEPT && now - k.seen <= this.keepMs) break;
      this.known.delete(path);
    }
    return out;
  }
}

/** A path on another machine (`\\server\share`, `//server/share`): never asked, it may answer slowly or for another. */
const onShare = (path: string): boolean => /^(\\\\|\/\/)/.test(path);

/**
 * The folder of the repository a folder lies in: the nearest folder from it upwards with a `.git`; else the folder.
 * A folder on a share is never looked into: it is its own repository.
 */
export function repositoryOfFolder(folder: string): string {
  const start = resolve(folder);
  if (onShare(folder) || onShare(start)) return start;
  for (let dir = start; ; ) {
    if (existsSync(join(dir, ".git"))) return dir;
    const up = dirname(dir);
    if (up === dir) return start;
    dir = up;
  }
}

/** The folder of the repository a solution lies in (else the solution's folder). */
export const repositoryOf = (solutionPath: string): string => repositoryOfFolder(dirname(resolve(solutionPath)));

/** Decides what a sibling folder gives to the solution shown. */
export class SiblingFilter {
  private readonly solution: string;
  /** Looked for when a first agent line of a sibling comes: most windows never need it. */
  private root: string | null = null;
  /** AICB processes (their tracks) by whether they work on this solution. */
  private readonly tracks = new Map<string, boolean>();
  /** The repository of each working folder an agent named. */
  private readonly repositories = new Map<string, string>();

  constructor(
    private readonly solutionPath: string,
    private readonly repositoryOfCwd: (cwd: string) => string = repositoryOfFolder,
  ) {
    this.solution = trailPathKey(resolve(solutionPath));
  }

  /** A footprint line of a sibling. */
  footprint(line: TrailLine, track: string): boolean {
    return this.aicb(line.solution, track);
  }

  /** An event line of a sibling. */
  event(line: TimelineLine, track: string): boolean {
    if (line.source === "aicb") return this.aicb(line.solution, track);
    if (line.cwd === undefined) return false;
    let repository = this.repositories.get(line.cwd);
    if (repository === undefined) {
      if (this.repositories.size > 256) this.repositories.clear();
      repository = trailPathKey(this.repositoryOfCwd(line.cwd));
      this.repositories.set(line.cwd, repository);
    }
    this.root ??= trailPathKey(repositoryOf(this.solutionPath));
    return repository === this.root;
  }

  private aicb(solution: string | undefined, track: string): boolean {
    if (solution === undefined) return this.tracks.get(track) === true;
    const ours = trailPathKey(solution) === this.solution;
    this.tracks.set(track, ours);
    return ours;
  }
}
