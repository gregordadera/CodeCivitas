/**
 * Keeps framed camera destinations out of buildings. Pure data, no GPU.
 *
 * Buildings are axis-aligned boxes. A uniform grid lists the buildings near each cell, so a lookup
 * checks only a handful of boxes regardless of the size of the city.
 */

import type { CityIndex } from "./city-index.js";
import type { Vec3 } from "./math.js";

export interface CollisionGrid {
  cell: number;
  originX: number;
  originZ: number;
  nx: number;
  nz: number;
  /** Cell c lists the buildings items[start[c] .. start[c + 1]). */
  start: Uint32Array;
  items: Uint32Array;
  index: CityIndex;
  margin: number;
}

export function buildCollisionGrid(index: CityIndex, margin = 1.2, cell = 32): CollisionGrid {
  const { lot } = index.city;
  const originX = (lot[0] ?? 0) - cell;
  const originZ = (lot[1] ?? 0) - cell;
  const nx = Math.max(1, Math.ceil(((lot[2] ?? 0) + 2 * cell) / cell));
  const nz = Math.max(1, Math.ceil(((lot[3] ?? 0) + 2 * cell) / cell));
  const start = new Uint32Array(nx * nz + 1);
  const range = (i: number): [number, number, number, number] => {
    const o = i * 4;
    const clampX = (v: number) => Math.min(nx - 1, Math.max(0, Math.floor((v - originX) / cell)));
    const clampZ = (v: number) => Math.min(nz - 1, Math.max(0, Math.floor((v - originZ) / cell)));
    return [clampX(lot[o]! - margin), clampZ(lot[o + 1]! - margin), clampX(lot[o]! + lot[o + 2]! + margin), clampZ(lot[o + 1]! + lot[o + 3]! + margin)];
  };
  for (let j = 0; j < index.buildingCount; j++) {
    const [x0, z0, x1, z1] = range(index.order[j]!);
    for (let z = z0; z <= z1; z++) for (let x = x0; x <= x1; x++) start[z * nx + x + 1]!++;
  }
  for (let c = 0; c < nx * nz; c++) start[c + 1]! += start[c]!;
  const items = new Uint32Array(start[nx * nz]!);
  const fill = start.slice(0, nx * nz);
  for (let j = 0; j < index.buildingCount; j++) {
    const i = index.order[j]!;
    const [x0, z0, x1, z1] = range(i);
    for (let z = z0; z <= z1; z++) for (let x = x0; x <= x1; x++) items[fill[z * nx + x]!++] = i;
  }
  return { cell, originX, originZ, nx, nz, start, items, index, margin };
}

/**
 * The height of the tallest building that stands at a ground place (its margin included), or 0 where none stands:
 * what an eye has to be above to pass there.
 */
export function roofAt(grid: CollisionGrid, x: number, z: number): number {
  const ix = Math.floor((x - grid.originX) / grid.cell);
  const iz = Math.floor((z - grid.originZ) / grid.cell);
  if (ix < 0 || iz < 0 || ix >= grid.nx || iz >= grid.nz) return 0;
  const { lot, height } = grid.index.city;
  const m = grid.margin;
  const c = iz * grid.nx + ix;
  let top = 0;
  for (let k = grid.start[c]!; k < grid.start[c + 1]!; k++) {
    const i = grid.items[k]!;
    const o = i * 4;
    if (x < lot[o]! - m || x > lot[o]! + lot[o + 2]! + m || z < lot[o + 1]! - m || z > lot[o + 1]! + lot[o + 3]! + m) continue;
    top = Math.max(top, height[i]! + m);
  }
  return top;
}

/**
 * Pushes `position` out of any building it is inside of (including the margin), by the shortest way:
 * through the nearest wall or up through the roof. Returns true if the position changed.
 */
export function pushOut(grid: CollisionGrid, position: Vec3): boolean {
  const ix = Math.floor((position[0] - grid.originX) / grid.cell);
  const iz = Math.floor((position[2] - grid.originZ) / grid.cell);
  if (ix < 0 || iz < 0 || ix >= grid.nx || iz >= grid.nz) return false;
  const { lot, height } = grid.index.city;
  const m = grid.margin;
  const c = iz * grid.nx + ix;
  let changed = false;
  for (let k = grid.start[c]!; k < grid.start[c + 1]!; k++) {
    const i = grid.items[k]!;
    const o = i * 4;
    const top = height[i]! + m;
    if (position[1] >= top) continue;
    const hw = lot[o + 2]! / 2 + m;
    const hd = lot[o + 3]! / 2 + m;
    const cx = lot[o]! + lot[o + 2]! / 2;
    const cz = lot[o + 1]! + lot[o + 3]! / 2;
    const lx = position[0] - cx;
    const lz = position[2] - cz;
    const ex = hw - Math.abs(lx);
    const ez = hd - Math.abs(lz);
    if (ex <= 0 || ez <= 0) continue;
    const ey = top - position[1];
    if (ey <= ex && ey <= ez) position[1] = top;
    else if (ex <= ez) position[0] = cx + (lx < 0 ? -hw : hw);
    else position[2] = cz + (lz < 0 ? -hd : hd);
    changed = true;
  }
  return changed;
}
