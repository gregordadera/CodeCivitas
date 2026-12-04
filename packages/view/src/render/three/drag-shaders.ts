/**
 * GLSL of a preview in the city (`render/preview.ts`): frames on the ground and boxes of dashed edges, for the drag
 * of the build mode, an open proposal and the lots a lens points at. A ghost building itself is
 * drawn by the shaders of the buildings (`building-shaders.ts` with `#define GHOST`), so it has the form of the
 * building it stands for.
 *
 * Everything here is flat colour: a preview is a mark of the interface, not a thing of the city. It takes neither
 * light nor fog, and under a lens it is only a little darker, so it stays readable on the dark ground.
 */

/** Must match `MarkStyle` in `render/lots.ts`. */
const STYLES = /* glsl */ `
const int MARK_FREE = 0;
const int MARK_PARTNER = 1;
const int MARK_HOME = 2;
const int MARK_TARGET = 3;
const int MARK_BLOCKED = 4;
const int MARK_DASHED = 5;
const int MARK_AREA = 6;
const int MARK_BROWNFIELD = 7;
const int MARK_ARROW = 8;
`;

/** Must match `BoxLook` in `render/preview.ts`. */
const LOOKS = /* glsl */ `
const int BOX_PLANNED = 0;
const int BOX_LEAVES = 1;
const int BOX_ESTIMATE = 2;
const int BOX_FLOOR = 3;
`;

/** How far a frame reaches outside its lot, in metres: the quad of a mark is this much larger on every side. */
export const MARK_PAD = 1.4;

/** Half the width of the quad of an arrow, in metres: room for its head. */
export const ARROW_HALF = 1.1;

export const DRAG_MARK_VERTEX = /* glsl */ `
${STYLES}
attribute vec4 aRect;    // centre x, centre z, width, depth of the lot; an arrow: its start x, z and its tip x, z
attribute float aStyle;
attribute vec4 aTint;    // a colour of its own, if alpha is set; else the colour of the style

uniform float uPad;

varying vec2 vLocal;       // metres from the centre of the lot; an arrow: metres along it from the start, and across
flat varying vec2 vHalf;   // half the width and half the depth of the lot; an arrow: its length and half its width
flat varying float vStyle;
flat varying vec4 vTint;

void main() {
  vStyle = aStyle;
  vTint = aTint;
  if (int(aStyle + 0.5) == MARK_ARROW) {
    // A quad along the arrow, from a little before the start to a little past the tip.
    vec2 p0 = aRect.xy;
    vec2 p1 = aRect.zw;
    float length_ = max(0.01, distance(p0, p1));
    vec2 u = (p1 - p0) / length_;
    vec2 n = vec2(-u.y, u.x);
    float along = -0.3 + (position.x + 0.5) * (length_ + 0.6);
    float across = position.z * 2.0 * ${ARROW_HALF.toFixed(2)};
    vec2 p = p0 + u * along + n * across;
    gl_Position = projectionMatrix * viewMatrix * vec4(p.x, 0.08, p.y, 1.0);
    vLocal = vec2(along, across);
    vHalf = vec2(length_, ${ARROW_HALF.toFixed(2)});
    return;
  }
  vec2 half_ = aRect.zw * 0.5;
  vec2 p = position.xz * 2.0 * (half_ + uPad);
  gl_Position = projectionMatrix * viewMatrix * vec4(aRect.x + p.x, 0.07, aRect.y + p.y, 1.0);
  vLocal = p;
  vHalf = half_;
}
`;

export const DRAG_MARK_FRAGMENT = /* glsl */ `
${STYLES}
uniform vec3 uAccent;
uniform vec3 uWarn;
uniform float uDusk;

varying vec2 vLocal;
flat varying vec2 vHalf;
flat varying float vStyle;
flat varying vec4 vTint;

void main() {
  int style = int(vStyle + 0.5);
  if (style == MARK_ARROW) {
    // A thin dashed shaft and a head at the tip: where a building that makes room would go (an estimate: dashed).
    float px = max(fwidth(vLocal.x), fwidth(vLocal.y));
    float length_ = vHalf.x;
    float head = min(2.0, length_ * 0.45);
    float along = vLocal.x;
    float across = abs(vLocal.y);
    float width = max(0.13, 1.2 * px);
    float shaft = (1.0 - smoothstep(width - px, width + px, across)) * step(0.0, along) * step(along, length_ - head * 0.8);
    float dash = step(0.38, fract(along / 1.3));
    dash = mix(dash, 0.6, smoothstep(0.25, 0.5, px / 1.3));
    // The head: a triangle from its base, 0.85 m to either side, to the tip.
    float k = clamp((length_ - along) / head, 0.0, 1.0);
    float inHead = step(length_ - head, along) * step(along, length_);
    float tip = inHead * smoothstep(-px, px, k * 0.85 - across);
    float alpha = max(0.72 * shaft * dash, 0.8 * tip);
    if (alpha <= 0.004) discard;
    vec3 tone = mix(uAccent, vec3(1.0), 0.22);
    gl_FragColor = vec4(tone * (1.0 - 0.18 * uDusk), alpha);
    return;
  }
  vec2 q = abs(vLocal) - vHalf;
  float outside = max(q.x, q.y);                    // metres beyond the edge of the lot; negative inside
  float px = max(fwidth(vLocal.x), fwidth(vLocal.y));
  bool strong = style == MARK_TARGET || style == MARK_BLOCKED || style == MARK_DASHED || style == MARK_BROWNFIELD;
  // A line is never thinner than a pixel and a half, so a frame shows from any distance.
  float width = max(strong ? 0.42 : 0.2, 1.5 * px);
  float gap = strong ? 0.22 : 0.1;
  float frame = smoothstep(gap - px, gap + px, outside) * (1.0 - smoothstep(gap + width - px, gap + width + px, outside));

  // Along the side the pixel is on.
  bool sideX = q.x > q.y;
  float along = sideX ? vLocal.y : vLocal.x;
  float reach = sideX ? vHalf.y : vHalf.x;

  vec3 color = uAccent;
  float alpha = 0.0;
  if (style == MARK_FREE) {
    alpha = max(0.62 * frame, outside < 0.0 ? 0.13 : 0.0);
  } else if (style == MARK_PARTNER) {
    alpha = 0.6 * frame;
  } else if (style == MARK_HOME) {
    // Corners only: here it stood.
    float corner = step(reach + gap - min(1.6, reach * 0.55), abs(along));
    alpha = 0.9 * frame * corner;
  } else if (style == MARK_TARGET) {
    alpha = max(0.96 * frame, outside < 0.0 ? 0.2 : 0.0);
  } else if (style == MARK_BLOCKED) {
    // A frame and a cross: form as well as colour.
    vec2 n = vLocal / vHalf;
    float diagonal = min(abs(n.x - n.y), abs(n.x + n.y)) * min(vHalf.x, vHalf.y) * 0.7071;
    float cross_ = outside < 0.0 ? 1.0 - smoothstep(0.5 * width - px, 0.5 * width + px, diagonal) : 0.0;
    color = uWarn;
    alpha = 0.96 * max(frame, cross_);
  } else if (style == MARK_AREA) {
    // A thin line of long dashes around an area and nothing inside: a district as it would be, an estimate.
    float dash = step(0.4, fract(along / 4.2 + 0.5));
    dash = mix(dash, 0.6, smoothstep(0.25, 0.5, px / 4.2));
    alpha = 0.85 * frame * dash;
  } else if (style == MARK_BROWNFIELD) {
    // A lot something left: its frame, and inside it the dashed footprint of what stood there. Two squares one in
    // the other, where a target has one and a blocked lot a cross.
    float inset = min(vHalf.x, vHalf.y) * 0.36;
    float inner = abs(outside + inset);
    float line = 1.0 - smoothstep(0.5 * width - px, 0.5 * width + px, inner);
    float period = max(1.3, min(vHalf.x, vHalf.y) * 0.5);
    float dash = step(0.42, fract(along / period + 0.5));
    dash = mix(dash, 0.6, smoothstep(0.25, 0.5, px / period));
    alpha = max(max(0.96 * frame, 0.92 * line * dash), outside < 0.0 ? 0.14 : 0.0);
  } else {
    // Dashed: what is planned and not yet there. From afar, where dashes would flicker, an even paler line.
    float dash = step(0.45, fract(along / 1.7 + 0.5));
    dash = mix(dash, 0.55, smoothstep(0.25, 0.5, px / 1.7));
    alpha = 0.96 * frame * dash;
  }
  if (alpha <= 0.004) discard;
  if (vTint.a > 0.5) color = vTint.rgb;
  gl_FragColor = vec4(color * (1.0 - 0.18 * uDusk), alpha);
}
`;

export const DRAG_OUTLINE_VERTEX = /* glsl */ `
attribute vec4 aBox;     // centre x, centre z, width, depth
attribute vec3 aSpan;    // bottom and top in metres above the ground, look

varying vec3 vLocal;       // metres from the centre of the footprint, y from the bottom of the box
flat varying vec3 vSize;   // width, height, depth
flat varying float vLook;

void main() {
  float height = max(0.05, aSpan.y - aSpan.x);
  vec3 p = vec3(position.x * aBox.z, position.y * height, position.z * aBox.w);
  gl_Position = projectionMatrix * viewMatrix * vec4(aBox.x + p.x, aSpan.x + p.y + 0.07, aBox.y + p.z, 1.0);
  vLocal = p;
  vSize = vec3(aBox.z, height, aBox.w);
  vLook = aSpan.z;
}
`;

export const DRAG_OUTLINE_FRAGMENT = /* glsl */ `
${LOOKS}
uniform vec3 uAccent;
uniform float uDusk;
uniform float uNight;

varying vec3 vLocal;
flat varying vec3 vSize;
flat varying float vLook;

void main() {
  int look = int(vLook + 0.5);
  // Distance to the two faces of every axis, in metres: on a face one of them is zero, at an edge two are.
  vec3 d = vec3(0.5 * vSize.x - abs(vLocal.x), min(vLocal.y, vSize.y - vLocal.y), 0.5 * vSize.z - abs(vLocal.z));
  float lo = min(d.x, min(d.y, d.z));
  float hi = max(d.x, max(d.y, d.z));
  float edge = d.x + d.y + d.z - lo - hi;
  // The coordinate along the edge: that of the axis furthest from its faces.
  float along = d.x >= hi ? vLocal.x : d.y >= hi ? vLocal.y : vLocal.z;
  vec3 w = fwidth(vLocal);
  float px = max(w.x, max(w.y, w.z));
  float width = max(0.12, 1.2 * px);
  float line = 1.0 - smoothstep(width - px, width + px, edge);
  // An estimate has short dashes, close to dots: the same line, less sure of itself.
  float period = look == BOX_ESTIMATE ? 0.8 : 1.7;
  float dash = step(0.45, fract(along / period + 0.5));
  dash = mix(dash, 0.55, smoothstep(0.25, 0.5, px / period));
  vec3 color = uAccent;
  // What goes away has no colour of its own (it is no error): dark by day, light on the dark ground of dusk and night.
  if (look == BOX_LEAVES) color = mix(vec3(0.17, 0.21, 0.27), vec3(0.9, 0.93, 0.97), max(uDusk, uNight));
  else if (look == BOX_ESTIMATE) color = mix(uAccent, vec3(1.0), 0.3);
  // A breath of colour in the faces, so the outline reads as a volume and not as loose lines; a floor that would
  // come is a see-through slab.
  float fill = look == BOX_FLOOR ? 0.2 : look == BOX_LEAVES ? 0.035 : 0.05;
  float alpha = max((look == BOX_ESTIMATE ? 0.8 : 0.95) * line * dash, fill);
  gl_FragColor = vec4(color * (1.0 - 0.18 * uDusk), alpha);
}
`;
