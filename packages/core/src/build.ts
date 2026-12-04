/**
 * The whole way from a model to a city in one call:
 *
 *   model → normalizeModel → deriveModel → layoutCity → { city, plan }
 *
 * Callers that answer arc queries or details keep `derived`; it holds the normalized model as well. When the model
 * carries the provider's analysis of use, its verdict is written into the city package (`attachUsage`), so a view
 * can show it without asking; `usage` is the reading it was written from. The metrics, layers and roles of the lenses
 * Complexity and Layers go into the package as well (`attachLensData`), and the kind of each project for the special
 * places (`attachProjectKinds`).
 */

import { abroadInput } from "./abroad.js";
import { deriveModel, type Derived } from "./derive.js";
import { layoutCity, type LayoutOptions, type LayoutResult } from "./layout/layout.js";
import { friendLinks } from "./landscape.js";
import type { Model } from "./model.js";
import { normalizeModel } from "./normalize.js";
import { readUsage, type UsageReading } from "./usage.js";
import { attachUsage } from "./usage-city.js";
import { attachLensData } from "./lens-data.js";
import { attachProjectKinds } from "./special-places.js";

export interface BuildResult extends LayoutResult {
  derived: Derived;
  /** The verdicts and notes of the model, by the reader rules (`usage.ts`). */
  usage: UsageReading;
}

export function buildCity(model: Model, options: LayoutOptions = {}): BuildResult {
  const { derived, ...layout } = layoutModel(model, options);
  return finishCity(model, derived, readUsage(model), layout);
}

/**
 * `buildCity` on what it reads from the model alone, made before (`deriveModel(normalizeModel(model))` and
 * `readUsage(model)`): only the layout and what goes into the package are new. Neither the layout nor the package
 * changes `derived` or `usage`, so a caller that lays out one model again and again (a worker thread after a change
 * of the plan or the zoning) keeps them and saves most of a second at 100,000 types. Same inputs, same city.
 */
export function buildCityOn(model: Model, derived: Derived, usage: UsageReading, options: LayoutOptions = {}): BuildResult {
  return finishCity(model, derived, usage, layoutDerived(model, derived, options));
}

function finishCity(model: Model, derived: Derived, usage: UsageReading, layout: LayoutResult): BuildResult {
  attachUsage(layout.city, model, usage, derived.model);
  // The metrics of the lens Complexity and the layers and roles of the lens Layers (lens-data.ts).
  attachLensData(layout.city, model, derived);
  // What kind each project is, for the special places (special-places.ts).
  attachProjectKinds(layout.city, model);
  return { derived, usage, ...layout };
}

/**
 * The layout of `buildCity` alone: the same city plan, lots and report, without the analysis of use and the data of
 * the lenses in the package (no verdicts, metrics, layers or relations; at 100,000 types about 0.2 s less). For a city
 * that is never shown, such as the layout after the steps of a proposal, whose lots are all that is read from it.
 */
export function layoutModel(model: Model, options: LayoutOptions = {}): LayoutResult & { derived: Derived } {
  const derived = deriveModel(normalizeModel(model));
  return { derived, ...layoutDerived(model, derived, options) };
}

function layoutDerived(model: Model, derived: Derived, options: LayoutOptions): LayoutResult {
  // Back doors (`InternalsVisibleTo`) become footbridges, packages and references beside the solution the land
  // abroad; neither is part of the normalized model.
  return layoutCity(derived, { ...options, friends: options.friends ?? friendLinks(model), abroad: options.abroad !== undefined ? options.abroad : abroadInput(model) });
}
