/**
 * GLSL and uniforms of the moving figures for a frame of the city at rest (`rest-cache.ts`, `render/rest-frame.ts`).
 * No three.js here, so the shader modules can include it.
 */

import type { IUniform } from "three";

/**
 * For the fragment shader of a moving figure: `restDepth()` first in `main` leaves a pixel out that lies behind the
 * kept picture, while a frame is drawn over it without its depth in the buffer (`uRest`). Otherwise it does nothing.
 */
export const REST_DEPTH_GLSL = /* glsl */ `
uniform highp sampler2D uRestDepth; // depth of the kept picture of the city at rest (rest-cache.ts)
uniform float uRest;                // 1 while a frame is drawn over the kept picture without its depth in the buffer

void restDepth() {
  if (uRest > 0.5 && gl_FragCoord.z > texelFetch(uRestDepth, ivec2(gl_FragCoord.xy), 0).r) discard;
}
`;

/** The uniforms of `REST_DEPTH_GLSL`, shared by every material that includes it. */
export interface RestUniforms {
  uRestDepth: IUniform;
  uRest: IUniform<number>;
}

export function restUniforms(): RestUniforms {
  return { uRestDepth: { value: null }, uRest: { value: 0 } };
}
