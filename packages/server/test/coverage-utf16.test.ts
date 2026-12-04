/**
 * Coverage files in UTF-16: with a byte order mark, little or big endian, they are read as
 * UTF-16; without one, as UTF-8.
 */

import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { parseCoverage } from "@codecivitas/core";
import { CoverageText, readCoverageFile } from "../src/coverage.js";

const example = readFileSync(fileURLToPath(new URL("../../../packages/core/test/fixtures/shop.coverage.cobertura.xml", import.meta.url)), "utf8")
  // Characters beyond ASCII and beyond the basic plane, so a split inside one is tested too.
  .replace("<sources>", "<!-- Prüfung 数据 \u{1F3D9} -->\n  <sources>");

const utf16be = (text: string) => {
  const le = Buffer.from(text, "utf16le");
  return Buffer.from(le).swap16();
};
const ENCODED: Record<string, Buffer> = {
  "utf-8": Buffer.from(example, "utf8"),
  "utf-8 with mark": Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), Buffer.from(example, "utf8")]),
  "utf-16le with mark": Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from(example, "utf16le")]),
  "utf-16be with mark": Buffer.concat([Buffer.from([0xfe, 0xff]), utf16be(example)]),
};

function decode(bytes: Buffer, chunk: number): { text: string; encoding: string } {
  const t = new CoverageText();
  let text = "";
  for (let i = 0; i < bytes.length; i += chunk) text += t.write(bytes.subarray(i, i + chunk));
  text += t.end();
  return { text, encoding: t.encoding };
}

describe("coverage text", () => {
  it("decodes UTF-8 and UTF-16 by their mark, in chunks of any size, without the mark", () => {
    for (const [name, bytes] of Object.entries(ENCODED)) {
      for (const chunk of [1, 2, 3, 5, 4096, bytes.length]) {
        const { text, encoding } = decode(bytes, chunk);
        expect(text, `${name}, chunks of ${chunk}`).toBe(example);
        expect(encoding).toBe(name.startsWith("utf-16le") ? "utf-16le" : name.startsWith("utf-16be") ? "utf-16be" : "utf-8");
      }
    }
  });

  it("reads UTF-16 without a mark as UTF-8 (and so finds no coverage in it)", () => {
    const { text, encoding } = decode(Buffer.from(example, "utf16le"), 7);
    expect(encoding).toBe("utf-8");
    expect(text).not.toBe(example);
  });

  it("keeps a last lone byte of big endian as a malformed character, and short files", () => {
    expect(decode(Buffer.from([0xfe, 0xff, 0x00, 0x41, 0x00]), 1).text).toBe("A�");
    expect(decode(Buffer.from([0x41]), 1).text).toBe("A");
    expect(decode(Buffer.from([]), 1).text).toBe("");
    expect(decode(Buffer.from([0xff, 0xfe]), 1).text).toBe("");
  });
});

describe("coverage file in UTF-16", () => {
  it("gives the same report as the UTF-8 file", async () => {
    const dir = mkdtempSync(join(tmpdir(), "codecivitas-coverage-utf16-"));
    const expected = parseCoverage(example);
    for (const [name, bytes] of Object.entries(ENCODED)) {
      const path = join(dir, `${name.replace(/\W+/g, "-")}.cobertura.xml`);
      writeFileSync(path, bytes);
      expect(await readCoverageFile(path), name).toEqual(expected);
    }
  });
});
