/**
 * The layer direction (a setting of the solution, sent to the server and shown as the status says
 * it), the new status fields `way` and `resurvey.fresh`, "used by" with its own nested types, the order of the signs
 * of the lens Unused from core, the capped arcs of the lens Relations, and the short planning line.
 */

import { readFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  architectureOf,
  buildCity,
  decodeCity,
  EMPTY_SCENE,
  encodeCity,
  hasUsage,
  PROTOCOL,
  type ResolvedScene,
  unusedBuildings,
  usageCandidates,
  type CityPackage,
  type Model,
  type ModelStatus,
  type ServerMessage,
  type ViewCapabilities,
  type ViewMessage,
} from "@codecivitas/core";
import { withLocale } from "../src/i18n/i18n.js";
import {
  LAYER_STYLE_TIMEOUT_MS,
  LayerStyleRequests,
  layerStyleLegendItem,
  layerStyleLensItem,
  layerStyleNote,
  layerStyleSection,
  type LayerStyleNote,
} from "../src/app/layer-style.js";
import { layerStyleOf, resurveyFresh, wayOf } from "../src/app/status-fields.js";
import { architectureKey, architectureLegendLine } from "../src/app/architecture.js";
import { hasInfrastructure, layersKey, layersLegendLine } from "../src/app/layers.js";
import { waitsForAgent, dataState } from "../src/ui/analysis.js";
import { surveyButtons } from "../src/app/city-actions.js";
import { usedByText } from "../src/app/window-text.js";
import { filterChips, relationTotals, type RelationsInfo } from "../src/ui/panels.js";
import { DEFAULT_UNUSED_FILTER, verdictLabels } from "../src/app/unused-verdict.js";
import { ViewApp, type ViewAppEvent } from "../src/app/view-app.js";
import type { Bridge } from "../src/bridge/types.js";
import { makeModel } from "../../core/test/model-builder.js";

const usageModel = () => JSON.parse(readFileSync(new URL("../../core/test/fixtures/notes/notes-usage-members.model.json", import.meta.url), "utf8")) as Model;

const ready = (extra: Record<string, unknown> = {}): ModelStatus => ({ state: "ready", solution: "S.sln", ...extra }) as ModelStatus;

function requests() {
  const sent: ViewMessage[] = [];
  const notes: (LayerStyleNote | undefined)[] = [];
  const timers: { run: () => void; ms: number; cancelled: boolean }[] = [];
  let id = 0;
  const r = new LayerStyleRequests(
    (m) => sent.push(m),
    () => `v${++id}`,
    (note) => notes.push(note),
    (run, ms) => {
      const t = { run, ms, cancelled: false };
      timers.push(t);
      return () => (t.cancelled = true);
    },
  );
  const fire = () => timers.filter((t) => !t.cancelled).forEach((t) => t.run());
  return { r, sent, notes, timers, fire };
}

describe("the layer direction: request and answer", () => {
  it("reads the status tolerantly: absent and unknown values are auto", () => {
    expect(layerStyleOf(ready())).toBe("auto");
    expect(layerStyleOf(ready({ layerStyle: "clean" }))).toBe("clean");
    expect(layerStyleOf(ready({ layerStyle: "classic" }))).toBe("classic");
    expect(layerStyleOf(ready({ layerStyle: "onion" }))).toBe("auto");
  });

  it("sends the message of the contract with a requestId, and waits for a status that carries the style", () => {
    const { r, sent, notes } = requests();
    expect(r.choose("clean", ready())).toBe(true);
    // The message the server gets: exactly the contract.
    expect(sent).toEqual([{ type: "layerStyle", requestId: "v1", style: "clean" }]);
    expect(r.asking).toBe("clean");
    // Locked while it waits.
    expect(r.choose("classic", ready())).toBe(false);
    expect(sent).toHaveLength(1);
    // Another status without the style does not answer it.
    r.statusChanged(ready({ counts: { projects: 1, types: 1, members: 0, edges: 0 } }));
    expect(r.asking).toBe("clean");
    r.statusChanged(ready({ layerStyle: "clean" }));
    expect(r.asking).toBeNull();
    expect(notes.at(-1)).toEqual({ kind: "set", style: "clean", text: "Layer direction: Clean." });
  });

  it("sends nothing for the style the server holds already", () => {
    const { r, sent } = requests();
    expect(r.choose("auto", ready())).toBe(false);
    expect(r.choose("clean", ready({ layerStyle: "clean" }))).toBe(false);
    expect(sent).toEqual([]);
    // Back to auto: answered by a status without the field.
    expect(r.choose("auto", ready({ layerStyle: "clean" }))).toBe(true);
    r.statusChanged(ready());
    expect(r.asking).toBeNull();
  });

  it("says a refusal in its own words, by its code", () => {
    const { r, notes } = requests();
    r.choose("classic", ready());
    expect(r.receive({ type: "error", requestId: "zz", code: "invalid", message: "" })).toBe(false);
    expect(r.receive({ type: "error", requestId: "v1", code: "invalid", message: "unknown style" })).toBe(true);
    expect(notes.at(-1)).toMatchObject({ kind: "refused", code: "invalid", text: "The server does not know this layer direction; it stays Auto." });
    expect(r.asking).toBeNull();
    r.choose("classic", ready());
    r.receive({ type: "error", requestId: "v2", code: "no-model", message: "No model is shown." });
    expect(notes.at(-1)!.text).toBe("There is no solution to set the layer direction for.");
    withLocale("de", () => {
      r.choose("clean", ready());
      r.receive({ type: "error", requestId: "v3", code: "invalid", message: "" });
      expect(notes.at(-1)!.text).toBe("Der Server kennt diese Schichtenrichtung nicht; sie bleibt Automatisch.");
    });
  });

  it("an older server never answers: after 10 s the choice is free again and the window says why", () => {
    const { r, notes, timers, fire } = requests();
    r.choose("clean", ready());
    expect(timers[0]!.ms).toBe(LAYER_STYLE_TIMEOUT_MS);
    expect(LAYER_STYLE_TIMEOUT_MS).toBe(10_000);
    fire();
    expect(r.asking).toBeNull();
    expect(notes.at(-1)).toMatchObject({ kind: "noAnswer", style: "clean" });
    expect(notes.at(-1)!.text).toBe("The server did not answer; it may be older and not know the layer direction yet. It stays Auto.");
    // A status answer cancels the timer.
    r.choose("classic", ready());
    r.statusChanged(ready({ layerStyle: "classic" }));
    expect(timers[1]!.cancelled).toBe(true);
  });
});

describe("the layer direction in Settings and the lenses", () => {
  it("checks the server's value, never the pick, and locks while asking", () => {
    const s = layerStyleSection(ready({ layerStyle: "classic" }), null);
    expect(s.title).toBe("Layer direction");
    expect(s.choices.map((c) => [c.label, c.on, c.disabled])).toEqual([
      ["Auto", false, false],
      ["Clean", false, false],
      ["Classic", true, false],
    ]);
    expect(s.choices[1]!.line).toBe("Infrastructure is outside: a relation from Application or Domain to Infrastructure is a breach.");
    // Asked for clean, the server still says auto: auto stays checked, all locked.
    const asking = layerStyleSection(ready(), "clean");
    expect(asking.choices.find((c) => c.on)!.style).toBe("auto");
    expect(asking.choices.every((c) => c.disabled)).toBe(true);
    expect(asking.note).toBe("Setting the layer direction …");
    // No solution: nothing to set.
    expect(layerStyleSection({ state: "none", solution: null }, null).choices.every((c) => c.disabled)).toBe(true);
    withLocale("de", () => {
      const de = layerStyleSection(ready(), null);
      expect(de.title).toBe("Schichtenrichtung");
      expect(de.choices.map((c) => c.label)).toEqual(["Automatisch", "Clean", "Klassisch"]);
      expect(de.choices[2]!.line).toBe("Infrastructure liegt unten: Eine Beziehung von Infrastructure zu Application oder Domain ist ein Verstoß.");
    });
  });

  it("names a direction other than auto in the legend line; auto only quietly in the whole legend", () => {
    expect(layerStyleLegendItem("auto")).toBeNull();
    expect(layerStyleLegendItem("clean")!.line).toBe("Clean: Infrastructure outside");
    expect(layerStyleNote("auto")).toMatch(/set it in Settings\.$/);
    expect(layerStyleLensItem("auto")).toEqual({ title: "Layer direction: Auto", sub: "Infrastructure without a direction: set it in Settings" });
    withLocale("de", () => {
      expect(layerStyleLegendItem("classic")!.line).toBe("Klassisch: Infrastructure unten");
      expect(layerStyleLensItem("auto").sub).toBe("Infrastructure ohne Richtung: in den Einstellungen festlegen");
    });
  });

  it("the lenses Architecture and Layers say the direction of a city with Infrastructure", () => {
    const model = makeModel(
      [{ name: "Shop.Domain" }, { name: "Shop.Infrastructure" }, { name: "Shop.Application" }],
      [
        { project: "Shop.Domain", ns: "Shop.Domain", name: "Order" },
        { project: "Shop.Infrastructure", ns: "Shop.Infrastructure", name: "OrderStore" },
        { project: "Shop.Application", ns: "Shop.Application", name: "OrderService" },
      ],
      [
        ["Shop.Application|Shop.Application.OrderService", "Shop.Domain|Shop.Domain.Order", "use", 2],
        ["Shop.Infrastructure|Shop.Infrastructure.OrderStore", "Shop.Domain|Shop.Domain.Order", "use", 2],
      ],
    );
    const city: CityPackage = decodeCity(JSON.parse(JSON.stringify(encodeCity(buildCity(model as Model).city))));
    expect(hasInfrastructure(city)).toBe(true);
    const r = architectureOf(city)!;
    expect(architectureLegendLine(city, r, "auto").some((i) => i.line?.includes("Infrastructure"))).toBe(false);
    expect(architectureLegendLine(city, r, "clean").at(-1)).toEqual({ swatch: "none", text: layerStyleNote("clean"), line: "Clean: Infrastructure outside" });
    // Auto: the item "Layer direction" in the panel says it; the legend below it does not say it twice.
    expect(architectureKey(city, r, undefined, "auto").notes).not.toContain(layerStyleNote("auto"));
    expect(layersKey(city, "layer", false, "auto").notes).not.toContain(layerStyleNote("auto"));
    expect(architectureKey(city, r, undefined, "classic").notes).toContain(layerStyleNote("classic"));
    expect(layersLegendLine(city, "layer", false, "classic").at(-1)!.line).toBe("Classic: Infrastructure at the bottom");
    expect(layersLegendLine(city, "layer", false, "auto").some((i) => i.line?.includes("Infrastructure"))).toBe(false);
    expect(layersKey(city, "layer", false, "clean").notes).toContain(layerStyleNote("clean"));
    // A city without Infrastructure has nothing to say about it.
    const plain = buildCity(makeModel([{ name: "Shop.Domain" }, { name: "Shop.Web" }], [{ project: "Shop.Domain", ns: "Shop.Domain", name: "A" }, { project: "Shop.Web", ns: "Shop.Web", name: "B" }], [["Shop.Web|Shop.Web.B", "Shop.Domain|Shop.Domain.A", "use", 1]])).city;
    expect(hasInfrastructure(plain)).toBe(false);
    expect(layersLegendLine(plain, "layer", false, "clean").some((i) => i.line?.includes("Infrastructure"))).toBe(false);
  });
});

describe("new fields of the status", () => {
  it("way: the field wins over the status text; without it the text decides as before", () => {
    const waiting = { state: "waiting" as const, solution: "S.sln", message: "waiting for the model file" };
    expect(waitsForAgent(waiting)).toBe(true);
    expect(waitsForAgent({ ...waiting, way: "provider" } as ModelStatus)).toBe(false);
    expect(waitsForAgent({ state: "waiting", solution: "S.sln", message: "starting the analysis", way: "agent" } as ModelStatus)).toBe(true);
    expect(waitsForAgent({ state: "ready", solution: "S.sln", way: "agent" } as ModelStatus)).toBe(false);
    expect(wayOf({ state: "ready", solution: null, way: "x" } as unknown as ModelStatus)).toBeUndefined();
    expect(dataState({ state: "waiting", solution: "S.sln", way: "agent" } as ModelStatus, null, null, 0).text).toBe("waiting for your agent");
  });

  it("resurvey.fresh: the button says ahead that the city is fresh already, in both languages", () => {
    const idle = { asking: () => false };
    const fresh = ready({ resurvey: { fresh: true } });
    expect(resurveyFresh(fresh)).toBe(true);
    expect(surveyButtons(fresh, idle).survey).toMatchObject({ disabled: true, suggested: false, fresh: true, title: "The city is laid out fresh already: surveying anew would move nothing." });
    withLocale("de", () => expect(surveyButtons(fresh, idle).survey!.title).toBe("Die Stadt ist schon frisch angelegt: Neu vermessen würde nichts bewegen."));
    // Undo still wins, and a city not ready says that first.
    const undo = { kind: "resurvey" as const, at: "2026-11-27T13:05:00.000Z", moved: 1, buildings: 1, before: { width: 1, depth: 1 }, after: { width: 1, depth: 1 } };
    expect(surveyButtons(ready({ resurvey: { fresh: true, undo } }), idle).undo).not.toBeNull();
    expect(surveyButtons({ state: "loading", solution: "S.sln", resurvey: { fresh: true } } as ModelStatus, idle).survey?.fresh).toBeUndefined();
    expect(surveyButtons(ready(), idle).survey?.fresh).toBeUndefined();
  });
});

describe("used by and the counts in the view", () => {
  it("used by: its own nested types apart, as look says it", () => {
    const counts = { incoming: 1066, outgoing: 271, dependents: { types: 103, tests: 244, nested: { types: 51, tests: 0 } } };
    expect(usedByText(counts).text).toBe("used by 52 types (+244 types in tests), besides its own 51 nested types · 271 relations out");
    expect(usedByText(counts).title).toMatch(/Its own nested types are counted apart/);
    withLocale("de", () => expect(usedByText(counts).text).toBe("benutzt von 52 Typen (+244 Typen in Tests), dazu seine 51 eigenen geschachtelten Typen · 271 Beziehungen hinaus"));
    expect(usedByText({ incoming: 3, outgoing: 0, dependents: { types: 1, tests: 0, nested: { types: 1, tests: 0 } } }).text).toBe("used only by its own nested type · 0 relations out");
    expect(usedByText({ incoming: 3, outgoing: 1, dependents: { types: 4, tests: 2, nested: { types: 1, tests: 1 } } }).text).toBe("used by 3 types (+1 type in tests), besides its own 2 nested types · 1 relation out");
    // Without `nested` as before.
    expect(usedByText({ incoming: 3, outgoing: 1, dependents: { types: 1, tests: 0 } }).text).toBe("used by 1 type · 1 relation out");
  });

  it("the filter bar counts as the card does, else it names arcs, and says so when capped", () => {
    const scene: ResolvedScene = { ...EMPTY_SCENE, lens: "relations", select: ["t:x"], focus: { direction: "both", depth: 1, rest: "dim" } };
    const info: RelationsInfo = { mode: "focus", collapse: "city", truncated: true, shown: 110, pending: false, incoming: 26, outgoing: 84 };
    const totals = relationTotals({ incoming: 1066, outgoing: 271, dependents: { types: 103, tests: 244, nested: { types: 51, tests: 0 } } });
    expect(totals).toEqual({ types: 52, tests: 244, outgoing: 271 });
    expect(relationTotals({ incoming: 3, outgoing: 1 })).toBeUndefined();
    const all = filterChips(scene, { ...info, totals }, () => "SymbolGraphService").map((c) => c.text);
    expect(all).toContain("used by 52 types (+244 types in tests) · 271 relations out");
    expect(all.at(-1)).toBe("Shown: the nearest and strongest relations; the counts are all of them.");
    // Without the counts of all (no details yet, several selected): the arcs drawn, and the short form.
    const drawn = filterChips(scene, info, () => "SymbolGraphService").map((c) => c.text);
    expect(drawn).toContain("26 arcs in · 84 arcs out");
    expect(drawn.at(-1)).toBe("only the nearest and strongest shown");
    withLocale("de", () => expect(filterChips(scene, { ...info, totals }, () => "S").at(-1)!.text).toBe("Gezeigt: die nächsten und stärksten Beziehungen; die Zahlen umfassen alle."));
    // Not capped: still the counts of the card, the arcs (which may be grouped) only in the tooltip.
    const whole = filterChips(scene, { ...info, truncated: false, totals }, () => "S");
    expect(whole.map((c) => c.text)).toContain("used by 52 types (+244 types in tests) · 271 relations out");
    expect(whole[1]!.title).toContain("Drawn now: 26 in, 84 out.");
    // Narrowed to some kinds of relations the card's counts would not hold: arcs.
    const narrowed = filterChips({ ...scene, focus: { ...scene.focus!, kinds: ["call"] } }, { ...info, totals }, () => "S");
    expect(narrowed.map((c) => c.text)).toContain("26 arcs in · 84 arcs out");
    // Arcs on their way: no "0".
    const waiting = filterChips(scene, { ...info, pending: true, truncated: false, incoming: 0, outgoing: 0 }, () => "S").map((c) => c.text);
    expect(waiting).toContain("counting …");
  });

  it("the signs of the lens Unused come in core's order (unusedBuildings)", () => {
    const city = buildCity(usageModel()).city;
    expect(hasUsage(city)).toBe(true);
    const labels = verdictLabels(city, DEFAULT_UNUSED_FILTER, undefined, 50);
    const order = unusedBuildings(city, usageCandidates(city)).slice(0, 50).map((b) => b.node);
    expect(labels.map((l) => l.node)).toEqual(order);
  });
});

// --- the whole window logic against a server stub -------------------------------------------------------------

class StubBridge implements Bridge {
  readonly capabilities: ViewCapabilities = { host: "window", webgl: true, toolCalls: false, speech: false };
  sent: ViewMessage[] = [];
  private handlers: ((m: ServerMessage) => void)[] = [];
  connect() {
    return Promise.resolve();
  }
  send(m: ViewMessage) {
    this.sent.push(m);
  }
  onMessage(h: (m: ServerMessage) => void) {
    this.handlers.push(h);
    return () => {};
  }
  onConnectionChange() {
    return () => {};
  }
  close() {}
  receive(m: ServerMessage) {
    this.handlers.forEach((h) => h(m));
  }
}

describe("ViewApp: the layer direction against a server stub", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  const start = () => {
    const bridge = new StubBridge();
    const renderer = new Proxy({}, { get: (_t, key) => (key === "stats" ? () => ({}) : key === "mode" ? { mode: "3d", detail: 3 } : () => undefined) });
    const app = new ViewApp(bridge, renderer as never, {});
    void app.start();
    bridge.receive({ type: "hello", protocol: PROTOCOL, serverVersion: "test", viewId: "v1", generation: 1 });
    bridge.receive({ type: "model.status", status: ready() });
    const events: ViewAppEvent[] = [];
    app.subscribe((e) => events.push(e));
    return { bridge, app, events };
  };

  it("a server that knows it: the message goes out, the shown value follows the status", () => {
    const { bridge, app, events } = start();
    expect(app.layerStyle).toBe("auto");
    expect(app.layerStyles.choose("clean", app.status)).toBe(true);
    const asked = bridge.sent.at(-1) as unknown as { type: string; requestId: string; style: string };
    expect(asked).toEqual({ type: "layerStyle", requestId: expect.stringMatching(/^v/), style: "clean" });
    // The pick alone changes nothing that is shown.
    expect(app.layerStyle).toBe("auto");
    bridge.receive({ type: "model.status", status: ready({ layerStyle: "clean" }) });
    expect(app.layerStyle).toBe("clean");
    expect(app.layerStyles.asking).toBeNull();
    expect(events.find((e) => e.type === "layerStyle")).toMatchObject({ note: { kind: "set", style: "clean" } });
    // Another window set it back: this one follows.
    bridge.receive({ type: "model.status", status: ready() });
    expect(app.layerStyle).toBe("auto");
  });

  it("an older server stays silent: after 10 s the window says so and shows what the status says", () => {
    const { app, events } = start();
    app.layerStyles.choose("classic", app.status);
    vi.advanceTimersByTime(9_999);
    expect(app.layerStyles.asking).toBe("classic");
    vi.advanceTimersByTime(1);
    expect(app.layerStyles.asking).toBeNull();
    expect(app.layerStyle).toBe("auto");
    expect(events.find((e) => e.type === "layerStyle")).toMatchObject({ note: { kind: "noAnswer" } });
  });

  it("a refusal reaches the window as a note, not as a general error", () => {
    const { bridge, app, events } = start();
    app.layerStyles.choose("clean", app.status);
    const asked = bridge.sent.at(-1) as unknown as { requestId: string };
    bridge.receive({ type: "error", requestId: asked.requestId, code: "no-model", message: "No model is shown." });
    expect(events.filter((e) => e.type === "error")).toHaveLength(0);
    expect(events.find((e) => e.type === "layerStyle")).toMatchObject({ note: { kind: "refused", code: "no-model" } });
  });
});

