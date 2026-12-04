/**
 * The view setting of the window: the 3D city, or the 2D map where there is no graphics card. Plain logic and
 * words without DOM; the renderer that switches is `render/switch-renderer.ts`, the rules are `render/view-choice.ts`.
 *
 * - `auto` is the default and needs no cookie: the 3D city, and the 2D map where it cannot start, where the graphics
 *   card draws in software, or where its context is lost for good.
 * - `?view=2d` (or `3d`, `auto`) holds for this window only, as `?lang=` does; the cookie keeps what Settings chose.
 * - The map says so, quietly, in the corner of the map buttons: "2D view: no GPU available", and why.
 */

import { messages } from "../i18n/i18n.js";
import { parseViewSetting, VIEW_SETTINGS, type FlatReason, type ViewSetting } from "../render/view-choice.js";

export type { FlatReason, ViewSetting } from "../render/view-choice.js";
export { VIEW_SETTINGS } from "../render/view-choice.js";

const m = messages("view2d", {
  section: { en: "View", de: "Ansicht" },
  auto: { en: "Auto", de: "Auto" },
  autoHint: { en: "The 3D city where the graphics card can draw it, else the 2D map", de: "Die 3D-Stadt, wo die Grafikkarte sie zeichnen kann, sonst die 2D-Karte" },
  city: { en: "3D city", de: "3D-Stadt" },
  cityHint: { en: "Always the 3D city; the 2D map only when it cannot start", de: "Immer die 3D-Stadt; die 2D-Karte nur, wenn sie nicht starten kann" },
  map: { en: "2D map", de: "2D-Karte" },
  mapHint: { en: "The city from above without heights: quick on any computer", de: "Die Stadt von oben ohne Höhen: schnell auf jedem Rechner" },
  command: { en: "View: {choice}", de: "Ansicht: {choice}" },
  noGpu: { en: "2D view: no GPU available", de: "2D-Ansicht: keine GPU verfügbar" },
  chosen: { en: "2D view", de: "2D-Ansicht" },
  whyNoWebgl: { en: "WebGL could not start in this browser (a remote desktop, a virtual machine, or WebGL switched off).", de: "WebGL konnte in diesem Browser nicht starten (Remotedesktop, virtuelle Maschine oder WebGL abgeschaltet)." },
  whyLost: { en: "The graphics context was lost and did not come back.", de: "Der Grafikkontext ging verloren und kam nicht zurück." },
  whySoftware: { en: "The browser draws 3D in software ({renderer}): the 3D city would be slow.", de: "Der Browser zeichnet 3D in Software ({renderer}): die 3D-Stadt wäre langsam." },
  whyChosen: { en: "Chosen in Settings.", de: "In den Einstellungen gewählt." },
  browserSaid: { en: "The browser said: {error}", de: "Der Browser meldete: {error}" },
  shows: {
    en: "The map shows the same city from above, with every lens, the selection, the relations and the search. Heights, floors, tilting and turning are only in the 3D city; on the map, more lines of code make a building lighter.",
    de: "Die Karte zeigt dieselbe Stadt von oben, mit jeder Linse, der Auswahl, den Beziehungen und der Suche. Höhen, Etagen, Kippen und Drehen gibt es nur in der 3D-Stadt; auf der Karte machen mehr Codezeilen ein Gebäude heller.",
  },
  badgeTitle: { en: "{headline}. {reason} Click for the settings of the view.", de: "{headline}. {reason} Klicke für die Einstellungen der Ansicht." },
  switched: { en: "The graphics context was lost: the city is shown as a 2D map.", de: "Der Grafikkontext ging verloren: Die Stadt wird als 2D-Karte gezeigt." },
  reload: { en: "The 3D city starts when the window loads again.", de: "Die 3D-Stadt startet, wenn das Fenster neu lädt." },
  reloadNow: { en: "Reload now", de: "Jetzt neu laden" },
  mapIsView: { en: "The 2D map is the view here: there is no 3D city to go back to.", de: "Hier ist die 2D-Karte die Ansicht: Es gibt keine 3D-Stadt, zu der es zurückgeht." },
  graphicsOnMap: { en: "Graphics levels belong to the 3D city; the 2D map has none.", de: "Grafikstufen gehören zur 3D-Stadt; die 2D-Karte hat keine." },
});

/** Cookie that remembers the setting ("auto", "3d", "2d"). */
export const VIEW_COOKIE = "codecivitas_view";

/** Name of a setting in the radios of Settings and in the palette. */
export function viewChoice(setting: ViewSetting): string {
  return setting === "auto" ? m("auto") : setting === "3d" ? m("city") : m("map");
}

export function viewHint(setting: ViewSetting): string {
  return setting === "auto" ? m("autoHint") : setting === "3d" ? m("cityHint") : m("mapHint");
}

export function viewCommandLabel(setting: ViewSetting): string {
  return m("command", { choice: viewChoice(setting) });
}

/** The words of the quiet note on the map: a headline and the reason. */
export function map2dNote(reason: FlatReason, detail = ""): { headline: string; reason: string } {
  if (reason === "chosen") return { headline: m("chosen"), reason: m("whyChosen") };
  const why = reason === "no-webgl" ? m("whyNoWebgl") : reason === "context-lost" ? m("whyLost") : m("whySoftware", { renderer: detail || "SwiftShader" });
  return { headline: m("noGpu"), reason: why };
}

/** The tooltip of the note. */
export function map2dTitle(reason: FlatReason, detail = ""): string {
  const note = map2dNote(reason, detail);
  return m("badgeTitle", { headline: note.headline, reason: note.reason });
}

/** Sentences of the section View in Settings, after the radios: why the map shows, what it shows, what to do. */
export function map2dParagraphs(reason: FlatReason | null, detail: string, setting: ViewSetting): string[] {
  const out: string[] = [];
  if (reason) {
    const note = map2dNote(reason, detail);
    out.push(`${note.headline}. ${note.reason}`);
    if (reason === "no-webgl" && detail) out.push(m("browserSaid", { error: detail }));
    out.push(m("shows"));
    // A setting that asks for the city: it starts with the next load, if the browser lets it.
    if (setting !== "2d") out.push(m("reload"));
  }
  return out;
}

export const map2dWords = {
  switched: () => m("switched"),
  reloadNow: () => m("reloadNow"),
  mapIsView: () => m("mapIsView"),
  section: () => m("section"),
  graphicsOnMap: () => m("graphicsOnMap"),
};

/** Where the setting is kept; `cookieStorage` in the browser. */
export interface ViewStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

/** Holds the setting and remembers it. `override` (`?view=`) wins for this window and is not remembered. */
export class ViewControl {
  private current: ViewSetting;

  constructor(
    private readonly storage: ViewStorage | null,
    override?: string | null,
  ) {
    this.current = parseViewSetting(override) ?? parseViewSetting(this.read()) ?? "auto";
  }

  get setting(): ViewSetting {
    return this.current;
  }

  set(setting: ViewSetting): void {
    if (!VIEW_SETTINGS.includes(setting)) return;
    this.current = setting;
    try {
      this.storage?.setItem(VIEW_COOKIE, setting);
    } catch {
      // No place to remember it: the choice holds for this window.
    }
  }

  private read(): string | null {
    try {
      return this.storage?.getItem(VIEW_COOKIE) ?? null;
    } catch {
      return null;
    }
  }
}
