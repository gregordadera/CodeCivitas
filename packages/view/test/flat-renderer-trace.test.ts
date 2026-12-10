// The whole 2D map (`FlatCityRenderer`) run through fixed steps in Node, on canvases that write down everything drawn
// (`flat-trace-kit.ts`): mounting, cities, states, colours, arcs, every time of day and landscape, flights, the wheel,
// drags, pinches, keys, previews, marks, sites, the trail, the pointer, aircraft, picks, the postcard, suspending and
// disposing. The tests check that the run draws what each step is about and that two runs draw exactly the same.
//
// The trace is the measure of a change that should change nothing (a refactoring): with `FLAT_TRACE_DIR` set, each
// run writes its trace and its digest there; with `FLAT_TRACE_EXPECT` set to such a folder, a run must give the
// digests written there before the change.

import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { NodeKind, SCENERIES, type CityPackage } from "@codecivitas/core";
import { afterEach, describe, expect, it } from "vitest";
import { airportSite } from "../src/render/airport.js";
import { greensOf } from "../src/render/greens.js";
import { STANDS } from "../src/render/growth.js";
import { setMotionSource } from "../src/render/motion-pref.js";
import { specialSceneOf } from "../src/render/special-places.js";
import { FlatCityRenderer } from "../src/render/flat/flat-renderer.js";
import { NodeState, type RenderArc } from "../src/render/types.js";
import { Kit, ser, type FakeCanvas } from "./flat-trace-kit.js";
import { sampleCity } from "./helpers.js";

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

/** Screen point (client pixels) of a point on the ground, from what the renderer says it shows. */
function clientOf(r: FlatCityRenderer, input: FakeCanvas, x: number, z: number): [number, number] | null {
  const view = r.groundView();
  if (!view) return null;
  const o = view.outline;
  const minX = Math.min(o[0]!, o[2]!, o[4]!, o[6]!);
  const maxX = Math.max(o[0]!, o[2]!, o[4]!, o[6]!);
  const minZ = Math.min(o[1]!, o[3]!, o[5]!, o[7]!);
  const maxZ = Math.max(o[1]!, o[3]!, o[5]!, o[7]!);
  return [input.rectLeft + ((x - minX) / (maxX - minX)) * input.clientWidth, input.rectTop + ((z - minZ) / (maxZ - minZ)) * input.clientHeight];
}

/** What a run did: its trace and a few counts to tell that it drew. */
interface Run {
  digest: string;
  lines: number;
  ops: Map<string, number>;
  canvases: { id: string; draws: number }[];
  stats: string[];
}

/** Writes down a call and what it gave or threw. */
function call(kit: Kit, name: string, fn: () => unknown): unknown {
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

function stats(kit: Kit, r: FlatCityRenderer, run: { stats: string[] }): void {
  const s = ser(r.stats());
  run.stats.push(s);
  kit.log(`stats ${s}`);
  kit.log(`fields frameCount=${r.frameCount} buildMs=${ser(r.buildMs)} lastFrameMs=${ser(r.lastFrameMs)} reason=${r.reason} flying=${r.flying} mapView=${r.mapView}`);
}

/** Picks over a grid of the canvas, and at the middle of some buildings. */
function picks(kit: Kit, r: FlatCityRenderer, input: FakeCanvas, nodes: readonly number[], grid = 6): void {
  for (let gy = 0; gy <= grid; gy++) {
    for (let gx = 0; gx <= grid; gx++) {
      const x = input.rectLeft + (gx / grid) * input.clientWidth;
      const y = input.rectTop + (gy / grid) * input.clientHeight;
      kit.log(`pick ${gx},${gy}: ${ser(r.pick(x, y))} ${ser(r.pickFeature(x, y))} ${ser(r.pickLot(x, y))} ${ser(r.pickAgent(x, y))} ${ser(r.pickAgentCalls(x, y))}`);
    }
  }
  for (const n of nodes) {
    const p = r.screenPoint(n);
    kit.log(`screenPoint ${n}: ${ser(p)} aim ${ser(r.screenAim(n))}`);
    if (p) kit.log(`pick at ${n}: ${ser(r.pick(p.x, p.y))} ${ser(r.pickFeature(p.x, p.y))} ${ser(r.pickLot(p.x, p.y))}`);
  }
}

function pointer(kit: Kit, input: FakeCanvas, type: string, pointerId: number, clientX: number, clientY: number): void {
  kit.log(`event ${type} ${pointerId} ${clientX},${clientY}`);
  input.dispatch(type, { pointerId, clientX, clientY });
}

function wheel(kit: Kit, input: FakeCanvas, deltaY: number, deltaMode: number, clientX: number, clientY: number): void {
  kit.log(`event wheel ${deltaY} ${deltaMode} ${clientX},${clientY}`);
  input.dispatch("wheel", { deltaY, deltaMode, clientX, clientY, preventDefault: () => kit.log("wheel.preventDefault()") });
}

function finish(kit: Kit, name: string, run: { stats: string[] }): Run {
  const out: Run = { digest: kit.trace.digest(), lines: kit.trace.count, ops: kit.trace.ops, canvases: kit.canvases.map((c) => ({ id: c.traceId, draws: c.draws })), stats: run.stats };
  const dir = process.env.FLAT_TRACE_DIR;
  if (dir) {
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, `${name}.trace.txt`), (kit.trace.lines ?? []).join("\n") + "\n");
    writeFileSync(join(dir, `${name}.digest.txt`), `${out.digest} ${out.lines}\n`);
  }
  return out;
}

/** The digest a run must give, from a run written before (`FLAT_TRACE_EXPECT`); null when none is asked for. */
function expected(name: string): string | null {
  const dir = process.env.FLAT_TRACE_EXPECT;
  return dir ? readFileSync(join(dir, `${name}.digest.txt`), "utf8").trim() : null;
}

/** The small city: every public member, every time of day and landscape, every preview and mark. */
async function smallRun(): Promise<Run> {
  const kit = new Kit(!!process.env.FLAT_TRACE_DIR);
  const restore = kit.install();
  const run = { stats: [] as string[] };
  try {
    const city = sampleCity("S", 7);
    const other = sampleCity("S", 11);
    const p = placesOf(city);
    const b = p.buildings;
    const [x, y, z] = [b[10]!, b[200]!, b[333]!];
    const input = kit.doc.createElement("canvas");
    input.layout(960, 640);
    const r = new FlatCityRenderer({ reason: "trace" });

    // A page whose canvases give no context: mounting fails and leaves nothing behind.
    kit.doc.contextless = true;
    const blind = new FlatCityRenderer();
    call(kit, "mount without context", () => blind.mount(input as unknown as HTMLCanvasElement));
    kit.doc.contextless = false;

    // Before mounting: a landscape and the night, a city, a frame that cannot fly yet.
    call(kit, "stats unmounted", () => r.stats());
    call(kit, "setArcs before load", () => r.setArcs(arcsOf(city, p, 5)));
    call(kit, "pick unmounted", () => [r.pick(5, 5), r.pickFeature(5, 5), r.pickLot(5, 5), r.pickAgent(5, 5), r.pickAgentCalls(5, 5), r.screenPoint(3), r.screenAim(3), r.inView()]);
    call(kit, "setScenery winter", () => r.setScenery("winter"));
    call(kit, "setDaylight night", () => r.setDaylight("night"));
    call(kit, "frame early", () => r.frame({ nodes: [], transition: "cut" }));
    call(kit, "glideIntoFree early", () => r.glideIntoFree([1]));
    call(kit, "groundView early", () => r.groundView());
    call(kit, "load before mount", () => r.load(city));
    call(kit, "mount", () => r.mount(input as unknown as HTMLCanvasElement));
    call(kit, "mount again", () => r.mount(input as unknown as HTMLCanvasElement));
    const camera: number[] = [];
    const off = r.onCameraChange(() => camera.push(kit.clock));
    await kit.frames(4);
    stats(kit, r, run);

    // States: a selection, the pointer on one, some hidden, some dimmed.
    const states = new Uint8Array(city.nodeCount);
    states[x] = NodeState.Selected;
    states[y] = NodeState.Hovered;
    states[p.districts[2]!] = NodeState.Selected;
    for (let k = 300; k < 330; k++) states[b[k]!] = NodeState.Hidden;
    for (let k = 400; k < 600; k++) states[b[k]!] = NodeState.Dimmed;
    // A few lit among them (they keep a least size), hatched and dotted ones, a district dimmed and one hidden.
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
    call(kit, "setColors wrong", () => r.setColors(new Uint16Array(2), ["#000000"]));
    call(kit, "setColors", () => r.setColors(colors, ["#e6194b", "#3cb44b", "#ffe119", "#4363d8"]));
    await kit.frames(3);
    const arcs = arcsOf(city, p, 60);
    call(kit, "setArcs", () => r.setArcs(arcs, [{ node: x, text: "12 callers in Web" }, { node: p.cities[0]!, text: "a city", color: "#3366cc" }, { node: y, text: "gate", at: { x: 10, z: 10 } }, { node: -4, text: "bad" }]));
    await kit.frames(3);
    stats(kit, r, run);

    // A flight to a building, its camera handlers, and a frame of a district from afar.
    call(kit, "frame fly", () => r.frame({ nodes: [x], transition: "fly" }));
    await kit.frames(50);
    call(kit, "frame floors", () => r.frame({ nodes: [y], distance: "floors", transition: "cut" }));
    call(kit, "frame land fade", () => r.frame({ nodes: [p.districts[1]!], distance: "land", transition: "fade" }));
    await kit.frames(25);
    call(kit, "frame fly short", () => r.frame({ nodes: [x, y, 99999, -1], transition: "fly", durationMs: 200, durationMaxMs: 300 }));
    await kit.frames(5);
    call(kit, "frame interrupts", () => r.frame({ nodes: [z], transition: "fly" }));
    await kit.frames(40);
    stats(kit, r, run);

    // Every time of day and landscape, each fading over the last.
    for (const daylight of ["dusk", "deep-dusk", "day", "night", "day"] as const) {
      call(kit, `setDaylight ${daylight}`, () => r.setDaylight(daylight));
      await kit.frames(20);
    }
    for (const scenery of [...SCENERIES, "winter", "woodland"] as const) {
      call(kit, `setScenery ${scenery}`, () => r.setScenery(scenery));
      await kit.frames(20);
    }
    stats(kit, r, run);
    picks(kit, r, input, [x, y, z, p.districts[0]!, p.cities[0]!, 0, -1, city.nodeCount]);
    call(kit, "inView", () => r.inView());
    call(kit, "framedShare", () => r.framedShare([x, y]));
    call(kit, "viewAzimuth", () => r.viewAzimuth());
    call(kit, "pickSlab", () => r.pickSlab());
    // The special places and car parks of the cities, with their city as it is and dimmed.
    const specials = specialSceneOf(city).sites;
    const parks = greensOf(city).carParks ?? [];
    const placesPicked = (): void => {
      for (const s of specials) {
        const at = clientOf(r, input, s.cx, s.cz);
        if (at) kit.log(`special ${s.index}: ${ser(r.pickFeature(at[0], at[1]))} ${ser(r.pick(at[0], at[1]))}`);
      }
      for (const c of parks) {
        const at = clientOf(r, input, (c.x0 + c.x1) / 2, (c.z0 + c.z1) / 2);
        if (at) kit.log(`car park ${c.node}: ${ser(r.pickFeature(at[0], at[1]))}`);
      }
    };
    placesPicked();
    const owners = new Uint8Array(states);
    for (const s of specials) if (s.owner >= 0) owners[s.owner] = NodeState.Dimmed;
    for (const c of parks) owners[c.node] = NodeState.Hidden;
    call(kit, "setStates owners", () => r.setStates(owners));
    await kit.frames(2);
    placesPicked();
    call(kit, "setStates back", () => r.setStates(states));
    await kit.frames(2);

    // The agents at the airport, their tool calls, and what is picked there.
    call(kit, "setAgents", () => r.setAgents([{ name: "Claude", working: true }, { name: "Codex", working: false }]));
    call(kit, "setAgentCalls", () =>
      r.setAgentCalls([
        { id: "1", agent: "claude", name: "Claude", running: true },
        { id: "2", agent: "claude", name: "Claude", running: false },
        { id: "3", agent: "codex", name: "Codex", running: true },
      ]),
    );
    await kit.frames(4);
    const site = airportSite(city.lot).bounds;
    call(kit, "showGround airport", () => r.showGround([site.minX, site.minZ, site.maxX, site.minZ, site.maxX, site.maxZ, site.minX, site.maxZ]));
    await kit.frames(4);
    for (let gz = 0; gz <= 10; gz++) {
      for (let gx = 0; gx <= 10; gx++) {
        const at = clientOf(r, input, site.minX + ((site.maxX - site.minX) * gx) / 10, site.minZ + ((site.maxZ - site.minZ) * gz) / 10);
        if (at) kit.log(`airport ${gx},${gz}: ${ser(r.pickAgent(at[0], at[1]))} ${ser(r.pickAgentCalls(at[0], at[1]))} ${ser(r.pickFeature(at[0], at[1]))}`);
      }
    }
    const airport = airportSite(city.lot);
    for (const s of [...airport.stands, ...airport.pads]) {
      const at = clientOf(r, input, s.x, s.z);
      if (at) kit.log(`stand ${ser(s.x)},${ser(s.z)}: ${ser(r.pickAgent(at[0], at[1]))} ${ser(r.pickAgentCalls(at[0], at[1]))}`);
    }
    stats(kit, r, run);
    // The small aircraft that stood after its calls leaves on a timer of its own.
    call(kit, "setAgentCalls none", () => r.setAgentCalls([]));
    await kit.frames(40, 250);
    call(kit, "setAgents one", () => r.setAgents([{ name: "Claude", working: false }]));
    await kit.frames(3);
    call(kit, "showGround short", () => r.showGround([1, 2]));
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
    // Close by a frame is quick: the mark of pointing pings.
    call(kit, "frame pointer", () => r.frame({ nodes: [y], distance: "close", transition: "cut" }));
    await kit.frames(8, 30);
    stats(kit, r, run);
    call(kit, "setPointer hidden", () => r.setPointer(b[305]!));
    await kit.frames(2);
    call(kit, "setPointer bad", () => r.setPointer(1.5));
    await kit.frames(2);
    stats(kit, r, run);
    call(kit, "capture current", () => {
      const c = r.capture({ width: 640, height: 400, view: "current" });
      return c ? { canvas: (c.canvas as unknown as FakeCanvas).traceId, scaled: c.scaled } : null;
    });
    call(kit, "setTrail null", () => r.setTrail(null));
    call(kit, "setPointer null", () => r.setPointer(null));
    await kit.frames(3);

    // A drag: every state, with free lots, then let go.
    const lot = (n: number) => ({ x: city.lot[n * 4]!, z: city.lot[n * 4 + 1]!, w: city.lot[n * 4 + 2]!, d: city.lot[n * 4 + 3]! });
    const free = [lot(b[20]!), lot(b[21]!), { x: NaN, z: 0, w: 1, d: 1 }, lot(b[22]!)];
    call(kit, "frame x", () => r.frame({ nodes: [x], distance: "district", transition: "cut" }));
    for (const state of ["ok", "swap", "blocked", "other-district"] as const) {
      call(kit, `dragPreview ${state}`, () => r.dragPreview(x, { x: lot(b[21]!).x, z: lot(b[21]!).z }, state, free));
      await kit.frames(2);
      stats(kit, r, run);
    }
    // Picks while the dragged building is hidden where it stood: they go by the states of the lens, not as drawn.
    picks(kit, r, input, [x, b[21]!, b[22]!], 3);
    call(kit, "dragPreview same", () => r.dragPreview(x, { x: lot(b[21]!).x, z: lot(b[21]!).z }, "other-district", free));
    call(kit, "dragPreview home", () => r.dragPreview(x, { x: lot(x).x, z: lot(x).z }, "ok"));
    await kit.frames(2);
    call(kit, "holdCamera", () => r.holdCamera(true));
    pointer(kit, input, "pointerdown", 1, 300, 300);
    pointer(kit, input, "pointermove", 1, 360, 330);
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
    picks(kit, r, input, [y, z, b[40]!, b[41]!], 3);
    call(kit, "planPreview same", () => r.planPreview(plan));
    call(kit, "setDaylight dusk plan", () => r.setDaylight("dusk"));
    await kit.frames(20);
    call(kit, "setColors null", () => r.setColors(null));
    call(kit, "planPreview fewer", () => r.planPreview({ ...plan, labels: plan.labels.slice(0, 1) }));
    await kit.frames(3);
    call(kit, "setDaylight night plan", () => r.setDaylight("night"));
    await kit.frames(20);
    call(kit, "setColors back", () => r.setColors(colors, ["#e6194b", "#3cb44b", "#ffe119", "#4363d8"]));
    call(kit, "setDaylight day plan", () => r.setDaylight("day"));
    await kit.frames(20);
    call(kit, "planPreview empty", () => r.planPreview({ arrivals: [], leaving: [], touched: [], outlines: [], areas: [], floors: [], labels: [] }));
    await kit.frames(2);
    call(kit, "planPreview null", () => r.planPreview(null));
    await kit.frames(2);

    // Frames of a lens on lots, marks on signs, building sites, an opened building, room kept clear.
    call(kit, "setLotMarks", () => r.setLotMarks([lot(b[50]!), { ...lot(b[51]!), color: "#ff00ff" }, lot(p.districts[4]!)]));
    await kit.frames(2);
    call(kit, "setLotMarks null", () => r.setLotMarks(null));
    call(kit, "setLotMarks null again", () => r.setLotMarks(null));
    call(kit, "setSignMarks", () => r.setSignMarks(new Map([[x, { text: "TODO 3" }], [y, { text: "!", color: [200, 40, 40] as const, colorNight: [250, 90, 90] as const }]])));
    await kit.frames(2);
    call(kit, "setSignMarks empty", () => r.setSignMarks(new Map()));
    call(kit, "setSignMarks null", () => r.setSignMarks(null));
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
    // A plan over the building sites: what lies over the ground keeps its order.
    call(kit, "planPreview over sites", () => r.planPreview({ ...plan, arrivals: [...plan.arrivals, { node: b[61]!, x: lot(b[62]!).x, z: lot(b[62]!).z }] }));
    await kit.frames(2);
    call(kit, "planPreview over sites off", () => r.planPreview(null));
    await kit.frames(2);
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
    call(kit, "frame site again", () => r.frame({ nodes: [p.districts[0]!], distance: "district", transition: "cut" }));
    call(kit, "glideIntoFree without cover", () => r.glideIntoFree([y]));
    await kit.frames(30);
    call(kit, "setCutaway", () => r.setCutaway({ node: x, slabs: [], seam: 0.2 }));
    call(kit, "setLabelKeepOut", () => r.setLabelKeepOut([{ x: 0, y: 0, width: 300, height: 120 }, { x: 5, y: 5, width: 0, height: 9 }]));
    call(kit, "setLabelKeepOut same", () => r.setLabelKeepOut([{ x: 0, y: 0, width: 300, height: 120 }]));
    call(kit, "setFrameCover", () => r.setFrameCover(() => [{ x: 0, y: 0, width: 320, height: 640 }]));
    await kit.frames(3);
    call(kit, "framedShare covered", () => r.framedShare([x]));
    call(kit, "glideIntoFree", () => r.glideIntoFree([y]));
    await kit.frames(40);
    call(kit, "glideIntoFree large", () => r.glideIntoFree([p.cities[0]!]));
    await kit.frames(40);
    call(kit, "glideIntoFree none", () => r.glideIntoFree([-3]));
    call(kit, "setConstruction none", () => r.setConstruction({ buildings: [], districts: [] }));
    call(kit, "setConstruction none again", () => r.setConstruction(null));
    call(kit, "setCutaway null", () => r.setCutaway(null));
    call(kit, "setFrameCover null", () => r.setFrameCover(null));
    await kit.frames(2);
    stats(kit, r, run);

    // The pointer: a click, a drag that flings, a pinch, the wheel in every mode, the menu.
    pointer(kit, input, "pointerdown", 1, 400, 300);
    pointer(kit, input, "pointermove", 1, 401, 301);
    pointer(kit, input, "pointerup", 1, 401, 301);
    pointer(kit, input, "pointerup", 1, 401, 301);
    await kit.frames(2);
    pointer(kit, input, "pointerdown", 1, 400, 300);
    for (let k = 1; k <= 6; k++) {
      kit.spend(10);
      pointer(kit, input, "pointermove", 1, 400 + 25 * k, 300 + 10 * k);
    }
    pointer(kit, input, "pointerup", 1, 550, 360);
    await kit.frames(40);
    pointer(kit, input, "pointerdown", 2, 300, 300);
    pointer(kit, input, "pointerdown", 3, 500, 300);
    pointer(kit, input, "pointermove", 3, 560, 320);
    pointer(kit, input, "pointermove", 2, 260, 290);
    pointer(kit, input, "pointerup", 3, 560, 320);
    pointer(kit, input, "pointermove", 2, 240, 280);
    pointer(kit, input, "pointerup", 2, 240, 280);
    pointer(kit, input, "pointermove", 9, 1, 1);
    await kit.frames(10);
    // A drag the browser cancels ends as one let go.
    pointer(kit, input, "pointerdown", 4, 300, 200);
    pointer(kit, input, "pointermove", 4, 340, 230);
    pointer(kit, input, "pointercancel", 4, 340, 230);
    pointer(kit, input, "pointermove", 4, 400, 260);
    await kit.frames(10);
    wheel(kit, input, -240, 0, 500, 320);
    await kit.frames(30);
    wheel(kit, input, 3, 1, 200, 200);
    wheel(kit, input, 0.2, 2, 700, 500);
    await kit.frames(30);
    kit.log("event contextmenu");
    input.dispatch("contextmenu", { preventDefault: () => kit.log("contextmenu.preventDefault()") });
    stats(kit, r, run);

    // Keys, a slow turn, looking at a place on the ground.
    call(kit, "drive", () => r.drive({ forward: 1, right: 0.5, turn: 0, fast: false }));
    await kit.frames(20);
    call(kit, "drive fast", () => r.drive({ forward: -1, right: 0, turn: 1, fast: true }));
    await kit.frames(10);
    call(kit, "drive stop", () => r.drive(null));
    await kit.frames(5);
    call(kit, "orbit", () => r.orbit(20));
    call(kit, "orbit again", () => r.orbit(20));
    wheel(kit, input, 120, 0, 480, 320);
    await kit.frames(20);
    call(kit, "orbit null", () => r.orbit(null));
    call(kit, "orbit then frame", () => r.orbit(10));
    call(kit, "frame ends orbit", () => r.frame({ nodes: [y], transition: "cut" }));
    const c0 = city.lot;
    call(kit, "lookAtGround fly", () => r.lookAtGround(c0[0]! + c0[2]! * 0.3, c0[1]! + c0[3]! * 0.6));
    await kit.frames(30);
    call(kit, "lookAtGround cut", () => r.lookAtGround(c0[0]! + c0[2]! * 0.7, c0[1]! + c0[3]! * 0.2, "cut"));
    call(kit, "lookAtGround bad", () => r.lookAtGround(NaN, 0));
    await kit.frames(3);
    call(kit, "groundView", () => r.groundView());
    call(kit, "setDetail", () => r.setDetail("auto"));
    const offDetail = r.onDetailChange(() => kit.log("detail changed"));
    offDetail();
    call(kit, "setMapView false", () => r.setMapView(false));
    call(kit, "mapView", () => r.mapView);
    call(kit, "setMapView true", () => r.setMapView(true));

    // Growing tile by tile, ended by its timer.
    const starts = new Float32Array(city.nodeCount);
    for (let i = 0; i < starts.length; i++) starts[i] = (i % 50) * 0.02;
    call(kit, "grow wrong", () => r.grow(new Float32Array(4)));
    call(kit, "grow none", () => r.grow(null));
    call(kit, "grow", () => r.grow(starts, 0.5));
    await kit.frames(30, 33);
    call(kit, "grow zero", () => r.grow(new Float32Array(city.nodeCount), 0));
    call(kit, "grow ended early", () => r.grow(starts));
    await kit.frames(5);
    call(kit, "load same city", () => r.load(city));
    await kit.frames(30, 50);
    stats(kit, r, run);

    // Resizing, a hidden page, reduced motion.
    input.layout(800, 500, 20, 30);
    kit.log("resize");
    for (const o of kit.observers) if (!o.disconnected) o.callback();
    await kit.frames(3);
    kit.doc.hidden = true;
    call(kit, "setDaylight hidden", () => r.setDaylight("dusk"));
    call(kit, "frame hidden", () => r.frame({ nodes: [x], transition: "fly" }));
    await kit.frames(3);
    kit.doc.hidden = false;
    kit.log("visibilitychange");
    kit.doc.dispatch("visibilitychange", {});
    await kit.frames(3);
    const listeners = new Set<() => void>();
    const motion = { reduced: true, subscribe: (l: () => void) => (listeners.add(l), () => listeners.delete(l)) };
    setMotionSource(motion);
    try {
      call(kit, "frame reduced", () => r.frame({ nodes: [z], transition: "fly" }));
      await kit.frames(25);
      wheel(kit, input, -120, 0, 400, 250);
      pointer(kit, input, "pointerdown", 1, 400, 300);
      pointer(kit, input, "pointermove", 1, 480, 300);
      pointer(kit, input, "pointerup", 1, 480, 300);
      call(kit, "setDaylight reduced", () => r.setDaylight("night"));
      call(kit, "setTrail reduced", () => r.setTrail(trail));
      await kit.frames(5);
      stats(kit, r, run);
    } finally {
      setMotionSource(null);
    }
    await kit.frames(5);
    stats(kit, r, run);

    // Suspended, resumed, another city, the postcard, disposed.
    call(kit, "suspend", () => r.suspend());
    call(kit, "suspend again", () => r.suspend());
    call(kit, "setDaylight suspended", () => r.setDaylight("day"));
    call(kit, "capture suspended", () => r.capture({ width: 100, height: 100, view: "city" }));
    await kit.frames(3);
    call(kit, "resume", () => r.resume());
    call(kit, "resume again", () => r.resume());
    await kit.frames(5);
    call(kit, "load other", () => r.load(other));
    await kit.frames(5);
    call(kit, "capture city", () => {
      const c = r.capture({ width: 20_000, height: 900, view: "city", pixelRatio: 2 });
      return c ? { canvas: (c.canvas as unknown as FakeCanvas).traceId, scaled: c.scaled } : null;
    });
    call(kit, "capture small", () => {
      const c = r.capture({ width: 3, height: 3, view: "current" });
      return c ? { canvas: (c.canvas as unknown as FakeCanvas).traceId, scaled: c.scaled } : null;
    });
    stats(kit, r, run);
    // A city still being laid out (its first stage), then the full one again, close up with a pulsing trail.
    call(kit, "load site stage", () => r.load({ ...other, stage: "site" }));
    await kit.frames(4);
    stats(kit, r, run);
    call(kit, "load other again", () => r.load(other));
    const near = placesOf(other).buildings[7]!;
    call(kit, "frame close", () => r.frame({ nodes: [near], distance: "close", transition: "cut" }));
    call(kit, "setTrail close", () => r.setTrail({ prints: [{ node: near, color: "#e6194b", age: "fresh", stale: false }], floors: [], glows: [{ node: near, distance: 0 }] }));
    await kit.frames(6, 30);
    call(kit, "setPointer close", () => r.setPointer(near));
    await kit.frames(6, 30);
    stats(kit, r, run);
    // The building pointed at is hidden: before the next frame the mark painted last no longer pings, the trail pulses.
    const hideNear = new Uint8Array(other.nodeCount);
    hideNear[near] = NodeState.Hidden;
    call(kit, "setStates hide pointed", () => r.setStates(hideNear));
    stats(kit, r, run);
    await kit.frames(3, 30);
    // Grown anew: a building beside it sinks into the middle of its lot first, then rises again; the others stand.
    const anew = new Float32Array(other.nodeCount).fill(STANDS);
    anew[placesOf(other).buildings[20]!] = 0.35;
    call(kit, "grow anew, sinking first", () => r.grow(anew, 0.5, 0.35));
    await kit.frames(60);
    stats(kit, r, run);
    off();
    kit.log(`camera changes ${camera.length} ${ser(camera.slice(0, 50))}`);
    call(kit, "frame then dispose", () => r.frame({ nodes: [p.cities[0]!], transition: "fly" }));
    call(kit, "grow then dispose", () => r.grow(starts));
    call(kit, "orbit then dispose", () => r.orbit(5));
    call(kit, "dispose", () => r.dispose());
    await kit.frames(3);
    call(kit, "dispose again", () => r.dispose());
    call(kit, "load disposed", () => r.load(city));
    call(kit, "frame disposed", () => r.frame({ nodes: [] }));
    call(kit, "stats disposed", () => r.stats().gpu);
    await kit.frames(2);
    return finish(kit, "small", run);
  } finally {
    restore();
  }
}

/** A large city with many arcs: ground and buildings as a picture, painted in slices; the arcs as a picture of their own. */
async function largeRun(): Promise<Run> {
  const kit = new Kit(!!process.env.FLAT_TRACE_DIR);
  const restore = kit.install();
  const run = { stats: [] as string[] };
  try {
    const city = sampleCity("M", 5);
    const p = placesOf(city);
    const b = p.buildings;
    const input = kit.doc.createElement("canvas");
    input.layout(1280, 800);
    const r = new FlatCityRenderer();
    call(kit, "mount", () => r.mount(input as unknown as HTMLCanvasElement));
    call(kit, "load", () => r.load(city));
    await kit.frames(6);
    stats(kit, r, run);
    const states = new Uint8Array(city.nodeCount);
    for (let k = 0; k < b.length; k += 3) states[b[k]!] = NodeState.Dimmed;
    for (let k = 1; k < b.length; k += 97) states[b[k]!] = NodeState.Hidden;
    states[b[100]!] = NodeState.Selected;
    call(kit, "setStates", () => r.setStates(states));
    call(kit, "setArcs", () => r.setArcs(arcsOf(city, p, 900), [{ node: b[100]!, text: "focus" }]));
    await kit.frames(30);
    stats(kit, r, run);
    // Zooming in and out with the wheel: pictures painted ahead and in slices, drafts while the scale changes.
    for (let k = 0; k < 8; k++) {
      wheel(kit, input, -200, 0, 640, 400);
      await kit.frames(4);
    }
    await kit.frames(30);
    stats(kit, r, run);
    for (let k = 0; k < 10; k++) {
      wheel(kit, input, 220, 0, 300 + 40 * k, 300);
      await kit.frames(3);
    }
    await kit.frames(40);
    stats(kit, r, run);
    // Panning across: the picture wears and the next is painted behind it.
    pointer(kit, input, "pointerdown", 1, 640, 400);
    for (let k = 1; k <= 30; k++) {
      pointer(kit, input, "pointermove", 1, 640 - 30 * k, 400 - 12 * k);
      await kit.step(16);
    }
    pointer(kit, input, "pointerup", 1, 0, 40);
    await kit.frames(40);
    stats(kit, r, run);
    // Panning back while the states change and the window is resized: the picture behind is given up.
    pointer(kit, input, "pointerdown", 1, 100, 100);
    for (let k = 1; k <= 24; k++) {
      pointer(kit, input, "pointermove", 1, 100 + 35 * k, 100 + 15 * k);
      if (k === 8) call(kit, "setStates mid-pan", () => r.setStates(new Uint8Array(city.nodeCount)));
      if (k === 16) {
        input.layout(1200, 760);
        kit.log("resize");
        for (const o of kit.observers) if (!o.disconnected) o.callback();
      }
      await kit.step(16);
    }
    pointer(kit, input, "pointerup", 1, 940, 460);
    await kit.frames(30);
    // Zooming out in one long turn of the wheel from close by: the picture painted ahead is wanted before it is done.
    call(kit, "frame close", () => r.frame({ nodes: [b[300]!], distance: "close", transition: "cut" }));
    await kit.frames(20);
    for (const delta of [900, 600, 1400]) {
      wheel(kit, input, delta, 0, 640, 380);
      await kit.frames(12);
    }
    await kit.frames(30);
    for (const distance of ["district", "city"] as const) {
      call(kit, `frame ${distance}`, () => r.frame({ nodes: [b[300]!], distance, transition: "cut" }));
      await kit.frames(20);
      for (let k = 0; k < 30; k++) {
        wheel(kit, input, 70, 0, 640, 380);
        await kit.step(16);
      }
      await kit.frames(30);
    }
    stats(kit, r, run);
    // A long flight that zooms out on its way, and new arcs while the picture of the old ones is shown.
    call(kit, "frame far", () => r.frame({ nodes: [b[b.length - 5]!], distance: "close", transition: "fly" }));
    await kit.frames(20);
    call(kit, "setArcs fewer", () => r.setArcs(arcsOf(city, p, 120)));
    await kit.frames(60);
    call(kit, "frame land", () => r.frame({ nodes: [], distance: "land", transition: "fly" }));
    await kit.frames(80);
    stats(kit, r, run);
    call(kit, "setColors", () => r.setColors(null));
    call(kit, "setDaylight dusk", () => r.setDaylight("dusk"));
    await kit.frames(30);
    call(kit, "setArcs none", () => r.setArcs([]));
    await kit.frames(20);
    call(kit, "capture", () => {
      const c = r.capture({ width: 1600, height: 1000, view: "current" });
      return c ? { canvas: (c.canvas as unknown as FakeCanvas).traceId, scaled: c.scaled } : null;
    });
    picks(kit, r, input, [b[100]!, b[200]!], 4);
    stats(kit, r, run);
    // Disposed while the map still moves.
    wheel(kit, input, -300, 0, 600, 400);
    await kit.frames(2);
    call(kit, "dispose", () => r.dispose());
    await kit.frames(2);
    return finish(kit, "large", run);
  } finally {
    restore();
  }
}

describe("the 2D map drawn on recording canvases", () => {
  afterEach(() => setMotionSource(null));

  it("draws every step of the small city, the same in two runs", async () => {
    const one = await smallRun();
    const two = await smallRun();
    expect(two.digest).toBe(one.digest);
    expect(two.lines).toBe(one.lines);
    // Not an empty record: it drew a great deal, of every kind.
    expect(one.lines).toBeGreaterThan(50_000);
    for (const op of ["fill", "fillRect", "stroke", "strokeRect", "fillText", "strokeText", "drawImage", "roundRect", "setLineDash", "rotate", "getImageData", "arc"]) {
      expect(one.ops.get(op) ?? 0, op).toBeGreaterThan(0);
    }
    const s = one.stats.join("\n");
    // The steps did what they are about: a drag, a plan, sites, the trail and the pointer, aircraft.
    expect(s).toContain('drag:{node:');
    expect(s).toMatch(/plan:\{shown:true,arrivals:[1-9]/);
    expect(s).toMatch(/construction:\{sites:[1-9]/);
    expect(s).toMatch(/trail:\{prints:[1-9]/);
    expect(s).toMatch(/pointer:\{node:\d+/);
    expect(s).toMatch(/airport:\{aircraft:[1-9]/);
    // The trail pulsed and the mark of pointing pinged while frames were quick.
    expect(s).toContain("pulsing:true");
    expect(s).toContain("pinging:true");
    const before = expected("small");
    if (before) expect(`${one.digest} ${one.lines}`).toBe(before);
  }, 120_000);

  it("draws a large city as pictures painted in slices, the same in two runs", async () => {
    const one = await largeRun();
    const two = await largeRun();
    expect(two.digest).toBe(one.digest);
    expect(two.lines).toBe(one.lines);
    expect(one.lines).toBeGreaterThan(50_000);
    // Arcs among very many: some fine, and as a picture.
    const s = one.stats.join("\n");
    expect(s).toMatch(/\(\d+ fine\)/);
    expect(s).toContain("as a picture");
    // Pictures of ground and buildings: canvases besides the window's that were painted on and then shown.
    const painted = one.canvases.filter((c) => c.draws > 500);
    expect(painted.length).toBeGreaterThan(2);
    const before = expected("large");
    if (before) expect(`${one.digest} ${one.lines}`).toBe(before);
  }, 240_000);
});
