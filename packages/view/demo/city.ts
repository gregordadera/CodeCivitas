// Entry of a city exported as one page (`codecivitas city export`): the window of the server, with the bridge of the
// exported city instead of the socket, fed from the data block of the page, and a standing chip that says what the
// page carries. Built into one HTML file with `vite.city.config.ts`; the command puts a city into its data block.
import type { ViewCapabilities } from "@codecivitas/core";
import { withUncertainReasons } from "../../server/src/details-facts.js";
import { searchMembers } from "../../server/src/member-search.js";
import { startWindow } from "../src/app/window.js";
import { CityBridge } from "../src/bridge/city.js";
import { CITY_DATA_CLASS, CityFileError, cityFiles, readCityParts, type CityFile } from "../src/bridge/city-file.js";
import { locale, messages } from "../src/i18n/i18n.js";
import { h } from "../src/ui/dom.js";
import { addPageChip, showFailure } from "./chip.js";
// The driver of `codecivitas tours markdown --pictures` and `tours pdf`; idle unless the command calls it.
import "./city-pictures.js";

/** The `id` of the JSON block with the license texts, by file name. */
const LICENSES_ID = "codecivitas-licenses";

const m = messages("city.page", {
  chip: { en: "Exported", de: "Exportiert" },
  chipLong: { en: "Exported city: no source code", de: "Exportierte Stadt: ohne Quelltext" },
  title: { en: "About this page", de: "Über diese Seite" },
  what: {
    en: "This page shows {solution} as a city, exported with CodeCivitas {version} on {date}.",
    de: "Diese Seite zeigt {solution} als Stadt, exportiert mit CodeCivitas {version} am {date}.",
  },
  example: {
    en: "This city is a generated example, not a real program. Names, relations and verdicts were made up by a generator.",
    de: "Diese Stadt ist ein erzeugtes Beispiel, kein echtes Programm. Namen, Beziehungen und Urteile hat ein Generator erfunden.",
  },
  names: {
    en: "It contains names from the code: projects, namespaces, types, members and files, with the numbers, relations and verdicts of the analysis. It contains no source code and no comments.",
    de: "Sie enthält Namen aus dem Code: Projekte, Namespaces, Typen, Member und Dateien, mit den Zahlen, Beziehungen und Urteilen der Analyse. Sie enthält keinen Quelltext und keine Kommentare.",
  },
  runs: {
    en: "It runs in your browser from this one file: no CodeCivitas server, and no requests to other sites.",
    de: "Sie läuft in deinem Browser aus dieser einen Datei: ohne CodeCivitas-Server und ohne Anfragen an andere Seiten.",
  },
  works: {
    en: "Here you can move the camera, select, search, use the lenses and take the tours (panel Tours).",
    de: "Hier kannst du die Kamera bewegen, auswählen, suchen, die Linsen benutzen und die Touren ansehen (Panel Touren).",
  },
  not: { en: "Only in the installed CodeCivitas", de: "Nur im installierten CodeCivitas" },
  notCode: { en: "the source code: reading it next to the city", de: "der Quelltext: ihn neben der Stadt lesen" },
  notAgent: { en: "your AI assistant in the same city: questions, orders, footprints", de: "dein KI-Assistent in derselben Stadt: Fragen, Aufträge, Fußspuren" },
  notSave: { en: "bookmarks, to-dos, code notes, proposals, build mode, what you have understood, editing tours", de: "Lesezeichen, Merkliste, Code-Vermerke, Vorhaben, Baumodus, was du verstanden hast, Touren bearbeiten" },
  notGit: { en: "what needs Git: hotspots, changed places, buildings under construction", de: "was Git braucht: Hotspots, geänderte Stellen, Baustellen" },
  licenses: { en: "Licenses", de: "Lizenzen" },
  noCity: {
    en: "This page holds no city. Make one with: codecivitas city export",
    de: "Diese Seite enthält keine Stadt. Erzeuge eine mit: codecivitas city export",
  },
  failed: { en: "The page could not read {file} of its city.", de: "Die Seite konnte {file} ihrer Stadt nicht lesen." },
});

/** The text of a JSON block of the page, or null. */
const block = (id: string) => document.getElementById(id)?.textContent ?? null;

/** The texts of the city's parts in the page's order, each taken out of the page as it is read. */
function* cityParts(): Generator<string> {
  for (const part of [...document.querySelectorAll(`script.${CITY_DATA_CLASS}`)]) {
    const text = part.textContent ?? "";
    part.remove();
    yield text;
  }
}

let city: CityFile | null = null;
try {
  city = await readCityParts(cityParts());
} catch (error) {
  console.error(`[codecivitas city] ${(error as Error).message}`);
  showFailure(document, error instanceof CityFileError && error.empty ? m("noCity") : (error as Error).message);
}

if (city) {
  const files = cityFiles(city);
  const load = (path: string): Promise<unknown> => (files.has(path) ? Promise.resolve(files.get(path)) : Promise.reject(new Error(`${path} is not in this page`)));
  const failed = (file: string, error: unknown) => {
    console.error(`[codecivitas city] ${file}: ${error instanceof Error ? error.message : String(error)}`);
    showFailure(document, m("failed", { file }));
  };
  document.title = `${city.solution} · CodeCivitas`;
  startWindow(document, {
    bridge: (capabilities: ViewCapabilities) => new CityBridge({ capabilities, load, failed, logic: { searchMembers, withUncertainReasons } }),
  });
  const shown = city;
  addPageChip(document, {
    short: () => m("chip"),
    long: () => m("chipLong"),
    title: () => m("title"),
    about: (box) => about(box, shown),
  });
}

function about(box: HTMLElement, shown: CityFile): void {
  const date = new Date(shown.exportedAt);
  const day = Number.isNaN(date.getTime()) ? shown.exportedAt : date.toLocaleDateString(locale() === "de" ? "de-DE" : "en-GB", { year: "numeric", month: "long", day: "numeric" });
  const list = h(document, "ul", {}, ...[m("notCode"), m("notAgent"), m("notSave"), m("notGit")].map((text) => h(document, "li", { text })));
  box.append(
    h(document, "p", { text: m("what", { solution: shown.solution, version: shown.version, date: day }) }),
    ...(shown.example ? [h(document, "p", { text: m("example") })] : []),
    h(document, "p", {}, h(document, "b", { text: m("names") })),
    h(document, "p", { text: m("runs") }),
    h(document, "p", { text: m("works") }),
    h(document, "p", {}, h(document, "b", { text: `${m("not")}:` })),
    list,
  );
  licenses(box);
}

/** The license texts the page carries, each behind a button that shows it, at the end of `box`. */
function licenses(box: HTMLElement): void {
  let texts: Record<string, string> = {};
  try {
    texts = JSON.parse(block(LICENSES_ID) ?? "{}") as Record<string, string>;
  } catch {
    // A page without them shows the line without buttons.
  }
  const line = h(document, "p", { text: `${m("licenses")}: ` });
  // The text opens below the line, in the same popup; the button of the text shown closes it again.
  const shown = h(document, "pre");
  shown.style.cssText = "max-height:50vh;overflow:auto;white-space:pre-wrap;margin:0;font-size:12px";
  shown.hidden = true;
  let open = "";
  Object.entries(texts).forEach(([name, text], k) => {
    if (k > 0) line.append(document.createTextNode(" · "));
    const button = h(document, "button", { cls: "link", text: name, attrs: { type: "button", "aria-expanded": "false" } });
    button.onclick = () => {
      open = open === name ? "" : name;
      shown.textContent = text;
      shown.hidden = open === "";
      for (const b of line.querySelectorAll("button")) b.setAttribute("aria-expanded", String(b === button && open !== ""));
    };
    line.append(button);
  });
  box.append(line, shown);
}
