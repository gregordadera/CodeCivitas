/**
 * GLSL of the kinds of parks: the ground of each style, painted in the one draw call of the decor
 * (`town-shaders.ts`, `DECOR_FRAGMENT`), and the furniture, drawn as instances of models read from a texture
 * (`park-furniture.ts`).
 *
 * The ground paints the same shapes in the same order as `parkSurfaceAt` in `render/park-layout.ts`, which tells
 * the furniture and the trees where they may stand; keep both in step. Shapes are signed distances, so their edges
 * are smooth at any distance; what is finer than a pixel fades into its mean colour.
 */

import { ParkStyle } from "../park-kinds.js";
import { HEDGE_WIDTH, LINE_HALF, PATH_HALF } from "../park-layout.js";
import { NIGHT_TONE_GLSL } from "./dusk.js";
import { BITS } from "./shaders.js";

const S = ParkStyle;
const f = (x: number) => x.toFixed(3);

/**
 * `vec3 parkGround(int style, vec2 q, vec2 h, vec3 grass, float noise, float fine, float mid, float w)`: the colour of
 * the ground of a park of `style` at `q` (u, v of its frame, `render/park-layout.ts`), `h` its half sizes, `grass`
 * its lawn. `fine` and `mid` fade what is too fine to see (1 near, 0 far); `w` is metres per pixel. Needs `pkAa` set to
 * the width of an edge in metres before the call, and the uniforms below. Uses no derivatives, so it may sit in a
 * branch.
 */
export const PARK_GROUND_GLSL = /* glsl */ `
uniform vec3 uPath;
uniform vec3 uGravel;
uniform vec3 uPkSand;
uniform vec3 uPkCourt;
uniform vec3 uPkLine;
uniform vec3 uPkSoil;
uniform vec3 uPkWater;
uniform vec3 uPkRose;
uniform vec3 uPkDry;
uniform vec3 uPkPaving;

const float PK_PATH = ${f(PATH_HALF)};
const float PK_HEDGE = ${f(HEDGE_WIDTH)};
const float PK_LINE = ${f(LINE_HALF)};
const float PK_PI = 3.14159265;

float pkAa = 0.1;

// 1 inside a shape (signed distance below 0), 0 outside, smooth over one edge width.
float pkFill(float sd) {
  return 1.0 - smoothstep(-pkAa, pkAa, sd);
}

float pkBox(vec2 q, vec2 b) {
  vec2 d = abs(q) - b;
  return length(max(d, 0.0)) + min(max(d.x, d.y), 0.0);
}

float pkRound(vec2 q, vec2 b, float r) {
  return pkBox(q, b - r) - r;
}

vec3 parkGround(int style, vec2 q, vec2 h, vec3 grass, float noise, float fine, float mid, float w) {
  float u = q.x;
  float v = q.y;
  float au = abs(u);
  float av = abs(v);
  vec2 aq = abs(q);
  vec3 hedge = grass * 0.72;
  vec3 c = grass;
  bool border = true;

  if (style >= ${S.PlaygroundA} && style <= ${S.PlaygroundC}) {
    // Playground: sand in the middle, a path to it from both ends.
    vec2 s = vec2(min(h.x - 2.2, 6.5), min(h.y - 2.2, 4.5));
    c = mix(c, uPath, pkFill(max(av - PK_PATH, s.x - 0.2 - au)));
    float sand = pkRound(q, s, 0.8);
    c = mix(c, uPkSand * (1.0 + (noise - 0.5) * 0.12), pkFill(sand));
    c = mix(c, uPkSand * 0.82, pkFill(abs(sand) - 0.1) * fine);
  } else if (style == ${S.SchoolyardA} || style == ${S.SchoolyardB}) {
    // Schoolyard: a court with white lines; A a full court, B a half court with its key.
    vec2 cs = vec2(min(h.x - 1.6, 9.0), min(h.y - 1.6, 5.5));
    float court = pkBox(q, cs);
    c = mix(c, uPkCourt, pkFill(court));
    float lines = abs(pkBox(q, cs - 0.4));
    if (style == ${S.SchoolyardA}) {
      lines = min(lines, au);
      if (cs.y > 2.2) lines = min(lines, abs(length(q) - 1.5));
    } else {
      lines = min(lines, abs(pkBox(q - vec2(-cs.x + 2.0, 0.0), vec2(1.6, 1.2))));
    }
    c = mix(c, uPkLine, pkFill(lines - PK_LINE) * pkFill(court) * mix(0.35, 1.0, fine));
  } else if (style == ${S.AllotmentsA} || style == ${S.AllotmentsB}) {
    // Allotments: plots with beds of soil in rows, hedges between them, a path along them.
    bool a_ = style == ${S.AllotmentsA};
    vec2 cc = vec2(min(h.x, 15.0), min(h.y, a_ ? 7.0 : 5.0));
    float len_ = 2.0 * cc.x - 1.0;
    float n = a_ ? clamp(floor(len_ / 5.5), 2.0, 6.0) : clamp(floor(len_ / 4.0), 2.0, 8.0);
    float pw = len_ / n;
    float x = u + cc.x - 0.5;
    float a = x - floor(x / pw) * pw;
    bool inside = au < cc.x - 0.5 && av < cc.y - 0.5;
    bool inPlots = inside && (a_ ? av > PK_PATH : v > -cc.y + 1.7);
    if (cc.x < h.x - 0.3 || cc.y < h.y - 0.3) c = mix(c, hedge, pkFill(abs(pkBox(q, cc - 0.25)) - 0.25));
    float bed;
    float rows;
    if (a_) {
      c = mix(c, uPath, pkFill(av - PK_PATH));
      bed = pkFill(max(max(0.3 - a, a - pw * 0.6), max(PK_PATH + 0.3 - av, av - (cc.y - 0.8))));
      // Rows of 0.4 m of soil every 0.8 m: the distance from the middle of the nearest row.
      rows = pkFill(abs(fract((av - PK_PATH) / 0.8 + 0.25) - 0.5) * 0.8 - 0.2);
    } else {
      c = mix(c, uPath, pkFill(abs(v + cc.y - 1.1) - 0.6));
      bed = pkFill(max(max(0.3 - a, a - (pw - 0.3)), max(-cc.y + 3.8 - v, v - (cc.y - 0.8))));
      rows = pkFill(abs(fract(a / 0.8 + 0.25) - 0.5) * 0.8 - 0.2);
    }
    rows = mix(0.55, rows, fine);
    c = mix(c, uPkSoil, (inside ? bed : 0.0) * rows);
    if (inPlots && x > 0.3 && x < 2.0 * cc.x - 1.3) c = mix(c, hedge, pkFill(min(a, pw - a) - 0.15));
  } else if (style == ${S.GardenA}) {
    // Formal garden: hedged beds in four quarters, a gravel cross and ring, the fountain on a round of gravel.
    vec2 cc = vec2(min(h.x, 11.0), min(h.y, 8.0));
    if (cc.x < h.x - 0.3 || cc.y < h.y - 0.3) c = mix(c, hedge, pkFill(abs(pkBox(q, cc - 0.25)) - 0.25));
    vec2 qc = (vec2(0.95) + cc - 0.85) * 0.5;
    float quad = pkBox(aq - qc, (cc - 0.85 - 0.95) * 0.5);
    c = mix(c, hedge, pkFill(abs(quad) - 0.2));
    c = mix(c, uPkRose, pkFill(pkBox(aq - qc, vec2(0.7))));
    c = mix(c, uPath, pkFill(min(au, av) - PK_PATH));
    c = mix(c, uPath, pkFill(abs(length(q) - min(cc.y - 1.8, 4.5)) - 0.45));
    c = mix(c, uPath, pkFill(length(q) - 2.0));
  } else if (style == ${S.GardenB}) {
    // Formal garden: a gravel path round a hedge, clipped hedge blocks in rows, the fountain in the middle.
    vec2 cc = vec2(min(h.x, 10.0), min(h.y, 8.0));
    if (cc.x < h.x - 0.3 || cc.y < h.y - 0.3) c = mix(c, hedge, pkFill(abs(pkBox(q, cc - 0.25)) - 0.25));
    c = mix(c, uPath, pkFill(max(av - PK_PATH, cc.x - 1.6 - au)));
    c = mix(c, uPath, pkFill(abs(pkBox(q, cc - 1.6)) - 0.5));
    if (cc.y - 2.6 > 0.5) c = mix(c, hedge, pkFill(abs(pkBox(q, cc - 2.6)) - 0.22));
    vec2 g = q - floor(q / 2.4 + 0.5) * 2.4;
    c = mix(c, hedge, pkFill(max(max(pkBox(g, vec2(0.45)), pkBox(q, cc - 3.0)), 2.8 - length(q))));
    c = mix(c, uPath, pkFill(length(q) - 2.2));
  } else if (style == ${S.FountainA} || style == ${S.FountainB}) {
    // Fountain square: paving in slabs, a kerb, a ring of setts round the fountain; B with two bands along it.
    border = false;
    c = uPkPaving * (1.0 + (noise - 0.5) * 0.06);
    c *= 1.0 - 0.07 * max(gridLineW(q.x / 1.2, w / 1.2), gridLineW(q.y / 1.2, w / 1.2));
    c *= 1.0 - 0.12 * pkFill(min(h.x - au, h.y - av) - 0.3);
    vec2 fq = style == ${S.FountainA} ? q : q - vec2(h.x >= 4.5 ? -(h.x - 2.2) : 0.0, 0.0);
    c = mix(c, c * 0.8, pkFill(abs(length(fq) - 2.2) - 0.2));
    if (style == ${S.FountainB}) c = mix(c, c * 0.86, pkFill(abs(av - h.y * 0.5) - 0.15) * mid);
  } else if (style == ${S.WorksA} || style == ${S.WorksB}) {
    // Green of the works: rough meadow, a gravel track.
    border = false;
    c = mix(grass, uPkDry, 0.25 + 0.35 * noise);
    float track = style == ${S.WorksA} ? abs(v - (h.y - 1.0)) - 0.6 : av - 0.6;
    c = mix(c, uGravel, pkFill(track));
  } else if (style == ${S.CityPark}) {
    // City park: a winding path from end to end round a small round pond, the floor of the pavilion.
    float rp = clamp(min(h.y * 0.3, h.x * 0.22), 2.0, 4.0);
    float ring = rp + 1.6;
    float r = length(q);
    float wind = 1e3;
    if (au >= ring && h.x - ring > 1e-3) {
      float span = h.x - ring;
      float t = (au - ring) / span;
      float amp = h.y * 0.35;
      float fu = amp * sin(PK_PI * t) * sign(u);
      float slope = amp * PK_PI / span * cos(PK_PI * t);
      wind = abs(v - fu) / sqrt(1.0 + slope * slope) - 0.5;
    }
    c = mix(c, uPath, pkFill(wind));
    c = mix(c, uPath, pkFill(abs(r - ring) - 0.5));
    vec2 pav = vec2(ring + (h.x - ring) * 0.5, -h.y * 0.45);
    c = mix(c, uPkPaving, pkFill(length(q - pav) - 2.2));
    c = mix(c, uPkSand, pkFill(r - (rp + 0.35)));
    c = mix(c, uPkWater * (1.0 + (noise - 0.5) * 0.1), pkFill(r - rp));
  } else if (style == ${S.RoseGarden}) {
    // Rose garden: four beds of roses round a gravel cross.
    vec2 b = vec2(min((h.x - 2.2) * 0.5, 4.0), min((h.y - 2.2) * 0.5, 2.5));
    vec2 g = fract(q / 0.6) - 0.5;
    float roses = mix(0.5, pkFill(length(g) - 0.2), fine);
    vec3 bed = mix(grass * vec3(0.6, 0.68, 0.6), uPkRose, roses);
    c = mix(c, bed, pkFill(pkBox(aq - 1.1 - b, b)));
    c = mix(c, uPath, pkFill(min(au, av) - PK_PATH));
    c = mix(c, uPath, pkFill(length(q) - 1.6));
  } else if (style == ${S.Kickabout}) {
    // Kickabout: mown stripes and faint lines on the field, goals at its ends.
    vec2 fh = vec2(min(h.x - 1.3, 14.0), min(h.y - 1.3, 9.0));
    float field = pkBox(q, fh);
    float stripe = pkFill(abs(fract(u / 2.5) - 0.5) * 2.5 - 0.625);
    c = mix(c, grass * 1.09, stripe * pkFill(field) * mid);
    float lines = min(abs(field), au);
    lines = min(lines, abs(length(q) - min(1.8, fh.y * 0.5)));
    c = mix(c, mix(grass, uPkLine, 0.75), pkFill(lines - 0.07) * pkFill(field - 0.1) * fine);
  } else if (style == ${S.SingleTree}) {
    // Meadow with a single tree: tall grass, nothing else on the ground.
    border = false;
    c = mix(grass, uPkDry, 0.3 + 0.4 * noise);
  }
  if (border) c = mix(c, hedge, pkFill(min(h.x - au, h.y - av) - PK_HEDGE));
  return c;
}
`;

/**
 * Furniture: every instance draws the same number of vertices (`maxVertices` of `park-models.ts`); the vertex shader
 * reads vertex `gl_VertexID` of its model from the texture `uModels` and folds away the vertices beyond the model's
 * end. So one draw call per cell draws any mix of models. Read by `LIFE_FRAGMENT`: flat shading, fog.
 */
export function furnitureVertex(models: number, parts: number): string {
  return /* glsl */ `
${BITS}
${NIGHT_TONE_GLSL}
attribute vec4 iPlace; // x, z, heading in radians (0 faces +z), size
attribute vec4 iLook;  // red, green, blue, model (bytes, normalised)
attribute float iState;

uniform highp sampler2D uModels; // x, y, z, part per vertex, 256 vertices per row
uniform vec2 uRange[${models}];  // first vertex and number of vertices of each model
uniform vec3 uParts[${parts}];   // colours of the parts; part 0 is the colour of the instance
uniform vec3 uSilhouette;
uniform float uDusk;

varying vec3 vView;
flat varying vec3 vColor;

void main() {
  int state = int(iState + 0.5);
  int model = int(iLook.a * 255.0 + 0.5);
  vec2 range = uRange[model];
  if ((state & (STATE_HIDDEN | STATE_DIMMED)) != 0 || float(gl_VertexID) >= range.y) {
    gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
    return;
  }
  int t = int(range.x + 0.5) + gl_VertexID;
  vec4 d = texelFetch(uModels, ivec2(t % 256, t / 256), 0);
  vec3 p = d.xyz * iPlace.w;
  float s = sin(iPlace.z);
  float c = cos(iPlace.z);
  p = vec3(p.x * c + p.z * s, p.y, -p.x * s + p.z * c);
  vec4 view = viewMatrix * vec4(iPlace.x + p.x, p.y, iPlace.y + p.z, 1.0);
  gl_Position = projectionMatrix * view;
  vView = view.xyz;
  int part = int(d.w + 0.5);
  vec3 color = part == 0 ? iLook.rgb : uParts[part];
  // At night it keeps its colour and loses its light; while a lens asks it is a dark shape, like the trees.
  vColor = mix(nightTone(color), uSilhouette, uDusk);
}
`;
}
