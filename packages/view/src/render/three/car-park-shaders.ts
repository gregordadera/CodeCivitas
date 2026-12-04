/**
 * GLSL of the ground of a car park (`render/car-parks.ts`), painted in the one draw call of the decor
 * (`town-shaders.ts`, `DECOR_FRAGMENT`): asphalt, the lines of the bays, a kerb on the three sides away from the road,
 * and a blue field with a P in the mouth of the first aisle.
 *
 * The rows are read from the size of the rectangle alone, with the measures of `CAR_PARK`: the same rows
 * `carParkBays` puts the cars on; keep both in step. A line is never thinner than a pixel and a half; one that would be
 * is drawn that wide and as much fainter, so the bays fade with the distance and nothing flickers. From far away the
 * car park is its asphalt: an area in the green.
 */

import { CAR_PARK, CAR_PARK_MODULE } from "../car-parks.js";

const f = (x: number) => x.toFixed(3);

/**
 * `vec3 carPark(vec3 asphalt, vec2 st, vec2 size, vec2 px, float flip, float grain, float day)`: the colour of the
 * ground of a car park at `st` (metres along the side of the road, metres in from it), `size` its extent in that frame,
 * `px` metres per pixel along both, `flip` -1 where that frame is mirrored on the ground (so the P reads right),
 * `grain` a noise in [0, 1], `day` 0 under a lens. Needs `pkBox`, `pkRound` and `pkFill` of the parks and the two
 * uniforms below. Uses no derivatives, so it may sit in a branch.
 */
export const CAR_PARK_GLSL = /* glsl */ `
uniform vec3 uLotLine;
uniform vec3 uLotSign;

const float CP_BAY = ${f(CAR_PARK.bay)};
const float CP_DEPTH = ${f(CAR_PARK.depth)};
const float CP_APRON = ${f(CAR_PARK.apron)};
const float CP_END = ${f(CAR_PARK.end)};
const float CP_MARGIN = ${f(CAR_PARK.margin)};
const float CP_MODULE = ${f(CAR_PARK_MODULE)};
const float CP_LINE = 0.065; // half the width of a marking

// A marking of half width CP_LINE at distance d from its middle: never thinner than a pixel and a half, fainter instead.
float cpLine(float d, float px) {
  float w = max(CP_LINE, 0.75 * px);
  return (1.0 - smoothstep(w - 0.5 * px, w + 0.5 * px, abs(d))) * min(1.0, CP_LINE / (0.75 * max(px, 0.0001)));
}

vec3 carPark(vec3 asphalt, vec2 st, vec2 size, vec2 px, float flip, float grain, float day) {
  float mpp = max(px.x, px.y);
  vec3 c = asphalt * (1.0 + (grain - 0.5) * 0.07 * day);
  float modules = max(1.0, floor((size.x - 2.0 * CP_MARGIN) / CP_MODULE + 0.5));
  float rows = max(1.0, floor((size.y - CP_APRON - CP_END) / CP_BAY + 0.5));
  float u = st.x - CP_MARGIN;
  float mu = mod(u, CP_MODULE);
  float tb = st.y - CP_APRON;
  float span = rows * CP_BAY;
  float inside = step(0.0, u) * step(u, modules * CP_MODULE);
  float along = inside * step(-CP_LINE, tb) * step(tb, span + CP_LINE);
  // A row of bays lies on either side of the aisle; the bays are a touch lighter than where the cars drive.
  float row = max(1.0 - step(CP_DEPTH, mu), step(CP_MODULE - CP_DEPTH, mu)) * inside * step(0.0, tb) * step(tb, span);
  c *= 1.0 + 0.045 * row * day;
  // The lines between the bays, and the line at their heads: where two rows stand back to back, and along the kerb.
  float k = tb / CP_BAY;
  float between = cpLine((k - floor(k + 0.5)) * CP_BAY, px.y) * max(1.0 - step(CP_DEPTH, mu), step(CP_MODULE - CP_DEPTH, mu));
  float head = cpLine(min(mu, CP_MODULE - mu), px.x);
  c = mix(c, uLotLine, max(between, head) * along * 0.88 * day);
  // The kerb on the three sides away from the road.
  float edge = min(min(st.x, size.x - st.x), size.y - st.y);
  float kw = max(0.22, 1.2 * mpp);
  c = mix(c, uLotLine * 0.9, (1.0 - smoothstep(kw - 0.6 * mpp, kw + 0.6 * mpp, edge)) * 0.75 * day);
  // The blue field with the P, in the mouth of the first aisle; gone before it is a few pixels small.
  float seen = (1.0 - smoothstep(0.7, 1.5, mpp)) * day;
  if (seen > 0.0) {
    vec2 p = st - vec2(CP_MARGIN + CP_MODULE * 0.5, CP_APRON + 2.4);
    p.x *= flip;
    float field = pkFill(pkRound(p, vec2(1.75, 1.75), 0.35));
    c = mix(c, uLotSign, field * seen);
    float stem = pkBox(p - vec2(-0.52, 0.0), vec2(0.2, 1.1));
    float bowl = max(max(pkRound(p - vec2(0.05, 0.42), vec2(0.72, 0.68), 0.5), -pkRound(p - vec2(0.05, 0.42), vec2(0.3, 0.26), 0.22)), -(p.x + 0.52));
    c = mix(c, uLotLine, pkFill(min(stem, bowl)) * field * seen * (1.0 - smoothstep(0.25, 0.6, mpp)));
  }
  return c;
}
`;
