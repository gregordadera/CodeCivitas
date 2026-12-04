/**
 * What a preview in the city consists of: ghost buildings, dashed boxes, frames on the ground and a few words. One
 * picture for everything that shows what is not there yet or will not be there any more:
 *
 *   the drag of the build mode `lots.ts`  `dragPicture`  → `pictureOfDrag`
 *   a proposal that is open `plan.ts`  `planPicture`
 *   the brownfields a lens points at `lotMarks` (frames only)
 *
 * Pure numbers on the city package, no GPU; `three/drag.ts` (`PreviewLayer`) draws a picture with four small meshes.
 *
 * Form as well as colour, the same words in every picture:
 *
 *   comes here   a see-through ghost in the form and colour of its building, a strong frame on its lot
 *   goes away    the building itself pale and thin, the dashed outline of its volume, corners on its lot
 *   an estimate  hatched (as a building whose state carries a doubt) and paler; its frame on the ground dashed
 *   cannot be    hatched in the warning colour, a crossed frame
 */

import { NodeKind, type CityPackage } from "@codecivitas/core";
import { MarkStyle, type DragPicture, type GroundLot } from "./lots.js";
import type { Vec3 } from "./math.js";
import type { LotMark } from "./types.js";

/** How a ghost building is drawn (`PreviewGhost.look`). Must match `GHOST_*` in `three/building-shaders.ts`. */
export const GhostLook = {
  /** It would stand here: see-through, in its colour. */
  Arrives: 0,
  /** It cannot stand here: hatched in the warning colour. */
  Blocked: 1,
  /** It stands here and would go: pale and thin. */
  Leaves: 2,
  /** It would stand about here, an estimate: hatched, paler than `Arrives`. */
  Estimate: 3,
} as const;

/** How a dashed box is drawn (`PreviewBox.look`). Must match `BOX_*` in `three/drag-shaders.ts`. */
export const BoxLook = {
  /** A volume that is planned and has no building to show: dashed in the accent. */
  Planned: 0,
  /** The volume of what goes away: dashed, without colour (it is no error, so not red). */
  Leaves: 1,
  /** A planned volume whose place or size is an estimate: short dashes, paler. */
  Estimate: 2,
  /** A floor that would come to a building: dashed in the accent, its faces tinted. */
  Floor: 3,
} as const;

export interface PreviewGhost {
  /** The building whose form and colour the ghost has. */
  node: number;
  /** Corner of the lot it stands on. */
  x: number;
  z: number;
  look: number;
  /** Footprint and height where they differ from those of `node` (a part of a split); metres. */
  w?: number;
  d?: number;
  height?: number;
}

/** A box of dashed edges: a footprint and a span of heights above the ground. */
export interface PreviewBox extends GroundLot {
  bottom: number;
  top: number;
  look: number;
}

export interface PreviewMark extends GroundLot {
  /** `MarkStyle`. */
  style: number;
  /** "#rrggbb"; default: the colour of the style. */
  color?: string;
}

/** A few words at a place of the city: what changes there. */
export interface PreviewLabel {
  /** The node whose state dims or hides the words; 0 (the land) for words that stay as they are. */
  node: number;
  text: string;
  anchor: Vec3;
}

/**
 * A quiet arrow on the ground from where something stands to where it would stand (a building that makes room):
 * world metres, from the start to the tip. Drawn dashed, as everything that is only planned.
 */
export interface PreviewArrow {
  x0: number;
  z0: number;
  x1: number;
  z1: number;
}

/** Everything a preview shows. */
export interface PreviewPicture {
  ghosts: PreviewGhost[];
  boxes: PreviewBox[];
  marks: PreviewMark[];
  /** Buildings that leave their place while the picture shows: a ghost stands for them. */
  hidden: number[];
  labels: PreviewLabel[];
  /** Arrows on the ground; drawn with the frames (same buffer, at most `PREVIEW_ARROWS_MAX`). */
  arrows?: PreviewArrow[];
}

/** Ghosts in one picture at most: one small instanced mesh. What goes beyond is told (`PlanPicture.omitted`). */
export const PREVIEW_GHOSTS_MAX = 64;
/** Dashed boxes in one picture at most. */
export const PREVIEW_BOXES_MAX = 128;
/** Words in one picture at most: more would talk over the city. */
export const PREVIEW_LABELS_MAX = 24;
/** Frames on the ground at most, those of a lens included: one buffer of a few kilobytes. */
export const PREVIEW_MARKS_MAX = 4096;
/** Arrows in one picture at most: one per building that makes room (the server names at most 50). */
export const PREVIEW_ARROWS_MAX = 64;

/** The picture of a drag (`dragPicture`) in the common form. */
export function pictureOfDrag(d: DragPicture): PreviewPicture {
  return {
    ghosts: d.ghosts.map((g) => ({ node: g.node, x: g.x, z: g.z, look: g.blocked ? GhostLook.Blocked : GhostLook.Arrives })),
    boxes: d.outline ? [{ x: d.outline.x, z: d.outline.z, w: d.outline.w, d: d.outline.d, bottom: 0, top: Math.max(0.5, d.outline.height), look: BoxLook.Planned }] : [],
    marks: d.marks,
    hidden: d.hidden,
    labels: [],
  };
}

const finite = (...v: number[]) => v.every(Number.isFinite);

/**
 * The frames a lens puts on lots (`CityRenderer.setLotMarks`): one per lot that lies in the land and has a size, at
 * most `max`. They are drawn under the frames of a preview, so a preview is never crowded out.
 */
export function lotMarks(city: CityPackage, marks: ReadonlyArray<LotMark> | null | undefined, max = PREVIEW_MARKS_MAX): PreviewMark[] {
  const out: PreviewMark[] = [];
  if (!marks || city.stage !== "full") return out;
  for (const m of marks) {
    if (out.length >= max) break;
    if (!finite(m.x, m.z, m.w, m.d) || m.w <= 0 || m.d <= 0) continue;
    out.push({ x: m.x, z: m.z, w: m.w, d: m.d, style: MarkStyle.Brownfield, ...(m.color ? { color: m.color } : {}) });
  }
  return out;
}

/** True for a node index that is a building of the package. */
export function isBuilding(city: CityPackage, node: number): boolean {
  return Number.isInteger(node) && node > 0 && node < city.nodeCount && city.kind[node] === NodeKind.Building;
}

/** The colours of a preview: the accent of the build mode and of plans, and the warning colour of what cannot be. */
export const DRAG_COLORS = { accent: "#ff8a1f", warn: "#d8433a", ink: "#a84a00", inkNight: "#ffb066" } as const;
