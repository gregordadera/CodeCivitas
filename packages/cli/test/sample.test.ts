import { mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { typeFingerprint, type Model } from "@codecivitas/core";
import { ensureSample } from "../src/sample.js";

// Each test writes the sample city (more than a thousand files) once or several times: real disk work.
vi.setConfig({ testTimeout: 30_000 });

const homes: string[] = [];
afterEach(() => {
  for (const home of homes.splice(0)) rmSync(home, { recursive: true, force: true });
});

function home(): string {
  const dir = mkdtempSync(join(tmpdir(), "cc-sample-"));
  homes.push(dir);
  return dir;
}

describe("the sample city on its first start", () => {
  it("writes its sources as old as the analysis, so none reads as changed since", () => {
    const at = home();
    const sample = ensureSample(at, "9.9.9");
    expect(sample.written).toBe(true);
    const model = JSON.parse(readFileSync(sample.model, "utf8")) as { source: { analyzedAt: string } };
    const analyzed = Date.parse(model.source.analyzedAt);
    expect(Number.isNaN(analyzed)).toBe(false);
    // Every file but the model and the stamp, which CodeCivitas reads, not the analysis.
    const files = (readdirSync(join(at, "sample"), { recursive: true, withFileTypes: true }) as import("node:fs").Dirent[])
      .filter((d) => d.isFile() && !d.name.endsWith(".model.json") && d.name !== ".codecivitas-sample")
      .map((d) => join(d.parentPath, d.name));
    expect(files.length).toBeGreaterThan(1000);
    const newer = files.filter((f) => statSync(f).mtimeMs > analyzed);
    expect(newer).toEqual([]);
  });

  it("writes a sample of an earlier stamp anew, and keeps one of its own", () => {
    const at = home();
    ensureSample(at, "9.9.9");
    expect(ensureSample(at, "9.9.9").written).toBe(false);
    // A sample written before its sources were dated.
    writeFileSync(join(at, "sample", ".codecivitas-sample"), "9.9.9 S special 2");
    expect(ensureSample(at, "9.9.9").written).toBe(true);
    // And one written before its types carried fingerprints.
    writeFileSync(join(at, "sample", ".codecivitas-sample"), "9.9.9 S special 2 dated");
    expect(ensureSample(at, "9.9.9").written).toBe(true);
  });

  it("gives every type a fingerprint, so a mark made in the sample city can be checked", () => {
    const at = home();
    const model = JSON.parse(readFileSync(ensureSample(at, "9.9.9").model, "utf8")) as Model;
    const prints = model.types.map((t) => typeFingerprint(model, t));
    expect(prints.filter((p) => p === null)).toEqual([]);
    expect(prints.every((p) => /^[0-9a-f]{16}$/.test(p!.hash))).toBe(true);
    // The same sample gives the same fingerprints (a mark holds across a sample written anew).
    const again = JSON.parse(readFileSync(ensureSample(home(), "9.9.9").model, "utf8")) as Model;
    expect(again.types.map((t) => t.hash)).toEqual(model.types.map((t) => t.hash));
  });
});
