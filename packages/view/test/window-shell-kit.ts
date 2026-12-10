// What the tests of the window shell share: a bridge to the hub of a server in this process, stand-ins for the
// canvas the 2D map draws on, the page, and small helpers that press keys and find what the window shows. The tests
// run in happy-dom (`@vitest-environment happy-dom` in each file): a DOM without layout and without a graphics card.

import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { NodeKind, type ServerMessage, type ViewCapabilities, type ViewMessage, type ViewPanelId } from "@codecivitas/core";
import { ensureSample } from "../../cli/src/sample.js";
import { CodeCivitasServer } from "../../server/src/app.js";
import type { ServerOptions } from "../../server/src/app/options.js";
import type { Bridge, HostLimits, Unsubscribe } from "../src/bridge/types.js";
import type { ViewApp } from "../src/app/view-app.js";
import { startWindow } from "../src/app/window.js";

/** A bridge to the hub of a server in the same process, with the delay of a socket: everything arrives a turn later. */
export class HubBridge implements Bridge {
  private readonly messageHandlers = new Set<(message: ServerMessage) => void>();
  private readonly connectionHandlers = new Set<(connected: boolean) => void>();
  private viewId: string | null = null;
  readonly sent: ViewMessage[] = [];

  constructor(
    private readonly server: CodeCivitasServer,
    readonly capabilities: ViewCapabilities,
    readonly limits?: HostLimits,
  ) {}

  async connect(): Promise<void> {
    setTimeout(() => {
      this.connectionHandlers.forEach((h) => h(true));
      const view = this.server.hub.attach((m) => setTimeout(() => this.messageHandlers.forEach((h) => h(m)), 0), this.capabilities);
      this.viewId = view.id;
    }, 0);
  }

  send(message: ViewMessage): void {
    this.sent.push(message);
    if (message.type === "hello") return;
    setTimeout(() => {
      if (this.viewId) this.server.hub.handle(this.viewId, message);
    }, 0);
  }

  onMessage(handler: (message: ServerMessage) => void): Unsubscribe {
    this.messageHandlers.add(handler);
    return () => this.messageHandlers.delete(handler);
  }

  onConnectionChange(handler: (connected: boolean) => void): Unsubscribe {
    this.connectionHandlers.add(handler);
    return () => this.connectionHandlers.delete(handler);
  }

  /** A message as if the server sent it, at once (a city the server never had, say). */
  receive(message: ServerMessage): void {
    this.messageHandlers.forEach((h) => h(message));
  }

  close(): void {
    if (this.viewId) this.server.hub.detach(this.viewId);
    this.viewId = null;
  }
}

/**
 * A 2D context that draws nothing: every method does nothing, measures are plausible, what is set is kept. The
 * renderers need no pixels for anything the window does here.
 */
export function nullContext(canvas: HTMLCanvasElement): CanvasRenderingContext2D {
  const kept: Record<string | symbol, unknown> = { canvas, lineWidth: 1, globalAlpha: 1, font: "10px sans-serif" };
  const noop = () => undefined;
  const special: Record<string, unknown> = {
    measureText: (text: string) => ({ width: String(text).length * 6, actualBoundingBoxAscent: 8, actualBoundingBoxDescent: 2, fontBoundingBoxAscent: 8, fontBoundingBoxDescent: 2 }),
    createLinearGradient: () => ({ addColorStop: noop }),
    createRadialGradient: () => ({ addColorStop: noop }),
    createConicGradient: () => ({ addColorStop: noop }),
    createPattern: () => ({ setTransform: noop }),
    getImageData: (_x: number, _y: number, w: number, h: number) => ({ width: w, height: h, data: new Uint8ClampedArray(Math.max(0, w * h * 4)) }),
    createImageData: (w: number, h: number) => ({ width: w, height: h, data: new Uint8ClampedArray(Math.max(0, w * h * 4)) }),
    getTransform: () => ({ a: 1, b: 0, c: 0, d: 1, e: 0, f: 0 }),
    isPointInPath: () => false,
    isPointInStroke: () => false,
    getLineDash: () => [],
  };
  return new Proxy(kept, {
    get: (target, prop) => (prop in target ? target[prop] : typeof prop === "string" && prop in special ? special[prop] : noop),
    set: (target, prop, value) => {
      target[prop] = value;
      return true;
    },
  }) as unknown as CanvasRenderingContext2D;
}

/** A path that holds nothing: the 2D map builds its shapes as paths before it draws them. */
export class NullPath2D {
  addPath(): void {}
  closePath(): void {}
  moveTo(): void {}
  lineTo(): void {}
  rect(): void {}
  roundRect(): void {}
  arc(): void {}
  arcTo(): void {}
  ellipse(): void {}
  quadraticCurveTo(): void {}
  bezierCurveTo(): void {}
}


export const $ = (id: string) => {
  const el = document.getElementById(id);
  if (!el) throw new Error(`#${id} is missing`);
  return el;
};

export async function until<T>(find: () => T | undefined | null | false, what: string, ms = 20_000): Promise<T> {
  const end = Date.now() + ms;
  for (;;) {
    const found = find();
    if (found !== undefined && found !== null && found !== false) return found;
    if (Date.now() > end) throw new Error(`${what} did not come`);
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
}

/** Lets the messages of a few turns arrive (both ways) and the window draw them. */
export const settle = async (turns = 10) => {
  for (let i = 0; i < turns; i++) await new Promise((resolve) => setTimeout(resolve, 0));
};

/** A key pressed and released on `target` (the page by default), as the browser sends it. */
export const press = (key: string, options: KeyboardEventInit = {}, target: EventTarget = document.body) => {
  const code = /^[a-z]$/i.test(key) ? `Key${key.toUpperCase()}` : /^\d$/.test(key) ? `Digit${key}` : key;
  target.dispatchEvent(new KeyboardEvent("keydown", { key, code, bubbles: true, cancelable: true, ...options }));
  target.dispatchEvent(new KeyboardEvent("keyup", { key, code, bubbles: true, cancelable: true, ...options }));
};

/** The buttons of the bar of areas, by the panel they open. */
export const AREA_NAMES: Record<string, RegExp> = {
  lenses: /^Lenses|^Linsen/,
  places: /^Places|^Orte/,
  structure: /^Structure|^Struktur/,
  list: /^List|^Liste/,
  tours: /^Tours|^Touren/,
  agent: /questions, marks and suggestions|Fragen, Markierungen/,
  settings: /^Settings|^Einstellungen/,
};
export const railButton = (id: ViewPanelId) => {
  const b = [...$("rail").querySelectorAll<HTMLButtonElement>("button")].find((x) => AREA_NAMES[id]!.test(x.getAttribute("aria-label") ?? ""));
  if (!b) throw new Error(`no button for ${id} in the bar`);
  return b;
};

export const panelOpen = () => document.body.classList.contains("panel-open");
export const panelTitle = () => $("panel-title").textContent ?? "";
/** The body of the open panel: the one child of the panel body that is not hidden. */
export const shownBody = () => [...$("panel-body").children].find((c) => !(c as HTMLElement).hidden) as HTMLElement | undefined;
export const cardText = () => $("card").textContent ?? "";
export const buttonIn = (root: ParentNode, text: string | RegExp) => {
  const b = [...root.querySelectorAll<HTMLButtonElement>("button")].find((x) => (typeof text === "string" ? x.textContent === text : text.test(x.textContent ?? "")));
  if (!b) throw new Error(`no button ${String(text)}`);
  return b;
};
export const toast = () => ($("toast").hidden ? "" : ($("toast").textContent ?? ""));

/** The buildings of the sample city, by index. */
export const buildings = () => {
  const c = shell.app.cityPackage!;
  const out: number[] = [];
  for (let i = 0; i < c.nodeCount; i++) if (c.kind[i] === NodeKind.Building) out.push(i);
  return out;
};
/** Selects a building as a click does, and waits until its card has its details. */
export const selectBuilding = async (i: number) => {
  shell.app.select(i);
  await until(() => !$("card").hidden && cardText().includes(shell.app.labelOf(i)), `the card of ${shell.app.labelOf(i)}`);
  await until(() => shell.app.scene.select.length === 1, "the selection");
  await settle();
};


/** The window of a test file: one per file, since the window registers itself on the page and its globals. */
export interface Shell {
  app: ViewApp;
  server: CodeCivitasServer;
  bridge: HubBridge;
  /** The handles the window leaves for browser tests (`__codecivitas`). */
  handles: { setLanguage(setting: "auto" | "en" | "de"): void };
  /** What the window warned of on the console. */
  warnings: string[];
  home: string;
}
export const shell = {} as Shell;

/**
 * Starts a server on the sample city and the window on the page, and waits until the window shows the city. `limits`:
 * what the bridge says its host cannot do, as the static demo does. `start`: a home and what to open instead of the
 * sample city. `server`: options of the server other than those of every shell (the city chronicle on, say).
 */
export async function startShell(limits?: HostLimits, start?: { home: string; open(server: CodeCivitasServer): Promise<unknown> }, server: Partial<ServerOptions> = {}): Promise<Shell> {
  shell.home = start?.home ?? mkdtempSync(join(tmpdir(), "window-shell-"));
  shell.server = new CodeCivitasServer({ home: shell.home, port: 0, openBrowser: false, sources: false, trail: false, chronicle: false, buildWorker: false, compareWorker: false, lotWorker: false, ...server });
  // The sample city, or what the test opens (a solution of its own).
  if (start) await start.open(shell.server);
  else await shell.server.open(ensureSample(shell.home, "window-test").model);
  await until(() => shell.server.hub.status.state === "ready", "the sample city", 120_000);

  // The page as the server serves it, without its scripts (its module would start a second window).
  const html = readFileSync(join(fileURLToPath(import.meta.url), "../../window/index.html"), "utf8").replace(/<script\b[\s\S]*?<\/script>/gi, "");
  document.open();
  document.write(html);
  document.close();
  HTMLCanvasElement.prototype.getContext = function (this: HTMLCanvasElement, type: string) {
    return type === "2d" ? nullContext(this) : null;
  } as typeof HTMLCanvasElement.prototype.getContext;
  Object.assign(globalThis, { Path2D: NullPath2D });
  shell.warnings = [];
  const warn = console.warn;
  console.warn = (...args: unknown[]) => {
    shell.warnings.push(args.map(String).join(" "));
    warn(...args);
  };

  const started = startWindow(document, {
    bridge: (capabilities) => {
      shell.bridge = new HubBridge(shell.server, capabilities, limits);
      return shell.bridge;
    },
  });
  if (!started) throw new Error("the window did not start");
  shell.app = started;
  shell.handles = (globalThis as unknown as { __codecivitas: Shell["handles"] }).__codecivitas;
  await until(() => shell.app.cityPackage?.stage === "full", "the city in the window");
  // The first flight of a first start: any key ends it, as a user's would.
  press("Shift");
  await settle();
  return shell;
}

export async function stopShell(): Promise<void> {
  shell.bridge?.close();
  await shell.server?.close();
  if (shell.home) rmSync(shell.home, { recursive: true, force: true });
}
