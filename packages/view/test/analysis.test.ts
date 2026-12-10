/**
 * The analysis behind the city in the window: the data state, the status sentence from the fields,
 * the freshness and its details, way 1 waiting for the agent, a quiet relayout.
 */

import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { buildCity, type AnalysisFreshness, type CityPackage, type Model, type ModelStatus } from "@codecivitas/core";
import { withLocale } from "../src/i18n/i18n.js";
import {
  AGENT_HINT_AFTER_MS,
  agentWaitCaption,
  analysisDetails,
  dataState,
  freshnessSentences,
  reanalyzeQueuedText,
  reanalyzeRefusedText,
  RELAYOUT_QUIET_MS,
  span,
  statusPhase,
  statusSentence,
  waitsForAgent,
  WAY1_WAITING_MESSAGE,
} from "../src/ui/analysis.js";

const model = JSON.parse(readFileSync(new URL("../../../schema/examples/shop.model.json", import.meta.url), "utf8")) as Model;
const shop: CityPackage = buildCity(model).city;

/** 14:05 local time today and a moment later. */
const T0 = new Date(2026, 10, 27, 14, 5, 0).getTime();
const NOW = T0 + 10 * 60_000;
const AT = new Date(T0).toISOString();

const way1: ModelStatus = { state: "waiting", solution: "S.sln", expectedModelPath: "C:/home/models/S.model.json", message: WAY1_WAITING_MESSAGE };
const ready = (freshness?: Partial<AnalysisFreshness>, extra: Partial<ModelStatus> = {}): ModelStatus => ({
  state: "ready",
  solution: "S.sln",
  counts: { projects: 5, types: 24, members: 100, edges: 40 },
  ...(freshness ? { freshness: { analyzedAt: AT, changedFiles: 0, examples: [], auto: true, ...freshness } } : {}),
  ...extra,
});

describe("way 1 and the phases of the status", () => {
  it("tells waiting for the agent from a running analysis by the server's way-1 status", () => {
    expect(waitsForAgent(way1)).toBe(true);
    expect(waitsForAgent({ ...way1, message: "starting the analysis" })).toBe(false);
    expect(waitsForAgent({ ...way1, progress: 0.2 })).toBe(false);
    expect(statusPhase(way1)).toBe("waiting-agent");
    expect(statusPhase({ state: "loading", solution: null, counts: { projects: 1, types: 1, members: 1, edges: 0 } })).toBe("loading-relayout");
    expect(statusPhase({ state: "loading", solution: null, resurvey: { running: "undo" } })).toBe("loading-undo");
    expect(statusPhase(ready({ running: true }))).toBe("ready");
  });

  it("says it waits for the agent, and after a minute what to do", () => {
    const early = dataState(way1, null, null, T0 + 5000, { since: T0, agent: null });
    expect(early).toMatchObject({ text: "waiting for your agent", tone: "busy", ticking: true });
    expect(early.title).toContain("writes the model file C:/home/models/S.model.json");
    expect(agentWaitCaption(way1, T0, T0 + 5000, null)).toBeNull();
    const late = dataState(way1, null, null, T0 + AGENT_HINT_AFTER_MS, { since: T0, agent: "Claude" });
    expect(late).toMatchObject({ text: "waiting for Claude", tone: "warn" });
    expect(late.ticking).toBeUndefined();
    expect(late.title).toContain("Ask Claude to analyse the solution: it calls export_model");
    expect(agentWaitCaption(way1, T0, T0 + AGENT_HINT_AFTER_MS, null)).toEqual({
      text: "Waiting for your agent to analyse",
      hint: "Nothing has come yet. Ask your agent to analyse the solution: it calls export_model, and the city follows by itself.",
    });
    // Way 2 waits for its provider: no caption, the progress as before.
    expect(agentWaitCaption({ ...way1, message: "starting the analysis" }, T0, NOW, null)).toBeNull();
    expect(dataState({ ...way1, message: "analysing", progress: 0.4 }, null, null, NOW).text).toBe("analysis running · 40 %");
    withLocale("de", () => {
      expect(dataState(way1, null, null, T0, { since: T0 }).text).toBe("wartet auf deinen Agenten");
      expect(agentWaitCaption(way1, T0, NOW, "Codex")?.text).toBe("Wartet auf die Analyse durch Codex");
    });
  });

  it("keeps quiet for a short relayout and then says it", () => {
    const relayout: ModelStatus = { state: "loading", solution: "S.sln", counts: { projects: 5, types: 24, members: 100, edges: 40 } };
    const quiet = dataState(relayout, shop, T0, T0 + 100, { since: T0 + 50 });
    expect(quiet.text).toMatch(/^loaded /);
    expect(quiet.recheckAt).toBe(T0 + 50 + RELAYOUT_QUIET_MS);
    expect(dataState(relayout, shop, T0, T0 + 50 + RELAYOUT_QUIET_MS, { since: T0 + 50 })).toMatchObject({ text: "laying out anew", tone: "busy" });
    // A new analysis on the way to the screen, surveying anew and its undo say what they are.
    expect(dataState({ state: "loading", solution: "S.sln" }, shop, T0, NOW).text).toBe("loading the new analysis");
    expect(dataState({ state: "loading", solution: "S.sln" }, null, null, NOW).text).toBe("loading the model");
    expect(dataState({ state: "loading", solution: "S.sln", counts: relayout.counts!, resurvey: { running: "resurvey" } }, shop, T0, NOW).text).toBe("surveying anew");
    withLocale("de", () => {
      expect(dataState(relayout, shop, T0, NOW, { since: T0 }).text).toBe("wird neu angelegt");
      expect(dataState({ state: "loading", solution: "S.sln", resurvey: { running: "undo" } }, shop, T0, NOW).text).toBe("Neuvermessung wird zurückgenommen");
    });
  });
});

describe("the status sentence from the fields", () => {
  it("says what the city holds in the language of the window, not the server's English", () => {
    const s = ready(undefined, { message: "Ready: 24 types in 5 projects." });
    expect(statusSentence(s)).toBe("Ready: 24 types in 5 projects.");
    withLocale("de", () => {
      expect(statusSentence(s)).toBe("Bereit: 24 Typen in 5 Projekten.");
      expect(statusSentence({ ...s, counts: { projects: 1, types: 1, members: 1, edges: 0 } })).toBe("Bereit: 1 Typ in 1 Projekt.");
      expect(statusSentence({ state: "ready", solution: null })).toBe("Bereit.");
    });
    // An error keeps the server's reason: nothing else says why.
    expect(statusSentence({ state: "error", solution: null, message: "broken JSON" })).toBe("broken JSON");
  });
});

describe("the freshness of the analysis", () => {
  it("says a running analysis with its seconds and what the city shows", () => {
    const s = ready({ running: true, runningSince: NOW - 12_000 });
    expect(dataState(s, null, T0, NOW)).toMatchObject({ text: "new analysis running · 12 s", tone: "busy", ticking: true });
    expect(freshnessSentences(s, NOW)).toEqual(["New analysis running (since 12 s); the city shows the analysis of 02:05 PM."]);
    withLocale("de", () => expect(freshnessSentences(s, NOW)).toEqual(["Neue Analyse läuft (seit 12 s); die Stadt zeigt die Analyse von 14:05."]));
    expect(span(150_000)).toBe("3 min");
  });

  it("says an analysis older than the code, when the next one comes (way 2) or that the agent can (way 1)", () => {
    const stale = ready({ changedFiles: 3, examples: ["src/A.cs", "src/B.cs"], dueAt: NOW + 8000 });
    expect(dataState(stale, null, T0, NOW)).toMatchObject({ text: "3 files newer than the analysis", tone: "warn", ticking: true });
    expect(freshnessSentences(stale, NOW)).toEqual(["Analysis older than the code: 3 files changed since 02:05 PM.", "Next analysis in 8 s."]);
    expect(freshnessSentences({ ...stale, freshness: { ...stale.freshness!, dueAt: NOW } }, NOW)[1]).toBe("Next analysis starts now.");
    const way1Stale = ready({ changedFiles: 1, examples: ["src/A.cs"], auto: false });
    expect(freshnessSentences(way1Stale, NOW, "Claude")).toEqual(["Analysis older than the code: 1 file changed since 02:05 PM.", "Claude can analyse again."]);
    withLocale("de", () => {
      expect(dataState(stale, null, T0, NOW).text).toBe("3 Dateien neuer als die Analyse");
      expect(freshnessSentences(stale, NOW)).toEqual(["Analyse älter als der Code: 3 Dateien seit 14:05 geändert.", "Nächste Analyse in 8 s."]);
      expect(freshnessSentences(way1Stale, NOW)[1]).toBe("Dein Agent kann neu analysieren.");
    });
  });

  it("says a failed analysis and keeps saying which one the city shows", () => {
    const failed = ready({ failed: "AICB stopped" });
    expect(dataState(failed, null, T0, NOW)).toMatchObject({ text: "last analysis failed", tone: "warn" });
    expect(freshnessSentences(failed, NOW)).toEqual(["The last analysis failed: AICB stopped", "The city shows the analysis of 02:05 PM."]);
    withLocale("de", () => expect(freshnessSentences(failed, NOW)[0]).toBe("Die letzte Analyse ist fehlgeschlagen: AICB stopped"));
  });

  it("says a current analysis quietly, and the time of an older day with its date", () => {
    expect(dataState(ready({}), shop, NOW - 120_000, NOW).text).toMatch(/^loaded 2 min ago/);
    expect(freshnessSentences(ready({}), NOW)).toEqual(["The analysis of 02:05 PM has every saved change; the server analyses again by itself when the code changes."]);
    expect(freshnessSentences(ready({ auto: false }), NOW + 2 * 86_400_000)[0]).toMatch(/^The analysis of Nov 27, 2026, 02:05 PM has every saved change\.$/);
    // No freshness (an older server, or nothing followed): nothing to say.
    expect(freshnessSentences(ready(), NOW)).toEqual([]);
  });
});

describe("the details of the analysis", () => {
  it("offers Analyse again on way 2 only, locked while one runs or was asked for", () => {
    expect(analysisDetails(ready({ auto: false }), NOW).reanalyze).toBeNull();
    expect(analysisDetails(ready({}), NOW).reanalyze).toEqual({ label: "Analyse again", title: expect.stringContaining("Analyses the solution again now"), disabled: false });
    expect(analysisDetails(ready({ running: true, runningSince: NOW }), NOW).reanalyze).toMatchObject({ disabled: true, title: "A new analysis is running." });
    expect(analysisDetails(ready({}), NOW, { asked: true }).reanalyze).toMatchObject({ label: "Starting …", disabled: true });
    withLocale("de", () => expect(analysisDetails(ready({}), NOW).reanalyze?.label).toBe("Neu analysieren"));
  });

  it("names the changed files and the notes of the analyser as a detail", () => {
    const d = analysisDetails(ready({ changedFiles: 5, examples: ["src/A.cs", "src/B.cs", "src/C.cs"] }, { warnings: ["15 type names did not bind", "1344 methods use reflection"] }), NOW);
    expect(d.head).toBe("Ready: 24 types in 5 projects.");
    expect(d.files).toBe("Changed: src/A.cs, src/B.cs, src/C.cs and 2 more");
    expect(d.warningsTitle).toBe("Notes of the analyser (2)");
    expect(d.warnings).toHaveLength(2);
    withLocale("de", () => expect(analysisDetails(ready(undefined, { warnings: ["x"] }), NOW).warningsTitle).toBe("Hinweise der Analyse (1)"));
    // The notes never go into the status line.
    expect(dataState(ready(undefined, { warnings: ["x"] }), shop, NOW, NOW).title).not.toContain("x.");
  });

  it("says a refused new analysis by the server in English and by its code in German", () => {
    expect(reanalyzeRefusedText("busy", "A new analysis runs already.")).toBe("A new analysis runs already.");
    withLocale("de", () => {
      expect(reanalyzeRefusedText("busy", "A new analysis runs already.")).toBe("Es läuft schon eine Analyse, oder die Stadt wird noch gebaut; versuch es gleich noch einmal.");
      expect(reanalyzeRefusedText("no-provider", "Only the agent …")).toBe("Nur dein Agent kann diese Solution neu analysieren: Er ruft export_model auf.");
    });
  });

  it("says a new analysis the server keeps as following, never as 'try again', in both languages", () => {
    expect(reanalyzeQueuedText("analysis", "x")).toBe("An analysis is running; the solution is analysed again when it ends.");
    expect(reanalyzeQueuedText("city", "x")).toBe("The city is still being built; the solution is analysed again once it is shown.");
    // A reason of a newer server: its own sentence.
    expect(reanalyzeQueuedText("later", "Analysed again tonight.")).toBe("Analysed again tonight.");
    withLocale("de", () => {
      expect(reanalyzeQueuedText("analysis", "x")).toBe("Es läuft schon eine Analyse; die Solution wird neu analysiert, sobald sie fertig ist.");
      expect(reanalyzeQueuedText("city", "x")).toBe("Die Stadt wird noch gebaut; die Solution wird neu analysiert, sobald sie steht.");
    });
    for (const after of ["analysis", "city"]) expect(reanalyzeQueuedText(after, "")).not.toMatch(/try again/);
  });
});
