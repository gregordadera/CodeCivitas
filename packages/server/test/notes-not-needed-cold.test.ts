/**
 * Large solutions: the orders message goes out as a store is shown, before its lookups are
 * built in turns. `notNeeded` built them in one block there (0.7 s on the main thread at Roslyn's compilers, 161,251
 * members). It now looks up its few IDs by one pass while the lookups are cold, with the same answer as warm.
 */
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import type { Model } from "@codecivitas/core";
import { ModelStore } from "../src/store.js";

const fixture = fileURLToPath(new URL("../../core/test/fixtures/notes/notes-usage-members.model.json", import.meta.url));

describe("notes no longer needed before the lookups are built", () => {
  it("names types and members as with warm lookups, without building them", () => {
    const model = JSON.parse(readFileSync(fixture, "utf8")) as Model;
    // A type with a keep note that is used now, and a member with one that is an entry point.
    delete model.types.find((t) => t.name === "PluginLoader")!.usage;
    const main = model.members!.find((m) => m.name === "Main")!;
    main.notes = [{ kind: "keep", text: "Started by the host.", form: "comment", file: 0, line: 3 }] as typeof main.notes;
    const path = join(mkdtempSync(join(tmpdir(), "codecivitas-notneeded-")), "notes.model.json");
    writeFileSync(path, JSON.stringify(model));

    const store = ModelStore.fromFile(path);
    const shared = (store as unknown as { shared: { lookup: unknown } }).shared;
    expect(shared.lookup).toBeNull();
    const cold = store.notNeeded();
    expect(shared.lookup).toBeNull();
    expect(cold).toEqual([
      { target: model.types.find((t) => t.name === "PluginLoader")!.id, name: "Notes.Lib.PluginLoader", text: "Loaded by name from plugins.json." },
      { target: main.id, name: "Notes.App.Program.Main", text: "Started by the host." },
    ]);

    expect(store.lookupWarmer()(() => true)).toBe(true);
    expect(store.notNeeded()).toEqual(cold);
  });
});
