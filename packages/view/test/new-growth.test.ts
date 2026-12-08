import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  buildCity,
  chronicleOf,
  cityChanges,
  compareModels,
  comparisonIndex,
  followPlan,
  NodeKind,
  printOf,
  type ChronicleInfo,
  type CityChanges,
  type CityPackage,
  type Model,
} from "@codecivitas/core";
import { STANDS } from "../src/render/growth.js";
import type { FrameRequest } from "../src/render/types.js";
import { withLocale } from "../src/i18n/i18n.js";
import { localTime } from "../src/ui/changes-line.js";
import {
  growthChoices,
  isGrowthPeriod,
  NEW_FIRST_START,
  NEW_LIT_AFTER_MS,
  NEW_LIT_STILL_MS,
  NEW_RISE_SECONDS,
  NEW_SPREAD_SECONDS,
  newBuildingsOf,
  newGrowthBlocked,
  newGrowthButton,
  newGrowthCommand,
  NewGrowth,
  newGrowthPlan,
  newGrowthText,
  type NewBuildings,
  type NewGrowthDriver,
} from "../src/app/new-growth.js";

// "Grown anew" (12 No. 13): which buildings rise again, from which data, with which words, and how a run drives the
// renderer. The renderer is a stand-in here; `flat-new-growth.test.ts` runs the 2D map, `window-shell-new-growth`
// the whole window against a server.

const before = JSON.parse(readFileSync(new URL("../../../schema/examples/shop.model.json", import.meta.url), "utf8")) as Model;
const SINCE = "2026-12-07T16:40:00.000Z";
const P = "t:Shop.Core|";

/** Renames a type with everything that names it. */
function rename(m: Model, from: string, to: string): void {
  const t = m.types.find((x) => x.id === from)!;
  const name = to.slice(to.lastIndexOf(".") + 1);
  Object.assign(t, { id: `${P}${to}`, name, qualifiedName: to });
  for (const e of m.edges) {
    if (e.from === from) e.from = t.id;
    if (e.to === from) e.to = t.id;
  }
  for (const x of m.members ?? []) if (x.type === from) Object.assign(x, { type: t.id, id: x.id.replace(from.slice(2), t.id.slice(2)) });
}

/**
 * The shop of the next analysis: two new classes, the enum renamed, the store moved to the district Shop.Tax, the
 * service changed, the line struct gone.
 */
function nextAnalysis(): Model {
  const after = structuredClone(before);
  rename(after, `${P}Shop.Billing.InvoiceState`, "Shop.Billing.InvoiceStatus");
  const store = after.types.find((t) => t.name === "IInvoiceStore")!;
  const storeOld = store.id;
  Object.assign(store, { id: `${P}Shop.Tax.IInvoiceStore`, ns: "Shop.Tax", qualifiedName: "Shop.Tax.IInvoiceStore" });
  for (const e of after.edges) {
    if (e.from === storeOld) e.from = store.id;
    if (e.to === storeOld) e.to = store.id;
  }
  for (const x of after.members ?? []) if (x.type === storeOld) x.type = store.id;
  const line = `${P}Shop.Billing.InvoiceService.Line`;
  after.types = after.types.filter((t) => t.id !== line);
  after.edges = after.edges.filter((e) => e.from !== line && e.to !== line);
  if (after.members) after.members = after.members.filter((m) => m.type !== line);
  const service = after.types.find((t) => t.name === "InvoiceService")!;
  service.metrics = { ...service.metrics, loc: service.metrics.loc + 40 };
  const fresh = (ns: string, name: string, loc: number) => ({
    ...service,
    id: `${P}${ns}.${name}`,
    name,
    qualifiedName: `${ns}.${name}`,
    ns,
    files: [{ path: `src/${name}.cs`, start: 1, end: loc }],
    metrics: { ...service.metrics, loc },
    role: undefined as never,
  });
  after.types.push(fresh("Shop.Billing", "CreditNote", 30), fresh("Shop.Tax", "Refund", 55));
  return after;
}

const first = buildCity(before);
const after = nextAnalysis();
const comparison = compareModels(before, after);
const city: CityPackage = buildCity(after, { plan: followPlan(first.plan, comparisonIndex(comparison)) }).city;
const analysis = cityChanges(comparison, before, after, { since: SINCE });
// The city chronicle compares prints, not models: renames and moves are found the same way.
const report = chronicleOf(printOf(before), printOf(after), { since: SINCE });
const chronicle: ChronicleInfo = { visit: "2026-12-08T07:00:00.000Z", since: SINCE, report, visits: [] };

const nodeOf = (id: string): number => {
  for (let i = 0; i < city.nodeCount; i++) if (city.kind[i] === NodeKind.Building && city.strings[city.idRef[i]!] === id) return i;
  throw new Error(`${id} is not in the city`);
};
const NEW = [`${P}Shop.Billing.CreditNote`, `${P}Shop.Tax.Refund`];
const NOT_NEW = [`${P}Shop.Billing.InvoiceStatus`, `${P}Shop.Tax.IInvoiceStore`, `${P}Shop.Billing.InvoiceService`, `${P}Shop.Billing.Invoice`];

describe("which buildings are new", () => {
  it("the comparison sees two new, one renamed, one moved, one changed", () => {
    const kind = (id: string) => analysis.types.find((t) => t.id === id)?.kind;
    expect(NEW.map(kind)).toEqual(["added", "added"]);
    expect(kind(`${P}Shop.Billing.InvoiceStatus`)).toBe("renamed");
    expect(kind(`${P}Shop.Tax.IInvoiceStore`)).toBe("moved");
    expect(kind(`${P}Shop.Billing.InvoiceService`)).toBe("changed");
  });

  for (const [basis, changes] of [
    ["the previous analysis", analysis],
    ["the last visit (a print)", report.city],
  ] as const) {
    it(`takes only the new types since ${basis}: nothing renamed, moved or changed`, () => {
      const found = newBuildingsOf(city, changes, "analysis")!;
      expect(found.nodes.map((i) => city.strings[city.idRef[i]!]).sort()).toEqual([...NEW].sort());
      for (const id of NOT_NEW) expect(found.nodes).not.toContain(nodeOf(id));
      expect(found).toMatchObject({ total: 2, notInCity: 0, uncertain: 0, since: SINCE });
      expect(found.city).toBe(city);
    });
  }

  it("orders them from south to north, as the build-up rises", () => {
    const found = newBuildingsOf(city, analysis, "analysis")!;
    const south = found.nodes.map((i) => city.lot[i * 4 + 1]! + city.lot[i * 4 + 3]!);
    expect([...south].sort((a, b) => b - a)).toEqual(south);
  });

  it("says what the list left out or the city does not have, and new types that could be one that went", () => {
    const listed: CityChanges = { ...analysis, types: analysis.types.filter((t) => t.id !== NEW[1]), counts: { ...analysis.counts, added: 5 } };
    const found = newBuildingsOf(city, listed, "analysis")!;
    expect(found).toMatchObject({ total: 5, notInCity: 4 });
    expect(found.nodes).toEqual([nodeOf(NEW[0]!)]);
    const doubt: CityChanges = { ...analysis, gone: [{ id: "t:x|Old", qualifiedName: "Old", kind: "class", place: "x", lines: 3, candidates: [NEW[0]!, "t:x|Other"] }] };
    expect(newBuildingsOf(city, doubt, "analysis")!.uncertain).toBe(1);
  });

  it("finds nothing without a city of buildings or without changes", () => {
    expect(newBuildingsOf(null, analysis, "analysis")).toBeNull();
    expect(newBuildingsOf(city, null, "analysis")).toBeNull();
    expect(newBuildingsOf({ ...city, stage: "site" }, analysis, "analysis")).toBeNull();
  });
});

describe("the periods the data give", () => {
  const sources = { city, analysis, analysisPending: false, chronicle };

  it("offers the last visit and the previous analysis, each with its time and count", () => {
    const [visit, previous] = growthChoices(sources);
    expect(visit).toMatchObject({ period: "visit", available: true, count: 2, reason: "", since: `since your last visit (${localTime(SINCE)})` });
    expect(previous).toMatchObject({ period: "analysis", available: true, count: 2, reason: "", since: `since the analysis of ${localTime(SINCE)}` });
    expect(visit!.changes).toBe(report.city);
    expect(previous!.changes).toBe(analysis);
  });

  it("says why a period is off: comparing, a first visit, no chronicle, no earlier analysis", () => {
    const off = (s: Partial<typeof sources>) => growthChoices({ ...sources, ...s });
    expect(off({ chronicle: { ...chronicle, pending: true } })[0]).toMatchObject({ available: false, count: 0, reason: "The comparison with your last visit is still running." });
    expect(off({ chronicle: { visit: chronicle.visit, missing: "first", visits: [] } })[0]!.reason).toMatch(/first visit recorded/);
    expect(off({ chronicle: null })[0]!.reason).toBe("This server keeps no chronicle of your visits.");
    expect(off({ analysis: null, analysisPending: true })[1]!.reason).toBe("The comparison with the previous analysis is still running.");
    expect(off({ analysis: null })[1]).toMatchObject({ available: false, since: "since the previous analysis", reason: "The server has no earlier analysis of this model to compare with." });
    expect(off({ city: null }).map((c) => c.available)).toEqual([false, false]);
    expect(withLocale("de", () => off({ chronicle: null })[0]!.reason)).toBe("Dieser Server führt keine Chronik deiner Besuche.");
  });

  it("is blocked while the city is built up, in the build mode, and without buildings", () => {
    expect(newGrowthBlocked({ city, firstStart: "done", buildMode: false })).toBeNull();
    expect(newGrowthBlocked({ city, firstStart: "idle", buildMode: false })).toBeNull();
    expect(newGrowthBlocked({ city, firstStart: "growing", buildMode: false })).toMatch(/still being built up/);
    expect(newGrowthBlocked({ city, firstStart: "site", buildMode: false })).toMatch(/still being built up/);
    expect(newGrowthBlocked({ city, firstStart: "flight", buildMode: false })).toBe("The first flight is still under way: any key ends it.");
    expect(newGrowthBlocked({ city, firstStart: "done", buildMode: true })).toMatch(/build mode/);
    expect(newGrowthBlocked({ city: null, firstStart: "done", buildMode: false })).toMatch(/not there yet/);
    expect(isGrowthPeriod("visit") && isGrowthPeriod("analysis") && !isGrowthPeriod("week")).toBe(true);
  });
});

describe("the starts handed to grow", () => {
  it("lets exactly the new buildings rise, after a moment gone, in a wave; every other node stands", () => {
    const found = newBuildingsOf(city, analysis, "analysis")!;
    const plan = newGrowthPlan(city, found.nodes);
    const rising: number[] = [];
    for (let i = 0; i < city.nodeCount; i++) if (plan.starts[i] !== STANDS) rising.push(i);
    expect(rising.sort((a, b) => a - b)).toEqual([...found.nodes].sort((a, b) => a - b));
    expect(plan.growing).toBe(2);
    expect(plan.starts[found.nodes[0]!]).toBeCloseTo(NEW_FIRST_START, 5);
    expect(plan.starts[found.nodes[1]!]!).toBeGreaterThan(plan.starts[found.nodes[0]!]!);
    expect(plan.riseSeconds).toBe(NEW_RISE_SECONDS);
    expect(plan.totalSeconds).toBeCloseTo(plan.starts[found.nodes[1]!]! + NEW_RISE_SECONDS, 5);
    for (const id of NOT_NEW) expect(plan.starts[nodeOf(id)]).toBe(STANDS);
  });

  it("keeps many within the spread, ignores what is no building, twice, or out of range", () => {
    const all: number[] = [];
    for (let i = 0; i < city.nodeCount; i++) if (city.kind[i] === NodeKind.Building) all.push(i);
    const many = Array.from({ length: 400 }, (_, k) => all[k % all.length]!);
    const plan = newGrowthPlan(city, [...many, 0, -1, city.nodeCount + 5]);
    expect(plan.growing).toBe(all.length);
    let last = 0;
    for (const i of all) last = Math.max(last, plan.starts[i]!);
    expect(last).toBeLessThanOrEqual(NEW_FIRST_START + NEW_SPREAD_SECONDS + 1e-6);
    expect(plan.starts[0]).toBe(STANDS);
    expect(newGrowthPlan(city, [])).toMatchObject({ growing: 0, totalSeconds: 0 });
  });
});

describe("the words", () => {
  const found = newBuildingsOf(city, analysis, "analysis")!;
  const visitFound = newBuildingsOf(city, report.city, "visit")!;

  it("says how many grow since when, in English and German, or that they light up", () => {
    expect(newGrowthText(found, false)).toBe(`Since the analysis of ${localTime(SINCE)}: 2 new buildings grow again.`);
    expect(newGrowthText(visitFound, true)).toBe(`Since your last visit (${localTime(SINCE)}): 2 new buildings light up.`);
    expect(withLocale("de", () => newGrowthText(visitFound, false))).toBe(`Seit deinem letzten Besuch (${withLocale("de", () => localTime(SINCE))}): 2 neue Gebäude wachsen noch einmal.`);
    expect(newGrowthText({ ...found, nodes: found.nodes.slice(0, 1), total: 1 }, false)).toMatch(/: 1 new building grows again\.$/);
  });

  it("is honest about none, about types not in the city, and about doubtful ones", () => {
    const none: NewBuildings = { ...found, nodes: [], total: 0, notInCity: 0 };
    expect(newGrowthText(none, false)).toBe(`Since the analysis of ${localTime(SINCE)}: no new building, so nothing grows.`);
    expect(newGrowthText({ ...none, total: 3, notInCity: 3 }, false)).toMatch(/the 3 new types do not stand in the city shown, so nothing grows\.$/);
    expect(newGrowthText({ ...found, total: 4, notInCity: 2, uncertain: 1 }, false)).toMatch(/2 new buildings grow again\. 2 more new types are not in the city shown\. 1 of them could be a type that went/);
    expect(withLocale("de", () => newGrowthText(none, false))).toMatch(/kein neues Gebäude, also wächst nichts\.$/);
  });

  it("labels the command and the button with the period and the count", () => {
    const [visit] = growthChoices({ city, analysis, analysisPending: false, chronicle });
    expect(newGrowthCommand(visit!, false)).toBe(`Let the new buildings grow again: since your last visit (${localTime(SINCE)}) (2)`);
    expect(newGrowthCommand(visit!, true)).toMatch(/^Light up the new buildings: /);
    expect(newGrowthButton(visit!, false)).toEqual({ label: "Let the new buildings grow", title: `The 2 buildings that are new since your last visit (${localTime(SINCE)}) sink and grow again; the others stand` });
    expect(withLocale("de", () => newGrowthButton(visit!, true).label)).toBe("Neue Gebäude aufleuchten lassen");
  });
});

/** A renderer that writes down what it is asked; its build-up ends when the test says so (or at once). */
class FakeDriver implements NewGrowthDriver {
  frames: FrameRequest[] = [];
  grows: (Float32Array | null)[] = [];
  /** How long the buildings of each build-up rise, and how long they are given to sink first. */
  rises: (number | undefined)[] = [];
  sinks: (number | undefined)[] = [];
  share: number | null = 1;
  rejectFrame = false;
  private ends: (() => void)[] = [];
  framedShare?: (nodes: readonly number[]) => number = () => this.share ?? 0;
  frame(request: FrameRequest): Promise<void> {
    this.frames.push(request);
    return this.rejectFrame ? Promise.reject(new Error("interrupted")) : Promise.resolve();
  }
  grow(starts: Float32Array | null, riseSeconds?: number, sinkSeconds?: number): Promise<void> {
    this.grows.push(starts);
    this.rises.push(riseSeconds);
    this.sinks.push(sinkSeconds);
    // A new build-up or null ends the one running, as the renderer's clock does.
    this.ends.splice(0).forEach((f) => f());
    if (!starts) return Promise.resolve();
    return new Promise((resolve) => this.ends.push(resolve));
  }
  endGrowth(): void {
    this.ends.splice(0).forEach((f) => f());
  }
}

function harness(options: { reduced?: boolean } = {}) {
  const driver = new FakeDriver();
  const marks: (readonly number[] | null)[] = [];
  const timers: { fn: () => void; ms: number; live: boolean }[] = [];
  let shown: CityPackage | null = city;
  const growth = new NewGrowth(driver, {
    reducedMotion: () => options.reduced === true,
    mark: (_city, nodes) => marks.push(nodes ? [...nodes] : null),
    city: () => shown,
    setTimeout: (fn, ms) => {
      const t = { fn, ms, live: true };
      timers.push(t);
      return t;
    },
    clearTimeout: (t) => {
      (t as { live: boolean }).live = false;
    },
  });
  const fire = () => {
    for (const t of timers.splice(0)) if (t.live) t.fn();
  };
  return { driver, marks, timers, growth, fire, show: (c: CityPackage | null) => (shown = c) };
}

const settle = async () => {
  for (let k = 0; k < 10; k++) await Promise.resolve();
};

describe("a run on the renderer", () => {
  const found = newBuildingsOf(city, analysis, "analysis")!;

  it("lets them rise where the camera is when they are in view, lights them, and puts the light out after", async () => {
    const { driver, marks, timers, growth, fire } = harness();
    const done = growth.start(found);
    await settle();
    expect(driver.frames).toEqual([]);
    expect(driver.grows).toHaveLength(1);
    const starts = driver.grows[0]!;
    const rising = [...starts.keys()].filter((i) => starts[i] !== STANDS);
    expect(rising.sort((a, b) => a - b)).toEqual([...found.nodes].sort((a, b) => a - b));
    expect(marks).toEqual([found.nodes]);
    // They stand when the run starts: the renderer is given the time before the first one rises to let them sink.
    expect(driver.rises).toEqual([NEW_RISE_SECONDS]);
    expect(driver.sinks).toEqual([NEW_FIRST_START]);
    expect(Math.min(...rising.map((i) => starts[i]!))).toBe(Math.fround(NEW_FIRST_START));
    expect(growth.running).toBe(true);
    driver.endGrowth();
    expect(await done).toBe("grown");
    expect(timers.map((t) => t.ms)).toEqual([NEW_LIT_AFTER_MS]);
    fire();
    expect(marks).toEqual([found.nodes, null]);
    expect(growth.running).toBe(false);
  });

  it("frames them first when they are not in view, and grows them though the user took the camera", async () => {
    const { driver, growth } = harness();
    driver.share = 0.4;
    const done = growth.start(found);
    await settle();
    expect(driver.frames).toEqual([{ nodes: found.nodes, transition: "fly" }]);
    driver.endGrowth();
    expect(await done).toBe("grown");
    const again = harness();
    again.driver.share = 0;
    again.driver.rejectFrame = true;
    const next = again.growth.start(found);
    await settle();
    expect(again.driver.grows).toHaveLength(1);
    again.driver.endGrowth();
    expect(await next).toBe("grown");
  });

  it("frames whenever the renderer cannot tell what is in view", async () => {
    const { driver, growth } = harness();
    driver.framedShare = undefined;
    void growth.start(found);
    await settle();
    expect(driver.frames).toHaveLength(1);
  });

  it("with reduced motion: no rise, a cross-fade instead of a flight, lit for a few seconds", async () => {
    const { driver, marks, timers, growth, fire } = harness({ reduced: true });
    driver.share = 0.2;
    expect(growth.still).toBe(true);
    expect(await growth.start(found)).toBe("lit");
    expect(driver.grows).toEqual([]);
    expect(driver.frames).toEqual([{ nodes: found.nodes, transition: "fade" }]);
    expect(marks).toEqual([found.nodes]);
    expect(timers.map((t) => t.ms)).toEqual([NEW_LIT_STILL_MS]);
    fire();
    expect(marks).toEqual([found.nodes, null]);
  });

  it("does nothing when nothing is new", async () => {
    const { driver, marks, growth } = harness();
    expect(await growth.start({ ...found, nodes: [] })).toBe("none");
    expect(driver.grows).toEqual([]);
    expect(driver.frames).toEqual([]);
    expect(marks).toEqual([]);
  });

  it("stops when another city came meanwhile, and a new run or stop ends the one running", async () => {
    const h = harness();
    h.driver.share = 0;
    h.show(buildCity(after).city);
    expect(await h.growth.start(found)).toBe("stopped");
    expect(h.driver.grows).toEqual([]);

    const { driver, marks, timers, growth } = harness();
    const one = growth.start(found);
    await settle();
    const two = growth.start(found);
    // The first build-up stands at once (null), the second runs.
    expect(await one).toBe("stopped");
    await settle();
    expect(driver.grows.map((g) => (g === null ? null : "starts"))).toEqual(["starts", null, "starts"]);
    growth.stop();
    expect(await two).toBe("stopped");
    expect(marks[marks.length - 1]).toBeNull();
    expect(growth.running).toBe(false);
    expect(timers.filter((t) => t.live)).toEqual([]);
  });

  it("ends by its clock in a hidden tab as well: the light goes on a timer, not on a frame", async () => {
    // The renderer resolves `grow` on a timer (`GrowthClock`); here it resolves at once, as a hidden tab would see it.
    const { driver, marks, timers, growth, fire } = harness();
    driver.grow = (starts) => {
      driver.grows.push(starts);
      return Promise.resolve();
    };
    expect(await growth.start(found)).toBe("grown");
    expect(timers).toHaveLength(1);
    fire();
    expect(marks).toEqual([found.nodes, null]);
  });
});
