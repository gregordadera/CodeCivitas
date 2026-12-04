export {
  generateModel,
  MODEL_SHAPES,
  PRESETS,
  type GenerateOptions,
  type ModelShape,
  type PresetName,
} from "./generator.js";
export { sampleCity } from "./sample-city.js";
export { simulateUsage, SAMPLE_KEEP_REASON } from "./usage.js";
export { simulateReferences, SAMPLE_REFERENCES_LIMIT } from "./references.js";
export { simulateWiring, SAMPLE_WIRING_LIMIT } from "./wiring.js";
export { sampleSolution, sampleSources } from "./sources.js";
export { naiveCity, footprintClass, roofOf } from "./naive-city.js";
