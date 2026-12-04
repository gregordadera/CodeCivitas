/**
 * GLSL of the ground from close by: paving, and the lawn with its tufts and flowers, for the fragment shaders
 * of the plates (`shaders.ts`) and of the green (`town-shaders.ts`). Measures and thresholds come from
 * `render/street-detail.ts`. This file imports nothing from `shaders.ts`, so that one can include it.
 *
 * All of it is decoration. It needs `uGroundDetail` (0 on the lowest graphics level) and steps back with `uDusk`,
 * so under a lens the ground is what it is without it. Where nothing of it shows, a shader multiplies by exactly 1:
 * the overview is the same picture as before.
 *
 * How nothing flickers: a line is as wide as a pixel and a half at any distance and fades before lines get denser
 * than pixels (`gridLineW`, per axis); what differs from cell to cell (the shade of a slab, a tuft, a flower) fades by
 * the larger side of a pixel on the ground, so it is gone before a cell is smaller than a few pixels in any direction.
 * A pattern of lines as a whole fades in by the area of a pixel on the ground (`groundArea`): seen at a low angle, a
 * pixel is long and narrow, and the joints that run away from the eye are still well apart when those across are not.
 */

import { FLOWER_TONES, GRASS_AT, GROUND_PATTERN, PAVING_AT } from "../street-detail.js";

const f = (x: number): string => x.toFixed(3);
const G = GROUND_PATTERN;

/**
 * For the fragment shaders of the ground. Needs `uDusk` declared before it, and
 * declares `uTone`, `uToneAdd` (the grade of the night) and `uNight` itself, so it must not be combined with `NIGHT_TONE_GLSL`.
 *
 * - `float groundArea(vec2 p)`: metres per pixel as the square root of the area a pixel covers on the ground.
 * - `float pavingSeen(float mpp)`, `float grassSeen(float mppMax)`: how much of the paving and of the grass shows.
 * - `float slabs(vec2 p, vec2 px, float mppMax)`: brightness of a pavement of slabs in a running bond.
 * - `float setts(vec2 p, vec2 px, float mppMax)`: brightness of a square of blocks in a herringbone.
 * - `vec3 lawn(vec3 grass, vec2 p, float mpp, float mppMax, float seen)`: the lawn with blades of grass and small flowers.
 *
 * The ground covers most of the screen, and plates lie on plates, so every pattern is called inside an `if` on what
 * is seen of it, and takes no derivative itself (`gridLineW` in `shaders.ts` says why).
 */
export const GROUND_DETAIL_GLSL = /* glsl */ `
uniform float uGroundDetail; // 1; 0 on the lowest graphics level
uniform vec3 uTone;
uniform vec3 uToneAdd;
uniform float uNight;

const float PAVING_AT = ${f(PAVING_AT)};
const float GRASS_AT = ${f(GRASS_AT)};
const vec3 FLOWER[4] = vec3[4](${FLOWER_TONES.map(([r, g, b]) => `vec3(${f(r)}, ${f(g)}, ${f(b)})`).join(", ")});

// A number in [0, 1) for a cell, without sin: the same on every card (hash12 of building-shaders.ts).
float gdHash(vec2 p) {
  vec3 q = fract(vec3(p.xyx) * 0.1031);
  q += dot(q, q.yzx + 33.33);
  return fract((q.x + q.y) * q.z);
}

// Four such numbers at once, for a cell that needs several (hash42 after the same scheme).
vec4 gdHash4(vec2 p) {
  vec4 q = fract(p.xyxy * vec4(0.1031, 0.1030, 0.0973, 0.1099));
  q += dot(q, q.wzxy + 33.33);
  return fract((q.xxyz + q.yzzw) * q.zywx);
}

// fadeIn() and patternSeen() of render/facade-detail.ts.
float gdFadeIn(float mpp, float at) {
  return 1.0 - smoothstep(at * 0.75, at * 1.25, mpp);
}

float gdPattern(float period, float mpp) {
  return 1.0 - smoothstep(period / 6.0, period / 3.0, mpp);
}

float groundArea(vec2 p) {
  vec2 dx = dFdx(p);
  vec2 dy = dFdy(p);
  return sqrt(abs(dx.x * dy.y - dx.y * dy.x));
}

// gridLineW of shaders.ts with straight ramps instead of smooth steps: the same line, for less.
float gdLine(float x, float w) {
  return clamp(1.0 - abs(fract(x + 0.5) - 0.5) / max(1.5 * w, 0.000001), 0.0, 1.0) * clamp((0.45 - w) / 0.27, 0.0, 1.0);
}

float pavingSeen(float mpp) {
  return uGroundDetail * (1.0 - uDusk) * gdFadeIn(mpp, PAVING_AT);
}

float grassSeen(float mppMax) {
  return uGroundDetail * (1.0 - uDusk) * gdFadeIn(mppMax, GRASS_AT) ;
}

// Slabs in a running bond: every other course is shifted by half a slab. 'px' is the change of p per pixel.
float slabs(vec2 p, vec2 px, float mppMax) {
  const vec2 SLAB = vec2(${f(G.slab[0])}, ${f(G.slab[1])});
  float course = floor(p.y / SLAB.y);
  float x = p.x / SLAB.x + fract(course * 0.5);
  float joint = max(gdLine(p.y / SLAB.y, px.y / SLAB.y), gdLine(x, px.x / SLAB.x));
  float tone = (gdHash(vec2(floor(x), course)) - 0.5) * 0.05 * gdPattern(SLAB.y, mppMax);
  return (1.0 - 0.1 * joint) * (1.0 + tone);
}

// Blocks of two by one in a herringbone. Cell (i, j) of the unit grid belongs to a lying block where (i - j) mod 4
// is 0 (its left half) or 1 (its right half), and to a standing block where it is 3 (lower half) or 2 (upper half).
float setts(vec2 p, vec2 px, float mppMax) {
  const float SETT = ${f(G.sett)};
  vec2 q = p / SETT;
  vec2 w = px / SETT;
  vec2 cell = floor(q);
  vec2 at = q - cell;
  float k = mod(cell.x - cell.y, 4.0);
  // Distance to the edges of the block in cells: across its long side always, along it only at its two ends.
  float dx = k < 1.5 ? (k < 0.5 ? at.x : 1.0 - at.x) : min(at.x, 1.0 - at.x);
  float dy = k < 1.5 ? min(at.y, 1.0 - at.y) : (k > 2.5 ? at.y : 1.0 - at.y);
  float joint = max((1.0 - smoothstep(0.0, 1.5 * w.x, dx)) * (1.0 - smoothstep(0.18, 0.45, w.x)), (1.0 - smoothstep(0.0, 1.5 * w.y, dy)) * (1.0 - smoothstep(0.18, 0.45, w.y)));
  // One shade per block: the cell of its left or lower half names it.
  vec2 block = cell - (k < 1.5 ? vec2(k, 0.0) : vec2(0.0, 3.0 - k));
  float tone = (gdHash(block + 7.3) - 0.5) * 0.08 * gdPattern(SETT, mppMax);
  return (1.0 - 0.11 * joint) * (1.0 + tone);
}

// The lawn from close by: in most cells a short blade of grass, each lying its own way, darker or lighter than the
// grass, and here and there a small flower. 'seen' is grassSeen(); 'mpp' the width of an edge.
vec3 lawn(vec3 grass, vec2 p, float mpp, float mppMax, float seen) {
  const float TUFT = ${f(G.tuft)};
  const float BLADE = 0.009; // half the width of a blade
  vec3 c = grass;
  float aa = max(0.6 * mpp, 0.004);
  // The cells are turned a little out of the axes of the land, so their rows do not line up with the kerbs.
  vec2 q = vec2(0.866 * p.x - 0.5 * p.y, 0.5 * p.x + 0.866 * p.y) / TUFT;
  vec2 cell = floor(q);
  vec4 h = gdHash4(cell);
  // The middle of the blade lies in the inner part of the cell, and half of it is a short vector, so that all of
  // it stays inside: no blade is cut at the edge of its cell.
  vec2 at = (q - cell - 0.3 - 0.4 * h.xy) * TUFT; // metres from the middle of the blade
  vec2 half_ = (h.zw - 0.5) * 0.11;
  vec2 d = at - half_ * clamp(dot(at, half_) / max(dot(half_, half_), 0.00001), -1.0, 1.0);
  float far = BLADE + aa;
  float blade = 1.0 - smoothstep(BLADE * BLADE, far * far, dot(d, d));
  // A blade thinner than a pixel covers only a part of it; one cell in four is empty.
  float tufts = seen * gdPattern(TUFT, mppMax) * step(0.25, fract(h.z * 7.0)) * min(1.0, 3.0 * BLADE / max(mpp, 0.001));
  c *= 1.0 + (fract(h.w * 5.0) < 0.5 ? -0.12 : 0.09) * blade * tufts;
  // Flowers: in a few of the cells, where the blade has its middle; small and pale.
  float pick = fract(h.x * 43.0);
  if (pick < ${f(G.flowerShare)}) {
    float outer = ${f(G.flowerRadius)} + aa;
    float inner = max(${f(G.flowerRadius)} - aa, 0.0);
    float dot_ = 1.0 - smoothstep(inner * inner, outer * outer, dot(at, at));
    // At night the flowers are closed: they take the grade of the night and stand back.
    vec3 flower = mix(FLOWER[int(pick * ${f(4 / G.flowerShare)})] * uTone + uToneAdd, c, 0.6 * uNight);
    c = mix(c, flower, 0.78 * dot_ * seen * gdPattern(${f(G.flowerRadius * 5)}, mppMax));
  }
  return c;
}
`;
