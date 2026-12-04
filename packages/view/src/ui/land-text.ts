/**
 * What the landscape and the land abroad say when the pointer meets them, without DOM: the small sign
 * under the pointer and the card of a click. Only facts of the model, in the words of `core` (`CROSSING_TEXT`,
 * `ABROAD_TEXT`, `gateReason`), so the window, the legend and `look` say the same.
 *
 * Roads, bridges, packages and border crossings are not nodes of the city: they have a card of their own instead of
 * the selection card, and a click on a package selects the cities whose projects use it.
 */

import {
  cityCrossings,
  Crossing,
  CrossingFlag,
  hasAbroad,
  isContainer,
  summarizeAbroad,
  type AbroadGate,
  type AbroadSide,
  type CityPackage,
} from "@codecivitas/core";
import type { LandFeature } from "../render/abroad-view.js";
import { labelOf } from "./places.js";
import { formatNumber } from "./number.js";
import { localTable, messages } from "../i18n/i18n.js";
import { moreTextDe, NOM_N } from "../i18n/core/more-de.js";
import {
  ABROAD_STATE_TEXT_L as ABROAD_STATE_TEXT,
  ABROAD_TEXT_L as ABROAD_TEXT,
  gateReasonL as gateReason,
} from "../i18n/core/abroad.js";
import { againstFlowText, CROSSING_TEXT_L as CROSSING_TEXT } from "../i18n/core/landscape.js";
import { carParkCard, carParkSignL } from "./car-park-text.js";
import { specialCard, specialSignL } from "./special-text.js";

const m = messages("land.text", {
  // Projects after a colon (das Projekt).
  more: { en: "{names} and {count} more", de: moreTextDe("{names} und {count} {weitere}", NOM_N) },
  readFromFiles: { en: "read from the project files: approximate", de: "aus den Projektdateien gelesen: ungefähr" },
  approximateFrom: { en: "approximate, from {by}", de: "ungefähr, aus {by}" },
  backDoor: { en: "back door: {from} may see the internals of {to} (InternalsVisibleTo)", de: "Hintertür: {from} darf in das Innere von {to} sehen (InternalsVisibleTo)" },
  backDoorBetween: {
    en: "back door between {a} and {b}: {from} may see the internals of {to} (InternalsVisibleTo)",
    de: "Hintertür zwischen {a} und {b}: {from} darf in das Innere von {to} sehen (InternalsVisibleTo)",
  },
  dependsOn: {
    en: { one: "{from} depends on {to}: {count} place in the code", other: "{from} depends on {to}: {count} places in the code" },
    de: { one: "{from} hängt von {to} ab: {count} Stelle im Code", other: "{from} hängt von {to} ab: {count} Stellen im Code" },
  },
  crossingBetween: { en: "{word} between {a} and {b}, {width} m wide", de: "{word} zwischen {a} und {b}, {width} m breit" },
  ferry: { en: "the only dependency between the two folders, and a weak one", de: "die einzige Abhängigkeit zwischen den beiden Ordnern, und eine schwache" },
  minor: {
    en: "not one of the main connections; laid so that every two dependent folders have a crossing",
    de: "keine der Hauptverbindungen; angelegt, damit je zwei abhängige Ordner einen Übergang haben",
  },
  cycle: { en: "inside a cycle: the two projects depend on each other", de: "in einem Zyklus: die beiden Projekte hängen voneinander ab" },
  usedBy: {
    en: { one: "used by {count} project: {names}", other: "used by {count} projects: {names}" },
    de: { one: "benutzt von {count} Projekt: {names}", other: "benutzt von {count} Projekten: {names}" },
  },
  typesUsing: {
    en: { one: "{count} type in the projects that use it", other: "{count} types in the projects that use it" },
    de: { one: "{count} Typ in den Projekten, die es benutzen", other: "{count} Typen in den Projekten, die es benutzen" },
  },
  versionUnknown: { en: "version not known", de: "Version nicht bekannt" },
  version: { en: "version {version}", de: "Version {version}" },
  versions: { en: "versions {versions}", de: "Versionen {versions}" },
  useConditional: { en: "every use stands under a condition that was not evaluated", de: "jede Verwendung steht unter einer Bedingung, die nicht ausgewertet wurde" },
  packageKind: { en: "package · {form}", de: "Paket · {form}" },
  manyVersions: { en: "used in more than one version", de: "in mehr als einer Version benutzt" },
  projectOutside: { en: "project outside the solution; its file: {state}", de: "Projekt außerhalb der Solution; seine Datei: {state}" },
  projectOutsideIn: { en: "project outside the solution, in {country} ({side}); its file: {state}", de: "Projekt außerhalb der Solution, in {country} ({side}); seine Datei: {state}" },
  unresolvedKind: { en: "{kind} that does not resolve", de: "{kind}, der sich nicht auflösen lässt" },
  unresolved: { en: "reference that does not resolve", de: "Verweis, der sich nicht auflösen lässt" },
  referredBy: {
    en: { one: "referred to by {count} project: {names}", other: "referred to by {count} projects: {names}" },
    de: { one: "{count} Projekt verweist darauf: {names}", other: "{count} Projekte verweisen darauf: {names}" },
  },
  referenceConditional: { en: "every reference stands under a condition that was not evaluated", de: "jeder Verweis steht unter einer Bedingung, die nicht ausgewertet wurde" },
  closedBecause: { en: "closed: {reason}", de: "geschlossen: {reason}" },
  closed: { en: "closed", de: "geschlossen" },
  roadProject: { en: "{from} refers to {name} (a project outside the solution)", de: "{from} verweist auf {name} (ein Projekt außerhalb der Solution)" },
  roadUnresolvedKind: { en: "{from} refers to {name} ({kind} that does not resolve)", de: "{from} verweist auf {name} ({kind}, der sich nicht auflösen lässt)" },
  roadUnresolved: { en: "{from} refers to {name} (a reference that does not resolve)", de: "{from} verweist auf {name} (ein Verweis, der sich nicht auflösen lässt)" },
  roadClosedBecause: { en: "the crossing is closed: {reason}", de: "der Grenzübergang ist geschlossen: {reason}" },
  roadClosed: { en: "the crossing is closed", de: "der Grenzübergang ist geschlossen" },
  countryWhat: { en: "a folder beyond the solution, in the {side}: another repository or solution", de: "ein Ordner außerhalb der Solution, im {side}: ein anderes Repository oder eine andere Solution" },
  countryProjects: {
    en: { one: "{count} project referred to: {names}", other: "{count} projects referred to: {names}" },
    de: { one: "{count} Projekt, auf das verwiesen wird: {names}", other: "{count} Projekte, auf die verwiesen wird: {names}" },
  },
  notAnalysed: { en: "not analysed, so nothing is known about what stands here", de: "nicht analysiert, darum ist unbekannt, was hier steht" },
  packages: {
    en: { one: "{count} package the solution uses ({kinds})", other: "{count} packages the solution uses ({kinds})" },
    de: { one: "{count} Paket, das die Solution benutzt ({kinds})", other: "{count} Pakete, die die Solution benutzt ({kinds})" },
  },
  drifting: { en: "{count} in more than one version", de: "{count} in mehr als einer Version" },
  harbour: { en: "Harbour", de: "Hafen" },
  north: { en: "north", de: "Norden" },
  west: { en: "west", de: "Westen" },
});

/** The side of the land a neighbour country lies on: "north", "Norden". */
const SIDE_WORDS: Readonly<Record<AbroadSide, string>> = localTable(() => ({ north: m("north"), west: m("west") }));

/** "3 warehouses": a count with the word of core, one or many. */
const countOf = (n: number, words: { word: string; many: string }) => `${formatNumber(n)} ${n === 1 ? words.word : words.many}`;

/** The card of something in the landscape or abroad. */
export interface LandCard {
  title: string;
  /** What it is, in a word or two: "bridge", "package · warehouse", "border crossing · closed". */
  kind: string;
  lines: string[];
  /** Something is wrong here (a closed crossing, a way against the flow): the card says so first and marks it. */
  warning?: string;
  /** City nodes a click selects: the projects that use a package or refer to a crossing. Empty for none. */
  select: number[];
}

/** At most this many names in one line. */
const LISTED = 6;

function names(city: CityPackage, nodes: readonly number[]): string {
  const valid = nodes.filter((i) => i > 0 && i < city.nodeCount);
  const shown = valid.slice(0, LISTED).map((i) => labelOf(city, i));
  return valid.length > LISTED ? m("more", { names: shown.join(", "), count: valid.length - LISTED }) : shown.join(", ");
}

/** "from the project files (approximate)" where the references were not evaluated by a build. */
export function abroadSourceNote(city: CityPackage): string | null {
  if (!hasAbroad(city)) return null;
  const a = city.abroad;
  if (a.origin === "rule") return a.by === "projectFiles" || a.by === undefined ? m("readFromFiles") : m("approximateFrom", { by: a.by });
  return null;
}

function gateKind(g: AbroadGate): string {
  return g.closed ? ABROAD_TEXT.closedGate.word : ABROAD_TEXT.gate.word;
}

/** The card for a feature, or null if the package does not (or no longer) carry it. */
export function landCard(city: CityPackage, feature: LandFeature): LandCard | null {
  // A special place has a card of its own (`special-text.ts`).
  if (feature.kind === "special") return specialCard(city, feature.index);
  // So has a car park (`car-park-text.ts`).
  if (feature.kind === "carPark") return carParkCard(city, feature.node);
  const abroad = hasAbroad(city) ? city.abroad : null;
  const note = abroadSourceNote(city);
  if (feature.kind === "crossing") {
    const c = cityCrossings(city)[feature.index];
    if (!c) return null;
    const text = CROSSING_TEXT[c.kind] ?? CROSSING_TEXT[Crossing.Bridge];
    const lines: string[] = [];
    const from = labelOf(city, c.from);
    const to = labelOf(city, c.to);
    const between = c.sides[0] !== c.from || c.sides[1] !== c.to ? { a: labelOf(city, c.sides[0]), b: labelOf(city, c.sides[1]) } : null;
    if (c.kind === Crossing.Footbridge) {
      lines.push(between ? m("backDoorBetween", { ...between, from, to }) : m("backDoor", { from, to }));
    } else {
      lines.push(m("dependsOn", { from, to, count: c.locations }));
      if (between) lines.push(m("crossingBetween", { word: text.word, ...between, width: c.width }));
      if (c.kind === Crossing.Ferry) lines.push(m("ferry"));
    }
    if (c.flags & CrossingFlag.Minor) lines.push(m("minor"));
    const warning = c.flags & CrossingFlag.Cycle ? m("cycle") : c.flags & CrossingFlag.Against ? againstFlowText() : undefined;
    return { title: `${labelOf(city, c.from)} → ${labelOf(city, c.to)}`, kind: text.word, lines, ...(warning ? { warning } : {}), select: [c.from, c.to] };
  }
  if (!abroad) return null;
  if (feature.kind === "package") {
    const p = abroad.packages[feature.index];
    if (!p) return null;
    const lines = [m("usedBy", { count: p.users.length, names: names(city, p.users) }), m("typesUsing", { count: p.types })];
    lines.push(p.versions.length === 0 ? m("versionUnknown") : p.versions.length === 1 ? m("version", { version: p.versions[0]! }) : m("versions", { versions: p.versions.join(", ") }));
    if (p.conditional) lines.push(m("useConditional"));
    if (note) lines.push(note);
    const form = isContainer(p) ? ABROAD_TEXT.container.word : ABROAD_TEXT.warehouse.word;
    return { title: p.name, kind: m("packageKind", { form }), lines, ...(p.versions.length > 1 ? { warning: m("manyVersions") } : {}), select: [...p.users] };
  }
  if (feature.kind === "gate") {
    const g = abroad.gates[feature.index];
    if (!g) return null;
    const lines: string[] = [];
    if (g.kind === "project") {
      const country = g.country !== undefined ? abroad.countries[g.country] : undefined;
      const state = ABROAD_STATE_TEXT[g.state ?? "notChecked"];
      lines.push(country ? m("projectOutsideIn", { country: country.label, side: g.side ? SIDE_WORDS[g.side] : "", state }) : m("projectOutside", { state }));
    } else lines.push(g.refKind ? m("unresolvedKind", { kind: g.refKind }) : m("unresolved"));
    if (g.path) lines.push(g.path);
    lines.push(m("referredBy", { count: g.users.length, names: names(city, g.users) }));
    if (g.conditional) lines.push(m("referenceConditional"));
    if (note) lines.push(note);
    const reason = g.closed ? gateReason(g) : "";
    return { title: g.name, kind: gateKind(g), lines, ...(g.closed ? { warning: reason ? m("closedBecause", { reason }) : m("closed") } : {}), select: [...g.users] };
  }
  if (feature.kind === "borderRoad") {
    const r = abroad.roads[feature.index];
    const g = r ? abroad.gates[r.gate] : undefined;
    if (!r || !g) return null;
    const from = labelOf(city, r.from);
    const lines = [g.kind === "project" ? m("roadProject", { from, name: g.name }) : g.refKind ? m("roadUnresolvedKind", { from, name: g.name, kind: g.refKind }) : m("roadUnresolved", { from, name: g.name })];
    const reason = g.closed ? gateReason(g) : "";
    return { title: `${from} → ${g.name}`, kind: ABROAD_TEXT.road.word, lines, ...(g.closed ? { warning: reason ? m("roadClosedBecause", { reason }) : m("roadClosed") } : {}), select: [r.from] };
  }
  if (feature.kind === "country") {
    const c = abroad.countries[feature.index];
    if (!c) return null;
    const projects = c.gates.map((k) => abroad.gates[k]).filter((g): g is AbroadGate => g !== undefined);
    const lines = [m("countryWhat", { side: SIDE_WORDS[c.side] }), m("countryProjects", { count: projects.length, names: projects.map((g) => g.name).join(", ") }), m("notAnalysed")];
    return { title: c.label, kind: ABROAD_TEXT.country.word, lines, select: [...new Set(projects.flatMap((g) => g.users))].sort((a, b) => a - b) };
  }
  const s = summarizeAbroad(city);
  if (!s) return null;
  const kinds = [s.warehouses > 0 ? countOf(s.warehouses, ABROAD_TEXT.warehouse) : "", s.containers > 0 ? countOf(s.containers, ABROAD_TEXT.container) : ""].filter((k) => k !== "");
  const lines = [m("packages", { count: s.packages, kinds: kinds.join(", ") })];
  if (s.drifting > 0) lines.push(m("drifting", { count: s.drifting }));
  if (note) lines.push(note);
  return { title: m("harbour"), kind: ABROAD_TEXT.harbour.word, lines, select: [] };
}

/** The small sign under the pointer: "Newtonsoft.Json · package", "Shop.Web → Shop.Core · bridge, against the flow". */
export function landHover(city: CityPackage, feature: LandFeature): string | null {
  if (feature.kind === "special") return specialSignL(city, feature.index);
  if (feature.kind === "carPark") return carParkSignL(city, feature.node);
  const card = landCard(city, feature);
  if (!card) return null;
  if (feature.kind === "harbour") return `${card.title} · ${card.lines[0]}`;
  const flag = feature.kind === "crossing" && card.warning ? `, ${card.warning.split(":")[0]}` : "";
  return `${card.title} · ${card.kind}${flag}`;
}
