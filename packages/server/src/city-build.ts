/**
 * The main thread's side of a city built in the model worker: reading the model file into memory
 * the thread shares, and taking the parts of the city the thread laid out, one part and a few milliseconds at a time.
 * The order of a build and what the server does with it are in `app/city-loader.ts` (`CityLoader.buildInWorker`).
 */

import { open } from "node:fs/promises";
import type { CityPackage, CityPlan, Derived, EncodedCityPackage, LayoutReport, LayoutZoning } from "@codecivitas/core";
import type { WorkerLayout } from "./model-worker.js";
import { unpackSteps } from "./parcel.js";
import { runSteps } from "./slices.js";
import type { ZoningEntry, ZoningType } from "./zoning.js";

/** Bytes read per call when a model file is read into memory. */
const READ_CHUNK = 8 * 1024 * 1024;

/**
 * The bytes of a file twice, one copy for each thread that reads the model (the main thread and the model worker, which
 * gets the second moved), read without blocking the event loop (the reads run in the thread pool of libuv; each chunk
 * is copied once read, about a millisecond per chunk). Before, one `SharedArrayBuffer` served both:
 * its memory went only when both threads had collected their garbage, at Roslyn's compilers 452 MB for 11 s after the
 * city was shown; each copy here is freed by its thread once read (`freeBytes`). A file that grows while it is read is
 * read as far as it was long at the start; one that shrinks, as far as it goes. Either way it is half written, and the
 * next change of it brings a new load.
 */
export async function readTwice(path: string): Promise<[Uint8Array, Uint8Array]> {
  const handle = await open(path, "r");
  try {
    const { size } = await handle.stat();
    const mine = new Uint8Array(size);
    const theirs = new Uint8Array(size);
    let at = 0;
    while (at < size) {
      const { bytesRead } = await handle.read(mine, at, Math.min(READ_CHUNK, size - at), at);
      if (bytesRead === 0) break;
      theirs.set(mine.subarray(at, at + bytesRead), at);
      at += bytesRead;
    }
    return at === size ? [mine, theirs] : [mine.subarray(0, at), theirs.subarray(0, at)];
  } finally {
    await handle.close();
  }
}

/** Frees the memory of bytes read whole (`readTwice`) at once, not with the next major collection; their views are empty then. */
export function freeBytes(bytes: Uint8Array): void {
  const buffer = bytes.buffer as ArrayBuffer & { transfer?: (length: number) => ArrayBuffer; detached?: boolean };
  if (!(buffer instanceof SharedArrayBuffer) && !buffer.detached) buffer.transfer?.(0);
}

/** A city as the model worker laid it out, taken from its parts. */
export interface LaidCity {
  city: CityPackage;
  encodedCity: EncodedCityPackage;
  cityText: Uint8Array;
  plan: CityPlan;
  /** The JSON text of the plan for its file; null when the file holds it already (`planOnDisk` of `lay`). */
  planText: Uint8Array | null;
  /** The token the thread keeps the plan under (`ModelWorker.knowPlan`). */
  planToken: number;
  report: LayoutReport;
  /** Only when the worker was asked for it (a new analysis). */
  derived: Derived | null;
}

/**
 * Takes the parts of a city from the worker, one after the other: each part comes in a message of its own (its copy
 * costs the main thread a few milliseconds) and is unpacked in short turns before the next is asked for. Rejects with
 * `StepsStopped` when `wanted()` says no on the way.
 */
export async function takeLaid(layout: WorkerLayout, parts: number, wanted: () => boolean, sent: CityPlan | null): Promise<LaidCity> {
  const out: Partial<LaidCity> = { derived: null };
  for (let i = 0; i < parts; i++) {
    const part = await layout.part(i);
    switch (part.kind) {
      case "text":
        out.cityText = part.cityText;
        out.encodedCity = (await runSteps(unpackSteps(part.encoded), wanted)) as EncodedCityPackage;
        break;
      case "city":
        out.city = (await runSteps(unpackSteps(part.city), wanted)) as CityPackage;
        break;
      case "plan":
        // The plan sent, when the layout kept it: the same object, so nothing is compared or written again.
        out.plan = part.same && sent ? sent : ((await runSteps(unpackSteps(part.plan), wanted)) as CityPlan);
        out.planText = part.text;
        out.planToken = part.token;
        out.report = part.report;
        break;
      case "derived":
        out.derived = (await runSteps(unpackSteps(part.derived), wanted)) as Derived;
        break;
    }
  }
  if (!out.city || !out.encodedCity || !out.cityText || !out.plan || !out.report || out.planToken === undefined) throw new Error("the worker sent an incomplete city");
  return out as LaidCity;
}

/** Types looked at between two yields of `zoningTypesSteps`. */
const ZONING_STEP_TYPES = 16_384;

/** What `zoningTypesSteps` found: the types to give `ZoningStore.follow`, and the IDs it looked for. */
export interface ZoningTypes {
  types: readonly ZoningType[];
  /** The type IDs (and successors) of the entries it was made for; null when `types` are all the types. */
  wanted: Set<string> | null;
}

/**
 * The types `ZoningStore.follow` (and `zoningSnapshot`) needs to see for this model, found in steps: `follow` builds a
 * map of all the types it is given (about 0.1 s at 100,000 types), but it only looks up the targets of its entries and
 * their successors, unless an entry lost its type and is looked for by name among all types. So unless an entry might
 * be such an orphan, the types its entries name are enough and give the same result. With none, no types at all.
 * `zoningTypesFit` tells whether the result still fits the entries after the steps (the zoning may change meanwhile).
 */
export function* zoningTypesSteps(
  entries: readonly ZoningEntry[],
  types: readonly ZoningType[],
  succession?: (id: string) => string | null | undefined,
): Generator<void, ZoningTypes, undefined> {
  const wanted = new Set<string>();
  for (const e of entries) {
    if (e.kind === "district") continue;
    wanted.add(e.target);
    const next = succession?.(e.target);
    if (typeof next === "string") wanted.add(next);
  }
  if (wanted.size === 0) return { types: [], wanted };
  const subset: ZoningType[] = [];
  const present = new Set<string>();
  for (let i = 0; i < types.length; i++) {
    const t = types[i]!;
    if (wanted.has(t.id)) {
      subset.push(t);
      present.add(t.id);
    }
    if ((i + 1) % ZONING_STEP_TYPES === 0) yield;
  }
  // An entry `follow` would look for by name: its type is not there, it was not lost before, and the succession neither
  // moves it to a type that is there nor marks it lost. Then `follow` needs all the types.
  for (const e of entries) {
    if (e.kind === "district" || present.has(e.target)) continue;
    const next = succession?.(e.target);
    if (next === null) continue;
    if (typeof next === "string" && next !== e.target && present.has(next)) continue;
    if (!e.lost) return { types, wanted: null };
  }
  return { types: subset, wanted };
}

/** True when two zonings lay a city out alike: the same forms, places and rings by ID (in any order). */
export function sameLayoutZoning(a: LayoutZoning | null, b: LayoutZoning | null): boolean {
  const same = <T>(x: ReadonlyMap<string, T> | undefined, y: ReadonlyMap<string, T> | undefined): boolean => {
    if ((x?.size ?? 0) !== (y?.size ?? 0)) return false;
    for (const [k, v] of x ?? []) if (!y!.has(k) || JSON.stringify(v) !== JSON.stringify(y!.get(k))) return false;
    return true;
  };
  return same(a?.types, b?.types) && same(a?.districts, b?.districts) && (a?.ringForm ?? null) === (b?.ringForm ?? null);
}

/** True when the types found for `entries` before still fit the entries of now (a zoning set meanwhile may not). */
export function zoningTypesFit(found: ZoningTypes, entries: readonly ZoningEntry[]): boolean {
  const wanted = found.wanted;
  return wanted === null || entries.every((e) => e.kind === "district" || wanted.has(e.target));
}
