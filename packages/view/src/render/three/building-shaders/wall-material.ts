/**
 * Tables and functions of the fragment shader (`fragment.ts`) for the walls of a building: windows per form, the wall
 * material and its figures (`render/facade-detail.ts`).
 */

import {
  CURTAIN_TONES,
  MATERIAL_AT,
  ORNAMENT_AT,
  PILASTER_HALF,
  RIVET_PITCH,
  STEEL_HALF,
  TRIM_AT,
} from "../../facade-detail.js";
import { piece } from "./piece.js";

/** Fragment shader: the windows of each building form, and how much of their light shows at night. */
export const FACADE_TABLE = piece(/* glsl */ `
// Facade per building form: width of a bay in metres, share of the bay that is glass, sill and head of the
// window as shares of the storey. A bay of 0: no windows.
const vec4 FACADE[17] = vec4[17](
  vec4(1.5, 0.84, 0.30, 0.82),  // office: bands of windows
  vec4(2.4, 0.40, 0.20, 0.86),  // town hall: tall and narrow
  vec4(3.0, 0.62, 0.52, 0.88),  // station: high lights
  vec4(4.6, 0.52, 0.66, 0.84),  // warehouse: slits under the ceiling
  vec4(2.2, 0.74, 0.26, 0.88),  // factory: large panes
  vec4(2.6, 0.36, 0.34, 0.74),  // house: small windows
  vec4(2.0, 0.60, 0.34, 0.78),  // shop
  vec4(2.1, 0.66, 0.30, 0.80),  // school
  vec4(3.2, 0.22, 0.52, 0.78),  // shed: one small window
  vec4(0.0),                    // kiosk: the counter is its window
  vec4(0.0),                    // framework: no walls to speak of
  vec4(1.6, 0.80, 0.34, 0.80),  // police station: bands of windows under the chequered band
  vec4(2.4, 0.50, 0.40, 0.82),  // fire station
  vec4(1.3, 0.58, 0.30, 0.76),  // hospital: many small windows
  vec4(2.3, 0.56, 0.36, 0.80),  // post office
  vec4(3.4, 0.46, 0.22, 0.90),  // power plant: tall panes
  vec4(2.8, 0.30, 0.44, 0.78)   // customs gate: few small windows
);

// Night: how much of a lit pane is light (the rest is the glass in front of it), and, from afar, how much of the
// light of its windows a wall keeps once they are too small to draw.
const float NEAR_GLOW = 0.78;
const float FAR_GLOW = 0.5;
`);

/** Fragment shader: the wall of a building in its material (`wallMaterial()`), the figures of a material that follow the
 * windows (`wallFigure()`), and from how close each detail shows.
 */
export const WALL_MATERIALS = piece(/* glsl */ `
// --- details from close by (render/facade-detail.ts) -------------------------------------------------------
// Must match WallMaterial there; the look of each material comes from the vertex shader (vMatA, vMatB).
const int MAT_PLASTER = 0;
const int MAT_GLASS = 2;
const float MATERIAL_AT = ${MATERIAL_AT.toFixed(3)};  // metres per pixel from which the wall material shows (times uWindowReach)
const float ORNAMENT_AT = ${ORNAMENT_AT.toFixed(3)};  // ... plinth, ground floor and the details on the roof
const float TRIM_AT = ${TRIM_AT.toFixed(3)};          // ... window frames, glazing bars and curtains
// Quiet fabric tones of curtains (CURTAIN_TONES).
const vec3 CURTAIN[8] = vec3[8](${CURTAIN_TONES.map(([r, g, b]) => `vec3(${r.toFixed(3)}, ${g.toFixed(3)}, ${b.toFixed(3)})`).join(", ")});

// fadeIn() and patternSeen() in render/facade-detail.ts.
float fadeIn(float mpp, float at) {
  return 1.0 - smoothstep(at * 0.75, at * 1.25, mpp);
}

float patternSeen(float period, float mpp) {
  return 1.0 - smoothstep(period / 6.0, period / 3.0, mpp);
}

// A number in [0, 1) for a cell, without sin: the same on every card.
float hash12(vec2 p) {
  vec3 q = fract(vec3(p.xyx) * 0.1031);
  q += dot(q, q.yzx + 33.33);
  return fract((q.x + q.y) * q.z);
}

// The wall of a building in its material (MaterialLook in render/facade-detail.ts): blocks in courses, their joints,
// a shade per block and the ribs of sheet metal, one path for every material. 'wu' runs along the wall from its left
// corner, 'y' up from the ground, 'px' is their change per pixel. Only brightness changes: the colour stays that of
// the project. Every pattern fades with its period (patternSeen, gridLineW), so nothing flickers from afar.
vec3 wallMaterial(vec3 color, vec4 a, vec4 b, float wu, float y, vec2 px, float mpp, float seed) {
  float course = a.x < 0.0 ? uStorey * 0.5 : a.x;
  float rows = step(0.001, course);
  course = max(course, 0.001);
  float row = floor(y / course) * rows;
  // The branches below are the same for a whole building, so they cost nothing where they are not taken.
  float shift = a.z * mod(row, 2.0);
  if (a.z < 0.0) shift = hash12(vec2(row, seed));
  float x = wu / a.y + shift;
  float across = gridLineW(y / course, px.y / course) * rows;
  float along = gridLineW(x, px.x / a.y);
  float shade = b.w * mix(1.0, b.x, across) * mix(1.0, b.y, along);
  if (a.w > 0.0) shade *= 1.0 + (hash12(vec2(floor(x), row) + seed) - 0.5) * a.w * patternSeen(rows > 0.5 ? min(course, a.y) : a.y, mpp);
  if (b.z > 0.0) shade *= 1.0 + b.z * cos(6.2831853 * wu / a.y) * patternSeen(a.y, mpp);
  return min(color * shade, vec3(1.0));
}

// Figures of a material that follow the windows (band, pilaster, steel in MaterialLook), as a brightness. Taken where
// the window bays are known already: 'side' is 0..1 across a bay (its window in the middle), 'bay' its width, 'fy'
// metres above the floor of the storey, 'pitch' the storey, 'sill' the sill of its windows, 'y' metres above the
// ground. A figure of brightness 1 draws nothing. Its periods are a bay and a storey, metres long, so it shows
// wherever the material does; the rivets fade with their own period (patternSeen).
const float PILASTER_HALF = ${PILASTER_HALF.toFixed(3)};
const float STEEL_HALF = ${STEEL_HALF.toFixed(3)};
const float RIVET_PITCH = ${RIVET_PITCH.toFixed(3)};

float wallFigure(vec4 c, float side, float bay, float fy, float pitch, float sill, float y, float mpp) {
  float aa = max(0.75 * mpp, 0.004);
  float joint = min(side, 1.0 - side) * bay; // metres to the nearest joint of two bays
  float storeyLine = min(fy, pitch - fy);    // metres to the nearest floor
  // School: a band from the floor up to just under the sills.
  float shade = mix(1.0, c.x, under(fy, sill - 0.2, aa));
  // Post office: light pilasters with a thin shadow at their edges.
  shade *= mix(1.0, c.y, under(joint, PILASTER_HALF, aa)) * (1.0 - 0.6 * (c.y - 1.0) * under(abs(joint - PILASTER_HALF), 0.03, aa));
  // Station: posts between the bays, a beam at every floor, a cross of braces under the windows, rivets.
  float low = max(sill - STEEL_HALF, 0.3);
  float brace = min(abs(side * low - fy), abs((1.0 - side) * low - fy)) * bay * inversesqrt(bay * bay + low * low);
  float steel = max(max(under(joint, STEEL_HALF, aa), under(storeyLine, STEEL_HALF, aa)), under(brace, STEEL_HALF * 0.8, aa) * under(fy, low, aa));
  // Rivets: small squares along the middle of beams and posts (too small to show their corners).
  float alongBeam = max(abs(fract(side * bay / RIVET_PITCH) - 0.5) * RIVET_PITCH, storeyLine);
  float alongPost = max(joint, abs(fract(y / RIVET_PITCH) - 0.5) * RIVET_PITCH);
  float rivet = under(min(alongBeam, alongPost), 0.03, aa);
  return shade * mix(1.0, c.z, steel) * (1.0 + (1.0 - c.z) * 0.9 * rivet * patternSeen(RIVET_PITCH, mpp));
}
`);
