/**
 * The graphics level of the 3D city: what was chosen, the level in force, what it means for the layers and the pixel
 * ratio, and the automatic that changes it by what a frame costs.
 */

import { DETAIL, DetailGovernor, isDetailLevel, pixelRatioFor, type DetailLevel, type DetailSetting } from "../../detail.js";
import { streetDetailAt } from "../../street-detail.js";
import { FrameMeter, type MeterMode } from "../frame-meter.js";
import type { RendererHost } from "./host.js";
import type { RendererState } from "./state.js";

/** What this part reads and calls of the renderer and its other parts (`host.ts`). */
export type ThreeDetailHost = Pick<
  RendererHost,
  | "airportStill"
  | "applyAgentTags"
  | "invalidate"
  | "plainAirport"
  | "resize"
>;

/** The graphics level. */
export class ThreeDetail {
  constructor(
    private readonly st: RendererState,
    private readonly host: ThreeDetailHost,
  ) {}

  setDetail(setting: DetailSetting, autoLevel?: DetailLevel): void {
    if (setting !== "auto" && !isDetailLevel(setting)) return;
    const level = setting === "auto" ? (isDetailLevel(autoLevel) ? autoLevel : this.st.level) : setting;
    if (setting === this.st.detailSetting && level === this.st.level) return;
    this.st.detailSetting = setting;
    this.st.governor = setting === "auto" ? new DetailGovernor(level) : null;
    this.st.costs.length = 0;
    if (!this.st.governor) this.st.meter?.clear();
    if (!this.applyLevel(level)) this.notifyDetail();
  }

  onDetailChange(handler: () => void): () => void {
    this.st.detailHandlers.add(handler);
    return () => this.st.detailHandlers.delete(handler);
  }

  /** Puts a level in force. Returns false if it was in force already. */
  applyLevel(level: DetailLevel): boolean {
    if (level === this.st.level) return false;
    this.st.level = level;
    const { gl } = this.st;
    if (gl && this.st.state === "ok") {
      if (gl.getPixelRatio() !== this.pixelRatio()) this.host.resize();
      this.applyDetail();
      this.st.viewDirty = true;
      this.st.labelsStale = true;
      this.host.invalidate();
    }
    this.notifyDetail();
    return true;
  }

  /** Hands the settings of the level to the layers. Thresholds and one uniform: nothing is built anew but the arcs. */
  applyDetail(): void {
    const detail = DETAIL[this.st.level];
    this.st.buildings?.setDetail(detail);
    this.st.life?.setDetail(detail.lifeScale, this.st.level > 1);
    this.st.furniture?.setDetail(this.st.level, detail.lifeScale);
    this.st.shared["uGroundDetail"]!.value = streetDetailAt(this.st.level).ground ? 1 : 0;
    this.st.street?.setDetail(this.st.level, detail.lifeScale);
    this.st.landLayer?.setDetail(this.st.level === 1);
    this.st.special?.setDetail(this.st.level === 1);
    this.st.siteLayer?.setDetail(this.st.level, detail.lifeScale);
    this.st.labels?.setSignLimit(detail.signs);
    this.st.labels?.setEffects(this.st.level > 1);
    this.st.arcLayer?.setSegments(detail.arcSegments);
    this.st.airport?.setDetail(this.host.plainAirport);
    this.host.applyAgentTags();
    // No motion at the lowest level: an aircraft on its way stands at its gate, one that leaves is gone.
    this.st.traffic?.setStill(this.host.airportStill, performance.now());
  }

  private notifyDetail(): void {
    for (const handler of this.st.detailHandlers) handler();
  }

  /** Pixels drawn per CSS pixel at the level in force. */
  pixelRatio(): number {
    return pixelRatioFor(this.st.level, window.devicePixelRatio || 1, this.st.maxPixelRatio);
  }

  /**
   * The cost of a frame as the frame meter gave it: to the benchmark while one runs (it reports it next to the
   * frame rates), else to the automatic, which may ask for a lower level at once.
   */
  noteCost(cost: number, now: number): void {
    const { bench, governor } = this.st;
    if (bench) {
      bench.costs[now - bench.start < bench.duration / 2 ? 0 : 1].push(cost);
      return;
    }
    if (!governor) return;
    const next = governor.sample(cost, now, this.st.pace);
    if (next !== null) this.applyLevel(next);
  }

  useMeter(mode?: MeterMode): void {
    this.st.meterForce = mode;
    this.st.meter?.clear();
    this.st.meter = this.st.gl ? new FrameMeter(this.st.gl.getContext() as WebGL2RenderingContext, mode) : null;
  }

  get lodPixels(): number {
    return this.st.lodPixelsOption ?? DETAIL[this.st.level].lodPixels;
  }
}
