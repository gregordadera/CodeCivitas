/**
 * The runtime calls of a provider as the server keeps and shows them: diagnostics after a save,
 * the explanation of a symbol, the changed places of a branch ordered by risk, the callers of a symbol and the check of
 * a proposal. The calls themselves are the provider's (`provider.ts`), their answers are read and laid onto the model in
 * `live-answers.ts`; this module holds what goes to the windows (`ServerMessage` `live` and `live.answer`) and the pure
 * rules both sides share. Every text here may be the provider's: the windows show it as text only.
 *
 * Decisions:
 *
 * - **Never "0 errors" of an incomplete answer.** `complete` false (cut list, unlisted warnings, incomplete projects, a
 *   verdict) keeps every count a lower bound, and a building without an entry is not known to be clean.
 * - **An answer of an older state is never current.** `outdated` says the code changed since the call started; a new
 *   analysis marks a review and a check outdated too.
 * - **A failed design-time build leaves the answer of those projects unconfirmed** (`buildFailures`): their compiler
 *   options may be incomplete, so errors there may be wrong and a building without one is not known to be clean. The
 *   list stays complete in the sense of `complete`; what is unconfirmed is named apart.
 * - **A name several symbols share stays several** (`ambiguous`, `countsUnion`): the numbers are an upper bound.
 */

import type { SentenceNote } from "./proposal.js";
import type { DiagnosticsOnModel, LiveDiagnosticsAnswer } from "./live-answers.js";
import type { DiagnosticCounts } from "./model.js";

/** The calls a window may offer. */
export const LIVE_CALL_KINDS = ["diagnostics", "explain", "review", "usages", "evaluate"] as const;
export type LiveCallKind = (typeof LIVE_CALL_KINDS)[number];

/** A call under way. `waiting`: it waits for the analysis or another call first. */
export interface LiveRun {
  kind: LiveCallKind;
  /** What it is about: a symbol, a proposal's title. */
  label?: string;
  startedAt: number;
  done?: number;
  total?: number;
  waiting?: true;
  /** The provider loads the solution first (it does not hold it yet): the call waits for that. */
  loads?: true;
}

/** Projects whose design-time build reported a failure, as a live answer names them. */
export interface LiveBuildFailures {
  /** Their names. */
  projects: string[];
  /** Projects that depend on them: unconfirmed too. */
  dependents: string[];
  /** Counted diagnostics that stand in those projects. */
  unconfirmed?: number;
  /** The first message of the loader, the provider's words. */
  message?: string;
}

/** Projects of a list at most, and characters of a message. */
export const LIVE_FAILURE_PROJECTS_MAX = 50;

/** The design-time build failures of a diagnostics answer as the windows get them. */
export function liveBuildFailures(f: NonNullable<LiveDiagnosticsAnswer["buildFailures"]>): LiveBuildFailures {
  const unique = (names: string[]) => [...new Set(names)].slice(0, LIVE_FAILURE_PROJECTS_MAX).map((n) => cut(n, 120));
  const projects = unique(f.projects.flatMap((p) => p.projects));
  const out: LiveBuildFailures = { projects, dependents: unique(f.projects.flatMap((p) => p.dependents)).filter((d) => !projects.includes(d)) };
  if (f.unconfirmed !== undefined) out.unconfirmed = f.unconfirmed;
  const message = f.projects.find((p) => p.message)?.message;
  if (message) out.message = cut(message, MESSAGE_CHARS);
  return out;
}

/** One diagnostic of a building. */
export interface LiveItem {
  code: string;
  severity: "error" | "warning" | "info" | "hidden" | "other";
  message: string;
  /** The file's name and line, from the provider. */
  file?: string;
  /** The file as the provider names it, relative to the solution, with forward slashes. */
  path?: string;
  line?: number;
  member?: string;
  memberId?: string;
}

/** A building's diagnostics: counts of the listed items, the first of them. */
export interface LiveBuilding extends DiagnosticCounts {
  items: LiveItem[];
}

/** The diagnostics after a save. */
export interface LiveDiagnosticsInfo {
  state: "ready" | "failed";
  /** When the call started (ms). */
  at: number;
  ms?: number;
  /** Why it started: a saved file, or asked for. */
  after: "save" | "asked";
  /** Over the solution, as the provider counted; absent when it failed. */
  counts?: DiagnosticCounts;
  /** True only when every diagnostic counted is listed: then a building without an entry has none. */
  complete?: boolean;
  /** The provider's word ("stale", "inconclusive"). */
  verdict?: string;
  reliable?: boolean;
  truncated?: boolean;
  incompleteProjects?: string[];
  /** Per building ID. */
  byBuilding: Record<string, LiveBuilding>;
  /** Listed diagnostics on no building. */
  unplaced: number;
  /** AICB 0.5.530.224: errors from an out-of-date restore; `dotnet restore` likely removes them. */
  staleRestore?: { note?: string; projects: string[] };
  /** Design-time builds that reported a failure: the diagnostics of these projects are unconfirmed. */
  buildFailures?: LiveBuildFailures;
  /** The code was saved again since this call started: these are not the current diagnostics. */
  outdated?: true;
  /** With `failed`: why. */
  message?: string;
}

/**
 * Complete: every diagnostic counted is listed, and the provider calls the answer reliable. Only then is a count exact
 * and a building without an entry free of errors; the window and `look` both go by this.
 */
export const liveDiagnosticsComplete = (d: LiveDiagnosticsInfo): boolean => d.complete === true && d.reliable !== false && d.verdict !== "inconclusive";

/** How a diagnostics answer laid onto the model goes to the windows. */
export interface LiveInfoInput {
  onModel: DiagnosticsOnModel;
  answer: LiveDiagnosticsAnswer;
  /** The building a type stands in (an outer type for a nested one), null when the city has none. */
  buildingOf: (typeId: string) => string | null;
  memberName: (memberId: string) => string | null;
}

/** Items kept per building, and buildings kept at all (errors first). */
export const LIVE_ITEMS_PER_BUILDING = 12;
export const LIVE_BUILDINGS_MAX = 2000;
const MESSAGE_CHARS = 300;

const cut = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);
const fileName = (location: string) => location.replace(/:\d+(:\d+)?$/, "").split(/[\\/]/).pop() ?? "";
const lineOf = (location: string) => {
  const m = /:(\d+)(?::\d+)?$/.exec(location);
  return m ? Number(m[1]) : undefined;
};
const SEVERITY_RANK: Record<string, number> = { error: 0, warning: 1, info: 2, hidden: 3, other: 4 };

/** The diagnostics per building, errors first, sizes bounded. */
export function liveBuildings(input: LiveInfoInput): { byBuilding: Record<string, LiveBuilding>; unplaced: number } {
  const all = new Map<string, LiveBuilding>();
  let unplaced = 0;
  const items = [...input.onModel.items].sort((a, b) => (SEVERITY_RANK[a.severity] ?? 4) - (SEVERITY_RANK[b.severity] ?? 4));
  for (const d of items) {
    const id = d.typeId ? input.buildingOf(d.typeId) : null;
    if (id === null) {
      unplaced++;
      continue;
    }
    let b = all.get(id);
    if (!b) {
      if (all.size >= LIVE_BUILDINGS_MAX) {
        unplaced++;
        continue;
      }
      all.set(id, (b = { errors: 0, warnings: 0, infos: 0, items: [] }));
    }
    if (d.severity === "error") b.errors++;
    else if (d.severity === "warning") b.warnings++;
    else if (d.severity === "info") b.infos++;
    if (b.items.length < LIVE_ITEMS_PER_BUILDING) {
      const item: LiveItem = { code: cut(d.code, 40), severity: d.severity, message: cut(d.message, MESSAGE_CHARS) };
      if (d.location) {
        item.file = cut(fileName(d.location), 200);
        item.path = cut(d.location.replace(/:\d+(:\d+)?$/, "").replace(/\\/g, "/"), 500);
        const line = lineOf(d.location);
        if (line !== undefined) item.line = line;
      }
      const member = d.memberId ? input.memberName(d.memberId) : null;
      if (member) item.member = member;
      if (d.memberId) item.memberId = d.memberId;
      b.items.push(item);
    }
  }
  return { byBuilding: Object.fromEntries(all), unplaced };
}

// --- changed places by risk -----------------------------------------------------------------------------------------

/** One changed member (or a type changed outside its members) with what the provider says about it. */
export interface ReviewRow {
  /** The building. */
  typeId: string;
  memberId?: string;
  /** "Type.Member" or "Type". */
  label: string;
  file?: string;
  line?: number;
  /** Changed lines (0: lines removed inside it). */
  lines: number;
  /** The provider's risk word ("low", "medium", "high"); absent: it did not answer for this one. */
  risk?: string;
  /** Direct users. */
  fanIn: number;
  /** Everything that depends on it, through others. */
  transitive: number;
  tests: number;
  testsTruncated?: true;
  /** Asked by its qualified name beside namesakes: `tests` are those that refer to this declaration (AICB .227). */
  testsOfDeclaration?: true;
  /** The name stands for several symbols (`candidates`): the numbers may mean another one. */
  ambiguous?: true;
  /** The numbers are summed over overloads or namesakes: an upper bound. */
  countsUnion?: true;
  candidates?: string[];
  /** No answer for it (not askable by name, or the provider answered nothing). */
  notAnswered?: true;
}

export interface ReviewBase {
  /** `branch`: since the branch left `ref`; `uncommitted`: since the last commit. */
  kind: "branch" | "uncommitted";
  ref?: string;
  /** The commit compared with (short). */
  commit: string;
}

export interface LiveReviewInfo {
  state: "ready" | "failed";
  at: number;
  base?: ReviewBase;
  /** Ordered: highest risk first. */
  rows: ReviewRow[];
  /** What the diff touched. */
  changed: { members: number; types: number; testMembers: number; files: number; unplacedFiles: number; outsideLines: number };
  /** Rows left out above the limit. */
  cut: number;
  /** Files saved after the analysis: their lines may belong to other members. */
  staleFiles?: number;
  /** The code or the analysis changed since. */
  outdated?: true;
  /** Cancelled part way: the rows hold what was answered until then. */
  partial?: true;
  /** With `failed`, or a note ("nothing changed"). */
  message?: string;
}

/** Changed members asked about at most, and names per call. */
export const REVIEW_ROWS_MAX = 200;
export const REVIEW_BATCH = 15;

export const RISK_ORDER = ["critical", "high", "medium", "low"] as const;
/** 0 the riskiest; a word not known (or none) after all known ones. */
export function riskRank(risk: string | undefined): number {
  const k = RISK_ORDER.indexOf((risk ?? "").toLowerCase() as (typeof RISK_ORDER)[number]);
  return k < 0 ? RISK_ORDER.length : k;
}

/** Highest risk first; then more users, fewer tests, more changed lines, name. Unanswered last. */
export function orderReview(rows: readonly ReviewRow[]): ReviewRow[] {
  return [...rows].sort(
    (a, b) =>
      Number(!!a.notAnswered) - Number(!!b.notAnswered) ||
      riskRank(a.risk) - riskRank(b.risk) ||
      b.fanIn - a.fanIn ||
      a.tests - b.tests ||
      b.lines - a.lines ||
      (a.label < b.label ? -1 : a.label > b.label ? 1 : 0),
  );
}

// --- the check of a proposal -------------------------------------------------------------------------------------

export interface LiveCompileError {
  id: string;
  message: string;
  file?: string;
  /** The line in the file as it is now (`exact` false: about). */
  line?: number;
  exact?: boolean;
  /** The building it stands in now. */
  typeId?: string;
  memberId?: string;
  label?: string;
}

export interface LiveFinding {
  rule: string;
  detail: string;
  severity: string;
  typeId?: string;
  label?: string;
  /** An "unused" finding on a name declared without rewriting its uses: follows from that, not from the proposal. */
  declarationOnly?: true;
}

export interface LiveEvaluation {
  /** With `failed`, when CodeCivitas itself could not build the change set: `message` as keys and values. */
  notes?: SentenceNote[];
  proposal: number;
  title: string;
  state: "ready" | "failed";
  at: number;
  ms?: number;
  /** pass, warn, block; `other` for a word not known (`resultText`). */
  result?: "pass" | "warn" | "block" | "other";
  resultText?: string;
  reason?: string;
  /** Whether the change set was compiled (AICB 0.5.530.225); false: only the findings were judged. */
  compiled?: boolean;
  compile?: { projects: number; errorsBefore: number; introducedCount: number; introduced: LiveCompileError[] };
  findings: LiveFinding[];
  /**
   * Steps whose uses CodeCivitas does not rewrite (renames, moves, splits): only the declaration changes, so compile
   * errors at the uses show what the work must change along, not a flaw of the plan.
   */
  declarationOnly: boolean;
  /** The code, the analysis or the proposal changed since. */
  outdated?: true;
  /** With `failed`: why; also the problems that kept the change set from being made. */
  message?: string;
}

/** The callers of a symbol, as last asked for (the card says it). */
export interface LiveUsages {
  typeId: string;
  memberId?: string;
  at: number;
  total: number;
  /** Buildings and members that use it, listed. */
  shown: number;
  ambiguous?: true;
}

export const LIVE_EVALUATIONS_MAX = 20;
export const LIVE_USAGES_MAX = 20;

/** The state of the runtime calls, the whole of it with every change. */
export interface LiveInfo {
  /** `agent`: way 1, CodeCivitas has no provider of its own; then `calls` is empty. */
  way: "provider" | "agent";
  calls: LiveCallKind[];
  /** The check of a proposal compiles it too. */
  compileCheck?: boolean;
  /** The provider loads the solution in the background (after a restart), so the first question need not wait. */
  warming?: { startedAt: number };
  /**
   * Whether a saved source file starts the diagnostics (the user's switch, per solution). Present when the provider can
   * compile; absent from older servers, which always do.
   */
  afterSave?: boolean;
  running: LiveRun[];
  diagnostics?: LiveDiagnosticsInfo;
  review?: LiveReviewInfo;
  evaluations: LiveEvaluation[];
  usages: LiveUsages[];
  /**
   * The analysis provider runs in AICB's shared mode: one AICB server process serves this
   * CodeCivitas and the user's other clients, the agent among them. Present only on way 2 and only when shared; absent
   * from older servers and when AICB works alone.
   */
  aicb?: LiveAicbInfo;
}

/** How the analysis provider runs, when it says so (`LiveInfo.aicb`). */
export interface LiveAicbInfo {
  shared: true;
  /** The process ID of AICB's shared server, when known. */
  pid?: number;
}

/** The answer to one request of a window. */
export type LiveAnswerInfo =
  | { kind: "explain"; id: string; name: string; markdown: string; clipped: boolean; ms: number; union?: "namesakes" | "overloads"; covers?: number }
  | { kind: "usages"; id: string; name: string; total: number; shown: number; truncated: boolean; ambiguous?: true; tour: boolean }
  | { kind: "done"; what: LiveCallKind; message?: string }
  /** `not-found` (callers): `name` is the name AICB was asked, `nearest` its nearest suggestion, for the window's words. */
  | { kind: "failed"; what: LiveCallKind; code: string; message: string; name?: string; nearest?: string };

/** The bytes of an explanation sent to a window at most (the provider cuts at 256 KB already). */
export const EXPLAIN_VIEW_BYTES = 128 * 1024;
