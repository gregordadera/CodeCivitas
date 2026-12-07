/**
 * The model store builds the symbol index and its lookups of the model on first use, not before the city goes out,
 * and a store laid out again (`relaid`) shares them with the store it came from. A server warms both in short turns
 * right after a load.
 */
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { buildSymbolIndex, symbolIndexOf } from "@codecivitas/core";
import { generateModel } from "@codecivitas/sample";
import { CodeCivitasServer } from "../src/app.js";
import { ModelStore } from "../src/store.js";
import { shopModel } from "./fixtures.js";

describe("model store: what it reads from the model alone", () => {
  it("is built on first use and shared with a store laid out again", () => {
    const store = new ModelStore(shopModel(), null);
    const again = store.relaid({ plan: store.plan });
    // Asked first of the new store: the old one gets the same index and the same answers.
    const index = again.index;
    expect(store.index).toBe(index);
    expect(again.details("t:Shop.Core|Shop.Billing.InvoiceService")).toEqual(store.details("t:Shop.Core|Shop.Billing.InvoiceService"));
    expect(again.findMembers("Issue")).toEqual(store.findMembers("Issue"));
    // A store of another model has its own.
    expect(new ModelStore(shopModel(), null).index).not.toBe(index);
  });

  it("answers as an index built at once does", () => {
    const model = generateModel({ types: 600, seed: 41 });
    const store = new ModelStore(model, null);
    const eager = buildSymbolIndex(store.model);
    for (const t of model.types.slice(0, 200)) {
      expect(store.index.resolve(t.qualifiedName)).toEqual(eager.resolve(t.qualifiedName));
      expect(store.index.resolve(t.name)).toEqual(eager.resolve(t.name));
      expect(store.index.label(t.id)).toBe(eager.label(t.id));
    }
  });
});

describe("model store: the lookups warmed in steps", () => {
  type Shared = { lookup: object | null; lookupWork: object | null };
  const sharedOf = (s: ModelStore) => (s as unknown as { shared: Shared }).shared;

  it("are the lookups built at once, step by step, and a lookup asked meanwhile finishes the same work", () => {
    const model = generateModel({ types: 3000, seed: 43 });
    const stepped = new ModelStore(model, null);
    const warm = stepped.lookupWarmer();
    let steps = 0;
    // One step at a time: rows of a few thousand, so a model of 3,000 types with members takes several.
    while (!warm(() => false)) steps++;
    expect(steps).toBeGreaterThan(3);
    // A store that was never warmed builds them at once on first use, by the same code.
    const atOnce = new ModelStore(generateModel({ types: 3000, seed: 43 }), null);
    const id = model.types[123]!.id;
    expect(stepped.details(id)).toEqual(atOnce.details(id));
    for (const m of (model.members ?? []).slice(0, 200)) {
      expect(stepped.memberRelations(m.id, 10)).toEqual(atOnce.memberRelations(m.id, 10));
      const owner = model.types.find((t) => t.id === m.type)!;
      expect(stepped.resolveMember(`${owner.qualifiedName}.${m.name}`)).toBe(atOnce.resolveMember(`${owner.qualifiedName}.${m.name}`));
    }
    expect(sharedOf(stepped).lookup).toEqual(sharedOf(atOnce).lookup);

    // Halfway: the first lookup finishes the work begun, and the warm-up then has nothing left to do.
    const half = new ModelStore(generateModel({ types: 3000, seed: 43 }), null);
    const warmHalf = half.lookupWarmer();
    expect(warmHalf(() => false)).toBe(false);
    expect(sharedOf(half).lookupWork).not.toBeNull();
    expect(half.details(id)).toEqual(atOnce.details(id));
    expect(sharedOf(half).lookupWork).toBeNull();
    const built = sharedOf(half).lookup;
    expect(warmHalf(() => false)).toBe(true);
    expect(sharedOf(half).lookup).toBe(built);
    expect(built).toEqual(sharedOf(atOnce).lookup);
    // A re-layout shares them.
    expect(sharedOf(half.relaid({ plan: half.plan })).lookup).toBe(built);
  });

  it("are built by the server right after the load, behind the symbol index", { timeout: 60_000 }, async () => {
    const dir = mkdtempSync(join(tmpdir(), "codecivitas-warm-"));
    try {
      const model = generateModel({ types: 3000, seed: 44 });
      model.source.solution = join(dir, "Sample.sln");
      const path = join(dir, "sample.model.json");
      writeFileSync(path, JSON.stringify(model));
      const app = new CodeCivitasServer({ home: join(dir, ".home"), openBrowser: false, sources: false, chronicle: false, compareWorker: false, lotWorker: false });
      try {
        await app.open(path);
        const store = app.hub.modelStore!;
        // Not with the city: the city goes out first.
        expect(sharedOf(store).lookup).toBeNull();
        const warm = (app as unknown as { loader: { indexWarm: { done: Promise<void>; finished: boolean } } }).loader.indexWarm;
        await warm.done;
        expect(warm.finished).toBe(true);
        // Before, they waited for the first `open` of a type or member (L: 0.2 s in one block).
        expect(sharedOf(store).lookup).not.toBeNull();
        expect(symbolIndexOf(store.model)).toBe(store.index);
        const member = store.model.members![7]!;
        const owner = store.model.types.find((t) => t.id === member.type)!;
        expect(store.resolveMember(`${owner.qualifiedName}.${member.name}`)).toBe(member.id);
      } finally {
        await app.close();
      }
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
