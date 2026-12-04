import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  buildCity,
  NodeKind,
  ROOT_KIND_TEXT,
  ROOT_KINDS,
  USAGE_DOUBT_TEXT,
  USAGE_DOUBTS,
  USAGE_REASON_TEXT,
  USAGE_REASONS,
  keepNoteHow,
  keptByUser,
  unusedSummary,
  usageSourceText,
  usageSummaryText,
  type CityPackage,
  type CityUsageInfo,
  type CodeOrder,
  type LocalNote,
  type Model,
  type UnusedApproximation,
  type UsageSummary,
} from "@codecivitas/core";
import { setLocale, withLocale } from "../src/i18n/i18n.js";
import { unusedSummaryL } from "../src/i18n/core/unused.js";
import {
  keepNoteHowL,
  keptByUserL,
  ROOT_KIND_TEXT_DE,
  ROOT_KIND_TEXT_L,
  USAGE_DOUBT_TEXT_DE,
  USAGE_REASON_TEXT_DE,
  USAGE_REASON_TEXT_L,
  usageSource,
  usageSummary,
} from "../src/i18n/core/usage.js";
import { unusedCard, unusedChips, unusedLegend, unusedNotes, unusedRows, unusedSwitches } from "../src/app/unused.js";
import {
  aliveInfo,
  FLOOR_VERDICT_WORDS,
  floorVerdictLegend,
  verdictSwitches,
  DEFAULT_UNUSED_FILTER,
} from "../src/app/unused-verdict.js";

const read = (name: string) => JSON.parse(readFileSync(new URL(`../../core/test/fixtures/notes/${name}.model.json`, import.meta.url), "utf8")) as Model;
const city: CityPackage = buildCity(read("notes-usage-members")).city;
const plain: CityPackage = buildCity(read("plain")).city;
const node = (c: CityPackage, name: string) => {
  for (let i = 0; i < c.nodeCount; i++) if (c.kind[i] === NodeKind.Building && c.strings[c.labelRef[i]!] === name) return i;
  throw new Error(name);
};

const summary = (patch: Partial<UsageSummary>): UsageSummary => ({ candidates: 0, likely: 0, possible: 0, testsOnly: 0, types: 0, members: 0, typesWithMembers: 0, kept: 0, lines: 0, linesAtLeast: false, notJudged: 0, islands: 0, ...patch });
const approx = (patch: Partial<UnusedApproximation>): UnusedApproximation => ({ state: new Uint8Array(0), noIncoming: 0, noIncomingPublic: 0, notCounted: 0, lines: 0, linesAtLeast: false, notAnalysed: 0, ...patch });

describe("analysis of use in German: the words of core", () => {
  it("has German words for every reason, doubt and kind of root of core", () => {
    expect(Object.keys(USAGE_REASON_TEXT_DE).sort()).toEqual(Object.keys(USAGE_REASON_TEXT).sort());
    expect(Object.keys(USAGE_REASON_TEXT_DE).sort()).toEqual([...USAGE_REASONS].sort());
    expect(Object.keys(USAGE_DOUBT_TEXT_DE).sort()).toEqual(Object.keys(USAGE_DOUBT_TEXT).sort());
    expect(Object.keys(USAGE_DOUBT_TEXT_DE).sort()).toEqual([...USAGE_DOUBTS].sort());
    expect(Object.keys(ROOT_KIND_TEXT_DE).sort()).toEqual(Object.keys(ROOT_KIND_TEXT).sort());
    expect(Object.keys(ROOT_KIND_TEXT_DE).sort()).toEqual([...ROOT_KINDS].sort());
  });

  it("reads core's English by default and German in German", () => {
    expect(USAGE_REASON_TEXT_L.noReferences).toEqual(USAGE_REASON_TEXT.noReferences);
    expect(ROOT_KIND_TEXT_L.entryPoint).toBe("an entry point");
    withLocale("de", () => {
      expect(USAGE_REASON_TEXT_L.noReferences.sentence).toBe("Nichts in der Solution verweist darauf.");
      expect(ROOT_KIND_TEXT_L.entryPoint).toBe("ein Einstiegspunkt");
    });
  });

  it("says how a note keeps code", () => {
    for (const note of [{ form: "comment" }, { form: "attribute" }, { form: "attribute", via: "UsedImplicitly" }, { form: "suppression", via: "CA1812" }, { form: "suppression" }] as const) {
      expect(keepNoteHowL(note)).toBe(keepNoteHow(note));
    }
    withLocale("de", () => {
      expect(keepNoteHowL({ form: "comment" })).toBe("Vermerk im Code");
      expect(keepNoteHowL({ form: "attribute", via: "UsedImplicitly" })).toBe("Attribut UsedImplicitly");
      expect(keepNoteHowL({ form: "suppression", via: "CA1812" })).toBe("unterdrückte Regel CA1812");
      expect(keepNoteHowL({ form: "suppression" })).toBe("unterdrückte Regel");
    });
  });

  it("counts the candidates: none, one, many, with lines and kept", () => {
    for (const s of [summary({}), summary({ candidates: 1, lines: 1 }), summary({ candidates: 37, lines: 1840, kept: 4 }), summary({ candidates: 2, lines: 12000, linesAtLeast: true })]) expect(usageSummary(s)).toBe(usageSummaryText(s));
    withLocale("de", () => {
      expect(usageSummary(summary({}))).toBe("0 Kandidaten");
      expect(usageSummary(summary({ candidates: 1, lines: 1 }))).toBe("1 Kandidat · etwa 1 Zeile");
      expect(usageSummary(summary({ candidates: 37, lines: 1840, kept: 4 }))).toBe("37 Kandidaten · etwa 1.840 Zeilen · 4 behalten");
      expect(usageSummary(summary({ candidates: 2, lines: 12000, linesAtLeast: true }))).toBe("2 Kandidaten · mindestens 12.000 Zeilen");
    });
  });

  it("names the source of the verdict with its day", () => {
    const info = (patch: Partial<CityUsageInfo>) => ({ provider: "aicb", analysis: 1, roots: {}, limits: [], notJudgedProjects: 0, islands: [], kept: [], held: [], members: [], ...patch }) as CityUsageInfo;
    const full = info({ providerVersion: "0.5.530", analyzedAt: "2026-11-26T10:00:00Z" });
    expect(usageSource(full)).toBe(usageSourceText(full));
    expect(usageSource(info({}))).toBe("analysis by aicb");
    withLocale("de", () => {
      expect(usageSource(full)).toBe("Analyse von aicb 0.5.530, 26. Nov. 2026");
      expect(usageSource(info({ analyzedAt: "soon" }))).toBe("Analyse von aicb");
    });
  });

  it("says where the user keeps code", () => {
    const orders = [{ action: "add", kind: "keep", state: "found", target: "t:a", reason: "Needed." }] as unknown as CodeOrder[];
    const notes = [{ kind: "keep", target: "t:b", reason: "Plugin." }] as unknown as LocalNote[];
    expect([...keptByUserL(orders, notes)]).toEqual([...keptByUser(orders, notes)]);
    withLocale("de", () => {
      expect([...keptByUserL(orders, notes)]).toEqual([
        ["t:a", "Needed. (Zeile in der Datei, noch nicht analysiert)"],
        ["t:b", "Plugin. (lokale Notiz)"],
      ]);
    });
  });

  it("sums up stage 1 in German, one and many", () => {
    for (const a of [approx({}), approx({ noIncoming: 1, lines: 1 }), approx({ noIncoming: 25, noIncomingPublic: 12, lines: 1840 }), approx({ noIncoming: 2, lines: 600, linesAtLeast: true })]) expect(unusedSummaryL(a)).toBe(unusedSummary(a));
    withLocale("de", () => {
      expect(unusedSummaryL(approx({}))).toBe("0 Typen ohne eingehende Beziehungen");
      expect(unusedSummaryL(approx({ noIncoming: 1, lines: 1 }))).toBe("1 Typ ohne eingehende Beziehungen, etwa 1 Zeile");
      expect(unusedSummaryL(approx({ noIncoming: 25, noIncomingPublic: 12, lines: 1840 }))).toBe("37 Typen ohne eingehende Beziehungen (12 öffentlich), etwa 1.840 Zeilen");
      expect(unusedSummaryL(approx({ noIncoming: 2, lines: 600, linesAtLeast: true }))).toBe("2 Typen ohne eingehende Beziehungen, mindestens 600 Zeilen");
    });
  });

  it("marks core's words in pseudo", () => {
    setLocale("en", { pseudo: true });
    try {
      expect(ROOT_KIND_TEXT_L.test).toBe("⁅a test⁆");
      expect(usageSummary(summary({ candidates: 3 }))).toBe("⁅3 candidates⁆");
    } finally {
      setLocale("en");
    }
  });
});

describe("lens Unused in German", () => {
  it("writes stage 1 in German", () => {
    withLocale("de", () => {
      expect(unusedLegend(plain).map((i) => i.text)).toContain("kein anderer Typ verweist darauf");
      const list = unusedRows(plain)!;
      expect(list.columns.map((c) => c.label)).toEqual(["Name", "Wo", "Zugriff", "Zeilen"]);
      expect(list.title).toMatch(/^[\d.]+ Typ(en)? ohne eingehende Beziehungen · etwa [\d.]+ Zeilen$/);
      expect(unusedSwitches(plain).map((s) => s.label)).toEqual(["Öffentliche Typen"]);
      expect(unusedNotes(plain).join(" ")).toMatch(/Ohne Nutzungsanalyse zeigt die Linse eine Tatsache/);
      expect(unusedChips(plain)[0]!.title).toBe("Eine Tatsache aus den Beziehungen der Typen im Modell, kein Urteil");
    });
  });

  it("writes the card of stage 2 in German", () => {
    withLocale("de", () => {
      expect(unusedCard(city, node(city, "Forgotten"))).toEqual(["Wahrscheinlich ungenutzt: Nichts spricht dagegen.", "Nichts in der Solution verweist darauf."]);
      expect(unusedCard(city, node(city, "OnlyTests"))).toEqual(["Nur von Tests benutzt."]);
      expect(unusedCard(city, node(city, "PluginLoader"))![0]).toBe("Bewusst behalten: Loaded by name from plugins.json.");
      expect(unusedCard(city, node(city, "PluginHelper"))![0]).toBe("Behalten: gebraucht von PluginLoader, der selbst behalten wird.");
      expect(unusedCard(city, node(city, "Program"))).toEqual(["Eine Wurzel der Analyse: ein Einstiegspunkt."]);
      expect(unusedCard(city, node(city, "Reflected"))).toEqual(["Eine Wurzel der Analyse: durch ein Attribut als benutzt erklärt.", "Bewusst behalten (Attribut UsedImplicitly)."]);
      expect(unusedCard(city, node(city, "OnlyTestsCheck"))).toEqual(["Nicht beurteilt: Testcode bleibt außerhalb der Analyse."]);
      expect(unusedCard(city, node(city, "OrderService"))).toEqual(["Benutzt: Eine Wurzel erreicht ihn.", "2 Member davon wirken ungenutzt (1 wahrscheinlich, 1 möglich): Unused, Rounded."]);
      const place = city.parent[node(city, "Forgotten")]!;
      expect(unusedCard(city, place)![0]).toMatch(/^[\d.]+ von [\d.]+ Typen hier (ist ein Kandidat|sind Kandidaten)\.$/);
    });
  });

  it("writes the legend, list, chips, switches and floors of stage 2 in German", () => {
    withLocale("de", () => {
      const legend = unusedLegend(city).map((i) => i.text);
      expect(legend).toContain("wahrscheinlich ungenutzt: nichts spricht dagegen");
      expect(legend.some((t) => t.startsWith("Kandidaten, kein Beweis · Analyse von "))).toBe(true);
      const list = unusedRows(city)!;
      expect(list.columns.map((c) => c.label)).toEqual(["Name", "Wo", "Ebene", "Sicherheit", "Grund", "Zweifel", "Zeilen", "Vermerk"]);
      expect(list.title).toMatch(/^[\d.]+ Kandidaten · etwa [\d.]+ Zeilen/);
      const helper = list.rows.find((r) => r.index === node(city, "PluginHelper") && r.cells.level === "type")!;
      expect(helper.shown).toEqual({ level: "Typ", confidence: "behalten" });
      expect(helper.cells.note).toBe("gebraucht von PluginLoader, der selbst behalten wird");
      expect(verdictSwitches(DEFAULT_UNUSED_FILTER).map((s) => s.label)).toEqual(["Nur wahrscheinliche", "Tests ausblenden", "Behaltenes zeigen", "Typen und Member", "Typen", "Member"]);
      expect(unusedChips(city, { ...DEFAULT_UNUSED_FILTER, likelyOnly: true }).slice(1).map((c) => c.text)).toEqual(["nur wahrscheinliche"]);
      expect(unusedNotes(city)[0]).toMatch(/Nicht beurteilt: [\d.]+ Typ(en)? \(Tests, generierter Code/);
      expect(FLOOR_VERDICT_WORDS.testsOnly).toBe("nur von Tests benutzt");
      expect(floorVerdictLegend()[0]!.text).toBe("Etage: wahrscheinlich ungenutzter Member");
    });
    expect(FLOOR_VERDICT_WORDS.testsOnly).toBe("used by tests only");
  });

  it("asks why a type is alive in German", () => {
    const details = { alive: { root: "entryPoint", path: [{ id: "a", name: "Program" }, { id: "b", name: "OrderService" }] } } as never;
    expect(aliveInfo(details)!.lead).toBe("Why is it alive? Reached from a root (an entry point):");
    withLocale("de", () => expect(aliveInfo(details)!.lead).toBe("Warum ist er lebendig? Erreicht von einer Wurzel (ein Einstiegspunkt):"));
  });
});
