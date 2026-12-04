import { afterEach, describe, expect, it } from "vitest";
import { mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { loadSourceDraft, saveSourceDraft } from "../src/local-source.js";

const folders: string[] = [];

function source(text: string, path = "Example.cs") {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "codecivitas-source-")));
  folders.push(root);
  writeFileSync(join(root, path), text);
  return { root, path };
}

afterEach(() => {
  for (const root of folders.splice(0)) rmSync(root, { recursive: true, force: true });
});

describe("local source editing", () => {
  it.each(["\n", "\r\n"])("writes the entire file with its original line ending %j and BOM", (eol) => {
    const file = source("\ufeff" + ["using System;", "class Old {}", ""].join(eol));
    const draft = loadSourceDraft(file);
    expect(draft.text).toBe("using System;\nclass Old {}\n");
    saveSourceDraft(file, draft.revision, draft.text.replace("Old", "New"));
    expect(readFileSync(join(file.root, file.path), "utf8")).toBe("\ufeff" + ["using System;", "class New {}", ""].join(eol));
  });

  it("keeps the external version and requires a fresh draft", () => {
    const file = source("class Old {}");
    const draft = loadSourceDraft(file);
    writeFileSync(join(file.root, file.path), "class External {}");
    expect(() => saveSourceDraft(file, draft.revision, "class New {}")).toThrow(expect.objectContaining({ code: "source-conflict" }));
    expect(readFileSync(join(file.root, file.path), "utf8")).toBe("class External {}");
  });

  it("refuses oversized drafts, mixed line endings, and non-source files", () => {
    const file = source("class Old {}");
    const draft = loadSourceDraft(file);
    expect(() => saveSourceDraft(file, draft.revision, "x".repeat(128 * 1024 + 1))).toThrow(expect.objectContaining({ code: "too-large" }));
    expect(() => loadSourceDraft(source("one\r\ntwo\n"))).toThrow(expect.objectContaining({ code: "unsupported-source" }));
    expect(() => loadSourceDraft(source("hello", "sample.txt"))).toThrow(expect.objectContaining({ code: "unsupported-source" }));
  });
});
