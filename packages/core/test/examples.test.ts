/**
 * The examples of `schema/examples/` as a whole: each one is valid, says nothing a check finds wrong, and gives a
 * city; the example of the reference provider is what the provider writes today; and a model of another provider,
 * with fields, kinds and analyses this code does not know, is still read.
 */

import { spawnSync } from "node:child_process";
import { mkdtempSync, readdirSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { buildCity, checkConformance, checkModel, deriveHttpLinks, httpCallsOf, NodeKind, withMemberEdges, type Model } from "../src/index.js";
import { readJson, validators } from "./helpers.js";

const root = fileURLToPath(new URL("../../../", import.meta.url));
const examples = readdirSync(join(root, "schema", "examples")).sort();
const models = examples.filter((f) => f.endsWith(".model.json"));
const { model: validModel } = validators();
const buildings = (model: Model): number => {
  const { city } = buildCity(model);
  let n = 0;
  for (let i = 0; i < city.nodeCount; i++) if (city.kind[i] === NodeKind.Building) n++;
  return n;
};

describe("the examples", () => {
  it("cover what a provider is likely to start from", () => {
    for (const needed of [
      "minimal.model.json",
      "basic-relations.model.json",
      "members.model.json",
      "compact-edges.model.json",
      "custom-provider.model.json",
      "http-backend.model.json",
      "http-frontend.model.json",
      "rename.proposal.json",
      "move.proposal.json",
      "split.proposal.json",
      "refactoring.proposal.json",
      "relations.scene.json",
      "impact.scene.json",
    ]) {
      expect(examples).toContain(needed);
    }
  });

  for (const file of models) {
    it(`${file} passes the schema and the checks, and gives a city`, () => {
      const model = readJson<Model>(`schema/examples/${file}`);
      expect(validModel(model), JSON.stringify(validModel.errors)).toBe(true);
      expect(checkModel(model).filter((i) => i.level === "error")).toEqual([]);
      expect(checkConformance(model).filter((i) => i.level === "error")).toEqual([]);
      // Every type of an analysed project is a building.
      expect(buildings(withMemberEdges(model))).toBe(model.types.length);
    });
  }

  it("the newer examples say nothing a check warns about", () => {
    for (const file of ["minimal", "basic-relations", "members", "compact-edges", "custom-provider", "http-backend", "http-frontend"]) {
      const model = readJson<Model>(`schema/examples/${file}.model.json`);
      expect(checkConformance(model).filter((i) => i.level !== "info"), file).toEqual([]);
    }
  });
});

describe("the minimal model", () => {
  const minimal = () => readJson<Model>("schema/examples/minimal.model.json");

  it("holds only what the schema requires", () => {
    const model = minimal() as unknown as Record<string, any>;
    const schema = readJson<Record<string, any>>("schema/model-0.1.schema.json");
    expect(Object.keys(model).sort()).toEqual([...schema.required].sort());
    expect(Object.keys(model.source).sort()).toEqual([...schema.properties.source.required].sort());
    for (const p of model.projects) expect(Object.keys(p).sort()).toEqual([...schema.$defs.project.required].sort());
    for (const t of model.types) expect(Object.keys(t).sort()).toEqual([...schema.$defs.type.required].sort());
    for (const e of model.edges) expect(Object.keys(e).sort()).toEqual([...schema.$defs.edge.required].sort());
    // Taking any required field away makes it invalid: the list is not longer than needed.
    for (const key of schema.$defs.type.required) {
      const broken = minimal() as unknown as Record<string, any>;
      delete broken.types[0][key];
      expect(validModel(broken), key).toBe(false);
    }
  });

  it("gives a small city one can read: a building per type and relations between them", () => {
    const model = minimal();
    const built = buildCity(model);
    expect(buildings(model)).toBe(3);
    expect(built.derived.model.skipped).toEqual({ projects: 0, types: 0, members: 0, edges: 0 });
    expect(model.edges.length).toBeGreaterThanOrEqual(1);
    expect(checkConformance(model)).toEqual([]);
  });
});

describe("the two forms of the relations between members", () => {
  it("say the same in members.model.json and compact-edges.model.json", () => {
    const long = readJson<Model>("schema/examples/members.model.json");
    const compact = readJson<Model>("schema/examples/compact-edges.model.json");
    expect(compact.memberEdges).toBeUndefined();
    const read = withMemberEdges(compact);
    const key = (e: { from: string; to: string; kind: string; count: number }) => `${e.from}|${e.to}|${e.kind}|${e.count}`;
    expect((read.memberEdges ?? []).map(key).sort()).toEqual((long.memberEdges ?? []).map(key).sort());
    expect(compact.members).toEqual(long.members);
    // The compact form is the smaller file.
    expect(JSON.stringify(compact.memberEdgesCompact).length).toBeLessThan(JSON.stringify(long.memberEdges).length / 3);
  });
});

describe("the reference provider", () => {
  const dir = join(root, "examples", "reference-provider");
  const run = (args: string[]) => spawnSync(process.execPath, [join(dir, "provider.mjs"), ...args], { cwd: dir, encoding: "utf8" });

  it("writes the example custom-provider.model.json, byte for byte", () => {
    const out = join(mkdtempSync(join(tmpdir(), "codecivitas-reference-")), "library.model.json");
    const r = run(["sample", "--out", out, "--include", "members,memberEdges,httpCalls", "--at", "2026-12-13T12:00:00Z"]);
    expect(r.stderr).toBe("");
    expect(r.status).toBe(0);
    const committed = readFileSync(join(root, "schema", "examples", "custom-provider.model.json"), "utf8").replace(/\r\n/g, "\n");
    expect(readFileSync(out, "utf8")).toBe(committed);
    // Its answer is the answer of export_model, and says what the file holds.
    const answer = JSON.parse(r.stdout);
    const model = JSON.parse(committed) as Model;
    expect(answer).toMatchObject({ schema: "codecivitas.model/0.1", revision: model.source.revision, counts: model.source.counts, parts: ["members", "memberEdges", "httpCalls"] });
    expect(checkConformance(model, { result: answer }).filter((i) => i.level !== "info")).toEqual([]);
  });

  it("writes the same relations in the compact form, and the same model twice", () => {
    const tmp = mkdtempSync(join(tmpdir(), "codecivitas-reference-"));
    const a = join(tmp, "a.model.json");
    const b = join(tmp, "b.model.json");
    expect(run(["sample", "--out", a, "--include", "memberEdgesCompact", "--at", "2026-12-13T12:00:00Z"]).status).toBe(0);
    expect(run(["sample", "--out", b, "--include", "memberEdgesCompact", "--at", "2026-12-13T12:00:00Z"]).status).toBe(0);
    expect(readFileSync(a, "utf8")).toBe(readFileSync(b, "utf8"));
    const compact = JSON.parse(readFileSync(a, "utf8")) as Model;
    expect(validModel(compact), JSON.stringify(validModel.errors)).toBe(true);
    expect(checkConformance(compact).filter((i) => i.level !== "info")).toEqual([]);
    const long = readJson<Model>("schema/examples/custom-provider.model.json");
    const key = (e: { from: string; to: string; kind: string; count: number }) => `${e.from}|${e.to}|${e.kind}|${e.count}`;
    expect((withMemberEdges(compact).memberEdges ?? []).map(key).sort()).toEqual((long.memberEdges ?? []).map(key).sort());
  });

  it("writes the outgoing HTTP calls of the sample as the analysis httpCalls, and none unasked", () => {
    const model = readJson<Model>("schema/examples/custom-provider.model.json");
    expect(model.source.parts).toContain("httpCalls");
    const list = httpCallsOf(model)!;
    expect(list.total).toBe(3);
    expect(list.capped).toBe(false);
    // What is constant is a verb and a path, with the placeholder as the code writes it; what is not is source text.
    expect(list.calls.map((c) => [c.client, c.verb, c.path ?? null, c.pathExpression ?? null])).toEqual([
      ["fetch", "GET", "/api/books/${title}", null],
      ["fetch", "POST", "/api/reservations", null],
      ["fetch", "GET", null, "link"],
    ]);
    // Every call names a member and a type the model holds, a relative file and a line.
    const members = new Set((model.members ?? []).map((m) => m.id));
    const types = new Set(model.types.map((t) => t.id));
    for (const c of list.calls) {
      expect(members.has(c.member!), c.member).toBe(true);
      expect(types.has(c.type!), c.type).toBe(true);
      expect(c.file).toBe("packages/library/src/remote/BookFinder.js");
      expect(c.line).toBeGreaterThan(0);
    }
    expect(model.analyses?.httpCalls?.limits?.length).toBeGreaterThan(0);
    // The provider knows no service: with no routes on the other side nothing is derived, which is "not examined".
    expect(deriveHttpLinks(model, model)).toBeNull();

    // Without the part the analysis is absent (nobody looked), not empty; without members a call names no member.
    const tmp = mkdtempSync(join(tmpdir(), "codecivitas-reference-"));
    const without = join(tmp, "without.model.json");
    expect(run(["sample", "--out", without, "--include", "members"]).status).toBe(0);
    expect((JSON.parse(readFileSync(without, "utf8")) as Model).analyses).toBeUndefined();
    const alone = join(tmp, "alone.model.json");
    expect(run(["sample", "--out", alone, "--include", "httpCalls"]).status).toBe(0);
    const only = JSON.parse(readFileSync(alone, "utf8")) as Model;
    expect(only.members).toBeUndefined();
    expect(only.analyses?.httpCalls?.items?.every((c) => c.member === undefined && c.type !== undefined)).toBe(true);
    expect(validModel(only), JSON.stringify(validModel.errors)).toBe(true);
    expect(checkConformance(only).filter((i) => i.level !== "info")).toEqual([]);
  });

  it("refuses a part it does not know in the words of the contract, and writes no members unasked", () => {
    const tmp = mkdtempSync(join(tmpdir(), "codecivitas-reference-"));
    const refused = run(["sample", "--out", join(tmp, "x.model.json"), "--include", "members,usage,effects"]);
    expect(refused.status).toBe(2);
    expect(refused.stderr.trim()).toBe("Unknown include value(s): usage, effects");
    const plain = join(tmp, "plain.model.json");
    expect(run(["sample", "--out", plain]).status).toBe(0);
    const model = JSON.parse(readFileSync(plain, "utf8")) as Model;
    expect(model.members).toBeUndefined();
    expect(model.memberEdges).toBeUndefined();
    expect(model.source.parts).toEqual([]);
    expect(validModel(model)).toBe(true);
  });
});

describe("a model of another provider", () => {
  /** What a newer or foreign provider may add within 0.1: nothing of it is known to this code. */
  const foreign = (): Model => {
    const model = readJson<Model>("schema/examples/members.model.json") as unknown as Record<string, any>;
    model["x-vendor"] = { build: 7 };
    model.futureList = [1, 2, 3];
    model.source.provider = "someone-else";
    model.source.parts = ["members", "memberEdges", "ownership"];
    model.projects[0].language = "kotlin";
    model.projects[0].ownerTeam = "billing";
    model.types[0].nativeKind = "object";
    model.types[0].modifiers = ["companion"];
    model.types[0].metrics.halstead = 12;
    model.types[0]["x-owner"] = "team-a";
    model.members[0].nativeKind = "extension function";
    model.edges.push({ from: model.types[0].id, to: model.types[2].id, kind: "annotate", count: 2, weight: 0.5 });
    // An analysis nobody knows, and a known one in a newer version with a field of its own.
    model.analyses = { ownership: { version: 1, teams: 3 }, tests: { version: 99, somethingNew: true } };
    return model as unknown as Model;
  };

  it("is valid: unknown fields, an unknown relation kind, an unknown analysis and an unknown part are no errors", () => {
    const model = foreign();
    expect(validModel(model), JSON.stringify(validModel.errors)).toBe(true);
    expect(checkModel(model).filter((i) => i.level === "error")).toEqual([]);
    const found = checkConformance(model);
    expect(found.filter((i) => i.level === "error")).toEqual([]);
    // What it does not know it names as information, so that an author sees a typo.
    expect(found.filter((i) => i.level === "info").map((i) => i.code).sort()).toEqual(["other-analysis", "other-edge-kind", "other-part"]);
  });

  it("gives the same city as the model without them", () => {
    expect(buildings(withMemberEdges(foreign()))).toBe(6);
    const built = buildCity(foreign());
    expect(built.derived.model.skipped).toEqual({ projects: 0, types: 0, members: 0, edges: 0 });
  });

  it("is refused where the format is closed on purpose: a kind of type or member, an access level", () => {
    for (const change of [
      (m: any) => (m.types[0].kind = "trait"),
      (m: any) => (m.members[0].kind = "function"),
      (m: any) => (m.types[0].access = "package"),
    ]) {
      const model = foreign() as any;
      change(model);
      expect(validModel(model)).toBe(false);
    }
  });

  it("is still valid in the oldest form of 0.1: without counts, parts, members or analyses", () => {
    const model = readJson<Model>("schema/examples/basic-relations.model.json") as unknown as Record<string, any>;
    model.source = { provider: "old", solution: "orders" };
    for (const p of model.projects) delete p.language;
    expect(validModel(model)).toBe(true);
    expect(checkConformance(model as unknown as Model)).toEqual([]);
  });
});
