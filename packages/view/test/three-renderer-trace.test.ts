// The whole 3D city (`ThreeCityRenderer`) run through fixed steps in Node, on a WebGL 2 context that writes down every
// call (`three-trace-kit.ts`): mounting, cities, states, colours, arcs, every time of day and landscape, the map from
// above, flights, the wheel, drags, keys, the opened building, previews, marks, sites, the trail, the pointer, aircraft,
// picks, growing, the graphics levels and their automatic, benchmarks, the postcard, a lost context, suspending and
// disposing. The tests check that the run draws what each step is about and that two runs draw exactly the same.
//
// The trace is the measure of a change that should change nothing (a refactoring): with `THREE_TRACE_DIR` set, each
// run writes its trace and its digest there; with `THREE_TRACE_EXPECT` set to such a folder, a run must give the
// digests written there before the change.

import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { NodeKind, SCENERIES, type CityPackage } from "@codecivitas/core";
import { afterEach, describe, expect, it } from "vitest";
import { airportSite } from "../src/render/airport.js";
import { tileOfInstance, type CityIndex } from "../src/render/city-index.js";
import { STANDS } from "../src/render/growth.js";
import { TileLod } from "../src/render/lod.js";
import { greensOf } from "../src/render/greens.js";
import { setMotionSource } from "../src/render/motion-pref.js";
import { specialSceneOf } from "../src/render/special-places.js";
import { ThreeCityRenderer, type ThreeCityRendererOptions } from "../src/render/three/renderer.js";
import { NodeState, type RenderArc } from "../src/render/types.js";
import { ser, type FakeCanvas } from "./flat-trace-kit.js";
import { gridCity, sampleCity } from "./helpers.js";
import { ThreeKit, type PageCanvas } from "./three-trace-kit.js";

const EDGE_KINDS = ["call", "inherit", "use", "inject", "event"] as const;

interface Places {
  buildings: number[];
  districts: number[];
  cities: number[];
}

function placesOf(city: CityPackage): Places {
  const out: Places = { buildings: [], districts: [], cities: [] };
  for (let i = 1; i < city.nodeCount; i++) {
    if (city.kind[i] === NodeKind.Building) out.buildings.push(i);
    else if (city.kind[i] === NodeKind.District) out.districts.push(i);
    else if (city.kind[i] === NodeKind.City) out.cities.push(i);
  }
  return out;
}

function idOf(city: CityPackage, i: number): string {
  return city.strings[city.idRef[i]!] ?? String(i);
}

/** `n` arcs between buildings spread over the city, of every kind, pattern and override. */
function arcsOf(city: CityPackage, p: Places, n: number): RenderArc[] {
  const b = p.buildings;
  const out: RenderArc[] = [];
  for (let k = 0; k < n; k++) {
    const from = b[(k * 37 + 3) % b.length]!;
    const to = b[(k * 101 + 11) % b.length]!;
    if (from === to) continue;
    const arc: RenderArc = {
      from,
      to,
      arc: { from: idOf(city, from), to: idOf(city, to), kind: EDGE_KINDS[k % EDGE_KINDS.length]!, count: 1 + ((k * 7) % 23), edges: 1 + (k % 3), uncertain: k % 5 === 0, distance: 1 + (k % 3) },
    };
    if (k % 11 === 0) arc.color = "#d2691e";
    if (k % 13 === 0) arc.width = 3.5;
    if (k % 17 === 0) arc.opacity = 0.4;
    if (k % 19 === 0) arc.pattern = "dotted";
    if (k % 23 === 0) arc.even = true;
    out.push(arc);
  }
  // A city and a district as ends: collapsed relations.
  if (p.cities.length > 1) out.push({ from: p.cities[0]!, to: p.cities[1]!, arc: { from: idOf(city, p.cities[0]!), to: idOf(city, p.cities[1]!), kind: "use", count: 40, edges: 9, uncertain: false, distance: 1 } });
  if (p.districts.length > 1) out.push({ from: p.districts[0]!, to: b[5]!, arc: { from: idOf(city, p.districts[0]!), to: idOf(city, b[5]!), kind: "call", count: 12, edges: 4, uncertain: true, distance: 2 } });
  return out;
}

/** What a run did: its trace and a few counts to tell that it drew. */
interface Run {
  digest: string;
  lines: number;
  ops: Map<string, number>;
  draws: number;
  stats: string[];
}

/** A moment of the growth run: the level of every tile, and what the frame before cost. */
interface GrowthView {
  label: string;
  lod: string;
  drawCalls: number;
  triangles: number;
  /** Tiles that draw buildings one by one with their far level (`BuildingLayer.riserTiles`). */
  risers: number;
}

interface GrowthRun extends Run {
  views: GrowthView[];
}

/** Writes down a call and what it gave or threw. */
function call<T>(kit: ThreeKit, name: string, fn: () => T): T | undefined {
  try {
    const out = fn();
    if (out instanceof Promise) {
      kit.log(`${name} -> promise`);
      out.then(
        (v) => kit.log(`${name} resolved ${ser(v)}`),
        (e: Error) => kit.log(`${name} rejected ${e.message}`),
      );
      return out;
    }
    kit.log(`${name} -> ${ser(out)}`);
    return out;
  } catch (e) {
    kit.log(`${name} threw ${(e as Error).message}`);
    return undefined;
  }
}

function stats(kit: ThreeKit, r: ThreeCityRenderer, run: { stats: string[] }): void {
  const s = ser(r.stats());
  run.stats.push(s);
  kit.log(`stats ${s}`);
  kit.log(`fields frameCount=${r.frameCount} buildMs=${ser(r.buildMs)} flying=${r.flying} daylight=${r.daylightMode} lodPixels=${r.lodPixels} context=${r.contextState} azimuth=${ser(r.viewAzimuth())}`);
}

const centre = (canvas: PageCanvas): [number, number] => [canvas.rectLeft + canvas.clientWidth / 2, canvas.rectTop + canvas.clientHeight / 2];

/** Every pick over a grid of the canvas, and at some nodes. */
function picks(kit: ThreeKit, r: ThreeCityRenderer, canvas: PageCanvas, nodes: readonly number[], grid = 6): void {
  for (let gy = 0; gy <= grid; gy++) {
    for (let gx = 0; gx <= grid; gx++) {
      const x = canvas.rectLeft + (gx / grid) * canvas.clientWidth;
      const y = canvas.rectTop + (gy / grid) * canvas.clientHeight;
      kit.log(`pick ${gx},${gy}: ${ser(r.pick(x, y))} ${ser(r.pickFeature(x, y))} ${ser(r.pickLot(x, y))} ${ser(r.pickAgent(x, y))} ${ser(r.pickAgentCalls(x, y))} ${ser(r.pickSlab(x, y))}`);
    }
  }
  for (const n of nodes) {
    const p = r.screenPoint(n);
    kit.log(`screenPoint ${n}: ${ser(p)} floor ${ser(r.screenPoint(n, 3))} aim ${ser(r.screenAim(n))}`);
    if (p) kit.log(`pick at ${n}: ${ser(r.pick(p.x, p.y))} ${ser(r.pickFeature(p.x, p.y))} ${ser(r.pickLot(p.x, p.y))}`);
  }
  kit.log(`inView ${ser(r.inView())} groundView ${ser(r.groundView())}`);
}

function pointer(kit: ThreeKit, canvas: PageCanvas, type: string, pointerId: number, clientX: number, clientY: number, button = 0): void {
  kit.log(`event ${type} ${pointerId} ${clientX},${clientY} ${button}`);
  const event = { pointerId, clientX, clientY, button, buttons: type === "pointerup" ? 0 : button === 2 ? 2 : 1, pointerType: "mouse", ctrlKey: false, shiftKey: false, metaKey: false, altKey: false, preventDefault: () => {} };
  canvas.dispatch(type, event);
  // camera-controls listens for the rest of a drag on the document.
  if (type !== "pointerdown") canvas.ownerDocument.dispatch(type, event);
}

function wheel(kit: ThreeKit, canvas: PageCanvas, deltaY: number, deltaMode: number, clientX: number, clientY: number, shiftKey = false): void {
  kit.log(`event wheel ${deltaY} ${deltaMode} ${clientX},${clientY} ${shiftKey}`);
  canvas.dispatch("wheel", { deltaY, deltaX: 0, deltaMode, clientX, clientY, shiftKey, ctrlKey: false, metaKey: false, altKey: false, preventDefault: () => kit.log("wheel.preventDefault()") });
}

function finish(kit: ThreeKit, name: string, run: { stats: string[] }): Run {
  const out: Run = { digest: kit.trace.digest(), lines: kit.trace.count, ops: kit.trace.ops, draws: kit.canvases.reduce((n, c) => n + ((c as PageCanvas).glDraws ?? 0), 0), stats: run.stats };
  const dir = process.env.THREE_TRACE_DIR;
  if (dir) {
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, `${name}.trace.txt`), (kit.trace.lines ?? []).join("\n") + "\n");
    writeFileSync(join(dir, `${name}.digest.txt`), `${out.digest} ${out.lines}\n`);
  }
  return out;
}

/** The digest a run must give, from a run written before (`THREE_TRACE_EXPECT`); null when none is asked for. */
function expected(name: string): string | null {
  const dir = process.env.THREE_TRACE_EXPECT;
  return dir ? readFileSync(join(dir, `${name}.digest.txt`), "utf8").trim() : null;
}

function captured(c: { canvas: HTMLCanvasElement; scaled: boolean } | null): unknown {
  return c ? { canvas: (c.canvas as unknown as FakeCanvas).traceId, width: c.canvas.width, height: c.canvas.height, scaled: c.scaled } : null;
}

const lotOf = (city: CityPackage, n: number) => ({ x: city.lot[n * 4]!, z: city.lot[n * 4 + 1]!, w: city.lot[n * 4 + 2]!, d: city.lot[n * 4 + 3]! });

/** The small city: every public member, every time of day and landscape, every preview and mark. */
async function cityRun(): Promise<Run> {
  const kit = new ThreeKit(!!process.env.THREE_TRACE_DIR);
  const restore = kit.install();
  const run = { stats: [] as string[] };
  try {
    const city = sampleCity("S", 7);
    const other = sampleCity("S", 11);
    const p = placesOf(city);
    const b = p.buildings;
    const [x, y, z] = [b[10]!, b[200]!, b[333]!];
    const lot = (n: number) => lotOf(city, n);
    const canvas = kit.canvas(960, 640);
    const el = canvas as unknown as HTMLCanvasElement;
    const [mx, my] = centre(canvas);
    const r = new ThreeCityRenderer();

    // A page whose canvases give no WebGL: mounting fails and says why.
    kit.webgl = false;
    const blind = new ThreeCityRenderer();
    call(kit, "mount without webgl", () => blind.mount(el));
    call(kit, "blind state", () => [blind.contextState, blind.stats().gpu]);
    kit.webgl = true;

    // Before mounting: everything is kept or answered without a canvas.
    stats(kit, r, run);
    call(kit, "setStates before load", () => r.setStates(new Uint8Array(4)));
    call(kit, "setColors before load", () => r.setColors(null));
    call(kit, "setArcs before load", () => r.setArcs(arcsOf(city, p, 5)));
    call(kit, "setAgents before load", () => r.setAgents([{ name: "Early", working: true }]));
    call(kit, "setAgentCalls before load", () => r.setAgentCalls([{ id: "0", agent: "early", name: "Early", running: true }]));
    call(kit, "picks unmounted", () => [r.pick(5, 5), r.pickFeature(5, 5), r.pickLot(5, 5), r.pickAgent(5, 5), r.pickAgentCalls(5, 5), r.pickSlab(5, 5), r.screenPoint(3), r.screenAim(3), r.inView(), r.groundView(), r.framedShare([1]), r.viewAzimuth(), r.flying]);
    call(kit, "previews before load", () => [r.dragPreview(3, { x: 1, z: 1 }), r.planPreview(null), r.setLotMarks(null), r.setConstruction(null), r.setCutaway(null), r.lookAtGround(1, 1), r.drive(null), r.setNavigation(50, true)]);
    call(kit, "grow before load", () => r.grow(new Float32Array(3)));
    call(kit, "orbit unmounted", () => r.orbit(10));
    call(kit, "frame unmounted", () => r.frame({ nodes: [], transition: "cut" }));
    call(kit, "glideIntoFree unmounted", () => r.glideIntoFree([1]));
    call(kit, "benchmark unmounted", () => r.benchmark());
    call(kit, "capture unmounted", () => r.capture({ width: 100, height: 100, view: "city" }));
    call(kit, "useMeter unmounted", () => r.useMeter("sync"));
    call(kit, "useMeter unmounted back", () => r.useMeter());
    call(kit, "setScenery winter", () => r.setScenery("winter"));
    call(kit, "setDaylight night", () => r.setDaylight("night"));
    call(kit, "setMapView before mount", () => r.setMapView(true));
    call(kit, "holdCamera before mount", () => r.holdCamera(true));
    call(kit, "load before mount", () => r.load(city));
    call(kit, "suspend unmounted", () => r.suspend());
    call(kit, "resume unmounted", () => r.resume());
    call(kit, "mount", () => r.mount(el));
    call(kit, "mount again", () => r.mount(el));
    const camera: number[] = [];
    const off = r.onCameraChange(() => camera.push(kit.clock));
    await kit.frames(4);
    stats(kit, r, run);
    call(kit, "holdCamera off", () => r.holdCamera(false));
    call(kit, "setMapView off", () => r.setMapView(false, "cut"));
    call(kit, "setScenery woodland", () => r.setScenery("woodland"));
    call(kit, "setScenery same", () => r.setScenery("woodland"));
    call(kit, "setDaylight day", () => r.setDaylight("day"));
    call(kit, "setDaylight same", () => r.setDaylight("day"));
    await kit.frames(30);
    stats(kit, r, run);

    // States: a selection, the pointer on one, some hidden, some dimmed, some lit.
    const states = new Uint8Array(city.nodeCount);
    states[x] = NodeState.Selected;
    states[y] = NodeState.Hovered;
    states[p.districts[2]!] = NodeState.Selected;
    for (let k = 300; k < 330; k++) states[b[k]!] = NodeState.Hidden;
    for (let k = 400; k < 600; k++) states[b[k]!] = NodeState.Dimmed;
    for (let k = 400; k < 600; k += 9) states[b[k]!] = NodeState.Highlighted;
    for (let k = 600; k < 700; k++) states[b[k]!] = k % 2 === 0 ? NodeState.Hatched : NodeState.Dotted | NodeState.Highlighted;
    states[p.districts[5]!] = NodeState.Dimmed;
    states[p.districts[6]!] = NodeState.Hidden;
    states[p.cities[1]!] = NodeState.Dimmed;
    call(kit, "setStates wrong", () => r.setStates(new Uint8Array(3)));
    call(kit, "setStates", () => r.setStates(states));
    await kit.frames(3);
    const colors = new Uint16Array(city.nodeCount);
    for (let i = 0; i < colors.length; i++) colors[i] = i % 4;
    const palette = ["#e6194b", "#3cb44b", "#ffe119", "#4363d8"];
    call(kit, "setColors wrong", () => r.setColors(new Uint16Array(2), ["#000000"]));
    call(kit, "setColors", () => r.setColors(colors, palette));
    await kit.frames(3);
    const arcs = arcsOf(city, p, 60);
    call(kit, "setArcs", () => r.setArcs(arcs, [{ node: x, text: "12 callers in Web" }, { node: p.cities[0]!, text: "a city", color: "#3366cc" }, { node: y, text: "gate", at: { x: 10, z: 10 } }, { node: -4, text: "bad" }]));
    await kit.frames(30);
    stats(kit, r, run);
    picks(kit, r, canvas, [x, y, z, p.districts[0]!, p.cities[0]!, 0, -1, city.nodeCount]);
    // A canvas the page gives no size: nothing is under the pointer.
    canvas.layout(0, 0);
    picks(kit, r, canvas, [x], 1);
    call(kit, "framedShare without size", () => r.framedShare([x]));
    canvas.layout(960, 640);

    // Flights: to a building, to floors, a fade, a short one, one that interrupts another, one that keeps the view.
    call(kit, "frame fly", () => r.frame({ nodes: [x], transition: "fly" }));
    await kit.frames(90);
    call(kit, "flying", () => r.flying);
    await kit.frames(60);
    picks(kit, r, canvas, [x, y], 4);
    call(kit, "frame floors", () => r.frame({ nodes: [y], distance: "floors", transition: "cut" }));
    await kit.frames(3);
    call(kit, "frame floors of two", () => r.frame({ nodes: [y, z], distance: "floors", transition: "cut" }));
    await kit.frames(3);
    call(kit, "frame land fade", () => r.frame({ nodes: [p.districts[1]!], distance: "land", transition: "fade" }));
    await kit.frames(30);
    // A fade over a fade: the first copy of the picture is gone before it began to fade.
    call(kit, "frame fade", () => r.frame({ nodes: [x], transition: "fade" }));
    await kit.step(16);
    call(kit, "frame fade over fade", () => r.frame({ nodes: [y], transition: "fade" }));
    await kit.frames(30);
    call(kit, "frame fly short", () => r.frame({ nodes: [x, y, 99999, -1], transition: "fly", durationMs: 200, durationMaxMs: 300 }));
    await kit.frames(5);
    call(kit, "frame interrupts", () => r.frame({ nodes: [z], transition: "fly" }));
    await kit.frames(120);
    call(kit, "frame keeps view", () => r.frame({ nodes: [x], keepView: true, transition: "fly", durationMs: 300 }));
    await kit.frames(40);
    call(kit, "frame keeps view cut", () => r.frame({ nodes: [y], keepView: true, transition: "cut" }));
    await kit.frames(4);
    stats(kit, r, run);

    // Every time of day and landscape, each fading over the last; arcs set at dusk pulse.
    for (const daylight of ["dusk", "deep-dusk", "day", "night", "day"] as const) {
      call(kit, `setDaylight ${daylight}`, () => r.setDaylight(daylight));
      if (daylight === "dusk") call(kit, "setArcs at dusk", () => r.setArcs(arcs.slice(0, 20)));
      await kit.frames(40);
      stats(kit, r, run);
    }
    call(kit, "setArcs none", () => r.setArcs([]));
    await kit.frames(3);
    call(kit, "setArcs fade in", () => r.setArcs(arcs));
    await kit.frames(40);
    for (const scenery of [...SCENERIES, "winter", "woodland"] as const) {
      call(kit, `setScenery ${scenery}`, () => r.setScenery(scenery));
      await kit.frames(6);
    }
    stats(kit, r, run);

    // The special places and car parks of the cities, with their city as it is, dimmed and hidden.
    const specials = specialSceneOf(city).sites;
    const parks = greensOf(city).carParks ?? [];
    const features = (grid: number): string => {
      const out: string[] = [];
      for (let gy = 0; gy <= grid; gy++) for (let gx = 0; gx <= grid; gx++) out.push(ser(r.pickFeature(canvas.rectLeft + (gx / grid) * canvas.clientWidth, canvas.rectTop + (gy / grid) * canvas.clientHeight)));
      return out.join(" ");
    };
    const placesPicked = async (grid = 0): Promise<void> => {
      for (const s of specials) {
        r.lookAtGround(s.cx, s.cz, "cut");
        await kit.frames(2);
        kit.log(`special ${s.index}: ${ser(r.pickFeature(mx, my))} ${ser(r.pick(mx, my))} ${ser(r.pickFeature(mx + 40, my + 25))} ${grid > 0 ? features(grid) : ""}`);
      }
      for (const c of parks.slice(0, 6)) {
        r.lookAtGround((c.x0 + c.x1) / 2, (c.z0 + c.z1) / 2, "cut");
        await kit.frames(2);
        kit.log(`car park ${c.node}: ${ser(r.pickFeature(mx, my))} ${ser(r.pickLot(mx, my))} ${grid > 0 ? features(grid) : ""}`);
      }
    };
    call(kit, "frame district", () => r.frame({ nodes: [p.districts[0]!], distance: "district", transition: "cut" }));
    await kit.frames(3);
    await placesPicked();
    const owners = new Uint8Array(states);
    for (const s of specials) if (s.owner >= 0) owners[s.owner] = NodeState.Dimmed;
    for (const c of parks) owners[c.node] = NodeState.Hidden;
    call(kit, "setStates owners", () => r.setStates(owners));
    await kit.frames(2);
    await placesPicked();
    call(kit, "setStates back", () => r.setStates(states));
    await kit.frames(2);
    // Mountains, water, forests and the land abroad: features of the landscape under the pointer, from the land's view.
    call(kit, "frame land", () => r.frame({ nodes: [], distance: "land", transition: "cut" }));
    await kit.frames(3);
    picks(kit, r, canvas, [], 12);

    // The agents at the airport, their tool calls, and what is picked there.
    call(kit, "setAgents", () => r.setAgents([{ name: "Claude", working: true }, { name: "Codex", working: false }]));
    call(kit, "setAgentCalls", () =>
      r.setAgentCalls([
        { id: "1", agent: "claude", name: "Claude", running: true },
        { id: "2", agent: "claude", name: "Claude", running: false },
        { id: "3", agent: "codex", name: "Codex", running: true },
      ]),
    );
    await kit.frames(30);
    stats(kit, r, run);
    const airport = airportSite(city.lot);
    call(kit, "lookAtGround airport", () => r.lookAtGround((airport.bounds.minX + airport.bounds.maxX) / 2, (airport.bounds.minZ + airport.bounds.maxZ) / 2));
    await kit.frames(400);
    stats(kit, r, run);
    picks(kit, r, canvas, [], 8);
    for (const s of [...airport.stands, ...airport.pads]) {
      r.lookAtGround(s.x, s.z, "cut");
      await kit.frames(2);
      kit.log(`stand ${ser(s.x)},${ser(s.z)}: ${ser(r.pickAgent(mx, my))} ${ser(r.pickAgentCalls(mx, my))} ${ser(r.pickFeature(mx, my))}`);
    }
    // The small aircraft that stood after its calls leaves on a timer of its own.
    call(kit, "setAgentCalls none", () => r.setAgentCalls([]));
    await kit.frames(60, 250);
    call(kit, "setAgents cut", () => r.setAgents([{ name: "Claude", working: false }, { name: "OpenCode", working: true }], "cut"));
    call(kit, "setAgentCalls cut", () => r.setAgentCalls([{ id: "9", agent: "opencode", name: "OpenCode", running: true }], "cut"));
    await kit.frames(20);
    stats(kit, r, run);
    call(kit, "setAgents one", () => r.setAgents([{ name: "Claude", working: false }]));
    await kit.frames(200);
    call(kit, "frame home", () => r.frame({ nodes: [], transition: "cut" }));
    await kit.frames(3);

    // The trail of the agent, pulsing while frames are quick, and the mark of pointing.
    const trail = {
      prints: [
        { node: x, color: "#e6194b", age: "fresh" as const, stale: false },
        { node: y, color: "#3cb44b", color2: "#4363d8", age: "recent" as const, stale: false },
        { node: z, color: "#e6194b", age: "earlier" as const, stale: true },
        { node: b[301]!, color: "#e6194b", age: "fresh" as const, stale: false },
      ],
      floors: [
        { node: x, from: 0, to: 0.4, color: "#e6194b", age: "fresh" as const, stale: false },
        { node: y, from: 0.2, to: 1, color: "#3cb44b", age: "earlier" as const, stale: true },
      ],
      glows: [
        { node: x, distance: 0 as const },
        { node: y, distance: 1 as const, from: x },
        { node: z, distance: 2 as const, from: x },
      ],
    };
    call(kit, "setTrail null first", () => r.setTrail(null));
    call(kit, "setTrail", () => r.setTrail(trail));
    await kit.frames(12, 30);
    call(kit, "setPointer", () => r.setPointer(y));
    call(kit, "setPointer same", () => r.setPointer(y));
    await kit.frames(8, 30);
    stats(kit, r, run);
    call(kit, "frame pointer", () => r.frame({ nodes: [y], distance: "close", transition: "cut" }));
    await kit.frames(8, 30);
    stats(kit, r, run);
    // A city that is slow to draw keeps its footprints still.
    kit.cost.drawMs = 0.8;
    await kit.frames(12, 60);
    stats(kit, r, run);
    kit.cost.drawMs = 0.004;
    call(kit, "setTrail again", () => r.setTrail({ ...trail }));
    await kit.frames(6, 60);
    call(kit, "setPointer district", () => r.setPointer(p.districts[0]!));
    await kit.frames(4, 60);
    call(kit, "screenAim behind", () => [r.screenAim(b[b.length - 1]!), r.screenAim(b[0]!), r.screenAim(-1)]);
    call(kit, "setPointer hidden", () => r.setPointer(b[305]!));
    await kit.frames(2);
    call(kit, "setPointer bad", () => r.setPointer(1.5));
    await kit.frames(2);
    stats(kit, r, run);
    call(kit, "capture current", () => captured(r.capture({ width: 640, height: 400, view: "current" })));
    call(kit, "setTrail null", () => r.setTrail(null));
    call(kit, "setPointer null", () => r.setPointer(null));
    await kit.frames(3);

    // A drag: every state, with free lots, then let go.
    const free = [lot(b[20]!), lot(b[21]!), { x: NaN, z: 0, w: 1, d: 1 }, lot(b[22]!)];
    call(kit, "frame x", () => r.frame({ nodes: [x], distance: "district", transition: "cut" }));
    for (const state of ["ok", "swap", "blocked", "other-district"] as const) {
      call(kit, `dragPreview ${state}`, () => r.dragPreview(x, { x: lot(b[21]!).x, z: lot(b[21]!).z }, state, free));
      await kit.frames(2);
      stats(kit, r, run);
    }
    picks(kit, r, canvas, [x, b[21]!, b[22]!], 3);
    call(kit, "setColors under a drag", () => r.setColors(colors, palette));
    call(kit, "dragPreview same", () => r.dragPreview(x, { x: lot(b[21]!).x, z: lot(b[21]!).z }, "other-district", free));
    call(kit, "dragPreview home", () => r.dragPreview(x, { x: lot(x).x, z: lot(x).z }, "ok"));
    await kit.frames(2);
    call(kit, "holdCamera", () => r.holdCamera(true));
    pointer(kit, canvas, "pointerdown", 1, 300, 300);
    pointer(kit, canvas, "pointermove", 1, 360, 330);
    pointer(kit, canvas, "pointerup", 1, 360, 330);
    call(kit, "holdCamera off", () => r.holdCamera(false));
    call(kit, "dragPreview end", () => r.dragPreview(x, null));
    call(kit, "dragPreview end again", () => r.dragPreview(x, null));
    await kit.frames(2);
    call(kit, "dragPreview district", () => r.dragPreview(p.districts[0]!, { x: 0, z: 0 }));
    await kit.frames(2);

    // A plan: arrivals (an estimate, a conflict, a part of a split), departures, outlines, areas, floors, labels, room.
    const plan = {
      arrivals: [
        { node: y, x: lot(b[30]!).x, z: lot(b[30]!).z },
        { node: z, x: lot(b[31]!).x, z: lot(b[31]!).z, estimate: true, label: "Moved" },
        { node: b[32]!, x: lot(b[33]!).x, z: lot(b[33]!).z, conflict: true },
        { node: b[34]!, x: lot(b[35]!).x + 1, z: lot(b[35]!).z, w: 4, d: 3, height: 9, label: "Split" },
      ],
      leaving: [b[40]!, b[41]!],
      touched: [b[42]!],
      outlines: [{ node: b[43]!, district: p.districts[3]! }],
      areas: [lot(p.districts[3]!)],
      floors: [{ node: b[44]!, bottom: 0, top: 3, kind: "leaves" as const }, { node: b[45]!, bottom: 6, top: 9, kind: "arrives" as const }],
      labels: [{ node: b[46]!, text: "New type" }, { node: b[47]!, text: "Higher", height: 4 }],
      room: [{ node: b[48]!, x: lot(b[49]!).x, z: lot(b[49]!).z }],
    };
    call(kit, "planPreview", () => r.planPreview(plan));
    await kit.frames(3);
    stats(kit, r, run);
    picks(kit, r, canvas, [y, z, b[40]!, b[41]!], 3);
    call(kit, "planPreview same", () => r.planPreview(plan));
    // The place settled: the ghost glides there, and from the middle of that glide to the next place.
    const settled = { ...plan, arrivals: [{ ...plan.arrivals[0]!, x: lot(b[36]!).x, z: lot(b[36]!).z }, ...plan.arrivals.slice(1)] };
    call(kit, "planPreview glide", () => r.planPreview(settled, { glide: true }));
    await kit.frames(8);
    stats(kit, r, run);
    call(kit, "planPreview glide on", () => r.planPreview({ ...settled, arrivals: [{ ...settled.arrivals[0]!, x: lot(b[37]!).x, z: lot(b[37]!).z }, ...settled.arrivals.slice(1)] }, { glide: true }));
    await kit.frames(40);
    stats(kit, r, run);
    call(kit, "setDaylight dusk plan", () => r.setDaylight("dusk"));
    await kit.frames(20);
    call(kit, "setColors null", () => r.setColors(null));
    call(kit, "planPreview fewer", () => r.planPreview({ ...plan, labels: plan.labels.slice(0, 1) }));
    await kit.frames(3);
    // A drag over a plan: the drag is the one picture on screen.
    call(kit, "dragPreview over plan", () => r.dragPreview(x, { x: lot(b[21]!).x, z: lot(b[21]!).z }, "ok", free));
    call(kit, "planPreview under drag", () => r.planPreview(settled, { glide: true }));
    await kit.frames(3);
    stats(kit, r, run);
    call(kit, "dragPreview over plan end", () => r.dragPreview(x, null));
    call(kit, "setColors back", () => r.setColors(colors, palette));
    call(kit, "setDaylight day plan", () => r.setDaylight("day"));
    await kit.frames(20);
    call(kit, "planPreview empty", () => r.planPreview({ arrivals: [], leaving: [], touched: [], outlines: [], areas: [], floors: [], labels: [] }));
    await kit.frames(2);
    call(kit, "planPreview null", () => r.planPreview(null));
    await kit.frames(2);

    // Frames of a lens on lots, marks on signs, panels on roofs, building sites, an opened building, room kept clear.
    call(kit, "setLotMarks", () => r.setLotMarks([lot(b[50]!), { ...lot(b[51]!), color: "#ff00ff" }, lot(p.districts[4]!)]));
    await kit.frames(2);
    stats(kit, r, run);
    call(kit, "setSignMarks", () => r.setSignMarks(new Map([[x, { text: "TODO 3" }], [y, { text: "!", color: [200, 40, 40] as const, colorNight: [250, 90, 90] as const }]])));
    call(kit, "setPartGenerated", () => r.setPartGenerated(new Set([x, y, b[52]!])));
    await kit.frames(2);
    const sites = {
      buildings: [
        { node: x, kind: "renovation" as const, at: Date.now() - 1000 },
        { node: y, kind: "new" as const, at: Date.now() - 500_000 },
        { node: z, kind: "demolition" as const, at: Date.now() - 10, analysed: true },
        ...b.slice(60, 90).map((node) => ({ node, kind: "renovation" as const, at: Date.now() - 2000 })),
      ],
      districts: [
        { node: p.districts[0]!, summary: true, text: "30 of 40 under construction", newFiles: 2, pitText: "2 new files" },
        { node: p.districts[1]!, summary: false, newFiles: 1 },
      ],
    };
    call(kit, "setConstruction", () => r.setConstruction(sites));
    await kit.frames(3);
    stats(kit, r, run);
    call(kit, "frame site", () => r.frame({ nodes: [p.districts[0]!], distance: "district", transition: "cut" }));
    await kit.frames(3);
    stats(kit, r, run);
    call(kit, "frame site close", () => r.frame({ nodes: [b[60]!], distance: "close", transition: "cut" }));
    // Workers walk at a calm rate of frames, and a course of a facade is laid by a timer.
    await kit.frames(60, 20);
    stats(kit, r, run);
    await kit.frames(8, 1500);
    stats(kit, r, run);
    const siteStates = new Uint8Array(states);
    siteStates[x] = NodeState.Dimmed;
    siteStates[y] = NodeState.Hidden;
    call(kit, "setStates sites", () => r.setStates(siteStates));
    call(kit, "setDaylight dusk sites", () => r.setDaylight("deep-dusk"));
    await kit.frames(20);
    call(kit, "frame site far", () => r.frame({ nodes: [], distance: "land", transition: "cut" }));
    await kit.frames(3);
    call(kit, "setDaylight day sites", () => r.setDaylight("day"));
    call(kit, "setStates sites back", () => r.setStates(states));
    await kit.frames(20);

    // The opened building: its slabs come apart, are picked, close on the map from above and open again.
    const slabs = [
      { bottom: 6, top: 9, color: "#e6194b" },
      { bottom: 3, top: 6, color: "#3cb44b", muted: true },
      { bottom: 0, top: 3, color: "#4363d8", hatched: true },
    ];
    const cut = { node: x, slabs, seam: 0.2, mark: 1, hover: null };
    call(kit, "setCutaway bad", () => r.setCutaway({ ...cut, node: p.districts[0]! }));
    call(kit, "setCutaway empty", () => r.setCutaway({ ...cut, slabs: [] }));
    call(kit, "frame floors x", () => r.frame({ nodes: [x], distance: "floors", transition: "cut" }));
    call(kit, "setCutaway", () => r.setCutaway(cut));
    await kit.frames(40);
    stats(kit, r, run);
    picks(kit, r, canvas, [x], 10);
    call(kit, "setCutaway hover", () => r.setCutaway({ ...cut, hover: 2 }));
    await kit.frames(3);
    call(kit, "setColors null opened", () => r.setColors(null));
    call(kit, "setCutaway again", () => r.setCutaway({ ...cut, mark: null }));
    await kit.frames(3);
    call(kit, "setColors opened", () => r.setColors(colors, palette));
    call(kit, "setMapView on", () => r.setMapView(true));
    await kit.frames(80);
    stats(kit, r, run);
    picks(kit, r, canvas, [x, y], 5);
    call(kit, "frame on map", () => r.frame({ nodes: [p.districts[1]!], distance: "district", transition: "fly" }));
    await kit.frames(80);
    call(kit, "frame floors on map", () => r.frame({ nodes: [y], distance: "floors", transition: "cut" }));
    await kit.frames(3);
    wheel(kit, canvas, -240, 0, 500, 320);
    await kit.frames(30);
    wheel(kit, canvas, 300, 0, 200, 200);
    await kit.frames(30);
    pointer(kit, canvas, "pointerdown", 1, 400, 300);
    for (let k = 1; k <= 6; k++) pointer(kit, canvas, "pointermove", 1, 400 + 25 * k, 300 + 10 * k);
    pointer(kit, canvas, "pointerup", 1, 550, 360);
    await kit.frames(30);
    call(kit, "capture city on map", () => captured(r.capture({ width: 800, height: 500, view: "city" })));
    stats(kit, r, run);
    call(kit, "setMapView off", () => r.setMapView(false));
    await kit.frames(80);
    call(kit, "setMapView cut", () => r.setMapView(true, "cut"));
    await kit.frames(3);
    call(kit, "setMapView cut back", () => r.setMapView(false, "cut"));
    await kit.frames(3);
    call(kit, "setCutaway null", () => r.setCutaway(null));
    await kit.frames(40);

    // Room the panels take: labels keep clear, framing uses what is free.
    call(kit, "setLabelKeepOut", () => r.setLabelKeepOut([{ x: 0, y: 0, width: 300, height: 120 }, { x: 5, y: 5, width: 0, height: 9 }]));
    call(kit, "setLabelKeepOut same", () => r.setLabelKeepOut([{ x: 0, y: 0, width: 300, height: 120 }]));
    await kit.frames(3);
    call(kit, "frame site again", () => r.frame({ nodes: [p.districts[0]!], distance: "district", transition: "cut" }));
    await kit.frames(3);
    call(kit, "glideIntoFree without cover", () => r.glideIntoFree([y]));
    await kit.frames(60);
    call(kit, "setFrameCover", () => r.setFrameCover(() => [{ x: 0, y: 0, width: 320, height: 640 }]));
    await kit.frames(3);
    call(kit, "framedShare covered", () => r.framedShare([x]));
    call(kit, "framedShare none", () => r.framedShare([]));
    call(kit, "frame covered", () => r.frame({ nodes: [b[70]!], distance: "close", transition: "cut" }));
    await kit.frames(3);
    call(kit, "glideIntoFree", () => r.glideIntoFree([b[71]!]));
    await kit.frames(60);
    call(kit, "glideIntoFree large", () => r.glideIntoFree([p.cities[0]!]));
    await kit.frames(120);
    call(kit, "glideIntoFree none", () => r.glideIntoFree([-3]));
    call(kit, "setConstruction none", () => r.setConstruction({ buildings: [], districts: [] }));
    call(kit, "setConstruction none again", () => r.setConstruction(null));
    call(kit, "setFrameCover null", () => r.setFrameCover(null));
    call(kit, "setLabelKeepOut none", () => r.setLabelKeepOut([]));
    await kit.frames(2);
    stats(kit, r, run);

    // The pointer: a click, a drag that pans, the right button that turns, the wheel in every mode.
    call(kit, "frame for input", () => r.frame({ nodes: [p.districts[2]!], distance: "district", transition: "cut" }));
    await kit.frames(3);
    pointer(kit, canvas, "pointerdown", 1, 400, 300);
    pointer(kit, canvas, "pointermove", 1, 401, 301);
    pointer(kit, canvas, "pointerup", 1, 401, 301);
    await kit.frames(2);
    pointer(kit, canvas, "pointerdown", 1, 400, 300);
    for (let k = 1; k <= 6; k++) {
      pointer(kit, canvas, "pointermove", 1, 400 + 25 * k, 300 + 10 * k);
      await kit.step(16);
    }
    pointer(kit, canvas, "pointerup", 1, 550, 360);
    await kit.frames(40);
    pointer(kit, canvas, "pointerdown", 2, 500, 300, 2);
    for (let k = 1; k <= 6; k++) {
      pointer(kit, canvas, "pointermove", 2, 500 + 20 * k, 300 - 6 * k, 2);
      await kit.step(16);
    }
    pointer(kit, canvas, "pointerup", 2, 620, 264, 2);
    await kit.frames(40);
    wheel(kit, canvas, -240, 0, 500, 320);
    await kit.frames(30);
    wheel(kit, canvas, 3, 1, 200, 200);
    wheel(kit, canvas, 0.2, 2, 700, 500, true);
    await kit.frames(30);
    stats(kit, r, run);

    // Keys along a street into a building (it is drawn as an outline then), a slow turn, a place on the ground.
    call(kit, "setNavigation", () => r.setNavigation(60, false));
    const door = lot(b[120]!);
    call(kit, "lookAtGround door", () => r.lookAtGround(door.x + door.w / 2, door.z + door.d + 6, "cut"));
    call(kit, "frame door", () => r.frame({ nodes: [b[120]!], distance: "close", transition: "cut" }));
    await kit.frames(3);
    for (let k = 0; k < 6; k++) {
      wheel(kit, canvas, -400, 0, mx, my);
      await kit.frames(12);
    }
    call(kit, "drive", () => r.drive({ forward: 1, right: 0, turn: 0, fast: false }));
    await kit.frames(120);
    stats(kit, r, run);
    picks(kit, r, canvas, [b[120]!], 12);
    // The wheel over the sky: there is no surface to zoom to.
    wheel(kit, canvas, -200, 0, mx, canvas.rectTop + 2);
    wheel(kit, canvas, 200, 0, mx, canvas.rectTop + 2);
    await kit.frames(20);
    // The special places and car parks from the street, where buildings stand before them.
    await placesPicked(12);
    call(kit, "drive fast", () => r.drive({ forward: -1, right: 0.5, turn: 1, tilt: 0.3, fast: true }));
    await kit.frames(30);
    call(kit, "drive stop", () => r.drive(null));
    await kit.frames(20);
    call(kit, "setNavigation back", () => r.setNavigation(45, true));
    call(kit, "frame after drive", () => r.frame({ nodes: [p.cities[0]!], transition: "cut" }));
    await kit.frames(5);
    call(kit, "orbit", () => r.orbit(20));
    call(kit, "orbit again", () => r.orbit(20));
    await kit.frames(20);
    wheel(kit, canvas, 120, 0, 480, 320);
    await kit.frames(20);
    call(kit, "orbit null", () => r.orbit(null));
    call(kit, "orbit then frame", () => r.orbit(10));
    await kit.frames(5);
    call(kit, "frame ends orbit", () => r.frame({ nodes: [y], transition: "cut" }));
    const c0 = city.lot;
    call(kit, "lookAtGround fly", () => r.lookAtGround(c0[0]! + c0[2]! * 0.3, c0[1]! + c0[3]! * 0.6));
    await kit.frames(60);
    call(kit, "lookAtGround cut", () => r.lookAtGround(c0[0]! + c0[2]! * 0.7, c0[1]! + c0[3]! * 0.2, "cut"));
    call(kit, "lookAtGround bad", () => r.lookAtGround(NaN, 0));
    await kit.frames(3);

    // Growing, restarted, ended by its clock; arcs wait for it.
    const starts = new Float32Array(city.nodeCount);
    for (let i = 0; i < starts.length; i++) starts[i] = (i % 50) * 0.02;
    call(kit, "frame land for growth", () => r.frame({ nodes: [], distance: "land", transition: "cut" }));
    call(kit, "grow wrong", () => r.grow(new Float32Array(4)));
    call(kit, "grow none", () => r.grow(null));
    call(kit, "grow", () => r.grow(starts, 0.5));
    await kit.frames(30, 33);
    call(kit, "grow zero", () => r.grow(new Float32Array(city.nodeCount), 0));
    call(kit, "grow again", () => r.grow(starts));
    await kit.frames(20, 33);
    // Out of sight while it grows: the clock runs on, nothing is drawn.
    kit.intersect(false);
    await kit.frames(10, 33);
    call(kit, "frame out of sight", () => r.frame({ nodes: [x], transition: "fade" }));
    kit.intersect(true);
    await kit.frames(80, 33);
    stats(kit, r, run);

    // The graphics levels by hand: each one, the listeners, what cannot be set.
    const offDetail = r.onDetailChange(() => kit.log(`detail changed ${ser(r.stats().detail)}`));
    for (const level of [1, 2, 4, 5, 3] as const) {
      call(kit, `setDetail ${level}`, () => r.setDetail(level));
      await kit.frames(6);
      stats(kit, r, run);
      if (level === 1) {
        // The lowest level: nothing moves by itself, the airport is plain.
        call(kit, "setAgents level 1", () => r.setAgents([{ name: "Claude", working: true }, { name: "Codex", working: true }]));
        call(kit, "setTrail level 1", () => r.setTrail(trail));
        await kit.frames(20);
        stats(kit, r, run);
        // A small aircraft stands while its agent calls tools and is gone a while after, without a frame in between.
        call(kit, "setAgentCalls level 1", () => r.setAgentCalls([{ id: "5", agent: "claude", name: "Claude", running: true }]));
        await kit.frames(5);
        call(kit, "setAgentCalls level 1 over", () => r.setAgentCalls([{ id: "5", agent: "claude", name: "Claude", running: false }]));
        await kit.frames(4);
        stats(kit, r, run);
        await kit.frames(12, 1000);
        stats(kit, r, run);
        call(kit, "setTrail level 1 off", () => r.setTrail(null));
      }
    }
    call(kit, "setDetail same", () => r.setDetail(3));
    call(kit, "setDetail bad", () => r.setDetail(9 as never));
    kit.devicePixelRatio = 3;
    call(kit, "setDetail 5 at ratio 3", () => r.setDetail(5));
    await kit.frames(3);
    kit.devicePixelRatio = 1.5;
    call(kit, "setDetail 3 at ratio 1.5", () => r.setDetail(3));
    offDetail();
    await kit.frames(3);

    // Resizing, a hidden page, a canvas out of sight, reduced motion.
    canvas.layout(800, 500, 20, 30);
    kit.resized();
    await kit.frames(3);
    kit.visibility(true);
    call(kit, "setDaylight hidden", () => r.setDaylight("dusk"));
    call(kit, "frame hidden", () => r.frame({ nodes: [x], transition: "fly" }));
    call(kit, "frame fade hidden", () => r.frame({ nodes: [y], transition: "fade" }));
    call(kit, "setArcs hidden", () => r.setArcs(arcs.slice(0, 10)));
    await kit.frames(3);
    kit.visibility(false);
    await kit.frames(3);
    kit.intersect(false);
    call(kit, "frame unseen", () => r.frame({ nodes: [z], transition: "fly" }));
    await kit.frames(30);
    call(kit, "setStates unseen", () => r.setStates(states));
    await kit.frames(3);
    kit.intersect();
    await kit.frames(30);
    const listeners = new Set<() => void>();
    const motion = { reduced: true, subscribe: (l: () => void) => (listeners.add(l), () => listeners.delete(l)) };
    setMotionSource(motion);
    try {
      for (const l of [...listeners]) l();
      call(kit, "frame reduced", () => r.frame({ nodes: [z], transition: "fly" }));
      await kit.frames(10);
      call(kit, "frame reduced again", () => r.frame({ nodes: [x], transition: "fly" }));
      await kit.frames(40);
      // A page whose canvases give no 2D context, and a canvas outside the page: no cross-fade, the view is there.
      kit.doc.contextless = true;
      call(kit, "frame fade without 2d", () => r.frame({ nodes: [y], transition: "fade" }));
      kit.doc.contextless = false;
      canvas.parentElement = null;
      call(kit, "frame fade without parent", () => r.frame({ nodes: [z], transition: "fade" }));
      canvas.parentElement = { traceId: "parent" };
      await kit.frames(5);
      wheel(kit, canvas, -120, 0, 400, 250);
      call(kit, "setDaylight reduced", () => r.setDaylight("night"));
      call(kit, "setTrail reduced", () => r.setTrail(trail));
      call(kit, "setAgents reduced", () => r.setAgents([{ name: "Claude", working: true }, { name: "Gemini", working: true }]));
      call(kit, "setConstruction reduced", () => r.setConstruction(sites));
      call(kit, "planPreview reduced", () => r.planPreview(plan));
      call(kit, "planPreview reduced glide", () => r.planPreview(settled, { glide: true }));
      await kit.frames(10);
      stats(kit, r, run);
    } finally {
      motion.reduced = false;
      for (const l of [...listeners]) l();
      setMotionSource(null);
    }
    await kit.frames(10);
    call(kit, "setDaylight day again", () => r.setDaylight("day"));
    await kit.frames(40);
    stats(kit, r, run);

    // Suspended and resumed with everything set: the scene is built anew from what was kept.
    call(kit, "grow before suspend", () => r.grow(starts, 3));
    call(kit, "setCutaway before suspend", () => r.setCutaway(cut));
    call(kit, "dragPreview before suspend", () => r.dragPreview(b[21]!, { x: lot(b[22]!).x, z: lot(b[22]!).z }, "ok", free));
    await kit.frames(3);
    call(kit, "suspend", () => r.suspend());
    call(kit, "suspend again", () => r.suspend());
    stats(kit, r, run);
    call(kit, "setDaylight suspended", () => r.setDaylight("dusk"));
    call(kit, "setStates suspended", () => r.setStates(states));
    call(kit, "setScenery suspended", () => r.setScenery("south"));
    call(kit, "setDetail suspended", () => r.setDetail(4));
    call(kit, "setConstruction suspended", () => r.setConstruction({ buildings: [{ node: z, kind: "new", at: Date.now() - 100 }], districts: [] }));
    call(kit, "useMeter suspended", () => r.useMeter("sync"));
    call(kit, "capture suspended", () => r.capture({ width: 100, height: 100, view: "city" }));
    call(kit, "benchmark suspended", () => r.benchmark());
    await kit.frames(3);
    call(kit, "resume", () => r.resume());
    call(kit, "resume again", () => r.resume());
    await kit.frames(5);
    stats(kit, r, run);
    call(kit, "dragPreview after resume", () => r.dragPreview(b[21]!, null));
    call(kit, "setCutaway after resume", () => r.setCutaway(null));
    call(kit, "setDaylight after resume", () => r.setDaylight("day"));
    call(kit, "setDetail after resume", () => r.setDetail(3));
    call(kit, "useMeter after resume", () => r.useMeter());
    call(kit, "setConstruction after resume", () => r.setConstruction(null));
    await kit.frames(120, 33);
    // The context is lost by itself and comes back; then lost while suspended, and back before the renderer resumes.
    call(kit, "context lost", () => kit.loseContext(canvas));
    await kit.frames(3);
    stats(kit, r, run);
    call(kit, "setStates lost", () => r.setStates(states));
    call(kit, "frame lost", () => r.frame({ nodes: [x], transition: "fly" }));
    call(kit, "context restored", () => kit.restoreContext(canvas));
    await kit.frames(5);
    stats(kit, r, run);
    call(kit, "context lost again", () => kit.loseContext(canvas));
    await kit.frames(2);
    call(kit, "suspend lost", () => r.suspend());
    call(kit, "context restored while suspended", () => kit.restoreContext(canvas));
    await kit.frames(2);
    stats(kit, r, run);
    call(kit, "resume restored", () => r.resume());
    await kit.frames(5);
    stats(kit, r, run);

    // Another city, the same city laid out again, the postcard at every size.
    call(kit, "load other", () => r.load(other));
    await kit.frames(5);
    call(kit, "capture city", () => captured(r.capture({ width: 20_000, height: 900, view: "city", pixelRatio: 2 })));
    call(kit, "capture small", () => captured(r.capture({ width: 3, height: 3, view: "current" })));
    call(kit, "capture tall", () => captured(r.capture({ width: 600, height: 1800, view: "city" })));
    call(kit, "capture wide", () => captured(r.capture({ width: 2400, height: 600, view: "city" })));
    kit.limits.maxDrawingBuffer = 1024;
    call(kit, "capture on a small card", () => captured(r.capture({ width: 2000, height: 1500, view: "current" })));
    kit.limits.maxDrawingBuffer = 8192;
    kit.limits.maxViewport = 512;
    call(kit, "capture on a small viewport", () => captured(r.capture({ width: 900, height: 2000, view: "current" })));
    kit.limits.maxViewport = 8192;
    await kit.frames(3);
    stats(kit, r, run);
    call(kit, "frame before relayout", () => r.frame({ nodes: [placesOf(other).districts[1]!], distance: "district", transition: "cut" }));
    await kit.frames(3);
    call(kit, "load same solution", () => r.load({ ...other }));
    await kit.frames(4);
    stats(kit, r, run);
    // A city still being laid out (its first stage), then the full one: the compass direction is kept.
    call(kit, "load site stage", () => r.load({ ...other, stage: "site" }));
    await kit.frames(4);
    call(kit, "orbit on site", () => r.orbit(8));
    await kit.frames(30);
    call(kit, "orbit on site off", () => r.orbit(null));
    picks(kit, r, canvas, [], 3);
    stats(kit, r, run);
    call(kit, "load other again", () => r.load({ ...other, source: { ...other.source, solution: "Other.sln" } }));
    await kit.frames(4);
    stats(kit, r, run);
    const near = placesOf(other).buildings[7]!;
    call(kit, "frame close", () => r.frame({ nodes: [near], distance: "close", transition: "cut" }));
    call(kit, "setTrail close", () => r.setTrail({ prints: [{ node: near, color: "#e6194b", age: "fresh", stale: false }], floors: [], glows: [{ node: near, distance: 0 }] }));
    await kit.frames(6, 30);
    call(kit, "setPointer close", () => r.setPointer(near));
    await kit.frames(6, 30);
    stats(kit, r, run);
    const hideNear = new Uint8Array(other.nodeCount);
    hideNear[near] = NodeState.Hidden;
    call(kit, "setStates hide pointed", () => r.setStates(hideNear));
    stats(kit, r, run);
    await kit.frames(3, 30);
    off();
    kit.log(`camera changes ${camera.length} ${ser(camera.slice(0, 50))}`);
    call(kit, "frame then dispose", () => r.frame({ nodes: [placesOf(other).cities[0]!], transition: "fly" }));
    call(kit, "grow then dispose", () => r.grow(new Float32Array(other.nodeCount).fill(0.5)));
    call(kit, "orbit then dispose", () => r.orbit(5));
    await kit.frames(2);
    call(kit, "dispose", () => r.dispose());
    await kit.frames(3);
    call(kit, "dispose again", () => r.dispose());
    call(kit, "load disposed", () => r.load(city));
    call(kit, "setScenery disposed", () => r.setScenery("south"));
    call(kit, "frame disposed", () => r.frame({ nodes: [] }));
    call(kit, "stats disposed", () => r.stats().gpu);
    await kit.frames(2);
    return finish(kit, "city", run);
  } finally {
    restore();
  }
}

/**
 * The automatic of the graphics levels on both ways to measure a frame, the benchmarks, and renderers made with
 * options: a land without landscape, a card without a name or a timer.
 */
async function autoRun(): Promise<Run> {
  const kit = new ThreeKit(!!process.env.THREE_TRACE_DIR);
  const restore = kit.install();
  const run = { stats: [] as string[] };
  try {
    const city = sampleCity("S", 5);
    const p = placesOf(city);
    const b = p.buildings;
    const canvas = kit.canvas(1280, 720);
    const el = canvas as unknown as HTMLCanvasElement;
    const options: ThreeCityRendererOptions = { detail: "auto", autoLevel: 4, lodPixels: 6, maxPixelRatio: 1.25, antialias: false };
    const r = new ThreeCityRenderer(options);
    call(kit, "mount", () => r.mount(el));
    call(kit, "load", () => r.load(city));
    r.onDetailChange(() => kit.log(`detail changed ${ser(r.stats().detail)}`));
    await kit.frames(6);
    stats(kit, r, run);

    // A card that is slow: the level goes down in the middle of a long movement, and again when the camera rests.
    kit.cost.gpuMs = 14;
    call(kit, "orbit slow card", () => r.orbit(30));
    await kit.frames(200);
    stats(kit, r, run);
    call(kit, "orbit off", () => r.orbit(null));
    await kit.frames(10);
    stats(kit, r, run);
    // A card that is quick: the level goes up when the camera comes to rest.
    kit.cost.gpuMs = 0.4;
    for (let turn = 0; turn < 4; turn++) {
      call(kit, "orbit quick card", () => r.orbit(30));
      await kit.frames(140);
      call(kit, "orbit off", () => r.orbit(null));
      await kit.frames(10);
      stats(kit, r, run);
    }
    // The clock of the card jumped: what waits is void.
    call(kit, "orbit disjoint", () => r.orbit(30));
    await kit.frames(10);
    kit.gpuDisjoint = true;
    await kit.frames(10);
    kit.gpuDisjoint = false;
    await kit.frames(40);
    call(kit, "orbit off", () => r.orbit(null));
    await kit.frames(10);

    // Measured by reading a pixel back instead.
    call(kit, "useMeter sync", () => r.useMeter("sync"));
    kit.cost.readMs = 12;
    call(kit, "orbit sync slow", () => r.orbit(30));
    await kit.frames(400);
    stats(kit, r, run);
    call(kit, "orbit off", () => r.orbit(null));
    await kit.frames(10);
    kit.cost.readMs = 0.5;
    call(kit, "useMeter back", () => r.useMeter());
    call(kit, "setDetail auto again", () => r.setDetail("auto"));
    call(kit, "setDetail auto from 2", () => r.setDetail("auto", 2));
    call(kit, "setDetail auto bad level", () => r.setDetail("auto", 7 as never));
    await kit.frames(10);
    stats(kit, r, run);
    call(kit, "setDetail 3", () => r.setDetail(3));
    call(kit, "setDetail auto", () => r.setDetail("auto"));
    await kit.frames(10);

    // The benchmark at the pace of the display, with the map switched meanwhile; then frame by frame.
    kit.cost.gpuMs = 3;
    call(kit, "setDaylight dusk", () => r.setDaylight("dusk"));
    call(kit, "setArcs", () => r.setArcs(arcsOf(city, p, 40)));
    const shown = call(kit, "benchmark display", () => r.benchmark({ seconds: 2 }));
    call(kit, "benchmark twice", () => r.benchmark());
    await kit.frames(30);
    call(kit, "while benchmark", () => [r.capture({ width: 100, height: 100, view: "current" }), r.setMapView(true), r.setArcs(arcsOf(city, p, 12)), r.setDaylight("day"), r.frame({ nodes: [b[5]!], transition: "fade" }), r.setTrail({ prints: [{ node: b[5]!, color: "#e6194b", age: "fresh", stale: false }], floors: [], glows: [] })]);
    await kit.frames(120);
    kit.log(`benchmark display: ${ser(await shown)}`);
    await kit.frames(60);
    stats(kit, r, run);
    const map = call(kit, "benchmark on the map", () => r.benchmark());
    await kit.frames(520);
    kit.log(`benchmark on the map: ${ser(await map)}`);
    call(kit, "setMapView off", () => r.setMapView(false, "cut"));
    await kit.frames(5);
    const sync = call(kit, "benchmark sync", () => r.benchmark({ mode: "sync", frames: 60 }));
    await kit.frames(12);
    kit.log(`benchmark sync: ${ser(await sync)}`);
    await kit.frames(5);
    const hidden = call(kit, "benchmark sync default", () => r.benchmark({ mode: "sync" }));
    kit.visibility(true);
    await kit.frames(20);
    kit.visibility(false);
    kit.log(`benchmark sync default: ${ser(await hidden)}`);
    await kit.frames(5);
    stats(kit, r, run);
    call(kit, "dispose", () => r.dispose());

    // A land without landscape, cities or special places, on a card without a name and without a timer.
    kit.limits.rendererInfo = false;
    kit.limits.rendererName = "";
    kit.limits.timerQuery = false;
    kit.devicePixelRatio = 0;
    const grid = gridCity();
    const plain = new ThreeCityRenderer({ detail: 7 as never, lodPixels: 0 });
    const second = kit.canvas(640, 480);
    call(kit, "plain mount", () => plain.mount(second as unknown as HTMLCanvasElement));
    call(kit, "plain load", () => plain.load(grid.city));
    await kit.frames(5);
    stats(kit, plain, run);
    picks(kit, plain, second, [grid.buildings[0]![0]!, grid.districts[0]!], 6);
    // A drag where no lens set states, and its end.
    const g = grid.buildings[0]!;
    call(kit, "plain dragPreview", () => plain.dragPreview(g[0]!, { x: grid.city.lot[g[8]! * 4]! + 12, z: grid.city.lot[g[8]! * 4 + 1]! }, "ok"));
    await kit.frames(2);
    stats(kit, plain, run);
    call(kit, "plain dragPreview end", () => plain.dragPreview(g[0]!, null));
    call(kit, "plain setLotMarks", () => plain.setLotMarks([{ x: 14, z: 19, w: 6, d: 6 }]));
    await kit.frames(2);
    call(kit, "plain setDetail auto", () => plain.setDetail("auto", 5));
    kit.cost.readMs = 15;
    call(kit, "plain orbit", () => plain.orbit(20));
    await kit.frames(300);
    stats(kit, plain, run);
    call(kit, "plain orbit off", () => plain.orbit(null));
    await kit.frames(5);
    call(kit, "plain capture city", () => captured(plain.capture({ width: 400, height: 300, view: "city" })));
    call(kit, "plain setScenery", () => plain.setScenery("south"));
    call(kit, "plain setCutaway", () => plain.setCutaway({ node: grid.buildings[0]![4]!, slabs: [{ bottom: 0, top: 4, color: "#888888" }], seam: 0.1, mark: null, hover: null }));
    call(kit, "plain frame floors", () => plain.frame({ nodes: [grid.buildings[0]![4]!], distance: "floors", transition: "cut" }));
    await kit.frames(40);
    picks(kit, plain, second, [grid.buildings[0]![4]!], 8);
    stats(kit, plain, run);
    const bench = call(kit, "plain benchmark", () => plain.benchmark({ seconds: 0.5 }));
    await kit.frames(40);
    kit.log(`plain benchmark: ${ser(await bench)}`);
    // Disposed in the middle of a benchmark frame by frame: it ends with what it has.
    const cutShort = call(kit, "plain benchmark sync", () => plain.benchmark({ mode: "sync", frames: 100 }));
    await kit.frames(2);
    call(kit, "plain dispose", () => plain.dispose());
    await kit.frames(4);
    kit.log(`plain benchmark sync: ${ser(await cutShort)}`);

    // A renderer without a city: frames, picks, a lost context, suspending. And a card that fails when asked its name.
    kit.limits.rendererName = null;
    const empty = new ThreeCityRenderer();
    const fourth = kit.canvas(640, 480);
    call(kit, "empty mount", () => empty.mount(fourth as unknown as HTMLCanvasElement));
    await kit.frames(3);
    stats(kit, empty, run);
    picks(kit, empty, fourth, [1], 2);
    call(kit, "empty calls", () => [empty.setDetail(2), empty.setDaylight("night"), empty.setScenery("winter"), empty.setMapView(true), empty.setTrail(null), empty.setPointer(3), empty.setAgents([]), empty.setAgentCalls([]), empty.capture({ width: 50, height: 50, view: "city" }), empty.lookAtGround(1, 1), empty.setSignMarks(null), empty.setPartGenerated(null)]);
    call(kit, "empty frame", () => empty.frame({ nodes: [], transition: "fly" }));
    call(kit, "empty benchmark", () => empty.benchmark());
    call(kit, "empty orbit", () => empty.orbit(10));
    await kit.frames(10);
    call(kit, "empty orbit off", () => empty.orbit(null));
    kit.resized();
    await kit.frames(3);
    call(kit, "empty context lost", () => kit.loseContext(fourth));
    await kit.frames(2);
    call(kit, "empty context restored", () => kit.restoreContext(fourth));
    await kit.frames(3);
    call(kit, "empty suspend", () => empty.suspend());
    await kit.frames(2);
    call(kit, "empty resume", () => empty.resume());
    await kit.frames(3);
    stats(kit, empty, run);
    call(kit, "empty dispose", () => empty.dispose());
    await kit.frames(2);
    kit.limits.rendererName = "Recording Card 3000";

    // Made with `auto` and a level that is none; mounted with a city, the map and a held camera already set.
    kit.limits.rendererInfo = true;
    kit.limits.timerQuery = true;
    kit.devicePixelRatio = 2;
    const late = new ThreeCityRenderer({ detail: "auto", autoLevel: 9 as never });
    call(kit, "late load", () => late.load(city));
    call(kit, "late setMapView", () => late.setMapView(true));
    call(kit, "late holdCamera", () => late.holdCamera(true));
    call(kit, "late setSignMarks", () => late.setSignMarks(new Map([[b[3]!, { text: "TODO" }]])));
    call(kit, "late setPartGenerated", () => late.setPartGenerated(new Set([b[3]!])));
    const third = kit.canvas(900, 600);
    call(kit, "late mount", () => late.mount(third as unknown as HTMLCanvasElement));
    await kit.frames(5);
    stats(kit, late, run);
    picks(kit, late, third, [b[3]!], 4);
    call(kit, "late setSignMarks null", () => late.setSignMarks(null));
    call(kit, "late setSignMarks null again", () => late.setSignMarks(null));
    call(kit, "late setPartGenerated none", () => late.setPartGenerated(new Set()));
    call(kit, "late setPartGenerated null", () => late.setPartGenerated(null));
    call(kit, "late setLotMarks null", () => late.setLotMarks(null));
    await kit.frames(3);
    call(kit, "late suspend", () => late.suspend());
    await kit.frames(2);
    call(kit, "late dispose", () => late.dispose());
    await kit.frames(2);
    return finish(kit, "auto", run);
  } finally {
    restore();
  }
}

/** A large city with many arcs: tiles near, far and out of view, and the kept picture of the city at rest. */
async function largeRun(): Promise<Run> {
  const kit = new ThreeKit(!!process.env.THREE_TRACE_DIR);
  const restore = kit.install();
  const run = { stats: [] as string[] };
  try {
    const city = sampleCity("M", 5);
    const p = placesOf(city);
    const b = p.buildings;
    const canvas = kit.canvas(1280, 800);
    const [mx, my] = centre(canvas);
    const r = new ThreeCityRenderer();
    call(kit, "mount", () => r.mount(canvas as unknown as HTMLCanvasElement));
    call(kit, "load", () => r.load(city));
    await kit.frames(6);
    stats(kit, r, run);
    const states = new Uint8Array(city.nodeCount);
    for (let k = 0; k < b.length; k += 3) states[b[k]!] = NodeState.Dimmed;
    for (let k = 1; k < b.length; k += 97) states[b[k]!] = NodeState.Hidden;
    for (let k = 2; k < b.length; k += 211) states[b[k]!] = NodeState.Highlighted;
    for (let k = 0; k < 40; k++) states[b[100 + k * 7]!] = NodeState.Selected;
    call(kit, "setStates", () => r.setStates(states));
    call(kit, "setArcs", () => r.setArcs(arcsOf(city, p, 900), [{ node: b[100]!, text: "focus" }]));
    await kit.frames(30);
    stats(kit, r, run);
    // Zooming in and out with the wheel: tiles change between near, far and out of view.
    for (let k = 0; k < 8; k++) {
      wheel(kit, canvas, -300, 0, mx, my);
      await kit.frames(6);
    }
    await kit.frames(30);
    stats(kit, r, run);
    picks(kit, r, canvas, [b[100]!, b[2000]!], 5);
    // People walk and cars drive close by: frames at a calm rate, from the kept picture of the city at rest.
    call(kit, "frame close", () => r.frame({ nodes: [b[300]!], distance: "district", transition: "cut" }));
    await kit.frames(90, 20);
    stats(kit, r, run);
    call(kit, "setTrail close", () => r.setTrail({ prints: [{ node: b[300]!, color: "#e6194b", age: "fresh", stale: false }], floors: [], glows: [{ node: b[300]!, distance: 0 }] }));
    call(kit, "setPointer close", () => r.setPointer(b[301]!));
    await kit.frames(60, 20);
    stats(kit, r, run);
    canvas.layout(1000, 700);
    kit.resized();
    await kit.frames(40, 20);
    call(kit, "setTrail off", () => r.setTrail(null));
    call(kit, "setPointer off", () => r.setPointer(null));
    for (let k = 0; k < 10; k++) {
      wheel(kit, canvas, 320, 0, 300 + 40 * k, 300);
      await kit.frames(4);
    }
    await kit.frames(40);
    stats(kit, r, run);
    // A long flight across the land, and a turn around it.
    call(kit, "frame far", () => r.frame({ nodes: [b[b.length - 5]!], distance: "close", transition: "fly" }));
    await kit.frames(200);
    call(kit, "setArcs fewer", () => r.setArcs(arcsOf(city, p, 120)));
    await kit.frames(30);
    call(kit, "frame land", () => r.frame({ nodes: [], distance: "land", transition: "fly" }));
    await kit.frames(200);
    stats(kit, r, run);
    call(kit, "orbit", () => r.orbit(12));
    await kit.frames(120);
    call(kit, "orbit off", () => r.orbit(null));
    call(kit, "setDaylight dusk", () => r.setDaylight("dusk"));
    await kit.frames(40);
    call(kit, "setMapView", () => r.setMapView(true));
    await kit.frames(80);
    picks(kit, r, canvas, [b[100]!], 4);
    call(kit, "capture", () => captured(r.capture({ width: 1600, height: 1000, view: "city" })));
    stats(kit, r, run);
    wheel(kit, canvas, -300, 0, 600, 400);
    await kit.frames(2);
    call(kit, "dispose", () => r.dispose());
    await kit.frames(2);
    return finish(kit, "large", run);
  } finally {
    restore();
  }
}

/**
 * The edges: one call at a time on a city at rest, each followed by its frames, so a call that forgot to ask for a
 * frame or to mark the view shows; and the views in which a rule of picking or of the outline decides.
 */
async function edgeRun(): Promise<Run> {
  const kit = new ThreeKit(!!process.env.THREE_TRACE_DIR);
  const restore = kit.install();
  const run = { stats: [] as string[] };
  try {
    const city = sampleCity("S", 7);
    const p = placesOf(city);
    const b = p.buildings;
    const lot = (n: number) => lotOf(city, n);
    const canvas = kit.canvas(960, 640);
    const [mx, my] = centre(canvas);
    const r = new ThreeCityRenderer();
    call(kit, "mount", () => r.mount(canvas as unknown as HTMLCanvasElement));
    call(kit, "load", () => r.load(city));
    call(kit, "frame land", () => r.frame({ nodes: [], distance: "land", transition: "cut" }));
    await kit.frames(30);
    stats(kit, r, run);
    /** One call on the city at rest, then the frames it asks for by itself. */
    const alone = async (name: string, fn: () => unknown): Promise<void> => {
      call(kit, name, fn);
      await kit.frames(4);
      stats(kit, r, run);
    };

    // Colours, states, the parts the labels keep clear of, the time of day: each alone.
    const colors = new Uint16Array(city.nodeCount);
    for (let i = 0; i < colors.length; i++) colors[i] = i % 3;
    await alone("setColors at rest", () => r.setColors(colors, ["#e6194b", "#3cb44b", "#4363d8"]));
    await alone("setLabelKeepOut at rest", () => r.setLabelKeepOut([{ x: 0, y: 0, width: 480, height: 320 }]));
    await alone("setLabelKeepOut none at rest", () => r.setLabelKeepOut([]));
    const states = new Uint8Array(city.nodeCount);
    for (let k = 1; k < b.length; k += 5) states[b[k]!] = NodeState.Dimmed;
    await alone("setStates at rest", () => r.setStates(states));
    // A picture taken while a frame is still due: the frame of the window is drawn with it, not once more after it.
    call(kit, "setColors before capture", () => r.setColors(null));
    call(kit, "capture with a frame due", () => captured(r.capture({ width: 480, height: 320, view: "current" })));
    await kit.frames(4);
    stats(kit, r, run);

    // More frames in a second than the renderer counts.
    call(kit, "orbit quick", () => r.orbit(30));
    await kit.frames(260, 2);
    stats(kit, r, run);
    call(kit, "orbit off", () => r.orbit(null));
    await kit.frames(20);

    // The time of day where motion is unwanted: there at once, and people, cars and signs follow in the same frame.
    call(kit, "frame close", () => r.frame({ nodes: [b[300]!], distance: "district", transition: "cut" }));
    await kit.frames(30, 20);
    stats(kit, r, run);
    const listeners = new Set<() => void>();
    const motion = { reduced: true, subscribe: (l: () => void) => (listeners.add(l), () => listeners.delete(l)) };
    setMotionSource(motion);
    try {
      for (const l of [...listeners]) l();
      await kit.frames(6);
      await alone("setDaylight dusk reduced", () => r.setDaylight("dusk"));
      await alone("setDaylight day reduced", () => r.setDaylight("day"));
    } finally {
      motion.reduced = false;
      for (const l of [...listeners]) l();
      setMotionSource(null);
    }
    await kit.frames(10);

    // The aircraft of the agents seen from the far side of the city, low over its roofs: a building that stands
    // before an aircraft takes the pointer.
    call(kit, "setAgents", () => r.setAgents([{ name: "Claude", working: true }, { name: "Codex", working: false }, { name: "OpenCode", working: true }], "cut"));
    call(kit, "setAgentCalls", () =>
      r.setAgentCalls(
        [
          { id: "1", agent: "claude", name: "Claude", running: true },
          { id: "2", agent: "codex", name: "Codex", running: false },
        ],
        "cut",
      ),
    );
    await kit.frames(30);
    /** Every aircraft and small aircraft under a fine grid of the canvas. */
    const aircraft = (label: string): void => {
      const hits: string[] = [];
      for (let gy = 0; gy <= 64; gy++) {
        for (let gx = 0; gx <= 96; gx++) {
          const px = canvas.rectLeft + (gx / 96) * canvas.clientWidth;
          const py = canvas.rectTop + (gy / 64) * canvas.clientHeight;
          const agent = r.pickAgent(px, py);
          const calls = r.pickAgentCalls(px, py);
          if (agent !== null || calls !== null) hits.push(`${gx},${gy}:${ser(agent)}/${ser(calls)}`);
        }
      }
      kit.log(`aircraft ${label}: ${hits.length} ${hits.join(" ")}`);
    };
    const stand = airportSite(city.lot).stands[0]!;
    call(kit, "lookAtGround stand", () => r.lookAtGround(stand.x, stand.z, "cut"));
    await kit.frames(3);
    aircraft("from close by");
    for (let k = 0; k < 7; k++) {
      wheel(kit, canvas, 400, 0, mx, my);
      await kit.frames(12);
    }
    pointer(kit, canvas, "pointerdown", 2, 500, 320, 2);
    for (let k = 1; k <= 30; k++) {
      pointer(kit, canvas, "pointermove", 2, 500, 320 - 8 * k, 2);
      await kit.step(16);
    }
    pointer(kit, canvas, "pointerup", 2, 500, 80, 2);
    await kit.frames(30);
    aircraft("from afar, flat");
    for (let turn = 0; turn < 6; turn++) {
      pointer(kit, canvas, "pointerdown", 2, 300, 320, 2);
      for (let k = 1; k <= 5; k++) {
        pointer(kit, canvas, "pointermove", 2, 300 + 8 * k, 320, 2);
        await kit.step(16);
      }
      pointer(kit, canvas, "pointerup", 2, 340, 320, 2);
      await kit.frames(30);
      aircraft(`turn ${turn}`);
    }
    stats(kit, r, run);

    // A building right before the eye is drawn as an outline to look through; the opened building is no such wall.
    const opened = b[120]!;
    const door = lot(opened);
    call(kit, "setNavigation", () => r.setNavigation(60, false));
    for (const open of [false, true]) {
      call(kit, "frame land", () => r.frame({ nodes: [], distance: "land", transition: "cut" }));
      await kit.frames(5);
      if (open) call(kit, "setCutaway", () => r.setCutaway({ node: opened, slabs: [{ bottom: 3, top: 6, color: "#e6194b" }, { bottom: 0, top: 3, color: "#4363d8" }], seam: 0.2, mark: null, hover: null }));
      call(kit, "lookAtGround door", () => r.lookAtGround(door.x + door.w / 2, door.z + door.d + 6, "cut"));
      call(kit, "frame door", () => r.frame({ nodes: [opened], distance: "close", transition: "cut" }));
      await kit.frames(3);
      for (let k = 0; k < 6; k++) {
        wheel(kit, canvas, -400, 0, mx, my);
        await kit.frames(12);
      }
      kit.log(`outlines before the drive: ${kit.trace.ops.get("drawArrays/1") ?? 0}`);
      call(kit, `drive into the building, opened ${open}`, () => r.drive({ forward: 1, right: 0, turn: 0, fast: false }));
      await kit.frames(80);
      call(kit, "drive stop", () => r.drive(null));
      await kit.frames(10);
      kit.log(`outlines after the drive: ${kit.trace.ops.get("drawArrays/1") ?? 0}`);
      stats(kit, r, run);
    }
    call(kit, "setCutaway null", () => r.setCutaway(null));
    await kit.frames(40);
    stats(kit, r, run);
    call(kit, "setNavigation back", () => r.setNavigation(45, true));

    // The context lost while the picture of the city at rest is kept, and the renderer disposed before it comes back.
    call(kit, "frame at rest", () => r.frame({ nodes: [b[300]!], distance: "district", transition: "cut" }));
    await kit.frames(90, 20);
    stats(kit, r, run);
    call(kit, "context lost at rest", () => kit.loseContext(canvas));
    await kit.frames(3);
    stats(kit, r, run);
    call(kit, "context restored", () => kit.restoreContext(canvas));
    await kit.frames(90, 20);
    stats(kit, r, run);
    call(kit, "context lost again", () => kit.loseContext(canvas));
    await kit.frames(3);
    call(kit, "dispose while lost", () => r.dispose());
    await kit.frames(2);
    stats(kit, r, run);
    return finish(kit, "edges", run);
  } finally {
    restore();
  }
}

/** A press, a move or a release of a mouse button, a pen or a finger (`pointer` above knows the mouse alone). */
function touch(kit: ThreeKit, canvas: PageCanvas, type: string, pointerId: number, clientX: number, clientY: number, pointerType = "touch", button = 0): void {
  kit.log(`event ${type} ${pointerType} ${pointerId} ${clientX},${clientY} ${button}`);
  const buttons = type === "pointerup" ? 0 : button === 2 ? 2 : button === 1 ? 4 : 1;
  const event = { pointerId, clientX, clientY, button, buttons, pointerType, movementX: 0, movementY: 0, ctrlKey: false, shiftKey: false, metaKey: false, altKey: false, preventDefault: () => {} };
  canvas.dispatch(type, event);
  if (type !== "pointerdown") canvas.ownerDocument.dispatch(type, event);
}

/**
 * The camera alone (`three/camera-rig.ts`): what the other runs leave out of it. The map switched in the middle of a
 * flight, of a turn and of its own change, flights seen under way, cut short, kept by a picture and lifted over a roof,
 * a look around with the mouse where the wheel does not choose the tilt, fingers that pinch, a drag that begins or ends
 * in the sky, the wheel at both ends of its way, driving that turns and tilts, the way back from the map behind a
 * building, a turn quicker than half a round in a frame, and every input while a benchmark holds the camera. `view`
 * writes down what the rig says of itself and the limits it has set, so a limit that is wrong shows before a step
 * runs into it.
 */
async function cameraRun(): Promise<Run> {
  const kit = new ThreeKit(!!process.env.THREE_TRACE_DIR);
  const restore = kit.install();
  const run = { stats: [] as string[] };
  try {
    const city = sampleCity("S", 7);
    const p = placesOf(city);
    const b = p.buildings;
    const canvas = kit.canvas(960, 640);
    const [mx, my] = centre(canvas);
    const r = new ThreeCityRenderer();
    call(kit, "mount", () => r.mount(canvas as unknown as HTMLCanvasElement));
    call(kit, "load", () => r.load(city));
    call(kit, "frame land", () => r.frame({ nodes: [], distance: "land", transition: "cut" }));
    await kit.frames(30);
    stats(kit, r, run);
    // The rig has members the renderer does not ask for; they are read here, so the record holds what they say.
    const rig = (r as unknown as { st: { rig: { pose(): unknown; azimuth: number; chosenTilt: number; holding: boolean; flying: boolean; map: boolean; flatness: number; minDistance: number; maxDistance: number; camera: { fov: number; near: number; far: number; position: { toArray(): number[] } }; controls: { minPolarAngle: number; maxPolarAngle: number; smoothTime: number; enabled: boolean } } } }).st.rig;
    const view = (label: string): void => {
      kit.log(`view ${label}: pose ${ser(rig.pose())} azimuth ${ser(rig.azimuth)} chosen ${ser(rig.chosenTilt)} holding ${rig.holding} flying ${rig.flying} map ${rig.map} flatness ${ser(rig.flatness)} distance ${ser([rig.minDistance, rig.maxDistance])} camera ${ser([rig.camera.fov, rig.camera.near, rig.camera.far, ...rig.camera.position.toArray()])} limits ${ser([rig.controls.minPolarAngle, rig.controls.maxPolarAngle, rig.controls.smoothTime])} controls ${rig.controls.enabled}`);
      run.stats.push(ser(r.stats()));
    };
    view("at rest");
    // The steepest view there is, before the map was ever on.
    call(kit, "drive tilt down", () => r.drive({ forward: 0, right: 0, turn: 0, tilt: -1, fast: true }));
    await kit.frames(90);
    call(kit, "drive stop", () => r.drive(null));
    await kit.frames(20);
    view("the steepest view");
    call(kit, "frame land", () => r.frame({ nodes: [], distance: "land", transition: "cut" }));
    await kit.frames(3);

    // Held while a drag moves the ground: the drag ends where it is, and holding twice is holding once.
    touch(kit, canvas, "pointerdown", 1, mx, my + 100, "mouse");
    for (let k = 1; k <= 4; k++) {
      touch(kit, canvas, "pointermove", 1, mx + 12 * k, my + 100, "mouse");
      await kit.step(16);
    }
    call(kit, "holdCamera in a drag", () => r.holdCamera(true));
    call(kit, "holdCamera again", () => r.holdCamera(true));
    touch(kit, canvas, "pointermove", 1, mx + 90, my + 100, "mouse");
    touch(kit, canvas, "pointerup", 1, mx + 90, my + 100, "mouse");
    await kit.frames(20);
    view("held");
    call(kit, "holdCamera off", () => r.holdCamera(false));

    // The map asked for twice: the second time as a cut, which ends the change of the projection; then once more
    // (nothing to do), and switched on and off again before a frame was drawn.
    // A turn around the point is under way: the map ends it.
    call(kit, "orbit", () => r.orbit(30));
    await kit.frames(10);
    call(kit, "setMapView fly", () => r.setMapView(true, "fly"));
    await kit.frames(6);
    view("turning to the map");
    call(kit, "setMapView again, cut", () => r.setMapView(true, "cut"));
    view("the map at once, before a frame");
    await kit.frames(3);
    view("the map at once");
    call(kit, "setMapView again, fly", () => r.setMapView(true, "fly"));
    await kit.frames(3);
    // Driving and the wheel on the map, a flight there right after a cut, and one cut short by the wheel.
    call(kit, "drive on the map", () => r.drive({ forward: 1, right: 1, turn: 1, tilt: 1, fast: true }));
    await kit.frames(20);
    call(kit, "drive stop", () => r.drive(null));
    await kit.frames(20);
    call(kit, "setNavigation on the map", () => r.setNavigation(50, true));
    call(kit, "setMapView cut again", () => r.setMapView(false, "cut"));
    call(kit, "setMapView on, cut", () => r.setMapView(true, "cut"));
    call(kit, "frame fly on the map, right after a cut", () => r.frame({ nodes: [b[40]!], transition: "fly" }));
    await kit.frames(8);
    view("flying on the map");
    wheel(kit, canvas, -200, 0, mx + 100, my - 50);
    await kit.frames(30);
    view("the wheel ended the flight");
    // Back to the city in the middle of a flight on the map: the flight goes on and arrives.
    call(kit, "frame fly on the map", () => r.frame({ nodes: [b[220]!], distance: "district", transition: "fly" }));
    await kit.frames(8);
    call(kit, "setMapView off in a flight", () => r.setMapView(false, "fly"));
    await kit.frames(90);
    view("arrived in the city");
    // And to the map in the middle of a flight in the city.
    call(kit, "frame fly", () => r.frame({ nodes: [b[500]!], distance: "close", transition: "fly" }));
    await kit.frames(8);
    call(kit, "setMapView on in a flight", () => r.setMapView(true, "fly"));
    await kit.frames(6);
    wheel(kit, canvas, 150, 0, mx, my);
    await kit.frames(60);
    view("on the map, the flight cut short after it was handed over");
    // On and off before a frame is drawn.
    call(kit, "setMapView off", () => r.setMapView(false, "cut"));
    await kit.frames(10);
    call(kit, "setMapView on, fly", () => r.setMapView(true, "fly"));
    call(kit, "setMapView off at once", () => r.setMapView(false, "cut"));
    await kit.frames(10);
    view("the city again");
    call(kit, "setNavigation back", () => r.setNavigation(45, true));

    // Flights in the city. One is seen under way and arrives; the view may then not be tilted flatter than its
    // distance allows.
    call(kit, "drive turn", () => r.drive({ forward: 0, right: 0, turn: 1, fast: false }));
    await kit.frames(25);
    call(kit, "drive stop", () => r.drive(null));
    await kit.frames(20);
    call(kit, "frame fly", () => r.frame({ nodes: [b[60]!], distance: "close", transition: "fly" }));
    await kit.frames(6);
    view("flying in the city");
    await kit.frames(110);
    view("arrived");
    call(kit, "drive tilt up after a flight", () => r.drive({ forward: 0, right: 0, turn: 0, tilt: 1, fast: true }));
    await kit.frames(40);
    call(kit, "drive stop", () => r.drive(null));
    await kit.frames(20);
    view("tilted after a flight");
    // One is cut short by a press of the mouse: the view of that moment is the choice from then on.
    call(kit, "frame fly", () => r.frame({ nodes: [], distance: "land", transition: "fly" }));
    await kit.frames(12);
    touch(kit, canvas, "pointerdown", 6, mx, my, "mouse");
    touch(kit, canvas, "pointerup", 6, mx, my, "mouse");
    view("a flight cut short by a press");
    call(kit, "drive tilt up after a press", () => r.drive({ forward: 0, right: 0, turn: 0, tilt: 1, fast: true }));
    await kit.frames(40);
    call(kit, "drive stop", () => r.drive(null));
    await kit.frames(20);
    view("tilted after a press");
    // A picture of the city taken in a flight: the camera stays where the picture left it.
    call(kit, "frame fly", () => r.frame({ nodes: [b[420]!], distance: "close", transition: "fly" }));
    await kit.frames(5);
    call(kit, "capture in a flight", () => captured(r.capture({ width: 300, height: 200, view: "city" })));
    await kit.frames(30);
    view("after a picture in a flight");
    // A low flight between two buildings with one of the tallest of the city in its way: it rises over the roof.
    call(kit, "frame close, low", () => r.frame({ nodes: [144], distance: "close", transition: "cut" }));
    await kit.frames(2);
    call(kit, "frame fly over a roof", () => r.frame({ nodes: [164], distance: "close", transition: "fly" }));
    for (let k = 0; k < 4; k++) {
      await kit.frames(15);
      view(`over a roof ${k}`);
    }
    await kit.frames(50);
    // To the map in a flight, and a flight on the map while the view still turns to it.
    call(kit, "frame fly", () => r.frame({ nodes: [b[60]!], distance: "close", transition: "fly" }));
    await kit.frames(6);
    call(kit, "setMapView on in a flight", () => r.setMapView(true, "fly"));
    await kit.frames(2);
    call(kit, "frame fly on the map while it turns", () => r.frame({ nodes: [b[700] ?? b[10]!], transition: "fly" }));
    view("a flight on the map while it turns");
    await kit.frames(4);
    view("still turning");
    await kit.frames(110);
    view("arrived on the map");
    call(kit, "setMapView off", () => r.setMapView(false, "cut"));
    await kit.frames(5);

    // The wheel: out to the widest overview and further, then in to the ground, where the view is flat.
    for (let k = 0; k < 14; k++) {
      wheel(kit, canvas, 400, 0, mx, my, true);
      await kit.frames(8);
    }
    view("the widest overview");
    call(kit, "frame close", () => r.frame({ nodes: [b[300]!], distance: "close", transition: "cut" }));
    await kit.frames(3);
    for (let k = 0; k < 9; k++) {
      wheel(kit, canvas, -400, 0, mx, my + 200);
      await kit.frames(10);
    }
    view("flat over the ground");
    // Close to the ground the right button tilts, after the wheel and after a pinch: the tilt is the user's.
    touch(kit, canvas, "pointerdown", 7, mx, my, "mouse", 2);
    for (let k = 1; k <= 6; k++) {
      touch(kit, canvas, "pointermove", 7, mx + 3 * k, my + 9 * k, "mouse", 2);
      await kit.step(16);
    }
    touch(kit, canvas, "pointerup", 7, mx + 18, my + 54, "mouse", 2);
    await kit.frames(30);
    view("tilted after the wheel");
    touch(kit, canvas, "pointerdown", 15, mx - 40, my + 60);
    touch(kit, canvas, "pointerdown", 16, mx + 40, my + 60);
    for (let k = 1; k <= 6; k++) {
      touch(kit, canvas, "pointermove", 15, mx - 40 - 5 * k, my + 60);
      touch(kit, canvas, "pointermove", 16, mx + 40 + 5 * k, my + 60);
      await kit.step(16);
    }
    touch(kit, canvas, "pointerup", 15, mx - 70, my + 60);
    touch(kit, canvas, "pointerup", 16, mx + 70, my + 60);
    view("pinched close to the ground");
    touch(kit, canvas, "pointerdown", 8, mx, my, "mouse", 2);
    for (let k = 1; k <= 6; k++) {
      touch(kit, canvas, "pointermove", 8, mx - 3 * k, my - 8 * k, "mouse", 2);
      await kit.step(16);
    }
    touch(kit, canvas, "pointerup", 8, mx - 18, my - 48, "mouse", 2);
    await kit.frames(30);
    view("tilted after the pinch");
    // Driving where the wheel chooses the tilt: turning alone, turning and tilting, then with the way.
    call(kit, "drive turn", () => r.drive({ forward: 0, right: 0, turn: -1, fast: false }));
    await kit.frames(20);
    call(kit, "drive turn and tilt", () => r.drive({ forward: 0, right: 0, turn: 1, tilt: -1, fast: false }));
    await kit.frames(30);
    call(kit, "drive sideways and up", () => r.drive({ forward: 0, right: 1, turn: 0, tilt: 1, fast: true }));
    await kit.frames(30);
    call(kit, "drive stop", () => r.drive(null));
    await kit.frames(40);
    view("driven");

    // Fingers: one moves the ground, two pinch, turn and tilt; the view takes the tilt of its new distance.
    call(kit, "frame district", () => r.frame({ nodes: [b[300]!], distance: "district", transition: "cut" }));
    await kit.frames(5);
    call(kit, "drive tilt down", () => r.drive({ forward: 0, right: 0, turn: 0, tilt: -1, fast: true }));
    await kit.frames(25);
    call(kit, "drive stop", () => r.drive(null));
    await kit.frames(20);
    touch(kit, canvas, "pointerdown", 11, mx - 60, my);
    for (let k = 1; k <= 6; k++) {
      touch(kit, canvas, "pointermove", 11, mx - 60 + 10 * k, my + 4 * k);
      await kit.step(16);
    }
    touch(kit, canvas, "pointerdown", 12, mx + 80, my + 10);
    for (let k = 1; k <= 12; k++) {
      touch(kit, canvas, "pointermove", 11, mx - 10 * k, my + 24 + 3 * k);
      touch(kit, canvas, "pointermove", 12, mx + 80 + 14 * k, my + 10 + 5 * k);
      await kit.step(16);
    }
    view("pinched apart");
    for (let k = 1; k <= 14; k++) {
      touch(kit, canvas, "pointermove", 11, mx - 120 + 12 * k, my + 60 - 2 * k);
      touch(kit, canvas, "pointermove", 12, mx + 248 - 16 * k, my + 70 - 4 * k);
      await kit.step(16);
    }
    touch(kit, canvas, "pointerup", 12, mx + 24, my + 14);
    touch(kit, canvas, "pointermove", 11, mx + 60, my + 40);
    touch(kit, canvas, "pointerup", 11, mx + 60, my + 40);
    await kit.frames(40);
    view("pinched together");
    // The same fingers on the map, and held: there they change the scale alone, or nothing.
    call(kit, "setMapView on", () => r.setMapView(true, "cut"));
    await kit.frames(3);
    touch(kit, canvas, "pointerdown", 13, mx - 50, my);
    touch(kit, canvas, "pointerdown", 14, mx + 50, my);
    for (let k = 1; k <= 8; k++) {
      touch(kit, canvas, "pointermove", 13, mx - 50 - 8 * k, my);
      touch(kit, canvas, "pointermove", 14, mx + 50 + 8 * k, my);
      await kit.step(16);
    }
    touch(kit, canvas, "pointerup", 13, mx - 114, my);
    touch(kit, canvas, "pointerup", 14, mx + 114, my);
    await kit.frames(30);
    view("pinched on the map");
    // The wheel on the map, out to its widest scale and further.
    for (let k = 0; k < 14; k++) {
      wheel(kit, canvas, 400, 0, mx - 100, my + 80, true);
      await kit.frames(8);
    }
    view("the widest map");
    call(kit, "setMapView off", () => r.setMapView(false, "cut"));
    await kit.frames(5);

    // Where the wheel does not choose the tilt: the right button looks around from the eye, the middle one turns
    // around the point, and the way back from the map keeps the tilt of before.
    call(kit, "setNavigation manual", () => r.setNavigation(60, false));
    call(kit, "frame close", () => r.frame({ nodes: [b[300]!], distance: "close", transition: "cut" }));
    await kit.frames(5);
    touch(kit, canvas, "pointerdown", 21, mx, my, "mouse", 2);
    for (let k = 1; k <= 10; k++) {
      touch(kit, canvas, "pointermove", 21, mx + 9 * k, my - 5 * k, "mouse", 2);
      await kit.step(16);
    }
    touch(kit, canvas, "pointerup", 21, mx + 90, my - 50, "mouse", 2);
    await kit.frames(30);
    view("looked around");
    touch(kit, canvas, "pointerdown", 22, mx, my, "mouse", 1);
    for (let k = 1; k <= 8; k++) {
      touch(kit, canvas, "pointermove", 22, mx - 7 * k, my + 6 * k, "mouse", 1);
      await kit.step(16);
    }
    touch(kit, canvas, "pointerup", 22, mx - 56, my + 48, "mouse", 1);
    await kit.frames(30);
    view("turned with the middle button");
    wheel(kit, canvas, -300, 0, mx, my);
    await kit.frames(20);
    // Tilted by the keys until the horizon is in the picture.
    call(kit, "drive tilt up", () => r.drive({ forward: 0, right: 0, turn: 0, tilt: 1, fast: true }));
    await kit.frames(120);
    call(kit, "drive stop", () => r.drive(null));
    await kit.frames(30);
    view("the horizon in the picture");
    // The wheel on the sky, and a drag that begins in the sky, ends there, or holds a point close to the horizon.
    wheel(kit, canvas, -120, 1, mx, canvas.rectTop + 4);
    await kit.frames(10);
    wheel(kit, canvas, 2, 2, mx - 200, canvas.rectTop + 20);
    await kit.frames(10);
    touch(kit, canvas, "pointerdown", 3, mx, canvas.rectTop + 6, "mouse");
    touch(kit, canvas, "pointermove", 3, mx + 40, canvas.rectTop + 60, "mouse");
    touch(kit, canvas, "pointerup", 3, mx + 40, canvas.rectTop + 60, "mouse");
    await kit.frames(4);
    for (const fromY of [my + 250, my + 20, my + 60]) {
      touch(kit, canvas, "pointerdown", 4, mx, fromY, "mouse");
      for (let k = 1; k <= 8; k++) {
        touch(kit, canvas, "pointermove", 4, mx + 6 * k, fromY - ((fromY - canvas.rectTop - 2) * k) / 8, "mouse");
        await kit.step(16);
      }
      touch(kit, canvas, "pointerup", 4, mx + 48, canvas.rectTop + 2, "mouse");
      await kit.frames(12);
    }
    view("dragged towards the sky");
    // Presses row by row across the horizon: ground that is too far away to hold is not held.
    for (let row = -48; row <= -34; row++) {
      touch(kit, canvas, "pointerdown", 5, mx - 300, my + row, "mouse");
      touch(kit, canvas, "pointermove", 5, mx - 296, my + row, "mouse");
      touch(kit, canvas, "pointerup", 5, mx - 296, my + row, "mouse");
    }
    await kit.frames(12);
    view("pressed across the horizon");
    // Back from the map with a building between the eye and its point: the view comes back steeper, until it sees
    // the point. The map was zoomed in as far as it goes.
    {
      const house = b.find((n) => { const l = lotOf(city, n); return l.w >= 7 && l.w <= 16 && l.d >= 7 && l.d <= 16 && city.height[n]! >= 8; }) ?? b[300]!;
      const l = lotOf(city, house);
      const a = rig.azimuth;
      const half = (Math.abs(Math.sin(a)) * l.w + Math.abs(Math.cos(a)) * l.d) / 2;
      call(kit, "lookAtGround behind a building", () => r.lookAtGround(l.x + l.w / 2 - Math.sin(a) * (half + 3), l.z + l.d / 2 - Math.cos(a) * (half + 3), "cut"));
      await kit.frames(3);
      call(kit, "setMapView on", () => r.setMapView(true, "cut"));
      await kit.frames(3);
      for (let k = 0; k < 12; k++) {
        wheel(kit, canvas, -400, 0, mx, my);
        await kit.frames(6);
      }
      view("the map as close as it goes");
      call(kit, "setMapView off behind a building", () => r.setMapView(false, "cut"));
      view("back behind a building");
      await kit.frames(10);
    }

    // A look that the map, a hold and the setting interrupt: it moves nothing more.
    touch(kit, canvas, "pointerdown", 23, mx, my, "mouse", 2);
    touch(kit, canvas, "pointermove", 23, mx + 10, my, "mouse", 2);
    call(kit, "setMapView on in a look", () => r.setMapView(true, "cut"));
    touch(kit, canvas, "pointermove", 23, mx + 30, my, "mouse", 2);
    touch(kit, canvas, "pointerdown", 24, mx, my, "mouse", 2);
    touch(kit, canvas, "pointerup", 24, mx, my, "mouse", 2);
    await kit.frames(5);
    call(kit, "setMapView off, manual", () => r.setMapView(false, "fly"));
    await kit.frames(60);
    touch(kit, canvas, "pointerup", 23, mx + 30, my, "mouse", 2);
    touch(kit, canvas, "pointerdown", 25, mx, my, "mouse", 2);
    touch(kit, canvas, "pointermove", 25, mx + 20, my + 10, "mouse", 2);
    call(kit, "holdCamera in a look", () => r.holdCamera(true));
    touch(kit, canvas, "pointermove", 25, mx + 40, my + 20, "mouse", 2);
    touch(kit, canvas, "pointerdown", 26, mx, my, "mouse", 2);
    touch(kit, canvas, "pointerup", 26, mx, my, "mouse", 2);
    call(kit, "holdCamera off", () => r.holdCamera(false));
    touch(kit, canvas, "pointerdown", 27, mx, my, "mouse", 2);
    touch(kit, canvas, "pointermove", 27, mx + 20, my + 10, "mouse", 2);
    call(kit, "setNavigation back in a look", () => r.setNavigation(45, true));
    touch(kit, canvas, "pointermove", 27, mx + 40, my + 20, "mouse", 2);
    touch(kit, canvas, "pointerup", 27, mx + 40, my + 20, "mouse", 2);
    await kit.frames(30);
    view("after the looks");

    // A turn quicker than half a round in a frame, both ways, and a flight that begins out of it.
    call(kit, "frame land", () => r.frame({ nodes: [], distance: "land", transition: "cut" }));
    await kit.frames(5);
    call(kit, "orbit quick", () => r.orbit(0.02));
    await kit.frames(140);
    call(kit, "frame fly out of the turn", () => r.frame({ nodes: [b[200]!], transition: "fly" }));
    await kit.frames(120);
    view("after the first turn");
    call(kit, "frame land", () => r.frame({ nodes: [], distance: "land", transition: "cut" }));
    await kit.frames(5);
    call(kit, "orbit quick, the other way", () => r.orbit(-0.02));
    await kit.frames(140);
    call(kit, "frame fly out of the turn", () => r.frame({ nodes: [b[100]!], transition: "fly" }));
    await kit.frames(120);
    view("after the turns");

    // While a benchmark holds the camera, no input moves it.
    touch(kit, canvas, "pointerdown", 30, mx, my + 80, "mouse");
    const bench = call(kit, "benchmark", () => r.benchmark({ seconds: 0.5 }));
    await kit.frames(5);
    touch(kit, canvas, "pointermove", 30, mx + 40, my + 80, "mouse");
    touch(kit, canvas, "pointerup", 30, mx + 40, my + 80, "mouse");
    call(kit, "orbit in a benchmark", () => r.orbit(40));
    await kit.frames(3);
    call(kit, "holdCamera in a benchmark", () => r.holdCamera(true));
    call(kit, "holdCamera off in a benchmark", () => r.holdCamera(false));
    view("in a benchmark");
    call(kit, "lookAtGround in a benchmark", () => r.lookAtGround(10, 10, "cut"));
    call(kit, "drive in a benchmark", () => r.drive({ forward: 1, right: 0, turn: 0, fast: false }));
    wheel(kit, canvas, -200, 0, mx, my);
    touch(kit, canvas, "pointerdown", 31, mx, my + 50, "mouse");
    touch(kit, canvas, "pointermove", 31, mx + 40, my + 50, "mouse");
    touch(kit, canvas, "pointerup", 31, mx + 40, my + 50, "mouse");
    touch(kit, canvas, "pointerdown", 32, mx, my, "mouse", 2);
    touch(kit, canvas, "pointermove", 32, mx + 40, my, "mouse", 2);
    touch(kit, canvas, "pointerup", 32, mx + 40, my, "mouse", 2);
    await kit.frames(60);
    kit.log(`benchmark: ${ser(await bench)}`);
    await kit.frames(10);
    view("after the benchmark");
    // The turn asked for in the benchmark begins now.
    await kit.frames(20);
    view("turning after the benchmark");
    call(kit, "orbit stop", () => r.orbit(null));
    await kit.frames(5);
    call(kit, "dispose", () => r.dispose());
    await kit.frames(2);
    stats(kit, r, run);
    return finish(kit, "camera", run);
  } finally {
    restore();
  }
}

/** What the growth run reads of the renderer besides its public members: the level of every tile, and the buildings. */
interface GrowthInside {
  lod: Uint8Array;
  index: CityIndex;
  buildings: { riserTiles: number } | null;
}

/**
 * Some buildings rise among buildings that stand ("grown anew"), seen from where their tiles are far and near: the
 * level of no tile changes for it, the frames cost what they cost before once it is over, and what sits on or at a
 * rising building goes up with it.
 */
async function growthRun(): Promise<GrowthRun> {
  const kit = new ThreeKit(!!process.env.THREE_TRACE_DIR);
  const restore = kit.install();
  const run = { stats: [] as string[], views: [] as GrowthView[] };
  try {
    const city = sampleCity("M", 5);
    const p = placesOf(city);
    const b = p.buildings;
    const canvas = kit.canvas(1280, 800);
    const [mx, my] = centre(canvas);
    const r = new ThreeCityRenderer();
    const inside = (r as unknown as { st: GrowthInside }).st;
    call(kit, "mount", () => r.mount(canvas as unknown as HTMLCanvasElement));
    call(kit, "load", () => r.load(city));
    await kit.frames(6);
    /** The view of this run, from the same place every time: some tiles near, more of them far, the rest out of view. */
    const home = async (name: string) => {
      call(kit, name, () => r.frame({ nodes: [], distance: "land", transition: "cut" }));
      await kit.frames(4, 33);
      for (let k = 0; k < 4; k++) {
        wheel(kit, canvas, -300, 0, mx, my);
        await kit.frames(12, 33);
      }
      await kit.frames(30, 33);
    };
    await home("frame land");
    stats(kit, r, run);

    const index = inside.index;
    const tileOf = (node: number) => tileOfInstance(index, index.instanceOf[node]!);
    /** The level of every tile as one word, and what a frame costs: the same before a build-up and after it. */
    const view = (label: string): GrowthView => {
      const s = r.stats();
      const v = { label, lod: Array.from(inside.lod).join(""), drawCalls: s.drawCalls, triangles: s.triangles, risers: inside.buildings?.riserTiles ?? 0 };
      run.views.push(v);
      kit.log(`view ${label}: draw calls ${v.drawCalls}, triangles ${v.triangles}, tiles with buildings one by one ${v.risers}, levels ${v.lod}`);
      return v;
    };
    /** Blocks of the tiles at `level` with at least `least` buildings, as lists of nodes, in the order of the tiles. */
    const blocksAt = (level: number, least: number): number[][] => {
      const out: number[][] = [];
      for (let t = 0; t < index.tileCount; t++) {
        if (inside.lod[t] !== level) continue;
        for (let k = index.tileBlockStart[t]!; k < index.tileBlockStart[t + 1]!; k++) {
          const nodes = Array.from(index.order.subarray(index.blockStart[k]!, index.blockStart[k + 1]!));
          if (nodes.length >= least) out.push(nodes);
        }
      }
      return out;
    };
    const far = blocksAt(TileLod.Far, 3);
    const near = blocksAt(TileLod.Near, 3);
    // One building of a far block among its neighbours that stand; the same in a second far tile; a far block all of
    // whose buildings are new; a building of a near tile.
    const farOne = far[0]![1]!;
    const farOther = far.find((nodes) => tileOf(nodes[0]!) !== tileOf(farOne))![0]!;
    const farWhole = far.find((nodes) => tileOf(nodes[0]!) !== tileOf(farOne) && tileOf(nodes[0]!) !== tileOf(farOther))!;
    const nearOne = near[0]![1]!;
    kit.log(`new buildings: far ${farOne} (tile ${tileOf(farOne)}), far ${farOther} (tile ${tileOf(farOther)}), a whole far block ${ser(farWhole)} (tile ${tileOf(farWhole[0]!)}), near ${nearOne} (tile ${tileOf(nearOne)})`);
    const fresh = [farOne, farOther, ...farWhole, nearOne];
    const starts = new Float32Array(city.nodeCount).fill(STANDS);
    fresh.forEach((node, k) => (starts[node] = 0.35 + 0.02 * k));

    // What sits on and at them: scaffolds with workers, a mark on a sign, a name of a lens, the mark of pointing, the
    // light and a band of a trail.
    call(kit, "setConstruction", () => r.setConstruction({ buildings: [farOne, nearOne, farWhole[0]!].map((node) => ({ node, kind: "new" as const, at: Date.now() - 100 })), districts: [] }));
    call(kit, "setSignMarks", () => r.setSignMarks(new Map([[nearOne, { text: "TODO 2" }], [farOne, { text: "!" }]])));
    call(kit, "setArcs", () => r.setArcs([], [{ node: farOne, text: "new" }, { node: nearOne, text: "new too" }]));
    call(kit, "setPointer", () => r.setPointer(farOne));
    call(kit, "setTrail", () => r.setTrail({ prints: [{ node: nearOne, color: "#e6194b", age: "fresh", stale: false }], floors: [{ node: nearOne, from: 0.2, to: 0.6, color: "#e6194b", age: "fresh", stale: false }], glows: [{ node: farOne, distance: 0 }, { node: nearOne, distance: 1, from: farOne }] }));
    await kit.frames(40, 33);
    stats(kit, r, run);
    /** A frame drawn in full, not from the kept picture of the city at rest: the camera turns a little, then goes back. */
    const turning = async (label: string) => {
      call(kit, `orbit, ${label}`, () => r.orbit(60));
      await kit.frames(3, 33);
      view(label);
      call(kit, `orbit off, ${label}`, () => r.orbit(null));
      await home(`frame land, ${label}`);
    };
    await turning("turning, before");
    await kit.frames(40, 33);
    view("before");

    // They rise: the others stand, no tile changes its level, and the far tiles draw the blocks of the new ones
    // building by building while it runs.
    call(kit, "grow", () => r.grow(starts, 0.8));
    for (let k = 0; k < 8; k++) {
      await kit.frames(5, 33);
      view(`rising ${k}`);
    }
    await kit.frames(40, 33);
    stats(kit, r, run);
    view("after");
    // Some seconds later: still the same, at rest and in a frame drawn in full.
    await kit.frames(120, 33);
    view("seconds after");
    await turning("turning, after");

    // The camera goes closer and away again while they rise: a tile that comes near draws its buildings itself.
    call(kit, "grow for a zoom", () => r.grow(starts, 4));
    await kit.frames(6, 33);
    view("zoom, before");
    call(kit, "frame the far one", () => r.frame({ nodes: [farOne], distance: "close", transition: "cut" }));
    await kit.frames(8, 33);
    view("zoom, close");
    // A picture taken from close by while its sign is half way up: the picture chooses its labels anew, and they are
    // as low as the building is.
    call(kit, "capture close while rising", () => captured(r.capture({ width: 320, height: 200, view: "current" })));
    await kit.frames(2, 33);
    await home("frame land again");
    view("zoom, back");
    await kit.frames(140, 33);
    view("zoom, after");
    // Ended from close by while the sign is half way up: it stands on the roof with the next frame, without a new
    // choice of labels.
    call(kit, "frame the far one to end", () => r.frame({ nodes: [farOne], distance: "close", transition: "cut" }));
    await kit.frames(12, 33);
    call(kit, "grow close", () => r.grow(starts, 4));
    await kit.frames(20, 33);
    view("close, rising");
    call(kit, "grow null close", () => r.grow(null));
    await kit.frames(4, 33);
    view("close, ended");
    await home("frame land after the end from close by");

    // Lit as the window lights what is new. Few lit tiles are drawn near for their light, as before; that is the
    // light and not the build-up, and it ends with the light.
    const lit = new Uint8Array(city.nodeCount);
    for (const node of fresh) lit[node] = NodeState.Highlighted;
    call(kit, "setStates lit", () => r.setStates(lit));
    await kit.frames(20, 33);
    view("lit, before");
    call(kit, "grow lit", () => r.grow(starts, 0.8));
    await kit.frames(20, 33);
    view("lit, rising");
    await kit.frames(60, 33);
    view("lit, after");
    // Lit in very many tiles: they stay far, with a mark over each lit building that goes up with it.
    const many = lit.slice();
    for (let k = 0; k < b.length; k += 9) many[b[k]!] = NodeState.Highlighted;
    const wide = starts.slice();
    for (let k = 0; k < b.length; k += 9) wide[b[k]!] = 0.2 + (k % 7) * 0.1;
    call(kit, "setStates lit widely", () => r.setStates(many));
    await kit.frames(30, 33);
    view("lit widely, before");
    call(kit, "grow lit widely", () => r.grow(wide, 0.8));
    for (let k = 0; k < 4; k++) {
      await kit.frames(6, 33);
      view(`lit widely, rising ${k}`);
    }
    await kit.frames(60, 33);
    view("lit widely, after");
    call(kit, "setStates none", () => r.setStates(new Uint8Array(city.nodeCount)));
    await kit.frames(30, 33);
    view("unlit");

    // The opened building rises: its slabs end where its walls end.
    const top = city.height[nearOne]!;
    const slabs = [{ bottom: top * 0.5, top: top * 0.8, color: "#3cb44b" }, { bottom: top * 0.2, top: top * 0.5, color: "#4363d8" }, { bottom: 0, top: top * 0.2, color: "#f58231" }];
    call(kit, "setCutaway", () => r.setCutaway({ node: nearOne, slabs, seam: 0.2, mark: 1, hover: null }));
    await kit.frames(30, 33);
    view("opened, before");
    call(kit, "grow opened", () => r.grow(starts, 0.8));
    await kit.frames(25, 33);
    view("opened, rising");
    // A second build-up ends the first, null ends that one: everything stands at once.
    call(kit, "grow anew", () => r.grow(starts, 1.5));
    await kit.frames(10, 33);
    view("anew, rising");
    call(kit, "grow null", () => r.grow(null));
    view("ended");
    await kit.frames(10, 33);
    view("ended, a frame later");
    call(kit, "setCutaway null", () => r.setCutaway(null));
    await kit.frames(30, 33);

    // The scene is built anew while they rise (another landscape, a lost context): the build-up goes on in it.
    call(kit, "grow for a new scene", () => r.grow(starts, 3));
    await kit.frames(6, 33);
    view("new scene, before");
    call(kit, "setScenery", () => r.setScenery("winter"));
    // A picture before the next frame: what sits on the buildings of the new scene is as low as they are.
    call(kit, "capture of the new scene", () => captured(r.capture({ width: 320, height: 200, view: "current" })));
    await kit.frames(6, 33);
    view("new scene, rising");
    call(kit, "context lost", () => kit.loseContext(canvas));
    await kit.frames(2, 33);
    call(kit, "context restored", () => kit.restoreContext(canvas));
    await kit.frames(6, 33);
    view("restored, rising");
    await kit.frames(140, 33);
    stats(kit, r, run);
    view("new scene, after");

    // Asked to, they sink into the ground first ("grown anew"): what stands when the call comes goes down in the
    // time given, all of it at once, and then rises at its start. The others stand, no tile changes its level.
    call(kit, "grow with sinking", () => r.grow(starts, 0.8, 0.3));
    view("sinking, the call");
    // A picture before the first frame of it: they stand as they stood.
    call(kit, "capture at the call", () => captured(r.capture({ width: 320, height: 200, view: "current" })));
    for (let k = 0; k < 3; k++) {
      await kit.frames(3, 33);
      view(`sinking ${k}`);
    }
    // A picture taken while they sink shows them as low as they are, with what sits on them.
    call(kit, "capture while sinking", () => captured(r.capture({ width: 320, height: 200, view: "current" })));
    await kit.frames(6, 33);
    view("sunk, rising");
    call(kit, "capture while rising", () => captured(r.capture({ width: 320, height: 200, view: "current" })));
    await kit.frames(60, 33);
    view("sunk, after");
    // More time to sink than there is before the first one rises: until then. And none where one rises at once.
    call(kit, "grow with a long sinking", () => r.grow(starts, 0.8, 5));
    await kit.frames(4, 33);
    view("long sinking");
    // The scene is built anew while they sink, and the build-up ends while they sink.
    call(kit, "setScenery while sinking", () => r.setScenery(SCENERIES[0]!));
    await kit.frames(3, 33);
    view("new scene, sinking");
    call(kit, "grow null while sinking", () => r.grow(null));
    view("ended while sinking");
    await kit.frames(10, 33);
    const atOnce = starts.slice();
    atOnce[farOne] = 0;
    call(kit, "grow, one at once", () => r.grow(atOnce, 0.8, 0.3));
    await kit.frames(4, 33);
    view("nothing sinks");
    await kit.frames(70, 33);
    view("nothing sinks, after");

    // The first build-up of a city, every building: nothing stands, so nothing is drawn one by one.
    const all = new Float32Array(city.nodeCount).fill(STANDS);
    b.forEach((node, k) => (all[node] = (k % 40) * 0.02));
    call(kit, "grow all", () => r.grow(all, 0.5));
    await kit.frames(10, 33);
    view("all, rising");
    await kit.frames(60, 33);
    view("all, after");

    // Gone while they rise.
    wheel(kit, canvas, -200, 0, mx, my);
    call(kit, "grow then dispose", () => r.grow(starts, 2));
    await kit.frames(4, 33);
    view("then dispose");
    call(kit, "dispose", () => r.dispose());
    await kit.frames(2);
    return { ...finish(kit, "growth", run), views: run.views };
  } finally {
    restore();
  }
}

describe("the 3D city drawn on a recording WebGL context", () => {
  afterEach(() => setMotionSource(null));

  it("draws every step of the small city, the same in two runs", async () => {
    const one = await cityRun();
    const two = await cityRun();
    expect(two.digest).toBe(one.digest);
    expect(two.lines).toBe(one.lines);
    // Not an empty record: it drew a great deal, of every kind.
    expect(one.lines).toBeGreaterThan(250_000);
    expect(one.draws).toBeGreaterThan(50_000);
    for (const op of ["linkProgram", "bufferData", "bufferSubData", "texImage2D", "texSubImage2D", "uniform1f", "uniform3f", "uniformMatrix4fv", "drawElementsInstanced", "drawElements", "drawArrays", "bindFramebuffer", "blitFramebuffer", "deleteBuffer", "deleteProgram"]) {
      expect(one.ops.get(op) ?? 0, op).toBeGreaterThan(0);
    }
    // The outline of the building the camera stood in: the only lines the city draws.
    expect(one.ops.get("drawArrays/1") ?? 0).toBeGreaterThan(0);
    const s = one.stats.join("\n");
    // The steps did what they are about: a drag, a plan and its glide, sites and their workers, the trail and the
    // pointer, aircraft on their way, every state of the context.
    expect(s).toMatch(/drag:\{node:\d+,state:"swap",ghosts:[1-9]/);
    expect(s).toMatch(/plan:\{shown:true,arrivals:[1-9]/);
    expect(s).toContain("gliding:true");
    expect(s).toMatch(/construction:\{sites:[1-9]\d*,scaffolds:[1-9]/);
    expect(s).toMatch(/open:1,working:true/);
    expect(s).toMatch(/trail:\{prints:[1-9]/);
    expect(s).toContain("pulsing:true");
    expect(s).toContain("pinging:true");
    expect(s).toMatch(/airport:\{aircraft:2,moving:true/);
    expect(s).toMatch(/lotMarks:[1-9]/);
    expect(s).toMatch(/people · [1-9]\d* cars/);
    for (const gpu of ['gpu:"Recording Card 3000"', 'gpu:"unmounted"', 'gpu:"context lost"', 'gpu:"suspended"']) expect(s.includes(gpu), gpu).toBe(true);
    for (const level of [1, 2, 3, 4, 5]) expect(s.includes(`detail:{setting:${level},level:${level}`), `level ${level}`).toBe(true);
    const before = expected("city");
    if (before) expect(`${one.digest} ${one.lines}`).toBe(before);
  }, 300_000);

  it("changes the graphics level by what a frame costs and runs the benchmarks, the same in two runs", async () => {
    const one = await autoRun();
    const two = await autoRun();
    expect(two.digest).toBe(one.digest);
    expect(two.lines).toBe(one.lines);
    expect(one.lines).toBeGreaterThan(250_000);
    const s = one.stats.join("\n");
    // The automatic went down on a slow card and up on a quick one, measured both ways.
    expect(s).toContain('detail:{setting:"auto",level:2,');
    expect(s).toContain('detail:{setting:"auto",level:5,');
    expect(s).toContain('measure:"gpu"');
    expect(s).toContain('measure:"sync"');
    // A card without a name, and tiles drawn as blocks from afar.
    expect(s).toContain('gpu:"WebGL 2"');
    expect(s).toMatch(/far [1-9]/);
    const before = expected("auto");
    if (before) expect(`${one.digest} ${one.lines}`).toBe(before);
  }, 300_000);

  it("draws a large city near, far and at rest, the same in two runs", async () => {
    const one = await largeRun();
    const two = await largeRun();
    expect(two.digest).toBe(one.digest);
    expect(two.lines).toBe(one.lines);
    expect(one.lines).toBeGreaterThan(100_000);
    const s = one.stats.join("\n");
    // Tiles near, far and out of view; frames from the kept picture of the city at rest.
    expect(s).toMatch(/near [1-9]\d* · far [1-9]\d* · culled [1-9]/);
    expect(one.ops.get("blitFramebuffer") ?? 0).toBeGreaterThan(0);
    const before = expected("large");
    if (before) expect(`${one.digest} ${one.lines}`).toBe(before);
  }, 300_000);

  it("draws a frame after each single change of a city at rest, and decides the close calls of picking, the same in two runs", async () => {
    const one = await edgeRun();
    const two = await edgeRun();
    expect(two.digest).toBe(one.digest);
    expect(two.lines).toBe(one.lines);
    expect(one.lines).toBeGreaterThan(50_000);
    const s = one.stats.join("\n");
    // Frames from the kept picture before the context went, and both states of the context after it.
    expect(one.ops.get("blitFramebuffer") ?? 0).toBeGreaterThan(0);
    for (const gpu of ['gpu:"context lost"', 'gpu:"disposed"']) expect(s.includes(gpu), gpu).toBe(true);
    // The building the camera drove into was drawn as an outline, and more frames than are counted came in a second.
    expect(one.ops.get("drawArrays/1") ?? 0).toBeGreaterThan(0);
    expect(s).toContain("{fps:240,");
    const before = expected("edges");
    if (before) expect(`${one.digest} ${one.lines}`).toBe(before);
  }, 300_000);

  it("moves the camera where the other runs do not: the map in a flight, a look around, a pinch, the sky, the same in two runs", async () => {
    const one = await cameraRun();
    const two = await cameraRun();
    expect(two.digest).toBe(one.digest);
    expect(two.lines).toBe(one.lines);
    expect(one.lines).toBeGreaterThan(50_000);
    const before = expected("camera");
    if (before) expect(`${one.digest} ${one.lines}`).toBe(before);
  }, 300_000);

  it("lets some buildings rise among buildings that stand, from afar and close by, the same in two runs", async () => {
    const one = await growthRun();
    const two = await growthRun();
    expect(two.digest).toBe(one.digest);
    expect(two.lines).toBe(one.lines);
    expect(one.lines).toBeGreaterThan(50_000);
    const at = (label: string) => one.views.find((v) => v.label === label)!;
    const rising = one.views.filter((v) => v.label.startsWith("rising "));
    // Tiles near, far and out of view, and the level of none of them changes for a build-up.
    for (const level of [TileLod.Near, TileLod.Far, TileLod.Culled]) expect(at("before").lod).toContain(String(level));
    for (const v of [...rising, at("after"), at("seconds after")]) expect(v.lod, v.label).toBe(at("before").lod);
    // While it runs two far tiles draw the blocks of their new buildings one by one: a draw call each.
    // (A third tile, a near one, holds such a block too; it draws its buildings itself.)
    for (const v of rising) {
      expect(v.risers, v.label).toBe(3);
      expect(v.drawCalls, v.label).toBe(at("turning, before").drawCalls + 2);
    }
    // After it a frame costs what it cost before: the city at rest, and a frame drawn in full.
    for (const label of ["after", "seconds after"]) {
      expect(at(label).risers, label).toBe(0);
      expect(at(label).drawCalls, label).toBe(at("before").drawCalls);
      expect(at(label).triangles, label).toBe(at("before").triangles);
    }
    expect(at("turning, after")).toEqual({ ...at("turning, before"), label: "turning, after" });
    // The same after the camera went close and back, after the light, and after a scene built anew.
    expect(at("zoom, after")).toMatchObject({ lod: at("before").lod, risers: 0, drawCalls: at("before").drawCalls });
    expect(at("zoom, close").lod).not.toBe(at("before").lod);
    expect(at("lit, after").lod).toBe(at("lit, before").lod);
    expect(at("lit, rising").lod).toBe(at("lit, before").lod);
    expect(at("lit widely, after")).toMatchObject({ lod: at("lit widely, before").lod, risers: 0, drawCalls: at("lit widely, before").drawCalls });
    expect(at("unlit").lod).toBe(at("before").lod);
    // Ended by null: at once, before the next frame.
    expect(at("anew, rising").risers).toBeGreaterThan(0);
    expect(at("ended").risers).toBe(0);
    expect(at("new scene, rising").risers).toBe(3);
    expect(at("restored, rising").risers).toBe(3);
    expect(at("new scene, after").risers).toBe(0);
    // Sinking first: the same tiles draw one by one from the call on, and it ends as it began.
    for (const label of ["sinking, the call", "sinking 0", "sinking 1", "sinking 2", "sunk, rising", "long sinking", "new scene, sinking", "nothing sinks"]) {
      expect(at(label).risers, label).toBe(3);
      expect(at(label).lod, label).toBe(at("before").lod);
    }
    for (const label of ["sunk, after", "ended while sinking", "nothing sinks, after"]) expect(at(label).risers, label).toBe(0);
    expect(at("sunk, after")).toMatchObject({ lod: at("before").lod, drawCalls: at("before").drawCalls, triangles: at("before").triangles });
    // Every building rises: no block holds one that stands.
    expect(at("all, rising").risers).toBe(0);
    const before = expected("growth");
    if (before) expect(`${one.digest} ${one.lines}`).toBe(before);
  }, 300_000);

  it("gives its WebGL context back when it is disposed (the switch to the 2D map), once", async () => {
    for (const how of ["drawing", "suspended", "lost"] as const) {
      const kit = new ThreeKit(true);
      const restore = kit.install();
      try {
        const canvas = kit.canvas(320, 200);
        const r = new ThreeCityRenderer();
        r.mount(canvas as unknown as HTMLCanvasElement);
        r.load(sampleCity("S", 1));
        await kit.frames(2);
        if (how === "suspended") r.suspend();
        if (how === "lost") kit.loseContext(canvas);
        await kit.frames(2);
        const given = () => kit.trace.lines!.filter((l) => l.includes("WEBGL_lose_context.loseContext()")).length;
        const before = given();
        r.dispose();
        await kit.frames(2);
        // A suspended view gave it back already, and a lost context is the browser's: nothing more to give.
        expect(given() - before, how).toBe(how === "drawing" ? 1 : 0);
      } finally {
        restore();
      }
    }
  });
});
