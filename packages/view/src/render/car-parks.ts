/**
 * Car parks: where the car park of a city lies, how large it is and where its cars stand. Pure logic on the
 * city package and the rectangles of its green, no DOM and no three.js.
 *
 * - **What it means** is decided by core (`carParks`): one parked car for every project that depends on the city. So
 *   the window and `look` judge alike.
 * - **Where:** on free land that is there anyway, never on land the layout would have to make. A city keeps a strip
 *   of building land (a meadow, `greens.ts`); the car park takes one end of it, always the same one (the east end of
 *   a strip that runs east-west, the south end of one that runs north-south), so it is found at the same corner of
 *   every city. It opens to the long side of the strip that lies nearer to the border of the city, where the ring
 *   road is. The meadow gets shorter by it. Never on a park of a district or on a square. The meadow of a special
 *   place is that place; only the market shares its meadow, and only where its city has no other meadow that holds
 *   a car park: the car park then takes the end of the meadow the market leaves free (`CAR_PARK.beside`), the
 *   market keeps its place and its size. A city without such land, or with too little of it, has no car park.
 * - **How large:** as many bays as cars, in rows on both sides of aisles that run in from the road. It takes at most
 *   `CAR_PARK.share` of its meadow and leaves it at least `CAR_PARK.rest` long; where the cars do not all fit, or
 *   are more than `CAR_PARK.cars`, the car park is full and the sign says the number.
 *
 * The ground is painted by the shader of the green (`three/town-shaders.ts`) from the rectangle alone: the measures
 * here are its measures. The cars are instances of the life layer (`scatter.ts`).
 */

import { carParks, type CityPackage, type SpecialKind } from "@codecivitas/core";

export const CAR_PARK = {
  /** A bay: its width along the aisle and its depth. */
  bay: 2.6,
  depth: 5,
  /** Width of an aisle between two rows. */
  aisle: 6,
  /** From the side of the road to the first bay, and from the last bay to the far edge. */
  apron: 1.6,
  end: 0.9,
  /** Free strip along the two other edges. */
  margin: 0.6,
  /** Most cars on one car park. */
  cars: 40,
  /** A car park takes at most this share of the long side of its meadow … */
  share: 0.4,
  /** … and leaves the meadow at least this long. */
  rest: 24,
  /** What is left of the end of the meadow beside the car park stays green from this width on. */
  verge: 3,
  /** A car park is at most this many times as deep as it is wide, where the land allows. */
  slim: 1.25,
  /** Green kept between a car park and the special place whose meadow it shares, so the two read as two places. */
  beside: 4,
} as const;

/**
 * The special places that share the end of their meadow with the car park of their city. Only the market: its city
 * is the one most projects depend on, so it is the one whose car park says most, and a car park beside a market
 * says the same thing twice (how many depend on it, and that it is more than on any other). The other places stand
 * for a benchmark, a test or a sample project, which hardly anything depends on.
 */
export const CAR_PARK_HOSTS: readonly SpecialKind[] = ["market"];

/** Width of two rows with their aisle. */
export const CAR_PARK_MODULE = 2 * CAR_PARK.depth + CAR_PARK.aisle;

/** Colours of the ground of a car park, by day and at night. */
export const CAR_PARK_COLORS = {
  /** Asphalt, a little darker and cooler than the street, so the lot reads as an area from above. */
  asphalt: { day: "#8f959d", night: "#2b3037" },
  line: { day: "#f1efe8", night: "#8f96a0" },
  /** The field with the P at the entrance, and the sign. */
  sign: { day: "#2f6fc0", night: "#2a4f86" },
} as const;

/** Side of a rectangle: 0 north (towards -z), 1 east (+x), 2 south (+z), 3 west (-x). */
export type Side = 0 | 1 | 2 | 3;

/** The rows of a car park. */
export interface CarParkPlan {
  /** Pairs of rows with an aisle between them. */
  modules: number;
  /** Bays in one row. */
  perRow: number;
  /** Cars that stand on it: the wanted number, or fewer where they do not fit. */
  cars: number;
  /** Extent along the side of the road, and from the road inwards. */
  along: number;
  inward: number;
}

/**
 * The smallest car park for `count` cars with at most `maxAlong` metres along the road and `maxInward` metres in from
 * it, or null where not even one pair of rows with one bay each fits. The fewest pairs of rows that hold the cars
 * without the lot becoming a slot; where `count` cars do not fit, the largest car park that does, full.
 */
export function carParkPlan(count: number, maxAlong: number, maxInward: number): CarParkPlan | null {
  if (!(count > 0)) return null;
  const maxModules = Math.floor((maxAlong - 2 * CAR_PARK.margin + 1e-6) / CAR_PARK_MODULE);
  const maxPerRow = Math.floor((maxInward - CAR_PARK.apron - CAR_PARK.end + 1e-6) / CAR_PARK.bay);
  if (maxModules < 1 || maxPerRow < 1) return null;
  const want = Math.min(count, CAR_PARK.cars);
  const along = (m: number): number => m * CAR_PARK_MODULE + 2 * CAR_PARK.margin;
  const inward = (r: number): number => CAR_PARK.apron + r * CAR_PARK.bay + CAR_PARK.end;
  // The fewest pairs of rows that hold all cars in a lot that is not a slot: at most `CAR_PARK.slim` times as deep
  // as it is wide. Where the cars do not fit at all, every pair of rows that does.
  let modules = maxModules;
  for (let m = 1; m <= maxModules; m++) {
    const r = Math.ceil(want / (2 * m));
    if (r <= maxPerRow && (inward(r) <= CAR_PARK.slim * along(m) || m === maxModules)) {
      modules = m;
      break;
    }
  }
  const perRow = Math.min(maxPerRow, Math.ceil(want / (2 * modules)));
  return {
    modules,
    perRow,
    cars: Math.min(want, 2 * modules * perRow),
    along: along(modules),
    inward: inward(perRow),
  };
}

/** The rows of a car park that covers `along` × `inward` metres, as the shader reads them from its rectangle. */
export function planOfSize(along: number, inward: number): { modules: number; perRow: number } {
  return {
    modules: Math.max(1, Math.round((along - 2 * CAR_PARK.margin) / CAR_PARK_MODULE)),
    perRow: Math.max(1, Math.round((inward - CAR_PARK.apron - CAR_PARK.end) / CAR_PARK.bay)),
  };
}

export interface CarParkSite {
  /** The city it belongs to. */
  node: number;
  /** Projects that depend on the city (`carParks` of core). */
  count: number;
  /** Cars that stand on it: `count`, or fewer where the car park is full. */
  cars: number;
  /** What it covers. */
  x0: number;
  z0: number;
  x1: number;
  z1: number;
  /** The side its aisles open to. */
  side: Side;
  modules: number;
  perRow: number;
  /**
   * The rectangle of the green it lies on, where it shares the meadow of a special place: that meadow stays whole
   * under it. Absent for a car park that took the end of a free meadow.
   */
  host?: number;
}

/** A rectangle of the green as the car parks need it. */
export interface CarParkMeadow {
  x: number;
  z: number;
  w: number;
  d: number;
}

/** What a car park does to the meadow it lies on. */
export interface CarParkCut {
  site: CarParkSite;
  /** The meadow without the end the car park took. */
  meadow: CarParkMeadow;
  /** What is left of that end beside the car park and stays green, or null. */
  verge: CarParkMeadow | null;
}

/**
 * The car park of city `node` for `count` cars at the end of `meadow`, or null where it does not fit. `lot` is the lot
 * of the city (x, z, width, depth): the car park opens to the long side of the meadow that lies nearer to its border.
 * `endwise` turns it: the aisles then open to the end of the strip (the other draft; the product does not use it).
 * `keep` metres of the long side, from its low end, are not for the car park: what stands on the meadow reaches that
 * far (`keepBeside`).
 */
export function cutCarPark(node: number, count: number, meadow: CarParkMeadow, lot: readonly [number, number, number, number], endwise = false, keep = 0): CarParkCut | null {
  const alongX = meadow.w >= meadow.d;
  const long = alongX ? meadow.w : meadow.d;
  const short = alongX ? meadow.d : meadow.w;
  const room = Math.min(long * CAR_PARK.share, long - Math.max(CAR_PARK.rest, keep));
  const plan = endwise ? carParkPlan(count, short, room) : carParkPlan(count, room, short);
  if (!plan) return null;
  /** How much of the long side the car park takes, and how much of the short side. */
  const take = endwise ? plan.inward : plan.along;
  const across = endwise ? plan.along : plan.inward;
  // The long side nearer to the border of the city: for a strip along x its north or its south side.
  const before = alongX ? meadow.z - lot[1] : meadow.x - lot[0];
  const after = alongX ? lot[1] + lot[3] - (meadow.z + meadow.d) : lot[0] + lot[2] - (meadow.x + meadow.w);
  const low = before < after;
  const side: Side = endwise ? (alongX ? 1 : 2) : alongX ? (low ? 0 : 2) : low ? 3 : 1;
  // In the frame of the strip: `u` along it (the car park at its high end), `v` across it.
  const u0 = long - take;
  const v0 = low ? 0 : short - across;
  const world = (u: number, v: number, lu: number, lv: number): CarParkMeadow => (alongX ? { x: meadow.x + u, z: meadow.z + v, w: lu, d: lv } : { x: meadow.x + v, z: meadow.z + u, w: lv, d: lu });
  const r = world(u0, v0, take, across);
  const left = short - across;
  return {
    site: { node, count, cars: plan.cars, x0: r.x, z0: r.z, x1: r.x + r.w, z1: r.z + r.d, side, modules: plan.modules, perRow: plan.perRow },
    meadow: world(0, 0, u0, short),
    verge: left >= CAR_PARK.verge ? world(u0, low ? across : 0, take, left) : null,
  };
}

/**
 * How much of the long side of `meadow`, from its low end, a car park leaves to what stands on it and covers
 * (x0, z0)–(x1, z1): up to its far edge and `CAR_PARK.beside` metres of green beyond (`keep` of `cutCarPark`).
 */
export function keepBeside(meadow: CarParkMeadow, stand: { x1: number; z1: number }): number {
  return (meadow.w >= meadow.d ? stand.x1 - meadow.x : stand.z1 - meadow.z) + CAR_PARK.beside;
}

/**
 * The car park of city `node` on the land it has: at the end of its largest free meadow (`free`) where that holds
 * one; else on the end of the meadow of its market (`host`) that the market leaves free (`keep`, `keepBeside`);
 * else none. `beside` says which: a free meadow is cut, the meadow of the market stays whole under the car park.
 */
export function chooseCarPark(node: number, count: number, lot: readonly [number, number, number, number], free: CarParkMeadow | null, host: { meadow: CarParkMeadow; keep: number } | null, endwise = false): (CarParkCut & { beside: boolean }) | null {
  const cut = free ? cutCarPark(node, count, free, lot, endwise) : null;
  if (cut) return { ...cut, beside: false };
  const shared = host ? cutCarPark(node, count, host.meadow, lot, endwise, host.keep) : null;
  return shared ? { ...shared, beside: true } : null;
}

/** A bay of a car park: the middle of the car on it, and the heading of a car that stands nose in. */
export interface CarParkBay {
  x: number;
  z: number;
  heading: number;
}

/**
 * The bays of a car park, row by row from the first aisle on, each row from the road inwards. A car on a bay looks
 * away from its aisle (nose in); turn it by π for one that was backed in.
 */
export function carParkBays(site: CarParkSite): CarParkBay[] {
  const out: CarParkBay[] = [];
  for (let m = 0; m < site.modules; m++) {
    for (const row of [0, 1] as const) {
      const s = CAR_PARK.margin + m * CAR_PARK_MODULE + (row === 0 ? CAR_PARK.depth / 2 : CAR_PARK_MODULE - CAR_PARK.depth / 2);
      for (let k = 0; k < site.perRow; k++) {
        const t = CAR_PARK.apron + (k + 0.5) * CAR_PARK.bay;
        const [x, z] = lotPoint(site, s, t);
        // Along the side of the road `s` grows with x (north, south) or with z (east, west): nose in looks down `s`
        // in the first row and up `s` in the second. Heading 0 looks towards +z, π/2 towards +x.
        const up = site.side === 0 || site.side === 2 ? Math.PI / 2 : 0;
        out.push({ x, z, heading: row === 0 ? up + Math.PI : up });
      }
    }
  }
  return out;
}

/** A point of a car park on the ground: `s` metres along the side of the road, `t` metres in from it. */
export function lotPoint(site: CarParkSite, s: number, t: number): [number, number] {
  if (site.side === 0) return [site.x0 + s, site.z0 + t];
  if (site.side === 2) return [site.x0 + s, site.z1 - t];
  if (site.side === 1) return [site.x1 - t, site.z0 + s];
  return [site.x0 + t, site.z0 + s];
}

/** The middle of the mouth of every aisle on the side of the road, for a sign or a lamp beside it. */
export function carParkMouths(site: CarParkSite): [number, number][] {
  return Array.from({ length: site.modules }, (_, m) => lotPoint(site, CAR_PARK.margin + m * CAR_PARK_MODULE + CAR_PARK_MODULE / 2, 0));
}

/** The car park at a point on the ground, as an index into the sites, or -1. */
export function carParkAt(sites: readonly CarParkSite[], x: number, z: number): number {
  return sites.findIndex((s) => x >= s.x0 && x <= s.x1 && z >= s.z0 && z <= s.z1);
}

/** Per city node the number of cars its car park wants (`carParks` of core), for `greens.ts`. */
export function carParkCounts(city: CityPackage): Map<number, number> {
  return new Map(carParks(city).map((p) => [p.node, p.count]));
}
