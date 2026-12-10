/**
 * The origin of the zoning in the bar of the build mode: what a status names, the line and its buttons, the question
 * before adopting, and the requests with their answers, refusals and a lost answer.
 */

import { afterEach, describe, expect, it } from "vitest";
import type { ModelStatus, ViewMessage, ZoningOrigin } from "@codecivitas/core";
import {
  adoptQuestion,
  momentText,
  repositoryChangedNote,
  setAsideText,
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
const NOW_ISO = "2026-12-07T14:10:00.000Z";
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
    // The earlier plans set aside (at most four besides the newest) and a change of the repository's file.
    const earlier = Array.from({ length: 6 }, (_, k) => ({ at: `2026-12-0${k + 1}T09:00:00.000Z`, entries: k }));
    expect(zoningOriginOf(ready({ plan: "own", repositoryEntries: 4, differs: true, repositoryChanged: TODAY, setAside: { at: TODAY, entries: 1 }, earlier: [...earlier, { at: "never", entries: 1 }] }))).toEqual({
      plan: "own",
      repositoryEntries: 4,
      differs: true,
      repositoryChanged: TODAY,
      setAside: { at: TODAY, entries: 1 },
      earlier: earlier.slice(0, 4),
    });
    // A change the city does not differ by is no question.
    expect(zoningOriginOf(ready({ plan: "own", repositoryEntries: 4, repositoryChanged: TODAY }))).toEqual({ plan: "own", repositoryEntries: 4 });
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
    // The plan set aside, always with its date.
    expect(adopted.back!.label).toBe(`Back to my zoning (${setAsideText(TODAY)})`);
    expect(adopted.back!.label).toMatch(/2026/);
    expect(adopted.back!.at).toBe(TODAY);
    expect(adopted.earlier).toEqual([]);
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

  it("asks before adopting, and names the oldest zoning set aside that goes", () => {
    const q = adoptQuestion({ plan: "own", repositoryEntries: 4, differs: true }, NOW);
    expect(q.text).toBe("Adopt the zoning of the repository (4 entries)? The city is laid out with it; your zoning is set aside in your CodeCivitas home, and “Back to my zoning” brings it back.");
    // Fewer than five set aside: none goes.
    expect(adoptQuestion({ plan: "own", repositoryEntries: 4, differs: true, setAside: { at: TODAY, entries: 1 } }, NOW).text).toBe(q.text);
    const five = { plan: "own" as const, repositoryEntries: 4, differs: true as const, setAside: { at: TODAY, entries: 1 }, earlier: ["2026-12-06", "2026-12-05", "2026-12-04", "2026-11-30"].map((d) => ({ at: `${d}T09:00:00.000Z`, entries: 2 })) };
    expect(adoptQuestion(five, NOW).text).toBe(`${q.text} The home keeps your last 5 zonings set aside; the oldest, of ${setAsideText("2026-11-30T09:00:00.000Z")}, goes.`);
    // While the city follows the repository: its changed plan, nothing set aside.
    expect(adoptQuestion({ plan: "repository", repositoryEntries: 3, differs: true }, NOW).text).toBe("Apply the changed zoning of the repository (3 entries)? The city is laid out with it.");
  });

  it("lists the zonings set aside before, each with its date, and offers the changed plan of the repository", () => {
    const earlier = [{ at: "2026-12-06T09:00:00.000Z", entries: 2 }, { at: "2026-11-30T09:00:00.000Z", entries: 1 }];
    const line = zoningOriginLine({ plan: "own", setAside: { at: TODAY, entries: 3 }, earlier }, null, NOW)!;
    expect(line.earlierLabel).toBe("Earlier (2)");
    expect(line.earlier.map((p) => p.at)).toEqual(earlier.map((p) => p.at));
    expect(line.earlier[0]).toMatchObject({ label: `${setAsideText(earlier[0]!.at)} (2 entries)`, disabled: false });
    expect(line.earlier[1]!.title).toMatch(/\(1 entry\) becomes your own again; the one you have now is set aside as the newest\.$/);
    expect(zoningOriginLine({ plan: "own", setAside: { at: TODAY, entries: 3 }, earlier }, "back", NOW)!.earlier.every((p) => p.disabled)).toBe(true);
    // The city follows the repository, whose file changed since.
    const follows = zoningOriginLine({ plan: "repository", repositoryEntries: 3, differs: true }, null, NOW)!;
    expect(follows).toMatchObject({ text: "Zoning from the repository; the repository's has changed since", adopt: { label: "Apply the changed zoning…" } });
    setLocale("de");
    expect(zoningOriginLine({ plan: "own", setAside: { at: TODAY, entries: 3 }, earlier }, null, NOW)!.earlierLabel).toBe("Frühere (2)");
    expect(zoningOriginLine({ plan: "repository", repositoryEntries: 3, differs: true }, null, NOW)!.adopt!.label).toBe("Geänderten Plan übernehmen …");
  });

  it("asks about a changed plan of the repository: apply or not now", () => {
    expect(repositoryChangedNote(null, null)).toBeNull();
    expect(repositoryChangedNote({ plan: "own", repositoryEntries: 4, differs: true }, null)).toBeNull();
    const own = repositoryChangedNote({ plan: "own", repositoryEntries: 4, differs: true, repositoryChanged: TODAY }, null)!;
    expect(own).toMatchObject({ text: "The zoning plan in the repository has changed – apply it?", apply: { label: "Apply", disabled: false }, later: { label: "Not now", disabled: false }, busy: null });
    expect(own.title).toMatch(/your own zoning is set aside in your CodeCivitas home \(the last 5 are kept\)/);
    expect(repositoryChangedNote({ plan: "repository", repositoryEntries: 4, differs: true, repositoryChanged: TODAY }, null)!.title).not.toMatch(/set aside/);
    expect(repositoryChangedNote({ plan: "own", repositoryEntries: 4, differs: true, repositoryChanged: TODAY }, "adopt")).toMatchObject({ apply: { disabled: true }, later: { disabled: true }, busy: "Switching the zoning …" });
    setLocale("de");
    expect(repositoryChangedNote({ plan: "own", repositoryEntries: 4, differs: true, repositoryChanged: TODAY }, null)).toMatchObject({
      text: "Der Bebauungsplan im Repository hat sich geändert – übernehmen?",
      apply: { label: "Übernehmen" },
      later: { label: "Nicht jetzt" },
    });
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

  it("brings back the zoning set aside at a time, applies a changed plan of the repository, and says not now", () => {
    const { requests, sent, notes, switched } = make();
    const earlier = [{ at: "2026-12-06T09:00:00.000Z", entries: 2 }];
    requests.statusChanged(ready({ plan: "own", setAside: { at: TODAY, entries: 3 }, earlier }));
    // A time not set aside is not asked for.
    expect(requests.back("2020-01-01T00:00:00.000Z")).toBe(false);
    expect(requests.back(earlier[0]!.at)).toBe(true);
    expect(sent.at(-1)).toEqual({ type: "zoning.origin", requestId: "z1", action: "back", at: earlier[0]!.at });
    requests.receive({ type: "zoning.switched", requestId: "z1", action: "back", entries: 2, origin: { plan: "own", setAside: { at: NOW_ISO, entries: 3 } } });
    expect(notes.at(-1)!.text).toBe("Your zoning is back (2 entries); the one made since is set aside.");
    // The city follows the repository, whose file changed: the note's two answers.
    const changed: ZoningOrigin = { plan: "repository", repositoryEntries: 3, differs: true, repositoryChanged: TODAY };
    requests.statusChanged(ready(changed));
    expect(requests.later()).toBe(true);
    expect(sent.at(-1)).toEqual({ type: "zoning.origin", requestId: "z2", action: "later" });
    const before = switched();
    requests.receive({ type: "zoning.switched", requestId: "z2", action: "later", entries: 4, origin: { plan: "repository", repositoryEntries: 3, differs: true } });
    // Not now switched nothing: the steps of the build mode stay, nothing is said.
    expect(switched()).toBe(before);
    expect(notes.at(-1)).toBeUndefined();
    expect(requests.current?.repositoryChanged).toBeUndefined();
    expect(requests.later()).toBe(false);
    requests.statusChanged(ready(changed));
    expect(requests.adopt()).toBe(true);
    requests.receive({ type: "zoning.switched", requestId: "z3", action: "adopt", entries: 3, origin: { plan: "repository", repositoryEntries: 3 } });
    expect(notes.at(-1)!.text).toBe("The city follows the changed zoning of the repository (3 entries).");
    expect(switched()).toBe(before + 1);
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
