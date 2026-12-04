/**
 * The data of the lenses Complexity and Layers in the city package, written once by `buildCity`. The view knows only
 * the package, so the values travel in it, and the functions in `lens-complexity.ts` and `lens-layers.ts` read them
 * again for the view and for `look` on the server alike: both tell the same story in the same words.
 *
 * The lenses Impact and Architecture need the type relations: the derived model is remembered beside the package
 * (`rememberDerived`, `lens-graph.ts`), and its graph goes into the package as well (`CityPackage.relations`,
 * `lens-relations.ts`), so a view that decodes the package computes both lenses itself, with the server's numbers.
 */

import type { CityPackage } from "./city.js";
import type { Derived } from "./derive.js";
import { attachMetrics } from "./lens-complexity.js";
import { cityGraph, rememberDerived } from "./lens-graph.js";
import { attachLayers } from "./lens-layers.js";
import { relationsOfGraph } from "./lens-relations.js";
import type { Model } from "./model.js";

export function attachLensData(city: CityPackage, model: Model, derived?: Derived): void {
  attachMetrics(city, model, derived);
  attachLayers(city, model, derived);
  if (!derived) return;
  rememberDerived(city, derived);
  // The graph is built here once (about 70 ms at 100,000 types) and kept for the server's lenses as well.
  const graph = cityGraph(city);
  if (graph) city.relations = relationsOfGraph(graph);
}
