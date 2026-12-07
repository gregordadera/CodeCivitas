/**
 * The mini map (DOM): a small canvas with the whole land, the field of view, the selection and the marks. What is
 * drawn where is decided in `minimap.ts`; this class only paints and passes the pointer on.
 *
 * Cost: the picture of the land (one rectangle per city and district) is painted into a canvas of its own and only
 * again when the city, the lens or the size changed. A camera movement copies that picture and draws the field of
 * view and a few points on top. Nothing is drawn while the view rests.
 */

import type { CityPackage } from "@codecivitas/core";
import { SITE_COLORS, sitePicture, type ConstructionSites } from "../render/construction.js";
import type { GroundView } from "../render/ground-view.js";
import { drawSpecialPlaces } from "../render/special-marks.js";
import { trailAlpha, trailColor } from "../render/trail.js";
import {
  drawGreens,
  drawLandscape,
  drawPlates,
  drawWater,
  landBounds,
  minimapBackground,
  minimapFootprints,
  minimapFrame,
  MinimapGesture,
  minimapLots,
  minimapPoints,
  minimapSites,
  toMap,
  MINIMAP_SITE_HALF,
  MINIMAP_SUMMARY_HALF,
  type MinimapFrame,
  type MinimapLot,
  type MinimapMove,
  type MinimapPaint,
  type MinimapPrint,
  type MinimapSite,
} from "./minimap.js";
import { activeScenery } from "../render/scenery.js";

export interface MinimapHost {
  /** The city to show; null or building land shows nothing. */
  city(): CityPackage | null;
  /** What the lens paints; `version` changes whenever it does. */
  paint(): MinimapPaint & { version: number };
  /** Node indices of the selection and of the marks. */
  selection(): number[];
  marks(): number[];
  /** Lots a lens points at (lens Changes: the brownfields this analysis left). Optional: none. */
  lots?(): MinimapLot[];
  /** Footprints of agents as the city draws them; none while switched off. */
  footprints?(): readonly MinimapPrint[];
  /**
   * Buildings under construction as the city draws them, and a number that changes whenever they do. Optional:
   * none.
   */
  construction?(): { version: number; sites: ConstructionSites | null };
  groundView(): GroundView | null;
  /** Moves the view so that the ground point is in its centre. */
  lookAt(x: number, z: number, transition: "fly" | "cut"): void;
}

/** Outline of the field of view: the accent by day and at night; light at dusk, where orange already means a role. */
const VIEW_STROKE = "#d9822b";
const VIEW_STROKE_DUSK = "#eef2f6";
const SELECT = "#ff7a00";
const MARK = "#ffc93c";
const MAX_PIXEL_RATIO = 2;
/** The steel of a site mark on its light tile (day): the tube of the city (`SITE_COLORS.tube`), a shade darker. */
const SITE_STEEL_LIGHT = "#6b7581";

export class MinimapPanel {
  /** Rectangles painted for the land the last time, and how often the land and the overlay were painted. */
  plates = 0;
  landPaints = 0;
  overlayPaints = 0;

  private size: { width: number; height: number } | null = null;
  private frame: MinimapFrame | null = null;
  private readonly land: HTMLCanvasElement;
  private landKey: unknown[] = [];
  private overlayKey = "";
  private sitesKey: unknown[] = [];
  private siteMarks: MinimapSite[] = [];
  private gesture: MinimapGesture | null = null;

  constructor(
    private readonly doc: Document,
    private readonly canvas: HTMLCanvasElement,
    private readonly host: MinimapHost,
  ) {
    this.land = doc.createElement("canvas");
    canvas.addEventListener("pointerdown", this.onDown);
    canvas.addEventListener("pointermove", this.onMove);
    canvas.addEventListener("pointerup", this.onUp);
    canvas.addEventListener("pointercancel", this.onUp);
  }

  get shown(): boolean {
    return !this.canvas.hidden;
  }

  /** Largest size in CSS pixels, or null to hide the panel (`minimapSize`). */
  setSize(size: { width: number; height: number } | null): void {
    if (size?.width === this.size?.width && size?.height === this.size?.height) return;
    this.size = size;
    this.refresh();
  }

  /** The city, the lens, the selection or the marks may have changed. */
  refresh(): void {
    const city = this.host.city();
    const size = this.size;
    if (!size || !city || city.stage !== "full") {
      this.canvas.hidden = true;
      this.frame = null;
      this.gesture = null;
      this.overlayKey = "";
      return;
    }
    const frame = (this.frame = minimapFrame(landBounds(city), size.width, size.height));
    const ratio = Math.min(MAX_PIXEL_RATIO, this.doc.defaultView?.devicePixelRatio || 1);
    const paint = this.host.paint();
    const key = [city, paint.version, paint.dusk, paint.night === true, paint.scenery ?? activeScenery(), frame.width, frame.height, ratio];
    if (key.some((v, i) => v !== this.landKey[i])) {
      this.landKey = key;
      this.paintLand(city, paint, frame, ratio);
      this.overlayKey = "";
    }
    this.canvas.hidden = false;
    this.paintOverlay(city, frame, ratio);
  }

  /** The camera moved: only the field of view follows. */
  cameraChanged(): void {
    const city = this.host.city();
    if (!this.frame || this.canvas.hidden || !city) return;
    this.paintOverlay(city, this.frame, Math.min(MAX_PIXEL_RATIO, this.doc.defaultView?.devicePixelRatio || 1));
  }

  private paintLand(city: CityPackage, paint: MinimapPaint, frame: MinimapFrame, ratio: number): void {
    const { land, canvas } = this;
    for (const c of [land, canvas]) {
      c.width = Math.round(frame.width * ratio);
      c.height = Math.round(frame.height * ratio);
    }
    canvas.style.width = `${frame.width}px`;
    canvas.style.height = `${frame.height}px`;
    const ctx = land.getContext("2d");
    if (!ctx) return;
    ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
    ctx.fillStyle = minimapBackground(paint.dusk, paint.night, paint.scenery ?? activeScenery());
    ctx.fillRect(0, 0, frame.width, frame.height);
    const fill = (x: number, y: number, w: number, h: number, color: string) => {
      ctx.fillStyle = color;
      ctx.fillRect(x, y, w, h);
    };
    // Bottom to top, as in the city: forest and water of the landscape (or, without one, water along the borders
    // of the regions), cities and districts, their green.
    if (drawLandscape(city, paint, frame, fill) === 0) drawWater(city, paint, frame, fill);
    this.plates = drawPlates(city, paint, frame, fill, (lines, color) => {
      // Hatching of a district whose highlighted buildings are all hatched: a few diagonals, as in the legend.
      ctx.strokeStyle = color;
      ctx.lineWidth = 1.25;
      ctx.beginPath();
      for (const [x0, y0, x1, y1] of lines) {
        ctx.moveTo(x0, y0);
        ctx.lineTo(x1, y1);
      }
      ctx.stroke();
    });
    drawGreens(city, paint, frame, fill);
    drawSpecialPlaces(city, paint, { scale: frame.scale, toMap: (x, z) => toMap(frame, x, z) }, fill);
    this.landPaints++;
  }

  private paintOverlay(city: CityPackage, frame: MinimapFrame, ratio: number): void {
    const view = this.host.groundView();
    const outline: number[] = [];
    if (view) {
      for (let i = 0; i + 1 < view.outline.length; i += 2) {
        const [x, y] = toMap(frame, view.outline[i]!, view.outline[i + 1]!);
        // Tenths of a pixel are enough, and far corners of a flat view must not overflow the canvas path.
        outline.push(Math.round(Math.max(-4000, Math.min(4000, x)) * 10) / 10, Math.round(Math.max(-4000, Math.min(4000, y)) * 10) / 10);
      }
    }
    const points = minimapPoints(city, frame, this.host.selection(), this.host.marks());
    const lots = minimapLots(frame, this.host.lots?.() ?? []);
    const prints = minimapFootprints(city, frame, this.host.footprints?.() ?? []);
    const sites = this.sites(city, frame);
    const { dusk, night } = this.host.paint();
    // On dark ground the field of view is a faint veil instead of a white sheet.
    const dark = dusk || night === true;
    const key = `${dusk}${dark}|${outline.join(",")}|${points.map((p) => `${p.kind[0]}${Math.round(p.x)},${Math.round(p.y)}`).join(";")}|${lots.map((l) => `${Math.round(l.x)},${Math.round(l.y)},${l.color}`).join(";")}|${prints.map((p) => `${Math.round(p.x)},${Math.round(p.y)},${p.color},${p.age},${p.stale}`).join(";")}|${sites.map((s) => `${s.kind[0]}${Math.round(s.x)},${Math.round(s.y)}`).join(";")}`;
    if (key === this.overlayKey) return;
    this.overlayKey = key;
    const ctx = this.canvas.getContext("2d");
    if (!ctx) return;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.drawImage(this.land, 0, 0);
    ctx.setTransform(ratio, 0, 0, ratio, 0, 0);

    if (outline.length >= 6) {
      ctx.beginPath();
      ctx.moveTo(outline[0]!, outline[1]!);
      for (let i = 2; i < outline.length; i += 2) ctx.lineTo(outline[i]!, outline[i + 1]!);
      ctx.closePath();
      ctx.fillStyle = dark ? "rgb(255 255 255 / 0.13)" : "rgb(255 255 255 / 0.34)";
      ctx.fill();
      ctx.lineWidth = 1.5;
      ctx.lineJoin = "round";
      ctx.strokeStyle = dusk ? VIEW_STROKE_DUSK : VIEW_STROKE;
      ctx.stroke();
    }

    // Lots a lens points at: hollow squares under the field of view's points, a dark rim so they read on any ground.
    // Neighbours share a square on a map this small: the first of the list is drawn last, so it is the one seen.
    for (let k = lots.length - 1; k >= 0; k--) {
      const l = lots[k]!;
      const s = l.side;
      ctx.lineWidth = 2.5;
      ctx.strokeStyle = dark ? "rgb(8 12 18 / 0.85)" : "rgb(27 37 48 / 0.7)";
      ctx.strokeRect(l.x - s / 2, l.y - s / 2, s, s);
      ctx.lineWidth = 1.25;
      ctx.strokeStyle = l.color;
      ctx.strokeRect(l.x - s / 2, l.y - s / 2, s, s);
    }

    // Buildings under construction: a small scaffold, quiet, under the footprints and the points.
    for (const s of sites) this.paintSite(ctx, s, dark, dusk);

    // Footprints of agents: small dots in the colour of the agent on a rim, under the selection and the marks.
    for (const p of prints) {
      ctx.beginPath();
      ctx.arc(p.x, p.y, p.radius, 0, Math.PI * 2);
      ctx.lineWidth = 2;
      ctx.strokeStyle = dark ? "rgb(8 12 18 / 0.85)" : "rgb(27 37 48 / 0.7)";
      ctx.stroke();
      ctx.globalAlpha = trailAlpha(p.age);
      ctx.fillStyle = trailColor(p.color, p.stale);
      ctx.fill();
      ctx.globalAlpha = 1;
    }

    for (const p of points) {
      if (p.kind === "selection") {
        if (Math.max(p.width, p.height) >= 7) {
          ctx.lineWidth = 1.5;
          ctx.strokeStyle = SELECT;
          ctx.strokeRect(p.x - p.width / 2, p.y - p.height / 2, p.width, p.height);
        }
        ctx.beginPath();
        ctx.arc(p.x, p.y, 3.5, 0, Math.PI * 2);
        ctx.fillStyle = SELECT;
        ctx.fill();
        ctx.lineWidth = 1.25;
        ctx.strokeStyle = "#ffffff";
        ctx.stroke();
      } else {
        // A mark of Claude: a diamond, so it differs from the selection by shape as well as by colour.
        ctx.beginPath();
        ctx.moveTo(p.x, p.y - 5);
        ctx.lineTo(p.x + 5, p.y);
        ctx.lineTo(p.x, p.y + 5);
        ctx.lineTo(p.x - 5, p.y);
        ctx.closePath();
        ctx.fillStyle = MARK;
        ctx.fill();
        ctx.lineWidth = 1.25;
        ctx.strokeStyle = "#1b2530";
        ctx.stroke();
      }
    }
    this.overlayPaints++;
  }

  /** The marks of the building sites, computed again only when the sites, the land or the lens changed. */
  private sites(city: CityPackage, frame: MinimapFrame): MinimapSite[] {
    const construction = this.host.construction?.() ?? null;
    const paint = this.host.paint();
    const key = [city, construction?.version, construction?.sites, frame.width, frame.height, frame.scale, paint.version];
    if (key.some((v, i) => v !== this.sitesKey[i])) {
      this.sitesKey = key;
      const found = construction?.sites ?? null;
      // Where a site stands does not depend on the clock, only its animations do.
      this.siteMarks = found ? minimapSites(city, frame, sitePicture(city, found, Date.now()), found, paint.states) : [];
    }
    return this.siteMarks;
  }

  /**
   * One building site: a scaffold is a small lattice in the steel of the city (as the sample in the legend), a
   * demolition the same frame crossed in the red of its barrier, a pit of new files a square of earth, a summed-up
   * district a larger lattice. A dark rim under each, so it reads on light ground and on dark.
   */
  private paintSite(ctx: CanvasRenderingContext2D, s: MinimapSite, dark: boolean, dusk: boolean): void {
    const half = s.kind === "summary" ? MINIMAP_SUMMARY_HALF : MINIMAP_SITE_HALF;
    // On the half pixel, so the lines of one pixel stay sharp.
    const cx = Math.round(s.x) + 0.5;
    const cy = Math.round(s.y) + 0.5;
    const [x0, y0, side] = [cx - half, cy - half, 2 * half];
    // A tile under the mark, so it reads on any ground: dark on dark ground, light with a dark edge on light ground.
    ctx.fillStyle = dark ? "rgb(8 12 18 / 0.8)" : "rgb(27 37 48 / 0.6)";
    ctx.fillRect(x0 - 1, y0 - 1, side + 2, side + 2);
    if (!dark) {
      ctx.fillStyle = "rgb(248 249 250 / 0.92)";
      ctx.fillRect(x0, y0, side, side);
    }
    if (s.kind === "pit") {
      ctx.fillStyle = dusk ? "#6b5a48" : SITE_COLORS.earth;
      ctx.fillRect(x0, y0, side, side);
      return;
    }
    // The steel of the scaffold; on the light tile a shade darker, or it would fade.
    const steel = dark ? (dusk ? SITE_COLORS.tubeDusk : SITE_COLORS.tube) : SITE_STEEL_LIGHT;
    ctx.lineWidth = 1;
    ctx.strokeStyle = steel;
    ctx.strokeRect(x0, y0, side, side);
    ctx.beginPath();
    if (s.kind === "demolition") {
      // Crossed in the red of its barrier.
      ctx.moveTo(x0 + 1, y0 + 1);
      ctx.lineTo(x0 + side - 1, y0 + side - 1);
      ctx.moveTo(x0 + side - 1, y0 + 1);
      ctx.lineTo(x0 + 1, y0 + side - 1);
      ctx.strokeStyle = SITE_COLORS.barrierRed;
    } else {
      // Standards and a ledger of the lattice.
      ctx.moveTo(cx, y0);
      ctx.lineTo(cx, y0 + side);
      ctx.moveTo(x0, cy);
      ctx.lineTo(x0 + side, cy);
    }
    ctx.stroke();
  }

  // --- pointer: a click flies there, dragging the field of view moves the view ----------------------------------

  private position(e: PointerEvent): [number, number] {
    const rect = this.canvas.getBoundingClientRect();
    return [e.clientX - rect.left, e.clientY - rect.top];
  }

  private act(move: MinimapMove | null): void {
    if (move) this.host.lookAt(move.x, move.z, move.type === "fly" ? "fly" : "cut");
  }

  private readonly onDown = (e: PointerEvent): void => {
    const view = this.host.groundView();
    if (e.button !== 0 || !this.frame || !view) return;
    e.preventDefault();
    const [x, y] = this.position(e);
    this.gesture = new MinimapGesture(this.frame, view.outline, view.centre, x, y);
    this.canvas.setPointerCapture(e.pointerId);
    this.act(this.gesture.press());
  };

  private readonly onMove = (e: PointerEvent): void => {
    if (!this.gesture) return;
    this.act(this.gesture.drag(...this.position(e)));
    this.canvas.classList.toggle("dragging", this.gesture.isDragging);
  };

  private readonly onUp = (e: PointerEvent): void => {
    const gesture = this.gesture;
    if (!gesture) return;
    this.gesture = null;
    this.canvas.classList.remove("dragging");
    if (this.canvas.hasPointerCapture(e.pointerId)) this.canvas.releasePointerCapture(e.pointerId);
    if (e.type === "pointerup") this.act(gesture.release());
  };
}
