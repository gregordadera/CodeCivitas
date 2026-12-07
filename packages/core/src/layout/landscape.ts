/**
 * Geometry of the landscape (`../landscape.ts`): the areas on the borders and the ways across them. Pure geometry on
 * the laid-out city package and whole metres; the layout decides the widths, these modules only draw them.
 *
 * Areas:
 * - A belt around every child of the land and of every region, as wide as its margin plus half the gap of its parent:
 *   forest around a city, water around a region. Two cities at the closest distance the layout allows touch, so
 *   their belts form one forest; two regions keep a dry shore between their rivers (`LAYOUT.shore`). Four strips per
 *   belt: north and south over the full width, west and east in between.
 * - The pad of the land beyond the belts: mountains on three sides, coast in the south.
 *
 * Crossings: for every requested connection the two sides it crosses between (the children of the lowest group that
 * holds both cities) and a way from the edge of one to the edge of the other. The way is the cheapest of a few
 * shapes, tried in this order: straight, one corner, two corners. It keeps clear of every other child of that group,
 * stays inside the group (inside the mountains for the land) and prefers to start and end in front of the two cities
 * themselves. Ways between the same two sides spread out: a candidate that lies on an earlier crossing of them costs
 * more. In a group with water only the stretches over water count, exactly as long as they are, so their bridges keep
 * apart while they may share a road on the shore, also where it passes the end of an earlier bridge. The candidates
 * include the places right beside the bridges laid so far, so a later bridge lands next to an earlier one instead of
 * at the far end of its side or along a river.
 *
 * A bridge crosses the water, it does not run along it: every metre with its deck in the water of the group (the belts
 * of the two sides included) costs four times a metre over land, so a way crosses each river straight and goes round
 * over land, and a way beside a river keeps its deck out of it. The layout leaves land for that: a dry shore beyond the
 * river of every region in a region or in the land (`LAYOUT.shore`), between two neighbouring regions and along the
 * inner border of their parent, and a wider one on a side of that border where a way runs along a river
 * (`LAYOUT.rim`, `rimsWanted`). A way between two regions crosses the river of the one, runs along the shore and
 * crosses the river of the other. The shapes with two corners try the lines on the shore next to the water; where
 * water is involved the cheapest of the shapes competes
 * with a search on a grid of lines (`gridRoute`), which finds ways with more corners. Where a way still has to run
 * along a river, the ways that do so share one deck: a metre on the centre line of an earlier way in the same group
 * costs less than fresh water.
 *
 * Kept ways: a way of the plan stays point for point while it holds (`wayHolds`: it still starts
 * and ends on the edges of its two sides, nothing new stands on it, it gets no wetter). The kept ways are taken first
 * and count as laid before every new one, so a new way may share their tracks and keeps off their bridges; only the
 * ways that no longer hold, and the new ones, are found as above. Before a way is laid anew, it is
 * tried where the children of its group took it when the group grew north (`PlannedCrossing.shift`), and mended at its
 * ends where a side grew over it or its edge moved off it (`repairWay`); every point between stays.
 *
 * The parts: `landscape-common.ts` (geometry and costs), `landscape-belts.ts` (areas, water belts, rims),
 * `landscape-route.ts` (the shapes with up to two corners), `landscape-grid.ts` (the search on a grid),
 * `landscape-refine.ts` (`straighten`, `shortcut`), `landscape-kept.ts` (the ways of the plan) and
 * `landscape-crossings.ts` (`layCrossings`).
 */

export { landscapeAreasOf, RimSide, rimsWanted, type Belt } from "./landscape-belts.js";
export { addTracks, emptyTracks, pathCost, wetMetres, type Rect, type Tracks } from "./landscape-common.js";
export { flowFlags, layCrossings, type CrossingRequest, type Crossings } from "./landscape-crossings.js";
export { gridRoute } from "./landscape-grid.js";
export { plannedWidths, REPAIR_REACH, repairWay, wayHolds, type PlannedCrossing, type PlannedWay } from "./landscape-kept.js";
export { shortcut, straighten } from "./landscape-refine.js";
export { candidatesInOrder, route } from "./landscape-route.js";
