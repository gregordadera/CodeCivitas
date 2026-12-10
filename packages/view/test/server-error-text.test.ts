/**
 * The server's refusals in the window's language: by the reason the server names, and its
 * English text whenever the window cannot say it (an older server without reasons, a newer one with a reason this
 * window does not know, a value missing).
 */
import { describe, expect, it } from "vitest";
import { ERROR_REASONS } from "@codecivitas/core";
import { withLocale } from "../src/i18n/i18n.js";
import { serverErrorText } from "../src/ui/server-error-text.js";

const de = (e: Parameters<typeof serverErrorText>[0]) => withLocale("de", () => serverErrorText(e));
const en = (e: Parameters<typeof serverErrorText>[0]) => withLocale("en", () => serverErrorText(e));

describe("a refusal of the server in the window", () => {
  it("is said in German by its reason, with its values", () => {
    expect(de({ code: "bad-bookmark", message: "A bookmark needs …", reason: "bookmark-invalid", values: { nameMax: 80, symbolsMax: 50 } })).toBe(
      "Ein Lesezeichen braucht einen Namen mit 1 bis 80 Zeichen, eine Linse und höchstens 50 Symbole.",
    );
    expect(de({ code: "no-solution", message: "Open a solution to keep bookmarks.", reason: "bookmark-no-solution" })).toBe("Öffne eine Solution, um Lesezeichen zu behalten.");
    expect(de({ code: "bad-note", message: "At most 2000 local notes per solution.", reason: "note-limit", values: { max: 2000 } })).toBe("Höchstens 2.000 lokale Notizen pro Solution.");
    expect(de({ code: "bad-todo", message: "There is no to-do 7.", reason: "todo-unknown", values: { id: "7" } })).toBe("Es gibt keinen Eintrag 7 auf der Merkliste.");
    expect(de({ code: "no-tour", message: "No tour is running.", reason: "tour-not-running" })).toBe("Es läuft keine Tour.");
    expect(de({ code: "bad-tour", message: "…", reason: "tour-no-station", values: { station: 4, total: 3 } })).toBe("Es gibt keine Station 4; die Tour hat 3.");
    expect(de({ code: "bad-tour", message: "…", reason: "tour-name-taken", values: { name: "onboarding" } })).toBe("Eine gespeicherte Tour „onboarding“ gibt es schon; wähle einen anderen Namen.");
  });

  it("says in English what the server says", () => {
    // The sentences as the server writes them (bookmarks.ts, orders.ts, todos.ts, tours.ts), with the window's quotes.
    const cases: [Parameters<typeof serverErrorText>[0], string][] = [
      [{ code: "bad-bookmark", message: "", reason: "bookmark-limit", values: { max: 200 } }, "At most 200 bookmarks per solution."],
      [{ code: "bad-note", message: "", reason: "note-no-target" }, "No note is possible there: the symbol is unknown, generated, or has no source file."],
      [{ code: "bad-note", message: "", reason: "note-reason-long", values: { max: 200 } }, "At most 200 characters."],
      [{ code: "bad-todo", message: "", reason: "todo-full", values: { max: 500 } }, "The to-do list is full (500). Tick off or delete some first."],
      [{ code: "bad-tour", message: "", reason: "tour-no-file" }, "This tour has no file yet: give it a name to save it as a new file."],
      [{ code: "bad-tour", message: "", reason: "tour-name-taken", values: { name: "x" } }, "A saved tour “x” exists already; choose another name."],
    ];
    for (const [error, text] of cases) expect(en(error)).toBe(text);
  });

  it("names the saved tours when the server lists them", () => {
    expect(de({ code: "bad-tour", message: "…", reason: "tour-unknown", values: { name: "tour-a" } })).toBe("Keine gespeicherte Tour „tour-a“ in .codecivitas/tours.");
    expect(de({ code: "bad-tour", message: "…", reason: "tour-unknown", values: { name: "tour-a", saved: "onboarding, payments" } })).toBe(
      "Keine gespeicherte Tour „tour-a“ in .codecivitas/tours. Gespeichert: onboarding, payments.",
    );
  });

  it("keeps the server's English text when it cannot say it: no reason, an unknown one, or a value missing", () => {
    // An older server: no reason.
    expect(de({ code: "bad-bookmark", message: "At most 200 bookmarks per solution." })).toBe("At most 200 bookmarks per solution.");
    // A newer server: a reason this window does not know.
    expect(de({ code: "bad-tour", message: "Something new.", reason: "tour-something-new" })).toBe("Something new.");
    expect(de({ code: "bad-tour", message: "Proto.", reason: "__proto__" })).toBe("Proto.");
    expect(de({ code: "bad-tour", message: "Proto.", reason: "toString" })).toBe("Proto.");
    // A value the sentence needs is missing, or not a value.
    expect(de({ code: "bad-todo", message: "The to-do list is full (500).", reason: "todo-full" })).toBe("The to-do list is full (500).");
    expect(de({ code: "bad-todo", message: "There is no to-do 7.", reason: "todo-unknown", values: { id: Number.NaN } })).toBe("There is no to-do 7.");
  });

  it("has a sentence for every reason the protocol names, in both languages", () => {
    const values = { nameMax: 1, symbolsMax: 1, max: 1, id: "1", name: "n", station: 1, total: 1, file: "f", saved: "s", what: "bookmarks", count: 1 };
    for (const reason of ERROR_REASONS) {
      for (const say of [de, en]) {
        const text = say({ code: "x", message: "FALLBACK", reason, values });
        expect(text, reason).not.toBe("FALLBACK");
        expect(text, reason).not.toMatch(/\{\w+\}/);
      }
    }
  });
});
