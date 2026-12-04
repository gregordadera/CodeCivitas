/**
 * GLSL of what the streets carry from close by: the zebra crossings and the light of the street lamps on the
 * ground, and the things that stand along the streets. Measures and colours come from `render/street-detail.ts` and
 * `render/street-models.ts`; the patterns of the ground itself are in `ground-shaders.ts`.
 *
 * All of it is decoration: it needs `uGroundDetail` or the graphics level of its layer, and is gone while a lens
 * darkens the city.
 */

import { CROSSING, PAVING_AT } from "../street-detail.js";
import { LAMP_PART } from "../street-models.js";
import { BITS, COMMON_FRAGMENT } from "./shaders.js";

const f = (x: number): string => x.toFixed(3);

/** What a street lamp throws on the ground at night: radius of the pool in metres and its light in the middle (0 .. 1). */
export const LAMP_POOL = { radius: 4.6, light: 0.2 } as const;

// ---------------------------------------------------------------------------------------------------------
// Marks on the street: the stripes of the zebra crossings and what a street lamp throws on the ground at night, as
// flat rectangles in one instanced draw call, blended over the ground (premultiplied: a stripe covers, light adds).

export const STREET_MARK_VERTEX = /* glsl */ `
${BITS}
attribute vec4 mRect; // min x, min z, width, depth
attribute vec4 mMeta; // kind (0 crossing whose stripes repeat along x, 1 along z, 2 light of a lamp), state of its node

uniform float uDusk;
uniform float uNight;
uniform float uGroundDetail;
uniform float uLamps; // 1 while the lamps are drawn (graphics level), else 0
uniform vec3 uEye;       // the eye for sizes on screen
uniform vec2 uLampReach; // distance from which a lamp shrinks, and at which it is gone

varying vec2 vLocal;
varying float vDistance;
flat varying vec2 vSize;
flat varying float vKind;
flat varying float vFade;

void main() {
  int state = int(mMeta.y + 0.5);
  // The light of a lamp goes with the lamp: at night, and as far as the lamps are drawn.
  vec2 middle = mRect.xy + 0.5 * mRect.zw;
  float show = mMeta.x > 1.5 ? uLamps * uNight * (1.0 - smoothstep(uLampReach.x, uLampReach.y, distance(vec3(middle.x, 0.0, middle.y), uEye))) : 1.0;
  if ((state & (STATE_HIDDEN | STATE_DIMMED)) != 0 || uGroundDetail * (1.0 - uDusk) * show <= 0.002) {
    gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
    return;
  }
  vec2 q = position.xz + 0.5;
  vec4 view = viewMatrix * vec4(mRect.x + q.x * mRect.z, 0.0, mRect.y + q.y * mRect.w, 1.0);
  gl_Position = projectionMatrix * view;
  vLocal = q * mRect.zw;
  vSize = mRect.zw;
  vDistance = length(view.xyz);
  vKind = mMeta.x;
  vFade = show;
}
`;

export const STREET_MARK_FRAGMENT = /* glsl */ `
${COMMON_FRAGMENT}
uniform vec3 uMarking;
uniform vec3 uPool;
uniform float uDusk;
uniform float uGroundDetail;

varying vec2 vLocal;
varying float vDistance;
flat varying vec2 vSize;
flat varying float vKind;
flat varying float vFade;

void main() {
  vec2 perPixel = fwidth(vLocal);
  vec2 dx = dFdx(vLocal);
  vec2 dy = dFdy(vLocal);
  float mpp = sqrt(abs(dx.x * dy.y - dx.y * dy.x));
  float seen = uGroundDetail * (1.0 - uDusk);
  float fog = 1.0 - smoothstep(uFogNear, uFogFar, vDistance) * 0.55;
  if (vKind > 1.5) {
    // The light of a lamp: a soft round pool, weak and the same under every lamp.
    float r = length(vLocal / vSize - 0.5) * 2.0;
    float pool = (1.0 - smoothstep(0.0, 1.0, r));
    float glow = POOL_LIGHT * pool * pool * seen * vFade * fog;
    if (glow < 0.003) discard;
    gl_FragColor = vec4(uPool * glow, 0.0);
    return;
  }
  // Stripes across the ring road: half paint, half road, with soft edges, and a little worn.
  bool acrossZ = vKind > 0.5;
  float s = acrossZ ? vLocal.y : vLocal.x;
  float w = acrossZ ? perPixel.y : perPixel.x;
  float t = acrossZ ? vLocal.x : vLocal.y;
  float tw = acrossZ ? perPixel.x : perPixel.y;
  float length_ = acrossZ ? vSize.x : vSize.y;
  const float PERIOD = ${f(CROSSING.period)};
  float aa = max(0.75 * w, 0.01);
  float stripe = 1.0 - smoothstep(0.25 * PERIOD - aa, 0.25 * PERIOD + aa, abs(fract(s / PERIOD) - 0.5) * PERIOD);
  // Finer than the pixels across the road, the stripes become their mean.
  stripe = mix(0.5, stripe, 1.0 - smoothstep(0.3, 0.6, w / PERIOD));
  float ta = max(0.75 * tw, 0.01);
  float ends = smoothstep(0.0, ta, t) * smoothstep(0.0, ta, length_ - t);
  float alpha = 0.82 * stripe * ends * seen * (1.0 - smoothstep(PAVING_FAR * 0.6, PAVING_FAR, mpp)) * fog;
  if (alpha < 0.003) discard;
  gl_FragColor = vec4(uMarking * alpha, alpha);
}
`
  .replace(/PAVING_FAR/g, f(PAVING_AT * 3))
  .replace(/POOL_LIGHT/g, f(LAMP_POOL.light));

// ---------------------------------------------------------------------------------------------------------
// The things along the streets: every instance draws the same number of vertices and reads those of its own model
// from a texture, like the park furniture (`furnitureVertex` in park-shaders.ts). On top of that: an instance may
// hang above the ground ('iLift', a flower box), a piece shrinks away at the end of its reach and while a lens darkens
// the city, and the glass of a lamp is lit at night.

export function streetThingVertex(models: number, parts: number): string {
  return /* glsl */ `
${BITS}
attribute vec4 iPlace; // x, z, heading in radians (0 faces +z), size
attribute vec4 iLook;  // red, green, blue, model (bytes, normalised)
attribute float iLift; // metres above the ground
attribute float iOwner; // the node it belongs to
attribute float iState;

uniform highp sampler2D uModels; // x, y, z, part per vertex, 256 vertices per row
uniform vec2 uRange[${models}];  // first vertex and number of vertices of each model
uniform vec3 uParts[${parts}];   // colours of the parts; part 0 is the colour of the instance
uniform vec3 uLampLight;
uniform vec3 uTone;
uniform vec3 uToneAdd;
uniform float uDusk;
uniform float uNight;
uniform vec3 uEye;     // the eye for sizes on screen
uniform float uReach;  // distance in metres up to which a piece of reach 1 is drawn
uniform float uFar[${models}]; // reach of each model as a factor
uniform float uGone;   // a node whose pieces are not drawn (the building the view looks through), or -1

varying vec3 vView;
flat varying vec4 vColor; // colour, and how much of it is its own light

void main() {
  int state = int(iState + 0.5);
  int model = int(iLook.a * 255.0 + 0.5);
  vec2 range = uRange[model];
  // A piece shrinks away at the end of its reach, and while a lens darkens the city.
  float reach = uReach * uFar[model];
  float show = (1.0 - uDusk) * (1.0 - smoothstep(0.8 * reach, reach, distance(vec3(iPlace.x, 0.0, iPlace.y), uEye)));
  if ((state & (STATE_HIDDEN | STATE_DIMMED)) != 0 || iOwner == uGone || show <= 0.002 || float(gl_VertexID) >= range.y) {
    gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
    return;
  }
  int t = int(range.x + 0.5) + gl_VertexID;
  vec4 d = texelFetch(uModels, ivec2(t % 256, t / 256), 0);
  vec3 p = d.xyz * iPlace.w * show;
  float s = sin(iPlace.z);
  float c = cos(iPlace.z);
  p = vec3(p.x * c + p.z * s, p.y, -p.x * s + p.z * c);
  vec4 view = viewMatrix * vec4(iPlace.x + p.x, iLift + p.y, iPlace.y + p.z, 1.0);
  gl_Position = projectionMatrix * view;
  vView = view.xyz;
  int part = int(d.w + 0.5);
  vec3 color = (part == 0 ? iLook.rgb : uParts[part]) * uTone + uToneAdd;
  // The lamp is on at night: weak, and the same for every lamp, so it is not taken for the light of a window.
  float lit = part == ${LAMP_PART} ? uNight : 0.0;
  vColor = vec4(mix(color, uLampLight, lit), lit);
}
`;
}

export const STREET_THING_FRAGMENT = /* glsl */ `
${COMMON_FRAGMENT}
uniform vec3 uLightDir;

varying vec3 vView;
flat varying vec4 vColor;

void main() {
  vec3 normal = normalize(transpose(mat3(viewMatrix)) * normalize(cross(dFdx(vView), dFdy(vView))));
  float light = 0.56 + 0.44 * (0.5 + 0.5 * dot(normal, uLightDir));
  gl_FragColor = vec4(applyFog(vColor.rgb * mix(light, 1.0, vColor.a), length(vView)), 1.0);
}
`;
