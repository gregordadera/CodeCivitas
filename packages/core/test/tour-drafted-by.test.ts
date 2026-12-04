/**
 * The author of a draft a person reviewed: a review names the reviewer as `author` and keeps the
 * author before it in `draftedBy`, one line like `author`. The traps:
 * - A tour reviewed before the field existed names its reviewer as author: that is no draft author.
 * - The same name twice is one person: no `draftedBy`.
 * - A save without the check keeps both names; a reader that does not know the field leaves it out.
 */
import { describe, expect, it } from "vitest";
import { checkTourFile, draftAuthorFor, orderedTour, readTour, savedByPerson, type Tour } from "../src/index.js";
import { readJson, validators } from "./helpers.js";

const EXAMPLE = readJson("schema/examples/shop-onboarding.tour.json") as Record<string, unknown>;
const now = new Date("2026-11-28T10:00:00Z");
/** The example as an agent's draft. */
const draft = (author: string | undefined = "Codex"): Tour => {
  const t = readTour(structuredClone(EXAMPLE)).tour!;
  const { author: _a, ...rest } = t;
  return { ...rest, origin: "agent", ...(author ? { author } : {}) };
};

describe("draftedBy: the author of the reviewed draft", () => {
  it("moves the author of the draft to draftedBy when a person reviews it, in the file's field order", () => {
    const saved = savedByPerson(draft(), { reviewed: true, author: "Jane Doe", now });
    expect(saved).toMatchObject({ origin: "reviewed", author: "Jane Doe", draftedBy: "Codex" });
    expect(Object.keys(saved)).toEqual(["schema", "title", "lang", "level", "origin", "author", "draftedBy", "createdAt", "updatedAt", "stations"]);
    const json = JSON.parse(JSON.stringify(saved));
    const valid = validators().tour;
    expect(valid(json), JSON.stringify(valid.errors)).toBe(true);
    expect(readTour(json).tour).toEqual(saved);
  });

  it("keeps it through later reviews and saves without the check, and never doubles a name", () => {
    const first = savedByPerson(draft(), { reviewed: true, author: "Jane", now });
    expect(savedByPerson(first, { reviewed: true, author: "Max", now })).toMatchObject({ author: "Max", draftedBy: "Codex" });
    const unchecked = savedByPerson(first, { reviewed: false, now });
    expect(unchecked).toMatchObject({ origin: "agent", author: "Jane", draftedBy: "Codex" });
    expect(savedByPerson(unchecked, { reviewed: true, author: "Max", now })).toMatchObject({ origin: "reviewed", author: "Max", draftedBy: "Codex" });
    // The reviewer wrote the draft: one name. Empty name: "user".
    expect(savedByPerson(draft("Jane"), { reviewed: true, author: "jane", now })).not.toHaveProperty("draftedBy");
    expect(savedByPerson(draft(), { reviewed: true, author: "  ", now })).toMatchObject({ author: "user", draftedBy: "Codex" });
    // The reviewer named back as the draft author: no draft author either.
    expect(savedByPerson(first, { reviewed: true, author: "codex", now })).not.toHaveProperty("draftedBy");
    // Nobody to keep: no author, or a file reviewed before the field existed.
    expect(savedByPerson(draft(""), { reviewed: true, author: "Jane", now })).not.toHaveProperty("draftedBy");
    const old = readTour(structuredClone(EXAMPLE)).tour!;
    expect(old).toMatchObject({ origin: "reviewed", author: "Shop team" });
    expect(savedByPerson(old, { reviewed: true, author: "Jane", now })).not.toHaveProperty("draftedBy");
  });

  it("names the draft author as the server keeps it", () => {
    expect(draftAuthorFor({ origin: "agent", author: "Codex" }, "Jane")).toBe("Codex");
    expect(draftAuthorFor({ origin: "generated", author: "CodeCivitas" }, "Jane")).toBe("CodeCivitas");
    expect(draftAuthorFor({ origin: "reviewed", author: "Ada" }, "Jane")).toBeNull();
    expect(draftAuthorFor({ origin: "reviewed", author: "Ada", draftedBy: "Codex" }, "Jane")).toBe("Codex");
    expect(draftAuthorFor({ origin: "agent", author: "Codex" }, "CODEX")).toBeNull();
    expect(draftAuthorFor({ origin: "agent" }, "Jane")).toBeNull();
  });

  it("reads it as foreign data: one line, cut, and left out when empty or not text", () => {
    const raw = { ...structuredClone(EXAMPLE), draftedBy: `  Co\ndex ${"x".repeat(200)}` };
    const t = readTour(raw).tour!;
    expect(t.draftedBy).toMatch(/^Co dex x+/);
    expect(t.draftedBy!.length).toBeLessThanOrEqual(80);
    expect(readTour({ ...structuredClone(EXAMPLE), draftedBy: "   " }).tour).not.toHaveProperty("draftedBy");
    expect(readTour({ ...structuredClone(EXAMPLE), draftedBy: 7 }).tour).not.toHaveProperty("draftedBy");
    // The file order keeps it after the author, and a tour without it has no such key.
    expect(Object.keys(orderedTour(t))).toContain("draftedBy");
    expect(Object.keys(orderedTour(draft()))).not.toContain("draftedBy");
  });

  it("is named by the check of a tour file, with origin and author", () => {
    const saved = savedByPerson(draft(), { reviewed: true, author: "Jane", now });
    expect(checkTourFile("shop", { tour: saved, problems: [] }, null)).toMatchObject({ origin: "reviewed", author: "Jane", draftedBy: "Codex" });
    const plain = checkTourFile("shop", { tour: draft(""), problems: [] }, null);
    expect(plain.origin).toBe("agent");
    expect(plain).not.toHaveProperty("author");
    expect(plain).not.toHaveProperty("draftedBy");
    expect(checkTourFile("bad", { tour: null, problems: ["No station can play."] }, null)).not.toHaveProperty("origin");
  });
});
