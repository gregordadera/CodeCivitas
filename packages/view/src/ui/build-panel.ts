/**
 * The build mode in the card: the palette of building forms with a small pictogram each, the place of a
 * building in its district, the ring of a district, the way back to the suggestion, and the swap. DOM only, built
 * from what `app/build-mode.ts` knows; every action goes back through the callbacks. Texts of the model only per
 * `textContent`.
 */

import { ZONE_PLACES, ZONE_RINGS, type FreeLotsInfo, type ZoningInfo } from "@codecivitas/core";
import { backLabel, formChoices, freeLotLabel, inForce, type DecidedBy } from "../app/build-mode.js";
import { localTable, messages } from "../i18n/i18n.js";
import { button, h } from "./dom.js";

const t = messages("build.panel", {
  square: { en: "At the square", de: "Am Platz" },
  squareHint: { en: "Stands near the middle of its district (trades lots with a building of the same size)", de: "Steht nahe der Mitte seines Viertels (tauscht das Grundstück mit einem gleich großen Gebäude)" },
  normal: { en: "As laid out", de: "Wie angelegt" },
  normalHint: { en: "Stands where the layout puts it", de: "Steht dort, wo das Layout es hinstellt" },
  edge: { en: "At the edge", de: "Am Rand" },
  edgeHint: { en: "Stands at the edge of its district (trades lots with a building of the same size)", de: "Steht am Rand seines Viertels (tauscht das Grundstück mit einem gleich großen Gebäude)" },
  core: { en: "Core", de: "Kern" },
  coreHint: { en: "The heart of the application: lies in the middle of its city", de: "Das Herz der Anwendung: liegt in der Mitte seiner Stadt" },
  middle: { en: "Middle", de: "Mitte" },
  middleHint: { en: "Workflows and services: lies between the heart and the outside of its city", de: "Abläufe und Dienste: liegt zwischen dem Herzen und dem Rand seiner Stadt" },
  ringEdge: { en: "Edge", de: "Rand" },
  ringEdgeHint: { en: "Technology, connections to the outside, tools: lies at the outside of its city", de: "Technik, Verbindungen nach außen, Werkzeuge: liegt am äußeren Rand seiner Stadt" },
  byYou: { en: "set by you", de: "von dir gesetzt" },
  suggestedBy: { en: "suggested by {agent}", de: "von {agent} vorgeschlagen" },
  suggestedByYourAgent: { en: "suggested by your agent", de: "von deinem Agenten vorgeschlagen" },
  byRules: { en: "by the rules", de: "nach den Regeln" },
  build: { en: "Build", de: "Bauen" },
  asking: { en: "asking the server …", de: "frage den Server …" },
  fixed: { en: "{fixed} The form of an interface, an enum, a delegate or a test cannot be changed.", de: "{fixed} Die Form eines Interface, eines Enum, eines Delegate oder eines Tests lässt sich nicht ändern." },
  kindBy: { en: "Kind of building, {by}:", de: "Gebäudeart, {by}:" },
  kind: { en: "Kind of building", de: "Gebäudeart" },
  theRules: { en: "the rules", de: "die Regeln" },
  formTitle: { en: "{word}: {meaning}. Looks: {look}.{marks}", de: "{word}: {meaning}. Aussehen: {look}.{marks}" },
  placeBy: { en: "Place in its district, {by}:", de: "Platz im Viertel, {by}:" },
  place: { en: "Place in its district", de: "Platz im Viertel" },
  backBuilding: { en: "Takes away what you set for this building", de: "Nimmt zurück, was du für dieses Gebäude gesetzt hast" },
  cancelSwap: { en: "Cancel the swap", de: "Tausch abbrechen" },
  swapWith: { en: "Swap with…", de: "Tauschen mit …" },
  leaveLot: { en: "Leave the lot as it is (Esc)", de: "Das Grundstück lassen, wie es ist (Esc)" },
  swapTitle: { en: "Then click a building of the same size in the same district: the two trade lots", de: "Dann klicke ein gleich großes Gebäude im selben Viertel an: Die beiden tauschen ihre Grundstücke" },
  cancelMove: { en: "Cancel the move", de: "Verschieben abbrechen" },
  moveToFree: { en: "Move to free lot…", de: "Auf freies Grundstück …" },
  moveTitle: { en: "Lists the free lots of this size in the district; choose one and the building moves there", de: "Listet die freien Grundstücke dieser Größe im Viertel; wähle eins, und das Gebäude zieht dorthin" },
  atSquare: { en: "at the square", de: "am Platz" },
  atEdge: { en: "at the edge", de: "am Rand" },
  offNote: { en: " It stands {where} now; the swap or the move sets it to as laid out, and undo puts it back.", de: " Es steht jetzt {where}; Tauschen oder Verschieben setzt es auf „Wie angelegt“, und Rückgängig stellt es zurück." },
  swapNote: { en: "Click a building of the same size in this district to swap lots with it.{off}", de: "Klicke ein gleich großes Gebäude in diesem Viertel an, um mit ihm das Grundstück zu tauschen.{off}" },
  askingLots: { en: "asking the server for free lots …", de: "frage den Server nach freien Grundstücken …" },
  noLot: { en: "No free lot of this size in the district. Swap with a building of the same size instead.", de: "Kein freies Grundstück dieser Größe im Viertel. Tausche stattdessen mit einem gleich großen Gebäude." },
  freeLots: { en: "Free lots", de: "Freie Grundstücke" },
  second: { en: "{lot}, 2nd", de: "{lot}, 2." },
  third: { en: "{lot}, 3rd", de: "{lot}, 3." },
  nth: { en: "{lot}, {n}th", de: "{lot}, {n}." },
  moveToLot: { en: "Move the building to the free lot {lot}", de: "Das Gebäude auf das freie Grundstück {lot} verschieben" },
  freeLotsHead: { en: "Free lots of this size in the district:", de: "Freie Grundstücke dieser Größe im Viertel:" },
  moreLots: { en: "More free lots: drag the building in the city.", de: "Weitere freie Grundstücke: Zieh das Gebäude in der Stadt." },
  ringBy: { en: "Where it lies in its city, {by}:", de: "Lage in seiner Stadt, {by}:" },
  ringNobody: { en: "Where it lies in its city (nobody chose yet):", de: "Lage in seiner Stadt (noch nicht gewählt):" },
  ring: { en: "Where it lies in its city", de: "Lage in seiner Stadt" },
  backDistrict: { en: "Takes away what you set for this district", de: "Nimmt zurück, was du für dieses Viertel gesetzt hast" },
});

/** Pictograms of the forms, lines on a 24 × 24 grid like the icons of the rail: a hint at the building, not its picture. */
export const FORM_ICONS: Readonly<Record<string, readonly string[]>> = {
  office: ["M6 21V4h12v17", "M9 7h2M13 7h2M9 11h2M13 11h2M9 15h2M13 15h2", "M4 21h16"],
  hall: ["M4 9l8-5 8 5z", "M6 9v9M10 9v9M14 9v9M18 9v9", "M3 21h18M4 18h16"],
  station: ["M3 21V10a9 6 0 0 1 18 0v11", "M8 21v-6a4 4 0 0 1 8 0v6", "M2 21h20"],
  warehouse: ["M3 21V9l9-5 9 5v12", "M7 21v-8h10v8", "M7 16h10"],
  factory: ["M3 21V12l5 3v-3l5 3v-3l5 3V4h3v17z"],
  house: ["M4 11l8-7 8 7", "M6 9v12h12V9", "M10 21v-5h4v5", "M16 6V3h2v5"],
  shop: ["M4 9h16l-1.5-5h-13z", "M4 9c0 2 4 2 4 0c0 2 4 2 4 0c0 2 4 2 4 0c0 2 4 2 4 0", "M5 11v10h14V11", "M8 21v-6h4v6"],
  shed: ["M4 12l8-7 8 7", "M6 10v11h12V10", "M9 21v-7h6v7", "M9 14l6 7M15 14l-6 7"],
  police: ["M5 21V9h14v12", "M3 9h18", "M10 9V6h4v3", "M12 6V3", "M9 14h6"],
  fire: ["M3 21V10h12v11", "M5 21v-7h3v7M10 21v-7h3v7", "M15 21V5h4v16", "M15 5l2-2 2 2"],
  hospital: ["M4 21V5h16v16", "M12 8v8M8 12h8", "M2 21h20"],
  post: ["M3 7h18v12H3z", "M3 7l9 7 9-7"],
  power: ["M6 21c1.5-4 1.5-8 0-14h8c-1.5 6-1.5 10 0 14z", "M17 21V9h3v12", "M3 21h19"],
  customs: ["M4 21V6h5v15", "M4 6h5", "M9 11h12", "M13 11v2M17 11v2", "M2 21h9"],
};

/** An SVG pictogram of a form, or of the office for a key it does not know. */
export function formIcon(doc: Document, key: string): SVGSVGElement {
  const NS = "http://www.w3.org/2000/svg";
  const svg = doc.createElementNS(NS, "svg");
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("aria-hidden", "true");
  svg.classList.add("form-icon");
  for (const d of FORM_ICONS[key] ?? FORM_ICONS.office!) {
    const p = doc.createElementNS(NS, "path");
    p.setAttribute("d", d);
    svg.append(p);
  }
  return svg;
}

export interface BuildCallbacks {
  form(key: string): void;
  place(place: (typeof ZONE_PLACES)[number]): void;
  ring(ring: (typeof ZONE_RINGS)[number]): void;
  back(): void;
  /** Start choosing the building to swap with, or stop (null). */
  swap(on: boolean): void;
  /** List the free lots of the building, or stop listing (`lots.free`). Without it the card offers no move. */
  moveList?(on: boolean): void;
  /** Move the building to this free lot (`lots.move`); `words` say where, for undo. */
  moveTo?(lot: { x: number; z: number }, words: string): void;
}

/** Free lots offered in the card at most; the rest is for dragging in 3D. */
export const FREE_LOTS_SHOWN = 12;

const PLACE_LABELS: Record<string, { label: string; hint: string }> = localTable(() => ({
  square: { label: t("square"), hint: t("squareHint") },
  normal: { label: t("normal"), hint: t("normalHint") },
  edge: { label: t("edge"), hint: t("edgeHint") },
}));
const RING_LABELS: Record<string, { label: string; hint: string }> = localTable(() => ({
  core: { label: t("core"), hint: t("coreHint") },
  middle: { label: t("middle"), hint: t("middleHint") },
  edge: { label: t("ringEdge"), hint: t("ringEdgeHint") },
}));

/** "set by you", "suggested by Claude", "by the rules". */
export function byWords(by: DecidedBy, agent: string | null): string {
  if (by === "user") return t("byYou");
  if (by === "agent") return agent ? t("suggestedBy", { agent }) : t("suggestedByYourAgent");
  return t("byRules");
}

/**
 * The build section of the card for one building. `shown` is the key of the form the city shows; `info` what the
 * server said about its zoning (undefined while it is being asked); `swapping` true while the user chooses the
 * building to swap with.
 */
export function buildingSection(
  doc: Document,
  info: ZoningInfo | undefined,
  shown: string | undefined,
  agent: string | null,
  swapping: boolean,
  on: Omit<BuildCallbacks, "ring">,
  /** The free lots while the user chooses one: undefined when not moving, null while the server is asked. */
  moving?: FreeLotsInfo | null,
): HTMLElement {
  const box = h(doc, "section", { cls: "build", attrs: { "aria-label": t("build") } });
  box.append(h(doc, "h3", { text: t("build") }));
  if (!info) {
    box.append(h(doc, "div", { cls: "note", text: t("asking") }));
    return box;
  }
  const agentName = info.agent?.agent ?? agent;
  const form = inForce(info, "form");
  if (info.fixed) {
    // The kind or the test project decides; the palette would offer what the city may not show. The reason
    // is the server's.
    box.append(h(doc, "div", { cls: "note fixed", text: t("fixed", { fixed: info.fixed }) }));
  } else {
    box.append(h(doc, "div", { cls: "muted", text: t("kindBy", { by: byWords(form.by, agentName) }) }));
    const grid = h(doc, "div", { cls: "palette-forms", attrs: { role: "group", "aria-label": t("kind") } });
    for (const c of formChoices(info, shown)) {
      const marks = [c.rule ? t("theRules") : "", c.suggested ? byWords("agent", agentName) : ""].filter((x) => x);
      const b = button(doc, c.word, () => on.form(c.key), {
        cls: `form-choice${c.current ? " current" : ""}${c.suggested ? " suggested" : ""}`,
        title: t("formTitle", { word: c.word, meaning: c.meaning, look: c.look, marks: marks.length > 0 ? ` (${marks.join(", ")})` : "" }),
        attrs: { "aria-pressed": String(c.current) },
      });
      b.prepend(formIcon(doc, c.key));
      grid.append(b);
    }
    box.append(grid);
    const current = formChoices(info, shown).find((c) => c.current);
    if (current) box.append(h(doc, "div", { cls: "note meaning", text: `${current.word}: ${current.meaning}` }));
  }
  const place = inForce(info, "place");
  box.append(h(doc, "div", { cls: "muted", text: t("placeBy", { by: byWords(place.by, agentName) }) }));
  box.append(segmented(doc, ZONE_PLACES, PLACE_LABELS, place.value ?? "normal", t("place"), (p) => on.place(p)));
  const actions = h(doc, "div", { cls: "actions" });
  const back = backLabel(info, agent);
  if (back) actions.append(button(doc, back, () => on.back(), { title: t("backBuilding") }));
  actions.append(
    button(doc, swapping ? t("cancelSwap") : t("swapWith"), () => on.swap(!swapping), {
      title: swapping ? t("leaveLot") : t("swapTitle"),
      attrs: { "aria-pressed": String(swapping) },
    }),
  );
  const listing = moving !== undefined;
  if (on.moveList) {
    actions.append(
      button(doc, listing ? t("cancelMove") : t("moveToFree"), () => on.moveList!(!listing), {
        title: listing ? t("leaveLot") : t("moveTitle"),
        attrs: { "aria-pressed": String(listing) },
      }),
    );
  }
  box.append(actions);
  // A building at the square or the edge would go back there: the swap or the move sets it to "as laid out".
  const off = place.value === "square" ? t("atSquare") : place.value === "edge" ? t("atEdge") : null;
  const offNote = off ? t("offNote", { where: off }) : "";
  if (swapping) box.append(h(doc, "div", { cls: "note", text: t("swapNote", { off: offNote }) }));
  else if (listing && offNote) box.append(h(doc, "div", { cls: "note", text: offNote.trim() }));
  if (listing) box.append(freeLotList(doc, moving ?? null, on));
  return box;
}

/** "21 m east, 2nd": the second lot the same distance in the same direction. */
function nthLot(lot: string, n: number): string {
  return n === 2 ? t("second", { lot }) : n === 3 ? t("third", { lot }) : t("nth", { lot, n: String(n) });
}

/** The free lots of a building as buttons, nearest first after the brownfields. */
function freeLotList(doc: Document, free: FreeLotsInfo | null, on: Omit<BuildCallbacks, "ring">): HTMLElement {
  if (!free) return h(doc, "div", { cls: "note", text: t("askingLots") });
  if (free.lots.length === 0) return h(doc, "div", { cls: "note", text: t("noLot") });
  const list = h(doc, "div", { cls: "free-lots actions", attrs: { role: "group", "aria-label": t("freeLots") } });
  const seen = new Map<string, number>();
  for (const lot of free.lots.slice(0, FREE_LOTS_SHOWN)) {
    // Two lots the same distance in the same direction: the second says so ("21 m east, 2nd").
    const plain = freeLotLabel(free.lot, lot);
    const n = (seen.get(plain) ?? 0) + 1;
    seen.set(plain, n);
    const words = n === 1 ? plain : nthLot(plain, n);
    list.append(button(doc, words, () => on.moveTo?.({ x: lot.x, z: lot.z }, words), { title: t("moveToLot", { lot: words }) }));
  }
  const more = free.lots.length - FREE_LOTS_SHOWN + (free.more ? 1 : 0);
  const box = h(doc, "div", {}, h(doc, "div", { cls: "muted", text: t("freeLotsHead") }), list);
  if (more > 0) box.append(h(doc, "div", { cls: "note", text: t("moreLots") }));
  return box;
}

/** The build section of the card for one district: its ring in the city. */
export function districtSection(doc: Document, info: ZoningInfo | undefined, agent: string | null, on: Pick<BuildCallbacks, "ring" | "back">): HTMLElement {
  const box = h(doc, "section", { cls: "build", attrs: { "aria-label": t("build") } });
  box.append(h(doc, "h3", { text: t("build") }));
  if (!info) {
    box.append(h(doc, "div", { cls: "note", text: t("asking") }));
    return box;
  }
  const ring = inForce(info, "ring");
  const agentName = info.agent?.agent ?? agent;
  box.append(h(doc, "div", { cls: "muted", text: ring.value ? t("ringBy", { by: byWords(ring.by, agentName) }) : t("ringNobody") }));
  box.append(segmented(doc, ZONE_RINGS, RING_LABELS, ring.value ?? "", t("ring"), (r) => on.ring(r)));
  const back = backLabel(info, agent);
  if (back) box.append(h(doc, "div", { cls: "actions" }, button(doc, back, () => on.back(), { title: t("backDistrict") })));
  return box;
}

function segmented<T extends string>(doc: Document, values: readonly T[], labels: Record<string, { label: string; hint: string }>, current: string, label: string, pick: (v: T) => void): HTMLElement {
  const group = h(doc, "div", { cls: "segmented", attrs: { role: "group", "aria-label": label } });
  for (const v of values) {
    group.append(button(doc, labels[v]!.label, () => pick(v), { cls: v === current ? "current" : "", title: labels[v]!.hint, attrs: { "aria-pressed": String(v === current) } }));
  }
  return group;
}
