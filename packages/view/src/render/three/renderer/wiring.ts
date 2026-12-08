/**
 * The one object that implements `RendererHost` (`host.ts`): every member handed on to the part of the 3D city that
 * owns it, read when it is used. The renderer fills `RendererParts` as it makes its parts, so a part may be made after
 * the host it is given.
 */

import type { RendererHost } from "./host.js";
import type { ThreeLifetime } from "./lifetime.js";
import type { ThreeLoop } from "./loop.js";
import type { ThreeView } from "./view.js";
import type { ThreeLayers } from "./layers.js";
import type { ThreeCity } from "./city.js";
import type { ThreeMotion } from "./motion.js";
import type { ThreePicks } from "./picks.js";
import type { ThreePreviews } from "./previews.js";
import type { ThreeMarks } from "./marks.js";
import type { ThreeSites } from "./sites.js";
import type { ThreeAgents } from "./agents.js";
import type { ThreeDetail } from "./detail.js";
import type { ThreePostcard } from "./postcard.js";
import type { ThreeBench } from "./bench.js";
import type { ThreeReport } from "./report.js";

/** The parts of the 3D city. */
export interface RendererParts {
  lifetime: ThreeLifetime;
  loop: ThreeLoop;
  view: ThreeView;
  layers: ThreeLayers;
  city: ThreeCity;
  motion: ThreeMotion;
  picks: ThreePicks;
  previews: ThreePreviews;
  marks: ThreeMarks;
  sites: ThreeSites;
  agents: ThreeAgents;
  detail: ThreeDetail;
  postcard: ThreePostcard;
  bench: ThreeBench;
  report: ThreeReport;
}

/** What the parts read and set of the renderer itself: `buildMs`, `frameCount`. */
export type RendererCounters = Pick<RendererHost, "buildMs" | "frameCount">;

/** The host of the parts: every member handed on to its owner, read when it is used (`host.ts`). */
export function makeHost(r: RendererCounters, p: RendererParts): RendererHost {
  return {
    // the renderer itself
    get buildMs() { return r.buildMs; },
    set buildMs(v) { r.buildMs = v; },
    get frameCount() { return r.frameCount; },
    set frameCount(v) { r.frameCount = v; },
    // lifetime.ts
    resize: (...a) => p.lifetime.resize(...a),
    // loop.ts
    canAnimate: (...a) => p.loop.canAnimate(...a),
    cancelFrame: (...a) => p.loop.cancelFrame(...a),
    invalidate: (...a) => p.loop.invalidate(...a),
    // view.ts
    clearOccluderOutline: (...a) => p.view.clearOccluderOutline(...a),
    updateMatrices: (...a) => p.view.updateMatrices(...a),
    updateView: (...a) => p.view.updateView(...a),
    // layers.ts
    applyAgentTags: (...a) => p.layers.applyAgentTags(...a),
    applyArcLabels: (...a) => p.layers.applyArcLabels(...a),
    applyCutaway: (...a) => p.layers.applyCutaway(...a),
    applyFacades: (...a) => p.layers.applyFacades(...a),
    applyGrowth: (...a) => p.layers.applyGrowth(...a),
    applyPointer: (...a) => p.layers.applyPointer(...a),
    applyStates: (...a) => p.layers.applyStates(...a),
    colorOfNode: (...a) => p.layers.colorOfNode(...a),
    disposeScene: (...a) => p.layers.disposeScene(...a),
    get openedNode() { return p.layers.openedNode; },
    rebuildScene: (...a) => p.layers.rebuildScene(...a),
    updateWorld: (...a) => p.layers.updateWorld(...a),
    // city.ts
    stepGrowth: (...a) => p.city.stepGrowth(...a),
    // motion.ts
    endCrossFade: (...a) => p.motion.endCrossFade(...a),
    resetCamera: (...a) => p.motion.resetCamera(...a),
    // picks.ts
    pickHit: (...a) => p.picks.pickHit(...a),
    // previews.ts
    updatePlanGlide: (...a) => p.previews.updatePlanGlide(...a),
    // marks.ts
    get mayPing() { return p.marks.mayPing; },
    get mayPulse() { return p.marks.mayPulse; },
    // sites.ts
    clearSiteTimer: (...a) => p.sites.clearSiteTimer(...a),
    // agents.ts
    get airportStill() { return p.agents.airportStill; },
    get plainAirport() { return p.agents.plainAirport; },
    updateAirport: (...a) => p.agents.updateAirport(...a),
    // detail.ts
    applyDetail: (...a) => p.detail.applyDetail(...a),
    applyLevel: (...a) => p.detail.applyLevel(...a),
    get lodPixels() { return p.detail.lodPixels; },
    noteCost: (...a) => p.detail.noteCost(...a),
    pixelRatio: (...a) => p.detail.pixelRatio(...a),
    // bench.ts
    recordBenchmark: (...a) => p.bench.recordBenchmark(...a),
    stepBenchmark: (...a) => p.bench.stepBenchmark(...a),
    // report.ts
    stats: (...a) => p.report.stats(...a),
  };
}
