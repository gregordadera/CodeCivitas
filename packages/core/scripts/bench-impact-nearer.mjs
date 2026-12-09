// The step that picks the examples of a way only an uncertain relation makes nearer (card: 3, look: 5), measured in
// isolation: before 0.2.1 every dependent was sorted and then filtered (`impactRows` + filter), now only the candidates
// are (`impactNearerRows`). 100,000 synthetic dependents, 100 of them candidates; names repeat, so ties count.
// Run after `pnpm build`: node packages/core/scripts/bench-impact-nearer.mjs [runs]

import { ImpactBit, impactNearerRows, impactRows } from "../dist/index.js";

const N = 100_000;
const CANDIDATES = 100;
const RUNS = Number(process.argv[2] ?? 31);

// A deterministic pseudo-random sequence, so every run measures the same data.
let seed = 0x2f6e2b1;
const random = () => ((seed = (seed * 1103515245 + 12345) >>> 0) / 0x100000000);

const strings = [];
const labelRef = new Uint32Array(N);
const idRef = new Uint32Array(N);
const distance = new Uint16Array(N);
const bits = new Uint8Array(N);
for (let i = 0; i < N; i++) {
  // 5,000 names for 100,000 types: equal names at equal distance are common.
  labelRef[i] = strings.push(`Type${Math.floor(random() * 5000)}`) - 1;
  idRef[i] = strings.push(`t:P|N${i}.Type`) - 1;
  distance[i] = 1 + Math.floor(random() * 4);
}
for (let placed = 0; placed < CANDIDATES; ) {
  const i = Math.floor(random() * N);
  if (bits[i] & ImpactBit.NearerUncertain) continue;
  bits[i] |= ImpactBit.NearerUncertain;
  placed++;
}
const city = { nodeCount: N, strings, labelRef, idRef };
const r = { distance, bits };

const before = (limit) => {
  const rows = impactRows(city, r).filter((x) => x.bits & ImpactBit.NearerUncertain);
  return { ids: rows.slice(0, limit).map((x) => x.node), total: rows.length };
};
const after = (limit) => {
  const { rows, total } = impactNearerRows(city, r, limit);
  return { ids: rows.map((x) => x.node), total };
};

const median = (xs) => {
  const s = [...xs].sort((a, b) => a - b);
  return s.length % 2 ? s[(s.length - 1) / 2] : (s[s.length / 2 - 1] + s[s.length / 2]) / 2;
};
function measure(f, limit) {
  for (let k = 0; k < 3; k++) f(limit); // warm up
  const times = [];
  let result;
  for (let k = 0; k < RUNS; k++) {
    const t0 = performance.now();
    result = f(limit);
    times.push(performance.now() - t0);
  }
  return { median: median(times), result };
}

console.log(`${N.toLocaleString("en-US")} dependents, ${CANDIDATES} with NearerUncertain, ${RUNS} runs each (median)`);
for (const limit of [3, 5]) {
  const b = measure(before, limit);
  const a = measure(after, limit);
  const same = JSON.stringify(a.result) === JSON.stringify(b.result);
  console.log(`limit ${limit}: before ${b.median.toFixed(2)} ms, after ${a.median.toFixed(3)} ms; same result: ${same} (total ${a.result.total}, nodes ${a.result.ids.join(", ")})`);
  if (!same) process.exitCode = 1;
}
