/**
 * Colours of the text being edited, without DOM: the lines of the draft, the coloured pieces of each line and the
 * grammar state at its end, kept up to date while the user types.
 *
 * Colouring the whole file again on every key would take about 0.4 s at the 128 KiB limit. Instead an edit replaces
 * only the lines it touched, and the tokenizer resumes at the first line whose start state is no longer known. It
 * stops early once a line ends in the same state as before (the rest of the file is still right), and it works in
 * slices against a deadline, so typing never waits for the colours: lines that are not done yet keep their previous
 * colours for a moment.
 */

/** One coloured run of a line. Without `color` the run takes the text colour of the editor. */
export interface Piece {
  text: string;
  color?: string;
}

/** Tokenizes one line from the grammar state at its start. */
export interface LineTokenizer<S = unknown> {
  readonly initial: S;
  line(text: string, state: S): { pieces: Piece[]; end: S };
  /** True when two states continue the same way. */
  same(a: S, b: S): boolean;
}

/** The Shiki language of a source file, as the server names it for the code panel. */
export { languageOfPath } from "@codecivitas/core";

/** Lines `from` up to `from + removed` were replaced by `added` lines. */
export interface LineSplice {
  from: number;
  removed: number;
  added: string[];
}

/** The lines of a text as an editor keeps them (CodeMirror's `Text`): numbered from 1, found by offset. */
export interface LinedText {
  lineAt(offset: number): { number: number };
  line(n: number): { text: string };
}

/**
 * The lines an editor change replaced, from its changed ranges `[fromA, toA, fromB, toB]` (offsets before and
 * after the change, in document order): from the first touched line to the last, so the colour model needs neither
 * the whole text nor a comparison.
 */
export function changedLines(before: LinedText, after: LinedText, ranges: readonly (readonly [number, number, number, number])[]): LineSplice {
  let fromA = Infinity;
  let toA = -1;
  let toB = -1;
  for (const [a0, a1, , b1] of ranges) {
    fromA = Math.min(fromA, a0);
    toA = Math.max(toA, a1);
    toB = Math.max(toB, b1);
  }
  if (toA < 0) return { from: 0, removed: 0, added: [] };
  // Nothing changed left of `fromA`, so the first touched line has the same number before and after.
  const first = before.lineAt(fromA).number;
  const lastBefore = before.lineAt(toA).number;
  const lastAfter = after.lineAt(toB).number;
  const added: string[] = [];
  for (let n = first; n <= lastAfter; n++) added.push(after.line(n).text);
  return { from: first - 1, removed: lastBefore - first + 1, added };
}

/**
 * The smallest run of whole lines that turns `lines` (the text split at `\n`) into `next`: lines before and after
 * the edit are compared as they are, so the cost does not grow with the length of each line's text.
 */
export function lineSplice(lines: readonly string[], next: string): LineSplice {
  const n = lines.length;
  let from = 0;
  let start = 0;
  // Leading lines that stand unchanged, each followed by its line break.
  while (from < n - 1) {
    const t = lines[from]!;
    if (!next.startsWith(t, start) || next.charCodeAt(start + t.length) !== 10) break;
    start += t.length + 1;
    from++;
  }
  // Trailing lines that stand unchanged, each preceded by its line break; never into the leading ones.
  let to = n;
  let end = next.length;
  while (to - 1 > from) {
    const t = lines[to - 1]!;
    const at = end - t.length;
    if (at - 1 < start || next.charCodeAt(at - 1) !== 10 || !next.startsWith(t, at)) break;
    end = at - 1;
    to--;
  }
  return { from, removed: to - from, added: next.slice(start, end).split("\n") };
}

/**
 * The pieces of a line whose text changed but is not coloured yet: the unchanged start and end keep their
 * colours, the new characters take the colour of the character before them. So a key does not flash the line plain.
 */
export function adaptPieces(old: readonly Piece[], oldText: string, text: string): Piece[] {
  let head = 0;
  const most = Math.min(oldText.length, text.length);
  while (head < most && oldText.charCodeAt(head) === text.charCodeAt(head)) head++;
  let tail = 0;
  while (tail < most - head && oldText.charCodeAt(oldText.length - 1 - tail) === text.charCodeAt(text.length - 1 - tail)) tail++;
  // The colour of each character of the old text, as runs: [end offset, colour].
  const colorAt = (offset: number): string | undefined => {
    let at = 0;
    for (const p of old) {
      at += p.text.length;
      if (offset < at) return p.color;
    }
    return old[old.length - 1]?.color;
  };
  const out: Piece[] = [];
  const push = (t: string, color: string | undefined) => {
    if (!t) return;
    const last = out[out.length - 1];
    if (last && last.color === color) last.text += t;
    else out.push(color === undefined ? { text: t } : { text: t, color });
  };
  // Unchanged start, run by run.
  let at = 0;
  for (const p of old) {
    if (at >= head) break;
    push(p.text.slice(0, head - at), p.color);
    at += p.text.length;
  }
  push(text.slice(head, text.length - tail), head > 0 ? colorAt(head - 1) : colorAt(oldText.length - tail));
  // Unchanged end, run by run.
  const tailFrom = oldText.length - tail;
  at = 0;
  for (const p of old) {
    const pEnd = at + p.text.length;
    if (pEnd > tailFrom) push(p.text.slice(Math.max(0, tailFrom - at)), p.color);
    at = pEnd;
  }
  return out;
}

interface Line {
  text: string;
  /** Colours of the line, possibly from an earlier state or text; null: plain. */
  pieces: Piece[] | null;
  /** The state the pieces were made from, and the state at the end of the line; unset after an edit. */
  start: unknown;
  end: unknown;
}

const UNSET = Symbol("unset");

export class ColorModel {
  private lines: Line[];
  private tokenizer: LineTokenizer | null = null;
  /** Every line before this one is coloured from its right start state. */
  private frontier = 0;

  constructor(text: string) {
    this.lines = text.split("\n").map((t) => ({ text: t, pieces: null, start: UNSET, end: UNSET }));
  }

  get text(): string {
    return this.lines.map((l) => l.text).join("\n");
  }

  get lineCount(): number {
    return this.lines.length;
  }

  lineText(row: number): string {
    return this.lines[row]?.text ?? "";
  }

  /** The pieces to draw for a line; plain while nothing is known. Always adds up to the line's text. */
  pieces(row: number): Piece[] {
    const line = this.lines[row];
    if (!line) return [];
    return line.pieces ?? (line.text ? [{ text: line.text }] : []);
  }

  /** True while some lines still wait for their colours. */
  get pending(): boolean {
    return this.tokenizer !== null && this.frontier < this.lines.length;
  }

  /** A new tokenizer (another theme): every line is coloured again, keeping its old colours until then. */
  setTokenizer(tokenizer: LineTokenizer | null): void {
    this.tokenizer = tokenizer;
    for (const line of this.lines) line.start = line.end = UNSET;
    this.frontier = 0;
  }

  /** Takes the edited text; returns the lines that were replaced, or null when nothing changed. */
  setText(next: string): LineSplice | null {
    const splice = lineSplice(this.lines.map((l) => l.text), next);
    if (splice.removed === splice.added.length && splice.added.every((t, k) => t === this.lines[splice.from + k]!.text)) return null;
    this.replaceLines(splice);
    return splice;
  }

  /** Replaces lines `from` up to `from + removed` with `added` (an editor that reports its changes by lines). */
  replaceLines({ from, removed, added: texts }: LineSplice): void {
    const old = this.lines.slice(from, from + removed);
    const last = texts.length - 1;
    const added: Line[] = texts.map((text, k) => {
      // A line edited in place keeps its colours, adapted to the new text, until it is coloured again; so do the
      // first and the last line of a longer edit (a line break typed into a line).
      const before = texts.length === old.length ? old[k] : k === 0 ? old[0] : k === last ? old[old.length - 1] : undefined;
      const pieces = before?.pieces ? (before.text === text ? before.pieces : adaptPieces(before.pieces, before.text, text)) : null;
      return { text, pieces, start: UNSET, end: UNSET };
    });
    this.lines.splice(from, removed, ...added);
    this.frontier = Math.min(this.frontier, from);
  }

  /**
   * Colours lines from the first one whose start state is not known until `timeUp()` says stop or every line is
   * right; returns the rows whose pieces changed. Always colours at least one line, so the work moves on.
   */
  work(timeUp: () => boolean): number[] {
    const tok = this.tokenizer;
    const changed: number[] = [];
    if (!tok) return changed;
    const lines = this.lines;
    let row = this.frontier;
    let first = true;
    while (row < lines.length) {
      const line = lines[row]!;
      const want = row === 0 ? tok.initial : lines[row - 1]!.end;
      if (line.start !== UNSET && line.end !== UNSET && (line.start === want || tok.same(line.start, want))) {
        // Still right from an earlier pass: the next line starts where this one ended before.
        line.start = want;
        row++;
        continue;
      }
      if (!first && timeUp()) break;
      first = false;
      const result = tok.line(line.text, want);
      line.start = want;
      line.end = result.end;
      if (!line.pieces || !samePieces(line.pieces, result.pieces)) {
        line.pieces = result.pieces;
        changed.push(row);
      }
      row++;
    }
    this.frontier = row;
    return changed;
  }
}

function samePieces(a: readonly Piece[], b: readonly Piece[]): boolean {
  if (a.length !== b.length) return false;
  for (let k = 0; k < a.length; k++) if (a[k]!.text !== b[k]!.text || a[k]!.color !== b[k]!.color) return false;
  return true;
}
