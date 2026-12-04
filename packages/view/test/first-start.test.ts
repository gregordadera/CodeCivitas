import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NodeKind, type CityPackage, type ModelFacts, type ModelStatus } from "@codecivitas/core";
import {
  FirstStart,
  FLIGHT_LONG_MS,
  FLIGHT_MS,
  HINT_REPLAY,
  HINT_SKIP,
  planFirstFlight,
  SEEN_KEY,
  WELCOME_KEY,
  SITE_TURN_SECONDS,
  solutionKey,
  STATION_TURN_SECONDS,
  type FirstStartEnv,
} from "../src/app/first-start.js";
import { STANDS } from "../src/render/growth.js";
import { setLocale } from "../src/i18n/i18n.js";
import { MemoryStorage, StageRenderer } from "./first-start-fakes.js";
import { gridCity, sampleCity } from "./helpers.js";

const grid = gridCity();
const full = grid.city;
const site: CityPackage = { ...gridCity().city, stage: "site" };
const LANDMARK = grid.buildings[2]![4]!;
const facts: ModelFacts = { lines: 212_000, central: { id: full.strings[full.idRef[LANDMARK]!]!, dependents: 87 } };
const waiting: ModelStatus = { state: "waiting", solution: "Grid.sln" };
const ready: ModelStatus = { state: "ready", solution: "Grid.sln", facts };

function setup(env: FirstStartEnv = {}) {
  const renderer = new StageRenderer();
  const storage = new MemoryStorage();
  const clock = { now: 100_000 };
  const first = new FirstStart(renderer, { storage, now: () => clock.now, monotonic: () => Date.now(), ...env });
  const changes = vi.fn();
  first.subscribe(changes);
  /** Time passes: timers fire and the wall clock moves along. */
  const pass = async (ms: number) => {
    clock.now += ms;
    await vi.advanceTimersByTimeAsync(ms);
  };
  return { renderer, storage, first, clock, changes, pass };
}

/** Way 1 up to the standing city: building land, then the model. */
async function openAndGrow(s: ReturnType<typeof setup>) {
  s.first.statusChanged(waiting);
  s.first.cityLoaded(site, null);
  s.first.cityLoaded(full, site);
  s.first.statusChanged(ready);
  await s.pass(4000);
  s.renderer.finishGrowth();
  await s.pass(0);
}

describe("planFirstFlight: stations and captions from a city package", () => {
  it("makes three statements with the place for each", () => {
    const stations = planFirstFlight(full, facts);
    expect(stations.map((s) => s.key)).toEqual(["scale", "district", "landmark"]);

    expect(stations[0]).toMatchObject({ nodes: [], distance: "land", spotlight: null });
    expect(stations[0]!.caption).toBe("2 cities, 36 buildings, 212,000 lines of code");

    // Four districts of nine buildings each: the first one wins the tie.
    expect(stations[1]).toMatchObject({ nodes: [grid.districts[0]], distance: "district", spotlight: grid.districts[0] });
    expect(stations[1]!.caption).toBe("Largest district: District00 in City0 · 9 buildings");

    expect(stations[2]).toMatchObject({ nodes: [LANDMARK], distance: "building", spotlight: LANDMARK });
    expect(stations[2]!.caption).toBe(`Most central building: ${full.strings[full.labelRef[LANDMARK]!]} · 87 types depend on it`);
    for (const s of stations) expect(s.holdMs).toBeGreaterThan(3000);
  });

  it("says its statements in the language of the window when they are read, so a change shows at once", () => {
    const stations = planFirstFlight(full, facts);
    try {
      setLocale("de");
      expect(stations[0]!.caption).toBe("2 Städte, 36 Gebäude, 212.000 Codezeilen");
      expect(stations[1]!.caption).toBe("Größtes Viertel: District00 in City0 · 9 Gebäude");
    } finally {
      setLocale("en");
    }
    expect(stations[0]!.caption).toBe("2 cities, 36 buildings, 212,000 lines of code");
  });

  it("leaves out what it does not know", () => {
    const stations = planFirstFlight(full, null);
    expect(stations.map((s) => s.key)).toEqual(["scale", "district"]);
    expect(stations[0]!.caption).toBe("2 cities, 36 buildings");
    expect(planFirstFlight(full, { lines: 1200 }).map((s) => s.key)).toEqual(["scale", "district"]);
    expect(planFirstFlight(full, { lines: 0, central: { id: "t:unknown", dependents: 3 } }).map((s) => s.key)).toEqual(["scale", "district"]);
  });

  it("uses the singular where it applies", () => {
    const one = planFirstFlight(full, { lines: 1, central: { id: facts.central!.id, dependents: 1 } });
    expect(one[0]!.caption).toBe("2 cities, 36 buildings, 1 line of code");
    expect(one[2]!.caption).toMatch(/· 1 type depends on it$/);
  });

  it("names a real part of a city as the largest district", () => {
    const city = sampleCity("S");
    const station = planFirstFlight(city, null).find((s) => s.key === "district")!;
    const district = station.nodes[0]!;
    expect(city.kind[district]).toBe(NodeKind.District);
    const below = (node: number) => {
      let n = 0;
      for (let i = node + 1; i < city.subtreeEnd[node]!; i++) if (city.kind[i] === NodeKind.Building) n++;
      return n;
    };
    let owner = city.parent[district]!;
    while (city.kind[owner] !== NodeKind.City) owner = city.parent[owner]!;
    const size = below(district);
    expect(size).toBeLessThan(below(owner));
    expect(station.caption).toContain(`· ${size.toLocaleString("en-US")} buildings`);
    expect(station.caption).toContain(` in ${city.strings[city.labelRef[owner]!]}`);
    // No other district that is a part of its city is larger.
    for (let i = 1; i < city.nodeCount; i++) {
      if (city.kind[i] !== NodeKind.District) continue;
      let c = city.parent[i]!;
      while (city.kind[c] !== NodeKind.City) c = city.parent[c]!;
      if (below(i) < below(c)) expect(below(i)).toBeLessThanOrEqual(size);
    }
  });
});

describe("FirstStart: from building land to the overview", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it("turns above the building land and says honestly what is known", () => {
    const { first, renderer } = setup();
    first.statusChanged(waiting);
    first.cityLoaded(site, null);
    expect(first.phase).toBe("site");
    expect(renderer.orbits).toEqual([SITE_TURN_SECONDS]);
    expect(renderer.orbiting).toBe(true);
    expect(first.analysis).toEqual({ text: "analysis running", progress: null });
    expect(renderer.grows).toHaveLength(0);

    // A progress value appears only when the server reports one.
    first.statusChanged({ ...waiting, progress: 0.4 });
    expect(first.analysis).toEqual({ text: "analysis running", progress: 0.4 });
    first.statusChanged({ state: "loading", solution: "Grid.sln", progress: 7 });
    expect(first.analysis).toEqual({ text: "loading the model", progress: null });
    first.statusChanged(ready);
    expect(first.analysis).toBeNull();
  });

  it("grows the city, then flies three stations and ends in the overview", async () => {
    const s = setup();
    const { first, renderer } = s;
    renderer.flights = "real";
    first.statusChanged(waiting);
    first.cityLoaded(site, null);
    first.cityLoaded(full, site);
    first.statusChanged(ready);

    expect(first.phase).toBe("growing");
    expect(renderer.grows).toHaveLength(1);
    expect([...renderer.grows[0]!].filter((x) => x !== STANDS)).toHaveLength(36);
    expect(renderer.orbiting).toBe(true); // the camera keeps turning while the city grows
    expect(renderer.frames).toHaveLength(0);
    expect(first.caption).toBeNull();

    await s.pass(4400);
    renderer.finishGrowth();
    const start = s.clock.now;
    await s.pass(0);
    expect(first.phase).toBe("flight");
    expect(first.timings).toMatchObject({ modelToStandingMs: 4400, growMs: 4400, hidden: false });
    // One flight for an ordinary way; a long way may take longer, so it is flown at the same pace.
    expect(renderer.frames).toEqual([{ nodes: [], distance: "land", transition: "fly", durationMs: FLIGHT_MS, durationMaxMs: FLIGHT_LONG_MS }]);
    expect(first.caption).toBeNull(); // the caption waits for the camera

    await s.pass(FLIGHT_MS);
    expect(first.caption).toEqual({ text: "2 cities, 36 buildings, 212,000 lines of code", step: 1, of: 3, hint: HINT_SKIP });
    expect(first.spotlight).toBeNull();
    expect(renderer.orbits.at(-1)).toBe(STATION_TURN_SECONDS);

    await s.pass(5000);
    expect(renderer.frames.at(-1)).toMatchObject({ nodes: [grid.districts[0]], distance: "district", transition: "fly" });
    expect(first.caption).toBeNull();
    await s.pass(FLIGHT_MS);
    expect(first.caption).toMatchObject({ text: "Largest district: District00 in City0 · 9 buildings", step: 2, of: 3 });
    expect(first.spotlight).toBe(grid.districts[0]);

    await s.pass(4500 + FLIGHT_MS);
    expect(renderer.frames.at(-1)).toMatchObject({ nodes: [LANDMARK], distance: "building" });
    expect(first.caption?.text).toMatch(/^Most central building: .* · 87 types depend on it$/);
    expect(first.spotlight).toBe(LANDMARK);

    await s.pass(4500);
    expect(first.caption).toBeNull();
    expect(first.spotlight).toBeNull();
    expect(renderer.frames.at(-1)).toMatchObject({ nodes: [], distance: "land", transition: "fly" });
    expect(first.phase).toBe("flight");
    await s.pass(FLIGHT_MS);
    expect(first.phase).toBe("done");
    expect(renderer.orbiting).toBe(false);
    expect(renderer.frames).toHaveLength(4);

    // 15 to 25 seconds in all.
    const seconds = (s.clock.now - start) / 1000;
    expect(seconds).toBeGreaterThanOrEqual(15);
    expect(seconds).toBeLessThanOrEqual(25);
  });

  it("waits a moment for the key figures, then flies with what it has", async () => {
    const withFacts = setup();
    withFacts.first.cityLoaded(full, null);
    withFacts.renderer.finishGrowth();
    await withFacts.pass(600);
    expect(withFacts.first.phase).toBe("done");
    expect(withFacts.first.caption).toBeNull();
    withFacts.first.statusChanged(ready);
    await withFacts.pass(0);
    expect(withFacts.first.caption?.text).toBe("2 cities, 36 buildings, 212,000 lines of code");
    expect(withFacts.first.caption?.of).toBe(3);

    const without = setup();
    without.first.cityLoaded(full, null);
    without.renderer.finishGrowth();
    await without.pass(1600);
    expect(without.first.caption).toMatchObject({ text: "2 cities, 36 buildings", step: 1, of: 2 });
  });

  it("does not hang when flights never arrive (no animation frames)", async () => {
    const s = setup();
    s.renderer.flights = "never";
    await openAndGrow(s);
    expect(s.first.caption).toBeNull();
    // The longest a flight may take, and a moment: then the station counts as reached.
    await s.pass(FLIGHT_LONG_MS + 500);
    expect(s.first.caption?.step).toBe(1);
    await s.pass(60_000);
    expect(s.first.phase).toBe("done");
    expect(s.renderer.frames).toHaveLength(4);
  });
});

describe("FirstStart: who has the controls", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it("ends the turning on user input and does not take it up again", async () => {
    const s = setup();
    s.first.statusChanged(waiting);
    s.first.cityLoaded(site, null);
    expect(s.first.userInput()).toBe("turn");
    expect(s.renderer.orbiting).toBe(false);
    expect(s.first.userInput()).toBeNull();

    await s.pass(10_000);
    s.first.cityLoaded(full, site);
    expect(s.first.phase).toBe("growing");
    expect(s.renderer.orbiting).toBe(false);
  });

  it("treats a pointer the camera noticed as user input, and a cut from elsewhere not", async () => {
    const s = setup();
    s.first.cityLoaded(site, null);
    s.renderer.endOrbit("superseded"); // e.g. the scene the server sends for synchronisation
    await s.pass(0);
    expect(s.renderer.orbiting).toBe(true);
    s.renderer.endOrbit("user");
    await s.pass(0);
    expect(s.renderer.orbiting).toBe(false);
    s.renderer.endOrbit("superseded");
    await s.pass(0);
    expect(s.renderer.orbiting).toBe(false);
  });

  it("skips the first flight on user input", async () => {
    const s = setup();
    await openAndGrow(s);
    await s.pass(5200);
    expect(s.first.phase).toBe("flight");
    expect(s.first.caption?.step).toBe(2);
    const frames = s.renderer.frames.length;

    expect(s.first.userInput()).toBe("flight");
    expect(s.first.phase).toBe("done");
    expect(s.first.caption).toBeNull();
    expect(s.first.spotlight).toBeNull();
    expect(s.renderer.orbiting).toBe(false);
    await s.pass(60_000);
    expect(s.renderer.frames).toHaveLength(frames); // the camera stays where the user took over
    expect(s.first.userInput()).toBeNull();
  });

  it("skips the first flight when the camera reports a pointer during a flight", async () => {
    const s = setup();
    s.renderer.flights = "real";
    await openAndGrow(s);
    await s.pass(FLIGHT_MS + 5000 + 300);
    expect(s.renderer.frames).toHaveLength(2);
    s.renderer.interruptFlight();
    await s.pass(0);
    expect(s.first.phase).toBe("done");
    await s.pass(60_000);
    expect(s.renderer.frames).toHaveLength(2);
  });

  it("gives way to a scene from Claude", async () => {
    const s = setup();
    await openAndGrow(s);
    expect(s.first.phase).toBe("flight");
    s.first.sceneArrived();
    expect(s.first.phase).toBe("done");
    expect(s.first.caption).toBeNull();
    const frames = s.renderer.frames.length;
    await s.pass(60_000);
    expect(s.renderer.frames).toHaveLength(frames);
    expect(s.first.hint).toBeNull();
  });

  it("cancels a pending first flight when a scene arrives while the city grows", async () => {
    const s = setup();
    s.first.cityLoaded(site, null);
    s.first.cityLoaded(full, site);
    s.first.statusChanged(ready);
    s.first.sceneArrived();
    expect(s.first.phase).toBe("growing"); // the build-up itself goes on
    expect(s.renderer.orbiting).toBe(false);
    await s.pass(4400);
    s.renderer.finishGrowth();
    await s.pass(60_000);
    expect(s.first.phase).toBe("done");
    expect(s.renderer.frames).toHaveLength(0);
    expect(s.first.caption).toBeNull();
  });

  it("offers the flight instead of starting it while the user is at the controls", async () => {
    const s = setup();
    s.first.cityLoaded(site, null);
    s.first.cityLoaded(full, site);
    s.first.statusChanged(ready);
    await s.pass(3000);
    s.first.userInput(); // one second before the city stands
    await s.pass(1000);
    s.renderer.finishGrowth();
    await s.pass(0);
    expect(s.first.phase).toBe("done");
    expect(s.renderer.frames).toHaveLength(0);
    expect(s.first.hint).toBe(HINT_REPLAY);
    await s.pass(8000);
    expect(s.first.hint).toBeNull();

    // On request it runs, also the second time.
    expect(s.first.replay()).toBe(true);
    await s.pass(0);
    expect(s.first.phase).toBe("flight");
    expect(s.first.caption?.step).toBe(1);
    await s.pass(60_000);
    expect(s.first.phase).toBe("done");
    expect(s.renderer.frames).toHaveLength(4);
  });

  it("starts the flight when the last input is a while ago", async () => {
    const s = setup();
    s.first.cityLoaded(site, null);
    s.first.userInput();
    await s.pass(20_000);
    s.first.cityLoaded(full, site);
    s.first.statusChanged(ready);
    s.renderer.finishGrowth();
    await s.pass(0);
    expect(s.first.phase).toBe("flight");
  });

  it("cannot replay before a city stands", () => {
    const s = setup();
    expect(s.first.replay()).toBe(false);
    s.first.cityLoaded(site, null);
    expect(s.first.replay()).toBe(false);
    expect(s.first.phase).toBe("site");
  });
});

describe("FirstStart: once per solution", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it("remembers an opened solution without storing its path", async () => {
    const s = setup();
    await openAndGrow(s);
    const stored = s.storage.getItem(SEEN_KEY)!;
    expect(stored).toBe(solutionKey("Grid.sln"));
    expect(stored).not.toContain("Grid");
    expect(solutionKey("C:\\Code\\Shop\\Shop.sln")).toBe(solutionKey("c:/code/shop/shop.sln"));
    expect(solutionKey("Shop.sln")).not.toBe(solutionKey("Shop2.sln"));
  });

  it("shows the city at once on the second start, without growth and flight", async () => {
    const before = setup();
    await openAndGrow(before);

    const renderer = new StageRenderer();
    const again = new FirstStart(renderer, { storage: before.storage });
    again.statusChanged(ready);
    again.cityLoaded(full, null);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(again.phase).toBe("done");
    expect(renderer.grows).toHaveLength(0);
    expect(renderer.frames).toHaveLength(0);
    expect(renderer.orbits).toHaveLength(0);
    expect(again.caption).toBeNull();
    // The flight can still be asked for.
    expect(again.replay()).toBe(true);
    expect(again.phase).toBe("flight");
  });

  it("grows after building land on the second start, but does not fly", async () => {
    const before = setup();
    await openAndGrow(before);

    const renderer = new StageRenderer();
    const again = new FirstStart(renderer, { storage: before.storage });
    again.cityLoaded(site, null);
    again.cityLoaded(full, site);
    again.statusChanged(ready);
    expect(again.phase).toBe("growing");
    expect(renderer.grows).toHaveLength(1);
    renderer.finishGrowth();
    await vi.advanceTimersByTimeAsync(60_000);
    expect(again.phase).toBe("done");
    expect(renderer.frames).toHaveLength(0);
    expect(renderer.orbiting).toBe(false);
  });

  it("flies for another solution, and keeps several in mind", async () => {
    const s = setup();
    await openAndGrow(s);
    s.first.sceneArrived();

    const other: CityPackage = { ...gridCity().city, source: { provider: "test", solution: "Other.sln" } };
    s.first.statusChanged({ state: "loading", solution: "Other.sln" });
    s.first.cityLoaded(other, full);
    s.first.statusChanged({ state: "ready", solution: "Other.sln", facts });
    expect(s.renderer.grows).toHaveLength(2);
    s.renderer.finishGrowth();
    await s.pass(0);
    expect(s.first.phase).toBe("flight");
    expect(s.storage.getItem(SEEN_KEY)!.split(".")).toEqual([solutionKey("Grid.sln"), solutionKey("Other.sln")]);
  });

  it("works without storage for as long as the page lives", async () => {
    const s = setup({ storage: null });
    await openAndGrow(s);
    s.first.sceneArrived();
    const other: CityPackage = { ...gridCity().city, source: { provider: "test", solution: "Other.sln" } };
    s.first.statusChanged({ state: "ready", solution: "Other.sln", facts });
    s.first.cityLoaded(other, full);
    s.renderer.finishGrowth();
    await s.pass(0);
    s.first.sceneArrived();
    const grows = s.renderer.grows.length;
    expect(grows).toBe(2);
    s.first.statusChanged(ready);
    s.first.cityLoaded(full, other);
    await s.pass(5000);
    expect(s.renderer.grows).toHaveLength(grows);
    expect(s.first.phase).toBe("done");
  });

  it("goes by the solution the server names, whatever the model calls it", async () => {
    // Way 1: the building land comes from the solution file, the model from the provider. Their paths for the
    // same solution need not be spelled alike.
    const s = setup();
    const land: CityPackage = { ...site, source: { provider: "solution-file", solution: "C:\\Code\\Grid\\Grid.sln" } };
    const status = (state: "waiting" | "loading" | "ready"): ModelStatus => ({ state, solution: "C:\\Code\\Grid\\Grid.sln", ...(state === "ready" ? { facts } : {}) });
    s.first.statusChanged(status("waiting"));
    s.first.cityLoaded(land, null);
    s.first.statusChanged(status("loading"));
    s.first.cityLoaded(full, land); // the model says "Grid.sln"
    s.first.statusChanged(status("ready"));
    expect(s.renderer.grows).toHaveLength(1);
    expect(s.renderer.orbiting).toBe(true);
    s.renderer.finishGrowth();
    await s.pass(0);
    expect(s.first.phase).toBe("flight");
    expect(s.storage.getItem(SEEN_KEY)).toBe(solutionKey("c:/code/grid/grid.sln"));

    // Second start: the same solution is known, although the model spells it differently.
    const renderer = new StageRenderer();
    const again = new FirstStart(renderer, { storage: s.storage });
    again.statusChanged(status("ready"));
    again.cityLoaded(full, null);
    await vi.advanceTimersByTimeAsync(10_000);
    expect(renderer.grows).toHaveLength(0);
    expect(renderer.frames).toHaveLength(0);
  });

  it("survives a storage that throws", async () => {
    const storage = {
      getItem() {
        throw new Error("blocked");
      },
      setItem() {
        throw new Error("blocked");
      },
    };
    const s = setup({ storage });
    await openAndGrow(s);
    expect(s.first.phase).toBe("flight");
  });
});

describe("FirstStart: reload, reduced motion, hidden tab", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it("does not grow the city again when the model file is written again", async () => {
    const s = setup();
    await openAndGrow(s);
    await s.pass(60_000);
    expect(s.first.phase).toBe("done");
    const frames = s.renderer.frames.length;

    s.first.statusChanged({ state: "loading", solution: "Grid.sln" });
    s.first.cityLoaded(gridCity().city, full);
    s.first.statusChanged(ready);
    await s.pass(60_000);
    expect(s.renderer.grows).toHaveLength(1);
    expect(s.renderer.frames).toHaveLength(frames);
    expect(s.first.phase).toBe("done");
  });

  it("grows only the new buildings of a reloaded model", async () => {
    const s = setup();
    const older = gridCity().city;
    const added = grid.buildings[1]![2]!;
    older.strings[older.idRef[added]!] = "not there yet";
    s.first.cityLoaded(older, null);
    s.renderer.finishGrowth();
    await s.pass(0);
    s.first.sceneArrived();

    s.first.cityLoaded(full, older);
    expect(s.renderer.grows).toHaveLength(2);
    const starts = s.renderer.grows[1]!;
    expect(starts[added]).toBe(0);
    expect([...starts].filter((x) => x !== STANDS)).toHaveLength(1);
    expect(s.first.phase).toBe("done");
  });

  it("ends a running flight when the city is replaced", async () => {
    const s = setup();
    await openAndGrow(s);
    expect(s.first.phase).toBe("flight");
    s.first.cityLoaded(gridCity().city, full);
    expect(s.first.phase).toBe("done");
    expect(s.first.caption).toBeNull();
  });

  it("respects reduced motion: no growth, no turning, each station a short cross-fade with its caption", async () => {
    const s = setup({ reducedMotion: () => true });
    s.renderer.flights = "real";
    s.first.cityLoaded(site, null);
    expect(s.renderer.orbits).toHaveLength(0);
    s.first.cityLoaded(full, site);
    s.first.statusChanged(ready);
    expect(s.renderer.grows).toHaveLength(0);
    await s.pass(0);
    expect(s.first.phase).toBe("flight");
    expect(s.first.caption?.step).toBe(1);
    await s.pass(5000);
    expect(s.first.caption?.step).toBe(2);
    await s.pass(4500);
    expect(s.first.caption?.step).toBe(3);
    await s.pass(4500);
    expect(s.first.phase).toBe("done");
    // No flight and no turn, and no hard cut either: the picture of before fades out over the new place.
    expect(s.renderer.frames.map((f) => f.transition)).toEqual(["fade", "fade", "fade", "fade"]);
    expect(s.renderer.orbits).toHaveLength(0);
  });

  it("waits with the flight until the page is visible, and records that it was hidden", async () => {
    let hidden = true;
    let visible: (() => void) | null = null;
    const withdrawn = vi.fn();
    const s = setup({
      hidden: () => hidden,
      whenVisible: (callback) => {
        visible = callback;
        return withdrawn;
      },
    });
    await openAndGrow(s);
    expect(s.first.timings?.hidden).toBe(true);
    await s.pass(30_000);
    expect(s.first.phase).toBe("done"); // the city stands; nothing waits for a frame
    expect(s.renderer.frames).toHaveLength(0);

    hidden = false;
    visible!();
    await s.pass(0);
    expect(withdrawn).toHaveBeenCalled();
    expect(s.first.phase).toBe("flight");
    expect(s.first.caption?.step).toBe(1);
  });

  it("drops a flight that waited for a visible page when Claude shows something first", async () => {
    let hidden = true;
    let visible: (() => void) | null = null;
    const s = setup({ hidden: () => hidden, whenVisible: (callback) => ((visible = callback), () => {}) });
    await openAndGrow(s);
    s.first.sceneArrived();
    hidden = false;
    visible!();
    await s.pass(60_000);
    expect(s.renderer.frames).toHaveLength(0);
    expect(s.first.phase).toBe("done");
  });
});

describe("FirstStart: the card after the first flight", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it("appears when the flight ends and goes with the next input", async () => {
    const s = setup();
    await openAndGrow(s);
    expect(s.first.welcome).toBe(false); // not during the flight
    await s.pass(60_000);
    expect(s.first.phase).toBe("done");
    expect(s.first.welcome).toBe(true);
    expect(s.storage.getItem(WELCOME_KEY)).toBe("1");
    expect(s.first.userInput()).toBeNull();
    expect(s.first.welcome).toBe(false);
  });

  it("appears when the user skips the flight; the skipping input does not close it", async () => {
    const s = setup();
    await openAndGrow(s);
    await s.pass(3000);
    expect(s.first.userInput()).toBe("flight");
    expect(s.first.welcome).toBe(true);
    s.first.dismissWelcome(); // a button on the card was used
    expect(s.first.welcome).toBe(false);
  });

  it("appears when the camera reports the skip", async () => {
    const s = setup();
    s.renderer.flights = "real";
    await openAndGrow(s);
    s.renderer.interruptFlight();
    await s.pass(0);
    expect(s.first.welcome).toBe(true);
  });

  it("does not appear when Claude takes over, and goes when Claude shows something", async () => {
    const claude = setup();
    await openAndGrow(claude);
    claude.first.sceneArrived();
    await claude.pass(60_000);
    expect(claude.first.welcome).toBe(false);
    expect(claude.storage.getItem(WELCOME_KEY)).toBeNull();

    const later = setup();
    await openAndGrow(later);
    await later.pass(60_000);
    expect(later.first.welcome).toBe(true);
    later.first.sceneArrived();
    expect(later.first.welcome).toBe(false);
  });

  it("shows once ever: not after a replay, not for another solution", async () => {
    const s = setup();
    await openAndGrow(s);
    await s.pass(60_000);
    s.first.dismissWelcome();
    expect(s.first.replay()).toBe(true);
    await s.pass(60_000);
    expect(s.first.phase).toBe("done");
    expect(s.first.welcome).toBe(false);

    const renderer = new StageRenderer();
    const other = new FirstStart(renderer, { storage: s.storage });
    other.statusChanged({ state: "ready", solution: "Other.sln", facts });
    other.cityLoaded(full, null);
    renderer.finishGrowth();
    await vi.advanceTimersByTimeAsync(60_000);
    expect(renderer.frames.length).toBeGreaterThan(0); // the flight ran
    expect(other.welcome).toBe(false);
  });

  it("works without storage for as long as the page lives", async () => {
    const s = setup({ storage: null });
    await openAndGrow(s);
    await s.pass(60_000);
    expect(s.first.welcome).toBe(true);
    s.first.userInput();
    s.first.replay();
    await s.pass(60_000);
    expect(s.first.welcome).toBe(false);
  });
});
