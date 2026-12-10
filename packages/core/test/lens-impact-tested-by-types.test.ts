import { describe, expect, it } from "vitest";
import { buildCity, impactMappedTests, impactOf, impactOutsideItems, impactTestTypes, testsOf } from "../src/index.js";
import { MIXER, MIXER_TESTS, MIXES, mixerModel } from "./impact-tests-fixture.js";

const OTHER = "t:Colors.Tests|Colors.Tests.OtherTests";
const BASE_MIXES = "m:Colors.Tests|Colors.Tests.MixerTestsBase.Mixes()";
const test = (testType: string, testMethod: string) => ({ testType, testMethod });

describe("the test classes of testedBy version 2 in the lens Impact", () => {
  it("reads testedByTypes, and its total only where the list is capped", () => {
    const node = { testedBy: [{ ...test(MIXER_TESTS, MIXES), reason: "invokes" }], testedByTotal: 9, testedByTypes: [{ testType: MIXER_TESTS, methods: 4 }, { testType: OTHER, methods: 5 }, { testType: "", methods: 2 }, { testType: OTHER, methods: 0 }] };
    expect(testsOf(node)).toEqual({ tests: node.testedBy, total: 9, capped: true, types: [{ testType: MIXER_TESTS, methods: 4 }, { testType: OTHER, methods: 5 }] });
    expect(testsOf({ ...node, testedByTypesTotal: 3 })?.typesTotal).toBe(3);
    expect(testsOf({ ...node, testedByTypesTotal: 2 })?.typesTotal).toBeUndefined();
    expect(testsOf({ testedBy: node.testedBy, testedByTotal: 9 })?.types).toBeUndefined();
  });

  it("counts no test as unnamed where the class list is complete, and the rest where it is capped", () => {
    const one = { tests: [test(MIXER_TESTS, MIXES)], total: 9 };
    expect(impactMappedTests([one]).unlisted).toBe(8);
    expect(impactMappedTests([{ ...one, types: [{ testType: MIXER_TESTS, methods: 4 }, { testType: OTHER, methods: 5 }] }])).toEqual({
      tests: [test(MIXER_TESTS, MIXES), { testType: MIXER_TESTS, methods: 4 }, { testType: OTHER, methods: 5 }],
      unlisted: 0,
    });
    expect(impactMappedTests([{ ...one, types: [{ testType: MIXER_TESTS, methods: 4 }], typesTotal: 2 }]).unlisted).toBe(5);
  });

  it("takes a count as a floor only where several nodes name the class and one of them lists fewer", () => {
    const type = { tests: [test(MIXER_TESTS, MIXES)], total: 3, types: [{ testType: MIXER_TESTS, methods: 3 }] };
    expect(impactMappedTests([type]).tests).toContainEqual({ testType: MIXER_TESTS, methods: 3 });
    const member = { tests: [test(MIXER_TESTS, "m:Colors.Tests|Colors.Tests.MixerTests.Other()")], total: 2, types: [{ testType: MIXER_TESTS, methods: 2 }] };
    expect(impactMappedTests([type, member]).tests).toContainEqual({ testType: MIXER_TESTS, methods: 3, atLeast: true });
    // Both lists complete: the same method reaching the type and a member counts once.
    const full = { tests: [test(MIXER_TESTS, MIXES)], total: 1, types: [{ testType: MIXER_TESTS, methods: 1 }] };
    expect(impactMappedTests([full, full]).tests).toContainEqual({ testType: MIXER_TESTS, methods: 1 });
  });

  it("counts an inherited test method in each class that runs it, as the provider does", () => {
    const { city } = buildCity(mixerModel());
    const r = impactOf(city, [MIXER], { kinds: ["inherit"] });
    const { tests, unlisted } = impactMappedTests([{ tests: [test(MIXER_TESTS, BASE_MIXES), test(OTHER, BASE_MIXES)], total: 2 }]);
    const mapped = impactTestTypes(city, r, tests, undefined, unlisted);
    expect(mapped.known).toBe(2);
    expect(mapped.outside.map((o) => [o.testType, o.count])).toEqual([[MIXER_TESTS, 1], [OTHER, 1]]);
  });

  it("names a class by its methods only where all of them are named", () => {
    const { city } = buildCity(mixerModel());
    const r = impactOf(city, [MIXER], { kinds: ["inherit"] });
    const items = (types: { testType: string; methods: number }[], total: number) => {
      const { tests, unlisted } = impactMappedTests([{ tests: [test(MIXER_TESTS, MIXES)], total, types }]);
      return impactOutsideItems(city, impactTestTypes(city, r, tests, undefined, unlisted));
    };
    expect(items([{ testType: MIXER_TESTS, methods: 1 }], 1)).toEqual([{ kind: "method", label: "MixerTests.Mixes()", id: MIXES, count: 1 }]);
    expect(items([{ testType: MIXER_TESTS, methods: 4 }], 4)).toEqual([{ kind: "class", label: "MixerTests", id: MIXER_TESTS, count: 4 }]);
  });
});
