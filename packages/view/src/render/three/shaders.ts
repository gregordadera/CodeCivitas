/**
 * All GLSL of the renderer in one module: a later move to WebGPU means rewriting this file and the
 * material setup, not the application.
 *
 * The shaders are written for three.js `ShaderMaterial` on WebGL 2 (GLSL ES 3.00 behind three's prefix).
 * Colours are handled directly in display space; nothing here uses three's lighting or colour management.
 *
 * Bit values must match `Flag` (core/city.ts) and `NodeState` (render/types.ts).
 *
 * Times of day: every shader ends with one call into the GLSL of `dusk.ts`; the night comes in as colours (themed
 * uniforms and the grade `nightTone`), see there. The buildings, the arcs and the townscape (parks, sky, trees,
 * people, cars) have their own files: `building-shaders.ts`, `arc-shaders.ts`, `town-shaders.ts`.
 */

import { DUSK_FRAGMENT, DUSK_LABEL, DUSK_VERTEX, NIGHT_TONE_GLSL } from "./dusk.js";
import { GROUND_DETAIL_GLSL } from "./ground-shaders.js";
import { HATCH_FRAGMENT } from "./hatch-shaders.js";
import { POINTER } from "../pointer-mark.js";
import { BOX_GLSL, DASH_GLSL } from "../label-frame.js";
import { GLOW_FIELD_EDGE, GLOW_STRENGTH, LIT_CORE } from "../label-look.js";
import { GROUND_PATTERN } from "../street-detail.js";

export const BITS = /* glsl */ `
const int FLAG_ABSTRACT = 1;
const int FLAG_GENERATED = 2;
const int FLAG_TEST = 4;
const int FLAG_LANDMARK = 8;
const int FLAG_SPIRE = 16;
const int FLAG_NOT_ANALYZED = 64;
const int FLAG_PART_GENERATED = 128; // set by the view, not in the package (Buildings.setPartGenerated)

const int STATE_DIMMED = 1;
const int STATE_HIDDEN = 2;
const int STATE_HIGHLIGHTED = 4;
const int STATE_SELECTED = 8;
const int STATE_HOVERED = 16;
const int STATE_SCAFFOLD = 32;
const int STATE_HATCHED = 64;
const int STATE_DOTTED = 128;

const int ROOF_FLAT = 0;
const int ROOF_TRUSS = 1;
const int ROOF_GABLE = 2;
const int ROOF_KIOSK = 3;
const int ROOF_OTHER = 4;
`;

export const COMMON_FRAGMENT = /* glsl */ `
uniform vec3 uFogColor;
uniform float uFogNear;
uniform float uFogFar;

vec3 applyFog(vec3 color, float distance) {
  return mix(color, uFogColor, smoothstep(uFogNear, uFogFar, distance) * 0.55);
}

// 1 on the lines x = ..., -1, 0, 1, ..., anti-aliased; fades out before the lines get denser than the pixels.
// 'w' is the change of x per pixel. Taking it as an argument keeps derivatives out of branches: a shader that
// asks for a derivative inside an 'if' is compiled so that both sides of every enclosing 'if' always run.
float gridLineW(float x, float w) {
  float line = 1.0 - smoothstep(0.0, 1.5 * w, abs(fract(x + 0.5) - 0.5));
  return line * (1.0 - smoothstep(0.18, 0.45, w));
}

float gridLine(float x) {
  return gridLineW(x, fwidth(x));
}
`;

// ---------------------------------------------------------------------------------------------------------
// Cutaway: the opened building as a stack of slabs, one instance per slab on the footprint of the
// building. Opening pushes the slabs apart by the seam, from the top down, and fades their colours in from the
// colour of the body. The slab being read carries a frame; a subdued slab is mixed towards the ground; a hatched
// slab carries the stripes of a hatched building (hatch-shaders.ts), which come in with its colour; a slab whose
// lines changed since the last commit carries the tubes of a scaffold across its sides.

export const CUTAWAY_VERTEX = /* glsl */ `
${NIGHT_TONE_GLSL}
attribute vec4 iSlab;   // bottom, top in metres, flags (1 subdued, 2 under the pointer, 4 marked, 8 hatched, 16 under construction), order 0 top .. 1 lowest
attribute vec3 iColor;

uniform vec4 uLot;      // centre x, centre z, width, depth
uniform float uOpen;    // 0 closed .. 1 open
uniform float uSeam;    // gap between two slabs in metres
uniform float uStagger; // share of the time by which the lowest slab starts later
uniform vec3 uBase;     // colour of the building as a body, as the day shows it
uniform vec3 uMutedDay; // what a subdued slab is mixed towards without a lens: by day or at night
uniform vec3 uMutedDusk;
uniform float uDusk;

varying vec3 vLocal;       // metres from the centre of the footprint, y from the bottom of the slab
varying vec3 vView;
flat varying vec3 vSize;   // width, thickness, depth
flat varying vec3 vColor;
flat varying vec2 vFlags;       // flags, how far the slab has opened (0..1)

void main() {
  float t = clamp(uOpen * (1.0 + uStagger) - uStagger * iSlab.w, 0.0, 1.0);
  float open = t * t * (3.0 - 2.0 * t);
  float inset = 0.5 * uSeam * open;
  float y0 = iSlab.x + inset;
  float y1 = iSlab.y - inset;
  vec3 p = vec3(position.x * uLot.z, mix(y0, y1, position.y), position.z * uLot.w);
  vec4 view = viewMatrix * vec4(uLot.x + p.x, p.y, uLot.y + p.z, 1.0);
  gl_Position = projectionMatrix * view;
  vView = view.xyz;
  vLocal = vec3(p.x, p.y - y0, p.z);
  vSize = vec3(uLot.z, y1 - y0, uLot.w);

  int flags = int(iSlab.z + 0.5);
  vec3 color = iColor;
  if ((flags & 1) != 0) color = mix(color, mix(uMutedDay, uMutedDusk, uDusk), 0.68);
  if ((flags & 2) != 0) color = mix(color, vec3(1.0), 0.3);
  // The slabs start from the colour of the body, which the night has graded (the lens has its own colours).
  vColor = mix(mix(nightTone(uBase), uBase, uDusk), color, open);
  vFlags = vec2(iSlab.z, open);
}
`;

export const CUTAWAY_FRAGMENT = /* glsl */ `
${COMMON_FRAGMENT}
${HATCH_FRAGMENT}
uniform vec3 uLightDir;
uniform vec3 uMark;
uniform vec3 uScaffoldTube;
uniform vec3 uScaffoldDusk;
uniform float uDusk;

varying vec3 vLocal;
varying vec3 vView;
flat varying vec3 vSize;
flat varying vec3 vColor;
flat varying vec2 vFlags;

void main() {
  vec3 normal = normalize(transpose(mat3(viewMatrix)) * normalize(cross(dFdx(vView), dFdy(vView))));
  float light = 0.5 + 0.5 * (0.5 + 0.5 * dot(normal, uLightDir));
  bool top = normal.y > 0.9;
  bool alongZ = abs(normal.x) > abs(normal.z);
  float u = alongZ ? vLocal.z : vLocal.x;
  float faceWidth = alongZ ? vSize.z : vSize.x;
  float metresPerPixel = top ? max(fwidth(vLocal.x), fwidth(vLocal.z)) : max(fwidth(u), fwidth(vLocal.y));
  float edge = top
    ? min(vSize.x * 0.5 - abs(vLocal.x), vSize.z * 0.5 - abs(vLocal.z))
    : min(faceWidth * 0.5 - abs(u), min(vLocal.y, vSize.y - vLocal.y));
  // Hatching: taken outside the branch below, for the derivatives.
  float hatchAt = hatchCoord(hatchWorld(vView), normal);
  float hatchStep = length(vec2(dFdx(hatchAt), dFdy(hatchAt)));

  vec3 color = vColor;
  int flags = int(vFlags.x + 0.5);
  // A floor whose state carries a doubt: the stripes of a hatched building, under the edge lines and the frame.
  if ((flags & 8) != 0) color = hatchInk(color, vColor, hatchCover(hatchAt, hatchStep, sqrt(vSize.x * vSize.z)) * vFlags.y);
  // A dark line along the edges keeps slabs apart where the seam is narrower than a pixel.
  if (!top) color *= 1.0 - 0.24 * (1.0 - smoothstep(0.0, max(0.04, 1.2 * metresPerPixel), edge));
  // Under construction: standards every 2.4 m and a diagonal between them, in the steel of the scaffolds, with a
  // light and a dark edge so they read on every colour of a floor.
  if ((flags & 16) != 0 && !top) {
    float uu = u + faceWidth * 0.5;
    float aa = max(metresPerPixel, 0.01);
    float post = 1.0 - smoothstep(0.06, 0.06 + aa, abs(fract(uu / 2.4 + 0.5) - 0.5) * 2.4);
    float k = floor(uu / 2.4);
    float fu = uu - k * 2.4;
    if (mod(k, 2.0) > 0.5) fu = 2.4 - fu;
    float slope = vSize.y / 2.4;
    float brace = 1.0 - smoothstep(0.05, 0.05 + aa, abs(fu * slope - vLocal.y) / sqrt(1.0 + slope * slope));
    float ledger = 1.0 - smoothstep(0.05, 0.05 + aa, min(vLocal.y, vSize.y - vLocal.y));
    float tube = max(max(post, brace), ledger) * vFlags.y;
    vec3 steel = mix(uScaffoldTube, uScaffoldDusk, uDusk);
    color = mix(color, steel * 0.55, min(1.0, tube * 1.6) * 0.5);
    color = mix(color, steel * 1.25, tube * 0.85);
  }
  if ((flags & 4) != 0 && edge < max(0.12, 2.0 * metresPerPixel)) {
    color = uMark; // the floor being read
    light = 1.05;
  }
  // At dusk the floors glow in their colour, like everything a lens highlights.
  float lit = mix(light, 0.74 + 0.26 * light, uDusk);
  gl_FragColor = vec4(applyFog(color * lit, length(vView)), 1.0);
}
`;

// ---------------------------------------------------------------------------------------------------------
// Ground plates for land, regions, cities and districts: flat quads, drawn parents first without depth.
// Streets are simply the gaps that show the plate of the parent.
//
// What the ground says: open land is a meadow; the border of a region is a canal (an edge in Lynch's
// sense: the parts of a solution are islands; a package with a landscape has real water around the region instead,
// see landscape-shaders.ts, and 'uCanal' is 0); a city is asphalt, the street level; a district is paving in the
// colour of its project; a test city stands behind a fence. The texture is quiet and fades with the distance.
// Plate kind 7 is the land beyond the land: it only carries the meadow on to the horizon.
//
// The fragment shader comes in two variants: with '#define GROUND' for land and regions, without for cities and
// districts. Open land covers most of the screen, so it must not pay for what only the cities need, and back.
//
// From close by the ground has more to show (ground-shaders.ts; decoration, not on the lowest graphics level
// and not under a lens): tufts and flowers in the meadow, a grain in the asphalt, slabs on the pavement of a district,
// and along its edge the kerbstones where it lies at the street level of its city ('PLATE_STREET', set by the view)
// or a row of setts where it lies inside another district. The courses of the slabs turn with every level of
// nesting, so a district inside a district is told from its parent at eye level, where their shades are close.

export const PLATE_VERTEX = /* glsl */ `
${BITS}
${DUSK_VERTEX}
${NIGHT_TONE_GLSL}
attribute vec4 pLot;    // min x, min z, width, depth
attribute vec4 pMeta;   // node kind, flags, state, nesting depth
attribute float pColor; // index into the palette texture

uniform sampler2D uPalette;
uniform vec3 uLand;    // open land
uniform vec3 uMuted;   // what a dimmed plate is mixed towards
uniform vec3 uStreet;  // street level of a city
uniform vec3 uPaving;  // ground of a district
uniform vec3 uHighlight;
uniform vec4 uPointerPlate; // the plate of the area another part of the window points at; negative size: none (pointer-mark.ts)
uniform vec3 uPointColor;

varying vec2 vLocal;       // metres from the min corner
varying vec2 vWorld;       // metres on the land
varying vec3 vPlateView;   // the distance is taken per pixel: the land beyond the land is kilometres wide
flat varying vec2 vSize;
flat varying vec3 vColor;
flat varying vec4 vMeta;

void main() {
  int kind = int(pMeta.x + 0.5);
  int flags = int(pMeta.y + 0.5);
  int state = int(pMeta.z + 0.5);
  if ((state & STATE_HIDDEN) != 0) {
    gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
    return;
  }
  vec2 q = position.xz + 0.5;
  vec4 view = viewMatrix * vec4(pLot.x + q.x * pLot.z, 0.0, pLot.y + q.y * pLot.w, 1.0);
  gl_Position = projectionMatrix * view;
  vLocal = q * pLot.zw;
  vWorld = pLot.xy + vLocal;
  vSize = pLot.zw;
  vPlateView = view.xyz;
  vMeta = pMeta;

  int index = int(pColor + 0.5);
  vec3 tint = texelFetch(uPalette, ivec2(index & 255, index >> 8), 0).rgb;
  if ((flags & FLAG_TEST) != 0) tint = mix(tint, vec3(dot(tint, vec3(0.299, 0.587, 0.114))), 0.75);
  // The colour of the project as the ground shows it: graded at night, like the buildings that stand on it.
  vec3 shade = nightTone(tint);
  vec3 color = uLand;                                              // land, and the land beyond it
  if (kind == 1) color = uLand * 1.03;                             // region
  else if (kind == 2) color = mix(uStreet, shade, 0.2);            // city: the street level
  else if (kind >= 3 && kind < 7) color = mix(uPaving, shade, 0.2) * (1.0 - 0.035 * clamp(pMeta.w - 3.0, 0.0, 4.0)); // district
  if ((state & STATE_DIMMED) != 0) color = mix(color, uMuted, 0.65);
  if ((state & STATE_HIGHLIGHTED) != 0) color = mix(color, uHighlight, 0.4);
  if ((state & STATE_HOVERED) != 0) color = mix(color, uHighlight, 0.16);
  vColor = duskPlate(tint, color, kind == 7 ? 0 : kind, pMeta.w, state);
  // Pointed at from the structure tree: the whole plate, at every time of day; its outline is drawn over everything.
  if (uPointerPlate.z > 0.0 && all(lessThan(abs(pLot - uPointerPlate), vec4(0.01)))) vColor = mix(vColor, uPointColor, ${POINTER.plateTint.toFixed(2)});
}
`;

export const PLATE_FRAGMENT = /* glsl */ `
${BITS}
${COMMON_FRAGMENT}
${DUSK_FRAGMENT}
${GROUND_DETAIL_GLSL}
uniform vec3 uSelect;
uniform vec3 uOutline;
uniform vec3 uKerb;
uniform vec4 uLawnHole; // min x, min z, max x, max z of the city next to the eye; the land under it has no lawn
uniform vec3 uWater;
uniform vec3 uWaterDusk;
uniform float uCanal;     // 1: the border of a region is a canal; 0 where the landscape draws the water itself
uniform sampler2D uNoise; // smooth noise that tiles, see theme.ts

varying vec2 vLocal;
varying vec2 vWorld;
varying vec3 vPlateView;
flat varying vec2 vSize;
flat varying vec3 vColor;
flat varying vec4 vMeta;

const int PLATE_STREET = 128; // a district that lies at the street level of its city (PlateLayer)
const vec2 KERB = vec2(${GROUND_PATTERN.kerb[0].toFixed(3)}, ${GROUND_PATTERN.kerb[1].toFixed(3)}); // width and length of a kerbstone
const float EDGING = ${GROUND_PATTERN.edging.toFixed(3)};

void main() {
  float vDistance = length(vPlateView);
  int kind = int(vMeta.x + 0.5);
  int flags = int(vMeta.y + 0.5);
  int state = int(vMeta.z + 0.5);
  float edge = min(min(vLocal.x, vSize.x - vLocal.x), min(vLocal.y, vSize.y - vLocal.y));
  vec2 perPixel = fwidth(vLocal);
  float metresPerPixel = max(perPixel.x, perPixel.y);
  float pixelArea = groundArea(vLocal);
  vec3 color = vColor;
  float fog = smoothstep(uFogNear, uFogFar, vDistance) * 0.55;

#ifdef GROUND
  // Meadow: soft, large patches. The texture has mip levels, so they fade out with the distance by themselves.
  float patches = texture(uNoise, vWorld / 115.0).r;
  color *= 1.0 + (patches - 0.5) * 0.11 * (1.0 - uDusk);
  // From close by: tufts of grass and small flowers.
  float grassy = grassSeen(metresPerPixel);
  // Not under the city next to the eye ('uLawnHole'): its plate always covers the land there, and near the eye that
  // is most of the screen.
  if (grassy > 0.0 && (vWorld.x < uLawnHole.x || vWorld.y < uLawnHole.y || vWorld.x > uLawnHole.z || vWorld.y > uLawnHole.w)) color = lawn(color, vWorld, pixelArea, metresPerPixel, grassy);
  if (kind == 1 && uCanal > 0.5) {
    // The border of a region is water: a canal a few metres inside the plate, with a bank on both sides.
    float aa = max(0.2, metresPerPixel);
    float canal = smoothstep(1.6 - aa, 1.6 + aa, edge) * (1.0 - smoothstep(5.6 - aa, 5.6 + aa, edge));
    float bank = smoothstep(0.9 - aa, 0.9 + aa, edge) * (1.0 - smoothstep(6.3 - aa, 6.3 + aa, edge));
    color *= 1.0 - 0.1 * bank * (1.0 - smoothstep(0.6, 2.0, metresPerPixel));
    color = mix(color, mix(uWater, uWaterDusk, uDusk), canal * ((state & STATE_DIMMED) != 0 ? 0.45 : 1.0));
  }
  // The land beyond the land runs into the haze of the horizon.
  if (kind == 7) fog = max(fog, smoothstep(uFogNear, uFogFar * 0.7, vDistance));
#else
  bool alongZ = min(vLocal.x, vSize.x - vLocal.x) < min(vLocal.y, vSize.y - vLocal.y);
  float along = alongZ ? vLocal.y : vLocal.x;
  float paved = pavingSeen(pixelArea);
  if ((flags & FLAG_NOT_ANALYZED) != 0) {
    // Not analysed: dashed outline and hatching instead of a filled plate.
    bool border = edge < max(0.7, 2.0 * metresPerPixel) && fract(along / 6.0) < 0.6;
    bool hatch = abs(fract((vLocal.x + vLocal.y) / 5.0) - 0.5) < 0.06 && metresPerPixel < 1.2;
    if (!border && !hatch) discard;
    color = border ? uOutline : mix(vColor, uOutline, 0.45);
  } else if (kind == 2) {
    float w = max(0.25, metresPerPixel);
    color *= mix(0.9, 1.0, smoothstep(w, w * 1.6, edge));
    if ((flags & FLAG_TEST) != 0 && metresPerPixel < 1.6) {
      // Test projects stand apart: a fence around their city.
      float aa = max(0.12, metresPerPixel);
      float rail = (1.0 - smoothstep(0.0, aa, abs(edge - 1.0) - 0.16)) * step(fract(along / 3.2), 0.68);
      color = mix(color, uOutline, 0.7 * rail * (1.0 - uDusk));
    }
    // Asphalt from close by: a grain. The level of the noise follows the size of a pixel, so it needs no derivative here.
    if (paved > 0.0) color *= 1.0 + (textureLod(uNoise, vWorld / 1.9, log2(max(metresPerPixel / 0.03, 1.0))).r - 0.5) * 0.08 * paved;
  } else {
    float w = max(0.25, metresPerPixel);
    color *= mix(0.88, 1.0, smoothstep(w, w * 1.6, edge)); // kerb
    // Paving: joints that show from close by.
    // Paving: joints that show from close by; from closer still the slabs take their place.
    if (metresPerPixel < 0.35 && paved < 1.0) color *= 1.0 - 0.045 * max(gridLineW(vWorld.x / 2.0, perPixel.x / 2.0), gridLineW(vWorld.y / 2.0, perPixel.y / 2.0)) * (1.0 - uDusk) * (1.0 - paved);
    if (paved > 0.0) {
      // From close by: slabs, their courses turned with every level of nesting, and a border of stone along the edge.
      bool street = (flags & PLATE_STREET) != 0;
      bool turned = mod(vMeta.w, 2.0) > 0.5;
      float band = street ? KERB.x : EDGING;
      float acrossPx = alongZ ? perPixel.x : perPixel.y;
      float slab = turned ? slabs(vWorld.yx, perPixel.yx, metresPerPixel) : slabs(vWorld, perPixel, metresPerPixel);
      if (edge < band + 0.75 * acrossPx) {
        // The border: kerbstones of light granite towards the carriageway, a row of setts inside a district.
        // Only the few pixels along the edge pay for it.
        float alongPx = alongZ ? perPixel.y : perPixel.x;
        float inBand = 1.0 - smoothstep(band - 0.75 * acrossPx, band + 0.75 * acrossPx, edge);
        float piece = street ? KERB.y : EDGING;
        float joint = max(gridLineW(along / piece, alongPx / piece), (1.0 - smoothstep(0.0, 1.5 * acrossPx, abs(edge - band))) * (1.0 - smoothstep(0.18 * band, 0.45 * band, acrossPx)));
        vec3 stone = (street ? mix(vColor, uKerb, 0.72) : vColor * 0.95) * (1.0 - (street ? 0.2 : 0.12) * joint);
        color = mix(color * mix(1.0, slab, paved * (1.0 - inBand)), stone, inBand * paved);
      } else {
        color *= mix(1.0, slab, paved);
      }
    }
  }
#endif
  color = duskPlateRim(color, edge, metresPerPixel, state);
  if ((state & STATE_SELECTED) != 0 && edge < max(0.9, 3.0 * metresPerPixel)) color = uSelect;

  gl_FragColor = vec4(mix(color, uFogColor, fog), 1.0);
}
`;

// ---------------------------------------------------------------------------------------------------------
// Labels: one quad per glyph from a signed-distance-field atlas, anchored in the world, sized in pixels.
// A sign stands on a board: more quads of the same kind without a glyph (aUv.x == aUv.z). They come before the glyphs
// of their label, so the text lies on top. The kind of such a quad is in aUv.y (`FrameKind` of label-frame.ts): 0 fill,
// 1 solid rim, stem or leg, 2 dashed rim, 3 dashed stem (the roof the label names is hidden behind another building),
// 4 and 5 the light around a board at night, 6 its shadow by day. aUv.x holds the radius of its corners, aUv.w how far
// a light or shadow reaches. All of it in the one draw call of the labels.
//
// Neon: at night the letters of a lit label (`GlyphStyle` of label-look.ts) get a brighter core and a soft light in
// their own ink, read from the same distance field. The light is still. While a lens asks it stays only where the
// label says so (the selection, the words of the lens).

export const LABEL_VERTEX = /* glsl */ `
attribute vec3 aAnchor; // world position the label belongs to
attribute vec4 aRect;   // pixels relative to the anchor: left, bottom, width, height (y up)
attribute vec4 aUv;     // u0, v0, u1, v1 in the atlas; without a glyph: radius, kind, radius, reach
attribute vec4 aColor;  // ink by day, and the opacity
attribute vec4 aNight;  // ink at night; w: the style of a glyph as bits

uniform vec2 uViewport; // CSS pixels
uniform float uNight;   // 0 light mode .. 1 dark mode

varying vec2 vUv;
varying vec4 vColor;
flat varying float vPlate; // 0 glyph; 1 + the kind of a quad without one
varying vec2 vLocal;       // pixels from the bottom left of the quad
flat varying vec2 vSize;   // size of the quad in pixels
flat varying vec2 vShape;  // radius of the corners and reach of a light or shadow, pixels
flat varying int vStyle;   // style bits of a glyph

void main() {
  bool frame = aUv.x == aUv.z;
  vPlate = frame ? 1.0 + aUv.y : 0.0;
  vShape = frame ? aUv.xw : vec2(0.0);
  vStyle = int(aNight.w * 255.0 + 0.5);
  vec4 clip = projectionMatrix * viewMatrix * vec4(aAnchor, 1.0);
  vec2 q = position.xy + 0.5;
  // Snap the anchor to whole pixels so the text stays crisp.
  vec2 anchor = floor((clip.xy / clip.w * 0.5 + 0.5) * uViewport + 0.5);
  vec2 pixel = anchor + aRect.xy + q * aRect.zw;
  gl_Position = vec4((pixel / uViewport * 2.0 - 1.0) * clip.w, clip.z, clip.w);
  vUv = mix(aUv.xy, aUv.zw, q);
  vLocal = q * aRect.zw;
  vSize = aRect.zw;
  vColor = vec4(mix(aColor.rgb, aNight.rgb, uNight), aColor.a);
}
`;

export const LABEL_FRAGMENT = /* glsl */ `
${DUSK_LABEL}
uniform sampler2D uAtlas;
uniform vec3 uHalo;      // around the glyphs: light by day, dark at night
uniform vec3 uPlateDusk;
uniform float uNight;

${DASH_GLSL}
${BOX_GLSL}
varying vec2 vUv;
varying vec4 vColor;
flat varying float vPlate;
varying vec2 vLocal;
flat varying vec2 vSize;
flat varying vec2 vShape;
flat varying int vStyle;

// Ink as it reads on dark ground while a lens asks: a dark ink turns light, a light one keeps its colour. The
// colour of a project (the tube of a sign) turns plain as well: then only the lens speaks in colours.
vec3 duskInk(vec3 ink) {
  float lightInk = step(0.45, dot(ink, vec3(0.299, 0.587, 0.114)));
  if ((vStyle & 8) != 0) lightInk = 0.0;
  return mix(ink, mix(vec3(0.8, 0.85, 0.92), ink, lightInk), uDusk);
}

void main() {
  if (vPlate > 4.5) {
    // Light around a board at night, or its shadow by day: soft, strongest at the edge of the board.
    float reach = max(vShape.y, 0.001);
    float d = boxDistance(vLocal - reach, vSize - 2.0 * reach, vShape.x);
    float lit = vPlate > 6.5 ? 1.0 - max(uNight, uDusk) : vPlate > 5.5 ? max(uNight, uDusk) : uNight * (1.0 - uDusk);
    float a = vColor.a * softFall(max(d, 0.0), reach) * lit;
    if (a < 0.004) discard;
    gl_FragColor = vec4(vPlate > 6.5 ? vColor.rgb : duskInk(vColor.rgb), a);
    return;
  }
  if (vPlate > 2.5) {
    // A dashed rim or stem: the roof the label names is hidden behind another building. Dashes counted in CSS pixels
    // of the quad, so they hold still while zooming. In the ink (light at night); at dusk a dark ink turns light, as
    // the text on the plate does.
    float ink = vPlate > 3.5 ? dashedStemInk(vLocal, vSize) : dashedRimInk(vLocal, vSize);
    if (ink <= 0.0) discard;
    gl_FragColor = vec4(duskInk(vColor.rgb), vColor.a * ink);
    return;
  }
  if (vPlate > 0.5) {
    // The board of a sign and its frame, legs and stem. The board is light by day and dark at night and at dusk, so the
    // text on it reads on any facade; the frame is in the ink of the label, which at night is the light of its letters.
    float cover = boxCover(boxDistance(vLocal, vSize, vShape.x));
    if (cover <= 0.0) discard;
    vec3 c = vPlate > 1.5 ? duskInk(vColor.rgb) : mix(vColor.rgb, uPlateDusk, uDusk);
    gl_FragColor = vec4(c, vColor.a * cover);
    return;
  }
  float sd = texture(uAtlas, vUv).r;
  float aa = fwidth(sd) * 0.75 + 0.002;
  float fill = smoothstep(0.75 - aa, 0.75 + aa, sd);
  bool board = (vStyle & 1) != 0;
  // How much the letters are lit: at night, and while a lens asks only where the label keeps its light.
  float lit = (vStyle & 2) == 0 ? 0.0 : (vStyle & 4) != 0 ? max(uNight, uDusk) : uNight * (1.0 - uDusk);
  // The light around a letter, from the distance field: gone some three pixels out, strongest at the letter.
  float near = smoothstep(${GLOW_FIELD_EDGE.toFixed(2)}, 0.75, sd);
  float glow = near * near * ${GLOW_STRENGTH.toFixed(2)} * lit;
  if (board) {
    // On a board no halo is needed: the board is the ground the letters read on.
    vec3 ink = duskInk(vColor.rgb);
    vec3 core = mix(ink, vec3(1.0), ${LIT_CORE.toFixed(2)} * lit);
    float alpha = max(fill, glow) * vColor.a;
    if (alpha < 0.01) discard;
    gl_FragColor = vec4(mix(ink, core, fill), alpha);
    return;
  }
  // Coloured words (the signs of a lens) stand on buildings of a like colour, an orange name on an orange hotspot:
  // their halo is half again as wide, so they read. Grey words keep the narrow one.
  float tint = max(vColor.r, max(vColor.g, vColor.b)) - min(vColor.r, min(vColor.g, vColor.b));
  float edge = mix(0.52, 0.4, smoothstep(0.15, 0.35, tint));
  float halo = smoothstep(edge - aa, edge + aa, sd);
  vec3 color = duskLabel(uHalo, duskInk(vColor.rgb), fill);
  float alpha = max(fill, halo * 0.92);
  if (lit > 0.0) {
    // Lit letters without a board: the dark halo widens into a soft dark ground, and the light of the letters lies
    // on it, so they read over lit windows as well as over the dark land.
    float ground = smoothstep(0.1, 0.6, sd) * 0.7 * lit;
    vec3 ink = duskInk(vColor.rgb);
    color = mix(mix(color, ink, glow * (1.0 - fill)), mix(ink, vec3(1.0), ${LIT_CORE.toFixed(2)}), fill * lit);
    alpha = max(alpha, max(ground, glow));
  }
  alpha *= vColor.a;
  if (alpha < 0.01) discard;
  gl_FragColor = vec4(color, alpha);
}
`;
