import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  buildCity,
  cityChanges,
  compareModels,
  comparisonIndex,
  followPlan,
  goneTypeLine,
  type CityChanges,
  type CityPackage,
  type LotBox,
  type Model,
} from "@codecivitas/core";
import { CHANGE_COLORS, CHANGE_GONE_COLOR } from "../src/app/changes.js";
import {
  changeLotAt,
  changeLotHover,
  changeLotMarks,
  changeLotPoints,
  changeLots,
  goneCard,
  type ChangeLot,
} from "../src/app/changes-lots.js";
import { ChangeMarks } from "../src/app/changes-marks.js";
import { MarkStyle } from "../src/render/lots.js";
import { lotMarks } from "../src/render/preview.js";
import type { LotMark } from "../src/render/types.js";

const before = JSON.parse(readFileSync(new URL("../../../schema/examples/shop.model.json", import.meta.url), "utf8")) as Model;
const SINCE = "2026-11-26T10:00:00.000Z";
const first = buildCity(before);
const oldNode = new Map<string, number>();
for (let i = 0; i < first.city.nodeCount; i++) oldNode.set(first.city.strings[first.city.idRef[i]!]!, i);
const lotOf = (id: string): LotBox | undefined => {
  const i = oldNode.get(id);
  return i === undefined ? undefined : [first.city.lot[i * 4]!, first.city.lot[i * 4 + 1]!, first.city.lot[i * 4 + 2]!, first.city.lot[i * 4 + 3]!];
};

/** The next analysis: `Line` is removed, `IInvoiceStore` moved to another namespace. Both leave their lot. */
function next(): { city: CityPackage; changes: CityChanges; movedId: string; movedFrom: string; lineId: string } {
  const after = structuredClone(before);
  const line = after.types.find((t) => t.name === "Line")!.id;
  after.types = after.types.filter((t) => t.id !== line);
  after.edges = after.edges.filter((e) => e.from !== line && e.to !== line);
  if (after.members) after.members = after.members.filter((m) => m.type !== line);
  const t = after.types.find((x) => x.name === "IInvoiceStore")!;
  const oldId = t.id;
  Object.assign(t, { id: oldId.replace("Shop.Billing.", "Shop.Tax."), ns: "Shop.Tax", qualifiedName: t.qualifiedName.replace("Shop.Billing.", "Shop.Tax.") });
  for (const e of after.edges) {
    if (e.from === oldId) e.from = t.id;
    if (e.to === oldId) e.to = t.id;
  }
  for (const m of after.members ?? []) if (m.type === oldId) Object.assign(m, { type: t.id, id: m.id.replace("Shop.Billing.IInvoiceStore", "Shop.Tax.IInvoiceStore") });
  const comparison = compareModels(before, after, { hints: [{ before: oldId, after: t.id }] });
  const city = buildCity(after, { plan: followPlan(first.plan, comparisonIndex(comparison)) }).city;
  return { city, changes: cityChanges(comparison, before, after, { since: SINCE, lotOf }), movedId: t.id, movedFrom: oldId, lineId: line };
}

const { city, changes, movedId, movedFrom, lineId } = next();
const nodeOf = (id: string) => {
  for (let i = 0; i < city.nodeCount; i++) if (city.strings[city.idRef[i]!] === id) return i;
  throw new Error(id);
};
const inside = (lot: { x: number; z: number; w: number; d: number }, box: LotBox) => lot.x >= box[0] - 0.01 && lot.z >= box[1] - 0.01 && lot.x + lot.w <= box[0] + box[2] + 0.01 && lot.z + lot.d <= box[1] + box[3] + 0.01;

describe("lens Changes: the brownfields this analysis left", () => {
  const lots = changeLots(city, changes);

  it("finds the lot of the removed type and the lot the moved type left, and no older brownfield", () => {
    expect(lots.map((l) => l.kind)).toEqual(["gone", "left"]);
    const [gone, left] = lots as [ChangeLot, ChangeLot];
    expect(gone.gone!.qualifiedName).toBe("Shop.Billing.InvoiceService.Line");
    expect(inside(gone, lotOf(lineId)!)).toBe(true);
    expect(left.node).toBe(nodeOf(movedId));
    expect(inside(left, lotOf(movedFrom)!)).toBe(true);
    // The package may know more brownfields than these two; only these are of this analysis.
    expect(city.brownfields!.length / 4).toBeGreaterThanOrEqual(2);
    // An older brownfield: the same city, compared with changes that name neither lot.
    const older: CityChanges = { ...changes, gone: [], types: changes.types.filter((t) => t.kind !== "moved") };
    expect(changeLots(city, older)).toEqual([]);
  });

  it("answers from a cache per city and changes, and with nothing where there is nothing to compare", () => {
    expect(changeLots(city, changes)).toBe(lots);
    expect(changeLots(null, changes)).toEqual([]);
    expect(changeLots(city, null)).toEqual([]);
    expect(changeLots(first.city, changes)).toEqual([]);
  });

  it("gives each lot one frame: a type that went in its own colour, a move in the colour of moved", () => {
    const marks = changeLotMarks(lots);
    expect(marks).toEqual([
      { x: lots[0]!.x, z: lots[0]!.z, w: lots[0]!.w, d: lots[0]!.d, color: CHANGE_GONE_COLOR },
      { x: lots[1]!.x, z: lots[1]!.z, w: lots[1]!.w, d: lots[1]!.d, color: CHANGE_COLORS.moved },
    ]);
    // No building of the lens has the colour of a gone type: it cannot be mistaken for one.
    expect(Object.values(CHANGE_COLORS)).not.toContain(CHANGE_GONE_COLOR);
    // In the renderer they are frames with a frame inside: a form no other mark has.
    expect(lotMarks(city, marks).map((m) => [m.style, m.color])).toEqual([[MarkStyle.Brownfield, CHANGE_GONE_COLOR], [MarkStyle.Brownfield, CHANGE_COLORS.moved]]);
  });

  it("finds the lot under a ground point, and the squares for the mini map", () => {
    const [gone, left] = lots as [ChangeLot, ChangeLot];
    expect(changeLotAt(lots, gone.x + gone.w / 2, gone.z + gone.d / 2)).toBe(gone);
    expect(changeLotAt(lots, left.x, left.z)).toBe(left);
    expect(changeLotAt(lots, gone.x - 0.5, gone.z)).toBeNull();
    expect(changeLotAt([], 0, 0)).toBeNull();
    expect(changeLotPoints(lots)).toEqual([
      { x: gone.x + gone.w / 2, z: gone.z + gone.d / 2, size: Math.max(gone.w, gone.d), color: CHANGE_GONE_COLOR },
      { x: left.x + left.w / 2, z: left.z + left.d / 2, size: Math.max(left.w, left.d), color: CHANGE_COLORS.moved },
    ]);
  });

  it("lets two types that left the same lot share one frame", () => {
    const twice: CityChanges = { ...changes, gone: [changes.gone[0]!, { ...changes.gone[0]!, qualifiedName: "Shop.Billing.Twin" }] };
    const shared = changeLots(city, twice);
    expect(shared.filter((l) => l.kind === "gone")).toHaveLength(1);
    expect(shared[0]!.gone!.qualifiedName).toBe("Shop.Billing.InvoiceService.Line");
  });

  it("says in the card what went, with the sentence of the comparison, and what the pointer says", () => {
    const g = changes.gone[0]!;
    const card = goneCard(g, SINCE);
    expect(card.title).toBe("Shop.Billing.InvoiceService.Line");
    expect(card.kind).toMatch(new RegExp(`^${g.kind} · removed since the analysis of `));
    expect(card.lines[0]).toBe(goneTypeLine(g));
    expect(card.lines[1]).toMatch(/^\d[\d,]* lines?\. The lot is free: gravel, until something is built there\.$/);
    expect(card.lines).toHaveLength(2);
    // A type that went without a sure successor: "gone", and the candidates the model still has by name.
    const unsure = { ...g, candidates: ["t:known", "t:unknown"] };
    const names = goneCard(unsure, SINCE, (id) => (id === "t:known" ? "Known" : null));
    expect(names.kind).toContain(" · gone since the analysis of ");
    expect(names.lines.at(-1)).toBe("It could be: Known.");
    expect(changeLotHover(lots[0]!, () => "?")).toBe("Shop.Billing.InvoiceService.Line stood here: removed · click for more");
    expect(changeLotHover({ ...lots[0]!, gone: unsure }, () => "?")).toBe("Shop.Billing.InvoiceService.Line stood here: gone · click for more");
    expect(changeLotHover(lots[1]!, (n) => `#${n}`)).toBe(`#${nodeOf(movedId)} stood here: moved · click to go to it`);
    expect(changeLotHover({ x: 0, z: 0, w: 1, d: 1, kind: "gone" }, () => "?")).toBeNull();
  });
});

describe("lens Changes: the frames in step with the lens", () => {
  function host() {
    const listeners: ((e: { type: string }) => void)[] = [];
    const sets: (ReadonlyArray<LotMark> | null)[] = [];
    let hit: { occupant: number | null; at: { x: number; z: number } } | null = null;
    const app = {
      cityPackage: city as CityPackage | null,
      scene: { lens: "structure" },
      changes: changes as CityChanges | null,
      subscribe: (l: (e: { type: string }) => void) => {
        listeners.push(l);
        return () => void listeners.splice(listeners.indexOf(l), 1);
      },
    };
    const marks = new ChangeMarks(app, { setLotMarks: (m) => void sets.push(m), pickLot: () => hit as never });
    return { app, marks, sets, tell: () => listeners.forEach((l) => l({ type: "scene" })), point: (h: typeof hit) => (hit = h), listeners };
  }

  it("frames the lots only in the lens Changes, once per change", () => {
    const { app, marks, sets, tell } = host();
    tell();
    expect(marks.lots).toEqual([]);
    expect(sets).toEqual([]);
    app.scene.lens = "changes";
    tell();
    expect(marks.lots).toHaveLength(2);
    expect(sets).toHaveLength(1);
    expect(sets[0]).toEqual(changeLotMarks(changeLots(city, changes)));
    // Nothing changed: the renderer is not asked again.
    tell();
    expect(sets).toHaveLength(1);
    app.scene.lens = "unused";
    tell();
    expect(sets.at(-1)).toBeNull();
    expect(marks.lots).toEqual([]);
    // Nothing to compare: no frames in the lens either.
    app.scene.lens = "changes";
    app.changes = null;
    tell();
    expect(sets).toHaveLength(2);
  });

  it("names the lot under the pointer, but not through a building", () => {
    const { app, marks, tell, point, listeners, sets } = host();
    const [gone] = changeLots(city, changes);
    const at = { x: gone!.x + gone!.w / 2, z: gone!.z + gone!.d / 2 };
    point({ occupant: null, at });
    expect(marks.at(1, 1)).toBeNull();
    app.scene.lens = "changes";
    tell();
    expect(marks.at(1, 1)).toBe(gone);
    point({ occupant: 5, at });
    expect(marks.at(1, 1)).toBeNull();
    point({ occupant: null, at: { x: -50, z: -50 } });
    expect(marks.at(1, 1)).toBeNull();
    point(null);
    expect(marks.at(1, 1)).toBeNull();
    marks.dispose();
    expect(sets.at(-1)).toBeNull();
    expect(listeners).toEqual([]);
  });
});
