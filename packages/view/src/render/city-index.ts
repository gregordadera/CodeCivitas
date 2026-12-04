/**
 * Derived index over a city package: tiles, blocks and draw order. Pure data, no GPU.
 *
 * - A **tile** is a cell of a square grid over the land. Every building belongs to the tile that contains
 *   the centre of its lot. Tiles are the unit of culling and of level of detail: a tile is drawn either
 *   as individual buildings (near) or as blocks (far).
 * - A **block** is the group of buildings of one tile that share the same parent node (usually a district).
 *   In the far view a block is one box with the mean height of its buildings. A district that spans several
 *   tiles yields one block per tile, so switching a single tile never draws anything twice. A building whose
 *   height was capped (`Flag.Spire`, the tallest 2 %) is a block by itself, after the others of its parent: from
 *   afar it keeps its height and its spire instead of vanishing in the mean, so the outliers of a solution show in
 *   the overview as well.
 * - Buildings are ordered tile → block → node index. Tiles and blocks are therefore contiguous ranges of
 *   instances, which lets per-instance attributes of a tile be views into one large array.
 *
 * The hierarchy of the package (land → region → city → district) is kept as it is; picking walks
 * tile → block → building.
 */

import { Flag, NodeKind, type CityPackage } from "@codecivitas/core";
import { roofTop } from "./building-shape.js";

export interface CityIndex {
  city: CityPackage;
  /** Nesting depth per node, 0 for the land. */
  depth: Uint8Array;
  /** Height of the tallest building in the subtree of each node. */
  subtreeHeight: Float32Array;

  buildingCount: number;
  /** Instance → node index. */
  order: Uint32Array;
  /** Node index → instance, -1 for nodes that are not buildings. */
  instanceOf: Int32Array;

  blockCount: number;
  /** Block → parent node (district) of its buildings. */
  blockNode: Uint32Array;
  /** Block b covers the instances [blockStart[b], blockStart[b + 1]). */
  blockStart: Uint32Array;
  /** 4 floats per block: minX, minZ, maxX, maxZ over the lots of its buildings. */
  blockBox: Float32Array;
  /** Footprint-weighted mean height of the buildings of the block. */
  blockHeight: Float32Array;
  blockMaxHeight: Float32Array;

  tileCount: number;
  /** Edge length of a grid cell in metres. */
  tileSize: number;
  /** Tile t covers the blocks [tileBlockStart[t], tileBlockStart[t + 1]). */
  tileBlockStart: Uint32Array;
  /** 5 floats per tile: minX, minZ, maxX, maxZ, and the highest point of its buildings (spires included, `roofTop`). */
  tileBox: Float32Array;
  /** Mean edge length of the building footprints of the tile; decides the level of detail. */
  tileFootprint: Float32Array;

  /** Nodes that are not buildings, parents before children (painter's order for the ground plates). */
  plates: Uint32Array;
}

export interface TilingOptions {
  /** Aim for about this many buildings per tile. */
  buildingsPerTile?: number;
  maxTiles?: number;
  /** Lower bound for the cell size in metres. */
  minTileSize?: number;
}

export function buildCityIndex(city: CityPackage, options: TilingOptions = {}): CityIndex {
  const n = city.nodeCount;
  const { kind, parent, lot, height } = city;

  const depth = new Uint8Array(n);
  for (let i = 1; i < n; i++) depth[i] = Math.min(255, depth[parent[i]!]! + 1);

  const subtreeHeight = new Float32Array(n);
  for (let i = n - 1; i >= 0; i--) {
    if (kind[i] === NodeKind.Building && height[i]! > subtreeHeight[i]!) subtreeHeight[i] = height[i]!;
    const p = parent[i]!;
    if (p >= 0 && subtreeHeight[i]! > subtreeHeight[p]!) subtreeHeight[p] = subtreeHeight[i]!;
  }

  let buildingCount = 0;
  let plateCount = 0;
  for (let i = 0; i < n; i++) {
    if (kind[i] === NodeKind.Building) buildingCount++;
    else plateCount++;
  }

  // --- grid ------------------------------------------------------------------------------------------
  const landX = lot[0] ?? 0;
  const landZ = lot[1] ?? 0;
  const landW = Math.max(1, lot[2] ?? 1);
  const landD = Math.max(1, lot[3] ?? 1);
  const perTile = options.buildingsPerTile ?? 250;
  const targetTiles = Math.min(options.maxTiles ?? 400, Math.max(1, Math.round(buildingCount / perTile)));
  const tileSize = Math.max(options.minTileSize ?? 60, Math.sqrt((landW * landD) / targetTiles));
  const nx = Math.max(1, Math.ceil(landW / tileSize));
  const nz = Math.max(1, Math.ceil(landD / tileSize));

  const cellOf = new Uint32Array(n);
  const order = new Uint32Array(buildingCount);
  let k = 0;
  for (let i = 0; i < n; i++) {
    if (kind[i] !== NodeKind.Building) continue;
    const o = i * 4;
    const cx = lot[o]! + lot[o + 2]! / 2;
    const cz = lot[o + 1]! + lot[o + 3]! / 2;
    const ix = Math.min(nx - 1, Math.max(0, Math.floor((cx - landX) / tileSize)));
    const iz = Math.min(nz - 1, Math.max(0, Math.floor((cz - landZ) / tileSize)));
    cellOf[i] = iz * nx + ix;
    order[k++] = i;
  }
  // A capped building stands alone (see above): after the other buildings of its parent in the tile.
  const alone = (i: number) => (city.flags[i]! & (Flag.Spire | Flag.NotAnalyzed)) === Flag.Spire;
  order.sort((a, b) => cellOf[a]! - cellOf[b]! || parent[a]! - parent[b]! || Number(alone(a)) - Number(alone(b)) || a - b);
  const startsBlock = (prev: number, i: number) => prev < 0 || cellOf[prev] !== cellOf[i] || parent[prev] !== parent[i] || alone(i);

  // --- blocks and tiles ----------------------------------------------------------------------------------
  let blockCount = 0;
  let tileCount = 0;
  for (let j = 0; j < buildingCount; j++) {
    const i = order[j]!;
    const prev = j > 0 ? order[j - 1]! : -1;
    const newTile = prev < 0 || cellOf[prev] !== cellOf[i];
    if (newTile) tileCount++;
    if (startsBlock(prev, i)) blockCount++;
  }

  const instanceOf = new Int32Array(n).fill(-1);
  const blockNode = new Uint32Array(blockCount);
  const blockStart = new Uint32Array(blockCount + 1);
  const blockBox = new Float32Array(blockCount * 4);
  const blockHeight = new Float32Array(blockCount);
  const blockMaxHeight = new Float32Array(blockCount);
  const tileBlockStart = new Uint32Array(tileCount + 1);
  const tileBox = new Float32Array(tileCount * 5);
  const tileFootprint = new Float32Array(tileCount);

  let b = -1;
  let t = -1;
  let blockArea = 0;
  let blockVolume = 0;
  let tileSide = 0;
  let tileBuildings = 0;
  const closeBlock = () => {
    if (b >= 0) blockHeight[b] = blockArea > 0 ? blockVolume / blockArea : 0;
  };
  const closeTile = () => {
    if (t >= 0) tileFootprint[t] = tileBuildings > 0 ? tileSide / tileBuildings : 0;
  };
  for (let j = 0; j < buildingCount; j++) {
    const i = order[j]!;
    instanceOf[i] = j;
    const prev = j > 0 ? order[j - 1]! : -1;
    const newTile = prev < 0 || cellOf[prev] !== cellOf[i];
    if (newTile) {
      closeTile();
      t++;
      tileBlockStart[t] = b + 1;
      tileBox.set([Infinity, Infinity, -Infinity, -Infinity, 0], t * 5);
      tileSide = 0;
      tileBuildings = 0;
    }
    if (startsBlock(prev, i)) {
      closeBlock();
      b++;
      blockNode[b] = parent[i]!;
      blockStart[b] = j;
      blockBox.set([Infinity, Infinity, -Infinity, -Infinity], b * 4);
      blockArea = 0;
      blockVolume = 0;
    }
    const o = i * 4;
    const x0 = lot[o]!;
    const z0 = lot[o + 1]!;
    const w = lot[o + 2]!;
    const d = lot[o + 3]!;
    const h = height[i]!;
    const bo = b * 4;
    if (x0 < blockBox[bo]!) blockBox[bo] = x0;
    if (z0 < blockBox[bo + 1]!) blockBox[bo + 1] = z0;
    if (x0 + w > blockBox[bo + 2]!) blockBox[bo + 2] = x0 + w;
    if (z0 + d > blockBox[bo + 3]!) blockBox[bo + 3] = z0 + d;
    if (h > blockMaxHeight[b]!) blockMaxHeight[b] = h;
    blockArea += w * d;
    blockVolume += w * d * h;
    const to = t * 5;
    if (x0 < tileBox[to]!) tileBox[to] = x0;
    if (z0 < tileBox[to + 1]!) tileBox[to + 1] = z0;
    if (x0 + w > tileBox[to + 2]!) tileBox[to + 2] = x0 + w;
    if (z0 + d > tileBox[to + 3]!) tileBox[to + 3] = z0 + d;
    const top = alone(i) || city.flags[i]! & Flag.Landmark ? roofTop(city, i) : h;
    if (top > tileBox[to + 4]!) tileBox[to + 4] = top;
    tileSide += Math.sqrt(w * d);
    tileBuildings++;
  }
  closeBlock();
  closeTile();
  blockStart[blockCount] = buildingCount;
  tileBlockStart[tileCount] = blockCount;

  // --- plates ------------------------------------------------------------------------------------------
  // Pre-order already lists parents before children, which is all the painter's order needs.
  const plates = new Uint32Array(plateCount);
  k = 0;
  for (let i = 0; i < n; i++) if (kind[i] !== NodeKind.Building) plates[k++] = i;

  return {
    city,
    depth,
    subtreeHeight,
    buildingCount,
    order,
    instanceOf,
    blockCount,
    blockNode,
    blockStart,
    blockBox,
    blockHeight,
    blockMaxHeight,
    tileCount,
    tileSize,
    tileBlockStart,
    tileBox,
    tileFootprint,
    plates,
  };
}

/** Instance range [start, end) of a tile. */
export function tileInstances(index: CityIndex, tile: number): [number, number] {
  return [index.blockStart[index.tileBlockStart[tile]!]!, index.blockStart[index.tileBlockStart[tile + 1]!]!];
}

/** Tile of an instance (binary search over the tile ranges). */
export function tileOfInstance(index: CityIndex, instance: number): number {
  let lo = 0;
  let hi = index.tileCount - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (index.blockStart[index.tileBlockStart[mid]!]! <= instance) lo = mid;
    else hi = mid - 1;
  }
  return lo;
}
