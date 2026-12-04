/**
 * Graph algorithms used by `deriveModel`: dependency rank of projects and centrality of types.
 * Plain functions over index arrays, deterministic for a given input order.
 */

export interface WeightedEdge {
  from: number;
  to: number;
  weight: number;
}

export type Flow = "down" | "against" | "cycle";

export interface RankResult {
  /** 0 = depends on nothing; a node sits one above the highest node it depends on. */
  rank: Int32Array;
  /** Group number for nodes that were merged because they form a genuine cycle, -1 otherwise. */
  cycle: Int32Array;
  /** Per input edge: `down` follows the stream, `against` was cut as a counter-flow, `cycle` is inside a merged group. */
  flow: Flow[];
  maxRank: number;
}

/**
 * Share of a cycle's internal weight that may run against the stream before the cycle counts as genuine.
 * See `dependencyRank`.
 */
export const COUNTER_FLOW_LIMIT = 0.1;

/**
 * Dependency rank ("south to north").
 *
 * `edges` mean "from depends on to". `order` lists the nodes in the order used for tie-breaks (alphabetical),
 * so the result does not depend on how nodes are numbered.
 *
 * 1. Strongly connected components are found (Tarjan). Compile-time project references are acyclic, so for
 *    most solutions this step finds nothing and the rank is simply the longest path to a node without
 *    dependencies.
 * 2. Cycles do appear once reflection, dependency injection or shared-source edges are in the model. Merging
 *    every cycle into one rank would be fragile: a single stray edge can tie a whole chain of projects together.
 *    So each component gets a linear order with the weighted greedy heuristic of Eades, Lin and Smyth, which
 *    keeps the weight of backward edges small. If the backward edges carry at most `COUNTER_FLOW_LIMIT` of
 *    the component's internal weight, the component has a clear direction: the backward edges are marked
 *    `against` ("against the stream") and ignored for ranking. Otherwise the cycle is genuine and the whole
 *    component is merged: all its members share one rank and its internal edges are marked `cycle`.
 *
 * Known limit: a small genuine knot inside a large component with a clear direction is split, not merged.
 */
export function dependencyRank(nodeCount: number, edges: readonly WeightedEdge[], order: ArrayLike<number>): RankResult {
  const position = new Int32Array(nodeCount);
  for (let i = 0; i < nodeCount; i++) position[order[i]!] = i;

  const out: number[][] = Array.from({ length: nodeCount }, () => []);
  const incoming: number[][] = Array.from({ length: nodeCount }, () => []);
  edges.forEach((e, i) => {
    if (e.from === e.to) return;
    out[e.from]!.push(i);
    incoming[e.to]!.push(i);
  });
  const byTarget = (a: number, b: number) => position[edges[a]!.to]! - position[edges[b]!.to]!;
  const bySource = (a: number, b: number) => position[edges[a]!.from]! - position[edges[b]!.from]!;
  out.forEach((list) => list.sort(byTarget));
  incoming.forEach((list) => list.sort(bySource));

  const component = stronglyConnected(nodeCount, edges, out, order);
  const members = new Map<number, number[]>();
  for (let i = 0; i < nodeCount; i++) {
    const v = order[i]!;
    const list = members.get(component[v]!);
    if (list) list.push(v);
    else members.set(component[v]!, [v]);
  }

  const flow: Flow[] = edges.map(() => "down");
  const cycle = new Int32Array(nodeCount).fill(-1);
  let cycles = 0;
  for (const [id, nodes] of members) {
    if (nodes.length < 2) continue;
    const sequence = feedbackOrder(nodes, id, component, edges, out, incoming);
    const at = new Map<number, number>();
    sequence.forEach((v, i) => at.set(v, i));
    let total = 0;
    let backward = 0;
    const back: number[] = [];
    for (const v of nodes) {
      for (const e of out[v]!) {
        const edge = edges[e]!;
        if (component[edge.to] !== id) continue;
        total += edge.weight;
        if (at.get(edge.to)! < at.get(v)!) {
          backward += edge.weight;
          back.push(e);
        }
      }
    }
    if (backward <= COUNTER_FLOW_LIMIT * total) {
      for (const e of back) flow[e] = "against";
    } else {
      for (const v of nodes) {
        cycle[v] = cycles;
        for (const e of out[v]!) if (component[edges[e]!.to] === id) flow[e] = "cycle";
      }
      cycles++;
    }
  }

  // Longest path to a node without dependencies, over the edges that follow the stream.
  const rank = new Int32Array(nodeCount).fill(-1);
  const groupRank = new Map<number, number>();
  const visit = (v: number): number => {
    if (rank[v]! >= 0) return rank[v]!;
    const group = cycle[v]!;
    if (group >= 0 && groupRank.has(group)) return (rank[v] = groupRank.get(group)!);
    const nodes = group >= 0 ? members.get(component[v]!)! : [v];
    for (const n of nodes) rank[n] = 0; // guards against re-entry; the kept edges are acyclic
    let best = 0;
    for (const n of nodes) {
      for (const e of out[n]!) {
        if (flow[e] !== "down") continue;
        const r = visit(edges[e]!.to) + 1;
        if (r > best) best = r;
      }
    }
    for (const n of nodes) rank[n] = best;
    if (group >= 0) groupRank.set(group, best);
    return best;
  };
  let maxRank = 0;
  for (let i = 0; i < nodeCount; i++) maxRank = Math.max(maxRank, visit(order[i]!));
  return { rank, cycle, flow, maxRank };
}

/** Tarjan's algorithm, iterative. Returns a component number per node. */
function stronglyConnected(nodeCount: number, edges: readonly WeightedEdge[], out: number[][], order: ArrayLike<number>): Int32Array {
  const component = new Int32Array(nodeCount).fill(-1);
  const index = new Int32Array(nodeCount).fill(-1);
  const low = new Int32Array(nodeCount);
  const onStack = new Uint8Array(nodeCount);
  const stack: number[] = [];
  const work: number[] = []; // pairs: node, next edge position
  let next = 0;
  let components = 0;
  for (let i = 0; i < nodeCount; i++) {
    const start = order[i]!;
    if (index[start]! >= 0) continue;
    work.push(start, 0);
    index[start] = low[start] = next++;
    stack.push(start);
    onStack[start] = 1;
    while (work.length > 0) {
      const v = work[work.length - 2]!;
      const at = work[work.length - 1]!;
      const list = out[v]!;
      if (at < list.length) {
        work[work.length - 1] = at + 1;
        const w = edges[list[at]!]!.to;
        if (index[w]! < 0) {
          index[w] = low[w] = next++;
          stack.push(w);
          onStack[w] = 1;
          work.push(w, 0);
        } else if (onStack[w]) {
          low[v] = Math.min(low[v]!, index[w]!);
        }
        continue;
      }
      work.length -= 2;
      if (work.length > 0) {
        const parent = work[work.length - 2]!;
        low[parent] = Math.min(low[parent]!, low[v]!);
      }
      if (low[v] === index[v]) {
        let w: number;
        do {
          w = stack.pop()!;
          onStack[w] = 0;
          component[w] = components;
        } while (w !== v);
        components++;
      }
    }
  }
  return component;
}

/**
 * Greedy linear order of one component (after Eades, Lin, Smyth 1993): nodes without remaining dependencies
 * go to the end, nodes nobody depends on go to the front, otherwise the node with the largest relative surplus
 * of outgoing over incoming weight goes to the front. The surplus is taken relative to the node's total
 * weight, because projects differ a lot in size and a large project is not thereby a top-level one.
 * `sift` then improves the order locally. Dependencies end up mostly pointing forward.
 */
function feedbackOrder(nodes: number[], id: number, component: Int32Array, edges: readonly WeightedEdge[], out: number[][], incoming: number[][]): number[] {
  const outWeight = new Map<number, number>();
  const inWeight = new Map<number, number>();
  for (const v of nodes) {
    let o = 0;
    let i = 0;
    for (const e of out[v]!) if (component[edges[e]!.to] === id) o += edges[e]!.weight;
    for (const e of incoming[v]!) if (component[edges[e]!.from] === id) i += edges[e]!.weight;
    outWeight.set(v, o);
    inWeight.set(v, i);
  }
  const remaining = new Set(nodes);
  const front: number[] = [];
  const back: number[] = [];
  const remove = (v: number) => {
    remaining.delete(v);
    for (const e of out[v]!) {
      const w = edges[e]!.to;
      if (remaining.has(w)) inWeight.set(w, inWeight.get(w)! - edges[e]!.weight);
    }
    for (const e of incoming[v]!) {
      const w = edges[e]!.from;
      if (remaining.has(w)) outWeight.set(w, outWeight.get(w)! - edges[e]!.weight);
    }
  };
  while (remaining.size > 0) {
    let changed = true;
    while (changed) {
      changed = false;
      for (const v of nodes) {
        if (!remaining.has(v)) continue;
        if (outWeight.get(v) === 0) {
          remove(v);
          back.push(v);
          changed = true;
        } else if (inWeight.get(v) === 0) {
          remove(v);
          front.push(v);
          changed = true;
        }
      }
    }
    let pick = -1;
    let surplus = -Infinity;
    for (const v of nodes) {
      if (!remaining.has(v)) continue;
      const o = outWeight.get(v)!;
      const i = inWeight.get(v)!;
      const s = (o - i) / (o + i);
      if (s > surplus) {
        surplus = s;
        pick = v;
      }
    }
    if (pick >= 0) {
      remove(pick);
      front.push(pick);
    }
  }
  return sift(front.concat(back.reverse()), id, component, edges, out);
}

/**
 * Local improvement of a linear order: each node in turn moves to the position where the weight of
 * backward edges is smallest, until a full pass changes nothing.
 */
function sift(sequence: number[], id: number, component: Int32Array, edges: readonly WeightedEdge[], out: number[][]): number[] {
  const n = sequence.length;
  const slot = new Map<number, number>();
  sequence.forEach((v, i) => slot.set(v, i));
  const weight = new Float64Array(n * n); // weight[a * n + b]: a depends on b, by slot at the start
  for (const v of sequence) {
    for (const e of out[v]!) {
      const edge = edges[e]!;
      if (component[edge.to] === id) weight[slot.get(v)! * n + slot.get(edge.to)!]! += edge.weight;
    }
  }
  const order = sequence.map((_, i) => i); // slots in their current order
  for (let pass = 0; pass < 20; pass++) {
    let improved = false;
    for (let s = 0; s < n; s++) {
      const from = order.indexOf(s);
      // Cost change of moving s to each position, relative to staying.
      let best = from;
      let bestDelta = 0;
      let delta = 0;
      for (let i = from - 1; i >= 0; i--) {
        const u = order[i]!;
        delta += weight[u * n + s]! - weight[s * n + u]!;
        if (delta < bestDelta) {
          bestDelta = delta;
          best = i;
        }
      }
      delta = 0;
      for (let i = from + 1; i < n; i++) {
        const u = order[i]!;
        delta += weight[s * n + u]! - weight[u * n + s]!;
        if (delta < bestDelta) {
          bestDelta = delta;
          best = i;
        }
      }
      if (best !== from) {
        order.splice(from, 1);
        order.splice(best, 0, s);
        improved = true;
      }
    }
    if (!improved) break;
  }
  return order.map((s) => sequence[s]!);
}

export const PAGERANK_DAMPING = 0.85;
export const PAGERANK_ITERATIONS = 30;

/**
 * Weighted PageRank with a fixed number of iterations.
 *
 * Incoming links are given per node as a CSR list (`inStart`, `inSource`, `inWeight`); `outWeight` is the sum
 * of the weights leaving a node. Only nodes with `eligible[i] = 1` take part; the others score 0 and must not
 * appear as sources. `order` fixes the summation order so the scores are reproducible bit for bit.
 */
export function pageRank(
  nodeCount: number,
  inStart: Uint32Array,
  inSource: Uint32Array,
  inWeight: Float64Array,
  outWeight: Float64Array,
  eligible: Uint8Array,
  order: ArrayLike<number>,
): Float64Array {
  let score = new Float64Array(nodeCount);
  let n = 0;
  for (let i = 0; i < nodeCount; i++) n += eligible[i]!;
  if (n === 0) return score;
  for (let i = 0; i < nodeCount; i++) if (eligible[i]) score[i] = 1 / n;
  let next = new Float64Array(nodeCount);
  for (let round = 0; round < PAGERANK_ITERATIONS; round++) {
    let dangling = 0;
    for (let i = 0; i < nodeCount; i++) {
      const v = order[i]!;
      if (eligible[v] && outWeight[v] === 0) dangling += score[v]!;
    }
    const base = (1 - PAGERANK_DAMPING) / n + (PAGERANK_DAMPING * dangling) / n;
    for (let i = 0; i < nodeCount; i++) {
      const v = order[i]!;
      if (!eligible[v]) continue;
      let sum = 0;
      for (let k = inStart[v]!, end = inStart[v + 1]!; k < end; k++) {
        const s = inSource[k]!;
        sum += (score[s]! * inWeight[k]!) / outWeight[s]!;
      }
      next[v] = base + PAGERANK_DAMPING * sum;
    }
    const swap = score;
    score = next;
    next = swap;
  }
  return score;
}
