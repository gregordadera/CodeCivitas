/**
 * The main thread reads its copy of a large model in steps (`jsonSteps`) and takes the city from the
 * model worker packed (`pack`, `unpackSteps`). Both must give exactly what `JSON.parse` and structured cloning give:
 * same keys in the same order, a later duplicate key wins, `__proto__` an own key, `-0` and `NaN` kept, typed arrays of
 * the same type, maps and sets in their order. Invalid JSON throws.
 */

import { isDeepStrictEqual } from "node:util";
import { describe, expect, it } from "vitest";
import { buildCity, encodeCity } from "@codecivitas/core";
import { generateModel, PRESETS } from "@codecivitas/sample";
import { jsonSteps } from "../src/model-text.js";
import { buffersOf, pack, unpack, unpackSteps } from "../src/parcel.js";
import { shopModel } from "./fixtures.js";

function parseInSteps(text: string, pieceBytes?: number): { value: unknown; steps: number } {
  const steps = jsonSteps(Buffer.from(text, "utf8"), pieceBytes);
  let n = 0;
  for (;;) {
    const r = steps.next();
    if (r.done) return { value: r.value, steps: n };
    n++;
  }
}

/** A random JSON text with what trips a hand-written reader: escapes, unicode, nesting, odd keys, numbers, space. */
function randomJson(seed: number, depth = 0): string {
  let s = seed;
  const rnd = () => ((s = (s * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff);
  const space = () => [" ", "", "\n", "\t", "\r\n", "  "][Math.floor(rnd() * 6)]!;
  const str = () => JSON.stringify(["a", "\\", '"', "\\\\\"", "ü", "€😀", "\u0000", "x\ny", "__proto__", "constructor", "", "\\u0041", "\ud800"][Math.floor(rnd() * 13)]! + (rnd() < 0.5 ? "z".repeat(Math.floor(rnd() * 40)) : ""));
  // No key ends in a backslash: JSON.parse of V8 13.6 (Node 24) reads the key "\"" as "\" when an object before had a
  // key "\" in the same place (its fast path for known keys takes the escaped quote for the end of the key). The reader
  // in steps reads such a key right, so the reference would be wrong, not the reader.
  const key = () => {
    const text = str();
    const read = JSON.parse(text) as string;
    return read.endsWith("\\") ? JSON.stringify(`${read}k`) : text;
  };
  const value = (d: number): string => {
    const k = rnd();
    if (d > 4 || k < 0.3) {
      const scalars = ["0", "-0", "1e21", "-12.5E-3", "true", "false", "null", "123456789012345678901234567890", str()];
      return scalars[Math.floor(rnd() * scalars.length)]!;
    }
    if (k < 0.65) {
      const n = Math.floor(rnd() * 12);
      return `[${space()}${Array.from({ length: n }, () => value(d + 1)).join(`${space()},${space()}`)}${space()}]`;
    }
    const n = Math.floor(rnd() * 8);
    const keys = Array.from({ length: n }, () => (rnd() < 0.2 ? '"dup"' : rnd() < 0.1 ? '"__proto__"' : key()));
    return `{${space()}${keys.map((key) => `${key}${space()}:${space()}${value(d + 1)}`).join(`${space()},${space()}`)}${space()}}`;
  };
  return `${space()}${value(depth)}${space()}`;
}

// Every random text read three times, down to one character a step: 2 s alone, more than 5 s under the whole suite.
describe("reading JSON in steps", { timeout: 30_000 }, () => {
  it("gives what JSON.parse gives for models, piece by piece", () => {
    const models = [shopModel(), generateModel({ ...PRESETS.S, types: 600, seed: 2, members: true }), generateModel({ ...PRESETS.S, types: 300, shape: "tangled", seed: 5 })];
    for (const model of models) {
      for (const text of [JSON.stringify(model), JSON.stringify(model, null, 2)]) {
        const want = JSON.parse(text);
        for (const piece of [256 * 1024, 4096, 300, 1]) {
          const got = parseInSteps(text, piece);
          expect(got.value).toStrictEqual(want);
          // Order of the keys too (toStrictEqual does not look at it).
          expect(JSON.stringify(got.value)).toBe(JSON.stringify(want));
        }
      }
    }
  });

  it("gives what JSON.parse gives for random JSON, and throws where it throws", () => {
    for (let seed = 1; seed <= 600; seed++) {
      const text = randomJson(seed);
      let want: unknown;
      let fails = false;
      try {
        want = JSON.parse(text);
      } catch {
        fails = true;
      }
      for (const piece of [64, 7, 1]) {
        if (fails) {
          expect(() => parseInSteps(text, piece), `seed ${seed}`).toThrow();
          continue;
        }
        const got = parseInSteps(text, piece).value;
        // Node's comparison: the one of vitest reports texts with an own key `__proto__` as different without a difference.
        expect(isDeepStrictEqual(got, want), `seed ${seed}`).toBe(true);
        expect(JSON.stringify(got), `seed ${seed}`).toBe(JSON.stringify(want));
        // `__proto__` is an own key, not the prototype.
        if (got && typeof got === "object" && !Array.isArray(got)) expect(Object.getPrototypeOf(got)).toBe(Object.prototype);
      }
    }
  });

  it("keeps -0, the last of duplicate keys in the place of the first, and __proto__ as a key", () => {
    const text = '{"a":1,"b":[-0,0],"a":2,"__proto__":{"x":1},"c":"\\u0041\\"\\\\"}';
    for (const piece of [1, 3, 1000]) {
      const got = parseInSteps(text, piece).value as Record<string, unknown>;
      expect(Object.keys(got)).toEqual(["a", "b", "__proto__", "c"]);
      expect(got.a).toBe(2);
      expect(Object.is((got.b as number[])[0], -0)).toBe(true);
      expect(Object.getOwnPropertyDescriptor(got, "__proto__")?.value).toEqual({ x: 1 });
      expect(got.c).toBe('A"\\');
    }
  });

  it("throws on what is not JSON", () => {
    const bad = ["", " ", "{", '{"a":1', '{"a":1,}', "[1,2,]", "[1 2]", '{"a" 1}', '{"a":1}x', "[1]]", '{"a":tru}', '{a:1}', "[,1]", '["x]', "﻿{}", '{"a":[1,2}'];
    for (const text of bad) {
      expect(() => JSON.parse(text), text).toThrow();
      for (const piece of [1, 4, 1000]) expect(() => parseInSteps(text, piece), `${text} (${piece})`).toThrow();
    }
  });

  it("yields often enough for a large text, and no step reads much more than a piece", () => {
    const model = generateModel({ ...PRESETS.S, seed: 3, members: true });
    const text = JSON.stringify(model);
    const { steps } = parseInSteps(text, 16 * 1024);
    expect(steps).toBeGreaterThan(text.length / (16 * 1024) / 2);
  });
});

describe("packing what the worker built", () => {
  it("gives the city, its plan, the derived model and the analysis of use back as they were", () => {
    const model = generateModel({ ...PRESETS.S, types: 800, seed: 4, members: true });
    const built = buildCity(model, {});
    const value = { city: built.city, plan: built.plan, report: built.report, derived: built.derived, usage: built.usage, encoded: encodeCity(built.city) };
    const want = structuredClone(value);
    const transfer = new Set<ArrayBuffer>();
    const packed = pack(value, transfer);
    // As postMessage moves it: the buffers are taken away from the sender.
    const sent = structuredClone(packed, { transfer: [...transfer] });
    const steps = unpackSteps(sent);
    let r = steps.next();
    let n = 0;
    while (!r.done) {
      n++;
      r = steps.next();
    }
    expect(r.value).toStrictEqual(want);
    expect(n).toBeGreaterThan(0);
  });

  it("keeps odd values: -0, NaN, holes, empty strings, maps and sets of every size, a key like the mark", () => {
    const big = Array.from({ length: 200 }, (_, i) => (i % 7 === 0 ? -0 : i % 11 === 0 ? Number.NaN : i / 3));
    const strings = Array.from({ length: 200 }, (_, i) => (i % 5 === 0 ? "" : `s${i}\u0000€😀${"\ud800".repeat(i % 2)}`));
    const holes = new Array(100);
    holes[3] = "a";
    holes[70] = 1;
    const value = {
      big,
      strings,
      holes,
      mixed: [...strings.slice(0, 100), 1],
      small: new Map([["a", 1]]),
      large: new Map(strings.map((s, i) => [s + i, { n: i }])),
      set: new Set(big.slice(0, 100)),
      typed: [new Float32Array([1, -0, Number.NaN]), new Uint8Array(0), new BigInt64Array([1n])],
      ["\u0000codecivitas.packed"]: "s",
      nested: { ["\u0000codecivitas.packed"]: "n", values: 1 },
    };
    const back = unpack(structuredClone(pack(value))) as typeof value;
    expect(back).toStrictEqual(structuredClone(value));
    expect(Object.is(back.big[0], -0)).toBe(true);
    expect(3 in back.holes && !(4 in back.holes)).toBe(true);
    expect(Object.keys(back)).toEqual(Object.keys(value));
  });

  it("names every buffer once and leaves shared memory out", () => {
    const a = new Uint8Array(8);
    const view = new Uint8Array(a.buffer, 2, 2);
    const shared = new Uint8Array(new SharedArrayBuffer(4));
    expect([...buffersOf({ a, view, list: [a], map: new Map([["x", shared]]) })]).toEqual([a.buffer]);
  });
});

describe("runs of objects taken without scanning them", () => {
  /** Compact arrays of objects whose strings hold the separator `},{`, quotes and backslashes where a guess may cut. */
  function tricky(seed: number): string {
    let s = seed;
    const rnd = () => ((s = (s * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff);
    const texts = ["},{", '"},{"', "\\", '\\"},{\\"', "x},{", '},{"a":1}', "ü€😀", "", "}]", "[{"];
    const item = (i: number): unknown => {
      const k = rnd();
      if (k < 0.15) return { id: i, nested: [{ t: texts[Math.floor(rnd() * texts.length)] }, { t: "},{" }], more: { a: { b: "},{" } } };
      if (k < 0.2) return { id: i, big: "y".repeat(Math.floor(rnd() * 300)) };
      return { id: i, t: texts[Math.floor(rnd() * texts.length)], n: rnd() < 0.5 ? -0 : i * 1.5 };
    };
    const arrays = Math.floor(rnd() * 3) + 1;
    const model: Record<string, unknown> = {};
    for (let a = 0; a < arrays; a++) model[`list${a}`] = Array.from({ length: 40 + Math.floor(rnd() * 200) }, (_, i) => item(i));
    model.tail = { "},{": [{}, {}], x: "},{" };
    return JSON.stringify(model);
  }

  it("gives what JSON.parse gives, whatever the strings hold and wherever the pieces end", { timeout: 30_000 }, () => {
    for (let seed = 1; seed <= 80; seed++) {
      const text = tricky(seed);
      const want = JSON.parse(text);
      for (const piece of [16, 64, 97, 512, 4096]) {
        const got = parseInSteps(text, piece).value;
        expect(isDeepStrictEqual(got, want), `seed ${seed}, piece ${piece}`).toBe(true);
        expect(JSON.stringify(got)).toBe(JSON.stringify(want));
      }
    }
  });

  it("throws on invalid JSON in a run, as JSON.parse does", () => {
    const good = JSON.stringify({ list: Array.from({ length: 300 }, (_, i) => ({ id: i, t: "},{" })) });
    for (const bad of [good.replace('{"id":150,', '{"id":150,,'), good.replace('{"id":200,"t":"},{"}', '{"id":200,"t":"},{}'), good.slice(0, -3)]) {
      expect(bad).not.toBe(good);
      expect(() => JSON.parse(bad)).toThrow();
      for (const piece of [64, 512, 4096]) expect(() => parseInSteps(bad, piece)).toThrow();
    }
  });
});
