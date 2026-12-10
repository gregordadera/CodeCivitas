/**
 * Surveying the city anew: the user, never the agent nor a filter, sets the city
 * plan of the model shown aside and has the city laid out fresh, as for its first analysis. The server (`app/resurvey-desk.ts`) runs
 * it; this module holds what it needs besides: the backup of the plan before it, the measure of the result, the measure
 * whether a fresh layout would be markedly more compact than the city shown (for `look` and the window), and the texts.
 *
 * The backup lies beside the plan in `<home>/plans/`: `<name>-<hash>.before-resurvey.plan.json` is the plan before the
 * last resurvey, a plan file like any other (written by copying the plan file, so no plan is serialized for it), and
 * `<name>-<hash>.before-resurvey.json` says when it was made, what it did and the SHA-256 of the plan it made. Undo is
 * offered while the plan is still that one, also after a restart; the backup itself stays until the next resurvey or a
 * successful undo, so the old city can be put back by hand even after undo lapsed (with the server stopped, copy it over
 * the plan file).
 */

import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { copyFile, mkdir } from "node:fs/promises";
import { dirname } from "node:path";
import {
  cityCrossings,
  Crossing,
  LAYOUT_METRIC,
  NodeKind,
  type CityChanges,
  type CityPackage,
  type LandSize,
  type ResurveyInfo,
} from "@codecivitas/core";
import { shortTime as dayTime, type ModelChanges } from "./changes.js";
import { tempOf } from "./plans.js";

export const RESURVEY_SCHEMA = "codecivitas.resurvey/0.1" as const;

/**
 * A fresh layout is "markedly more compact" when its land has at most this share of the area of the land shown (15 %
 * less), or when the overview would show it at least `COMPACT_VIEW_GAIN` times as large. Fresh layouts of
 * 25 models measured 13.6 % smaller than those of the plans before it on average, AICB 19 % (a strip of 1 : 2.5 then): the
 * hint is for cities like AICB's, not for every city whose plan grew a little.
 */
export const COMPACT_AREA_SHARE = 0.85;
/** The overview frames the land in a window of about 16 : 10; this is how much larger the fresh land would show there. */
export const COMPACT_VIEW_GAIN = 1.25;
/** Width to height of the window the overview frames the land in, for `viewGain`. */
export const VIEW_ASPECT = 1.6;
/** How long `look` waits for the measure of a fresh layout it started (it says so the next time otherwise). */
export const FRESH_WAIT_MS = 3000;
/** Without the model worker a fresh layout is measured in the main thread only up to this many types (a few ms). */
export const FRESH_MAIN_TYPES = 1000;
/** How long after a city is shown the server measures a fresh layout by itself, for a window offering a resurvey. */
export const FRESH_IDLE_MS = 2000;
/** How long that measure waits for a window when none is there (it is not wanted without one). */
export const FRESH_VIEW_WAIT_MS = 10 * 60_000;

/** The land of a city, metres, rounded. */
export function landOf(city: CityPackage): LandSize {
  return { width: Math.round(city.lot[2] ?? 0), depth: Math.round(city.lot[3] ?? 0) };
}

/** "2,237 × 1,488 m" */
export function landText(land: LandSize): string {
  return `${land.width.toLocaleString("en-US")} × ${land.depth.toLocaleString("en-US")} m`;
}

/** How much larger a land shows when the overview frames it in a window of `VIEW_ASPECT`, than another one. */
export function viewGain(from: LandSize, to: LandSize): number {
  const span = (l: LandSize) => Math.max(l.width, VIEW_ASPECT * l.depth);
  const s = span(to);
  return s > 0 ? span(from) / s : 1;
}

/** The share of the area of `fresh` to that of `shown`, and how much larger the fresh land shows in the overview. */
export function compactness(shown: LandSize, fresh: LandSize): { share: number; gain: number } {
  const area = shown.width * shown.depth;
  return { share: area > 0 ? (fresh.width * fresh.depth) / area : 1, gain: viewGain(shown, fresh) };
}

/** True when the fresh layout would be markedly more compact than the city shown (`COMPACT_AREA_SHARE`, `COMPACT_VIEW_GAIN`). */
export function worthResurvey(shown: LandSize, fresh: LandSize): boolean {
  const c = compactness(shown, fresh);
  return c.share <= 1 && (c.share <= COMPACT_AREA_SHARE || c.gain >= COMPACT_VIEW_GAIN);
}

/** Buildings of the city `after` whose lot differs from the one they had in `before` (same ID), and all its buildings. */
export function movedBuildings(before: CityPackage, after: CityPackage): { moved: number; buildings: number } {
  const { moved, buildings } = cityMoves(before, after);
  return { moved, buildings };
}

/**
 * What a new layout moved besides the buildings (before, a resurvey counted the buildings only, so
 * one that moved only a district or a way said "nothing moved" and kept no backup): `moved` of `buildings` as
 * `movedBuildings`; `groups`, the regions, cities and districts in both cities whose lot changed (place or size, the
 * land is `before` and `after` of `ResurveyInfo`); `ways`, the ways (crossings between cities and regions, roads to
 * the border) laid other than before, new or gone, by what they connect.
 */
export interface CityMoves {
  moved: number;
  buildings: number;
  groups: number;
  ways: number;
}

/** Lots differ by more than this (metres), as `movedBuildings` always counted. */
const LOT_EPSILON = 0.05;

export function cityMoves(before: CityPackage, after: CityPackage): CityMoves {
  const idOf = (city: CityPackage, i: number) => city.strings[city.idRef[i]!]!;
  const nodes = new Map<string, number>();
  for (let i = 1; i < before.nodeCount; i++) nodes.set(idOf(before, i), i);
  let moved = 0;
  let buildings = 0;
  let groups = 0;
  for (let i = 1; i < after.nodeCount; i++) {
    const building = after.kind[i] === NodeKind.Building;
    if (building) buildings++;
    const k = nodes.get(idOf(after, i));
    if (k === undefined || before.kind[k] !== after.kind[i]) continue;
    for (let j = 0; j < 4; j++) {
      if (Math.abs(after.lot[i * 4 + j]! - before.lot[k * 4 + j]!) > LOT_EPSILON) {
        if (building) moved++;
        else groups++;
        break;
      }
    }
  }
  const a = waysOf(before);
  const b = waysOf(after);
  let ways = 0;
  for (const [key, path] of b) if (a.get(key) !== path) ways++;
  for (const key of a.keys()) if (!b.has(key)) ways++;
  return { moved, buildings, groups, ways };
}

/**
 * The ways of a city as one text (`cityMoves` counts them one by one): two cities of the same model with the same text
 * have every way laid alike. For "a resurvey would move nothing" (`sameLots` in the model worker), where the city shown
 * crosses to the worker as kinds and lots only.
 */
export function waysPrint(city: CityPackage): string {
  return [...waysOf(city)].sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0)).map(([k, v]) => `${k}\u0001${v}`).join("\n");
}

/** The ways of a city by what they connect (IDs, kind; the gate for a road abroad), each with its points as text. */
function waysOf(city: CityPackage): Map<string, string> {
  const id = (i: number) => city.strings[city.idRef[i]!]!;
  const out = new Map<string, string>();
  for (const c of cityCrossings(city)) {
    const key = `c\u0000${id(c.from)}\u0000${id(c.to)}\u0000${c.kind === Crossing.Footbridge ? "f" : ""}`;
    // Two crossings between the same two cities (rare): the second one keeps its own key.
    let k = key;
    for (let n = 1; out.has(k); n++) k = `${key}\u0000${n}`;
    out.set(k, `${c.width} ${c.path.map((p) => `${p[0]},${p[1]}`).join(" ")}`);
  }
  const abroad = city.abroad;
  if (abroad) {
    for (const r of abroad.roads) {
      const g = abroad.gates[r.gate];
      const key = `r\u0000${id(r.from)}\u0000${g ? `${g.kind}\u0000${g.name}\u0000${g.path ?? ""}` : r.gate}`;
      out.set(key, `${r.width} ${r.path.map((p) => `${p[0]},${p[1]}`).join(" ")}`);
    }
  }
  return out;
}

/**
 * The changes per building without the lots of the previous city: after a resurvey (or its undo) those lie in another
 * city than the one shown, so the gone types keep their place in words but no lot, and a moved type no old lot.
 */
export function withoutLots(changes: ModelChanges): ModelChanges {
  const city: CityChanges = {
    ...changes.city,
    types: changes.city.types.map((t) => {
      if (!t.lot) return t;
      const { lot: _lot, ...rest } = t;
      return rest;
    }),
    gone: changes.city.gone.map((g) => {
      if (!g.lot) return g;
      const { lot: _lot, ...rest } = g;
      return rest;
    }),
  };
  return { ...changes, city };
}

/** True when the changes per building carry a lot of the previous city. */
export function hasLots(changes: ModelChanges): boolean {
  return changes.city.types.some((t) => t.lot) || changes.city.gone.some((g) => g.lot);
}

// --- the backup ---------------------------------------------------------------------------------

/** Where the backup of a plan file lies: the plan before the last resurvey, and what was done. */
export function backupPathsFor(planPath: string): { plan: string; meta: string } {
  const base = planPath.replace(/\.plan\.json$/i, "");
  return { plan: `${base}.before-resurvey.plan.json`, meta: `${base}.before-resurvey.json` };
}

/** What the meta file of a backup holds. */
export interface ResurveyMeta {
  schema: typeof RESURVEY_SCHEMA;
  /** SHA-256 (hex) of the JSON text of the plan the resurvey made: undo is offered while the plan file holds it. */
  after: string;
  resurvey: ResurveyInfo;
}

/** SHA-256 of a plan's JSON text, as the plan file holds it. */
export function planHash(text: string | Uint8Array): string {
  return createHash("sha256").update(text).digest("hex");
}

/**
 * A backup is made in two steps: first beside the backup (`.pending`), then put in its place (`commitBackup`) when the
 * city of the resurvey is shown and something moved, so that a resurvey refused meanwhile, one that fails and one that
 * moves nothing leave the backup of an earlier resurvey as it was.
 */
const pendingOf = (planPath: string) => `${backupPathsFor(planPath).plan}.pending`;

/** Copies the plan file beside the backup, without blocking. */
export async function copyPlanToBackup(planPath: string): Promise<void> {
  await mkdir(dirname(planPath), { recursive: true });
  await copyFile(planPath, pendingOf(planPath));
}

/** Writes the plan beside the backup from its JSON text (when the plan file does not hold it, which is rare). */
export function writeBackupPlan(planPath: string, text: string): void {
  mkdirSync(dirname(planPath), { recursive: true });
  writeFileSync(pendingOf(planPath), text, "utf8");
}

/** Puts the plan written beside the backup in its place; the meta of an earlier resurvey goes first. */
export function commitBackup(planPath: string): void {
  const paths = backupPathsFor(planPath);
  rmSync(paths.meta, { force: true });
  renameSync(pendingOf(planPath), paths.plan);
}

/** Lets the plan written beside the backup go (the resurvey did not go ahead). */
export function dropPendingBackup(planPath: string): void {
  rmSync(pendingOf(planPath), { force: true });
}

export function writeMeta(planPath: string, meta: ResurveyMeta): void {
  const path = backupPathsFor(planPath).meta;
  const temp = tempOf(path);
  writeFileSync(temp, JSON.stringify(meta), "utf8");
  renameSync(temp, path);
}

/** The meta of the backup of a plan file, or null when there is none or it is not one. */
export function readMeta(planPath: string): ResurveyMeta | null {
  const path = backupPathsFor(planPath).meta;
  if (!existsSync(path)) return null;
  try {
    const m = JSON.parse(readFileSync(path, "utf8")) as Partial<ResurveyMeta>;
    const r = m.resurvey;
    const land = (l: unknown) => typeof l === "object" && l !== null && Number.isFinite((l as LandSize).width) && Number.isFinite((l as LandSize).depth);
    if (m.schema !== RESURVEY_SCHEMA || typeof m.after !== "string" || !r || r.kind !== "resurvey" || typeof r.at !== "string" || !Number.isFinite(r.moved) || !Number.isFinite(r.buildings) || !land(r.before) || !land(r.after)) return null;
    return m as ResurveyMeta;
  } catch {
    return null;
  }
}

/** After an undo: the backup has done its work and goes. */
export function dropBackup(planPath: string): void {
  const paths = backupPathsFor(planPath);
  rmSync(paths.meta, { force: true });
  rmSync(paths.plan, { force: true });
  rmSync(`${paths.plan}.pending`, { force: true });
}

// --- texts --------------------------------------------------------------------------------------

const percent = (share: number) => `${Math.round(Math.abs(1 - share) * 100)} %`;
/** "14:05", local time, as `look` gives times. */
const time = (iso: string) => dayTime(iso).slice(11);
const times = (gain: number) => (gain >= 1.95 && gain < 2.05 ? "about twice" : `about ${gain.toFixed(1)} times`);

/**
 * What `look` says when a fresh layout would be markedly more compact: the city stands on an older plan, how it would
 * be, and that only the user can survey it anew (the window offers it). The agent may suggest it to the user.
 */
export function compactLine(shown: LandSize, fresh: LandSize): string {
  const c = compactness(shown, fresh);
  const gain = c.gain >= COMPACT_VIEW_GAIN ? `; in the overview the city would show ${times(c.gain)} as large` : "";
  return (
    `Layout: the city stands on an older plan. Laid out fresh, its land would be ${landText(fresh)} instead of ${landText(shown)} (${percent(c.share)} less area${gain}). ` +
    `Only the user can survey the city anew, with "Survey anew" in the window: every building moves once, and the window can undo it. Suggest it if the city is hard to read as it is.`
  );
}

/** "3 districts or cities and 12 ways", or "" when neither moved (`CityMoves`). */
function besides(moves: Pick<CityMoves, "groups" | "ways"> | undefined): string {
  const parts: string[] = [];
  if (moves && moves.groups > 0) parts.push(`${moves.groups.toLocaleString("en-US")} ${moves.groups === 1 ? "district, city or region" : "districts, cities or regions"}`);
  if (moves && moves.ways > 0) parts.push(`${moves.ways.toLocaleString("en-US")} ${moves.ways === 1 ? "way" : "ways"}`);
  return parts.join(" and ");
}

/** True when a new layout changed anything the city shows: a building, a group or a way (`cityMoves`). */
export function movedAnything(moves: CityMoves): boolean {
  return moves.moved > 0 || moves.groups > 0 || moves.ways > 0;
}

/**
 * What `look` says once after the user surveyed the city anew, or undid it. `moves`: what moved besides the buildings
 * (`cityMoves`), so a resurvey that moved only districts or ways says so instead of "nothing moved".
 */
export function resurveyLine(info: ResurveyInfo, moves?: Pick<CityMoves, "groups" | "ways">): string {
  const also = besides(moves);
  if (info.kind === "undo") {
    const back = info.moved === 0 && also ? `no building moved back, but ${also} did` : `${info.moved.toLocaleString("en-US")} ${info.moved === 1 ? "building" : "buildings"} moved back${also ? `, and ${also}` : ""}`;
    return `The user undid surveying the city anew (${time(info.at)}): the plan before it is back, ${back}; the land is ${landText(info.after)} again.`;
  }
  const c = compactness(info.before, info.after);
  const area = c.share < 0.995 ? `, ${percent(c.share)} less area` : c.share > 1.005 ? `, ${percent(c.share)} more area` : "";
  const keep =
    "Zoning, bookmarks, the to-do list, notes and tours stay; brownfields are gone, and lots chosen in the build mode are laid out anew too. The window can undo it while nothing changes the city.";
  if (info.moved === 0) {
    if (!also) return `The user surveyed the city anew (${time(info.at)}): nothing moved, the city was laid out fresh already.`;
    return `The user surveyed the city anew (${time(info.at)}): no building moved, but ${also} were laid out anew; the land is now ${landText(info.after)} (was ${landText(info.before)}${area}). ${keep}`;
  }
  return `The user surveyed the city anew (${time(info.at)}): ${info.moved.toLocaleString("en-US")} of ${info.buildings.toLocaleString("en-US")} buildings moved${also ? `, and ${also}` : ""}; the land is now ${landText(info.after)} (was ${landText(info.before)}${area}). ${keep}`;
}

/**
 * What `look` says once after a plan of other layout rules was replaced (`ResurveyState.newRules`): that the city was
 * laid out anew by this version, what stayed, and where the old plan lies (`path`, the copy in the home).
 */
export function newRulesLine(arranged: boolean, path: string, metric?: string): string {
  const was = metric !== undefined ? ` (its plan: metric ${metric}; this version: ${LAYOUT_METRIC})` : "";
  const kept = arranged
    ? "Kept: zoning, bookmarks, tours, the to-do list and notes, and the order of the buildings in each district, trades made by hand included; a building the user moved onto free land stands among its neighbours again."
    : "Kept: zoning, bookmarks, tours, the to-do list and notes; this version could not read the old plan, so the buildings stand as in a fresh layout.";
  return `The city was laid out anew once: its plan was made by another CodeCivitas under other layout rules${was}. ${kept} The old plan is kept at ${path}.`;
}

/** "14:05" of an ISO time, for the refusals. */
export function shortTime(iso: string): string {
  return time(iso);
}
