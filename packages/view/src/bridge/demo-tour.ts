/**
 * The guided tour of the static online demo, made at build time from the sample model, and of a city exported as one
 * page (`codecivitas city export`), made in that page from the city it carries. Every number and name in it is read
 * from the model or from what the server computed of it; for the sample the texts say that the solution is a generated
 * example. English, with German beside it (`texts`), so the tour bar speaks the language of the window.
 *
 * No DOM, tested in Node.
 */

import {
  readUsage,
  TOUR_SCHEMA,
  type CodeFacts,
  type Model,
  type Scene,
  type Tour,
  type TourStation,
  type TypeNode,
} from "@codecivitas/core";

/** The name the tour is started by (`tour.control` `start`, `file`). */
export const DEMO_TOUR_NAME = "demo";

export interface DemoTour {
  tour: Tour;
  /** Type ID → simple name, for the evidence chips of the tour bar. */
  labels: Record<string, string>;
}

/**
 * A tour of the solution's own (`.codecivitas/tours`) as an exported city carries it: its refs resolved to IDs when
 * the city was exported, so the page plays it without a server; `name` is its file name without `.tour.json`.
 */
export interface NamedDemoTour extends DemoTour {
  name: string;
}

/** What the tour needs beside the model. */
export interface DemoTourFacts {
  facts: CodeFacts;
  /** The most central type and how many types depend on it (`ModelStatus.facts.central`). */
  central?: { id: string; dependents: number };
}

/** Whose city the tour shows. Absent fields: the online demo (the generated sample, with its source text). */
export interface DemoTourOptions {
  /** The city is the generated sample (default true); false: a real solution, named by `solution`. */
  example?: boolean;
  /** The page can show the source text (default true); false: the tour does not offer to read the code. */
  code?: boolean;
  /** The name of the solution as the page shows it, e.g. "Shop.sln". */
  solution?: string;
}

const en = (n: number) => n.toLocaleString("en-US");
const de = (n: number) => n.toLocaleString("de-DE");

/** At most this many types of a cycle are selected: more would hide the city behind its own outlines. */
const CYCLE_SHOWN = 12;

/** The name of the tour in the list and in the bar. */
const TITLE = { en: "Show me around", de: "Führ mich herum" };

export function demoTour(model: Model, input: DemoTourFacts, options: DemoTourOptions = {}): DemoTour {
  const example = options.example !== false;
  const code = options.code !== false;
  const solution = options.solution ? `**${options.solution.replace(/[*_`\\[\]]/g, "")}**` : "";
  const types = new Map(model.types.map((t) => [t.id, t]));
  const tests = new Set(model.projects.filter((p) => p.isTest).map((p) => p.id));
  const labels: Record<string, string> = {};
  const name = (id: string) => (labels[id] = types.get(id)!.name);
  const stations: TourStation[] = [];
  const station = (scene: Scene, title: [string, string], text: [string, string], symbols: string[] = []) => {
    symbols.forEach(name);
    stations.push({ title: title[0], scene, text: text[0], texts: [{ lang: "de", title: title[1], text: text[1] }], ...(symbols.length > 0 ? { symbols } : {}) });
  };

  const whole: Scene = { lens: "overview", camera: { frame: [] } };
  station(
    whole,
    ["The whole city", "Die ganze Stadt"],
    example
      ? [
          `This is a **generated example**, not a real program: ${en(model.types.length)} types in ${en(model.projects.length)} projects. Each building is a type, each district a namespace, each city on the land a project.\n\nHeight shows the lines of code, the footprint the number of members.`,
          `Das ist ein **erzeugtes Beispiel**, kein echtes Programm: ${de(model.types.length)} Typen in ${de(model.projects.length)} Projekten. Jedes Gebäude ist ein Typ, jedes Viertel ein Namespace, jede Stadt im Land ein Projekt.\n\nDie Höhe zeigt die Codezeilen, die Grundfläche die Zahl der Member.`,
        ]
      : [
          `This is ${solution || "the solution"} as a city: ${en(model.types.length)} types in ${en(model.projects.length)} projects. Each building is a type, each district a namespace, each city on the land a project.\n\nHeight shows the lines of code, the footprint the number of members.`,
          `Das ist ${solution || "die Solution"} als Stadt: ${de(model.types.length)} Typen in ${de(model.projects.length)} Projekten. Jedes Gebäude ist ein Typ, jedes Viertel ein Namespace, jede Stadt im Land ein Projekt.\n\nDie Höhe zeigt die Codezeilen, die Grundfläche die Zahl der Member.`,
        ],
  );

  const central = input.central && types.has(input.central.id) ? input.central : undefined;
  if (central) {
    const n = name(central.id);
    station(
      { lens: "relations", select: [central.id], camera: { frame: [central.id], distance: "city" } },
      ["The most central type", "Der zentralste Typ"],
      [
        `\`${n}\` is the most central type here: ${en(central.dependents)} other types depend on it, those in tests included.\n\nThe arcs show who uses it and what it uses. A change here reaches far.`,
        `\`${n}\` ist hier der zentralste Typ: ${de(central.dependents)} andere Typen hängen von ihm ab, Tests mitgezählt.\n\nDie Bögen zeigen, wer ihn benutzt und was er benutzt. Eine Änderung hier reicht weit.`,
      ],
      [central.id],
    );
  }

  const complex = model.types
    .filter((t) => !tests.has(t.project) && (t.metrics.complexity ?? 0) > 0)
    .reduce<TypeNode | undefined>((best, t) => (!best || t.metrics.complexity! > best.metrics.complexity! ? t : best), undefined);
  if (complex) {
    const n = name(complex.id);
    const value = complex.metrics.complexity!;
    station(
      { lens: "complexity", select: [complex.id], camera: { frame: [complex.id], distance: "district" } },
      ["Where the code is complex", "Wo der Code verwickelt ist"],
      [
        `The lens **Complexity** colours every type by how many paths run through its code. \`${n}\` has the highest sum outside the tests: ${en(value)}.${code ? "\n\nPress `C` to read its code next to the city." : ""}`,
        `Die Linse **Komplexität** färbt jeden Typ danach, wie viele Wege durch seinen Code führen. \`${n}\` hat außerhalb der Tests die höchste Summe: ${de(value)}.${code ? "\n\nMit `C` liest du seinen Code neben der Stadt." : ""}`,
      ],
      [complex.id],
    );
  }

  const cycle = input.facts.cycles.cycles[0];
  if (cycle) {
    const shown = cycle.types.filter((id) => types.has(id)).slice(0, CYCLE_SHOWN);
    const total = cycle.types.length;
    station(
      { lens: "architecture", select: shown, camera: { frame: shown, distance: "district" } },
      ["Types in a circle", "Typen im Kreis"],
      [
        `The lens **Architecture** finds types that depend on each other in a circle. The largest one here has ${en(total)} types${total > shown.length ? `; ${en(shown.length)} of them are selected` : ""}.\n\nNone of them can be understood or changed alone.`,
        `Die Linse **Architektur** findet Typen, die im Kreis voneinander abhängen. Der größte hier hat ${de(total)} Typen${total > shown.length ? `; ${de(shown.length)} davon sind ausgewählt` : ""}.\n\nKeiner davon lässt sich allein verstehen oder ändern.`,
      ],
      shown.slice(0, 5),
    );
  }

  const usage = readUsage(model);
  if (usage.judged) {
    let unused = 0;
    for (const u of usage.types.values()) if (u.verdict.state === "unused") unused++;
    station(
      { lens: "unused", camera: { frame: [] } },
      ["What nothing uses", "Was niemand benutzt"],
      example
        ? [
            `The lens **Unused** shows what nothing reaches: ${en(unused)} types here. In a real solution these verdicts come from the analysis; in this example the generator made them up together with the code.`,
            `Die Linse **Ungenutzt** zeigt, was nichts erreicht: hier ${de(unused)} Typen. In einer echten Solution stammen diese Urteile aus der Analyse; in diesem Beispiel hat der Generator sie zusammen mit dem Code erfunden.`,
          ]
        : [
            `The lens **Unused** shows what nothing reaches: ${en(unused)} types here, as the analysis judged them. Each is a candidate for a closer look, not a proof that it can go.`,
            `Die Linse **Ungenutzt** zeigt, was nichts erreicht: hier ${de(unused)} Typen, so wie die Analyse sie beurteilt hat. Jeder ist ein Kandidat zum genaueren Hinsehen, kein Beweis, dass er weg kann.`,
          ],
    );
  }

  station(
    whole,
    ["Now look around", "Jetzt selbst umsehen"],
    code
      ? [
          "Search with `Ctrl+K`, click a building, try the lenses in the bar at the left.\n\nInstalled, CodeCivitas shows **your** solution, and your AI assistant can steer the same city.",
          "Suche mit `Strg+K`, klicke ein Gebäude an, probiere die Linsen in der Leiste links.\n\nInstalliert zeigt CodeCivitas **deine** Solution, und dein KI-Assistent kann dieselbe Stadt steuern.",
        ]
      : [
          "Search with `Ctrl+K`, click a building, try the lenses in the bar at the left.\n\nThis page carries the city without its source code. Installed, CodeCivitas shows a solution with its code, and your AI assistant can steer the same city.",
          "Suche mit `Strg+K`, klicke ein Gebäude an, probiere die Linsen in der Leiste links.\n\nDiese Seite trägt die Stadt ohne ihren Quelltext. Installiert zeigt CodeCivitas eine Solution mit ihrem Code, und dein KI-Assistent kann dieselbe Stadt steuern.",
        ],
  );

  const tour: Tour = { schema: TOUR_SCHEMA, title: TITLE.en, titles: [{ lang: "de", title: TITLE.de }], lang: "en", level: "developer", origin: "generated", stations };
  return { tour, labels };
}
