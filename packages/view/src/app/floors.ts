/**
 * Floors of an opened building, without DOM and without three.js: the members of a type become a stack of
 * slabs, top first in the order of the source text, each as thick as its lines. The building is then a minimap of
 * the class next to the code panel.
 *
 *   layoutFloors   members → slabs with their place in the stack (shares of the height)
 *   paintFloors    slabs → what the renderer draws: metres, colours by lens, the mark, the slab under the pointer
 *   floorTitle     what a slab is called when the pointer rests on it
 *
 * Decisions:
 *
 * - **Only member lines count.** Blank lines, comments and the head of the type between members are not floors:
 *   they would be empty slabs that answer no question. The height of the building is shared out among the lines
 *   of the members, so the floors add up to the body of the building and every slab is something to click.
 * - **Members without known lines** (no file, or no line numbers) cannot be placed. They come last, as the code
 *   panel lists them, with their lines of code as thickness, and are drawn subdued: they are part of the type but
 *   there is no place in the text to go to.
 * - **Partial types.** All files are one stack, file after file, separated by a wider gap. The file the panel
 *   shows is drawn in full, the others subdued; a click on a subdued floor opens its file.
 * - **Thin floors: readability before accuracy.** A slab is never thinner than `FLOOR_MIN_SHARE` of the height
 *   (2.5 %, about ten pixels of an opened building that is 400 pixels tall). Floors below that are raised to it and the
 *   thicker ones give up the room in proportion. That works while few floors are thin. If raising them would
 *   take more than `FLOOR_THIN_BUDGET` of the height (40 %), neighbouring thin floors of the same file are merged
 *   into one slab that stands for several members, in groups of equal size, so that at most about sixteen thin
 *   slabs remain. A type with 200 one-line members becomes a readable stack instead of 200 hairlines; the exact
 *   lines are in the code panel, one click away.
 */

import type { MemberRelations } from "@codecivitas/core";
import { slabSeam, type Cutaway, type CutSlab } from "../render/cutaway.js";
import type { SignMark } from "../render/labels-layout.js";
import { memberLabel, memberTitle, type Floor } from "../ui/code.js";
import { RELATION_COLORS } from "./relations.js";
import { FLOOR_VERDICT_WORDS, VERDICT_COLORS, type FloorVerdict } from "./unused-verdict.js";
import { floorComplexityText, floorTier, FLOOR_NO_CODE, FLOOR_TIER_COLORS } from "./complexity.js";
import { TIER_STATE_COLORS } from "../render/lens-ramp.js";
import { FLOOR_CHANGE_COLORS, slabChange, slabChangeWords, type FloorChanges } from "./floor-changes.js";
import { messages } from "../i18n/i18n.js";

const t = messages("floors", {
  lines: { en: { one: "{count} line", other: "{count} lines" }, de: { one: "{count} Zeile", other: "{count} Zeilen" } },
  members: { en: "{count} members", de: "{count} Member" },
  noCodePaths: { en: "no code paths", de: "keine Codepfade" },
  highest: { en: "highest {complexity} ({name})", de: "höchste {complexity} ({name})" },
  complexityNotKnown: { en: "complexity not known", de: "Komplexität nicht bekannt" },
  marked: { en: "{count} of them marked by the analysis of use", de: "{count} davon von der Nutzungsanalyse markiert" },
  noPlace: { en: "place in the source unknown", de: "Stelle im Quelltext unbekannt" },
  inFile: { en: "in {file}", de: "in {file}" },
  fileNumber: { en: "file {number}", de: "Datei {number}" },
  uses: { en: "uses the chosen member {count}×", de: "benutzt den gewählten Member {count}×" },
  usedBy: { en: "used by the chosen member {count}×", de: "vom gewählten Member {count}× benutzt" },
});

/** A slab is at least this share of the height of the stack. */
export const FLOOR_MIN_SHARE = 1 / 40;
/** Thin floors may take up to this share of the height before they are merged. */
export const FLOOR_THIN_BUDGET = 0.4;
/** Gap between two files of a partial type, as a share of the height. */
export const FLOOR_FILE_GAP = 0.012;

/**
 * Colours of the floors, one place per colour. By day (overview) a floor shows the visibility of its member; at
 * dusk (relations lens) it shows its part in the relations. Dusk colours are light on dark and work on a dark
 * ground as they are; the two day colours are mid tones that read on a light and on a dark ground.
 */
export const FLOOR_COLORS = {
  /** Overview: a public member, the surface of the type. */
  public: "#2f9e8f",
  /** Overview: everything that is not public. */
  internal: "#8794a2",
  /** Relations: the floor the arcs start from. */
  chosen: "#fff3dc",
  /** Relations: the chosen member calls or uses this one (warm, as for buildings). */
  dependency: RELATION_COLORS.dependency,
  /** Relations: this one calls or uses the chosen member (cool). */
  dependent: RELATION_COLORS.dependent,
  mutual: RELATION_COLORS.mutual,
  /** Relations: a member that has relations, but none with the chosen one. */
  active: "#70839a",
  /** Relations: a member without known relations. */
  idle: "#2c3746",
  /** Relations: the model knows no relations between members. */
  plain: "#56667b",
} as const;

export interface FloorSlab {
  /** Members of the slab in source order; several if thin floors were merged. */
  members: Floor[];
  /** Place in the stack as shares of its height, measured from the top: 0 is the top, 1 the ground. */
  from: number;
  to: number;
  /** File of the type the members are in; null: place unknown. */
  file: number | null;
  /** Lines the slab stands for. */
  lines: number;
}

export interface FloorStack {
  slabs: FloorSlab[];
  /** Lines of all members together. */
  lines: number;
  /** True if thin floors were merged into slabs of several members. */
  merged: boolean;
}

export interface FloorLayoutOptions {
  minShare?: number;
  thinBudget?: number;
  fileGap?: number;
}

/** Lines of a member as the floor counts them: its span in the file, or its lines of code if the span is unknown. */
export function floorLines(f: Floor): number {
  if (placeKnown(f)) return f.end - f.start + 1;
  return Math.max(1, f.loc);
}

export function placeKnown(f: Floor): boolean {
  return f.file !== null && f.start > 0 && f.end >= f.start;
}

/** The section a floor belongs to: its file, or -1 when its place is unknown. */
function sectionOf(f: Floor): number {
  return placeKnown(f) ? f.file! : -1;
}

/**
 * The stack for the members of a type. `floors` are in source order (`memberRows`): by file and line, members
 * without a place last.
 */
export function layoutFloors(members: readonly Floor[], options: FloorLayoutOptions = {}): FloorStack {
  const minShare = options.minShare ?? FLOOR_MIN_SHARE;
  const budget = options.thinBudget ?? FLOOR_THIN_BUDGET;
  if (members.length === 0) return { slabs: [], lines: 0, merged: false };
  // A member with a file but without lines has no place either: it goes to the end with the others.
  const floors = [...members.filter(placeKnown), ...members.filter((m) => !placeKnown(m))];

  const lines = floors.map(floorLines);
  const total = lines.reduce((a, b) => a + b, 0);
  const thin = lines.map((l) => l / total < minShare);
  const thinCount = thin.filter(Boolean).length;
  const maxThin = Math.max(1, Math.floor(budget / minShare + 1e-9));
  const chunk = thinCount <= maxThin ? 1 : Math.ceil(thinCount / maxThin);

  // Groups: a thick floor on its own; a run of thin floors of one file in parts of nearly equal size.
  const groups: { members: Floor[]; lines: number; section: number }[] = [];
  for (let i = 0; i < floors.length; ) {
    const section = sectionOf(floors[i]!);
    if (!thin[i]) {
      groups.push({ members: [floors[i]!], lines: lines[i]!, section });
      i++;
      continue;
    }
    let end = i;
    while (end < floors.length && thin[end] && sectionOf(floors[end]!) === section) end++;
    const run = end - i;
    const parts = Math.ceil(run / chunk);
    for (let p = 0; p < parts; p++) {
      const a = i + Math.floor((p * run) / parts);
      const b = i + Math.floor(((p + 1) * run) / parts);
      let sum = 0;
      for (let k = a; k < b; k++) sum += lines[k]!;
      groups.push({ members: floors.slice(a, b), lines: sum, section });
    }
    i = end;
  }

  // Shares: proportional to the lines; what is below the minimum is raised, the rest shrinks in proportion.
  const share = groups.map((g) => g.lines / total);
  if (groups.length * minShare >= 1) share.fill(1 / groups.length);
  else {
    const fixed = new Uint8Array(groups.length);
    for (let round = 0; round < groups.length; round++) {
      let fixedCount = 0;
      let free = 0;
      for (let k = 0; k < groups.length; k++) {
        if (fixed[k]) fixedCount++;
        else free += groups[k]!.lines;
      }
      const scale = free > 0 ? (1 - fixedCount * minShare) / (free / total) : 0;
      let changed = false;
      for (let k = 0; k < groups.length; k++) {
        if (fixed[k]) continue;
        share[k] = (groups[k]!.lines / total) * scale;
        if (share[k]! < minShare - 1e-12) {
          fixed[k] = 1;
          share[k] = minShare;
          changed = true;
        }
      }
      if (!changed) break;
    }
  }

  // Places: top down, with a gap where the file changes.
  let borders = 0;
  for (let k = 1; k < groups.length; k++) if (groups[k]!.section !== groups[k - 1]!.section) borders++;
  const gap = borders > 0 ? Math.min(options.fileGap ?? FLOOR_FILE_GAP, 0.2 / borders) : 0;
  const usable = 1 - borders * gap;
  const slabs: FloorSlab[] = [];
  let at = 0;
  groups.forEach((g, k) => {
    if (k > 0 && g.section !== groups[k - 1]!.section) at += gap;
    const to = k === groups.length - 1 ? 1 : at + share[k]! * usable;
    slabs.push({ members: g.members, from: at, to, file: g.section < 0 ? null : g.section, lines: g.lines });
    at = to;
  });
  return { slabs, lines: total, merged: chunk > 1 };
}

/** Index of the slab that holds a member, -1 if none does. */
export function slabOfMember(stack: FloorStack | null, memberId: string | null | undefined): number {
  if (!stack || !memberId) return -1;
  return stack.slabs.findIndex((s) => s.members.some((m) => m.id === memberId));
}

/**
 * The member a click on a slab goes to: the first of the slab whose place in the text is known. Null for a slab
 * of members without a place.
 */
export function floorTarget(stack: FloorStack | null, slab: number): Floor | null {
  const s = stack?.slabs[slab];
  if (!s) return null;
  return s.members.find(placeKnown) ?? null;
}

/**
 * How the lens colours the floors. `unused`: by the verdict of the analysis of use on each member. `complexity`: by
 * the cyclomatic complexity of each member on the McCabe bands (`memberComplexityTier`), the ramp of the lens; a
 * member without a value is grey and hatched, unless it has no code paths (`slabComplexity`).
 */
export type FloorLens = "visibility" | "relations" | "unused" | "complexity" | "changes" | "fact";

/**
 * What a floor shows from the lens data (`floor-facts.ts`): its colour, how strong it is (a merged
 * slab shows its strongest member), and whether it carries a doubt (hatched). Null: nothing to say, the idle colour.
 */
export interface FloorClass {
  color: string;
  rank: number;
  hatched?: boolean;
}

export interface FloorPaintOptions {
  /** Node index of the building. */
  node: number;
  /** Height of the body the slabs fill, in metres. */
  height: number;
  lens: FloorLens;
  /** File of the type the code panel shows. */
  file: number;
  /** Member the arcs start from (`scene.open.symbol`), or null. */
  chosen: string | null;
  /** Member being read, as the code panel reports it; carries the mark. */
  reading: string | null;
  /** Slab under the pointer. */
  hover: number | null;
  /** Callers and callees of the chosen member, when the relations lens shows them; else null. */
  relations: MemberRelations | null;
  /** ID of the type, to tell relations inside the type from those to other types. */
  typeId: string;
  /** Lens Unused: the members the analysis marks, by ID (`floorVerdicts`). */
  verdicts?: ReadonlyMap<string, FloorVerdict> | null;
  /** Lens Changes: which members are new, changed or stayed (`floorChanges`). */
  changes?: FloorChanges | null;
  /** Slabs whose lines changed since the last commit (`touchedSlabs` in `construction.ts`): they carry a scaffold. */
  construction?: ReadonlySet<number> | null;
  /** The signs in the code by slab (`floorSigns`): a small plate at the floor, in every lens. */
  signs?: ReadonlyMap<number, SignMark> | null;
  /** With `lens: "fact"`: what each member shows (kinds of methods, entrances, diagnostics, refactor list). */
  factClass?: ((floor: Floor) => FloorClass | null) | null;
  /** With `lens: "fact"`: the colour of a floor without anything to say. */
  factIdle?: string;
}

/** What the renderer draws for the stack: slabs in metres with their colours, the mark and the hover. */
export function paintFloors(stack: FloorStack, options: FloorPaintOptions): Cutaway {
  const { height } = options;
  const roles = options.lens === "relations" && options.relations?.known ? rolesInType(options.relations, options.typeId) : null;
  const carriers = options.lens === "complexity" ? complexityCarriers(stack) : null;
  let thinnest = Infinity;
  const slabs: CutSlab[] = stack.slabs.map((s, k) => {
    thinnest = Math.min(thinnest, (s.to - s.from) * height);
    const verdict = options.lens === "unused" ? slabVerdict(s, options.verdicts) : null;
    const tier = options.lens === "complexity" ? slabComplexity(s, carriers!) : null;
    const change = options.lens === "changes" && options.changes ? slabChange(s, options.changes) : null;
    const fact = options.lens === "fact" && options.factClass ? slabFact(s, options.factClass) : null;
    const color = options.lens === "fact"
      ? (fact?.color ?? options.factIdle ?? FLOOR_COLORS.idle)
      : change
      ? FLOOR_CHANGE_COLORS[change]
      :
      options.lens === "relations"
        ? relationColor(s, options.chosen, roles)
        : options.lens === "unused"
          ? verdict
            ? VERDICT_COLORS[verdict]
            : FLOOR_COLORS.idle
          : options.lens === "complexity"
            ? tier === "unknown"
              ? TIER_STATE_COLORS.unknown
              : tier === "none"
                ? FLOOR_NO_CODE
                : FLOOR_TIER_COLORS[tier!]!
            : visibilityColor(s);
    const slab: CutSlab = { bottom: height * (1 - s.to), top: height * (1 - s.from), color };
    if (verdict === "possible" || tier === "unknown" || fact?.hatched) slab.hatched = true;
    // A weak match of the type: what its floors say rests on that estimate.
    if (options.changes?.weak && (change === "added" || change === "changed")) slab.hatched = true;
    if (s.file !== options.file) slab.muted = true;
    if (options.construction?.has(k)) slab.construction = true;
    const sign = options.signs?.get(k);
    if (sign) slab.sign = sign;
    return slab;
  });
  const mark = slabOfMember(stack, options.reading);
  const hover = options.hover !== null && options.hover >= 0 && options.hover < slabs.length ? options.hover : null;
  return { node: options.node, slabs, seam: slabs.length > 1 ? slabSeam(thinnest, height) : 0, mark: mark < 0 ? null : mark, hover };
}

/** What a slab shows from the lens data: its strongest member's class (a merged slab must not hide one). */
export function slabFact(slab: FloorSlab, classOf: (floor: Floor) => FloorClass | null): FloorClass | null {
  let best: FloorClass | null = null;
  for (const m of slab.members) {
    const c = classOf(m);
    if (c && (!best || c.rank > best.rank)) best = c;
  }
  return best;
}

/**
 * The tier of a slab in the lens Complexity: that of its member; for a slab of several thin members the highest
 * known one (a merged slab must not hide a complex member). Null when no member of the slab carries a value.
 */
export function slabTier(slab: FloorSlab): number | null {
  let best: number | null = null;
  for (const m of slab.members) {
    const t = floorTier(m.complexity);
    if (t !== null && (best === null || t > best)) best = t;
  }
  return best;
}

/** Kinds of members that never have code paths of their own: no complexity is missing on them. */
const NO_CODE_KINDS: ReadonlySet<Floor["kind"]> = new Set(["field", "event"]);
/** Kinds that have code paths only sometimes (an automatic property has none): they count once one of them carries a value. */
const ACCESSOR_KINDS: ReadonlySet<Floor["kind"]> = new Set(["property", "indexer"]);

/** The kinds of members of the stack for which the provider reports a complexity on at least one member. */
export function complexityCarriers(stack: FloorStack): ReadonlySet<Floor["kind"]> {
  const out = new Set<Floor["kind"]>();
  for (const s of stack.slabs) for (const m of s.members) if (floorTier(m.complexity) !== null) out.add(m.kind);
  return out;
}

/**
 * What a slab shows in the lens Complexity: its tier (`slabTier`); `"none"` when no member of it has code paths
 * that could carry a value (fields and events; properties and indexers while the provider reports a value for none
 * of them in this type); `"unknown"` when a member should carry a value and does not (grey, hatched). The hatching
 * stays for real gaps, so it is not spread over every field of a class.
 */
export function slabComplexity(slab: FloorSlab, carriers: ReadonlySet<Floor["kind"]>): number | "none" | "unknown" {
  const tier = slabTier(slab);
  if (tier !== null) return tier;
  const none = slab.members.every((m) => NO_CODE_KINDS.has(m.kind) || (ACCESSOR_KINDS.has(m.kind) && !carriers.has(m.kind)));
  return none ? "none" : "unknown";
}

/** Public if at least half of the lines of the slab belong to public members. */
function visibilityColor(slab: FloorSlab): string {
  let open = 0;
  for (const m of slab.members) if (m.access === "public") open += floorLines(m);
  return open * 2 >= slab.lines ? FLOOR_COLORS.public : FLOOR_COLORS.internal;
}

/**
 * The mark of a slab in the lens Unused: that of its member; for a slab of several thin members the mark that
 * covers most lines, if marked members make up at least half of the slab. Null: used.
 */
export function slabVerdict(slab: FloorSlab, verdicts: ReadonlyMap<string, FloorVerdict> | null | undefined): FloorVerdict | null {
  if (!verdicts || verdicts.size === 0) return null;
  const lines = new Map<FloorVerdict, number>();
  let marked = 0;
  for (const m of slab.members) {
    const v = verdicts.get(m.id);
    if (!v) continue;
    const n = floorLines(m);
    marked += n;
    lines.set(v, (lines.get(v) ?? 0) + n);
  }
  if (marked === 0 || marked * 2 < slab.lines) return null;
  let best: FloorVerdict | null = null;
  for (const [v, n] of lines) if (best === null || n > lines.get(best)!) best = v;
  return best;
}

type Role = "dependency" | "dependent" | "mutual";

/** Role of the members of the same type towards the chosen one: it calls them (warm), they call it (cool). */
function rolesInType(r: MemberRelations, typeId: string): Map<string, Role> {
  const roles = new Map<string, Role>();
  for (const x of r.callees) if (x.type === typeId && x.id !== r.id) roles.set(x.id, "dependency");
  for (const x of r.callers) if (x.type === typeId && x.id !== r.id) roles.set(x.id, roles.has(x.id) ? "mutual" : "dependent");
  return roles;
}

function relationColor(slab: FloorSlab, chosen: string | null, roles: Map<string, Role> | null): string {
  if (chosen !== null && slab.members.some((m) => m.id === chosen)) return FLOOR_COLORS.chosen;
  let role: Role | null = null;
  let known = false;
  let related = false;
  for (const m of slab.members) {
    const r = roles?.get(m.id);
    if (r) role = role === null || role === r ? r : "mutual";
    if (m.callers !== undefined || m.callees !== undefined) known = true;
    if ((m.callers ?? 0) + (m.callees ?? 0) > 0) related = true;
  }
  if (role) return FLOOR_COLORS[role];
  if (!known) return FLOOR_COLORS.plain;
  return related ? FLOOR_COLORS.active : FLOOR_COLORS.idle;
}

/**
 * What a slab is called when the pointer rests on it: "Issue · public method · 24 lines", for a merged slab
 * "Count … Total · 13 members · 31 lines". `typeName` is the simple name of the type (for constructors), `files`
 * the file names of a partial type.
 */
export function floorTitle(
  stack: FloorStack | null,
  slab: number,
  typeName: string,
  options: { files?: readonly string[]; shownFile?: number; relations?: MemberRelations | null; typeId?: string; verdicts?: ReadonlyMap<string, FloorVerdict> | null; complexity?: boolean; changes?: FloorChanges | null } = {},
): string {
  const s = stack?.slabs[slab];
  if (!s) return "";
  const name = (m: Floor) => memberLabel(m.name, m.kind, typeName);
  const lines = t("lines", { count: s.lines });
  const parts: string[] = [];
  const first = s.members[0]!;
  if (s.members.length === 1) parts.push(name(first), memberTitle(first, true), lines);
  else parts.push(`${name(first)} … ${name(s.members[s.members.length - 1]!)}`, t("members", { count: s.members.length }), lines);
  // Lens Complexity: the cyclomatic complexity of the member ("complexity 9 (moderate)"), or the highest of a merged slab;
  // "no code paths" for a field or an event.
  if (options.complexity && stack && slabComplexity(s, complexityCarriers(stack)) === "none") parts.push(t("noCodePaths"));
  else if (options.complexity) {
    if (s.members.length === 1) parts.push(floorComplexityText(first.complexity));
    else {
      const known = s.members.filter((m) => floorTier(m.complexity) !== null);
      const top = known.reduce<Floor | null>((b, m) => (b === null || m.complexity! > b.complexity! ? m : b), null);
      parts.push(top ? t("highest", { complexity: floorComplexityText(top.complexity), name: name(top) }) : t("complexityNotKnown"));
    }
  }
  // Lens Unused: what the analysis says about the member, or about how many of a merged slab.
  if (options.verdicts && options.verdicts.size > 0) {
    const marked = s.members.filter((m) => options.verdicts!.has(m.id));
    if (s.members.length === 1 && marked.length === 1) parts.push(FLOOR_VERDICT_WORDS[options.verdicts.get(first.id)!]);
    else if (marked.length > 0) parts.push(t("marked", { count: marked.length }));
  }
  // Lens Changes: new, changed or unchanged since the analysis compared.
  if (options.changes) parts.push(slabChangeWords(s, options.changes));
  if (s.file === null) parts.push(t("noPlace"));
  else if (options.shownFile !== undefined && s.file !== options.shownFile) parts.push(t("inFile", { file: fileName(options.files?.[s.file]) ?? t("fileNumber", { number: s.file + 1 }) }));
  const r = options.relations;
  if (r?.known && options.typeId !== undefined) {
    const ids = new Set(s.members.map((m) => m.id));
    const count = (list: MemberRelations["callers"]) => list.reduce((sum, x) => (x.type === options.typeId && ids.has(x.id) && x.id !== r.id ? sum + x.count : sum), 0);
    const calls = count(r.callers);
    const called = count(r.callees);
    if (calls > 0) parts.push(t("uses", { count: calls }));
    if (called > 0) parts.push(t("usedBy", { count: called }));
  }
  return parts.join(" · ");
}

function fileName(path: string | undefined): string | undefined {
  return path?.split(/[\\/]/).pop();
}
