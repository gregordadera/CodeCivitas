/**
 * Measures of the city. All lengths are whole metres, so every coordinate is an integer and survives the
 * round trip through `Float32Array` and JSON unchanged.
 *
 * `LAYOUT_METRIC` names this set of measures and rules. A saved city plan made with another metric is
 * ignored, because its lots would not fit the new rules. Bump it whenever a value or a packing rule changes that the
 * lots of an old plan would not fit. A rule that only packs a fresh layout otherwise keeps it, so old plans stay as
 * they are: rings around a middle, the shape of the land and of regions.
 *
 * - ccl-1: the first measures (streets only between cities and regions).
 * - ccl-2: landscape: forest between cities, water around regions, mountains and coast around the land;
 *   wider borders and a margin per city or region by how little it has to do with its neighbours.
 * - ccl-3: a dry shore beyond the water around every region in a region or in the land (`shore`), so the ways between
 *   regions that fill their parent run on land along the rivers and cross the water only straight.
 * - ccl-4: a wider shore along the inner border of a region or the land (`rim`), only on a side where a way runs along
 *   a river there; the plan keeps the sides (`CityPlan.rims`).
 * - ccl-5: wider streets between buildings; in a fresh field, taller buildings take the more central compatible lots.
 * - ccl-6: the street between two buildings grows with their footprints (`STREETS`, at least 7 m), a wider street between
 *   a district's field and its sub-districts (`districtGap`), and a square in the middle of a district of many tall
 *   buildings (`plaza`, kept in `CityPlan.plazas`).
 */

export const LAYOUT_METRIC = "ccl-6";

/** Edge length of the square footprint per size class. */
export const FOOTPRINTS = [4, 6, 8, 11, 15, 20] as const;

/**
 * The street a building of each size class (as `FOOTPRINTS`) wants to its neighbours in its district: larger buildings
 * stand further apart, so a street between two high blocks does not read as a gap. Each building keeps a yard of half
 * its street around its lot, the west and north half rounded down, the east and south half up (`yardBefore`,
 * `yardAfter` in `pack.ts`); two yards never overlap. So two buildings of the same class have exactly their street
 * between them, two of different classes about the mean of both (to the metre, by which one lies west or north).
 *
 * Why these widths: 6 m for all (ccl-5) read as 4 m from the street, where canopies, porticos and awnings reach up to
 * 2 m into it; the narrowest street is now 7 m, one more than before, and the widest, between two of the largest
 * buildings (20 m footprint, the tallest towers), 12 m. Steps of a metre, never narrower for a larger class.
 */
export const STREETS = [7, 7, 8, 9, 10, 12] as const;

export const LAYOUT = {
  /**
   * Gaps between the children of a group, by the kind of the group. Inside a city and a district they
   * are streets. Between the children of a region and of the land they are landscape (`landscape.ts`): the gap
   * plus the margins of both neighbours is forest (around cities) or water (around regions); between two regions
   * lies their shore as well (`shore`). Both are even, so the half of a gap that belongs to each neighbour is whole.
   *
   * Why these widths: a forest needs room for a few rows of trees and a road through it, about 20 m; a river must
   * be wider than the forest so a region reads as the larger border, and a bridge over it as a real bridge.
   *
   * `buildingGap` is the narrowest street between two buildings of a district (`STREETS[0]`); the street between two
   * buildings depends on both their footprints (`STREETS`). `districtGap` with `districtPad` makes the street between
   * the field of a district and a sub-district 8 m, and between two sub-districts 10 m: never narrower than the
   * narrowest street inside a field.
   */
  buildingGap: 7,
  districtGap: 6,
  /** Between the districts of a city: a street. */
  cityGap: 6,
  /** Between the children of a region: forest (cities) or water (regions), at least this wide. */
  regionGap: 20,
  /** Between the children of the land: forest or water, at least this wide. */
  landGap: 24,
  /**
   * Distance from the border of a group to its content. A region keeps half of its gap, so the forest around a
   * city at its border ends exactly at the border of the region (the river around a region there ends at its shore).
   * The land keeps half of its gap and the mountains.
   */
  districtPad: 2,
  cityPad: 5,
  regionPad: 10,
  landPad: 12 + 32,

  /**
   * Margin around a city or region inside its parent, by how much of its dependencies (both directions) go to its
   * neighbours (the other children of the same parent): at least `marginShare[0]`: none, at least
   * `marginShare[1]`: the middle margin, less (or nothing at all): the widest. So two cities that work closely
   * together have a forest of `regionGap` between them, two that have nothing to do with each other one of
   * `regionGap + 2 * 8`, at most 36 m (20 to 40 m). Steps, not a smooth width: a dependency more or less
   * does not change it. A child without neighbours gets none. Kept in the plan, so the forest does not change
   * width until the city is surveyed again.
   */
  margins: [0, 4, 8],
  marginShare: [0.5, 0.125],
  /**
   * Dry land beyond the water belt of every region that lies in a region or in the land: the region is packed with
   * this much more room around it, the belt keeps its width. So two neighbouring regions have a shore of twice this
   * between their rivers, and along the inner border of their parent one of this width, between their river and the
   * river of the parent. Without it, regions that fill their parent leave no land between them, and a way from one
   * region to another that is not its neighbour runs along a river for kilometres. On the shore it runs over land and
   * crosses each river straight. Cities need none: a forest is land. Twice this holds a way of 8 m (100 to 999 code
   * locations) with its clearance on both sides. It costs every such region twice this in width and in depth,
   * wherever it lies.
   */
  shore: 6,
  /**
   * More dry land along the inner border of a region or of the land (at the foot of the mountains), on one side, where a
   * way runs there along the river of a region that lies at that side (`rimsWanted` in `landscape.ts`): the content of
   * the group moves this far from that side. With it the shore there is twice `shore`, as between two neighbouring
   * regions, and holds the widest way (10 m) with its clearance to the river. Only the sides that need it get it, so a
   * city whose ways do not run along its borders stays as it was. Kept in the plan (`CityPlan.rims`).
   */
  rim: 6,
  /** Width of the mountains on three sides of the land and of the coast on the fourth (south). */
  mountainWidth: 32,

  /**
   * Width of a crossing (road, bridge) by the code locations of its connection: 4 m, and 2 m more for every factor
   * of ten, at most 10 m (1 to 9 locations: 4 m, 10 to 99: 6 m, 100 to 999: 8 m, more: 10 m). A footbridge is 2 m.
   */
  crossingWidth: 4,
  crossingWidthMax: 10,
  footbridgeWidth: 2,
  /** A water crossing with fewer code locations than this, and the only one between its two sides, is a ferry. */
  ferryBelow: 10,
  /** Free space between a crossing and a third city it passes. */
  crossingClearance: 2,

  /**
   * Building land per district: share of the building field kept free as one piece, measured with
   * `reserveShare`. `reserve` is the target, the other two the accepted range.
   */
  reserve: 0.2,
  reserveMin: 0.15,
  reserveMax: 0.25,
  /**
   * The building land of a district is at least one lot of this footprint wide, even if that exceeds the
   * range. With the third footprint, nineteen of twenty new classes fit without the district growing.
   */
  minFreeLot: FOOTPRINTS[2],
  /**
   * Building land per city, a strip in the south: share of the built depth, and a minimum. The minimum is
   * deep enough for a small district around the largest footprint, so a growing district finds room in its
   * city and the city itself can stay as it is.
   */
  cityReserve: 0.2,
  cityReserveMin: 28,

  /**
   * A square in the middle of a district of many tall buildings (the user's wish): a freshly packed field keeps
   * a lot of `plazaSides` free near its middle, and the tall buildings take the lots around it (`placeSkylineInField`),
   * so the centre of a quarter of high blocks stays open and can be found from above. The view shows it as a park
   * (`greens.ts`). A building counts as tall from `towerHeight` metres (as in building codes, where a high-rise begins at
   * about 22 m); a district gets the square when at least `plazaTowers` of its buildings are tall and they are at least
   * `plazaShare` of them: four can stand around it, and a quarter of tall buildings make the skyline of the district.
   * The side of the square grows with the district: `plazaSides[k]` below `plazaSteps[k]` buildings, the last one above.
   * The plan keeps it (`CityPlan.plazas`): no new building takes it while the district is carried forward.
   */
  towerHeight: 22,
  plazaTowers: 4,
  plazaShare: 0.25,
  plazaSides: [FOOTPRINTS[3], FOOTPRINTS[4], FOOTPRINTS[5]],
  plazaSteps: [40, 160],

  /** Width to depth of a freshly packed building field, of a group of districts and of the land. */
  fieldAspect: 1.4,
  blockAspect: 1.3,
  landAspect: 1.3,
  /**
   * Cities and regions by rank (`packRanks`): what the skyline form (ranks share the land) costs more than the strict
   * form (a band per rank) per zone, and what a test zone in the east costs more than one in the north, in the units
   * of the packing score (land per area of the items, plus half the miss of `landAspect`). So the strict form and the
   * tests in the north stay unless the other saves about this share of the land (measured on
   * generated and real solutions; the strict form alone made a land of long dependency chains a strip of 1 : 2.5).
   */
  rankSkylineCost: 0.05,
  testsEastCost: 0.15,

  /** Side of a city without content (not analysed, or no types). */
  emptyCity: 32,
  /** Side of a staked-out plot in the `site` stage, before the model is there. */
  sitePlot: 64,

  /** Height of a building at the height cap, and of the lowest building. */
  heightAtCap: 60,
  minHeight: 1.5,
} as const;

/**
 * Measures of the land beyond the solution (`layout/abroad.ts`): the harbour south of the coast, the neighbour
 * countries behind the mountains in the west and north, the border crossings through the mountains. Abroad lies
 * outside the lot of the land and changes no lot of the city, so these values are not part of `LAYOUT_METRIC`: a plan
 * stays valid when they change, and a city without anything abroad is the same as before.
 */
export const ABROAD = {
  /**
   * Side of the lot of a package in the harbour by the number of types in the projects that use it: below
   * `packageSteps[0]` types the first size, below `packageSteps[1]` the second, and so on (a factor of four each).
   * Up to `containerMax` it is a stack of containers, above a warehouse.
   */
  packageSizes: [4, 6, 8, 11, 15, 20],
  packageSteps: [10, 40, 160, 640, 2560],
  containerMax: 6,
  /** Street between two lots of a row, road between two rows, border of the harbour. */
  packageGap: 3,
  rowGap: 6,
  harbourPad: 4,
  /** Width to depth the harbour aims for (it lies along the coast); never wider than the land. */
  harbourAspect: 3,
  harbourMinWidth: 24,
  harbourMinDepth: 16,

  /** Open valley between the foot of the mountains (the edge of the land) and the neighbour countries. */
  valley: 16,
  /** Side of the plot of a city in fog (a project outside the solution); its size is unknown, so all are alike. */
  fogCity: 32,
  fogGap: 8,
  countryPad: 8,
  /** Between two neighbour countries on the same side. */
  countryGap: 16,
  /** Width of a pass through the mountains: the road and its clearance on both sides; passes keep `passGap` apart. */
  passWidth: 8,
  passGap: 8,
  /** Width of a road from a city to its border crossing, and of a path where a road does not fit. */
  roadWidth: 4,
  pathWidth: 2,
  /** At most this many roads to the border; first one per crossing, then the second, and so on. */
  roadsMax: 200,
} as const;
