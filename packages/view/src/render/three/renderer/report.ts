/**
 * What the 3D city tells about itself: `stats()` and the state of the WebGL context.
 */

import { GhostLook } from "../../preview.js";
import type { ConstructionStats, RendererStats } from "../../types.js";
import { LabelKind } from "../../labels-layout.js";
import type { RendererHost } from "./host.js";
import type { RendererState } from "./state.js";

/** What this part reads and calls of the renderer and its other parts (`host.ts`). */
export type ThreeReportHost = Pick<
  RendererHost,
  | "mayPing"
  | "mayPulse"
>;

/** What the renderer tells about itself. */
export class ThreeReport {
  constructor(
    private readonly st: RendererState,
    private readonly host: ThreeReportHost,
  ) {}

  stats(): RendererStats {
    const now = performance.now();
    while (this.st.frameTimes.length > 0 && now - this.st.frameTimes[0]! > 1000) this.st.frameTimes.shift();
    const { near, far, culled } = this.st.lodCounts;
    const [trees, people, cars] = this.st.life?.shown ?? [0, 0, 0];
    return {
      fps: this.st.frameTimes.length,
      drawCalls: this.st.drawCalls,
      triangles: this.st.triangles,
      gpu: this.st.state === "ok" ? this.st.gpuName : this.st.state === "lost" ? "context lost" : this.st.state,
      detail: { setting: this.st.detailSetting, level: this.st.level, costMs: this.st.governor?.cost ?? null, measure: this.st.governor && this.st.meter ? this.st.meter.mode : null },
      ...(this.st.traffic
        ? { airport: { aircraft: this.st.traffic.aircraft.filter((a) => a.phase !== "away").length, moving: this.st.traffic.moving, small: this.st.traffic.shuttles.filter((a) => a.phase !== "away").length } }
        : {}),
      ...(this.st.special ? { special: { places: this.st.special.count, triangles: this.st.special.triangles } } : {}),
      ...(this.st.land ? { landscape: { surfaces: this.st.land.surfaces.count, ways: this.st.land.ways.length, triangles: this.st.land.mesh.index.length / 3, forestTrees: this.st.land.forest.count } } : {}),
      drag: {
        node: this.st.drag?.node ?? null,
        state: this.st.drag?.state ?? null,
        ghosts: this.st.picture?.ghosts.length ?? 0,
        outline: this.st.picture ? this.st.picture.outline !== null : false,
        marks: this.st.picture?.marks.length ?? 0,
        cameraHeld: this.st.cameraHeld,
      },
      plan: this.planStats(),
      lotMarks: this.st.lensMarks.length,
      ...(this.st.litLayer ? { litMarks: this.st.litLayer.count } : {}),
      ...(this.st.trailLayer ? { trail: { prints: this.st.trailLayer.prints, floors: this.st.trailLayer.floors, glows: this.st.trailLayer.glows, rays: this.st.trailLayer.rays, pulsing: this.host.mayPulse } } : {}),
      pointer: { node: this.st.pointerLayer?.target?.node ?? null, kind: this.st.pointerLayer?.target?.kind ?? null, pinging: this.host.mayPing },
      construction: this.siteStats(),
      lod: `near ${near} · far ${far} · culled ${culled} of ${near + far + culled} tiles · ${this.st.labels?.count ?? 0} labels (${this.st.labels?.placedByKind[LabelKind.Sign] ?? 0} signs) · ${trees} trees · ${people} people · ${cars} cars`,
    };
  }

  get contextState(): string {
    return this.st.state;
  }

  private planStats(): NonNullable<RendererStats["plan"]> {
    const p = this.st.planPic;
    const count = (look: number) => p?.ghosts.filter((g) => g.look === look).length ?? 0;
    return {
      shown: p !== null && this.st.picture === null,
      // The ghosts of buildings that make room are counted apart (`room`).
      arrivals: count(GhostLook.Arrives) + count(GhostLook.Estimate) + count(GhostLook.Blocked) - (p?.roomGhosts ?? 0),
      leaving: count(GhostLook.Leaves),
      estimates: count(GhostLook.Estimate) - (p?.roomGhosts ?? 0),
      conflicts: count(GhostLook.Blocked),
      gliding: this.st.planGlide !== null,
      boxes: p?.boxes.length ?? 0,
      marks: p?.marks.length ?? 0,
      labels: p?.labels.length ?? 0,
      omitted: p?.omitted ?? 0,
      room: p?.room ?? 0,
      arrows: p?.arrows?.length ?? 0,
    };
  }

  private siteStats(): ConstructionStats {
    const p = this.st.sitePic;
    const props = (kind: number) => p?.props.filter((x) => x.kind === kind).length ?? 0;
    return {
      sites: p?.sites ?? 0,
      scaffolds: p?.cages.filter((c) => c.style === 0).length ?? 0,
      barriers: p?.cages.filter((c) => c.style === 1).length ?? 0,
      cranes: props(0),
      excavators: props(1),
      signs: props(2),
      pits: props(3),
      workers: p?.workers.length ?? 0,
      summarised: p?.summaries.length ?? 0,
      open: this.st.siteLayer?.openSlots ?? 0,
      working: this.st.siteMotion.working,
      moving: this.st.siteMotion.moving,
      omitted: p?.omitted ?? 0,
    };
  }
}
