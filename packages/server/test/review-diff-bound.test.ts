/**
 * The diff of the review, read in chunks up to its limit (`BoundedDiff`): once a chunk does not fit, nothing after it is
 * taken (a later, smaller chunk would glue hunks onto the file before the gap), and the text ends with the last whole
 * file block. `runGit` stops Git when the reader wants no more.
 */
import { execFileSync } from "node:child_process";
import { describe, expect, it } from "vitest";
import { BoundedDiff } from "../src/review-git.js";
import { runGit } from "../src/source-git.js";

const block = (path: string, lines: number) =>
  `diff --git a/${path} b/${path}\nindex 1111111..2222222 100644\n--- a/${path}\n+++ b/${path}\n` +
  Array.from({ length: lines }, (_, i) => `@@ -${i + 1},0 +${i + 1} @@\n+line ${i + 1}\n`).join("");

/** Feeds the chunks until the reader wants no more; how many it took. */
function feed(diff: BoundedDiff, chunks: string[]): number {
  let taken = 0;
  for (const c of chunks) {
    taken++;
    if (!diff.add(c)) break;
  }
  return taken;
}

describe("the bounded review diff", () => {
  it("keeps all of a diff within the limit", () => {
    const a = block("A.cs", 3);
    const b = block("B.cs", 2);
    const diff = new BoundedDiff(10_000);
    expect(feed(diff, [a.slice(0, 50), a.slice(50) + b])).toBe(2);
    expect(diff.text).toBe(a + b);
    expect(diff.truncated).toBe(false);
  });

  it("takes nothing after the first chunk that does not fit, and ends with the last whole file block", () => {
    const a = block("A.cs", 2);
    const b = block("B.cs", 200);
    const c = block("C.cs", 1);
    const limit = a.length + 300;
    // A large chunk of B crosses the limit; the rest of B and all of C would fit on their own.
    const chunks = [a, b.slice(0, 1000), b.slice(1000) + c];
    expect(c.length).toBeLessThan(300);
    const diff = new BoundedDiff(limit);
    expect(feed(diff, chunks)).toBe(2);
    expect(diff.truncated).toBe(true);
    expect(diff.text).toBe(a);
    // A later chunk is refused too.
    expect(diff.add(c)).toBe(false);
    expect(diff.text).toBe(a);
  });

  it("cuts a block that crosses the limit inside a chunk, keeping the whole blocks before it in that chunk", () => {
    const a = block("A.cs", 2);
    const b = block("B.cs", 2);
    const c = block("C.cs", 50);
    const diff = new BoundedDiff(a.length + b.length + 100);
    expect(diff.add(a + b + c)).toBe(false);
    expect(diff.text).toBe(a + b);
    expect(diff.text.endsWith("\n")).toBe(true);
  });

  it("keeps a block that ends exactly at the limit", () => {
    const a = block("A.cs", 2);
    const b = block("B.cs", 2);
    const diff = new BoundedDiff(a.length + b.length);
    expect(diff.add(a + b + block("C.cs", 1))).toBe(false);
    expect(diff.text).toBe(a + b);
  });

  it("is empty when the first block alone is larger than the limit", () => {
    const diff = new BoundedDiff(100);
    expect(diff.add(block("A.cs", 20))).toBe(false);
    expect(diff.text).toBe("");
    expect(diff.truncated).toBe(true);
  });
});

const hasGit = (() => {
  try {
    execFileSync("git", ["--version"], { stdio: "ignore" });
    return true;
  } catch {
    return false;
  }
})();

describe.skipIf(!hasGit)("runGit", () => {
  it("stops Git when the reader wants no more", async () => {
    let chunks = 0;
    const r = await runGit("git", process.cwd(), ["help", "-a"], 30_000, () => {
      chunks++;
      return "stop";
    });
    expect(chunks).toBe(1);
    expect(r.stopped).toBe(true);
  });

  it("says nothing of a stop when the reader took everything", async () => {
    let text = "";
    const r = await runGit("git", process.cwd(), ["--version"], 30_000, (s) => {
      text += s;
    });
    expect(r.code).toBe(0);
    expect(r.stopped).toBeUndefined();
    expect(text).toMatch(/^git version/);
  });
});
