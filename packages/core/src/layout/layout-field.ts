/**
 * The buildings of a district: its building field carried forward from the plan (`reconcileField`), or packed
 * fresh with its plaza and its skyline, then the places the zoning asks for.
 */

import { TypeFlag } from "../normalize.js";
import { Occupancy, overlaps, packField, YARD_AFTER_MAX, YARD_BEFORE_MAX, yardAfter, yardBefore, type Box, type Size } from "./pack.js";
import { LAYOUT } from "./params.js";
import { planChildren, planNode } from "./plan.js";
import { placeInField, placeSkylineInField, PlaceWant } from "./zoning-pack.js";
import { isWhole, moveCost, plazaSide } from "./layout-common.js";
import type { PassCosts } from "./layout-costs.js";
import { makeRoomIn } from "./layout-make-room.js";
import type { PassState } from "./layout-state.js";

/** Key of a lot (x, z) a search remembers: both whole metres, 0 or more and far below 2^25, so x * LOT_KEY + z is one. */
const LOT_KEY = 1 << 25;

/**
 * At most this many buildings of a field give way to a new one that fits nowhere (`reconcileField`), and only if that
 * moves fewer lots than the strip it would otherwise get.
 */
const MAKE_ROOM_MAX = 6;

export function passFields(state: PassState, costs: PassCosts) {
  const { derived, options, h, types, index, report, typeId, zonedTypes, footprint, bx, bz, vacant, plazaOf, northField, planBox, grownNorth, roomEast } = state;
  const { growthCost, eastCost, northCost } = costs;

  // --- building fields ---------------------------------------------------------------------------------

  /**
   * Carries a building field forward from the plan: planned lots are kept, every other building takes the
   * free lot closest to its old lot or to its alphabetical neighbour. A building that is too large for any
   * free lot gets a strip added in the south of the field where that moves nothing, else one in the east on free land
   * of the district, else a few buildings of the field make room for it (`makeRoom`) where that moves fewer lots than
   * the strip in the south would (`growthCost`) and than the strip in the east would where the district widens
   * (`eastCost`: the groups around it widen on free land, lighter districts beside the field give way) and than the
   * strip in the north would (`northCost`), else the cheapest of those three strips (ties: south, east, north). A strip
   * in the north moves every lot of the field as much further from its northern border (`north` in the result), so the
   * buildings keep their place and the field grows north. Returns `null` if the district is full, that is if not even
   * the smallest regular lot is free any more; the district is then laid out again (rule 6).
   */
  const reconcileField = (g: number, node: number, list: number[], sizes: Int32Array, lx: Int32Array, lz: Int32Array, planned: Size): (Size & { north: number }) | null => {
    const n = list.length;
    // Streets between buildings follow their footprints (`STREETS`): each building keeps its yard (`Occupancy`).
    const yb = yardBefore;
    const ya = yardAfter;
    let width = planned.w;
    let depth = planned.d;
    let occupancy = new Occupancy(width, depth);
    // The plaza of the district stays free while the district is carried forward (`CityPlan.plazas`).
    let plaza: Box | null = null;
    const plazaAt = index!.plazaAt.get(node);
    if (plazaAt !== undefined) {
      const p = index!.plan.plazas!;
      const [px, pz, pw, pd] = [p[plazaAt]!, p[plazaAt + 1]!, p[plazaAt + 2]!, p[plazaAt + 3]!];
      if (isWhole(px, pz, pw, pd) && px >= 0 && pz >= 0 && pw > 0 && pd > 0 && px + pw <= width && pz + pd <= depth) {
        plaza = { x: px, z: pz, w: pw, d: pd };
        occupancy.markRect(px, pz, px + pw, pz + pd);
      }
    }
    const done = new Uint8Array(n);
    const oldX = new Int32Array(n);
    const oldZ = new Int32Array(n);
    const oldSize = new Int32Array(n);
    const placed: number[] = [];
    const pending: number[] = [];
    const rects = index!.plan.rects;
    const districtId = h.id[g]!;
    for (let k = 0; k < n; k++) {
      const node = planNode(index!, typeId(list[k]!), districtId);
      if (node >= 0) {
        const px = rects[node * 4]!;
        const pz = rects[node * 4 + 1]!;
        const ps = rects[node * 4 + 2]!;
        if (isWhole(px, pz, ps)) {
          // Kept where its yard is free: lots of a plan of this metric always are, the yards never overlap.
          if (ps === sizes[k] && occupancy.isFree(px, pz, ps)) {
            occupancy.mark(px, pz, ps);
            lx[k] = px;
            lz[k] = pz;
            done[k] = 1;
            placed.push(k);
            continue;
          }
          oldX[k] = px;
          oldZ[k] = pz;
          oldSize[k] = ps;
        }
      }
      pending.push(k);
    }
    if (placed.length === 0) return null;
    /** Metres the field grew to the north (`north`): every lot in it lies as much further south of its border. */
    let northward = 0;

    /**
     * The lots tried for a square of side s, per side: the six along every placed building (`seen` of `placed` so far),
     * without those found taken. A lot found taken stays taken while buildings are only added: the field only grows to
     * the east and south and keeps its cells, so the cells in its window stay. Only buildings that make room
     * (`makeRoom`) free land and move lots, and then all of this is forgotten (`forgetLots`). Lots west or north of
     * the field never come inside.
     */
    const tried = new Map<number, { x: number[]; z: number[]; seen: number; known: Set<number> }>();
    const forgetLots = (): void => tried.clear();

    /**
     * Free lot for a square of side s closest to the centre (cx, cz) / 2, or `null`: of the lots along the placed
     * buildings and the corner of the field, the free one with the least (cost, z, x). The order in which lots are
     * looked at does not matter, so the lots found taken in an earlier search are not looked at again (`tried`): in a
     * full district of thousands, most lots are taken, and a search would otherwise look at each of them again.
     */
    const search = (s: number, cx: number, cz: number): { x: number; z: number } | null => {
      let bestX = -1;
      let bestZ = -1;
      let bestCost = Infinity;
      /** False if the lot is taken for good (and may be forgotten), else true. */
      const consider = (x: number, z: number): boolean => {
        if (!occupancy.inside(x, z, s)) return x >= 0 && z >= 0;
        const dx = 2 * x + s - cx;
        const dz = 2 * z + s - cz;
        const cost = dx * dx + dz * dz;
        if (cost > bestCost || (cost === bestCost && (z > bestZ || (z === bestZ && x >= bestX)))) return true;
        if (!occupancy.isFree(x, z, s)) return false;
        bestX = x;
        bestZ = z;
        bestCost = cost;
        return true;
      };
      let lots = tried.get(s);
      if (!lots) {
        lots = { x: [], z: [], seen: 0, known: new Set<number>() };
        tried.set(s, lots);
      }
      const { x: tx, z: tz, known } = lots;
      let kept = 0;
      for (let i = 0; i < tx.length; i++) {
        const x = tx[i]!;
        const z = tz[i]!;
        if (!consider(x, z)) {
          known.delete(x * LOT_KEY + z);
          continue;
        }
        tx[kept] = x;
        tz[kept] = z;
        kept++;
      }
      tx.length = kept;
      tz.length = kept;
      // A lot along two buildings comes up twice; it is looked at once (`known`, the lots in `tx`/`tz`).
      const keep = (x: number, z: number): void => {
        const key = x * LOT_KEY + z;
        if (known.has(key) || !consider(x, z)) return;
        known.add(key);
        tx.push(x);
        tz.push(z);
      };
      for (let p = lots.seen; p < placed.length; p++) {
        const j = placed[p]!;
        const jx = lx[j]!;
        const jz = lz[j]!;
        const js = sizes[j]!;
        const after = js + ya(js) + yb(s);
        const before = ya(s) + yb(js) + s;
        keep(jx + after, jz);
        keep(jx, jz + after);
        keep(jx - before, jz);
        keep(jx, jz - before);
        keep(jx + after, jz + js - s);
        keep(jx + js - s, jz + after);
      }
      lots.seen = placed.length;
      consider(0, 0);
      return bestX < 0 ? null : { x: bestX, z: bestZ };
    };

    /**
     * The field grew (`Occupancy.resized`): every placed building takes its yard again. A yard is cut off where it
     * reaches beyond the field (`Occupancy.mark`), and the land it reached onto may now lie inside: left free, a
     * building placed there later would stand closer than its street (`STREETS`), and the next layout with this plan
     * would move it. Call it with the lots as they are in the grown field. Taking cells only adds to what is taken, so
     * the lots found taken (`tried`) stay taken.
     */
    const markPlacedAgain = (): void => {
      for (const j of placed) occupancy.mark(lx[j]!, lz[j]!, sizes[j]!);
    };

    /** Room for a square of side s that fits nowhere, in the field as it is now (`makeRoomIn`). */
    const makeRoom = (s: number, cx: number, cz: number, max: number) => makeRoomIn({ occupancy, placed, lx, lz, sizes, width, depth, plaza }, s, cx, cz, max);

    for (const k of pending) {
      const s = sizes[k]!;
      // Preferred centre (doubled, to stay in whole numbers): the old lot, else the alphabetical neighbour.
      let cx: number;
      let cz: number;
      let spot: { x: number; z: number } | null = null;
      if (oldSize[k]! > 0) {
        cx = 2 * oldX[k]! + oldSize[k]!;
        cz = 2 * oldZ[k]! + oldSize[k]!;
        // A building that changed its size class keeps its corner if the new footprint fits there.
        if (occupancy.isFree(oldX[k]!, oldZ[k]!, s)) spot = { x: oldX[k]!, z: oldZ[k]! };
      } else {
        let j = k - 1;
        while (j >= 0 && !done[j]) j--;
        if (j < 0) for (j = k + 1; j < n && !done[j]; j++);
        cx = 2 * lx[j]! + sizes[j]!;
        cz = 2 * lz[j]! + sizes[j]!;
      }
      spot ??= search(s, cx, cz);
      // A lot that covers a brownfield of the same footprint takes the brownfield itself: with streets by footprint, the
      // nearest free lot can lie a metre beside the lot a removed class left.
      if (spot) {
        const known = index!.plan.vacant;
        for (const at of index!.vacantAt.get(node) ?? []) {
          const [bx, bz, bs] = [known![at]!, known![at + 1]! + northward, known![at + 2]!];
          if (bs !== s || (bx === spot.x && bz === spot.z) || !overlaps({ x: bx, z: bz, w: bs, d: bs }, spot.x, spot.z, s, s, 0)) continue;
          if (isWhole(bx, bz) && occupancy.isFree(bx, bz, s)) {
            spot = { x: bx, z: bz };
            break;
          }
        }
      }
      if (!spot) {
        if (!search(LAYOUT.minFreeLot, cx, cz)) return null;
        // Only this building is too large. A strip for it in the south of the field moves nothing where the land
        // below is free; where it would push neighbours south (districts below the field, and further up), a few
        // buildings of this field make room instead, if that moves fewer lots.
        const at = index!.fieldAt.get(node);
        const box = at !== undefined ? planBox(index!.plan.fields, at) : null;
        // A strip in the east or south lies the widest street from everything in the field; one in the north as well.
        const gap = YARD_AFTER_MAX + yb(s);
        const pushes = box ? growthCost(g, -1, box, Math.max(0, depth + gap + s - box.d)) : 0;
        const east = pushes > 0 && box && s <= depth ? roomEast(g, box) >= width - box.w + gap + s : false;
        // Else the district may still grow east where nothing stands in the way at any level: only it and the groups
        // around it widen (`eastCost`), where the strip in the south would push neighbours.
        const wider = !east && pushes > 1 && box && s <= depth ? eastCost(g, -1, box, width - box.w + gap + s, n) : Infinity;
        // Or it grows north where that moves fewer lots (`northCost`): a strip in the north, the field and everything
        // in it keep their place, its neighbours in the north and further up move north, or nothing where there is
        // free land. The box of the field as it grew north so far, as `reconcile` will see it.
        const northBox = box && grownNorth(box, northward);
        const northGap = ya(s) + YARD_BEFORE_MAX;
        const up = !east && pushes > 0 && northBox ? northCost(g, -1, northBox, northGap + s) : Infinity;
        // Fewer buildings than the other ways move lots, and cheaper by how far they move (`moveCost`).
        const below = (cost: number): number => Math.ceil(cost) - 1;
        let room = pushes > 1 && !east ? makeRoom(s, cx, cz, Math.min(MAKE_ROOM_MAX, below(pushes), below(wider), below(up))) : null;
        if (room && room.moves.reduce((sum, [j, x, z]) => sum + moveCost(1, Math.hypot(x - lx[j]!, z - lz[j]!)), 0) >= Math.min(pushes, wider, up)) room = null;
        if (!room && up < pushes && up < wider) {
          // A strip in the north of the field: everything in it moves as much further south of its border.
          const k = northGap + s;
          forgetLots();
          occupancy = occupancy.resized(Math.max(width, s), depth + k, k);
          for (const j of placed) lz[j]! += k;
          markPlacedAgain();
          for (let j = 0; j < n; j++) oldZ[j]! += k;
          if (plaza) plaza.z += k;
          cz += 2 * k;
          width = occupancy.width;
          depth = occupancy.depth;
          northward += k;
          spot = { x: Math.max(0, Math.min(width - s, Math.floor((cx - s) / 2))), z: 0 };
        } else if (east || (!room && wider < pushes)) {
          // A strip in the east of the field, on free land of the district, or of the groups that widen with it:
          // nothing moves.
          spot = { x: width + gap, z: Math.max(0, Math.min(depth - s, Math.floor((cz - s) / 2))) };
          occupancy = occupancy.resized(width + gap + s, depth);
          width = occupancy.width;
          markPlacedAgain();
        } else if (room) {
          // Land is freed and lots move: the lots found taken may be free now.
          forgetLots();
          for (const [j] of room.moves) occupancy.clear(lx[j]!, lz[j]!, sizes[j]!);
          for (const [j, x, z] of room.moves) {
            occupancy.mark(x, z, sizes[j]!);
            lx[j] = x;
            lz[j] = z;
          }
          spot = { x: room.x, z: room.z };
        } else {
          // Add a strip for it in the south. South is where a district can grow: its neighbours hang from the
          // northern edge of their row, and the city keeps its land there.
          const wide = Math.max(width, s);
          spot = { x: Math.max(0, Math.min(wide - s, Math.floor((cx - s) / 2))), z: depth + gap };
          occupancy = occupancy.resized(wide, depth + gap + s);
          width = occupancy.width;
          depth = occupancy.depth;
          markPlacedAgain();
        }
      }
      occupancy.mark(spot.x, spot.z, s);
      lx[k] = spot.x;
      lz[k] = spot.z;
      done[k] = 1;
      placed.push(k);
    }

    // Brownfields: lots whose building is gone, as long as nothing stands on them. Known ones are carried
    // forward, the lots of buildings that left this district since the plan was made are added.
    const lots: number[] = [];
    const leave = (x: number, z: number, s: number): void => {
      if (!isWhole(x, z, s) || s <= 0 || !occupancy.inside(x, z, s)) return;
      // Nothing stands on it: no lot and not the plaza (a yard may reach onto it, as the street did before).
      if (plaza && overlaps(plaza, x, z, s, s, 0)) return;
      for (const j of placed) if (overlaps({ x: lx[j]!, z: lz[j]!, w: sizes[j]!, d: sizes[j]! }, x, z, s, s, 0)) return;
      for (let k = 0; k < lots.length; k += 3) {
        if (x < lots[k]! + lots[k + 2]! && lots[k]! < x + s && z < lots[k + 1]! + lots[k + 2]! && lots[k + 1]! < z + s) return;
      }
      lots.push(x, z, s);
    };
    const known = index!.plan.vacant;
    for (const at of index!.vacantAt.get(node) ?? []) leave(known![at]!, known![at + 1]! + northward, known![at + 2]!);
    const here = new Set<string>();
    for (let k = 0; k < n; k++) here.add(typeId(list[k]!));
    for (const child of planChildren(index!, node)) {
      const id = index!.plan.ids[child]!;
      // Derived IDs (`~…`) are districts; everything else below a district is a building.
      if (id.startsWith("~") || here.has(id)) continue;
      leave(rects[child * 4]!, rects[child * 4 + 1]! + northward, rects[child * 4 + 2]!);
    }
    if (lots.length > 0) vacant[g] = lots;
    if (plaza) plazaOf[g] = plaza;
    return { w: width, d: depth, north: northward };
  };

  const layoutField = (g: number, node: number): Size => {
    const list = h.types[g]!;
    const n = list.length;
    const sizes = new Int32Array(n);
    for (let k = 0; k < n; k++) sizes[k] = footprint[list[k]!]!;
    const lx = new Int32Array(n);
    const lz = new Int32Array(n);
    let size: Size | null = null;
    northField[g] = 0;
    const offset = node >= 0 ? index!.fieldAt.get(node) : undefined;
    if (offset !== undefined) {
      const planned = planBox(index!.plan.fields, offset);
      const carried = planned && planned.w > 0 && planned.d > 0 ? reconcileField(g, node, list, sizes, lx, lz, { w: planned.w, d: planned.d }) : null;
      if (carried) {
        size = { w: carried.w, d: carried.d };
        northField[g] = carried.north;
      } else report.relaid.push(h.id[g]!);
    }
    if (size === null) {
      // Heights in lines (capped), as the buildings will stand: a district of many tall ones keeps its middle free.
      const heights = new Int32Array(n);
      let towers = 0;
      for (let k = 0; k < n; k++) {
        const t = list[k]!;
        if (options.generatedHeights === true || !(types.flags[t]! & TypeFlag.Generated)) heights[k] = Math.min(types.loc[t]!, derived.locCap);
        if (heights[k]! * (LAYOUT.heightAtCap / derived.locCap) >= LAYOUT.towerHeight) towers++;
      }
      const packed = packField(sizes, n, lx, lz, plazaSide(n, towers));
      size = { w: packed.w, d: packed.d };
      if (packed.plaza) plazaOf[g] = packed.plaza;
      // Without a plan, taller buildings take the more central lots of their footprint: around the plaza, if any.
      if ((!index || packed.plaza) && n > 1) placeSkylineInField(sizes, heights, n, lx, lz);
    }
    if (zonedTypes) {
      // Zoning: buildings at the square or at the edge trade lots with buildings of the same footprint.
      const want = new Uint8Array(n);
      for (let k = 0; k < n; k++) {
        const place = zonedTypes.get(typeId(list[k]!))?.place;
        want[k] = place === "square" ? PlaceWant.Square : place === "edge" ? PlaceWant.Edge : PlaceWant.Normal;
      }
      placeInField(sizes, n, lx, lz, want);
    }
    for (let k = 0; k < n; k++) {
      bx[list[k]!] = lx[k]!;
      bz[list[k]!] = lz[k]!;
    }
    return size;
  };
  return layoutField;
}
