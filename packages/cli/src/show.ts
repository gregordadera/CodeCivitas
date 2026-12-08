/**
 * `codecivitas show <file>[:line[:column]]`: from the user's editor into the city. The CodeCivitas whose solution folder
 * holds the file (the narrowest, when several do) flies to the building that holds the line and selects it, or opens
 * its window with it when none is open. Its way there is the lock folder (`lock.ts`): this process writes an ask with the
 * place, the running one answers with what it selected (`server/src/app/editor-jump.ts`).
 *
 * The place is parsed here as editors and IDEs hand it over: `src/Cart.cs:42`, `C:\src\Cart.cs:42:7`,
 * `file:///c%3A/src/Cart.cs`, `Cart.cs(42,7)`, or the line as a word of its own (`Cart.cs 42`).
 *
 * Exit codes: 0 shown (or a window opening with it); 1 not shown: the city has no building there (a file the analysis
 * does not know, a file without types, no city yet) or the window refused; 2 a wrong call (no such file, no line
 * number); 3 no CodeCivitas runs for the file's solution; 4 the one that runs did not answer (still starting, busy, or
 * too old for `show`).
 */

import { fileURLToPath } from "node:url";
import { pathInside } from "@codecivitas/server";
import { askToShow, defaultProbe, lockRecordOf, runningLocks, SHOW_LINE_MAX, type Answer, type JumpAnswer, type LockProbe, type LockRecord, type RunningLock, type ShowPlace } from "./lock.js";
import { quote } from "./text.js";

export const SHOW_EXIT = { shown: 0, notShown: 1, usage: 2, noneRuns: 3, noAnswer: 4 } as const;

/** A place as typed: the path (not resolved yet), its line and column, and the text without the line. */
export interface TypedPlace {
  path: string;
  line?: number;
  column?: number;
  /** The whole text was taken as a line suffix too: when `path` does not exist, the text as a file name may. */
  whole: string;
}

/**
 * The place a command line names. `lineWord`: a line given as a word of its own. An error says what is wrong.
 * `platform` decides how a `file:` URL is read.
 */
export function parsePlace(text: string, lineWord: string | undefined, platform: string = process.platform): TypedPlace | { error: string } {
  let t = text.trim();
  // A pair of quotes an IDE's argument line left on the path.
  if (t.length >= 2 && ((t.startsWith('"') && t.endsWith('"')) || (t.startsWith("'") && t.endsWith("'")))) t = t.slice(1, -1).trim();
  // eslint-disable-next-line no-control-regex
  if (t === "" || /[\u0000-\u001f\u007f-\u009f\u2028\u2029]/.test(t)) return { error: "Name a file (and a line): codecivitas show src/Shop/Cart.cs:42" };
  const whole = t;
  let line: string | undefined;
  let column: string | undefined;
  // "Cart.cs(42,7)" or "Cart.cs(42)", as Visual Studio prints places; else "Cart.cs:42:7" or "Cart.cs:42".
  const paren = /^(.+?)\((\d+)(?:,(\d+))?\)$/.exec(t);
  const colon = /^(.+?):(\d+)(?::(\d+))?$/.exec(t);
  const m = paren ?? colon;
  // "C:42" is a drive and a line of nothing: no file.
  if (m && !/^[A-Za-z]$/.test(m[1]!)) {
    t = m[1]!;
    line = m[2];
    column = m[3];
  }
  if (lineWord !== undefined) {
    if (line !== undefined) return { error: `The line is given twice (${line} and ${lineWord}); give it once: codecivitas show ${quote(t)}:${lineWord}` };
    if (!/^\d+$/.test(lineWord)) return { error: `"${lineWord}" is no line number; the line comes after the file: codecivitas show ${quote(t)}:42` };
    line = lineWord;
  }
  if (/^file:/i.test(t)) {
    try {
      t = fileURLToPath(t, { windows: platform === "win32" });
    } catch {
      return { error: `"${t}" is no file URL this machine can read.` };
    }
  }
  const out: TypedPlace = { path: t, whole };
  if (line !== undefined) {
    const n = Number(line);
    if (!Number.isInteger(n) || n < 1 || n > SHOW_LINE_MAX) return { error: `The line must be a number from 1 to ${SHOW_LINE_MAX.toLocaleString("en")}, not ${line}.` };
    out.line = n;
  }
  if (column !== undefined) out.column = Number(column);
  return out;
}

/** The running CodeCivitas whose solution folder holds `file`, the narrowest folder first; and those that name none. */
export function holdersFor(locks: readonly RunningLock[], file: string, platform: string = process.platform): { candidates: RunningLock[]; withoutFolder: RunningLock[] } {
  const candidates: { lock: RunningLock; depth: number }[] = [];
  const withoutFolder: RunningLock[] = [];
  for (const lock of locks) {
    const folder = lock.record.folder;
    if (folder === undefined) {
      withoutFolder.push(lock);
      continue;
    }
    if (pathInside(folder, file, platform) === null) continue;
    candidates.push({ lock, depth: folder.split(/[\\/]+/).filter((s) => s !== "").length });
  }
  // The narrowest folder first; of two the same, the one that is ready, then the newer start.
  candidates.sort((a, b) => b.depth - a.depth || Number(b.lock.record.state === "ready") - Number(a.lock.record.state === "ready") || b.lock.record.startedAt.localeCompare(a.lock.record.startedAt));
  return { candidates: candidates.map((c) => c.lock), withoutFolder };
}

export type ShowRun =
  /** No CodeCivitas runs for this file: `running` run for other solutions, `older` of all name no folder (before 0.2). */
  | { kind: "none"; running: number; older: number }
  /** The CodeCivitas of `holder` answered; `answer.jump` absent: it is too old for `show` and only brought its window up. */
  | { kind: "answered"; holder: LockRecord; answer: Answer }
  /** It runs but did not answer in time. */
  | { kind: "silent"; holder: LockRecord }
  /** It is still starting after `startWaitMs`. */
  | { kind: "starting"; holder: LockRecord };

export interface ShowRunOptions {
  /** The lock folder, `<home>/running`. */
  dir: string;
  /** The file as its real absolute path, and the line. */
  place: ShowPlace;
  /** Open the browser when no window is open (false: --no-browser, a launch URL comes back instead). */
  browser: boolean;
  platform?: string;
  probe?: LockProbe;
  /** How long a CodeCivitas that is still starting is waited for. Default 30 s. */
  startWaitMs?: number;
  /** How long the answer is waited for. Default `askToShow`'s. */
  waitMs?: number;
  pollMs?: number;
  /** Called once when the start of the CodeCivitas for the file is waited for. */
  onWait?: (holder: LockRecord) => void;
}

/** The rank of an outcome: of several CodeCivitas that hold the file, the most telling answer is kept. */
function rank(run: ShowRun): number {
  if (run.kind !== "answered") return run.kind === "silent" ? 1 : 0;
  const status = run.answer.jump?.status;
  return status === "shown" ? 9 : status === "no-type" ? 7 : status === "unknown-file" ? 6 : status === "no-city" ? 5 : status === "refused" ? 4 : status === "outside" ? 2 : 3;
}

/** Asks the CodeCivitas whose solution holds the file to show the place, the narrowest first (see the head). */
export async function showInRunning(options: ShowRunOptions): Promise<ShowRun> {
  const probe = options.probe ?? defaultProbe;
  const platform = options.platform ?? process.platform;
  const locks = runningLocks(options.dir, probe);
  const { candidates, withoutFolder } = holdersFor(locks, options.place.path, platform);
  if (candidates.length === 0) return { kind: "none", running: locks.length, older: withoutFolder.length };
  const pollMs = options.pollMs ?? 150;
  const deadline = performance.now() + (options.startWaitMs ?? 30_000);
  let best: ShowRun | null = null;
  let waitSaid = false;
  const keep = (run: ShowRun) => {
    if (!best || rank(run) > rank(best)) best = run;
  };
  for (const candidate of candidates) {
    let holder: LockRecord | null = candidate.record;
    // A start that has not opened its city yet is waited for, as a second start waits for it.
    while (holder && (holder.state === "starting" || holder.port === null) && performance.now() < deadline) {
      if (!waitSaid) options.onWait?.(holder);
      waitSaid = true;
      await probe.sleep(pollMs);
      const now = lockRecordOf(options.dir, candidate.key);
      holder = now && now.instance === candidate.record.instance && probe.alive(now.pid) ? now : null;
    }
    if (!holder) continue;
    if (holder.state === "starting" || holder.port === null) {
      keep({ kind: "starting", holder });
      continue;
    }
    // Its port answers as itself: else the lock is stale (a start that died), and nobody would answer.
    if (!(await probe.answers(holder.port, holder.instance))) continue;
    const answer = await askToShow(options.dir, candidate.key, holder, options.place, options.browser, { probe, ...(options.waitMs !== undefined ? { waitMs: options.waitMs } : {}), pollMs });
    const run: ShowRun = answer ? { kind: "answered", holder, answer } : { kind: "silent", holder };
    // Shown, or a file this solution has but cannot show: that is the answer. Else the next folder that holds the file.
    if (rank(run) >= 7) return run;
    keep(run);
  }
  return best ?? { kind: "none", running: locks.length, older: withoutFolder.length };
}

/** What `codecivitas show` prints, and its exit code. `typed`: the file as the user named it. */
export function showRunText(run: ShowRun, typed: string): { lines: string[]; code: number; error?: true } {
  const file = quote(typed);
  switch (run.kind) {
    case "none": {
      if (run.running === 0) return { lines: [`No CodeCivitas runs. Start one for the solution of ${file} first:`, "  codecivitas path/to/App.sln", "  then run this command again."], code: SHOW_EXIT.noneRuns, error: true };
      const older = run.older > 0 ? [`  ${run.older === 1 ? "One of them is" : `${run.older} of them are`} older than 0.2 and cannot show a place; restart ${run.older === 1 ? "it" : "them"} with this version.`] : [];
      return { lines: [`No running CodeCivitas shows a solution that holds ${file} (${run.running === 1 ? "one runs for another solution" : `${run.running} run for other solutions`}).`, ...older], code: SHOW_EXIT.noneRuns, error: true };
    }
    case "starting":
      return { lines: [`The CodeCivitas for this solution (process ${run.holder.pid}) is still starting; run this command again once its city stands.`], code: SHOW_EXIT.noAnswer, error: true };
    case "silent":
      return { lines: [`The CodeCivitas for this solution (process ${run.holder.pid}, port ${run.holder.port}) did not answer in time; try again in a moment.`], code: SHOW_EXIT.noAnswer, error: true };
    case "answered":
      return answeredText(run.holder, run.answer, file);
  }
}

function answeredText(holder: LockRecord, answer: Answer, file: string): { lines: string[]; code: number; error?: true } {
  const jump = answer.jump;
  if (!jump) {
    const window = answer.opened ? " It brought its window up." : "";
    return { lines: [`The CodeCivitas for this solution (version ${holder.version}) cannot show a place yet.${window} Restart it with this version.`], code: SHOW_EXIT.noAnswer, error: true };
  }
  const at = jump.file !== undefined ? `${jump.file}${jump.line !== undefined ? `:${jump.line}` : ""}` : file;
  switch (jump.status) {
    case "shown":
      return { lines: shownLines(holder, answer, jump, at), code: jump.window === "rejected" ? SHOW_EXIT.notShown : SHOW_EXIT.shown, ...(jump.window === "rejected" ? { error: true as const } : {}) };
    case "unknown-file":
      return { lines: [`${at} lies in the solution, but the analysis shown does not know it: a new file (the next analysis adds it), or one no project compiles.`], code: SHOW_EXIT.notShown, error: true };
    case "no-type":
      return { lines: [`${at} declares no type, so the city has no building for it.`], code: SHOW_EXIT.notShown, error: true };
    case "no-city":
      return { lines: ["The city of this solution is not ready yet (the analysis still runs); try again once it stands."], code: SHOW_EXIT.notShown, error: true };
    case "outside":
      return { lines: [`The CodeCivitas at port ${answer.port} shows another solution now; ${file} is not in it.`], code: SHOW_EXIT.noneRuns, error: true };
    case "refused":
      return { lines: [`The running CodeCivitas did not take the place${jump.reason ? `: ${jump.reason}` : ""}.`], code: SHOW_EXIT.usage, error: true };
  }
}

function shownLines(holder: LockRecord, answer: Answer, jump: JumpAnswer, at: string): string[] {
  const type = jump.type ?? "the building";
  const what = jump.member !== undefined ? `${type}, in ${jump.member}` : type;
  const first =
    jump.how === "nearest"
      ? `Line ${jump.line ?? "?"} of ${jump.file ?? "the file"} lies outside every type; selected the nearest: ${type}.`
      : jump.how === "file"
        ? `Selected ${type}, the first type of ${jump.file ?? "the file"}.`
        : `Selected ${what} (${at}).`;
  switch (jump.window) {
    case "flown":
      return [first, `  The window flew there${jump.durationMs !== undefined ? ` in ${(jump.durationMs / 1000).toFixed(1)} s` : ""}.`];
    case "timeout":
      return [first, "  The window did not confirm in time (a hidden tab, or a busy machine); it may still be flying."];
    case "rejected":
      return [`The window did not take the selection of ${type}.`];
    case "opening":
    default: {
      if (answer.opened) return [first, "  No window was open: opened one in your browser; it flies there once it stands."];
      if (answer.launchUrl) return [first, `  No window is open. Open it with: ${answer.launchUrl}  (works once, within two minutes); it shows the selection.`];
      const where = holder.role === "agent" ? "Your agent has its address (codecivitas_open returns it)" : "Its address is the Window line in the terminal where it runs";
      return [first, `  No window is open. ${where}: http://localhost:${answer.port}; it shows the selection once opened.`];
    }
  }
}
