/**
 * GLSL of the townscape around the buildings: the sky, the green and the squares on the ground, and what stands
 * around (trees, people, cars). Written like `shaders.ts` for three.js `ShaderMaterial` on WebGL 2.
 *
 * None of it is lit by anything but the one light of the day view, and all of it steps back at dusk: the lens
 * then asks a question, and only the data glows. At night the ground takes the night colours of the
 * theme (the uniforms follow the appearance), and trees, people and cars are graded like the buildings.
 */

import { FLOW_COLORS, FLOW_FADE, STRIDE, VANS_IN_TEN } from "../life-motion.js";
import { CAR_PARK_GLSL } from "./car-park-shaders.js";
import { NIGHT_TONE_GLSL } from "./dusk.js";
import { GROUND_DETAIL_GLSL } from "./ground-shaders.js";
import { PARK_GROUND_GLSL } from "./park-shaders.js";
import { REST_DEPTH_GLSL } from "./rest-shaders.js";
import { BITS, COMMON_FRAGMENT } from "./shaders.js";

// ---------------------------------------------------------------------------------------------------------
// Sky: one triangle over the whole view at the far plane, drawn after everything that stands and before the ground
// (ground-order.ts). The colour runs from the horizon (the fog colour, so the land fades into it) to a soft blue
// overhead.

export const SKY_VERTEX = /* glsl */ `
varying vec3 vDirection; // world space, not normalised

void main() {
  gl_Position = vec4(position.xy, 1.0, 1.0);
  vec4 eye = inverse(projectionMatrix) * vec4(position.xy, 1.0, 1.0);
  vDirection = transpose(mat3(viewMatrix)) * (eye.xyz / eye.w);
}
`;

export const SKY_FRAGMENT = /* glsl */ `
uniform vec3 uFogColor; // the horizon
uniform vec3 uSkyTop;
uniform vec3 uSkyTopDusk;
uniform float uDusk;

varying vec3 vDirection;

void main() {
  float up = normalize(vDirection).y;
  vec3 top = mix(uSkyTop, uSkyTopDusk, uDusk);
  gl_FragColor = vec4(mix(uFogColor, top, smoothstep(0.0, 0.6, up)), 1.0);
}
`;

// ---------------------------------------------------------------------------------------------------------
// Decor: rectangles on the ground with a meaning (render/greens.ts), in one instanced draw call after the plates.
//   0 park        free building land in a district: green, with paths
//   1 meadow      free building land in a city: lighter green
//   2 plaza       the square around a landmark: stone
//   3 brownfield  the lot of a removed type: gravel
//   4 car park    one end of a meadow of a city other projects depend on: asphalt with marked bays
//                 (render/car-parks.ts, car-park-shaders.ts)
// A park, and the meadow that is the city park, has a style (render/park-kinds.ts): its ground is painted by
// parkGround (park-shaders.ts), in the same draw call.
// From close by (ground-shaders.ts; decoration, not on the lowest graphics level and not under a lens) the
// lawn has tufts of grass and small flowers, and a square is laid with blocks in a herringbone.

export const DECOR_VERTEX = /* glsl */ `
${BITS}
attribute vec4 dLot;  // min x, min z, width, depth
attribute vec4 dMeta; // decor kind, state of the node it belongs to, park style (0 none), side of the road of a car park

uniform vec3 uPark;
uniform vec3 uCityGreen;
uniform vec3 uPlaza;
uniform vec3 uGravel;
uniform vec3 uLot;
uniform vec3 uMuted;
uniform vec3 uGreenDusk;
uniform vec3 uStoneDusk;
uniform float uDusk;

varying vec2 vLocal;
varying vec2 vWorld;
varying float vDistance;
flat varying vec2 vSize;
flat varying vec3 vColor;
flat varying float vKind;
flat varying float vStyle;
flat varying float vSide;
flat varying vec3 vGrass; // the lawn of a park with a style (the asphalt of a car park), before dimming and dusk
flat varying float vMute; // how far a dimmed park is mixed towards the muted ground

void main() {
  int kind = int(dMeta.x + 0.5);
  int state = int(dMeta.y + 0.5);
  if ((state & STATE_HIDDEN) != 0) {
    gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
    return;
  }
  vec2 q = position.xz + 0.5;
  vec4 view = viewMatrix * vec4(dLot.x + q.x * dLot.z, 0.0, dLot.y + q.y * dLot.w, 1.0);
  gl_Position = projectionMatrix * view;
  vLocal = q * dLot.zw;
  vWorld = dLot.xy + vLocal;
  vSize = dLot.zw;
  vDistance = length(view.xyz);
  vKind = dMeta.x;
  vStyle = dMeta.z;
  vSide = dMeta.w;

  vec3 color = kind == 0 ? uPark : kind == 1 ? uCityGreen : kind == 2 ? uPlaza : kind == 4 ? uLot : uGravel;
  vGrass = color;
  vMute = (state & STATE_DIMMED) != 0 ? 0.65 : 0.0;
  if ((state & STATE_DIMMED) != 0) color = mix(color, uMuted, 0.65);
  vec3 night = kind < 2 ? uGreenDusk : kind == 4 ? uStoneDusk * 0.82 : uStoneDusk;
  if ((state & STATE_DIMMED) != 0) night *= 0.7;
  vColor = mix(color, night, uDusk);
}
`;

export const DECOR_FRAGMENT = /* glsl */ `
${COMMON_FRAGMENT}
${PARK_GROUND_GLSL}
${CAR_PARK_GLSL}
uniform float uDusk;
${GROUND_DETAIL_GLSL}
uniform vec3 uMuted;
uniform sampler2D uNoise; // smooth noise that tiles, see theme.ts

varying vec2 vLocal;
varying vec2 vWorld;
varying float vDistance;
flat varying vec2 vSize;
flat varying vec3 vColor;
flat varying float vKind;
flat varying float vStyle;
flat varying float vSide;
flat varying vec3 vGrass;
flat varying float vMute;

void main() {
  int kind = int(vKind + 0.5);
  int style = int(vStyle + 0.5);
  float edge = min(min(vLocal.x, vSize.x - vLocal.x), min(vLocal.y, vSize.y - vLocal.y));
  vec2 perPixel = fwidth(vLocal);
  float metresPerPixel = max(perPixel.x, perPixel.y);
  float aa = max(0.1, metresPerPixel);
  float day = 1.0 - uDusk;
  float near = 1.0 - smoothstep(0.5, 2.0, metresPerPixel);
  float pixelArea = groundArea(vLocal);
  float grassy = grassSeen(metresPerPixel);
  vec3 color = vColor;
  // One lookup for all kinds, outside the branches; grass uses it softly, gravel as grain.
  float noise = texture(uNoise, vWorld / (kind <= 1 ? 40.0 : 5.0)).r;

  if (kind == 4) {
    // A car park: its rows in the frame of the side its aisles open to (0 north, 1 east, 2 south, 3 west). Dimmed
    // with its city; under a lens it steps back to dark stone like every other ground.
    int side = int(vSide + 0.5);
    bool alongX = side == 0 || side == 2;
    vec2 st = alongX ? vec2(vLocal.x, side == 0 ? vLocal.y : vSize.y - vLocal.y) : vec2(vLocal.y, side == 3 ? vLocal.x : vSize.x - vLocal.x);
    pkAa = max(0.03, metresPerPixel * 0.7);
    float grain = textureLod(uNoise, vWorld / 1.9, log2(max(metresPerPixel / 0.03, 1.0))).r;
    vec3 lot = carPark(vGrass, st, alongX ? vSize : vSize.yx, alongX ? perPixel : perPixel.yx, side < 2 ? -1.0 : 1.0, mix(0.5, grain, pavingSeen(pixelArea)), day);
    lot = mix(lot, uMuted, vMute);
    color = mix(lot, vColor, uDusk);
  } else if (style > 0) {
    // A kind of park: its own ground in the frame of its long side, dimmed with its district, and at dusk it
    // steps back to the plain dark green like every other ground.
    bool swapAxes = vSize.y > vSize.x;
    vec2 p = vLocal - vSize * 0.5;
    vec2 q = swapAxes ? p.yx : p;
    vec2 h = (swapAxes ? vSize.yx : vSize) * 0.5;
    pkAa = max(0.04, metresPerPixel * 0.7);
    float fine = 1.0 - smoothstep(0.12, 0.45, metresPerPixel);
    float mid = 1.0 - smoothstep(0.8, 2.5, metresPerPixel);
    vec3 grass = vGrass * (1.0 + (noise - 0.5) * 0.1);
    if (grassy > 0.0) grass = lawn(grass, vWorld, pixelArea, metresPerPixel, grassy);
    vec3 park = parkGround(style, q, h, grass, noise, fine, mid, metresPerPixel);
    park = mix(park, uMuted, vMute);
    color = mix(park, vColor, uDusk);
  } else if (kind <= 1) {
    // Grass: soft patches; a park also has a hedge along its border and paths through its middle.
    color *= 1.0 + (noise - 0.5) * 0.1 * day;
    if (grassy > 0.0) color = lawn(color, vWorld, pixelArea, metresPerPixel, grassy);
    if (kind == 0) {
      color *= 1.0 - 0.14 * (1.0 - smoothstep(0.5, 0.5 + aa, edge)) * near;
      float along = vSize.x >= vSize.y ? abs(vLocal.y - vSize.y * 0.5) : abs(vLocal.x - vSize.x * 0.5);
      float across = vSize.x >= vSize.y ? abs(vLocal.x - vSize.x * 0.5) : abs(vLocal.y - vSize.y * 0.5);
      float path = 1.0 - smoothstep(0.7 - aa, 0.7 + aa, along);
      // A park that is wide both ways gets a second path across.
      if (min(vSize.x, vSize.y) > 12.0) path = max(path, 1.0 - smoothstep(0.7 - aa, 0.7 + aa, across));
      color = mix(color, uPath, path * 0.85 * day * (1.0 - smoothstep(1.0, 3.0, metresPerPixel)));
    }
  } else if (kind == 2) {
    // Plaza: slabs, and a darker rim.
    color *= 1.0 - 0.1 * (1.0 - smoothstep(0.3, 0.3 + aa, edge));
    float paved = pavingSeen(pixelArea);
    if (metresPerPixel < 0.35 && paved < 1.0) color *= 1.0 - 0.06 * max(gridLineW(vWorld.x / 1.5, perPixel.x / 1.5), gridLineW(vWorld.y / 1.5, perPixel.y / 1.5)) * day * (1.0 - paved);
    if (paved > 0.0) color *= mix(1.0, setts(vWorld, perPixel, metresPerPixel), paved);
  } else {
    // Brownfield: gravel, with what is left of the foundation as a line.
    color *= 1.0 + (noise - 0.5) * 0.2 * day;
    color *= 1.0 - 0.2 * (1.0 - smoothstep(0.0, aa, abs(edge - 0.45) - 0.12));
  }

  gl_FragColor = vec4(applyFog(color, vDistance), 1.0);
}
`;

// ---------------------------------------------------------------------------------------------------------
// Contact shadow: a soft dark rim on the ground around every building of a near tile. It is not a cast shadow
// (nothing moves with the light) but the ambient occlusion an architecture model has at the foot of its blocks;
// it leans a little away from the light so the city has one direction of light.

export const SHADOW_VERTEX = /* glsl */ `
${BITS}
attribute vec4 iLot;     // centre x, centre z, width, depth
attribute float iHeight;
attribute vec4 iMeta;    // roof shape, flags, state, opened
attribute float iGrow;

uniform float uGrowTime;
uniform float uGrowRise;
uniform vec3 uLightDir;

varying vec2 vLocal;      // metres from the centre of the footprint, with the lean taken out
flat varying vec3 vShape; // half width, half depth, reach of the shadow in metres

void main() {
  int flags = int(iMeta.y + 0.5);
  int state = int(iMeta.z + 0.5);
  float grow = clamp((uGrowTime - iGrow) / uGrowRise, 0.0, 1.0);
  if ((state & (STATE_HIDDEN | STATE_DIMMED)) != 0 || (flags & FLAG_NOT_ANALYZED) != 0 || grow <= 0.0) {
    gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
    return;
  }
  float h = iHeight * grow;
  float reach = clamp(0.3 * h, 1.0, 3.4);
  vec2 lean = -normalize(uLightDir.xz) * reach * 0.22;
  vec2 half_ = iLot.zw * 0.5;
  vec2 corner = position.xz * 2.0 * (half_ + reach);
  vec4 view = viewMatrix * vec4(iLot.x + corner.x + lean.x, 0.0, iLot.y + corner.y + lean.y, 1.0);
  gl_Position = projectionMatrix * view;
  vLocal = corner;
  vShape = vec3(half_, reach);
}
`;

export const SHADOW_FRAGMENT = /* glsl */ `
uniform vec3 uShadow;
uniform float uDusk;
uniform float uFlat;

varying vec2 vLocal;
flat varying vec3 vShape;

void main() {
  vec2 outside = max(abs(vLocal) - vShape.xy, 0.0);
  float falloff = 1.0 - clamp(length(outside) / vShape.z, 0.0, 1.0);
  float alpha = 0.4 * falloff * falloff * (1.0 - uDusk) * (1.0 - 0.6 * uFlat);
  if (alpha < 0.004) discard;
  gl_FragColor = vec4(uShadow, alpha);
}
`;

// ---------------------------------------------------------------------------------------------------------
// Life: trees, people and cars as instances of three small meshes (render/scatter.ts decides where they are,
// render/life-motion.ts how they move).
//
// - 'aPart' picks the colour of a vertex: 0 the colour of the instance, 1 and 2 the two fixed colours of the
//   layer (trunk, skin, glass).
// - 'aShape' is where the vertex moves for the second variant of the instance (a pointed crown, a van).
// - 'iMotionA' and 'iMotionB' are the eight numbers of its motion; 'uClock' is the time the figures were seen
//   moving. The vertex shader turns both into a place: the same steps as `motionAt` in life-motion.ts, keep both
//   in step. Nothing moves on the processor; the clock stands while nothing moving is seen.
// - 'uStill' is 1 where nothing moves for good (`lifeStands`); a car then stands 'iStill' metres further along its
//   path, so the cars of a group stand far apart and no group reads as a queue.
// - 'uShow' is 0 where a layer has to step back (people and cars at dusk); the instances shrink away with it.

export const LIFE_VERTEX = /* glsl */ `
${BITS}
${NIGHT_TONE_GLSL}
attribute float aPart;
attribute vec3 aShape;
attribute vec4 iPlace;   // x, z, heading in radians (0 faces +z), size
attribute vec4 iLook;    // red, green, blue, variant (0, or 1 as the smallest byte value)
attribute vec4 iMotionA; // kind (0 still, 1 walk, 2 flow, 3 loop) and the next three numbers of its motion
attribute vec4 iMotionB; // the last four numbers of its motion
attribute float iStill;  // metres it stands further along its path while nothing moves
attribute float iState;

uniform float uClock;
uniform float uStill;  // 1 where nothing moves for good
uniform float uShow;
uniform float uStep;   // bob of a walking figure in metres; 0 for trees and cars
uniform vec3 uSecond;
uniform vec3 uThird;
uniform vec3 uMuted;
uniform vec3 uSilhouette; // what is left of it at dusk
uniform float uDusk;
uniform vec3 uCarColors[${FLOW_COLORS}]; // the colours a car of a flow chooses from

varying vec3 vView;
flat varying vec3 vColor;

const float PI = 3.14159265;
const float STRIDE = ${STRIDE.toFixed(3)};
const float FLOW_FADE = ${FLOW_FADE.toFixed(3)};

// carHash in life-motion.ts.
uint carHash(int car, int seed) {
  uint h = (uint(car) * 0x27d4eb2du) ^ (uint(seed) * 0x165667b1u);
  h = (h ^ (h >> 15u)) * 0x2c1b3c6du;
  h ^= h >> 12u;
  return h;
}

// loopPoint in life-motion.ts: x, z and heading s metres along the rounded rectangle 'rect' (x0, z0, x1, z1).
vec3 loopPoint(vec4 rect, float r, float s) {
  float a = rect.z - rect.x - 2.0 * r;
  float b = rect.w - rect.y - 2.0 * r;
  float arc = PI * r * 0.5;
  float rest = mod(s, 2.0 * a + 2.0 * b + 4.0 * arc);
  for (int q = 0; q < 4; q++) {
    vec2 start;
    vec2 dir;
    vec2 centre;
    float side;
    if (q == 0) { start = vec2(rect.x + r, rect.y); dir = vec2(1.0, 0.0); side = a; centre = vec2(rect.z - r, rect.y + r); }
    else if (q == 1) { start = vec2(rect.z, rect.y + r); dir = vec2(0.0, 1.0); side = b; centre = vec2(rect.z - r, rect.w - r); }
    else if (q == 2) { start = vec2(rect.z - r, rect.w); dir = vec2(-1.0, 0.0); side = a; centre = vec2(rect.x + r, rect.w - r); }
    else { start = vec2(rect.x, rect.w - r); dir = vec2(0.0, -1.0); side = b; centre = vec2(rect.x + r, rect.y + r); }
    float heading = PI * 0.5 - float(q) * PI * 0.5;
    if (rest < side) return vec3(start + dir * rest, heading);
    rest -= side;
    if (rest < arc || q == 3) {
      float h = heading - min(rest, arc) / arc * PI * 0.5;
      return vec3(centre.x + cos(h) * r, centre.y - sin(h) * r, h);
    }
    rest -= arc;
  }
  return vec3(rect.x + r, rect.y, PI * 0.5);
}

void main() {
  int state = int(iState + 0.5);
  float show = (state & (STATE_HIDDEN | STATE_DIMMED)) != 0 ? 0.0 : uShow;
  if (show <= 0.001) {
    gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
    return;
  }
  int kind = int(iMotionA.x + 0.5);
  vec2 at = iPlace.xy;
  float heading = iPlace.z;
  float scale = show;
  float stride = 0.0;
  vec3 look = iLook.rgb;
  float variant = iLook.a;
  if (kind == 1) {
    // Walk: to and fro along +x, with a rest at each end.
    float span = iMotionA.y;
    float walk = max(span / iMotionA.z, 0.01);
    float pause = iMotionB.x;
    float tau = mod(uClock + iMotionA.w, 2.0 * walk + 2.0 * pause);
    float u = 0.0;
    float dir = -1.0;
    float walking = 0.0;
    if (tau < walk) { u = tau / walk; dir = 1.0; walking = 1.0; }
    else if (tau < walk + pause) { u = 1.0; dir = 1.0; }
    else if (tau < 2.0 * walk + pause) { u = 1.0 - (tau - walk - pause) / walk; walking = 1.0; }
    at.x += span * u;
    heading = dir * PI * 0.5;
    stride = walking * span * (dir > 0.0 ? u : 1.0 - u);
  } else if (kind == 2) {
    // Flow: one of n cars on a lattice that runs through the stretch; drawn while it is on it.
    float len = iMotionA.y;
    float spacing = iMotionA.z;
    float n = iMotionA.w;
    float period = n * spacing;
    float run = iMotionB.x + iMotionB.y * uClock + uStill * iStill;
    float wraps = floor(run / period);
    float s = run - wraps * period;
    int flags = int(iMotionB.z + 0.5);
    float seen = s <= len ? 1.0 : 0.0;
    if ((flags & 1) != 0) seen = min(seen, smoothstep(0.0, FLOW_FADE, s));
    if ((flags & 2) != 0) seen = min(seen, smoothstep(0.0, FLOW_FADE, len - s));
    // A car that stands is there or not, never half grown.
    if (uStill > 0.5) seen = step(0.5, seen);
    scale *= seen;
    at += vec2(sin(heading), cos(heading)) * s;
    // The car keeps its colour from one stretch to the next: it is chosen by the car, not by the instance.
    uint h = carHash(int(iMotionB.w - wraps * n), flags >> 2);
    look = uCarColors[int(h % ${FLOW_COLORS}u)];
    variant = (h >> 8u) % 10u < ${VANS_IN_TEN}u ? 1.0 : 0.0;
  } else if (kind == 3) {
    // Loop: round the ring road; a negative speed drives the other way round.
    vec3 q = loopPoint(vec4(iMotionA.yzw, iMotionB.x), iMotionB.w, iMotionB.y + iMotionB.z * uClock + uStill * iStill);
    at = q.xy;
    heading = iMotionB.z < 0.0 ? q.z + PI : q.z;
  }
  if (scale <= 0.001) {
    gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
    return;
  }
  vec3 p = (position + aShape * step(0.002, variant)) * iPlace.w * scale;
  float s = sin(heading);
  float c = cos(heading);
  p = vec3(p.x * c + p.z * s, p.y, -p.x * s + p.z * c);
  // Walking: a small bob with every step.
  p.y += uStep * abs(sin(stride * PI / STRIDE));
  vec4 view = viewMatrix * vec4(at.x + p.x, p.y, at.y + p.z, 1.0);
  gl_Position = projectionMatrix * view;
  vView = view.xyz;
  vec3 color = aPart < 0.5 ? look : aPart < 1.5 ? uSecond : uThird;
  // At night everything keeps its colour and loses its light, like the buildings it stands in front of.
  vColor = mix(nightTone(color), uSilhouette, uDusk);
}
`;

export const LIFE_FRAGMENT = /* glsl */ `
${COMMON_FRAGMENT}
${REST_DEPTH_GLSL}
uniform vec3 uLightDir;
uniform float uDusk;

varying vec3 vView;
flat varying vec3 vColor;

void main() {
  restDepth();
  vec3 normal = normalize(transpose(mat3(viewMatrix)) * normalize(cross(dFdx(vView), dFdy(vView))));
  float light = 0.56 + 0.44 * (0.5 + 0.5 * dot(normal, uLightDir));
  gl_FragColor = vec4(applyFog(vColor * mix(light, 0.7 + 0.3 * light, uDusk), length(vView)), 1.0);
}
`;
