/**
 * A new analysis renamed types, districts or projects: the city message names the old IDs and their new ones
 * (`city.follow`). What the window holds by ID moves along: selection, marks, camera frame, open code, the history
 * and the steps of the build mode. An ID that is neither listed nor in the new city is gone; it leaves the selection
 * (`keepKnown`), so no empty card stays behind. Pure logic without DOM.
 */

import { shortNameOfId } from "@codecivitas/core";
import type { CityChanges, ResolvedScene } from "@codecivitas/core";
import { messages } from "../i18n/i18n.js";

const m = messages("follow", {
  followedOne: {
    en: "The selection followed {from} to {to}, probably its new name (an estimate on weak evidence; the lens Changes shows why).",
    de: "Die Auswahl wechselte von {from} zu {to}, wahrscheinlich sein neuer Name (eine Schätzung auf schwacher Grundlage; die Linse Änderungen zeigt, warum).",
  },
  followedMany: {
    en: "The selection followed {from} to {to} and {count} more, probably their new names (an estimate on weak evidence; the lens Changes shows why).",
    de: "Die Auswahl wechselte von {from} zu {to} und {count} weiteren, wahrscheinlich ihre neuen Namen (eine Schätzung auf schwacher Grundlage; die Linse Änderungen zeigt, warum).",
  },
});

/** Looks up the new ID of an old one; undefined when it did not change. */
export type FollowIds = (id: string) => string | undefined;

/** A lookup over the pairs of `city.follow`; null without pairs. */
export function followIds(pairs: readonly [string, string][] | undefined): FollowIds | null {
  if (!pairs || pairs.length === 0) return null;
  const map = new Map<string, string>();
  for (const pair of pairs) if (Array.isArray(pair) && typeof pair[0] === "string" && typeof pair[1] === "string") map.set(pair[0], pair[1]);
  return map.size > 0 ? (id) => map.get(id) : null;
}

/** The scene with every ID `next` knows replaced; the same object when nothing changed. */
export function followScene(scene: ResolvedScene, next: FollowIds): ResolvedScene {
  let changed = false;
  const one = (id: string) => {
    const to = next(id);
    if (to === undefined || to === id) return id;
    changed = true;
    return to;
  };
  const out: ResolvedScene = {
    ...scene,
    select: scene.select.map(one),
    marks: scene.marks.map((m) => ({ ...m, at: one(m.at) })),
    camera: scene.camera ? { ...scene.camera, frame: scene.camera.frame.map(one) } : scene.camera,
    open: scene.open ? { ...scene.open, symbol: one(scene.open.symbol) } : scene.open,
  };
  return changed ? out : scene;
}

/**
 * The scene without selected and marked IDs the city does not have; the same object when all are there. Members (the
 * open code) and the camera are left to their own checks.
 */
export function keepKnown(scene: ResolvedScene, has: (id: string) => boolean): ResolvedScene {
  const select = scene.select.filter(has);
  const marks = scene.marks.filter((m) => has(m.at));
  if (select.length === scene.select.length && marks.length === scene.marks.length) return scene;
  return { ...scene, select, marks };
}

/**
 * What the window says when the selection followed probable successors: "The selection followed UploadService to
 * UploadWorker, probably its new name (an estimate on weak evidence; the lens Changes shows why)." `label` names an ID
 * of either city (the old one by the last part of its ID).
 */
export function probablyFollowedText(pairs: readonly [string, string][], label: (id: string) => string): string {
  const old = (id: string) => shortNameOfId(id) ?? id.slice(Math.max(id.lastIndexOf("|"), id.lastIndexOf(".")) + 1);
  const [from, to] = pairs[0]!;
  return pairs.length > 1 ? m("followedMany", { from: old(from), to: label(to), count: pairs.length - 1 }) : m("followedOne", { from: old(from), to: label(to) });
}

/**
 * The probable successors of selected types that a new analysis took away: the selection follows
 * sure matches only (`city.follow`); the changes name weak ones with the ID they had (`ChangedType.fromId`). Pairs
 * [old ID, new ID] for those of `dropped` with a weak successor the city has, in the order of `dropped`.
 */
export function probableSuccessors(dropped: readonly string[], changes: CityChanges | null, has: (id: string) => boolean): [string, string][] {
  if (!changes || dropped.length === 0) return [];
  const next = new Map<string, string>();
  for (const t of changes.types) if (t.weak && t.fromId) next.set(t.fromId, t.id);
  const out: [string, string][] = [];
  for (const id of dropped) {
    const to = next.get(id);
    if (to !== undefined && has(to)) out.push([id, to]);
  }
  return out;
}
