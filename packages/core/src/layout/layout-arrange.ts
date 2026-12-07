/**
 * The children of a group placed: carried forward from the plan (`reconcile`) and fitted, or packed fresh, in blocks
 * (districts, by their rings when zoned) or by rank (cities and regions, a region refitted for its parent).
 */

import { NodeKind } from "../city.js";
import { ZONE_RINGS } from "../zoning.js";
import { RimSide } from "./landscape.js";
import { packBlocks, packRanks, type RankItem, type Refit, type Size } from "./pack.js";
import { LAYOUT } from "./params.js";
import { packAround, packRings } from "./zoning-pack.js";
import { gapOf, type Item } from "./layout-common.js";
import type { Reconcile } from "./layout-reconcile.js";
import type { PassState } from "./layout-state.js";

export function passArrange(state: PassState, reconcile: Reconcile) {
  const { h, index, planRim, padAt, groupCount, zonedDistricts, ringForm, gx, gz, gw, gd, fx, fz, rankSum, cityCount, testCount, planBox, planOf, room, north } = state;

  /**
   * The content area of a district or a city carried forward from the plan (`size`), fitted to its children where one
   * of them came out smaller than planned: a child that was laid out again (its rings changed, or it was full) and
   * packs tighter now. The group keeps its north-western corner and its children keep their lots; only the free land
   * east and south of them goes, down to what a fresh layout leaves (a city keeps its building land in the south,
   * `cityReserve`). Its siblings do not move: a smaller lot stays at its corner, and the parent keeps its own size
   * unless it is a district or city whose child came out smaller in turn. A group none of whose children came out
   * smaller keeps its size, whatever it holds: free land a group already has is never taken away by itself, so a
   * plan stays as it is until something is laid out again.
   */
  const fitted = (g: number, items: readonly Item[], size: Size): Size => {
    const kind = h.kind[g]!;
    if (kind !== NodeKind.District && kind !== NodeKind.City) return size;
    if (!items.some((item) => item.plan && (item.w < item.plan.w || item.d < item.plan.d))) return size;
    let w = 0;
    let d = 0;
    for (const item of items) {
      w = Math.max(w, item.x + item.w);
      d = Math.max(d, item.z + item.d);
    }
    if (kind === NodeKind.City) d += Math.max(LAYOUT.cityReserveMin, Math.ceil(d * LAYOUT.cityReserve));
    return { w: Math.min(size.w, w), d: Math.min(size.d, d) };
  };

  /** Size of the content area of group g after placing `items`; writes the positions back. */
  const arrange = (g: number, node: number, items: Item[], gap: number, fresh: () => Size, keeps?: () => boolean): Size => {
    let size: Size | null = null;
    let grown = 0;
    if (node >= 0) {
      // The content area as planned: the lot without the pads the plan was made with.
      const padX = padAt(g, RimSide.West, planRim) + padAt(g, RimSide.East, planRim);
      const padZ = padAt(g, RimSide.North, planRim) + padAt(g, RimSide.South, planRim);
      const lot = planBox(index!.plan.rects, node * 4);
      const carried = lot && lot.w >= padX && lot.d >= padZ ? reconcile(g, items, { w: lot.w - padX, d: lot.d - padZ }, gap) : null;
      if (carried) {
        size = { w: carried.w, d: carried.d };
        grown = carried.north;
      }
    }
    // Zoning: lots kept from the plan that no longer follow the rings of the districts are laid out again.
    if (size && keeps && !keeps()) size = null;
    if (size) size = fitted(g, items, size);
    north[g] = size ? grown : 0;
    size ??= fresh();
    for (const item of items) {
      if (item.group < 0) {
        fx[g] = item.x;
        fz[g] = item.z;
      } else {
        gx[item.group] = item.x + room(item.group);
        gz[item.group] = item.z + room(item.group);
      }
    }
    return size;
  };

  const freshBlocks = (items: Item[], gap: number): Size => {
    const n = items.length;
    const w = items.map((i) => i.w);
    const d = items.map((i) => i.d);
    const x = new Array<number>(n).fill(0);
    const z = new Array<number>(n).fill(0);
    const size = packBlocks(w, d, n, gap, LAYOUT.blockAspect, x, z);
    items.forEach((item, i) => {
      item.x = x[i]!;
      item.z = z[i]!;
    });
    return size;
  };

  /** Rings of the districts among `items` (`ZONE_RINGS` index, -1 for none), or null if none has one. */
  const ringsOf = (items: readonly Item[]): Int8Array | null => {
    if (!zonedDistricts) return null;
    const rings = new Int8Array(items.length).fill(-1);
    let any = false;
    items.forEach((item, k) => {
      const ring = item.group >= 0 ? zonedDistricts.get(h.id[item.group]!) : undefined;
      if (ring !== undefined) {
        rings[k] = ZONE_RINGS.indexOf(ring);
        any = true;
      }
    });
    return any ? rings : null;
  };

  const freshRings = (items: Item[], gap: number, rings: Int8Array): Size => {
    const n = items.length;
    const x = new Array<number>(n).fill(0);
    const z = new Array<number>(n).fill(0);
    const pack = ringForm === "bands" ? packRings : packAround;
    const size = pack(items.map((i) => i.w), items.map((i) => i.d), n, rings, gap, LAYOUT.blockAspect, x, z);
    items.forEach((item, i) => {
      item.x = x[i]!;
      item.z = z[i]!;
    });
    return size;
  };

  /**
   * True if the plan laid these items out with the rings they have now (`CityPlan.rings`; without a ring, or new, is
   * the middle). Only then are their lots kept: a changed ring lays the group out once again, as when surveyed anew,
   * and afterwards it keeps its lots however they grow.
   */
  const ringsAsPlanned = (items: readonly Item[], rings: Int8Array): boolean => {
    for (let k = 0; k < items.length; k++) {
      const item = items[k]!;
      const now = rings[k]! < 0 ? 1 : rings[k]!;
      const node = item.group >= 0 && item.plan ? planOf(item.group) : -1;
      const then = node >= 0 ? (index!.ringAt.get(node) ?? 1) : 1;
      if (now !== then) return false;
    }
    return true;
  };

  /** Districts in blocks, by their rings when the zoning gives any (core inside, edge outside; `ringForm`). */
  const arrangeBlocks = (g: number, node: number, items: Item[], gap: number, fresh: (pack: () => Size) => Size): Size => {
    const rings = ringsOf(items);
    if (!rings) return arrange(g, node, items, gap, () => fresh(() => freshBlocks(items, gap)));
    return arrange(g, node, items, gap, () => fresh(() => freshRings(items, gap, rings)), () => ringsAsPlanned(items, rings));
  };

  /**
   * The children of a region or of the land laid out fresh (`freshRanks`), by group: such a region can take another
   * shape for its parent (`refitRegion`). Unset for one carried forward from the plan.
   */
  const freshChildren: (Item[] | undefined)[] = new Array<Item[] | undefined>(groupCount);
  const rankZone = (g: number): number => (cityCount[g]! > 0 && testCount[g] === cityCount[g] ? 1 : 0);
  const rankedOf = (items: readonly Item[]): { sorted: Item[]; ranked: RankItem[] } => {
    // `items` are alphabetical; the sort is stable, so equal ranks stay alphabetical.
    const sorted = [...items].sort((a, b) => rankZone(a.group) - rankZone(b.group) || rankSum[a.group]! * cityCount[b.group]! - rankSum[b.group]! * cityCount[a.group]!);
    const ranked: RankItem[] = sorted.map((i) => ({ w: i.w, d: i.d, zone: rankZone(i.group), rankSum: rankSum[i.group]!, rankCount: Math.max(1, cityCount[i.group]!) }));
    return { sorted, ranked };
  };

  /**
   * A region laid out fresh, packed once more for the shape its parent wants (`Refit`): its lot is its content with its
   * pads and its room around it. `keep` makes it the region's: its children's lots and its size.
   */
  const refitRegion = (c: number): Refit | undefined => {
    const children = freshChildren[c];
    if (!children || h.kind[c] !== NodeKind.Region) return undefined;
    const padX = padAt(c, RimSide.West) + padAt(c, RimSide.East);
    const padZ = padAt(c, RimSide.North) + padAt(c, RimSide.South);
    const m = room(c);
    return (outer) => {
      const { sorted, ranked } = rankedOf(children);
      const x = new Array<number>(sorted.length).fill(0);
      const z = new Array<number>(sorted.length).fill(0);
      const size = packRanks(ranked, gapOf(h.kind[c]!), x, z, {
        score: (w, d) => outer.score(w + padX + 2 * m, d + padZ + 2 * m),
        area: outer.area,
        widths: outer.widths.map((w) => w - padX - 2 * m),
      });
      return {
        size: { w: size.w + padX + 2 * m, d: size.d + padZ + 2 * m },
        keep: () => {
          sorted.forEach((item, i) => {
            item.x = x[i]!;
            item.z = z[i]!;
            gx[item.group] = item.x + room(item.group);
            gz[item.group] = item.z + room(item.group);
          });
          gw[c] = size.w + padX;
          gd[c] = size.d + padZ;
        },
      };
    };
  };

  const freshRanks = (g: number, items: Item[], gap: number): Size => {
    const { sorted, ranked } = rankedOf(items);
    sorted.forEach((item, i) => {
      const refit = item.group >= 0 ? refitRegion(item.group) : undefined;
      if (refit) ranked[i]!.refit = refit;
    });
    const x = new Array<number>(sorted.length).fill(0);
    const z = new Array<number>(sorted.length).fill(0);
    const size = packRanks(ranked, gap, x, z);
    sorted.forEach((item, i) => {
      item.x = x[i]!;
      item.z = z[i]!;
      // A child region that took another shape for this group (`refitRegion`).
      item.w = ranked[i]!.w;
      item.d = ranked[i]!.d;
    });
    freshChildren[g] = items;
    return size;
  };
  return { arrange, arrangeBlocks, freshRanks };
}
