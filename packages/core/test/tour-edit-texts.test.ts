/**
 * The translations of a station in the editor. The traps:
 * - A change of the station's own text must mark the translations the person left as they were (they may say
 *   something else now), and only those; an edited or confirmed one loses the mark.
 * - The mark, the order and the texts must survive a save and `readTour` exactly, and the file must pass the schema.
 * - A reviewed tour that is edited afterwards still follows the rule: only a person's save with the box sets reviewed.
 */
import { describe, expect, it } from "vitest";
import {
  applyTourEdit,
  checkTourFile,
  readTour,
  readTourEdit,
  savedByPerson,
  TourEditError,
  type EditableTour,
  type Tour,
} from "../src/index.js";
import { readJson, validators } from "./helpers.js";

const EXAMPLE = readJson("schema/examples/shop-onboarding.tour.json");
const tour = (): Tour => readTour(structuredClone(EXAMPLE)).tour!;
const editable = (): EditableTour => {
  const t = tour();
  return { tour: t, branch: t.stations.map(() => false), index: 2, total: t.stations.length };
};
const now = new Date("2026-11-28T10:00:00Z");
/** Station 3 of the example has a German text and an English one for beginners. */
const texts = (e: EditableTour) => e.tour.stations[2]!.texts;

describe("the translations of a station", () => {
  it("takes texts in a station edit and refuses a wrong shape with a reason", () => {
    expect(readTourEdit({ op: "station", index: 2, texts: [{ lang: "de", text: "Hallo.", stale: true, extra: 1 }] })).toEqual({ op: "station", index: 2, texts: [{ lang: "de", text: "Hallo.", stale: true }] });
    expect(readTourEdit({ op: "station", index: 2, texts: [] })).toEqual({ op: "station", index: 2, texts: [] });
    for (const bad of [{ texts: "de" }, { texts: [{ lang: "deutsch!", text: "x" }] }, { texts: [{ lang: "de" }] }, { texts: [{ lang: "de", text: "x", level: "expert" }] }, { texts: Array.from({ length: 7 }, () => ({ lang: "de", text: "x" })) }]) {
      expect(() => readTourEdit({ op: "station", index: 0, ...bad }), JSON.stringify(bad)).toThrow(TourEditError);
    }
    expect(() => readTourEdit({ op: "station", index: 0 })).toThrow("station needs text, title or texts.");
  });

  it("marks the translations left as they were when the station's own text changes, and only those", () => {
    const e = applyTourEdit(editable(), { op: "station", index: 2, text: "The web controller calls the service." });
    expect(texts(e)!.map((t) => [t.lang, t.level, t.stale])).toEqual([["de", undefined, true], ["en", "beginner", true]]);
    // Other stations and the input stay as they were.
    expect(e.tour.stations[1]!.texts).toBeUndefined();
    expect(texts(editable())!.some((t) => t.stale)).toBe(false);
    // The same text again (cleaned the same) is no change.
    const same = applyTourEdit(editable(), { op: "station", index: 2, text: `${tour().stations[2]!.text}  ` });
    expect(texts(same)!.some((t) => t.stale)).toBe(false);
    // Changed together with the German one: that one is current, the English one is to check.
    const before = texts(editable())!;
    const both = applyTourEdit(editable(), { op: "station", index: 2, text: "New.", texts: [{ lang: "de", text: "Neu." }, { ...before[1]! }] });
    expect(texts(both)).toEqual([{ lang: "de", text: "Neu." }, { ...before[1]!, stale: true }]);
  });

  it("clears the mark of a translation the person edits or confirms, and keeps it where the edit sends it", () => {
    const marked = applyTourEdit(editable(), { op: "station", index: 2, text: "New." });
    const [de, en] = texts(marked)!;
    // Confirmed: sent without the mark, the text as it was.
    const fits = applyTourEdit(marked, { op: "station", index: 2, texts: [{ lang: de!.lang, text: de!.text }, { ...en! }] });
    expect(texts(fits)!.map((t) => t.stale)).toEqual([undefined, true]);
    // Edited: the mark goes even when the edit still sends it.
    const edited = applyTourEdit(marked, { op: "station", index: 2, texts: [{ ...de! }, { ...en!, text: "A controller answers requests." }] });
    expect(texts(edited)!.map((t) => t.stale)).toEqual([true, undefined]);
    // A mark sent for a new translation means nothing: it was written for this text.
    const added = applyTourEdit(editable(), { op: "station", index: 2, texts: [...texts(editable())!, { lang: "fr", text: "Bonjour.", stale: true }] });
    expect(texts(added)!.at(-1)).toEqual({ lang: "fr", text: "Bonjour." });
  });

  it("removes, adds and orders translations as sent, cleaned like a file, and refuses what cannot be one", () => {
    const e = applyTourEdit(editable(), { op: "station", index: 2, texts: [{ lang: "fr", level: "architect", text: " Une\u0007 décision.\r\n\r\n\r\nEt une autre. " }, texts(editable())![0]!] });
    expect(texts(e)).toEqual([{ lang: "fr", level: "architect", text: "Une décision.\n\nEt une autre." }, texts(editable())![0]]);
    expect(applyTourEdit(editable(), { op: "station", index: 2, texts: [] }).tour.stations[2]!).not.toHaveProperty("texts");
    const refuse = (list: { lang: string; level?: "beginner" | "developer" | "architect"; text: string }[]) => () => applyTourEdit(editable(), { op: "station", index: 2, texts: list });
    expect(refuse([{ lang: "de", text: "  " }])).toThrow("The translation de needs a text; remove it instead.");
    expect(refuse([{ lang: "de", text: "a" }, { lang: "DE", level: "developer", text: "b" }])).toThrow("The translation DE (developer) is there twice.");
    // The tour is English for developers: that is the station's own text.
    expect(refuse([{ lang: "en", text: "a" }])).toThrow("en is the language and level of the tour");
    expect(refuse([{ lang: "en", level: "developer", text: "a" }])).toThrow(TourEditError);
    expect(applyTourEdit(editable(), { op: "station", index: 2, texts: [{ lang: "en-GB", text: "Colour." }] }).tour.stations[2]!.texts).toEqual([{ lang: "en-GB", text: "Colour." }]);
  });

  it("round-trips the translations with their marks through readTour and the schema, in order", () => {
    let e = applyTourEdit(editable(), { op: "station", index: 2, text: "New own text." });
    e = applyTourEdit(e, { op: "move", index: 2, to: 0 });
    const saved = savedByPerson(e.tour, { reviewed: true, author: "Jane", now });
    const json = JSON.parse(JSON.stringify(saved));
    const valid = validators().tour;
    expect(valid(json), JSON.stringify(valid.errors)).toBe(true);
    const back = readTour(json);
    expect(back.problems).toEqual([]);
    expect(back.tour).toEqual(saved);
    expect(back.tour!.stations[0]!.texts!.map((t) => t.stale)).toEqual([true, true]);
    // An older file has no marks, and a mark of any other value is no mark.
    const odd = structuredClone(EXAMPLE) as { stations: { texts?: Record<string, unknown>[] }[] };
    odd.stations[2]!.texts![0]!.stale = "yes";
    expect(readTour(odd).tour!.stations[2]!.texts![0]).not.toHaveProperty("stale");
  });

  it("names translations to check in the check of a file without failing it", () => {
    const e = applyTourEdit(editable(), { op: "station", index: 2, text: "New own text." });
    const read = readTour(JSON.parse(JSON.stringify(e.tour)));
    expect(checkTourFile("shop", read, null)).toMatchObject({ ok: true, staleTexts: [{ station: 3, lang: "de" }, { station: 3, lang: "en", level: "beginner" }] });
    expect(checkTourFile("shop", readTour(structuredClone(EXAMPLE)), null)).not.toHaveProperty("staleTexts");
  });

  it("keeps the rule for a reviewed tour edited afterwards: reviewed only with the person's box", () => {
    const reviewed = savedByPerson(tour(), { reviewed: true, author: "Jane", now });
    const edited = applyTourEdit({ tour: reviewed, branch: reviewed.stations.map(() => false), index: 2, total: 5 }, { op: "station", index: 2, texts: [{ lang: "de", text: "Neu." }] }).tour;
    // An edit alone changes nothing of the origin; the save decides.
    expect(edited).toMatchObject({ origin: "reviewed", author: "Jane" });
    expect(savedByPerson(edited, { reviewed: false, now })).toMatchObject({ origin: "agent", author: "Jane" });
    expect(savedByPerson(edited, { reviewed: true, author: "Max", now })).toMatchObject({ origin: "reviewed", author: "Max" });
  });
});
