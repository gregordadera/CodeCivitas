/**
 * The jump from the user's editor into the city (`codecivitas show src/…/X.cs:42`, `app/editor-jump.ts`): the
 * server flies the window to the building that holds the line and selects it, as an action of the user (origin "tour":
 * applied at once, never the agent's suggestion), and `look` names where in the editor it came from. A path from the
 * other process is checked again; a path outside the solution's folder never selects anything.
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import type { ServerMessage } from "@codecivitas/core";
import { CodeCivitasServer } from "../src/app.js";
import { jumpInputProblem, pathInside } from "../src/app/editor-jump.js";
import { FakeView, shopWorkspace } from "./fixtures.js";

const cleanup: (() => unknown)[] = [];
afterEach(async () => {
  for (const c of cleanup.splice(0).reverse()) await c();
});

const SERVICE = "t:Shop.Core|Shop.Billing.InvoiceService";
const LINE = "t:Shop.Core|Shop.Billing.InvoiceService.Line";

async function opened() {
  const ws = shopWorkspace();
  const app = new CodeCivitasServer({ home: ws.home, openBrowser: false, sources: false });
  cleanup.push(() => app.close());
  // The model names its solution beside it: the folder of the workspace is the solution's.
  await app.open(ws.modelPath);
  return { ws, app };
}

const scenes = (v: FakeView) => v.messages.filter((m): m is ServerMessage & { type: "scene" } => m.type === "scene" && m.origin !== "server");

describe("a jump from the editor", () => {
  it("flies to the innermost type at the line and selects it, as the user's own scene", async () => {
    const { ws, app } = await opened();
    const v = await FakeView.connect(app.url);
    cleanup.push(() => v.close());
    const file = join(ws.dir, "src/Shop.Core/Billing/InvoiceService.cs");

    const inMember = await app.editorJump({ path: file, line: 100 });
    expect(inMember).toMatchObject({ status: "shown", file: "src/Shop.Core/Billing/InvoiceService.cs", line: 100, typeId: SERVICE, member: "Issue", how: "member", window: "flown", durationMs: 300 });
    const scene = scenes(v).at(-1)!;
    // Not "llm": the window applies it at once and never holds it back as a suggestion.
    expect(scene.origin).toBe("tour");
    expect(scene.tour).toBeUndefined();
    expect(scene.scene).toEqual({ select: [SERVICE], camera: { frame: [SERVICE] } });
    expect(app.hub.scene.select).toEqual([SERVICE]);

    // A nested type for its own lines.
    expect(await app.editorJump({ path: file, line: 295 })).toMatchObject({ status: "shown", typeId: LINE, how: "type" });
    // The second file of the partial type answers with its own member.
    expect(await app.editorJump({ path: join(ws.dir, "src/Shop.Core/Billing/InvoiceService.Export.cs"), line: 30 })).toMatchObject({ typeId: SERVICE, member: "Export", how: "member" });
    // A line above every type: the nearest type of the file. No line: the file's first type.
    expect(await app.editorJump({ path: join(ws.dir, "src/Shop.Core/Billing/Invoice.cs"), line: 1 })).toMatchObject({ status: "shown", type: "Shop.Billing.Invoice", how: "nearest" });
    expect(await app.editorJump({ path: file })).toMatchObject({ status: "shown", typeId: SERVICE, how: "file" });
  });

  it("names where in the editor the selection came from in look, while it stays selected", async () => {
    const { ws, app } = await opened();
    const v = await FakeView.connect(app.url);
    cleanup.push(() => v.close());
    await app.editorJump({ path: join(ws.dir, "src/Shop.Core/Billing/InvoiceService.cs"), line: 100 });
    await expect.poll(async () => (await app.look(undefined, { selection: true })).text).toContain("from their editor");
    const look = (await app.look(undefined, { selection: true })).text;
    expect(look).toContain(`Selected: InvoiceService = ${SERVICE}`);
    // Once another building is selected, the line is gone: it was about that selection.
    await app.show({ select: ["Shop.Billing.Invoice"] });
    expect((await app.look(undefined, { selection: true })).text).not.toContain("from their editor");
    expect(look).toMatch(/The user selected Shop\.Billing\.InvoiceService from their editor \d+s ago \(codecivitas show\): src\/Shop\.Core\/Billing\/InvoiceService\.cs:100, in Shop\.Billing\.InvoiceService\.Issue\./);
  });

  it("selects nothing for a path outside the solution's folder, however the model names it", async () => {
    const { ws, app } = await opened();
    const v = await FakeView.connect(app.url);
    cleanup.push(() => v.close());
    const before = scenes(v).length;
    // A sibling folder whose name starts like the solution's, a parent, another root.
    const sibling = `${ws.dir}-other`;
    mkdirSync(join(sibling, "src/Shop.Core/Billing"), { recursive: true });
    writeFileSync(join(sibling, "src/Shop.Core/Billing/InvoiceService.cs"), "");
    expect(await app.editorJump({ path: join(sibling, "src/Shop.Core/Billing/InvoiceService.cs"), line: 100 })).toEqual({ status: "outside" });
    expect(await app.editorJump({ path: join(ws.dir, "..", "src/Shop.Core/Billing/InvoiceService.cs"), line: 100 })).toEqual({ status: "outside" });
    expect(await app.editorJump({ path: join(ws.dir, "src/../../x/src/Shop.Core/Billing/InvoiceService.cs"), line: 100 })).toEqual({ status: "outside" });
    expect(await app.editorJump({ path: ws.dir, line: 1 })).toEqual({ status: "outside" });
    // What another process may write is checked again: relative, control characters, too long, no line number.
    expect(await app.editorJump({ path: "src/Shop.Core/Billing/InvoiceService.cs", line: 100 })).toMatchObject({ status: "refused" });
    expect(await app.editorJump({ path: join(ws.dir, "src/Shop.Core/Billing/Invoice\u001b[2J.cs") })).toMatchObject({ status: "refused" });
    expect(await app.editorJump({ path: join(ws.dir, "x".repeat(5000)) })).toMatchObject({ status: "refused" });
    expect(await app.editorJump({ path: join(ws.dir, "src/Shop.Core/Billing/Invoice.cs"), line: 0 })).toMatchObject({ status: "refused" });
    expect(await app.editorJump({ path: join(ws.dir, "src/Shop.Core/Billing/Invoice.cs"), line: 1.5 })).toMatchObject({ status: "refused" });
    expect(scenes(v).length).toBe(before);
    expect(app.hub.scene.select).toEqual([]);
  });

  it("says when the analysis does not know the file, without selecting by its name alone", async () => {
    const { ws, app } = await opened();
    // InvoiceService.cs again, in another folder of the solution: not the analysed one.
    expect(await app.editorJump({ path: join(ws.dir, "other/Billing/InvoiceService.cs"), line: 100 })).toEqual({ status: "unknown-file", file: "other/Billing/InvoiceService.cs" });
    expect(await app.editorJump({ path: join(ws.dir, "secret.txt"), line: 1 })).toEqual({ status: "unknown-file", file: "secret.txt" });
  });

  it("without a window, shows the place once one connects", async () => {
    const { ws, app } = await opened();
    const result = await app.editorJump({ path: join(ws.dir, "src/Shop.Web/Controllers/InvoiceController.cs"), line: 50 });
    expect(result).toMatchObject({ status: "shown", type: "Shop.Web.Controllers.InvoiceController", window: "opening" });
    // Held by the server already: a window that comes later than the wait still starts with it.
    expect(app.hub.scene.select).toEqual(["t:Shop.Web|Shop.Web.Controllers.InvoiceController"]);
    const v = await FakeView.connect(app.url);
    cleanup.push(() => v.close());
    const scene = await v.next("scene", (m) => m.origin === "tour");
    expect(scene.scene.select).toEqual(["t:Shop.Web|Shop.Web.Controllers.InvoiceController"]);
    await expect.poll(() => app.hub.scene.select).toEqual(["t:Shop.Web|Shop.Web.Controllers.InvoiceController"]);
  });

  it("says when no city stands yet", async () => {
    const ws = shopWorkspace();
    const app = new CodeCivitasServer({ home: ws.home, openBrowser: false, sources: false });
    cleanup.push(() => app.close());
    // The solution opens without its model in the home (way 1: the agent has not written it yet).
    await app.open(ws.slnPath);
    expect(await app.editorJump({ path: join(ws.dir, "src/Shop.Core/Billing/Invoice.cs"), line: 5 })).toEqual({ status: "no-city" });
    expect(await app.editorJump({ path: join(`${ws.dir}-x`, "a.cs"), line: 5 })).toEqual({ status: "outside" });
  });
});

describe("pathInside", () => {
  it("takes a file under the folder on Windows without regard to case or separator", () => {
    expect(pathInside("C:\\Work\\Shop", "c:\\work\\shop\\src\\Cart.cs", "win32")).toBe("src/Cart.cs");
    expect(pathInside("C:\\Work\\Shop\\", "C:/Work/Shop/src/Cart.cs", "win32")).toBe("src/Cart.cs");
    expect(pathInside("\\\\server\\share\\Shop", "\\\\SERVER\\share\\Shop\\a\\b.cs", "win32")).toBe("a/b.cs");
  });

  it("refuses the folder itself, a sibling with the same start, a parent, another drive", () => {
    expect(pathInside("C:\\Work\\Shop", "C:\\Work\\Shop", "win32")).toBeNull();
    expect(pathInside("C:\\Work\\Shop", "C:\\Work\\Shop2\\a.cs", "win32")).toBeNull();
    expect(pathInside("C:\\Work\\Shop", "C:\\Work\\Shop\\..\\a.cs", "win32")).toBeNull();
    expect(pathInside("C:\\Work\\Shop", "D:\\Work\\Shop\\a.cs", "win32")).toBeNull();
    expect(pathInside("C:\\Work\\Shop", "src\\a.cs", "win32")).toBeNull();
    expect(pathInside("C:\\Work\\Shop", "C:\\Work\\Shop\\a.cs:stream", "win32")).toBeNull();
  });

  it("keeps case on Linux and macOS", () => {
    expect(pathInside("/work/shop", "/work/shop/src/Cart.cs", "linux")).toBe("src/Cart.cs");
    expect(pathInside("/work/shop", "/work/Shop/src/Cart.cs", "linux")).toBeNull();
    expect(pathInside("/work/shop", "/work/shop-old/Cart.cs", "linux")).toBeNull();
    expect(pathInside("/work/shop", "/work/shop/../x.cs", "linux")).toBeNull();
  });
});

describe("jumpInputProblem", () => {
  it("takes an absolute path of bounded length and a line number", () => {
    expect(jumpInputProblem({ path: "C:\\a\\b.cs", line: 3 }, "win32")).toBeNull();
    expect(jumpInputProblem({ path: "/a/b.cs" }, "linux")).toBeNull();
    expect(jumpInputProblem({ path: "a/b.cs" }, "linux")).toBe("the path is not absolute");
    expect(jumpInputProblem({ path: 7 }, "linux")).toBe("no path");
    expect(jumpInputProblem({ path: "/a\u2028b" }, "linux")).toBe("the path holds control characters");
    expect(jumpInputProblem({ path: "/a", line: "3" }, "linux")).toBe("the line is not a line number");
    expect(jumpInputProblem({ path: "/a", line: 10_000_001 }, "linux")).toBe("the line is not a line number");
  });
});
