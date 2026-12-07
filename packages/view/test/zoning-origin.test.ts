/**
 * The origin of the zoning in the bar of the build mode: what a status names, the line and its buttons, the question
 * before adopting, and the requests with their answers, refusals and a lost answer.
 */

import { afterEach, describe, expect, it } from "vitest";
import type { ModelStatus, ViewMessage, ZoningOrigin } from "@codecivitas/core";
import {
  adoptQuestion,
  momentText,
  ZONING_ORIGIN_TIMEOUT_MS,
  ZoningOriginRequests,
  zoningOriginLine,
  zoningOriginOf,
  type ZoningOriginNote,
} from "../src/app/zoning-origin.js";
import { setLocale } from "../src/i18n/i18n.js";

afterEach(() => setLocale("en"));

// Five minutes apart: the same day in every time zone.
const NOW = Date.parse("2026-12-07T14:10:00.000Z");
const TODAY = "2026-12-07T14:05:00.000Z";
const ready = (zoningOrigin?: unknown): ModelStatus => ({ state: "ready", solution: "Shop.sln", ...(zoningOrigin !== undefined ? { zoningOrigin } : {}) }) as ModelStatus;

function make() {
  const sent: ViewMessage[] = [];
  const notes: (ZoningOriginNote | undefined)[] = [];
  const timers: { run: () => void; ms: number; cancelled: boolean }[] = [];
  let switched = 0;
  let id = 0;
  const requests = new ZoningOriginRequests({
    send: (m) => void sent.push(m),
    nextId: () => `z${++id}`,
    changed: (note) => void notes.push(note),
    switched: () => void switched++,
    timer: (run, ms) => {
      const t = { run, ms, cancelled: false };
      timers.push(t);
      return () => void (t.cancelled = true);
    },
  });
  return { requests, sent, notes, timers, switched: () => switched };
}

describe("the origin a status names", () => {
  it("takes what it understands and nothing else", () => {
    expect(zoningOriginOf(ready())).toBeNull();
    expect(zoningOriginOf(ready({ plan: "elsewhere" }))).toBeNull();
    expect(zoningOriginOf(ready("repository"))).toBeNull();
    expect(zoningOriginOf(ready({ plan: "own", repositoryEntries: 4, differs: true, setAside: { at: TODAY, entries: 2 }, switchedAt: TODAY, extra: 1 }))).toEqual({
      plan: "own",
      repositoryEntries: 4,
      differs: true,
      setAside: { at: TODAY, entries: 2 },
      switchedAt: TODAY,
    });
    expect(zoningOriginOf(ready({ plan: "repository", repositoryEntries: -1, differs: "yes", setAside: { at: "never", entries: 2 } }))).toEqual({ plan: "repository" });
  });
});

describe("the line in the bar of the build mode", () => {
  it("says where the zoning comes from and offers what fits", () => {
    expect(zoningOriginLine(null, null)).toBeNull();
    const clone = zoningOriginLine({ plan: "repository", repositoryEntries: 4 }, null, NOW)!;
    expect(clone).toMatchObject({ text: "Zoning from the repository", adopt: null, back: null, busy: null });
    expect(clone.title).toContain(".codecivitas/zoning.json, 4 entries");
    const differs = zoningOriginLine({ plan: "own", repositoryEntries: 1, differs: true }, null, NOW)!;
    expect(differs).toMatchObject({ text: "Your own zoning; the repository brings another", adopt: { label: "Adopt the repository's zoning…", disabled: false }, back: null });
    expect(differs.title).toContain("1 entry");
    expect(zoningOriginLine({ plan: "own", repositoryEntries: 4 }, null, NOW)).toMatchObject({ text: "Your zoning is the repository's", adopt: null });
    // After an adoption: back to the zoning set aside, today by its time.
    const adopted = zoningOriginLine({ plan: "repository", repositoryEntries: 4, setAside: { at: TODAY, entries: 2 } }, null, NOW)!;
    expect(adopted.back!.label).toBe(`Back to my zoning (${momentText(TODAY, NOW)})`);
    expect(adopted.back!.title).toMatch(/\(2 entries\) becomes your own again\.$/);
    // Changed since: back sets the zoning of now aside; adopting again is offered too.
    const both = zoningOriginLine({ plan: "own", repositoryEntries: 4, differs: true, setAside: { at: TODAY, entries: 2 } }, null, NOW)!;
    expect(both.back!.title).toMatch(/the one you have now is set aside in its place/);
    expect(both.adopt).not.toBeNull();
    expect(zoningOriginLine({ plan: "own", setAside: { at: TODAY, entries: 2 } }, null, NOW)!.text).toBe("Your own zoning");
    // While a request is out both wait, and the line says so.
    expect(zoningOriginLine({ plan: "own", repositoryEntries: 4, differs: true, setAside: { at: TODAY, entries: 2 } }, "adopt", NOW)).toMatchObject({
      busy: "Switching the zoning …",
      adopt: { disabled: true },
      back: { disabled: true },
    });
  });

  it("says a moment of another day with its date, and speaks German", () => {
    expect(momentText(TODAY, NOW)).not.toMatch(/2026/);
    expect(momentText("2026-11-30T09:00:00.000Z", NOW)).toMatch(/2026/);
    setLocale("de");
    expect(zoningOriginLine({ plan: "own", repositoryEntries: 4, differs: true }, null, NOW)).toMatchObject({
      text: "Dein eigener Bebauungsplan; das Repository bringt einen anderen mit",
      adopt: { label: "Plan aus dem Repository übernehmen …" },
    });
    expect(zoningOriginLine({ plan: "repository", repositoryEntries: 1, setAside: { at: TODAY, entries: 1 } }, null, NOW)!.back!.label).toMatch(/^Zurück zu meinem Plan \(/);
    expect(adoptQuestion({ plan: "own", repositoryEntries: 4, differs: true }, NOW)).toMatchObject({ confirm: "Übernehmen", keep: "Meinen behalten" });
  });

  it("asks before adopting, and names the zoning set aside it replaces", () => {
    const q = adoptQuestion({ plan: "own", repositoryEntries: 4, differs: true }, NOW);
    expect(q.text).toBe("Adopt the zoning of the repository (4 entries)? The city is laid out with it; your zoning is set aside in your CodeCivitas home, and “Back to my zoning” brings it back.");
    expect(adoptQuestion({ plan: "own", repositoryEntries: 4, differs: true, setAside: { at: TODAY, entries: 1 } }, NOW).text).toMatch(/It takes the place of your zoning set aside at .+\.$/);
  });
});

describe("the requests", () => {
  const differs: ZoningOrigin = { plan: "own", repositoryEntries: 4, differs: true };

  it("adopts only what the status offers, one request at a time, and takes the answer", () => {
    const { requests, sent, notes, timers, switched } = make();
    // Nothing named yet: nothing to adopt or bring back.
    expect(requests.adopt()).toBe(false);
    expect(requests.back()).toBe(false);
    requests.statusChanged(ready(differs));
    expect(requests.current).toEqual(differs);
    expect(requests.back()).toBe(false);
    expect(requests.adopt()).toBe(true);
    expect(sent).toEqual([{ type: "zoning.origin", requestId: "z1", action: "adopt" }]);
    expect(requests.asking).toBe("adopt");
    expect(requests.adopt()).toBe(false);
    // Another answer is not this one's.
    expect(requests.receive({ type: "zoning.switched", requestId: "z9", action: "adopt", entries: 4, origin: { plan: "repository" } })).toBe(false);
    expect(requests.receive({ type: "zoning.switched", requestId: "z1", action: "adopt", entries: 4, origin: { plan: "repository", repositoryEntries: 4, setAside: { at: TODAY, entries: 3 } } })).toBe(true);
    expect(timers[0]!.cancelled).toBe(true);
    expect(requests.asking).toBeNull();
    expect(switched()).toBe(1);
    expect(notes.at(-1)).toEqual({ kind: "done", action: "adopt", text: "The city follows the zoning of the repository (4 entries); yours is set aside. Your first change makes it your own." });
    expect(requests.current?.plan).toBe("repository");
    // Back.
    expect(requests.back()).toBe(true);
    requests.receive({ type: "zoning.switched", requestId: "z2", action: "back", entries: 3, origin: { plan: "own", repositoryEntries: 4, differs: true } });
    expect(notes.at(-1)!.text).toBe("Your zoning is back (3 entries).");
    expect(requests.adopt()).toBe(true);
    requests.receive({ type: "zoning.switched", requestId: "z3", action: "adopt", entries: 4, origin: { plan: "repository", setAside: { at: TODAY, entries: 3 } } });
    requests.statusChanged(ready({ plan: "own", repositoryEntries: 4, differs: true, setAside: { at: TODAY, entries: 3 } }));
    expect(requests.back()).toBe(true);
    requests.receive({ type: "zoning.switched", requestId: "z4", action: "back", entries: 3, origin: { plan: "own", setAside: { at: TODAY, entries: 5 } } });
    expect(notes.at(-1)!.text).toBe("Your zoning is back (3 entries); the one made since is set aside.");
  });

  it("says a refusal in the window's words and a lost answer, and frees the buttons", () => {
    const { requests, notes, timers } = make();
    requests.statusChanged(ready(differs));
    requests.adopt();
    requests.receive({ type: "error", requestId: "z1", code: "bad-zoning", message: "The city follows the zoning of the repository already.", reason: "zoning-no-repository-plan" });
    expect(notes.at(-1)).toMatchObject({ kind: "error", action: "adopt", text: expect.stringMatching(/^There is no zoning of the repository to adopt/) });
    expect(requests.asking).toBeNull();
    requests.adopt();
    expect(timers[1]!.ms).toBe(ZONING_ORIGIN_TIMEOUT_MS);
    timers[1]!.run();
    expect(notes.at(-1)).toEqual({ kind: "error", action: "adopt", text: "The server did not answer; the zoning stays as it is." });
    expect(requests.asking).toBeNull();
    // A late answer is no longer this window's.
    expect(requests.receive({ type: "zoning.switched", requestId: "z2", action: "adopt", entries: 4, origin: { plan: "repository" } })).toBe(false);
  });

  it("hears a switch of another window in the status, not the first status and not one while loading", () => {
    const { requests, switched } = make();
    requests.statusChanged(ready({ ...differs, switchedAt: TODAY }));
    expect(switched()).toBe(0);
    requests.statusChanged(ready({ ...differs, switchedAt: TODAY }));
    expect(switched()).toBe(0);
    requests.statusChanged({ state: "loading", solution: "Shop.sln" });
    expect(requests.current).toEqual({ ...differs, switchedAt: TODAY });
    requests.statusChanged(ready({ plan: "repository", switchedAt: "2026-12-07T14:30:00.000Z" }));
    expect(switched()).toBe(1);
    // A status without an origin (an older server, nothing to say): nothing named any more.
    requests.statusChanged(ready());
    expect(requests.current).toBeNull();
    expect(switched()).toBe(1);
  });
});
