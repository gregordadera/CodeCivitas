/**
 * The chain of a removal in a preview: which further types a removal leaves unused, by the provider's analysis of use
 * (`AnalysisChain`) or by the approximation of the lens Unused (`ApproximationChain`).
 * The rules are in the module comment of `proposal-preview.ts`. It works on type rows and adjacency lists alone, apart
 * from the working copy that calls it.
 */

import { neighboursOf, type Csr } from "./proposal-preview-graph.js";
import type { UsageReading } from "./usage.js";

/** The chain of a removal: which further types it leaves unused. */
export interface ChainRule {
  readonly basis: "analysis" | "approximation";
  /** Marks `group` as removed and returns what is unused only because of it. */
  remove(group: number[]): { index: number; depth: number; testsOnly: boolean }[];
  /** A chain in the state this one has, for one preview; removals there leave this one as it is. */
  fork(): ChainRule;
}

/** Basis `analysis`: reachability from the roots of the provider's analysis, kept up to date on removal. */
export class AnalysisChain implements ChainRule {
  readonly basis = "analysis" as const;
  private alive: Uint8Array;
  /** Alive and may die: used, reached through the type relations, not a root of any kind. */
  private mortal: Uint8Array;
  private gone: Uint8Array;
  /** Reached only by tests (the provider said so, or an earlier step left it so). */
  private testReached: Uint8Array;

  constructor(
    private n: number,
    private liveOut: Csr,
    private liveIn: Csr,
    private refOut: Csr,
    private refIn: Csr,
    private inTest: Uint8Array,
    reading: UsageReading,
    ids: string[],
    kept: Uint8Array,
  ) {
    this.alive = new Uint8Array(n);
    this.mortal = new Uint8Array(n);
    this.gone = new Uint8Array(n);
    this.testReached = new Uint8Array(n);
    const state = (i: number) => reading.types.get(ids[i]!)?.verdict.state ?? "notJudged";
    const enter = new Uint8Array(n);
    const queue: number[] = [];
    for (let i = 0; i < n; i++) {
      if (inTest[i]) continue;
      const s = state(i);
      if (s === "testsOnly") this.testReached[i] = 1;
      if (s !== "used" && s !== "root" && s !== "notJudged") continue;
      enter[i] = 1;
      if (s === "root" || s === "notJudged" || kept[i]) {
        this.alive[i] = 1;
        queue.push(i);
      }
    }
    const spread = (from: number) => {
      for (let q = from; q < queue.length; q++) {
        for (const w of neighboursOf(liveOut, queue[q]!)) {
          if (this.alive[w] || !enter[w]) continue;
          this.alive[w] = 1;
          this.mortal[w] = 1;
          queue.push(w);
        }
      }
    };
    spread(0);
    // Used types the relations do not reach live for reasons outside the model; they never die here.
    const first = queue.length;
    for (let i = 0; i < n; i++) {
      if (enter[i] && !this.alive[i]) {
        this.alive[i] = 1;
        queue.push(i);
      }
    }
    spread(first);
  }

  /** Per node: the epoch of the last removal that put it into the region, and its position there. */
  private seen: Int32Array | null = null;
  private position: Int32Array | null = null;
  private epoch = 0;

  fork(): AnalysisChain {
    // The graphs, the tests and the mortal types never change; what is alive, gone and reached by tests does.
    const c = Object.create(AnalysisChain.prototype) as AnalysisChain;
    Object.assign(c, this, { alive: this.alive.slice(), gone: this.gone.slice(), testReached: this.testReached.slice(), seen: null, position: null, epoch: 0 });
    return c;
  }

  /** True when an immortal live type refers to v: then v lives whatever is removed. */
  private heldByImmortal(v: number): boolean {
    for (const u of neighboursOf(this.liveIn, v)) if (this.alive[u] && !this.mortal[u] && !this.gone[u]) return true;
    return false;
  }

  remove(group: number[]): { index: number; depth: number; testsOnly: boolean }[] {
    const fresh = group.filter((g) => !this.gone[g]);
    const wasAlive = fresh.filter((g) => this.alive[g]);
    for (const g of fresh) {
      this.gone[g] = 1;
      this.alive[g] = 0;
    }
    const seen = (this.seen ??= new Int32Array(this.n));
    const position = (this.position ??= new Int32Array(this.n));
    const epoch = ++this.epoch;
    const inRegion = (w: number) => seen[w] === epoch;
    // Affected: what the removed types kept alive, followed through mortal types. Only what was alive kept anything
    // alive; a type an immortal one refers to stays, and so does everything it reaches, so the region stops there.
    const region: number[] = [];
    const visit = (w: number) => {
      if (!this.alive[w] || !this.mortal[w] || this.gone[w] || seen[w] === epoch) return;
      seen[w] = epoch;
      if (this.heldByImmortal(w)) {
        position[w] = -1;
        return;
      }
      position[w] = region.length;
      region.push(w);
    };
    for (const g of wasAlive) for (const w of neighboursOf(this.liveOut, g)) visit(w);
    for (let q = 0; q < region.length; q++) for (const w of neighboursOf(this.liveOut, region[q]!)) visit(w);
    if (region.length === 0) return [];
    // Supported from outside the region: still alive, and what it reaches in the region too.
    const keep = new Uint8Array(region.length);
    const queue: number[] = [];
    for (let q = 0; q < region.length; q++) {
      const v = region[q]!;
      for (const u of neighboursOf(this.liveIn, v)) {
        if (this.alive[u] && !this.gone[u] && !(inRegion(u) && position[u]! >= 0)) {
          keep[q] = 1;
          queue.push(v);
          break;
        }
      }
    }
    for (let q = 0; q < queue.length; q++) {
      for (const w of neighboursOf(this.liveOut, queue[q]!)) {
        if (!inRegion(w)) continue;
        const at = position[w]!;
        if (at < 0 || keep[at]) continue;
        keep[at] = 1;
        queue.push(w);
      }
    }
    // Dead: in the region and not kept. Marked by epoch + position, read through `isDead`.
    const isDead = (w: number) => inRegion(w) && position[w]! >= 0 && !keep[position[w]!];
    let deadCount = 0;
    for (let q = 0; q < region.length; q++) {
      if (keep[q]) continue;
      this.alive[region[q]!] = 0;
      deadCount++;
    }
    if (deadCount === 0) return [];

    // Depth: breadth first from the removed types through what dies.
    const depth = new Map<number, number>();
    const order: number[] = [];
    for (const g of fresh) for (const w of neighboursOf(this.liveOut, g)) if (isDead(w) && !depth.has(w)) depth.set(w, 1), order.push(w);
    for (let q = 0; q < order.length; q++) {
      const v = order[q]!;
      for (const w of neighboursOf(this.liveOut, v)) if (isDead(w) && !depth.has(w)) depth.set(w, depth.get(v)! + 1), order.push(w);
    }
    // What tests still reach: from a test type or a type only tests reach, through what dies (refers only).
    const tests: number[] = [];
    for (const d of order) {
      for (const u of neighboursOf(this.refIn, d)) {
        if (this.gone[u]) continue;
        if (this.inTest[u] || (this.testReached[u] && !isDead(u))) {
          this.testReached[d] = 1;
          tests.push(d);
          break;
        }
      }
    }
    for (let q = 0; q < tests.length; q++) {
      for (const w of neighboursOf(this.refOut, tests[q]!)) {
        if (!isDead(w) || this.testReached[w]) continue;
        this.testReached[w] = 1;
        tests.push(w);
      }
    }
    return order.map((index) => ({ index, depth: depth.get(index)!, testsOnly: this.testReached[index] === 1 }));
  }
}

/** Basis `approximation`: the rules of the lens Unused, stage 1, counted on: no incoming relation left. */
export class ApproximationChain implements ChainRule {
  readonly basis = "approximation" as const;
  private dependants: Int32Array;
  private gone: Uint8Array;

  constructor(
    n: number,
    private refOut: Csr,
    refIn: Csr,
    private counted: Uint8Array,
  ) {
    this.dependants = new Int32Array(n);
    this.gone = new Uint8Array(n);
    for (let i = 0; i < n; i++) this.dependants[i] = refIn.start[i + 1]! - refIn.start[i]!;
  }

  fork(): ApproximationChain {
    const c = Object.create(ApproximationChain.prototype) as ApproximationChain;
    Object.assign(c, this, { dependants: this.dependants.slice(), gone: this.gone.slice() });
    return c;
  }

  remove(group: number[]): { index: number; depth: number; testsOnly: boolean }[] {
    const out: { index: number; depth: number; testsOnly: boolean }[] = [];
    const queue: [number, number][] = [];
    for (const g of group) {
      if (this.gone[g]) continue;
      this.gone[g] = 1;
      queue.push([g, 0]);
    }
    for (let q = 0; q < queue.length; q++) {
      const [v, d] = queue[q]!;
      for (const w of neighboursOf(this.refOut, v)) {
        if (this.gone[w]) continue;
        this.dependants[w]!--;
        // `refIn` is `refOut` turned around, one entry per pair: a type reached here had a dependant, so it was no
        // candidate before (no test of the stage it started at is needed).
        if (this.dependants[w] !== 0 || !this.counted[w]) continue;
        this.gone[w] = 1;
        out.push({ index: w, depth: d + 1, testsOnly: false });
        queue.push([w, d + 1]);
      }
    }
    return out;
  }
}
