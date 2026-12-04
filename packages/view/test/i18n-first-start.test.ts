import { afterEach, describe, expect, it } from "vitest";
import type { ModelFacts } from "@codecivitas/core";
import { allMessages, placeholders, setLocale } from "../src/i18n/i18n.js";
import { FirstStart, HINT_REPLAY, HINT_SKIP, planFirstFlight } from "../src/app/first-start.js";
import { StageRenderer } from "./first-start-fakes.js";
import { gridCity } from "./helpers.js";

const grid = gridCity();
const full = grid.city;
const LANDMARK = grid.buildings[2]![4]!;
const landmark = full.strings[full.labelRef[LANDMARK]!]!;
const facts: ModelFacts = { lines: 212_000, central: { id: full.strings[full.idRef[LANDMARK]!]!, dependents: 87 } };

afterEach(() => setLocale("en"));

describe("the first flight in German", () => {
  it("says the three statements with the numbers of the language", () => {
    setLocale("de");
    const stations = planFirstFlight(full, facts);
    expect(stations.map((s) => s.caption)).toEqual([
      "2 Städte, 36 Gebäude, 212.000 Codezeilen",
      "Größtes Viertel: District00 in City0 · 9 Gebäude",
      `Zentralstes Gebäude: ${landmark} · 87 Typen hängen davon ab`,
    ]);
  });

  it("uses the singular where it applies", () => {
    setLocale("de");
    const one = planFirstFlight(full, { lines: 1, central: { id: facts.central!.id, dependents: 1 } });
    expect(one[0]!.caption).toBe("2 Städte, 36 Gebäude, 1 Codezeile");
    expect(one[2]!.caption).toBe(`Zentralstes Gebäude: ${landmark} · 1 Typ hängt davon ab`);
    expect(planFirstFlight(full, { lines: 0 })[0]!.caption).toBe("2 Städte, 36 Gebäude");
  });

  it("tells the analysis in the language the window shows now", () => {
    const first = new FirstStart(new StageRenderer());
    first.statusChanged({ state: "waiting", solution: "Grid.sln" });
    expect(first.analysis?.text).toBe("analysis running");
    setLocale("de");
    expect(first.analysis?.text).toBe("Analyse läuft");
    first.statusChanged({ state: "loading", solution: "Grid.sln" });
    expect(first.analysis?.text).toBe("Modell wird geladen");
  });
});

describe("English stays as it was", () => {
  it("keeps the captions and the hints", () => {
    const stations = planFirstFlight(full, facts);
    expect(stations[0]!.caption).toBe("2 cities, 36 buildings, 212,000 lines of code");
    expect(stations[1]!.caption).toBe("Largest district: District00 in City0 · 9 buildings");
    expect(stations[2]!.caption).toBe(`Most central building: ${landmark} · 87 types depend on it`);
    expect(HINT_SKIP).toBe("Click or press a key to skip");
    expect(HINT_REPLAY).toBe("Press I for the first flight");
  });

  it("has a table with the same placeholders in both languages", () => {
    const table = allMessages().get("first.start")!;
    for (const [key, entry] of Object.entries(table)) expect(placeholders(entry.de).sort(), key).toEqual(placeholders(entry.en).sort());
  });

  it("marks the captions in pseudo", () => {
    setLocale("en", { pseudo: true });
    expect(planFirstFlight(full, null)[0]!.caption).toBe("⁅2 cities⁆, ⁅36 buildings⁆");
  });
});
