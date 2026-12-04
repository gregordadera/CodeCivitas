/**
 * The signs in the code at the floors of an opened building: an `[Obsolete]` on a member, or a
 * task comment (TODO, HACK, FIXME, UNDONE) in it, as a small plate at the facade of its slab, "near only" because only
 * an opened building has floors. The building's own sign already carries the marks of the whole type; the
 * floors say which members they stand on. Pure logic without DOM and without three.js.
 *
 * Decisions:
 *
 * - **Words as code writes them**, the same as on the building's sign: "[Obsolete]", "TODO", "TODO ×2"; no language.
 * - **A merged slab** (several thin members) adds up its members: obsolete if any member is, the tasks of all of them.
 * - **Red** where an obsolete member is an error to use, as the building's sign.
 * - **The keyword** comes from the signs of the type (`TypeDetails.signs`, which name the member); where those are not
 *   there, from the counts of the member (`MemberDetailFacts.signs`) with "TODO" for a task comment. Signs that stand on
 *   the type itself, not on a member, are not on a floor: the building's sign carries them.
 */

import type { CodeSignEntry } from "@codecivitas/core";
import type { SignMark } from "../render/labels-layout.js";
import type { FloorSlab, FloorStack } from "./floors.js";
import { SIGN_ERROR_INK, SIGN_ERROR_INK_NIGHT } from "./type-facts.js";

export interface Tally {
  obsolete: "warning" | "error" | null;
  tasks: number;
  keywords: Map<string, number>;
}

/** What the signs of a type say per member: the strongest obsolete one and the task comments by keyword. */
function byMember(signs: readonly CodeSignEntry[] | null | undefined): Map<string, Tally> {
  const out = new Map<string, Tally>();
  for (const s of signs ?? []) {
    if (!s.member) continue;
    let t = out.get(s.member);
    if (!t) out.set(s.member, (t = { obsolete: null, tasks: 0, keywords: new Map() }));
    if (s.kind === "obsolete") t.obsolete = s.error || t.obsolete === "error" ? "error" : "warning";
    else if (s.kind === "task") {
      t.tasks++;
      const k = (s.via ?? "TODO").toUpperCase();
      t.keywords.set(k, (t.keywords.get(k) ?? 0) + 1);
    }
  }
  return out;
}

/** The sign of one slab; null where none of its members carries one. */
export function slabSign(slab: FloorSlab, members: ReadonlyMap<string, Tally>): SignMark | null {
  let obsolete: "warning" | "error" | null = null;
  let tasks = 0;
  const keywords = new Map<string, number>();
  for (const m of slab.members) {
    const t = members.get(m.id);
    const own = m.facts?.signs;
    const o = t?.obsolete ?? own?.obsolete ?? null;
    if (o === "error" || (o === "warning" && obsolete === null)) obsolete = o;
    const n = t ? t.tasks : (own?.tasks ?? 0);
    tasks += n;
    if (t) for (const [k, c] of t.keywords) keywords.set(k, (keywords.get(k) ?? 0) + c);
    else if (n > 0) keywords.set("TODO", (keywords.get("TODO") ?? 0) + n);
  }
  const words: string[] = [];
  if (obsolete) words.push("[Obsolete]");
  if (tasks > 0) {
    let keyword = "TODO";
    let most = 0;
    for (const [k, c] of keywords) if (c > most || (c === most && k < keyword)) [keyword, most] = [k, c];
    words.push(tasks > 1 ? `${keyword} ×${tasks}` : keyword);
  }
  if (words.length === 0) return null;
  return obsolete === "error" ? { text: words.join(" "), color: SIGN_ERROR_INK, colorNight: SIGN_ERROR_INK_NIGHT } : { text: words.join(" ") };
}

/** The signs of every slab of a stack, by slab; empty when no member carries one. */
export function floorSigns(stack: FloorStack | null | undefined, signs: readonly CodeSignEntry[] | null | undefined): Map<number, SignMark> {
  const out = new Map<number, SignMark>();
  if (!stack) return out;
  const members = byMember(signs);
  stack.slabs.forEach((slab, k) => {
    const sign = slabSign(slab, members);
    if (sign) out.set(k, sign);
  });
  return out;
}
