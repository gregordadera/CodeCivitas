/**
 * The surface of the annexes of a building in the fragment shader (`fragment.ts`).
 */

import { piece } from "./piece.js";

/** Fragment shader, in `main()`: the surface of an annex. The lantern of a landmark, the signs of the public services
 * (patrol car, blue light, hose tower, helipad, envelope, power lines, barrier, …), and what the other forms add
 * (portico, awning, chimney, clock tower, …).
 */
export const ANNEX_PAINT = piece(/* glsl */ `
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
`);
