/**
 * City plans on disk: where every city, district and building stands. The layout continues the
 * plan of an earlier run, so the city looks the same tomorrow as today. Kept under the CodeCivitas home
 * (`plans/<name>-<hash>.plan.json`), one per model file, never in the solution.
 *
 * The hash names the model file. For a model in the home's own `models/` folder (way 1 and way 2 write it there,
 * named after the solution) it is the hash of the file's place inside the home, so a home that is moved or copied keeps
 * its plans; for a model elsewhere it is the hash of its absolute path, as before. Plans of the
 * earlier naming (the absolute path of a model inside the home) are found and taken over once (`adoptLegacyPlan`).
 */

import { createHash, randomBytes } from "node:crypto";
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { mkdir, rename, rm, writeFile } from "node:fs/promises";
import { basename, dirname, join, relative, resolve, sep } from "node:path";
import { PLAN_SCHEMA, type CityPlan } from "@codecivitas/core";
import { renameWithRetries } from "./home-file.js";

const hashOf = (text: string) => createHash("sha256").update(process.platform === "win32" ? text.toLowerCase() : text).digest("hex").slice(0, 10);
const stemOf = (full: string) => basename(full).replace(/(\.model)?\.json$/i, "").replace(/[^A-Za-z0-9._-]/g, "_");

/** The model file's place inside the home's `models/` folder ("models/Shop-1a2b3c4d5e.model.json"), or null. */
function placeInHome(home: string, full: string): string | null {
  const rel = relative(resolve(home, "models"), full);
  if (rel === "" || rel.startsWith("..") || rel.includes(sep) || rel.includes("/")) return null;
  return `models/${rel}`;
}

/** Where the plan for a model file is kept. */
export function planPathFor(home: string, modelPath: string): string {
  const full = resolve(modelPath);
  const place = placeInHome(home, full);
  return join(home, "plans", `${stemOf(full)}-${hashOf(place ?? full)}.plan.json`);
}

/** Where the plan of a model file was kept by older versions: named after the absolute path of the model. */
export function legacyPlanPathFor(home: string, modelPath: string): string {
  const full = resolve(modelPath);
  return join(home, "plans", `${stemOf(full)}-${hashOf(full)}.plan.json`);
}

/**
 * A plan of the earlier naming for a model in the home's `models/` folder, when the plan of today's name is missing:
 * the one of this home's place, else (a home moved or copied, its plans named after where it stood then) the newest
 * plan named after the same model file. That model file is named after the solution and the hash of its path
 * (`modelPathFor`), so a plan of that stem belongs to the same solution. Null when there is none or the model lies
 * elsewhere (its plan never depended on the home).
 */
export function findLegacyPlan(home: string, modelPath: string): string | null {
  const full = resolve(modelPath);
  if (placeInHome(home, full) === null) return null;
  const today = planPathFor(home, full);
  const here = legacyPlanPathFor(home, full);
  if (here !== today && readPlan(here)) return here;
  const stem = stemOf(full);
  // Only a stem that carries the hash of the solution says whose plan it is; a bare name might be another model's.
  if (!/-[0-9a-f]{10}$/.test(stem)) return null;
  const dir = join(home, "plans");
  let names: string[];
  try {
    names = readdirSync(dir);
  } catch {
    return null;
  }
  const pattern = new RegExp(`^${stem.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}-[0-9a-f]{10}\\.plan\\.json$`, process.platform === "win32" ? "i" : "");
  let best: { path: string; at: number } | null = null;
  for (const name of names) {
    if (!pattern.test(name)) continue;
    const path = join(dir, name);
    if (path === today || !readPlan(path)) continue;
    let at = 0;
    try {
      at = statSync(path).mtimeMs;
    } catch {
      continue;
    }
    if (!best || at > best.at || (at === best.at && path < best.path)) best = { path, at };
  }
  return best?.path ?? null;
}

/**
 * Takes a plan of the earlier naming over (`findLegacyPlan`): copied byte for byte to today's name, with the backup
 * of a resurvey beside it (its meta holds the SHA-256 of the plan file, which stays true). The old files stay: an
 * older CodeCivitas on the same home still finds them. Returns the file taken over, or null.
 */
export function adoptLegacyPlan(home: string, modelPath: string, log?: (line: string) => void): string | null {
  const today = planPathFor(home, modelPath);
  if (existsSync(today)) return null;
  const legacy = findLegacyPlan(home, modelPath);
  if (!legacy) return null;
  try {
    const base = (p: string) => p.replace(/\.plan\.json$/i, "");
    // The backup first, the plan last: a plan of today's name is what says the move is done.
    for (const suffix of [".before-resurvey.plan.json", ".before-resurvey.json"]) {
      if (existsSync(base(legacy) + suffix)) copyAtomically(base(legacy) + suffix, base(today) + suffix);
    }
    copyAtomically(legacy, today);
    log?.(`city plan taken over from ${basename(legacy)} as ${basename(today)}`);
    return legacy;
  } catch (e) {
    log?.(`could not take the city plan over from ${basename(legacy)}: ${(e as Error).message}`);
    return null;
  }
}

/**
 * A temp file beside `path` of this process alone (pid and a random part): two CodeCivitas on one home never write
 * into the same temp file.
 */
export function tempOf(path: string): string {
  return `${path}.${process.pid}.${randomBytes(4).toString("hex")}.tmp`;
}

function copyAtomically(from: string, to: string): void {
  mkdirSync(dirname(to), { recursive: true });
  const temp = tempOf(to);
  copyFileSync(from, temp);
  renameSync(temp, to);
}

/**
 * The plan in a file, or null if there is none or it is not a plan. A plan made with other layout rules is
 * returned as it is; the layout itself decides whether it can use it (`indexPlan`).
 */
export function readPlan(path: string): CityPlan | null {
  if (!existsSync(path)) return null;
  try {
    const plan = JSON.parse(readFileSync(path, "utf8")) as Partial<CityPlan>;
    return isPlan(plan) ? plan : null;
  } catch {
    return null;
  }
}

/** Writes the plan next to its place first, then renames: a crash never leaves half a plan. */
export function writePlan(path: string, plan: CityPlan): void {
  mkdirSync(dirname(path), { recursive: true });
  const temp = tempOf(path);
  writeFileSync(temp, JSON.stringify(plan), "utf8");
  try {
    renameWithRetries(temp, path);
  } catch (e) {
    rmSync(temp, { force: true });
    throw e;
  }
}

/**
 * `writePlan` of a plan's JSON text (UTF-8, `JSON.stringify(plan)`), without blocking the event loop: the model worker
 * wrote the text. The caller writes one plan of a file at a time, so the last one stays.
 */
export async function writePlanText(path: string, text: Uint8Array): Promise<void> {
  await mkdir(dirname(path), { recursive: true });
  const temp = tempOf(path);
  await writeFile(temp, text);
  // Tried again while Windows refuses the rename for a moment (the other CodeCivitas reads the plan); never a temp left.
  for (let i = 0; ; i++) {
    try {
      await rename(temp, path);
      return;
    } catch (e) {
      const code = (e as NodeJS.ErrnoException).code;
      if (i >= 13 || (code !== "EPERM" && code !== "EBUSY" && code !== "EACCES")) {
        await rm(temp, { force: true });
        throw e;
      }
      await new Promise((r) => setTimeout(r, Math.min(20 * (i + 1), 200)));
    }
  }
}

/**
 * Do two plans serialize to the same JSON (`JSON.stringify(a) === JSON.stringify(b)`), apart from the order of keys?
 * Compared value by value without serializing: at 100,000 types a plan is some megabytes of JSON, and each layout asks
 * whether its plan changed. Fields that are undefined count as missing, as in JSON.
 */
export function samePlan(a: CityPlan, b: CityPlan): boolean {
  return sameJson(a, b);
}

function sameJson(a: unknown, b: unknown): boolean {
  a = leaf(a);
  b = leaf(b);
  // Strings, booleans, null and finite numbers (0 and -0 both write 0).
  if (a === b) return true;
  if (typeof a !== "object" || typeof b !== "object" || a === null || b === null) return false;
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  if (Array.isArray(a)) {
    const y = b as unknown[];
    if (a.length !== y.length) return false;
    for (let i = 0; i < a.length; i++) {
      // The plan is flat arrays of numbers and strings: equal ones need no call (NaN never is, and goes below).
      if (a[i] === y[i]) continue;
      if (!sameJson(asArrayItem(a[i]), asArrayItem(y[i]))) return false;
    }
    return true;
  }
  const x = a as Record<string, unknown>;
  const y = b as Record<string, unknown>;
  const keys = (o: Record<string, unknown>) => Object.keys(o).filter((k) => jsonValue(o[k]));
  const kx = keys(x);
  if (kx.length !== keys(y).length) return false;
  for (const k of kx) if (!jsonValue(y[k]) || !sameJson(x[k], y[k])) return false;
  return true;
}

/** NaN and the infinities are null in JSON. */
const leaf = (v: unknown) => (typeof v === "number" && !Number.isFinite(v) ? null : v);
/** A property JSON writes: not undefined, a function or a symbol. */
const jsonValue = (v: unknown) => v !== undefined && typeof v !== "function" && typeof v !== "symbol";
/** In an array JSON writes those as null. */
const asArrayItem = (v: unknown) => (jsonValue(v) ? v : null);

/** True when the value has the form of a city plan (`readPlan`, the backup of a resurvey). */
export function isPlan(p: Partial<CityPlan>): p is CityPlan {
  if (p.schema !== PLAN_SCHEMA || typeof p.metric !== "string") return false;
  const { ids, parents, rects, fields } = p;
  if (!Array.isArray(ids) || !Array.isArray(parents) || !Array.isArray(rects) || !Array.isArray(fields)) return false;
  const n = ids.length;
  if (parents.length !== n || rects.length !== n * 4 || fields.length % 5 !== 0) return false;
  if (!ids.every((id) => typeof id === "string")) return false;
  const numbers = (a: unknown[]) => a.every((x) => typeof x === "number" && Number.isFinite(x));
  if (!numbers(rects) || !numbers(fields)) return false;
  for (let k = 0; k < fields.length; k += 5) if (!Number.isInteger(fields[k]) || fields[k]! < 0 || fields[k]! >= n) return false;
  return parents.every((x, i) => Number.isInteger(x) && x >= -1 && x < n && x !== i);
}
