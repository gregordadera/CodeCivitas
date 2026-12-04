/**
 * GLSL of the landscape between the cities and of the land abroad: the flat surfaces (forest, water, beach, sea,
 * roads, bridges, quay, lots, countries), everything that stands (mountains, lamps, boards, boats, warehouses,
 * cities in fog, border posts) and the fog. Written like `town-shaders.ts` for three.js `ShaderMaterial` on WebGL 2.
 *
 * - **Muted, and quiet.** Nothing here moves. Water has no waves: at a flat angle it takes the colour of the sky,
 *   which changes only when the camera does. The texture of forest and rock is one lookup into the noise the meadow
 *   uses.
 * - **Day, night, dusk.** The colours of the ground are themed uniforms that follow the appearance. At night the
 *   water mirrors a subdued sky and the few lamps are on. While a lens asks, everything steps back like the green
 *   of the city; only what warns (a way against the flow, a barrier that is down) keeps some of its colour.
 * - **Lowest graphics level** (`uPlain`): every kind is its colour with a plain edge. What a surface means stays:
 *   the stripes of a way against the flow, the bar across a closed pass, the colour of a package.
 * - **Haze.** What lies outside the land runs into the haze of the horizon with the land beyond the land.
 */

import { Ground, SurfaceFlag } from "../landscape.js";
import { NIGHT_TONE_GLSL } from "./dusk.js";
import { REST_DEPTH_GLSL } from "./rest-shaders.js";
import { BITS, COMMON_FRAGMENT } from "./shaders.js";

const KINDS = Object.entries(Ground)
  .map(([name, value]) => `const int K_${name.toUpperCase()} = ${value};`)
  .join("\n");
const FLAGS = Object.entries(SurfaceFlag)
  .map(([name, value]) => `const int F_${name.toUpperCase()} = ${value};`)
  .join("\n");

// ---------------------------------------------------------------------------------------------------------
// Surfaces: instanced flat quads, painted in the order of the instances without depth, after the plates of land
// and regions and before those of the cities.

export const LAND_SURFACE_VERTEX = /* glsl */ `
${BITS}
attribute vec4 aRect;  // min x, min z, width, depth
attribute vec4 aMeta;  // kind, orientation (1: its length runs along z; +2: counted against the axis), flags, param
attribute vec4 aExtra; // the lot a belt surrounds (x, z, width, depth), or the colour of a package lot
attribute float aState;

varying vec2 vLocal;       // metres: along its length from the start, across from the middle
varying vec2 vWorld;
varying vec3 vView;        // the distance is taken per pixel: a surface may be kilometres wide (the sea)
flat varying vec2 vSize;   // length, width
flat varying vec4 vMeta;
flat varying vec4 vExtra;
flat varying float vDim;

void main() {
  int state = int(aState + 0.5);
  if ((state & STATE_HIDDEN) != 0) {
    gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
    return;
  }
  vec2 q = position.xz + 0.5;
  vec2 m = q * aRect.zw;
  vec2 world = aRect.xy + m;
  vec4 view = viewMatrix * vec4(world.x, 0.0, world.y, 1.0);
  gl_Position = projectionMatrix * view;
  vec2 size = aRect.zw;
  if (mod(aMeta.y, 2.0) > 0.5) {
    m = m.yx;
    size = size.yx;
  }
  if (aMeta.y > 1.5) m.x = size.x - m.x;
  vLocal = vec2(m.x, m.y - 0.5 * size.y);
  vWorld = world;
  vSize = size;
  vView = view.xyz;
  vMeta = aMeta;
  vExtra = aExtra;
  vDim = (state & STATE_DIMMED) != 0 ? 1.0 : 0.0;
}
`;

export const LAND_SURFACE_FRAGMENT = /* glsl */ `
${COMMON_FRAGMENT}
${NIGHT_TONE_GLSL}
${KINDS}
${FLAGS}
uniform vec3 uForest;
uniform vec3 uScrub;
uniform vec3 uBank;
uniform vec3 uWater;
uniform vec3 uShallow;
uniform vec3 uSea;
uniform vec3 uSand;
uniform vec3 uRock;
uniform vec3 uRoad;
uniform vec3 uDeck;
uniform vec3 uMarking;
uniform vec3 uFerry;
uniform vec3 uWood;
uniform vec3 uWarn;
uniform vec3 uWarnCycle;
uniform vec3 uQuay;
uniform vec3 uPass;
uniform vec3 uCountry;
uniform vec3 uPlot;
uniform vec3 uBarrier;
uniform vec3 uBarrierWhite;
uniform vec3 uLand;      // the meadow
uniform vec3 uMuted;     // what a dimmed surface is mixed towards
uniform vec3 uOutline;
uniform vec3 uSheen;     // what water mirrors at a flat angle: the sky, subdued at night
uniform vec3 uWaterDusk;
uniform vec3 uGreenDusk;
uniform vec3 uStoneDusk;
uniform float uDusk;
uniform float uNight;
uniform float uFlat;     // 1 on the map from above
uniform float uPlain;    // 1 at the lowest graphics level: colours and plain edges only
uniform sampler2D uNoise;

varying vec2 vLocal;
varying vec2 vWorld;
varying vec3 vView;
flat varying vec2 vSize;
flat varying vec4 vMeta;
flat varying vec4 vExtra;
flat varying float vDim;

void main() {
  float vDistance = length(vView);
  int kind = int(vMeta.x + 0.5);
  int flags = int(vMeta.z + 0.5);
  float along = vLocal.x;
  float across = vLocal.y;
  float halfW = 0.5 * vSize.y;
  // Derivatives and lookups outside the branches.
  vec2 perPixel = fwidth(vWorld);
  float metresPerPixel = max(perPixel.x, perPixel.y);
  float dAlong = fwidth(along);
  float aa = max(0.08, metresPerPixel);
  float day = 1.0 - uDusk;
  float detail = 1.0 - uPlain;
  float near = 1.0 - smoothstep(0.5, 2.4, metresPerPixel);
  float edge = min(min(along, vSize.x - along), halfW - abs(across));
  // A way in a band: the side of this pixel lies inside the wide street.
  float openSide = (flags & (across < 0.0 ? F_OPENLOW : F_OPENHIGH)) != 0 ? 1.0 : 0.0;
  float patches = texture(uNoise, vWorld / 23.0).r;
  // The fine grain shows only from near; from afar the lookup is saved (most pixels of an overview).
  float grain = 0.5;
  if (near > 0.0 && uPlain < 0.5) grain = textureGrad(uNoise, vWorld / 5.0, dFdx(vWorld) / 5.0, dFdy(vWorld) / 5.0).r;

  vec3 color = uLand;
  vec3 dark = uStoneDusk;
  float haze = 0.0;
  float keep = 0.0; // share of its colour that stays while a lens asks

  if (kind == K_SCRUB) {
    color = uScrub;
    dark = uGreenDusk * 1.05;
  } else if (kind == K_FOREST) {
    // The floor of the forest: darker where the crowns are dense.
    color = uForest * (1.0 + ((patches - 0.5) * 0.16 + (grain - 0.5) * 0.14 * near) * day * detail);
    dark = uGreenDusk * 0.9;
  } else if (kind == K_BANK) {
    color = uBank;
    dark = uGreenDusk * 1.25;
  } else if (kind == K_WATER || kind == K_SEA) {
    vec3 water = kind == K_SEA ? uSea : uWater;
    water *= 1.0 + (patches - 0.5) * 0.05 * day * detail;
    if (kind == K_WATER) {
      // The bank towards the lot the water surrounds, and the shallows along it.
      vec2 q = abs(vWorld - (vExtra.xy + 0.5 * vExtra.zw)) - 0.5 * vExtra.zw;
      float fromLot = length(max(q, 0.0)) + min(max(q.x, q.y), 0.0);
      water = mix(water, uShallow, 0.5 * (1.0 - smoothstep(1.3, 4.5, fromLot)) * detail);
      water = mix(water, uBank, (1.0 - smoothstep(1.3 - aa, 1.3 + aa, fromLot)) * detail);
    } else {
      water = mix(mix(uShallow, water, smoothstep(0.0, 70.0, along)), water, uPlain);
      haze = 1.0;
    }
    // Calm water mirrors the sky where the view is flat. No waves: this changes only with the camera.
    vec3 toEye = normalize(cameraPosition - vec3(vWorld.x, 0.0, vWorld.y));
    float graze = pow(1.0 - clamp(toEye.y, 0.0, 1.0), 4.0) * (1.0 - uFlat) * detail;
    color = mix(water, uSheen, graze * 0.5);
    dark = uWaterDusk;
  } else if (kind == K_ROCK) {
    color = uRock * (1.0 + (patches - 0.5) * 0.1 * day * detail);
  } else if (kind == K_BEACH) {
    // From the land to the sea: dune grass, sand, wet sand, the first water. The waterline wanders a little.
    float t = along / vSize.x + (patches - 0.5) * 0.14 * detail;
    color = mix(uLand, uSand, smoothstep(0.0, 0.3, t));
    color = mix(color, mix(uSand, uShallow, 0.5), smoothstep(0.74, 0.8, t) * detail);
    color = mix(color, uShallow, smoothstep(0.88, 0.91, t) * detail);
    dark = uStoneDusk * 1.1;
    haze = 1.0;
  } else if (kind == K_ROAD) {
    color = uRoad * (1.0 + (grain - 0.5) * 0.06 * day * detail);
    // A part of a way: its markings run on from where it starts along the way. No side line on a side inside a band.
    along += vExtra.x;
    float side = (1.0 - smoothstep(0.09, 0.09 + aa, abs(abs(across) - (halfW - 0.45)))) * (1.0 - openSide);
    float centre = (flags & F_NARROW) != 0 ? 0.0 : (1.0 - smoothstep(0.09, 0.09 + aa, abs(across))) * step(fract(along / 6.0), 0.5);
    color = mix(color, uMarking, max(0.7 * side, centre) * 0.7 * near * detail * (1.0 - 0.8 * uDusk));
  } else if (kind == K_DECK) {
    color = uDeck * (1.0 + (grain - 0.5) * 0.05 * day * detail);
    along += vExtra.x;
    // A kerb along both sides (not on a side inside a band), and joints across.
    color *= 1.0 - 0.13 * smoothstep(halfW - 0.75 - aa, halfW - 0.75 + aa, abs(across)) * (1.0 - openSide);
    color *= 1.0 - 0.08 * gridLineW(along / 8.0, dAlong / 8.0) * detail * day;
  } else if (kind == K_FERRYLINE) {
    // The route of a ferry: a dashed line on the water, nothing else.
    float dash = max(step(fract(along / 4.0), 0.45), smoothstep(1.0, 2.0, metresPerPixel));
    float line = max(1.0 - smoothstep(0.3, 0.3 + aa, abs(across)), 0.7 * (1.0 - smoothstep(0.5 * metresPerPixel, metresPerPixel, abs(across))));
    if (line * dash < 0.35) discard;
    color = uFerry;
    dark = uWaterDusk * 2.2;
  } else if (kind == K_PLANKS) {
    color = uWood * (1.0 - 0.12 * gridLineW(along / 0.7, dAlong / 0.7) * detail * day);
    color *= 1.0 - 0.14 * smoothstep(halfW - 0.3 - aa, halfW - 0.3 + aa, abs(across));
  } else if (kind == K_QUAY) {
    color = uQuay * (1.0 + (grain - 0.5) * 0.05 * day * detail);
    if (metresPerPixel < 0.6) color *= 1.0 - 0.05 * max(gridLineW(vWorld.x / 4.0, perPixel.x / 4.0), gridLineW(vWorld.y / 4.0, perPixel.y / 4.0)) * day * detail;
    color *= 1.0 - 0.17 * (1.0 - smoothstep(0.9 - aa, 0.9 + aa, edge));
    haze = 1.0;
  } else if (kind == K_LOT) {
    // The lot of a package: its foundation under a warehouse or a stack; at the lowest level the package itself.
    vec3 own = nightTone(vExtra.rgb);
    color = mix(uQuay * 0.92, own, uPlain);
    color *= 1.0 - 0.18 * (1.0 - smoothstep(0.25, 0.25 + aa, edge));
    if ((flags & F_DRIFT) != 0) {
      // More than one version in use: stripes in the colour of the mark.
      float stripe = step(fract((vWorld.x + vWorld.y) / 1.8), 0.34) * uPlain;
      color = mix(color, uWarn, stripe);
      keep = 0.4 * stripe;
    }
    haze = 1.0;
  } else if (kind == K_COUNTRY || kind == K_PLOT) {
    bool plot = kind == K_PLOT;
    color = mix(plot ? uPlot : uCountry, uFogColor, plot ? 0.3 : 0.22) * (1.0 + (patches - 0.5) * 0.06 * day * detail);
    float alongEdge = min(along, vSize.x - along) < halfW - abs(across) ? across : along;
    float line = 1.0 - smoothstep(0.45, 0.45 + aa, edge);
    // A country has a dashed border. A plot has a solid one; dashed if the file was not checked or is missing.
    bool dashed = !plot || (flags & (F_MISSING | F_NOTCHECKED)) != 0;
    if (dashed) line *= step(fract(alongEdge / ((flags & F_NOTCHECKED) != 0 ? 2.4 : 5.0)), 0.55);
    color = mix(color, uOutline, 0.5 * line);
    if ((flags & F_MISSING) != 0 && metresPerPixel < 1.6) {
      // Nothing was found here: crossed out.
      float cross_ = max(1.0 - smoothstep(0.1, 0.1 + aa, abs(fract((vWorld.x + vWorld.y) / 7.0) - 0.5) * 7.0), 1.0 - smoothstep(0.1, 0.1 + aa, abs(fract((vWorld.x - vWorld.y) / 7.0) - 0.5) * 7.0));
      color = mix(color, uOutline, 0.3 * cross_);
    }
    dark = uStoneDusk * 0.85;
    haze = 1.0;
  } else if (kind == K_PASS) {
    // The floor of a pass: a gravel road, with rock to both sides where the pass is wider than the road.
    color = uPass * (1.0 + (grain - 0.5) * 0.1 * day * detail);
    color *= 1.0 - 0.07 * (1.0 - smoothstep(0.3, 0.3 + aa, abs(abs(across) - 0.9))) * near * detail;
    color = mix(color, uRock, smoothstep(2.0 - aa, 2.0 + aa, abs(across)));
    if ((flags & F_CLOSED) != 0 && vMeta.w >= 0.0) {
      // The barrier is down. Where no barrier stands (lowest level) a red and white bar lies across the road.
      float bar = (1.0 - smoothstep(0.5, 0.5 + aa, abs(along - vMeta.w))) * (1.0 - smoothstep(2.6, 2.6 + aa, abs(across))) * uPlain;
      color = mix(color, mix(uBarrier, uBarrierWhite, step(0.5, fract(across / 1.3))), bar);
      keep = 0.6 * bar;
    }
    haze = 1.0;
  }

  if ((flags & (F_AGAINST | F_CYCLE)) != 0 && (kind == K_ROAD || kind == K_DECK || kind == K_PLANKS)) {
    // Against the flow: diagonal stripes along both edges. Inside a cycle: the stripes cross.
    float band = smoothstep(halfW - 1.25 - aa, halfW - 1.25 + aa, abs(across));
    float stripe = step(fract((along + abs(across)) / 2.4), 0.5);
    if ((flags & F_CYCLE) != 0) stripe = max(stripe, step(fract((along - abs(across)) / 2.4), 0.5));
    // From afar the stripes are finer than a pixel: the band then takes their mean.
    float fill = mix(stripe, 0.6, smoothstep(0.7, 2.2, metresPerPixel));
    color = mix(color, (flags & F_CYCLE) != 0 ? uWarnCycle : uWarn, band * fill);
    keep = max(keep, 0.45 * band * fill);
  }

  color = mix(color, uMuted, 0.65 * vDim);
  color = mix(color, dark, uDusk * (1.0 - keep));
  float fog = smoothstep(uFogNear, uFogFar, vDistance) * 0.55;
  if (haze > 0.5) fog = max(fog, smoothstep(uFogNear, uFogFar * 0.7, vDistance));
  gl_FragColor = vec4(mix(color, uFogColor, fog), 1.0);
}
`;

// ---------------------------------------------------------------------------------------------------------
// What stands: mountains, lamps, walls, boards, boats, warehouses, cities in fog, border posts, as one mesh in
// world space. Lit like the trees and cars of the city, from the surface on screen.

export const LAND_SOLID_VERTEX = /* glsl */ `
${NIGHT_TONE_GLSL}
attribute vec3 aColor;
attribute vec4 aLook; // glow, fog, haze, ghost (low seven bits) and warning (top bit); bytes as 0 .. 1

uniform vec3 uSilhouette;
uniform vec3 uFogColor;
uniform float uDusk;
uniform float uNight;

varying vec3 vView;
flat varying vec3 vColor;
flat varying vec3 vLook; // lit, haze, ghost

void main() {
  vec4 view = viewMatrix * vec4(position, 1.0);
  gl_Position = projectionMatrix * view;
  vView = view.xyz;
  float last = aLook.w * 255.0;
  float warn = step(127.5, last);
  float ghost = (last - 128.0 * warn) / 127.0;
  // At night the landscape steps back behind the city: its rock and its halls are darker than the buildings.
  vec3 color = mix(nightTone(aColor) * (1.0 - 0.45 * uNight), uFogColor, aLook.y * 0.75);
  color = mix(color, uSilhouette, uDusk * (1.0 - 0.5 * warn));
  // A lamp is on at night, and dimmed while a lens asks.
  float lit = aLook.x * max(uNight, uDusk) * (1.0 - 0.55 * uDusk);
  vColor = mix(color, aColor, lit);
  vLook = vec3(lit, aLook.z, ghost);
}
`;

export const LAND_SOLID_FRAGMENT = /* glsl */ `
${COMMON_FRAGMENT}
uniform vec3 uLightDir;
uniform float uDusk;

varying vec3 vView;
flat varying vec3 vColor;
flat varying vec3 vLook;

void main() {
  // Undetermined: only a share of its pixels, in a fixed pattern, so it needs no blending and no sorting.
  if (vLook.z > 0.004) {
    float pattern = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715))));
    if (pattern < vLook.z) discard;
  }
  vec3 normal = normalize(transpose(mat3(viewMatrix)) * normalize(cross(dFdx(vView), dFdy(vView))));
  float light = 0.56 + 0.44 * (0.5 + 0.5 * dot(normal, uLightDir));
  float shade = mix(mix(light, 0.7 + 0.3 * light, uDusk), 1.0, vLook.x);
  float distance_ = length(vView);
  float fog = smoothstep(uFogNear, uFogFar, distance_) * 0.55;
  if (vLook.y > 0.5) fog = max(fog, smoothstep(uFogNear, uFogFar * 0.7, distance_));
  gl_FragColor = vec4(mix(vColor * shade, uFogColor, fog), 1.0);
}
`;

// ---------------------------------------------------------------------------------------------------------
// Fog: a few soft layers above what is not known. They lie still; their pattern is fixed in the world.

export const LAND_FOG_VERTEX = /* glsl */ `
${BITS}
attribute vec4 aRect; // min x, min z, width, depth
attribute vec4 aFog;  // height, strength, shift of the pattern, state of the city it lies over

varying vec2 vLocal;
varying vec2 vWorld;
varying float vDistance;
flat varying vec2 vSize;
flat varying vec2 vFog; // strength, shift

void main() {
  int state = int(aFog.w + 0.5);
  if ((state & STATE_HIDDEN) != 0) {
    gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
    return;
  }
  vec2 q = position.xz + 0.5;
  vLocal = q * aRect.zw;
  vWorld = aRect.xy + vLocal;
  vec4 view = viewMatrix * vec4(vWorld.x, aFog.x, vWorld.y, 1.0);
  gl_Position = projectionMatrix * view;
  vSize = aRect.zw;
  vDistance = length(view.xyz);
  vFog = aFog.yz;
}
`;

export const LAND_FOG_FRAGMENT = /* glsl */ `
${COMMON_FRAGMENT}
${REST_DEPTH_GLSL}
uniform vec3 uFog;
uniform vec3 uFogDusk;
uniform float uDusk;
uniform sampler2D uNoise;

varying vec2 vLocal;
varying vec2 vWorld;
varying float vDistance;
flat varying vec2 vSize;
flat varying vec2 vFog;

void main() {
  restDepth();
  float edge = min(min(vLocal.x, vSize.x - vLocal.x), min(vLocal.y, vSize.y - vLocal.y));
  float soft = smoothstep(0.0, min(8.0, 0.3 * min(vSize.x, vSize.y)), edge);
  float wisps = 0.6 * texture(uNoise, vWorld / 31.0 + vFog.y).r + 0.4 * texture(uNoise, vWorld / 11.0 - 1.7 * vFog.y).r;
  float alpha = vFog.x * soft * smoothstep(0.2, 0.75, wisps + 0.12) * (1.0 - 0.5 * uDusk);
  if (alpha < 0.004) discard;
  vec3 color = mix(uFog, uFogDusk, uDusk);
  float haze = max(smoothstep(uFogNear, uFogFar, vDistance) * 0.55, smoothstep(uFogNear, uFogFar * 0.7, vDistance));
  gl_FragColor = vec4(mix(color, uFogColor, haze), alpha);
}
`;
