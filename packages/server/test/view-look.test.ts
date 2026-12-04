/**
 * What `look` and `show` say about the window: what is in view after a camera request of the agent,
 * names told apart, the 2D map, the lens Relations, a code panel on a file that is gone, the
 * card's "used by" and a type that is itself a root and reached from a gate.
 */
import { afterEach, describe, expect, it } from "vitest";
import { impactOf, NodeKind, type CityPackage, type Model, type ResolvedScene } from "@codecivitas/core";
import { CodeCivitasServer } from "../src/app.js";
import { readViewState } from "../src/hub.js";
import { complexityLook, pathLook } from "../src/lens-look.js";
import { ModelStore } from "../src/store.js";
import { distinctNames, inViewLine, mapLine, relationsLook } from "../src/view-look.js";
import { FakeView, shopModel, shopWorkspace } from "./fixtures.js";

const cleanup: (() => unknown)[] = [];
afterEach(async () => {
  for (const c of cleanup.splice(0).reverse()) await c();
});

const SERVICE = "t:Shop.Core|Shop.Billing.InvoiceService";
const INVOICE = "t:Shop.Core|Shop.Billing.Invoice";
const CONTROLLER = "t:Shop.Web|Shop.Web.Controllers.InvoiceController";
const PROGRAM = "t:Shop.Web|Shop.Web.Program";
const scene = (s: Partial<ResolvedScene> = {}): ResolvedScene => ({ select: [], lens: "overview", focus: null, camera: null, open: null, marks: [], ...s });

async function opened() {
  const ws = shopWorkspace();
  const app = new CodeCivitasServer({ home: ws.home, openBrowser: false, sources: false, chronicle: false, lotWorker: false, compareWorker: false });
  cleanup.push(() => app.close());
  const { url } = await app.open(ws.modelPath);
  const view = await FakeView.connect(url);
  cleanup.push(() => view.close());
  await view.next("city", (m) => m.city.stage === "full");
  return { app, view, ws };
}

const state = (view: FakeView, app: CodeCivitasServer, extra: Record<string, unknown> = {}) =>
  view.send({ type: "state", state: { scene: app.hub.scene, userActiveAt: 0, lastActions: [], inView: [], ...extra } } as never);

const settle = () => new Promise((r) => setTimeout(r, 60));

describe("the window's state as the server reads it", () => {
  it("takes the reason of the 2D map and what the lens Relations draws, bounded, and nothing else", () => {
    const s = readViewState({ scene: scene(), userActiveAt: 0, lastActions: [], inView: [], mapView: true, map2d: "no-webgl", relations: { incoming: 3, outgoing: 2, truncated: true, collapse: "district", x: 1 } });
    expect(s).toMatchObject({ mapView: true, map2d: "no-webgl", relations: { incoming: 3, outgoing: 2, truncated: true, collapse: "district" } });
    expect(s!.relations).not.toHaveProperty("x");
    const bad = readViewState({ scene: scene(), userActiveAt: 0, lastActions: [], inView: [], map2d: "no webgl <b>", relations: { incoming: -1, outgoing: 2, collapse: "street" } });
    expect(bad).not.toHaveProperty("map2d");
    expect(bad).not.toHaveProperty("relations");
  });

  it("takes the special places the window draws: a few names, bounded", () => {
    const base = { scene: scene(), userActiveAt: 0, lastActions: [], inView: [] };
    expect(readViewState(base)).not.toHaveProperty("specialPlaces");
    expect(readViewState({ ...base, specialPlaces: [] })!.specialPlaces).toEqual([]);
    expect(readViewState({ ...base, specialPlaces: ["circus:p:Shop.Demo", 7, "", { x: 1 }, "lighthouse:Serilog"] })!.specialPlaces).toEqual(["circus:p:Shop.Demo", "lighthouse:Serilog"]);
    // Of those, the ones out of sight for now: kept when named, absent when empty or not a list.
    expect(readViewState({ ...base, specialHidden: ["market:p:Shop.Core", 3, ""] })!.specialHidden).toEqual(["market:p:Shop.Core"]);
    expect(readViewState({ ...base, specialHidden: [] })).not.toHaveProperty("specialHidden");
    expect(readViewState({ ...base, specialHidden: "market:p:Shop.Core" })).not.toHaveProperty("specialHidden");
    expect(readViewState({ ...base, specialPlaces: Array.from({ length: 500 }, (_, k) => "circus:p:" + k) })!.specialPlaces).toHaveLength(16);
    expect(readViewState({ ...base, specialPlaces: "circus" })).not.toHaveProperty("specialPlaces");
  });

  it("takes the car parks the window draws: a number and a few names, bounded", () => {
    const base = { scene: scene(), userActiveAt: 0, lastActions: [], inView: [] };
    expect(readViewState(base)).not.toHaveProperty("carParks");
    expect(readViewState({ ...base, carParks: { drawn: 3, missing: [] } })!.carParks).toEqual({ drawn: 3, missing: [] });
    expect(readViewState({ ...base, carParks: { drawn: 2, missing: ["p:Shop.Core", 7, "", { x: 1 }, "p:Shop.Data"], x: 1 } })!.carParks).toEqual({ drawn: 2, missing: ["p:Shop.Core", "p:Shop.Data"] });
    expect(readViewState({ ...base, carParks: { drawn: 0, missing: Array.from({ length: 500 }, (_, k) => "p:" + k) } })!.carParks!.missing).toHaveLength(32);
    // No list is no car park left out; no number, or one that is none, is no report.
    expect(readViewState({ ...base, carParks: { drawn: 4 } })!.carParks).toEqual({ drawn: 4, missing: [] });
    for (const bad of [{ missing: [] }, { drawn: -1, missing: [] }, { drawn: 1.5, missing: [] }, { drawn: "3", missing: [] }, { drawn: 1e9, missing: [] }, [3], "3", 3]) {
      expect(readViewState({ ...base, carParks: bad })).not.toHaveProperty("carParks");
    }
  });
});

describe("names as the agent writes them, and one pair once", () => {
  it("selects a member written as Type.Member", async () => {
    const { app } = await opened();
    const r = await app.show({ select: ["InvoiceService.Issue"] } as never);
    expect(r.text).not.toContain("not found");
    expect(app.hub.scene.select).toEqual([expect.stringMatching(/^m:Shop\.Core\|Shop\.Billing\.InvoiceService\.Issue/)]);
  });

  it("names a pair of cities once in the lens Relations without a selection, with the relations of every kind", () => {
    const arcs = [
      { from: "p:A", to: "p:B", kind: "call", count: 10, edges: 6, uncertain: false, distance: 0 },
      { from: "p:A", to: "p:C", kind: "call", count: 9, edges: 5, uncertain: false, distance: 0 },
      { from: "p:A", to: "p:B", kind: "inherit", count: 3, edges: 2, uncertain: false, distance: 0 },
    ];
    const store = { arcs: () => ({ arcs, truncated: false, groups: [] }), label: (id: string) => id.slice(2) } as unknown as ModelStore;
    expect(relationsLook(store, { select: [], focus: null }, null)).toEqual(["Relations: no selection, so the window shows the main connections between cities: A → B (8 relations); A → C (5 relations)."]);
  });
});

describe("look on the window", () => {
  it("says on the 2D map why it shows and what it leaves out", () => {
    const base = { scene: scene(), userActiveAt: 0, lastActions: [], inView: [] };
    expect(mapLine({ ...base, mapView: true, map2d: "no-webgl" })).toBe("View: 2D map instead of the 3D city (no GPU drawing: WebGL 2 could not start here); heights, floors and tilt are not shown, and camera requests are carried out from above.");
    expect(mapLine({ ...base, mapView: true, map2d: "chosen" })).toContain("(no GPU drawing: chosen in the settings)");
    expect(mapLine({ ...base, mapView: true })).toBe("View: map from above (2D, north up). A camera request switches back to the 3D city.");
    expect(mapLine(base)).toBeNull();
  });

  it("marks what is in view as from before a camera request the window has not reported on", async () => {
    const { app, view } = await opened();
    state(view, app, { inView: ["p:Shop.Web"] });
    await settle();
    expect((await app.look()).text).toContain("In view: Shop.Web");
    // The agent flies the camera: the window confirms, but reports its view only with the next move of the user.
    expect((await app.show({ camera: { frame: ["InvoiceService"] } })).confirmed).toBe(true);
    const after = (await app.look()).text;
    expect(after).toMatch(/In view: as your camera request \d+s ago framed it \(InvoiceService\); the window reports its view again after the next move of the user\./);
    expect(after).not.toContain("In view: Shop.Web");
    // The user moves: the window's report is new again.
    state(view, app, { inView: ["p:Shop.Core"], lastActions: [{ at: Date.now(), action: "camera" }] });
    await settle();
    expect((await app.look()).text).toContain("In view: Shop.Core");
  });

  it("tells a city and its root namespace of the same name apart, and other doubles by ID", () => {
    const city = { kind: [NodeKind.Land, NodeKind.City, NodeKind.District, NodeKind.City, NodeKind.District], parent: [-1, 0, 1, 0, 3] } as unknown as CityPackage;
    const ids = ["p:App", "~n:App|App", "p:Lib", "~n:Lib|Services"];
    const labels: Record<string, string> = { "p:App": "App", "~n:App|App": "App", "p:Lib": "Services", "~n:Lib|Services": "Services" };
    const nodes = new Map(ids.map((id, i) => [id, i + 1]));
    // p:Lib's district "Services" lies below p:Lib, yet the city is named Lib here: a double that is not its root.
    labels["p:Lib"] = "Lib";
    const store = { label: (id: string) => labels[id]!, nodeOf: nodes, city };
    expect(distinctNames(store, ids)).toEqual(["App (city and its root namespace)", "Lib", "Services"]);
    const twice = { label: () => "Services", nodeOf: new Map([["~n:A|Services", 2], ["~n:B|Services", 4]]), city };
    expect(distinctNames(twice, ["~n:A|Services", "~n:B|Services"])).toEqual(["Services = ~n:A|Services", "Services = ~n:B|Services"]);
    // Without a report since the camera request: the frame, by name.
    expect(inViewLine(store, { scene: scene(), userActiveAt: 0, lastActions: [], inView: ["p:App"] }, 1000, { at: 2000, frame: [] }, 4000)).toBe("In view: as your camera request 2s ago framed it (the whole solution); the window reports its view again after the next move of the user.");
  });

  it("says in the lens Relations what is related and what the window draws", async () => {
    const { app, view } = await opened();
    const shown = await app.show({ select: ["InvoiceService"], lens: "relations" });
    expect(shown.text).toContain("Visible: 2 incoming, 1 outgoing relations.");
    const look = (await app.look()).text;
    expect(look).toMatch(/Relations of InvoiceService \(both directions, depth 1\): used by \d+ types?.*, \d+ code locations?; uses \d+ types?, \d+ code locations?\./);
    expect(look).toMatch(/Strongest: [←→] /);
    expect(look).toContain("The window draws 2 incoming and 1 outgoing relations (as it confirmed your last scene).");

    // The user changes the focus: the answer to the agent's scene is not the scene any more.
    state(view, app, { scene: { ...app.hub.scene, focus: { direction: "in", depth: 2, rest: "dim" } } });
    await settle();
    const own = (await app.look()).text;
    expect(own).toMatch(/Relations of InvoiceService \(who uses it, depth 2\): used by /);
    expect(own).not.toContain("The window draws");
    // A window that reports what it draws.
    state(view, app, { scene: app.hub.scene, relations: { incoming: 4, outgoing: 0, collapse: "district" } });
    await settle();
    expect((await app.look()).text).toContain("The window draws 4 incoming and 0 outgoing relations; far ends grouped by district.");

    // Without a selection: the main connections between cities.
    state(view, app, { scene: { ...app.hub.scene, select: [] } });
    await settle();
    expect((await app.look()).text).toMatch(/Relations: no selection, so the window shows the main connections between cities: \S+ → \S+ \(\d+ relations?\)/);
  });

  it("does not report a code panel on a file that is gone as confirmed", async () => {
    const { app } = await opened();
    // The workspace has InvoiceService.cs only; Invoice.cs is not on disk.
    const gone = await app.show({ open: { symbol: "Invoice" } });
    expect(gone.text).toContain(`Code panel: Invoice = ${INVOICE}, src/Shop.Core/Billing/Invoice.cs:`);
    expect(gone.text).toContain("its file is not on disk any more (renamed, moved or deleted after the analysis), so the panel shows no source.");
    expect(gone.text).toContain("Confirmed after 0.3 s, except the code panel: it shows no source.");
    expect((await app.look()).text).toContain("so the panel shows no source");
    const there = await app.show({ open: { symbol: "InvoiceService" } });
    expect(there.text).not.toContain("not on disk");
    expect(there.text).toMatch(/Confirmed after 0\.3 s\.$/);
  });
});

describe("the card's used by", () => {
  it("counts the buildings that refer to a type as Impact counts its direct stage, tests apart", () => {
    const store = new ModelStore(shopModel(), null);
    for (const id of [SERVICE, INVOICE, CONTROLLER]) {
      const d = store.details(id).counts;
      const r = impactOf(store.city, [id]);
      const direct = (k: "types" | "tests") => {
        let n = 0;
        for (let i = 0; i < store.city.nodeCount; i++) {
          if (r.stage[i] !== 1 || store.city.kind[i] !== NodeKind.Building) continue;
          const test = r.bits[i]! & 2;
          if ((k === "tests") === (test !== 0)) n++;
        }
        return n;
      };
      expect(d.dependents).toEqual({ types: direct("types"), tests: direct("tests") });
      expect(d.incoming).toBeGreaterThanOrEqual(d.dependents!.types + d.dependents!.tests);
    }
    // A type that some test uses counts it apart.
    const tested = [SERVICE, INVOICE, CONTROLLER].map((id) => store.details(id).counts.dependents!.tests);
    expect(tested.some((n) => n > 0)).toBe(true);
  });
});

describe("a type that is itself a root and reached from a gate", () => {
  it("says it once, with where it comes from", () => {
    const model: Model = shopModel();
    model.edges.push({ from: PROGRAM, to: CONTROLLER, kind: "call", count: 1 });
    const store = new ModelStore(model, null);
    const line = pathLook(store.city, [CONTROLLER], null, null, (id) => store.label(id))[0]!;
    expect(line.match(/it is itself/g)).toHaveLength(1);
    expect(line).toMatch(/^Path to InvoiceController = \S+ from the gates: it is itself a request gate \(certain role[^)]*\); 1 step from the entry point Program; /);
  });

  it("names a station's district only when it is not named like its city", () => {
    const model: Model = shopModel();
    model.edges.push({ from: PROGRAM, to: CONTROLLER, kind: "call", count: 1 });
    const store = new ModelStore(model, null);
    // The way between two types: Program lies in the root namespace of Shop.Web, the district named like the city.
    const text = pathLook(store.city, [PROGRAM, SERVICE], null, null, (id) => store.label(id)).join("\n");
    expect(text).not.toMatch(/\(([^ ›()]+) › \1\)/);
    expect(text).toContain(`Program = ${PROGRAM} (Shop.Web);`);
    expect(text).toContain(`InvoiceController = ${CONTROLLER} (Shop.Web › Controllers)`);
  });
});

describe("rankings and the tests (as the window's lists say it)", () => {
  const label = (store: ModelStore) => (id: string) => store.label(id);

  it("says outside tests only when the solution has rated tests", () => {
    const withTests = new ModelStore(shopModel(), null);
    expect(complexityLook(withTests.city, "lines", label(withTests)).join("\n")).toMatch(/Most lines outside tests: InvoiceService/);
    const model = shopModel();
    for (const p of model.projects) p.isTest = false;
    const none = new ModelStore(model, null);
    const text = complexityLook(none.city, "lines", label(none)).join("\n");
    expect(text).not.toContain("outside tests");
    expect(text).toMatch(/Most lines: InvoiceService/);
  });

  it("ranks the tests when nothing outside them is rated", () => {
    const model = shopModel();
    const tests = new Set(model.projects.filter((p) => p.isTest).map((p) => p.id));
    for (const t of model.types) if (!tests.has(t.project)) delete (t.metrics as Record<string, unknown>).complexity;
    const store = new ModelStore(model, null);
    const text = complexityLook(store.city, "complexity", label(store)).join("\n");
    expect(text).toMatch(/Most complex in tests \(nothing outside them is rated\): InvoiceServiceTests = /);
    expect(text).not.toContain("left out of the rankings above");
  });
});
