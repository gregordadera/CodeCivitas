// Entry of the static online demo: the window of the server, with the demo bridge instead of the socket, and a
// standing note that this is a generated example. Built with `pnpm build:demo`.
import type { ViewCapabilities } from "@codecivitas/core";
import { withUncertainReasons } from "../../server/src/details-facts.js";
import { searchMembers } from "../../server/src/member-search.js";
import { startWindow } from "../src/app/window.js";
import { DemoBridge } from "../src/bridge/demo.js";
import { messages } from "../src/i18n/i18n.js";
import { h } from "../src/ui/dom.js";
import { addPageChip, showFailure } from "./chip.js";

const m = messages("demo.page", {
  chip: { en: "Demo", de: "Demo" },
  chipLong: { en: "Demo: generated example", de: "Demo: erzeugtes Beispiel" },
  title: { en: "About this demo", de: "Über diese Demo" },
  what: {
    en: "This city is a generated example, not a real program. Names, code, relations and verdicts were made up by a generator.",
    de: "Diese Stadt ist ein erzeugtes Beispiel, kein echtes Programm. Namen, Code, Beziehungen und Urteile hat ein Generator erfunden.",
  },
  runs: {
    en: "It runs in your browser from static files: no CodeCivitas server, and no requests to other sites.",
    de: "Sie läuft in deinem Browser aus statischen Dateien: ohne CodeCivitas-Server und ohne Anfragen an andere Seiten.",
  },
  works: {
    en: "Here you can move the camera, select, search, read the code, use the lenses and take a tour (panel Tours).",
    de: "Hier kannst du die Kamera bewegen, auswählen, suchen, den Code lesen, die Linsen benutzen und eine Tour ansehen (Panel Touren).",
  },
  not: { en: "Only in the installed CodeCivitas", de: "Nur im installierten CodeCivitas" },
  notAgent: { en: "your AI assistant in the same city: questions, orders, footprints", de: "dein KI-Assistent in derselben Stadt: Fragen, Aufträge, Fußspuren" },
  notSave: { en: "bookmarks, to-dos, code notes, proposals, build mode, what you have understood, editing tours", de: "Lesezeichen, Merkliste, Code-Vermerke, Vorhaben, Baumodus, was du verstanden hast, Touren bearbeiten" },
  notAnalyse: { en: "your own solution, new analyses, compiler runs, coverage files", de: "deine eigene Solution, neue Analysen, Compiler-Läufe, Abdeckungsdateien" },
  notGit: { en: "what needs Git: hotspots, changed places, buildings under construction", de: "was Git braucht: Hotspots, geänderte Stellen, Baustellen" },
  licenses: { en: "Licenses", de: "Lizenzen" },
  failed: { en: "The demo could not load {file}. Serve the folder with a web server and reload the page.", de: "Die Demo konnte {file} nicht laden. Liefere den Ordner mit einem Webserver aus und lade die Seite neu." },
});

/** Reads a file next to the page, also under a sub-path such as `/CodeCivitas/demo/`. */
async function load(path: string): Promise<unknown> {
  const response = await fetch(new URL(path, document.baseURI));
  if (!response.ok) throw new Error(`HTTP ${response.status} for ${path}`);
  return response.json();
}

const failed = (file: string, error: unknown) => {
  console.error(`[codecivitas demo] ${file}: ${error instanceof Error ? error.message : String(error)}`);
  showFailure(document, m("failed", { file }));
};

startWindow(document, {
  bridge: (capabilities: ViewCapabilities) => new DemoBridge({ capabilities, load, failed, logic: { searchMembers, withUncertainReasons } }),
});

addPageChip(document, {
  short: () => m("chip"),
  long: () => m("chipLong"),
  title: () => m("title"),
  about: (box) => {
    const list = h(document, "ul", {}, ...[m("notAgent"), m("notSave"), m("notAnalyse"), m("notGit")].map((text) => h(document, "li", { text })));
    box.append(
      h(document, "p", { text: m("what") }),
      h(document, "p", { text: m("runs") }),
      h(document, "p", { text: m("works") }),
      h(document, "p", {}, h(document, "b", { text: `${m("not")}:` })),
      list,
      h(document, "p", {}, ...["LICENSE", "NOTICE", "THIRD_PARTY_LICENSES.txt"].flatMap((file, k) => [k > 0 ? document.createTextNode(" · ") : document.createTextNode(`${m("licenses")}: `), h(document, "a", { text: file, attrs: { href: `./${file}`, target: "_blank", rel: "noreferrer" } })])),
    );
  },
});
