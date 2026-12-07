/**
 * Where the zoning plan of a solution comes from, and the way between the two: the plan a repository brings
 * (`.codecivitas/zoning.json`, `zoning-file.ts`) and the user's own in the CodeCivitas home (`ZoningStore`,
 * `zoning.ts`, which adopts and brings back with the helpers here).
 *
 * - **Same or another plan.** Two plans are the same when they decide the same city: per target its kind and, for
 *   the user and for agents, the form, the place, the ring and "keep the rule" (`planKey`). Reasons, times, names
 *   and agent names do not count (they change no building), nor entries of types the comparison of two analyses saw go
 *   (`lost`: the export leaves them out, so a repository never has them).
 * - **Adopting** the repository's plan sets the own one aside in the home, beside the zoning file
 *   (`<name>-<hash>.set-aside.json`, one per solution; an adoption replaces the one set aside before, unless the own
 *   plan is empty or the same as the repository's: then the older one stays), and leaves a
 *   mark in the zoning file that the home follows the repository (`from: "repository"`). The city is then laid out with
 *   the repository's plan as on a fresh clone; the first change of the user or an agent makes it the user's own again.
 *   The mark keeps a copy of the repository's entries for an older CodeCivitas on the same home, which reads it as an
 *   own plan; this version reads the repository instead, and a store opened without a repository (the export) finds
 *   no plan of the user's there.
 * - **Back**: the set-aside plan becomes the user's own again. An own plan made since the adoption is set aside in its
 *   place, so neither is lost; without one, the set-aside file goes.
 *
 * Writing goes through a temporary file and a rename (`stageFile`), in an order that never leaves a plan only in
 * memory. Adopting puts the own plan into the set-aside file first and writes the zoning file after it: a failure in
 * between leaves the own plan in both. Bringing back writes the plan that comes back into the zoning file first and
 * renames the plan made since into the set-aside file after it; when that rename fails, the zoning file is put back as
 * it was, and when that fails too, the plan made since stays in its temporary file beside the set-aside file.
 *
 * Only types of `zoning.ts` are imported here, so the store can use this module without a cycle.
 */

import { randomBytes } from "node:crypto";
import { rmSync, writeFileSync } from "node:fs";
import { renameWithRetries } from "./home-file.js";
import type { ZoningEntry, ZoningLayer } from "./zoning.js";

/** The mark in the home's zoning file (`from`): the home has no plan of its own and follows the repository. */
export const FOLLOWS_REPOSITORY = "repository";

/** Where the own plan an adoption set aside is kept: beside the zoning file of the solution. */
export function setAsidePathOf(zoningPath: string): string {
  return `${zoningPath.replace(/\.json$/i, "")}.set-aside.json`;
}

/**
 * Writes `text` beside `path` under a name of its own and returns the step that renames it into place (`commit`) or
 * takes it away (`drop`). A failed `commit` leaves the temporary file where it is: the caller decides.
 */
export function stageFile(path: string, text: string): { commit(): void; drop(): void } {
  const temp = `${path}.${process.pid}.${randomBytes(4).toString("hex")}.tmp`;
  writeFileSync(temp, text);
  return {
    commit: () => renameWithRetries(temp, path),
    drop: () => rmSync(temp, { force: true }),
  };
}

/** What of a layer decides the city, in a fixed order; "-" for none. */
function layerKey(layer: ZoningLayer | undefined): string {
  if (!layer) return "-";
  return [layer.form ?? "", layer.place ?? "", layer.ring ?? "", layer.keep ? "k" : ""].join(",");
}

/**
 * What of a plan decides the city, one line per target, sorted: target, kind, the user's layer, the agents' layer.
 * Entries without a choice and `lost` entries are left out.
 */
export function planKey(entries: readonly ZoningEntry[]): string {
  const lines: string[] = [];
  for (const e of entries) {
    if (e.lost) continue;
    const user = layerKey(e.user);
    const agent = layerKey(e.agent);
    if (user === "-" && agent === "-") continue;
    lines.push(`${e.target}\u0000${e.kind}\u0000${user}\u0000${agent}`);
  }
  return lines.sort().join("\n");
}

/** True when the two plans decide the same city (`planKey`). */
export function samePlan(a: readonly ZoningEntry[], b: readonly ZoningEntry[]): boolean {
  return planKey(a) === planKey(b);
}
