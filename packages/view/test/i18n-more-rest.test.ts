/**
 * "and 1 more" in the rest of the view. German says the rest of a list in the case of its sentence
 * and the gender of what it lists (`more-de.ts`): "und 1 weiterer" (a type), "und 1 weiteres" (a project,
 * a building), "und 1 weitere" (a file), "mit … und 1 weiteren" (dative). English stays as it was.
 */

import { afterEach, describe, expect, it } from "vitest";
import { NodeKind } from "@codecivitas/core";
import { allMessages, render, setLocale, withLocale } from "../src/i18n/i18n.js";
import { moreTextDe, NOM_F, NOM_M, NOM_N, DAT, ACC_M, placeGenderDe } from "../src/i18n/core/more-de.js";
// The tables register when their modules load.
import "../src/app/architecture.js";
import { memberChangeLines } from "../src/app/changes.js";
import "../src/app/chronicle.js";
import "../src/app/unused-verdict.js";
import "../src/app/trail.js";
import "../src/app/view-app.js";
import "../src/app/window-text.js";
import "../src/ui/land-text.js";
import { outdatedLine } from "../src/ui/tour-text.js";
import { fileCheckLines, reviewedBlocked } from "../src/ui/tour-edit-text.js";
import "../src/ui/analysis.js";
import "../src/app/path.js";
import "../src/app/together.js";
import "../src/app/layers.js";
import "../src/app/cycles-facts.js";
import "../src/ui/code.js";
import "../src/ui/tour-bar.js";
import "../src/app/card-facts.js";
import "../src/app/floor-changes.js";

afterEach(() => setLocale("en"));

/** A message of a registered table in both languages, for one and for two more. */
function said(area: string, key: string, params: Record<string, string | number> = {}) {
  const entry = allMessages().get(area)?.[key];
  if (!entry) throw new Error(`no message ${area}.${key}`);
  const at = (count: number, l: "en" | "de") => render(entry, { ...params, count }, l);
  return { de1: at(1, "de"), de2: at(2, "de"), en1: at(1, "en"), en2: at(2, "en") };
}

describe("the word for the rest, in the tables", () => {
  it("makes the pair of a table from one German text", () => {
    expect(moreTextDe("{names} und {count} {weitere}", NOM_N)).toEqual({ one: "{names} und {count} weiteres", other: "{names} und {count} weitere" });
    expect(moreTextDe("und {count} {weitere}", DAT)).toEqual({ one: "und {count} weiteren", other: "und {count} weiteren" });
    expect(moreTextDe("{count} {weitere}", ACC_M)).toEqual({ one: "{count} weiteren", other: "{count} weitere" });
    expect(moreTextDe("{count} {weitere}", NOM_F)).toEqual({ one: "{count} weitere", other: "{count} weitere" });
  });

  it("names the places of the city by their German gender", () => {
    expect([NodeKind.Land, NodeKind.Region, NodeKind.City, NodeKind.District, NodeKind.Building, undefined].map(placeGenderDe)).toEqual(["n", "f", "f", "n", "m", "m"]);
  });

  // [area, key, params, German for one, German for two, English for one]
  const cases: [string, string, Record<string, string>, string, string, string][] = [
    ["lens.architecture", "namesMore", { names: "A, B" }, "A, B und 1 weiterer", "A, B und 2 weitere", "A, B and 1 more"],
    ["lens.architecture", "namesMoreN", { names: "A, B" }, "A, B und 1 weiteres", "A, B und 2 weitere", "A, B and 1 more"],
    ["lens.architecture", "namesMoreF", { names: "A, B" }, "A, B und 1 weitere", "A, B und 2 weitere", "A, B and 1 more"],
    ["lens.changes", "andMore", { names: "Run(), Stop()" }, "Run(), Stop() und 1 weiterer", "Run(), Stop() und 2 weitere", "Run(), Stop() and 1 more"],
    ["chronicle", "andMore", {}, "und 1 weiterer", "und 2 weitere", "and 1 more"],
    ["lens.unused.verdict", "more", { names: "A" }, "A und 1 weiterer", "A und 2 weitere", "A and 1 more"],
    ["lens.unused.verdict", "moreDat", { names: "A" }, "A und 1 weiteren", "A und 2 weiteren", "A and 1 more"],
    ["trail", "more", { list: "A" }, "A und 1 weiterer", "A und 2 weitere", "A and 1 more"],
    ["trail", "moreAcc", { list: "A" }, "A und 1 weiteren", "A und 2 weitere", "A and 1 more"],
    ["app", "andMore", {}, "und 1 weiteren", "und 2 weitere", "and 1 more"],
    ["app", "andMoreN", {}, "und 1 weiteres", "und 2 weitere", "and 1 more"],
    ["app", "andMoreF", {}, "und 1 weitere", "und 2 weitere", "and 1 more"],
    ["window", "andMore", {}, "und 1 weiteres", "und 2 weitere", "and 1 more"],
    ["window", "andMoreDots", {}, "… und 1 weitere", "… und 2 weitere", "… and 1 more"],
    ["window", "moreRows", {}, "… 1 weitere", "… 2 weitere", "… 1 more"],
    ["land.text", "more", { names: "Web" }, "Web und 1 weiteres", "Web und 2 weitere", "Web and 1 more"],
    ["tour.text", "namesMore", { names: "A" }, "A und 1 weiterer", "A und 2 weitere", "A and 1 more"],
    ["tour.editor", "namesMore", { names: "A" }, "A und 1 weiterer", "A und 2 weitere", "A and 1 more"],
    ["tour.editor", "namesMoreF", { names: "A" }, "A und 1 weitere", "A und 2 weitere", "A and 1 more"],
    ["analysis", "moreFiles", { files: "a.cs" }, "a.cs und 1 weitere", "a.cs und 2 weitere", "a.cs and 1 more"],
    ["lens.path", "directNoteMore", { list: "A" }, "Direkt, die stärksten zuerst: A; und 1 weiterer.", "Direkt, die stärksten zuerst: A; und 2 weitere.", "Direct, strongest first: A; and 1 more."],
    ["card.together", "viaMore", { name: "A" }, "beide haben eine Beziehung zu A und 1 weiteren", "beide haben eine Beziehung zu A und 2 weiteren", "both have a relation with A and 1 more"],
    ["card.together", "more", {}, "1 weiterer", "2 weitere", "1 more"],
    ["lens.layers", "more", {}, "1 weitere", "2 weitere", "1 more"],
    ["lens.cycles", "more", {}, "… 1 weiterer", "… 2 weitere", "… 1 more"],
    ["code.facts", "kinMore", {}, "+1 weiterer", "+2 weitere", "+1 more"],
    ["tour.bar", "more", { list: "A" }, "1 weiterer: A", "2 weitere: A", "1 more: A"],
    ["card.facts61", "testsMore", {}, "1 weiterer nicht aufgeführt", "2 weitere nicht aufgeführt", "1 more not listed"],
    ["floor-changes", "moreNotListed", {}, "1 weiterer geänderter Member nicht aufgeführt", "2 weitere geänderte Member nicht aufgeführt", "1 more changed member not listed"],
  ];
  for (const [area, key, params, de1, de2, en1] of cases) {
    it(`says ${area}.${key} in the case and gender of its sentence`, () => {
      const s = said(area, key, params);
      expect([s.de1, s.de2, s.en1]).toEqual([de1, de2, en1]);
      // English keeps "more" for every number.
      expect(s.en2).toBe(en1.replace("1 more changed member ", "2 more changed members ").replace("1 more", "2 more").replace("+1", "+2"));
    });
  }
});

describe("the word for the rest, in sentences", () => {
  it("lists the members of a type in the card", () => {
    const lines = withLocale("de", () => memberChangeLines({ memberChanges: { added: ["A()", "B()", "C()", "D()", "E()"], changed: [], removed: [] } } as never));
    expect(lines).toEqual(["Neue Member: A(), B(), C(), D() und 1 weiterer."]);
  });

  it("names what a tour lost from the model and the translations still to check", () => {
    const gone = ["t:P|N.A", "t:P|N.B", "t:P|N.C", "t:P|N.D"];
    setLocale("de");
    expect(outdatedLine({ missing: gone })).toContain("N.A, N.B, N.C und 1 weiterer sind");
    expect(fileCheckLines({ missing: gone })[0]).toBe("Nicht mehr im Modell: N.A, N.B, N.C und 1 weiterer");
    const stations = [1, 2, 3, 4].map(() => ({ texts: [{ lang: "de", text: "x", stale: true }] }));
    expect(reviewedBlocked({ stations, level: "overview" } as never)).toContain("und 1 weitere ");
  });
});
