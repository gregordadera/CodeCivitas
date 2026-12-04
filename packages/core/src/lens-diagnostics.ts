/**
 * The data of the lens Diagnostics (AICB 0.5.530.212): compiler errors, warnings
 * and infos per building, from an in-memory compilation the provider ran before writing the model.
 *
 * The verdict comes first: `complete` (every project compiled), `partial` or `inconclusive` (some or most projects
 * did not resolve their core references; their diagnostics are neither listed nor counted, `incompleteProjects`),
 * `notRun` (nothing was compiled, `reason`). `notRun` is never "0 errors": the counts are then not known (null), and a
 * view shows the lens as not available rather than a clean city. Per type the provider counts the diagnostics on the
 * lines of its declarations, on the innermost type; the listed items (at most 20 per file, errors first) are placed on
 * the innermost type whose lines hold them, for the card.
 */

import { readDiagnosticCounts, readDiagnostics, type DiagnosticsReading } from "./model-facts.js";
import type { DiagnosticCounts, DiagnosticItem, DiagnosticsVerdict, Model } from "./model.js";

export interface DiagnosticsLens {
  verdict: DiagnosticsVerdict;
  reason?: string;
  /** Over the solution; null with `notRun`. */
  counts: DiagnosticCounts | null;
  incompleteProjects: string[];
  /** Per type ID with at least one diagnostic. */
  byType: Record<string, DiagnosticCounts>;
  /** The listed items per type ID (innermost type whose lines hold the item), with their file. */
  itemsByType: Record<string, (DiagnosticItem & { path: string; memberId?: string })[]>;
  /** Set where the diagnostics after a save lie over the analysis: what to say about them. */
  live?: LiveDiagnosticsMark;
  /** Listed items on no type's lines (usings, a namespace, top-level statements), with their file. */
  outside: (DiagnosticItem & { path: string })[];
  /** Diagnostics without a source location (a reference that does not bind): on no building at all. */
  unlocated: DiagnosticsReading["unlocated"];
  /**
   * AICB 0.5.530.213: projects whose restore output is out of date, and how many of `counts` stand in them. Their items
   * (`staleRestore: true`) are likely gone after `dotnet restore`: a view keeps them apart from real errors.
   */
  staleRestore: DiagnosticsReading["staleRestore"];
  inStaleRestore: DiagnosticsReading["inStaleRestore"];
  /** Per type ID: how many of its listed items stand in out-of-date restore output (only types with such items). */
  staleByType: Record<string, number>;
}

/** The diagnostics after a save as a window lays them over the analysis. */
export interface LiveDiagnosticsMark {
  /** When the call started (ms). */
  at: number;
  /** False: counts are lower bounds and a building without an entry is not known to be clean. */
  complete: boolean;
  /** The code was saved again since. */
  outdated?: true;
  /** A run is under way. */
  running?: true;
  /** The provider's word ("stale", "inconclusive"). */
  verdict?: string;
  /** Listed diagnostics on no building. */
  unplaced: number;
  /** Projects whose restore output is out of date (AICB 0.5.530.224). */
  restore?: string[];
  /** Buildings that show their state of the analysis, because the live answer is incomplete and lists nothing there. */
  fromAnalysis?: number;
  /**
   * Design-time builds that reported a failure (`LiveBuildFailures`): in `failed` and `dependents` the answer is
   * unconfirmed, a building there without an entry is not known to be clean.
   */
  unconfirmed?: { failed: string[]; dependents: string[]; count?: number; message?: string };
}

/** The lens Diagnostics; null without `analyses.diagnostics` (the part was not asked for). */
export function diagnosticsLens(model: Pick<Model, "types" | "analyses">): DiagnosticsLens | null {
  const d = readDiagnostics(model);
  if (!d) return null;
  const out: DiagnosticsLens = { verdict: d.verdict, counts: d.counts, incompleteProjects: d.incompleteProjects, byType: {}, itemsByType: {}, outside: [], unlocated: d.unlocated, staleRestore: d.staleRestore, inStaleRestore: d.inStaleRestore, staleByType: {} };
  if (d.reason !== undefined) out.reason = d.reason;
  if (d.verdict === "notRun") return out;
  for (const t of model.types) {
    const c = readDiagnosticCounts(t.diagnostics);
    if (c && c.errors + c.warnings + c.infos > 0) out.byType[t.id] = c;
  }
  // The spans per file, to place an item on the innermost type (the shortest span that holds its line).
  const spans = new Map<string, { id: string; start: number; end: number }[]>();
  for (const t of model.types) {
    for (const f of t.files) {
      let list = spans.get(f.path);
      if (!list) spans.set(f.path, (list = []));
      list.push({ id: t.id, start: f.start, end: f.end });
    }
  }
  for (const file of d.files) {
    for (const item of file.items ?? []) {
      let best: { id: string; start: number; end: number } | null = null;
      for (const s of spans.get(file.path) ?? []) {
        if (item.line < s.start || item.line > s.end) continue;
        if (!best || s.end - s.start < best.end - best.start) best = s;
      }
      const placed = { ...item, path: file.path };
      if (best) {
        (out.itemsByType[best.id] ??= []).push(placed);
        if (item.staleRestore) out.staleByType[best.id] = (out.staleByType[best.id] ?? 0) + 1;
      }
      else out.outside.push(placed);
    }
  }
  return out;
}
