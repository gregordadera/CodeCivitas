/**
 * Geometry of the land beyond the solution (`../abroad.ts`), on the finished lots of the city. Everything abroad lies
 * outside the lot of the land, on the sides that are free: the harbour in the south (beyond the coast), the neighbour
 * countries in the west and north (beyond the mountains). The east belongs to the airport: nothing abroad reaches
 * further east than the land. Only the passes through the mountains and the roads to them lie inside the land.
 *
 * - Harbour: one lot per package, most types first, in rows along the coast; about three times as wide as deep,
 *   never wider than the land, centred under it.
 * - Neighbour countries: one per folder beyond the solution, its projects as plots of the same size in a row along
 *   the mountains (more rows when the side is full). A country lies on the side nearer to the cities that refer to
 *   it, as near to them as the other countries allow. When both sides are full, the widest country gets another
 *   row; when every country is one plot wide, the two smallest are merged into "elsewhere".
 * - Border crossings: a pass through the mountains in front of the plot of its project, or for an unresolved
 *   reference in front of the cities that refer to it. Passes keep apart; the way beyond the pass crosses the valley
 *   to the country, sideways along the valley where the pass could not stand right in front of its plot.
 * - Roads: from every city that refers to a crossing to the inner end of its pass, the cheapest of the shapes the
 *   crossings between cities use (`route` in `landscape.ts`). It keeps clear of every city and region that does not
 *   hold the city, and of the mountains and the coast except its own pass; it avoids running over the water of
 *   another region where it can.
 *
 * Deterministic: integers throughout, every list sorted with a tie-break by key.
 */

import {
  countryOf,
  ELSEWHERE,
  type AbroadCountry,
  type AbroadGate,
  type AbroadInput,
  type AbroadPackage,
  type AbroadRect,
  type AbroadRoad,
  type AbroadSide,
  type CityAbroad,
} from "../abroad.js";
import type { CityPackage } from "../city.js";
import { Landscape, AREA_STRIDE } from "../landscape.js";
import {
  pathCost,
  plannedWidths,
  repairWay,
  route,
  shortcut,
  wayHolds,
  wetMetres,
  type PlannedWay,
  type Rect,
} from "./landscape.js";
import { ABROAD, LAYOUT } from "./params.js";

export interface AbroadPlacement {
  /** Node of the city of a project, by project ID; -1 if it has none. */
  nodeOf: (projectId: string) => number;
  /** Number of types of a project, by project ID. */
  typesOf: (projectId: string) => number;
}

/** A neighbour country as the plan keeps it (`CityPlan.countries`). */
export interface PlannedCountry {
  side: AbroadSide;
  /** Where it starts along its side: x in the north, z in the west. */
  start: number;
  /** The keys of its border crossings (`CityPlan.gates`) in the order of their plots. */
  order: string[];
}

/**
 * The roads abroad and the city plan (`CityPlan.ways`, `gates`, `passes`): `planned` gives the road the plan keeps from
 * a city (its node) to a border crossing (its key, `gateKeys`), `pass` where the plan has the pass of a border crossing,
 * and `layAbroad` fills the rest: the key of every gate, the road for the plan per road laid, and how many kept the road
 * of the plan. `country` where the plan has a neighbour country.
 */
export interface AbroadWays {
  planned?: (from: number, gate: string) => PlannedWay | null;
  /** The side and the centre of the pass of a border crossing along its side (x in the north, z in the west), by its key. */
  pass?: (gate: string) => { side: AbroadSide; centre: number } | null;
  /**
   * The side and the start along it (x in the north, z in the west) of the neighbour country the plan keys by one of its
   * border crossings (`CityPlan.countries`), by the key of that crossing.
   */
  country?: (gate: string) => PlannedCountry | null;
  /** Per gate of `CityAbroad.gates`: its key, `p|<project key>` for a project, `u|<reference key>` for an unresolved one. */
  gateKeys: string[];
  /** Per road of `CityAbroad.roads`. */
  ways: PlannedWay[];
  kept: number;
  /** Roads that kept the road of the plan mended at its ends (`repairWay`); counted apart from `kept`. */
  repaired?: number;
}

const ordinal = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);
/** How far beyond the city and its pass a road first looks for its way. */
const NEAR = 120;
/**
 * A road found in that box whose length, corners and water (`pathCost` without the anchors) exceed the distance between
 * city and pass by no more than this does not look in the whole land: a way there could save at most a few corners.
 */
const ROAD_SLACK = 100;

function rectOf(city: CityPackage, i: number): Rect {
  const o = i * 4;
  return { x0: city.lot[o]!, z0: city.lot[o + 1]!, x1: city.lot[o]! + city.lot[o + 2]!, z1: city.lot[o + 1]! + city.lot[o + 3]! };
}

const box = (x: number, z: number, w: number, d: number): AbroadRect => ({ x, z, w, d });

/**
 * Left edges for items of the given sizes in [lo, hi], in the given order and `gap` apart, each as near its wish
 * as the others allow; `null` if they do not fit.
 */
export function spread(wish: readonly number[], size: readonly number[], lo: number, hi: number, gap: number): number[] | null {
  const n = wish.length;
  let total = -gap;
  for (const s of size) total += s + gap;
  if (n > 0 && total > hi - lo) return null;
  const out = new Array<number>(n);
  let cursor = lo;
  for (let i = 0; i < n; i++) {
    out[i] = Math.max(Math.round(wish[i]!), cursor);
    cursor = out[i]! + size[i]! + gap;
  }
  let limit = hi;
  for (let i = n - 1; i >= 0; i--) {
    out[i] = Math.min(out[i]!, limit - size[i]!);
    limit = out[i]! - gap;
  }
  return out;
}

/** Size class of a package lot by the number of types that depend on it. */
export function packageSize(types: number): number {
  const steps = ABROAD.packageSteps;
  let i = 0;
  while (i < steps.length && types >= steps[i]!) i++;
  return ABROAD.packageSizes[i]!;
}

/**
 * The land beyond the solution for a laid-out city. With `ways`, a road the plan keeps (`ways.planned`) stays point for
 * point where it still holds (`wayHolds`), and `ways` gets what the plan keeps of this one.
 */
export function layAbroad(city: CityPackage, input: AbroadInput, place: AbroadPlacement, ways?: AbroadWays): CityAbroad {
  const L = rectOf(city, 0);
  const lw = L.x1 - L.x0;
  const ld = L.z1 - L.z0;
  const m = Math.min(LAYOUT.mountainWidth, Math.floor(lw / 2), Math.floor(ld / 2));
  const nodesOf = (ids: readonly string[]): number[] => [...new Set(ids.map(place.nodeOf).filter((n) => n >= 0))].sort((a, b) => a - b);
  const centreOf = (nodes: readonly number[]): [number, number] => {
    if (nodes.length === 0) return [(L.x0 + L.x1) / 2, (L.z0 + L.z1) / 2];
    let x = 0;
    let z = 0;
    for (const n of nodes) {
      const r = rectOf(city, n);
      x += (r.x0 + r.x1) / 2;
      z += (r.z0 + r.z1) / 2;
    }
    return [x / nodes.length, z / nodes.length];
  };
  /** The side nearer to a point: the north if it is at least as near as the west. */
  const sideFor = ([x, z]: [number, number]): AbroadSide => (z - L.z0 <= x - L.x0 ? "north" : "west");

  const out: CityAbroad = { harbour: null, packages: [], countries: [], gates: [], roads: [], unrouted: 0, omittedRoads: 0, omittedGates: 0 };
  if (input.origin !== undefined) out.origin = input.origin;
  if (input.by !== undefined) out.by = input.by;

  layHarbour(input, L, nodesOf, place, out);
  const keys = layBorder(input, L, m, nodesOf, centreOf, sideFor, out, ways?.pass, ways?.country);
  if (ways) ways.gateKeys = keys;
  layRoads(city, L, m, out, ways ? { ways, keys } : null);
  return out;
}

// ---------------------------------------------------------------------------------------------
// Harbour

function layHarbour(input: AbroadInput, L: Rect, nodesOf: (ids: readonly string[]) => number[], place: AbroadPlacement, out: CityAbroad): void {
  if (input.packages.length === 0) return;
  const lw = L.x1 - L.x0;
  const lots = input.packages.map((p) => {
    const types = p.users.reduce((n, id) => n + place.typesOf(id), 0);
    return { p, users: nodesOf(p.users), types, size: packageSize(types) };
  });
  // Most types first; among equals the surely used before the conditional ones, then the more used, then by name.
  lots.sort((a, b) => b.size - a.size || Number(a.p.conditional) - Number(b.p.conditional) || b.p.users.length - a.p.users.length || ordinal(a.p.key, b.p.key));

  const { packageGap: gap, rowGap, harbourPad: pad } = ABROAD;
  let area = 0;
  let largest = 0;
  for (const l of lots) {
    area += (l.size + gap) * (l.size + rowGap);
    largest = Math.max(largest, l.size);
  }
  const room = Math.max(largest, lw - 2 * pad);
  const rowWidth = Math.min(room, Math.max(largest, Math.ceil(Math.sqrt(ABROAD.harbourAspect * area))));

  // Rows from the coast outwards: [first lot, end, width, depth].
  const rows: [number, number, number, number][] = [];
  let start = 0;
  let width = 0;
  let depth = 0;
  for (let k = 0; k < lots.length; k++) {
    const s = lots[k]!.size;
    if (k > start && width + gap + s > rowWidth) {
      rows.push([start, k, width, depth]);
      start = k;
      width = 0;
      depth = 0;
    }
    width += (k > start ? gap : 0) + s;
    depth = Math.max(depth, s);
  }
  rows.push([start, lots.length, width, depth]);

  const innerW = Math.max(...rows.map((r) => r[2]));
  const innerD = rows.reduce((n, r) => n + r[3], 0) + (rows.length - 1) * rowGap;
  const w = Math.min(lw, Math.max(ABROAD.harbourMinWidth, innerW + 2 * pad));
  const d = Math.max(ABROAD.harbourMinDepth, innerD + 2 * pad);
  const harbour = box(L.x0 + Math.floor((lw - w) / 2), L.z1, w, d);
  out.harbour = harbour;

  let z = harbour.z + pad;
  for (const [first, end, rw, rd] of rows) {
    let x = harbour.x + Math.floor((w - rw) / 2);
    for (let k = first; k < end; k++) {
      const { p, users, types, size } = lots[k]!;
      const lot: AbroadPackage = { name: p.name, x, z, w: size, d: size, types, users, versions: p.versions };
      if (p.conditional) lot.conditional = true;
      out.packages.push(lot);
      x += size + gap;
    }
    z += rd + rowGap;
  }
}

// ---------------------------------------------------------------------------------------------
// Neighbour countries and border crossings

interface CountryDraft {
  key: string;
  label: string;
  /** Projects of the country (indices into `input.outside`). */
  projects: number[];
  centre: [number, number];
  /** Distance to the north and to the west border. */
  dn: number;
  dw: number;
  rows: number;
  side: AbroadSide;
  /** Where the plan has the country (`CityPlan.countries`): its side and its start along it. */
  planned?: PlannedCountry;
}

interface GateDraft {
  gate: Omit<AbroadGate, "pass" | "outer" | "side">;
  side: AbroadSide;
  /** Wanted centre of the pass along its side. */
  wish: number;
  /** Where the way beyond the pass ends: the centre of the plot column along the side, or null for a stub. */
  target: number | null;
  /** The border of the country towards the land, across the side (z for the north, x for the west). */
  edge: number;
  key: string;
}

function layBorder(
  input: AbroadInput,
  L: Rect,
  m: number,
  nodesOf: (ids: readonly string[]) => number[],
  centreOf: (nodes: readonly number[]) => [number, number],
  sideFor: (p: [number, number]) => AbroadSide,
  out: CityAbroad,
  planned?: (gate: string) => { side: AbroadSide; centre: number } | null,
  plannedCountry?: (gate: string) => PlannedCountry | null,
): string[] {
  const { fogCity: fog, fogGap, countryPad: pad, countryGap, valley } = ABROAD;
  const inner = { x0: L.x0 + m, z0: L.z0 + m };
  const users = input.outside.map((o) => nodesOf(o.users));
  const centres = users.map(centreOf);

  // --- countries: one per folder beyond the solution -------------------------------------------------------
  const byKey = new Map<string, CountryDraft>();
  input.outside.forEach((o, i) => {
    const { key, label } = countryOf(o.path);
    let c = byKey.get(key);
    if (!c) byKey.set(key, (c = { key, label, projects: [], centre: [0, 0], dn: 0, dw: 0, rows: 1, side: "north" }));
    c.projects.push(i);
  });
  let countries = [...byKey.values()].sort((a, b) => ordinal(a.key, b.key));
  const settle = (c: CountryDraft) => {
    const all = c.projects.flatMap((i) => users[i]!);
    c.centre = centreOf(all.length > 0 ? all : []);
    c.dn = c.centre[1] - inner.z0;
    c.dw = c.centre[0] - inner.x0;
  };
  countries.forEach(settle);
  // A country the plan knows (by one of its border crossings) keeps its side and its place along it while it fits there:
  // it does not follow its cities when they grow or are laid out anew.
  if (plannedCountry) {
    for (const c of countries) {
      for (const i of c.projects) {
        const p = plannedCountry(`p|${input.outside[i]!.key}`);
        if (p && Number.isFinite(p.start)) {
          c.planned = p;
          break;
        }
      }
    }
  }
  const cols = (c: CountryDraft) => Math.ceil(c.projects.length / c.rows);
  const span = (n: number) => n * fog + (n - 1) * fogGap + 2 * pad;
  const along = (c: CountryDraft) => span(cols(c));
  const capacity = (s: AbroadSide) => (s === "north" ? L.x1 - L.x0 : L.z1 - L.z0);
  const need = (s: AbroadSide) => {
    const on = countries.filter((c) => c.side === s);
    return on.reduce((n, c) => n + along(c), 0) + Math.max(0, on.length - 1) * countryGap;
  };
  const fits = (s: AbroadSide) => need(s) <= capacity(s);
  for (;;) {
    for (const c of countries) c.side = c.planned?.side ?? sideFor(c.centre);
    for (const [from, to] of [["north", "west"], ["west", "north"]] as const) {
      if (fits(from)) continue;
      const penalty = (c: CountryDraft) => (to === "west" ? c.dw - c.dn : c.dn - c.dw);
      const movable = countries.filter((c) => c.side === from).sort((a, b) => penalty(a) - penalty(b) || ordinal(a.key, b.key));
      for (const c of movable) {
        if (fits(from)) break;
        c.side = to;
        if (!fits(to)) c.side = from;
      }
    }
    if (fits("north") && fits("west")) break;
    const wide = countries.filter((c) => cols(c) > 1).sort((a, b) => cols(b) - cols(a) || ordinal(a.key, b.key))[0];
    if (wide) {
      wide.rows++;
      continue;
    }
    // Every country is one plot wide and still they do not fit: merge the two smallest into "elsewhere".
    const [a, b] = [...countries].sort((u, v) => u.projects.length - v.projects.length || ordinal(u.key, v.key));
    if (!a || !b) break;
    const merged: CountryDraft = { key: "", label: ELSEWHERE, projects: [...a.projects, ...b.projects].sort((u, v) => u - v), centre: [0, 0], dn: 0, dw: 0, rows: 1, side: "north" };
    const other = countries.find((c) => c.key === "" && c !== a && c !== b);
    if (other) {
      merged.projects = [...merged.projects, ...other.projects].sort((u, v) => u - v);
      countries = countries.filter((c) => c !== other);
    }
    settle(merged);
    merged.rows = merged.projects.length;
    countries = [...countries.filter((c) => c !== a && c !== b), merged].sort((u, v) => ordinal(u.key, v.key));
  }

  // Positions along each side, near the cities that refer to the country.
  const drafts: GateDraft[] = [];
  const placed: { draft: CountryDraft; rect: AbroadRect; gates: GateDraft[] }[] = [];
  for (const side of ["north", "west"] as const) {
    // Where each country wants to start: where the plan has it on this side, else centred on its cities.
    const planHere = (c: CountryDraft): boolean => c.planned?.side === side;
    const middle = (c: CountryDraft): number => (planHere(c) ? c.planned!.start + along(c) / 2 : side === "north" ? c.centre[0] : c.centre[1]);
    const wishOf = (c: CountryDraft): number => (planHere(c) ? c.planned!.start : (side === "north" ? c.centre[0] : c.centre[1]) - along(c) / 2);
    const on = countries.filter((c) => c.side === side).sort((a, b) => middle(a) - middle(b) || ordinal(a.key, b.key));
    const lo = side === "north" ? L.x0 : L.z0;
    const hi = side === "north" ? L.x1 : L.z1;
    const starts = spread(on.map(wishOf), on.map(along), lo, hi, countryGap)!;
    on.forEach((c, k) => {
      const a = along(c);
      const across = span(c.rows);
      const rect = side === "north" ? box(starts[k]!, L.z0 - valley - across, a, across) : box(L.x0 - valley - across, starts[k]!, across, a);
      // Plots by where their cities are, row by row from the land outwards; in a country the plan keeps with the same
      // projects, in the order of the plan (`PlannedCountry.order`), so no two plots swap when their cities move.
      const known = planHere(c) ? c.planned!.order : null;
      const rank = (i: number): number => known!.indexOf(`p|${input.outside[i]!.key}`);
      const byPlan = known !== null && known.length === c.projects.length && c.projects.every((i) => rank(i) >= 0);
      const order = [...c.projects].sort((u, v) => {
        if (byPlan) return rank(u) - rank(v);
        const cu = side === "north" ? centres[u]![0] : centres[u]![1];
        const cv = side === "north" ? centres[v]![0] : centres[v]![1];
        return cu - cv || ordinal(input.outside[u]!.key, input.outside[v]!.key);
      });
      const n = cols(c);
      const gates: GateDraft[] = [];
      order.forEach((i, j) => {
        const col = j % n;
        const row = Math.floor(j / n);
        const plot =
          side === "north"
            ? box(rect.x + pad + col * (fog + fogGap), rect.z + rect.d - pad - fog - row * (fog + fogGap), fog, fog)
            : box(rect.x + rect.w - pad - fog - row * (fog + fogGap), rect.z + pad + col * (fog + fogGap), fog, fog);
        const o = input.outside[i]!;
        const state = o.found === true ? "found" : o.found === false ? "missing" : "notChecked";
        const gate: GateDraft["gate"] = { kind: "project", closed: o.found === false, name: o.name, path: o.path, state, plot, users: users[i]! };
        if (o.found === false) {
          gate.reason = o.reason ?? "fileMissing";
          if (o.message !== undefined) gate.message = o.message;
        }
        if (o.conditional) gate.conditional = true;
        const target = side === "north" ? plot.x + fog / 2 : plot.z + fog / 2;
        gates.push({ gate, side, wish: target, target, edge: side === "north" ? rect.z + rect.d : rect.x + rect.w, key: `p|${o.key}` });
      });
      placed.push({ draft: c, rect, gates });
      drafts.push(...gates);
    });
  }

  // Unresolved references: a closed crossing on the side nearer to the cities that refer to it.
  for (const u of input.unresolved) {
    const nodes = nodesOf(u.users);
    const centre = centreOf(nodes);
    const side = sideFor(centre);
    const gate: GateDraft["gate"] = { kind: "unresolved", closed: true, name: u.name, reason: u.reason, refKind: u.kind, users: nodes };    if (u.path !== undefined) gate.path = u.path;
    if (u.message !== undefined) gate.message = u.message;
    if (u.conditional) gate.conditional = true;
    drafts.push({ gate, side, wish: side === "north" ? centre[0] : centre[1], target: null, edge: 0, key: `u|${u.key}` });
  }

  // --- passes: inside the mountains, clear of the corners, apart from each other -------------------------------
  const pw = ABROAD.passWidth;
  // Clear of the corners by the gap between passes, so a pass in the north and one in the west never meet there.
  const g0 = ABROAD.passGap;
  const range = (s: AbroadSide): [number, number] => (s === "north" ? [L.x0 + m + g0, L.x1 - m - g0] : [L.z0 + m + g0, L.z1 - m - g0]);
  const room = (s: AbroadSide) => {
    const [lo, hi] = range(s);
    return Math.max(0, Math.floor((hi - lo + ABROAD.passGap) / (pw + ABROAD.passGap)));
  };
  const count = (s: AbroadSide) => drafts.filter((g) => g.side === s).length;
  // A closed crossing of an unresolved reference may move to the other side when its own is full.
  for (const [from, to] of [["north", "west"], ["west", "north"]] as const) {
    for (const g of drafts.filter((d) => d.side === from && d.target === null).reverse()) {
      if (count(from) <= room(from) || count(to) >= room(to)) break;
      g.side = to;
    }
  }
  // What still does not fit is left out: unresolved references with fewer cities first, then projects.
  const kept = new Set<GateDraft>();
  for (const s of ["north", "west"] as const) {
    const on = drafts.filter((g) => g.side === s);
    on.sort((a, b) => Number(a.target === null) - Number(b.target === null) || b.gate.users!.length - a.gate.users!.length || ordinal(a.key, b.key));
    on.slice(0, room(s)).forEach((g) => kept.add(g));
    out.omittedGates += Math.max(0, on.length - room(s));
  }

  // Final order: crossings of projects by country and plot, then the unresolved ones by key.
  const final: GateDraft[] = [];
  for (const p of placed) for (const g of p.gates) if (kept.has(g)) final.push(g);
  for (const g of drafts) if (g.target === null && kept.has(g)) final.push(g);
  const passAt = new Map<GateDraft, number>();
  // A pass the plan knows stays where it is, on the same side, unless a new one needs the room: its
  // road need not be laid anew when a city far from it moves.
  const want = new Map<GateDraft, number>();
  for (const g of final) {
    const p = planned?.(g.key);
    want.set(g, p && p.side === g.side && Number.isFinite(p.centre) ? p.centre : g.wish);
  }
  for (const s of ["north", "west"] as const) {
    const on = final.filter((g) => g.side === s).sort((a, b) => want.get(a)! - want.get(b)! || ordinal(a.key, b.key));
    const [lo, hi] = range(s);
    const starts = spread(
      on.map((g) => want.get(g)! - pw / 2),
      on.map(() => pw),
      lo,
      hi,
      ABROAD.passGap,
    )!;
    on.forEach((g, k) => passAt.set(g, starts[k]! + pw / 2));
  }

  const half = valley / 2;
  final.forEach((g) => {
    const c = passAt.get(g)!;
    const north = g.side === "north";
    const pass = north ? box(c - pw / 2, L.z0, pw, m) : box(L.x0, c - pw / 2, m, pw);
    const at = (a: number, b: number): [number, number] => (north ? [a, b] : [b, a]);
    const edge = north ? L.z0 : L.x0;
    let outer: [number, number][];
    if (g.target === null) outer = [at(c, edge), at(c, edge - half)];
    else if (g.target === c) outer = [at(c, edge), at(c, g.edge)];
    else outer = [at(c, edge), at(c, edge - half), at(g.target, edge - half), at(g.target, g.edge)];
    out.gates.push({ ...(g.gate as AbroadGate), side: g.side, pass, outer, users: g.gate.users! });
  });

  // Countries in the order north then west, along their side; each lists its gates.
  const index = new Map<GateDraft, number>(final.map((g, i) => [g, i]));
  const sorted = [...placed].sort((a, b) => (a.draft.side === b.draft.side ? 0 : a.draft.side === "north" ? -1 : 1) || (a.draft.side === "north" ? a.rect.x - b.rect.x : a.rect.z - b.rect.z));
  for (const p of sorted) {
    const ci = out.countries.length;
    const gates = p.gates.filter((g) => kept.has(g)).map((g) => index.get(g)!);
    const country: AbroadCountry = { label: p.draft.label, side: p.draft.side, ...p.rect, gates };
    out.countries.push(country);
    for (const gi of gates) out.gates[gi]!.country = ci;
  }
  // Keep the fields of a gate in one order, whatever was set when.
  out.gates = out.gates.map(orderGate);
  return final.map((g) => g.key);
}

const GATE_KEYS = ["kind", "closed", "name", "path", "state", "reason", "message", "refKind", "conditional", "side", "pass", "country", "plot", "outer", "users"] as const;

function orderGate(g: AbroadGate): AbroadGate {
  const o: Record<string, unknown> = {};
  for (const k of GATE_KEYS) if (g[k] !== undefined) o[k] = g[k];
  return o as unknown as AbroadGate;
}

// ---------------------------------------------------------------------------------------------
// Roads to the border

function layRoads(city: CityPackage, L: Rect, m: number, out: CityAbroad, memory: { ways: AbroadWays; keys: string[] } | null): void {
  const requests: { from: number; gate: number; rank: number }[] = [];
  out.gates.forEach((g, gi) => g.users.forEach((from, rank) => requests.push({ from, gate: gi, rank })));
  requests.sort((a, b) => a.rank - b.rank || a.gate - b.gate || a.from - b.from);
  out.omittedRoads = Math.max(0, requests.length - ABROAD.roadsMax);
  const chosen = requests.slice(0, ABROAD.roadsMax).sort((a, b) => a.gate - b.gate || a.from - b.from);

  // Water belts by the region they surround; a road avoids those of the regions that do not hold its city.
  const water: { node: number; rect: Rect }[] = [];
  const areas = city.areas;
  if (areas) {
    for (let k = 0; k + AREA_STRIDE <= areas.length; k += AREA_STRIDE) {
      if (areas[k] !== Landscape.Water) continue;
      water.push({ node: areas[k + 1]!, rect: { x0: areas[k + 2]!, z0: areas[k + 3]!, x1: areas[k + 2]! + areas[k + 4]!, z1: areas[k + 3]! + areas[k + 5]! } });
    }
  }
  const children = (p: number): number[] => {
    const list: number[] = [];
    for (let c = p + 1; c < city.subtreeEnd[p]!; c = city.subtreeEnd[c]!) list.push(c);
    return list;
  };
  const strips = (gate: AbroadGate): Rect[] => {
    const p = gate.pass;
    const rects: Rect[] = [];
    const add = (x0: number, z0: number, x1: number, z1: number) => {
      if (x1 > x0 && z1 > z0) rects.push({ x0, z0, x1, z1 });
    };
    if (gate.side === "north") {
      add(L.x0, L.z0, p.x, L.z0 + m);
      add(p.x + p.w, L.z0, L.x1, L.z0 + m);
      add(L.x0, L.z0 + m, L.x0 + m, L.z1 - m);
    } else {
      add(L.x0, L.z0, L.x1, L.z0 + m);
      add(L.x0, L.z0 + m, L.x0 + m, p.z);
      add(L.x0, p.z + p.d, L.x0 + m, L.z1 - m);
    }
    add(L.x1 - m, L.z0 + m, L.x1, L.z1 - m);
    add(L.x0, L.z1 - m, L.x1, L.z1);
    return rects;
  };

  for (const { from, gate: gi } of chosen) {
    const gate = out.gates[gi]!;
    // The chain of groups that hold the city: their other children are in the way, their water is not foreign.
    const chain = new Set<number>([from]);
    for (let p = city.parent[from]!; p >= 0; p = city.parent[p]!) chain.add(p);
    const obstacles: Rect[] = [];
    for (const p of chain) {
      if (p === from) continue;
      for (const c of children(p)) if (!chain.has(c)) obstacles.push(rectOf(city, c));
    }
    obstacles.push(...strips(gate));
    const wet = water.filter((w) => !chain.has(w.node)).map((w) => w.rect);
    const a = rectOf(city, from);
    const anchorA: [number, number] = [(a.x0 + a.x1) / 2, (a.z0 + a.z1) / 2];
    const north = gate.side === "north";
    const c = north ? gate.pass.x + gate.pass.w / 2 : gate.pass.z + gate.pass.d / 2;
    const anchorB: [number, number] = north ? [c, L.z0 + m] : [L.x0 + m, c];
    const passOf = (hw: number): Rect => (north ? { x0: c - hw, z0: L.z0, x1: c + hw, z1: L.z0 + m } : { x0: L.x0, z0: c - hw, x1: L.x0 + m, z1: c + hw });
    let laid: AbroadRoad | null = null;
    // The road of the plan, where it still holds: to the same pass, clear of what stands in the land now.
    const planned = memory?.ways.planned?.(from, memory.keys[gi]!) ?? null;
    if (planned) {
      const widths = plannedWidths(planned, ABROAD.roadWidth, ABROAD.pathWidth);
      const keep = (points: readonly number[], width: number): void => {
        const path: [number, number][] = [];
        for (let k = 0; k + 1 < points.length; k += 2) path.push([points[k]!, points[k + 1]!]);
        laid = { from, gate: gi, width, path };
      };
      for (const width of widths) {
        if (!wayHolds(planned.points, a, passOf(width / 2), obstacles, L, width / 2, wet, planned.wet)) continue;
        keep(planned.points, width);
        memory!.ways.kept++;
        break;
      }
      // The city grew over its end, or its edge moved off it: mended at the ends (`repairWay`).
      for (const width of laid ? [] : widths) {
        const mended = repairWay(planned.points, a, passOf(width / 2), width / 2);
        if (!mended || !wayHolds(mended, a, passOf(width / 2), obstacles, L, width / 2, wet, planned.wet)) continue;
        keep(mended, width);
        memory!.ways.repaired = (memory!.ways.repaired ?? 0) + 1;
        break;
      }
    }
    for (const width of laid ? [] : [ABROAD.roadWidth, ABROAD.pathWidth]) {
      const hw = width / 2;
      const b = passOf(hw);
      // First in the box around the city and the pass (with room to go around), then in the whole land.
      const near: Rect = { x0: Math.max(L.x0, Math.min(a.x0, b.x0) - NEAR), z0: Math.max(L.z0, Math.min(a.z0, b.z0) - NEAR), x1: Math.min(L.x1, Math.max(a.x1, b.x1) + NEAR), z1: Math.min(L.z1, Math.max(a.z1, b.z1) + NEAR) };
      const touches = (r: Rect) => r.x0 < near.x1 && near.x0 < r.x1 && r.z0 < near.z1 && near.z0 < r.z1;
      // The box can cut off the short way (a shore just beyond it): the way in the whole land competes, by the same
      // measure, unless the way in the box is about as cheap as any way can be (the distance between city and pass).
      const close = route(a, b, obstacles.filter(touches), near, width, anchorA, anchorB, [], wet.filter(touches));
      const least = Math.max(0, b.x0 - a.x1, a.x0 - b.x1) + Math.max(0, b.z0 - a.z1, a.z0 - b.z1);
      const n = close ? close.length : 0;
      const tight = close !== null && pathCost(close, [close[0]!, close[1]!], [close[n - 2]!, close[n - 1]!], wet, null, hw) - least <= ROAD_SLACK;
      const whole = tight ? null : route(a, b, obstacles, L, width, anchorA, anchorB, [], wet);
      const found = close && whole ? (pathCost(whole, anchorA, anchorB, wet, null, hw) < pathCost(close, anchorA, anchorB, wet, null, hw) ? whole : close) : (close ?? whole);
      if (!found) continue;
      // Corners the road does not need, where it becomes no longer (as the crossings).
      const points = shortcut(found, a, b, obstacles, L, hw, anchorA, anchorB, [], wet, null);
      const path: [number, number][] = [];
      for (let k = 0; k + 1 < points.length; k += 2) path.push([points[k]!, points[k + 1]!]);
      laid = { from, gate: gi, width, path };
      break;
    }
    if (laid) {
      out.roads.push(laid);
      if (memory) {
        const points = laid.path.flat();
        memory.ways.ways.push({ points, width: laid.width, narrowed: laid.width < ABROAD.roadWidth, wet: wetMetres(points, wet, laid.width / 2) });
      }
    } else out.unrouted++;
  }
}
