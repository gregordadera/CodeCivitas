import { describe, expect, it } from "vitest";
import { checkModel, type Model } from "@codecivitas/core";
import { readJson } from "./helpers.js";

const shop = () => readJson<Model>("schema/examples/shop.model.json");

describe("checkModel", () => {
  it("finds no errors in the shop example", () => {
    expect(checkModel(shop()).filter((i) => i.level === "error")).toEqual([]);
  });

  it("reports duplicate IDs, dangling references and bad spans", () => {
    const m = shop();
    m.types[1]!.id = m.types[0]!.id;
    m.edges.push({ from: "t:nowhere", to: m.types[2]!.id, kind: "use", count: 1 });
    m.types[2]!.files[0]!.end = 1;
    m.members![0]!.file = 5;
    const codes = checkModel(m).map((i) => i.code);
    expect(codes).toContain("duplicate-id");
    expect(codes).toContain("unknown-edge-end");
    expect(codes).toContain("bad-span");
    expect(codes).toContain("bad-file-index");
  });

  it("names the lists a file under the model's schema lacks, instead of failing on them", () => {
    const bare = { schema: "codecivitas.model/0.1", source: { solution: "Shop.sln" } } as unknown as Model;
    expect(checkModel(bare)).toEqual([
      { level: "error", code: "missing-list", at: "/projects", message: 'The model has no list "projects"' },
      { level: "error", code: "missing-list", at: "/types", message: 'The model has no list "types"' },
      { level: "error", code: "missing-list", at: "/edges", message: 'The model has no list "edges"' },
    ]);
    const odd = { ...shop(), members: {} } as unknown as Model;
    expect(checkModel(odd).map((i) => i.message)).toEqual(['"members" of the model is no list']);
  });

  it("requires aggregated edges", () => {
    const m = shop();
    m.edges.push({ ...m.edges[0]! });
    expect(checkModel(m).map((i) => i.code)).toContain("duplicate-edge");
  });
});

describe("checkModel: member edges", () => {
  const post = "m:Shop.Web|Shop.Web.Controllers.InvoiceController.Post(Shop.Billing.Invoice)";
  const issue = "m:Shop.Core|Shop.Billing.InvoiceService.Issue(Shop.Billing.Invoice)";
  const exportM = "m:Shop.Core|Shop.Billing.InvoiceService.Export(System.IO.Stream)";

  it("accepts the member edges of the shop example", () => {
    expect(shop().memberEdges?.length).toBeGreaterThan(0);
    expect(checkModel(shop())).toEqual([]);
  });

  it("needs members, known ends, counts of at least 1 and one edge per (from, to, kind)", () => {
    const m = shop();
    m.memberEdges!.push({ from: "m:nowhere", to: issue, kind: "call", count: 1 });
    m.memberEdges!.push({ from: issue, to: exportM, kind: "use", count: 0 });
    m.memberEdges!.push({ ...m.memberEdges![0]! });
    const codes = checkModel(m).filter((i) => i.level === "error").map((i) => i.code);
    expect(codes).toEqual(["unknown-edge-end", "bad-count", "duplicate-edge"]);

    const bare = shop();
    delete bare.members;
    expect(checkModel(bare).map((i) => i.code)).toContain("member-edges-without-members");
  });

  it("notes a relation across types without a type edge of that kind, and a member calling itself", () => {
    const m = shop();
    m.memberEdges = [
      { from: issue, to: post, kind: "call", count: 1 }, // no call edge from InvoiceService to InvoiceController
      { from: exportM, to: exportM, kind: "call", count: 1 },
    ];
    expect(checkModel(m).map((i) => [i.level, i.code])).toEqual([
      ["warning", "member-edge-without-type-edge"],
      ["warning", "self-edge"],
    ]);
  });
});
