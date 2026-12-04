import { describe, expect, it } from "vitest";
import { proposalChangeSet, type LiveEvaluation, type Model, type Proposal } from "@codecivitas/core";
import { acceptanceTexts } from "../src/app/proposals.js";
import { evaluationLines } from "../src/app/live.js";
import { sentenceDe } from "../src/i18n/core/acceptance.js";
import { withLocale } from "../src/i18n/i18n.js";

const accepted = {
  at: "2026-11-29T00:00:00Z",
  verdict: "deviates" as const,
  sentences: ["Deviates from the plan: 0 of 1 step as planned.", "No new cycles.", "Something new."],
  notes: [{ key: "verdictDeviates", values: { done: 0, checked: 1, notChecked: 0 } }, { key: "noNewCycles" }, { key: "aKeyOfALaterServer" }],
};

describe("sentences of the server in the window", () => {
  it("says the acceptance in German where it has a key, else as it came; English stays as sent", () => {
    withLocale("de", () => expect(acceptanceTexts(accepted)).toEqual(["Weicht vom Plan ab: 0 von 1 Schritt wie geplant.", "Keine neuen Zyklen.", "Something new."]));
    expect(acceptanceTexts(accepted)).toEqual(accepted.sentences);
    // An acceptance made before has no keys.
    withLocale("de", () => expect(acceptanceTexts({ at: accepted.at, verdict: "deviates", sentences: accepted.sentences })).toEqual(accepted.sentences));
  });

  it("counts the rest of a list in the case and gender of the sentence", () => {
    withLocale("de", () => {
      // After "zwischen den": dative, one or many.
      expect(sentenceDe({ key: "cycle", values: { state: "new", level: "district", members: ["A", "B", "C"], total: 4 } })).toBe("Ein neuer Zyklus zwischen den Namespaces A, B, C und 1 weiteren.");
      expect(sentenceDe({ key: "cycle", values: { state: "grown", level: "project", members: ["A", "B"], total: 5 } })).toBe("Ein Zyklus ist gewachsen zwischen den Projekten A, B und 3 weiteren (das baut nicht).");
      // Dependencies and files: "die", one more is "1 weitere"; nested types: "der Typ", "1 weiterer".
      expect(sentenceDe({ key: "layering", values: { count: 2, pairs: ["App → Web"] } })).toBe("2 neue Abhängigkeiten laufen gegen die Schichten: App → Web und 1 weitere.");
      expect(sentenceDe({ key: "outside", values: { types: 0, files: 3, fileNames: ["a.cs", "b.cs"], harmless: 0 } })).toBe("Außerhalb dieses Auftrags geändert, vom Agenten oder von Hand: 3 Dateien („a.cs“, „b.cs“ und 1 weitere).");
      expect(sentenceDe({ key: "nestedStillThere", values: { name: "Outer", list: ["A", "B"], total: 3 } })).toBe("„Outer“ ist weg, aber seine geschachtelten Typen „A“, „B“ und 1 weiterer sind noch da.");
    });
  });

  it("says why a change set could not be built", () => {
    const model = { schema: "codecivitas.model/0.1", source: { provider: "x" }, projects: [], types: [], edges: [] } as unknown as Model;
    const set = proposalChangeSet({ title: "t", origin: "user", steps: [] } as unknown as Proposal, model, { solutionDir: "/s", readFile: () => null });
    expect(set.problems.length).toBeGreaterThan(0);
    for (const p of set.problems) expect(p.note, p.message).toBeDefined();
    for (const key of ["set.noMembers", "set.noCode", "set.unreadable", "set.stale", "set.noLines", "set.noNamespaceLine", "set.movedFileExists", "set.partFileExists", "set.overlap", "set.tooLarge"]) {
      const de = sentenceDe({ key, values: { path: "A.cs", what: "B", name: "C", file: "D.cs", ns: "", first: 1, second: 2, bytes: 3, max: 4 } });
      expect(de, key).not.toBeNull();
      expect(de, key).not.toContain("?“");
    }
    expect(sentenceDe({ key: "set.proposal", values: { code: "noChange" } })).toContain("ändert nichts mehr");
    expect(sentenceDe({ key: "constructor" })).toBeNull();

    const failed: LiveEvaluation = { proposal: 1, title: "t", state: "failed", at: 0, findings: [], declarationOnly: false, message: "A.cs cannot be read.", notes: [{ key: "set.unreadable", values: { path: "A.cs" } }] };
    expect(evaluationLines(failed)[0]!.text).toBe("AICB could not check it: A.cs cannot be read.");
    withLocale("de", () => expect(evaluationLines(failed)[0]!.text).toBe("Nicht geprüft: A.cs lässt sich nicht lesen."));
  });
});
