/**
 * The vertex shader of the buildings and the far-view blocks: one unit geometry shaped per instance into body, roof,
 * spire and annexes, the build-up, and the colour of a building with its states. `../building-shaders.ts` says what a
 * building shows.
 */

import { DUSK_VERTEX } from "../dusk.js";
import { BITS } from "../shaders.js";
import { POINTER } from "../../pointer-mark.js";
import {
  SPIRE_FOOT_GROW_PX,
  SPIRE_FOOT_PX,
  SPIRE_LENGTH_GROW_PX,
  SPIRE_LENGTH_PX,
  SPIRE_MAX_SHARE,
  SPIRE_MIN,
  SPIRE_SHARE,
  SPIRE_STRETCH_MAX,
} from "../../building-shape.js";
import { ANNEX_SHAPES } from "./annex-shapes.js";
import { FORMS, MATERIAL_TABLES } from "./forms.js";

export const BUILDING_VERTEX = /* glsl */ `
${BITS}
${DUSK_VERTEX}
attribute float aPart;   // 0 body, 1 roof base, 2 roof top, 3 spire base, 4 spire tip, 5 to 8 the four annexes
attribute vec4 iLot;     // centre x, centre z, width, depth
attribute float iHeight; // total height including the roof
attribute vec4 iMeta;    // roof shape, flags, state, 2 × facade code (render/construction.ts) + 1 if opened (the body is drawn as slabs by the cutaway layer)
attribute float iColor;  // index into the palette texture
attribute float iGrow;   // build-up: seconds until this building starts to rise (render/growth.ts)
attribute float iSpire;  // height of the spire in metres (spireHeight() in render/building-shape.ts), 0 without one
#ifndef BLOCK
attribute vec4 iForm;    // building form, entrance doors (0..3), 1 = the form is a guess, 1 = other types refer to it
#endif
#ifdef GHOST
attribute float iGhost;  // how the ghost is drawn (GhostLook)
flat varying float vGhost;
#endif

uniform sampler2D uPalette;
uniform float uJitter;
uniform float uGrowTime; // seconds since the build-up began; later than any start while nothing grows
uniform float uGrowRise; // seconds one building takes to rise
uniform vec2 uViewport;  // CSS pixels of the canvas; 0 where the material does not get them
const float SPIRE_FOOT_PX = ${SPIRE_FOOT_PX.toFixed(1)}; // narrowest foot of a spire on screen, CSS pixels
const float SPIRE_FOOT_GROW_PX = ${SPIRE_FOOT_GROW_PX.toFixed(2)}; // what the tallest spire adds to it (spireFootPx)
const float SPIRE_SHARE = ${SPIRE_SHARE.toFixed(2)};
const float SPIRE_MAX_SHARE = ${SPIRE_MAX_SHARE.toFixed(2)};
const float SPIRE_LOW_HEIGHT = ${(SPIRE_MIN / SPIRE_SHARE).toFixed(3)}; // below it the lowest spire is the usual share
const float SPIRE_LENGTH_PX = ${SPIRE_LENGTH_PX.toFixed(1)}; // shortest spire on screen from afar, CSS pixels (spireDrawnLength)
const float SPIRE_LENGTH_GROW_PX = ${SPIRE_LENGTH_GROW_PX.toFixed(1)}; // what the tallest spire adds to it
const float SPIRE_STRETCH_MAX = ${SPIRE_STRETCH_MAX.toFixed(1)}; // a spire from afar is at most this many times as long
uniform vec3 uDim;
uniform vec3 uHighlight;
uniform vec3 uSelect;
uniform vec4 uPointer;    // the building another part of the window points at: middle of its lot, 1 while there is one (pointer-mark.ts)
uniform vec3 uPointColor;

varying vec3 vLocal;      // metres from the centre of the footprint, y from the ground; in an annex from its own centre and bottom
varying vec3 vView;        // position in view space
varying float vPart;       // 0 body, 1 roof, 2 spire, 3 to 6 the four annexes
flat varying vec3 vSize;   // width, total height, depth; in an annex its own size
flat varying vec3 vColor;
flat varying vec4 vMeta;   // roof shape, flags, state, height of the body
flat varying vec4 vForm;   // building form, doors, guessed, 1 = the second annex is the lantern of a landmark
flat varying vec2 vNight;  // share of the night grade this building takes, 1 = its windows are lit at night
#ifndef BLOCK
flat varying float vWork;  // facade code under construction: 0 none, 1 + percent of a new facade, 102 a demolition
flat varying float vTrim;  // curtain tone and style from the ID of the type (trimOf in render/facade-detail.ts)
flat varying float vMaterial; // wall material (WallMaterial in render/facade-detail.ts)
flat varying vec4 vMatA;   // its look: course, length, shift, tone (MaterialLook)
flat varying vec4 vMatB;   // joints across, joints along, rib, base
flat varying vec4 vMatC;   // figures that follow the windows: band, pilaster, steel, 1 = it has one of them
#endif

#ifndef BLOCK
${FORMS}
${MATERIAL_TABLES}
${ANNEX_SHAPES}
#endif

void main() {
  int roof = int(iMeta.x + 0.5);
  int flags = int(iMeta.y + 0.5);
  int state = int(iMeta.z + 0.5);
  if ((state & STATE_HIDDEN) != 0) {
    gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
    return;
  }
#ifndef BLOCK
  // Only a public service has a third and a fourth annex. For every other building their vertices end here,
  // before anything is computed: they are most of what the two boxes cost.
  if (aPart > 6.5 && iForm.x < 10.5) {
    gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
    return;
  }
#endif

  // Opened building: the cutaway layer draws the body as slabs. Roof and spire stay as a lid.
  bool opened = mod(iMeta.w, 2.0) > 0.5;
  if (opened && aPart < 0.5) {
    gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
    return;
  }

  // Build-up: the height follows the clock and eases out. A building that has not started is not drawn.
  float grow = clamp((uGrowTime - iGrow) / uGrowRise, 0.0, 1.0);
  if (grow <= 0.0) {
    gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
    return;
  }
  grow = 1.0 - (1.0 - grow) * (1.0 - grow) * (1.0 - grow);

  float w = iLot.z;
  float d = iLot.w;
  float h = iHeight * grow;
  float m = min(w, d);

  // Roof heights: bodyHeight() in render/building-shape.ts computes the same, keep both in step.
  float roofH = 0.0;
  vec2 baseScale = vec2(0.0);
  vec2 topScale = vec2(0.0);
  float lantern = 0.0;
#ifndef BLOCK
  if ((flags & FLAG_NOT_ANALYZED) == 0) {
    if (roof == ROOF_TRUSS) {            // open framework: a lattice storey
      roofH = min(3.0, h * 0.4);
      baseScale = vec2(1.0);
      topScale = vec2(1.0);
    } else if (roof == ROOF_GABLE) {     // ridge along the longer side
      roofH = min(m * 0.35, h * 0.3);
      baseScale = vec2(1.04);
      topScale = w >= d ? vec2(1.04, 0.0) : vec2(0.0, 1.04);
    } else if (roof == ROOF_KIOSK) {     // overhanging pyramid
      roofH = min(m * 0.45, h * 0.5);
      baseScale = vec2(1.22);
    } else if (roof == ROOF_OTHER) {     // truncated pyramid
      roofH = min(m * 0.3, h * 0.3);
      baseScale = vec2(1.0);
      topScale = vec2(0.55);
    }
    // lanternHeight() in render/building-shape.ts.
    if ((flags & FLAG_LANDMARK) != 0) lantern = clamp(m * 0.3, 1.4, 4.5) * grow;
  }
#endif
  float bodyH = h - roofH;

  vec3 p;
  vec3 local;
  vec3 size = vec3(w, h, d);
  float part = aPart < 0.5 ? 0.0 : aPart < 2.5 ? 1.0 : 2.0;
  float spireRank = -1.0; // rank of the spire among all spires, 0..1 (spireRank() in render/building-shape.ts); -1: none
  if (aPart < 0.5) {
    p = vec3(position.x * w, position.y * bodyH, position.z * d);
  } else if (aPart < 1.5) {
    p = vec3(position.x * w * baseScale.x, bodyH, position.z * d * baseScale.y);
  } else if (aPart < 2.5) {
    p = vec3(position.x * w * topScale.x, h, position.z * d * topScale.y);
  } else if (aPart < 4.5) {
    p = vec3(0.0, h, 0.0);
    // The spire of a capped building, also on the far-view block that a capped building is by itself
    // (render/city-index.ts). Its height comes from spireHeight() in render/building-shape.ts, its foot from
    // spireFoot() there; it stands on the lantern if there is one, and on the battlements of a customs gate
    // (serviceCrown() there).
    if (iSpire > 0.0 && (flags & FLAG_NOT_ANALYZED) == 0) {
      float s = max(max(0.5, m * 0.1), iSpire * 0.045);
      // From afar the foot stays about two pixels wide, so the spires of the outliers still show in the overview,
      // where a block and its spire are all that is left of a capped building. The tallest spires are wider there
      // (spireFootPx() in render/building-shape.ts), so the greatest outlier stands out from the rest.
      float depth = -(viewMatrix * vec4(iLot.x, h, iLot.y, 1.0)).z;
      float rank = clamp((iSpire / max(iHeight, SPIRE_LOW_HEIGHT) - SPIRE_SHARE) / (SPIRE_MAX_SHARE - SPIRE_SHARE), 0.0, 1.0);
      spireRank = rank;
      float footPx = SPIRE_FOOT_PX + SPIRE_FOOT_GROW_PX * rank;
      if (uViewport.y > 0.5 && depth > 0.0) s = max(s, footPx * depth / (projectionMatrix[1][1] * uViewport.y));
      float crown = lantern;
#ifndef BLOCK
      if (int(iForm.x + 0.5) == FORM_CUSTOMS && roofH <= 0.0 && lantern <= 0.0) crown = 0.9;
#endif
      // From afar a spire is drawn at least so long on screen that the order of the outliers shows as the order of
      // their needles (spireDrawnLength() in render/building-shape.ts), at most SPIRE_STRETCH_MAX times its length.
      float len = iSpire;
      if (uViewport.y > 0.5 && aPart > 3.5) {
        vec4 a = projectionMatrix * viewMatrix * vec4(iLot.x, h + crown, iLot.y, 1.0);
        vec4 b = projectionMatrix * viewMatrix * vec4(iLot.x, h + crown + 1.0, iLot.y, 1.0);
        if (a.w > 0.0 && b.w > 0.0) {
          float pxPerMetre = length((b.xy / b.w - a.xy / a.w) * uViewport * 0.5);
          if (pxPerMetre > 0.0) len = max(iSpire, min((SPIRE_LENGTH_PX + SPIRE_LENGTH_GROW_PX * rank * rank) / pxPerMetre, iSpire * SPIRE_STRETCH_MAX));
        }
      }
      p = aPart < 3.5 ? vec3(position.x * 2.0 * s, h + crown - 0.01, position.z * 2.0 * s) : vec3(0.0, h + crown + len * grow, 0.0);
    }
  } else {
    p = vec3(0.0);
#ifndef BLOCK
    vec3 c;
    vec3 s;
    vec4 lean;
    bool foot;
    int slot = int(aPart - 4.5);
    annex(int(iForm.x + 0.5), slot, w, d, bodyH, h, roofH, iForm.y > 0.5, lantern, c, s, lean, foot);
    // An opened building keeps what stands on its roof; what stands at its foot would hide the slabs.
    if ((flags & FLAG_NOT_ANALYZED) != 0 || s.x <= 0.0 || (opened && foot)) {
      gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
      return;
    }
    // The fragment shader gets the place in the box before it leans: its patterns follow the lean.
    local = position * s;
    p = c + vec3(local.x * mix(1.0, lean.x, position.y) + lean.z * position.y, local.y, local.z * mix(1.0, lean.y, position.y) + lean.w * position.y);
    size = s;
    part = 3.0 + float(slot);
#endif
  }
  if (part < 2.5) local = p;

  vec4 view = viewMatrix * vec4(iLot.x + p.x, p.y, iLot.y + p.z, 1.0);
  gl_Position = projectionMatrix * view;
  vView = view.xyz;
  vLocal = local;
  vPart = part;
  vSize = size;
  vMeta = vec4(iMeta.x, iMeta.y, iMeta.z, bodyH);
#ifdef GHOST
  vGhost = iGhost;
#endif
  float lit = 0.0;
#ifndef BLOCK
  // The third component carries "guessed" in bit 0 and the trim above it (packGuessAndTrim in render/facade-detail.ts).
  vForm = vec4(iForm.x, iForm.y, mod(iForm.z, 2.0), lantern > 0.0 ? 1.0 : 0.0);
  vTrim = floor(iForm.z * 0.5 + 0.01);
  int material = WALL_MATERIAL[min(int(iForm.x + 0.5), 16)];
  vMaterial = float(material);
  vMatA = MAT_A[material];
  vMatB = MAT_B[material];
  vMatC = MAT_C[material];
  vWork = floor(iMeta.w * 0.5 + 0.01);
  lit = iForm.w;
#else
  vForm = vec4(0.0);
#endif

  int index = int(iColor + 0.5);
  vec3 color = texelFetch(uPalette, ivec2(index & 255, index >> 8), 0).rgb;
  color *= 1.0 + (fract(sin(dot(iLot.xy, vec2(12.9898, 78.233))) * 43758.5453) - 0.5) * uJitter;
  vec3 raw = color;
  // How much of the night grade the fragment shader applies. What is dimmed already has the colour of the night
  // ground (uDim follows the appearance); what is marked must be as clear on dark ground as by day.
  float tone = 1.0;
  if ((flags & FLAG_TEST) != 0) color = mix(color, vec3(dot(color, vec3(0.299, 0.587, 0.114))), 0.75);
  if ((flags & FLAG_ABSTRACT) != 0) color = mix(color, vec3(1.0), 0.4);
  if ((flags & FLAG_NOT_ANALYZED) != 0) tone = 0.0;
  if ((state & STATE_DIMMED) != 0) { color = mix(color, uDim, 0.8); tone = 0.0; }
  if ((state & STATE_HIGHLIGHTED) != 0) { color = mix(color, uHighlight, 0.55); tone = 0.3; }
  if ((state & STATE_SELECTED) != 0) { color = mix(color, uSelect, 0.75); tone = 0.12; }
  if ((state & STATE_HOVERED) != 0) { color = mix(color, vec3(1.0), 0.22); tone *= 0.6; }
  // The spire of a capped building: lighter than its building, the more the taller it is, so
  // the needle reads against the roofs of its own colour from afar. Not on what a lens dims; at dusk the lens leads.
  if (spireRank >= 0.0 && (state & STATE_DIMMED) == 0) color = mix(color, vec3(1.0), 0.4 * spireRank);
  vColor = duskBuilding(raw, color, state);
#ifndef GHOST
  // Pointed at from the structure tree: far stronger than the hover, at every time of day, and not graded by the
  // night. Known by the middle of its lot, so a change of the target writes a uniform and no attribute.
  if (uPointer.z > 0.5 && abs(iLot.x - uPointer.x) < 0.01 && abs(iLot.y - uPointer.y) < 0.01) {
    vColor = mix(vColor, uPointColor, ${POINTER.tint.toFixed(2)});
    tone = 0.0;
  }
#endif
  // At dusk the colours above are final: the lens has its own.
  vNight = vec2(tone * (1.0 - uDusk), lit);
}
`;
