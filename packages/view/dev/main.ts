/**
 * Development page for the renderer. Not part of the product.
 *
 * Loads `buildCity(generateModel(PRESETS[preset]))`, the layout from core, and mounts the renderer on a
 * full-window canvas.
 * URL parameters: `preset` (tiny | S | M | L), `seed`, `lod` (pixel threshold, 0 = off), `bench=1` (run the
 * benchmark after loading; `bench=sync` measures the cost per frame instead of displayed frames), `agents` (number
 * of agents that stand at the airport from the start), `detail` (graphics level 1 to 5), `trail` (buildings in the light
 * cone of a made-up agent's trail), `lit` (a lens that lights that many small buildings), `scenery` (woodland | winter |
 * south: the landscape the land is shown as), `special=1` (the sample
 * projects that bring the special places: a shared kernel, benchmarks, a demo, integration tests).
 * Click selects, double click flies there, Home shows the land, F frames the selection, Esc clears it.
 */

import { buildCity, NodeKind, sceneryOf, type Arc, type CityPackage, type KnownEdgeKind } from "@codecivitas/core";
import { generateModel, PRESETS, type PresetName } from "@codecivitas/sample";
import {
  FlightInterrupted,
  NodeState,
  ThreeCityRenderer,
  timeOfDay,
  type BenchmarkResult,
  type TrailPicture,
} from "../src/index.js";

const params = new URLSearchParams(location.search);
const presetParam = params.get("preset") ?? "S";
const preset: PresetName = presetParam in PRESETS ? (presetParam as PresetName) : "S";
const seed = Number.parseInt(params.get("seed") ?? "7", 10) || 7;
const lodPixels = Number.parseFloat(params.get("lod") ?? "3");
/** `night=1` shows the city of dark mode: night, and deep dusk with the arcs demo. */
const appearance = params.get("night") === "1" ? "dark" : "light";

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const canvas = $<HTMLCanvasElement>("city");
const statusElement = $<HTMLPreElement>("status");
const overlay = $<HTMLDivElement>("overlay");
const number = (n: number) => n.toLocaleString("en-US");

// --- data -------------------------------------------------------------------------------------------------

let t = performance.now();
const model = generateModel({ ...PRESETS[preset], seed, members: false, special: params.get("special") === "1" });
const modelMs = performance.now() - t;
t = performance.now();
// Normalize, derive and lay out; landmarks come from the centrality the core computes.
const city: CityPackage = buildCity(model).city;
const layoutMs = performance.now() - t;

// --- renderer ---------------------------------------------------------------------------------------------

const detailParam = Number.parseInt(params.get("detail") ?? "", 10);
const renderer = new ThreeCityRenderer({ lodPixels: Number.isFinite(lodPixels) ? lodPixels : 3, ...(detailParam >= 1 && detailParam <= 5 ? { detail: detailParam as 1 | 2 | 3 | 4 | 5 } : {}) });
const states = new Uint8Array(city.nodeCount);
let selected: number | null = null;
let hovered: number | null = null;
let lastAction = "";
let benchText = "";

try {
  renderer.mount(canvas);
  renderer.setDaylight(timeOfDay(appearance, "day"));
  // `scenery=winter` or `scenery=south` shows the land in another landscape.
  renderer.setScenery(sceneryOf(params.get("scenery")));
  renderer.load(city);
} catch (error) {
  overlay.style.display = "flex";
  overlay.textContent = error instanceof Error ? error.message : String(error);
  throw error;
}

function describe(i: number | null): string {
  if (i === null) return "–";
  const kind = ["land", "region", "city", "district", "building"][city.kind[i]!] ?? "?";
  return `${city.strings[city.labelRef[i]!]} (${kind}, node ${i}, ${city.strings[city.idRef[i]!]})`;
}

function timed(label: string, action: () => void): void {
  const t0 = performance.now();
  action();
  lastAction = `${label}: ${(performance.now() - t0).toFixed(1)} ms`;
}

function setBit(i: number | null, bit: number, on: boolean): void {
  if (i === null) return;
  states[i] = on ? states[i]! | bit : states[i]! & ~bit;
}

function select(i: number | null): void {
  if (i === selected) return;
  setBit(selected, NodeState.Selected, false);
  selected = i;
  setBit(selected, NodeState.Selected, true);
  timed("setStates (select)", () => renderer.setStates(states));
}

function hover(i: number | null): void {
  if (i === hovered) return;
  setBit(hovered, NodeState.Hovered, false);
  hovered = i;
  setBit(hovered, NodeState.Hovered, true);
  renderer.setStates(states);
}

function frame(nodes: number[]): void {
  renderer.frame({ nodes, transition: "fly" }).then(
    () => (lastAction = `frame: arrived at ${nodes.length === 0 ? "the land" : describe(nodes[0]!)}`),
    (error: unknown) => {
      if (error instanceof FlightInterrupted) lastAction = `frame: interrupted (${error.reason})`;
      else throw error;
    },
  );
}

// --- pointer and keys ---------------------------------------------------------------------------------------

let down: { x: number; y: number } | null = null;
let hoverPending: PointerEvent | null = null;
canvas.addEventListener("pointerdown", (e) => {
  down = { x: e.clientX, y: e.clientY };
  canvas.focus();
});
canvas.addEventListener("pointerup", (e) => {
  const wasClick = down !== null && e.button === 0 && Math.hypot(e.clientX - down.x, e.clientY - down.y) <= 4;
  down = null;
  if (wasClick) select(renderer.pick(e.clientX, e.clientY));
});
canvas.addEventListener("pointermove", (e) => {
  if (e.buttons !== 0) return;
  if (!hoverPending) requestAnimationFrame(() => {
    const event = hoverPending;
    hoverPending = null;
    if (event) hover(renderer.pick(event.clientX, event.clientY));
  });
  hoverPending = e;
});
canvas.addEventListener("pointerleave", () => hover(null));
let agentUnderPointer: string | null = null;
canvas.addEventListener("pointermove", (e) => (agentUnderPointer = renderer.pickAgent(e.clientX, e.clientY)));
canvas.addEventListener("dblclick", (e) => {
  const node = renderer.pick(e.clientX, e.clientY);
  if (node !== null) {
    select(node);
    frame([node]);
  }
});
window.addEventListener("keydown", (e) => {
  if (e.target instanceof HTMLInputElement || e.target instanceof HTMLSelectElement) return;
  if (e.key === "Home") frame([]);
  else if (e.key === "f" || e.key === "F") frame(selected === null ? [] : [selected]);
  else if (e.key === "Escape") select(null);
  else return;
  e.preventDefault();
});

// --- toolbar ------------------------------------------------------------------------------------------------

const presetSelect = $<HTMLSelectElement>("preset");
const seedInput = $<HTMLInputElement>("seed");
const lodSelect = $<HTMLSelectElement>("lod");
presetSelect.value = preset;
seedInput.value = String(seed);
lodSelect.value = [...lodSelect.options].some((o) => o.value === String(lodPixels)) ? String(lodPixels) : "3";
const reload = () => {
  const next = new URLSearchParams({ preset: presetSelect.value, seed: seedInput.value || "7", lod: lodSelect.value });
  if (appearance === "dark") next.set("night", "1");
  location.search = next.toString();
};
presetSelect.onchange = reload;
seedInput.onchange = reload;
lodSelect.onchange = reload;
$("overview").onclick = () => frame([]);
$("focus").onclick = () => frame(selected === null ? [] : [selected]);

// Lens demo: base colours → heat map by height → focus on one city (rest dimmed, some highlighted) → base.
let lensStep = 0;
const HEAT = ["#2c7bb6", "#4a9dc4", "#7fbfcf", "#b8dcc9", "#e9eeb0", "#fddc8c", "#fbaf62", "#f07c4a", "#dd4a38", "#b10026"];
$("lens").onclick = () => {
  lensStep = (lensStep + 1) % 3;
  if (lensStep === 1) {
    const colors = new Uint16Array(city.nodeCount);
    for (let i = 0; i < city.nodeCount; i++) colors[i] = Math.min(HEAT.length - 1, Math.floor((city.height[i]! / Math.max(1, city.bounds.maxHeight)) * HEAT.length));
    timed("setColors (heat map)", () => renderer.setColors(colors, HEAT));
  } else if (lensStep === 2) {
    renderer.setColors(null);
    const cities: number[] = [];
    for (let i = 0; i < city.nodeCount; i++) if (city.kind[i] === NodeKind.City) cities.push(i);
    const focus = selected !== null ? cityOf(selected) : (cities[Math.floor(cities.length / 2)] ?? 0);
    for (let i = 1; i < city.nodeCount; i++) {
      const inside = i >= focus && i < city.subtreeEnd[focus]!;
      let s = states[i]! & (NodeState.Selected | NodeState.Hovered);
      if (!inside) s |= NodeState.Dimmed;
      else if (city.kind[i] === NodeKind.Building && i % 7 === 0) s |= NodeState.Highlighted;
      else if (city.kind[i] === NodeKind.Building && i % 11 === 0) s |= NodeState.Scaffold;
      states[i] = s;
    }
    timed("setStates (focus one city)", () => renderer.setStates(states));
  } else {
    for (let i = 0; i < city.nodeCount; i++) states[i] = states[i]! & (NodeState.Selected | NodeState.Hovered);
    timed("setColors + setStates (reset)", () => {
      renderer.setColors(null);
      renderer.setStates(states);
    });
  }
};

function cityOf(node: number): number {
  let i = node;
  while (i > 0 && city.kind[i]! > NodeKind.City) i = city.parent[i]!;
  return i;
}

// Arcs demo: arcs of all kinds from the selection (or a random building) to a dozen other buildings, at dusk.
let arcsOn = false;
$("arcs").onclick = () => {
  arcsOn = !arcsOn;
  renderer.setDaylight(timeOfDay(appearance, arcsOn ? "dusk" : "day"));
  if (!arcsOn) return renderer.setArcs([]);
  const buildings: number[] = [];
  for (let i = 0; i < city.nodeCount; i++) if (city.kind[i] === NodeKind.Building) buildings.push(i);
  if (buildings.length < 2) return;
  const kinds: KnownEdgeKind[] = ["call", "inherit", "use", "inject", "event"];
  let r = seed;
  const random = () => ((r = (r * 1664525 + 1013904223) >>> 0) / 2 ** 32);
  const from = selected !== null && city.kind[selected] === NodeKind.Building ? selected : buildings[Math.floor(random() * buildings.length)]!;
  const arcs = Array.from({ length: 14 }, (_, k) => {
    const to = buildings[Math.floor(random() * buildings.length)]!;
    const arc: Arc = { from: city.strings[city.idRef[from]!]!, to: city.strings[city.idRef[to]!]!, kind: kinds[k % kinds.length]!, count: 1 + Math.floor(random() * 40), edges: 1, uncertain: k % 5 === 4, distance: k < 10 ? 1 : 2 };
    return { from, to, arc };
  });
  renderer.setArcs(arcs);
  lastAction = `setArcs: ${arcs.length} arcs from ${describe(from)}`;
};

// Airport demo: agents come, work and go. This page has no server that would name one, so the buttons do.
const AGENT_NAMES = ["Claude", "Codex", "OpenCode", "Gemini", "Aider", "Cursor", "Copilot"];
let agents: { name: string; working: boolean }[] = [];
let agentsWork = false;
let agentNo = 0;
function setAgents(next: { name: string; working: boolean }[], transition: "fly" | "cut" = "fly"): void {
  agents = next;
  renderer.setAgents(agents, transition);
  lastAction = `setAgents (${transition}): ${agents.map((a) => a.name + (a.working ? " (working)" : "")).join(", ") || "nobody"}`;
}
$("agent-add").onclick = (e) => setAgents([...agents, { name: AGENT_NAMES[agentNo++ % AGENT_NAMES.length]!, working: agentsWork }], e.shiftKey ? "cut" : "fly");
$("agent-remove").onclick = (e) => setAgents(agents.slice(1), e.shiftKey ? "cut" : "fly");
$("agent-work").onclick = () => {
  agentsWork = !agentsWork;
  setAgents(agents.map((a) => ({ ...a, working: agentsWork })));
};
const agentsParam = Math.min(AGENT_NAMES.length, Number.parseInt(params.get("agents") ?? "0", 10) || 0);
if (agentsParam > 0) {
  agentNo = agentsParam;
  setAgents(AGENT_NAMES.slice(0, agentsParam).map((name) => ({ name, working: false })), "cut");
}

// Trail demo: this page has no server and no agent, so it makes a trail up. What was read last is the selection (or a
// building in the middle of the land); the light cone reaches `count` buildings: neighbours first, then further away.
function buildingsByDistance(from: number): number[] {
  const centre = (i: number): [number, number] => [city.lot[i * 4]! + city.lot[i * 4 + 2]! / 2, city.lot[i * 4 + 1]! + city.lot[i * 4 + 3]! / 2];
  const [x, z] = centre(from);
  const out: { i: number; d: number }[] = [];
  for (let i = 1; i < city.nodeCount; i++) if (city.kind[i] === NodeKind.Building && i !== from) out.push({ i, d: Math.hypot(centre(i)[0] - x, centre(i)[1] - z) });
  return out.sort((a, b) => a.d - b.d).map((o) => o.i);
}

function middleBuilding(): number {
  const [x0, z0, w, d] = [city.lot[0]!, city.lot[1]!, city.lot[2]!, city.lot[3]!];
  let best = -1;
  let least = Infinity;
  for (let i = 1; i < city.nodeCount; i++) {
    if (city.kind[i] !== NodeKind.Building) continue;
    const far = Math.hypot(city.lot[i * 4]! - (x0 + w * 0.5), city.lot[i * 4 + 1]! - (z0 + d * 0.5));
    if (far < least) [least, best] = [far, i];
  }
  return best;
}

/** `count` buildings in the light cone (0 takes the trail away), around `seeds` buildings that were read. */
function demoTrail(count = 40, seeds = 1): TrailPicture | null {
  if (count <= 0) {
    renderer.setTrail(null);
    return null;
  }
  const first = selected !== null && city.kind[selected] === NodeKind.Building ? selected : middleBuilding();
  const near = buildingsByDistance(first);
  let r = seed;
  const random = () => ((r = (r * 1664525 + 1013904223) >>> 0) / 2 ** 32);
  const picture: TrailPicture = { prints: [], floors: [], glows: [] };
  const taken = new Set<number>();
  // What was read: the first one fresh, the others a moment ago, a few streets apart.
  const read = [first, ...Array.from({ length: Math.max(0, seeds - 1) }, (_, k) => near[60 + k * 45]!)].filter((n) => n !== undefined);
  for (const [k, node] of read.entries()) {
    taken.add(node);
    picture.glows.push({ node, distance: 0 });
    picture.prints.push({ node, color: "#e2672c", age: k === 0 ? "fresh" : "recent", stale: false });
    picture.floors.push({ node, from: 0.2 + 0.1 * k, to: 0.32 + 0.1 * k, color: "#e2672c", age: k === 0 ? "fresh" : "recent", stale: false });
  }
  // One step away: most in the streets around, some across the land; two steps: further out still.
  const pick = (from: number, reach: number): number | null => {
    const list = from === first ? near : buildingsByDistance(from);
    for (let tries = 0; tries < 40; tries++) {
      const node = list[Math.floor(random() ** 2 * Math.min(list.length, reach))]!;
      if (!taken.has(node)) return node;
    }
    return null;
  };
  const ones = Math.min(count - read.length, read.length * 16);
  for (let k = 0; k < ones; k++) {
    const from = read[k % read.length]!;
    const node = pick(from, random() < 0.75 ? 60 : 1500);
    if (node === null) continue;
    taken.add(node);
    picture.glows.push({ node, distance: 1, from });
  }
  for (let k = picture.glows.length; k < count; k++) {
    const from = read[k % read.length]!;
    const node = pick(from, random() < 0.6 ? 400 : 6000);
    if (node === null) continue;
    taken.add(node);
    picture.glows.push({ node, distance: 2, from });
  }
  // Earlier footprints elsewhere, one of an earlier state of the code.
  for (let k = 0; k < 5; k++) picture.prints.push({ node: near[200 + k * 37]!, color: k === 3 ? "#0f9fb0" : "#e2672c", age: k < 2 ? "recent" : "earlier", stale: k === 4 });
  renderer.setTrail(picture);
  lastAction = `setTrail: ${picture.glows.length} buildings in the light cone of ${describe(first)}`;
  return picture;
}

// A lens that lights a few buildings (as the routes of a solution do): everything dark, `count` small buildings in
// three colours, every third one with hatching. 0 ends it.
const FEW = ["#f2c230", "#3fae6a", "#b9c3d3"];
function demoLit(count = 12, small = true): number[] {
  for (let i = 0; i < city.nodeCount; i++) states[i] = states[i]! & (NodeState.Selected | NodeState.Hovered);
  if (count <= 0) {
    renderer.setColors(null);
    renderer.setStates(states);
    renderer.setDaylight(timeOfDay(appearance, "day"));
    return [];
  }
  const buildings: number[] = [];
  for (let i = 1; i < city.nodeCount; i++) if (city.kind[i] === NodeKind.Building) buildings.push(i);
  // The smallest footprints first: they are the ones that get lost.
  if (small) buildings.sort((a, b) => city.lot[a * 4 + 2]! * city.lot[a * 4 + 3]! * city.height[a]! - city.lot[b * 4 + 2]! * city.lot[b * 4 + 3]! * city.height[b]!);
  const step = Math.max(1, Math.floor((small ? buildings.length * 0.4 : buildings.length) / count));
  const lit = Array.from({ length: Math.min(count, buildings.length) }, (_, k) => buildings[k * step]!);
  const palette = [...city.palette, ...FEW];
  const colors = Uint16Array.from(city.color);
  for (const i of buildings) states[i] = states[i]! | NodeState.Dimmed;
  for (const [k, i] of lit.entries()) {
    colors[i] = city.palette.length + (k % 3);
    states[i] = (states[i]! & ~NodeState.Dimmed) | NodeState.Highlighted | (k % 3 === 2 ? NodeState.Hatched : 0);
  }
  renderer.setColors(colors, palette);
  renderer.setStates(states);
  renderer.setDaylight(timeOfDay(appearance, "dusk"));
  lastAction = `demoLit: ${lit.length} buildings lit`;
  return lit;
}

let trailOn = false;
$("trail").onclick = (e) => void demoTrail((trailOn = !trailOn) ? (e.shiftKey ? 200 : 40) : 0, e.shiftKey ? 3 : 1);
let litOn = false;
$("few").onclick = (e) => void demoLit((litOn = !litOn) ? (e.shiftKey ? 400 : 12) : 0);
const trailParam = Number.parseInt(params.get("trail") ?? "0", 10) || 0;
if (trailParam > 0) demoTrail(trailParam, trailParam > 60 ? 3 : 1);
const litParam = Number.parseInt(params.get("lit") ?? "0", 10) || 0;
if (litParam > 0) demoLit(litParam);

function formatBenchmark(r: BenchmarkResult): string {
  const phase = (name: string, p: BenchmarkResult["overview"]) =>
    `${name}: avg ${p.avgFps.toFixed(1)} FPS, slowest 1 % ${p.low1Fps.toFixed(1)} FPS, ${p.drawCalls} draw calls, ${number(p.triangles)} triangles (${p.lod})`;
  const note = r.mode === "sync" ? "frame cost, not limited by the display" : r.hidden ? "PAGE HIDDEN, frame rates throttled" : "as displayed";
  return [
    `benchmark ${preset} (${note}): ${number(r.buildings)} buildings, ${r.tiles} tiles, canvas ${r.canvas}, build ${r.buildMs.toFixed(0)} ms`,
    "  " + phase("overview", r.overview),
    "  " + phase("near", r.near),
  ].join("\n");
}

/** Shift-click on the button (or `?bench=sync`) measures the cost per frame instead of displayed frames. */
async function runBenchmark(mode: "display" | "sync" = "display"): Promise<BenchmarkResult> {
  benchText = mode === "sync" ? "benchmark running (frame cost) …" : "benchmark running (8 s: overview, then a low pass) …";
  const result = await renderer.benchmark({ mode });
  benchText = formatBenchmark(result);
  console.log(benchText);
  return result;
}
$("bench").onclick = (e) => void runBenchmark(e.shiftKey ? "sync" : "display");

$("lose").onclick = () => {
  const extension = canvas.getContext("webgl2")?.getExtension("WEBGL_lose_context");
  if (!extension) return void (lastAction = "WEBGL_lose_context is not available");
  extension.loseContext();
  lastAction = "context lost on purpose, restoring in 1.5 s";
  setTimeout(() => extension.restoreContext(), 1500);
};

const suspendButton = $<HTMLButtonElement>("suspend");
suspendButton.onclick = () => {
  if (renderer.contextState === "suspended") renderer.resume();
  else renderer.suspend();
};

// --- status line --------------------------------------------------------------------------------------------

let cameraEvents = 0;
renderer.onCameraChange(() => cameraEvents++);

function renderStatus(): void {
  const s = renderer.stats();
  const state = renderer.contextState;
  overlay.style.display = state === "ok" ? "none" : "flex";
  overlay.textContent = state === "lost" ? "WebGL context lost – waiting for the browser to restore it …" : state === "suspended" ? "Suspended: the GPU context is released." : "";
  suspendButton.textContent = state === "suspended" ? "Resume" : "Suspend";
  const text = [
    `preset ${preset} · seed ${seed} · ${number(model.types.length)} types · ${number(city.nodeCount)} nodes · model ${modelMs.toFixed(0)} ms · layout ${layoutMs.toFixed(0)} ms · build ${renderer.buildMs.toFixed(0)} ms`,
    `${s.fps} FPS${s.fps === 0 ? " (idle, nothing to draw)" : ""} · ${s.drawCalls} draw calls · ${number(s.triangles)} triangles · LOD ${renderer.lodPixels} px: ${s.lod}`,
    `GPU: ${s.gpu} · canvas ${canvas.width}×${canvas.height} · in view: ${renderer.inView().length} cities/districts · camera events ${cameraEvents}`,
    `airport: ${s.airport ? `${s.airport.aircraft} aircraft${s.airport.moving ? ", one on its way" : ""}` : "none"} · agent under the pointer: ${agentUnderPointer ?? "–"}`,
    `selected: ${describe(selected)}`,
    `hover: ${describe(hovered)}`,
    lastAction,
    benchText,
  ]
    .filter((line) => line !== "")
    .join("\n");
  if (statusElement.textContent !== text) statusElement.textContent = text;
}
setInterval(renderStatus, 250);
renderStatus();

// Handles for manual tests in the console and for automated checks.
Object.assign(window, { __cc: { renderer, city, states, select, frame, describe, runBenchmark, NodeState, setAgents, demoTrail, demoLit, timeOfDay } });
const benchParam = params.get("bench");
if (benchParam === "1" || benchParam === "sync") setTimeout(() => void runBenchmark(benchParam === "sync" ? "sync" : "display"), 800);
