/**
 * The graphs of a preview's working copy: the relations between groups (districts or projects), kept up to date edge
 * by edge and forked per preview, and compressed adjacency lists of the type edges. Plain numbers, no model and no
 * steps, so they can be read and tested on their own.
 */

export const SEP = 2 ** 21;
export const key2 = (a: number, b: number) => a * SEP + b;
const EMPTY = new Int32Array(0);

export interface Agg {
  edges: number;
  locations: number;
}

/** Relations between groups, kept up to date edge by edge: out[a].get(b). */
export class LevelGraph {
  readonly out = new Map<number, Map<number, Agg>>();
  /** Per step: the aggregate of each touched relation before the step. */
  private touched = new Map<number, Agg>();
  /** Off while the graph is first built: nothing to report then. */
  tracking = false;
  /** Counts the flushes that changed a relation. */
  version = 0;
  /** Components as of `version`, from the last `newCycles`: the graph before the next step, if nothing changed since. */
  cached: { version: number; comp: Int32Array } | null = null;
  /**
   * The graph this one was forked from (`fork`): its relations per group are shared until a step changes them here,
   * then copied first. The graph it was forked from is never changed through this one.
   */
  private base: Map<number, Map<number, Agg>> | null = null;

  /** A graph with the same relations, for one preview: the relations of this graph stay as they are, whatever it does. */
  fork(): LevelGraph {
    const g = new LevelGraph();
    for (const [a, m] of this.out) g.out.set(a, m);
    g.base = this.out;
    g.tracking = true;
    return g;
  }

  /** The relations out of a, to be changed: copied first while they are still those of the graph forked from. */
  private own(a: number): Map<number, Agg> | undefined {
    const m = this.out.get(a);
    if (!m || !this.base || this.base.get(a) !== m) return m;
    const copy = new Map<number, Agg>();
    for (const [b, agg] of m) copy.set(b, { ...agg });
    this.out.set(a, copy);
    return copy;
  }

  add(a: number, b: number, edges: number, locations: number): void {
    if (a === b) return;
    this.touch(a, b);
    let m = this.own(a);
    if (!m) this.out.set(a, (m = new Map()));
    const agg = m.get(b);
    if (agg) {
      agg.edges += edges;
      agg.locations += locations;
    } else m.set(b, { edges, locations });
  }

  sub(a: number, b: number, edges: number, locations: number): void {
    if (a === b) return;
    this.touch(a, b);
    const m = this.own(a);
    const agg = m?.get(b);
    if (!m || !agg) return;
    agg.edges -= edges;
    agg.locations -= locations;
    if (agg.edges <= 0) m.delete(b);
  }

  private touch(a: number, b: number): void {
    if (!this.tracking) return;
    const k = key2(a, b);
    if (this.touched.has(k)) return;
    const agg = this.out.get(a)?.get(b);
    this.touched.set(k, agg ? { ...agg } : { edges: 0, locations: 0 });
  }

  /** Relations that appeared and vanished since the last call, and starts the next step. */
  flush(): { added: [number, number, Agg][]; removed: [number, number, Agg][] } {
    const added: [number, number, Agg][] = [];
    const removed: [number, number, Agg][] = [];
    for (const [k, before] of this.touched) {
      const a = Math.floor(k / SEP);
      const b = k % SEP;
      const now = this.out.get(a)?.get(b);
      if (before.edges === 0 && now) added.push([a, b, { ...now }]);
      else if (before.edges > 0 && !now) removed.push([a, b, before]);
    }
    this.touched = new Map();
    if (added.length > 0 || removed.length > 0) this.version++;
    return { added, removed };
  }

  /**
   * Component number per group (Tarjan, iterative), on the relations as they are, minus `skip` and plus `extra`
   * (both keyed by `key2`): with the relations a step added skipped and those it removed added back, this is the
   * graph before the step.
   */
  components(nodeCount: number, skip: Set<number>, extra: Map<number, number[]>): Int32Array {
    const neighbours = (v: number): number[] => {
      const list: number[] = [];
      const m = this.out.get(v);
      if (m) for (const w of m.keys()) if (!skip.has(key2(v, w))) list.push(w);
      const more = extra.get(v);
      if (more) list.push(...more);
      return list;
    };
    const comp = new Int32Array(nodeCount).fill(-1);
    const index = new Int32Array(nodeCount).fill(-1);
    const low = new Int32Array(nodeCount);
    const onStack = new Uint8Array(nodeCount);
    const stack: number[] = [];
    let next = 0;
    let comps = 0;
    for (let s = 0; s < nodeCount; s++) {
      if (index[s]! >= 0) continue;
      if (!this.out.has(s) && !extra.has(s)) {
        // No outgoing relation: a component of its own.
        index[s] = next++;
        comp[s] = comps++;
        continue;
      }
      const frames: { v: number; list: number[]; i: number }[] = [{ v: s, list: neighbours(s), i: 0 }];
      index[s] = low[s] = next++;
      stack.push(s);
      onStack[s] = 1;
      while (frames.length > 0) {
        const f = frames[frames.length - 1]!;
        if (f.i < f.list.length) {
          const w = f.list[f.i++]!;
          if (index[w]! < 0) {
            index[w] = low[w] = next++;
            stack.push(w);
            onStack[w] = 1;
            frames.push({ v: w, list: neighbours(w), i: 0 });
          } else if (onStack[w]) low[f.v] = Math.min(low[f.v]!, index[w]!);
          continue;
        }
        frames.pop();
        if (frames.length > 0) {
          const p = frames[frames.length - 1]!.v;
          low[p] = Math.min(low[p]!, low[f.v]!);
        }
        if (low[f.v] === index[f.v]) {
          let w: number;
          do {
            w = stack.pop()!;
            onStack[w] = 0;
            comp[w] = comps;
          } while (w !== f.v);
          comps++;
        }
      }
    }
    return comp;
  }
}

/** Compressed adjacency: the neighbours of v are `list[start[v] .. start[v + 1])`. */
export interface Csr {
  start: Int32Array;
  list: Int32Array;
}

export function csr(n: number, pairs: [Int32Array, Int32Array], count: number, distinct: boolean): Csr {
  const [from, to] = pairs;
  const start = new Int32Array(n + 1);
  for (let i = 0; i < count; i++) start[from[i]! + 1]!++;
  for (let v = 0; v < n; v++) start[v + 1]! += start[v]!;
  const list = new Int32Array(count);
  const cursor = start.slice(0, n);
  for (let i = 0; i < count; i++) list[cursor[from[i]!]!++] = to[i]!;
  if (!distinct) return { start, list };
  // Drop repeated neighbours: one entry per (v, w).
  const stamp = new Int32Array(n).fill(-1);
  const outStart = new Int32Array(n + 1);
  const out = new Int32Array(count);
  let k = 0;
  for (let v = 0; v < n; v++) {
    outStart[v] = k;
    for (let i = start[v]!, end = start[v + 1]!; i < end; i++) {
      const w = list[i]!;
      if (stamp[w] === v) continue;
      stamp[w] = v;
      out[k++] = w;
    }
  }
  outStart[n] = k;
  return { start: outStart, list: out.subarray(0, k) };
}

export const neighboursOf = (g: Csr, v: number) => (g.start[v + 1]! > g.start[v]! ? g.list.subarray(g.start[v]!, g.start[v + 1]!) : EMPTY);
