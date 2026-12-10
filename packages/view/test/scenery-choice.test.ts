/**
 * The choice of a landscape in the window: the server's value is shown, a pick asks and waits, an older server is
 * noticed, a browser without a server keeps the choice itself, and the note that offers the choice comes once.
 */

import { afterEach, describe, expect, it } from "vitest";
import type { ModelStatus, Scenery, ViewMessage } from "@codecivitas/core";
import {
  SCENERY_COOKIE,
  SCENERY_NOTICE_KEY,
  SCENERY_TIMEOUT_MS,
  SceneryChoice,
  SceneryNotice,
  sceneryNoticeView,
  sceneryOfStatus,
  scenerySection,
  sceneryWord,
  type SceneryNote,
  type SceneryStorage,
} from "../src/app/scenery-choice.js";
import { setLocale } from "../src/i18n/i18n.js";

afterEach(() => setLocale("en"));

const ready = (scenery?: string): ModelStatus => ({ state: "ready", solution: "Shop.sln", ...(scenery ? { scenery } : {}) }) as ModelStatus;

function make(options: { local?: boolean; storage?: SceneryStorage | null } = {}) {
  const sent: ViewMessage[] = [];
  const applied: Scenery[] = [];
  const changes: { scenery: boolean; note?: SceneryNote }[] = [];
  const timers: { run: () => void; ms: number; cancelled: boolean }[] = [];
  let id = 0;
  const choice = new SceneryChoice({
    send: (m) => void sent.push(m),
    nextId: () => `r${++id}`,
    apply: (s) => void applied.push(s),
    changed: (w) => void changes.push(w),
    timer: (run, ms) => {
      const t = { run, ms, cancelled: false };
      timers.push(t);
      return () => void (t.cancelled = true);
    },
    ...options,
  });
  return { choice, sent, applied, changes, timers };
}

function memory(initial: Record<string, string> = {}): SceneryStorage & { values: Record<string, string> } {
  const values = { ...initial };
  return { values, getItem: (k) => values[k] ?? null, setItem: (k, v) => void (values[k] = v) };
}

describe("the scenery a status names", () => {
  it("is the one it names, and none for a status without one or with a name unknown here", () => {
    expect(sceneryOfStatus(ready("winter"))).toBe("winter");
    expect(sceneryOfStatus(ready())).toBeNull();
    expect(sceneryOfStatus(ready("moon"))).toBeNull();
  });
});

describe("the choice of a landscape with a server", () => {
  it("shows the default and offers nothing before a solution stands", () => {
    const { choice, sent } = make();
    expect(choice.scenery).toBe("woodland");
    expect(choice.chosen).toBe(false);
    expect(choice.offerable).toBe(false);
    expect(choice.choose("winter")).toBe(false);
    expect(sent).toEqual([]);
    expect(scenerySection(choice).note).toBe("Open a solution first: the landscape belongs to a solution.");
    expect(scenerySection(choice).options.every((o) => o.disabled)).toBe(true);
  });

  it("takes the scenery from the status, also the one of a solution opened long ago: none means the default", () => {
    const { choice, applied, changes } = make();
    choice.statusChanged(ready());
    expect(choice.scenery).toBe("woodland");
    expect(choice.chosen).toBe(false);
    expect(choice.offerable).toBe(true);
    expect(applied).toEqual([]);
    choice.statusChanged(ready("south"));
    expect(choice.scenery).toBe("south");
    expect(choice.chosen).toBe(true);
    expect(applied).toEqual(["south"]);
    expect(changes.at(-1)).toEqual({ scenery: true });
    // The same status again changes nothing and says nothing.
    const n = changes.length;
    choice.statusChanged(ready("south"));
    expect(changes.length).toBe(n);
    expect(applied).toEqual(["south"]);
    // Another solution nobody chose for: back to the default, and the choice is open again.
    choice.statusChanged(ready());
    expect(choice.scenery).toBe("woodland");
    expect(choice.chosen).toBe(false);
    expect(applied).toEqual(["south", "woodland"]);
  });

  it("keeps the land as it is while a model loads, so a new analysis does not flash the default", () => {
    const { choice, applied } = make();
    choice.statusChanged(ready("winter"));
    choice.statusChanged({ state: "loading", solution: "Shop.sln" } as ModelStatus);
    expect(choice.scenery).toBe("winter");
    expect(choice.chosen).toBe(true);
    expect(choice.offerable).toBe(false);
    choice.statusChanged(ready("winter"));
    expect(applied).toEqual(["winter"]);
    expect(choice.offerable).toBe(true);
  });

  it("asks the server and shows its answer, not its own pick; one request at a time", () => {
    const { choice, sent, applied, changes, timers } = make();
    choice.statusChanged(ready());
    expect(choice.choose("winter")).toBe(true);
    expect(sent).toEqual([{ type: "scenery", requestId: "r1", scenery: "winter" }]);
    expect(choice.asking).toBe("winter");
    expect(choice.scenery).toBe("woodland");
    expect(applied).toEqual([]);
    expect(timers[0]!.ms).toBe(SCENERY_TIMEOUT_MS);
    expect(scenerySection(choice).note).toBe("Changing the landscape …");
    expect(choice.choose("south")).toBe(false);
    expect(sent.length).toBe(1);
    choice.statusChanged(ready("winter"));
    expect(choice.asking).toBeNull();
    expect(choice.scenery).toBe("winter");
    expect(applied).toEqual(["winter"]);
    expect(timers[0]!.cancelled).toBe(true);
    expect(changes.at(-1)).toEqual({ scenery: true, note: { kind: "set", scenery: "winter", text: "Landscape: Winter. Settings offers the others." } });
    // What applies and was chosen is not asked for again.
    expect(choice.choose("winter")).toBe(false);
    expect(sent.length).toBe(1);
  });

  it("takes keeping the default as a choice: it is sent, and the status that names it ends the offer", () => {
    const { choice, sent, applied, changes } = make();
    choice.statusChanged(ready());
    expect(choice.choose("woodland")).toBe(true);
    expect(sent).toEqual([{ type: "scenery", requestId: "r1", scenery: "woodland" }]);
    choice.statusChanged(ready("woodland"));
    expect(choice.chosen).toBe(true);
    expect(applied).toEqual([]);
    expect(changes.at(-1)).toMatchObject({ scenery: false, note: { kind: "set", scenery: "woodland" } });
  });

  it("says why the server refused, and stays with what shows", () => {
    const { choice, changes, timers } = make();
    choice.statusChanged(ready());
    choice.choose("south");
    expect(choice.receive({ type: "error", requestId: "other", code: "failed", message: "x" })).toBe(false);
    expect(choice.receive({ type: "error", requestId: "r1", code: "failed", message: "The disk is full." })).toBe(true);
    expect(choice.asking).toBeNull();
    expect(choice.scenery).toBe("woodland");
    expect(timers[0]!.cancelled).toBe(true);
    expect(changes.at(-1)).toEqual({
      scenery: false,
      note: { kind: "refused", scenery: "south", code: "failed", text: "The landscape could not be changed; it stays Woodland. (The disk is full.)" },
    });
    choice.choose("south");
    choice.receive({ type: "error", requestId: "r2", code: "invalid", message: "" });
    expect(changes.at(-1)!.note!.text).toBe("The server does not know this landscape; it stays Woodland.");
    choice.choose("south");
    choice.receive({ type: "error", requestId: "r3", code: "no-model", message: "" });
    expect(changes.at(-1)!.note!.text).toBe("There is no solution to choose a landscape for.");
    // An error that belongs to nothing asked is not taken.
    expect(choice.receive({ type: "error", requestId: "r3", code: "failed", message: "" })).toBe(false);
  });

  it("notices a server that does not answer: it says so once and offers the choice no longer", () => {
    const { choice, changes, timers } = make();
    choice.statusChanged(ready());
    choice.choose("winter");
    timers[0]!.run();
    expect(choice.asking).toBeNull();
    expect(choice.unsupported).toBe(true);
    expect(choice.offerable).toBe(false);
    expect(changes.at(-1)!.note).toMatchObject({ kind: "noAnswer", scenery: "winter" });
    expect(changes.at(-1)!.note!.text).toContain("It stays Woodland.");
    expect(scenerySection(choice).note).toBe("This server does not know the choice of a landscape yet; it shows Woodland.");
    expect(new SceneryNotice(choice).update(false)).toBe(false);
    // A timer that fires after its request was answered says nothing.
    const b = make();
    b.choice.statusChanged(ready());
    b.choice.choose("south");
    b.choice.statusChanged(ready("south"));
    const n = b.changes.length;
    b.timers[0]!.run();
    expect(b.changes.length).toBe(n);
    expect(b.choice.unsupported).toBe(false);
    // A server that names a scenery knows the choice after all.
    choice.statusChanged(ready("south"));
    expect(choice.unsupported).toBe(false);
    expect(choice.offerable).toBe(true);
  });

  it("stops waiting when the connection is new", () => {
    const { choice, timers } = make();
    choice.statusChanged(ready());
    choice.choose("winter");
    choice.reset();
    expect(choice.asking).toBeNull();
    expect(timers[0]!.cancelled).toBe(true);
    expect(choice.choose("winter")).toBe(true);
  });
});

describe("the choice of a landscape where nothing is saved", () => {
  it("starts with the scenery this browser remembers and sends nothing", () => {
    const storage = memory({ [SCENERY_COOKIE]: "south" });
    const { choice, sent, applied } = make({ local: true, storage });
    expect(choice.scenery).toBe("south");
    expect(choice.chosen).toBe(true);
    expect(choice.keptHere).toBe(true);
    expect(choice.offerable).toBe(true);
    expect(applied).toEqual(["south"]);
    // The status of the practice city names none: the browser's choice holds.
    choice.statusChanged(ready());
    expect(choice.scenery).toBe("south");
    expect(sent).toEqual([]);
    expect(scenerySection(choice).intro).toContain("It holds for this browser.");
  });

  it("applies a pick at once and remembers it; keeping the default is remembered too", () => {
    const storage = memory();
    const { choice, sent, applied, changes } = make({ local: true, storage });
    expect(choice.chosen).toBe(false);
    expect(choice.choose("woodland")).toBe(true);
    expect(storage.values[SCENERY_COOKIE]).toBe("woodland");
    expect(choice.chosen).toBe(true);
    expect(applied).toEqual([]);
    expect(choice.choose("woodland")).toBe(false);
    expect(choice.choose("winter")).toBe(true);
    expect(storage.values[SCENERY_COOKIE]).toBe("winter");
    expect(applied).toEqual(["winter"]);
    expect(changes.at(-1)).toMatchObject({ scenery: true, note: { kind: "set", scenery: "winter" } });
    expect(sent).toEqual([]);
  });

  it("ignores what is no scenery in the cookie, and works where nothing can be remembered", () => {
    expect(make({ local: true, storage: memory({ [SCENERY_COOKIE]: "moon" }) }).choice.chosen).toBe(false);
    const broken: SceneryStorage = {
      getItem: () => {
        throw new Error("blocked");
      },
      setItem: () => {
        throw new Error("blocked");
      },
    };
    const { choice, applied } = make({ local: true, storage: broken });
    expect(choice.scenery).toBe("woodland");
    expect(choice.choose("south")).toBe(true);
    expect(applied).toEqual(["south"]);
    expect(make({ local: true, storage: null }).choice.choose("winter")).toBe(true);
  });
});

describe("the words of the choice", () => {
  it("lists every scenery with its line, the one that applies marked, in the language of the window", () => {
    const { choice } = make();
    choice.statusChanged(ready("winter"));
    const section = scenerySection(choice);
    expect(section.title).toBe("Landscape");
    expect(section.intro).toContain("Every landscape means the same");
    expect(section.intro).toContain("for your agent");
    expect(section.note).toBeNull();
    expect(section.options.map((o) => [o.scenery, o.label, o.on, o.disabled])).toEqual([
      ["woodland", "Woodland", false, false],
      ["winter", "Winter", true, false],
      ["south", "South", false, false],
    ]);
    expect(section.options[1]!.line).toContain("snow");
    setLocale("de");
    expect(sceneryWord()).toBe("Landschaft");
    expect(scenerySection(choice).options.map((o) => o.label)).toEqual(["Wald und Wiese", "Winter", "Süden"]);
    expect(scenerySection(choice).options[2]!.line).toContain("Olivenhaine");
  });

  it("offers in the note what applies first, as keeping it, then the others", () => {
    const view = sceneryNoticeView("woodland");
    expect(view.title).toBe("Choose a landscape");
    expect(view.why).toContain("the city stays as it is");
    expect(view.where).toContain("Settings");
    expect(view.options.map((o) => [o.scenery, o.label, o.keeps])).toEqual([
      ["woodland", "Keep Woodland", true],
      ["winter", "Winter", false],
      ["south", "South", false],
    ]);
    expect(view.options[1]!.title).toBe("Winter: snow, pine forest, dark rivers with ice along the banks, white mountains");
    expect(view.options[0]!.title).toBe("The landscape of this solution stays as it is; this note does not come back in this browser.");
    expect(sceneryNoticeView("woodland", true).options[0]!.title).toContain("in this browser");
    setLocale("de");
    expect(sceneryNoticeView("south").options.map((o) => o.label)).toEqual(["Süden behalten", "Wald und Wiese", "Winter"]);
  });
});

describe("the note that offers the choice", () => {
  it("shows once a solution stands and nobody chose, waits for what has the stage, and never comes back after a choice", () => {
    const { choice } = make();
    const notice = new SceneryNotice(choice);
    expect(notice.update(false)).toBe(false);
    choice.statusChanged(ready());
    // The first flight or its card has the stage: the note waits.
    expect(notice.update(true)).toBe(false);
    expect(notice.shown).toBe(false);
    expect(notice.update(false)).toBe(true);
    expect(notice.shown).toBe(true);
    // A tour starts: it steps aside, and is back after it.
    expect(notice.update(true)).toBe(false);
    expect(notice.update(false)).toBe(true);
    choice.choose("woodland");
    choice.statusChanged(ready("woodland"));
    expect(notice.update(false)).toBe(false);
  });

  it("is not shown for a solution that has a scenery, and stays away for this window once put aside", () => {
    const a = make();
    a.choice.statusChanged(ready("south"));
    expect(new SceneryNotice(a.choice).update(false)).toBe(false);
    const b = make();
    b.choice.statusChanged(ready());
    const notice = new SceneryNotice(b.choice);
    expect(notice.update(false)).toBe(true);
    notice.dismiss();
    expect(notice.shown).toBe(false);
    expect(notice.update(false)).toBe(false);
    // Put aside is no choice: the next window offers it again.
    expect(b.choice.chosen).toBe(false);
    expect(new SceneryNotice(b.choice).update(false)).toBe(true);
  });

  it("shows once per browser: remembered when it opens, not offered again for another solution", () => {
    const prefs = memory();
    const a = make();
    a.choice.statusChanged(ready());
    const first = new SceneryNotice(a.choice, prefs);
    // Waiting for the stage remembers nothing yet.
    expect(first.update(true)).toBe(false);
    expect(prefs.values[SCENERY_NOTICE_KEY]).toBeUndefined();
    expect(first.update(false)).toBe(true);
    expect(prefs.values[SCENERY_NOTICE_KEY]).toBe("1");
    // In this window it stays until it is answered, also across a tour.
    expect(first.update(true)).toBe(false);
    expect(first.update(false)).toBe(true);
    // A later window, the same or another solution without a choice: not again.
    const b = make();
    b.choice.statusChanged(ready());
    expect(new SceneryNotice(b.choice, prefs).update(false)).toBe(false);
    expect(new SceneryNotice(a.choice, prefs).update(false)).toBe(false);
    // Storage that refuses: once for this window, as before.
    const broken: SceneryStorage = { getItem: () => { throw new Error("blocked"); }, setItem: () => { throw new Error("blocked"); } };
    expect(new SceneryNotice(b.choice, broken).update(false)).toBe(true);
  });

  it("counts a solution that has a choice as seen: whoever answered it for one does not get it for the next", () => {
    const prefs = memory();
    const answered = make();
    answered.choice.statusChanged(ready("winter"));
    expect(new SceneryNotice(answered.choice, prefs).update(false)).toBe(false);
    expect(prefs.values[SCENERY_NOTICE_KEY]).toBe("1");
    const next = make();
    next.choice.statusChanged(ready());
    expect(new SceneryNotice(next.choice, prefs).update(false)).toBe(false);
    // A status before the model is ready says nothing about a choice.
    const fresh = memory();
    const loading = make();
    loading.choice.statusChanged({ state: "loading", solution: "Shop.sln" } as ModelStatus);
    new SceneryNotice(loading.choice, fresh).update(false);
    expect(fresh.values[SCENERY_NOTICE_KEY]).toBeUndefined();
  });

  it("is offered in a browser that keeps the choice itself, until it has one", () => {
    const storage = memory();
    const { choice } = make({ local: true, storage });
    const notice = new SceneryNotice(choice);
    expect(notice.update(false)).toBe(true);
    choice.choose("winter");
    expect(notice.update(false)).toBe(false);
    expect(new SceneryNotice(make({ local: true, storage }).choice).update(false)).toBe(false);
  });
});
