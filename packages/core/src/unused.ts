/**
 * The lens "Unused", stage 1: an approximation from the city package alone. It states a fact, never a
 * verdict: a type is shown when no other type of the solution refers to it ("no incoming relations"). It does not
 * say "likely" or "dead"; that needs the analysis of the provider (`usage`, stage 2).
 *
 * - Counted are buildings with a fan-in of 0 (`CityPackage.fanIn`: distinct types that depend on one).
 * - Not counted: entry points and request handlers (forms station and town hall), what wires the services at start
 *   (form power plant: bootstrappers, modules found by scanning), tests (types in test projects, form school),
 *   generated code. Nothing refers to them by design; the lens leaves them with the rest.
 * - A public type keeps a doubt of its own: code outside the solution may use it. It is shown, but apart.
 * - A project that could not be analysed leaves its uses out; the approximation says so instead of guessing.
 *
 * What it cannot see: islands (types that only use each other), reflection, dependency injection by scanning,
 * names in configuration. The legend says so.
 */

import { Flag, NodeKind, type CityPackage } from "./city.js";
import { METRIC_MAX } from "./lens-complexity.js";
import { BuildingForm, doorsOf } from "./townscape.js";

/** State per node in `UnusedApproximation.state`. */
export const UnusedState = {
  /** Not a building, or something refers to it. */
  None: 0,
  /** No incoming relations, not public. */
  NoIncoming: 1,
  /** No incoming relations, but public: code outside the solution may use it. */
  NoIncomingPublic: 2,
  /** No incoming relations by design: entry point, request handler, test, generated code. */
  NotCounted: 3,
} as const;
export type UnusedState = (typeof UnusedState)[keyof typeof UnusedState];

export interface UnusedApproximation {
  /** `UnusedState` per node. */
  state: Uint8Array;
  /** Buildings with `NoIncoming`. */
  noIncoming: number;
  /** Buildings with `NoIncomingPublic`. */
  noIncomingPublic: number;
  /** Buildings with `NotCounted`. */
  notCounted: number;
  /** Lines of code of the candidates (both states) as `linesOf` gives them. */
  lines: number;
  /** At least one candidate's lines are only known as a floor (`linesAreFloor`): `lines` is a lower bound. */
  linesAtLeast: boolean;
  /** Projects that could not be analysed: their uses of other types are missing. */
  notAnalysed: number;
}

/** True when the package carries what the approximation needs: buildings with their fan-in. */
export function canApproximateUnused(city: CityPackage | null): city is CityPackage & { fanIn: Uint16Array } {
  return !!city && city.stage === "full" && !!city.fanIn && city.fanIn.length === city.nodeCount;
}

/**
 * Lines of code of a building: the exact count where the package carries it, else what its height stands for (a capped
 * building then gives its cap only). Null when the package carries neither.
 */
export function linesOf(city: CityPackage, node: number): number | null {
  const exact = city.lines?.[node];
  if (exact && exact <= METRIC_MAX) return exact;
  const perLine = city.metresPerLine;
  if (!perLine || perLine <= 0) return null;
  return Math.max(1, Math.round(city.height[node]! / perLine));
}

/** True when `linesOf` gives less than the building has: capped and no exact count, or at the top of the count. */
export function linesAreFloor(city: CityPackage, node: number): boolean {
  const exact = city.lines?.[node];
  if (exact && exact <= METRIC_MAX) return exact === METRIC_MAX;
  return (city.flags[node]! & Flag.Spire) !== 0;
}

/** Null when the package cannot say (building land, or a package of an older layout without fan-in). */
export function approximateUnused(city: CityPackage | null): UnusedApproximation | null {
  if (!canApproximateUnused(city)) return null;
  const n = city.nodeCount;
  const state = new Uint8Array(n);
  const out: UnusedApproximation = { state, noIncoming: 0, noIncomingPublic: 0, notCounted: 0, lines: 0, linesAtLeast: false, notAnalysed: 0 };
  for (let i = 0; i < n; i++) {
    const kind = city.kind[i]!;
    const flags = city.flags[i]!;
    if (kind === NodeKind.City && flags & Flag.NotAnalyzed) out.notAnalysed++;
    if (kind !== NodeKind.Building || city.fanIn[i]! > 0) continue;
    const form = city.form?.[i];
    if (flags & (Flag.Generated | Flag.Test) || form === BuildingForm.Station || form === BuildingForm.Hall || form === BuildingForm.Power || form === BuildingForm.School) {
      state[i] = UnusedState.NotCounted;
      out.notCounted++;
      continue;
    }
    const isPublic = city.traits ? doorsOf(city.traits[i]!) > 0 : false;
    state[i] = isPublic ? UnusedState.NoIncomingPublic : UnusedState.NoIncoming;
    if (isPublic) out.noIncomingPublic++;
    else out.noIncoming++;
    out.lines += linesOf(city, i) ?? 0;
    if (linesAreFloor(city, i)) out.linesAtLeast = true;
  }
  return out;
}

/** One line for the agent (`look`) and the legend: "37 types without incoming relations (12 public), about 1,840 lines". */
export function unusedSummary(a: UnusedApproximation): string {
  const total = a.noIncoming + a.noIncomingPublic;
  const types = `${total.toLocaleString("en-US")} ${total === 1 ? "type" : "types"} without incoming relations`;
  const parts = [a.noIncomingPublic > 0 ? `${types} (${a.noIncomingPublic.toLocaleString("en-US")} public)` : types];
  if (a.lines > 0) parts.push(`${a.linesAtLeast ? "at least" : "about"} ${a.lines.toLocaleString("en-US")} ${a.lines === 1 ? "line" : "lines"}`);
  return parts.join(", ");
}
