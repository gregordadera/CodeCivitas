/**
 * What a frame costs, for the automatic of the graphics levels (`render/detail.ts`).
 *
 * The time between two animation frames says nothing: the browser waits for the display, so at 60 Hz it never
 * reads less than 16.7 ms, however cheap the frame was. Two ways to measure the frame itself:
 *
 * - **`gpu`** (Chrome, Edge): the time the graphics card worked on the frame, from a timer query
 *   (`EXT_disjoint_timer_query_webgl2`), plus the time the script spent on it, plus an allowance for what the
 *   timer cannot see: the browser's graphics process passing the draw calls on (`PIPELINE_MS`). The result of a
 *   query arrives a few frames later; nothing waits for it.
 * - **`sync`** (Firefox, and wherever the extension is missing): every `SYNC_EVERY`th frame is measured the way
 *   the benchmark `sync` measures all of them: draw, then read one pixel back, which returns when the graphics
 *   card has finished the frame. The time from the start of the frame to that moment is its cost. Reading a
 *   pixel stalls the script until the card is done, which is the point; for a frame that fits into the display's
 *   interval the card would have been done before the next frame anyway, so the frame rate does not change. Only
 *   every fourth frame pays for it.
 *
 *   Between two frames of the display the way to the graphics card falls asleep, and the first call that waits
 *   for it pays for waking it: measured 3 to 4.5 ms on top of a frame of 3.5 ms. That is delay, not cost. So a
 *   measured frame first reads a pixel before it draws (which wakes the way and is not counted) and then
 *   measures as above.
 *
 * Both give the cost of one frame independent of the refresh rate, in the unit of the benchmark `sync`
 * (measured against it with separate tools: within a few tenths of a millisecond on the reference machine).
 */

/** Of the frames offered, every this many is measured in `sync` mode. */
const SYNC_EVERY = 4;
/** Timer queries that may wait for their result at once. */
const MAX_PENDING = 4;

/**
 * What the timer of the graphics card does not see of a frame, in milliseconds: fixed, and per draw call. The
 * benchmark `sync` minus (script + timer) on the reference machine: 1.0 to 1.2 ms at 33 to 66 draw calls, 1.5 to
 * 1.7 ms at 234.
 */
const PIPELINE_MS = 0.95;
const PIPELINE_CALL_MS = 0.0025;

const TIME_ELAPSED_EXT = 0x88bf;
const GPU_DISJOINT_EXT = 0x8fbb;

export type MeterMode = "gpu" | "sync";

interface Pending {
  query: WebGLQuery;
  /** Milliseconds the script spent on the frame, plus the allowance for the pipeline; set when the frame is over. */
  script: number;
  moving: boolean;
}

export class FrameMeter {
  readonly mode: MeterMode;
  private readonly pending: Pending[] = [];
  private open: Pending | null = null;
  private offered = 0;
  private syncing = false;
  /** `sync`: milliseconds the waking read took in this frame; not part of its cost. */
  private woke = 0;
  private readonly pixel = new Uint8Array(4);

  /** `force: "sync"` measures by reading back even where timer queries exist (to compare the two). */
  constructor(
    private readonly gl: WebGL2RenderingContext,
    force?: MeterMode,
  ) {
    let timer: unknown = null;
    try {
      timer = force === "sync" ? null : gl.getExtension("EXT_disjoint_timer_query_webgl2");
    } catch {
      timer = null;
    }
    this.mode = timer ? "gpu" : "sync";
  }

  /** Before the frame is drawn. */
  begin(): void {
    const { gl } = this;
    this.syncing = false;
    this.open = null;
    if (this.mode === "sync") {
      this.syncing = this.offered++ % SYNC_EVERY === 0;
      if (this.syncing) {
        const before = performance.now();
        gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, this.pixel); // wakes the way to the graphics card
        this.woke = performance.now() - before;
      }
      return;
    }
    if (this.pending.length >= MAX_PENDING) return;
    const query = gl.createQuery();
    if (!query) return;
    gl.beginQuery(TIME_ELAPSED_EXT, query);
    this.open = { query, script: 0, moving: false };
  }

  /** Right after the frame is drawn, before anything else is done with it. */
  drawn(): void {
    const { gl } = this;
    if (this.open) gl.endQuery(TIME_ELAPSED_EXT);
    else if (this.syncing) gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, this.pixel); // returns when the frame is finished
  }

  /**
   * The frame is over: `scriptMs` is the time since its start, `moving` whether the camera moved in it,
   * `drawCalls` how many draw calls it had. Returns the cost of this frame if it is known already (`sync`), else
   * null (`gpu`: see `collect`).
   */
  end(scriptMs: number, moving: boolean, drawCalls = 0): number | null {
    if (this.open) {
      this.open.script = scriptMs + PIPELINE_MS + drawCalls * PIPELINE_CALL_MS;
      this.open.moving = moving;
      this.pending.push(this.open);
      this.open = null;
      return null;
    }
    const cost = this.syncing && moving ? scriptMs - this.woke : null;
    this.syncing = false;
    return cost;
  }

  /** Costs of earlier frames whose queries have their result now, oldest first. Frames at rest are left out. */
  collect(out: number[] = []): number[] {
    const { gl, pending } = this;
    if (pending.length === 0) return out;
    // The clock of the card jumped (the tab was in the background, the card was reset): what is waiting is void.
    const disjoint = gl.getParameter(GPU_DISJOINT_EXT) as boolean;
    while (pending.length > 0) {
      const first = pending[0]!;
      if (!disjoint && !(gl.getQueryParameter(first.query, gl.QUERY_RESULT_AVAILABLE) as boolean)) break;
      pending.shift();
      if (!disjoint && first.moving) out.push(first.script + (gl.getQueryParameter(first.query, gl.QUERY_RESULT) as number) / 1e6);
      gl.deleteQuery(first.query);
    }
    return out;
  }

  /** Forgets what is waiting (the context is gone, or the measurements are no longer wanted). */
  clear(): void {
    for (const p of this.pending) this.gl.deleteQuery(p.query);
    this.pending.length = 0;
    this.open = null;
    this.syncing = false;
  }
}
