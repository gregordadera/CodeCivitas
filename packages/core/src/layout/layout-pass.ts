/**
 * One layout of the city: the sizes and the relative positions bottom-up (fields, districts, cities, regions, land),
 * then the absolute positions top-down into the city package and the plan, then the landscape and the ways.
 */

import { NodeKind, type CityPackage } from "../city.js";
import type { Derived } from "../derive.js";
import { ProjectFlag } from "../normalize.js";
import { RimSide } from "./landscape.js";
import type { Size } from "./pack.js";
import { LAYOUT } from "./params.js";
import type { PlanIndex, PlannedWays } from "./plan.js";
import { gapOf, padOf, type Item, type LayoutOptions, type LayoutResult } from "./layout-common.js";
import { passArrange } from "./layout-arrange.js";
import { passCosts } from "./layout-costs.js";
import { emitCity } from "./layout-emit.js";
import { passFields } from "./layout-field.js";
import { passReconcile } from "./layout-reconcile.js";
import { passState } from "./layout-state.js";
import { layWays } from "./layout-ways.js";

export function layoutPass(
  derived: Derived,
  options: LayoutOptions,
  stage: CityPackage["stage"],
  index: PlanIndex | null,
  planRim: Uint8Array,
  rim: Uint8Array,
  planned: PlannedWays | null,
): { result: LayoutResult; groupOfNode: Map<number, number> } {
  const state = passState(derived, options, stage, index, planRim, rim);
  const costs = passCosts(state);
  const { arrange, arrangeBlocks, freshRanks } = passArrange(state, passReconcile(state, costs));
  const layoutField = passFields(state, costs);
  const { h, projects, groupCount, report, gw, gd, fw, fd, rankSum, cityCount, testCount, northField, padAt, planBox, planOf, grownNorth, itemOf } = state;

  // --- bottom-up: sizes and relative positions -----------------------------------------------------------
  for (let g = groupCount - 1; g >= 0; g--) {
    const kind = h.kind[g]!;
    const pad = padOf(kind);
    const node = planOf(g);
    let content: Size;
    if (kind === NodeKind.District) {
      if (stage === "site") continue;
      const items: Item[] = [];
      if (h.types[g]!.length > 0) {
        const field = layoutField(g, node);
        const offset = node >= 0 ? index!.fieldAt.get(node) : undefined;
        fw[g] = field.w;
        fd[g] = field.d;
        const plan = grownNorth(offset !== undefined ? planBox(index!.plan.fields, offset) : null, northField[g]!);
        items.push({ x: 0, z: 0, w: field.w, d: field.d, plan, group: -1, weight: h.types[g]!.length, done: false, evicted: false, north: plan ? northField[g]! : 0 });
      }
      for (const c of h.children[g]!) items.push(itemOf(c));
      content = arrangeBlocks(g, node, items, LAYOUT.districtGap, (pack) => pack());
    } else if (kind === NodeKind.City) {
      const p = h.project[g]!;
      rankSum[g] = derived.projectRank[p]!;
      cityCount[g] = 1;
      testCount[g] = projects.flags[p]! & ProjectFlag.Test ? 1 : 0;
      const items = stage === "site" ? [] : h.children[g]!.map(itemOf);
      const planned = node >= 0 ? planBox(index!.plan.rects, node * 4) : null;
      if (items.length === 0) {
        // Not analysed, without types, or the site stage: a plot. A known lot is kept.
        const side = (stage === "site" ? LAYOUT.sitePlot : LAYOUT.emptyCity) - 2 * pad;
        content = planned && planned.w >= 2 * pad && planned.d >= 2 * pad ? { w: planned.w - 2 * pad, d: planned.d - 2 * pad } : { w: side, d: side };
      } else {
        content = arrangeBlocks(g, node, items, LAYOUT.cityGap, (pack) => {
          const size = pack();
          // Building land for new districts, in the south of the city.
          return { w: size.w, d: size.d + Math.max(LAYOUT.cityReserveMin, Math.ceil(size.d * LAYOUT.cityReserve)) };
        });
      }
    } else {
      const items = h.children[g]!.map(itemOf);
      for (const c of h.children[g]!) {
        rankSum[g]! += rankSum[c]!;
        cityCount[g]! += cityCount[c]!;
        testCount[g]! += testCount[c]!;
      }
      content = arrange(g, node, items, gapOf(kind), () => freshRanks(g, items, gapOf(kind)));
    }
    gw[g] = content.w + padAt(g, RimSide.West) + padAt(g, RimSide.East);
    gd[g] = content.d + padAt(g, RimSide.North) + padAt(g, RimSide.South);
  }

  const emitted = emitCity(state);
  layWays(state, emitted, planned);
  const { city, plan, nodeOfGroup } = emitted;
  const groupOfNode = new Map<number, number>();
  for (let g = 0; g < groupCount; g++) if (nodeOfGroup[g]! >= 0) groupOfNode.set(nodeOfGroup[g]!, g);
  return { result: { city, plan, report }, groupOfNode };
}
