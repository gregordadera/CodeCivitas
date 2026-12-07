/**
 * What lies over the ground of the 2D map, in pixels of the screen: the agent's trail, building sites, previews of
 * plans and drags, frames of a lens and of the selection, the arcs, aircraft, names and the mark of pointing.
 */

import { NodeKind } from "@codecivitas/core";
import { AIRPORT, type AircraftPose } from "../../airport.js";
import { CageStyle, OPEN_FROM_PX, PropKind, SITE_COLORS } from "../../construction.js";
import { MarkStyle } from "../../lots.js";
import { pointerPing } from "../../pointer-mark.js";
import { BoxLook, DRAG_COLORS, GhostLook, type PreviewMark } from "../../preview.js";
import { THEME } from "../../theme-data.js";
import { AGENT_COLOR } from "../../town-colors.js";
import { NodeState, type ConstructionStats } from "../../types.js";
import type { FlatCamera } from "../flat-camera.js";
import { selectionHalo, selectionInk } from "../flat-paint.js";
import { paintPointer } from "../flat-pointer.js";
import { glowSprite, paintTrail } from "../flat-trail.js";
import type { FlatHost } from "./host.js";
import type { MapState } from "./state.js";

/** What this part reads and calls of the renderer and its other parts (`host.ts`). */
export type FlatOverlayHost = Pick<
  FlatHost,
  | "mayPing"
  | "mayPulse"
  | "paintArcs"
  | "paintLabels"
  | "patternsFor"
  | "pointerTarget"
>;

/** What lies over the ground. */
export class FlatOverlay {
  /** The light of a footprint, made once (`glowSprite`). */
  private trailGlow: CanvasImageSource | null = null;

  constructor(
    private readonly map: MapState,
    private readonly host: FlatOverlayHost,
  ) {}

  private colorOfNode(node: number): string {
    const index = this.map.index;
    if (!index) return "#888888";
    const palette = this.map.palette ?? index.city.palette;
    return palette[this.map.colors ? this.map.colors[node]! : index.city.color[node]!] ?? "#888888";
  }

  /**
   * What lies over the ground, in pixels of the screen: sites, previews, frames, arcs, aircraft, words. `moving`:
   * the camera moved a moment ago, so the frame has to be short.
   */
  paintOver(ctx: CanvasRenderingContext2D, camera: FlatCamera, ratio: number, capture: boolean, moving: boolean): void {
    const pose = camera.pose;
    ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
    const toScreen = (x: number, z: number) => camera.toScreen(x, z, pose);
    this.paintAgentTrail(ctx, toScreen, pose.scale, capture);
    this.paintSites(ctx, toScreen, pose.scale);
    this.paintPreview(ctx, toScreen, pose.scale);
    this.paintMarks(ctx, toScreen, pose.scale);
    this.host.paintArcs(ctx, camera, ratio, capture, moving);
    this.paintAircraft(ctx, toScreen, pose.scale);
    this.host.paintLabels(ctx, camera, capture);
    // The mark of pointing is a matter of the moment on screen: the postcard leaves it out.
    if (!capture) {
      const target = this.host.pointerTarget();
      this.map.pointerDrawn = target;
      if (target) paintPointer(ctx, target, toScreen, pose.scale, this.host.mayPing ? pointerPing(performance.now()) : null);
    }
  }

  private paintAircraft(ctx: CanvasRenderingContext2D, toScreen: (x: number, z: number) => [number, number], scale: number): void {
    const traffic = this.map.traffic;
    if (!traffic) return;
    const A = AIRPORT.aircraft;
    const accent = this.map.light.night || this.map.light.dusk ? AGENT_COLOR.night : AGENT_COLOR.day;
    // The small aircraft of tool calls after those of the agents: half their size, with a ring while a call runs.
    const all: [AircraftPose, number, boolean][] = traffic.aircraft.map((a) => [a, 1, false]);
    for (const a of traffic.shuttles) all.push([a, AIRPORT.shuttle.scale, a.running > 0]);
    for (const [a, size, lit] of all) {
      if (a.phase === "away" || a.fade < 0.5) continue;
      const [x, y] = toScreen(a.x, a.z);
      const len = Math.max(size < 1 ? 4 : 6, A.length * size * scale);
      const span = Math.max(size < 1 ? 3.5 : 5, A.span * size * scale);
      ctx.save();
      ctx.translate(x, y);
      if (lit) {
        ctx.strokeStyle = accent;
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        ctx.arc(0, 0, len * 0.72 + 2, 0, 2 * Math.PI);
        ctx.stroke();
      }
      // Heading 0 faces +z, which is down on the map.
      ctx.rotate(-a.heading);
      ctx.fillStyle = this.map.light.dusk ? "#c8ccd4" : "#f3f3ef";
      ctx.strokeStyle = accent;
      ctx.lineWidth = 1;
      ctx.beginPath();
      // Fuselage along +y, wings across, tail at the back.
      ctx.moveTo(0, len / 2);
      ctx.lineTo(len * 0.06, len * 0.1);
      ctx.lineTo(span / 2, -len * 0.02);
      ctx.lineTo(span / 2, -len * 0.1);
      ctx.lineTo(len * 0.06, -len * 0.06);
      ctx.lineTo(len * 0.05, -len * 0.38);
      ctx.lineTo(span * 0.18, -len * 0.48);
      ctx.lineTo(-span * 0.18, -len * 0.48);
      ctx.lineTo(-len * 0.05, -len * 0.38);
      ctx.lineTo(-len * 0.06, -len * 0.06);
      ctx.lineTo(-span / 2, -len * 0.1);
      ctx.lineTo(-span / 2, -len * 0.02);
      ctx.lineTo(-len * 0.06, len * 0.1);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
      ctx.restore();
    }
  }

  /** The agent's trail over the map; a postcard shows it standing still. */
  private paintAgentTrail(ctx: CanvasRenderingContext2D, toScreen: (x: number, z: number) => [number, number], scale: number, capture: boolean): void {
    const index = this.map.index;
    if (!index || !this.map.trail || !this.map.canvas) return;
    this.trailGlow ??= glowSprite(this.map.canvas.ownerDocument);
    const drawn = paintTrail(ctx, this.map.trail, index.city.lot, this.map.drawnStates, toScreen, scale, this.trailGlow, !capture && this.host.mayPulse ? performance.now() : null);
    if (!capture) this.map.trailDrawn = drawn;
  }

  private paintSites(ctx: CanvasRenderingContext2D, toScreen: (x: number, z: number) => [number, number], scale: number): void {
    const pic = this.map.sitePic;
    const index = this.map.index;
    if (!pic || !index) return;
    const states = this.map.drawnStates;
    const open = this.openSlots(scale);
    const dusk = this.map.light.dusk;
    for (const c of pic.cages) {
      if (c.slot > 0 && !open.has(c.slot)) continue;
      if (states && c.node > 0 && c.node < states.length && states[c.node]! & NodeState.Hidden) continue;
      const [x0, y0] = toScreen(c.x, c.z);
      const [x1, y1] = toScreen(c.x + c.w, c.z + c.d);
      const w = Math.max(3, x1 - x0);
      const h = Math.max(3, y1 - y0);
      const dimmed = states && c.node > 0 && c.node < states.length && states[c.node]! & NodeState.Dimmed;
      ctx.globalAlpha = dimmed ? 0.45 : 1;
      if (c.style === CageStyle.Fence) {
        // A barrier: red and white.
        ctx.lineWidth = 2;
        ctx.strokeStyle = SITE_COLORS.barrierWhite;
        ctx.setLineDash([]);
        ctx.strokeRect(x0, y0, w, h);
        ctx.strokeStyle = SITE_COLORS.barrierRed;
        ctx.setLineDash([4, 4]);
        ctx.strokeRect(x0, y0, w, h);
      } else {
        // A scaffold: a frame of tubes around the body, with its bays.
        ctx.lineWidth = 1.6;
        ctx.strokeStyle = dusk ? SITE_COLORS.tubeDusk : THEME.scaffold;
        ctx.setLineDash([Math.max(2, 2.4 * scale * 0.6), 2]);
        ctx.strokeRect(x0 - 1.5, y0 - 1.5, w + 3, h + 3);
      }
    }
    ctx.setLineDash([]);
    for (const p of pic.props) {
      if (p.slot > 0 && !open.has(p.slot)) continue;
      const [x, y] = toScreen(p.x, p.z);
      if (p.kind === PropKind.Crane) {
        // The jib of a tower crane, seen from above, with its mast at the foot.
        const len = Math.max(10, p.b * scale);
        const cos = Math.cos(p.heading);
        const sin = Math.sin(p.heading);
        ctx.strokeStyle = dusk ? SITE_COLORS.tubeDusk : SITE_COLORS.machine;
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.moveTo(x - cos * len * 0.25, y - sin * len * 0.25);
        ctx.lineTo(x + cos * len, y + sin * len);
        ctx.stroke();
        ctx.fillStyle = dusk ? SITE_COLORS.tubeDusk : SITE_COLORS.machine;
        ctx.fillRect(x - 2.5, y - 2.5, 5, 5);
      } else if (p.kind === PropKind.Excavator) {
        const s = Math.max(5, 3 * p.a * scale);
        ctx.fillStyle = dusk ? SITE_COLORS.tubeDusk : SITE_COLORS.machine;
        ctx.fillRect(x - s / 2, y - s / 2, s, s);
      } else if (p.kind === PropKind.Pit) {
        const w = Math.max(4, p.a * scale);
        const h = Math.max(4, p.b * scale);
        ctx.save();
        ctx.translate(x, y);
        ctx.rotate(p.heading);
        ctx.fillStyle = dusk ? "#2b2620" : SITE_COLORS.earth;
        ctx.fillRect(-w / 2, -h / 2, w, h);
        ctx.restore();
      }
    }
    ctx.globalAlpha = 1;
  }

  /** Summarised districts whose sites show: those large on screen, as in the city. */
  private openSlots(scale: number): Set<number> {
    const out = new Set<number>();
    for (const s of this.map.sitePic?.summaries ?? []) if (Math.sqrt(s.w * s.d) * scale >= OPEN_FROM_PX) out.add(s.slot);
    return out;
  }

  private paintPreview(ctx: CanvasRenderingContext2D, toScreen: (x: number, z: number) => [number, number], scale: number): void {
    const pic = this.map.shown;
    const index = this.map.index;
    if (!pic || !index) return;
    const { lot } = index.city;
    const night = this.map.light.night || this.map.light.dusk;
    const rectOf = (x: number, z: number, w: number, d: number): [number, number, number, number] => {
      const [x0, y0] = toScreen(x, z);
      return [x0, y0, Math.max(2, w * scale), Math.max(2, d * scale)];
    };
    const patterns = this.host.patternsFor(ctx, this.map.ratio);
    for (const g of pic.ghosts) {
      const o = g.node * 4;
      const [x, y, w, h] = rectOf(g.x, g.z, g.w ?? lot[o + 2]!, g.d ?? lot[o + 3]!);
      if (g.look === GhostLook.Leaves) {
        // It stands here and would go: pale, with the dashed outline of its lot.
        ctx.fillStyle = night ? "rgba(20,26,34,0.6)" : "rgba(255,255,255,0.62)";
        ctx.fillRect(x, y, w, h);
        ctx.setLineDash([4, 3]);
        ctx.strokeStyle = night ? "#9aa4b2" : "#5b6673";
        ctx.lineWidth = 1.2;
        ctx.strokeRect(x, y, w, h);
        ctx.setLineDash([]);
        continue;
      }
      const blocked = g.look === GhostLook.Blocked;
      const estimate = g.look === GhostLook.Estimate;
      ctx.globalAlpha = estimate ? 0.45 : 0.62;
      ctx.fillStyle = blocked ? DRAG_COLORS.warn : this.colorOfNode(g.node);
      ctx.fillRect(x, y, w, h);
      ctx.globalAlpha = 1;
      if ((blocked || estimate) && patterns.hatch) {
        patterns.hatch.setTransform(new DOMMatrix([1 / this.map.ratio, 0, 0, 1 / this.map.ratio, 0, 0]));
        ctx.fillStyle = patterns.hatch;
        ctx.fillRect(x, y, w, h);
      }
      ctx.strokeStyle = blocked ? DRAG_COLORS.warn : DRAG_COLORS.accent;
      ctx.lineWidth = 2;
      if (estimate) ctx.setLineDash([4, 3]);
      ctx.strokeRect(x, y, w, h);
      ctx.setLineDash([]);
    }
    for (const b of pic.boxes) {
      const [x, y, w, h] = rectOf(b.x, b.z, b.w, b.d);
      ctx.strokeStyle = b.look === BoxLook.Leaves ? (night ? "#9aa4b2" : "#5b6673") : DRAG_COLORS.accent;
      ctx.globalAlpha = b.look === BoxLook.Estimate ? 0.7 : 1;
      ctx.lineWidth = 1.6;
      ctx.setLineDash(b.look === BoxLook.Estimate ? [2, 3] : [5, 3]);
      if (b.look === BoxLook.Floor) {
        ctx.fillStyle = "rgba(255,138,31,0.16)";
        ctx.fillRect(x, y, w, h);
      }
      ctx.strokeRect(x, y, w, h);
    }
    ctx.globalAlpha = 1;
    ctx.setLineDash([]);
    this.paintMarkList(ctx, pic.marks, rectOf);
    for (const arrow of pic.arrows ?? []) {
      const [x0, y0] = toScreen(arrow.x0, arrow.z0);
      const [x1, y1] = toScreen(arrow.x1, arrow.z1);
      ctx.strokeStyle = DRAG_COLORS.accent;
      ctx.fillStyle = DRAG_COLORS.accent;
      ctx.lineWidth = 1.6;
      ctx.setLineDash([5, 3]);
      ctx.beginPath();
      ctx.moveTo(x0, y0);
      ctx.lineTo(x1, y1);
      ctx.stroke();
      ctx.setLineDash([]);
      const angle = Math.atan2(y1 - y0, x1 - x0);
      ctx.beginPath();
      ctx.moveTo(x1, y1);
      ctx.lineTo(x1 - 8 * Math.cos(angle - 0.4), y1 - 8 * Math.sin(angle - 0.4));
      ctx.lineTo(x1 - 8 * Math.cos(angle + 0.4), y1 - 8 * Math.sin(angle + 0.4));
      ctx.closePath();
      ctx.fill();
    }
  }

  private paintMarks(ctx: CanvasRenderingContext2D, toScreen: (x: number, z: number) => [number, number], scale: number): void {
    const index = this.map.index;
    if (!index) return;
    const rectOf = (x: number, z: number, w: number, d: number): [number, number, number, number] => {
      const [x0, y0] = toScreen(x, z);
      return [x0, y0, Math.max(2, w * scale), Math.max(2, d * scale)];
    };
    // Frames of a lens on lots (lens Changes), under the selection.
    this.paintMarkList(ctx, this.map.lensMarks, rectOf);
    // The selection and what the pointer is on: a frame with a halo, so it reads on every ground.
    const { lot, kind } = index.city;
    const states = this.map.drawnStates;
    const ink = selectionInk(this.map.light);
    const halo = selectionHalo(this.map.light);
    for (const i of this.map.marked) {
      const s = states ? states[i]! : 0;
      const o = i * 4;
      const [x, y, w, h] = rectOf(lot[o]!, lot[o + 1]!, lot[o + 2]!, lot[o + 3]!);
      const selected = (s & NodeState.Selected) !== 0;
      const building = kind[i] === NodeKind.Building;
      const width = selected ? (building ? 2 : 2.5) : 1.4;
      ctx.lineWidth = width + 2.5;
      ctx.strokeStyle = halo;
      ctx.strokeRect(x - width / 2, y - width / 2, w + width, h + width);
      ctx.lineWidth = width;
      ctx.strokeStyle = selected ? ink : this.map.light.dusk || this.map.light.night ? "rgba(255,255,255,0.85)" : "rgba(28,38,48,0.8)";
      ctx.strokeRect(x - width / 2, y - width / 2, w + width, h + width);
    }
    // The building whose code is open carries the mark of the floor being read.
    if (this.map.cut && this.map.cut.node > 0 && this.map.cut.node < index.city.nodeCount) {
      const o = this.map.cut.node * 4;
      const [x, y, w, h] = rectOf(lot[o]!, lot[o + 1]!, lot[o + 2]!, lot[o + 3]!);
      ctx.lineWidth = 1.2;
      ctx.setLineDash([3, 2]);
      ctx.strokeStyle = THEME.floorMark;
      ctx.strokeRect(x - 4, y - 4, w + 8, h + 8);
      ctx.setLineDash([]);
    }
  }

  private paintMarkList(ctx: CanvasRenderingContext2D, marks: readonly PreviewMark[], rectOf: (x: number, z: number, w: number, d: number) => [number, number, number, number]): void {
    for (const m of marks) {
      const [x, y, w, h] = rectOf(m.x, m.z, m.w, m.d);
      const color = m.color ?? (m.style === MarkStyle.Blocked ? DRAG_COLORS.warn : DRAG_COLORS.accent);
      ctx.strokeStyle = color;
      ctx.setLineDash([]);
      switch (m.style) {
        case MarkStyle.Free:
        case MarkStyle.Partner:
          ctx.lineWidth = 1;
          ctx.globalAlpha = 0.85;
          ctx.strokeRect(x, y, w, h);
          ctx.globalAlpha = 1;
          break;
        case MarkStyle.Home: {
          // Corners only.
          const c = Math.max(3, Math.min(w, h) * 0.3);
          ctx.lineWidth = 2;
          ctx.beginPath();
          for (const [cx, cy, sx, sy] of [[x, y, 1, 1], [x + w, y, -1, 1], [x, y + h, 1, -1], [x + w, y + h, -1, -1]] as const) {
            ctx.moveTo(cx + sx * c, cy);
            ctx.lineTo(cx, cy);
            ctx.lineTo(cx, cy + sy * c);
          }
          ctx.stroke();
          break;
        }
        case MarkStyle.Target:
          ctx.lineWidth = 2.5;
          ctx.strokeRect(x, y, w, h);
          break;
        case MarkStyle.Blocked:
          ctx.lineWidth = 2;
          ctx.strokeRect(x, y, w, h);
          ctx.beginPath();
          ctx.moveTo(x, y);
          ctx.lineTo(x + w, y + h);
          ctx.moveTo(x + w, y);
          ctx.lineTo(x, y + h);
          ctx.stroke();
          break;
        case MarkStyle.Dashed:
          ctx.lineWidth = 2;
          ctx.setLineDash([5, 3]);
          ctx.strokeRect(x, y, w, h);
          break;
        case MarkStyle.Area:
          ctx.lineWidth = 1.2;
          ctx.setLineDash([4, 4]);
          ctx.strokeRect(x, y, w, h);
          break;
        case MarkStyle.Brownfield:
          ctx.lineWidth = 1.8;
          ctx.strokeRect(x - 2, y - 2, w + 4, h + 4);
          ctx.lineWidth = 1;
          ctx.setLineDash([3, 2]);
          ctx.strokeRect(x + 1, y + 1, Math.max(1, w - 2), Math.max(1, h - 2));
          break;
        default:
          break;
      }
    }
    ctx.setLineDash([]);
  }

  siteStats(): ConstructionStats {
    const pic = this.map.sitePic;
    const props = (kind: number) => pic?.props.filter((p) => p.kind === kind).length ?? 0;
    return {
      sites: pic?.sites ?? 0,
      scaffolds: pic?.cages.filter((c) => c.style === CageStyle.Scaffold).length ?? 0,
      barriers: pic?.cages.filter((c) => c.style === CageStyle.Fence).length ?? 0,
      cranes: props(PropKind.Crane),
      excavators: props(PropKind.Excavator),
      signs: props(PropKind.Sign),
      pits: props(PropKind.Pit),
      // No workers walk on the map: nothing moves by itself there.
      workers: 0,
      summarised: pic?.summaries.length ?? 0,
      open: pic ? this.openSlots(this.map.camera.pose.scale).size : 0,
      working: false,
      moving: false,
      omitted: pic?.omitted ?? 0,
    };
  }
}
