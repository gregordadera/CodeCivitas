// `files.request`: the solution as folders and files, from the model the city was built from,
// made anew when a new model arrives.
import { writeFileSync } from "node:fs";
import { afterEach, describe, expect, it } from "vitest";
import { FileTreeKind, fileTreePath, fileTreeRows, NodeKind } from "@codecivitas/core";
import { CodeCivitasServer } from "../src/app.js";
import { FakeView, shopWorkspace } from "./fixtures.js";

const servers: CodeCivitasServer[] = [];
const views: FakeView[] = [];

afterEach(async () => {
  views.splice(0).forEach((v) => v.close());
  await Promise.all(servers.splice(0).map((s) => s.close()));
});

describe("the file tree of the open solution", () => {
  it("lists every building under its files, and is made anew with a new model", async () => {
    const ws = shopWorkspace();
    const app = new CodeCivitasServer({ home: ws.home, openBrowser: false, ackTimeoutMs: 1500, pollMs: 50 });
    servers.push(app);
    const opened = await app.open(ws.modelPath);
    const v = await FakeView.connect(opened.url);
    views.push(v);
    const city = (await v.next("city")).city;

    const answer = await v.request({ type: "files.request", requestId: "f1" });
    if (answer.type !== "files") throw new Error(answer.type);
    const rows = fileTreeRows(answer.tree);
    const typeIds = new Set(rows.filter((r) => r.kind === FileTreeKind.Type).map((r) => r.id));
    const labels = city.strings;
    const kinds = Buffer.from(city.columns.kind, "base64");
    const idRefs = new Uint32Array(Uint8Array.from(Buffer.from(city.columns.idRef, "base64")).buffer);
    let buildings = 0;
    for (let i = 0; i < city.nodeCount; i++) {
      if (kinds[i] !== NodeKind.Building) continue;
      buildings++;
      expect(typeIds.has(labels[idRefs[i]!]!)).toBe(true);
    }
    expect(answer.tree.types).toBe(buildings);
    // The partial service stands under both of its files; the projects are the roots, by their own folders.
    const service = rows.filter((r) => r.kind === FileTreeKind.Type && r.id === "t:Shop.Core|Shop.Billing.InvoiceService");
    expect(service.map((r) => fileTreePath(rows, r.parent))).toEqual(["src/Shop.Core/Billing/InvoiceService.cs", "src/Shop.Core/Billing/InvoiceService.Export.cs"]);
    expect(service.map((r) => r.file)).toEqual([0, 1]);
    expect(rows.filter((r) => r.parent === -1).map((r) => [r.kind, r.name])).toEqual([
      [FileTreeKind.SolutionFolder, "src"],
      [FileTreeKind.SolutionFolder, "tests"],
    ]);
    expect(rows.filter((r) => r.kind === FileTreeKind.Project && rows[r.parent]!.name === "src").map((r) => [r.name, r.dir])).toEqual([
      ["Shop.Core", "src/Shop.Core"],
      ["Shop.Reports", "src/Shop.Reports"],
      ["Shop.Web", "src/Shop.Web"],
    ]);

    // Asked again: the same tree. A new model: a new tree.
    const again = await v.request({ type: "files.request", requestId: "f2" });
    expect(again).toEqual({ ...answer, requestId: "f2" });
    ws.model.types.find((t) => t.id === "t:Shop.Core|Shop.Billing.InvoiceService")!.files[1]!.path = "src/Shop.Core/Billing/Export/InvoiceExport.cs";
    writeFileSync(ws.modelPath, JSON.stringify(ws.model));
    await v.next("city", () => v.messages.filter((m) => m.type === "city").length >= 2);
    const fresh = await v.request({ type: "files.request", requestId: "f3" });
    if (fresh.type !== "files") throw new Error(fresh.type);
    const freshRows = fileTreeRows(fresh.tree);
    const moved = freshRows.filter((r) => r.kind === FileTreeKind.Type && r.id === "t:Shop.Core|Shop.Billing.InvoiceService");
    expect(moved.map((r) => fileTreePath(freshRows, r.parent))).toEqual(["src/Shop.Core/Billing/Export/InvoiceExport.cs", "src/Shop.Core/Billing/InvoiceService.cs"]);
  });

  it("says that no model is shown before one is", async () => {
    const ws = shopWorkspace();
    const app = new CodeCivitasServer({ home: ws.home, openBrowser: false, ackTimeoutMs: 1500, pollMs: 50 });
    servers.push(app);
    const opened = await app.open(ws.slnPath);
    const v = await FakeView.connect(opened.url);
    views.push(v);
    expect(await v.request({ type: "files.request", requestId: "f1" })).toMatchObject({ type: "error", requestId: "f1", code: "no-model" });
  });
});
