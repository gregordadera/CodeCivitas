/**
 * What the status, `open` and `look` say about the analysis shown: what the city holds, whether
 * the analysis is older than the code (`freshness.ts`), what the analyser noted. The status line of the window only
 * says what the city holds; the analyser's notes are a detail beside it, and `look` names them once per analysis.
 */

import {
  EXPORT_INCLUDE,
  EXPORT_TOOL,
  exportIncludeFor,
  plainLine,
  STATUS_WARNING_CHARS,
  STATUS_WARNINGS_MAX,
  type AnalysisFreshness,
  type ExportParts,
  type Model,
} from "@codecivitas/core";
import { shortTime } from "./changes.js";

/**
 * Way 1: how the agent switches the export tools on in its own AICB, in AICB's words (since 0.5.530.199; the same
 * sentence as `UNLOCK_SENTENCE` of provider-aicb, which this package does not load for way 1).
 */
export const UNLOCK_HINT =
  "If your AICB does not list export_model: export_model and close_session are in the opt-in bundle 'model-export': restart aicb mcp with AICB_MCP_TOOLS=lean,model-export in its environment, or under an MCP profile that enables that bundle (aicb mcp --mcp-profile <profile-id>).";

/** A sentence of CodeCivitas before a note of AICB that ends with a code it names (`... Code: workload-missing.`). */
const CODE_SENTENCE: Record<string, string> = {
  "workload-missing": "A .NET workload the solution needs is not installed, so some of its projects are missing from the city:",
  "sdk-not-installed": "AICB found no .NET SDK to load the solution with:",
};

/** The note with the sentence of CodeCivitas for the code it ends with, if it names one this server knows. */
export function explainCode(note: string): string {
  const code = /\bCode:\s*([a-z][a-z0-9-]*)\.?\s*$/i.exec(note.trim())?.[1]?.toLowerCase();
  const sentence = code ? CODE_SENTENCE[code] : undefined;
  return sentence && !note.startsWith(sentence) ? `${sentence} ${note}` : note;
}

const fmt = (n: number) => n.toLocaleString("en-US");
const plural = (n: number, one: string, many = `${one}s`) => `${fmt(n)} ${n === 1 ? one : many}`;

/** The status message of `ready`: "Ready: 24 types in 5 projects." */
export function readyMessage(counts: { projects: number; types: number }): string {
  return `Ready: ${plural(counts.types, "type")} in ${plural(counts.projects, "project")}.`;
}

/** The analyser's notes for the status (`ModelStatus.warnings`): the first few, each one plain line. */
export function statusWarnings(warnings: readonly string[]): string[] {
  return warnings.slice(0, STATUS_WARNINGS_MAX).map((w) => plainLine(explainCode(w), STATUS_WARNING_CHARS)).filter((w) => w !== "");
}

/** Notes named in `look`, and how long each may be there. */
const LOOK_NOTES = 3;
const LOOK_NOTE_CHARS = 160;

/** The analyser's notes in one line of `look`: "Notes of the analyser (3): …; and 1 more." Empty without any. */
export function analysisNotesLines(warnings: readonly string[]): string[] {
  const all = warnings.map((w) => plainLine(explainCode(w), LOOK_NOTE_CHARS)).filter((w) => w !== "");
  if (all.length === 0) return [];
  const shown = all.slice(0, LOOK_NOTES).map((w) => w.replace(/\.$/, ""));
  return [`Notes of the analyser on this analysis (${all.length}): ${shown.join("; ")}${all.length > shown.length ? `; and ${all.length - shown.length} more` : ""}.`];
}

/** Where the agent asks for a new analysis on way 1. */
export interface ExportCall {
  solution: string | null;
  outputPath: string | null;
  /**
   * The parts to ask for: `exportIncludeFor` of the parts the user turned on in the window.
   * Absent: `EXPORT_INCLUDE`.
   */
  include?: readonly string[];
  /**
   * The revision of the model file at `outputPath`, given only when the call asks for the parts that file carries: AICB
   * then writes nothing when it would write the same revision.
   */
  unlessRevision?: string;
  /** Parts the user turned on in the window that the analysis shown lacks, in words ("tests per building"). */
  missingParts?: readonly string[];
}

/** "Core/Models/RgbColor.cs, Core/Services/Mixer.cs" (cleaned, they come from the disk). */
function examples(f: AnalysisFreshness): string {
  return f.examples.map((p) => plainLine(p, 120)).join(", ");
}

function secondsText(ms: number): string {
  const s = Math.max(0, Math.round(ms / 1000));
  if (s < 90) return `${s} s`;
  return `${Math.round(s / 60)} min`;
}

/**
 * The call of `export_model` the agent makes on way 1, valid against the schema AICB publishes:
 * `sessionId` (required) takes the solution path; `solution` is a name AICB also accepts, but a host that checks the
 * arguments against the schema refuses it. `include`: with the parts the user turned on in the window;
 * `unlessRevision`: AICB writes nothing when it would write that revision with the same parts (AICB
 * 0.5.530.195), so the same call made twice does not write a large model again.
 */
export function exportCall(solution: string, outputPath: string, options: { include?: readonly string[]; unlessRevision?: string } = {}): string {
  const args: Record<string, unknown> = { sessionId: solution, outputPath, include: options.include ?? EXPORT_INCLUDE };
  if (options.unlessRevision) args.unlessRevision = options.unlessRevision;
  return `${EXPORT_TOOL} ${JSON.stringify(args)}`;
}

/** The call that analyses again on way 1, as `open` and `look` name it. */
export function exportCallText(call: ExportCall): string | null {
  if (!call.solution || !call.outputPath) return null;
  return exportCall(call.solution, call.outputPath, { ...(call.include ? { include: call.include } : {}), ...(call.unlessRevision ? { unlessRevision: call.unlessRevision } : {}) });
}

/**
 * Way 1: the parts of the export the agent makes, from the parts the user turned on in the
 * window (`ExportParts`), the ones of them the analysis shown lacks, and `unlessRevision` when the call asks for nothing
 * the shown model file lacks (`shownAtOutput`: the model shown is the file the call writes). `include`: the parts to ask
 * for when they are not `exportIncludeFor(parts)` (without what the size leaves out).
 */
export function agentExport(model: Model | null, parts: ExportParts, shownAtOutput: boolean, include: readonly string[] = exportIncludeFor(parts)): Pick<ExportCall, "include" | "missingParts" | "unlessRevision"> {
  const missing: string[] = [];
  if (parts.testedBy && model && model.analyses?.testedBy === undefined) missing.push("tests per building");
  if (parts.diagnostics && model && model.analyses?.diagnostics === undefined) missing.push("compiler diagnostics");
  const out: Pick<ExportCall, "include" | "missingParts" | "unlessRevision"> = { include };
  if (missing.length > 0) out.missingParts = missing;
  const revision = model?.source.revision;
  if (missing.length === 0 && shownAtOutput && typeof revision === "string" && revision !== "") out.unlessRevision = revision;
  return out;
}

/** "tests per building and compiler diagnostics". */
function partsText(parts: readonly string[]): string {
  return parts.length <= 1 ? (parts[0] ?? "") : `${parts.slice(0, -1).join(", ")} and ${parts[parts.length - 1]}`;
}

/**
 * The lines of `look` (and `open`) on the analysis shown: a new analysis that runs, one that failed, or that the code
 * is newer than the analysis, with what comes next (way 2: by itself; way 1: the call to make). On way 1 also the parts
 * the user turned on in the window that the analysis shown lacks (`missingParts`), with the call that brings them.
 * Nothing when it is current.
 */
export function freshnessLook(f: AnalysisFreshness | null, call: ExportCall, now: number = Date.now()): string[] {
  const missing = call.missingParts ?? [];
  const text = exportCallText(call);
  const them = missing.length === 1 ? "it" : "them";
  const asked = missing.length > 0 && text ? `The user turned on ${partsText(missing)} in the window; the analysis shown lacks ${them}.` : "";
  const bring = asked ? `${asked} To bring ${them}, call ${text}.` : "";
  if (!f) return bring ? [bring] : [];
  const when = shortTime(f.analyzedAt);
  const changed = f.changedFiles;
  const since = changed > 0 ? `${plural(changed, "source file")} changed since it was made (${when}), e.g. ${examples(f)}` : "";
  if (f.running) {
    const ago = f.runningSince !== undefined ? ` (started ${secondsText(now - f.runningSince)} ago)` : "";
    const misses = changed > 0 ? `, which misses ${plural(changed, "changed source file")} (e.g. ${examples(f)})` : "";
    return [`A new analysis is running${ago}. Until it is done the city, look and show stand on the analysis of ${when}${misses}.`];
  }
  const out: string[] = [];
  if (f.failed) out.push(`The last new analysis failed: ${plainLine(f.failed, 300).replace(/\.$/, "")}. The city shows the analysis of ${when}.`);
  if (changed === 0) {
    if (bring) out.push(bring);
    return out;
  }
  const head = `The analysis is older than the code: ${since}. The city, look and show do not have these changes yet.`;
  if (f.auto) {
    const next =
      f.dueAt !== undefined
        ? ` The next analysis starts by itself in ${secondsText(f.dueAt - now)} (soon after a commit, else once nothing was saved for a while); the user can also start it in the window.`
        : " A new analysis starts by itself with the next change or commit, or when the user starts it in the window.";
    out.push(head + next);
    return out;
  }
  out.push(
    head +
      (text
        ? ` To analyse again: if your provider keeps its analysis in a session, refresh it first (AICB: refresh_session ${JSON.stringify({ sessionId: call.solution })}), then call ${text}.${asked ? ` ${asked} The call brings ${them} too.` : ""}`
        : ` To analyse again, call ${EXPORT_TOOL} with your provider for the model file this city was opened from.`),
  );
  return out;
}
