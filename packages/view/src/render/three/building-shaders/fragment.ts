/**
 * The fragment shader of the buildings and the far-view blocks: light from the face normal, then what the part shows
 * (annex, wall, roof), the marks of a state, the night, the map from above, and the ghost of a preview.
 * `../building-shaders.ts` says what a building shows.
 */

import { DUSK_FRAGMENT, NIGHT_TONE_GLSL } from "../dusk.js";
import { HATCH_FRAGMENT } from "../hatch-shaders.js";
import { BITS, COMMON_FRAGMENT } from "../shaders.js";
import { ANNEX_PAINT } from "./annex-paint.js";
import { FORMS } from "./forms.js";
import { ROOF_PAINT } from "./roof-paint.js";
import { SIGN_SHAPES } from "./signs.js";
import { FACADE_TABLE, WALL_MATERIALS } from "./wall-material.js";
import { WALL_PAINT } from "./wall-paint.js";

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
${FACADE_TABLE}

${SIGN_SHAPES}

${WALL_MATERIALS}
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
${ANNEX_PAINT}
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
${WALL_PAINT}
      }
${ROOF_PAINT}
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
