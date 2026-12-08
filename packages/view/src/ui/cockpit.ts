/**
 * The cockpit of the window: a location bar at the top, a bar of areas at the left edge with one panel
 * next to it, the selection on the right and the legend at the bottom. What is left is the free rectangle: the
 * city is drawn there, and the camera frames into it.
 *
 * This file decides without DOM (tested in Node): the size stage of the window, where each zone lies, which
 * areas the bar shows and what they count, the catalog of lenses, the open panel, and the order in which `F6`
 * walks the zones. `app/window/cockpit.ts` draws it.
 *
 * Two rules keep it calm:
 * - Left is what I ask and where I go; right is what I clicked.
 * - A panel never changes the scene by itself. Opening and closing one only gives the city another rectangle.
 */

import { PREVIEW_LENSES, VIEW_PANELS, type Lens, type ViewPanelId } from "@codecivitas/core";
import { sameView, type HistoryView } from "./history.js";
import { locale, localTable, messages } from "../i18n/i18n.js";

const m = messages("cockpit", {
  lenses: { en: "Lenses", de: "Linsen" },
  lensesTitle: { en: "Lenses: what do I want to know?", de: "Linsen: Was will ich wissen?" },
  places: { en: "Places", de: "Orte" },
  placesTitle: { en: "Places: bookmarks, recent views, the map", de: "Orte: Lesezeichen, zuletzt besucht, die Karte" },
  structure: { en: "Structure", de: "Struktur" },
  structureTitle: {
    en: "Structure: the solution as a tree, projects, namespaces, types (O)",
    de: "Struktur: die Solution als Baum, Projekte, Namespaces, Typen (O)",
  },
  list: { en: "List", de: "Liste" },
  listTitle: { en: "List: what exactly is shown (L)", de: "Liste: Was genau wird gezeigt? (L)" },
  tours: { en: "Tours", de: "Touren" },
  toursTitle: { en: "Tours: who shows me around?", de: "Touren: Wer führt mich herum?" },
  upkeep: { en: "Upkeep", de: "Pflege" },
  upkeepTitle: {
    en: "Upkeep: what needs care? The chronicle: what changed since your last visit",
    de: "Pflege: Was braucht Pflege? Die Chronik: Was hat sich seit deinem letzten Besuch geändert?",
  },
  agent: { en: "Agent", de: "Agent" },
  agentTitle: { en: "{agent}: questions, marks and suggestions of the agent", de: "{agent}: Fragen, Markierungen und Vorschläge des Agenten" },
  settings: { en: "Settings", de: "Einstellungen" },
  settingsTitle: { en: "Settings: appearance, graphics, keys", de: "Einstellungen: Darstellung, Grafik, Tasten" },
  overview: { en: "Overview", de: "Überblick" },
  overviewQ: { en: "What is the system made of?", de: "Woraus besteht das System?" },
  relations: { en: "Relations", de: "Beziehungen" },
  relationsQ: { en: "Who uses it, what does it use?", de: "Wer benutzt das? Was benutzt es?" },
  complexity: { en: "Complexity", de: "Komplexität" },
  complexityQ: { en: "Where is it complicated?", de: "Wo ist es kompliziert?" },
  layers: { en: "Layers", de: "Schichten" },
  layersQ: { en: "How is the system structured?", de: "Wie ist das System gegliedert?" },
  unused: { en: "Unused", de: "Ungenutzt" },
  unusedQ: { en: "What is no longer used?", de: "Was wird nicht mehr benutzt?" },
  changes: { en: "Changes", de: "Änderungen" },
  changesQ: { en: "What has changed since the last analysis?", de: "Was hat sich geändert?" },
  impact: { en: "Impact", de: "Auswirkung" },
  impactQ: { en: "What is affected if I change this?", de: "Was ist betroffen, wenn ich das ändere?" },
  architecture: { en: "Architecture", de: "Architektur" },
  architectureQ: { en: "Where does the code break the rules?", de: "Wo verletzt der Code die Regeln?" },
  path: { en: "Path", de: "Pfad" },
  pathQ: { en: "How does a call get from A to B?", de: "Wie kommt man von A nach B?" },
  hotspots: { en: "Hotspots", de: "Brennpunkte" },
  hotspotsQ: { en: "Where is it complicated and changed often?", de: "Wo ist es kompliziert und wird oft geändert?" },
  hotspotsChip: { en: "Complex and changed often?", de: "Komplex und oft geändert?" },
  domain: { en: "Domain", de: "Fachbereich" },
  domainQ: { en: "Which business area is this?", de: "Welcher Fachbereich ist das?" },
  security: { en: "Security", de: "Sicherheit" },
  securityQ: { en: "Which entrances are open?", de: "Welche Eingänge sind offen?" },
  effects: { en: "Effects", de: "Wirkungen" },
  effectsQ: { en: "What touches the outside?", de: "Was berührt die Außenwelt?" },
  wiring: { en: "Wiring", de: "Verdrahtung" },
  wiringQ: { en: "Who builds it?", de: "Wer baut es?" },
  health: { en: "Health", de: "Zustand" },
  healthQ: { en: "What needs repair first?", de: "Was muss zuerst repariert werden?" },
  understand: { en: "Understand", de: "Verstehen" },
  assess: { en: "Assess", de: "Bewerten" },
  change: { en: "Change", de: "Ändern" },
  selected: { en: "{count} selected", de: "{count} ausgewählt" },
  wholeSolution: { en: "whole solution", de: "ganze Solution" },
  map: { en: "map", de: "Karte" },
});

// --- size stages --------------------------------------------------------------------------------------------------

/**
 * `wide`: panel and selection side by side next to the city. `medium`: the panel is fleeting (a click into the city
 * closes it unless it is pinned). `narrow`: the bar lies at the bottom as tabs, panel and selection share one sheet
 * from below; this is the normal case in the browser area of an agent's desktop app.
 */
export type Layout = "wide" | "medium" | "narrow";

/** From this width on, panel and selection both stand next to the city (with less, the city keeps barely 400 px). */
export const WIDE_MIN = 1200;
/** Below this width the bar moves to the bottom. */
export const NARROW_BELOW = 640;

export function layoutFor(width: number): Layout {
  if (width >= WIDE_MIN) return "wide";
  return width < NARROW_BELOW ? "narrow" : "medium";
}

// --- zones ----------------------------------------------------------------------------------------------------------

export interface Rect {
  left: number;
  top: number;
  width: number;
  height: number;
}

export const TOP_BAR = 44;
export const RAIL_WIDTH = 46;
export const LEGEND_HEIGHT = 30;
/** The bar as a row of tabs at the bottom of a narrow window. */
export const TAB_BAR = 52;
export const PANEL_WIDTH: Record<Exclude<Layout, "narrow">, number> = { wide: 320, medium: 300 };
/** The panel may be dragged wider for a long list, up to this, and never narrower than its default. */
export const PANEL_MAX = 560;
/** From this free width on the code stands as a column to the right of the city; with less it takes the lower half. */
export const CODE_COLUMN_MIN = 1000;
export const CODE_MIN = 360;
/** What the city keeps next to a code column. */
const CITY_MIN_BESIDE_CODE = 320;
/** Share of the height the sheet from below takes in a narrow window. */
const SHEET_SHARE = 0.45;

export interface Room {
  /** Window size in CSS pixels. */
  width: number;
  height: number;
  panel: boolean;
  /** Width the user dragged the panel to; null: the default of the stage. */
  panelWidth?: number | null;
  code: boolean;
  /** Width the user dragged the code column to; null: half the free width, at most 720. */
  codeWidth?: number | null;
}

export interface Zones {
  layout: Layout;
  top: Rect;
  /** The bar of areas: a column at the left, or tabs at the bottom of a narrow window. */
  rail: Rect;
  legend: Rect;
  panel: Rect | null;
  code: Rect | null;
  /** The code takes the lower half of the free part instead of a column. */
  codeBelow: boolean;
  /** The free rectangle: here the city is drawn and framed. */
  city: Rect;
}

const rect = (left: number, top: number, width: number, height: number): Rect => ({
  left: Math.round(left),
  top: Math.round(top),
  width: Math.max(0, Math.round(width)),
  height: Math.max(0, Math.round(height)),
});

export function panelWidthFor(layout: Layout, width: number, preferred?: number | null): number {
  if (layout === "narrow") return width;
  const base = PANEL_WIDTH[layout];
  const wanted = preferred ?? base;
  // The city keeps at least half of what is right of the bar.
  return Math.round(Math.max(base, Math.min(PANEL_MAX, wanted, (width - RAIL_WIDTH) / 2)));
}

/**
 * The width of the panel now and what its grip may make of it (V9d, the keys of the grip): never narrower than its
 * default, never wider than `PANEL_MAX` or half of what is right of the bar. A narrow window has no grip.
 */
export function panelWidthRange(layout: Layout, width: number, preferred?: number | null): { now: number; min: number; max: number } {
  const now = panelWidthFor(layout, width, preferred);
  if (layout === "narrow") return { now, min: now, max: now };
  return { now, min: PANEL_WIDTH[layout], max: panelWidthFor(layout, width, PANEL_MAX) };
}

/**
 * What the grip of a code column may make of its width (V9d): from `CODE_MIN` to what leaves the city its room beside
 * it, as `zones` lays it out; `free` is the width of city and code together.
 */
export function codeWidthRange(free: number): { min: number; max: number } {
  return { min: CODE_MIN, max: Math.round(Math.max(CODE_MIN, free - CITY_MIN_BESIDE_CODE)) };
}

/** Where every zone lies. Panel and code panel occupy room; the selection card floats over the city. */
export function zones(room: Room): Zones {
  const { width: W, height: H } = room;
  const layout = layoutFor(W);
  const top = rect(0, 0, W, TOP_BAR);
  if (layout === "narrow") {
    const rail = rect(0, H - TAB_BAR, W, TAB_BAR);
    const legend = rect(0, H - TAB_BAR - LEGEND_HEIGHT, W, LEGEND_HEIGHT);
    const free = Math.max(0, legend.top - TOP_BAR);
    // Panel and code share the sheet from below; the window never shows both (see `Cockpit`).
    const sheet = room.panel || room.code ? Math.round(Math.min(free - 80, Math.max(H * SHEET_SHARE, free / 2))) : 0;
    const panel = room.panel ? rect(0, legend.top - sheet, W, sheet) : null;
    const code = !room.panel && room.code ? rect(0, legend.top - sheet, W, sheet) : null;
    return { layout, top, rail, legend, panel, code, codeBelow: code !== null, city: rect(0, TOP_BAR, W, free - sheet) };
  }
  const bodyHeight = Math.max(0, H - TOP_BAR - LEGEND_HEIGHT);
  const rail = rect(0, TOP_BAR, RAIL_WIDTH, bodyHeight);
  const legend = rect(0, H - LEGEND_HEIGHT, W, LEGEND_HEIGHT);
  const pw = room.panel ? panelWidthFor(layout, W, room.panelWidth) : 0;
  const panel = room.panel ? rect(RAIL_WIDTH, TOP_BAR, pw, bodyHeight) : null;
  const left = RAIL_WIDTH + pw;
  const free = rect(left, TOP_BAR, W - left, bodyHeight);
  if (!room.code) return { layout, top, rail, legend, panel, code: null, codeBelow: false, city: free };
  if (free.width >= CODE_COLUMN_MIN) {
    const wanted = room.codeWidth ?? Math.min(720, free.width / 2);
    const cw = Math.round(Math.max(CODE_MIN, Math.min(wanted, free.width - CITY_MIN_BESIDE_CODE)));
    return {
      layout,
      top,
      rail,
      legend,
      panel,
      code: rect(W - cw, TOP_BAR, cw, bodyHeight),
      codeBelow: false,
      city: rect(left, TOP_BAR, free.width - cw, bodyHeight),
    };
  }
  const half = Math.round(bodyHeight / 2);
  return {
    layout,
    top,
    rail,
    legend,
    panel,
    code: rect(left, TOP_BAR + half, free.width, bodyHeight - half),
    codeBelow: true,
    city: rect(left, TOP_BAR, free.width, half),
  };
}

// --- areas of the bar ---------------------------------------------------------------------------------------------

export interface Area {
  id: ViewPanelId;
  /** Visible name (under the symbol in a narrow window, at the top of the panel). */
  name: string;
  /** Name for screen readers and the tooltip, with the question the area answers. */
  title: string;
  /** Key that opens the panel directly, if any. */
  key?: string;
  /** Settings sits at the foot of the bar. */
  foot?: boolean;
}

/**
 * The areas in their order. An area appears only once it can do something: Upkeep comes with the city
 * chronicle (`upkeep`), its tab Chronicle; findings and code notes follow. The agent's area carries the agent's name.
 */
export function areas(agent: string | null, options: { upkeep?: boolean } = {}): Area[] {
  const who = agent ?? m("agent");
  return [
    { id: "lenses", name: m("lenses"), title: m("lensesTitle") },
    { id: "places", name: m("places"), title: m("placesTitle") },
    // The solution as a tree: where am I going, by name and namespace.
    { id: "structure", name: m("structure"), title: m("structureTitle"), key: "O" },
    { id: "list", name: m("list"), title: m("listTitle"), key: "L" },
    { id: "tours", name: m("tours"), title: m("toursTitle") },
    // With the city chronicle: the server keeps the visits of the solution shown.
    ...(options.upkeep ? [{ id: "upkeep" as const, name: m("upkeep"), title: m("upkeepTitle") }] : []),
    { id: "agent", name: who, title: m("agentTitle", { agent: who }) },
    { id: "settings", name: m("settings"), title: m("settingsTitle"), foot: true },
  ];
}

export interface Badge {
  text: string;
  /** Something that comes from the agent (second colour). */
  agent?: boolean;
}

export interface BadgeInput {
  /** Rows of the list of what is shown; null without a city. */
  listRows: number | null;
  /** The station of the first flight while it runs. */
  tour: { step: number; of: number } | null;
  /** Marks the agent pinned to buildings. */
  marks: number;
  /** The agent suggests a view. */
  suggestion: boolean;
  /** Orders of the user that still wait for the agent. */
  orders?: number;
  /** Open entries of the to-do list, counted at Places. */
  todos?: number;
  /** Changes since the last visit the user has not looked at yet, counted at Upkeep. */
  upkeep?: number;
}

/** Counters at the symbols of the bar. */
export function badges(input: BadgeInput): Partial<Record<ViewPanelId, Badge>> {
  const out: Partial<Record<ViewPanelId, Badge>> = {};
  if (input.listRows !== null && input.listRows > 0) out.list = { text: compact(input.listRows) };
  if (input.tour) out.tours = { text: `${input.tour.step}/${input.tour.of}` };
  if ((input.todos ?? 0) > 0) out.places = { text: compact(input.todos!) };
  if ((input.upkeep ?? 0) > 0) out.upkeep = { text: compact(input.upkeep!) };
  if (input.suggestion) out.agent = { text: "•", agent: true };
  else if (input.marks + (input.orders ?? 0) > 0) out.agent = { text: compact(input.marks + (input.orders ?? 0)), agent: true };
  return out;
}

const compact = (n: number) => (n > 999 ? `${Math.floor(n / 1000)}k` : String(n));

/**
 * Symbols of the bar: lines and circles on a 24 × 24 grid, drawn with the current colour. Kept as data, so the
 * window builds them with DOM calls instead of markup.
 */
export type IconShape = { path: string } | { circle: [number, number, number] };
export const AREA_ICONS: Record<ViewPanelId, IconShape[]> = {
  // A funnel: a lens sets what the view shows. Not a magnifier, which the search box at the top already stands for.
  lenses: [{ path: "M4 5h16l-6 7.5V18l-4 2v-7.5z" }],
  places: [{ path: "M12 21s7-6.2 7-11.5A7 7 0 0 0 5 9.5C5 14.8 12 21 12 21z" }, { circle: [12, 9.5, 2.5] }],
  list: [{ path: "M4 6h16M4 12h16M4 18h16" }],
  // A tree as an explorer draws it: a root line with two branches, each ending in an entry.
  structure: [{ path: "M4 4h7M7 4v14M7 10h5M7 18h5M14 8h6v4h-6zM14 16h6v4h-6z" }],
  tours: [{ path: "M5 21V4M5 4h12l-2.5 4 2.5 4H5" }],
  // A clock: what changed since the last time.
  upkeep: [{ circle: [12, 12, 8] }, { path: "M12 7.5V12l3 2" }],
  agent: [{ path: "M12 3l2.2 6.8L21 12l-6.8 2.2L12 21l-2.2-6.8L3 12l6.8-2.2z" }],
  settings: [{ path: "M4 7h10M18 7h2M4 17h2M10 17h10" }, { circle: [16, 7, 2] }, { circle: [8, 17, 2] }],
};

// --- lenses -------------------------------------------------------------------------------------------------------

export interface LensInfo {
  lens: Lens;
  name: string;
  /** The lens stands with its question. */
  question: string;
  /**
   * A shorter form of the question for the lens chip, where the full one would be cut beside a long name ("Hotspots ·
   * cyclomatic" leaves room for about 28 characters in a chip of 340 px). The catalog keeps the full question.
   */
  chip?: string;
  key?: string;
}

/** Names and questions of the lenses in the language of the window. */
const LENS_INFO: Partial<Record<Lens, Omit<LensInfo, "lens">>> = localTable(() => ({
  overview: { name: m("overview"), question: m("overviewQ"), key: "1" },
  relations: { name: m("relations"), question: m("relationsQ"), key: "2" },
  complexity: { name: m("complexity"), question: m("complexityQ"), key: "3" },
  layers: { name: m("layers"), question: m("layersQ"), key: "4" },
  unused: { name: m("unused"), question: m("unusedQ"), key: "0" },
  changes: { name: m("changes"), question: m("changesQ"), key: "9" },
  impact: { name: m("impact"), question: m("impactQ"), key: "6" },
  architecture: { name: m("architecture"), question: m("architectureQ"), key: "7" },
  path: { name: m("path"), question: m("pathQ"), key: "5" },
  hotspots: { name: m("hotspots"), question: m("hotspotsQ"), chip: m("hotspotsChip"), key: "8" },
  // Shift with a digit by the key's place (`app/lens-keys.ts`): ⇧1, ⇧2, ⇧3.
  domain: { name: m("domain"), question: m("domainQ"), key: "⇧1" },
  health: { name: m("health"), question: m("healthQ"), key: "⇧2" },
  security: { name: m("security"), question: m("securityQ"), key: "⇧3" },
  // AICB 0.5.530.215: ⇧4 and ⇧5, which type $ and % on US and German layouts (no key of the window).
  effects: { name: m("effects"), question: m("effectsQ"), key: "⇧4" },
  wiring: { name: m("wiring"), question: m("wiringQ"), key: "⇧5" },
}));

/**
 * The lenses this window draws: the preview lenses and every lens added since. The window names them in `hello`
 * (`ViewCapabilities.lenses`), so the server does not tell the agent that a lens is not drawn.
 */
export const DRAWN_LENSES: readonly Lens[] = [...PREVIEW_LENSES, "complexity", "layers", "impact", "architecture", "path", "hotspots", "domain", "security", "health", "effects", "wiring"];

/** Groups of the catalog: by the kind of question. */
const LENS_GROUPS: { title: () => string; lenses: Lens[] }[] = [
  { title: () => m("understand"), lenses: ["overview", "relations", "layers", "domain", "path", "wiring", "effects"] },
  { title: () => m("assess"), lenses: ["complexity", "hotspots", "architecture", "health", "security", "unused"] },
  { title: () => m("change"), lenses: ["changes", "impact"] },
];

export function lensInfo(lens: Lens): LensInfo {
  const info = LENS_INFO[lens];
  return info ? { lens, ...info } : { lens, name: lens.charAt(0).toUpperCase() + lens.slice(1), question: "" };
}

/**
 * The catalog of the lenses the view can show. A lens that is not built yet is left out rather than shown with
 * "coming soon"; a group without lenses is left out too.
 */
export function lensCatalog(available: readonly Lens[] = DRAWN_LENSES): { title: string; lenses: LensInfo[] }[] {
  return LENS_GROUPS.map((g) => ({ title: g.title(), lenses: g.lenses.filter((l) => available.includes(l)).map(lensInfo) })).filter((g) => g.lenses.length > 0);
}

// --- the open panel -----------------------------------------------------------------------------------------------

/**
 * Which panel is open, and which one `P` brings back. At most one is open. In a medium or narrow window the panel
 * is fleeting: a click into the city closes it, unless it is pinned (not in a narrow window, where it covers the
 * city). Code and panel share the sheet of a narrow window; `exclusive` says so.
 */
export class Cockpit {
  panel: ViewPanelId | null = null;
  last: ViewPanelId = "lenses";
  pinned = false;

  /** Opens the panel, or closes it when it is the open one (a second click on its symbol). */
  toggle(id: ViewPanelId): ViewPanelId | null {
    return this.panel === id ? this.close() : this.open(id);
  }

  open(id: ViewPanelId): ViewPanelId {
    this.panel = id;
    this.last = id;
    return id;
  }

  close(): null {
    this.panel = null;
    return null;
  }

  /** `P`: the last panel open and closed. */
  togglePanel(): ViewPanelId | null {
    return this.panel ? this.close() : this.open(this.last);
  }

  /** A click into the city. True when it closed the panel. */
  cityClicked(layout: Layout): boolean {
    if (!this.panel || (layout !== "narrow" && (layout === "wide" || this.pinned))) return false;
    this.close();
    return true;
  }

  /** `Esc` closes a fleeting panel before it clears the selection; a docked one only when nothing else is left. */
  closesFirst(layout: Layout): boolean {
    return this.panel !== null && (layout === "narrow" || (layout === "medium" && !this.pinned));
  }
}

/** What a medium window keeps visible of the city between an open panel and the selection card. */
export const CITY_VISIBLE_MIN = 320;

/** The width of the selection card as the stylesheet gives it (`--card-w`): 45 % of the city, 240 to 340 px. */
export const cardWidthFor = (cityWidth: number): number => Math.min(340, Math.max(240, cityWidth * 0.45));

/**
 * Whether the selection card yields to the panel. In a narrow window always: they share one sheet. In a medium one
 * when the panel is open and not pinned, and the city between panel and card would keep less than `CITY_VISIBLE_MIN`
 * (at 760 px a strip of 160 px was left); a click into the city closes the fleeting panel and the card is
 * back. A pinned panel was asked for: then both stay, the city narrow.
 */
export function cardYields(z: Pick<Zones, "layout" | "panel" | "city">, pinned: boolean): boolean {
  if (z.panel === null) return false;
  if (z.layout === "narrow") return true;
  if (z.layout !== "medium" || pinned) return false;
  return z.city.width - cardWidthFor(z.city.width) - 16 < CITY_VISIBLE_MIN;
}

/** Code and panel share one sheet in a narrow window: opening one puts the other away. */
export const exclusive = (layout: Layout) => layout === "narrow";

export function isPanel(value: unknown): value is ViewPanelId {
  return typeof value === "string" && (VIEW_PANELS as readonly string[]).includes(value);
}

// --- keyboard -----------------------------------------------------------------------------------------------------

/** Zones `F6` walks through, in this order (with the location bar). */
export const ZONE_ORDER = ["city", "top", "rail", "panel", "selection", "code"] as const;
export type Zone = (typeof ZONE_ORDER)[number];

/** The next zone from `current` among those that are on screen; `back` for `Shift+F6`. */
export function nextZone(current: Zone | null, shown: readonly Zone[], back = false): Zone | null {
  const order = ZONE_ORDER.filter((z) => shown.includes(z));
  if (order.length === 0) return null;
  const at = current === null ? -1 : order.indexOf(current);
  if (at < 0) return back ? order[order.length - 1]! : order[0]!;
  return order[(at + (back ? order.length - 1 : 1)) % order.length]!;
}

/**
 * The bar is one stop for the Tab key; the arrow keys move inside it (a vertical toolbar, or a horizontal one at
 * the bottom of a narrow window). Returns the index to focus, or null if the key is not one of the bar's.
 */
export function railKey(key: string, at: number, count: number, layout: Layout): number | null {
  if (count === 0) return null;
  const forward = layout === "narrow" ? ["ArrowRight", "ArrowDown"] : ["ArrowDown", "ArrowRight"];
  const backward = layout === "narrow" ? ["ArrowLeft", "ArrowUp"] : ["ArrowUp", "ArrowLeft"];
  if (forward.includes(key)) return (at + 1) % count;
  if (backward.includes(key)) return (at - 1 + count) % count;
  if (key === "Home") return 0;
  if (key === "End") return count - 1;
  return null;
}

// --- places -------------------------------------------------------------------------------------------------------

/** What a view of the history shows, in a few words: "InvoiceService · relations", "whole solution". */
export function describeView(v: HistoryView, label: (id: string) => string | null): string {
  const first = v.select[0];
  const parts = [v.select.length > 1 ? m("selected", { count: v.select.length }) : first !== undefined ? (label(first) ?? first) : m("wholeSolution")];
  if (v.lens !== "overview") parts.push(lensWord(v.lens));
  if (v.map) parts.push(m("map"));
  return parts.join(" · ");
}

/**
 * The lens in a short description of a view or a bookmark: its id in English, as the window always wrote it
 * ("relations"), its name in German ("Beziehungen").
 */
export function lensWord(lens: Lens): string {
  return locale() === "de" ? lensInfo(lens).name : lens;
}

/** "3 selected" / "3 ausgewählt", "whole solution" / "ganze Solution": the words of a view without one name. */
export function selectionWords(selected: number): string {
  return selected > 0 ? m("selected", { count: selected }) : m("wholeSolution");
}

/** Recently visited views for the panel Places: newest first, without the one shown and without repeats. */
export function recentViews(views: readonly HistoryView[], position: number, max = 8): { position: number; view: HistoryView }[] {
  const out: { position: number; view: HistoryView }[] = [];
  const current = views[position];
  for (let k = views.length - 1; k >= 0 && out.length < max; k--) {
    const v = views[k]!;
    if (k === position || (current && sameView(v, current)) || out.some((o) => sameView(o.view, v))) continue;
    out.push({ position: k, view: v });
  }
  return out;
}
