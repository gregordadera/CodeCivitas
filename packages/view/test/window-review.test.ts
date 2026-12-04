// The window after a review: the tour editor, the words of the lenses Domain, Security, Health
// and Unused, surveying anew in the window, generated names, method kinds and the card in a medium window.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  buildCity,
  NodeKind,
  type CityPackage,
  type CodeFacts,
  type Model,
  type ModelStatus,
  type TourInfo,
} from "@codecivitas/core";
import { codeFactsOf } from "../../server/src/code-facts.js";
import { setLocale, withLocale } from "../src/i18n/i18n.js";
import type { FactInput } from "../src/app/fact-lens.js";
import {
  ASK_TIMEOUT_MS,
  CityActions,
  LATE_ANSWER_MS,
  surveyButtons,
  type CityActionNote,
} from "../src/app/city-actions.js";
import { dataState, statusSentence } from "../src/ui/analysis.js";
import {
  applyWords,
  editorWords,
  fileChangedLine,
  reviewAuthorLine,
  reviewedBlocked,
  staleTranslations,
} from "../src/ui/tour-edit-text.js";
import { domainKey } from "../src/app/domain-lens.js";
import { domainFieldNode, domainSaveText, fileNameOf } from "../src/app/domain-edit.js";
import { securityCard, securityChips, securityHowTo, securityKey, securityLegend } from "../src/app/security-lens.js";
import { healthLegend, paintHealth, RANK_COLORS } from "../src/app/health-lens.js";
import { HOT_RAMP_STOPS } from "../src/render/lens-ramp.js";
import { hasGeneratedPart, readableName } from "../src/ui/generated-names.js";
import { memberLabel } from "../src/ui/code.js";
import { kindsLine } from "../src/app/card-facts.js";
import { cardWidthFor, cardYields, CITY_VISIBLE_MIN, zones } from "../src/ui/cockpit.js";
import { layerStyleKeyNote, layerStyleNote } from "../src/app/layer-style.js";

const exampleModel = () => JSON.parse(readFileSync(new URL("../../../schema/examples/cycles.model.json", import.meta.url), "utf8")) as Model;

function inputOf(model: Model, facts: CodeFacts | null = codeFactsOf(model)): FactInput & { city: CityPackage } {
  const city = buildCity(model).city;
  const byId = new Map<string, number>();
  for (let i = 0; i < city.kind.length; i++) byId.set(city.strings[city.idRef[i]!]!, i);
  return { city, facts, state: facts ? "ready" : "none", indexOf: (id) => byId.get(id) };
}

describe("surveying anew, as the window says it", () => {
  function setup() {
    const notes: (CityActionNote | undefined)[] = [];
    let now = 1_000;
    let id = 0;
    const actions = new CityActions(() => undefined, () => `v${++id}`, (n) => notes.push(n), () => now);
    return { actions, notes, tick: (ms: number) => (now += ms) };
  }

  it("still hears an answer that comes after the button was free again, and says it", () => {
    setLocale("en");
    const { actions, notes, tick } = setup();
    actions.resurvey();
    tick(ASK_TIMEOUT_MS + 5_000);
    expect(actions.asking("resurvey")).toBe(false);
    expect(actions.waitingFor()).toBe("resurvey");
    expect(actions.receive({ type: "error", requestId: "v1", code: "fresh", message: "nothing would move" })).toBe(true);
    expect(notes.at(-1)).toMatchObject({ kind: "refused", action: "resurvey", text: expect.stringMatching(/nothing to undo/) });
    expect(actions.waitingFor()).toBeNull();
  });

  it("forgets an answer that never came after a while", () => {
    const { actions, tick } = setup();
    actions.undoResurvey();
    tick(ASK_TIMEOUT_MS + 1);
    expect(actions.waitingFor()).toBe("undo");
    tick(LATE_ANSWER_MS);
    expect(actions.waitingFor()).toBeNull();
  });

  it("says 'surveying anew' at the top while its own resurvey waits, also when the status does not say so", () => {
    setLocale("de");
    const loading: ModelStatus = { state: "loading", solution: "S.sln" };
    expect(dataState(loading, null, null, 0, { surveying: "resurvey" }).text).toBe("wird neu vermessen");
    expect(dataState(loading, null, null, 0, {}).text).not.toBe("wird neu vermessen");
    expect(statusSentence(loading, { surveying: "undo" })).toMatch(/zurückgesetzt/);
    const { actions, tick } = setup();
    actions.resurvey();
    tick(ASK_TIMEOUT_MS + 1);
    expect(surveyButtons(loading, actions).running).toBe("Die Stadt wird neu vermessen …");
    setLocale("en");
  });
});

const tour = (over: Partial<TourInfo> = {}): TourInfo =>
  ({
    id: 1,
    title: "Onboarding",
    lang: "de",
    level: "developer",
    origin: "agent",
    author: "Codex",
    state: "paused",
    index: 0,
    total: 2,
    file: "onboarding",
    stations: [
      { title: "A", text: "Erst", texts: [{ lang: "en", text: "First", stale: true }] },
      { title: "B", text: "Dann", texts: [{ lang: "en", text: "Then" }] },
    ],
    ...over,
  }) as unknown as TourInfo;

describe("the tour editor and the light points", () => {
  it("says the version on disk with 'gehen verloren' and points from the save up to the box", () => {
    withLocale("de", () => {
      expect(editorWords("reloadConfirm")).toMatch(/gehen verloren/);
      expect(editorWords("conflictBelow", { file: "onboarding.tour.json" })).toMatch(/^onboarding\.tour\.json wurde auf der Platte geändert: Oben im Editor/);
    });
    expect(fileChangedLine(tour({ fileChanged: "changed" } as Partial<TourInfo>))).toMatch(/onboarding\.tour\.json changed on disk/);
  });

  it("does not save as reviewed while a translation may be outdated", () => {
    setLocale("en");
    expect(staleTranslations(tour())).toEqual([{ station: 1, name: "en" }]);
    expect(reviewedBlocked(tour())).toBe("It can be saved as reviewed once every translation is checked: station 1 (en) may be outdated. Edit it, or click “Still fits”, and apply it.");
    const checked = tour({ stations: [{ title: "A", text: "Erst", texts: [{ lang: "en", text: "First" }] }] as TourInfo["stations"] });
    expect(reviewedBlocked(checked)).toBeNull();
    withLocale("de", () => expect(reviewedBlocked(tour())).toMatch(/^Als geprüft speicherbar, sobald jede Übersetzung geprüft ist: Station 1 \(en\) ist vielleicht veraltet\./));
  });

  it("says that a review names the reviewer and keeps the author of the draft", () => {
    setLocale("en");
    expect(reviewAuthorLine(tour(), "Jane Doe")).toBe("Saved as reviewed, the tour names you as its reviewer and “Codex” as the author of the draft.");
    expect(reviewAuthorLine(tour(), "codex")).toBeNull();
    expect(reviewAuthorLine(tour({ author: undefined } as Partial<TourInfo>), "Jane")).toBeNull();
    expect(reviewAuthorLine(tour(), "")).toMatch(/and “Codex” as the author of the draft/);
    // Reviewed before: the draft author stays; a file without one names the new reviewer instead of the old one.
    expect(reviewAuthorLine(tour({ origin: "reviewed", author: "Ada", draftedBy: "Codex" }), "Max")).toMatch(/“Codex” as the author of the draft/);
    expect(reviewAuthorLine(tour({ origin: "reviewed", author: "Ada" }), "Max")).toBe("Saved as reviewed, the tour names you as its reviewer instead of “Ada”.");
    expect(reviewAuthorLine(tour({ origin: "reviewed", author: "Ada" }), "ada")).toBeNull();
    withLocale("de", () => expect(reviewAuthorLine(tour(), "Jane")).toBe("Als geprüft gespeichert, nennt die Tour dich als Prüfer und „Codex“ als Autor des Entwurfs."));
  });

  it("names the apply button by what it applies", () => {
    setLocale("de");
    expect(applyWords({ texts: [] }).label).toBe("Text übernehmen");
    expect(applyWords({ texts: [{ lang: "en", text: "x" }] }).label).toBe("Text und Übersetzungen übernehmen");
    setLocale("en");
  });
});

describe("the lens Domain and the domain field", () => {
  it("names the build mode with Z, and says 'no domain yet' once without a map", () => {
    const m = exampleModel();
    const input = inputOf(m);
    const facts = input.facts!;
    const empty: CodeFacts = { ...facts, domain: { ...facts.domain!, byType: {}, values: [], rules: [], districts: {}, cities: {}, explicitlyNone: [] } };
    withLocale("de", () => {
      const notes = domainKey({ ...input, facts: empty }).notes;
      expect(notes.join(" ")).not.toMatch(/Bebauungsplan|\(B\)/);
      expect(notes.filter((n) => /Baumodus \(Z\)/.test(n))).toHaveLength(1);
      expect(notes.some((n) => n.startsWith("Noch hat kein Typ einen Fachbereich"))).toBe(true);
    });
  });

  it("leads from a building to its district, and from a district or city to itself", () => {
    const input = inputOf(exampleModel());
    const city = input.city;
    const building = city.kind.findIndex((k) => k === NodeKind.Building);
    const district = domainFieldNode(city, building)!;
    expect([NodeKind.District, NodeKind.City]).toContain(city.kind[district]);
    expect(domainFieldNode(city, district)).toBe(district);
    expect(domainFieldNode(city, 0)).toBeNull();
    expect(domainFieldNode(city, undefined)).toBeNull();
  });

  it("says the file by its name and without 'committe'", () => {
    expect(fileNameOf("C:\\src\\Shop\\Shop.aicb.json")).toBe("Shop.aicb.json");
    expect(fileNameOf("/home/x/Shop.aicb.json")).toBe("Shop.aicb.json");
    withLocale("de", () => {
      const text = domainSaveText({ written: true, json: "{}", rules: [{ namespace: "A", domain: "X" }], refused: [], count: 1, sidecarPath: "C:\\src\\Shop\\Shop.aicb.json", message: "" });
      expect(text).toMatch(/Shop\.aicb\.json gehört zur Solution: Nimm die Datei mit dem Code in die Versionsverwaltung auf\./);
      expect(text).not.toMatch(/C:\\|committe/);
      // Way 1: the call is apply_solution_config alone; the window says that the export follows.
      const call = domainSaveText({ written: false, json: "{}", rules: [], refused: [], call: "apply_solution_config(…)", message: "" });
      expect(call).toBe("Dein Agent schreibt die Karte. Gib ihm diesen Aufruf: apply_solution_config(…) Danach analysiert er neu (export_model). Sein nächstes look nennt beide Aufrufe von selbst.");
    });
  });
});

describe("the lens Security on a model without attributes (window)", () => {
  it("says once that the attributes were not read, and never '0 open'", () => {
    setLocale("en");
    const input = inputOf(exampleModel());
    const s = input.facts!.security!;
    const unread: FactInput = { ...input, facts: { ...input.facts!, security: { ...s, attributesRead: false, totals: { required: 0, anonymous: 0, unknown: s.entrances.length } } } };
    const key = securityKey(unread);
    expect(key.notes.filter((n) => /attributes/.test(n))).toHaveLength(1);
    expect(key.notes.join(" ")).not.toMatch(/no attribute on the method/);
    expect(key.rows.map((r) => r.label)).toEqual(["unknown, not open"]);
    expect(securityLegend(unread).map((i) => i.text).join(" | ")).not.toMatch(/open \(anonymous allowed\)/);
    expect(securityChips(unread).map((c) => c.text)).toEqual([`${s.entrances.length} unknown`]);
    expect(securityHowTo(unread)).not.toMatch(/yellow/);
    expect(securityHowTo(input)).toMatch(/yellow open/);
    const building = Object.keys(s.byType)[0]!;
    expect(securityCard(unread, input.indexOf(building)!)!.join(" ")).toMatch(/access unknown \(attributes not read\)/);
  });
});

describe("the refactor list of the lens Health", () => {
  it("draws the most urgent strongest and says each band with its count apart", () => {
    setLocale("en");
    expect(RANK_COLORS).toEqual([HOT_RAMP_STOPS[3], HOT_RAMP_STOPS[4], HOT_RAMP_STOPS[5]]);
    const input = inputOf(exampleModel());
    const legend = healthLegend(input, "refactor");
    expect(legend[0]!.text).toMatch(/^places 1 to 10 \(\d+\)$/);
    expect(legend[0]!.color).toBe(HOT_RAMP_STOPS[3]);
    // Palette indices rise with urgency: the mini map keeps the most urgent colour of a pixel.
    const p = paintHealth(input, "refactor");
    const pal = p.palette!;
    expect(pal.lastIndexOf(RANK_COLORS[0])).toBeGreaterThan(pal.lastIndexOf(RANK_COLORS[2]));
  });
});

describe("names the compiler made up", () => {
  it("reads top-level statements, state machines, lambdas and backing fields", () => {
    setLocale("en");
    expect(readableName("Program.<Main>$")).toBe("Program (top-level statements)");
    expect(readableName("<Main>$")).toBe("top-level statements");
    expect(readableName("OrderService.<LoadAsync>d__4")).toBe("OrderService (LoadAsync, its state machine)");
    expect(readableName("Order.<Total>k__BackingField")).toBe("Order (Total, its backing field)");
    expect(readableName("Job.<Run>b__0_1")).toBe("Job (a lambda in Run)");
    expect(readableName("Job.<>c__DisplayClass2_0")).toBe("Job (a closure)");
    expect(readableName("List<int>.Add")).toBe("List<int>.Add");
    expect(hasGeneratedPart("Program.<Main>$")).toBe(true);
    expect(hasGeneratedPart("List<int>")).toBe(false);
    expect(memberLabel("<Main>$", "method", "Program")).toBe("top-level statements");
    withLocale("de", () => expect(readableName("Program.<Main>$")).toBe("Program (Anweisungen auf oberster Ebene)"));
  });
});

describe("the method kinds on the card", () => {
  it("says reading and writing, and 'not classified' instead of 'without a kind'", () => {
    const method = (returnsSemantic?: string) => ({ kind: "method", ...(returnsSemantic ? { returnsSemantic } : {}) });
    const members = [...Array(4).fill("query"), ...Array(2).fill("command"), "factory", ...Array(62).fill(undefined)].map(method);
    withLocale("de", () => expect(kindsLine({ members } as never)!.text).toMatch(/4 lesend · 2 schreibend · 1 andere · 62 nicht eingeordnet/));
  });
});

describe("the card in a medium window (760 px)", () => {
  it("waits while an unpinned panel would leave only a strip of the city", () => {
    const at = (width: number, panel: boolean) => zones({ width, height: 900, panel, code: false });
    expect(cardYields(at(760, true), false)).toBe(true);
    expect(cardYields(at(760, true), true)).toBe(false);
    expect(cardYields(at(760, false), false)).toBe(false);
    expect(cardYields(at(1100, true), false)).toBe(false);
    expect(cardYields(at(1400, true), false)).toBe(false);
    expect(cardYields(at(500, true), true)).toBe(true);
    const z = at(1100, true);
    expect(z.city.width - cardWidthFor(z.city.width) - 16).toBeGreaterThanOrEqual(CITY_VISIBLE_MIN);
  });
});

describe("the layer direction said once in the panel Lenses", () => {
  it("leaves auto to the item above the legend", () => {
    expect(layerStyleKeyNote("auto")).toBeNull();
    expect(layerStyleKeyNote("clean")).toBe(layerStyleNote("clean"));
  });
});
