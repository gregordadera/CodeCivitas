import { rayBox, unprojectRay } from "./math.js";

/** Nearby only: a distant skyline should still look solid. Hysteresis prevents flicker at the boundary. */
export const OCCLUDER_REACH = 12;
const SAMPLES = 9;

/** Estimate the viewport share of one building from rays through evenly spaced cell centres. */
export function viewportCoverage(matrix: Parameters<typeof unprojectRay>[0], box: ArrayLike<number>, height: number): number {
  const x = box[0]!, z = box[1]!, right = x + box[2]!, back = z + box[3]!;
  let hits = 0;
  for (let row = 0; row < SAMPLES; row++) {
    for (let col = 0; col < SAMPLES; col++) {
      const ray = unprojectRay(matrix, (2 * col + 1) / SAMPLES - 1, (2 * row + 1) / SAMPLES - 1);
      if (rayBox(ray, x, 0, z, right, height, back) >= 0) hits++;
    }
  }
  return hits / (SAMPLES * SAMPLES);
}

export function outlineOccluder(distance: number, coverage: number, outlined: boolean): boolean {
  return distance <= OCCLUDER_REACH && coverage >= (outlined ? 0.43 : 0.5);
}
