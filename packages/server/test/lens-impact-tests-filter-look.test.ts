import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { PREVIEW_LENSES, type Focus, type KnownEdgeKind } from "@codecivitas/core";
import { CodeCivitasServer } from "../src/app.js";
import { impactLook, impactShowText, impactTestsOfModel } from "../src/lens-look.js";
import { createMcpServer } from "../src/mcp.js";
import { ModelStore } from "../src/store.js";
import { FIXTURE, MIXER, MIXER_TESTS, MIXES, mixerModel } from "../../core/test/impact-tests-fixture.js";
import { FakeView } from "./fixtures.js";

const focus = (kinds: KnownEdgeKind[]): Focus => ({ direction: "in", depth: 1, kinds, rest: "dim" });
const look = (testedBy: boolean, kinds: KnownEdgeKind[] | null) => {
  const store = new ModelStore(mixerModel(testedBy), null);
  return impactLook(store.city, [MIXER], kinds ? focus(kinds) : null, (id) => store.label(id), impactTestsOfModel(store.model));
};

const mixes = `MixerTests.Mixes() = ${MIXES}`;
const fixture = `Fixture = ${FIXTURE}`;

describe("look in the lens Impact: what the provider maps and what the kinds reach are two things", () => {
  it("all kinds: MixerTests is the mapped test class, Fixture counts by its project", () => {
    const lines = look(true, null);
    expect(lines).toContain(
      `2 types in test projects: MixerTests = ${MIXER_TESTS} holds test methods the provider maps to the selection; 1 other is counted by its project only (a fixture, fake, helper or a test the provider does not map). Nearest of them: ${fixture} (distance 1); MixerTests = ${MIXER_TESTS} (distance 1).`,
    );
    expect(lines.join("\n")).not.toContain("outside the current filter");
  });

  it("only use: Fixture stays in the result, and the mapping of MixerTests.Mixes() still holds outside the filter", () => {
    const lines = look(true, ["use"]);
    expect(lines[0]).toBe(`Impact of Mixer = ${MIXER} over use only: 0 types, 1 type in test projects.`);
    expect(lines).toContain(`1 type in test projects, counted by its project: it is not the class of a test method the provider maps to the selection. Nearest of them: ${fixture} (distance 1).`);
    expect(lines).toContain(`The provider maps ${mixes} to the selection; the test class lies outside the current filter (use).`);
    expect(lines.join("\n")).not.toContain("maps no test method");
  });

  it("only inherit: no dependent types over inherit, not 'nothing uses it'", () => {
    const lines = look(true, ["inherit"]);
    expect(lines[0]).toBe(`Impact of Mixer = ${MIXER} over inherit only: no dependent types found over inherit.`);
    expect(lines[1]).toBe(
      "Approximation over type relations: no dependent types found over inherit; other kinds of relations are not followed (focus kinds widens them), and callers from outside the solution are not in the model.",
    );
    expect(lines).toContain(`The provider maps ${mixes} to the selection; the test class lies outside the current filter (inherit).`);
    expect(lines.join("\n")).not.toMatch(/nothing in this solution uses it|no other type depends/);
    // `show` says the same in one sentence.
    const store = new ModelStore(mixerModel(), null);
    expect(impactShowText(store.city, [MIXER], focus(["inherit"]))).toBe("Impact of Mixer over inherit: no dependent types found over inherit; an approximation over type relations.");
  });

  it("an older or reduced model without testedBy: the mapping stays unknown, never 'maps none'", () => {
    expect(look(false, null)).toContain(
      `2 types in test projects, counted by their project: which of them are tests, fixtures or helpers the model does not say. Nearest of them: ${fixture} (distance 1); MixerTests = ${MIXER_TESTS} (distance 1).`,
    );
    expect(look(false, ["use"])).toContain(`1 type in test projects, counted by its project: whether it is a test, fixture or helper the model does not say. Nearest of them: ${fixture} (distance 1).`);
    const inherit = look(false, ["inherit"]);
    expect(inherit).toContain("Which test methods reach the selection the model does not say (it carries no testedBy).");
    for (const kinds of [null, ["use"], ["inherit"]] as const) {
      const text = look(false, kinds ? [...kinds] : null).join("\n");
      expect(text).not.toMatch(/maps no test method|provider maps .* to the selection;|Mixes\(\)/);
    }
  });

  it("names a test method only where its ID identifies it, and the class otherwise", () => {
    const model = mixerModel();
    model.types.find((t) => t.id === MIXER)!.testedBy = [
      { testType: MIXER_TESTS, testMethod: "m:Colors.Tests|Colors.Tests.MixerTests.Mixes(int)", reason: "invokes" },
      { testType: MIXER_TESTS, testMethod: "m:Colors.Tests|Colors.Tests.MixerTests.Mixes(string)", reason: "invokes" },
    ];
    const store = new ModelStore(model, null);
    const lines = impactLook(store.city, [MIXER], focus(["use"]), (id) => store.label(id), impactTestsOfModel(store.model));
    // Overloads stay apart by their parameters.
    expect(lines).toContain(
      "The provider maps MixerTests.Mixes(int) = m:Colors.Tests|Colors.Tests.MixerTests.Mixes(int) and MixerTests.Mixes(string) = m:Colors.Tests|Colors.Tests.MixerTests.Mixes(string) to the selection; the test class lies outside the current filter (use).",
    );
    // A method ID that is not the class's key and one name: the class only.
    model.types.find((t) => t.id === MIXER)!.testedBy = [{ testType: MIXER_TESTS, testMethod: "m:Colors.Tests|Generated.Runner.Run()", reason: "invokes" }];
    const odd = new ModelStore(model, null);
    expect(impactLook(odd.city, [MIXER], focus(["use"]), (id) => odd.label(id), impactTestsOfModel(odd.model))).toContain(
      `The provider maps a test method of MixerTests = ${MIXER_TESTS} to the selection; the test class lies outside the current filter (use).`,
    );
  });
});

describe("look in the lens Impact: findings of the review of 0.2.1", () => {
  const lookOf = (model: ReturnType<typeof mixerModel>, kinds: KnownEdgeKind[] | null) => {
    const store = new ModelStore(model, null);
    return impactLook(store.city, [MIXER], kinds ? focus(kinds) : null, (id) => store.label(id), impactTestsOfModel(store.model));
  };

  it("keeps each class that runs an inherited test method, so look and the card name the same class", () => {
    const model = mixerModel();
    // MixerTestsBase.Mixes() runs in two derived classes; only the second one is in the model (and reaches Mixer).
    const base = "m:Colors.Tests|Colors.Tests.MixerTestsBase.Mixes()";
    model.types.find((t) => t.id === MIXER)!.testedBy = [
      { testType: "t:Colors.Tests|Colors.Tests.OtherTests", testMethod: base, reason: "invokes" },
      { testType: MIXER_TESTS, testMethod: base, reason: "invokes" },
    ];
    model.types.find((t) => t.id === MIXER)!.testedByTotal = 2;
    const lines = lookOf(model, null);
    expect(lines.join("\n")).toContain(`MixerTests = ${MIXER_TESTS} holds test methods the provider maps to the selection`);
    expect(lines.join("\n")).not.toContain("none of them is the class");
  });

  it("says when the model lists only some of the mapped tests", () => {
    const model = mixerModel();
    model.types.find((t) => t.id === MIXER)!.testedByTotal = 40;
    expect(lookOf(model, ["use"])).toContain(
      `The provider maps ${mixes} to the selection; the test class lies outside the current filter (use); the model lists only some of the mapped tests (39 more are not named).`,
    );
    expect(lookOf(model, ["use"]).join("\n")).toContain("it is not the class of a test method the provider maps to the selection; the model lists only some of the mapped tests (39 more are not named)");
  });

  it("takes every kind chosen as no filter", () => {
    const model = mixerModel();
    model.edges = [];
    const all = lookOf(model, ["call", "inherit", "use", "inject", "event"]);
    expect(all).toEqual(lookOf(model, null));
    expect(all.join("\n")).not.toMatch(/focus kinds widens|outside the current filter/);
  });

  it("does not blame the filter for a mapped test class the city does not hold", () => {
    const model = mixerModel();
    model.types.find((t) => t.id === MIXER)!.testedBy = [{ testType: "t:Colors.Tests|Colors.Tests.GoneTests", testMethod: "m:Colors.Tests|Colors.Tests.GoneTests.Mixes()", reason: "invokes" }];
    expect(lookOf(model, ["use"])).toContain(
      "The provider maps Colors.Tests.GoneTests.Mixes() = m:Colors.Tests|Colors.Tests.GoneTests.Mixes() to the selection; the city does not hold the test class.",
    );
  });
});

describe("the real look through MCP with a filter on the kinds", () => {
  const cleanup: (() => unknown)[] = [];
  afterEach(async () => {
    for (const f of cleanup.splice(0).reverse()) await f();
  });
  const textOf = (r: Awaited<ReturnType<Client["callTool"]>>) => (r.content as { type: string; text: string }[])[0]!.text;

  async function opened(testedBy: boolean) {
    const dir = mkdtempSync(join(tmpdir(), "codecivitas-test-"));
    const model = mixerModel(testedBy);
    model.source.solution = join(dir, "Colors.sln");
    writeFileSync(model.source.solution, "");
    const modelPath = join(dir, "colors.model.json");
    writeFileSync(modelPath, JSON.stringify(model));
    const app = new CodeCivitasServer({ home: join(dir, ".home"), openBrowser: false });
    const mcp = createMcpServer(app);
    const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
    await mcp.connect(serverSide);
    const client = new Client({ name: "test", version: "0" });
    await client.connect(clientSide);
    cleanup.push(() => app.close(), () => client.close());
    const text = textOf(await client.callTool({ name: "codecivitas_open", arguments: { path: modelPath } }));
    const view = await FakeView.connect(/Window: (\S+)/.exec(text)![1]!, {}, { lenses: [...PREVIEW_LENSES, "impact"] as never });
    cleanup.push(() => view.close());
    const lookAt = async (kinds: KnownEdgeKind[]) => {
      await client.callTool({ name: "codecivitas_show", arguments: { lens: "impact", select: ["Mixer"], focus: focus(kinds) } });
      view.send({ type: "state", state: { scene: app.hub.scene, userActiveAt: 0, lastActions: [], inView: [] } });
      return textOf(await client.callTool({ name: "codecivitas_look", arguments: {} }));
    };
    return lookAt;
  }

  it("says what the provider maps outside the filter, and no dependents over inherit", async () => {
    const lookAt = await opened(true);
    const use = await lookAt(["use"]);
    expect(use).toContain(`Impact of Mixer = ${MIXER} over use only: 0 types, 1 type in test projects.`);
    expect(use).toContain(`The provider maps ${mixes} to the selection; the test class lies outside the current filter (use).`);
    expect(use).not.toContain("maps no test method");
    const inherit = await lookAt(["inherit"]);
    expect(inherit).toContain(`Impact of Mixer = ${MIXER} over inherit only: no dependent types found over inherit.`);
    expect(inherit).toContain(`The provider maps ${mixes} to the selection; the test class lies outside the current filter (inherit).`);
    expect(inherit).not.toContain("nothing in this solution uses it");
  });

  it("keeps the mapping unknown for a model without testedBy", async () => {
    const lookAt = await opened(false);
    const inherit = await lookAt(["inherit"]);
    expect(inherit).toContain("Which test methods reach the selection the model does not say (it carries no testedBy).");
    expect(inherit).not.toMatch(/maps no test method|Mixes\(\)/);
  });
});
