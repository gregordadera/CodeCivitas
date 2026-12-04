/**
 * The sample city: a generated model run through the real pipeline of `@codecivitas/core`
 * (normalize → derive → layout). Works without AICB.
 *
 * Besides the city package the result holds the city plan and the derived model, which answers arc queries
 * (`queryArcs(result.derived, query)`).
 */

import { buildCity, type BuildResult, type LayoutOptions } from "@codecivitas/core";
import { generateModel, PRESETS, type GenerateOptions } from "./generator.js";

export function sampleCity(options: GenerateOptions = PRESETS.S, layout: LayoutOptions = {}): BuildResult {
  return buildCity(generateModel(options), layout);
}
