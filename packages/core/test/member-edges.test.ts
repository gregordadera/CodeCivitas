/**
 * The compact form of the relations between members (`memberEdgesCompact`, AICB 0.5.530.230): readers turn it into
 * `memberEdges` once, by the positions of the members in the file.
 */

import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  checkModel,
  expandMemberEdges,
  relationsAs,
  withMemberEdges,
  withMemberEdgesSteps,
  type Edge,
  type Member,
  type Model,
} from "../src/index.js";
import { validators } from "./helpers.js";

const members = ["m:A|a()", "m:A|b()", "m:B|c", "m:B|d()"].map((id) => ({ id }) as Member);

const long: Edge[] = [
  { from: "m:A|a()", to: "m:A|b()", kind: "call", count: 1 },
  { from: "m:B|d()", to: "m:B|c", kind: "use", count: 3, generatedCount: 2 },
  { from: "m:A|b()", to: "m:B|d()", kind: "someLaterKind", count: 2 },
];
const compact = { kinds: ["call", "someLaterKind", "use"], rows: [[0, 1, 0, 1], [3, 2, 2, 3, 2], [1, 3, 1, 2]] };

const base = { schema: "codecivitas.model/0.1", source: { provider: "aicb" }, projects: [], types: [], members, edges: [] } as unknown as Model;

describe("expandMemberEdges", () => {
  it("gives the edges of the long form, in the order of the rows, unknown kinds kept", () => {
    const out = expandMemberEdges(compact, members);
    expect(out.dropped).toBe(0);
    expect(out.edges).toEqual(long);
    // The same keys in the same order as the provider writes them.
    expect(JSON.stringify(out.edges)).toBe(JSON.stringify(long));
  });

  it("leaves out and counts rows that are not valid, and never throws", () => {
    const rows = [
      [0, 1, 0, 1],
      [0, 4, 0, 1], // no such member
      [-1, 1, 0, 1],
      [0, 1, 9, 1], // no such kind
      [0, 1, 0, 0], // no count
      [0, 1, 0, 1.5],
      [0, 1, 0],
      [0, 1, 0, 1, 1, 1],
      [0, 1, 0, 1, -1],
      ["0", 1, 0, 1],
      [0, "length", 0, 1],
      null,
      "0,1,0,1",
      [1, 0, 0, 2, 0], // valid: a generated count of 0 is not kept
    ];
    const out = expandMemberEdges({ kinds: ["call"], rows }, members);
    expect(out.edges).toEqual([
      { from: "m:A|a()", to: "m:A|b()", kind: "call", count: 1 },
      { from: "m:A|b()", to: "m:A|a()", kind: "call", count: 2 },
    ]);
    expect(out.dropped).toBe(rows.length - 2);
  });

  it("does not read a form that is none, without members or beyond its limits", () => {
    for (const bad of [null, 1, [], {}, { kinds: ["call"] }, { rows: [] }, { kinds: "call", rows: [] }]) {
      expect(expandMemberEdges(bad, members).edges).toBeNull();
    }
    expect(expandMemberEdges(compact, undefined).edges).toBeNull();
    expect(expandMemberEdges(compact, members, 2)).toMatchObject({ edges: null, problem: "it has more than 2 rows" });
    expect(expandMemberEdges({ kinds: Array.from({ length: 1001 }, (_, i) => `k${i}`), rows: [] }, members).edges).toBeNull();
    // A kind that is no word of sensible length: its rows are not valid.
    expect(expandMemberEdges({ kinds: ["x".repeat(101), 7, ""], rows: [[0, 1, 0, 1], [0, 1, 1, 1], [0, 1, 2, 1]] }, members)).toMatchObject({ edges: [], dropped: 3 });
  });
});

describe("withMemberEdges", () => {
  it("replaces the compact form by memberEdges and leaves the input and a model without it alone", () => {
    const model: Model = { ...base, memberEdgesCompact: compact };
    const out = withMemberEdges(model);
    expect(out.memberEdges).toEqual(long);
    expect("memberEdgesCompact" in out).toBe(false);
    expect(out.warnings).toBeUndefined();
    expect(model.memberEdgesCompact).toBe(compact);
    expect(withMemberEdges(base)).toBe(base);
    expect(withMemberEdges(out)).toBe(out);
  });

  it("reads many rows in steps, the same as at once", () => {
    const many: Model = { ...base, memberEdgesCompact: { kinds: ["call"], rows: Array.from({ length: 45_000 }, (_, i) => [i % 4, (i + 1) % 4, 0, i + 1]) } };
    const steps = withMemberEdgesSteps(many);
    let pauses = 0;
    let r = steps.next();
    for (; !r.done; r = steps.next()) pauses++;
    expect(pauses).toBe(2);
    expect(r.value).toEqual(withMemberEdges(many));
    expect(r.value.memberEdges).toHaveLength(45_000);
  });

  it("keeps memberEdges of a file with both forms", () => {
    const out = withMemberEdges({ ...base, memberEdges: long.slice(0, 1), memberEdgesCompact: compact });
    expect(out.memberEdges).toEqual(long.slice(0, 1));
    expect("memberEdgesCompact" in out).toBe(false);
  });

  it("names the rows left out in the warnings, and has no memberEdges when nothing could be read", () => {
    const partly = withMemberEdges({ ...base, warnings: ["one"], memberEdgesCompact: { kinds: ["call"], rows: [[0, 1, 0, 1], [9, 9, 9, 9]] } });
    expect(partly.memberEdges).toHaveLength(1);
    expect(partly.warnings).toEqual(["one", "1 of 2 relations between members in memberEdgesCompact was not valid and is left out."]);
    const none = withMemberEdges({ ...base, memberEdgesCompact: { kinds: ["call"], rows: [[9, 9, 9, 9]] } });
    expect(none.memberEdges).toBeUndefined();
    expect(none.warnings).toHaveLength(1);
    const broken = withMemberEdges({ ...base, memberEdgesCompact: {} as never });
    expect(broken.memberEdges).toBeUndefined();
    expect(broken.warnings![0]).toContain("were not read");
    // No relations at all is an answer, not "not known".
    expect(withMemberEdges({ ...base, memberEdgesCompact: { kinds: [], rows: [] } }).memberEdges).toEqual([]);
  });
});

describe("the contract", () => {
  const shop = JSON.parse(readFileSync(new URL("../../../schema/examples/shop.model.json", import.meta.url), "utf8")) as Model;

  /** The example with its relations between members in the compact form. */
  function compactShop(): Model {
    const index = new Map(shop.members!.map((m, i) => [m.id, i]));
    const kinds = [...new Set(shop.memberEdges!.map((e) => e.kind))].sort();
    const rows = shop.memberEdges!.map((e) => [index.get(e.from)!, index.get(e.to)!, kinds.indexOf(e.kind), e.count, ...(e.generatedCount ? [e.generatedCount] : [])]);
    const { memberEdges: _memberEdges, ...rest } = shop;
    return { ...rest, memberEdgesCompact: { kinds, rows } };
  }

  it("passes the schema and the conformance check, and comes back as the example's memberEdges", () => {
    const validate = validators().model;
    expect(shop.memberEdges!.length).toBeGreaterThan(0);
    const model = compactShop();
    expect(validate(model), JSON.stringify(validate.errors)).toBe(true);
    expect(validate({ ...model, memberEdgesCompact: { kinds: [], rows: [[0, 1, 0]] } })).toBe(false);
    expect(checkModel(model)).toEqual(checkModel(shop));
    expect(withMemberEdges(model).memberEdges).toEqual(shop.memberEdges);
  });

  it("reports invalid rows and relations without members in the check", () => {
    const model = compactShop();
    model.memberEdgesCompact!.rows.push([0, 100_000, 0, 1]);
    expect(checkModel(model).filter((i) => i.level === "error").map((i) => i.code)).toEqual(["bad-member-edge-row"]);
    const without = { ...compactShop(), members: undefined } as unknown as Model;
    expect(checkModel(without).map((i) => i.code)).toContain("member-edges-without-members");
  });

  it("puts the relations of an include list in one form", () => {
    expect(relationsAs(["members", "memberEdges", "notes"], true)).toEqual(["members", "memberEdgesCompact", "notes"]);
    expect(relationsAs(["members", "memberEdgesCompact"], false)).toEqual(["members", "memberEdges"]);
    expect(relationsAs(["members", "notes"], true)).toEqual(["members", "notes"]);
    expect(relationsAs(["memberEdges", "memberEdgesCompact"], true)).toEqual(["memberEdges", "memberEdgesCompact"]);
  });
});
