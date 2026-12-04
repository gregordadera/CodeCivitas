/**
 * The symbol index built in steps (`symbolIndexSteps`, `warmSymbolIndex`): the same answers as `buildSymbolIndex` in one
 * block, however small the steps, and one index per model whoever asks first (a check of a proposal, `symbolIndexOf`).
 */

import { describe, expect, it } from "vitest";
import {
  buildSymbolIndex,
  checkProposal,
  symbolIndexOf,
  symbolIndexSteps,
  warmSymbolIndex,
  type Model,
  type SymbolIndex,
} from "../src/index.js";
import { makeModel, type TypeSpec } from "./model-builder.js";

/** About 6,000 types in three projects: shared simple names, generics, nested namespaces, members. */
function model(): Model {
  const types: TypeSpec[] = [];
  const projects = ["Shop.Core", "Shop.Web", "Shop.Tests"];
  for (let i = 0; i < 6000; i++) {
    const project = projects[i % 3]!;
    const ns = `Shop.${["Billing", "Orders", "Catalog"][i % 7 % 3]}${i % 5 === 0 ? `.Area${i % 11}` : ""}`;
    const name = i % 13 === 0 ? `Repository<T${i % 4}>` : i % 17 === 0 ? "Invoice" : `Type${i % 2500}`;
    types.push({ project, ns, name, members: i % 9 });
  }
  return makeModel(
    projects.map((name) => ({ name, isTest: name.endsWith("Tests") })),
    types,
  );
}

/** Every kind of reference the index answers, and some it does not. */
function refs(m: Model): string[] {
  const out = new Set<string>(["Invoice", "invoice", "Repository", "Repository<T1>", "Repository`1", "Billing.Repository", "Shop.Billing", "Shop.Web", "Nothing", "Area3.Type10", "type7"]);
  for (const t of m.types.slice(0, 1500)) {
    out.add(t.id);
    out.add(t.qualifiedName);
    out.add(t.name);
    out.add(t.name.toLowerCase());
    out.add(t.ns);
  }
  for (const p of m.projects) out.add(p.name).add(p.id);
  for (const x of (m.members ?? []).slice(0, 500)) out.add(x.id);
  return [...out];
}

function same(a: SymbolIndex, b: SymbolIndex, m: Model): void {
  for (const r of refs(m)) {
    expect(a.resolve(r)).toEqual(b.resolve(r));
    expect(a.label(r)).toBe(b.label(r));
  }
}

describe("the symbol index in steps", () => {
  it("answers as the index built in one block, in steps of one look at the clock each", () => {
    const m = model();
    const steps = symbolIndexSteps(m);
    let turns = 0;
    let index: SymbolIndex | null = null;
    while (!(index = steps.step(() => false))) turns++;
    expect(turns).toBeGreaterThanOrEqual(5);
    expect(steps.done).toBe(true);
    expect(steps.step(() => false)).toBe(index);
    same(index, buildSymbolIndex(m), m);
  });

  it("warms the index symbolIndexOf and the checks of proposals use", () => {
    const m = model();
    const warm = warmSymbolIndex(m);
    let turns = 0;
    let index: SymbolIndex | null = null;
    while (!(index = warm.step(() => false))) turns++;
    // The lookups of the checks come first, then the index.
    expect(turns).toBeGreaterThanOrEqual(5);
    expect(symbolIndexOf(m)).toBe(index);
    expect(warmSymbolIndex(m).step(() => false)).toBe(index);
    same(index, buildSymbolIndex(structuredClone(m)), m);
  });

  it("is finished at once by whoever needs the index before it is done", () => {
    const m = model();
    const warm = warmSymbolIndex(m);
    for (let i = 0; i < 4; i++) expect(warm.step(() => false)).toBeNull();
    const index = symbolIndexOf(m);
    expect(warm.done).toBe(true);
    expect(warm.step(() => false)).toBe(index);
    same(index, buildSymbolIndex(structuredClone(m)), m);

    // A check of a proposal in the middle of the index (after the lookups) takes the same index.
    const n = model();
    const later = warmSymbolIndex(n);
    for (let i = 0; i < 8; i++) later.step(() => false);
    const check = checkProposal({ schema: "codecivitas.proposal/0.1", title: "T", origin: "agent", steps: [{ op: "remove", target: "Invoice" }] }, n);
    expect(check.problems.map((p) => p.code)).toContain("ambiguousTarget");
    expect(later.done).toBe(true);
    expect(symbolIndexOf(n)).toBe(later.step(() => false));
  });

  it("starts over when the lists of the model changed between two steps", () => {
    const m = model();
    const warm = warmSymbolIndex(m);
    warm.step(() => false);
    const startup = m.types[0]!;
    m.types = [...m.types, { ...startup, id: `${startup.id}Extra`, name: "Checkout", qualifiedName: `${startup.ns}.Checkout` }];
    const index = warm.finish();
    expect(index.resolve("Checkout")).toEqual({ ok: true, ids: [`${startup.id}Extra`] });
    expect(symbolIndexOf(m)).toBe(index);
    same(index, buildSymbolIndex(structuredClone(m)), m);
  });
});
