import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { unusedBuildings, usageCandidates, type Model } from "@codecivitas/core";
import { ModelStore } from "../src/store.js";
import { unusedLook } from "../src/unused-look.js";
import { shopModel } from "./fixtures.js";

const root = fileURLToPath(new URL("../../../", import.meta.url));
// A real export with an analysis of use, one case each (core/test/fixtures/notes).
const notes = (): Model => JSON.parse(readFileSync(join(root, "packages/core/test/fixtures/notes/notes-usage-members.model.json"), "utf8")) as Model;

describe("look in the lens Unused", () => {
  it("gives the counts by confidence and level, what was not judged, the source and the largest candidates", () => {
    const store = new ModelStore(notes(), null);
    const lines = unusedLook(store.city, (id) => store.label(id));
    expect(lines[0]).toMatch(
      /^Unused \(analysis by aicb [\d.]+, 2026-11-26\): 7 candidates, about \d+ lines: 6 likely, 1 possible; 1 of them used by tests only; 5 types, 2 members in 1 used type; 2 islands; 3 kept on purpose\. Candidates, not proof: check one with your own tools before you call it unused\.$/,
    );
    expect(lines[1]).toBe("Not judged: 1 type (test projects, generated code).");
    expect(lines[2]).toBe("Roots of the analysis: 2 entryPoint, 1 declared.");
    // The buildings the window names in the dusk, in its order and with it said.
    expect(lines[3]).toMatch(/^Largest buildings, as the window names them \(by lines: a candidate type by its own, a used type by those of its unused members; /);
    const named = unusedBuildings(store.city, usageCandidates(store.city)).slice(0, 5).map((b) => store.label(store.city.strings[store.city.idRef[b.node]!]!));
    let at = 0;
    for (const n of named) {
      const i = lines[3]!.indexOf(`${n} = `, at);
      expect(i, n).toBeGreaterThanOrEqual(at);
      at = i + 1;
    }
    // The used type with its two unused members is one building of their lines together; smaller here than the five named.
    const all = unusedBuildings(store.city, usageCandidates(store.city));
    expect(all.filter((b) => b.type === null).map((b) => b.members.length)).toEqual([2]);
    expect(all.length).toBeGreaterThan(5);
    expect(lines[4]).toMatch(/^Single candidates in the order of the window's list \(likely before possible, then by lines\): /);
    // Every candidate comes with its ID, level, confidence and reason; a member with the ID of the member.
    const forgotten = store.model.types.find((t) => t.name === "Forgotten")!;
    expect(lines[4]).toMatch(new RegExp(`Forgotten = ${forgotten.id.replace(/[|.]/g, "\\$&")} \\(type, likely, no references, \\d+ lines?\\)`));
    expect(lines[4]).toMatch(/island of 2/);
    expect(lines[5]).toMatch(/^Kept on purpose: .*PluginLoader = t:Lib\|Notes\.Lib\.PluginLoader \("Loaded by name from plugins\.json\."\)/);
    expect(lines[6]).toMatch(/^Limits of the analysis: Reflection with a computed name/);
    expect(lines.join("\n")).not.toMatch(/dead/);
  });

  it("counts what the user keeps outside the model", () => {
    const store = new ModelStore(notes(), null);
    const id = store.model.types.find((t) => t.name === "Forgotten")!.id;
    const lines = unusedLook(store.city, (x) => store.label(x), new Map([[id, "Needed by the installer. (local note)"]]));
    expect(lines[0]).toMatch(/: 6 candidates, .*4 kept on purpose\./);
    expect(lines.find((l) => l.startsWith("Kept on purpose:"))).toContain('Forgotten = t:Lib|Notes.Lib.Forgotten ("Needed by the installer. (local note)")');
  });

  it("stays with the fact from the type relations for a model without an analysis of use", () => {
    const store = new ModelStore(shopModel(), null);
    const lines = unusedLook(store.city, (id) => store.label(id));
    expect(lines[0]).toMatch(/^Unused: \d+ types? without incoming relations.*A fact from type relations/);
    expect(lines.join("\n")).not.toMatch(/likely|candidate/);
    expect(unusedLook(null, (id) => id)).toEqual(["Unused: the city has no relation counts yet."]);
  });
});

describe("details of a type: why is it alive", () => {
  it("carries the way from the nearest root for a used type", () => {
    const store = new ModelStore(notes(), null);
    const id = (name: string) => store.model.types.find((t) => t.name === name)!.id;
    expect(store.details(id("PriceTable")).alive).toEqual({
      root: "entryPoint",
      path: [
        { id: id("Program"), name: "Program" },
        { id: id("OrderService"), name: "OrderService" },
        { id: id("PriceTable"), name: "PriceTable" },
      ],
    });
    expect(store.details(id("OnlyTests")).alive).toMatchObject({ root: "test", path: [{ name: "OnlyTestsCheck" }, { name: "OnlyTests" }] });
    expect(store.details(id("Program")).alive!.path).toHaveLength(1);
    // A candidate has no way, and a model without the analysis no answer at all.
    expect(store.details(id("Forgotten")).alive).toBeUndefined();
    const shop = new ModelStore(shopModel(), null);
    for (const t of shop.model.types) expect(shop.details(t.id).alive).toBeUndefined();
  });
});
