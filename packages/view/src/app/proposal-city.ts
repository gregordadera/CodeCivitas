/**
 * A proposal in the city: which proposal the city shows, and what it shows of it. Pure logic without DOM or
 * three.js, tested in Node; `proposal-ghosts.ts` hands the result to the renderer (`CityRenderer.planPreview`).
 *
 * - **One proposal at a time.** The city shows the proposal the card shows in full: of the open proposals on the
 *   selected building the one the user picked (in the card or in the list of the panel Agent), else the newest.
 *   Nothing selected, or several: nothing is shown.
 * - **All steps of it together.** What goes away, where it would stand, what it would be called.
 * - **Facts and estimates look different.** A lot that is free now gives a plain ghost; a lot from the layout
 *   after the steps (`lot.estimate`) gives a hatched one with a dashed frame, and the district as it would be.
 * - **Members.** A step on a member shows at its floor while its building is open, and as a word at the building
 *   while it is closed. A member that moves has no lot: it would be a floor of the target type.
 */

import {
  namespaceId,
  NodeKind,
  plainLine,
  shortTypeName,
  type CityPackage,
  type PreviewLot,
  type PreviewMember,
  type ProposalEntry,
  type ProposalState,
  type StepPreview,
} from "@codecivitas/core";
import { bodyHeightOf } from "../render/cutaway.js";
import type { PlanPreview } from "../render/plan.js";
import { slabOfMember, type FloorStack } from "./floors.js";
import { formatDecimal, messages } from "../i18n/i18n.js";

/** The texts of this module (`t`, since `m` is a member here). */
const t = messages("proposal.city", {
  constructor: { en: "{type} constructor", de: "{type}-Konstruktor" },
  splitPart: { en: "{name} (new, estimate)", de: "{name} (neu, Schätzung)" },
  splitPartTaken: { en: "{name} (name taken, new, estimate)", de: "{name} (Name vergeben, neu, Schätzung)" },
  room: { en: { one: "{count} building makes room (an estimate)", other: "{count} buildings make room (an estimate)" }, de: { one: "{count} Gebäude macht Platz (eine Schätzung)", other: "{count} Gebäude machen Platz (eine Schätzung)" } },
  nameTaken: { en: "name taken", de: "Name vergeben" },
  estimate: { en: "estimate", de: "Schätzung" },
  removeMember: { en: "{name}: remove", de: "{name}: entfernen" },
  moveMember: { en: "{name}: move", de: "{name}: verschieben" },
  goesAway: { en: "pale with a dashed outline: goes away", de: "blass mit gestricheltem Umriss: fällt weg" },
  conflict: {
    en: "hatched in the warning colour on a crossed frame: the target already has a type of this name, so the move does not compile as written; it would stand there once renamed",
    de: "schraffiert in der Warnfarbe auf durchkreuztem Rahmen: Am Ziel gibt es schon einen Typ dieses Namens, so kompiliert die Verschiebung nicht; umbenannt stünde er dort",
  },
  ghostSettled: { en: "ghost on a framed lot: where it would stand after the change", de: "Geist auf gerahmtem Grundstück: wo er nach der Änderung stünde" },
  ghostFree: { en: "ghost on a framed lot: where it would stand, a lot that is free now", de: "Geist auf gerahmtem Grundstück: wo er stünde, ein Grundstück, das jetzt frei ist" },
  estimateGrows: {
    en: "hatched ghost and dashed lines: an estimate of the layout after the change, the district would grow or be new",
    de: "schraffierter Geist und gestrichelte Linien: eine Schätzung des Layouts nach der Änderung, das Viertel würde wachsen oder neu entstehen",
  },
  estimateNotFree: { en: "hatched ghost: an estimate of the layout after the change, the ground is not free now", de: "schraffierter Geist: eine Schätzung des Layouts nach der Änderung, der Boden ist jetzt nicht frei" },
  moreAreas: {
    en: { one: "{count} more area of the city would give way, not outlined", other: "{count} more areas of the city would give way, not outlined" },
    de: { one: "{count} weitere Fläche der Stadt würde ausweichen, nicht umrissen", other: "{count} weitere Flächen der Stadt würden ausweichen, nicht umrissen" },
  },
  outline: { en: "dashed outline in the target district: no lot is known, it would stand somewhere in there", de: "gestrichelter Umriss im Zielviertel: Kein Grundstück ist bekannt, er stünde irgendwo darin" },
  roomCaption: {
    en: {
      one: "a building of the district makes room: dashed outline where it stands, hatched ghost and a dashed arrow where it would stand, an estimate",
      other: "{count} buildings of the district make room: dashed outline where they stand, hatched ghost and a dashed arrow where they would stand, an estimate",
    },
    de: {
      one: "ein Gebäude des Viertels macht Platz: gestrichelter Umriss, wo es steht, schraffierter Geist und gestrichelter Pfeil, wo es stünde, eine Schätzung",
      other: "{count} Gebäude des Viertels machen Platz: gestrichelter Umriss, wo sie stehen, schraffierter Geist und gestrichelter Pfeil, wo sie stünden, eine Schätzung",
    },
  },
  touched: { en: "thin frames: types that still refer to it", de: "dünne Rahmen: Typen, die noch darauf verweisen" },
  floorLeaves: { en: "dashed floor: the member goes", de: "gestrichelte Etage: der Member fällt weg" },
  floorArrives: { en: "see-through floor on top: the member would come here", de: "durchsichtige Etage oben: der Member käme hierher" },
  nowhere: { en: "the target district is not in the city yet, so no place is shown", de: "das Zielviertel ist noch nicht in der Stadt, darum ist kein Platz zu sehen" },
  placing: { en: "the places are provisional, the layout after the change follows in a moment", de: "die Plätze sind vorläufig, das Layout nach der Änderung folgt gleich" },
  caption: { en: "In the city: {parts}.", de: "In der Stadt: {parts}." },
});

const OPEN: ReadonlySet<ProposalState> = new Set(["draft", "ordered", "deviates"]);

/** True when a step of the proposal targets the type or one of its members, or moves a member into it. */
export function involves(p: ProposalEntry, type: string): boolean {
  return p.preview.some((s) => s.target === type || (s.op === "move" && s.toType === type));
}

/**
 * The open proposals the card of a type lists: those with a step on it or into it, the picked one first, then the
 * newest first. The first is the one shown in full, in the card and in the city.
 */
export function proposalsAt(list: readonly ProposalEntry[], type: string | undefined, picked: number | null = null): ProposalEntry[] {
  if (type === undefined) return [];
  return list.filter((p) => OPEN.has(p.state) && involves(p, type)).sort((a, b) => Number(b.id === picked) - Number(a.id === picked) || b.id - a.id);
}

/** The pick holds while the selection is one of the types of the picked proposal; else it is given up. */
export function keepPick(list: readonly ProposalEntry[], picked: number | null, select: readonly string[]): number | null {
  if (picked === null || select.length !== 1) return null;
  const p = list.find((x) => x.id === picked);
  return p && OPEN.has(p.state) && involves(p, select[0]!) ? picked : null;
}

/** The proposal the city shows, or null. */
export function shownProposal(list: readonly ProposalEntry[], select: readonly string[], picked: number | null = null): ProposalEntry | null {
  return select.length === 1 ? (proposalsAt(list, select[0], picked)[0] ?? null) : null;
}

/** What the city knows beside the package when a plan is made. */
export interface PlanContext {
  /** Node index of a type or district by ID. */
  indexOf: (id: string) => number | undefined;
  /** The opened building as floors; null while none is open or the floors are not shown (the map from above). */
  floors: { type: string; node: number; stack: FloorStack } | null;
}

/** Words at a building are short: a long name is cut. */
const WORD_MAX = 44;
const word = (text: string) => plainLine(text, WORD_MAX);
/** How a member is called at its building: its name, with its parameters only where overloads have to be told apart. */
function memberWord(m: PreviewMember): string {
  if (m.overloads > 0) return word(m.display);
  const name = m.kind === "constructor" ? t("constructor", { type: shortTypeName(m.typeName).replace(/<.*$/, "") }) : m.name;
  return word(m.display.includes("(") && m.kind !== "constructor" ? `${name}()` : name);
}

/** A floor that would come is at least this thick, so it can be seen on a tall building; metres. */
const FLOOR_MIN = 0.9;

/**
 * What the city shows of a proposal: the plan for `CityRenderer.planPreview`, or null when nothing of it has a place
 * in this city (only notes, or its targets are gone).
 */
export function proposalPlan(city: CityPackage | null, entry: ProposalEntry | null, ctx: PlanContext): PlanPreview | null {
  if (!city || !entry || city.stage !== "full") return null;
  const plan: PlanPreview = { arrivals: [], leaving: [], touched: [], outlines: [], areas: [], floors: [], labels: [] };
  const node = (id: string | undefined) => (id === undefined ? undefined : ctx.indexOf(id));
  // A type that is renamed and moved in one proposal arrives under its new name.
  const renamed = new Map<string, string>();
  for (const s of entry.preview) if (s.op === "rename" && !s.member) renamed.set(s.target, s.newName);
  const moved = new Set(entry.preview.filter((s) => s.op === "move" && !s.member).map((s) => s.target));

  for (const s of entry.preview) {
    if (s.member) {
      memberStep(city, s, s.member.member, plan, ctx);
      continue;
    }
    const at = node(s.target);
    if (at === undefined) continue;
    const name = shortTypeName(s.name);
    switch (s.op) {
      case "remove":
        for (const t of s.removed) pushNode(plan.leaving, node(t.id));
        for (const r of s.referrers) pushNode(plan.touched, node(r.id));
        break;
      case "rename":
        // With a move of the same type the ghost carries the new name.
        if (!moved.has(s.target)) plan.labels.push({ node: at, text: word(`${name} → ${s.newName}`) });
        break;
      case "move": {
        for (const t of s.moved) pushNode(plan.leaving, node(t.id));
        const to = renamed.get(s.target);
        const label = to ? `${name} → ${to}` : name;
        if (s.lot) {
          plan.arrivals.push({ node: at, x: s.lot.x, z: s.lot.z, ...lotLook(s.lot), label: word(label + lotWords(s.lot)) });
          if (s.lot.estimate && s.lot.district) area(plan, s.lot.district);
        } else {
          // No lot: the place in the target district is not known. A district that does not exist yet has no place.
          const district = node(namespaceId(s.toProject, s.toNamespace));
          if (district !== undefined) plan.outlines.push({ node: at, district });
        }
        break;
      }
      case "split": {
        // New types beside the one they are split off from. Their size is not known: a share of its height.
        const members = s.parts.reduce((n, p) => n + Math.max(1, p.members.length), 0);
        for (const part of s.parts) {
          if (!part.lot) continue;
          const share = Math.max(1, part.members.length) / (members + 1);
          plan.arrivals.push({ node: at, x: part.lot.x, z: part.lot.z, w: part.lot.w, d: part.lot.d, height: Math.max(3, city.height[at]! * share), estimate: true, ...(part.lot.conflict ? { conflict: true } : {}), label: word(t(part.lot.conflict ? "splitPartTaken" : "splitPart", { name: part.name })) });
          if (part.lot.district) area(plan, part.lot.district);
        }
        break;
      }
      case "note":
        break;
    }
  }
  // What the layout after the steps grows or moves (`entry.ground`): the districts as they would be, the targets
  // first. Cities and regions that give way are not outlined: their lines would lie over the whole picture.
  if (plan.arrivals.some((a) => a.estimate)) {
    for (const g of entry.ground?.groups ?? []) {
      if (plan.areas.length >= AREAS_MAX) break;
      if (g.id.startsWith("~n:")) area(plan, g);
    }
  }
  // Buildings of a full district that make room for the buildings of the plan (an estimate of the layout after the
  // steps): their new lot as a hatched ghost, the old one as an outline, an arrow between.
  for (const b of entry.ground?.room ?? []) {
    const at = node(b.id);
    if (at === undefined || !Number.isFinite(b.x) || !Number.isFinite(b.z)) continue;
    (plan.room ??= []).push({ node: at, x: b.x, z: b.z, ...(b.w > 0 ? { w: b.w } : {}), ...(b.d > 0 ? { d: b.d } : {}) });
  }
  const empty = plan.arrivals.length + plan.leaving.length + plan.touched.length + plan.outlines.length + plan.floors.length + plan.labels.length + (plan.room?.length ?? 0) === 0;
  return empty ? null : plan;
}

/** Names the room line of a proposal gives at most; the rest is counted. */
export const ROOM_NAMED = 6;

/** What the card and the list say about the buildings that make room: the count, and the first names with how far. */
export interface RoomLine {
  /** "5 buildings make room (an estimate)". */
  text: string;
  /** The buildings named, with their distance in metres ("6 m"), and their node where the city has it. */
  named: { id: string; name: string; distance: string }[];
  /** Buildings beyond the names, counted. */
  more: number;
}

/** "6 m", "4.5 m": as `look` says it (one decimal below 10 m). */
export const metresText = (m: number) => `${m < 10 ? formatDecimal(m, 1).replace(/[.,]0$/, "") : String(Math.round(m))} m`;

/** The line about the buildings that make room for a proposal; null when none does (or an older server). */
export function roomLine(entry: ProposalEntry | null): RoomLine | null {
  const ground = entry?.ground;
  const room = ground?.room ?? [];
  const total = ground?.roomTotal ?? room.length;
  if (total <= 0 || room.length === 0) return null;
  const named = room.slice(0, ROOM_NAMED).map((b) => ({ id: b.id, name: plainLine(b.name, 60), distance: metresText(b.distance) }));
  return { text: t("room", { count: total }), named, more: total - named.length };
}

/** Districts outlined as they would be, at most: the target districts come first, the rest only crowds the ground. */
const AREAS_MAX = 24;

/** How the ghost on a lot looks: an estimate, or a place it cannot have as planned. */
function lotLook(lot: PreviewLot): { estimate?: true; conflict?: true } {
  return { ...(lot.estimate ? { estimate: true as const } : {}), ...(lot.conflict ? { conflict: true as const } : {}) };
}

/** What the words at the ghost add to the name: " (name taken, estimate)". */
function lotWords(lot: PreviewLot): string {
  const words = [...(lot.conflict ? [t("nameTaken")] : []), ...(lot.estimate ? [t("estimate")] : [])];
  return words.length > 0 ? ` (${words.join(", ")})` : "";
}

function area(plan: PlanPreview, g: { x: number; z: number; w: number; d: number }): void {
  if (!plan.areas.some((a) => a.x === g.x && a.z === g.z && a.w === g.w && a.d === g.d)) plan.areas.push({ x: g.x, z: g.z, w: g.w, d: g.d });
}

function pushNode(list: number[], node: number | undefined): void {
  if (node !== undefined && !list.includes(node)) list.push(node);
}

/** A step on a member: at its floor while the building is open, else a word at the building. */
function memberStep(city: CityPackage, s: StepPreview, m: PreviewMember, plan: PlanPreview, ctx: PlanContext): void {
  const at = ctx.indexOf(s.target);
  const name = memberWord(m);
  // The floor of the member in the opened building: its span in metres, and the middle of it for the words.
  const open = at !== undefined && ctx.floors?.node === at ? ctx.floors : null;
  const slab = open ? open.stack.slabs[slabOfMember(open.stack, m.id)] : undefined;
  const body = at !== undefined ? bodyHeightOf(city, at) : 0;
  const span = slab ? { bottom: body * (1 - slab.to), top: body * (1 - slab.from) } : null;
  const say = (text: string) => {
    if (at !== undefined) plan.labels.push({ node: at, text: word(text), ...(span ? { height: (span.bottom + span.top) / 2 } : {}) });
  };
  const leaves = () => {
    if (at !== undefined && span) plan.floors.push({ node: at, ...span, kind: "leaves" });
  };
  switch (s.op) {
    case "remove":
      leaves();
      say(t("removeMember", { name }));
      break;
    case "rename":
      say(`${name} → ${s.newName}`);
      break;
    case "move": {
      leaves();
      const target = shortTypeName(s.toTypeName ?? "");
      say(target ? `${name} → ${target}` : t("moveMember", { name }));
      const to = s.toType === undefined ? undefined : ctx.indexOf(s.toType);
      if (to === undefined) break;
      if (ctx.floors?.node === to) {
        // It would be a floor of the target: on top of its body, as thick as its lines.
        const top = city.height[to]!;
        const thick = Math.max(FLOOR_MIN, Math.min(Math.max(FLOOR_MIN, top * 0.3), m.lines * (city.metresPerLine ?? 0.1)));
        plan.floors.push({ node: to, bottom: top + 0.4, top: top + 0.4 + thick, kind: "arrives" });
        plan.labels.push({ node: to, text: word(`+ ${name}`), height: top + 0.4 + thick / 2 });
      } else plan.labels.push({ node: to, text: word(`+ ${name}`) });
      break;
    }
    case "note":
    case "split":
      break;
  }
}

/**
 * What the camera frames when the user picks a proposal: where it starts and where it ends, together. The
 * buildings that go away or give up a floor, the buildings a ghost takes its form from, the districts the ghosts and
 * outlines stand in, and the buildings that make room. The types that merely refer to it stay out: they may lie all
 * over the city. Node indices, each once, in this order; empty when the plan shows nothing.
 */
export function planFrame(city: CityPackage | null, plan: PlanPreview | null): number[] {
  if (!city || !plan) return [];
  const nodes = new Set<number>();
  const add = (i: number) => {
    if (Number.isInteger(i) && i > 0 && i < city.nodeCount) nodes.add(i);
  };
  plan.leaving.forEach(add);
  for (const f of plan.floors) add(f.node);
  for (const a of plan.arrivals) {
    add(a.node);
    add(districtAt(city, a.x + (a.w ?? city.lot[a.node * 4 + 2]!) / 2, a.z + (a.d ?? city.lot[a.node * 4 + 3]!) / 2));
  }
  for (const o of plan.outlines) {
    add(o.node);
    add(o.district);
  }
  for (const r of plan.room ?? []) add(r.node);
  return [...nodes];
}

/** The smallest district whose lot holds a ground point; -1 if none does. */
function districtAt(city: CityPackage, x: number, z: number): number {
  let best = -1;
  let area = Infinity;
  for (let i = 1; i < city.nodeCount; i++) {
    if (city.kind[i] !== NodeKind.District) continue;
    const o = i * 4;
    const [lx, lz, w, d] = [city.lot[o]!, city.lot[o + 1]!, city.lot[o + 2]!, city.lot[o + 3]!];
    if (x < lx || z < lz || x > lx + w || z > lz + d || w * d >= area) continue;
    best = i;
    area = w * d;
  }
  return best;
}

/**
 * One line for the card under the proposal: how to read what the city shows, in the words of the forms. Null when
 * the city shows nothing of it.
 */
export function planCaption(entry: ProposalEntry | null, plan: PlanPreview | null): string | null {
  if (!entry) return null;
  const parts: string[] = [];
  if (plan) {
    if (plan.leaving.length > 0) parts.push(t("goesAway"));
    const lots = entry.preview.flatMap((s) => (s.member ? [] : s.op === "move" ? [s.lot] : s.op === "split" ? s.parts.map((p) => p.lot) : [])).filter((l): l is PreviewLot => l !== undefined);
    // A settled lot comes from the layout after the steps; any other is a free lot picked now.
    const settled = lots.some((l) => l.settled && !l.estimate && !l.conflict);
    if (plan.arrivals.some((a) => a.conflict)) parts.push(t("conflict"));
    if (plan.arrivals.some((a) => !a.estimate && !a.conflict)) parts.push(settled ? t("ghostSettled") : t("ghostFree"));
    if (plan.arrivals.some((a) => a.estimate && !a.conflict)) parts.push(plan.areas.length > 0 ? t("estimateGrows") : t("estimateNotFree"));
    const more = (entry.ground?.total ?? 0) - plan.areas.length;
    if (plan.areas.length > 0 && more > 0) parts.push(t("moreAreas", { count: more }));
    if (plan.outlines.length > 0) parts.push(t("outline"));
    const room = plan.room?.length ?? 0;
    if (room > 0) parts.push(t("roomCaption", { count: room }));
    if (plan.touched.length > 0) parts.push(t("touched"));
    if (plan.floors.some((f) => f.kind === "leaves")) parts.push(t("floorLeaves"));
    if (plan.floors.some((f) => f.kind === "arrives")) parts.push(t("floorArrives"));
  }
  // A move whose target district is not in the city yet and has no lot: only the card can say it.
  const nowhere = entry.preview.some((s) => s.op === "move" && !s.member && !s.lot) && (plan?.outlines.length ?? 0) === 0;
  if (nowhere && !entry.placing) parts.push(t("nowhere"));
  // The server is still laying out the city after the steps: the places are provisional and move at most once.
  if (entry.placing) parts.push(t("placing"));
  if (parts.length === 0) return null;
  return t("caption", { parts: parts.join("; ") });
}
