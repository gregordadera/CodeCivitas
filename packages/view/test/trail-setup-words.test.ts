import { trailSetup } from "@codecivitas/core";
import { afterEach, describe, expect, it } from "vitest";
import { trailSnippetPlace } from "../src/app/trail.js";
import { setLocale } from "../src/i18n/i18n.js";

afterEach(() => setLocale("en"));

const setup = trailSetup({ way: "agent", solutionPath: "C:/src/Shop/Shop.sln", hash: "abc123", home: "C:\\Users\\a", platform: "win32" });

describe("where a footprint snippet goes, in the window's language", () => {
  it("has a place for every snippet and reads in English as the server wrote it", () => {
    expect(setup.snippets.length).toBe(6);
    for (const s of setup.snippets) {
      expect(s.place).toBeDefined();
      expect(trailSnippetPlace(s)).toBe(s.file);
    }
  });

  it("reads in German without English words in brackets", () => {
    setLocale("de");
    const places = setup.snippets.map((s) => trailSnippetPlace(s));
    expect(places[0]).toBe(".mcp.json (der AICB-Eintrag unter mcpServers)");
    expect(places[4]).toBe("opencode.json (der AICB-Eintrag unter mcp)");
    for (const [k, s] of setup.snippets.entries()) {
      expect(places[k]).not.toBe(s.file);
      expect(places[k]).not.toMatch(/\bthe\b|\bentry\b|\bterminal, to\b/);
    }
  });

  it("keeps the server's words for a snippet without a known place", () => {
    setLocale("de");
    expect(trailSnippetPlace({ file: "somewhere new" })).toBe("somewhere new");
    expect(trailSnippetPlace({ file: "somewhere new", place: "later-place" as never })).toBe("somewhere new");
  });
});
