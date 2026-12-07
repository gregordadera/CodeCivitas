/**
 * The names on the 2D map: the same candidates and placement as in the city (`labels-layout.ts`) on an orthographic
 * view, with badges of relations, signs of buildings large on screen and names abroad, dressed by `flatLabelPaint`.
 */

import { AIRPORT } from "../../airport.js";
import { SITE_COLORS } from "../../construction.js";
import { BOARD_RADIUS_PX, SHADOW_DROP_PX, SHADOW_REACH_PX } from "../../label-frame.js";
import {
  LABEL_LINE_HEIGHT,
  LABEL_STYLES,
  LabelKind,
  placeLabels,
  PLATE_PAD_X,
  PLATE_PAD_Y,
  selectedCandidates,
  signCandidates,
  signText,
  SITE_LABEL_STYLES,
  type LabelCandidate,
  type LabelView,
} from "../../labels-layout.js";
import { TileLod } from "../../lod.js";
import { DRAG_COLORS } from "../../preview.js";
import { THEME } from "../../theme-data.js";
import { AGENT_COLOR, townRgb } from "../../town-colors.js";
import { NodeState } from "../../types.js";
import { arcLabelPoint } from "../flat-arcs.js";
import type { FlatCamera } from "../flat-camera.js";
import { flatLabelPaint, INK_OF_KIND, labelInk, plateColor } from "../flat-paint.js";
import { flatSpireKeepOut, tilesInView } from "../flat-scene.js";
import { css } from "./common.js";
import type { MapState } from "./state.js";

const FONT = 'system-ui, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif';

/** The map is seen from above: no board stands on legs there. */
const noLegs = (styles: typeof LABEL_STYLES): typeof LABEL_STYLES => Object.fromEntries(Object.entries(styles).map(([kind, style]) => [kind, { ...style, legs: 0 }])) as typeof LABEL_STYLES;
const FLAT_STYLES = noLegs(LABEL_STYLES);
const FLAT_SITE_STYLES = noLegs(SITE_LABEL_STYLES);

const SIGN_SHADOW = townRgb(THEME.signShadow);

/** The names on the map. */
export class FlatLabels {
  private readonly measured = new Map<string, number>();
  private measureCtx: CanvasRenderingContext2D | null = null;

  constructor(private readonly map: MapState) {}

  private measure = (text: string): number => {
    let w = this.measured.get(text);
    if (w !== undefined) return w;
    if (!this.measureCtx) {
      const c = (this.map.canvas?.ownerDocument ?? document).createElement("canvas").getContext("2d");
      if (!c) return text.length * 0.55;
      c.font = `600 100px ${FONT}`;
      this.measureCtx = c;
    }
    w = this.measureCtx.measureText(text).width / 100;
    this.measured.set(text, w);
    return w;
  };

  paintLabels(ctx: CanvasRenderingContext2D, camera: FlatCamera, capture: boolean): void {
    const index = this.map.index;
    if (!index) return;
    const city = index.city;
    const states = this.map.drawnStates;
    const styles = city.stage === "site" ? FLAT_SITE_STYLES : FLAT_STYLES;
    const lens = camera.labelView();
    const view: LabelView = { viewProjection: lens.viewProjection, eye: lens.eye, pixelsPerMetre: lens.pixelsPerMetre, width: camera.width, height: camera.height, ...(capture ? {} : { blocked: this.map.keepOut }) };
    // The names keep clear of the tallest spires as drawn at this scale, as in the city.
    const keepOut = flatSpireKeepOut(this.map.tallSpires, city, camera.pose.scale, states);
    if (keepOut.length > 0) view.spires = keepOut;
    const night = this.map.light.night;
    const asking = this.map.light.dusk;
    const badges: LabelCandidate[] = [];
    for (const l of this.map.arcLabels) {
      if (!Number.isInteger(l.node) || l.node < 0 || l.node >= city.nodeCount) continue;
      const [x, z] = arcLabelPoint(index, l.node, l.at);
      badges.push({ node: l.node, kind: LabelKind.Badge, text: l.text, anchor: [x, 0, z], extent: 0, ...(l.color ? { color: townRgb(l.color) } : {}) });
    }
    for (const l of this.map.shown?.labels ?? []) badges.push({ node: l.node, kind: LabelKind.Selected, text: l.text, anchor: l.anchor, extent: 0, color: townRgb(DRAG_COLORS.ink), colorNight: townRgb(DRAG_COLORS.inkNight) });
    const selected = city.stage === "full" ? selectedCandidates(index, this.map.marked.filter((i) => states && states[i]! & NodeState.Selected), this.map.signMarks) : [];
    // Names abroad, of agents at their aircraft and of building sites are signs: gone while a lens asks.
    const tags: LabelCandidate[] = [];
    if (!asking) {
      for (const t of this.map.land?.tags ?? []) tags.push({ node: 0, kind: LabelKind.Landmark, thin: true, text: signText(t.text), anchor: t.anchor, extent: t.extent, color: townRgb(THEME.labelRegion), colorNight: townRgb("#8e9cae") });
      for (const a of this.map.traffic?.aircraft ?? []) if (a.phase === "gate" && a.name !== "") tags.push({ node: 0, kind: LabelKind.Landmark, thin: true, text: signText(a.name), anchor: [a.x, 0, a.z - AIRPORT.aircraft.length * 0.7], extent: AIRPORT.aircraft.length, color: townRgb(AGENT_COLOR.day), colorNight: townRgb(AGENT_COLOR.night) });
      // Small aircraft carry a name only while those of several agents stand there.
      this.map.traffic?.padNames().forEach((text, k) => {
        const a = this.map.traffic!.shuttles[k]!;
        const extent = AIRPORT.aircraft.length * AIRPORT.shuttle.scale;
        if (text !== "") tags.push({ node: 0, kind: LabelKind.Landmark, thin: true, text: signText(text), anchor: [a.x, 0, a.z - extent * 0.9], extent, color: townRgb(AGENT_COLOR.day), colorNight: townRgb(AGENT_COLOR.night) });
      });
      for (const t of this.map.sitePic?.tags ?? []) tags.push({ node: t.node, kind: LabelKind.Landmark, text: signText(t.text, 34), anchor: t.anchor, extent: t.extent, color: townRgb(SITE_COLORS.ink), colorNight: townRgb(SITE_COLORS.inkNight) });
    }
    // Signs of buildings large on screen: only in the tiles in view, and not while a lens asks.
    let named: LabelCandidate[] = [];
    if (city.stage === "full" && !asking) {
      const lod = new Uint8Array(index.tileCount);
      const visible = capture ? new Uint8Array(index.tileCount) : this.map.visibleTiles;
      if (capture) {
        const v = camera.visible();
        tilesInView(index, v.minX, v.minZ, v.maxX, v.maxZ, visible);
      }
      for (let t = 0; t < lod.length; t++) lod[t] = visible[t] ? TileLod.Near : TileLod.Culled;
      named = signCandidates(index, view, { lod, states, limit: (styles[LabelKind.Sign].max ?? 36) * 3, marks: this.map.signMarks });
    }
    const candidates = [...badges, ...this.map.own, ...selected, ...tags, ...named];
    const placed = placeLabels(candidates, view, this.measure, states, undefined, styles);
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.lineJoin = "round";
    const dark = night || asking;
    for (const label of placed) {
      const cand = candidates[label.candidate]!;
      const alpha = states && states[cand.node]! & NodeState.Dimmed ? 0.45 : 1;
      const own = dark ? (cand.colorNight ?? cand.color) : cand.color;
      // The same dress as in the city (`flatLabelPaint`): a board with a frame in its tube and a shadow by day, lit
      // letters and a light around the board at night.
      const hex = cand.kind === LabelKind.Sign || cand.kind === LabelKind.City ? city.palette[city.color[cand.node] ?? -1] : undefined;
      const paint = flatLabelPaint(cand.kind, label.plate === true, this.map.light, own, hex ? townRgb(hex) : null, cand.thin === true);
      ctx.font = `600 ${label.size}px ${FONT}`;
      ctx.globalAlpha = alpha;
      const lines = label.lines ?? [{ text: cand.text, width: label.width }];
      const stack = ((lines.length - 1) * label.size * LABEL_LINE_HEIGHT) / 2;
      if (label.plate) {
        const w = label.width + 2 * PLATE_PAD_X;
        const h = label.size * 1.1 + 2 * PLATE_PAD_Y + stack * 2;
        const width = paint.rimWidth;
        ctx.beginPath();
        ctx.roundRect(label.x - w / 2, label.y - h / 2, w, h, BOARD_RADIUS_PX);
        ctx.fillStyle = plateColor(this.map.light);
        if (paint.shadow) {
          ctx.shadowColor = css(SIGN_SHADOW, 0.3);
          ctx.shadowBlur = SHADOW_REACH_PX;
          ctx.shadowOffsetY = SHADOW_DROP_PX;
        }
        ctx.fill();
        ctx.shadowOffsetY = 0;
        ctx.shadowBlur = 0;
        if (paint.glow) {
          ctx.shadowColor = paint.glow.color;
          ctx.shadowBlur = paint.glow.reach;
        }
        ctx.strokeStyle = paint.rim;
        ctx.lineWidth = width;
        ctx.beginPath();
        ctx.roundRect(label.x - w / 2 - width / 2, label.y - h / 2 - width / 2, w + width, h + width, BOARD_RADIUS_PX + width / 2);
        ctx.stroke();
        ctx.shadowBlur = 0;
      }
      // Wide capitals (`LabelStyle.tracking`); a canvas without letter spacing draws them a little narrower.
      const tracking = label.tracking ?? 0;
      const spaced = tracking > 0 && "letterSpacing" in ctx;
      if (spaced) ctx.letterSpacing = `${tracking}px`;
      for (let k = 0; k < lines.length; k++) {
        const y = label.y - stack + k * label.size * LABEL_LINE_HEIGHT;
        // The room after the last letter is not part of the word.
        const x = label.x + (spaced ? tracking / 2 : 0);
        if (!label.plate) {
          // A word in a colour of its own (a badge of the relations) needs a wider halo to stand off the lit ground.
          ctx.strokeStyle = labelInk(INK_OF_KIND[cand.kind], this.map.light).halo;
          ctx.lineWidth = own ? 4.5 : 3;
          ctx.lineJoin = "round";
          ctx.strokeText(lines[k]!.text, x, y);
        }
        ctx.fillStyle = paint.ink;
        if (paint.light) {
          ctx.shadowColor = paint.light;
          ctx.shadowBlur = 3;
        }
        ctx.fillText(lines[k]!.text, x, y);
        ctx.shadowBlur = 0;
      }
      if (spaced) ctx.letterSpacing = "0px";
    }
    ctx.shadowColor = "transparent";
    ctx.globalAlpha = 1;
  }
}
