import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import type { Model, TypeDetails } from "@codecivitas/core";
import { codeSignsOf, withTypeFacts, withUncertainReasons } from "../src/details-facts.js";
import { withMemberComplexity } from "../src/lens-look.js";
import { ModelStore } from "../src/store.js";
import { shopModel } from "./fixtures.js";

/** The example of the schema with the fields of AICB up to 0.5.530.209. */
const factsModel = (): Model => JSON.parse(readFileSync(fileURLToPath(new URL("../../../schema/examples/facts.model.json", import.meta.url)), "utf8")) as Model;

const detailsOf = (model: Model, id: string): TypeDetails => {
  const store = new ModelStore(model, null);
  return withTypeFacts(withMemberComplexity(store.details(id), store.model), store.model);
};

describe("the facts of AICB up to 0.5.530.209 on the card", () => {
  it("adds summary, semantics, why used, tests, and member facts where the model has them", () => {
    const d = detailsOf(factsModel(), "t:Paint.Core|Paint.Core.Mixer");
    expect(d.summary).toBe("Mixes two colours.");
    expect(d.semantics).toEqual({ domain: { value: "Colour", source: "explicit" }, responsibility: { value: "Blends colours by weight", source: "explicit" }, context: "none" });
    expect(d.whyUsed).toEqual({
      end: "root",
      rootKind: "entryPoint",
      entry: { kind: "topLevel" },
      steps: [
        { id: "t:Paint.Core|Paint.Core.Mixer", name: "Mixer", type: "t:Paint.Core|Paint.Core.Mixer", via: "call" },
        { id: "t:Paint.App|Program", name: "Program", type: "t:Paint.App|Program" },
      ],
    });
    expect(d.testReach).toEqual({ direct: 1, indirect: 0, none: 1, unknown: 0 });
    const mix = d.members.find((m) => m.name === "Mix")!;
    expect(mix).toMatchObject({ signature: "public Color Mix(Color a)", cognitive: 4, complexity: 4, testReach: { state: "direct" } });
    // Reset is implemented by Palette.Paint: the reverse direction is named too.
    const reset = d.members.find((m) => m.name === "Reset")!;
    expect(reset.implementedBy).toEqual([{ id: "m:Paint.App|Paint.App.Ui.Palette.Paint()", type: "t:Paint.App|Paint.App.Ui.Palette", owner: "Palette", name: "Paint", kind: "method" }]);
  });

  it("follows a chain through a member and names the root kind and entry at its end", () => {
    const d = detailsOf(factsModel(), "t:Paint.Core|Paint.Core.Color");
    expect(d.whyUsed?.end).toBe("root");
    expect(d.whyUsed?.steps.map((s) => s.name)).toEqual(["Color", "Mixer.Mix", "Program.<Main>$"]);
    expect(d.whyUsed?.steps[1]).toMatchObject({ member: true, type: "t:Paint.Core|Paint.Core.Mixer", via: "call" });
    // An enum member lives with its type.
    expect(d.members.find((m) => m.name === "Red")?.livesWithType).toBe(true);
  });

  it("names the signs of a type and its members, the markup file, generated parts and the entry of a root", () => {
    const legacy = detailsOf(factsModel(), "t:Paint.Core|Paint.Core.Legacy");
    expect(legacy.signs).toEqual([
      { kind: "obsolete", via: "Obsolete", text: "Use Mixer.", error: true },
      { kind: "task", via: "TODO", text: "remove after 2.0", file: 0, line: 5 },
    ]);
    const palette = detailsOf(factsModel(), "t:Paint.App|Paint.App.Ui.Palette");
    expect(palette.markupFile).toBe("Paint.App/Ui/Palette.xaml");
    expect(palette.generated).toEqual({ files: [1], parts: ["Paint.App/obj/Generated/Palette.g.cs"] });
    expect(palette.entry).toEqual({ kind: "view" });
    expect(palette.members.find((m) => m.name === "Paint")?.implements?.[0]?.name).toBe("Reset");
    // The generated part of the palette is a sign of its own (prefab panels on the top storey).
    expect(codeSignsOf(factsModel())).toEqual([
      { id: "t:Paint.Core|Paint.Core.Legacy", obsolete: "error", tasks: 1, task: "TODO" },
      { id: "t:Paint.App|Paint.App.Ui.Palette", generated: "parts" },
    ]);
  });

  it("leaves the tests out for test types, and says not judged apart from no test", () => {
    expect(detailsOf(factsModel(), "t:Paint.Tests|Paint.Tests.MixerTests").testReach).toBeUndefined();
    const model = factsModel();
    // A method with a body the analysis did not judge.
    model.members!.find((m) => m.name === "Reset")!.testReach = undefined as never;
    delete model.members!.find((m) => m.name === "Reset")!.testReach;
    expect(detailsOf(model, "t:Paint.Core|Paint.Core.Mixer").testReach).toEqual({ direct: 1, indirect: 0, none: 1, unknown: 0, notJudged: 1 });
  });

  it("links a user of top-level statements to the type that stands for them", () => {
    const model = factsModel();
    const mixer = model.types.find((t) => t.name === "Mixer")!;
    mixer.reachedVia = { kind: "user", user: "Paint.App/Program.cs (top-level)" };
    model.types.find((t) => t.name === "Program")!.files = [{ path: "Paint.App/Program.cs", start: 1, end: 9 }];
    const d = detailsOf(model, mixer.id);
    expect(d.whyUsed).toMatchObject({ end: "user", user: "Paint.App/Program.cs (top-level)", userType: { id: "t:Paint.App|Program", name: "Program" } });
  });

  it("gives the reason of an uncertain arc between two types", () => {
    const model = factsModel();
    const arcs = withUncertainReasons([{ from: "t:Paint.App|Paint.App.Ui.Palette", to: "t:Paint.Core|Paint.Core.Mixer", kind: "inject", count: 1, edges: 1, uncertain: true, distance: 1 }], model);
    expect(arcs[0]!.uncertainReason).toBe("implementedOutside");
  });

  it("adds nothing to the card of a model without these fields", () => {
    const model = shopModel();
    const store = new ModelStore(model, null);
    for (const t of model.types.slice(0, 20)) {
      const plain = withMemberComplexity(store.details(t.id), store.model);
      expect(withTypeFacts(plain, store.model)).toEqual(plain);
    }
    expect(codeSignsOf(model)).toEqual([]);
  });
});
