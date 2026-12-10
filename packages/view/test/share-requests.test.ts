/**
 * "Share with the team" in the window, without DOM: the files a status names, the question that names the file, the
 * request, the answers (written, up to date, refused) and a lost answer, in English and German.
 */

import { afterEach, describe, expect, it } from "vitest";
import type { ModelStatus, ServerMessage, ViewMessage } from "@codecivitas/core";
import { SHARE_TIMEOUT_MS, ShareRequests, shareFilesOf, sharedText, shareWords, type ShareNote } from "../src/app/share-requests.js";
import { serverErrorText } from "../src/ui/server-error-text.js";
import { setLocale } from "../src/i18n/i18n.js";

afterEach(() => setLocale("en"));

const FILES = { bookmarks: "src/.codecivitas/bookmarks.json", zoning: "src/.codecivitas/zoning.json" };
const status = (shareFiles?: unknown): ModelStatus => ({ state: "ready", solution: "Shop.sln", ...(shareFiles !== undefined ? { shareFiles } : {}) }) as ModelStatus;

function make() {
  const sent: ViewMessage[] = [];
  const notes: (ShareNote | undefined)[] = [];
  const timers: { run: () => void; ms: number; cancelled: boolean }[] = [];
  let id = 0;
  const requests = new ShareRequests({
    send: (m) => void sent.push(m),
    nextId: () => `h${++id}`,
    changed: (note) => void notes.push(note),
    timer: (run, ms) => {
      const t = { run, ms, cancelled: false };
      timers.push(t);
      return () => void (t.cancelled = true);
    },
  });
  return { requests, sent, notes, timers };
}

describe("the files a status names", () => {
  it("takes both names or none: no button for a model file, the demo or an older server", () => {
    expect(shareFilesOf(status())).toBeNull();
    expect(shareFilesOf(status(FILES))).toEqual(FILES);
    expect(shareFilesOf(status({ bookmarks: "x" }))).toBeNull();
    expect(shareFilesOf(status({ bookmarks: "", zoning: "y" }))).toBeNull();
    expect(shareFilesOf(null)).toBeNull();
  });
});

describe("the words", () => {
  it("names the file in the question, says nothing is committed, and speaks German", () => {
    const b = shareWords("bookmarks", FILES.bookmarks);
    expect(b).toMatchObject({ button: "Share with the team…", confirm: "Write the file", cancel: "Cancel" });
    expect(b.question).toBe("Write your bookmarks into src/.codecivitas/bookmarks.json? Bookmarks of the same name are replaced, the others in the file stay. CodeCivitas commits nothing; you commit the file.");
    expect(shareWords("zoning", FILES.zoning).question).toContain("src/.codecivitas/zoning.json");
    expect(shareWords("zoning", FILES.zoning).title).toMatch(/Nothing is committed\.$/);
    setLocale("de");
    expect(shareWords("bookmarks", FILES.bookmarks)).toMatchObject({ button: "Mit dem Team teilen …", confirm: "Datei schreiben", cancel: "Abbrechen" });
    expect(shareWords("zoning", FILES.zoning).question).toBe("Deinen Bebauungsplan in src/.codecivitas/zoning.json schreiben? Er ersetzt den Plan in der Datei. CodeCivitas committet nichts; du committest die Datei.");
  });

  it("says what was written and what was left out", () => {
    const base = { type: "shared" as const, requestId: "h1", file: FILES.bookmarks, pathsLeftOut: 0, unreadable: 0 };
    expect(sharedText({ ...base, what: "bookmarks", changed: true, count: 3 })).toBe("Wrote src/.codecivitas/bookmarks.json: 3 bookmarks. Commit it to share it with the team.");
    expect(sharedText({ ...base, what: "bookmarks", changed: false, count: 1 })).toBe("src/.codecivitas/bookmarks.json is up to date: 1 bookmark. Nothing was written.");
    expect(sharedText({ ...base, what: "zoning", file: FILES.zoning, changed: true, count: 12, pathsLeftOut: 2, unreadable: 1, lost: 1 })).toBe(
      "Wrote src/.codecivitas/zoning.json: 12 entries. Commit it to share it with the team. Left out because they named an absolute path of this machine: 2. Left out because a clone would not read them: 1. Left out: 1 entry of types gone from the code.",
    );
    setLocale("de");
    expect(sharedText({ ...base, what: "bookmarks", changed: true, count: 3 })).toBe("src/.codecivitas/bookmarks.json geschrieben: 3 Lesezeichen. Committe die Datei, um sie mit dem Team zu teilen.");
  });

  it("says the refusals of the server in the window's language", () => {
    const refused = (reason: string, values?: Record<string, string | number>) => serverErrorText({ code: "share-refused", message: "English.", reason, ...(values ? { values } : {}) });
    expect(refused("share-nothing", { what: "bookmarks" })).toBe("There is no bookmark of yours to share yet: save a view first (key B).");
    expect(refused("share-nothing", { what: "zoning" })).toBe("There is no zoning of yours to share yet: plan the city first.");
    expect(refused("share-nothing", { what: "tours" })).toBe("English.");
    expect(refused("share-unreadable", { file: FILES.bookmarks, count: 2 })).toMatch(/^src\/\.codecivitas\/bookmarks\.json holds 2 bookmark\(s\)/);
    expect(refused("share-not-written", { file: FILES.zoning })).toBe("src/.codecivitas/zoning.json cannot be written. Nothing was written.");
    expect(refused("share-no-folder")).toBe("Only a solution in a folder of this machine can share into its repository.");
    setLocale("de");
    expect(refused("share-none-fits")).toMatch(/^Keines deiner Lesezeichen kann ins Repository/);
    expect(refused("share-unusable", { file: FILES.bookmarks })).toBe("src/.codecivitas/bookmarks.json ist da, kann aber nicht verwendet werden. Sie gehört dem Team und wird nicht überschrieben; korrigiere oder entferne sie zuerst.");
  });
});

describe("the requests", () => {
  it("asks only where a file is named, one request at a time, and takes the answer", () => {
    const { requests, sent, notes, timers } = make();
    expect(requests.share("bookmarks")).toBe(false);
    requests.statusChanged(status(FILES));
    expect(requests.files).toEqual(FILES);
    expect(requests.share("bookmarks")).toBe(true);
    expect(sent).toEqual([{ type: "share", requestId: "h1", what: "bookmarks" }]);
    expect(requests.asking).toBe("bookmarks");
    expect(requests.busyText).toBe("Writing src/.codecivitas/bookmarks.json …");
    expect(requests.share("zoning")).toBe(false);
    // Another answer is not this one's.
    const answer: ServerMessage = { type: "shared", requestId: "h1", what: "bookmarks", file: FILES.bookmarks, changed: true, count: 2, pathsLeftOut: 0, unreadable: 0 };
    expect(requests.receive({ ...answer, requestId: "h9" })).toBe(false);
    expect(requests.receive(answer)).toBe(true);
    expect(timers[0]!.cancelled).toBe(true);
    expect(requests.asking).toBeNull();
    expect(notes.at(-1)).toEqual({ kind: "done", what: "bookmarks", text: "Wrote src/.codecivitas/bookmarks.json: 2 bookmarks. Commit it to share it with the team." });
    expect(requests.note("bookmarks")?.kind).toBe("done");
    // A refusal, in the window's words.
    requests.share("zoning");
    requests.receive({ type: "error", requestId: "h2", code: "share-refused", message: "No zoning.", reason: "share-nothing", values: { what: "zoning" } });
    expect(notes.at(-1)).toEqual({ kind: "error", what: "zoning", text: "There is no zoning of yours to share yet: plan the city first." });
    // A lost answer: said, and the button is free again.
    requests.share("zoning");
    expect(requests.note("zoning")).toBeNull();
    expect(timers[2]!.ms).toBe(SHARE_TIMEOUT_MS);
    timers[2]!.run();
    expect(notes.at(-1)).toEqual({ kind: "error", what: "zoning", text: "The server did not answer; whether src/.codecivitas/zoning.json was written is not known." });
    expect(requests.asking).toBeNull();
    // A status without files (another solution, a model file): no button any more.
    requests.statusChanged(status());
    expect(requests.files).toBeNull();
    expect(requests.share("bookmarks")).toBe(false);
  });
});
