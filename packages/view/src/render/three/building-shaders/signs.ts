/**
 * Colours and shapes of the signs of the public services, for the fragment shader (`fragment.ts`).
 */

import { piece } from "./piece.js";

/** Fragment shader: the colours of the public services, and the shapes their signs are drawn from: bands, the letter H,
 * a shield, a flash of lightning, an envelope.
 */
export const SIGN_SHAPES = piece(/* glsl */ `
// Colours of the public services. None is the only sign of its form: each form also has a shape and a pattern of
// its own, so they stay apart without colour.
const vec3 SERVICE_BLUE = vec3(0.13, 0.36, 0.86);
const vec3 SERVICE_RED = vec3(0.80, 0.17, 0.13);
const vec3 SERVICE_WHITE = vec3(0.96, 0.97, 0.98);
const vec3 SERVICE_DARK = vec3(0.14, 0.16, 0.2);
const vec3 SERVICE_GREY = vec3(0.62, 0.65, 0.69);
const vec3 SERVICE_AMBER = vec3(0.98, 0.78, 0.16);
// Night: the blue light of a police station and the ring of a helipad. Steady; nothing here blinks.
const vec3 BEACON_LIT = vec3(0.36, 0.62, 1.0);
const vec3 PAD_LIT = vec3(0.6, 1.0, 0.74);

// 1 between lo and hi, anti-aliased by aa.
float band(float x, float lo, float hi, float aa) {
  return smoothstep(lo - aa, lo + aa, x) * (1.0 - smoothstep(hi - aa, hi + aa, x));
}

// 1 below hi, anti-aliased by aa.
float under(float x, float hi, float aa) {
  return 1.0 - smoothstep(hi - aa, hi + aa, x);
}

// The signs below are drawn in a square of side 1 around the origin, y up; aa in the same unit.

// The letter H.
float glyphH(vec2 q, float aa) {
  float posts = band(abs(q.x), 0.2, 0.38, aa) * under(abs(q.y), 0.4, aa);
  float bar = under(abs(q.x), 0.2, aa) * under(abs(q.y), 0.09, aa);
  return max(posts, bar);
}

// A plain shield: straight at the top, pointed at the bottom.
float glyphShield(vec2 q, float aa) {
  float t = clamp((-0.05 - q.y) / 0.43, 0.0, 1.0);
  return under(abs(q.x), 0.36 * (1.0 - t * t), aa) * under(abs(q.y - 0.0), 0.44, aa);
}

float segmentDistance(vec2 p, vec2 a, vec2 b) {
  vec2 pa = p - a;
  vec2 ba = b - a;
  return length(pa - ba * clamp(dot(pa, ba) / dot(ba, ba), 0.0, 1.0));
}

// A flash of lightning.
float glyphBolt(vec2 q, float aa) {
  float dist = min(min(segmentDistance(q, vec2(0.12, 0.4), vec2(-0.14, 0.0)), segmentDistance(q, vec2(-0.14, 0.0), vec2(0.14, 0.05))), segmentDistance(q, vec2(0.14, 0.05), vec2(-0.08, -0.4)));
  return under(dist, 0.07, aa);
}

// The lines of an envelope that fills a rectangle of half size hs (not a square): its rim and its flap.
float glyphEnvelope(vec2 q, vec2 hs, float aa) {
  float t = 0.16 * hs.y;
  float rim = max(smoothstep(hs.x - t - aa, hs.x - t + aa, abs(q.x)), smoothstep(hs.y - t - aa, hs.y - t + aa, abs(q.y)));
  // The flap runs from the upper corners down to the middle.
  float flap = under(abs(q.y - hs.y * (1.15 * abs(q.x) / hs.x - 0.15)) * 0.7, t * 0.5, aa);
  return max(rim, flap) * under(abs(q.x), hs.x, aa) * under(abs(q.y), hs.y, aa);
}
`);
