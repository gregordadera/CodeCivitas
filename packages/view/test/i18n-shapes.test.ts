import { describe, expect, it } from "vitest";
import {
  buildCity,
  gatesOf,
  gatesSummaryText as gatesSummaryEn,
  impactOf,
  impactStagesText,
  pathFromGates,
  pathOf,
  pathSummaryText as pathSummaryEn,
  previewProposal,
  proposalStepSentence,
  shareText,
  topLevelText as topLevelEn,
  type Proposal,
} from "@codecivitas/core";
import { withLocale } from "../src/i18n/i18n.js";
import { gatesSummaryText, START_KIND_TEXT_DE, topLevelText } from "../src/i18n/core/gates.js";
import { shareTextDe, impactStages } from "../src/i18n/core/impact.js";
import { pathSummaryText } from "../src/i18n/core/lens-path.js";
import {
  DEFAULT_PATH_VIEW,
  paintGates,
  paintPath,
  pathHover,
  pathKey,
  pathList,
  pathWalkTour,
  shownWays,
} from "../src/app/path.js";
import { stepSentence } from "../src/i18n/core/proposal.js";
import { makeModel, tid, type TypeSpec, type EdgeSpec } from "../../core/test/model-builder.js";
import { topLevel } from "../../core/test/solution-shapes.js";

describe("German of the sentences on shapes of real solutions", () => {
  it("says the top-level statements and the markup in German, English as core", () => {
    const { city } = buildCity(topLevel());
    const g = gatesOf(city)!;
    expect(gatesSummaryText(g)).toBe(gatesSummaryEn(g));
    expect(topLevelText(g.topLevel!)).toBe(topLevelEn(g.topLevel!));
    withLocale("de", () => {
      expect(START_KIND_TEXT_DE.page.one).toBe("Ansicht");
      expect(START_KIND_TEXT_DE.markup.many).toBe("im Markup genannte Typen");
      expect(topLevelText(g.topLevel!)).toBe("die Nutzungsanalyse zählt 1 Einstiegspunkt ohne Typ (Top-Level-Anweisungen)");
      expect(gatesSummaryText(g)).toBe(
        "1 Tor in 1 Stadt (1 Ansicht); 1 andere Wurzel (1 im Markup genannter Typ); aus der Nutzungsanalyse; die Nutzungsanalyse zählt 1 Einstiegspunkt ohne Typ (Top-Level-Anweisungen)",
      );
      const overview = pathOf(city, [], "gates");
      expect(pathSummaryText(city, overview)).toBe("1 Tor, 1 andere Wurzel, 1 Einstiegspunkt ohne Typ");
      const color = pathFromGates(city, tid("App|App.Color"));
      expect(pathSummaryText(city, color)).toBe("kein Tor, das ein Typ trägt, erreicht ihn; 2 Schritte von CompositionRoot, den höchstwahrscheinlich die Top-Level-Anweisungen starten");
      const root = pathFromGates(city, tid("App|App.CompositionRoot"));
      expect(pathSummaryText(city, root)).toBe("kein Tor, das ein Typ trägt, erreicht ihn, und er braucht keins: höchstwahrscheinlich starten ihn die Top-Level-Anweisungen");
    });
    const color = pathFromGates(city, tid("App|App.Color"));
    expect(pathSummaryText(city, color)).toBe(pathSummaryEn(city, color));
  });

  it("names what a share is of", () => {
    expect(withLocale("de", () => shareTextDe(0.53, 2743))).toBe("53 % der 2.743 Typen außerhalb der Tests");
    expect(withLocale("de", () => shareTextDe(1, 1))).toBe("100 % des 1 Typs außerhalb der Tests");
    expect(shareText(0.53, 2743)).toBe("53 % of the 2,743 types outside tests");
    const types: TypeSpec[] = [{ project: "App", ns: "App", name: "Hub" }];
    const edges: EdgeSpec[] = [];
    for (let i = 0; i < 40; i++) {
      types.push({ project: "App", ns: "App", name: `U${i}` });
      edges.push([`App|App.U${i}`, "App|App.Hub", "use", 1]);
    }
    const { city } = buildCity(makeModel([{ name: "App" }], types, edges));
    const r = impactOf(city, [tid("App|App.Hub")]);
    expect(impactStages(r)).toBe(impactStagesText(r));
    if (r.wide) expect(withLocale("de", () => impactStages(r))).toMatch(/, 100 % der 40 Typen außerhalb der Tests$/);
  });

  it("keeps the places of a rename on its nested types apart, in German too", () => {
    const model = makeModel(
      [{ name: "App" }],
      [
        { project: "App", ns: "App", name: "Service" },
        { project: "App", ns: "App", name: "Query", outer: "Service" },
        { project: "App", ns: "App", name: "Caller" },
      ],
      [
        ["App|App.Caller", "App|App.Service", "call", 2],
        ["App|App.Caller", "App|App.Query", "use", 5],
      ],
    );
    const proposal: Proposal = { schema: "codecivitas.proposal/0.1", title: "Test", origin: "user", steps: [{ op: "rename", target: "App.Service", name: "Services" }] };
    const step = previewProposal(model, proposal).steps[0]!;
    expect(stepSentence(step)).toBe(proposalStepSentence(step));
    expect(withLocale("de", () => stepSentence(step))).toBe(
      "Das Umbenennen von Service in Services: 2 Stellen verweisen auf ihn und 5 auf 1 geschachtelten Typ in ihm, in 1 Typ; es ändern sich die, die den Namen schreiben.",
    );
  });
});

describe("lens Path in the window: the type the top-level statements start", () => {
  it("draws the way from it as a role of its own between gate and root, with its words", () => {
    const { city } = buildCity(topLevel());
    const r = pathOf(city, [tid("App|App.Color")], "gate");
    const ways = shownWays(r);
    expect(ways.map((w) => w.role)).toEqual(["entered"]);
    const first = ways[0]!.way.stations[0]!.node;
    expect(city.strings[city.labelRef[first]!]).toBe("CompositionRoot");
    const paint = paintPath(city, r);
    expect(paint.labels.some((l) => l.text.endsWith("· started by the top-level statements"))).toBe(true);
    expect(pathHover(city, r, first)).toBe("station 1 of 3 · started by the top-level statements");
    expect(pathKey(city, r).rows[0]!.label).toBe("▶ from CompositionRoot, which the top-level statements most likely start");
    expect(pathList(city, r)!.title).toMatch(/^From CompositionRoot \(started by the top-level statements\) · 2 steps/);
    expect(pathWalkTour(city, r, DEFAULT_PATH_VIEW, [tid("App|App.Color")], undefined)!.title).toBe("From CompositionRoot, started by the top-level statements, to Color");
    withLocale("de", () => expect(pathHover(city, r, first)).toBe("Station 1 von 3 · von den Top-Level-Anweisungen gestartet"));
    // The type itself: the key says the top-level statements most likely start it.
    const self = pathOf(city, [tid("App|App.CompositionRoot")], "gate");
    expect(pathKey(city, self).notes).toContain("The top-level statements most likely start it.");
  });

  it("names a markup class with code-behind a view on the sign of the gates", () => {
    const { city } = buildCity(topLevel());
    const texts = paintGates(city, gatesOf(city)).labels.map((l) => l.text).join("|");
    expect(texts).toMatch(/view/);
    expect(texts).not.toMatch(/page/);
    expect(withLocale("de", () => paintGates(city, gatesOf(city)).labels.map((l) => l.text).join("|"))).toMatch(/Ansicht/);
  });
});
