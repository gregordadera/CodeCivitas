/**
 * GLSL of the buildings under construction (`three/construction.ts`, `render/construction.ts`). Written like
 * `shaders.ts` for three.js `ShaderMaterial` on WebGL 2.
 *
 * - **Scaffolds and barriers** (`CAGE_*`): four walls and a top per instance, the tubes and boards drawn in the
 *   fragment shader and the rest cut out, so a scaffold of any size is one instance of 20 vertices. The lattice is
 *   anchored in metres (a standard every bay, a ledger every lift), so all scaffolds have the same scale. A line
 *   thinner than a pixel keeps its share of ink as a faint tone: from afar a scaffold is a quiet veil over the
 *   walls and a frame on the roof, not a flicker.
 * - **Machines and things on the ground** (`PROP_*`): crane, excavator, sign and pit from one kit of eight boxes,
 *   shaped per instance in the vertex shader like the annexes of a building. The mast and the jib of a crane are
 *   open trusses, cut out like the scaffold.
 * - **Workers** (`WORKER_*`): the people of the town (`life.ts`) with a helmet and a vest, and a plank under their
 *   feet. They walk a few steps along the wall and stop to work; all of it from one clock uniform, nothing per frame
 *   on the processor.
 *
 * Every instance carries when it appeared and when it leaves (`iLife`, seconds of `uClock`): a site goes up from the
 * ground and comes down again in about half a second (`RISE_S`, `FALL_S`). A summarised district hides what it sums
 * up until the camera comes close (`uOpen`, one texel per slot).
 */

import { NIGHT_TONE_GLSL } from "./dusk.js";
import { REST_DEPTH_GLSL } from "./rest-shaders.js";
import { COMMON_FRAGMENT } from "./shaders.js";
import { FALL_S, RISE_S, SCAFFOLD_BAY, SCAFFOLD_LIFT } from "../construction.js";

const f = (n: number) => (Number.isInteger(n) ? `${n}.0` : String(n));

/** How far a site has gone up (0..1) at the clock: rises after `appear`, sinks after `leave`. */
const LIFE_GLSL = /* glsl */ `
uniform float uClock;
uniform sampler2D uOpen;

float siteLife(vec2 life) {
  float r = clamp((uClock - life.x) / ${f(RISE_S)}, 0.0, 1.0);
  float s = clamp((uClock - life.y) / ${f(FALL_S)}, 0.0, 1.0);
  r = r * r * (3.0 - 2.0 * r);
  s = s * s * (3.0 - 2.0 * s);
  return r * (1.0 - s);
}

// Openness of the summarised district a site waits in; slot 0 is always open.
float siteOpen(float slot) {
  int k = int(slot + 0.5);
  if (k <= 0) return 1.0;
  return texelFetch(uOpen, ivec2(k & 255, k >> 8), 0).r;
}
`;

/** Ink of a line `halfWidth` metres to either side, `dist` metres away, `px` metres per pixel: thin lines keep their share. */
const INK_GLSL = /* glsl */ `
float ink(float dist, float halfWidth, float px) {
  float w = max(halfWidth, 0.5 * px);
  return (halfWidth / w) * (1.0 - smoothstep(w - 0.5 * px, w + 0.5 * px, dist));
}

float repeatDist(float x, float period) {
  return abs(fract(x / period + 0.5) - 0.5) * period;
}
`;

// ---------------------------------------------------------------------------------------------------------
// Scaffolds and barriers

export const CAGE_VERTEX = /* glsl */ `
${LIFE_GLSL}
attribute float aFace;  // 0 south (+z), 1 east (+x), 2 north, 3 west, 4 the top
attribute vec4 iBox;    // corner x, corner z, width, depth
attribute vec4 iSpan;   // height, style (0 scaffold, 1 barrier), slot, flags (1 hidden, 2 dimmed)
attribute vec2 iLife;   // appears, leaves

varying vec3 vLocal;     // walls: metres along the face from its left end, metres up; top: from the corner
varying vec3 vView;
flat varying vec4 vInfo; // style, face, height now, opacity
flat varying vec2 vSize; // walls: length of the face, 0; top: width, depth

void main() {
  int flags = int(iSpan.w + 0.5);
  float open = siteOpen(iSpan.z);
  float grown = siteLife(iLife);
  if ((flags & 1) != 0 || open < 0.01 || grown <= 0.001 || (aFace > 3.5 && iSpan.y > 0.5)) {
    gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
    return;
  }
  float h = iSpan.x * grown;
  vec3 p = vec3(iBox.x + (position.x + 0.5) * iBox.z, position.y * h, iBox.y + (position.z + 0.5) * iBox.w);
  vec3 local;
  vec2 size;
  if (aFace < 0.5) { local = vec3(p.x - iBox.x, p.y, 0.0); size = vec2(iBox.z, 0.0); }
  else if (aFace < 1.5) { local = vec3(iBox.y + iBox.w - p.z, p.y, 0.0); size = vec2(iBox.w, 0.0); }
  else if (aFace < 2.5) { local = vec3(iBox.x + iBox.z - p.x, p.y, 0.0); size = vec2(iBox.z, 0.0); }
  else if (aFace < 3.5) { local = vec3(p.z - iBox.y, p.y, 0.0); size = vec2(iBox.w, 0.0); }
  else { local = vec3(p.x - iBox.x, p.y, p.z - iBox.y); size = iBox.zw; }
  vec4 view = viewMatrix * vec4(p, 1.0);
  gl_Position = projectionMatrix * view;
  vView = view.xyz;
  vLocal = local;
  vSize = size;
  vInfo = vec4(iSpan.y, aFace, h, open * ((flags & 2) != 0 ? 0.55 : 1.0));
}
`;

export const CAGE_FRAGMENT = /* glsl */ `
${COMMON_FRAGMENT}
${NIGHT_TONE_GLSL}
${INK_GLSL}
uniform vec3 uTube;       // galvanised steel
uniform vec3 uBoard;      // timber of the toe boards and the decks
uniform vec3 uTubeDusk;   // under a lens: light lines on the dark city
uniform vec3 uBoardDusk;
uniform vec3 uBarrierRed;
uniform vec3 uBarrierWhite;
uniform vec3 uLightDir;
uniform float uDusk;
uniform float uLattice;   // graphics level: 0 only the outline and the rim on the roof, 1 standards and ledgers, 2 everything

varying vec3 vLocal;
varying vec3 vView;
flat varying vec4 vInfo;
flat varying vec2 vSize;

const float BAY = ${f(SCAFFOLD_BAY)};
const float LIFT = ${f(SCAFFOLD_LIFT)};

void main() {
  int face = int(vInfo.y + 0.5);
  bool top = face == 4;
  bool barrier = vInfo.x > 0.5;
  float h = vInfo.z;
  // Metres per pixel along the face; taken here, outside every branch.
  float pu = fwidth(vLocal.x);
  float py = top ? fwidth(vLocal.z) : fwidth(vLocal.y);
  float px = max(pu, py);
  vec3 n = top ? vec3(0.0, 1.0, 0.0) : face == 0 ? vec3(0.0, 0.0, 1.0) : face == 1 ? vec3(1.0, 0.0, 0.0) : face == 2 ? vec3(0.0, 0.0, -1.0) : vec3(-1.0, 0.0, 0.0);
  float light = 0.62 + 0.38 * (0.5 + 0.5 * dot(n, uLightDir));

  float tube = 0.0;
  float board = 0.0;
  vec3 boardColor = uBoard;
  if (top) {
    // The rim of boards on the roof: what a scaffold is from above, and its mark at the lowest level.
    // In the steel of the tubes, so from afar it is a quiet light frame and never the mark of a selection.
    float edge = min(min(vLocal.x, vSize.x - vLocal.x), min(vLocal.z, vSize.y - vLocal.z));
    float rim = max(0.5, 1.5 * px);
    board = 0.75 * (1.0 - smoothstep(rim - 0.5 * px, rim + 0.5 * px, edge));
    tube = max(ink(edge, 0.05, px), ink(abs(edge - 0.5), 0.04, px));
    boardColor = mix(uBoard, uTube, 0.6) * (1.0 - 0.12 * ink(repeatDist(vLocal.x + vLocal.z, 0.3), 0.012, px) * (1.0 - smoothstep(0.03, 0.08, px)));
  } else if (barrier) {
    float u = vLocal.x;
    float y = vLocal.y;
    tube = ink(repeatDist(u, 2.0), 0.05, pu) * step(y, h);
    float s = h / 1.1;
    float rails = max(1.0 - smoothstep(0.1 * s - 0.5 * py, 0.1 * s + 0.5 * py, abs(y - 0.42 * s)), 1.0 - smoothstep(0.1 * s - 0.5 * py, 0.1 * s + 0.5 * py, abs(y - 0.85 * s)));
    board = rails;
    // Red and white along the boards; from afar their mean.
    float stripe = step(0.5, fract(u / 1.0));
    float near = 1.0 - smoothstep(0.08, 0.25, pu);
    boardColor = mix(mix(uBarrierRed, uBarrierWhite, 0.5), mix(uBarrierRed, uBarrierWhite, stripe), near);
  } else {
    float len = vSize.x;
    float u = vLocal.x;
    float y = vLocal.y;
    float bays = max(1.0, floor(len / BAY + 0.5));
    float bay = len / bays;
    float corner = ink(min(u, len - u), 0.06, pu);
    float post = ink(repeatDist(u, bay), 0.045, pu);
    float ledger = ink(repeatDist(y, LIFT), 0.035, py);
    float rails = max(ink(abs(y - (h - 0.06)), 0.04, py), ink(abs(y - (h - 0.55)), 0.03, py));
    // Braces: a diagonal in every other bay, turning from lift to lift.
    float column = floor(u / bay);
    float lift = floor(y / LIFT);
    float fu = u - column * bay;
    float fy = y - lift * LIFT;
    if (mod(column + lift, 2.0) > 0.5) fu = bay - fu;
    float brace = ink(abs(fu * LIFT - fy * bay) / length(vec2(LIFT, bay)), 0.03, px) * step(0.5, mod(column, 2.0));
    // Toe boards above every deck but the ground.
    float toe = (1.0 - smoothstep(0.16 - 0.5 * py, 0.16 + 0.5 * py, fy)) * step(LIFT * 0.5, y) * step(y, h - 0.3);
    if (uLattice < 0.5) {
      tube = max(corner, rails);
    } else if (uLattice < 1.5) {
      tube = max(max(corner, post), max(ledger, rails));
    } else {
      tube = max(max(max(corner, post), max(ledger, rails)), brace);
      board = toe;
    }
  }

  float alpha = max(tube * 0.92, board * 0.9) * vInfo.w;
  if (alpha < 0.02) discard;
  vec3 day = mix(boardColor, uTube, step(board, tube));
  vec3 dusk = mix(uBoardDusk, uTubeDusk, step(board, tube));
  vec3 color = mix(nightTone(day) * light, dusk * (0.82 + 0.18 * light), uDusk);
  gl_FragColor = vec4(applyFog(color, length(vView)), alpha);
}
`;

// ---------------------------------------------------------------------------------------------------------
// Machines and things on the ground

/** Kinds and parts; must match `PropKind` in render/construction.ts. */
export const PROP_VERTEX = /* glsl */ `
${LIFE_GLSL}
attribute float aPart;  // box 0..7 of the kit
attribute vec4 iPlace;  // x, z, heading, kind
attribute vec4 iSize;   // a, b, c (see Prop in render/construction.ts), slot
attribute vec2 iLife;   // appears, leaves
attribute float iState; // 1 hidden, 2 dimmed

varying vec3 vLocal;     // metres in the box before it leans, y from its bottom
varying vec3 vView;
flat varying vec3 vSize;
flat varying vec2 vMat;  // material, opacity

const int CRANE = 0;
const int EXCAVATOR = 1;
const int SIGN = 2;
const int PIT = 3;

// Materials, see the fragment shader.
const float M_TRUSS = 0.0;
const float M_YELLOW = 1.0;
const float M_DARK = 2.0;
const float M_CONCRETE = 3.0;
const float M_CABLE = 4.0;
const float M_BOARD = 5.0;
const float M_POST = 6.0;
const float M_EARTH = 7.0;
const float M_HEAP = 8.0;
const float M_CAB = 9.0;
const float M_LAMP = 10.0;

// A box of the kit: centre of its bottom face, size, and the lean of its top (scale x, z; shift x, z); size 0: none.
void kit(int kind, int part, vec3 abc, out vec3 c, out vec3 s, out vec4 lean, out float mat) {
  c = vec3(0.0);
  s = vec3(0.0);
  lean = vec4(1.0, 1.0, 0.0, 0.0);
  mat = M_YELLOW;
  float a = abc.x;
  float b = abc.y;
  float k = abc.z;
  if (kind == CRANE) {
    if (part == 0) { s = vec3(1.4, a, 1.4); mat = M_TRUSS; }                                                  // mast
    else if (part == 1) { s = vec3(b, 1.1, 1.0); c = vec3(b * 0.5 - 0.7, a, 0.0); mat = M_TRUSS; }             // jib
    else if (part == 2) { s = vec3(b * 0.3, 0.8, 1.2); c = vec3(-b * 0.15 - 0.7, a, 0.0); mat = M_TRUSS; }     // counter-jib
    else if (part == 3) { s = vec3(1.6, 1.6, 1.5); c = vec3(-b * 0.27 - 0.7, a - 1.2, 0.0); mat = M_CONCRETE; } // counterweight
    else if (part == 4) { s = vec3(1.3, 1.3, 1.3); c = vec3(0.35, a - 1.5, 1.2); mat = M_CAB; }                 // cab
    else if (part == 5) { s = vec3(1.2, 3.4, 1.2); c = vec3(0.0, a + 1.1, 0.0); lean = vec4(0.18, 0.18, 0.0, 0.0); mat = M_YELLOW; } // tower head
    else if (part == 6) { s = vec3(0.07, max(0.5, a - k), 0.07); c = vec3(b * 0.62, k, 0.0); mat = M_CABLE; }   // hoist rope
    else { s = vec3(0.55, 0.7, 0.4); c = vec3(b * 0.62, k - 0.7, 0.0); lean = vec4(0.6, 1.0, 0.0, 0.0); mat = M_DARK; } // hook block
  } else if (kind == EXCAVATOR) {
    float q = a;
    if (part == 0) { s = vec3(3.0, 0.75, 2.5) * q; mat = M_DARK; }                                                   // tracks
    else if (part == 1) { s = vec3(2.5, 0.95, 2.2) * q; c = vec3(-0.25, 0.75, 0.0) * q; mat = M_YELLOW; }             // body
    else if (part == 2) { s = vec3(1.05, 1.25, 1.0) * q; c = vec3(0.45, 1.7, -0.55) * q; mat = M_CAB; }               // cab
    else if (part == 3) { s = vec3(0.45, 2.1, 0.45) * q; c = vec3(0.95, 1.35, 0.45) * q; lean = vec4(1.0, 1.0, 1.7 * q, 0.0); } // boom
    else if (part == 4) { s = vec3(0.36, 2.0, 0.36) * q; c = vec3(3.35, 1.45, 0.45) * q; lean = vec4(1.0, 1.0, -0.75 * q, 0.0); } // stick
    else if (part == 5) { s = vec3(0.75, 0.62, 0.85) * q; c = vec3(3.45, 0.85, 0.45) * q; lean = vec4(1.35, 1.0, 0.0, 0.0); mat = M_DARK; } // bucket
  } else if (kind == SIGN) {
    float hw = a * 0.5;
    if (part == 0) { s = vec3(0.1, 2.6, 0.1); c = vec3(-hw + 0.25, 0.0, 0.0); mat = M_POST; }
    else if (part == 1) { s = vec3(0.1, 2.6, 0.1); c = vec3(hw - 0.25, 0.0, 0.0); mat = M_POST; }
    else if (part == 2) { s = vec3(a, a * 0.5, 0.08); c = vec3(0.0, 2.55 - a * 0.5, 0.06); mat = M_BOARD; }
  } else if (kind == PIT) {
    if (part == 0) { s = vec3(a, 0.05, b); mat = M_EARTH; }
    else if (part == 1) { s = vec3(a * 0.3, 0.9, b * 0.28); c = vec3(a * 0.5 + 0.2 + a * 0.15, 0.0, -b * 0.25); lean = vec4(0.25, 0.3, 0.0, 0.0); mat = M_HEAP; }
  }
}

void main() {
  int kind = int(iPlace.w + 0.5);
  int part = int(aPart + 0.5);
  float open = siteOpen(iSize.w);
  float grown = siteLife(iLife);
  int state = int(iState + 0.5);
  vec3 c;
  vec3 s;
  vec4 lean;
  float mat;
  kit(kind, part, iSize.xyz, c, s, lean, mat);
  if ((state & 1) != 0 || open < 0.01 || grown <= 0.001 || s.x <= 0.0) {
    gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
    return;
  }
  vec3 local = position * s;
  vec3 q = c + vec3(local.x * mix(1.0, lean.x, position.y) + lean.z * position.y, local.y, local.z * mix(1.0, lean.y, position.y) + lean.w * position.y);
  // A crane goes up from the ground, the rest grows where it stands.
  if (kind == CRANE) q.y *= grown;
  else q *= grown;
  float ch = cos(iPlace.z);
  float sh = sin(iPlace.z);
  vec3 world = vec3(iPlace.x + q.x * ch - q.z * sh, q.y, iPlace.y + q.x * sh + q.z * ch);
  vec4 view = viewMatrix * vec4(world, 1.0);
  gl_Position = projectionMatrix * view;
  vView = view.xyz;
  vLocal = local;
  vSize = s;
  vMat = vec2(mat, open * ((state & 2) != 0 ? 0.6 : 1.0));
}
`;

export const PROP_FRAGMENT = /* glsl */ `
${COMMON_FRAGMENT}
${NIGHT_TONE_GLSL}
${INK_GLSL}
uniform vec3 uYellow;    // machines
uniform vec3 uDark;      // tracks, hook, bucket
uniform vec3 uConcrete;
uniform vec3 uPost;
uniform vec3 uBoardFace;
uniform vec3 uBoardBand;
uniform vec3 uEarth;
uniform vec3 uGlass;
uniform vec3 uSilhouette; // under a lens
uniform vec3 uLamp;       // the warning light on top of a crane, steady
uniform vec3 uLightDir;
uniform float uDusk;
uniform float uNight;

varying vec3 vLocal;
varying vec3 vView;
flat varying vec3 vSize;
flat varying vec2 vMat;

void main() {
  vec3 normal = normalize(transpose(mat3(viewMatrix)) * normalize(cross(dFdx(vView), dFdy(vView))));
  float light = 0.55 + 0.45 * (0.5 + 0.5 * dot(normal, uLightDir));
  float px = length(vec2(fwidth(vLocal.x) + fwidth(vLocal.z), fwidth(vLocal.y)));
  int mat = int(vMat.x + 0.5);
  // Which face of the box this is, and where on it: the axis the point sits at the end of.
  vec2 e = abs(abs(vLocal.xz) - vSize.xz * 0.5);
  float ey = min(abs(vLocal.y), abs(vLocal.y - vSize.y));
  bool sideX = e.x < e.y && e.x < ey; // on a face across x: u runs along z
  bool flat_ = ey <= e.x && ey <= e.y;
  float alpha = vMat.y;
  vec3 color = uYellow;
  float lamp = 0.0;
  if (mat == 0) {
    // An open truss: chords along the edges, rungs and diagonals between them; the rest is cut out.
    vec2 q = flat_ ? vLocal.xz + vSize.xz * 0.5 : sideX ? vec2(vLocal.z + vSize.z * 0.5, vLocal.y) : vec2(vLocal.x + vSize.x * 0.5, vLocal.y);
    vec2 span = flat_ ? vSize.xz : sideX ? vec2(vSize.z, vSize.y) : vec2(vSize.x, vSize.y);
    bool tall = span.y > span.x;
    float along = tall ? q.y : q.x;
    float across = tall ? q.x : q.y;
    float width = tall ? span.x : span.y;
    float chord = ink(min(across, width - across), 0.07, px);
    float panel = width;
    float k = floor(along / panel);
    float fa = along - k * panel;
    if (mod(k, 2.0) > 0.5) fa = panel - fa;
    float diag = ink(abs(fa - across) * 0.7071, 0.05, px);
    float rung = ink(repeatDist(along, panel), 0.045, px);
    float t = max(chord, max(diag, rung));
    alpha *= t;
    if (alpha < 0.03) discard;
  } else if (mat == 2) {
    color = uDark;
  } else if (mat == 3) {
    color = uConcrete;
  } else if (mat == 4) {
    color = uDark;
  } else if (mat == 5) {
    // The board of a sign: white, a band in the colour of the site on top, a few lines of text below.
    float y = vLocal.y / max(vSize.y, 0.01);
    color = uBoardFace;
    if (y > 0.72) color = uBoardBand;
    else if (vLocal.z > vSize.z * 0.4) {
      float line = (1.0 - step(0.3, fract(y * 7.0))) * step(0.14, y) * step(abs(vLocal.x), vSize.x * 0.36);
      color = mix(color, uDark, 0.5 * line * (1.0 - smoothstep(0.02, 0.06, px)));
    }
    if (abs(vLocal.x) > vSize.x * 0.5 - 0.05 || vLocal.y < 0.05 || vLocal.y > vSize.y - 0.05) color = uDark;
  } else if (mat == 6) {
    color = uPost;
  } else if (mat == 7) {
    // A pit: darker towards its middle, as if it went down; a lighter ramp along one side.
    vec2 q = abs(vLocal.xz) / max(vSize.xz * 0.5, vec2(0.01));
    float edge = 1.0 - max(q.x, q.y);
    color = uEarth * mix(1.0, 0.62, smoothstep(0.02, 0.4, edge));
    color = mix(color, uEarth * 1.15, (1.0 - smoothstep(0.1, 0.2, abs(vLocal.x / vSize.x + 0.3))) * step(0.0, vLocal.z) * 0.6);
  } else if (mat == 8) {
    color = uEarth * 0.92;
  } else if (mat == 9) {
    // A cab: dark glass above a sill.
    color = mix(uYellow, uGlass, step(0.42, vLocal.y / max(vSize.y, 0.01)) * step(vLocal.y / max(vSize.y, 0.01), 0.9));
  }
  if (mat == 1 && vSize.y > 3.0 && vLocal.y > vSize.y - 0.45) lamp = 1.0; // the light on the tower head
  color = nightTone(color) * light;
  color = mix(color, uLamp, lamp * uNight);
  color = mix(color, uSilhouette * (0.8 + 0.2 * light), uDusk * (1.0 - lamp * 0.5));
  gl_FragColor = vec4(applyFog(color, length(vView)), alpha);
}
`;

// ---------------------------------------------------------------------------------------------------------
// Workers

export const WORKER_VERTEX = /* glsl */ `
${LIFE_GLSL}
${NIGHT_TONE_GLSL}
attribute float aPart;  // 0 body, 1 head, 2 helmet, 3 plank
attribute vec4 iPos;    // x, y, z, heading of the way (cos, sin)
attribute vec4 iWalk;   // span, phase, slot, flags (1 hidden, 2 dimmed)
attribute vec2 iLife;

uniform float uMotion;  // 1 walking, 0 standing (reduced motion, the lowest graphics level)
uniform vec3 uVest;
uniform vec3 uSkin;
uniform vec3 uHelmet;
uniform vec3 uPlank;
uniform vec3 uTrousers;
uniform vec3 uSilhouette;
uniform float uDusk;

varying vec3 vView;
flat varying vec3 vColor;
varying float vY;

const float SPEED = 0.7;  // metres per second
const float PAUSE = 1.8;  // seconds of work at each end

void main() {
  int flags = int(iWalk.w + 0.5);
  float open = siteOpen(iWalk.z);
  float grown = siteLife(iLife);
  bool plank = aPart > 2.5;
  if ((flags & 1) != 0 || open < 0.5 || grown <= 0.001 || (plank && iPos.y < 0.1)) {
    gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
    return;
  }
  float span = iWalk.x;
  vec2 axis = vec2(cos(iPos.w), sin(iPos.w));
  vec2 wall = vec2(axis.y, -axis.x);
  vec3 world;
  if (plank) {
    // The deck under his feet: as long as his way, as deep as the room between wall and scaffold.
    vec2 at = iPos.xz + axis * position.x * 2.0 * (span * 0.5 + 0.6) + wall * (position.z * 0.5);
    world = vec3(at.x, iPos.y - 0.06 + position.y * 0.06, at.y);
  } else {
    float walk = max(span / SPEED, 0.01);
    float cycle = 2.0 * walk + 2.0 * PAUSE;
    float t = mod(uClock * uMotion + iWalk.y * cycle, cycle);
    float s;
    float dir;
    float working;
    if (span < 0.05) { s = 0.5; dir = 1.0; working = 1.0; }
    else if (t < walk) { s = smoothstep(0.0, 1.0, t / walk); dir = 1.0; working = 0.0; }
    else if (t < walk + PAUSE) { s = 1.0; dir = 1.0; working = 1.0; }
    else if (t < 2.0 * walk + PAUSE) { s = 1.0 - smoothstep(0.0, 1.0, (t - walk - PAUSE) / walk); dir = -1.0; working = 0.0; }
    else { s = 0.0; dir = -1.0; working = 1.0; }
    vec2 at = iPos.xz + axis * (s - 0.5) * span;
    // On the ground the wall is behind him; he faces it to work, and walks along it.
    vec2 face = working > 0.5 ? wall : axis * dir;
    vec2 side = vec2(face.y, -face.x);
    vec3 p = position * grown;
    // A small bob while walking, a nod while working: calm, nothing jumps.
    float bob = uMotion * (working > 0.5 ? 0.03 * max(0.0, sin(t * 5.0)) : 0.045 * abs(sin(t * 7.5)));
    vec2 xz = at + side * p.x + face * p.z;
    world = vec3(xz.x, iPos.y + p.y + bob, xz.y);
  }
  vec4 view = viewMatrix * vec4(world, 1.0);
  gl_Position = projectionMatrix * view;
  vView = view.xyz;
  vY = plank ? 2.0 : position.y;
  vec3 color = aPart < 0.5 ? uVest : aPart < 1.5 ? uSkin : aPart < 2.5 ? uHelmet : uPlank;
  vColor = mix(nightTone(color), mix(uSilhouette, color, aPart < 0.5 || (aPart > 1.5 && aPart < 2.5) ? 0.45 : 0.1), uDusk);
  if ((flags & 2) != 0) vColor = mix(vColor, uSilhouette, 0.4);
}
`;

export const WORKER_FRAGMENT = /* glsl */ `
${COMMON_FRAGMENT}
${NIGHT_TONE_GLSL}
${REST_DEPTH_GLSL}
uniform vec3 uLightDir;
uniform vec3 uTrousers;
uniform float uDusk;

varying vec3 vView;
flat varying vec3 vColor;
varying float vY;

void main() {
  restDepth();
  vec3 normal = normalize(transpose(mat3(viewMatrix)) * normalize(cross(dFdx(vView), dFdy(vView))));
  float light = 0.56 + 0.44 * (0.5 + 0.5 * dot(normal, uLightDir));
  // Trousers below the vest; the vest has a light band round it.
  vec3 color = vColor;
  if (vY < 0.78) color = mix(nightTone(uTrousers), color * 0.5, uDusk);
  else if (vY > 1.0 && vY < 1.1) color = mix(color, vec3(1.0), 0.55 * (1.0 - uDusk));
  gl_FragColor = vec4(applyFog(color * mix(light, 0.7 + 0.3 * light, uDusk), length(vView)), 1.0);
}
`;
