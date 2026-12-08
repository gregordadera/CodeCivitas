/**
 * How a piece of a shader is written down, so that it can stand on lines of its own where it is used.
 */

/**
 * A piece of GLSL that is written between two line breaks, the first after the opening quote and the last before the
 * closing one: the text without those two. Where it is used, `${PIECE}` stands on a line of its own.
 */
export function piece(text: string): string {
  return text.slice(1, -1);
}
