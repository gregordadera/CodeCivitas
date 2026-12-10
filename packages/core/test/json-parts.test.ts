// JSON in parts (`json-parts.ts`): any value read back as JSON gives it, every part within its size, and a value too
// long for one string written all the same.
import { describe, expect, it } from "vitest";
import { JSON_PART_SIZE, JsonPartsReader, jsonParts, readJsonParts, writeJsonParts } from "../src/index.js";
import { generateModel, PRESETS } from "../../sample/src/generator.js";

/** What `JSON.parse(JSON.stringify(value))` gives, as text: the value read back must be that, keys in their order. */
const asJson = (value: unknown) => JSON.stringify(value);

function sample(): unknown {
  const shared = { a: 1 };
  return {
    format: 2,
    text: 'quotes " and \\ and </script> and   and ü',
    none: null,
    gone: undefined,
    fn: () => 1,
    when: new Date("2026-12-09T12:00:00.000Z"),
    numbers: [0, -1.5, 1e21, Number.NaN, Infinity, undefined, () => 2],
    "10": "an index-like key goes first",
    "": "an empty key",
    ["__proto__"]: "an own key named __proto__ (computed, so no prototype)",
    empty: { object: {}, array: [], deep: [[[]], { a: {} }] },
    shared: [shared, shared],
    types: Array.from({ length: 60 }, (_, i) => ({ id: `t:${i}`, files: [{ path: `src/T${i}.cs`, start: i, end: i + 9 }], metrics: { loc: i * 3 } })),
    details: Object.fromEntries(Array.from({ length: 40 }, (_, i) => [`t:${i}`, { members: Array.from({ length: i % 7 }, (_, j) => ({ name: `M${j}` })) }])),
  };
}

describe("JSON in parts", () => {
  it("reads back what was written, for any size of part, and no part is longer than its size", () => {
    const value = sample();
    for (const size of [16, 17, 40, 64, 100, 200, 333, 1000, 4096, JSON_PART_SIZE]) {
      const parts = jsonParts(value, size);
      // Longer only as one step that cannot be split: a plain value, with its path, longer than a part.
      for (const p of parts) if (p.length > size) expect(size < 200 && (JSON.parse(p) as unknown[]).length === 1, `size ${size}: ${p}`).toBe(true);
      expect(asJson(readJsonParts(parts)), `size ${size}`).toBe(asJson(value));
      if (size < 1000) expect(parts.length).toBeGreaterThan(1);
    }
    expect(jsonParts(value)).toHaveLength(1);
  });

  it("reads back random values of any shape for random sizes", () => {
    let seed = 7;
    const random = () => ((seed = (seed * 1103515245 + 12345) % 2 ** 31) / 2 ** 31);
    const make = (depth: number): unknown => {
      const r = random();
      if (depth > 4 || r < 0.3) return [null, true, 42, -0.5, "s", "ü\"\\".repeat(Math.floor(random() * 4)), undefined][Math.floor(random() * 7)];
      const n = Math.floor(random() * 12);
      if (r < 0.65) return Array.from({ length: n }, () => make(depth + 1));
      return Object.fromEntries(Array.from({ length: n }, (_, i) => [random() < 0.2 ? String(i) : `k${i}${"x".repeat(Math.floor(random() * 5))}`, make(depth + 1)]));
    };
    for (let i = 0; i < 300; i++) {
      const value = make(0);
      const size = 40 + Math.floor(random() * 600);
      const parts = jsonParts(value, size);
      for (const p of parts) if (p.length > size) expect((JSON.parse(p) as unknown[]).length, p).toBe(1);
      expect(asJson(readJsonParts(parts)), `value ${i}, size ${size}`).toBe(asJson(value));
    }
  });

  it("keeps an own __proto__ key as an entry, not as the prototype", () => {
    const value = JSON.parse('{"__proto__":{"polluted":true},"list":[{"__proto__":1}]}') as Record<string, unknown>;
    for (const size of [16, 1000]) {
      const back = readJsonParts(jsonParts(value, size)) as Record<string, unknown>;
      expect(asJson(back)).toBe(asJson(value));
      expect(Object.getPrototypeOf(back)).toBe(Object.prototype);
      expect(({} as Record<string, unknown>).polluted).toBeUndefined();
    }
  });

  it("writes values that are no object or array, and a part longer than its size only for one long string", () => {
    for (const value of [null, 0, "text", true, undefined]) expect(readJsonParts(jsonParts(value, 16))).toEqual(value ?? null);
    const long = "x".repeat(100);
    const parts = jsonParts({ a: [long, long] }, 64);
    expect(parts.filter((p) => p.length > 64)).toHaveLength(2);
    expect(readJsonParts(parts)).toEqual({ a: [long, long] });
    expect(() => jsonParts({}, 15)).toThrow(/at least 16/);
  });

  it("refuses what is no part", () => {
    const read = (...parts: unknown[]) => {
      const reader = new JsonPartsReader();
      for (const p of parts) reader.add(p);
      return reader.value();
    };
    expect(() => read({ format: 1 })).toThrow(/list of steps/);
    expect(() => read([["x", []]])).toThrow(/unknown step/);
    expect(() => read([["v", ["a"], 1]])).toThrow(/unknown step/);
    expect(() => read([["+", ["a"], [1]]])).toThrow(/no object or array/);
    expect(() => read([["o", []], ["+", [], [1]]])).toThrow(/another kind/);
    expect(() => read([["a", []], ["+", [], { a: 1 }]])).toThrow(/another kind/);
    expect(() => read([["a", []], ["o", [1]]])).toThrow(/out of order/);
    expect(() => read([["o", []], ["o", [0]]])).toThrow(/under a number/);
    expect(() => read([["o", []], ["+", ["__proto__"], { x: 1 }]])).toThrow(/no object or array/);
    expect(() => read([["v", [], 1], ["v", [], 2]])).toThrow(/twice/);
    expect(() => read([["o", []], ["a", []]])).toThrow(/twice/);
    expect(() => read([])).toThrow(/no value/);
    expect(read([["a", []], ["+", [], [1, 2]], ["o", [2]], ["+", [2], { b: [3] }], ["+", [], [4]]])).toEqual([1, 2, { b: [3] }, 4]);
  });

  it("writes a value too long for one string in parts no longer than their size", () => {
    // 600 strings of a million characters: over the 2^29 characters a JavaScript string can hold.
    const big = "a".repeat(1_000_000);
    const value = { format: 2, list: Array.from({ length: 600 }, () => big) };
    expect(() => JSON.stringify(value)).toThrow(RangeError);
    let parts = 0;
    let longest = 0;
    let total = 0;
    const reader = new JsonPartsReader();
    writeJsonParts(value, (json) => {
      parts++;
      longest = Math.max(longest, json.length);
      total += json.length;
      if (parts === 1) reader.add(JSON.parse(json));
    });
    expect(longest).toBeLessThanOrEqual(JSON_PART_SIZE);
    expect(total).toBeGreaterThan(600_000_000);
    expect(parts).toBeGreaterThan(35);
    expect((reader.value() as { format: number }).format).toBe(2);
  }, 60_000);

  it("splits the largest sample model and reads it back equal", () => {
    const model = generateModel({ ...PRESETS.L, seed: 1 });
    const parts = jsonParts(model);
    expect(parts.length).toBeGreaterThan(1);
    for (const p of parts) expect(p.length).toBeLessThanOrEqual(JSON_PART_SIZE);
    expect(asJson(readJsonParts(parts))).toBe(asJson(model));
  }, 120_000);
});
