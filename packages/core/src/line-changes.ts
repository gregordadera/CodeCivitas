/**
 * The changed lines of the source text the code panel shows (idea 3: the diff at the station of the review tour).
 * Pure: the server reads Git, this module reads what Git said about one file.
 *
 * Decisions:
 *
 * - **The marks belong to the text shown.** They are made when the text is asked for, against the file as it is then,
 *   not from the hunks of an earlier review: a file saved since would have its lines moved.
 * - **Checked, not trusted.** Every line Git calls new, and the unchanged line before and after each change, must read
 *   the same at that place of the text; else no line is marked at all (`unmatched`), as a mark at the wrong line is
 *   worse than none. The unchanged lines are what places a removal, which has no line of its own.
 * - **Three kinds.** `added` (only new lines), `changed` (old lines replaced) and `removed` (old lines gone without a
 *   replacement), which has no line of its own: it sits above the line that follows.
 */

/** What the text is compared with. */
export interface SourceChangesBase {
  /** `branch`: where the branch left its base (as the review of the changed places); else the last commit. */
  kind: "branch" | "uncommitted";
  /** The branch compared with (`origin/main`), with `branch`. */
  ref?: string;
  /** Short hash of the commit compared with. */
  commit: string;
}

/**
 * - `changed`: lines of the file differ; see `added`, `changed`, `removed`.
 * - `unchanged`: this file is as in the base (another file of a partial type may differ: `otherFiles`).
 * - `new`: the file is not in the base; every line is in `added`.
 * - `untracked`: Git does not follow the file (ignored, in a submodule, or set to be assumed unchanged): nothing can
 *   be said.
 * - `binary`: Git treats the file as binary. `too-large`: the diff is longer than is read.
 * - `unmatched`: Git's lines do not read like the text shown (saved meanwhile, another encoding): nothing is marked.
 * - `unavailable`: Git did not answer.
 */
export type SourceChangesState = "changed" | "unchanged" | "new" | "untracked" | "binary" | "too-large" | "unmatched" | "unavailable";

/** The answer to `source.request` with `changes` (`source.changes`). Line numbers are those of the whole file. */
export interface SourceChanges {
  base: SourceChangesBase;
  state: SourceChangesState;
  /** Lines `[first, last]` that are new without old lines in their place. */
  added: [number, number][];
  /** Lines `[first, last]` that replace old lines. */
  changed: [number, number][];
  /** `[line, count]`: `count` lines were removed right above `line` (one past the last line: at the end). */
  removed: [number, number][];
  /** The path in the base, when the file was renamed or moved since. */
  renamedFrom?: string;
  /** Indices into the files of the type (other than the one shown) that differ from the base too. */
  otherFiles?: number[];
  /** The file was saved after the analysis: the marks fit the text, member places of the analysis may not. */
  stale?: true;
}

/** More ranges than this, and the file counts as too large to mark. */
export const SOURCE_CHANGES_RANGES_MAX = 4000;

/** One run of a hunk without context lines. */
export interface DiffRun {
  /** First line of the new side; for a run that only removes: the line that follows the gap. */
  line: number;
  removed: number;
  /** The new lines as Git prints them. */
  added: string[];
}

export interface FileDiff {
  /** The path on the old side without "a/"; null for a new file. */
  oldPath: string | null;
  newFile: boolean;
  deleted: boolean;
  binary: boolean;
  runs: DiffRun[];
  /** The unchanged lines Git printed around the runs, at their place in the new side. */
  context: { line: number; text: string }[];
}

/** The path of a "---", "+++" or "rename from" line: without the tab Git ends a name with spaces with, unquoted. */
function headerPath(raw: string): string | null {
  let p = raw.endsWith("\t") ? raw.slice(0, -1) : raw;
  if (p.startsWith('"') && p.endsWith('"')) p = p.slice(1, -1).replace(/\\(["\\])/g, "$1");
  return p === "/dev/null" ? null : p.replace(/^[ab]\//, "");
}

/**
 * The files of a unified diff with their runs of changed lines and their context. Content lines are counted off by the
 * numbers of their hunk, so a changed line that starts with "+++" or "@@" is never taken for a header. A context line
 * ends a run.
 */
export function parseFileDiffs(text: string): FileDiff[] {
  const files: FileDiff[] = [];
  let cur: FileDiff | null = null;
  let oldLeft = 0;
  let newLeft = 0;
  let newLine = 0;
  let run: DiffRun | null = null;
  const end = () => {
    if (run && cur) cur.runs.push(run);
    run = null;
  };
  // Split at "\n" only: a "\r" belongs to the content line it ends.
  for (const raw of text.split("\n")) {
    if (cur && (oldLeft > 0 || newLeft > 0)) {
      const c = raw[0];
      if (c === "-") {
        run ??= { line: newLine, removed: 0, added: [] };
        run.removed++;
        oldLeft--;
      } else if (c === "+") {
        run ??= { line: newLine, removed: 0, added: [] };
        run.added.push(raw.slice(1));
        newLine++;
        newLeft--;
      } else if (c !== "\\") {
        end();
        cur.context.push({ line: newLine, text: raw.slice(1) });
        newLine++;
        oldLeft--;
        newLeft--;
      }
      if (oldLeft <= 0 && newLeft <= 0) end();
      continue;
    }
    const l = raw.endsWith("\r") ? raw.slice(0, -1) : raw;
    if (l.startsWith("diff --git ")) {
      cur = { oldPath: null, newFile: false, deleted: false, binary: false, runs: [], context: [] };
      files.push(cur);
    } else if (!cur) continue;
    else if (l.startsWith("new file mode ")) cur.newFile = true;
    else if (l.startsWith("deleted file mode ")) cur.deleted = true;
    else if (l.startsWith("rename from ")) cur.oldPath = headerPath(l.slice(12));
    else if (l.startsWith("--- ")) cur.oldPath = headerPath(l.slice(4));
    else if (l.startsWith("Binary files ") || l === "GIT binary patch") cur.binary = true;
    else {
      const h = /^@@ -\d+(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/.exec(l);
      if (!h) continue;
      oldLeft = h[1] === undefined ? 1 : Number(h[1]);
      newLeft = h[3] === undefined ? 1 : Number(h[3]);
      // "+c,0": nothing on the new side; the old lines went after line c, so the gap is above line c + 1.
      newLine = newLeft === 0 ? Number(h[2]) + 1 : Number(h[2]);
    }
  }
  end();
  return files;
}

/** A line as compared: without the "\r" of a CRLF file and without the byte order mark of a first line. */
const bare = (line: string, first: boolean) => {
  let s = line.endsWith("\r") ? line.slice(0, -1) : line;
  if (first && s.charCodeAt(0) === 0xfeff) s = s.slice(1);
  return s;
};

export type MarkedLines = Pick<SourceChanges, "added" | "changed" | "removed">;

/**
 * The runs laid onto the lines of the text (`lines`: the whole file). `unmatched` when a line of Git, new or context,
 * does not read like the line at its place, or a place lies outside the text; `too-large` above
 * `SOURCE_CHANGES_RANGES_MAX`.
 */
export function markedLines(diff: Pick<FileDiff, "runs" | "context">, lines: readonly string[]): MarkedLines | "unmatched" | "too-large" {
  const { runs } = diff;
  if (runs.length > SOURCE_CHANGES_RANGES_MAX) return "too-large";
  const out: MarkedLines = { added: [], changed: [], removed: [] };
  for (const c of diff.context) {
    if (c.line < 1 || c.line > lines.length || bare(c.text, c.line === 1) !== bare(lines[c.line - 1]!, c.line === 1)) return "unmatched";
  }
  for (const r of runs) {
    if (r.line < 1 || r.line + r.added.length > lines.length + 1) return "unmatched";
    for (let k = 0; k < r.added.length; k++) {
      const at = r.line + k;
      if (bare(r.added[k]!, at === 1) !== bare(lines[at - 1]!, at === 1)) return "unmatched";
    }
    if (r.added.length === 0) out.removed.push([r.line, r.removed]);
    else (r.removed === 0 ? out.added : out.changed).push([r.line, r.line + r.added.length - 1]);
  }
  return out;
}
