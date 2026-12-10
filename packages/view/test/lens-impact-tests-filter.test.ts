import { describe, expect, it } from "vitest";
import { buildCity, decodeCity, encodeCity, type CityPackage, type KnownEdgeKind, type TypeDetails } from "@codecivitas/core";
import { withLocale } from "../src/i18n/i18n.js";
import { DEFAULT_IMPACT_FILTER, impactCard, impactChips, impactFor, impactList, impactRowCount, impactTestsOfDetails, paintImpact } from "../src/app/impact.js";
import { NodeState } from "../src/render/types.js";
import { FIXTURE, MIXER, MIXER_TESTS, MIXES, mixerModel } from "../../core/test/impact-tests-fixture.js";

const asWindow = (city: CityPackage) => decodeCity(JSON.parse(JSON.stringify(encodeCity(city))));
const nodeOf = (city: CityPackage, id: string) => {
  for (let i = 0; i < city.nodeCount; i++) if (city.strings[city.idRef[i]!] === id) return i;
  throw new Error(`no node ${id}`);
};

/** The details of Mixer as the server sends them: with `testsKnown` and its test, or without the part (null). */
function detailsOfMixer(testedBy: boolean): TypeDetails {
  return {
    id: MIXER,
    qualifiedName: "Colors.Mixer",
    kind: "class",
    access: "public",
    modifiers: [],
    files: [{ path: "Colors/Mixer.cs", start: 1, end: 41 }],
    metrics: { loc: 40, members: 0 },
    members: [],
    counts: { incoming: 2, outgoing: 0 },
    ...(testedBy ? { testsKnown: true as const, tests: { tests: [{ testType: MIXER_TESTS, testMethod: MIXES, reason: "invokes" }], total: 1 } } : {}),
  } as TypeDetails;
}

describe("lens Impact in the window: the mapped tests and the kinds followed are two things", () => {
  const city = asWindow(buildCity(mixerModel()).city);
  const mixer = nodeOf(city, MIXER);
  const card = (kinds: KnownEdgeKind[] | null, testedBy = true) => {
    const r = impactFor(city, [MIXER], kinds)!;
    return impactCard(city, r, mixer, impactTestsOfDetails(city, r, detailsOfMixer(testedBy), MIXER))!;
  };

  it("all kinds: MixerTests is the mapped test class, Fixture counts by its project", () => {
    expect(card(null)).toContain("2 types in test projects: MixerTests holds test methods the provider maps to the selection; 1 other is counted by its project only (a fixture, fake, helper or a test the provider does not map).");
    expect(card(null).join("\n")).not.toContain("outside the current filter");
  });

  it("says on the card when the model lists only some of the mapped tests, in English and German", () => {
    const r = impactFor(city, [MIXER], ["use"])!;
    const capped = { ...detailsOfMixer(true), tests: { tests: [{ testType: MIXER_TESTS, testMethod: MIXES, reason: "invokes" }], total: 40 } } as TypeDetails;
    const lines = () => impactCard(city, r, mixer, impactTestsOfDetails(city, r, capped, MIXER))!;
    expect(lines()).toContain("The provider maps MixerTests.Mixes() to the selection; the test class lies outside the current filter (use); the model lists only some of the mapped tests (39 more are not named).");
    withLocale("de", () =>
      expect(lines()).toContain("Das Analysewerkzeug ordnet der Auswahl MixerTests.Mixes() zu; die Testklasse liegt außerhalb des aktuellen Filters (use); das Modell nennt nur einen Teil der zugeordneten Tests (39 weitere sind nicht genannt)."),
    );
  });

  it("only use: Fixture stays in the result, the mapping of MixerTests.Mixes() holds outside the filter, in English and German", () => {
    const r = impactFor(city, [MIXER], ["use"])!;
    expect(card(["use"])).toEqual([
      "Impact: 0 types, 1 type in test projects",
      "0 direct.",
      "1 type in test projects, counted by its project: it is not the class of a test method the provider maps to the selection.",
      "The provider maps MixerTests.Mixes() to the selection; the test class lies outside the current filter (use).",
    ]);
    withLocale("de", () =>
      expect(card(["use"])).toEqual([
        "Auswirkung: 0 Typen, 1 Typ in Testprojekten",
        "0 direkt.",
        "1 Typ in Testprojekten, nach seinem Projekt gezählt: Er ist nicht die Klasse einer Testmethode, die das Analysewerkzeug der Auswahl zuordnet.",
        "Das Analysewerkzeug ordnet der Auswahl MixerTests.Mixes() zu; die Testklasse liegt außerhalb des aktuellen Filters (use).",
      ]),
    );
    // Counts, highlights and the list follow the filter: Fixture in it, MixerTests not.
    expect(impactList(city, r)!.rows.map((x) => x.cells.name)).toEqual(["Fixture"]);
    expect(impactRowCount(r)).toBe(1);
    const paint = paintImpact(city, r);
    expect(paint.states![nodeOf(city, FIXTURE)]! & NodeState.Highlighted).toBeTruthy();
    expect(paint.states![nodeOf(city, MIXER_TESTS)]! & NodeState.Dimmed).toBeTruthy();
    expect(impactChips(city, [MIXER], r, DEFAULT_IMPACT_FILTER, (id) => id).map((c) => c.text)).toContain("1 type in test projects");
  });

  it("only inherit: no dependent types over inherit, and the mapping still named", () => {
    expect(card(["inherit"])).toEqual([
      "Impact: no dependent types found over inherit",
      "0 direct.",
      "The provider maps MixerTests.Mixes() to the selection; the test class lies outside the current filter (inherit).",
    ]);
    withLocale("de", () => {
      expect(card(["inherit"])).toEqual([
        "Auswirkung: keine abhängigen Typen über inherit gefunden",
        "0 direkt.",
        "Das Analysewerkzeug ordnet der Auswahl MixerTests.Mixes() zu; die Testklasse liegt außerhalb des aktuellen Filters (inherit).",
      ]);
      expect(impactList(city, impactFor(city, [MIXER], ["inherit"]))!.rows).toEqual([]);
    });
    const r = impactFor(city, [MIXER], ["inherit"])!;
    expect(impactChips(city, [MIXER], r, DEFAULT_IMPACT_FILTER, (id) => id).map((c) => c.text)).toContain("no dependent types found over inherit");
    expect(card(["inherit"]).join("\n")).not.toMatch(/no other type depends|nothing/);
  });

  it("an older or reduced model without testedBy: the mapping stays unknown, never 'maps none'", () => {
    expect(card(null, false)).toContain("2 types in test projects, counted by their project: which of them are tests, fixtures or helpers the model does not say.");
    expect(card(["use"], false)).toContain("1 type in test projects, counted by its project: whether it is a test, fixture or helper the model does not say.");
    expect(card(["inherit"], false)).toEqual(["Impact: no dependent types found over inherit", "0 direct.", "Which test methods reach the selection the model does not say (it carries no testedBy)."]);
    withLocale("de", () => expect(card(["inherit"], false)).toContain("Welche Testmethoden die Auswahl erreichen, sagt das Modell nicht (es enthält kein testedBy)."));
    for (const kinds of [null, ["use"], ["inherit"]] as const) expect(card(kinds ? [...kinds] : null, false).join("\n")).not.toMatch(/maps no test method|Mixes\(\)/);
  });

  it("takes the test classes from testedByTypes: all named, the count a floor where a member lists fewer, in English and German", () => {
    const r = impactFor(city, [MIXER], ["use"])!;
    const member = { id: "m:Colors|Colors.Mixer.Mix()", tests: { tests: [{ testType: MIXER_TESTS, testMethod: "m:Colors.Tests|Colors.Tests.MixerTests.Other()", reason: "invokes" }], total: 2, types: [{ testType: MIXER_TESTS, methods: 2 }] } };
    const details = { ...detailsOfMixer(true), tests: { tests: [{ testType: MIXER_TESTS, testMethod: MIXES, reason: "invokes" }], total: 3, types: [{ testType: MIXER_TESTS, methods: 3 }] }, members: [member] } as unknown as TypeDetails;
    const lines = () => impactCard(city, r, mixer, impactTestsOfDetails(city, r, details, MIXER))!;
    expect(lines()).toContain("The provider maps at least 3 test methods of MixerTests to the selection; the test class lies outside the current filter (use).");
    withLocale("de", () => expect(lines()).toContain("Das Analysewerkzeug ordnet der Auswahl mindestens 3 Testmethoden von MixerTests zu; die Testklasse liegt außerhalb des aktuellen Filters (use)."));
    const typeOnly = { ...details, members: [] } as TypeDetails;
    expect(impactCard(city, r, mixer, impactTestsOfDetails(city, r, typeOnly, MIXER))).toContain("The provider maps 3 test methods of MixerTests to the selection; the test class lies outside the current filter (use).");
  });

  it("names the test methods of a class whose method IDs do not identify them by the class only", () => {
    const r = impactFor(city, [MIXER], ["use"])!;
    const odd = impactTestsOfDetails(city, r, { ...detailsOfMixer(true), tests: { tests: [{ testType: MIXER_TESTS, testMethod: "m:Colors.Tests|Generated.Runner.Run()", reason: "invokes" }], total: 1 } }, MIXER);
    expect(impactCard(city, r, mixer, odd)).toContain("The provider maps a test method of MixerTests to the selection; the test class lies outside the current filter (use).");
    withLocale("de", () => expect(impactCard(city, r, mixer, odd)).toContain("Das Analysewerkzeug ordnet der Auswahl eine Testmethode von MixerTests zu; die Testklasse liegt außerhalb des aktuellen Filters (use)."));
  });
});
