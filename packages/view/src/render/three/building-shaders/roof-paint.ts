/**
 * The roof of a building in the fragment shader (`fragment.ts`).
 */

import { piece } from "./piece.js";

/** Fragment shader, in `main()`: the roof of a building. The parapet of a flat roof and what stands on it (vents,
 * hatches, an antenna), the tiles of a pitched roof, and the open framework of a truss.
 */
export const ROOF_PAINT = piece(/* glsl */ `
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
`);
