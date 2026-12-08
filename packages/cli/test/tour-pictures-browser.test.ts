/**
 * `codecivitas tours markdown --pictures` and `codecivitas tours pdf` from the bundle, with the browser installed on
 * this computer (skipped without `pnpm build` or without Chrome, Edge or Chromium). The traps: pictures that all show
 * the same (the tour never moved, or the canvas was empty), a PNG or PDF that names this machine, a home that the
 * pictures change, and a document whose bytes differ from the one without pictures in more than the picture lines.
 */
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { inflateSync } from "node:zlib";
import { describe, expect, it } from "vitest";
import { findExecutable } from "@codecivitas/provider-aicb";
import { findBrowser, isFile } from "../src/browser.js";

const pkgDir = fileURLToPath(new URL("..", import.meta.url));
const repo = join(pkgDir, "..", "..");
const built = existsSync(join(pkgDir, "dist", "cli.js")) && existsSync(join(pkgDir, "dist", "city.html"));
// CODECIVITAS_TEST_BROWSER=0 leaves these tests out (a browser is there, but should not be started).
const browser = process.env.CODECIVITAS_TEST_BROWSER === "0" ? null : findBrowser(undefined, { platform: process.platform, env: process.env, isFile, onPath: (c) => findExecutable(c) }).path;
const EXAMPLE = readFileSync(join(repo, "schema", "examples", "shop-onboarding.tour.json"), "utf8");
const MODEL = join(repo, "schema", "examples", "shop.model.json");

const run = (args: string[], home: string, cwd: string) =>
  spawnSync(process.execPath, [join(pkgDir, "bin", "codecivitas.mjs"), "tours", ...args], { encoding: "utf8", cwd, timeout: 420_000, env: { ...process.env, CODECIVITAS_HOME: home, NO_COLOR: "1", FORCE_COLOR: "0" } });

function folder() {
  const dir = mkdtempSync(join(tmpdir(), "codecivitas-tour-pictures-"));
  mkdirSync(join(dir, ".codecivitas", "tours"), { recursive: true });
  writeFileSync(join(dir, ".codecivitas", "tours", "shop.tour.json"), EXAMPLE);
  mkdirSync(join(dir, "docs"));
  return { dir, home: join(dir, ".home") };
}

/** The chunks of a PNG, its size and its pixels' bytes, inflated. */
function png(file: string): { width: number; height: number; chunks: string[]; pixels: Buffer } {
  const b = readFileSync(file);
  expect(b.subarray(0, 8).toString("hex")).toBe("89504e470d0a1a0a");
  const chunks: string[] = [];
  const data: Buffer[] = [];
  let width = 0;
  let height = 0;
  for (let at = 8; at < b.length; ) {
    const length = b.readUInt32BE(at);
    const type = b.subarray(at + 4, at + 8).toString("latin1");
    chunks.push(type);
    if (type === "IHDR") {
      width = b.readUInt32BE(at + 8);
      height = b.readUInt32BE(at + 12);
    }
    if (type === "IDAT") data.push(b.subarray(at + 8, at + 8 + length));
    at += 12 + length;
  }
  return { width, height, chunks, pixels: inflateSync(Buffer.concat(data)) };
}

/** How different two pictures are: the share of bytes that differ (filters aside, a rough but honest measure). */
function difference(a: Buffer, b: Buffer): number {
  const n = Math.min(a.length, b.length);
  let differ = 0;
  for (let i = 0; i < n; i += 7) if (a[i] !== b[i]) differ++;
  return differ / Math.ceil(n / 7);
}

/** Every text of a PDF: its bytes and its streams, inflated. */
function pdfText(file: string): string {
  const b = readFileSync(file);
  const raw = b.toString("latin1");
  const parts = [raw];
  for (const m of raw.matchAll(/stream\r?\n/g)) {
    const end = raw.indexOf("endstream", m.index + m[0].length);
    try {
      parts.push(inflateSync(b.subarray(m.index + m[0].length, end)).toString("latin1"));
    } catch {
      // A picture (DCT) or another stream that is not Flate.
    }
  }
  return parts.join("\n");
}

describe.skipIf(!built || browser === null)("tours markdown --pictures and tours pdf, in the browser of this computer", () => {
  it("writes a picture of every station, each different, nothing of this machine, and the home untouched", () => {
    const t = folder();
    const plain = run(["markdown", t.dir, "--model", MODEL, "--output", join("docs", "shop.md")], t.home, t.dir);
    expect(plain.status, plain.stderr).toBe(0);
    const before = readFileSync(join(t.dir, "docs", "shop.md"), "utf8");
    // A picture of an earlier run with more stations, and a file of the user's in the folder.
    mkdirSync(join(t.dir, "docs", "shop-pictures"));
    writeFileSync(join(t.dir, "docs", "shop-pictures", "shop-09.png"), "old");
    writeFileSync(join(t.dir, "docs", "shop-pictures", "notes.txt"), "mine");

    const r = run(["markdown", t.dir, "--model", MODEL, "--output", join("docs", "shop.md"), "--pictures"], t.home, t.dir);
    expect(r.status, r.stderr).toBe(0);
    expect(r.stdout).toMatch(/5 pictures of the (3D city|2D map) in shop-pictures\/ \(1600 × 900\); removed 1 older picture/);
    const md = readFileSync(join(t.dir, "docs", "shop.md"), "utf8");
    // The same document, with one line and its blank line more per station.
    expect(md.replace(/^!\[.*\n\n/gm, "")).toBe(before);
    expect(md.match(/^!\[[^\]]*\]\(shop-pictures\/shop-0[1-5]\.png\)$/gm)).toHaveLength(5);
    expect(readdirSync(join(t.dir, "docs", "shop-pictures")).sort()).toEqual(["notes.txt", "shop-01.png", "shop-02.png", "shop-03.png", "shop-04.png", "shop-05.png"]);

    const pictures = [1, 2, 3, 4, 5].map((i) => png(join(t.dir, "docs", "shop-pictures", `shop-0${i}.png`)));
    for (const p of pictures) {
      expect([p.width, p.height]).toEqual([1600, 900]);
      // Only the image: no text chunk that could carry a name, a path or a time.
      expect(p.chunks.filter((c) => !["IHDR", "IDAT", "IEND"].includes(c))).toEqual([]);
      // Not an empty canvas: many different bytes.
      const sample = new Set<number>();
      for (let i = 0; i < p.pixels.length; i += 97) sample.add(p.pixels[i]!);
      expect(sample.size).toBeGreaterThan(40);
    }
    const hashes = pictures.map((p) => createHash("sha256").update(p.pixels).digest("hex"));
    expect(new Set(hashes).size).toBe(5);
    for (let i = 1; i < pictures.length; i++) expect(difference(pictures[i - 1]!.pixels, pictures[i]!.pixels), `station ${i} and ${i + 1}`).toBeGreaterThan(0.05);
    // The pictures were drawn in a home of their own: the user's is not even made.
    expect(existsSync(t.home)).toBe(false);
  }, 480_000);

  it("prints the tour as a PDF with its pictures, its title, and no address, path or user of this machine", () => {
    const t = folder();
    const r = run(["pdf", t.dir, "--model", MODEL, "--output", join("docs", "shop.pdf")], t.home, t.dir);
    expect(r.status, r.stderr).toBe(0);
    expect(r.stdout).toMatch(/^Wrote docs.shop\.pdf \(\d+(\.\d)? (kB|MB)\): "Shop in five stops" \(5 stations\), with files and lines of the analysis, 5 pictures of the (3D city|2D map)\.\n$/);
    const file = join(t.dir, "docs", "shop.pdf");
    expect(readFileSync(file).subarray(0, 5).toString("latin1")).toBe("%PDF-");
    const text = pdfText(file);
    expect(text).toContain("/Title (Shop in five stops)");
    expect(text).toMatch(/\/Creator \(CodeCivitas [^)]*\)/);
    expect((text.match(/\/Subtype\s*\/Image/g) ?? []).length).toBeGreaterThanOrEqual(5);
    const lower = text.toLowerCase();
    for (const trace of [t.dir, t.dir.replaceAll("\\", "/"), tmpdir(), tmpdir().replaceAll("\\", "/"), "file:", "about:blank", "headlesschrome", "/uri"]) expect(lower).not.toContain(trace.toLowerCase());
    // A file in the way that is no PDF stays.
    writeFileSync(join(t.dir, "docs", "notes.pdf"), "my notes");
    expect(run(["pdf", t.dir, "--model", MODEL, "--output", join("docs", "notes.pdf")], t.home, t.dir).status).toBe(2);
    expect(readFileSync(join(t.dir, "docs", "notes.pdf"), "utf8")).toBe("my notes");
  }, 480_000);

  it("says what is missing and writes nothing: no analysis, no such browser", () => {
    const t = folder();
    const none = run(["markdown", t.dir, "--output", join("docs", "shop.md"), "--pictures"], t.home, t.dir);
    expect(none.status).toBe(2);
    expect(none.stderr).toContain("The pictures show the city of the analysis");
    const wrong = run(["markdown", t.dir, "--model", MODEL, "--output", join("docs", "shop.md"), "--pictures", "--browser", join(t.dir, "no-browser.exe")], t.home, t.dir);
    expect(wrong.status).toBe(2);
    expect(wrong.stderr).toContain("was named for it and is no program here");
    expect(readdirSync(join(t.dir, "docs"))).toEqual([]);
  }, 60_000);
});
