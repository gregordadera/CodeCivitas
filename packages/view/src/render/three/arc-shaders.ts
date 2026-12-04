/**
 * GLSL of the arcs. Like `shaders.ts` this is written for three.js `ShaderMaterial` on WebGL 2 and works in
 * display space; a move to WebGPU rewrites this file together with `shaders.ts`.
 *
 * An arc is a ribbon along a sampled curve (see `render/arc-geometry.ts`): every sample has a left and a right
 * vertex with the same centre position. The vertex shader pushes them apart across the direction of travel on
 * screen, so the width is in pixels and does not depend on the distance of the camera.
 *
 * - Taper: the width per vertex comes from the CPU and shrinks from the source to the target.
 * - Dashes for uncertain relations are measured in metres along the arc, with a period that snaps to powers
 *   of two of the size of a pixel. Dashes therefore keep about the same length on screen at every distance and
 *   do not crawl while the camera moves. Dots (pattern 2: a dispatch step of the lens Path) work the same way with
 *   half the period and a short mark, so they read as a pattern of their own.
 * - Dusk: the arcs glow (soft halo, light adds up where arcs run together). In the day view they are plain ink.
 * - Light pulse: `uPulse` = (position along the arc, strength). The renderer runs it for a few seconds after
 *   the focus changed; with strength 0 the shader draws a still image.
 * - Fade: `uFade` 0..1 scales the whole layer, for arcs that appear by day without a pulse.
 * - Strength: `uStrength` scales one pass. The arcs are drawn twice: in full where nothing is in front of them,
 *   and faintly where a building hides them, so an arc is never cut off behind a roof.
 */

export const ARC_VERTEX = /* glsl */ `
attribute vec3 aTangent; // unit direction of travel
attribute vec4 aParams;  // side (-1 or 1), position along the arc 0..1, metres from the source, width in pixels
attribute vec2 aStyle;   // pattern (0 solid, 1 dashed, 2 dotted), length of the arc in metres
attribute vec4 aColor;

uniform vec2 uViewport;  // CSS pixels
uniform float uDusk;

varying float vAcross;   // pixels from the centre line, signed
varying float vHalf;     // half the width of the core in pixels
varying float vT;
varying float vMetres;
flat varying vec4 vColor;
flat varying float vDashed;

void main() {
  mat4 viewProjection = projectionMatrix * viewMatrix;
  vec4 centre = viewProjection * vec4(position, 1.0);
  // Direction of travel on screen, from a short step along the curve. Behind the camera a step forwards
  // may leave the view volume; a step backwards gives the same line.
  float reach = max(0.05, abs(centre.w) * 0.02);
  vec4 ahead = viewProjection * vec4(position + aTangent * reach, 1.0);
  float flip = 1.0;
  if (ahead.w <= 1e-4) {
    ahead = viewProjection * vec4(position - aTangent * reach, 1.0);
    flip = -1.0;
  }
  vec2 halfView = uViewport * 0.5;
  float visible = step(1e-4, centre.w) * step(1e-4, ahead.w);
  vec2 dir = (ahead.xy / max(ahead.w, 1e-4) - centre.xy / max(centre.w, 1e-4)) * halfView * flip;
  float len = length(dir);
  dir = len > 1e-5 ? dir / len : vec2(1.0, 0.0);

  float core = aParams.w * 0.5;
  float margin = 1.0 + 4.0 * uDusk; // room for the soft edge and, at dusk, the halo
  float reachAcross = (core + margin) * visible;
  gl_Position = centre;
  gl_Position.xy += vec2(-dir.y, dir.x) * aParams.x * reachAcross / halfView * centre.w;

  vAcross = aParams.x * reachAcross;
  vHalf = core;
  vT = aParams.y;
  vMetres = aParams.z;
  vColor = aColor;
  vDashed = aStyle.x;
}
`;

export const ARC_FRAGMENT = /* glsl */ `
uniform float uDusk;
uniform vec2 uPulse; // position along the arc (may run beyond 0..1), strength 0..1
uniform float uFade; // 0..1, the layer fades in
uniform float uStrength; // 1, or less for the pass behind the buildings

varying float vAcross;
varying float vHalf;
varying float vT;
varying float vMetres;
flat varying vec4 vColor;
flat varying float vDashed;

void main() {
  float d = abs(vAcross);
  float core = clamp(vHalf - d + 0.5, 0.0, 1.0);
  float halo = uDusk * 0.24 * exp(-max(0.0, d - vHalf) * max(0.0, d - vHalf) / 5.0);

  float gap = 0.0;
  if (vDashed > 0.5) {
    float metresPerPixel = max(fwidth(vMetres), 1e-5);
    bool dots = vDashed > 1.5;
    float period = exp2(ceil(log2((dots ? 8.0 : 16.0) * metresPerPixel)));
    float phase = fract(vMetres / period);
    float edge = 1.5 * metresPerPixel / period;
    float mark = dots ? 0.36 : 0.56;
    gap = smoothstep(mark - edge, mark + edge, phase) * (1.0 - smoothstep(1.0 - edge, 1.0, phase));
  }

  float pulse = uPulse.y * exp(-pow((vT - uPulse.x) / 0.075, 2.0));
  float alpha = max(core, halo) * (1.0 - gap) * vColor.a;
  vec3 color = vColor.rgb * (1.0 + 0.18 * uDusk * core) + vec3(pulse * core * 0.9);
  alpha = min(1.0, alpha + pulse * halo * 1.5) * uFade * uStrength;
  if (alpha < 0.004) discard;
  // Premultiplied output. At dusk the arcs add part of their light to what is behind them, so strands
  // that run together get brighter; in the day view they cover it like ink.
  gl_FragColor = vec4(color * alpha, alpha * (1.0 - 0.45 * uDusk));
}
`;
