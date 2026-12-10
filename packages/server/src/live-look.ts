/**
 * What `look` says of the provider's runtime calls: one line for the diagnostics after a save,
 * one per checked proposal, one for the review of the changed places. A count of an incomplete answer is a lower bound
 * ("at least"), an answer of an older state says so, and names come from the model (texts of the provider are cut and
 * put on one line).
 */

import {
  liveDiagnosticsComplete,
  plainLine,
  REVIEW_TOUR_NAME,
  type LiveDiagnosticsInfo,
  type LiveEvaluation,
  type LiveInfo,
  type LiveReviewInfo,
  type ReviewRow,
} from "@codecivitas/core";
import { SHARED_VARIABLE } from "@codecivitas/provider-aicb";

const fmt = (n: number) => n.toLocaleString("en-US");
const plural = (n: number, one: string, many = `${one}s`) => `${fmt(n)} ${n === 1 ? one : many}`;
const line = (s: string, n = 160) => plainLine(s, n);
const clock = (at: number) => {
  const d = new Date(at);
  return `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}:${String(d.getSeconds()).padStart(2, "0")}`;
};

export function diagnosticsLine(d: LiveDiagnosticsInfo, label: (id: string) => string, afterSave = true): string {
  const after = d.after === "save" ? "after a save" : "on request";
  if (d.state === "failed") return `Live compile ${after} at ${clock(d.at)} failed: ${line(d.message ?? "no reason given")}.`;
  const c = d.counts!;
  // The window's rule: a count is exact only when every diagnostic is listed and the provider calls the answer reliable.
  const complete = liveDiagnosticsComplete(d);
  const least = complete ? "" : "at least ";
  const buildings = Object.entries(d.byBuilding)
    .filter(([, b]) => b.errors > 0)
    .slice(0, 5)
    .map(([id, b]) => {
      const first = b.items.find((i) => i.severity === "error");
      return `${label(id)} (${plural(b.errors, "error")}${first ? `: ${line(`${first.code}${first.line ? ` line ${first.line}` : ""}`, 40)}` : ""})`;
    });
  const parts = [`Live compile ${after} at ${clock(d.at)}${d.ms !== undefined ? ` (${(d.ms / 1000).toFixed(1)} s)` : ""}: ${least}${plural(c.errors, "error")}, ${plural(c.warnings, "warning")}`];
  if (buildings.length > 0) parts.push(`in ${buildings.join(", ")}`);
  if (!complete) parts.push(`the answer is ${d.complete ? "not reliable" : "incomplete"}${d.verdict ? ` (${line(d.verdict, 40)})` : ""}, so a building without an error here is not known to compile`);
  const f = d.buildFailures;
  if (f) {
    const names = (list: string[]) => `${line(list.slice(0, 3).join(", "), 120)}${list.length > 3 ? ` and ${fmt(list.length - 3)} more` : ""}`;
    const dependents = f.dependents.length > 0 ? ` and in what depends on it (${names(f.dependents)})` : "";
    const counted = f.unconfirmed !== undefined ? `: ${fmt(f.unconfirmed)} of the counted diagnostics stand there` : "";
    parts.push(`the design-time build of ${names(f.projects)} reported a failure, so diagnostics there${dependents} are unconfirmed, too many or too few, until a real build agrees${counted}`);
  }
  if (d.staleRestore) parts.push(`some errors come from an out-of-date restore (${line(d.staleRestore.projects.slice(0, 3).join(", "), 80)}): dotnet restore`);
  if (d.outdated) parts.push(afterSave ? "the code was saved since: a new compile follows" : "the code was saved since and nothing compiles it by itself (switched off in the window): these are not the current diagnostics");
  return `${parts.join("; ")}.`;
}

export function evaluationLine(e: LiveEvaluation, label: (id: string) => string): string {
  const head = `Provider check of proposal #${e.proposal} "${line(e.title, 60)}"`;
  if (e.state === "failed") return `${head} not possible: ${line(e.message ?? "no reason given", 200)}.`;
  const parts = [`${head}: ${e.result === "other" ? line(e.resultText ?? "unknown", 30) : e.result}`];
  if (e.compile) {
    const where = e.compile.introduced
      .slice(0, 3)
      .map((x) => `${line(x.id, 20)}${x.label ? ` in ${x.label}` : x.file ? ` in ${line(x.file, 60)}` : ""}${x.line ? `:${x.line}` : ""}`);
    // No project compiled: "no new compile error" would be a finding of nothing.
    if (e.compile.introducedCount === 0 && e.compile.projects === 0) parts.push("nothing was compiled (no project), so it says nothing about compile errors");
    else parts.push(e.compile.introducedCount === 0 ? `no new compile error in ${plural(e.compile.projects, "project")} compiled` : `${plural(e.compile.introducedCount, "new compile error")}${where.length > 0 ? ` (${where.join(", ")})` : ""}`);
    if (e.declarationOnly && e.compile.introducedCount > 0) parts.push("the check changes declarations only, so these show the uses the work must change along");
  } else parts.push(`only the findings were judged, nothing was compiled${e.declarationOnly ? " (declarations only)" : ""}`);
  const findings = e.findings.filter((f) => !f.declarationOnly);
  if (findings.length > 0) parts.push(`${plural(findings.length, "new finding")} (${findings.slice(0, 3).map((f) => `${line(f.rule, 50)}${f.typeId ? ` on ${label(f.typeId)}` : ""}`).join(", ")})`);
  if (e.outdated) parts.push("outdated: the code or proposal changed since");
  return `${parts.join("; ")}.`;
}

export function reviewLine(r: LiveReviewInfo): string {
  if (r.state === "failed") return `Review of the changed places failed: ${line(r.message ?? "no reason given", 200)}.`;
  const base = r.base ? (r.base.kind === "branch" ? `since ${r.base.ref ?? "the base"} (${r.base.commit})` : `since the last commit (${r.base.commit})`) : "";
  if (r.rows.length === 0) return `Review of the changed places ${base}: no changed member of the code outside tests.`;
  const top = r.rows.slice(0, 3).map((x, i) => `${i + 1}. ${line(x.label, 60)} ${x.notAnswered ? "(not answered)" : rowCounts(x)}`);
  const flags = [r.partial ? "cancelled part way" : "", r.outdated ? "outdated" : ""].filter((x) => x);
  return `Changed places by risk ${base}${flags.length > 0 ? ` (${flags.join(", ")})` : ""}: ${top.join("; ")}${r.rows.length + r.cut > 3 ? `; ${fmt(r.rows.length + r.cut - 3)} more` : ""}. Tour: ${REVIEW_TOUR_NAME}.`;
}

/**
 * Risk, users and tests of an answered row, as the window and the tour say them: the counts of a namesake union are an
 * upper bound, and a name of several symbols may count another one.
 */
function rowCounts(x: ReviewRow): string {
  const most = x.countsUnion ? "at most " : "";
  const tests = x.testsOfDeclaration ? `${plural(x.tests, "test")} naming this declaration` : `${most}${plural(x.tests, "test")}`;
  const counts = `${line(x.risk ?? "risk not stated", 20)}, ${most}${plural(x.fanIn, "user")}, ${tests}`;
  return x.ambiguous ? `${counts} (the name stands for several symbols: the numbers may mean another one)` : counts;
}

/**
 * The line of `look` on AICB's shared mode: only when the provider of way 2 said that it runs
 * shared (`LiveInfo.aicb`), so the agent knows that other sessions see the same analysis and that an AICB of its own
 * need not load the solution again. Nothing when AICB was asked to run shared but works alone, and nothing on way 1:
 * there the agent brings its own AICB, and CodeCivitas does not know how it runs.
 */
export function sharedAicbLines(info: LiveInfo | null): string[] {
  if (!info || info.way !== "provider" || info.aicb?.shared !== true) return [];
  return [
    `AICB is shared with the user's other sessions: one AICB server holds this analysis for CodeCivitas and for them. An AICB of yours started with ${SHARED_VARIABLE}=1 uses it too; one started without it loads the solution a second time.`,
  ];
}

/**
 * The lines of `look`. `changedFiles`: source files that differ from the last commit (the buildings under
 * construction), to name the review the agent may start.
 */
export function liveLookLines(info: LiveInfo | null, label: (id: string) => string, changedFiles = 0): string[] {
  if (!info || info.way !== "provider") return [];
  const out: string[] = [];
  if (info.diagnostics) out.push(diagnosticsLine(info.diagnostics, label, info.afterSave !== false));
  if (info.afterSave === false) out.push("Diagnostics after a save are switched off in the window: a save does not compile.");
  for (const e of info.evaluations.slice(-3)) out.push(evaluationLine(e, label));
  const running = info.running.find((r) => r.kind === "review");
  if (running) out.push(`A review of the changed places runs${running.total ? ` (${running.done ?? 0} of ${running.total} asked)` : ""}.`);
  else if (info.review) out.push(reviewLine(info.review));
  else if (changedFiles > 0 && info.calls.includes("review")) out.push(`Changed places by risk: codecivitas_tour {do:"start", name:"${REVIEW_TOUR_NAME}"} asks the provider and makes a tour.`);
  return out;
}
