/**
 * What the user asks of the whole city: a new analysis, surveying anew and its undo; the requests,
 * the answers, the refusals, the buttons and the question of the build mode, in both languages.
 */

import { describe, expect, it } from "vitest";
import type { ModelStatus, ResurveyInfo, ServerMessage, ViewMessage } from "@codecivitas/core";
import { withLocale } from "../src/i18n/i18n.js";
import {
  ASK_TIMEOUT_MS,
  CityActions,
  lessArea,
  newRulesText,
  refusedText,
  surveyButtons,
  surveyedText,
  surveyQuestion,
  undoneText,
  type CityActionNote,
} from "../src/app/city-actions.js";

function setup() {
  const sent: ViewMessage[] = [];
  const notes: (CityActionNote | undefined)[] = [];
  let now = 1_000;
  let id = 0;
  const actions = new CityActions(
    (m) => sent.push(m),
    () => `v${++id}`,
    (note) => notes.push(note),
    () => now,
  );
  return { actions, sent, notes, tick: (ms: number) => (now += ms) };
}

const info = (over: Partial<ResurveyInfo> = {}): ResurveyInfo => ({ kind: "resurvey", at: "2026-11-27T13:05:00.000Z", moved: 5089, buildings: 5089, before: { width: 1278, depth: 3218 }, after: { width: 2237, depth: 1488 }, ...over });
const ready = (extra: Partial<ModelStatus> = {}): ModelStatus => ({ state: "ready", solution: "S.sln", ...extra });

describe("CityActions", () => {
  it("asks for a new analysis once until the status says it runs", () => {
    const { actions, sent, notes } = setup();
    expect(actions.reanalyze()).toBe(true);
    expect(sent).toEqual([{ type: "reanalyze", requestId: "v1" }]);
    expect(actions.asking("reanalyze")).toBe(true);
    expect(actions.reanalyze()).toBe(false);
    actions.statusChanged(ready({ freshness: { analyzedAt: "x", changedFiles: 0, examples: [], auto: true } }));
    expect(actions.asking("reanalyze")).toBe(true);
    actions.statusChanged(ready({ freshness: { analyzedAt: "x", changedFiles: 0, examples: [], auto: true, running: true } }));
    expect(actions.asking("reanalyze")).toBe(false);
    expect(notes.at(-1)).toBeUndefined();
  });

  it("hears a refused new analysis with the server's reason, and frees the button after a while without answer", () => {
    const { actions, notes, tick } = setup();
    actions.reanalyze();
    const busy: ServerMessage = { type: "error", requestId: "v1", code: "busy", message: "A new analysis runs already." };
    expect(actions.receive(busy)).toBe(true);
    expect(notes.at(-1)).toMatchObject({ kind: "refused", action: "reanalyze", code: "busy", message: "A new analysis runs already." });
    // An error of another request is not ours.
    expect(actions.receive({ type: "error", requestId: "z9", code: "busy", message: "" })).toBe(false);
    actions.reanalyze();
    tick(ASK_TIMEOUT_MS + 1);
    expect(actions.asking("reanalyze")).toBe(false);
  });

  it("takes a refusal that comes after the status said an analysis runs as no news (seen with AICB)", () => {
    const { actions, notes } = setup();
    actions.reanalyze();
    // The server started one of its own a moment before: first the status, then "busy" for the request.
    actions.statusChanged(ready({ freshness: { analyzedAt: "x", changedFiles: 1, examples: [], auto: true, running: true } }));
    const count = notes.length;
    expect(actions.receive({ type: "error", requestId: "v1", code: "busy", message: "A new analysis runs already." })).toBe(true);
    expect(notes).toHaveLength(count);
  });

  it("hears a new analysis the server keeps until the running one ends, and frees the button", () => {
    const { actions, notes } = setup();
    actions.reanalyze();
    const queued: ServerMessage = { type: "reanalyze.queued", requestId: "v1", after: "analysis", message: "An analysis runs already; the solution is analysed again when it ends." };
    expect(actions.receive(queued)).toBe(true);
    expect(notes.at(-1)).toMatchObject({ kind: "queued", action: "reanalyze", after: "analysis", message: queued.type === "reanalyze.queued" ? queued.message : "" });
    expect(actions.asking("reanalyze")).toBe(false);
    // Not ours: another window's request, or ours a second time.
    expect(actions.receive({ ...queued, requestId: "z9" })).toBe(false);
    expect(actions.receive(queued)).toBe(false);
    // After the status said one runs (the server's own, started a moment before), it is still news: one more follows.
    actions.reanalyze();
    actions.statusChanged(ready({ freshness: { analyzedAt: "x", changedFiles: 1, examples: [], auto: true, running: true } }));
    const count = notes.length;
    expect(actions.receive({ type: "reanalyze.queued", requestId: "v2", after: "city", message: "…" })).toBe(true);
    expect(notes).toHaveLength(count + 1);
    expect(notes.at(-1)).toMatchObject({ kind: "queued", after: "city" });
  });

  it("surveys anew, hears the answer, and undoes; one of the two at a time", () => {
    const { actions, sent, notes } = setup();
    expect(actions.resurvey()).toBe(true);
    expect(actions.undoResurvey()).toBe(false);
    expect(sent.at(-1)).toEqual({ type: "resurvey", requestId: "v1" });
    expect(actions.receive({ type: "resurveyed", requestId: "v1", resurvey: info() })).toBe(true);
    expect(notes.at(-1)).toEqual({ kind: "surveyed", info: info(), text: "City surveyed anew: 5,089 of 5,089 buildings moved." });
    expect(actions.undoResurvey()).toBe(true);
    expect(sent.at(-1)).toEqual({ type: "resurveyUndo", requestId: "v2" });
    actions.receive({ type: "resurveyed", requestId: "v2", resurvey: info({ kind: "undo" }) });
    expect(notes.at(-1)).toMatchObject({ kind: "undone", text: "Survey undone: the city stands as before (5,089 buildings moved back)." });
    // A refusal by code, in the words of the window.
    actions.resurvey();
    actions.receive({ type: "error", requestId: "v3", code: "fresh", message: "nothing would move" });
    expect(notes.at(-1)).toMatchObject({ kind: "refused", action: "resurvey", text: "Nothing to survey: the city is laid out fresh already, so no building moved and there is nothing to undo." });
  });
});

describe("words of surveying anew", () => {
  it("says every refusal, a failure with the server's reason", () => {
    expect(refusedText("resurvey", "busy", "")).toBe("The city is being built or laid out right now; try again in a moment.");
    expect(refusedText("undo", "stale", "")).toBe("Undo is no longer possible: the city changed since.");
    expect(refusedText("undo", "nothing-to-undo", "")).toBe("Nothing to undo.");
    expect(refusedText("resurvey", "failed", "disk full")).toBe("Surveying anew failed; the city stays as it was. (disk full)");
    withLocale("de", () => {
      expect(refusedText("resurvey", "busy", "")).toBe("Die Stadt wird gerade gebaut oder angelegt; versuch es gleich noch einmal.");
      expect(refusedText("resurvey", "fresh", "")).toBe("Nichts neu zu vermessen: Die Stadt ist schon frisch angelegt; kein Gebäude ist gerückt, es gibt nichts rückgängig zu machen.");
      expect(refusedText("undo", "stale", "")).toBe("Rückgängig geht nicht mehr: Die Stadt hat sich seitdem geändert.");
      expect(refusedText("undo", "nothing-to-undo", "")).toBe("Nichts rückgängig zu machen.");
      expect(refusedText("resurvey", "failed", "disk full")).toBe("Neu vermessen ist gescheitert; die Stadt bleibt, wie sie war. (disk full)");
      expect(surveyedText(info({ moved: 1, buildings: 24 }))).toBe("Stadt neu vermessen: 1 von 24 Gebäuden ist gerückt.");
      expect(surveyedText(info())).toBe("Stadt neu vermessen: 5.089 von 5.089 Gebäuden sind gerückt.");
      expect(undoneText(info({ moved: 3 }))).toBe("Neu vermessen rückgängig gemacht: Die Stadt steht wieder wie vorher (3 Gebäude sind zurückgerückt).");
    });
    expect(surveyedText(info({ moved: 0 }))).toBe("Nothing moved: the city is laid out fresh already, so there is nothing to undo.");
  });

  it("offers the button, suggests it when a fresh layout is markedly more compact, and locks it while one runs", () => {
    const idle = { asking: () => false };
    expect(surveyButtons(ready(), idle)).toEqual({ survey: { label: "Survey anew…", title: "Lays the city out fresh, as at its first analysis. Asks first.", disabled: false, suggested: false }, undo: null, running: null });
    const compact = ready({ resurvey: { compact: { land: { width: 2237, depth: 1488 }, share: 0.81 } } });
    expect(surveyButtons(compact, idle).survey).toMatchObject({ suggested: true, title: "A fresh layout would take 19 % less land. Asks first." });
    expect(surveyButtons(ready({ resurvey: { compact: { land: { width: 100, depth: 60 }, share: 0.95 } } }), idle).survey?.title).toBe("A fresh layout would fit the screen better. Asks first.");
    expect(surveyButtons({ state: "loading", solution: null, resurvey: { running: "resurvey" } }, idle)).toMatchObject({ survey: { disabled: true }, running: "Surveying the city anew …" });
    expect(surveyButtons({ state: "waiting", solution: null }, idle).survey).toMatchObject({ disabled: true, title: "Only a city that stands can be surveyed anew." });
    expect(surveyButtons(ready(), { asking: (k) => k === "resurvey" }).survey?.disabled).toBe(true);
    // While the server keeps the plan before, the bar offers its undo instead (the city is fresh: nothing would move).
    const undo = surveyButtons(ready({ resurvey: { undo: info() } }), idle);
    expect(undo.survey).toBeNull();
    expect(undo.undo?.label).toMatch(/^Undo survey \(\d\d:\d\d( [AP]M)?\)$/);
    withLocale("de", () => expect(surveyButtons(ready({ resurvey: { undo: info() } }), idle).undo?.label).toMatch(/^Neu vermessen rückgängig \(\d\d:\d\d\)$/));
    expect(lessArea(0.81)).toBe(19);
  });

  it("asks before surveying, with the land of a fresh layout when the server measured it", () => {
    const compact = ready({ resurvey: { compact: { land: { width: 2237, depth: 1488 }, share: 0.81 } } });
    const lines = surveyQuestion(compact, { width: 1278, depth: 3218 });
    expect(lines[0]).toBe("Survey the city anew? It is laid out fresh, as at its first analysis: buildings move to new lots, all at once. Zoning, bookmarks, tours, the to-do list and notes stay; brownfields go. You can undo it.");
    expect(lines[1]).toBe("Laid out fresh, the land would be 2,237 × 1,488 m instead of 1,278 × 3,218 m (19 % less area).");
    expect(surveyQuestion(ready(), { width: 10, depth: 10 })).toHaveLength(1);
    withLocale("de", () => {
      const de = surveyQuestion(compact, { width: 1278, depth: 3218 });
      expect(de[0]).toMatch(/^Stadt neu vermessen\? Sie wird frisch angelegt wie bei ihrer ersten Analyse: Gebäude rücken auf neue Grundstücke, alle auf einmal\./);
      expect(de[1]).toBe("Frisch angelegt wäre das Land 2.237 × 1.488 m statt 1.278 × 3.218 m (19 % weniger Fläche).");
    });
  });

  it("says once that a new version laid the city out anew, what stayed and where the old plan lies, in both languages", () => {
    const { actions, notes } = setup();
    const newRules = { at: "2026-12-10T08:00:00.000Z", backup: "Shop-1a2b3c4d5e.before-new-rules.2026-12-10T08-00-00Z.plan.json", arranged: true as const };
    actions.statusChanged({ state: "loading", solution: "S.sln", resurvey: { newRules } });
    expect(notes).toEqual([]);
    actions.statusChanged(ready({ resurvey: { newRules } }));
    expect(notes).toHaveLength(1);
    expect(notes[0]).toMatchObject({ kind: "newRules", info: newRules });
    expect(notes[0]!.text).toBe(
      "This version of CodeCivitas lays out cities by new rules, so the city was laid out anew. Zoning, bookmarks, tours, the to-do list and notes stay, and the buildings keep their order in each district, trades by hand included; a building moved onto free land by hand stands among its neighbours again. The old city plan is kept as Shop-1a2b3c4d5e.before-new-rules.2026-12-10T08-00-00Z.plan.json in plans/ of your CodeCivitas home.",
    );
    // Once: the same status again, or with other news, says nothing more.
    actions.statusChanged(ready({ resurvey: { newRules } }));
    actions.statusChanged(ready({ resurvey: { newRules, undo: info() } }));
    expect(notes).toHaveLength(1);
    const unread = { at: "2026-12-10T08:00:00.000Z", backup: "x.plan.json" };
    expect(newRulesText(unread)).toBe(
      "This version of CodeCivitas lays out cities by new rules and could not read the old city plan, so the city was laid out anew, as at its first analysis. Zoning, bookmarks, tours, the to-do list and notes stay. The old city plan is kept as x.plan.json in plans/ of your CodeCivitas home.",
    );
    withLocale("de", () => {
      expect(newRulesText(newRules)).toBe(
        "Diese Version von CodeCivitas legt Städte nach neuen Regeln an, deshalb wurde die Stadt neu angelegt. Zonierung, Lesezeichen, Touren, Merkliste und Vermerke bleiben, und die Gebäude behalten ihre Reihenfolge im Viertel, auch von Hand getauschte; ein von Hand auf freies Land gerücktes Gebäude steht wieder zwischen seinen Nachbarn. Der alte Stadtplan liegt als Shop-1a2b3c4d5e.before-new-rules.2026-12-10T08-00-00Z.plan.json in plans/ deines CodeCivitas-Home.",
      );
      expect(newRulesText(unread)).toMatch(/^Diese Version von CodeCivitas legt Städte nach neuen Regeln an und konnte den alten Stadtplan nicht lesen/);
    });
  });
});
