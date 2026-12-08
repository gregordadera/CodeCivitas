/**
 * The annexes of a building in the vertex shader (`vertex.ts`): canopy, portico, chimney, tower, and what a public
 * service carries.
 */

import { piece } from "./piece.js";

/** Vertex shader: where the annexes of a building stand and how large they are, `serviceAnnex()` for a public service
 * and `annex()` for every form. Inside `#ifndef BLOCK`.
 */
export const ANNEX_SHAPES = piece(/* glsl */ `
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
`);
