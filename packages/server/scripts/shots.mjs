#!/usr/bin/env node
/**
 * Image comparison of the window. NEEDS A MACHINE WITH A GPU, used at the machine itself (not
 * over Remote Desktop): browsers no longer fall back to software WebGL, so on a machine without one the window cannot
 * draw. Not part of the test suite.
 *
 * Fixed scenes from the example models: the shop (schema/examples/shop.model.json) with the example scenes, light and
 * dark, and the sample city of preset S from above. The real server serves the built window; Chrome (or Edge) draws
 * it headless with the GPU; the server's `show` sets each scene and waits for the window's confirmation; the screenshot
 * is taken once two in a row agree. Pixels count as different when a channel differs by more than `--threshold`;
 * a shot fails when more than `--tolerance` of its pixels differ.
 *
 *   pnpm build
 *   node packages/server/scripts/shots.mjs --baseline <folder> --update     take the reference images on this machine
 *   node packages/server/scripts/shots.mjs --baseline <folder>              compare; writes *.actual.png and *.diff.png
 *
 * Options: --browser <path to chrome.exe or msedge.exe> (else CHROME, then the usual install places), --size 1280x800,
 * --threshold 24 (0–255), --tolerance 0.005 (share of pixels), --only <name>. Exit code 1 when a shot fails.
 * Reference images belong to one machine, GPU, driver and browser version; take them again when one changes.
 */

import { spawn } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { deflateSync, inflateSync } from "node:zlib";
import { generateModel, PRESETS, sampleSolution, sampleSources } from "@codecivitas/sample";
import { CodeCivitasServer } from "../dist/app.js";

const root = fileURLToPath(new URL("../../../", import.meta.url));
const viewDir = join(root, "packages/view/dist/window/");
const args = process.argv.slice(2);
const flag = (name) => args.includes(name);
const arg = (name, fallback) => {
  const i = args.indexOf(name);
  return i >= 0 && args[i + 1] ? args[i + 1] : fallback;
};

const baseline = arg("--baseline");
if (!baseline || flag("--help")) {
  console.log("Usage: node packages/server/scripts/shots.mjs --baseline <folder> [--update] [--browser <exe>] [--size 1280x800] [--threshold 24] [--tolerance 0.005] [--only <name>]");
  process.exit(baseline ? 0 : 2);
}
const update = flag("--update");
const [width, height] = arg("--size", "1280x800").split("x").map(Number);
const threshold = Number(arg("--threshold", "24"));
const tolerance = Number(arg("--tolerance", "0.005"));
const only = arg("--only");
const step = (text) => flag("--verbose") && console.error(`  … ${text}`);
if (!existsSync(join(viewDir, "index.html"))) {
  console.error("The window is not built: run pnpm build first.");
  process.exit(2);
}

// --- fixed scenes ---------------------------------------------------------------------------------------------------

const example = (name) => {
  const { schema: _schema, ...scene } = JSON.parse(readFileSync(join(root, "schema/examples", name), "utf8"));
  // The camera cuts instead of flying, so a shot does not depend on when it is taken.
  if (scene.camera) scene.camera = { ...scene.camera, transition: "cut" };
  return scene;
};
const SHOTS = [
  { name: "shop-overview-light", model: "shop", dark: false, scene: example("overview.scene.json") },
  { name: "shop-overview-dark", model: "shop", dark: true, scene: example("overview.scene.json") },
  { name: "shop-focus-invoice-light", model: "shop", dark: false, scene: example("focus-invoice.scene.json") },
  { name: "shop-focus-invoice-dark", model: "shop", dark: true, scene: example("focus-invoice.scene.json") },
  { name: "shop-open-code-light", model: "shop", dark: false, scene: { ...example("focus-invoice.scene.json"), ...example("open-code.scene.json") } },
  { name: "sample-S-overview-light", model: "S", dark: false, scene: example("overview.scene.json") },
].filter((s) => !only || s.name === only);

// --- PNG (8-bit RGB or RGBA, not interlaced: what Chrome writes) --------------------------------------------------

function decodePng(bytes) {
  let at = 8;
  let w = 0;
  let h = 0;
  let channels = 4;
  const data = [];
  while (at < bytes.length) {
    const length = bytes.readUInt32BE(at);
    const type = bytes.toString("ascii", at + 4, at + 8);
    const body = bytes.subarray(at + 8, at + 8 + length);
    if (type === "IHDR") {
      w = body.readUInt32BE(0);
      h = body.readUInt32BE(4);
      const [depth, color, , , interlace] = body.subarray(8, 13);
      if (depth !== 8 || interlace !== 0 || (color !== 2 && color !== 6)) throw new Error("only 8-bit RGB(A) PNG without interlacing");
      channels = color === 6 ? 4 : 3;
    } else if (type === "IDAT") data.push(body);
    else if (type === "IEND") break;
    at += 12 + length;
  }
  const raw = inflateSync(Buffer.concat(data));
  const stride = w * channels;
  const out = new Uint8Array(w * h * 4);
  const prev = new Uint8Array(stride);
  const line = new Uint8Array(stride);
  for (let y = 0; y < h; y++) {
    const filter = raw[y * (stride + 1)];
    const src = raw.subarray(y * (stride + 1) + 1, (y + 1) * (stride + 1));
    for (let x = 0; x < stride; x++) {
      const a = x >= channels ? line[x - channels] : 0;
      const b = prev[x];
      const c = x >= channels ? prev[x - channels] : 0;
      let v = src[x];
      if (filter === 1) v += a;
      else if (filter === 2) v += b;
      else if (filter === 3) v += (a + b) >> 1;
      else if (filter === 4) {
        const p = a + b - c;
        const pa = Math.abs(p - a);
        const pb = Math.abs(p - b);
        const pc = Math.abs(p - c);
        v += pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
      }
      line[x] = v & 255;
    }
    for (let x = 0; x < w; x++) {
      out[(y * w + x) * 4] = line[x * channels];
      out[(y * w + x) * 4 + 1] = line[x * channels + 1];
      out[(y * w + x) * 4 + 2] = line[x * channels + 2];
      out[(y * w + x) * 4 + 3] = channels === 4 ? line[x * channels + 3] : 255;
    }
    prev.set(line);
  }
  return { width: w, height: h, rgba: out };
}

const CRC = new Int32Array(256).map((_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c;
});
function crc32(buf) {
  let c = -1;
  for (const b of buf) c = CRC[(c ^ b) & 255] ^ (c >>> 8);
  return (c ^ -1) >>> 0;
}
function encodePng({ width: w, height: h, rgba }) {
  const chunk = (type, body) => {
    const head = Buffer.alloc(8);
    head.writeUInt32BE(body.length, 0);
    head.write(type, 4, "ascii");
    const crc = Buffer.alloc(4);
    crc.writeUInt32BE(crc32(Buffer.concat([head.subarray(4), body])), 0);
    return Buffer.concat([head, body, crc]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0);
  ihdr.writeUInt32BE(h, 4);
  ihdr.set([8, 6, 0, 0, 0], 8);
  const raw = Buffer.alloc(h * (w * 4 + 1));
  for (let y = 0; y < h; y++) raw.set(rgba.subarray(y * w * 4, (y + 1) * w * 4), y * (w * 4 + 1) + 1);
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk("IHDR", ihdr), chunk("IDAT", deflateSync(raw)), chunk("IEND", Buffer.alloc(0))]);
}

/** Share of differing pixels and an image that marks them red over a pale copy of the reference. */
function compare(a, b) {
  if (a.width !== b.width || a.height !== b.height) return { share: 1, diff: null };
  const diff = new Uint8Array(a.rgba.length);
  let differing = 0;
  for (let i = 0; i < a.rgba.length; i += 4) {
    const d = Math.max(Math.abs(a.rgba[i] - b.rgba[i]), Math.abs(a.rgba[i + 1] - b.rgba[i + 1]), Math.abs(a.rgba[i + 2] - b.rgba[i + 2]));
    if (d > threshold) {
      differing++;
      diff.set([255, 0, 0, 255], i);
    } else {
      const g = 200 + (a.rgba[i] + a.rgba[i + 1] + a.rgba[i + 2]) / 15;
      diff.set([g, g, g, 255], i);
    }
  }
  return { share: differing / (a.width * a.height), diff: { width: a.width, height: a.height, rgba: diff } };
}

// --- browser over the DevTools protocol (Node's own WebSocket) ----------------------------------------------------

function findBrowser() {
  const given = arg("--browser") ?? process.env.CHROME;
  const candidates = given
    ? [given]
    : [
        "C:/Program Files/Google/Chrome/Application/chrome.exe",
        "C:/Program Files (x86)/Google/Chrome/Application/chrome.exe",
        "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe",
        "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
        "/usr/bin/google-chrome",
        "/usr/bin/chromium",
      ];
  const found = candidates.find((c) => existsSync(c));
  if (!found) throw new Error("No Chrome or Edge found; pass --browser <path>.");
  return found;
}

async function launch() {
  const profile = mkdtempSync(join(tmpdir(), "codecivitas-shots-"));
  const child = spawn(findBrowser(), [`--user-data-dir=${profile}`, "--headless=new", "--remote-debugging-port=0", `--window-size=${width},${height}`, "--hide-scrollbars", "--force-device-scale-factor=1", "--no-first-run", "--no-default-browser-check", "--disable-extensions", "about:blank"], { stdio: "ignore" });
  const portFile = join(profile, "DevToolsActivePort");
  for (let k = 0; k < 200 && !existsSync(portFile); k++) await new Promise((r) => setTimeout(r, 100));
  const [port] = readFileSync(portFile, "utf8").split("\n");
  const targets = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
  const page = targets.find((t) => t.type === "page");
  const socket = new WebSocket(page.webSocketDebuggerUrl);
  await new Promise((ok, fail) => {
    socket.onopen = ok;
    socket.onerror = fail;
  });
  let id = 0;
  const waiting = new Map();
  socket.onmessage = (e) => {
    const m = JSON.parse(e.data);
    if (m.id && waiting.has(m.id)) {
      waiting.get(m.id)(m);
      waiting.delete(m.id);
    }
  };
  // No call may hang the run: a browser that stops answering fails it after a minute.
  const send = (method, params = {}) =>
    new Promise((ok, fail) => {
      const n = ++id;
      const timer = setTimeout(() => {
        waiting.delete(n);
        fail(new Error(`${method}: no answer from the browser within 60 s`));
      }, 60_000);
      waiting.set(n, (m) => {
        clearTimeout(timer);
        if (m.error) fail(new Error(`${method}: ${m.error.message}`));
        else ok(m.result);
      });
      socket.send(JSON.stringify({ id: n, method, params }));
    });
  return {
    send,
    async close() {
      socket.close();
      child.kill();
      await new Promise((r) => setTimeout(r, 300));
      rmSync(profile, { recursive: true, force: true, maxRetries: 5 });
    },
  };
}

// --- the run ---------------------------------------------------------------------------------------------------------

function workspace(kind) {
  const dir = mkdtempSync(join(tmpdir(), `codecivitas-shots-${kind}-`));
  const model = kind === "shop" ? JSON.parse(readFileSync(join(root, "schema/examples/shop.model.json"), "utf8")) : generateModel({ ...PRESETS[kind], members: false });
  model.source.solution = join(dir, kind === "shop" ? "Shop.sln" : "Sample.slnx");
  writeFileSync(model.source.solution, kind === "shop" ? "" : sampleSolution(model));
  // Source text for the code panel, made from the model (the same for every run).
  if (kind === "shop") {
    for (const [path, text] of sampleSources(model)) {
      mkdirSync(dirname(join(dir, path)), { recursive: true });
      writeFileSync(join(dir, path), text);
    }
  }
  const modelPath = join(dir, `${kind}.model.json`);
  writeFileSync(modelPath, JSON.stringify(model));
  return { dir, modelPath };
}

mkdirSync(resolve(baseline), { recursive: true });
const browser = await launch();
await browser.send("Page.enable");
await browser.send("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 1, mobile: false });
const gl = await browser.send("Runtime.evaluate", { expression: "!!document.createElement('canvas').getContext('webgl2')", returnByValue: true });
if (!gl.result.value) {
  console.error("This browser has no WebGL 2 here (no GPU, or Remote Desktop): the window cannot draw. Run on a machine with a GPU.");
  await browser.close();
  process.exit(2);
}

let failed = 0;
for (const kind of [...new Set(SHOTS.map((s) => s.model))]) {
  const ws = workspace(kind);
  const app = new CodeCivitasServer({ home: join(ws.dir, ".home"), openBrowser: false, viewDir, sources: false });
  const { url } = await app.open(ws.modelPath);
  for (const shot of SHOTS.filter((s) => s.model === kind)) {
    await browser.send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-color-scheme", value: shot.dark ? "dark" : "light" }, { name: "prefers-reduced-motion", value: "reduce" }] });
    // What the window keeps per origin (appearance, graphics level, first start) would carry over from the shot before.
    await browser.send("Network.clearBrowserCookies");
    await browser.send("Storage.clearDataForOrigin", { origin: new URL(url).origin, storageTypes: "all" });
    step(`${shot.name}: load the window`);
    await browser.send("Page.navigate", { url });
    if (!(await app.hub.waitForView(30_000))) throw new Error(`${shot.name}: the window did not connect`);
    // The first scene after loading may arrive while the window still builds the city: give it time to confirm.
    let shown = null;
    for (let k = 0; k < 10 && !shown?.confirmed; k++) {
      await new Promise((r) => setTimeout(r, 500));
      shown = await app.show(shot.scene);
    }
    step(`${shot.name}: scene ${shown?.confirmed ? "confirmed" : "not confirmed"}`);
    if (!shown?.confirmed) throw new Error(`${shot.name}: the window did not confirm the scene: ${shown?.text}`);
    // Two shots in a row that agree: the window has settled.
    let image = null;
    for (let k = 0; k < 20; k++) {
      await new Promise((r) => setTimeout(r, 400));
      const next = decodePng(Buffer.from((await browser.send("Page.captureScreenshot", { format: "png" })).data, "base64"));
      if (image && compare(image, next).share === 0) break;
      image = next;
    }
    step(`${shot.name}: settled`);
    const reference = join(resolve(baseline), `${shot.name}.png`);
    if (update || !existsSync(reference)) {
      writeFileSync(reference, encodePng(image));
      console.log(`ref   ${shot.name} written`);
      continue;
    }
    const { share, diff } = compare(decodePng(readFileSync(reference)), image);
    const ok = share <= tolerance;
    if (!ok) {
      failed++;
      writeFileSync(reference.replace(/\.png$/, ".actual.png"), encodePng(image));
      if (diff) writeFileSync(reference.replace(/\.png$/, ".diff.png"), encodePng(diff));
    }
    console.log(`${ok ? "ok  " : "FAIL"}  ${shot.name}: ${(share * 100).toFixed(3)} % of the pixels differ (allowed ${(tolerance * 100).toFixed(3)} %)`);
  }
  await app.close();
  rmSync(ws.dir, { recursive: true, force: true });
}
await browser.close();
process.exit(failed > 0 ? 1 : 0);
