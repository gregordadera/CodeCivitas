/**
 * The one object that implements `FlatHost` (`host.ts`): every member handed on to the part of the 2D map that owns
 * it, read when it is used. The renderer fills `FlatParts` as it makes its parts, so a part may be made after the host
 * it is given.
 */

import type { FlatHost } from "./host.js";
import type { FlatLoop } from "./loop.js";
import type { FlatCity } from "./city.js";
import type { FlatWorld } from "./world.js";
import type { FlatPictures } from "./pictures.js";
import type { FlatArcs } from "./arcs.js";
import type { FlatOverlay } from "./overlay.js";
import type { FlatLabels } from "./labels.js";
import type { FlatMotion } from "./motion.js";
import type { FlatPicks } from "./picks.js";
import type { FlatMarks } from "./marks.js";

/** The parts of the 2D map. */
export interface FlatParts {
  loop: FlatLoop;
  city: FlatCity;
  world: FlatWorld;
  pictures: FlatPictures;
  arcs: FlatArcs;
  overlay: FlatOverlay;
  labels: FlatLabels;
  motion: FlatMotion;
  picks: FlatPicks;
  marks: FlatMarks;
}

/** What the parts read and set of the renderer itself: `frameCount`, `buildMs`, `lastFrameMs`. */
export type RendererCounters = Pick<FlatHost, "frameCount" | "buildMs" | "lastFrameMs">;

/** The host of the parts: every member handed on to its owner, read when it is used (`host.ts`). */
export function makeHost(r: RendererCounters, p: FlatParts): FlatHost {
  return {
    // the renderer itself
    get buildMs() { return r.buildMs; },
    set buildMs(v) { r.buildMs = v; },
    get frameCount() { return r.frameCount; },
    set frameCount(v) { r.frameCount = v; },
    get lastFrameMs() { return r.lastFrameMs; },
    set lastFrameMs(v) { r.lastFrameMs = v; },
    // loop.ts
    canAnimate: (...a) => p.loop.canAnimate(...a),
    invalidate: (...a) => p.loop.invalidate(...a),
    startFade: (...a) => p.loop.startFade(...a),
    // city.ts
    applyPreview: (...a) => p.city.applyPreview(...a),
    reach: (...a) => p.city.reach(...a),
    // world.ts
    dropGround: (...a) => p.world.dropGround(...a),
    paintWorld: (...a) => p.world.paintWorld(...a),
    paintWorldOn: (...a) => p.world.paintWorldOn(...a),
    patternsFor: (...a) => p.world.patternsFor(...a),
    worldPass: (...a) => p.world.worldPass(...a),
    // pictures.ts
    paintFrame: (...a) => p.pictures.paintFrame(...a),
    // arcs.ts
    arcsBusy: (...a) => p.arcs.arcsBusy(...a),
    dropArcLayer: (...a) => p.arcs.dropArcLayer(...a),
    paintArcs: (...a) => p.arcs.paintArcs(...a),
    setCurves: (...a) => p.arcs.setCurves(...a),
    // overlay.ts
    paintOver: (...a) => p.overlay.paintOver(...a),
    // labels.ts
    paintLabels: (...a) => p.labels.paintLabels(...a),
    // motion.ts
    advance: (...a) => p.motion.advance(...a),
    poseAhead: (...a) => p.motion.poseAhead(...a),
    resetCamera: (...a) => p.motion.resetCamera(...a),
    // marks.ts
    get mayPing() { return p.marks.mayPing; },
    get mayPulse() { return p.marks.mayPulse; },
    pointerTarget: (...a) => p.marks.pointerTarget(...a),
    watchAirport: (...a) => p.marks.watchAirport(...a),
  };
}
