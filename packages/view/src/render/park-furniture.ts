/**
 * Park furniture: swings, slides, hoops, benches, fountains, huts, goals, the pavilion, rose arches,
 * poplars and planters, as instances sorted into cells like the life of the city (`scatter.ts`). Pure placement on
 * typed arrays, no GPU; `three/park-furniture.ts` draws them.
 *
 * Furniture stands still and means no more than the kind of its park (`park-kinds.ts`). It is fixed by the ID of the
 * district (or city) of its green, never by a clock or a random source.
 */

import type { CityPackage } from "@codecivitas/core";
import { DecorKind, type Greens } from "./greens.js";
import { ParkStyle } from "./park-kinds.js";
import {
  Furniture,
  furnitureSeed,
  parkFrame,
  parkFurniture,
  toWorld,
  worldHeading,
  type FurnitureSpot,
} from "./park-layout.js";
import { Collector, hashText, seeded, type Scatter } from "./scatter.js";

/** Per rectangle of the greens: its number among the parks and meadows of its owner (as the trees count them). */
export function greenNth(greens: Greens): Int32Array {
  const nth = new Int32Array(greens.count).fill(-1);
  const per = new Map<number, number>();
  for (let r = 0; r < greens.count; r++) {
    const kind = greens.kind[r];
    if (kind !== DecorKind.Park && kind !== DecorKind.Meadow) continue;
    const owner = greens.owner[r]!;
    const k = per.get(owner) ?? 0;
    per.set(owner, k + 1);
    nth[r] = k;
  }
  return nth;
}

function idOf(city: CityPackage, node: number): string {
  return city.strings[city.idRef[node]!] ?? String(node);
}

/** The furniture of rectangle `r` of the greens, in its park frame. `nth` from `greenNth`. */
export function furnitureOfGreen(city: CityPackage, greens: Greens, r: number, nth: number): FurnitureSpot[] {
  const kind = greens.kind[r];
  const style = greens.style[r] ?? 0;
  const w = greens.rect[r * 4 + 2]!;
  const d = greens.rect[r * 4 + 3]!;
  // A green without a size is taken by something else (a special place, `treeGreens`): nothing stands on it.
  if (!(w > 0 && d > 0)) return [];
  const hl = Math.max(w, d) / 2;
  const hs = Math.min(w, d) / 2;
  const rnd = seeded(hashText(furnitureSeed(idOf(city, greens.owner[r]!), nth)));
  if (kind === DecorKind.Park || style === ParkStyle.CityPark) return parkFurniture(style, hl, hs, rnd);
  if (kind === DecorKind.Meadow) {
    // A meadow of the city: one bench in its middle, looking south.
    return [{ model: Furniture.Bench, u: 0, v: 0, heading: 0, size: 1, color: [150, 112, 78], rank: 0 }];
  }
  return [];
}

/** All furniture of a city, sorted into cells of `cellSize` metres. The variant byte of `look` is the model. */
export function scatterFurniture(city: CityPackage, greens: Greens, cellSize = 120): Scatter {
  const out = new Collector();
  if (city.stage !== "full") return out.finish(city, cellSize);
  const nth = greenNth(greens);
  for (let r = 0; r < greens.count; r++) {
    if (nth[r]! < 0) continue;
    const frame = parkFrame(greens.rect[r * 4]!, greens.rect[r * 4 + 1]!, greens.rect[r * 4 + 2]!, greens.rect[r * 4 + 3]!);
    for (const f of furnitureOfGreen(city, greens, r, nth[r]!)) {
      const [x, z] = toWorld(frame, f.u, f.v);
      out.add(x, z, worldHeading(frame, f.heading), f.size, f.color, f.model, greens.owner[r]!, f.rank);
    }
  }
  return out.finish(city, cellSize);
}
