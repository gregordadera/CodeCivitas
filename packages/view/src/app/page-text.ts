/**
 * The fixed texts of the page (`window/index.html`): its elements name a key of this table instead of carrying text,
 * `data-i18n` for the text, `data-i18n-title`, `data-i18n-aria-label` and `data-i18n-placeholder` for attributes.
 * `applyPageTexts` fills them in the language in force, at the start and after every change of language.
 */

import { locale, messages } from "../i18n/i18n.js";

export const PAGE_TEXT = messages("page", {
  city: { en: "City view of the solution", de: "Stadtansicht der Solution" },
  location: { en: "Location", de: "Ort" },
  back: { en: "Back", de: "Zurück" },
  backTitle: { en: "Back (Alt+←)", de: "Zurück (Alt+←)" },
  forward: { en: "Forward", de: "Vor" },
  forwardTitle: { en: "Forward (Alt+→)", de: "Vor (Alt+→)" },
  lensChip: { en: "Lenses: choose what the city shows", de: "Linsen: wählen, was die Stadt zeigt" },
  build: { en: "Build", de: "Bauen" },
  buildTitle: { en: "Build mode: change what buildings are and where they stand (Z)", de: "Baumodus: ändern, was Gebäude sind und wo sie stehen (Z)" },
  search: { en: "Search …", de: "Suchen …" },
  searchKey: { en: "Ctrl K", de: "Strg K" },
  searchTitle: { en: "Search types, namespaces, projects and commands (Ctrl+K or /)", de: "Typen, Namespaces, Projekte und Befehle suchen (Strg+K oder /)" },
  areas: { en: "Areas", de: "Bereiche" },
  pin: { en: "Pin", de: "Anheften" },
  pinTitle: { en: "Keep the panel open while working in the city", de: "Panel offen lassen, während du in der Stadt arbeitest" },
  pinLabel: { en: "Pin the panel", de: "Panel anheften" },
  closeTitle: { en: "Close the panel (P or Esc)", de: "Panel schließen (P oder Esc)" },
  closeLabel: { en: "Close the panel", de: "Panel schließen" },
  grip: { en: "Drag to change the width", de: "Ziehen, um die Breite zu ändern" },
  filters: { en: "What the view shows", de: "Was die Ansicht zeigt" },
  minimap: {
    en: "Mini map of the whole solution with the field of view, the selection and marks. Click to go there, drag the field of view to move.",
    de: "Mini-Karte der ganzen Solution mit Blickfeld, Auswahl und Markierungen. Klicken, um hinzugehen; das Blickfeld ziehen, um es zu verschieben.",
  },
  map: { en: "Map", de: "Karte" },
  mapTitle: { en: "Map from above: the same city as a plan, north up (M)", de: "Karte von oben: dieselbe Stadt als Plan, Norden oben (M)" },
  minimapButton: { en: "Mini map", de: "Mini-Karte" },
  minimapTitle: { en: "Show or hide the mini map", de: "Mini-Karte zeigen oder ausblenden" },
  compass: { en: "Compass: north", de: "Kompass: Norden" },
  show: { en: "Show", de: "Zeigen" },
  dismiss: { en: "Dismiss", de: "Ausblenden" },
  buildMode: { en: "Build mode", de: "Baumodus" },
  selection: { en: "Selection", de: "Auswahl" },
  welcome: { en: "Where to go from here", de: "Wie es weitergeht" },
  welcomeSearch: { en: "Search", de: "Suchen" },
  welcomeSearchTitle: { en: "Find a project, namespace, type or member", de: "Ein Projekt, einen Namespace, einen Typ oder einen Member finden" },
  welcomeRelations: { en: "Show relations", de: "Beziehungen zeigen" },
  welcomeRelationsTitle: { en: "Who uses whom: the relations lens", de: "Wer benutzt wen: die Linse Beziehungen" },
  welcomeAsk: { en: "Ask your agent", de: "Deinen Agenten fragen" },
  welcomeAskTitle: { en: "Opens an editable question in your agent's chat, or copies it as a fallback", de: "Öffnet eine bearbeitbare Frage im Chat mit deinem Agenten oder kopiert sie ersatzweise" },
  welcomeKeys: {
    en: "Drag to move · right drag to turn and tilt · wheel to zoom · W A S D to drive · PgUp PgDn to tilt · M map from above · P panels · I replays the flight",
    de: "Ziehen verschiebt · rechts ziehen dreht und kippt · Mausrad zoomt · W A S D fährt · Bild↑ Bild↓ kippt · M Karte von oben · P Panels · I wiederholt den Flug",
  },
  tour: { en: "Tour", de: "Tour" },
  chronicleShow: { en: "Show what changed", de: "Zeigen, was sich geändert hat" },
  chronicleShowTitle: { en: "The tab Chronicle of the panel Upkeep: what changed, where, and the types", de: "Der Reiter Chronik im Panel Pflege: was sich geändert hat, wo, und die Typen" },
  chronicleDismissTitle: { en: "Hide this note until your next visit", de: "Diesen Hinweis bis zu deinem nächsten Besuch ausblenden" },
  code: { en: "Code", de: "Code" },
  legend: { en: "Legend", de: "Legende" },
  key: { en: "City key", de: "Zeichenerklärung" },
  keyTitle: { en: "The whole legend and the key to the city, in the panel Lenses", de: "Die ganze Legende und die Zeichenerklärung der Stadt, im Panel Linsen" },
  bookmarkForm: { en: "Save bookmark", de: "Lesezeichen speichern" },
  bookmark: { en: "Bookmark", de: "Lesezeichen" },
  save: { en: "Save", de: "Speichern" },
  cancel: { en: "Cancel", de: "Abbrechen" },
  searchDialog: { en: "Search", de: "Suche" },
  paletteInput: { en: "Type, namespace, project or command …", de: "Typ, Namespace, Projekt oder Befehl …" },
  paletteFoot: {
    en: "↑ ↓ choose · Enter go there · Esc close · several words narrow the place: “billing invoice”",
    de: "↑ ↓ wählen · Enter hingehen · Esc schließen · mehrere Wörter grenzen den Ort ein: „billing invoice“",
  },
});

type Key = Parameters<typeof PAGE_TEXT>[0];

const ATTRIBUTES: readonly [string, string][] = [
  ["data-i18n-title", "title"],
  ["data-i18n-aria-label", "aria-label"],
  ["data-i18n-placeholder", "placeholder"],
];

/** Fills the fixed texts of the page and its `lang`. Unknown keys stay visible as the key, so a test finds them. */
export function applyPageTexts(doc: Document): void {
  doc.documentElement.lang = locale();
  for (const el of doc.querySelectorAll<HTMLElement>("[data-i18n]")) el.textContent = PAGE_TEXT(el.dataset.i18n as Key);
  for (const [data, attribute] of ATTRIBUTES) {
    for (const el of doc.querySelectorAll<HTMLElement>(`[${data}]`)) el.setAttribute(attribute, PAGE_TEXT(el.getAttribute(data) as Key));
  }
}
