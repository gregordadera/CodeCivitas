// A recording stand-in for what the 2D map draws on, for tests that run the whole `FlatCityRenderer` in Node: canvases
// and their 2D contexts that write down every call and every property set, paths and matrices that say what they
// hold, a page, and a clock of their own. Time only moves when the test says so, and drawing takes time as it would on
// a machine without a graphics card (a fill of many rectangles costs more than one), so the parts of the renderer that
// decide by cost (pictures of ground, buildings and arcs, painting in slices) run as they do in a window.
//
// Everything the renderer does that can be seen from outside ends up in one trace: what it draws, on which canvas,
// with which state, which timers and frames it asks for, which listeners it adds, and what its public members answer.
// Two runs of the same steps give the same trace; a renderer that draws or decides differently gives another.

import { createHash } from "node:crypto";
import { vi } from "vitest";

/** The record of a run: a digest of every line, the number of lines, and the lines themselves when asked to keep them. */
export class Trace {
  private readonly hash = createHash("sha256");
  count = 0;
  readonly lines: string[] | null;
  /** Calls and sets per name, over every context: what a run exercised. */
  readonly ops = new Map<string, number>();

  constructor(keep: boolean) {
    this.lines = keep ? [] : null;
  }

  log(line: string): void {
    this.count++;
    this.hash.update(line);
    this.hash.update("\n");
    this.lines?.push(line);
  }

  op(name: string): void {
    this.ops.set(name, (this.ops.get(name) ?? 0) + 1);
  }

  digest(): string {
    return this.hash.copy().digest("hex");
  }
}

/** Text of a value as the trace writes it: exact numbers, ids for canvases, paths, patterns and matrices. */
export function ser(v: unknown, depth = 0): string {
  if (typeof v === "number") return Object.is(v, -0) ? "-0" : String(v);
  if (typeof v === "string") return JSON.stringify(v);
  if (v === null || v === undefined || typeof v === "boolean") return String(v);
  if (typeof v === "function") return "fn";
  if (typeof v === "object") {
    const id = (v as { traceId?: unknown }).traceId;
    if (typeof id === "string") return id;
    if (depth > 6) return "…";
    if (Array.isArray(v) || ArrayBuffer.isView(v)) return `[${Array.from(v as ArrayLike<unknown>, (x) => ser(x, depth + 1)).join(",")}]`;
    if (v instanceof Map) return `Map{${[...v.entries()].map(([k, x]) => `${ser(k, depth + 1)}:${ser(x, depth + 1)}`).join(",")}}`;
    if (v instanceof Set) return `Set{${[...v].map((x) => ser(x, depth + 1)).join(",")}}`;
    return `{${Object.entries(v as Record<string, unknown>).map(([k, x]) => `${k}:${ser(x, depth + 1)}`).join(",")}}`;
  }
  return String(v);
}

/** Milliseconds a draw call takes on the clock of the kit, by what it draws. */
const COST = {
  fillBase: 0.004,
  perRect: 0.0006,
  strokeBase: 0.003,
  perSegment: 0.0004,
  fillRect: 0.003,
  strokeRect: 0.004,
  clearRect: 0.002,
  drawImage: 0.4,
  text: 0.01,
  readBack: 0.02,
};

export class FakePath2D {
  static trace: Trace | null = null;
  static next = 0;
  readonly id: number;
  readonly cmds: string[] = [];
  private digested = -1;
  private digestText = "";

  constructor(from?: FakePath2D) {
    this.id = ++FakePath2D.next;
    if (from) this.cmds.push(...from.cmds);
  }

  get traceId(): string {
    if (this.digested !== this.cmds.length) {
      this.digestText = createHash("sha1").update(this.cmds.join(";")).digest("hex").slice(0, 16);
      this.digested = this.cmds.length;
    }
    return `path#${this.id}:${this.cmds.length}:${this.digestText}`;
  }

  /** Rectangles and segments: what filling or stroking it costs. */
  get parts(): number {
    return this.cmds.length;
  }

  private add(name: string, args: unknown[]): void {
    this.cmds.push(`${name}(${args.map((a) => ser(a)).join(",")})`);
  }

  addPath(p: FakePath2D): void {
    this.cmds.push(...p.cmds);
  }
  closePath(): void {
    this.add("closePath", []);
  }
  moveTo(...a: number[]): void {
    this.add("moveTo", a);
  }
  lineTo(...a: number[]): void {
    this.add("lineTo", a);
  }
  rect(...a: number[]): void {
    this.add("rect", a);
  }
  roundRect(...a: unknown[]): void {
    this.add("roundRect", a);
  }
  arc(...a: unknown[]): void {
    this.add("arc", a);
  }
  arcTo(...a: number[]): void {
    this.add("arcTo", a);
  }
  ellipse(...a: unknown[]): void {
    this.add("ellipse", a);
  }
  quadraticCurveTo(...a: number[]): void {
    this.add("quadraticCurveTo", a);
  }
  bezierCurveTo(...a: number[]): void {
    this.add("bezierCurveTo", a);
  }
}

export class FakeDOMMatrix {
  readonly m: number[];
  constructor(init?: number[]) {
    this.m = init ? [...init] : [1, 0, 0, 1, 0, 0];
  }
  get traceId(): string {
    return `matrix(${this.m.map((x) => ser(x)).join(",")})`;
  }
}

/** The page, its canvases and the clock of one run. */
export class Kit {
  readonly trace: Trace;
  clock = 1000;
  private canvasNo = 0;
  private timerNo = 0;
  private rafNo = 0;
  private readonly timers: { id: number; at: number; seq: number; fn: () => void }[] = [];
  private timerSeq = 0;
  private readonly rafs = new Map<number, (now: number) => void>();
  readonly observers: { callback: () => void; disconnected: boolean }[] = [];
  readonly doc: FakeDocument;
  /** Canvases made by the page, in order. */
  readonly canvases: FakeCanvas[] = [];

  constructor(keep = false) {
    this.trace = new Trace(keep);
    this.doc = new FakeDocument(this);
  }

  log(line: string): void {
    this.trace.log(line);
  }

  /** Time passes while something is drawn. */
  spend(ms: number): void {
    this.clock += ms;
  }

  newCanvasId(): string {
    return `c${++this.canvasNo}`;
  }

  /** Puts the stand-ins in place of the globals the renderer uses; returns what puts them back. */
  install(): () => void {
    const kit = this;
    FakePath2D.trace = this.trace;
    FakePath2D.next = 0;
    vi.stubGlobal("document", this.doc);
    vi.stubGlobal("Path2D", FakePath2D);
    vi.stubGlobal("DOMMatrix", FakeDOMMatrix);
    vi.stubGlobal(
      "ResizeObserver",
      class {
        private readonly entry: { callback: () => void; disconnected: boolean };
        constructor(callback: () => void) {
          this.entry = { callback, disconnected: false };
          kit.observers.push(this.entry);
          kit.log("new ResizeObserver");
        }
        observe(el: { traceId?: string }): void {
          kit.log(`ResizeObserver.observe(${ser(el)})`);
        }
        disconnect(): void {
          this.entry.disconnected = true;
          kit.log("ResizeObserver.disconnect()");
        }
      },
    );
    vi.stubGlobal("requestAnimationFrame", (fn: (now: number) => void) => {
      const id = ++kit.rafNo;
      kit.rafs.set(id, fn);
      kit.log(`requestAnimationFrame -> ${id}`);
      return id;
    });
    vi.stubGlobal("cancelAnimationFrame", (id: number) => {
      kit.log(`cancelAnimationFrame(${id}) ${kit.rafs.delete(id) ? "pending" : "gone"}`);
    });
    vi.stubGlobal("setTimeout", (fn: () => void, ms?: number) => {
      const id = ++kit.timerNo;
      kit.timers.push({ id, at: kit.clock + Math.max(0, ms ?? 0), seq: ++kit.timerSeq, fn });
      kit.log(`setTimeout(${ser(ms)}) -> ${id}`);
      return id;
    });
    vi.stubGlobal("clearTimeout", (id: number | undefined | null) => {
      const k = kit.timers.findIndex((t) => t.id === id);
      if (k >= 0) kit.timers.splice(k, 1);
      kit.log(`clearTimeout(${ser(id)}) ${k >= 0 ? "pending" : "gone"}`);
    });
    vi.stubGlobal("performance", { now: () => kit.clock });
    const dateNow = vi.spyOn(Date, "now").mockImplementation(() => 1_765_000_000_000 + Math.round(kit.clock));
    return () => {
      dateNow.mockRestore();
      vi.unstubAllGlobals();
      FakePath2D.trace = null;
    };
  }

  /** Lets `ms` pass: timers that come due run in order, then one frame of the page. */
  async step(ms = 16): Promise<void> {
    const target = this.clock + ms;
    for (;;) {
      let next: (typeof this.timers)[number] | undefined;
      for (const t of this.timers) if (t.at <= target && (!next || t.at < next.at || (t.at === next.at && t.seq < next.seq))) next = t;
      if (!next) break;
      this.timers.splice(this.timers.indexOf(next), 1);
      this.clock = Math.max(this.clock, next.at);
      this.log(`timer ${next.id} at ${ser(this.clock)}`);
      next.fn();
      await flush();
    }
    this.clock = Math.max(this.clock, target);
    const due = [...this.rafs.entries()];
    this.rafs.clear();
    for (const [id, fn] of due) {
      this.log(`frame ${id} at ${ser(this.clock)}`);
      fn(this.clock);
    }
    await flush();
  }

  async frames(n: number, ms = 16): Promise<void> {
    for (let k = 0; k < n; k++) await this.step(ms);
  }

  get pendingFrames(): number {
    return this.rafs.size;
  }

  get pendingTimers(): number {
    return this.timers.length;
  }
}

/** Lets promises that are settled run their callbacks. */
export async function flush(): Promise<void> {
  for (let k = 0; k < 6; k++) await Promise.resolve();
}

type Listener = (event: unknown) => void;

class FakeEventTarget {
  readonly listeners = new Map<string, Listener[]>();
  constructor(
    protected readonly kit: Kit,
    readonly traceId: string,
  ) {}

  addEventListener(type: string, fn: Listener, options?: unknown): void {
    this.kit.log(`${this.traceId}.addEventListener(${type}${options === undefined ? "" : `,${ser(options)}`})`);
    const list = this.listeners.get(type) ?? [];
    list.push(fn);
    this.listeners.set(type, list);
  }

  removeEventListener(type: string, fn: Listener): void {
    const list = this.listeners.get(type) ?? [];
    const k = list.indexOf(fn);
    if (k >= 0) list.splice(k, 1);
    this.kit.log(`${this.traceId}.removeEventListener(${type}) ${k >= 0 ? "found" : "missing"}`);
  }

  dispatch(type: string, event: unknown): void {
    for (const fn of [...(this.listeners.get(type) ?? [])]) fn(event);
  }
}

export class FakeDocument extends FakeEventTarget {
  hidden = false;
  /** Canvases of this page give no 2D context. */
  contextless = false;
  readonly defaultView = { devicePixelRatio: 1.25 };

  constructor(kit: Kit) {
    super(kit, "document");
  }

  createElement(tag: string): FakeCanvas {
    if (tag !== "canvas") throw new Error(`the kit makes canvases only, not ${tag}`);
    const canvas = new FakeCanvas(this.kit, this);
    this.kit.log(`document.createElement(canvas) -> ${canvas.traceId}`);
    return canvas;
  }
}

/** A style that writes down what is set on it. */
function recordingStyle(kit: Kit, owner: string): Record<string, string> {
  const kept: Record<string, string> = {};
  return new Proxy(kept, {
    set: (target, prop, value) => {
      kit.log(`${owner}.style.${String(prop)}=${ser(value)}`);
      target[prop as string] = value as string;
      return true;
    },
  });
}

export class FakeCanvas extends FakeEventTarget {
  private w = 300;
  private h = 150;
  private context: CanvasRenderingContext2D | null = null;
  readonly style: Record<string, string>;
  /** The size and place of an element on the page (the canvas the renderer is mounted on). */
  clientWidth = 0;
  clientHeight = 0;
  offsetLeft = 0;
  offsetTop = 0;
  offsetWidth = 0;
  offsetHeight = 0;
  rectLeft = 0;
  rectTop = 0;
  /** What the canvas draws on with each call: the trace of its context. */
  draws = 0;

  constructor(
    kit: Kit,
    readonly ownerDocument: FakeDocument,
  ) {
    super(kit, kit.newCanvasId());
    this.style = recordingStyle(kit, this.traceId);
    kit.canvases.push(this);
  }

  get width(): number {
    return this.w;
  }
  set width(v: number) {
    this.kit.log(`${this.traceId}.width=${ser(v)}`);
    this.w = Math.max(0, Math.floor(v));
  }
  get height(): number {
    return this.h;
  }
  set height(v: number) {
    this.kit.log(`${this.traceId}.height=${ser(v)}`);
    this.h = Math.max(0, Math.floor(v));
  }
  set className(v: string) {
    this.kit.log(`${this.traceId}.className=${ser(v)}`);
  }

  setAttribute(name: string, value: string): void {
    this.kit.log(`${this.traceId}.setAttribute(${ser(name)},${ser(value)})`);
  }

  remove(): void {
    this.kit.log(`${this.traceId}.remove()`);
  }

  insertAdjacentElement(position: string, el: FakeCanvas): FakeCanvas {
    this.kit.log(`${this.traceId}.insertAdjacentElement(${ser(position)},${el.traceId})`);
    return el;
  }

  getBoundingClientRect(): { left: number; top: number; width: number; height: number; right: number; bottom: number } {
    return { left: this.rectLeft, top: this.rectTop, width: this.clientWidth, height: this.clientHeight, right: this.rectLeft + this.clientWidth, bottom: this.rectTop + this.clientHeight };
  }

  getContext(type: string, options?: unknown): CanvasRenderingContext2D | null {
    this.kit.log(`${this.traceId}.getContext(${ser(type)}${options === undefined ? "" : `,${ser(options)}`})`);
    if (type !== "2d" || this.ownerDocument.contextless) return null;
    this.context ??= recordingContext(this.kit, this);
    return this.context;
  }

  /** Sizes and places the element as a page would. */
  layout(width: number, height: number, left = 8, top = 12): void {
    this.clientWidth = this.offsetWidth = width;
    this.clientHeight = this.offsetHeight = height;
    this.offsetLeft = left;
    this.offsetTop = top;
    this.rectLeft = left;
    this.rectTop = top;
  }
}

class FakePattern {
  constructor(
    private readonly kit: Kit,
    readonly traceId: string,
  ) {}
  setTransform(m: FakeDOMMatrix): void {
    this.kit.log(`${this.traceId}.setTransform(${ser(m)})`);
  }
}

class FakeGradient {
  constructor(
    private readonly kit: Kit,
    readonly traceId: string,
  ) {}
  addColorStop(at: number, color: string): void {
    this.kit.log(`${this.traceId}.addColorStop(${ser(at)},${ser(color)})`);
  }
}

/** A 2D context that writes down everything and lets the clock run as drawing would. */
function recordingContext(kit: Kit, canvas: FakeCanvas): CanvasRenderingContext2D {
  const id = canvas.traceId;
  let made = 0;
  let segments = 0;
  const props: Record<string, unknown> = {
    canvas,
    globalAlpha: 1,
    globalCompositeOperation: "source-over",
    fillStyle: "#000000",
    strokeStyle: "#000000",
    lineWidth: 1,
    lineCap: "butt",
    lineJoin: "miter",
    font: "10px sans-serif",
    textAlign: "start",
    textBaseline: "alphabetic",
    letterSpacing: "0px",
    shadowColor: "rgba(0, 0, 0, 0)",
    shadowBlur: 0,
    shadowOffsetX: 0,
    shadowOffsetY: 0,
    imageSmoothingEnabled: true,
  };
  const fontPx = (): number => {
    const m = /(\d+(?:\.\d+)?)px/.exec(String(props.font));
    return m ? Number(m[1]) : 10;
  };
  const cost = (name: string, args: unknown[]): number => {
    switch (name) {
      case "fill": {
        const path = args[0];
        return COST.fillBase + COST.perRect * (path instanceof FakePath2D ? path.parts : segments);
      }
      case "stroke": {
        const path = args[0];
        return COST.strokeBase + COST.perSegment * (path instanceof FakePath2D ? path.parts : segments);
      }
      case "fillRect":
        return COST.fillRect;
      case "strokeRect":
        return COST.strokeRect;
      case "clearRect":
        return COST.clearRect;
      case "drawImage":
        return COST.drawImage;
      case "fillText":
      case "strokeText":
        return COST.text;
      case "getImageData":
        return COST.readBack;
      default:
        return 0;
    }
  };
  const special: Record<string, (...args: unknown[]) => unknown> = {
    measureText: (text) => ({ width: String(text).length * fontPx() * 0.55, actualBoundingBoxAscent: fontPx() * 0.8, actualBoundingBoxDescent: fontPx() * 0.2 }),
    createPattern: () => new FakePattern(kit, `${id}.pattern#${++made}`),
    createLinearGradient: () => new FakeGradient(kit, `${id}.gradient#${++made}`),
    createRadialGradient: () => new FakeGradient(kit, `${id}.gradient#${++made}`),
    getImageData: (_x, _y, w, h) => ({ width: w, height: h, data: new Uint8ClampedArray(Math.max(0, Number(w) * Number(h) * 4)) }),
    getLineDash: () => [],
    isPointInPath: () => false,
  };
  const pathOps = new Set(["moveTo", "lineTo", "rect", "roundRect", "arc", "arcTo", "ellipse", "quadraticCurveTo", "bezierCurveTo", "closePath"]);
  const method = (name: string) =>
    (...args: unknown[]): unknown => {
      kit.log(`${id}.${name}(${args.map((a) => ser(a)).join(",")})`);
      kit.trace.op(name);
      canvas.draws++;
      if (name === "beginPath") segments = 0;
      else if (pathOps.has(name)) segments++;
      kit.spend(cost(name, args));
      const fn = special[name];
      return fn ? fn(...args) : undefined;
    };
  const methods = new Map<string, (...args: unknown[]) => unknown>();
  return new Proxy(props, {
    get: (target, prop) => {
      if (typeof prop !== "string") return undefined;
      if (prop in target) return target[prop];
      let fn = methods.get(prop);
      if (!fn) methods.set(prop, (fn = method(prop)));
      return fn;
    },
    set: (target, prop, value) => {
      kit.log(`${id}.${String(prop)}=${ser(value)}`);
      kit.trace.op(`${String(prop)}=`);
      target[prop as string] = value;
      return true;
    },
    has: (target, prop) => prop in target,
  }) as unknown as CanvasRenderingContext2D;
}
