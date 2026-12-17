/**
 * The schemas of the two files a repository brings (`schema/zoning-0.1.schema.json`, `schema/bookmarks-0.1.schema.json`)
 * against the code that writes and reads them: what the export writes is valid, the words and limits of the schemas are
 * those of the code, and what a schema refuses the reader does not take either.
 */

import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { Ajv2020 } from "ajv/dist/2020.js";
import addFormats from "ajv-formats";
import { describe, expect, it } from "vitest";
import {
  BOOKMARK_NAME_MAX,
  BOOKMARKS_MAX,
  EDGE_KINDS,
  FOCUS_DEPTH_MAX,
  FOCUS_DIRECTIONS,
  FOCUS_RESTS,
  HEALTH_VIEWS,
  LENS_METRICS,
  LENSES,
  PATH_MODES,
  TYPE_KINDS,
  ZONE_PLACES,
  ZONE_RINGS,
  ZONING_FORM_KEYS,
  type Bookmark,
} from "@codecivitas/core";
import { bookmarkFileText, BOOKMARKS_SCHEMA, readBookmarkText, readZoningText, zoningFileText, ZONING_SCHEMA, type ZoningEntry } from "../src/index.js";
import { ZONING_ID_MAX, ZONING_MAX, ZONING_REASON_MAX } from "../src/zoning.js";

const root = fileURLToPath(new URL("../../../", import.meta.url));
const json = (relative: string) => JSON.parse(readFileSync(root + relative, "utf8")) as Record<string, any>;
const ajv = new Ajv2020({ allErrors: true, strict: true, allowUnionTypes: true });
(addFormats as unknown as (a: Ajv2020) => void)(ajv);
const zoningSchema = json("schema/zoning-0.1.schema.json");
const bookmarksSchema = json("schema/bookmarks-0.1.schema.json");
const zoning = ajv.compile(zoningSchema);
const bookmarks = ajv.compile(bookmarksSchema);
const errorsOf = (validate: typeof zoning, data: unknown): string[] => (validate(data) ? [] : (validate.errors ?? []).map((e) => `${e.instancePath} ${e.keyword}`));

const at = "2026-12-01T10:00:00.000Z";
const entries: ZoningEntry[] = [
  { target: "t:Shop.Core|Shop.Billing.InvoiceService", name: "Shop.Billing.InvoiceService", kind: "class", user: { form: "station", place: "square", reason: "The way in to billing.", at } },
  { target: "t:Shop.Core|Shop.Billing.Invoice", name: "Shop.Billing.Invoice", kind: "record", agent: { keep: true, agent: "Agent", at }, user: { place: "edge", at } },
  { target: "~n:p:Shop.Core|Shop.Billing", name: "Billing", kind: "district", agent: { ring: "core", reason: "What the shop is about.", agent: "Agent", at } },
];
const own: Bookmark[] = [
  { name: "Billing and its neighbours", select: ["t:Shop.Core|Shop.Billing.InvoiceService"], lens: "relations", focus: { direction: "both", depth: 2, kinds: ["call", "inject"], rest: "dim" }, frame: ["t:Shop.Core|Shop.Billing.InvoiceService"], savedAt: at },
  { name: "Layers", select: [], lens: "layers", metric: "layer", focus: null, frame: [], savedAt: at },
  { name: "Health", select: [], lens: "health", healthView: "coverage", focus: null, frame: [], savedAt: at },
  { name: "Path", select: ["t:Shop.Core|Shop.Billing.Invoice"], lens: "path", path: "gate", focus: null, frame: [], savedAt: at },
];

describe("the zoning file of a repository against its schema", () => {
  it("is valid as the export writes it, and the reader takes all of it", () => {
    const written = zoningFileText(entries, "Shop");
    const data = JSON.parse(written.text);
    expect(errorsOf(zoning, data)).toEqual([]);
    expect(data.schema).toBe(ZONING_SCHEMA);
    expect(zoningSchema.properties.schema.const).toBe(ZONING_SCHEMA);
    const read = readZoningText(written.text, "Shop");
    expect(read.problem).toBeUndefined();
    expect(read.entries).toHaveLength(entries.length);
  });

  it("is valid in the example of the repository", () => {
    expect(errorsOf(zoning, json("examples/ColorMixer.SelectionLab/.codecivitas/zoning.json"))).toEqual([]);
  });

  it("uses the words and limits of the code", () => {
    const layer = zoningSchema.$defs.layer.properties;
    expect(layer.form.enum).toEqual([...ZONING_FORM_KEYS]);
    expect(layer.place.enum).toEqual([...ZONE_PLACES]);
    expect(layer.ring.enum).toEqual([...ZONE_RINGS]);
    expect(layer.reason.maxLength).toBe(ZONING_REASON_MAX);
    const entry = zoningSchema.$defs.entry.properties;
    expect(entry.kind.enum).toEqual([...TYPE_KINDS, "district"]);
    expect(entry.target.maxLength).toBe(ZONING_ID_MAX);
    expect(entry.name.maxLength).toBe(ZONING_ID_MAX);
    expect(zoningSchema.properties.entries.maxItems).toBe(ZONING_MAX);
  });

  it("refuses what the reader leaves aside or skips", () => {
    const file = (over: Record<string, unknown>, entry: Record<string, unknown> = {}) => ({ schema: ZONING_SCHEMA, entries: [{ target: "t:A|A.B", name: "A.B", kind: "class", user: { form: "hall", at }, ...entry }], ...over });
    expect(errorsOf(zoning, file({}))).toEqual([]);
    // The path of a solution: the file of the home, not one for a repository.
    const withPath = file({ solution: "C:/work/Shop.sln" });
    expect(errorsOf(zoning, withPath)).not.toEqual([]);
    expect(readZoningText(JSON.stringify(withPath)).problem).toBeDefined();
    // An entry no author says anything in: skipped by the reader.
    for (const entry of [{ user: undefined }, { user: { at } }, { kind: "module" }, { target: "" }]) {
      const data = file({}, entry);
      expect(errorsOf(zoning, data), JSON.stringify(entry)).not.toEqual([]);
      const read = readZoningText(JSON.stringify(data));
      expect(read.entries ?? [], JSON.stringify(entry)).toEqual([]);
    }
    expect(errorsOf(zoning, file({}, { user: { form: "castle", at } }))).not.toEqual([]);
    expect(errorsOf(zoning, file({}, { user: { form: "hall", at: "yesterday" } }))).not.toEqual([]);
    expect(errorsOf(zoning, file({}, { lost: true }))).not.toEqual([]);
  });
});

describe("the bookmark file of a repository against its schema", () => {
  it("is valid as the export writes it, and the reader takes all of it", () => {
    const written = bookmarkFileText(own, [], "Shop");
    const data = JSON.parse(written.text);
    expect(errorsOf(bookmarks, data)).toEqual([]);
    expect(data.schema).toBe(BOOKMARKS_SCHEMA);
    expect(bookmarksSchema.properties.schema.const).toBe(BOOKMARKS_SCHEMA);
    const read = readBookmarkText(written.text, "Shop");
    expect(read.problem).toBeUndefined();
    expect(read.bookmarks?.map((b) => b.name)).toEqual(own.map((b) => b.name));
    expect(read.skipped).toBe(0);
  });

  it("is valid in the example of the repository", () => {
    expect(errorsOf(bookmarks, json("examples/ColorMixer.SelectionLab/.codecivitas/bookmarks.json"))).toEqual([]);
  });

  it("uses the words and limits of the code, which are those of a scene", () => {
    const b = bookmarksSchema.$defs.bookmark.properties;
    expect(b.lens.enum).toEqual([...LENSES]);
    expect(b.metric.enum).toEqual([...LENS_METRICS]);
    expect(b.path.enum).toEqual([...PATH_MODES]);
    expect(b.healthView.enum).toEqual([...HEALTH_VIEWS]);
    expect(b.name.maxLength).toBe(BOOKMARK_NAME_MAX);
    expect(bookmarksSchema.properties.bookmarks.maxItems).toBe(BOOKMARKS_MAX);
    const focus = b.focus.oneOf[1].properties;
    expect(focus.direction.enum).toEqual([...FOCUS_DIRECTIONS]);
    expect(focus.rest.enum).toEqual([...FOCUS_RESTS]);
    expect(focus.depth.maximum).toBe(FOCUS_DEPTH_MAX);
    expect(focus.kinds.items.enum).toEqual([...EDGE_KINDS]);
    const scene = json("schema/scene-0.1.schema.json");
    expect([...b.lens.enum].sort()).toEqual([...scene.properties.lens.enum].sort());
  });

  it("refuses what the reader leaves aside or skips", () => {
    const file = (bookmark: Record<string, unknown>, over: Record<string, unknown> = {}) => ({ schema: BOOKMARKS_SCHEMA, bookmarks: [{ name: "A view", lens: "overview", ...bookmark }], ...over });
    expect(errorsOf(bookmarks, file({}))).toEqual([]);
    expect(readBookmarkText(JSON.stringify(file({}))).bookmarks).toHaveLength(1);
    const withPath = file({}, { solution: "C:/work/Shop.sln" });
    expect(errorsOf(bookmarks, withPath)).not.toEqual([]);
    expect(readBookmarkText(JSON.stringify(withPath)).problem).toBeDefined();
    for (const bookmark of [{ name: "" }, { lens: "x-ray" }, { focus: { direction: "up", depth: 1, rest: "dim" } }, { focus: { direction: "in", depth: 9, rest: "dim" } }, { select: Array.from({ length: 51 }, (_, i) => `t:A|A.B${i}`) }]) {
      const data = file(bookmark);
      expect(errorsOf(bookmarks, data), JSON.stringify(bookmark).slice(0, 60)).not.toEqual([]);
      expect(readBookmarkText(JSON.stringify(data)).bookmarks ?? [], JSON.stringify(bookmark).slice(0, 60)).toEqual([]);
    }
  });
});
