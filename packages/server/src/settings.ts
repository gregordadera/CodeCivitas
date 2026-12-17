/**
 * Settings of one solution that the user chose in the window, kept by the server under the CodeCivitas home
 * (`settings/<name>-<hash>.json`, the same key as the zoning and the bookmarks), so they outlast a restart. Nothing is
 * written into the solution. Among them the layer direction (`LayerStyle`), which the lenses
 * Architecture and Layers judge with, and the scenery the land between the cities is shown as (`Scenery`). Fields this
 * version does not know are kept as they are.
 */

import { createHash } from "node:crypto";
import { basename, join, resolve } from "node:path";
import { isLayerStyle, isScenery, type ExportParts, type LayerStyle, type Scenery } from "@codecivitas/core";
import { HomeFile } from "./home-file.js";
import type { ModelSize } from "./export-size.js";
import type { AnalysisConfirmed } from "./start-check.js";

export const SETTINGS_SCHEMA = "codecivitas.settings/0.1";

/** Where the settings of a solution are kept. */
export function settingsPathFor(home: string, solution: string): string {
  const full = resolve(solution);
  const hash = createHash("sha256").update(process.platform === "win32" ? full.toLowerCase() : full).digest("hex").slice(0, 10);
  const name = basename(full).replace(/\.(sln[xf]?|model\.json|json)$/i, "").replace(/[^A-Za-z0-9._-]/g, "_");
  return join(home, "settings", `${name}-${hash}.json`);
}

export class SolutionSettings {
  /** The file as read, with the fields of other versions; null when there is none or it is broken. */
  private raw: Record<string, unknown> | null = null;
  /** The file, which another CodeCivitas on the same home may write too (`home-file.ts`). */
  private readonly file: HomeFile;

  private constructor(
    readonly path: string,
    readonly solution: string,
  ) {
    this.file = new HomeFile(path);
  }

  /** The settings of a solution; an unreadable file counts as none and is replaced on the next change. */
  static open(home: string, solution: string): SolutionSettings {
    const s = new SolutionSettings(settingsPathFor(home, solution), solution);
    s.load();
    return s;
  }

  private load(): void {
    const text = this.file.read();
    // There but not readable now: what this process holds stays (`HomeFile.read`).
    if (text === undefined) return;
    this.raw = null;
    if (text === null) return;
    try {
      const value = JSON.parse(text) as unknown;
      if (value && typeof value === "object" && !Array.isArray(value) && (value as { schema?: unknown }).schema === SETTINGS_SCHEMA) this.raw = value as Record<string, unknown>;
    } catch {
      // A broken file counts as no settings; the next change writes a fresh one.
    }
  }

  private fresh(): void {
    if (this.file.changed()) this.load();
  }

  /** The layer direction; `auto` when none was set (or the file names one this version does not know). */
  get layerStyle(): LayerStyle {
    this.fresh();
    const v = this.raw?.layerStyle;
    return isLayerStyle(v) ? v : "auto";
  }

  /**
   * The scenery the user chose for the solution; null while nobody chose one (or the file names one this version does
   * not know). It lies here and not in the city plan: the layout writes the plan anew with every run and never reads
   * this, so a change of the scenery cannot move a lot, and surveying the city anew keeps its scenery.
   */
  get scenery(): Scenery | null {
    this.fresh();
    const v = this.raw?.scenery;
    return isScenery(v) ? v : null;
  }

  /**
   * Whether the city folds its pure data types into the building of their file (`konzept/19`, B0e); true while
   * nobody chose. Only a land of modules has such types; the layout reads it as `LayoutOptions.fold`.
   */
  get foldDataTypes(): boolean {
    this.fresh();
    return this.raw?.foldDataTypes !== false;
  }

  /**
   * The parts of the analysis written only on request: the tests per building and the compiler
   * diagnostics; and the relations between members also for a model too large with them; the
   * findings of the insight producers. All off when none was set.
   */
  get exportParts(): Required<ExportParts> {
    this.fresh();
    const v = this.raw?.exportParts as { testedBy?: unknown; diagnostics?: unknown; memberEdges?: unknown; insights?: unknown } | undefined;
    return { testedBy: v?.testedBy === true, diagnostics: v?.diagnostics === true, memberEdges: v?.memberEdges === true, insights: v?.insights === true };
  }

  /**
   * The size of the last model file of the solution that had the relations between members, and what they took of it
   * (`ModelSize`): from it the server foresees the size of the next one. Null when none was kept.
   */
  get modelSize(): ModelSize | null {
    this.fresh();
    const v = this.raw?.modelSize as Partial<ModelSize> | undefined;
    const count = (n: unknown): n is number => typeof n === "number" && Number.isFinite(n) && n >= 0;
    if (!v || !count(v.bytes) || !(v.memberEdgesBytes === null || count(v.memberEdgesBytes)) || typeof v.at !== "string") return null;
    return { bytes: v.bytes, memberEdgesBytes: v.memberEdgesBytes, ...(count(v.compactBytes) ? { compactBytes: v.compactBytes } : {}), ...(v.compactFile === true ? { compactFile: true as const } : {}), at: v.at.slice(0, 40) };
  }

  /** Keeps that size (null: forgets it). Returns false when it was that already. Throws when it cannot be written. */
  setModelSize(size: ModelSize | null): boolean {
    return this.file.locked(() => {
      this.fresh();
      if (JSON.stringify(this.modelSize) === JSON.stringify(size)) return false;
      const next: Record<string, unknown> = { ...(this.raw ?? {}), schema: SETTINGS_SCHEMA, solution: this.solution };
      if (size) next.modelSize = size;
      else delete next.modelSize;
      this.file.write(JSON.stringify(next, null, 2) + "\n");
      this.raw = next;
      return true;
    });
  }

  /** Sets those parts (a field left out stays) and writes the file. Returns false when nothing changed. Throws when it cannot be written. */
  setExportParts(parts: Partial<ExportParts>): boolean {
    return this.file.locked(() => {
      this.fresh();
      const now = this.exportParts;
      const next = { testedBy: parts.testedBy ?? now.testedBy, diagnostics: parts.diagnostics ?? now.diagnostics, memberEdges: parts.memberEdges ?? now.memberEdges, insights: parts.insights ?? now.insights };
      if (next.testedBy === now.testedBy && next.diagnostics === now.diagnostics && next.memberEdges === now.memberEdges && next.insights === now.insights) return false;
      const raw: Record<string, unknown> = { ...(this.raw ?? {}), schema: SETTINGS_SCHEMA, solution: this.solution, exportParts: next };
      this.file.write(JSON.stringify(raw, null, 2) + "\n");
      this.raw = raw;
      return true;
    });
  }

  /** The coverage file the user or the agent named for the solution; null: look under the solution. */
  get coverageFile(): string | null {
    this.fresh();
    const v = this.raw?.coverageFile;
    return typeof v === "string" && v.length > 0 ? v : null;
  }

  /** Sets the coverage file (null: none named) and writes the file. Returns false when it was that already. */
  setCoverageFile(path: string | null): boolean {
    return this.file.locked(() => {
      this.fresh();
      if (this.coverageFile === path) return false;
      const next: Record<string, unknown> = { ...(this.raw ?? {}), schema: SETTINGS_SCHEMA, solution: this.solution };
      if (path === null) delete next.coverageFile;
      else next.coverageFile = path;
      this.file.write(JSON.stringify(next, null, 2) + "\n");
      this.raw = next;
      return true;
    });
  }

  /** Whether a saved source file starts the live diagnostics; on unless the user turned it off. */
  get diagnosticsAfterSave(): boolean {
    this.fresh();
    return this.raw?.diagnosticsAfterSave !== false;
  }

  /** Keeps that choice (on is the default and not written). Returns false when it was that already. Throws when it cannot be written. */
  setDiagnosticsAfterSave(on: boolean): boolean {
    return this.file.locked(() => {
      this.fresh();
      if (this.diagnosticsAfterSave === on) return false;
      const next: Record<string, unknown> = { ...(this.raw ?? {}), schema: SETTINGS_SCHEMA, solution: this.solution };
      if (on) delete next.diagnosticsAfterSave;
      else next.diagnosticsAfterSave = false;
      this.file.write(JSON.stringify(next, null, 2) + "\n");
      this.raw = next;
      return true;
    });
  }

  /**
   * The model file an active AICB session last vouched for (`start-check.ts`): how, when, and the
   * time of the file. The start check counts it while that very file is shown. Null when none was kept.
   */
  get analysisConfirmed(): AnalysisConfirmed | null {
    this.fresh();
    const v = this.raw?.analysisConfirmed as Partial<AnalysisConfirmed> | undefined;
    if (!v || (v.by !== "export" && v.by !== "agent") || typeof v.at !== "string" || typeof v.modelTime !== "number" || !Number.isFinite(v.modelTime)) return null;
    return { by: v.by, at: v.at.slice(0, 40), modelTime: v.modelTime };
  }

  /** Keeps that confirmation. Returns false when it was that already. Throws when it cannot be written. */
  setAnalysisConfirmed(confirmed: AnalysisConfirmed): boolean {
    return this.file.locked(() => {
      this.fresh();
      const now = this.analysisConfirmed;
      if (now && now.by === confirmed.by && now.modelTime === confirmed.modelTime) return false;
      const next: Record<string, unknown> = { ...(this.raw ?? {}), schema: SETTINGS_SCHEMA, solution: this.solution, analysisConfirmed: { by: confirmed.by, at: confirmed.at, modelTime: confirmed.modelTime } };
      this.file.write(JSON.stringify(next, null, 2) + "\n");
      this.raw = next;
      return true;
    });
  }

  /** Sets whether the city folds its data types and writes the file. Returns false when it was that already. */
  setFoldDataTypes(fold: boolean): boolean {
    return this.file.locked(() => {
      this.fresh();
      if (this.foldDataTypes === fold) return false;
      const next: Record<string, unknown> = { ...(this.raw ?? {}), schema: SETTINGS_SCHEMA, solution: this.solution, foldDataTypes: fold };
      this.file.write(JSON.stringify(next, null, 2) + "\n");
      this.raw = next;
      return true;
    });
  }

  /** Sets the scenery and writes the file. Returns false when it was that already. Throws when it cannot be written. */
  setScenery(scenery: Scenery): boolean {
    return this.file.locked(() => {
      this.fresh();
      if (this.scenery === scenery) return false;
      const next: Record<string, unknown> = { ...(this.raw ?? {}), schema: SETTINGS_SCHEMA, solution: this.solution, scenery };
      this.file.write(JSON.stringify(next, null, 2) + "\n");
      this.raw = next;
      return true;
    });
  }

  /** Sets the layer direction and writes the file. Returns false when it was that already. Throws when it cannot be written. */
  setLayerStyle(style: LayerStyle): boolean {
    return this.file.locked(() => {
      this.fresh();
      if (this.layerStyle === style) return false;
      const next: Record<string, unknown> = { ...(this.raw ?? {}), schema: SETTINGS_SCHEMA, solution: this.solution, layerStyle: style };
      this.file.write(JSON.stringify(next, null, 2) + "\n");
      this.raw = next;
      return true;
    });
  }
}
