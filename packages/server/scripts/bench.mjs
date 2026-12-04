#!/usr/bin/env node
/**
 * Benchmark against the performance budgets (`TARGETS`), on fixed generated datasets (presets S, M, L of the sample generator, fixed
 * seeds), through the real server and a simulated view over the WebSocket. Not part of the test suite: it takes
 * minutes and needs a quiet machine to mean anything.
 *
 *   pnpm build && pnpm bench                       S, M and L, three runs each (medians)
 *   pnpm bench -- --preset S,M --runs 5 --out results.json
 *
 * Measured here (the parts of each budget that run without a browser):
 *   - city from the cache: a second server opens the same model with the city plan the first one stored, and the same
 *     until the package has arrived at a view that waited for it
 *   - layout (fresh and with the plan), city package (encode, JSON size, decode)
 *   - search: the view's index over the city package (what Ctrl+K runs), and the server's symbol search
 *   - arcs for a focus (the server's part of "click to focus with arcs")
 *   - command of the LLM to the view's confirmation, over the WebSocket (the server's part of "to visible effect"), and
 *     the agent's first command one second after the open (the symbol index is built in short turns after the load)
 *   - the first change to the lens Architecture by the agent (the costliest lens to compute; the server's part of
 *     "lens change"), three seconds after the open
 *   - the longest block of the server's event loop in the three seconds after the open, nothing asked (no budget for
 *     it; a window or the agent waiting for the server that long notices it)
 *   - the longest block of the event loop while a model is loaded, and while a new analysis of it is (the model file
 *     changed), each until the city is shown and 2.5 s after (no budget for it; the server's own goal: under 50 ms;
 *     a model file from `BUILD_WORKER_BYTES` on is built in the model worker meanwhile)
 *   - file changed to scaffold (S and M; by file time, without Git)
 * Not measured: frame rate, hover feedback, memory of the view, bundle size, and the view's own drawing time. They
 * need the browser on a machine with a GPU (see the procedure printed with --help).
 *
 * Writes every number as JSON (default: a file in the system's temp folder, its path printed at the end).
 */

import { spawnSync } from "node:child_process";
import { appendFileSync, mkdirSync, mkdtempSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { cpus, freemem, loadavg, platform, release, tmpdir, totalmem } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import WebSocket from "ws";
import { buildCity, decodeCity, encodeCity, PROTOCOL } from "@codecivitas/core";
import { generateModel, PRESETS, sampleSolution, sampleSources } from "@codecivitas/sample";
import { CodeCivitasServer } from "../dist/app.js";

const HELP = `CodeCivitas benchmark (performance budgets)

  --preset S,M,L   presets to run (default S,M,L)
  --runs N         runs per measurement, medians reported (default 3)
  --out FILE       where the JSON goes (default: system temp folder)
  --help           this text

Frame rate and the view's own times need the browser on a GPU machine, not over Remote Desktop:
  1. pnpm build; node packages/server/scripts/llm-sim.mjs --preset M --port <free port> --control <free port> --token dev --dir <empty folder>
  2. Open the window address it prints in Chrome on the machine itself (integrated and dedicated graphics).
  3. In the window's console: the benchmark of the renderer (the circle flight of the PoC, "sync" variant) reports the
     mean frame rate and the slowest 1 %; note them with the GPU, window size and graphics level.
  4. Repeat for S and L; compare with the budgets (S: 60 fps integrated; M: 60 dedicated / 30 integrated; L: at least 30).
`;

const args = process.argv.slice(2);
// One run of the block measurement, in a process of its own (`measureBlocks`): prints its numbers as JSON.
const blocksChild = args[0] === "--blocks-run";
if (args.includes("--help")) {
  console.log(HELP);
  process.exit(0);
}
const arg = (name, fallback) => {
  const i = args.indexOf(name);
  return i >= 0 && args[i + 1] ? args[i + 1] : fallback;
};
const presets = arg("--preset", "S,M,L").split(",").map((p) => p.trim().toUpperCase()).filter((p) => p in PRESETS);
const runs = Math.max(1, Number(arg("--runs", "3")) | 0);
const out = arg("--out", join(tmpdir(), `codecivitas-bench-${new Date().toISOString().replace(/[:.]/g, "-")}.json`));

/** The performance budgets this script can measure a part of, per preset (ms). */
const TARGETS = {
  cacheOpen: { S: 2000, M: 2000, L: 5000, text: "city from the cache: under 2 s (S, M), under 5 s (L)" },
  cityAtView: { S: 2000, M: 2000, L: 5000, text: "the same, until the package is read at a waiting view" },
  viewSearch: { S: 100, M: 100, L: 100, text: "search to first hits: under 100 ms" },
  serverSearch: { S: 100, M: 100, L: 100, text: "search to first hits: under 100 ms" },
  arcs: { S: 150, M: 150, L: 400, text: "click to focus with arcs: under 150 ms (S, M), under 400 ms (L)" },
  command: { S: 1000, M: 1000, L: 1000, text: "command of the LLM to visible effect: under 1 s in the window" },
  firstCommand: { S: 1000, M: 1000, L: 1000, text: "the same, the agent's first command 1 s after the open" },
  lensChange: { S: 100, M: 100, L: 100, text: "lens change: under 100 ms (Architecture by the agent, 3 s after the open)" },
  scaffold: { S: 1000, M: 1000, L: 1000, text: "file changed to scaffold: under 1 s" },
};

const median = (values) => {
  const s = [...values].sort((a, b) => a - b);
  return s.length === 0 ? NaN : s[Math.floor(s.length / 2)];
};
const time = (work) => {
  const t0 = performance.now();
  const result = work();
  return { ms: performance.now() - t0, result };
};
const timeAsync = async (work) => {
  const t0 = performance.now();
  const result = await work();
  return { ms: performance.now() - t0, result };
};

/**
 * A minimal view: connects, says hello, confirms every scene of the LLM at once. `light`: the city package is not read
 * (this view runs in the server's process, and reading it would count as a block of the server's event loop).
 */
async function connectView(url, light = false) {
  const u = new URL(url);
  const ws = new WebSocket(`ws://${u.host}/ws?token=${u.searchParams.get("token")}`);
  const messages = [];
  const waiters = [];
  ws.on("message", (data) => {
    if (light && data.length > 100_000) return;
    const m = JSON.parse(data.toString());
    messages.push(m);
    if (m.type === "scene" && m.origin === "llm") {
      ws.send(JSON.stringify({ type: "scene.ack", seq: m.seq, report: { status: "applied", focus: m.scene.select ?? [], visible: { buildings: 1, dimmed: 0, incoming: 0, outgoing: 0 }, durationMs: 0 } }));
    }
    for (const w of waiters.splice(0)) w();
  });
  await new Promise((ok, fail) => {
    ws.once("open", ok);
    ws.once("error", fail);
  });
  ws.send(JSON.stringify({ type: "hello", protocol: PROTOCOL, capabilities: { host: "window", webgl: false, toolCalls: false, speech: false } }));
  const next = async (test, timeoutMs = 30_000) => {
    const deadline = Date.now() + timeoutMs;
    for (;;) {
      const found = messages.find(test);
      if (found) return found;
      if (Date.now() > deadline) return null;
      await new Promise((r) => {
        waiters.push(r);
        setTimeout(r, 50);
      });
    }
  };
  return { ws, messages, next, close: () => ws.close() };
}

/** Calls `fn` with the longest gap of a 5 ms timer while `work` runs and `quietMs` after it: the longest block. */
async function longestBlock(work, quietMs) {
  let last = performance.now();
  let longest = 0;
  const tick = setInterval(() => {
    const now = performance.now();
    longest = Math.max(longest, now - last - 5);
    last = now;
  }, 5);
  const t0 = performance.now();
  await work();
  const ms = performance.now() - t0;
  await new Promise((ok) => setTimeout(ok, quietMs));
  clearInterval(tick);
  return { ms, longest };
}

/**
 * The longest blocks at a load and at a new analysis (see the call), medians of the runs. Each run is a process of its
 * own (`blocksRun`), so that only the server is measured, as it runs for a user: not the models the bench generated nor
 * its other servers, whose memory would lengthen the pauses of the garbage collector.
 */
function measureBlocks(model, home, dir) {
  const next = structuredClone(model);
  next.source.analyzedAt = new Date(Date.now() + 60_000).toISOString();
  next.types[0].metrics.loc += 3;
  const nextText = JSON.stringify(next);
  const modelText = JSON.stringify(model);
  const rows = [];
  for (let r = 0; r < runs; r++) {
    const path = join(dir, `blocks-${r}.model.json`);
    writeFileSync(path, modelText);
    const nextPath = join(dir, `blocks-${r}.next.json`);
    writeFileSync(nextPath, nextText);
    const run = spawnSync(process.execPath, [fileURLToPath(import.meta.url), "--blocks-run", path, nextPath, home], { encoding: "utf8", timeout: 300_000 });
    const line = run.stdout?.trim().split("\n").at(-1);
    if (run.status !== 0 || !line) throw new Error(`the block measurement failed: ${run.stderr || run.error?.message}`);
    rows.push(JSON.parse(line));
  }
  return {
    loadMs: median(rows.map((x) => x.loadMs)),
    loadBlockMs: median(rows.map((x) => x.loadBlockMs)),
    newAnalysisMs: median(rows.map((x) => x.newAnalysisMs)),
    newAnalysisBlockMs: median(rows.map((x) => x.newAnalysisBlockMs)),
    rssPeakMB: median(rows.map((x) => x.rssPeakMB)),
    inWorker: rows.some((x) => x.inWorker),
  };
}

/**
 * One run of `measureBlocks`: a server with a light view opens `path` (the load, until the city is shown and 2.5 s
 * after), then `nextPath` is moved over it (a new analysis, the same). Peak memory of the process (RSS) over both.
 */
async function blocksRun(path, nextPath, home) {
  const lines = [];
  let rssPeak = 0;
  const sample = setInterval(() => (rssPeak = Math.max(rssPeak, process.memoryUsage.rss())), 50);
  const server = new CodeCivitasServer({ home, openBrowser: false, sources: false, pollMs: 50, log: (l) => lines.push(l) });
  await server.endpoint.start();
  const early = await connectView(server.url, true);
  await early.next((m) => m.type === "model.status");
  const opened = await longestBlock(async () => {
    await server.open(path);
    await server.citySettled();
  }, 2500);
  const first = server.hub.modelStore;
  const changed = await longestBlock(async () => {
    renameSync(nextPath, path);
    while (server.hub.modelStore === first || server.hub.modelStore?.model === first?.model) await new Promise((ok) => setTimeout(ok, 5));
    await server.citySettled();
  }, 2500);
  clearInterval(sample);
  early.close();
  await server.close();
  return {
    loadMs: opened.ms,
    loadBlockMs: opened.longest,
    newAnalysisMs: changed.ms,
    newAnalysisBlockMs: changed.longest,
    rssPeakMB: Math.round(rssPeak / 2 ** 20),
    inWorker: lines.some((l) => l.startsWith("city built in the model worker")),
  };
}

async function runPreset(name) {
  const result = { preset: name };
  const log = (line) => console.log(`  ${line}`);
  console.log(`\nPreset ${name}`);

  const gen = time(() => generateModel({ ...PRESETS[name] }));
  const model = gen.result;
  result.model = { projects: model.projects.length, types: model.types.length, members: model.members?.length ?? 0, edges: model.edges.length, generateMs: gen.ms };
  log(`${model.types.length} types, ${model.members?.length ?? 0} members, ${model.edges.length} edges (generated in ${gen.ms.toFixed(0)} ms)`);

  // --- core: layout and city package ---
  const fresh = [];
  const planned = [];
  let built;
  for (let r = 0; r < runs; r++) {
    const f = time(() => buildCity(model));
    fresh.push(f.ms);
    built = f.result;
    planned.push(time(() => buildCity(model, { plan: built.plan })).ms);
  }
  const encoded = time(() => JSON.stringify(encodeCity(built.city)));
  const decoded = time(() => decodeCity(JSON.parse(encoded.result)));
  result.layout = { freshMs: median(fresh), withPlanMs: median(planned), nodes: built.city.nodeCount };
  result.cityPackage = { encodeMs: encoded.ms, bytes: encoded.result.length, decodeMs: decoded.ms };
  log(`layout fresh ${median(fresh).toFixed(0)} ms, with plan ${median(planned).toFixed(0)} ms; city package ${(encoded.result.length / 1e6).toFixed(1)} MB, encode ${encoded.ms.toFixed(0)} ms, decode ${decoded.ms.toFixed(0)} ms`);

  // --- view: search over the city package (what Ctrl+K runs in the window) ---
  const { SearchIndex } = await import("../../view/dist/ui/search.js");
  const indexBuild = time(() => new SearchIndex(decoded.result));
  const queries = ["Service", "InvoiceService", "Repo", "OrdHan", "Billing", "x"];
  const viewSearch = queries.map((q) => median(Array.from({ length: runs }, () => time(() => indexBuild.result.query(q)).ms)));
  result.viewSearch = { indexMs: indexBuild.ms, queryMs: Object.fromEntries(queries.map((q, i) => [q, viewSearch[i]])), firstHitsMs: indexBuild.ms + Math.max(...viewSearch) };
  log(`view search: index ${indexBuild.ms.toFixed(0)} ms, slowest query ${Math.max(...viewSearch).toFixed(1)} ms`);

  // --- server: open, open from the cache, search, arcs, command ---
  const dir = mkdtempSync(join(tmpdir(), `codecivitas-bench-${name}-`));
  const home = join(dir, ".home");
  const withSources = name !== "L";
  model.source.solution = join(dir, "Sample.slnx");
  writeFileSync(model.source.solution, sampleSolution(model));
  if (withSources) {
    for (const [path, text] of sampleSources(model)) {
      const full = join(dir, path);
      mkdirSync(dirname(full), { recursive: true });
      writeFileSync(full, text);
    }
  }
  const modelPath = join(dir, "sample.model.json");
  writeFileSync(modelPath, JSON.stringify(model));

  const first = new CodeCivitasServer({ home, openBrowser: false, sources: withSources ? { git: false } : false });
  const opened = await timeAsync(() => first.open(modelPath));
  result.server = { firstOpenMs: opened.ms };
  await first.close();

  const cacheOpen = [];
  let app;
  let url = "";
  for (let r = 0; r < runs; r++) {
    if (app) await app.close();
    app = new CodeCivitasServer({ home, openBrowser: false, sources: withSources ? { git: false } : false });
    const again = await timeAsync(() => app.open(modelPath));
    cacheOpen.push(again.ms);
    url = again.result.url;
  }
  result.server.cacheOpenMs = median(cacheOpen);
  log(`server: first open ${opened.ms.toFixed(0)} ms, from the cache ${median(cacheOpen).toFixed(0)} ms (median of ${runs})`);

  // The same, until the city has arrived at a view that was there before the open (a window that is already open, or
  // a browser that is quicker than the load): the load, sending the package over the WebSocket and reading it there.
  const cityAtView = [];
  for (let r = 0; r < runs; r++) {
    const server = new CodeCivitasServer({ home, openBrowser: false, sources: false });
    await server.endpoint.start();
    const early = await connectView(server.url);
    await early.next((m) => m.type === "model.status");
    const t0 = performance.now();
    await server.open(modelPath);
    const city = await early.next((m) => m.type === "city", 60_000);
    cityAtView.push(city ? performance.now() - t0 : NaN);
    early.close();
    await server.close();
  }
  result.server.cityAtViewMs = median(cityAtView);
  log(`server: from the cache to the city at a waiting view ${median(cityAtView).toFixed(0)} ms (median of ${runs})`);

  // After the open, with a window that waits: the agent's first command 1 s after it (a type by name), the longest
  // block of the event loop in the 3 s after it, then the first change to the lens Architecture.
  const blocks = [];
  const firstCommand = [];
  const lensChange = [];
  for (let r = 0; r < runs; r++) {
    const server = new CodeCivitasServer({ home, openBrowser: false, sources: false });
    await server.endpoint.start();
    const early = await connectView(server.url, true);
    await early.next((m) => m.type === "model.status");
    await server.open(modelPath);
    const opened = performance.now();
    let last = opened;
    let longest = 0;
    const tick = setInterval(() => {
      const now = performance.now();
      longest = Math.max(longest, now - last - 5);
      last = now;
    }, 5);
    await new Promise((ok) => setTimeout(ok, 1000));
    const name = model.types[(r * 7919 + 12345) % model.types.length].qualifiedName;
    firstCommand.push((await timeAsync(() => server.show({ select: [name] }))).ms);
    await new Promise((ok) => setTimeout(ok, Math.max(0, opened + 3000 - performance.now())));
    clearInterval(tick);
    blocks.push(longest);
    lensChange.push((await timeAsync(() => server.show({ lens: "architecture" }))).ms);
    early.close();
    await server.close();
  }
  result.afterOpen = { longestBlockMs: median(blocks), firstCommandMs: median(firstCommand), lensChangeMs: median(lensChange) };
  log(`after the open: longest block ${median(blocks).toFixed(0)} ms in 3 s, first command ${median(firstCommand).toFixed(0)} ms, lens Architecture ${median(lensChange).toFixed(0)} ms (medians of ${runs})`);

  // The longest block of the event loop while a model is loaded, and while a new analysis of it is (the file changed),
  // each until the city is shown and 2.5 s after: a large model is read and laid out in the model worker meanwhile
  // (`buildWorker`), so the window and the agent are answered in between. The new analysis is written before and moved
  // over the model file, so writing it costs the measured thread nothing. Each run in a process of its own.
  result.blocks = measureBlocks(model, home, dir);
  log(
    `longest block while loading ${result.blocks.loadBlockMs.toFixed(0)} ms (load ${result.blocks.loadMs.toFixed(0)} ms), at a new analysis ${result.blocks.newAnalysisBlockMs.toFixed(0)} ms (${result.blocks.newAnalysisMs.toFixed(0)} ms), memory up to ${result.blocks.rssPeakMB} MB, ${result.blocks.inWorker ? "built in the model worker" : "built in the main thread"} (medians of ${runs})`,
  );

  const store = app.hub.modelStore;
  const serverSearch = queries.map((q) => median(Array.from({ length: runs }, () => time(() => store.search(q)).ms)));
  result.serverSearch = Object.fromEntries(queries.map((q, i) => [q, serverSearch[i]]));

  // Arcs for the landmarks (hubs: the expensive case) and spread types, as a click would ask.
  const hits = store.search("Service", 20);
  const foci = hits.map((h) => h.id).slice(0, 10);
  const arcTimes = [];
  for (const id of foci) {
    for (let r = 0; r < runs; r++) arcTimes.push(time(() => store.arcs({ from: [id], direction: "both", depth: 1, collapse: "city" })).ms);
    arcTimes.push(time(() => store.arcs({ from: [id], direction: "both", depth: 2, collapse: "district" })).ms);
  }
  result.arcs = { medianMs: median(arcTimes), slowestMs: Math.max(...arcTimes), queries: arcTimes.length };
  log(`server search slowest ${Math.max(...serverSearch).toFixed(1)} ms; arcs median ${median(arcTimes).toFixed(1)} ms, slowest ${Math.max(...arcTimes).toFixed(1)} ms`);

  // Command of the LLM to the confirmation of a view over the WebSocket.
  const view = await connectView(url);
  await view.next((m) => m.type === "model.status" && m.status.state === "ready");
  const commandTimes = [];
  for (let r = 0; r < Math.max(5, runs); r++) {
    const target = foci[r % foci.length];
    const shown = await timeAsync(() => app.show({ select: [target] }));
    commandTimes.push(shown.ms);
  }
  result.command = { medianMs: median(commandTimes), slowestMs: Math.max(...commandTimes) };
  log(`command to confirmation: median ${median(commandTimes).toFixed(1)} ms, slowest ${Math.max(...commandTimes).toFixed(1)} ms`);

  // File changed to scaffold, by file time (no Git).
  if (withSources) {
    await view.next((m) => m.type === "construction", 30_000);
    const scaffold = [];
    const typed = model.types.filter((t) => t.files.length > 0);
    for (let r = 0; r < runs; r++) {
      const t = typed[(r * 7919) % typed.length];
      const file = join(dir, t.files[0].path);
      const mark = view.messages.length;
      const t0 = performance.now();
      appendFileSync(file, `// bench edit ${r}\n`);
      const seen = await view.next((m) => view.messages.indexOf(m) >= mark && m.type === "construction" && m.construction?.types.some((x) => x.id === t.id), 15_000);
      scaffold.push(seen ? performance.now() - t0 : NaN);
    }
    result.scaffold = { medianMs: median(scaffold), slowestMs: Math.max(...scaffold) };
    log(`file changed to scaffold: median ${median(scaffold).toFixed(0)} ms, slowest ${Math.max(...scaffold).toFixed(0)} ms`);
  }
  view.close();
  await app.close();
  rmSync(dir, { recursive: true, force: true });
  return result;
}

if (blocksChild) {
  console.log(JSON.stringify(await blocksRun(args[1], args[2], args[3])));
  process.exit(0);
}

const results = [];
const started = new Date().toISOString();
for (const p of presets) results.push(await runPreset(p));

const value = (r, key) => {
  switch (key) {
    case "cacheOpen":
      return r.server?.cacheOpenMs;
    case "cityAtView":
      return r.server?.cityAtViewMs;
    case "viewSearch":
      return r.viewSearch?.firstHitsMs;
    case "serverSearch":
      return r.serverSearch ? Math.max(...Object.values(r.serverSearch)) : undefined;
    case "arcs":
      return r.arcs?.slowestMs;
    case "command":
      return r.command?.slowestMs;
    case "firstCommand":
      return r.afterOpen?.firstCommandMs;
    case "lensChange":
      return r.afterOpen?.lensChangeMs;
    case "scaffold":
      return r.scaffold?.slowestMs;
  }
};
console.log(`\nAgainst the budgets (opening and after the open: median of the runs; the rest: slowest; server and transport only, the view's drawing comes on top):`);
const verdicts = [];
for (const [key, target] of Object.entries(TARGETS)) {
  const cells = results.map((r) => {
    const v = value(r, key);
    const limit = target[r.preset];
    const ok = v === undefined || Number.isNaN(v) ? "n/a" : v <= limit ? "ok" : "OVER";
    verdicts.push({ metric: key, preset: r.preset, ms: v ?? null, targetMs: limit, verdict: ok });
    return `${r.preset} ${v === undefined || Number.isNaN(v) ? "—" : `${v.toFixed(v < 10 ? 1 : 0)} ms`} ${ok}`;
  });
  console.log(`  ${key.padEnd(13)} ${cells.join("   ").padEnd(60)} (${target.text})`);
}
// Not a budget: the server's own goal for the blocks of its event loop while a city is built.
const BLOCK_GOAL_MS = 50;
const blockCell = (r, key) => {
  const v = r.blocks?.[key];
  return `${r.preset} ${v === undefined ? "—" : `${v.toFixed(0)} ms ${v <= BLOCK_GOAL_MS ? "ok" : "OVER"}`}`;
};
console.log(`\nLongest block of the event loop (median of the runs; goal of the server, not a budget: under ${BLOCK_GOAL_MS} ms):`);
console.log(`  ${"load".padEnd(13)} ${results.map((r) => blockCell(r, "loadBlockMs")).join("   ")}`);
console.log(`  ${"new analysis".padEnd(13)} ${results.map((r) => blockCell(r, "newAnalysisBlockMs")).join("   ")}`);

const report = {
  started,
  machine: { platform: platform(), release: release(), node: process.version, cpu: cpus()[0]?.model, cores: cpus().length, memoryGB: +(totalmem() / 2 ** 30).toFixed(1), freeGB: +(freemem() / 2 ** 30).toFixed(1), load: loadavg() },
  runs,
  results,
  verdicts,
};
writeFileSync(out, JSON.stringify(report, null, 2));
console.log(`\nWritten: ${out}`);
