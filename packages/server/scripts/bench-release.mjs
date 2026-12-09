#!/usr/bin/env node
/**
 * Release comparison: the same city, the same settings, the same measurements, so two versions (or two machines) can
 * be put side by side. Runs the built CLI with a fixed model, opens its window in Chrome, Edge or Chromium and measures
 * in the real window:
 *
 *   - the renderer benchmark (`renderer.benchmark`): the overview flight and the low flight, each with average FPS and
 *     1 % low FPS (the frame rate of the slowest 1 % of frames), draw calls and triangles, kept apart;
 *   - click to visible: a real mouse click (sent over the DevTools protocol) on one fixed class, from the timestamp of
 *     the pointer event to the first frame drawn after the class is selected and its relations reached the renderer
 *     (`clickProbe` in `view/src/app/relations-probe.ts`); several clicks, median and count. An answer of the server
 *     alone is not the end point.
 *
 * Every result names what it was measured with: CodeCivitas version and commit, the model (preset or file, its SHA-256,
 * types, relations, lines of code), resolution, graphics level, the GPU the browser reports, browser, CPU and memory.
 *
 *   pnpm build && pnpm bench:release                                  preset M (20,000 types, seed 7), level 3, 1600×900
 *   pnpm bench:release -- --preset S --detail 5 --out s-level5.json
 *   pnpm bench:release -- --model <file.model.json> --select <type id> --detail auto --out big.json
 *   pnpm bench:release -- --solution <path.sln> --select <type id>    the model `codecivitas <path.sln>` wrote in the home
 *   pnpm bench:release -- --compare 0.1.2.json 0.2.0.json [--out diff.json]
 *
 * Options:
 *   --preset tiny|S|M|L   generated model (sample generator, seed 7); default M
 *   --model <file>        a model file instead (an export of a real solution)
 *   --solution <sln>      the model of that solution in the CodeCivitas home (CODECIVITAS_HOME or ~/.codecivitas)
 *   --select <type id>    the class to click; default: the class outside test projects with the most dependents
 *   --detail 1..5|auto    graphics level (the setting of the window); default 3
 *   --size 1600x900       size of the page in CSS pixels, device pixel ratio 1
 *   --mode display|sync   display: frame rates as shown (limited by the display); sync: cost per frame. Default display
 *   --seconds 8           length of the benchmark flight (both phases)
 *   --clicks 7            clicks measured
 *   --headless            no window (a software renderer may draw then; the GPU field says which)
 *   --gpu high            ask the browser for the high-performance graphics adapter (a machine with two, e.g. a
 *                         GeForce beside the processor's graphics); the GPU field says which one drew
 *   --browser <path>      the browser; else CODECIVITAS_BROWSER, else Chrome, Edge or Chromium
 *   --label <text>        a name for the run in the result (e.g. the machine)
 *   --out <file>          where the JSON goes; default a file in the system's temp folder
 *
 * Keep the window in view and the machine quiet: a covered or hidden window gets fewer frames (`hidden` says when the
 * page was hidden). Not part of the test suite.
 */

import { spawn, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { cpus, homedir, platform, release, tmpdir, totalmem } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { generateModel, PRESETS } from "@codecivitas/sample";
import { findExecutable } from "@codecivitas/provider-aicb";
import { modelPathIn } from "../dist/app.js";
import { findBrowser, isFile, launchBrowser } from "../../cli/src/browser.ts";

const SCHEMA = "codecivitas-bench-release/1";
/** A change smaller than this (in percent) is called neither better nor worse by `--compare`. */
const NOISE_PERCENT = 3;
const repo = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "..");
const cliJs = join(repo, "packages", "cli", "dist", "cli.js");
const argv = process.argv.slice(2);
const flag = (name) => argv.includes(`--${name}`);
const arg = (name, fallback) => {
  const i = argv.indexOf(`--${name}`);
  return i >= 0 && i + 1 < argv.length ? argv[i + 1] : fallback;
};
const sleep = (ms) => new Promise((done) => setTimeout(done, ms));
const median = (values) => {
  const sorted = [...values].sort((a, b) => a - b);
  if (sorted.length === 0) return null;
  const mid = sorted.length >> 1;
  return sorted.length % 2 === 1 ? sorted[mid] : Math.round(((sorted[mid - 1] + sorted[mid]) / 2) * 10) / 10;
};

if (flag("help") || flag("h")) {
  const text = readFileSync(fileURLToPath(import.meta.url), "utf8");
  console.log(text.slice(text.indexOf("/**") + 3, text.indexOf("*/")).replace(/^ \* ?/gm, "").trim());
  process.exit(0);
}

if (flag("compare")) {
  const i = argv.indexOf("--compare");
  const [a, b] = [argv[i + 1], argv[i + 2]];
  if (!a || !b) fail("--compare takes two result files");
  const out = compare(JSON.parse(readFileSync(a, "utf8")), JSON.parse(readFileSync(b, "utf8")));
  for (const w of out.warnings) console.log(`warning: ${w}`);
  for (const r of out.rows) console.log(`${r.metric.padEnd(22)} ${String(r.base).padStart(9)} → ${String(r.next).padEnd(9)} ${r.delta === null ? "" : `${r.delta > 0 ? "+" : ""}${r.delta} (${r.percent > 0 ? "+" : ""}${r.percent} %)`}${r.better === null ? "" : r.better ? "  better" : "  worse"}`);
  if (arg("out")) writeFileSync(arg("out"), `${JSON.stringify(out, null, 2)}\n`);
  process.exit(0);
}

function fail(message) {
  console.error(`bench-release: ${message}`);
  process.exit(2);
}

/** Two results side by side: the measured numbers with their change, and what differs in how they were measured. */
function compare(base, next) {
  if (base.schema !== SCHEMA || next.schema !== SCHEMA) fail(`both files must be results of ${SCHEMA}`);
  const warnings = [];
  if (base.model.sha256 !== next.model.sha256) warnings.push(`the models differ (${base.model.id} ${base.model.sha256.slice(0, 12)} / ${next.model.id} ${next.model.sha256.slice(0, 12)})`);
  for (const k of ["size", "detail", "mode", "seconds", "headless", "gpu"]) if (JSON.stringify(base.settings[k]) !== JSON.stringify(next.settings[k])) warnings.push(`setting ${k} differs (${JSON.stringify(base.settings[k])} / ${JSON.stringify(next.settings[k])})`);
  if (base.graphics.level !== next.graphics.level) warnings.push(`graphics level differs (${base.graphics.level} / ${next.graphics.level})`);
  if (base.graphics.gpu !== next.graphics.gpu) warnings.push(`GPU differs (${base.graphics.gpu} / ${next.graphics.gpu})`);
  if (base.click.target.id !== next.click.target.id) warnings.push("the clicked class differs");
  if (base.hidden || next.hidden) warnings.push("a page was hidden during a run: its frame rates do not count");
  const metrics = [
    ["overview.avgFps", (r) => r.flights.overview.avgFps, true],
    ["overview.low1Fps", (r) => r.flights.overview.low1Fps, true],
    ["low.avgFps", (r) => r.flights.low.avgFps, true],
    ["low.low1Fps", (r) => r.flights.low.low1Fps, true],
    ["click.medianMs", (r) => r.click.medianMs, false],
    ["click.selectedMedianMs", (r) => r.click.selectedMedianMs, false],
    ["buildMs", (r) => r.buildMs, false],
  ];
  const rows = metrics.map(([metric, get, higherIsBetter]) => {
    const x = get(base);
    const y = get(next);
    if (typeof x !== "number" || typeof y !== "number") return { metric, base: x ?? null, next: y ?? null, delta: null, percent: null, better: null };
    const delta = Math.round((y - x) * 10) / 10;
    const percent = x === 0 ? null : Math.round(((y - x) / x) * 1000) / 10;
    // Within NOISE_PERCENT the change counts as noise: neither better nor worse.
    const changed = percent === null ? delta !== 0 : Math.abs(percent) >= NOISE_PERCENT;
    return { metric, base: x, next: y, delta, percent, better: changed ? (higherIsBetter ? delta > 0 : delta < 0) : null };
  });
  return { schema: `${SCHEMA}-compare`, base: { version: base.codecivitas.version, label: base.label ?? null }, next: { version: next.codecivitas.version, label: next.label ?? null }, warnings, rows };
}

// --- the model -------------------------------------------------------------------------------------------------

const work = mkdtempSync(join(tmpdir(), "codecivitas-bench-release-"));
let modelFile;
let modelSource;
if (arg("model")) {
  modelFile = resolve(arg("model"));
  modelSource = { kind: "file", name: basename(modelFile) };
} else if (arg("solution")) {
  const home = process.env.CODECIVITAS_HOME || join(homedir(), ".codecivitas");
  modelFile = modelPathIn(home, arg("solution"));
  if (!existsSync(modelFile)) fail(`no model of ${basename(arg("solution"))} in the home yet: open it once with "codecivitas ${arg("solution")}"`);
  modelSource = { kind: "solution", name: basename(arg("solution")) };
} else {
  const preset = arg("preset", "M");
  if (!(preset in PRESETS)) fail(`unknown preset ${preset} (${Object.keys(PRESETS).join(", ")})`);
  const model = generateModel({ ...PRESETS[preset], seed: 7, name: `Bench${preset}` });
  modelFile = join(work, `Bench${preset}.model.json`);
  writeFileSync(modelFile, JSON.stringify(model));
  modelSource = { kind: "preset", name: preset, seed: 7 };
}
if (!existsSync(cliJs)) fail("the CLI is not built: run pnpm build first");
const modelText = readFileSync(modelFile);
const model = JSON.parse(modelText.toString("utf8"));
const sha256 = createHash("sha256").update(modelText).digest("hex");
const testProjects = new Set((model.projects ?? []).filter((p) => p.isTest).map((p) => p.id));
const modelInfo = {
  id: modelSource.kind === "preset" ? `preset-${modelSource.name}-seed-${modelSource.seed}` : `${modelSource.name}@${sha256.slice(0, 12)}`,
  source: modelSource,
  sha256,
  revision: model.source?.revision ?? null,
  projects: (model.projects ?? []).length,
  types: model.types.length,
  relations: (model.edges ?? []).length,
  loc: model.types.reduce((sum, t) => sum + (t.metrics?.loc ?? 0), 0),
};

/** The class clicked: given, else the class outside test projects with the most distinct dependents (ties by ID). */
function defaultTarget() {
  const users = new Map();
  for (const e of model.edges ?? []) {
    if (e.from === e.to) continue;
    let s = users.get(e.to);
    if (!s) users.set(e.to, (s = new Set()));
    s.add(e.from);
  }
  let best = null;
  for (const t of model.types) {
    if (testProjects.has(t.project) || t.generated || t.kind !== "class") continue;
    const n = users.get(t.id)?.size ?? 0;
    if (!best || n > best.n || (n === best.n && t.id < best.t.id)) best = { t, n };
  }
  return best?.t.id ?? null;
}
const targetId = arg("select") ?? defaultTarget();
const target = model.types.find((t) => t.id === targetId);
if (!target) fail(`no class ${targetId} in the model`);

// --- the window ------------------------------------------------------------------------------------------------

const detail = arg("detail", "3");
if (!/^(auto|[1-5])$/.test(detail)) fail("--detail takes 1 to 5 or auto");
const [width, height] = arg("size", "1600x900").split("x").map(Number);
if (!(width > 0 && height > 0)) fail("--size takes WIDTHxHEIGHT");
const mode = arg("mode", "display");
const seconds = Number(arg("seconds", "8"));
const clicks = Number(arg("clicks", "7"));
const headless = flag("headless");
const gpu = arg("gpu", "default");
if (gpu !== "default" && gpu !== "high") fail("--gpu takes high or default");
const found = findBrowser(arg("browser"), { platform: process.platform, env: process.env, isFile, onPath: (c) => findExecutable(c) });
if (!found.path) fail("no Chrome, Edge or Chromium found; give one with --browser");

const version = JSON.parse(readFileSync(join(repo, "packages", "cli", "package.json"), "utf8")).version;
const commit = spawnSync("git", ["rev-parse", "--short=12", "HEAD"], { cwd: repo, encoding: "utf8" }).stdout?.trim() || null;
const home = join(work, "home");
const server = spawn(process.execPath, [cliJs, modelFile, "--no-browser"], { env: { ...process.env, CODECIVITAS_HOME: home, NO_COLOR: "1", FORCE_COLOR: "0" }, stdio: ["ignore", "pipe", "pipe"], windowsHide: true });
let serverText = "";
server.stdout.on("data", (d) => (serverText += d));
server.stderr.on("data", (d) => (serverText += d));
const stopServer = () => {
  if (server.exitCode !== null || server.pid === undefined) return;
  if (process.platform === "win32") spawnSync("taskkill", ["/pid", String(server.pid), "/T", "/F"], { stdio: "ignore", windowsHide: true });
  else server.kill("SIGKILL");
};
process.on("exit", stopServer);

let url = null;
for (const end = Date.now() + 600_000; url === null; ) {
  url = /Window: (http:\/\/\S+)/.exec(serverText)?.[1] ?? null;
  if (url) break;
  if (server.exitCode !== null || Date.now() > end) fail(`the CLI gave no window:\n${serverText}`);
  await sleep(100);
}

const browser = await launchBrowser(found.path, { timeoutMs: 60_000, headed: !headless, size: { width, height }, ...(gpu === "high" ? { args: ["--force_high_performance_gpu"] } : {}) });
let result;
try {
  const page = await browser.newPage();
  const until = async (expression, what, ms = 600_000) => {
    for (const end = Date.now() + ms; ; ) {
      const v = await page.evaluate(expression);
      if (v) return v;
      if (Date.now() > end) throw new Error(`waited for ${what}; page errors: ${page.errors.join(" | ")}`);
      await sleep(200);
    }
  };
  const browserVersion = await page.send("Browser.getVersion").then((v) => v.product, () => null);
  const origin = new URL(url).origin;
  // The graphics level as the window's own setting stores it.
  await page.send("Network.enable");
  await page.send("Network.setCookie", { name: "codecivitas_graphics", value: detail, url: origin });
  // Off again: with the domain on, every frame of the WebSocket (the city package is megabytes) would come over the
  // protocol too.
  await page.send("Network.disable");
  await page.send("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 1, mobile: false });
  await page.send("Emulation.setFocusEmulationEnabled", { enabled: true });
  await page.send("Page.enable");
  await page.send("Page.navigate", { url: `${url}${url.includes("?") ? "&" : "?"}lang=en&view=3d` });
  await until(`globalThis.__codecivitas?.app?.cityPackage?.stage === "full"`, "the full city");
  await until(`["standing", "idle", "done"].includes(globalThis.__codecivitas.app.firstStart.phase)`, "the end of the first flight");
  await page.evaluate(`globalThis.__codecivitas.app.firstStart.dismissWelcome()`);
  await until(`globalThis.__codecivitas.renderer.stats().gpu !== "unmounted"`, "the renderer");
  await sleep(2000);

  console.log(`benchmark flight (${mode}, ${seconds} s) …`);
  const bench = await page.evaluate(`globalThis.__codecivitas.renderer.benchmark({ mode: ${JSON.stringify(mode)}, seconds: ${seconds} })`);
  const stats = await page.evaluate(`(() => { const s = globalThis.__codecivitas.renderer.stats(); return { gpu: s.gpu, detail: s.detail }; })()`);

  console.log(`${clicks} clicks on ${target.name} …`);
  const samples = [];
  for (let k = 0; k < clicks; k++) {
    const at = await page.evaluate(`globalThis.__codecivitas.clickProbe.aim(${JSON.stringify(target.id)})`);
    if (!at) throw new Error(`${target.name} cannot be clicked from where the camera stands`);
    await page.evaluate(`globalThis.__codecivitas.clickProbe.arm(${JSON.stringify(target.id)})`);
    for (const type of ["mouseMoved", "mousePressed", "mouseReleased"]) await page.send("Input.dispatchMouseEvent", { type, x: at.x, y: at.y, button: "left", clickCount: 1 });
    samples.push(await page.evaluate(`globalThis.__codecivitas.clickProbe.result()`));
  }
  const hidden = bench.hidden || (await page.evaluate("document.hidden"));

  const one = (x) => Math.round(x * 10) / 10;
  const phase = (p) => ({ frames: p.frames, avgFps: one(p.avgFps), low1Fps: one(p.low1Fps), drawCalls: p.drawCalls, triangles: p.triangles, ...(p.measuredMs !== undefined ? { measuredMs: p.measuredMs } : {}) });
  const cpu = cpus()[0];
  result = {
    schema: SCHEMA,
    started: new Date().toISOString(),
    ...(arg("label") ? { label: arg("label") } : {}),
    codecivitas: { version, commit },
    machine: { platform: platform(), release: release(), cpu: cpu?.model.trim() ?? null, cores: cpus().length, memoryGB: Math.round(totalmem() / 2 ** 30), node: process.version, browser: browserVersion },
    model: modelInfo,
    settings: { size: `${width}x${height}`, deviceScaleFactor: 1, detail, mode, seconds, clicks, headless, gpu, view: "3d", lensForClicks: "relations" },
    graphics: { gpu: stats.gpu, setting: stats.detail.setting, level: stats.detail.level, canvas: bench.canvas },
    buildings: bench.buildings,
    buildMs: one(bench.buildMs),
    flights: { overview: phase(bench.overview), low: phase(bench.near) },
    click: {
      target: { id: target.id, name: target.name },
      count: samples.length,
      medianMs: median(samples.map((s) => s.shownMs)),
      selectedMedianMs: median(samples.map((s) => s.selectedMs)),
      arcs: samples[0]?.arcs ?? 0,
      samples,
    },
    hidden,
  };
} finally {
  await browser.close();
  stopServer();
}

const out = arg("out") ?? join(tmpdir(), `codecivitas-bench-release-${result.model.id.replace(/[^A-Za-z0-9._-]/g, "_")}-${Date.now()}.json`);
writeFileSync(out, `${JSON.stringify(result, null, 2)}\n`);
rmSync(work, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
const f = result.flights;
console.log(
  [
    `CodeCivitas ${result.codecivitas.version}${result.codecivitas.commit ? ` (${result.codecivitas.commit})` : ""} · ${result.model.id}: ${result.model.types} types, ${result.model.relations} relations, ${result.model.loc} LOC`,
    `${result.settings.size}, graphics ${result.graphics.setting} (level ${result.graphics.level}), ${result.graphics.gpu}${result.hidden ? " · PAGE HIDDEN: frame rates do not count" : ""}`,
    `overview flight: ${f.overview.avgFps} FPS average, ${f.overview.low1Fps} FPS 1 % low`,
    `low flight:      ${f.low.avgFps} FPS average, ${f.low.low1Fps} FPS 1 % low`,
    `click to visible (${result.click.target.name}): median ${result.click.medianMs} ms of ${result.click.count} (selected after ${result.click.selectedMedianMs} ms, ${result.click.arcs} arcs)`,
    `written to ${out}`,
  ].join("\n"),
);
process.exit(0);
