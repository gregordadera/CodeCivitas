/**
 * What a growth moves, by the plan: the cost of the lots that move when a lot grows to the south, the north or the
 * east (`moveCost`), up the line of its parents. The parts that make room choose the cheapest way by these.
 */

import { RimSide } from "./landscape.js";
import { findFreeSpot, overlaps, type Box } from "./pack.js";
import { gapOf, moveCost, stripAt } from "./layout-common.js";
import type { PassState } from "./layout-state.js";

/** The costs of a pass (`passCosts`). */
export type PassCosts = ReturnType<typeof passCosts>;

export function passCosts(state: PassState) {
  const { h, index, planRim, padAt, planBox, planOf, room, plannedItem, roomSouth, nodesIn, plannedDepth } = state;
  /**
   * The cost of the lots that move, by the plan, when `mine` (the planned lot of child `self` of group p, or of its building field
   * for -1) grows `grow` metres to the south, as `reconcile` carries it: the siblings in its way and everything in them
   * move south, and where the content of p grows past its planned depth, p grows (one lot) and the same follows for p
   * among its own siblings. An estimate for choosing between strips and making room (`reconcileField`). Where the
   * grown child is no heavier than what it pushes and finds free land in p as planned, `reconcile` may move it there
   * instead (the lighter side): then its own lots move and nothing above (before, the push was
   * counted). Free land south (the land for new districts of a city, a gap) takes the growth without a move. Every lot
   * that moves counts by how far it moves too (`moveCost`), and the cheapest way is taken, as
   * `reconcile` takes it.
   */
  const growthCost = (p: number, self: number, mine: Box, grow: number): number => {
    const gap = gapOf(h.kind[p]!);
    const tight = Math.ceil(gap / 2);
    const others: { box: Box; nodes: number; weight: number }[] = [];
    for (const c of h.children[p]!) {
      if (c === self) continue;
      const node = planOf(c);
      const box = node >= 0 ? plannedItem(node, room(c)) : null;
      if (box) others.push({ box, nodes: nodesIn(c), weight: h.typeEnd[c]! - h.typeStart[c]! });
    }
    if (self >= 0 && h.types[p]!.length > 0) {
      const at = index!.fieldAt.get(planOf(p));
      const box = at !== undefined ? planBox(index!.plan.fields, at) : null;
      if (box) others.push({ box, nodes: h.types[p]!.length, weight: h.types[p]!.length });
    }
    const d = mine.d + grow;
    const pushed = new Set<{ box: Box; nodes: number; weight: number }>();
    let shift = 0;
    for (const o of others) {
      if (!overlaps(o.box, mine.x, mine.z, mine.w, d, tight)) continue;
      pushed.add(o);
      shift = Math.max(shift, mine.z + d + gap - o.box.z);
    }
    for (let grew = pushed.size > 0; grew; ) {
      grew = false;
      for (const o of others) {
        if (pushed.has(o)) continue;
        for (const m of pushed) {
          if (!overlaps(o.box, m.box.x, m.box.z + shift, m.box.w, m.box.d, tight)) continue;
          pushed.add(o);
          grew = true;
          break;
        }
      }
    }
    let nodes = 0;
    let weight = 0;
    let bottom = mine.z + d;
    for (const m of pushed) {
      nodes += m.nodes;
      weight += m.weight;
      bottom = Math.max(bottom, m.box.z + shift + m.box.d);
    }
    const depth = plannedDepth(p);
    const own = p > 0 && depth >= 0 ? plannedItem(planOf(p), room(p)) : null;
    /** Lots that move up the line when the content of p reaches down to `low`. */
    const up = (low: number): number => (p === 0 || depth < 0 || low <= depth ? 0 : own ? 1 + growthCost(h.parent[p]!, p, own, low - depth) : 1);
    const push = moveCost(nodes, shift) + up(bottom);
    if (pushed.size === 0) return push;
    // As `reconcile` decides: the cheapest of free land in p (for the lighter side), a strip in the south of p (for the
    // lighter side where p has room there, else inside the land) and the push, each by the lots it moves and how far.
    const mineNodes = self >= 0 ? nodesIn(self) : h.types[p]!.length;
    const lighter = (self >= 0 ? h.typeEnd[self]! - h.typeStart[self]! : h.types[p]!.length) <= weight;
    let best = push;
    if (depth >= 0 && ((lighter && gap + d <= roomSouth[p]!) || p > 0)) {
      const width = plannedWidth(p);
      const x = width >= 0 ? stripAt(mine.x, mine.w, width) : 0;
      best = Math.min(best, moveCost(mineNodes, Math.hypot(mine.x - x, depth + gap - mine.z)) + up(depth + gap + d));
    }
    if (lighter) {
      const width = plannedWidth(p);
      const boxes = others.map((o) => o.box);
      const spot = width >= 0 && depth >= 0 ? findFreeSpot(boxes, width, depth, mine.w, d, gap, { x: mine.x + mine.w / 2, z: mine.z + mine.d / 2 }) : null;
      if (spot) best = Math.min(best, moveCost(mineNodes, Math.hypot(spot.x - mine.x, spot.z - mine.z)));
    }
    return best;
  };
  /**
   * The same as `growthCost` for growth to the north, as `reconcile` carries it: `mine` grows `grow` metres to the north
   * and keeps its content where it is; the siblings in its way and everything in them move north, and where the content
   * of p reaches past its northern border, p grows to the north (one lot) and the same follows among its own siblings.
   * `Infinity` where the land itself would have to grow north (everything would move).
   */
  const northCost = (p: number, self: number, mine: Box, grow: number): number => {
    const gap = gapOf(h.kind[p]!);
    const tight = Math.ceil(gap / 2);
    const others: { box: Box; nodes: number }[] = [];
    for (const c of h.children[p]!) {
      if (c === self) continue;
      const node = planOf(c);
      const box = node >= 0 ? plannedItem(node, room(c)) : null;
      if (box) others.push({ box, nodes: nodesIn(c) });
    }
    if (self >= 0 && h.types[p]!.length > 0) {
      const at = index!.fieldAt.get(planOf(p));
      const box = at !== undefined ? planBox(index!.plan.fields, at) : null;
      if (box) others.push({ box, nodes: h.types[p]!.length });
    }
    const z = mine.z - grow;
    const pushed = new Set<{ box: Box; nodes: number }>();
    let shift = 0;
    for (const o of others) {
      if (!overlaps(o.box, mine.x, z, mine.w, mine.d + grow, tight)) continue;
      pushed.add(o);
      shift = Math.max(shift, o.box.z + o.box.d + gap - z);
    }
    for (let grew = pushed.size > 0; grew; ) {
      grew = false;
      for (const o of others) {
        if (pushed.has(o)) continue;
        for (const m of pushed) {
          if (!overlaps(o.box, m.box.x, m.box.z - shift, m.box.w, m.box.d, tight)) continue;
          pushed.add(o);
          grew = true;
          break;
        }
      }
    }
    let cost = 0;
    let top = z;
    for (const m of pushed) {
      cost += moveCost(m.nodes, shift);
      top = Math.min(top, m.box.z - shift);
    }
    if (top >= 0) return cost;
    if (p === 0) return Infinity;
    const own = plannedItem(planOf(p), room(p));
    return own ? cost + 1 + northCost(h.parent[p]!, p, own, -top) : Infinity;
  };
  /** Width of the content area of group g as planned, or -1. */
  const plannedWidth = (g: number): number => {
    const node = planOf(g);
    const lot = node >= 0 ? planBox(index!.plan.rects, node * 4) : null;
    return lot ? lot.w - padAt(g, RimSide.West, planRim) - padAt(g, RimSide.East, planRim) : -1;
  };
  /**
   * The cost of the lots that move, by the plan, when `mine` (as for `growthCost`) grows `grow` metres to the east, as `reconcile`
   * carries it, or `Infinity` where that is not clear: a grown child stays at its corner and its parent widens with it
   * (one lot each) where the content grows past its planned width. With the `weight` of the grown child (its
   * buildings), the lighter siblings in its way give way and take the free land nearest their lots (`findFreeSpot`, as
   * `reconcile` does): all their lots move. So at every level up the line, a parent that widens with the weight of all
   * its buildings (before, only on the first level). Without a weight, or where they are not lighter
   * or find no free land, anything in the way is `Infinity` (`reconcile` does not push siblings east). A lot that gives
   * way counts by how far it goes (`moveCost`), as in `growthCost` and `northCost`.
   */
  const eastCost = (p: number, self: number, mine: Box, grow: number, weight = -1): number => {
    const gap = gapOf(h.kind[p]!);
    const tight = Math.ceil(gap / 2);
    const w = mine.w + grow;
    const others: Box[] = [];
    const away: { box: Box; nodes: number }[] = [];
    let blocking = 0;
    for (const c of h.children[p]!) {
      if (c === self) continue;
      const node = planOf(c);
      const box = node >= 0 ? plannedItem(node, room(c)) : null;
      if (!box) continue;
      if (!overlaps(box, mine.x, mine.z, w, mine.d, tight)) others.push(box);
      else if (weight < 0) return Infinity;
      else {
        away.push({ box, nodes: nodesIn(c) });
        blocking += h.typeEnd[c]! - h.typeStart[c]!;
      }
    }
    if (self >= 0 && h.types[p]!.length > 0) {
      const at = index!.fieldAt.get(planOf(p));
      const box = at !== undefined ? planBox(index!.plan.fields, at) : null;
      if (box && overlaps(box, mine.x, mine.z, w, mine.d, tight)) return Infinity;
      if (box) others.push(box);
    }
    if (away.length > 0 && blocking >= weight) return Infinity;
    const width = plannedWidth(p);
    let cost = 0;
    if (away.length > 0) {
      const depth = plannedDepth(p);
      if (width < 0 || depth < 0) return Infinity;
      const placed = [...others, { x: mine.x, z: mine.z, w, d: mine.d }];
      for (const { box, nodes } of away) {
        const spot = findFreeSpot(placed, Math.max(width, mine.x + w), depth, box.w, box.d, gap, { x: box.x + box.w / 2, z: box.z + box.d / 2 });
        if (!spot) return Infinity;
        placed.push({ ...spot, w: box.w, d: box.d });
        cost += moveCost(nodes, Math.hypot(spot.x - box.x, spot.z - box.z));
      }
    }
    if (p === 0 || width < 0 || mine.x + w <= width) return cost;
    const own = plannedItem(planOf(p), room(p));
    return own ? cost + 1 + eastCost(h.parent[p]!, p, own, mine.x + w - width, h.typeEnd[p]! - h.typeStart[p]!) : Infinity;
  };
  return { growthCost, northCost, eastCost };
}
