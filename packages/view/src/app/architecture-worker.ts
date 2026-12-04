/**
 * The worker of the lens Architecture (`architecture-source.ts`): computes the findings for the slim package it gets
 * (`architectureOfInput` of core, as the model worker of the server does) and sends them back with the cycle sizes of
 * types, their per-node arrays transferred. One request at a time; a newer one simply follows the older one, and the
 * window keeps only the answer to its latest.
 */

import { architectureOfInput } from "@codecivitas/core";
import type { ArchitectureAnswer, ArchitectureRequest } from "./architecture-source.js";

interface WorkerScope {
  onmessage: ((event: { data: ArchitectureRequest }) => void) | null;
  postMessage(message: ArchitectureAnswer, transfer?: ArrayBuffer[]): void;
}

const scope = self as unknown as WorkerScope;

scope.onmessage = (event) => {
  const { id, city } = event.data;
  try {
    const computed = architectureOfInput(city);
    if (!computed) return scope.postMessage({ id, error: "no package" });
    const { result, cycleSizes } = computed;
    const arrays = [result.bits, result.emphasis, result.types.cycleOf, result.districts.cycleOf, result.cities.cycleOf, ...(cycleSizes ? [cycleSizes] : [])];
    scope.postMessage({ id, result, cycleSizes }, [...new Set(arrays.map((a) => a.buffer as ArrayBuffer))]);
  } catch (e) {
    scope.postMessage({ id, error: e instanceof Error ? e.message : String(e) });
  }
};
