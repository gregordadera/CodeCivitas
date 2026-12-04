import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FrameMeter } from "../src/render/three/frame-meter.js";

const QUERY_RESULT = 0x8866;
const QUERY_RESULT_AVAILABLE = 0x8867;
const GPU_DISJOINT_EXT = 0x8fbb;

/** A WebGL2 context as far as the meter uses it, on a clock the test moves. */
class FakeGl {
  readonly QUERY_RESULT = QUERY_RESULT;
  readonly QUERY_RESULT_AVAILABLE = QUERY_RESULT_AVAILABLE;
  readonly RGBA = 0x1908;
  readonly UNSIGNED_BYTE = 0x1401;
  now = 0;
  /** Milliseconds each read of a pixel takes, in the order they happen. */
  reads: number[] = [];
  readCount = 0;
  /** Nanoseconds the timer reports for the queries, in the order they were made. */
  gpuNs: number[] = [];
  available = true;
  disjoint = false;
  deleted = 0;
  private made = 0;

  constructor(private readonly timer: boolean) {}

  getExtension(name: string): unknown {
    return this.timer && name === "EXT_disjoint_timer_query_webgl2" ? {} : null;
  }
  createQuery(): { ns: number } {
    return { ns: this.gpuNs[this.made++] ?? 0 };
  }
  beginQuery(): void {}
  endQuery(): void {}
  deleteQuery(): void {
    this.deleted++;
  }
  getParameter(name: number): unknown {
    return name === GPU_DISJOINT_EXT ? this.disjoint : null;
  }
  getQueryParameter(query: { ns: number }, name: number): unknown {
    return name === QUERY_RESULT_AVAILABLE ? this.available : query.ns;
  }
  readPixels(): void {
    this.now += this.reads[this.readCount++] ?? 0;
  }
}

const meterOn = (gl: FakeGl, force?: "gpu" | "sync") => new FrameMeter(gl as unknown as WebGL2RenderingContext, force);

describe("frame meter", () => {
  let gl: FakeGl;
  beforeEach(() => {
    vi.spyOn(performance, "now").mockImplementation(() => gl.now);
  });
  afterEach(() => {
    vi.restoreAllMocks();
  });

  /** One frame: `script` ms before drawing; returns what `end` gives. */
  const frame = (meter: FrameMeter, script: number, moving = true, calls = 0): number | null => {
    const started = gl.now;
    gl.now += script;
    meter.begin();
    meter.drawn();
    return meter.end(gl.now - started, moving, calls);
  };

  it("uses the timer of the graphics card where there is one, else it waits for the card", () => {
    gl = new FakeGl(true);
    expect(meterOn(gl).mode).toBe("gpu");
    expect(meterOn(gl, "sync").mode).toBe("sync");
    gl = new FakeGl(false);
    expect(meterOn(gl).mode).toBe("sync");
  });

  it("gpu: the cost is script plus timer plus what the timer cannot see, and it arrives later", () => {
    gl = new FakeGl(true);
    gl.gpuNs = [3_000_000, 5_000_000];
    const meter = meterOn(gl);
    gl.available = false;
    expect(frame(meter, 0.5, true, 40)).toBeNull();
    expect(meter.collect()).toEqual([]);
    expect(frame(meter, 0.7, true, 200)).toBeNull();
    gl.available = true;
    const costs = meter.collect();
    expect(costs).toHaveLength(2);
    // 0.95 ms fixed and 0.0025 ms per draw call for the browser's graphics process.
    expect(costs[0]).toBeCloseTo(0.5 + 3 + 0.95 + 40 * 0.0025, 9);
    expect(costs[1]).toBeCloseTo(0.7 + 5 + 0.95 + 200 * 0.0025, 9);
    expect(gl.readCount).toBe(0);
    expect(gl.deleted).toBe(2);
  });

  it("gpu: frames at rest are left out, and a jump of the card's clock voids what is waiting", () => {
    gl = new FakeGl(true);
    gl.gpuNs = [3_000_000, 4_000_000, 5_000_000];
    const meter = meterOn(gl);
    frame(meter, 0.5, false);
    frame(meter, 0.5, true);
    expect(meter.collect()).toHaveLength(1);
    frame(meter, 0.5, true);
    gl.disjoint = true;
    expect(meter.collect()).toEqual([]);
    expect(gl.deleted).toBe(3);
  });

  it("gpu: never lets more than a few queries wait", () => {
    gl = new FakeGl(true);
    gl.available = false;
    const meter = meterOn(gl);
    for (let i = 0; i < 10; i++) frame(meter, 0.5);
    gl.available = true;
    expect(meter.collect()).toHaveLength(4);
  });

  it("sync: measures every fourth frame, and the read that wakes the way to the card is not part of the cost", () => {
    gl = new FakeGl(false);
    // Measured frames read twice: 4 ms to wake, then 3 ms until the card has finished the frame.
    gl.reads = [4, 3, 4.5, 3.2];
    const meter = meterOn(gl);
    const costs: (number | null)[] = [];
    for (let i = 0; i < 8; i++) costs.push(frame(meter, 0.6));
    expect(costs.map((c) => c !== null)).toEqual([true, false, false, false, true, false, false, false]);
    expect(costs[0]).toBeCloseTo(0.6 + 3, 9);
    expect(costs[4]).toBeCloseTo(0.6 + 3.2, 9);
    expect(gl.readCount).toBe(4);
    expect(meter.collect()).toEqual([]);
  });

  it("sync: a frame at rest gives no cost", () => {
    gl = new FakeGl(false);
    gl.reads = [1, 3];
    const meter = meterOn(gl);
    expect(frame(meter, 0.6, false)).toBeNull();
  });
});
