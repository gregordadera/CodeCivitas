/**
 * Whether Git may be called in a repository at all, read without Git.
 *
 * A repository's own files come from wherever the solution came from: an unpacked archive, a copy from a colleague, a
 * share. Git trusts them. `.git/config` can name programs that Git starts on the reading calls of CodeCivitas (a
 * filter's `clean` on `git status`, an `uploadpack` when a partial clone loads a missing object), and `.git` files,
 * includes and alternates can name network paths that Windows connects to, with the user's credentials, every time
 * Git looks. So before the first call the repository is read here, by hand:
 *
 * - the `.git` of the directory or of a folder above it: a folder, or a file `gitdir: <path>` (a linked work tree, a
 *   submodule), and its `commondir`;
 * - the configuration of the repository (`config`, `config.worktree`) and every file it includes (`include.path`,
 *   `includeIf.<condition>.path`, all of them, whatever the condition), at most `INCLUDE_DEPTH` deep;
 * - the alternates (`objects/info/alternates`), which Git reads for every object.
 *
 * Git is not used (`GitRefusal`) when one of them names a program Git could start on `status`, `diff`, `log`, `ls-tree`
 * or a lazy fetch (`PROGRAM_KEYS`; the filters Git LFS writes itself stay allowed), or a network path (`//host/...`,
 * `\\host\...`) for something Git reads, or cannot be read with certainty (too large, not parsable as Git parses it,
 * a symbolic link to a network path). The configuration of the user (global, system, and where `GIT_CONFIG_GLOBAL` and
 * `GIT_CONFIG_SYSTEM` point) is trusted: it is the user's own. The other variables of Git in the environment are left
 * out of every call (`gitEnv` in `source-git.ts`), so the repository checked here is the one Git reads. Settings Git
 * never acts on in these calls stay allowed: the pager (`--no-pager`), signatures (`log.showSignature=false`, no `%G`),
 * editors, merge drivers, hooks (reading commands run none), the remote URLs (nothing is fetched:
 * `GIT_NO_LAZY_FETCH=1`).
 *
 * The verdict is kept with how every file it rests on looked when it was read (`GitInspection.state`). Before every
 * Git call those files are looked at again (a stat each) and read again when one changed: a configuration edited while
 * the server runs, an include that came, a `.git` that came between the directory and the repository
 * (`recheckRepo` in `source-git.ts`).
 */

import { lstat, readFile, readlink, stat } from "node:fs/promises";
import { homedir } from "node:os";
import { dirname, isAbsolute, join, resolve } from "node:path";
import type { GitRefusal } from "@codecivitas/core";

/** Includes followed this deep (Git: 10). */
export const INCLUDE_DEPTH = 10;
/** A configuration file larger than this is not read: Git would be called on something unchecked. */
export const CONFIG_BYTES_MAX = 1024 * 1024;

/** What was found: the Git directories, whether the repository is a partial clone, or why Git is not used. */
export interface GitInspection {
  /** A `.git` (or a Git directory) was found in the directory or above it. */
  found: boolean;
  gitDir?: string;
  commonDir?: string;
  /** A partial clone (`extensions.partialClone`, `remote.<name>.promisor`): objects may be missing locally. */
  promisor: boolean;
  /** Git is not used here, and why; null when it may be. */
  refused: GitRefusal | null;
  /**
   * Every path the verdict rests on and how it looked just before it was read (`pathState`): the `.git` of each folder
   * from the directory up to the repository, `commondir`, the configuration and every include (also those not there),
   * the alternates. When one of them looks different, the verdict may be another (`inspectionChanged`).
   */
  state: ReadonlyMap<string, string>;
}

/**
 * How a path looks now, read without following a link to a network path: "-" not there, "D" a folder (a `.git`
 * folder changes whenever Git works in it; what is read inside it is watched on its own), else its times, size and
 * file number; a link adds where it points. A change of content changes the time of change (or the size).
 */
export async function pathState(path: string): Promise<string> {
  const l = await lstat(path).catch(() => null);
  if (!l) return "-";
  let s = l;
  let link = "";
  if (l.isSymbolicLink()) {
    const to = await readlink(path).catch(() => "?");
    if (isNetworkPath(to)) return `L>${to}`;
    link = `L>${to}>`;
    const t = await stat(path).catch(() => null);
    if (!t) return `${link}-`;
    s = t;
  }
  if (s.isDirectory()) return `${link}D`;
  return `${link}${s.mtimeMs}:${s.ctimeMs}:${s.size}:${s.ino}`;
}

/** Does a path an inspection rests on look different now (a configuration edited, an include added, a `.git` that came)? */
export async function inspectionChanged(seen: GitInspection): Promise<boolean> {
  const now = await Promise.all([...seen.state].map(([path, was]) => pathState(path).then((s) => s !== was)));
  return now.some(Boolean);
}

/** A path written as a network path: `//host/share`, `\\host\share`, `\\?\UNC\...`, `\\.\pipe\...`. */
export const isNetworkPath = (p: string) => /^[\\/]{2}/.test(p.trim());

/**
 * Settings that name a program Git may start on the reading calls (`*` is any subsection). Lower case, as Git compares
 * sections and keys.
 */
export const PROGRAM_KEYS: readonly string[] = [
  "filter.*.clean",
  "filter.*.smudge",
  "filter.*.process",
  "diff.*.command",
  "diff.*.textconv",
  "diff.external",
  "core.fsmonitor",
  "core.sshcommand",
  "core.gitproxy",
  "core.askpass",
  "credential.helper",
  "credential.*.helper",
  "remote.*.uploadpack",
  "remote.*.receivepack",
  "remote.*.proxy",
  "remote.*.vcs",
  "uploadpack.*",
  "uploadpack.*.*",
];

/** Settings whose value is a path Git reads on these calls: a network path there connects. */
const PATH_KEYS = new Set(["core.worktree", "core.excludesfile", "core.attributesfile", "mailmap.file", "diff.orderfile"]);

/** The values Git LFS writes itself (`git lfs install`, with or without `--skip-smudge`). */
const LFS_FILTERS = new Set(["git-lfs clean -- %f", "git-lfs smudge -- %f", "git-lfs smudge --skip -- %f", "git-lfs filter-process", "git-lfs filter-process --skip"]);

const BOOLEAN = new Set(["true", "false", "yes", "no", "on", "off", "1", "0", ""]);

/** One setting as Git reads it: section and key in lower case, the subsection as written. */
export interface ConfigEntry {
  section: string;
  subsection: string | null;
  key: string;
  /** Null for a key without "=" (true). */
  value: string | null;
}

/** The name of a setting as `PROGRAM_KEYS` and messages write it: "filter.x.clean". */
const nameOf = (e: ConfigEntry) => shown([e.section, ...(e.subsection !== null ? [e.subsection] : []), e.key].join("."));

/** A name from a foreign file for a message: control characters as "?", at most 80 characters. */
function shown(s: string): string {
  const t = s.replace(/[\u0000-\u001f\u007f]/g, "?");
  return t.length > 80 ? `${t.slice(0, 79)}…` : t;
}

/**
 * Parses a Git configuration file as Git does (sections with and without subsection, the old `[section.sub]` form,
 * quotes, escapes, comments, continued lines, variables after a section header). Throws where Git would refuse the
 * file: what cannot be parsed is not checked, so Git is not called on it.
 */
export function parseGitConfig(text: string): ConfigEntry[] {
  const out: ConfigEntry[] = [];
  let i = text.charCodeAt(0) === 0xfeff ? 1 : 0;
  let section: string | null = null;
  let subsection: string | null = null;
  const n = text.length;
  const bad = (what: string): never => {
    throw new Error(`bad config: ${what}`);
  };
  const space = (c: string | undefined) => c === " " || c === "\t" || c === "\r" || c === "\f" || c === "\v";
  while (i < n) {
    const c = text[i]!;
    if (space(c) || c === "\n") {
      i++;
      continue;
    }
    if (c === "#" || c === ";") {
      while (i < n && text[i] !== "\n") i++;
      continue;
    }
    if (c === "[") {
      i++;
      let name = "";
      while (i < n && /[A-Za-z0-9.-]/.test(text[i]!)) name += text[i++];
      subsection = null;
      if (text[i] === "]") {
        i++;
        const dot = name.indexOf(".");
        // The old form [section.sub]: the subsection in lower case.
        if (dot >= 0) {
          subsection = name.slice(dot + 1).toLowerCase();
          name = name.slice(0, dot);
        }
      } else if (space(text[i])) {
        while (space(text[i])) i++;
        if (text[i] !== '"') bad("section");
        i++;
        let sub = "";
        for (;;) {
          if (i >= n || text[i] === "\n") bad("subsection");
          const s = text[i++]!;
          if (s === '"') break;
          if (s === "\\") {
            if (i >= n || text[i] === "\n") bad("subsection");
            sub += text[i++];
          } else sub += s;
        }
        if (text[i] !== "]") bad("section end");
        i++;
        subsection = sub;
      } else bad("section");
      if (name === "") bad("section name");
      section = name.toLowerCase();
      continue;
    }
    if (!/[A-Za-z]/.test(c)) bad("key");
    // A key before any section: Git reads it without one (and no such key names a program).
    let key = "";
    while (i < n && /[A-Za-z0-9-]/.test(text[i]!)) key += text[i++];
    while (space(text[i])) i++;
    if (i >= n || text[i] === "\n" || text[i] === "#" || text[i] === ";") {
      out.push({ section: section ?? "", subsection, key: key.toLowerCase(), value: null });
      continue;
    }
    if (text[i] !== "=") bad("key");
    i++;
    while (space(text[i])) i++;
    let value = "";
    let quoted = false;
    let pending = "";
    for (;;) {
      if (i >= n) {
        if (quoted) bad("open quote");
        break;
      }
      const v = text[i]!;
      if (v === "\n") {
        if (quoted) bad("open quote");
        break;
      }
      if (!quoted && (v === "#" || v === ";")) {
        while (i < n && text[i] !== "\n") i++;
        break;
      }
      i++;
      if (space(v) && !quoted) {
        // Spaces inside a value are kept as written (tabs too, as Git does), at its end dropped.
        pending += v;
        continue;
      }
      if (value !== "" || quoted) value += pending;
      pending = "";
      if (v === '"') {
        quoted = !quoted;
        continue;
      }
      if (v === "\\") {
        const e = text[i];
        if (e === undefined) bad("escape");
        i++;
        if (e === "\n") continue;
        if (e === "\r" && text[i] === "\n") {
          i++;
          continue;
        }
        const map: Record<string, string> = { n: "\n", t: "\t", b: "\b", '"': '"', "\\": "\\" };
        const m = map[e!];
        if (m === undefined) bad("escape");
        value += m;
        continue;
      }
      value += v;
    }
    out.push({ section: section ?? "", subsection, key: key.toLowerCase(), value });
  }
  return out;
}

const matches = (pattern: string, e: ConfigEntry) => {
  const parts = pattern.split(".");
  if (parts.length === 2) return e.subsection === null && parts[0] === e.section && (parts[1] === "*" || parts[1] === e.key);
  return e.subsection !== null && parts[0] === e.section && parts[2] === e.key;
};
const uploadpackAny = (e: ConfigEntry) => e.section === "uploadpack";

/** Why one setting forbids Git, or null. */
export function refusalOf(e: ConfigEntry): GitRefusal | null {
  const name = nameOf(e);
  const value = e.value ?? "";
  if (uploadpackAny(e)) return { kind: "program", setting: name };
  for (const p of PROGRAM_KEYS) {
    if (p.startsWith("uploadpack") || !matches(p, e)) continue;
    if (e.section === "filter" && LFS_FILTERS.has(value.trim().replace(/\s+/g, " "))) return null;
    if (e.section === "core" && e.key === "fsmonitor" && BOOLEAN.has(value.trim().toLowerCase())) return null;
    // An empty value switches a helper off, starts nothing.
    if (value.trim() === "" && e.value !== null && !(e.section === "core" && e.key === "fsmonitor")) return null;
    return { kind: "program", setting: name };
  }
  if (PATH_KEYS.has(`${e.section}.${e.key}`) && e.subsection === null && isNetworkPath(value)) return { kind: "network", setting: name };
  return null;
}

/**
 * Reads a small file of the repository, null when it is not there. `state` gets how it looked just before (so a change
 * while it is read is a change the next look sees).
 */
async function small(path: string, state: Map<string, string>): Promise<string | null> {
  state.set(path, await pathState(path));
  // A link to a network path would connect on the first look: refused before it.
  const link = await lstat(path).catch(() => null);
  if (link?.isSymbolicLink() && isNetworkPath(await readlink(path).catch(() => ""))) throw new Error("network link");
  let s;
  try {
    s = await stat(path);
  } catch {
    return null;
  }
  if (!s.isFile()) return null;
  if (s.size > CONFIG_BYTES_MAX) throw new Error("too large");
  return readFile(path, "utf8");
}

/**
 * A path named in a repository file: refused when written as a network path, else resolved against `base`; `~` is
 * the home where Git expands it (configuration paths, not alternates).
 */
function pathIn(raw: string, base: string, tilde = true): string | null {
  const p = raw.trim();
  if (isNetworkPath(p)) return null;
  if (tilde && (p === "~" || p.startsWith("~/") || p.startsWith("~\\"))) return join(gitHome(), p.slice(1));
  return isAbsolute(p) ? p : resolve(base, p);
}

/**
 * The home `~` stands for in Git: `HOME`; Git for Windows sets it, when missing, from `HOMEDRIVE` and `HOMEPATH`, else
 * `USERPROFILE` (Node's home is `USERPROFILE`, which may differ).
 */
function gitHome(): string {
  const env = process.env;
  if (env.HOME) return env.HOME;
  if (process.platform === "win32") return env.HOMEDRIVE && env.HOMEPATH ? env.HOMEDRIVE + env.HOMEPATH : (env.USERPROFILE ?? homedir());
  return homedir();
}

/** Object directories followed through alternates at most (Git nests them five deep); more is not checked. */
export const ALTERNATES_MAX = 64;

/** A C-quoted line as Git unquotes it (`unquote_c_style`); null when Git would not read it. */
export function unquoteC(text: string): string | null {
  if (!text.startsWith('"')) return null;
  const map: Record<string, string> = { a: "\x07", b: "\b", f: "\f", n: "\n", r: "\r", t: "\t", v: "\v", "\\": "\\", '"': '"' };
  const bytes: number[] = [];
  const push = (s: string) => bytes.push(...Buffer.from(s, "utf8"));
  for (let i = 1; i < text.length; i++) {
    const c = text[i]!;
    if (c === '"') return i === text.length - 1 ? Buffer.from(bytes).toString("utf8") : null;
    if (c !== "\\") {
      push(c);
      continue;
    }
    const e = text[++i];
    if (e === undefined) return null;
    if (map[e] !== undefined) push(map[e]!);
    else if (/[0-3]/.test(e) && /^[0-7]{2}$/.test(text.slice(i + 1, i + 3))) {
      bytes.push(parseInt(text.slice(i, i + 3), 8));
      i += 2;
    } else return null;
  }
  return null;
}

/** The Git directory a `.git` (folder, file or link) stands for; a string with the reason when it is refused. */
async function gitDirOf(dotGit: string, state: Map<string, string>): Promise<string | { refused: GitRefusal } | null> {
  state.set(dotGit, await pathState(dotGit));
  let l;
  try {
    l = await lstat(dotGit);
  } catch {
    return null;
  }
  if (l.isSymbolicLink()) {
    const to = await readlink(dotGit).catch(() => "");
    if (isNetworkPath(to)) return { refused: { kind: "network", setting: ".git" } };
    l = await stat(dotGit).catch(() => null);
    if (!l) return null;
  }
  // A folder counts only when Git takes it: else Git looks further up, and so does the check (an empty `.git`
  // folder must not stand for a repository above it whose configuration nobody read).
  if (l.isDirectory()) return (await isGitDirectory(dotGit, state)) ? dotGit : null;
  if (!l.isFile()) return null;
  let text: string | null;
  try {
    text = await small(dotGit, state);
  } catch {
    return { refused: { kind: "unreadable", setting: ".git" } };
  }
  const m = text ? /^gitdir:\s*(.*?)\s*$/m.exec(text) : null;
  if (!m) return null;
  const dir = pathIn(m[1]!, dirname(dotGit));
  return dir === null ? { refused: { kind: "network", setting: ".git (gitdir)" } } : dir;
}

/**
 * Is `d` a Git directory as Git decides it (`is_git_directory`): a valid `HEAD` (a link into `refs/`, "ref: refs/…" or
 * an object name), and `objects` and `refs` in it or in its common directory (`commondir`). What it looked at goes
 * into `state`, so a Git directory that stops being one (Git would then look further up) is a change.
 */
async function isGitDirectory(d: string, state: Map<string, string>): Promise<boolean> {
  const headPath = join(d, "HEAD");
  let head: string | null;
  try {
    const l = await lstat(headPath).catch(() => null);
    if (l?.isSymbolicLink()) {
      state.set(headPath, await pathState(headPath));
      const to = await readlink(headPath).catch(() => "");
      head = to.replace(/\\/g, "/").startsWith("refs/") ? "ref: refs/" : null;
    } else head = await small(headPath, state);
  } catch {
    return false;
  }
  if (head === null || !/^(ref:\s*refs\/|[0-9a-f]{40}\s*$|[0-9a-f]{64}\s*$)/.test(head)) return false;
  let common = d;
  try {
    const c = (await small(join(d, "commondir"), state))?.trim();
    if (c) {
      const p = pathIn(c, d);
      // A network path there is refused where the common directory is read (`inspectRepository`), not looked into here.
      if (p === null) return true;
      common = p;
    }
  } catch {
    return false;
  }
  const [objects, refs] = [join(common, "objects"), join(common, "refs")];
  const [so, sr] = await Promise.all([pathState(objects), pathState(refs)]);
  state.set(objects, so);
  state.set(refs, sr);
  return so.endsWith("D") && sr.endsWith("D");
}

/**
 * Looks at the repository `dir` lies in, without calling Git (see the module text). Never throws: what cannot be read
 * with certainty refuses Git.
 */
export async function inspectRepository(dir: string): Promise<GitInspection> {
  const state = new Map<string, string>();
  const none: GitInspection = { found: false, promisor: false, refused: null, state };
  // The Git directory: the first `.git` or Git directory upwards, as Git finds it. Not `GIT_DIR` of the environment:
  // the Git calls leave it out (`gitEnv` in `source-git.ts`), so the repository checked is the one Git reads.
  let gitDir: string | null = null;
  for (let d = resolve(dir); !gitDir; ) {
    const g = await gitDirOf(join(d, ".git"), state);
    if (g && typeof g === "object") return { found: true, promisor: false, refused: g.refused, state };
    if (g) gitDir = g;
    else if (await isGitDirectory(d, state)) gitDir = d;
    const up = dirname(d);
    if (gitDir || up === d) break;
    d = up;
  }
  if (!gitDir) return none;
  try {
    // A Git directory named by a `.git` file: what makes it one is watched too (Git refuses it once it is none).
    await isGitDirectory(gitDir, state);
    let commonDir = gitDir;
    const common = await small(join(gitDir, "commondir"), state);
    if (common !== null && common.trim() !== "") {
      const c = pathIn(common.trim(), gitDir);
      if (c === null) return { found: true, gitDir, promisor: false, refused: { kind: "network", setting: "commondir" }, state };
      commonDir = c;
    }
    const entries: ConfigEntry[] = [];
    let refused: GitRefusal | null = null;
    const seen = new Set<string>();
    const read = async (file: string, depth: number): Promise<void> => {
      if (refused || depth > INCLUDE_DEPTH || seen.has(file)) return;
      seen.add(file);
      const text = await small(file, state);
      if (text === null) return;
      for (const e of parseGitConfig(text)) {
        entries.push(e);
        refused ??= refusalOf(e);
        const include = e.key === "path" && (e.section === "include" || (e.section === "includeif" && e.subsection !== null));
        if (!include || refused || e.value === null) continue;
        // "~user/…" (another user's home) and "%(prefix)/…" (Git's installation) Git expands in ways not followed here.
        const v = e.value.trim();
        if ((v.startsWith("~") && !/^~([\\/]|$)/.test(v)) || v.startsWith("%(prefix)")) {
          refused = { kind: "unreadable", setting: nameOf(e) };
          continue;
        }
        const p = pathIn(e.value, dirname(file));
        if (p === null) refused = { kind: "network", setting: nameOf(e) };
        else await read(p, depth + 1);
      }
    };
    await read(join(commonDir, "config"), 0);
    await read(join(gitDir, "config.worktree"), 0);
    if (refused) return { found: true, gitDir, commonDir, promisor: false, refused, state };
    // Alternates, and theirs: Git reads objects there.
    const objectDirs = [join(commonDir, "objects")];
    const unsure = { found: true, gitDir, commonDir, promisor: false, refused: { kind: "unreadable" as const, setting: "objects/info/alternates" }, state };
    for (let k = 0; k < objectDirs.length; k++) {
      // Every object directory is looked into (a long list is no excuse); more than Git would follow is not checked.
      if (objectDirs.length > ALTERNATES_MAX) return unsure;
      const text = await small(join(objectDirs[k]!, "info", "alternates"), state);
      for (const line of text?.split(/\r?\n/) ?? []) {
        const t = line.trim();
        if (t === "" || t.startsWith("#")) continue;
        // A quoted line is C-quoted, as Git reads it ("\134\134host\share" is a network path); no `~` in alternates.
        const raw = t.startsWith('"') ? unquoteC(t) : t;
        if (raw === null) return unsure;
        const p = pathIn(raw, objectDirs[k]!, false);
        if (p === null) return { found: true, gitDir, commonDir, promisor: false, refused: { kind: "network", setting: "objects/info/alternates" }, state };
        objectDirs.push(p);
      }
    }
    const promisor = entries.some((e) => (e.section === "extensions" && e.key === "partialclone" && (e.value ?? "") !== "") || (e.section === "remote" && e.key === "promisor" && /^(true|yes|on|1|)$/i.test((e.value ?? "true").trim())));
    return { found: true, gitDir, commonDir, promisor, refused: null, state };
  } catch {
    return { found: true, gitDir, promisor: false, refused: { kind: "unreadable", setting: "config" }, state };
  }
}
