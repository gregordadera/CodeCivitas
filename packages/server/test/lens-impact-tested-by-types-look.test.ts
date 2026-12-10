import { describe, expect, it } from "vitest";
import type { Focus, KnownEdgeKind } from "@codecivitas/core";
import { impactLook, impactTestsOfModel } from "../src/lens-look.js";
import { ModelStore } from "../src/store.js";
import { MIXER, MIXER_TESTS, MIXES, mixerModel } from "../../core/test/impact-tests-fixture.js";

const focus = (kinds: KnownEdgeKind[]): Focus => ({ direction: "in", depth: 1, kinds, rest: "dim" });
const GONE_TESTS = "t:Colors.Tests|Colors.Tests.GoneTests";

/**
 * A model of testedBy version 2 (AICB 0.5.600.41): `testedBy` names one of 12 tests, `testedByTypes` names the classes
 * of all of them. MixerTests is in the city, GoneTests is not.
 */
function v2Model(types: { testType: string; methods: number }[], typesTotal?: number) {
  const model = mixerModel();
  model.analyses = { ...model.analyses, testedBy: { version: 2, tests: 12, cap: 1, typesCap: 100 } };
  const mixer = model.types.find((t) => t.id === MIXER)!;
  mixer.testedByTotal = 12;
  mixer.testedByTypes = types;
  if (typesTotal !== undefined) mixer.testedByTypesTotal = typesTotal;
  return model;
}

const lookOf = (model: ReturnType<typeof mixerModel>, kinds: KnownEdgeKind[] | null) => {
  const store = new ModelStore(model, null);
  return impactLook(store.city, [MIXER], kinds ? focus(kinds) : null, (id) => store.label(id), impactTestsOfModel(store.model)).join("\n");
};

describe("look in the lens Impact with the test classes of testedBy version 2", () => {
  it("names every mapped class with its count, and no longer says the model names only some", () => {
    const text = lookOf(v2Model([{ testType: MIXER_TESTS, methods: 5 }, { testType: GONE_TESTS, methods: 7 }]), ["use"]);
    expect(text).toContain(
      `The provider maps 5 test methods of MixerTests = ${MIXER_TESTS} and 7 test methods of Colors.Tests.GoneTests = ${GONE_TESTS} to the selection; the 2 test classes lie outside the current filter (use) or not in the city.`,
    );
    expect(text).not.toContain("lists only some");
  });

  it("with all kinds the reached class holds the mapped tests, and the class the city lacks is named apart", () => {
    const text = lookOf(v2Model([{ testType: MIXER_TESTS, methods: 5 }, { testType: GONE_TESTS, methods: 7 }]), null);
    expect(text).toContain(`MixerTests = ${MIXER_TESTS} holds test methods the provider maps to the selection`);
    expect(text).toContain(`The provider maps 7 test methods of Colors.Tests.GoneTests = ${GONE_TESTS} to the selection; the city does not hold the test class.`);
    expect(text).not.toContain("lists only some");
  });

  it("a class whose methods the model names in full is named by its methods", () => {
    const model = v2Model([{ testType: MIXER_TESTS, methods: 1 }]);
    model.types.find((t) => t.id === MIXER)!.testedByTotal = 1;
    expect(lookOf(model, ["use"])).toContain(`The provider maps MixerTests.Mixes() = ${MIXES} to the selection; the test class lies outside the current filter (use).`);
  });

  it("a capped class list still says how many tests lie in classes it does not name", () => {
    const text = lookOf(v2Model([{ testType: MIXER_TESTS, methods: 5 }], 2), ["use"]);
    expect(text).toContain(
      `The provider maps 5 test methods of MixerTests = ${MIXER_TESTS} to the selection; the test class lies outside the current filter (use); the model lists only some of the mapped tests (7 more are not named).`,
    );
  });

  it("a model of version 1 reads as before", () => {
    const model = mixerModel();
    model.types.find((t) => t.id === MIXER)!.testedByTotal = 40;
    expect(lookOf(model, ["use"])).toContain(
      `The provider maps MixerTests.Mixes() = ${MIXES} to the selection; the test class lies outside the current filter (use); the model lists only some of the mapped tests (39 more are not named).`,
    );
  });
});
