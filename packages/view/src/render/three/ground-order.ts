/**
 * When the ground is painted, and why it is painted last.
 *
 * The ground is a stack of flat layers that lie on one another at height zero: the open land, the water and roads of
 * the landscape, the plates of cities and districts, the green, the marks on the street, the paint of a special place
 * and of the airfield. Among themselves they are painted in this order, each over the one before, and none of them
 * writes depth: so layers that lie in one plane never flicker.
 *
 * They used to be painted first, before anything that stands. Then every pixel of the ground was shaded although a
 * building, a tree or a car covered it a moment later, and from close by buildings cover a large part of the screen.
 * Now the stack is painted after everything opaque that stands, and tests its depth against it (without writing): the
 * graphics card throws a pixel of the ground away before it is shaded where something stands in front. The picture
 * is the same; a close view costs about a seventh less (measured on the reference card).
 *
 * - `GROUND_ORDER` are the render orders of the stack, all above the orders of what stands and writes depth (0 to 3)
 *   and still in the opaque pass, so everything blended (shadows, arcs, labels) comes after the ground as before. The
 *   sky is the first of them, as it always was the first of all: the ground writes no depth, so only what is painted
 *   after the sky can cover it. It is tested against depth like the ground and so never shaded behind a building.
 * - `GROUND_DEPTH` are the depth settings of a layer of the stack. The offset pushes the ground a little away from the
 *   eye, so that what stands on it at height zero (the foot of a wall, a building laid flat on the map from above)
 *   wins against it and the two never fight for a pixel.
 *
 * A mesh that writes depth without colour so that something blended can be seen through it (the ghost of a dragged
 * building, `drag.ts`) must come after the stack, or the ground behind it would be missing: `AFTER_GROUND_ORDER`.
 */
export const GROUND_ORDER = {
  /** The sky, at the far plane: behind everything, so before the ground. */
  sky: 29,
  /** The open ground: land, regions and the land beyond the land. */
  land: 30,
  /** Water, roads and plots of the landscape: over the open ground, under the plates of cities. */
  landscape: 30.5,
  /** Plates of cities and districts. */
  built: 31,
  /** Parks, meadows, squares and car parks. */
  green: 32,
  /** Marks on the street and the light of the lamps. */
  marks: 32.5,
  /** Paint of the special places and of the airfield. */
  places: 33,
} as const;

/** The first render order after the ground, for depth written so that something blended is seen through it. */
export const AFTER_GROUND_ORDER = 45;

/** Depth settings of a layer of the ground: tested against what stands, never written, pushed a little away. */
export const GROUND_DEPTH = {
  depthTest: true,
  depthWrite: false,
  polygonOffset: true,
  polygonOffsetFactor: 1,
  polygonOffsetUnits: 2,
} as const;
