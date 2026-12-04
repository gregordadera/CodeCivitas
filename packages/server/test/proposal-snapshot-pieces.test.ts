import { createHash } from "node:crypto";
import { mkdtempSync, readdirSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { gzipSync } from "node:zlib";
import { describe, expect, it } from "vitest";
import type { Model } from "@codecivitas/core";
import { generateModel } from "@codecivitas/sample";
import { readSnapshot, snapshotJson, snapshotJsonPieces, writeSnapshot } from "../src/proposal-snapshot.js";

const home = () => mkdtempSync(join(tmpdir(), "codecivitas-snapshot-pieces-"));
const keyOf = (json: string) => createHash("sha256").update(json).digest("hex").slice(0, 16);

describe("snapshot written in pieces", () => {
  const model = generateModel({ types: 600, seed: 11 });

  it("joins to exactly the JSON of one stringify, whatever the piece size", () => {
    const whole = snapshotJson(model);
    for (const size of [1, 37, 4096, 1 << 20]) {
      const pieces = [...snapshotJsonPieces(model, size)];
      expect(pieces.join("")).toBe(whole);
      if (size === 4096) expect(pieces.length).toBeGreaterThan(10);
    }
  });

  it("writes the same bytes and the same key as gzip of one string", async () => {
    const whole = snapshotJson(model);
    const expected = gzipSync(whole, { level: 1 });
    for (const size of [4096, 1 << 20]) {
      const dir = home();
      const written = await writeSnapshot(dir, model, size);
      expect(written.key).toBe(keyOf(whole));
      const bytes = readFileSync(join(dir, `${written.key}.snapshot.json.gz`));
      expect(bytes.equals(expected)).toBe(true);
      expect(written.bytes).toBe(expected.length);
      // No temp file is left behind.
      expect(readdirSync(dir)).toEqual([`${written.key}.snapshot.json.gz`]);
      expect((await readSnapshot(dir, written.key))!.types.length).toBe(model.types.length);
    }
  }, 30_000);

  it("keeps the rules of stringify for undefined: a key left out, an array element written as null", () => {
    const odd = structuredClone(model) as Model;
    delete odd.members;
    (odd as { analyses?: unknown }).analyses = undefined;
    (odd.types[0] as { notes?: unknown; summary?: unknown }).summary = undefined;
    (odd.projects as unknown[]).push(undefined);
    const whole = snapshotJson(odd);
    expect(whole).not.toContain('"members":[[');
    expect(whole).toContain(",null]");
    expect([...snapshotJsonPieces(odd, 1)].join("")).toBe(whole);
  });

  it("writes a model without members and without analyses", async () => {
    const plain = { ...model, members: undefined, memberEdges: undefined } as unknown as Model;
    const dir = home();
    const written = await writeSnapshot(dir, plain, 512);
    expect(readFileSync(join(dir, `${written.key}.snapshot.json.gz`)).equals(gzipSync(snapshotJson(plain), { level: 1 }))).toBe(true);
  });
});
