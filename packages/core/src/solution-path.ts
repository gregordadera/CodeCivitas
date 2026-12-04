/**
 * Which solution a model belongs to. A model exported through a solution filter (`.slnf`) names the filtered solution in
 * `source.solution` and the filter in `source.filter` (AICB 0.5.530.219). A filter is a solution of its own: its model
 * file, city plan, bookmarks, settings and rules are its own, so what is kept per solution belongs to the filter.
 *
 * Pure: the paths are the model's, foreign data; whether they name files that exist, and fit each other, is the
 * reader's check.
 */

import type { ModelSource } from "./model.js";

/** The path of the solution a model was made from: its filter where it names one, else its solution ("" without either). */
export function solutionPathOf(source: Partial<Pick<ModelSource, "solution" | "filter">> | null | undefined): string {
  const filter = source?.filter;
  if (typeof filter === "string" && /\.slnf$/i.test(filter)) return filter;
  return typeof source?.solution === "string" ? source.solution : "";
}
