/**
 * The walls of a building in the fragment shader (`fragment.ts`): material, windows, doors.
 */

import { piece } from "./piece.js";

/** Fragment shader, in `main()`: the wall of the body of a building. A facade under construction, storey lines, the wall
 * material, plinth and ground floor, windows with their frames and curtains, doors and gates, the light of the windows
 * at night, and the golden band of a landmark.
 */
export const WALL_PAINT = piece(/* glsl */ `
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
`);
