/**
 * One whole way of a user through the sample city, in the browser installed on this computer (skipped without
 * `pnpm build` or without Chrome, Edge or Chromium; `CODECIVITAS_TEST_BROWSER=0` leaves it out): open the sample city
 * from the bundle, search a class by keyboard, take the hit, switch to the lens Impact, select a dependent from its
 * list, open its source. The class and its dependent come from the sample model (fixed seed), the expected file and line
 * from that model and the source file on disk, so the test fails when the window opens a plausible but wrong file or
 * line. It waits on what the user sees (the card, the list, the code panel), not on timers.
 */
import { spawn, spawnSync, type ChildProcess } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import type { Model, TypeNode } from "@codecivitas/core";
import { findExecutable } from "@codecivitas/provider-aicb";
import { findBrowser, isFile, launchBrowser, type BrowserPage } from "../src/browser.js";

const pkgDir = fileURLToPath(new URL("..", import.meta.url));
const built = existsSync(join(pkgDir, "dist", "cli.js")) && existsSync(join(pkgDir, "dist", "window", "index.html"));
const browserPath = process.env.CODECIVITAS_TEST_BROWSER === "0" ? null : findBrowser(undefined, { platform: process.platform, env: process.env, isFile, onPath: (c) => findExecutable(c) }).path;

const sleep = (ms: number) => new Promise((done) => setTimeout(done, ms));

/** Ends the CLI and what it started (on Windows the whole tree). */
function stop(child: ChildProcess): void {
  if (child.pid === undefined || child.exitCode !== null) return;
  if (process.platform === "win32") spawnSync("taskkill", ["/pid", String(child.pid), "/T", "/F"], { stdio: "ignore", windowsHide: true });
  else child.kill("SIGKILL");
}

/** Starts `codecivitas --sample` from the bundle in its own home and returns the address of the window. */
async function startSample(home: string): Promise<{ child: ChildProcess; url: string }> {
  const child = spawn(process.execPath, [join(pkgDir, "bin", "codecivitas.mjs"), "--sample", "--no-browser"], {
    env: { ...process.env, CODECIVITAS_HOME: home, NO_COLOR: "1", FORCE_COLOR: "0" },
    stdio: ["ignore", "pipe", "pipe"],
    windowsHide: true,
  });
  let out = "";
  child.stdout!.on("data", (d: Buffer) => (out += d.toString("utf8")));
  child.stderr!.on("data", (d: Buffer) => (out += d.toString("utf8")));
  const end = Date.now() + 120_000;
  for (;;) {
    const url = /Window: (http:\/\/\S+)/.exec(out)?.[1];
    if (url) return { child, url };
    if (child.exitCode !== null || Date.now() > end) {
      stop(child);
      throw new Error(`codecivitas --sample gave no window:\n${out}`);
    }
    await sleep(100);
  }
}

interface Pick {
  /** The class searched for. */
  type: TypeNode;
  /** A type that uses it by a certain relation: the dependent selected in the lens Impact. */
  dependent: TypeNode;
}

/**
 * A class of the sample with a name of its own and few direct dependents (all outside test projects, in one file each),
 * and its first dependent by name: a relation and a source position the model states.
 */
function pickFrom(model: Model): Pick {
  const projects = new Map(model.projects.map((p) => [p.id, p]));
  const byName = new Map<string, number>();
  for (const t of model.types) byName.set(t.name, (byName.get(t.name) ?? 0) + 1);
  const plain = (t: TypeNode | undefined): t is TypeNode =>
    !!t && t.kind === "class" && !t.generated && t.outer === null && t.files.length === 1 && byName.get(t.name) === 1 && !projects.get(t.project)?.isTest && /^[A-Za-z]{6,}$/.test(t.name);
  const types = new Map(model.types.map((t) => [t.id, t]));
  const users = new Map<string, Set<string>>();
  const doubtful = new Set<string>();
  for (const e of model.edges) {
    if (e.from === e.to) continue;
    if (e.uncertain) doubtful.add(`${e.from}>${e.to}`);
    let s = users.get(e.to);
    if (!s) users.set(e.to, (s = new Set()));
    s.add(e.from);
  }
  const candidates = model.types
    .filter(plain)
    .map((t) => ({ t, users: [...(users.get(t.id) ?? [])].map((id) => types.get(id)) }))
    .filter((c) => c.users.length >= 1 && c.users.length <= 3 && c.users.every(plain) && c.users.every((u) => !doubtful.has(`${u.id}>${c.t.id}`)))
    // No other type's name starts with it, so the search has one best hit.
    .filter((c) => !model.types.some((o) => o.id !== c.t.id && o.name.toLowerCase().startsWith(c.t.name.toLowerCase())))
    .sort((a, b) => (a.t.name < b.t.name ? -1 : a.t.name > b.t.name ? 1 : 0));
  const c = candidates[0];
  if (!c) throw new Error("the sample has no class with few dependents");
  const dependent = c.users.sort((a, b) => (a.name < b.name ? -1 : 1))[0]!;
  return { type: c.t, dependent };
}

/** Polls `expression` in the page until it is truthy; fails with what it was last and the page's errors. */
async function until<T>(page: BrowserPage, expression: string, what: string, ms = 60_000): Promise<T> {
  const end = Date.now() + ms;
  let last: unknown;
  for (;;) {
    last = await page.evaluate<T>(expression);
    if (last) return last as T;
    if (Date.now() > end) throw new Error(`waited for ${what}; last: ${JSON.stringify(last)}; page errors: ${page.errors.join(" | ")}`);
    await sleep(100);
  }
}

const KEYS: Record<string, { code: string; vk: number; text?: string }> = {
  "/": { code: "Slash", vk: 191, text: "/" },
  "6": { code: "Digit6", vk: 54, text: "6" },
  l: { code: "KeyL", vk: 76, text: "l" },
  Enter: { code: "Enter", vk: 13, text: "\r" },
};

async function press(page: BrowserPage, key: string): Promise<void> {
  const k = KEYS[key]!;
  await page.send("Input.dispatchKeyEvent", { type: "keyDown", key, code: k.code, windowsVirtualKeyCode: k.vk, ...(k.text ? { text: k.text } : {}) });
  await page.send("Input.dispatchKeyEvent", { type: "keyUp", key, code: k.code, windowsVirtualKeyCode: k.vk });
}

/** A click of the mouse in the middle of the element `selector` finds (an expression that returns the element). */
async function click(page: BrowserPage, element: string, what: string): Promise<void> {
  const box = await until<{ x: number; y: number }>(
    page,
    `(() => { const e = ${element}; if (!e) return null; e.scrollIntoView({ block: "center" }); const r = e.getBoundingClientRect(); return r.width > 0 && r.height > 0 ? { x: r.left + r.width / 2, y: r.top + r.height / 2 } : null; })()`,
    what,
  );
  for (const type of ["mouseMoved", "mousePressed", "mouseReleased"]) await page.send("Input.dispatchMouseEvent", { type, x: box.x, y: box.y, button: "left", clickCount: 1 });
}

/** The title of the card: the qualified name of the selected type, as the user reads it. */
const CARD_TITLE = `(() => { const c = document.querySelector("#card"); return c && !c.hidden ? (c.querySelector("h2, .card-title")?.textContent ?? c.firstElementChild?.textContent ?? "").replace(/\\u200b/g, "") : null; })()`;

describe.skipIf(!built || browserPath === null)("the sample city in a real browser: search, Impact, source", () => {
  it("finds a class by keyboard, shows a dependent in the lens Impact and opens its file at its line", async () => {
    const home = mkdtempSync(join(tmpdir(), "codecivitas-impact-browser-"));
    const { child, url } = await startSample(home);
    const browser = await launchBrowser(browserPath!, { timeoutMs: 60_000 });
    try {
      const model = JSON.parse(readFileSync(join(home, "sample", "Sample.model.json"), "utf8")) as Model;
      const { type, dependent } = pickFrom(model);
      const file = dependent.files[0]!;
      const sourceLine = readFileSync(join(home, "sample", file.path), "utf8").split(/\r?\n/)[file.start - 1]!;
      // The model's position is the declaration of the dependent: the line the window must show.
      expect(sourceLine).toContain(`class ${dependent.name}`);

      const page = await browser.newPage();
      await page.send("Page.enable");
      await page.send("Emulation.setDeviceMetricsOverride", { width: 1600, height: 900, deviceScaleFactor: 1, mobile: false });
      await page.send("Emulation.setFocusEmulationEnabled", { enabled: true });
      // The 2D view: the same window, without asking the software renderer for the 3D city.
      await page.send("Page.navigate", { url: `${url}${url.includes("?") ? "&" : "?"}lang=en&view=2d` });
      await until(page, `globalThis.__codecivitas?.app?.cityPackage?.stage === "full"`, "the full city");
      // Setup, not the way under test: the welcome of a first start is put aside.
      await until(page, `["standing", "idle", "done"].includes(globalThis.__codecivitas.app.firstStart.phase)`, "the end of the first flight");
      await page.evaluate(`globalThis.__codecivitas.app.firstStart.dismissWelcome()`);

      // 1. Search by keyboard and take the hit.
      await press(page, "/");
      await until(page, `!document.querySelector("#palette").hidden && document.activeElement?.id === "palette-input"`, "the search field");
      await page.send("Input.insertText", { text: type.name });
      const hit = await until<string>(page, `document.querySelector("#palette-list li[aria-selected='true']")?.textContent ?? ""`, "an active hit");
      expect(hit).toContain(type.name);
      await press(page, "Enter");
      expect(await until<string>(page, `(${CARD_TITLE}) === ${JSON.stringify(type.qualifiedName)} && document.querySelector("#palette").hidden ? ${CARD_TITLE} : null`, `the card of ${type.qualifiedName}`)).toBe(type.qualifiedName);

      // 2. The lens Impact: the filter bar names the selection, the list its dependent as direct.
      await press(page, "6");
      await until(page, `/impact/i.test(document.querySelector("#lens-chip .name")?.textContent ?? "") && globalThis.__codecivitas.app.scene.lens === "impact"`, "the lens Impact");
      await press(page, "l");
      const row = `[...document.querySelectorAll(".list-table tr")].find((tr) => tr.querySelector("td")?.textContent === ${JSON.stringify(dependent.name)})`;
      const cells = await until<string[]>(page, `(() => { const r = ${row}; return r ? [...r.querySelectorAll("td")].map((td) => td.textContent) : null; })()`, `the row of ${dependent.name}`);
      expect(cells[1]).toBe("1 · direct");
      expect(cells).not.toContain("uncertain");

      // 3. Select the dependent from the list: the card is its card.
      await click(page, row, `the row of ${dependent.name}`);
      expect(await until<string>(page, `(${CARD_TITLE}) === ${JSON.stringify(dependent.qualifiedName)} ? ${CARD_TITLE} : null`, `the card of ${dependent.qualifiedName}`)).toBe(dependent.qualifiedName);

      // 4. Open its source: the right file at the right line, and that line is its declaration.
      await click(page, `[...document.querySelectorAll("#card button")].find((b) => b.textContent === "Code")`, "the button Code");
      const location = await until<string>(page, `(() => { const c = document.querySelector("#code"); const t = c && !c.hidden ? c.querySelector(".path")?.textContent : ""; return t ? t : null; })()`, "the code panel");
      expect(location).toBe(`${file.path}:${file.start}`);
      const shown = await until<string>(
        page,
        `(() => { const ln = [...document.querySelectorAll("#code .ln")].find((e) => e.querySelector(".no")?.textContent === ${JSON.stringify(String(file.start))}); return ln ? ln.querySelector(".tx").textContent : null; })()`,
        `line ${file.start} in the code panel`,
      );
      expect(shown.trimEnd()).toBe(sourceLine.trimEnd());
      expect(page.errors).toEqual([]);
    } finally {
      await browser.close();
      stop(child);
      rmSync(home, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
    }
  }, 300_000);
});
