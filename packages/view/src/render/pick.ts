/**
 * Picking as a ray test against the layout: tile → block → building. No GPU, no per-instance raycast.
 *
 * What is hit follows what is drawn: a tile shown as blocks answers with the district of the block,
 * a tile shown in detail answers with the building. Next to the buildings the ray hits the ground, and the
 * answer is the innermost district, city or region whose lot contains that point.
 */

import { NodeKind } from "@codecivitas/core";
import type { CityIndex } from "./city-index.js";
import { TileLod } from "./lod.js";
import { rayBox, type Ray } from "./math.js";
import { NodeState } from "./types.js";

export interface PickHit {
  node: number;
  /** Distance along the ray. */
  t: number;
  /** What was hit: a building, a far-view block (node = its district) or the ground plate of a node. */
  surface: "building" | "block" | "ground";
}

export interface PickOptions {
  /** Level per tile (`TileLod`). Missing = every tile shows its buildings. */
  lod?: Uint8Array | null;
  /** Runtime state per node; hidden nodes cannot be picked. */
  states?: Uint8Array | null;
  /** Let the pointer reach behind the 3D outline of an obstructing building. */
  ignoreBuilding?: number;
}

export function pickRay(index: CityIndex, ray: Ray, options: PickOptions = {}): PickHit | null {
  const { city } = index;
  const { lot, height } = city;
  const states = options.states ?? null;
  const lod = options.lod ?? null;
  let best: PickHit | null = null;
  let bestT = Infinity;

  // Ground first: it bounds how far the tiles need to be searched.
  if (ray.dy < -1e-9 && ray.oy > 0) {
    const t = -ray.oy / ray.dy;
    const node = nodeAtGround(index, ray.ox + ray.dx * t, ray.oz + ray.dz * t, states);
    if (node > 0) {
      best = { node, t, surface: "ground" };
      bestT = t;
    } else {
      bestT = t; // nothing beyond the ground can be hit
    }
  }

  const tileBox = index.tileBox;
  const blockBox = index.blockBox;
  for (let tile = 0; tile < index.tileCount; tile++) {
    const o = tile * 5;
    const tTile = rayBox(ray, tileBox[o]!, 0, tileBox[o + 1]!, tileBox[o + 2]!, tileBox[o + 4]!, tileBox[o + 3]!);
    if (tTile < 0 || tTile >= bestT) continue;
    const far = lod !== null && lod[tile] === TileLod.Far;
    for (let b = index.tileBlockStart[tile]!; b < index.tileBlockStart[tile + 1]!; b++) {
      const bo = b * 4;
      const top = far ? index.blockHeight[b]! : index.blockMaxHeight[b]!;
      const tBlock = rayBox(ray, blockBox[bo]!, 0, blockBox[bo + 1]!, blockBox[bo + 2]!, top, blockBox[bo + 3]!);
      if (tBlock < 0 || tBlock >= bestT) continue;
      if (far) {
        if (states && blockHidden(index, b, states)) continue;
        best = { node: index.blockNode[b]!, t: tBlock, surface: "block" };
        bestT = tBlock;
        continue;
      }
      for (let j = index.blockStart[b]!; j < index.blockStart[b + 1]!; j++) {
        const i = index.order[j]!;
        if (i === options.ignoreBuilding) continue;
        if (states && states[i]! & NodeState.Hidden) continue;
        const lo = i * 4;
        const x0 = lot[lo]!;
        const z0 = lot[lo + 1]!;
        const t = rayBox(ray, x0, 0, z0, x0 + lot[lo + 2]!, height[i]!, z0 + lot[lo + 3]!);
        if (t >= 0 && t < bestT) {
          best = { node: i, t, surface: "building" };
          bestT = t;
        }
      }
    }
  }
  return best;
}

/** True if every building of the block is hidden. */
export function blockHidden(index: CityIndex, block: number, states: Uint8Array): boolean {
  for (let j = index.blockStart[block]!; j < index.blockStart[block + 1]!; j++) {
    if (!(states[index.order[j]!]! & NodeState.Hidden)) return false;
  }
  return true;
}

/**
 * Innermost node that is not a building and whose lot contains the ground point; 0 (the land) if the point
 * lies on the land but in no region or city, -1 outside the land. Hidden nodes are skipped with their subtree.
 */
export function nodeAtGround(index: CityIndex, x: number, z: number, states?: Uint8Array | null): number {
  const { city } = index;
  const { lot, kind, subtreeEnd } = city;
  const inside = (i: number) => {
    const o = i * 4;
    return x >= lot[o]! && z >= lot[o + 1]! && x <= lot[o]! + lot[o + 2]! && z <= lot[o + 1]! + lot[o + 3]!;
  };
  if (city.nodeCount === 0 || !inside(0)) return -1;
  let node = 0;
  for (;;) {
    let next = -1;
    const end = subtreeEnd[node]!;
    for (let c = node + 1; c < end; c = subtreeEnd[c]!) {
      if (kind[c] === NodeKind.Building) continue;
      if (states && states[c]! & NodeState.Hidden) continue;
      if (inside(c)) {
        next = c;
        break;
      }
    }
    if (next < 0) return node;
    node = next;
  }
}
