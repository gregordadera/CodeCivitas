// Every sentence of an acceptance has its German: the acceptance tests pass their results through
// this, so a new form of sentence cannot be added without its key.
import { expect } from "vitest";
import { sentenceDe } from "../../view/src/i18n/core/acceptance.js";
import type { Acceptance } from "../src/acceptance.js";

/** English words that only stand in a sentence left untranslated (names of the code are quoted and cut first). */
const ENGLISH = /\b(the|is|was|not|still|gone|step|steps|type|types|planned|renamed|moved|removed|cycle|changed)\b/i;

export function expectGerman(a: Acceptance): Acceptance {
  expect(a.sentenceNotes).toHaveLength(a.sentences.length);
  const notes = [...a.sentenceNotes!.map((note, k) => [note, a.sentences[k]!] as const), ...a.steps.map((s) => [{ key: "step", values: { step: s.step + 1 }, parts: [s.note!] }, s.sentence] as const)];
  for (const [note, en] of notes) {
    const de = sentenceDe(note);
    expect(de, en).not.toBeNull();
    // Without the quoted names and the brackets of file lists, no English word and no missing value remains.
    const words = de!.replace(/„[^“]*“/g, "").replace(/\b\w+(\.\w+)+\b/g, "").replace(/\([^)]*→[^)]*\)/g, "").replace(/ im Projekt \S+| in [A-Z]\S+/g, "");
    expect(words, `${en} -> ${de}`).not.toMatch(ENGLISH);
    expect(de, en).not.toContain("?“");
    expect(de, en).not.toContain("undefined");
    expect(de, en).not.toContain("NaN");
  }
  return a;
}
