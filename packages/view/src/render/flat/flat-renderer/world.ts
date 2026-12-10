/**
 * Ground and buildings of the 2D map, in world metres: the land, the landscape or water, plates and their green, the
 * airport, the buildings tile by tile with their patterns and the least size of lit ones, landmarks and spires. Painted
 * at once or in slices of a few milliseconds (`paintWorldOn`, `flat-slice.ts`); the paths of ground and tiles are kept
 * until what they show changes.
 */

import { Surface } from "../../airport.js";
import { sinkClock } from "../../growth.js";
import { THEME } from "../../theme-data.js";
import { townColor, townRgb } from "../../town-colors.js";
import { NodeState } from "../../types.js";
import type { FlatCamera } from "../flat-camera.js";
import { buildingColor, heightShade, landColor, outsideColor, patternInk } from "../flat-paint.js";
import {
  groundPicture,
  groundScale,
  litRects,
  PaletteCache,
  spireMark,
  tilePicture,
  tilesInView,
} from "../flat-scene.js";
import { sliceChunk, WORLD_PATH_MS, WORLD_TILE_MS } from "../flat-slice.js";
import {
  css,
  WORLD_DONE,
  WORLD_GROUND,
  WORLD_LAND,
  WORLD_TILES,
  WORLD_TOP,
  type GroundCache,
  type TileCache,
  type WorldPass,
} from "./common.js";
import type { MapState } from "./state.js";

/** A building shows its pattern (hatching, dots) from this size on screen; smaller, its colour speaks alone. */
const PATTERN_MIN_PX = 5;

/** A landmark shows its gold mark from this size on screen. */
const LANDMARK_MIN_PX = 7;

/** Grounds kept beside the one in use (`groundScale`: one per doubling of the scale). */
const GROUNDS_KEPT = 5;

function rectPath(rects: readonly number[]): Path2D {
  const p = new Path2D();
  for (let k = 0; k + 3 < rects.length; k += 4) p.rect(rects[k]!, rects[k + 1]!, rects[k + 2]!, rects[k + 3]!);
  return p;
}

function dim(hex: string, k: number): string {
  const [r, g, b] = townRgb(hex);
  return css([r * k, g * k, b * k]);
}

/** Ground and buildings, and the paths kept of them. */
export class FlatWorld {
  private ground: GroundCache | null = null;
  /** The grounds of the scales shown before this one: a zoom there and back builds each of them once. */
  private groundKept: GroundCache[] = [];
  /** What a group of the ground cost when it was last painted in slices. */
  private worldPathMs = WORLD_PATH_MS;
  private readonly paletteCache = new PaletteCache();

  constructor(private readonly map: MapState) {}

  private groundFor(scale: number): GroundCache | null {
    const index = this.map.index;
    if (!index) return null;
    const bucket = groundScale(scale);
    const key = `${this.map.groundVersion}|${bucket}`;
    if (this.ground && this.ground.key === key) return this.ground;
    const kept = this.groundKept.findIndex((g) => g.key === key);
    let cache = kept >= 0 ? this.groundKept.splice(kept, 1)[0] : undefined;
    if (!cache) {
      const picture = groundPicture({ city: index.city, land: this.map.land, colors: this.map.colors, palette: this.map.palette ?? null, states: this.map.drawnStates, light: this.map.light, scale: bucket });
      cache = { key, picture, paths: picture.groups.map((g) => ({ color: g.color, path: rectPath(g.rects) })) };
    }
    if (this.ground) {
      this.groundKept.unshift(this.ground);
      this.groundKept.length = Math.min(this.groundKept.length, GROUNDS_KEPT);
    }
    this.ground = cache;
    return cache;
  }

  /** The ground looks different (states, colours, another city): every scale is built anew. */
  dropGround(): void {
    this.ground = null;
    this.groundKept.length = 0;
  }

  private tile(t: number): TileCache {
    let c = this.map.tiles[t];
    if (c) return c;
    const index = this.map.index!;
    const picture = tilePicture(index, t, { colors: this.map.colors, palette: this.map.palette ?? null, states: this.map.drawnStates, light: this.map.light }, this.paletteCache);
    c = {
      picture,
      paths: picture.groups.map((g) => ({ color: g.color, path: rectPath(g.rects) })),
      hatch: picture.hatched.length > 0 ? rectPath(picture.hatched) : null,
      dots: picture.dotted.length > 0 ? rectPath(picture.dotted) : null,
      lit: null,
    };
    this.map.tiles[t] = c;
    return c;
  }

  /** The lit buildings of a tile at their least size for this scale; built once per step of two of the scale. */
  private litOf(c: TileCache, scale: number): { color: string; path: Path2D }[] {
    if (c.picture.lit.length === 0) return [];
    const bucket = groundScale(scale);
    if (c.lit?.scale !== bucket || c.lit.minPx !== this.map.litMin) {
      const paths: { color: string; path: Path2D }[] = [];
      for (const g of c.picture.lit) {
        const rects = litRects(g.marks, bucket, this.map.litMin);
        if (rects.length > 0) paths.push({ color: g.color, path: rectPath(rects) });
      }
      c.lit = { scale: bucket, minPx: this.map.litMin, paths };
    }
    return c.lit.paths;
  }

  /** The land, the landscape or water, plates, airport and buildings: what lies on the ground, in world metres. */
  paintWorld(ctx: CanvasRenderingContext2D, camera: FlatCamera, ratio: number, capture: boolean): void {
    const visible = capture ? new Uint8Array(this.map.index?.tileCount ?? 0) : this.map.visibleTiles;
    this.paintWorldOn(this.worldPass(ctx, camera, ratio, capture, visible), Infinity);
  }

  worldPass(ctx: CanvasRenderingContext2D, camera: FlatCamera, ratio: number, capture: boolean, visible: Uint8Array): WorldPass {
    return { ctx, camera, ratio, capture, visible, stage: WORLD_LAND, ground: null, path: 0, tile: 0, painted: 0, tilesMs: 0, ms: 0 };
  }

  /**
   * Paints on at ground and buildings from where the pass stands: the land, the ground group by group, the buildings
   * tile by tile, then what stands on them. Without a limit (`Infinity`) all of it at once. With one, for about
   * `budgetMs`: the pixels are set after every part (`flat-slice.ts`), and the pass says where it stopped. Building
   * the ground of a scale not shown lately is one part that cannot be cut (7 to 13 ms in a city of 100,000 types).
   */
  paintWorldOn(p: WorldPass, budgetMs: number): void {
    const { ctx, camera, ratio, capture, visible } = p;
    const index = this.map.index;
    const light = this.map.light;
    const pose = camera.pose;
    const sliced = Number.isFinite(budgetMs);
    const t0 = performance.now();
    let now = t0;
    let first = true;
    const set = (): void => {
      if (!sliced) return;
      ctx.getImageData(0, 0, 1, 1);
      now = performance.now();
      first = false;
    };
    const a = ratio * pose.scale;
    const e = ratio * (camera.width / 2 - pose.x * pose.scale);
    const f = ratio * (camera.height / 2 - pose.z * pose.scale);
    if (p.stage === WORLD_LAND) {
      this.map.fills = 0;
      ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
      ctx.fillStyle = outsideColor(light);
      ctx.fillRect(0, 0, camera.width, camera.height);
      if (!index) {
        p.stage = WORLD_DONE;
        return;
      }
      ctx.setTransform(a, 0, 0, a, e, f);
      const lot = index.city.lot;
      ctx.fillStyle = landColor(light);
      ctx.fillRect(lot[0]!, lot[1]!, lot[2]!, lot[3]!);
      p.ground = capture && this.ground && this.ground.picture.scale !== groundScale(pose.scale) ? this.groundAt(pose.scale) : this.groundFor(pose.scale);
      const v = camera.visible(pose);
      tilesInView(index, v.minX, v.minZ, v.maxX, v.maxZ, visible);
      p.stage = WORLD_GROUND;
      set();
    }
    if (!index) return;

    // The landscape or the water, the plates and their green.
    if (p.stage === WORLD_GROUND) {
      ctx.setTransform(a, 0, 0, a, e, f);
      const ground = p.ground;
      const paths = ground?.paths ?? [];
      while (p.path < paths.length) {
        const most = sliced ? sliceChunk(this.worldPathMs, budgetMs - (now - t0), first, 8, 4096, WORLD_PATH_MS) : Infinity;
        if (most === 0) break;
        const started = now;
        const from = p.path;
        for (const end = Math.min(paths.length, p.path + most); p.path < end; p.path++) {
          const g = paths[p.path]!;
          ctx.fillStyle = g.color;
          ctx.fill(g.path);
          this.map.fills++;
        }
        set();
        if (sliced && now > started) this.worldPathMs = (now - started) / (p.path - from);
      }
      if (p.path >= paths.length && (!sliced || first || budgetMs - (now - t0) > 0)) {
        for (const line of ground?.picture.lines ?? []) {
          ctx.strokeStyle = line.color;
          ctx.lineWidth = Math.max(line.width, 1.2 / pose.scale);
          ctx.setLineDash([4 / Math.min(1, pose.scale) , 3 / Math.min(1, pose.scale)]);
          ctx.beginPath();
          ctx.moveTo(line.points[0]!, line.points[1]!);
          for (let k = 2; k < line.points.length; k += 2) ctx.lineTo(line.points[k]!, line.points[k + 1]!);
          ctx.stroke();
        }
        ctx.setLineDash([]);
        this.paintAirport(ctx);
        p.ground = null;
        p.stage = WORLD_TILES;
        set();
      }
    }

    // Buildings, tile by tile, where they are in view.
    if (p.stage === WORLD_TILES) {
      ctx.setTransform(a, 0, 0, a, e, f);
      const growing = this.map.growTiles;
      const grownFor = growing ? (performance.now() - this.map.growStart) / 1000 : Infinity;
      const patterns = this.patternsFor(ctx, ratio);
      while (p.stage === WORLD_TILES) {
        let most = Infinity;
        if (sliced) {
          most = sliceChunk(p.painted > 0 ? p.tilesMs / p.painted : this.map.worldTileMs, budgetMs - (now - t0), first, 1, 4096, WORLD_TILE_MS);
          if (most === 0) break;
        }
        const started = now;
        let did = 0;
        while (p.tile < index.tileCount && did < most) {
          const t = p.tile++;
          if (!visible[t]) continue;
          let alpha = 1;
          if (growing) {
            // While it sinks the whole tile fades out; then it fades in at its start.
            if (grownFor < this.map.growSink) alpha = sinkClock(grownFor, this.map.growSink, 1);
            else alpha = Math.min(1, Math.max(0, (grownFor - growing[t]!) / this.map.growRise));
            if (alpha <= 0) continue;
          }
          did++;
          ctx.globalAlpha = alpha;
          const c = this.tile(t);
          for (const g of c.paths) {
            ctx.fillStyle = g.color;
            ctx.fill(g.path);
            this.map.fills++;
          }
          // What a lens lights keeps a least size, over its dimmed neighbours (`litRects`).
          for (const g of this.litOf(c, pose.scale)) {
            ctx.fillStyle = g.color;
            ctx.fill(g.path);
            this.map.fills++;
          }
          if (pose.scale * 3 >= PATTERN_MIN_PX && (c.hatch || c.dots)) {
            // The pattern lies on the screen, not on the ground: stripes keep their spacing at every scale.
            const inverse = new DOMMatrix([1 / a, 0, 0, 1 / a, -e / a, -f / a]);
            if (c.hatch && patterns.hatch) {
              patterns.hatch.setTransform(inverse);
              ctx.fillStyle = patterns.hatch;
              ctx.fill(c.hatch);
            }
            if (c.dots && patterns.dots) {
              patterns.dots.setTransform(inverse);
              ctx.fillStyle = patterns.dots;
              ctx.fill(c.dots);
            }
          }
        }
        if (p.tile >= index.tileCount) p.stage = WORLD_TOP;
        set();
        p.tilesMs += now - started;
        p.painted += did;
      }
      ctx.globalAlpha = 1;
    }
    // What stands on the buildings, when there is time left for it in this frame (or nothing else was painted in it).
    if (p.stage === WORLD_TOP && (!sliced || first || budgetMs - (now - t0) > 0)) {
      ctx.setTransform(a, 0, 0, a, e, f);
      if (this.map.growNodes) this.paintRising(ctx, pose.scale);
      this.paintLandmarks(ctx, pose.scale);
      this.paintSpires(ctx, pose.scale);
      p.stage = WORLD_DONE;
      set();
    }
    p.ms += now - t0;
  }

  /**
   * The spire of a capped building, seen from above as in the map from above of the city: a small pyramid, lit from
   * the north-west, whose foot grows with the spire (`spireMark`). The map has no height; the spire is how it tells a
   * type of twenty times the lines of the cap from one just above it.
   */
  private paintSpires(ctx: CanvasRenderingContext2D, scale: number): void {
    const index = this.map.index;
    if (!index || this.map.spires.length === 0) return;
    const states = this.map.drawnStates;
    const { lot } = index.city;
    const lightFace = this.map.light.night || this.map.light.dusk ? "rgba(255,255,255,0.32)" : "rgba(255,255,255,0.5)";
    const darkFace = "rgba(0,0,0,0.34)";
    for (const { node, spire } of this.map.spires) {
      if (states && states[node]! & NodeState.Hidden) continue;
      const o = node * 4;
      const mark = spireMark(lot[o]!, lot[o + 1]!, lot[o + 2]!, lot[o + 3]!, spire, scale, index.city.height[node]!);
      if (!mark) continue;
      const { x, z, r, shadow } = mark;
      // Its shadow first, towards the south-east: the taller the spire, the longer.
      const reach = shadow * Math.SQRT1_2;
      ctx.fillStyle = "rgba(0,0,0,0.22)";
      ctx.beginPath();
      ctx.moveTo(x + r, z - r);
      ctx.lineTo(x + reach, z + reach);
      ctx.lineTo(x - r, z + r);
      ctx.closePath();
      ctx.fill();
      // Four faces: north and west towards the light, south and east away from it.
      const faces: [number, number, number, number, string][] = [
        [-r, -r, r, -r, lightFace],
        [-r, -r, -r, r, lightFace],
        [-r, r, r, r, darkFace],
        [r, -r, r, r, darkFace],
      ];
      for (const [ax, az, bx, bz, fill] of faces) {
        ctx.fillStyle = fill;
        ctx.beginPath();
        ctx.moveTo(x + ax, z + az);
        ctx.lineTo(x + bx, z + bz);
        ctx.lineTo(x, z);
        ctx.closePath();
        ctx.fill();
      }
    }
  }

  /** A ground picture for a scale the window does not show at the moment (the postcard), not kept. */
  private groundAt(scale: number): GroundCache | null {
    const index = this.map.index;
    if (!index) return null;
    const bucket = groundScale(scale);
    const picture = groundPicture({ city: index.city, land: this.map.land, colors: this.map.colors, palette: this.map.palette ?? null, states: this.map.drawnStates, light: this.map.light, scale: bucket });
    return { key: "", picture, paths: picture.groups.map((g) => ({ color: g.color, path: rectPath(g.rects) })) };
  }

  /** Stripes and dots, small tiles of the screen's pixels, in the ink of the time of day. */
  patternsFor(ctx: CanvasRenderingContext2D, ratio: number): { hatch: CanvasPattern | null; dots: CanvasPattern | null } {
    const key = `${ratio}|${this.map.light.night}|${this.map.light.dusk}`;
    if (this.map.patterns?.key === key) return this.map.patterns;
    const doc = this.map.canvas?.ownerDocument ?? document;
    const ink = patternInk(this.map.light);
    const size = Math.max(4, Math.round(6 * ratio));
    const stripes = doc.createElement("canvas");
    stripes.width = stripes.height = size;
    const s = stripes.getContext("2d");
    if (s) {
      s.strokeStyle = ink;
      s.lineWidth = Math.max(1, 1.6 * ratio);
      s.beginPath();
      // Diagonals from the upper left to the lower right, as the hatching of the city and of the legend.
      for (const k of [-size, 0, size]) {
        s.moveTo(k, 0);
        s.lineTo(k + size, size);
      }
      s.stroke();
    }
    const dotsTile = doc.createElement("canvas");
    dotsTile.width = dotsTile.height = size;
    const d = dotsTile.getContext("2d");
    if (d) {
      d.fillStyle = ink;
      d.beginPath();
      d.arc(size / 2, size / 2, Math.max(0.8, 1.1 * ratio), 0, Math.PI * 2);
      d.fill();
    }
    this.map.patterns = { key, hatch: ctx.createPattern(stripes, "repeat"), dots: ctx.createPattern(dotsTile, "repeat") };
    return this.map.patterns;
  }

  /**
   * The buildings that rise while the others stand (`MapState.growNodes`): each grows from the middle of its lot to
   * its whole lot over the rise, eased as in the city, in the colour its tile gives it; a lit one up to the least size
   * of lit buildings. They are out of their tiles meanwhile, with their landmark band and spire. Asked to sink first
   * (`MapState.growSink`), they shrink the same way back into the middle of their lots before that, all at once.
   */
  private paintRising(ctx: CanvasRenderingContext2D, scale: number): void {
    const rising = this.map.growNodes;
    const index = this.map.index;
    if (!rising || !index) return;
    const { city } = index;
    const { lot, flags, color, height } = city;
    const colors = this.map.colors && this.map.colors.length === city.nodeCount ? this.map.colors : null;
    const palette = colors && this.map.palette ? this.map.palette : city.palette;
    const states = this.map.states && this.map.states.length === city.nodeCount ? this.map.states : null;
    const elsewhere = this.map.shown?.hidden ?? [];
    const tallest = Math.max(1e-3, city.bounds.maxHeight || index.subtreeHeight[0] || 1);
    const t = (performance.now() - this.map.growStart) / 1000;
    const sinking = t < this.map.growSink;
    for (let k = 0; k < rising.nodes.length; k++) {
      const i = rising.nodes[k]!;
      const p = sinking ? sinkClock(t, this.map.growSink, 1) : Math.min(1, Math.max(0, (t - rising.starts[k]!) / this.map.growRise));
      if (p <= 0) continue;
      const state = states ? states[i]! : 0;
      // What the lens hides, or a preview moves elsewhere, does not rise here either.
      if (state & NodeState.Hidden || elsewhere.includes(i)) continue;
      const grown = 1 - (1 - p) * (1 - p) * (1 - p);
      const o = i * 4;
      const least = (state & (NodeState.Highlighted | NodeState.Dimmed)) === NodeState.Highlighted && scale > 0 ? this.map.litMin / scale : 0;
      const w = Math.max(lot[o + 2]!, least) * grown;
      const d = Math.max(lot[o + 3]!, least) * grown;
      const raw = this.paletteCache.rgb(palette[colors ? colors[i]! : color[i]!]);
      ctx.globalAlpha = Math.min(1, 0.4 + p);
      ctx.fillStyle = this.paletteCache.hex(buildingColor(raw, flags[i]!, state, this.map.light, heightShade(height[i]!, tallest)));
      ctx.fillRect(lot[o]! + (lot[o + 2]! - w) / 2, lot[o + 1]! + (lot[o + 3]! - d) / 2, w, d);
      this.map.fills++;
    }
    ctx.globalAlpha = 1;
  }

  private paintLandmarks(ctx: CanvasRenderingContext2D, scale: number): void {
    const index = this.map.index;
    if (!index || this.map.landmarks.length === 0) return;
    const { lot } = index.city;
    const states = this.map.drawnStates;
    ctx.fillStyle = this.map.light.dusk ? "rgba(224,173,58,0.55)" : THEME.landmark;
    for (const i of this.map.landmarks) {
      if (states && states[i]! & NodeState.Hidden) continue;
      const o = i * 4;
      const w = lot[o + 2]!;
      const d = lot[o + 3]!;
      if (Math.min(w, d) * scale < LANDMARK_MIN_PX) continue;
      // A band of gold along the northern edge of the roof, as the band of a landmark in the city.
      const band = Math.max(0.35, Math.min(w, d) * 0.14);
      ctx.fillRect(lot[o]!, lot[o + 1]!, w, band);
    }
  }

  private paintAirport(ctx: CanvasRenderingContext2D): void {
    const site = this.map.traffic?.site;
    if (!site) return;
    const n = this.map.light.night;
    const color = (kind: number) => {
      const key = kind === Surface.Runway ? "runway" : kind === Surface.Taxiway ? "taxiway" : "apron";
      const hex = townColor(key, n);
      return this.map.light.dusk ? dim(hex, 0.32) : hex;
    };
    for (const s of site.surfaces) {
      if (s.kind === Surface.Stand || s.kind === Surface.Pad) continue;
      ctx.fillStyle = color(s.kind);
      ctx.fillRect(s.rect[0], s.rect[1], s.rect[2], s.rect[3]);
    }
    // What is built, seen from above: the terminal, the tower, the bridges.
    ctx.fillStyle = this.map.light.dusk ? "#2a313c" : n ? "#4a525d" : "#c9ced4";
    for (const b of site.boxes) {
      if (b.part === 7 || b.part === 6) continue;
      ctx.fillRect(b.box[0], b.box[2], b.box[3] - b.box[0], b.box[5] - b.box[2]);
    }
  }
}
