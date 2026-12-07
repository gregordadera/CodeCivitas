/**
 * The children of a group carried forward from the plan (`reconcile`): kept lots stay, grown ones push or move, new
 * ones take free land, and the group grows where it must.
 */

import { NodeKind } from "../city.js";
import { findFreeSpot, isFreeSpot, overlaps, type Size } from "./pack.js";
import { moveCost, stripAt, type Item } from "./layout-common.js";
import type { PassCosts } from "./layout-costs.js";
import type { PassState } from "./layout-state.js";

/** `reconcile` of a pass (`passReconcile`). */
export type Reconcile = ReturnType<typeof passReconcile>;

export function passReconcile(state: PassState, costs: PassCosts) {
  const { h, report, planOf, room, plannedItem, roomSouth, nodesIn, plannedDepth } = state;
  const { growthCost } = costs;

  // --- placing the children of a group ---------------------------------------------------------------

  /**
   * Carries the children of a group forward from the plan:
   * - A child with an unchanged lot stays.
   * - A child that changed size stays at its corner. If that pushes it over the border of the group, the
   *   group grows with it. If it grew to the south into its neighbours, they move south by the same amount.
   *   If it collides with neighbours in another way, the lighter side (fewer buildings) gives way.
   * - A child that grew to the north (`Item.north`: its content kept its place) keeps its southern border. Its
   *   neighbours in the way move north by the same amount, and where that reaches past the northern border, the
   *   group grows north too (`north` in the result; never the land), so that everything in it keeps its place.
   * - A new child, or one that gave way, takes free land next to its alphabetical neighbour or its old lot.
   *   Without free land the group is extended, districts to the south (where a city keeps its building
   *   land), other groups to the cheaper side.
   * Streets may narrow to half their width when something grows; new lots always keep the full street.
   * Returns `null` if the plan knows none of the children; the group is then laid out from scratch.
   */
  const reconcile = (g: number, items: Item[], planned: Size, gap: number): (Size & { north: number }) | null => {
    const tight = Math.ceil(gap / 2);
    let width = planned.w;
    let depth = planned.d;
    const placed: Item[] = [];
    /**
     * The group grows `k` metres to the north: everything in it moves as much further from its northern border, so it
     * keeps its place, and so does every planned lot not yet placed. Never the land: its border is where the world
     * begins, so everything would move.
     */
    let grown = 0;
    const growNorth = (k: number): void => {
      for (const item of items) {
        if (item.done) item.z += k;
        if (item.plan) item.plan.z += k;
      }
      depth += k;
      grown += k;
    };
    for (const item of items) {
      const p = item.plan;
      // A lot grown north is placed after all that stay, like one grown south, so it never takes their land.
      if (p && p.w === item.w && p.d === item.d && item.north === 0 && isFreeSpot(placed, width, depth, p.x, p.z, p.w, p.d, tight)) {
        item.x = p.x;
        item.z = p.z;
        item.done = true;
        placed.push(item);
      }
    }
    if (!items.some((item) => item.plan !== null)) return null;
    let extended = false;
    const queue = items.filter((item) => !item.done);
    for (let q = 0; q < queue.length; q++) {
      const item = queue[q]!;
      const p = item.plan;
      let spot: { x: number; z: number } | null = null;
      if (p && !item.evicted) {
        // Grown north past the border of the group: the group grows north with it (not the land).
        if (item.north > 0 && p.z < 0 && g > 0) growNorth(-p.z);
        const blockers = placed.filter((other) => overlaps(other, p.x, p.z, item.w, item.d, tight));
        let stays = blockers.length === 0;
        if (!stays && item.north > 0 && blockers.every((other) => other.z + other.d <= p.z + item.north)) {
          // Grown to the north into its neighbours: everything in its way moves north by the same amount, the mirror
          // of the push to the south below, and the group grows north where that reaches past its border. Chosen
          // where that moves fewer lots than growth to the south (`northCost`).
          let shift = 0;
          for (const other of blockers) shift = Math.max(shift, other.z + other.d + gap - p.z);
          const pushed = new Set(blockers);
          for (let grew = true; grew; ) {
            grew = false;
            for (const other of placed) {
              if (pushed.has(other)) continue;
              for (const member of pushed) {
                if (!overlaps(other, member.x, member.z - shift, member.w, member.d, tight)) continue;
                pushed.add(other);
                grew = true;
                break;
              }
            }
          }
          let top = 0;
          for (const member of pushed) top = Math.min(top, member.z - shift);
          if (top >= 0 || g > 0) {
            for (const member of pushed) member.z -= shift;
            if (top < 0) growNorth(-top);
            stays = true;
          }
        } else if (!stays && blockers.every((other) => other.z >= p.z + p.d)) {
          // Grown to the south: everything in its way moves south by the same amount, like lines below an
          // inserted line. The group grows only by that amount, which the building land further up can
          // usually take. If the grown child is the lighter side and there is free land for it, inside the
          // group or south of it, it moves there instead; so it does where that moves fewer lots than the push.
          let shift = 0;
          for (const other of blockers) shift = Math.max(shift, p.z + item.d + gap - other.z);
          const pushed = new Set(blockers);
          for (let grew = true; grew; ) {
            grew = false;
            for (const other of placed) {
              if (pushed.has(other)) continue;
              for (const member of pushed) {
                if (!overlaps(other, member.x, member.z + shift, member.w, member.d, tight)) continue;
                pushed.add(other);
                grew = true;
                break;
              }
            }
          }
          // Lots of the plan not placed yet (they changed size too) that lie in the way below: they move with the push
          // (before, only the placed ones did, and a waiting one then found its lot taken and was
          // moved to a strip of its own).
          const waiting = new Set<Item>();
          const below = (o: Item, x: number, z: number, w: number, d: number): boolean => overlaps({ x: o.plan!.x, z: o.plan!.z, w: o.w, d: o.d }, x, z, w, d, tight);
          for (let grew = true; grew; ) {
            grew = false;
            for (let k = q + 1; k < queue.length; k++) {
              const o = queue[k]!;
              if (o.done || !o.plan || o.evicted || o === item || waiting.has(o) || o.plan.z < p.z + p.d) continue;
              let hit = below(o, p.x, p.z, item.w, item.d);
              for (const member of pushed) if (!hit && below(o, member.x, member.z + shift, member.w, member.d)) hit = true;
              for (const member of waiting) if (!hit && below(o, member.plan!.x, member.plan!.z + shift, member.w, member.d)) hit = true;
              if (!hit) continue;
              waiting.add(o);
              grew = true;
            }
          }
          let pushedWeight = 0;
          for (const member of pushed) pushedWeight += member.weight;
          for (const member of waiting) pushedWeight += member.weight;
          // The cheapest of: the grown child moves to free land in the group (if it is the lighter side), to a strip
          // in the south of the group (the lighter side where the group has room there, else where the group may grow,
          // not the land), or its neighbours are pushed. Each by the lots it moves and how far (`moveCost`), and what
          // the growth of the group moves further up, by the plan (`growthCost`). Ties: free land, strip, push; between
          // strip and push the strip only for the lighter side (before, the lighter side always moved
          // where it found land, however far, and the heavier one by the number of lots alone).
          const lighter = item.weight <= pushedWeight;
          const own = g > 0 && planOf(g) >= 0 ? plannedItem(planOf(g), room(g)) : null;
          const planned = g > 0 ? plannedDepth(g) : -1;
          const upLine = own !== null && planned >= 0;
          const up = (bottom: number): number => (upLine && bottom > planned ? 1 + growthCost(h.parent[g]!, g, own!, bottom - planned) : 0);
          const nodesOf = (it: Item): number => (it.group >= 0 ? nodesIn(it.group) : h.types[g]!.length);
          let pushedNodes = 0;
          let bottom = depth;
          for (const member of pushed) {
            pushedNodes += nodesOf(member);
            bottom = Math.max(bottom, member.z + shift + member.d);
          }
          for (const member of waiting) {
            pushedNodes += nodesOf(member);
            bottom = Math.max(bottom, member.plan!.z + shift + member.d);
          }
          const free = lighter ? findFreeSpot(placed, width, depth, item.w, item.d, gap, { x: p.x + p.w / 2, z: p.z + p.d / 2 }) : null;
          const freeCost = free ? moveCost(nodesOf(item), Math.hypot(free.x - p.x, free.z - p.z)) : Infinity;
          const stripFits = (lighter && gap + item.d <= roomSouth[g]!) || upLine;
          // The strip lies straight south of the lot where the group is wide enough (before, at its
          // western border): the child moves down its own column, not across the group.
          const stripX = stripAt(p.x, item.w, width);
          const stripCost = stripFits ? moveCost(nodesOf(item), Math.hypot(p.x - stripX, depth + gap - p.z)) + up(depth + gap + item.d) : Infinity;
          const pushCost = moveCost(pushedNodes, shift) + up(bottom);
          if (free && freeCost <= stripCost && freeCost <= pushCost) spot = free;
          else if (stripFits && (stripCost < pushCost || (lighter && stripCost === pushCost))) {
            spot = { x: stripX, z: depth + gap };
            width = Math.max(width, stripX + item.w);
            depth += gap + item.d;
            extended = true;
          }
          if (!spot) {
            for (const member of pushed) {
              member.z += shift;
              if (member.z + member.d > depth) {
                depth = member.z + member.d;
                extended = true;
              }
            }
            for (const member of waiting) {
              member.plan!.z += shift;
              if (member.plan!.z + member.d > depth) {
                depth = member.plan!.z + member.d;
                extended = true;
              }
            }
            stays = true;
          }
        } else if (!stays) {
          let blocking = 0;
          for (const other of blockers) blocking += other.weight;
          if (blocking < item.weight) {
            for (const other of blockers) {
              placed.splice(placed.indexOf(other), 1);
              other.done = false;
              other.evicted = true;
              queue.push(other);
            }
            stays = true;
          }
        }
        if (stays && (p.z >= 0 || item.north === 0)) {
          spot = p;
          if (p.x + item.w > width || p.z + item.d > depth) {
            width = Math.max(width, p.x + item.w);
            depth = Math.max(depth, p.z + item.d);
            extended = true;
          }
        }
      }
      if (!spot) {
        let near: { x: number; z: number } | null = null;
        if (p) near = { x: p.x + p.w / 2, z: p.z + p.d / 2 };
        else {
          const i = items.indexOf(item);
          let j = i - 1;
          while (j >= 0 && !items[j]!.done) j--;
          if (j < 0) for (j = i + 1; j < items.length && !items[j]!.done; j++);
          const neighbour = items[j];
          if (neighbour) near = { x: neighbour.x + neighbour.w / 2, z: neighbour.z + neighbour.d / 2 };
        }
        spot = findFreeSpot(placed, width, depth, item.w, item.d, gap, near);
      }
      if (!spot) {
        const east = { w: width + gap + item.w, d: Math.max(depth, item.d) };
        const south = { w: Math.max(width, item.w), d: depth + gap + item.d };
        if (h.kind[g] !== NodeKind.District && east.w * east.d < south.w * south.d) {
          spot = { x: width + gap, z: 0 };
          width = east.w;
          depth = east.d;
        } else {
          // A lot of the plan straight south of where it was, a new one at the western border.
          spot = { x: p ? stripAt(p.x, item.w, width) : 0, z: depth + gap };
          width = Math.max(south.w, spot.x + item.w);
          depth = south.d;
        }
        extended = true;
      }
      item.x = spot.x;
      item.z = spot.z;
      item.done = true;
      placed.push(item);
    }
    if (extended || grown > 0) report.extended.push(h.id[g]!);
    return { w: width, d: depth, north: grown };
  };
  return reconcile;
}
