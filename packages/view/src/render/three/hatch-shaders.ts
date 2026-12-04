/**
 * GLSL of the hatching (`NodeState.Hatched`, `CutSlab.hatched`), for the fragment shaders of buildings, far-view
 * blocks and the floors of the opened building. The pattern and its numbers are in `../hatch.ts`; this file writes
 * the same functions as GLSL, so both stay in step.
 *
 * How a shader uses it:
 *
 *     float at = hatchCoord(hatchWorld(vView), normal);        // outside every branch: derivatives follow
 *     float perPixel = length(vec2(dFdx(at), dFdy(at)));
 *     ...
 *     if (hatched) color = hatchInk(color, flatColor, hatchCover(at, perPixel, extent));
 *
 * The world position comes from the view position, so no shader needs another varying, and the stripes of
 * buildings, blocks and floors line up. Without the bit a pixel pays for the first two lines only.
 */

import { DOTS, HATCH } from "../hatch.js";

/** A number as a GLSL float literal. */
function f(value: number): string {
  return Number.isInteger(value) ? `${value}.0` : `${value}`;
}

export const HATCH_FRAGMENT = /* glsl */ `
// World position of a pixel from its position in view space.
vec3 hatchWorld(vec3 view) {
  return cameraPosition + view * mat3(viewMatrix);
}

// Place across the stripes in metres; hatchCoordinate() in render/hatch.ts.
float hatchCoord(vec3 world, vec3 normal) {
  if (abs(normal.y) > ${f(HATCH.roof)}) return world.x - world.z;
  float u = abs(normal.x) > abs(normal.z) ? -sign(normal.x) * world.z : sign(normal.z) * world.x;
  return u + world.y;
}

float hatchOverlap(float d, float w, float a) {
  return clamp((min(d + 0.5 * a, 0.5 * w) - max(d - 0.5 * a, -0.5 * w)) / a, 0.0, 1.0);
}

// Share of the pixel that is stripe; hatchCoverage() in render/hatch.ts. 'perPixel' is the change of 'at' per
// pixel, 'extent' the size of the face in metres.
float hatchCover(float at, float perPixel, float extent) {
  float step_ = max(perPixel, 1e-6);
  float level = max(0.0, log2(step_ * ${f(HATCH.minPixels)} / ${f(HATCH.period)}));
  float k = floor(level);
  float b = smoothstep(${f(HATCH.hold)}, 1.0, level - k);
  float coarse = ${f(HATCH.period)} * exp2(k + 1.0);
  float t = at / coarse;
  float a = step_ / coarse;
  float stay = hatchOverlap(abs(fract(t + 0.5) - 0.5), ${f(0.5 * HATCH.duty)} * (1.0 + b), a);
  float go = hatchOverlap(abs(fract(t) - 0.5), ${f(0.5 * HATCH.duty)} * (1.0 - b), a);
  float spacing = ${f(HATCH.period * Math.SQRT1_2)} * exp2(level);
  float even = smoothstep(${f(HATCH.fade[0])}, ${f(HATCH.fade[1])}, spacing / max(extent, 0.001));
  return mix(stay + go, ${f(HATCH.duty)}, even);
}

// The second set of stripes of the dots, at right angles to the first; dotCoordinate() in render/hatch.ts.
float dotCoord(vec3 world, vec3 normal) {
  if (abs(normal.y) > ${f(HATCH.roof)}) return world.x + world.z;
  float u = abs(normal.x) > abs(normal.z) ? -sign(normal.x) * world.z : sign(normal.z) * world.x;
  return u - world.y;
}

// One set of stripes of width 'duty': hatchCover() with another width.
float stripeCover(float at, float perPixel, float extent, float duty) {
  float step_ = max(perPixel, 1e-6);
  float level = max(0.0, log2(step_ * ${f(HATCH.minPixels)} / ${f(HATCH.period)}));
  float k = floor(level);
  float b = smoothstep(${f(HATCH.hold)}, 1.0, level - k);
  float coarse = ${f(HATCH.period)} * exp2(k + 1.0);
  float t = at / coarse;
  float a = step_ / coarse;
  float stay = hatchOverlap(abs(fract(t + 0.5) - 0.5), 0.5 * duty * (1.0 + b), a);
  float go = hatchOverlap(abs(fract(t) - 0.5), 0.5 * duty * (1.0 - b), a);
  float spacing = ${f(HATCH.period * Math.SQRT1_2)} * exp2(level);
  float even = smoothstep(${f(HATCH.fade[0])}, ${f(HATCH.fade[1])}, spacing / max(extent, 0.001));
  return mix(stay + go, duty, even);
}

// Share of the pixel that is dot (NodeState.Dotted); dotCoverage() in render/hatch.ts.
float dotCover(float at, float perPixel, float at2, float perPixel2, float extent) {
  return stripeCover(at, perPixel, extent, ${f(DOTS.duty)}) * stripeCover(at2, perPixel2, extent, ${f(DOTS.duty)});
}

// The stripes over a colour: darker on a light colour, lighter on a dark one. 'flat_' is the colour of the whole
// building or floor, so the choice does not change within it.
vec3 hatchInk(vec3 color, vec3 flat_, float cover) {
  vec3 ink = dot(flat_, vec3(0.299, 0.587, 0.114)) > ${f(HATCH.luma)} ? color * ${f(HATCH.dark)} : mix(color, vec3(1.0), ${f(HATCH.light)});
  return mix(color, ink, cover);
}
`;
