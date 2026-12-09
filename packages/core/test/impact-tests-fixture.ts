import type { Model } from "@codecivitas/core";
import { makeModel, tid } from "./model-builder.js";

export const MIXER = tid("Colors|Colors.Mixer");
export const MIXER_TESTS = tid("Colors.Tests|Colors.Tests.MixerTests");
export const FIXTURE = tid("Colors.Tests|Colors.Tests.Fixture");
export const MIXES = "m:Colors.Tests|Colors.Tests.MixerTests.Mixes()";

/**
 * The lens Impact with a filter on the kinds: Mixer is selected. The test method MixerTests.Mixes() calls it (`call`)
 * and the provider maps it to Mixer (`testedBy`); Fixture in the same test project uses it (`use`) and is mapped to
 * nothing. `testedBy` false: an older or reduced export without the part.
 */
export function mixerModel(testedBy = true): Model {
  const model = makeModel(
    [{ name: "Colors" }, { name: "Colors.Tests", isTest: true }],
    [
      { project: "Colors", ns: "Colors", name: "Mixer" },
      { project: "Colors.Tests", ns: "Colors.Tests", name: "MixerTests" },
      { project: "Colors.Tests", ns: "Colors.Tests", name: "Fixture" },
    ],
    [
      ["Colors.Tests|Colors.Tests.MixerTests", "Colors|Colors.Mixer", "call", 1],
      ["Colors.Tests|Colors.Tests.Fixture", "Colors|Colors.Mixer", "use", 1],
    ],
  );
  if (testedBy) {
    model.analyses = { ...model.analyses, testedBy: { version: 1, tests: 1, cap: 10 } };
    const mixer = model.types.find((t) => t.id === MIXER)!;
    mixer.testedBy = [{ testType: MIXER_TESTS, testMethod: MIXES, reason: "invokes" }];
    mixer.testedByTotal = 1;
  }
  return model;
}
