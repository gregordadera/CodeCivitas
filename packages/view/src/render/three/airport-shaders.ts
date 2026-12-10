/**
 * GLSL of the airport in the land beyond the land: its flat surfaces with their markings and lights, the boxes of
 * terminal and tower, the aircraft and their shadows. Written like `town-shaders.ts` for three.js `ShaderMaterial`
 * on WebGL 2.
 *
 * - **Day, night, dusk.** By day the airport is quiet: pale markings, lamps as small dark dots. At night the lamps
 *   along runway and taxiway are on and the apron is a little lighter than the land. While a lens asks (dusk) the
 *   airport steps back like the green: dark surfaces, the lamps dimmed, so the data of the lens leads.
 * - **Working.** `uGlow` holds one value per stand, one for the tower and one per pad of the small aircraft,
 *   0 .. 1: how much the light of an agent that works, or of a tool call that runs, is on. The renderer moves it
 *   slowly; nothing here blinks.
 * - **Haze.** The airport stands on the land beyond the land, which runs into the haze of the horizon; everything
 *   here fades with it (`airportHaze`), or the airport would stand out of the haze from far away.
 */

import { NIGHT_TONE_GLSL } from "./dusk.js";
import { COMMON_FRAGMENT } from "./shaders.js";

/** Number of lights: one per stand, the tower, and one per pad. Must match `AIRPORT_STANDS + 1 + AIRPORT_PADS`. */
export const AIRPORT_LIGHTS = 10;

const HAZE = /* glsl */ `
vec3 airportHaze(vec3 color, float distance) {
  float fog = max(smoothstep(uFogNear, uFogFar, distance) * 0.55, smoothstep(uFogNear, uFogFar * 0.7, distance));
  return mix(color, uFogColor, fog);
}
`;

// ---------------------------------------------------------------------------------------------------------
// Surfaces: runway, taxiway, apron and the stands as instanced flat quads, painted in the order of the instances
// without depth, after the plates of the land.
//   0 runway   asphalt, centre line, threshold bars, lamps along both edges
//   1 taxiway  asphalt, yellow centre line, small blue lamps
//   2 apron    concrete slabs
//   3 stand    the apron again, with the line an aircraft follows to its place and the light of the agent
//   4 pad      the apron again, with the outline of the place of a small aircraft and the light of its tool calls

export const AIRFIELD_VERTEX = /* glsl */ `
attribute vec4 aRect; // min x, min z, width, depth
attribute vec4 aMeta; // kind, axis of its length (0 x, 1 z), 1 if counted against the axis, entry of uGlow

uniform vec3 uRunway;
uniform vec3 uTaxiway;
uniform vec3 uApron;
uniform vec3 uStoneDusk;
uniform float uDusk;

varying vec2 vLocal;      // metres: along its length from the start, across from the middle
varying vec2 vWorld;
varying float vDistance;
flat varying vec2 vSize;  // length, width
flat varying vec3 vColor;
flat varying vec2 vKind;  // kind, entry of uGlow

void main() {
  vec2 q = position.xz + 0.5;
  vec2 m = q * aRect.zw;
  vec2 world = aRect.xy + m;
  vec4 view = viewMatrix * vec4(world.x, 0.0, world.y, 1.0);
  gl_Position = projectionMatrix * view;
  vec2 size = aRect.zw;
  if (aMeta.y > 0.5) {
    m = m.yx;
    size = size.yx;
  }
  if (aMeta.z > 0.5) m.x = size.x - m.x;
  vLocal = vec2(m.x, m.y - 0.5 * size.y);
  vWorld = world;
  vSize = size;
  vDistance = length(view.xyz);
  vKind = aMeta.xw;
  int kind = int(aMeta.x + 0.5);
  vec3 color = kind == 0 ? uRunway : kind == 1 ? uTaxiway : uApron;
  vec3 dark = uStoneDusk * (kind == 0 ? 0.78 : kind == 1 ? 0.88 : 1.0);
  vColor = mix(color, dark, uDusk);
}
`;

export const AIRFIELD_FRAGMENT = /* glsl */ `
${COMMON_FRAGMENT}
${HAZE}
uniform vec3 uMarking;
uniform vec3 uTaxiLine;
uniform vec3 uWork;      // the light of an agent that works
uniform float uDusk;
uniform float uNight;
uniform float uLamps;    // 0 at the lowest graphics level: surfaces only
uniform vec4 uStand;     // along a stand: where an aircraft stands and where its nose wheel stops; half its length and span with some room
uniform vec4 uPad;       // the same for the pad of a small aircraft
uniform float uGlow[${AIRPORT_LIGHTS}];
uniform sampler2D uNoise;

varying vec2 vLocal;
varying vec2 vWorld;
varying float vDistance;
flat varying vec2 vSize;
flat varying vec3 vColor;
flat varying vec2 vKind;

// Distance to the nearest lamp of a row along the surface: 'pitch' metres apart, 'offset' from its edge.
float lampDistance(float along, float across, float halfWidth, float pitch, float offset) {
  float a = (fract((along - 0.5 * pitch) / pitch + 0.5) - 0.5) * pitch;
  return length(vec2(a, abs(across) - (halfWidth - offset)));
}

void main() {
  int kind = int(vKind.x + 0.5);
  float along = vLocal.x;
  float across = vLocal.y;
  float halfWidth = 0.5 * vSize.y;
  vec2 perPixel = fwidth(vLocal);
  vec2 perWorld = fwidth(vWorld);
  float metresPerPixel = max(perPixel.x, perPixel.y);
  float aa = max(0.06, metresPerPixel);
  float day = 1.0 - uDusk;
  // Paint fades out before its lines get thinner than a pixel, and with the light of the day.
  float paint = (1.0 - smoothstep(0.5, 2.2, metresPerPixel)) * (1.0 - 0.82 * uDusk) * uLamps;
  // Lamps: on at night; while a lens asks they stay, dimmed.
  float lit = max(uNight, uDusk) * (1.0 - 0.6 * uDusk) * uLamps;
  float grain = texture(uNoise, vWorld / 7.0).r;
  vec3 color = vColor;

  if (kind == 0) {
    color *= 1.0 + (grain - 0.5) * 0.09 * day;
    float fromEnd = min(along, vSize.x - along);
    float dash = step(fract(along / 12.0), 0.5) * step(20.0, fromEnd);
    float line = (1.0 - smoothstep(0.22 - aa, 0.22 + aa, abs(across))) * dash;
    float bars = step(3.0, fromEnd) * step(fromEnd, 14.0) * step(abs(fract(across / 1.8) - 0.5), 0.28) * step(abs(across), halfWidth - 1.3);
    float side = 1.0 - smoothstep(0.18 - aa, 0.18 + aa, abs(abs(across) - (halfWidth - 0.9)));
    color = mix(color, uMarking, max(line, max(bars, 0.8 * side)) * 0.82 * paint);
    float radius = max(0.3, 1.25 * metresPerPixel);
    float d = lampDistance(along, across, halfWidth, 15.0, 0.35);
    float lamp = (1.0 - smoothstep(radius - aa, radius + aa, d)) * (1.0 - smoothstep(5.0, 14.0, metresPerPixel)) * uLamps;
    color = mix(color, color * 0.7, lamp * (1.0 - lit) * day);
    color = mix(color, vec3(1.0, 0.94, 0.78), lamp * lit);
    color += vec3(1.0, 0.9, 0.7) * 0.22 * lit * exp(-d * d / (5.0 * radius * radius));
  } else if (kind == 1) {
    color *= 1.0 + (grain - 0.5) * 0.07 * day;
    float line = 1.0 - smoothstep(0.14 - aa, 0.14 + aa, abs(across));
    color = mix(color, uTaxiLine, line * 0.8 * paint);
    float radius = max(0.2, 1.05 * metresPerPixel);
    float d = lampDistance(along, across, halfWidth, 11.0, 0.3);
    float lamp = (1.0 - smoothstep(radius - aa, radius + aa, d)) * (1.0 - smoothstep(3.0, 9.0, metresPerPixel)) * uLamps;
    color = mix(color, color * 0.74, lamp * (1.0 - lit) * day);
    color = mix(color, vec3(0.42, 0.66, 1.0), lamp * lit);
  } else {
    // Concrete slabs, the same on the apron and on the stands painted over it.
    color *= 1.0 + (grain - 0.5) * 0.05 * day;
    if (metresPerPixel < 0.6) color *= 1.0 - 0.05 * max(gridLineW(vWorld.x / 6.0, perWorld.x / 6.0), gridLineW(vWorld.y / 6.0, perWorld.y / 6.0)) * day;
    if (kind == 3) {
      // Where the nose wheel stops, and the line that leads there from the taxiway.
      float lead = (1.0 - smoothstep(0.13 - aa, 0.13 + aa, abs(across))) * step(uStand.y, along);
      float stop = (1.0 - smoothstep(0.15 - aa, 0.15 + aa, abs(along - uStand.y))) * step(abs(across), 1.5);
      color = mix(color, uTaxiLine, max(lead, stop) * 0.8 * paint);
      // The light of the agent whose aircraft stands here: a ring on the ground around it, and a little inside.
      float glow = uGlow[int(vKind.y + 0.5)] * (1.0 - 0.5 * uDusk);
      float r = length(vec2((along - uStand.x) / uStand.z, across / uStand.w));
      float w = max(0.03, 0.4 * metresPerPixel);
      float ring = smoothstep(0.86 - w, 0.9, r) * (1.0 - smoothstep(0.96, 1.0 + w, r));
      color = mix(color, uWork, glow * (0.85 * ring + 0.16 * (1.0 - smoothstep(0.5, 0.9, r))));
    } else if (kind == 4) {
      // The place of a small aircraft: a thin outline that says "here", and the light of the calls it carries.
      float glow = uGlow[int(vKind.y + 0.5)] * (1.0 - 0.5 * uDusk);
      float r = length(vec2((along - uPad.x) / uPad.z, across / uPad.w));
      float w = max(0.03, 0.4 * metresPerPixel);
      float ring = smoothstep(0.86 - w, 0.9, r) * (1.0 - smoothstep(0.96, 1.0 + w, r));
      float stop = (1.0 - smoothstep(0.12 - aa, 0.12 + aa, abs(along - uPad.y))) * step(abs(across), 1.0);
      color = mix(color, uTaxiLine, max(0.32 * ring, stop) * 0.8 * paint);
      color = mix(color, uWork, glow * (0.85 * ring + 0.16 * (1.0 - smoothstep(0.5, 0.9, r))));
    }
  }
  gl_FragColor = vec4(airportHaze(color, vDistance), 1.0);
}
`;

// ---------------------------------------------------------------------------------------------------------
// Boxes: terminal, tower, bridges and lamps as one mesh in world space. Lit like the trees and cars of the city;
// a lamp, and the glass of the tower, turn to the light of the agents with their entry of 'uGlow'.

export const AIRPORT_BOX_VERTEX = /* glsl */ `
${NIGHT_TONE_GLSL}
attribute vec3 aColor;
attribute float aLight; // -1 none, else the entry of uGlow this vertex shows

uniform float uGlow[${AIRPORT_LIGHTS}];
uniform vec3 uWork;
uniform vec3 uSilhouette;
uniform float uDusk;

varying vec3 vView;
flat varying vec3 vColor;
flat varying float vLit;

void main() {
  vec4 view = viewMatrix * vec4(position, 1.0);
  gl_Position = projectionMatrix * view;
  vView = view.xyz;
  float glow = aLight < -0.5 ? 0.0 : uGlow[int(aLight + 0.5)] * (1.0 - 0.5 * uDusk);
  vColor = mix(mix(nightTone(aColor), uSilhouette, uDusk), uWork, glow);
  vLit = glow;
}
`;

export const AIRPORT_BOX_FRAGMENT = /* glsl */ `
${COMMON_FRAGMENT}
${HAZE}
uniform vec3 uLightDir;
uniform float uDusk;

varying vec3 vView;
flat varying vec3 vColor;
flat varying float vLit;

void main() {
  vec3 normal = normalize(transpose(mat3(viewMatrix)) * normalize(cross(dFdx(vView), dFdy(vView))));
  float light = 0.56 + 0.44 * (0.5 + 0.5 * dot(normal, uLightDir));
  float shade = mix(mix(light, 0.7 + 0.3 * light, uDusk), 1.0, vLit);
  gl_FragColor = vec4(airportHaze(vColor * shade, length(vView)), 1.0);
}
`;

// ---------------------------------------------------------------------------------------------------------
// Aircraft: one instance per stand and per pad. 'iPose' and 'iTilt' are written only while an aircraft moves.

export const AIRCRAFT_VERTEX = /* glsl */ `
${NIGHT_TONE_GLSL}
attribute float aPart; // 0 body, 1 fin and engines, 2 glass and wheels
attribute vec4 iPose;  // x, height of the wheels, z, heading in radians (0 faces +z)
attribute vec3 iTilt;  // pitch in radians (nose up), 0 gone .. 1 there, size against an agent's aircraft

uniform vec3 uBody;
uniform vec3 uAccent;
uniform vec3 uDark;
uniform vec3 uSilhouette;
uniform float uDusk;

varying vec3 vView;
flat varying vec3 vColor;
flat varying float vFade;

void main() {
  if (iTilt.y <= 0.0) {
    gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
    return;
  }
  vec3 p = position * iTilt.z;
  float cp = cos(iTilt.x);
  float sp = sin(iTilt.x);
  p = vec3(p.x, p.y * cp + p.z * sp, p.z * cp - p.y * sp);
  float s = sin(iPose.w);
  float c = cos(iPose.w);
  p = vec3(p.x * c + p.z * s, p.y, -p.x * s + p.z * c);
  vec4 view = viewMatrix * vec4(iPose.xyz + p, 1.0);
  gl_Position = projectionMatrix * view;
  vView = view.xyz;
  vec3 color = aPart < 0.5 ? uBody : aPart < 1.5 ? uAccent : uDark;
  vColor = mix(nightTone(color), uSilhouette, uDusk);
  vFade = iTilt.y;
}
`;

export const AIRCRAFT_FRAGMENT = /* glsl */ `
${COMMON_FRAGMENT}
${HAZE}
uniform vec3 uLightDir;
uniform float uDusk;

varying vec3 vView;
flat varying vec3 vColor;
flat varying float vFade;

void main() {
  // Appearing and leaving: more and more of its pixels are drawn, so it needs no blending and no sorting.
  if (vFade < 0.995) {
    float pattern = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715))));
    if (pattern > vFade) discard;
  }
  vec3 normal = normalize(transpose(mat3(viewMatrix)) * normalize(cross(dFdx(vView), dFdy(vView))));
  float light = 0.56 + 0.44 * (0.5 + 0.5 * dot(normal, uLightDir));
  gl_FragColor = vec4(airportHaze(vColor * mix(light, 0.7 + 0.3 * light, uDusk), length(vView)), 1.0);
}
`;

// ---------------------------------------------------------------------------------------------------------
// Shadow of an aircraft on the ground: one soft shape per instance, moved away from under it with its height, so
// an aircraft that comes down meets its shadow on the runway.

export const AIRCRAFT_SHADOW_VERTEX = /* glsl */ `
attribute vec4 iPose;
attribute vec3 iTilt;

uniform vec3 uLightDir;
uniform float uSize;        // length of an agent's aircraft in metres

varying vec2 vLocal;        // in the frame of the aircraft, in lengths of it: x across, y along
flat varying vec2 vShape;   // softness of the edge, strength

void main() {
  if (iTilt.y <= 0.0) {
    gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
    return;
  }
  vec2 corner = position.xz * 1.5;
  float s = sin(iPose.w);
  float c = cos(iPose.w);
  float size = uSize * iTilt.z;
  vec2 turned = vec2(corner.x * c + corner.y * s, -corner.x * s + corner.y * c) * size;
  vec2 ground = iPose.xz - uLightDir.xz / uLightDir.y * iPose.y + turned;
  gl_Position = projectionMatrix * viewMatrix * vec4(ground.x, 0.0, ground.y, 1.0);
  vLocal = corner;
  vShape = vec2((0.5 + 0.05 * iPose.y) / size, iTilt.y * (1.0 - 0.7 * clamp(iPose.y / 70.0, 0.0, 1.0)));
}
`;

export const AIRCRAFT_SHADOW_FRAGMENT = /* glsl */ `
uniform vec3 uShadow;
uniform float uDusk;

varying vec2 vLocal;
flat varying vec2 vShape;

float boxDistance(vec2 p, vec2 centre, vec2 halfSize) {
  vec2 d = abs(p - centre) - halfSize;
  return length(max(d, 0.0)) + min(max(d.x, d.y), 0.0);
}

void main() {
  // Body and wings as two boxes.
  float d = min(boxDistance(vLocal, vec2(0.0, 0.0), vec2(0.057, 0.47)), boxDistance(vLocal, vec2(0.0, -0.064), vec2(0.44, 0.071)));
  float alpha = 0.36 * (1.0 - smoothstep(-0.02, vShape.x, d)) * vShape.y * (1.0 - uDusk);
  if (alpha < 0.004) discard;
  gl_FragColor = vec4(uShadow, alpha);
}
`;
