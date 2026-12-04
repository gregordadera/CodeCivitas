/**
 * GLSL of the buildings and the far-view blocks. Written like `shaders.ts` for three.js `ShaderMaterial` on
 * WebGL 2; a move to WebGPU rewrites this file with the others.
 *
 * One unit geometry serves every building: a box (the body), a second ring of eight vertices on top of it (the
 * roof), a small pyramid (the spire) and four more boxes (the annexes). The vertex shader shapes roof, spire and
 * annexes per instance, so all buildings of a tile share one draw call. Normals come from screen-space
 * derivatives in the fragment shader, which keeps them correct for every shape without per-vertex data.
 *
 * What a building shows:
 * - **Roof** by kind of type, as before.
 * - **Building form** (`BuildingForm` in core) by what the type does: on the facade (how the windows sit, what the
 *   ground floor looks like) and by its annexes (canopy, portico, chimney, awning, clock tower, …): up to two for
 *   the eleven technical forms, up to four for a public service. A form that is only a guess from the name is
 *   drawn paler.
 * - **Public services** (forms 11 to 16) each have one sign that shows from afar and smaller ones for close
 *   by: police station (blue light, chequered band, patrol car), fire station (hose tower, red gates), hospital
 *   (white walls, helipad, H), post office (envelope on the roof, letter box, van), power plant (cooling tower or
 *   ringed chimney, power lines), customs gate (battlements, archway, barrier). An annex is a box whose top the
 *   form may narrow or push aside (`lean`): a pyramid, a cooling tower, a raised barrier. Signs are painted on a
 *   box, thin things are cut out of one. No form rests on colour alone, and none carries the sign of a
 *   real authority or company. What shines at night (blue light, ring of the helipad) shines steadily.
 * - **Windows:** one row per storey, and a storey is a fixed number of lines (`uStorey`), so heights can be
 *   counted. They fade out before they would get smaller than a few pixels; the storey lines stay.
 * - **Doors:** a public type has one to three entrances on its front, by the number of its public members; a type
 *   that is not public has only a small door at the back. Gates of stations, warehouses and factories stand open
 *   for public types and are shut otherwise.
 * - **Details from close by** (`render/facade-detail.ts`): the wall material repeats the building form at eye
 *   level (brick, glass raster, sheet metal, stone, tiles, boards, concrete, a riveted steel frame, bands under the
 *   windows, pilasters between them, plaster), from about 0.12 m per pixel,
 *   at every graphics level. Ornament, which means nothing, needs `uOrnament` (not on the lowest level): plinth and
 *   ground floor and the details of a roof from about 0.25 m per pixel, window frames, glazing bars and curtains
 *   (tone and style from the ID of the type, by day only) from about 0.12 m per pixel. Every pattern fades with its
 *   own period, so nothing flickers from afar; all of it steps back under a lens and at its dusk.
 * - **Landmarks** carry a golden band and a lantern on the roof.
 * - **Night**: everything above is drawn as by day and then graded once with `nightTone`, so a building
 *   keeps its hue and its details and loses its light. What must stand out (selection, highlight, hover) is graded
 *   less. After the grade the windows of a building that other types refer to are lit, in the one window colour;
 *   a building nobody refers to stays dark. From afar, where single windows are too small to draw, what is left of
 *   their light is a faint warm cast on the walls.
 * - **Hatching** (`STATE_HATCHED`): diagonal stripes over everything above, on walls, roofs and annexes and on
 *   the far-view blocks; `hatch-shaders.ts`. The outline of the selection stays free of it.
 * - **Under construction** (`render/construction.ts`): the facade code of a building rides in `iMeta.w` above its
 *   bit "opened" (`code * 2 + opened`). A renovation shows a new facade from the ground up to the share the code
 *   says, in courses, lighter and freshly jointed, and the old facade above it a little weathered; a demolition is
 *   grey with empty, dark windows that do not light up at night. The scaffold in front of it is
 *   `three/construction.ts`. Not on the far-view blocks.
 *
 * The front of every building is its south side (+z): that is where the camera stands at the start.
 * `render/building-shape.ts` computes the same heights for arcs, labels and tests; keep both in step.
 *
 * `#define BLOCK` strips roofs, annexes and surface detail for the far level.
 *
 * `#define GHOST` draws a building that is not there, or will not be: the preview of a drag in the build mode
 * and of a proposal, `three/drag.ts`. The same form, lighter and see-through; how it differs is per
 * instance (`iGhost`, `GhostLook` in `render/preview.ts`): hatched in the warning colour where it cannot stand, its
 * colour drained and thinner where it goes away, paler where its place is an estimate (the hatching of an estimate
 * comes with the state bit, as for every building whose state carries a doubt).
 */

import { DUSK_FRAGMENT, DUSK_VERTEX, NIGHT_TONE_GLSL } from "./dusk.js";
import { HATCH_FRAGMENT } from "./hatch-shaders.js";
import { BITS, COMMON_FRAGMENT } from "./shaders.js";
import { POINTER } from "../pointer-mark.js";
import {
  CURTAIN_TONES,
  hasFigure,
  MATERIAL_AT,
  MATERIAL_LOOK,
  ORNAMENT_AT,
  PILASTER_HALF,
  RIVET_PITCH,
  STEEL_HALF,
  TRIM_AT,
  WALL_MATERIAL_OF_FORM,
  WallMaterial,
} from "../facade-detail.js";
import {
  SPIRE_FOOT_GROW_PX,
  SPIRE_FOOT_PX,
  SPIRE_LENGTH_GROW_PX,
  SPIRE_LENGTH_PX,
  SPIRE_MAX_SHARE,
  SPIRE_MIN,
  SPIRE_SHARE,
  SPIRE_STRETCH_MAX,
} from "../building-shape.js";

/** Must match `BuildingForm` in core/townscape.ts. */
const FORMS = /* glsl */ `
const int FORM_OFFICE = 0;
const int FORM_HALL = 1;
const int FORM_STATION = 2;
const int FORM_WAREHOUSE = 3;
const int FORM_FACTORY = 4;
const int FORM_HOUSE = 5;
const int FORM_SHOP = 6;
const int FORM_SCHOOL = 7;
const int FORM_SHED = 8;
const int FORM_KIOSK = 9;
const int FORM_FRAME = 10;
const int FORM_POLICE = 11;
const int FORM_FIRE = 12;
const int FORM_HOSPITAL = 13;
const int FORM_POST = 14;
const int FORM_POWER = 15;
const int FORM_CUSTOMS = 16;
`;

const looks = Object.values(WallMaterial).map((m) => MATERIAL_LOOK[m]);
const vec4s = (values: number[][]) => values.map((v) => `vec4(${v.map((n) => n.toFixed(3)).join(", ")})`).join(", ");
/** Wall material per form and the look of each material (render/facade-detail.ts), for the vertex shader. */
const MATERIAL_TABLES = /* glsl */ `
const int WALL_MATERIAL[17] = int[17](${WALL_MATERIAL_OF_FORM.join(", ")});
const vec4 MAT_A[${looks.length}] = vec4[${looks.length}](${vec4s(looks.map((l) => [l.course, l.length, l.shift, l.tone]))});
const vec4 MAT_B[${looks.length}] = vec4[${looks.length}](${vec4s(looks.map((l) => [l.across, l.along, l.rib, l.base]))});
const vec4 MAT_C[${looks.length}] = vec4[${looks.length}](${vec4s(looks.map((l) => [l.band, l.pilaster, l.steel, hasFigure(l) ? 1 : 0]))});
`;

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
// The annexes of a public service (forms 11 to 16), up to four. Each has one strong sign that shows from afar
// (a tower, something on the roof) and smaller ones for close by. See annex() for the arguments.
void serviceAnnex(int form, int slot, float w, float d, float bodyH, float h, float roofH, bool open, out vec3 c, out vec3 s, out vec4 lean, out bool foot) {
  c = vec3(0.0);
  s = vec3(0.0);
  lean = vec4(1.0, 1.0, 0.0, 0.0);
  foot = true;
  float m = min(w, d);
  float hd = d * 0.5;
  bool level = roofH <= 0.0;
  if (form == FORM_POLICE) {
    if (slot == 0) {                                     // patrol car at the kerb, right of the entrance
      float len = clamp(w * 0.42, 2.3, 4.2);
      s = vec3(len, clamp(len * 0.33, 1.0, 1.4), clamp(len * 0.42, 1.1, 1.8)); c = vec3(w * 0.5 - len * 0.5 - 0.1, 0.0, hd + 0.45 + s.z * 0.5); lean = vec4(0.62, 0.84, 0.0, 0.0);
    } else if (slot == 1) {
      // Blue light on the roof: beside the middle, where arcs and signs attach, and on the ridge of a gable.
      float b = clamp(m * 0.26, 1.2, 2.4);
      s = vec3(b, b * 1.2, b); c = w >= d ? vec3(w * 0.24, h, 0.0) : vec3(0.0, h, d * 0.24); lean = vec4(0.7, 0.7, 0.0, 0.0); foot = false;
    } else if (slot == 2) {                              // sign over the entrance; a canopy if the type is public
      s = vec3(min(w * 0.5, 3.6), min(0.8, bodyH * 0.22), open ? 1.0 : 0.2); c = vec3(0.0, min(2.5, bodyH * 0.72), hd + s.z * 0.5);
    }
  } else if (form == FORM_FIRE) {
    float tw = clamp(m * 0.26, 1.5, 2.4);
    float th = h + clamp(h * 0.45, 3.0, 8.0);
    vec3 tc = vec3(-w * 0.5 + tw * 0.5 - 0.25, 0.0, -hd + tw * 0.5 - 0.25);
    if (slot == 0) { s = vec3(tw, th, tw); c = tc; }                                                              // hose tower
    else if (slot == 2) { s = vec3(tw * 1.3, tw * 0.9, tw * 1.3); c = vec3(tc.x, th, tc.z); lean = vec4(0.0); }   // its pointed roof
  } else if (form == FORM_HOSPITAL) {
    if (slot == 0) {
      if (open) { s = vec3(min(w * 0.55, 4.6), 0.25, 1.5); c = vec3(0.0, min(2.8, bodyH * 0.82), hd + 0.75); }    // canopy over the entrance
    } else if (slot == 1) {                              // helipad on the roof
      float pad = clamp(m * 0.72, 2.6, 9.0);
      s = vec3(pad, 0.3, pad); c = vec3(0.0, h, 0.0); foot = false;
    } else if (slot == 2) {                              // board with an H, high on the front
      float b = clamp(min(m * 0.3, bodyH * 0.4), 0.9, 3.0);
      s = vec3(b, b, 0.2); c = vec3(w * 0.5 - b * 0.5 - 0.4, max(bodyH - b - 0.4, bodyH * 0.45), hd + 0.1);
    }
  } else if (form == FORM_POST) {
    float len = clamp(w * 0.4, 2.2, 4.4);
    if (slot == 0) {                                     // loading ramp, as wide as the entrance leaves room
      float rw = min(clamp(w * 0.16, 0.8, 2.6), w * 0.5 - 0.1 - len - 0.65);
      if (rw > 0.3) { s = vec3(rw, min(0.9, bodyH * 0.4), 1.3); c = vec3(w * 0.5 - 0.1 - len - rw * 0.5, 0.0, hd + 0.65); }
    } else if (slot == 1) {                              // envelope on the roof
      float bw = clamp(w * 0.5, 2.0, 5.5);
      s = vec3(bw, bw * 0.62, 0.22); c = vec3(0.0, h, level ? hd - 0.3 : 0.0); foot = false;
    } else if (slot == 2) {                              // letter box
      s = vec3(0.55, 1.2, 0.45); c = vec3(-w * 0.5 + max(0.6, w * 0.16), 0.0, hd + 0.7);
    } else {                                             // van with its back at the ramp
      s = vec3(len, clamp(len * 0.48, 1.35, 2.1), clamp(len * 0.44, 1.1, 1.9)); c = vec3(w * 0.5 - 0.1 - len * 0.5, 0.0, hd + 0.3 + s.z * 0.5);
    }
  } else if (form == FORM_POWER) {
    // A low plant has a cooling tower on its roof (two boxes: it narrows to a waist and widens again), a tall one
    // a chimney at its north-west corner. Both leave the middle of the roof free, where arcs and signs attach.
    bool squat = h <= m * 2.2;
    if (squat && (slot == 0 || slot == 2)) {
      float tw = min(clamp(m * 0.46, 2.0, 9.0), m * 0.5 - 0.4);
      float th = roofH + clamp(m * 0.6, 2.8, 9.0);
      vec3 tc = vec3(-w * 0.5 + tw * 0.5 + 0.3, bodyH, -hd + tw * 0.5 + 0.3);
      foot = false;
      if (slot == 0) { s = vec3(tw, th * 0.7, tw); c = tc; lean = vec4(0.62, 0.62, 0.0, 0.0); }
      else { s = vec3(tw * 0.62, th * 0.3, tw * 0.62); c = vec3(tc.x, bodyH + th * 0.7, tc.z); lean = vec4(1.22, 1.22, 0.0, 0.0); }
    } else if (slot == 0) {
      float cw = clamp(m * 0.22, 1.0, 2.2);
      s = vec3(cw, h + clamp(h * 0.3, 3.0, 10.0), cw); c = vec3(-w * 0.5 + cw * 0.5 - 0.25, 0.0, -hd + cw * 0.5 - 0.25); lean = vec4(0.72, 0.72, 0.0, 0.0);
    } else if (slot == 1) {                              // power lines between two masts along the roof
      s = vec3(w * 0.92, roofH + clamp(m * 0.4, 2.2, 4.5), 0.12); c = vec3(0.0, bodyH, level ? hd - 0.4 : 0.0); foot = false;
    } else if (slot == 3) {                              // transformer cabinet with a warning sign
      float bw = min(1.5, w * 0.28);
      s = vec3(bw, bw * 1.05, bw * 0.6); c = vec3(-w * 0.5 + bw * 0.5 + 0.3, 0.0, hd + 0.3 + s.z * 0.5);
    }
  } else if (form == FORM_CUSTOMS) {
    float len = clamp(w * 0.55, 2.2, 6.0);
    float bw = clamp(w * 0.2, 1.0, 1.7);
    float booth = max(-len * 0.5 - 0.5 - bw * 0.5, -w * 0.5 + bw * 0.5);
    float pivot = max(-len * 0.5, booth + bw * 0.5 + 0.35);
    if (slot == 0) {
      // Barrier: up for a public type (a box whose top is pushed sideways), down otherwise.
      if (open) { s = vec3(0.16, len * 0.86, 0.16); c = vec3(pivot, 1.0, hd + 0.9); lean = vec4(1.0, 1.0, len * 0.5, 0.0); }
      else { s = vec3(len, 0.16, 0.16); c = vec3(pivot + len * 0.5, 0.92, hd + 0.9); }
    } else if (slot == 1) {
      // Battlements: a slab on a level roof with a notched rim; serviceCrown() in render/building-shape.ts.
      if (level) { s = vec3(w + 0.3, 0.9, d + 0.3); c = vec3(0.0, h, 0.0); foot = false; }
    } else if (slot == 2) {
      s = vec3(0.4, 1.25, 0.4); c = vec3(pivot - 0.12, 0.0, hd + 0.9);                                            // post of the barrier
    } else {
      s = vec3(bw, bw * 1.55, bw); c = vec3(booth, 0.0, hd + 0.25 + bw * 0.5);                                    // booth
    }
  }
}

// The annexes of a building form: centre of the bottom face and size of a box, in metres from the centre of the
// footprint. A size of zero means there is none. 'open' says that the type is public. 'lean' shapes the top face
// of the box: its scale in x and z (0 makes a pyramid) and how far it is pushed in x and z. 'foot' says that the
// annex stands at the foot of the building or belongs to something that does; an opened building leaves it out.
// Slot 1 is the lantern of a landmark, whatever the form would put there.
void annex(int form, int slot, float w, float d, float bodyH, float h, float roofH, bool open, float lantern, out vec3 c, out vec3 s, out vec4 lean, out bool foot) {
  c = vec3(0.0);
  s = vec3(0.0);
  lean = vec4(1.0, 1.0, 0.0, 0.0);
  foot = slot != 1;
  float m = min(w, d);
  float hd = d * 0.5;
  bool level = roofH <= 0.0;
  if (slot == 1 && lantern > 0.0) { s = vec3(m * 0.42, lantern, m * 0.42); c = vec3(0.0, h, 0.0); return; }     // lantern of a landmark
  if (form >= FORM_POLICE) { serviceAnnex(form, slot, w, d, bodyH, h, roofH, open, c, s, lean, foot); return; }
  if (slot > 1) return;
  if (slot == 1) {
    if (form == FORM_OFFICE && level && h > 9.0) { s = vec3(w * 0.42, 1.3, d * 0.42); c = vec3(-w * 0.12, h, -d * 0.1); } // plant room
    else if (form == FORM_HALL) { s = vec3(1.7, 3.4, 0.1); c = vec3(0.0, h, 0.0); }                               // flag
    else if (form == FORM_STATION && level) { s = vec3(w * 0.5, 0.9, 0.25); c = vec3(0.0, h, hd - 0.3); }         // name board
    else if (form == FORM_FACTORY && level) { s = vec3(w * 0.62, 0.9, d * 0.3); c = vec3(-w * 0.1, h, 0.0); }     // roof light
    else if (form == FORM_SHOP && level) { s = vec3(w * 0.6, 0.8, 0.2); c = vec3(0.0, h, hd - 0.2); }             // shop sign
    return;
  }
  if (form == FORM_OFFICE) {
    if (open) { s = vec3(min(w * 0.5, 4.0), 0.22, 1.1); c = vec3(0.0, min(2.7, bodyH * 0.8), hd + 0.55); }        // canopy over the entrance
  } else if (form == FORM_HALL) {
    s = vec3(w * 0.72, min(bodyH * 0.85, 4.6), 1.3); c = vec3(0.0, 0.0, hd + 0.65);                               // portico
  } else if (form == FORM_STATION) {
    s = vec3(w + 1.6, 0.25, 2.0); c = vec3(0.0, min(3.6, bodyH * 0.85), hd + 1.0);                                // platform roof
  } else if (form == FORM_WAREHOUSE) {
    s = vec3(w * 0.8, min(0.9, bodyH * 0.4), 1.3); c = vec3(0.0, 0.0, hd + 0.65);                                 // loading ramp
  } else if (form == FORM_FACTORY) {
    float cw = clamp(m * 0.16, 0.9, 1.6);
    s = vec3(cw, h + clamp(h * 0.35, 2.5, 9.0), cw); c = vec3(w * 0.5 - cw * 0.5 - 0.3, 0.0, -hd + cw * 0.5 + 0.3); // chimney
  } else if (form == FORM_HOUSE) {
    s = vec3(0.55, roofH * 0.75 + 0.7, 0.55); c = vec3(w * 0.24, bodyH, -d * 0.12);                               // chimney
  } else if (form == FORM_SHOP) {
    s = vec3(w * 0.92, 0.3, 1.2); c = vec3(0.0, min(2.6, bodyH * 0.78), hd + 0.6);                                // awning
  } else if (form == FORM_SCHOOL) {
    float tw = clamp(m * 0.3, 1.6, 2.6);
    s = vec3(tw, h + clamp(h * 0.3, 2.0, 5.0), tw); c = vec3(-w * 0.5 + tw * 0.5 - 0.25, 0.0, hd - tw * 0.5 + 0.25); // clock tower
  } else if (form == FORM_KIOSK) {
    s = vec3(w * 0.8, min(0.95, bodyH * 0.6), 0.45); c = vec3(0.0, 0.0, hd + 0.225);                              // counter
  }
}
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

export const BUILDING_FRAGMENT = /* glsl */ `
${BITS}
${COMMON_FRAGMENT}
${DUSK_FRAGMENT}
${NIGHT_TONE_GLSL}
${HATCH_FRAGMENT}
uniform vec3 uLightDir;  // world space, towards the light
uniform vec3 uSelect;
uniform vec3 uScaffold;
uniform vec3 uOutline;
uniform float uFlat;      // 0 city, 1 map from above
uniform float uHeightRef; // height of the tallest building
#ifdef GHOST
uniform float uGhost;     // opacity of a ghost that would stand here
uniform vec3 uGhostWarn;
flat varying float vGhost;
// Must match GhostLook in render/preview.ts.
const int GHOST_BLOCKED = 1;
const int GHOST_LEAVES = 2;
const int GHOST_ESTIMATE = 3;
#endif
#ifndef BLOCK
uniform float uStorey;     // height of a storey in metres: one row of windows
uniform vec3 uWindow;      // glass
uniform vec3 uWindowLit;   // glass lit from inside
uniform float uWindowGlow; // 0 by day and under a lens .. 1 at night: the windows of referenced buildings are lit
uniform vec3 uDoor;
uniform vec3 uLandmark;
uniform vec3 uFlag;
uniform float uDetail;     // 1; less while a lens colours the buildings, so its colours lead
uniform float uWindowReach; // 1; graphics level: windows and doors are drawn up to this many times the usual distance
uniform float uOrnament;   // 1; 0 on the lowest graphics level and for ghosts: plinth, roof details, frames, curtains
#endif

varying vec3 vLocal;
varying vec3 vView;
varying float vPart;
flat varying vec3 vSize;
flat varying vec3 vColor;
flat varying vec4 vMeta;
flat varying vec4 vForm;
flat varying vec2 vNight;
#ifndef BLOCK
flat varying float vWork;
flat varying float vTrim;
flat varying float vMaterial;
flat varying vec4 vMatA;
flat varying vec4 vMatB;
flat varying vec4 vMatC;
#endif

#ifndef BLOCK
${FORMS}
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
#endif

void main() {
  int roof = int(vMeta.x + 0.5);
  int flags = int(vMeta.y + 0.5);
  int state = int(vMeta.z + 0.5);

  // Face normal from derivatives: view space first, then world space.
  vec3 normal = normalize(transpose(mat3(viewMatrix)) * normalize(cross(dFdx(vView), dFdy(vView))));
  // Wrapped diffuse light: every face direction gets its own brightness, also those turned away.
  float light = 0.5 + 0.5 * (0.5 + 0.5 * dot(normal, uLightDir));
  vec3 color = vColor;
  // Share of this pixel that is a lit window (night only); it is laid over the graded colour at the end.
  float lit = 0.0;
  // Hatching: place across the stripes and its change per pixel. Taken here, outside every branch (see gridLineW
  // in shaders.ts). 'plain' is 1 where a pixel stays free of the stripes.
  float hatchAt = hatchCoord(hatchWorld(vView), normal);
  float hatchStep = length(vec2(dFdx(hatchAt), dFdy(hatchAt)));
  float dotAt = dotCoord(hatchWorld(vView), normal);
  float dotStep = length(vec2(dFdx(dotAt), dFdy(dotAt)));
  float plain = 0.0;

#ifndef BLOCK
  float glow = uWindowGlow * vNight.y;
  // A demolition: its windows are empty (set below on the walls).
  float gutted = 0.0;
  // What a lit pixel shines in: the one window colour, or the colour of a lamp of a public service.
  vec3 glowColor = uWindowLit;
  bool top = normal.y > 0.9;
  bool dimmed = (state & STATE_DIMMED) != 0;
  int form = int(vForm.x + 0.5);
  float y = vLocal.y;
  // Coordinates on the face: u runs along a wall, the top face uses x and z.
  bool alongZ = abs(normal.x) > abs(normal.z);
  float u = alongZ ? vLocal.z : vLocal.x;
  float faceWidth = alongZ ? vSize.z : vSize.x;
  // Change per pixel along the two axes of the face. Taken once, here: derivatives must stay out of the branches
  // below (see gridLineW in shaders.ts).
  vec2 perPixel = top ? vec2(fwidth(vLocal.x), fwidth(vLocal.z)) : vec2(fwidth(u), fwidth(y));
  float metresPerPixel = max(perPixel.x, perPixel.y);
  // How much fine detail shows: none on dimmed buildings, little at dusk and under the colours of a lens.
  float calm = dimmed ? 0.0 : uDetail * mix(1.0, 0.3, uDusk);
  // A form that is only a guess is drawn paler.
  float detail = calm * (vForm.z > 0.5 ? 0.6 : 1.0);

  if (vPart > 2.5) {
    // --- annexes: what a building form adds to the box ---------------------------------------------------
    int slot = int(vPart - 2.5);
    bool second = slot == 1;
    vec3 look = mix(color, vec3(1.0), 0.3);
    float strength = 1.0;
    if (second && vForm.w > 0.5) {
      // Lantern of a landmark: glass all round under a golden cap.
      float cap = top ? 1.0 : step(vSize.y * 0.74, y);
      float pane = top ? 0.0 : band(fract(u / max(0.5, faceWidth / 3.0) + 0.5), 0.14, 0.86, 0.04) * band(y, vSize.y * 0.12, vSize.y * 0.68, 0.03);
      look = mix(mix(color, vec3(1.0), 0.45), uLandmark, cap);
      look = mix(look, uWindow, pane);
      strength = calm > 0.0 ? max(calm, 0.5) : 0.0;
      lit = pane * strength * glow; // the lantern is lit at night: a landmark is found in the dark as well
    } else if (form >= FORM_POLICE) {
      // --- public services: the box gives the outline, the paint the signs for close by -------------------
      float aa = max(0.75 * metresPerPixel, 0.0005);
      float boxH = vSize.y;
      float fromTop = boxH - y;
      bool south = !top && !alongZ && normal.z > 0.0;
      // What shines at night does so whether or not other types refer to the building: it is a sign of the form.
      float shine = detail * uWindowGlow;
      if (form == FORM_POLICE) {
        if (slot == 0) {
          // Patrol car: white, a chequered band along its sides, dark glass above, a blue bar across the roof.
          look = SERVICE_WHITE;
          if (top) {
            look = mix(look, SERVICE_BLUE, under(abs(vLocal.x), 0.1 * vSize.x, aa));
          } else {
            float cell = 0.09 * boxH / 0.33;
            float chequer = mod(floor(u / cell) + floor(y / cell), 2.0);
            chequer = mix(0.5, chequer, 1.0 - smoothstep(cell * 0.3, cell * 0.75, metresPerPixel));
            look = mix(look, mix(SERVICE_BLUE, SERVICE_WHITE, chequer), band(y, 0.28 * boxH, 0.5 * boxH, aa));
            look = mix(look, mix(uWindow, SERVICE_DARK, 0.5), smoothstep(0.56 * boxH - aa, 0.56 * boxH + aa, y) * under(y, 0.92 * boxH, aa));
            if (!alongZ) look = mix(look, SERVICE_DARK, under(length(vec2(abs(u) - 0.3 * faceWidth, y - 0.15 * boxH)), 0.17 * boxH, aa));
          }
        } else if (slot == 1) {
          // Blue light: a lamp on a grey foot.
          float lamp = top ? 1.0 : smoothstep(0.3 * boxH - aa, 0.3 * boxH + aa, y);
          look = mix(SERVICE_GREY, SERVICE_BLUE, lamp);
          lit = 0.85 * lamp * shine;
          glowColor = BEACON_LIT;
        } else {
          // Sign over the entrance: a white shield between two white bars on blue.
          look = mix(SERVICE_BLUE, SERVICE_DARK, 0.3);
          if (south) {
            float seen = 1.0 - smoothstep(0.1 * uWindowReach, 0.22 * uWindowReach, metresPerPixel);
            float bars = band(abs(u), boxH * 0.75, faceWidth * 0.5 - boxH * 0.3, aa) * band(y, boxH * 0.36, boxH * 0.64, aa);
            look = mix(SERVICE_BLUE, SERVICE_WHITE, max(glyphShield(vec2(u, y - boxH * 0.5) / boxH, aa / boxH), bars) * seen);
          }
        }
      } else if (form == FORM_FIRE) {
        if (slot == 0) {
          // Hose tower: louvres under the roof and a red band below them.
          look = mix(color, vec3(1.0), 0.28);
          if (!top) {
            look = mix(look, SERVICE_RED, band(fromTop, 2.5, 3.1, aa));
            float louvre = band(fromTop, 0.45, 2.1, aa) * under(abs(u), faceWidth * 0.32, aa);
            look = mix(look, SERVICE_DARK * (1.0 + 1.6 * gridLineW(y / 0.32, perPixel.y / 0.32)), louvre);
          }
        } else {
          look = mix(SERVICE_RED, SERVICE_DARK, 0.3); // its pointed roof
        }
      } else if (form == FORM_HOSPITAL) {
        if (slot == 0) {
          // Canopy: white with a blue line along its edge.
          look = mix(SERVICE_WHITE, SERVICE_BLUE, top ? 0.0 : band(y, boxH * 0.3, boxH * 0.7, aa));
        } else if (slot == 1) {
          // Helipad: a ring and an H. The ring is lit at night.
          look = vec3(0.34, 0.36, 0.4);
          if (top) {
            vec2 q = vLocal.xz / vSize.x;
            float ring = band(length(q), 0.38, 0.44, aa / vSize.x);
            float seen = 1.0 - smoothstep(0.06 * vSize.x * uWindowReach, 0.12 * vSize.x * uWindowReach, metresPerPixel);
            look = mix(look, SERVICE_WHITE, max(ring, glyphH(q / 0.5, aa / (0.5 * vSize.x))) * seen);
            lit = 0.8 * ring * seen * shine;
            glowColor = PAD_LIT;
          } else {
            look = mix(look, SERVICE_WHITE, step(boxH * 0.5, y));
          }
        } else {
          // Board: a white H on blue, in a white frame. Not a cross.
          look = SERVICE_WHITE;
          if (south) {
            float seen = 1.0 - smoothstep(0.12 * boxH * uWindowReach, 0.25 * boxH * uWindowReach, metresPerPixel);
            vec2 q = vec2(u, y - boxH * 0.5) / boxH;
            float field = under(max(abs(q.x), abs(q.y)), 0.44, aa / boxH);
            look = mix(look, mix(SERVICE_BLUE, SERVICE_WHITE, glyphH(q / 0.78, aa / (0.78 * boxH)) * seen), field);
          }
        }
      } else if (form == FORM_POST) {
        vec3 ink = mix(color, SERVICE_DARK, 0.65);
        if (slot == 0) {
          look = mix(color, vec3(0.74, 0.75, 0.76), 0.6); // ramp: concrete
        } else if (slot == 1) {
          // Board on the roof: an envelope, on both sides.
          look = SERVICE_WHITE;
          if (!top && !alongZ) {
            float seen = 1.0 - smoothstep(0.1 * boxH * uWindowReach, 0.2 * boxH * uWindowReach, metresPerPixel);
            look = mix(look, ink, glyphEnvelope(vec2(u, y - boxH * 0.5), vec2(faceWidth, boxH) * 0.5, aa) * mix(0.35, 1.0, seen));
          }
        } else if (slot == 2) {
          // Letter box: a slot under a lid, an envelope on the front.
          look = top || fromTop < 0.14 ? ink : mix(color, SERVICE_DARK, 0.35);
          if (south) {
            float seen = 1.0 - smoothstep(0.03 * uWindowReach, 0.07 * uWindowReach, metresPerPixel);
            look = mix(look, SERVICE_DARK, band(fromTop, 0.24, 0.32, aa) * under(abs(u), faceWidth * 0.34, aa));
            vec2 hs = vec2(0.17, 0.11);
            vec2 q = vec2(u, y - boxH * 0.42);
            look = mix(look, SERVICE_WHITE, under(abs(q.x), hs.x, aa) * under(abs(q.y), hs.y, aa) * seen);
            look = mix(look, ink, glyphEnvelope(q, hs, aa) * seen);
          }
        } else {
          // Van: a light box with an envelope on its sides, the cab with dark glass at its east end.
          look = mix(color, vec3(1.0), 0.72);
          if (!top) {
            float glassBand = band(y, 0.52 * boxH, 0.86 * boxH, aa);
            if (alongZ) {
              if (normal.x > 0.0) look = mix(look, mix(uWindow, SERVICE_DARK, 0.5), glassBand * under(abs(u), faceWidth * 0.5 - 0.08 * boxH, aa));
            } else {
              float seen = 1.0 - smoothstep(0.05 * boxH * uWindowReach, 0.1 * boxH * uWindowReach, metresPerPixel);
              look = mix(look, mix(uWindow, SERVICE_DARK, 0.5), glassBand * band(u, faceWidth * 0.24, faceWidth * 0.5 - 0.06 * boxH, aa));
              vec2 hs = vec2(0.27, 0.18) * boxH;
              vec2 q = vec2(u + faceWidth * 0.16, y - boxH * 0.6);
              look = mix(look, SERVICE_WHITE, under(abs(q.x), hs.x, aa) * under(abs(q.y), hs.y, aa) * seen);
              look = mix(look, ink, glyphEnvelope(q, hs, aa) * seen);
              look = mix(look, SERVICE_DARK, under(length(vec2(abs(u) - 0.3 * faceWidth, y - 0.13 * boxH)), 0.15 * boxH, aa));
            }
          }
        }
      } else if (form == FORM_POWER) {
        vec3 concrete = mix(color, vec3(0.84, 0.85, 0.84), 0.72);
        if (slot == 0) {
          look = concrete;
          if (boxH > vSize.x * 5.5) {
            // Chimney: red and white rings at the top, so it is not the brick chimney of a factory.
            if (top) look = SERVICE_DARK;
            else look = mix(look, mix(SERVICE_WHITE, SERVICE_RED, step(0.5, fract(fromTop / 2.4))), under(fromTop, 4.8, aa));
          } else if (!top) {
            look *= 1.0 - 0.07 * gridLineW(u / 0.7, perPixel.x / 0.7); // cooling tower: ribs of the shell
          }
        } else if (slot == 1) {
          // Power lines: two lattice masts, a beam between them and two wires that sag. The rest is cut away.
          bool keep = !top;
          if (keep && !alongZ) {
            float span = vSize.x * 0.5 - 0.3;
            float off = abs(u) - span; // across a mast, from its axis
            float sag = min(1.0, vSize.x * 0.07) * (1.0 - (u / span) * (u / span));
            float thick = max(0.045, 0.9 * metresPerPixel);
            bool mast = abs(off) < 0.3 && (abs(off) > 0.2 || fract(fromTop / 0.6) < 0.16 || abs(fract((off + fromTop) / 0.6) - 0.5) < 0.09);
            bool beam = fromTop > 0.45 && fromTop < 0.6;
            bool wire = abs(u) < span && (abs(fromTop - 0.95 - sag) < thick || abs(fromTop - 1.45 - sag) < thick);
            keep = mast || beam || wire;
          }
          if (!keep) discard;
          look = vec3(0.26, 0.29, 0.33);
        } else if (slot == 2) {
          // Upper part of the cooling tower: open at the top.
          look = concrete;
          if (top) look = mix(concrete, SERVICE_DARK * 1.5, smoothstep(0.07 * vSize.x, 0.09 * vSize.x, min(vSize.x * 0.5 - abs(vLocal.x), vSize.z * 0.5 - abs(vLocal.z))));
          else look *= 1.0 - 0.07 * gridLineW(u / 0.7, perPixel.x / 0.7);
        } else {
          // Transformer cabinet: grey, with the warning sign of high voltage on its front.
          look = mix(color, vec3(0.6, 0.64, 0.62), 0.7);
          if (south) {
            float side = min(faceWidth, boxH) * 0.78;
            float seen = 1.0 - smoothstep(0.1 * side * uWindowReach, 0.2 * side * uWindowReach, metresPerPixel);
            vec2 q = vec2(u, y - boxH * 0.5) / side;
            float triangle = under(abs(q.x), 0.5 * (0.44 - q.y) / 0.86, aa / side) * smoothstep(-0.42 - aa / side, -0.42 + aa / side, q.y);
            look = mix(look, SERVICE_AMBER, triangle * seen);
            look = mix(look, SERVICE_DARK, glyphBolt(vec2(q.x, q.y + 0.1) / 0.62, aa / (0.62 * side)) * triangle * seen);
          }
        }
      } else {
        if (slot == 0) {
          // Barrier: red and white along its length.
          float along = boxH > vSize.x ? y : vLocal.x + vSize.x * 0.5;
          float stripe = mix(0.5, step(0.5, fract(along / 0.9)), 1.0 - smoothstep(0.15, 0.4, metresPerPixel));
          look = mix(SERVICE_WHITE, SERVICE_RED, stripe);
        } else if (slot == 1) {
          // Battlements: the rim of the slab is notched, on its sides and on top; inside the rim lies the roof.
          float edgeX = vSize.x * 0.5 - abs(vLocal.x);
          float edgeZ = vSize.z * 0.5 - abs(vLocal.z);
          float rim = min(edgeX, edgeZ);
          float run = top ? (edgeX < edgeZ ? vLocal.z : vLocal.x) : u;
          float length_ = top ? (edgeX < edgeZ ? vSize.z : vSize.x) : faceWidth;
          float merlons = max(2.0, floor(length_ / 1.3 + 0.5));
          bool merlon = abs(fract((run + length_ * 0.5) / (length_ / merlons)) - 0.5) > 0.2;
          if (!merlon && (top ? rim < 0.35 : y > boxH * 0.45)) discard;
          look = !top ? mix(color, vec3(1.0), 0.16) : rim < 0.35 ? mix(color, vec3(1.0), 0.3) : color * mix(0.7, 0.92, smoothstep(0.35, 1.0, rim));
        } else if (slot == 2) {
          look = mix(SERVICE_DARK, SERVICE_GREY, 0.4); // post of the barrier
        } else {
          // Booth: glass all round under a dark roof.
          look = mix(color, vec3(1.0), 0.4);
          if (top || fromTop < 0.1 * boxH) {
            look = mix(color, SERVICE_DARK, 0.55);
          } else {
            float pane = band(y, boxH * 0.42, boxH * 0.8, aa) * under(abs(u), faceWidth * 0.5 - 0.14, aa);
            look = mix(look, uWindow, pane);
            lit = pane * NEAR_GLOW * glow * detail;
          }
        }
      }
    } else if (second && form == FORM_HALL) {
      // Flag: a pole with a cloth at its top; the rest of the box is cut away.
      bool pole = vLocal.x < -vSize.x * 0.5 + 0.14;
      bool cloth = y > vSize.y - 1.15;
      if (!pole && !cloth) discard;
      look = cloth && !pole ? uFlag : vec3(0.62, 0.65, 0.69);
    } else if (second) {
      // Plant room, roof light, name board, shop sign.
      if (form == FORM_FACTORY && !top) look = mix(look, uWindow, 0.7 * band(y, vSize.y * 0.25, vSize.y * 0.85, 0.05));
      else if ((form == FORM_STATION || form == FORM_SHOP) && !top) look = mix(vec3(0.97), color, 0.75 * (1.0 - band(y, vSize.y * 0.18, vSize.y * 0.82, 0.04)));
      else look = mix(color, vec3(0.72, 0.75, 0.78), 0.55);
    } else if (form == FORM_HALL) {
      // Portico: columns under a beam, on a step.
      float columns = max(2.0, floor(faceWidth / 1.25 + 0.5));
      float between = 1.0 - smoothstep(0.24, 0.3, abs(fract((u + faceWidth * 0.5) / (faceWidth / columns)) - 0.5));
      float open = top ? 0.0 : between * band(y, 0.28, vSize.y * 0.84, 0.03);
      look = mix(mix(color, vec3(1.0), 0.55), vec3(0.16, 0.18, 0.22), open * 0.8);
    } else if (form == FORM_SHOP) {
      // Awning: stripes.
      look = mix(vec3(0.98), color, step(0.5, fract((top ? vLocal.x : u) / 0.8 + 0.25)));
    } else if (form == FORM_FACTORY || form == FORM_HOUSE) {
      // Chimney: brick, with a dark rim.
      look = mix(color, vec3(0.6, 0.37, 0.3), 0.72);
      if (top || y > vSize.y - 0.4) look *= 0.5;
    } else if (form == FORM_SCHOOL) {
      // Clock tower: a clock on every side, near the top.
      look = mix(color, vec3(1.0), 0.22);
      if (!top) {
        float r = 0.36 * faceWidth;
        vec2 q = vec2(u, y - (vSize.y - 0.62 * faceWidth));
        float dist = length(q);
        float face = 1.0 - smoothstep(r - metresPerPixel, r + metresPerPixel, dist);
        float rim = face * smoothstep(r * 0.82 - metresPerPixel, r * 0.82 + metresPerPixel, dist);
        float hands = step(abs(q.x), r * 0.07) * step(0.0, q.y) * step(q.y, r * 0.7) + step(abs(q.y), r * 0.07) * step(0.0, q.x) * step(q.x, r * 0.5);
        look = mix(look, vec3(0.98), face);
        look = mix(look, vec3(0.2, 0.23, 0.28), max(rim, face * min(1.0, hands)));
      }
    } else if (form == FORM_KIOSK) {
      look = mix(color, vec3(0.85, 0.72, 0.52), 0.6); // counter: wood
    } else if (form == FORM_WAREHOUSE) {
      look = mix(color, vec3(0.74, 0.75, 0.76), 0.6); // ramp: concrete
    }
    color = mix(color, look, strength * (strength < 1.0 ? 1.0 : detail));
  } else {
    bool body = vPart < 0.5;
    // Distance to the nearest edge of the face, in metres (meaningful on the body only).
    float edge = top
      ? min(vSize.x * 0.5 - abs(vLocal.x), vSize.z * 0.5 - abs(vLocal.z))
      : min(faceWidth * 0.5 - abs(u), min(y, vMeta.w - y));

    if ((flags & FLAG_NOT_ANALYZED) != 0) {
      // Not analysed: only the outline of the volume, with a sparse stipple so it still reads as a body.
      if (edge > max(0.3, 1.5 * metresPerPixel)) {
        if (mod(floor(gl_FragCoord.x) + floor(gl_FragCoord.y), 5.0) > 0.5) discard;
        color = mix(color, vec3(1.0), 0.5);
      } else {
        color = uOutline;
      }
      light = 1.0;
      plain = 1.0;
    } else {
      if (body && !top) {
        float bodyH = vMeta.w;
        light *= mix(0.74, 1.0, smoothstep(0.0, 5.0, y)); // baked darkening at the foot
        // A hospital has white walls, at every distance. Not under a lens, whose colours and whose dusk must stay
        // what they are, and less where the building is marked.
        if (form == FORM_HOSPITAL) color = mix(color, SERVICE_WHITE, 0.8 * (dimmed ? 0.0 : vForm.z > 0.5 ? 0.6 : 1.0) * step(0.9, uDetail) * (1.0 - uDusk) * ((state & (STATE_SELECTED | STATE_HIGHLIGHTED)) != 0 ? 0.3 : 1.0));
        // Under construction (render/construction.ts): a new facade goes up in courses, or the building is emptied.
        // Quieter under the colours of a lens, none on what is dimmed.
        float work = dimmed ? 0.0 : mix(1.0, 0.35, 1.0 - uDetail) * (1.0 - 0.7 * uDusk);
        if (vWork > 101.5) {
          color = mix(color, vec3(dot(color, vec3(0.299, 0.587, 0.114))) * 0.86, 0.62 * work);
          gutted = work;
          glow = 0.0;
        } else if (vWork > 0.5) {
          float done = clamp((vWork - 1.0) / 100.0, 0.0, 1.0) * bodyH;
          float aa = max(perPixel.y, 0.02);
          float fresh = 1.0 - smoothstep(done - aa, done + aa, y);
          // New: lighter, with the joints of its panels; old: a little greyer, as if weathered.
          vec3 renewed = mix(color, vec3(1.0), 0.2) * (1.0 - 0.1 * max(gridLineW(u / 1.2, perPixel.x / 1.2), gridLineW(y / 1.6, perPixel.y / 1.6)));
          vec3 worn = mix(color, vec3(dot(color, vec3(0.299, 0.587, 0.114))), 0.22) * 0.93;
          color = mix(color, mix(worn, renewed, fresh), work);
          // The edge of the last course, so the progress reads from afar as well.
          if (done < bodyH - 0.05) color = mix(color, vec3(1.0), 0.45 * work * (1.0 - smoothstep(0.0, max(0.1, 1.5 * perPixel.y), abs(y - done))));
        }
        // Windows show from close by; before that the storey lines carry the scale.
        float closeBy = 1.0 - smoothstep(0.2 * uWindowReach, 0.42 * uWindowReach, metresPerPixel);
        float show = closeBy * detail;
        if (!dimmed && y > 1.0) color *= 1.0 - 0.17 * gridLineW(y / uStorey, perPixel.y / uStorey) * (1.0 - 0.75 * show);
        // Details from close by. The wall material repeats the building form at eye level, where the roof
        // cannot be seen; it means something, so the graphics level only says from how far (uWindowReach). Plinth
        // and ground floor are ornament: not on the lowest level, and gone at the dusk of a lens.
        float matSeen = fadeIn(metresPerPixel, MATERIAL_AT * uWindowReach) * detail;
        int material = int(vMaterial + 0.5);
        // A material with a figure that follows the windows has no blocks: it is drawn with the windows (wallFigure).
        if (matSeen > 0.0 && material != MAT_PLASTER && vMatC.w < 0.5) color = mix(color, wallMaterial(color, vMatA, vMatB, u + faceWidth * 0.5, y, perPixel, metresPerPixel, vTrim * 1.37 + float(form)), matSeen);
        float ornament = uOrnament * calm * (1.0 - uDusk) * fadeIn(metresPerPixel, ORNAMENT_AT * uWindowReach);
        if (ornament > 0.0 && form != FORM_FRAME && y < min(uStorey, bodyH) + 0.2) {
          float aa = max(0.75 * metresPerPixel, 0.005);
          // Plinth: a darker band at the foot under a light edge.
          float plinth = min(0.55, bodyH * 0.15);
          color *= 1.0 - 0.14 * under(y, plinth, aa) * ornament;
          color = mix(color, mix(color, vec3(1.0), 0.3), band(y, plinth, plinth + 0.08, aa) * ornament);
          float storey = min(uStorey, bodyH);
          if (bodyH >= 2.0 * storey) {
            // The ground floor sets itself off: a shade darker, under a light cornice with a thin shadow below it.
            color *= 1.0 - 0.06 * under(y, storey - 0.14, aa) * ornament;
            color *= 1.0 - 0.14 * band(y, storey - 0.14, storey - 0.04, aa) * ornament;
            color = mix(color, mix(color, vec3(1.0), 0.32), band(y, storey - 0.04, storey + 0.12, aa) * ornament);
          }
        }
        // Frames, glazing bars and curtains of the windows: ornament as well.
        float trimSeen = uOrnament * calm * (1.0 - uDusk) * fadeIn(metresPerPixel, TRIM_AT * uWindowReach);
        // From afar the lit windows of a facade run together into a faint warm cast (about their share of the wall).
        vec4 wall = FACADE[min(form, 16)];
        lit = (1.0 - closeBy) * detail * glow * FAR_GLOW * wall.y * (wall.w - wall.z);
        if (show > 0.0 && form != FORM_FRAME) {
          float aa = 0.75 * metresPerPixel;
          float pitch = min(uStorey, bodyH);
          // windowRows() in render/building-shape.ts.
          float rows = max(1.0, floor(bodyH / uStorey + 0.12));
          float row = floor(y / pitch);
          float fy = y - row * pitch; // metres above the floor of this storey
          vec4 facade = FACADE[min(form, 16)];
          bool front = !alongZ && normal.z > 0.0;
          bool back = !alongZ && normal.z < 0.0;
          float doors = vForm.y;
          float glass = 0.0;
          float leaf = 0.0;    // a door or a shut gate
          float inside = 0.0;  // an open gate
          float frame = 0.0;   // the red frame of the gates of a fire station
          vec2 pane = vec2(0.0, row);
          float frameMask = 0.0; // window frame and sill, on the wall around a pane
          float barMask = 0.0;   // glazing bars, in the pane
          float drapeMask = 0.0; // curtains, in the pane

          if (facade.x > 0.0 && row < rows) {
            float bays = max(1.0, floor(faceWidth / facade.x + 0.5));
            float bay = faceWidth / bays;
            float cell = (u + faceWidth * 0.5) / bay;
            float half_ = 0.5 * facade.y * bay;
            float across = abs(fract(cell) - 0.5) * bay; // metres from the middle of the pane
            float lo = facade.z * pitch;
            float hi = facade.w * pitch;
            glass = (1.0 - smoothstep(half_ - aa, half_ + aa, across)) * band(fy, lo, hi, aa);
            pane.x = floor(cell);
            // Figures of the wall material that follow these bays (steel frame, bands, pilasters; see wallFigure).
            // Only a material with a figure takes this path, the same for a whole building.
            if (vMatC.w > 0.5 && matSeen > 0.0) color = min(color * mix(1.0, wallFigure(vMatC, fract(cell), bay, fy, pitch, lo, y, metresPerPixel), matSeen), vec3(1.0));
            // Only near a pane: most of a wall is spared the work.
            if (trimSeen > 0.0 && across < half_ + 0.2 && fy > lo - 0.2 && fy < hi + 0.12) {
              // A light frame round the pane and a wider sill under it.
              float outer = (1.0 - smoothstep(half_ + 0.09 - aa, half_ + 0.09 + aa, across)) * band(fy, lo - 0.09, hi + 0.09, aa);
              float sill = (1.0 - smoothstep(half_ + 0.18 - aa, half_ + 0.18 + aa, across)) * band(fy, lo - 0.17, lo - 0.09, aa);
              frameMask = max(max(outer - glass, 0.0), sill);
              // The small windows of a house and the tall ones of a town hall have a cross of glazing bars.
              if (form == FORM_HOUSE || form == FORM_HALL) barMask = max(under(across, 0.035, aa), under(abs(fy - mix(lo, hi, 0.62)), 0.035, aa));
              // Curtains, in a tone and a style from the ID of the type (trimOf); some windows have none. By day only.
              if (glass > 0.0 && uWindowGlow < 1.0) {
                int trim = int(vTrim + 0.5);
                int style = (trim >> 3) & 3;
                float side = (fract(cell) - 0.5) * bay / max(half_, 0.01); // -1 .. 1 across the pane
                float up = (fy - lo) / max(hi - lo, 0.01);                // 0 .. 1 up the pane
                float sa = aa / max(half_, 0.01);
                float ua = aa / max(hi - lo, 0.01);
                float hang = style == 0 ? smoothstep(0.56 - sa, 0.56 + sa, abs(side))
                  : style == 1 ? smoothstep(0.3 - sa, 0.3 + sa, mod(pane.x + row, 2.0) > 0.5 ? side : -side)
                  : style == 2 ? smoothstep(0.66 - ua, 0.66 + ua, up)
                  : 0.4;
                float some = step(0.26, hash12(vec2(pane.x + (alongZ ? 41.0 : 0.0) + (normal.x + normal.z > 0.0 ? 17.0 : 0.0), row) + vTrim * 3.1));
                drapeMask = hang * some;
              }
            }
          }

          if (form == FORM_POLICE) {
            // Police station: a chequered band round the building, over the ground floor.
            float inBand = band(y, pitch - 0.62, pitch - 0.1, aa);
            float chequer = mod(floor(u / 0.26) + floor((y - pitch) / 0.26), 2.0);
            chequer = mix(0.5, chequer, 1.0 - smoothstep(0.08, 0.2, metresPerPixel));
            color = mix(color, mix(SERVICE_BLUE, SERVICE_WHITE, chequer), inBand * show);
            glass *= 1.0 - inBand;
            frameMask *= 1.0 - inBand;
          }

          bool gate = form == FORM_STATION || form == FORM_WAREHOUSE || form == FORM_FACTORY || form == FORM_SHED || form == FORM_FIRE || form == FORM_CUSTOMS;
          // The gate of a customs gate is an archway through the building: it is higher than a storey and shows
          // on the back as well.
          bool passage = form == FORM_CUSTOMS;
          float n = max(1.0, doors);
          float dw = passage ? min(4.2, faceWidth * 0.62 / n) : gate ? min(3.4, faceWidth * 0.55 / n) : min(1.15, faceWidth * 0.45 / n);
          float dh = passage ? min(4.6, bodyH * 0.84) : gate ? min(3.3, bodyH * 0.8) : min(2.15, bodyH * 0.8);
          if (passage ? (y < dh + 0.4 && (front || back)) : (row < 0.5 && front)) {
            // The ground floor of the front says how public the type is.
            float spacing = min(dw * 2.2, faceWidth / n);
            float k = clamp(floor(u / spacing + n * 0.5), 0.0, n - 1.0);
            float du = abs(u - (k - (n - 1.0) * 0.5) * spacing);
            float opening = (1.0 - smoothstep(dw * 0.5 - aa, dw * 0.5 + aa, du)) * (1.0 - smoothstep(dh - aa, dh + aa, y));
            // A station has an arched gate, a customs gate an archway.
            if ((form == FORM_STATION || passage) && y > dh - dw * 0.5) opening *= 1.0 - smoothstep(dw * 0.5 - aa, dw * 0.5 + aa, length(vec2(du, y - (dh - dw * 0.5))));
            if (form == FORM_SHOP) glass = max(glass, band(y, 0.45, min(2.3, bodyH * 0.78), aa) * (1.0 - smoothstep(faceWidth * 0.5 - 0.35 - aa, faceWidth * 0.5 - 0.35 + aa, abs(u))));
            if (form == FORM_FIRE) frame = under(du, dw * 0.5 + 0.24, aa) * under(y, dh + 0.24, aa) * (1.0 - opening);
            if (form == FORM_KIOSK) {
              // The counter: open for a public type, shuttered otherwise.
              float hatch = band(y, min(1.0, bodyH * 0.45), min(2.1, bodyH * 0.9), aa) * (1.0 - smoothstep(faceWidth * 0.4 - aa, faceWidth * 0.4 + aa, abs(u)));
              if (doors > 0.5) inside = hatch; else leaf = hatch;
            } else if (doors > 0.5) {
              if (gate) inside = opening; else leaf = opening;
              // The gates of a fire station are red also when they stand open: the door is rolled up half way.
              if (form == FORM_FIRE) { leaf = opening * smoothstep(dh * 0.68 - aa, dh * 0.68 + aa, y); inside = opening - leaf; }
              glass *= 1.0 - opening;
            } else if (gate) {
              leaf = opening;
              glass *= 1.0 - opening;
            }
            glass *= 1.0 - frame;
          } else if (row < 0.5 && back && doors < 0.5 && form != FORM_KIOSK) {
            // Not public: only a small door at the back.
            leaf = (1.0 - smoothstep(0.42 - aa, 0.42 + aa, abs(u))) * (1.0 - smoothstep(min(1.9, bodyH * 0.7) - aa, min(1.9, bodyH * 0.7) + aa, y));
            glass *= 1.0 - leaf;
          }

          // (The boards of a shed and the sheet metal of a warehouse are their wall material, above.)

          vec3 glassColor = uWindow * (0.9 + 0.22 * clamp(fy / pitch, 0.0, 1.0)); // a little sky in the upper half of a pane
          glassColor = mix(glassColor, vec3(0.07, 0.075, 0.085), gutted);
          // Frames and bars in a light shade of the wall; curtains behind the glass by day only. Nothing here changes
          // how much of a pane is glass, so the light of the windows at night says the same as without them.
          vec3 frameColor = mix(color, vec3(1.0), 0.55);
          float ornate = trimSeen * (1.0 - gutted);
          glassColor = mix(glassColor, CURTAIN[int(vTrim + 0.5) & 7] * 0.9, 0.85 * drapeMask * ornate * (1.0 - uWindowGlow));
          glassColor = mix(glassColor, frameColor, barMask * ornate);
          frameMask *= 1.0 - max(max(leaf, inside), frame);
          color = mix(color, frameColor, frameMask * ornate * show);
          color = mix(color, glassColor, glass * show * 0.85);
          // A raster of glass runs across the windows as well: that is what makes the wall a wall of glass.
          if (material == MAT_GLASS) color = mix(color, color * 0.45, 0.7 * matSeen * glass * show * gridLineW((u + faceWidth * 0.5) / vMatA.y, perPixel.x / vMatA.y));
          // Night: every window of a building that other types refer to is lit; on or off, nothing in between.
          lit = max(lit, glass * show * NEAR_GLOW * glow);
          color = mix(color, SERVICE_RED, frame * show);
          if (leaf > 0.0) {
            // Barn doors are boards, gates and shutters have slats, a door is plain.
            float slats = form == FORM_SHED ? gridLineW(u / 0.3, perPixel.x / 0.3) : gate || form == FORM_KIOSK ? gridLineW(y / 0.4, perPixel.y / 0.4) : 0.0;
            vec3 leafColor = form == FORM_FIRE ? SERVICE_RED : mix(uDoor, color, 0.25);
            color = mix(color, leafColor * (1.0 - 0.18 * slats), leaf * show);
          }
          color = mix(color, vec3(0.1, 0.12, 0.15), inside * show * 0.85);
        }
        // Landmark: a golden band under the roof.
        if ((flags & FLAG_LANDMARK) != 0 && y > bodyH - max(0.6, 2.0 * metresPerPixel)) color = mix(color, uLandmark, 0.85 * calm);
      }
      if (body && top && !dimmed && metresPerPixel < 0.5) {
        color *= 1.0 - 0.1 * (1.0 - smoothstep(0.22, 0.22 + metresPerPixel, edge)); // parapet of a flat roof
      }
      // Details on the roof, ornament: not on the lowest graphics level, gone at the dusk of a lens.
      float roofDetail = dimmed ? 0.0 : uOrnament * calm * (1.0 - uDusk) * fadeIn(metresPerPixel, ORNAMENT_AT * uWindowReach);
      if (roofDetail > 0.0 && body && top && roof == ROOF_FLAT) {
        // A flat roof: a light coping on its rim, vents and hatches in a grid of cells, one antenna with its shadow.
        // Where they sit follows from the trim and the size of the building, never from chance.
        float aa = max(0.75 * metresPerPixel, 0.005);
        float seed = vTrim * 1.91 + vSize.x * 0.73 + vSize.z * 1.31;
        color = mix(color, mix(color, vec3(1.0), 0.3), under(edge, 0.1, aa) * roofDetail);
        vec2 cellAt = floor(vLocal.xz / 3.2);
        vec2 inCell = vLocal.xz - (cellAt + 0.5) * 3.2;
        vec2 off = (vec2(hash12(cellAt + seed + 4.3), hash12(cellAt + seed + 8.9)) - 0.5) * 1.4;
        float pick = hash12(cellAt + seed);
        float room = smoothstep(0.5, 0.7, edge); // nothing on the coping
        if (pick < 0.3) {
          float r = length(inCell - off);       // a round vent: a dark opening in a light collar
          color = mix(color, mix(color, vec3(1.0), 0.35), under(r, 0.36, aa) * roofDetail * room);
          color = mix(color, color * 0.35, under(r, 0.24, aa) * roofDetail * room);
        } else if (pick < 0.42) {
          vec2 q = abs(inCell - off);            // a hatch: a square lid in a dark rim
          float sq = max(q.x, q.y);
          color = mix(color, color * 0.6, under(sq, 0.5, aa) * roofDetail * room);
          color = mix(color, mix(color, vec3(1.0), 0.15), under(sq, 0.4, aa) * roofDetail * room);
        }
        if (min(vSize.x, vSize.z) > 4.0) {
          vec2 mast = (vec2(fract(seed * 0.618), fract(seed * 0.382 + 0.3)) - 0.5) * (vec2(vSize.x, vSize.z) - 2.0);
          vec2 away = normalize(-uLightDir.xz + vec2(0.0001));
          vec2 dm = vLocal.xz - mast;
          float along = dot(dm, away);
          float shade = smoothstep(-aa, aa, along) * under(along, 2.4, aa) * under(abs(dot(dm, vec2(-away.y, away.x))), 0.05, aa);
          color *= 1.0 - 0.3 * shade * roofDetail;
          color = mix(color, vec3(0.2, 0.22, 0.26), under(length(dm), 0.14, aa) * roofDetail);
        }
      } else if (roofDetail > 0.0 && !body && vPart < 1.5 && roof != ROOF_TRUSS && !top && normal.y > 0.2) {
        // A pitched roof: courses of tiles and a darker eave along its foot.
        float aa = max(0.75 * metresPerPixel, 0.005);
        color *= 1.0 - 0.14 * gridLineW(y / 0.34, perPixel.y / 0.34) * roofDetail;
        color *= 1.0 - 0.18 * under(y - vMeta.w, 0.18, aa) * roofDetail;
      }
      if (roof == ROOF_TRUSS && !body && vPart < 1.5) {
        // Open framework: posts, diagonals and chords stay, the rest is cut out.
        if (metresPerPixel < 0.4) {
          bool keep;
          if (top) {
            float e = min(vSize.x * 0.5 - abs(vLocal.x), vSize.z * 0.5 - abs(vLocal.z));
            keep = e < 0.22 || abs(fract(vLocal.x / 1.6) - 0.5) > 0.43 || abs(fract(vLocal.z / 1.6) - 0.5) > 0.43;
          } else {
            float ry = y - vMeta.w;
            float e = min(min(ry, vSize.y - vMeta.w - ry), faceWidth * 0.5 - abs(u));
            keep = e < 0.2 || abs(fract(u / 1.6) - 0.5) > 0.44 || abs(fract((u + ry) / 1.6) - 0.5) > 0.44;
          }
          if (!keep) discard;
          color *= 0.86;
        } else {
          color = mix(color, vec3(1.0), 0.25);
        }
      }
      // Part of the type machine-written (CodeSignsOfType.generated): the panels on its top storey
      // only, the roof included; the rest of the building is written by hand.
      bool partGenerated = (flags & FLAG_PART_GENERATED) != 0 && (flags & FLAG_GENERATED) == 0 && body && (top || y > vMeta.w - min(uStorey, vMeta.w));
      if (((flags & FLAG_GENERATED) != 0 || partGenerated) && !dimmed) {
        // Generated code: a building of prefabricated panels, their joints light and
        // every other panel a shade lighter, so the pattern still shows from afar, where the joints are gone.
        // A low box of panels is no gravel lot: a brownfield has no body.
        vec2 q = top ? vec2(vLocal.x, vLocal.z) / 1.5 : vec2(u, y) / 1.5;
        float g = max(gridLineW(q.x, perPixel.x / 1.5), gridLineW(q.y, perPixel.y / 1.5));
        float panel = mod(floor(q.x) + floor(q.y), 2.0) * (1.0 - smoothstep(0.25, 0.6, metresPerPixel / 1.5));
        color = mix(color, vec3(1.0), 0.12 + 0.22 * panel);
        color = mix(color, vec3(1.0), 0.45 * g);
      }
      if ((state & STATE_SCAFFOLD) != 0 && body && !top) {
        float s = max(max(gridLineW(u / 2.0, perPixel.x / 2.0), gridLineW(y / 2.0, perPixel.y / 2.0)), 0.7 * gridLineW((u + y) / 4.0, (perPixel.x + perPixel.y) / 4.0));
        color = mix(color, uScaffold, 0.85 * s);
      }
      if ((state & STATE_SELECTED) != 0 && body && edge < max(0.3, 1.5 * metresPerPixel)) {
        color = uSelect;
        light = 1.05;
        plain = 1.0;
      }
    }
  }
#endif

  // The spire of a capped building: lighter than its building and with a sharper contrast
  // between its faces, so the needle reads against the roofs of its own colour from afar. Not under the dusk of a
  // lens, whose colours lead, and not on what a lens dims.
  // The colour is lightened in the vertex shader, by the rank of the spire.
  if (vPart > 1.5 && vPart < 2.5 && (state & STATE_DIMMED) == 0) light = mix(light, mix(0.5, 1.22, smoothstep(0.45, 0.95, light)), 1.0 - uDusk);

  // A state that carries a doubt: stripes over the colour and over what is drawn on it, so colour is not the only
  // sign. They are graded with the building at night and glow with it at dusk.
  if ((state & STATE_HATCHED) != 0) color = hatchInk(color, vColor, hatchCover(hatchAt, hatchStep, sqrt(vSize.x * vSize.z)) * (1.0 - plain));
  // A weaker doubt (a rule of CodeCivitas, not of the provider): dots instead of stripes.
  else if ((state & STATE_DOTTED) != 0) color = hatchInk(color, vColor, dotCover(hatchAt, hatchStep, dotAt, dotStep, sqrt(vSize.x * vSize.z)) * (1.0 - plain));

  // Night: one grade over everything drawn so far (the identity by day), then the light in the windows.
  color = mix(color, nightTone(color), vNight.x);
#ifndef BLOCK
  color = mix(color, glowColor, lit);
#endif

  // Map from above: only roofs are left to see, so the height shows as brightness (taller is lighter).
  light *= 1.0 + uFlat * (0.26 * sqrt(clamp(vSize.y / uHeightRef, 0.0, 1.0)) - 0.14);

#ifdef GHOST
  // Not there yet: paler than what stands, and the city shows through. Under a lens it is a quiet shape that
  // is still lighter than the dark ground. The sign never rests on colour alone: where it cannot stand it
  // is hatched across the screen; what goes away has lost its colour and is thinner than what would come; an
  // estimate is paler, and hatched by its state like every building whose state carries a doubt.
  int look = int(vGhost + 0.5);
  vec3 pale = vec3(0.86, 0.9, 0.96);
  vec3 ghost = mix(duskLit(color, light, state), pale, mix(0.2, 0.34, uDusk));
  float alpha = uGhost;
  if (look == GHOST_BLOCKED) {
    float hatch = step(0.5, fract((gl_FragCoord.x + gl_FragCoord.y) / 10.0));
    ghost = mix(ghost, uGhostWarn, mix(0.22, 0.8, hatch));
  } else if (look == GHOST_LEAVES) {
    ghost = mix(mix(ghost, vec3(dot(ghost, vec3(0.299, 0.587, 0.114))), 0.75), pale, 0.22);
    alpha *= 0.74;
  } else if (look == GHOST_ESTIMATE) {
    ghost = mix(ghost, pale, 0.28);
    alpha *= 0.9;
  }
  gl_FragColor = vec4(applyFog(ghost, length(vView)), alpha);
#else
  gl_FragColor = vec4(applyFog(duskLit(color, light, state), length(vView)), 1.0);
#endif
}
`;
