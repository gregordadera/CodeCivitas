/**
 * The city plan follows the pairs the acceptance took from the plan of a proposal. When the
 * comparison of two analyses cannot match a renamed type by itself (its members changed too much), the acceptance takes
 * the pair from the proposal (`Acceptance.hints`, `by: "plan"`) and compares again with it. The city was laid out before
 * that, with the old type gone (its lot a brownfield) and the new one on a lot of its own. Here the new type takes the
 * lot of the old one back, so the building stays where it stood, as for a rename the comparison found.
 *
 * Only the city plan follows: zoning, bookmarks and the to-do list follow sure matches only, and a pair by the
 * plan is not one the analysis found. A type that went to another district keeps its new lot there (as for a move);
 * nothing is moved onto ground another building took meanwhile, and no other building gives way. Pure logic.
 */

import { moveLot, type CityPlan, type CityChanges, type LotBox, type TypeHint } from "@codecivitas/core";

export interface HintFollow {
  /** The plan with the lots taken back; the plan passed in when nothing moved. */
  plan: CityPlan;
  /** New type IDs that took the lot of their old type back. */
  moved: string[];
}

/** The lot of a type of the previous city that the comparison saw go, by its old ID. */
export function goneLots(city: CityChanges): (oldId: string) => LotBox | undefined {
  const lots = new Map(city.gone.flatMap((g) => (g.lot ? [[g.id, g.lot] as const] : [])));
  return (id) => lots.get(id);
}

/**
 * Gives each new type of a hint the lot its old type had in the previous city (`lotOf`), when that lot lies in the
 * district the new type stands in now, is free and fits its footprint (`moveLot`). Otherwise the type keeps its lot.
 * A building of the same footprint on that lot trades lots with it only when it is new itself (`added`: types the
 * analysis added, which the layout placed a moment ago); a building that stood there before stays.
 */
export function followAcceptanceHints(plan: CityPlan, hints: readonly TypeHint[], lotOf: (oldId: string) => LotBox | undefined, added: ReadonlySet<string> = new Set()): HintFollow {
  let next = plan;
  const moved: string[] = [];
  const seen = new Set<string>();
  for (const h of hints) {
    if (seen.has(h.after)) continue;
    seen.add(h.after);
    const lot = lotOf(h.before);
    if (!lot) continue;
    const r = moveLot(next, h.after, lot[0], lot[1]);
    // Refused (another district, taken, outside) or already there; a swap only with a building that is new as well.
    if (typeof r === "string" || (r.swapped !== null && !added.has(r.swapped))) continue;
    next = r.plan;
    moved.push(h.after);
  }
  return { plan: next, moved };
}
