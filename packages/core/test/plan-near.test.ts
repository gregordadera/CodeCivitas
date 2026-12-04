/**
 * The nearer way to make room: where a grown lot collides with its neighbours, the layout counts how
 * far every lot would move, not only how many move (`moveCost`: a lot that moves d metres counts 1 + d / 150). Before,
 * the lighter side always moved to the free land it found, however far; now a push of a few metres wins where the jump
 * would be long, even when the push moves more lots.
 */

import { describe, expect, it } from "vitest";
import { buildCity, checkCity, type CityPackage, type Model } from "../src/index.js";
import { generateModel } from "../../sample/src/generator.js";
import { siblingConflicts } from "./model-builder.js";

/** Share of the lots that stayed and the largest move of a lot's corner, in metres. */
function moves(before: CityPackage, after: CityPackage): { share: number; largest: number } {
  const at = (city: CityPackage) => {
    const out = new Map<string, number[]>();
    for (let i = 0; i < city.nodeCount; i++) out.set(city.strings[city.idRef[i]!]!, [...city.lot.subarray(i * 4, i * 4 + 4)]);
    return out;
  };
  const a = at(before);
  const b = at(after);
  let both = 0;
  let same = 0;
  let largest = 0;
  for (const [id, lot] of a) {
    const other = b.get(id);
    if (!other) continue;
    both++;
    if (other.join() === lot.join()) same++;
    else largest = Math.max(largest, Math.hypot(other[0]! - lot[0]!, other[1]! - lot[1]!));
  }
  return { share: same / both, largest };
}

/** The model with a class as large as its largest one beside the type `beside`. */
function withLarge(model: Model, beside: string, name: string): Model {
  const outers = new Set(model.types.map((t) => t.outer).filter((o) => o !== null));
  const plain = model.types.filter((t) => t.outer === null && !outers.has(t.id) && !t.name.includes("<"));
  const largest = plain.reduce((a, b) => (b.metrics.members > a.metrics.members ? b : a));
  const t = model.types.find((x) => x.id === beside)!;
  return { ...model, types: [...model.types, { ...structuredClone(t), id: t.id.replace(/\|.*$/, `|${t.ns}.${name}`), name, qualifiedName: `${t.ns}.${name}`, kind: "class", metrics: { ...largest.metrics } }] };
}

describe("the nearer way to make room", () => {
  // Found in hard cases of growth (2,000 types, seed 2): the building field of the test project grew into
  // the three districts below it; as the lighter side (23 buildings) it moved to a strip in the south, 155 m away.
  it("pushes three districts 3 m instead of moving a building field 155 m", () => {
    const model = generateModel({ types: 2_000, seed: 2, members: true });
    const base = buildCity(model);
    const next = withLarge(model, "t:Sample.Analytics.Web.Tests|Sample.Analytics.Web.Tests.TaxRetryPolicyTests", "Big9TaxRetryPolicyTests");
    const built = buildCity(next, { plan: base.plan });
    expect(checkCity(built.city)).toEqual([]);
    expect(siblingConflicts(built.city)).toBe(0);
    const { share, largest } = moves(base.city, built.city);
    expect(largest).toBeLessThanOrEqual(5);
    // More lots move than before (46 instead of 25), each a few metres.
    expect(share).toBeGreaterThan(0.975);
    // The plan of the new city reproduces it.
    expect(buildCity(next, { plan: built.plan }).report).toMatchObject({ moved: 0, placed: 0, waysLaid: 0 });
  });

  // Seed 3 (beside Identity.Worker.Caching.AccountModule) had a district 99 m away before, then its neighbours moved
  // 5 m; since metric ccl-6 the strip of the large class is wider (streets by footprint) and they move 20 m. Seed 5: the
  // district Http grows 32 m south and keeps its corner, the district below it moves 8 m with its buildings.
  it("keeps a grown district at its corner where its neighbours move a few metres", () => {
    const model = generateModel({ types: 2_000, seed: 5, members: true });
    const base = buildCity(model);
    const t = model.types.find((x) => x.id === "t:Sample.Audit.Infrastructure|Sample.Audit.Infrastructure.Http.WebhookStatus")!;
    const built = buildCity(withLarge(model, t.id, "Big8WebhookStatus"), { plan: base.plan });
    expect(checkCity(built.city)).toEqual([]);
    expect(siblingConflicts(built.city)).toBe(0);
    const { share, largest } = moves(base.city, built.city);
    expect(largest).toBeLessThan(20);
    expect(share).toBeGreaterThan(0.98);
  });
});
