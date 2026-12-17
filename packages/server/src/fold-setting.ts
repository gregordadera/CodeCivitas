/**
 * Whether the city of a model file folds its pure data types into the building of their file (`core/src/fold.ts`,
 * `konzept/19`, B0e). The user's choice is kept per solution with its settings (`SolutionSettings.foldDataTypes`,
 * folded while nobody chose), under the key of its zoning and bookmarks, so every window, a tour and the agent see the
 * same city. It only matters for a land of modules (TypeScript, JavaScript): a C# model has nothing to fold, its city
 * and its plan stay as they are.
 *
 * Every layout of a model file asks `foldsAt` for `LayoutOptions.fold`, and the plans are kept under `planKey`: the
 * folded city has a plan of its own (`plans.ts`), so switching back and forth moves nothing.
 */

import { isDataShape, isModuleType, type Model, type ServerMessage } from "@codecivitas/core";
import { planKey } from "./plans.js";
import { settingsPathFor, SolutionSettings } from "./settings.js";

/**
 * Whether a model has anything a folding layout could fold: modules and types of the kinds of data. One pass over the
 * types, no more than `foldHosts` finds; a model with both but nothing to fold gives the same city either way.
 */
export function canFold(model: Pick<Model, "types">): boolean {
  let modules = false;
  let data = false;
  for (const t of model.types) {
    if (!modules && isModuleType(t)) modules = true;
    else if (!data && isDataShape(t)) data = true;
    if (modules && data) return true;
  }
  return false;
}

export class FoldSwitch {
  /** Per model file: whether it can fold, and the key of its solution's settings. */
  private readonly lands = new Map<string, { can: boolean; solution: string }>();
  private settings: SolutionSettings | null = null;

  constructor(private readonly home: string) {}

  /** Notes a model read for a file, before its plan is asked for and it is laid out. */
  note(modelPath: string, model: Pick<Model, "types">, solution: string): void {
    this.lands.set(modelPath, { can: canFold(model), solution });
  }

  /** Whether the layout of the model file folds (`LayoutOptions.fold`). False for a file not noted yet. */
  foldsAt(modelPath: string): boolean {
    const land = this.lands.get(modelPath);
    if (!land?.can) return false;
    return this.settingsOf(land.solution).foldDataTypes;
  }

  /** Whether the model of the file has anything to fold, so the window offers the choice. */
  offers(modelPath: string): boolean {
    return this.lands.get(modelPath)?.can === true;
  }

  /** The key its plan is kept under (`plans.ts`): the folded city has its own. */
  planKey(modelPath: string): string {
    return planKey(modelPath, this.foldsAt(modelPath));
  }

  /** The user's choice for the solution of a model file; false when the file was not noted or nothing changed. */
  set(modelPath: string, fold: boolean): boolean {
    const land = this.lands.get(modelPath);
    if (!land) return false;
    return this.settingsOf(land.solution).setFoldDataTypes(fold);
  }

  private settingsOf(solution: string): SolutionSettings {
    if (this.settings?.path !== settingsPathFor(this.home, solution)) this.settings = SolutionSettings.open(this.home, solution);
    return this.settings;
  }
}

export interface FoldHost {
  /** The model file shown, or null. */
  shownPath(): string | null;
  readonly folds: FoldSwitch;
  /** Lays the city shown out again with the choice of now, and sends it. */
  relayout(): void;
  /** Sends the status again, which carries the choice. */
  publish(): void;
  log?(line: string): void;
}

/**
 * The window's `fold`: keeps the choice for the solution shown, lays its city out again (with the plan of the other
 * state) and sends the status. Refused with `invalid`, `no-model` (nothing shown), `nothing` (no data types to fold) or
 * `failed` (the settings could not be written).
 */
export function foldRequest(host: FoldHost, message: { requestId?: string; fold: unknown }, reply: (m: ServerMessage) => void): void {
  const requestId = message.requestId;
  const fail = (code: string, text: string) => reply({ type: "error", ...(requestId !== undefined ? { requestId } : {}), code, message: text });
  if (typeof message.fold !== "boolean") return fail("invalid", "fold is true or false.");
  const path = host.shownPath();
  if (!path) return fail("no-model", "No model is shown yet.");
  if (!host.folds.offers(path)) return fail("nothing", "This city has no data types to fold.");
  let changed: boolean;
  try {
    changed = host.folds.set(path, message.fold);
  } catch (e) {
    return fail("failed", `The choice could not be kept (${(e as NodeJS.ErrnoException).code ?? (e as Error).message}).`);
  }
  if (changed) {
    host.log?.(`data types of the solution: ${message.fold ? "folded into the building of their file" : "buildings of their own"}`);
    host.relayout();
  }
  // Also when it was that already: the window that asked waits for a status that names it.
  host.publish();
}
