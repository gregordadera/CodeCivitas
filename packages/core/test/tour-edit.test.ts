/** Editing a tour, the scene of a station from a view, the save of a person, the check of tour files. */
import { describe, expect, it } from "vitest";
import {
  applyTourEdit,
  checkTourFile,
  hasMemberData,
  modelRefExists,
  orderedTour,
  readTour,
  readTourEdit,
  reviewerName,
  savedByPerson,
  stationSceneFromView,
  TourEditError,
  tourByPerson,
  type EditableTour,
  type Model,
  type Tour,
} from "../src/index.js";
import { readJson, validators } from "./helpers.js";

const EXAMPLE = readJson("schema/examples/shop-onboarding.tour.json");
const SHOP = readJson("schema/examples/shop.model.json") as Model;

const tour = (): Tour => readTour(structuredClone(EXAMPLE)).tour!;
const editable = (over: Partial<EditableTour> = {}): EditableTour => {
  const t = tour();
  return { tour: t, branch: t.stations.map(() => false), index: 0, total: t.stations.length, ...over };
};
const texts = (e: EditableTour) => e.tour.stations.map((s) => s.title);

describe("readTourEdit (foreign data from the window)", () => {
  it("takes the edits of the window and refuses wrong ones with a reason", () => {
    expect(readTourEdit({ op: "station", index: 1, text: "Hi." })).toEqual({ op: "station", index: 1, text: "Hi." });
    expect(readTourEdit({ op: "move", index: 0, to: 2, extra: true })).toEqual({ op: "move", index: 0, to: 2 });
    expect(readTourEdit({ op: "add", scene: {}, text: "x", after: 1 })).toEqual({ op: "add", scene: {}, text: "x", after: 1 });
    expect(readTourEdit({ op: "tour", level: "architect" })).toEqual({ op: "tour", level: "architect" });
    expect(readTourEdit({ op: "open", file: "shop" })).toEqual({ op: "open", file: "shop" });
    for (const bad of [null, [], { op: "x" }, { op: "delete" }, { op: "delete", index: -1 }, { op: "delete", index: 1.5 }, { op: "move", index: 0 }, { op: "station", index: 0 }, { op: "station", index: 0, text: 3 }, { op: "scene", index: 0 }, { op: "tour" }, { op: "tour", level: "guru" }, { op: "open" }, { op: "add", text: "x" }]) {
      expect(() => readTourEdit(bad), JSON.stringify(bad)).toThrow(TourEditError);
    }
  });
});

describe("applyTourEdit", () => {
  it("changes texts and titles cleaned like a file, and leaves the input as it was", () => {
    const before = editable();
    const copy = structuredClone(before);
    const after = applyTourEdit(before, { op: "station", index: 1, text: "One\u0007 two.\r\n\r\n\r\n\r\nThree.  ", title: "  New\nname " });
    expect(after.tour.stations[1]).toMatchObject({ title: "New name", text: "One two.\n\nThree." });
    expect(before).toEqual(copy);
    // An empty title removes the station's own name: the view names it by its subject again.
    expect(applyTourEdit(after, { op: "station", index: 1, title: " " }).tour.stations[1]!.title).toBeUndefined();
    expect(() => applyTourEdit(before, { op: "station", index: 1, text: " \n " })).toThrow("A station needs a text");
    expect(applyTourEdit(before, { op: "station", index: 1, text: "x".repeat(1200) }).tour.stations[1]!.text.length).toBe(1000);
  });

  it("deletes and moves stations, the current one staying the current one", () => {
    const e = editable({ index: 2 });
    expect(texts(applyTourEdit(e, { op: "move", index: 0, to: 4 }))).toEqual(["Billing", "Who uses the service", "Issuing an invoice", "Where the request starts", "The land"]);
    expect(applyTourEdit(e, { op: "move", index: 0, to: 4 }).index).toBe(1);
    expect(applyTourEdit(e, { op: "move", index: 4, to: 0 }).index).toBe(3);
    expect(applyTourEdit(e, { op: "move", index: 2, to: 0 }).index).toBe(0);
    // A place past the end is the end.
    expect(texts(applyTourEdit(e, { op: "move", index: 0, to: 99 })).at(-1)).toBe("The land");
    const d = applyTourEdit(e, { op: "delete", index: 0 });
    expect(texts(d)).toEqual(["Billing", "Who uses the service", "Issuing an invoice", "Where the request starts"]);
    expect(d).toMatchObject({ index: 1, total: 4 });
    expect(applyTourEdit(editable({ index: 4 }), { op: "delete", index: 4 }).index).toBe(3);
    // The detour flags move with their stations.
    const b = applyTourEdit(editable({ branch: [false, true, false, false, false] }), { op: "move", index: 1, to: 3 });
    expect(b.branch).toEqual([false, false, false, true, false]);
    let one = editable();
    for (let i = 0; i < 4; i++) one = applyTourEdit(one, { op: "delete", index: 0 });
    expect(() => applyTourEdit(one, { op: "delete", index: 0 })).toThrow("A tour keeps at least one station.");
    expect(() => applyTourEdit(e, { op: "delete", index: 5 })).toThrow("There is no station 6; the tour has 5.");
  });

  it("takes a scene checked like a file, adds stations, changes title and level", () => {
    const s = applyTourEdit(editable(), { op: "scene", index: 0, scene: { select: ["Shop.Billing"], lens: "relations", zoom: 2, camera: { frame: ["Shop.Billing"], position: [1, 2] } } as never });
    expect(s.tour.stations[0]!.scene).toEqual({ select: ["Shop.Billing"], lens: "relations", camera: { frame: ["Shop.Billing"] } });
    const a = applyTourEdit(editable({ index: 1 }), { op: "add", after: 1, scene: { select: ["Shop.Web"] }, text: "New one.", title: "Web" });
    expect(texts(a)).toEqual(["The land", "Billing", "Web", "Who uses the service", "Issuing an invoice", "Where the request starts"]);
    expect(a).toMatchObject({ index: 1, total: 6 });
    expect(applyTourEdit(editable({ index: 3 }), { op: "add", scene: {}, text: "End." }).index).toBe(3);
    expect(texts(applyTourEdit(editable(), { op: "add", scene: {}, text: "End." })).length).toBe(6);
    expect(() => applyTourEdit(editable(), { op: "add", scene: {}, text: "" })).toThrow("A station needs a text");
    let full = editable();
    while (full.tour.stations.length < 30) full = applyTourEdit(full, { op: "add", scene: {}, text: "More." });
    expect(() => applyTourEdit(full, { op: "add", scene: {}, text: "More." })).toThrow("at most 30");
    expect(applyTourEdit(editable(), { op: "tour", title: " Shop\nagain ", level: "beginner" }).tour).toMatchObject({ title: "Shop again", level: "beginner" });
    expect(() => applyTourEdit(editable(), { op: "tour", title: "  " })).toThrow("A tour needs a title.");
    expect(() => applyTourEdit(editable(), { op: "open", file: "x" })).toThrow(TourEditError);
  });
});

describe("stationSceneFromView", () => {
  it("keeps what the view shows and frames what is in view when nothing is selected", () => {
    const view = { select: ["t:a|A"], lens: "relations" as const, metric: "cyclomatic" as const, focus: { direction: "in" as const, depth: 2, rest: "dim" as const }, open: { symbol: "t:a|A", line: 3 }, marks: [{ at: "t:a|A", text: "here" }], camera: { frame: ["x"] } };
    expect(stationSceneFromView(view, ["c:a"])).toEqual({ select: ["t:a|A"], lens: "relations", metric: "cyclomatic", focus: { direction: "in", depth: 2, rest: "dim" }, open: { symbol: "t:a|A", line: 3 }, marks: [{ at: "t:a|A", text: "here" }] });
    expect(stationSceneFromView({ select: [], lens: "overview", focus: null, open: null, marks: [] }, ["c:a", "d:b"])).toEqual({ camera: { frame: ["c:a", "d:b"] } });
    expect(stationSceneFromView({ select: [], lens: "overview", focus: null, open: null, marks: [] })).toEqual({ camera: { frame: [] } });
  });
});

describe("savedByPerson", () => {
  const now = new Date("2026-11-28T10:00:00Z");
  it("marks a reviewed tour with the person as author; without the mark an edited reviewed tour is unchecked again", () => {
    const agentTour: Tour = { ...tour(), origin: "agent", author: "Claude", createdAt: "2026-11-01T00:00:00Z" };
    expect(savedByPerson(agentTour, { reviewed: true, author: " Jane ", now })).toMatchObject({ origin: "reviewed", author: "Jane", createdAt: "2026-11-01T00:00:00Z", updatedAt: "2026-11-28T10:00:00.000Z" });
    expect(savedByPerson(agentTour, { reviewed: true, now }).author).toBe("user");
    expect(savedByPerson(agentTour, { reviewed: false, author: "Jane", now })).toMatchObject({ origin: "agent", author: "Claude" });
    expect(savedByPerson({ ...tour(), origin: "reviewed", author: "Shop team" }, { reviewed: false, now })).toMatchObject({ origin: "agent", author: "Shop team" });
    expect(savedByPerson({ ...tour(), origin: "generated" }, { reviewed: false, now }).origin).toBe("generated");
    const { createdAt: _c, ...none } = tour();
    expect(savedByPerson(none, { reviewed: true, now }).createdAt).toBe("2026-11-28T10:00:00.000Z");
    expect(reviewerName("a\u0007b\nc".repeat(40)).length).toBeLessThanOrEqual(80);
  });

  it("round-trips through readTour with the same meaning and passes the schema", () => {
    const saved = savedByPerson(applyTourEdit(editable(), { op: "move", index: 4, to: 0 }).tour, { reviewed: true, author: "Jane", now });
    const json = JSON.parse(JSON.stringify(saved));
    expect(validators().tour(json)).toBe(true);
    expect(Object.keys(json)).toEqual(["schema", "title", "lang", "level", "origin", "author", "createdAt", "updatedAt", "stations"]);
    const back = readTour(json);
    expect(back.problems).toEqual([]);
    expect(back.tour).toEqual(saved);
  });

  it("orders the fields of a tour as a file shows them", () => {
    const t = tour();
    const shuffled = { stations: t.stations, author: "A", origin: t.origin, title: t.title, schema: t.schema, level: t.level, lang: t.lang } as Tour;
    expect(Object.keys(orderedTour(shuffled))).toEqual(["schema", "title", "lang", "level", "origin", "author", "stations"]);
  });
});

describe("the check of a tour file", () => {
  it("says OK, outdated with the missing names, or what reading changed", () => {
    const exists = modelRefExists(SHOP);
    expect(checkTourFile("shop", readTour(structuredClone(EXAMPLE)), exists)).toMatchObject({ name: "shop", title: "Shop in five stops", stations: 5, problems: [], outdated: [], ok: true });
    const stale = JSON.parse(JSON.stringify(EXAMPLE).replaceAll("InvoiceService", "BillingService"));
    const c = checkTourFile("stale", readTour(stale), exists);
    expect(c.ok).toBe(false);
    expect(c.outdated.map((o) => o.station)).toEqual([2, 3, 4]);
    expect(c.outdated[2]!.missing).toEqual(["Shop.Billing.BillingService", "BillingService.Issue"]);
    // Without a model only the format: the stale tour reads clean.
    expect(checkTourFile("stale", readTour(stale), null)).toMatchObject({ ok: true, outdated: [] });
    const odd = structuredClone(EXAMPLE) as { stations: { scene: Record<string, unknown> }[] };
    odd.stations[0]!.scene.zoom = 3;
    expect(checkTourFile("odd", readTour(odd), exists)).toMatchObject({ ok: false, problems: ["Station 1: scene: 1 unknown field left out."] });
    expect(checkTourFile("bad", readTour({ schema: "x" }), exists)).toMatchObject({ ok: false, title: null, stations: 0 });
  });

  it("resolves refs as the server does: types, namespaces, projects, members by ID and by Type.Member", () => {
    const exists = modelRefExists(SHOP);
    for (const ref of ["Shop.Core", "Shop.Billing", "InvoiceService", "Shop.Billing.InvoiceService", "InvoiceService.Issue", "InvoiceService.issue", "Shop.Tax.RateProvider<TRegion>"]) expect(exists(ref), ref).toBe(true);
    const member = SHOP.members![0]!.id;
    expect(exists(member)).toBe(true);
    for (const ref of ["Nothing", "InvoiceService.Nothing", "Shop.Billing.Issue"]) expect(exists(ref), ref).toBe(false);
  });

  it("takes a member ID as one overload: exactly, never another overload of that name", () => {
    const exists = modelRefExists(SHOP);
    const member = SHOP.members![0]!;
    const other = `${member.id.replace(/\(.*$/, "")}(int, int, int)`;
    expect(SHOP.members!.some((m) => m.id === other)).toBe(false);
    expect(exists(member.id)).toBe(true);
    expect(exists(other)).toBe(false);
    expect(exists(member.id.replace(".Issue(", ".issue("))).toBe(false);
    // Without member data it stays unchecked.
    expect(modelRefExists({ ...SHOP, members: [] })(other)).toBe("unchecked");
  });

  it("names members as not checked, never outdated, when the model carries no member data", () => {
    const member = SHOP.members![0]!.id;
    // An export without members (no list), and one cut short of them (an empty list, no part "members").
    const { members: _, ...rest } = SHOP;
    for (const model of [rest as Model, { ...SHOP, members: [] }]) {
      expect(hasMemberData(model)).toBe(false);
      const exists = modelRefExists(model);
      for (const ref of ["InvoiceService.Issue", "InvoiceService.Nothing", "InvoiceService.Issue(int)", member]) expect(exists(ref), ref).toBe("unchecked");
      // Types still resolve, and a member of a type that is gone is outdated.
      expect(exists("Shop.Billing.InvoiceService")).toBe(true);
      for (const ref of ["BillingService.Issue", "m:Gone|Shop.Gone.Type.Run()", "Nothing"]) expect(exists(ref), ref).toBe(false);
      const c = checkTourFile("shop", readTour(structuredClone(EXAMPLE)), exists);
      expect(c).toMatchObject({ ok: true, outdated: [] });
      expect(c.unchecked!.length).toBeGreaterThan(0);
      expect(c.unchecked!.flatMap((u) => u.members)).toContain("InvoiceService.Issue");
      // A type renamed is still outdated without member data.
      const stale = checkTourFile("stale", readTour(JSON.parse(JSON.stringify(EXAMPLE).replaceAll("InvoiceService", "BillingService"))), exists);
      expect(stale.ok).toBe(false);
      expect(stale.outdated[2]!.missing).toEqual(["Shop.Billing.BillingService", "BillingService.Issue"]);
    }
    // Members listed (or named in the parts with none) are member data: the check stays as it was.
    expect(hasMemberData(SHOP)).toBe(true);
    expect(hasMemberData({ ...SHOP, members: [], source: { ...SHOP.source, parts: ["members"] } })).toBe(true);
    expect(checkTourFile("shop", readTour(structuredClone(EXAMPLE)), modelRefExists(SHOP))).not.toHaveProperty("unchecked");
  });
});

describe("a tour a person starts in the window (tour.edit new)", () => {
  const now = new Date("2026-12-02T10:00:00Z");
  it("reads the edit as foreign data", () => {
    expect(readTourEdit({ op: "new", title: "T", scene: { select: ["A"] }, text: "x", stationTitle: "S", level: "architect", lang: "de", extra: 1 })).toEqual({ op: "new", title: "T", scene: { select: ["A"] }, text: "x", stationTitle: "S", level: "architect", lang: "de" });
    expect(readTourEdit({ op: "new", title: "T", scene: {} })).toEqual({ op: "new", title: "T", scene: {}, text: "" });
    expect(() => readTourEdit({ op: "new", title: "T", text: "x" })).toThrow("new needs the scene of the view.");
    expect(() => readTourEdit({ op: "new", title: 3, scene: {}, text: "x" })).toThrow("title must be text.");
    expect(() => readTourEdit({ op: "new", title: "T", scene: {}, text: "x", level: "expert" })).toThrow(TourEditError);
    expect(() => readTourEdit({ op: "new", title: "T", scene: {}, text: "x", lang: "German!" })).toThrow(TourEditError);
  });

  it("makes a reviewed tour of one station, and no tour without title or text", () => {
    const tour = tourByPerson({ op: "new", title: "  My\ntour ", scene: { select: ["A"], camera: { frame: ["A"] }, nonsense: 1 } as never, text: "Look here.", stationTitle: " " }, now);
    expect(tour).toEqual({ schema: "codecivitas.tour/0.1", title: "My tour", lang: "en", level: "developer", origin: "reviewed", createdAt: "2026-12-02T10:00:00.000Z", stations: [{ scene: { select: ["A"], camera: { frame: ["A"] } }, text: "Look here." }] });
    expect(tourByPerson({ op: "new", title: "T", scene: {}, text: "x", stationTitle: "Start", lang: "de", level: "beginner" }, now)).toMatchObject({ lang: "de", level: "beginner", stations: [{ title: "Start" }] });
    expect(() => tourByPerson({ op: "new", title: " ", scene: {}, text: "x" }, now)).toThrow("A tour needs a title.");
    expect(() => tourByPerson({ op: "new", title: "T", scene: {}, text: "  " }, now)).toThrow("A station needs a text: what does it explain?");
    // A save by the person then names the person, and nobody as the draft's author.
    const saved = savedByPerson(tour, { reviewed: true, author: "Jane", now });
    expect(saved).toMatchObject({ origin: "reviewed", author: "Jane" });
    expect(saved.draftedBy).toBeUndefined();
  });

  it("is no edit of the stations of a running tour", () => {
    const current: EditableTour = { tour: tourByPerson({ op: "new", title: "T", scene: {}, text: "x" }, now), branch: [false], index: 0, total: 1 };
    expect(() => applyTourEdit(current, { op: "new", title: "U", scene: {}, text: "y" })).toThrow(TourEditError);
  });
});

describe("a walk taken over as a tour (tour.edit new with more)", () => {
  const now = new Date("2026-12-02T12:00:00Z");
  const scene = (at: string) => ({ select: ["A", "B"], lens: "path" as const, path: "between" as const, focus: null, camera: { frame: [at], distance: "building" as const } });
  it("reads the further stations and the evidence as foreign data", () => {
    const edit = readTourEdit({ op: "new", title: "From A to B", scene: scene("A"), text: "Start.", stationTitle: "1. A", symbols: ["A"], more: [{ scene: scene("B"), text: "Then B.", title: "2. B", symbols: ["B", "A"], extra: 1 }], lang: "de" });
    expect(edit).toEqual({ op: "new", title: "From A to B", scene: scene("A"), text: "Start.", stationTitle: "1. A", symbols: ["A"], more: [{ scene: scene("B"), text: "Then B.", title: "2. B", symbols: ["B", "A"] }], lang: "de" });
    expect(() => readTourEdit({ op: "new", title: "T", scene: {}, text: "x", more: {} })).toThrow("more must be a list");
    expect(() => readTourEdit({ op: "new", title: "T", scene: {}, text: "x", more: [{ text: "y" }] })).toThrow("Station 2 needs the scene it shows.");
    expect(() => readTourEdit({ op: "new", title: "T", scene: {}, text: "x", more: [{ scene: {}, text: 3 }] })).toThrow("Station 2: text must be text.");
    expect(() => readTourEdit({ op: "new", title: "T", scene: {}, text: "x", symbols: "A" })).toThrow("symbols must be a list of symbol names or IDs.");
    expect(() => readTourEdit({ op: "new", title: "T", scene: {}, text: "x", more: [{ scene: {}, text: "y", symbols: [1] }] })).toThrow("Station 2: symbols must be a list");
    // At most 30 stations, the first one counted.
    const many = Array.from({ length: 30 }, () => ({ scene: {}, text: "y" }));
    expect(() => readTourEdit({ op: "new", title: "T", scene: {}, text: "x", more: many })).toThrow("A tour has at most 30 stations.");
    expect((readTourEdit({ op: "new", title: "T", scene: {}, text: "x", more: many.slice(1) }) as { more: unknown[] }).more).toHaveLength(29);
  });

  it("makes one reviewed tour of all stations in order, with scenes, titles and evidence", () => {
    const tour = tourByPerson({ op: "new", title: "From A to B", scene: scene("A"), text: "Start.", stationTitle: "1. A", symbols: ["A", " A ", "", "x\ny"], more: [{ scene: { ...scene("B"), nonsense: 1 } as never, text: "Then B.", title: "2. B", symbols: ["B", "A"] }, { scene: scene("C"), text: "Last." }], lang: "de" }, now);
    expect(tour).toEqual({
      schema: "codecivitas.tour/0.1",
      title: "From A to B",
      lang: "de",
      level: "developer",
      origin: "reviewed",
      createdAt: "2026-12-02T12:00:00.000Z",
      stations: [
        { title: "1. A", scene: scene("A"), text: "Start.", symbols: ["A"] },
        { title: "2. B", scene: scene("B"), text: "Then B.", symbols: ["B", "A"] },
        { scene: scene("C"), text: "Last." },
      ],
    });
  });

  it("refuses the whole tour when one station has no text: no half tour", () => {
    expect(() => tourByPerson({ op: "new", title: "T", scene: {}, text: "x", more: [{ scene: {}, text: "y" }, { scene: {}, text: " " }] }, now)).toThrow("Station 3 needs a text: what does it explain?");
    expect(() => tourByPerson({ op: "new", title: "T", scene: {}, text: "x", more: Array.from({ length: 30 }, () => ({ scene: {}, text: "y" })) }, now)).toThrow("at most 30 stations");
  });
});
