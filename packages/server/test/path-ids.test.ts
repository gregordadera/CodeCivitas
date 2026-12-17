/**
 * A TypeScript model on its own (EcmaScope, IDs in path form): members open by their name, zoning and shared files keep
 * IDs such as `app/(admin)/users/page`, the window shows the source text with `--source`, and the kind the provider
 * wrote (`nativeKind`). The model is a real export of a small monorepo (`core/test/fixtures/ts-shop`).
 */

import { cpSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import type { Model, ServerMessage } from "@codecivitas/core";
import { CodeCivitasServer } from "../src/app.js";
import { bookmarkFileText, readBookmarkText } from "../src/bookmark-file.js";
import { loadSourceDraft } from "../src/local-source.js";
import { ModelStore } from "../src/store.js";
import { simpleName, ZONING_SCHEMA, type ZoningEntry } from "../src/zoning.js";
import { idNamesAbsolutePath, namesAbsolutePath, readZoningText, zoningFileText } from "../src/zoning-file.js";
import { FakeView } from "./fixtures.js";

const FIXTURE = new URL("../../core/test/fixtures/ts-shop/", import.meta.url);
const model = JSON.parse(readFileSync(new URL("shop.model.json", FIXTURE), "utf8")) as Model;

const MODULE = "t:@shop/web|src/orders/order.service";
const PAGE = "t:@shop/web|app/(shop)/page";
const USERS = "t:@shop/web|app/(admin)/users/page";

const cleanup: (() => unknown)[] = [];
afterEach(async () => {
  for (const f of cleanup.splice(0).reverse()) await f();
});

describe("members open by their name", () => {
  const store = new ModelStore(model);

  it("by the full name of the module or type, and as Type.member", () => {
    expect(store.resolveMember("@shop/web|src/orders/order.service#calculateTotal")).toBe("m:@shop/web|src/orders/order.service#calculateTotal");
    expect(store.resolveMember("@shop/web|src/orders/order.service#OrderService.create(static)")).toBe("m:@shop/web|src/orders/order.service#OrderService.create(static)");
    expect(store.resolveMember("@shop/web|app/(shop)/page#ShopPage")).toBe("m:@shop/web|app/(shop)/page#ShopPage");
    expect(store.resolveMember("order.service#calculateTotal")).toBe("m:@shop/web|src/orders/order.service#calculateTotal");
    expect(store.resolveMember("OrderService.create")).toBe("m:@shop/web|src/orders/order.service#OrderService.create(static)");
    expect(store.resolveMember("order.service.calculateTotal")).toBe("m:@shop/web|src/orders/order.service#calculateTotal");
  });

  it("the member search narrows by a module or type named before # or the last dot", () => {
    expect(store.findMembers("order.service#calc").map((h) => h.id)).toEqual(["m:@shop/web|src/orders/order.service#calculateTotal"]);
    expect(store.findMembers("orders/order.service#settings").map((h) => h.id)).toEqual(["m:@shop/web|src/orders/order.service#settings"]);
    expect(store.findMembers("OrderService.create").map((h) => h.id)).toEqual(["m:@shop/web|src/orders/order.service#OrderService.create(static)"]);
  });

  it("the card names a module member by its type's name and its own", () => {
    expect(store.details(PAGE).members.map((m) => m.name)).toEqual(["ShopPage"]);
  });
});

describe("the kind the provider wrote", () => {
  const store = new ModelStore(model);

  it("is in the details of a type and its members", () => {
    expect(store.details(MODULE).nativeKind).toBe("module");
    expect(store.details("t:@shop/ui|src/button#ButtonProps").nativeKind).toBe("type alias");
    expect(store.details(`${MODULE}#Pricing`).nativeKind).toBe("namespace");
    expect(store.details(`${MODULE}#OrderService`).nativeKind).toBeUndefined();
    const members = store.details(MODULE).members;
    expect(members.find((m) => m.name === "calculateTotal")?.nativeKind).toBe("function");
    expect(members.find((m) => m.name === "settings")?.nativeKind).toBe("constant");
  });
});

describe("zoning keeps the name of a file", () => {
  it("takes the last part of a path, not of a file name", () => {
    expect(simpleName("@shop/web|src/orders/order.service")).toBe("order.service");
    expect(simpleName("@shop/web|src/orders/order.service#OrderService")).toBe("OrderService");
    expect(simpleName("@shop/web|app/(admin)/users/page")).toBe("page");
    expect(simpleName("@shop/web|next.config")).toBe("next.config");
    // As before.
    expect(simpleName("Shop.Billing.Repository<T>")).toBe("Repository");
    expect(simpleName("Invoice")).toBe("Invoice");
  });
});

describe("shared files take IDs with relative paths", () => {
  it("refuses real paths of a machine, and lets IDs of Next.js routes through", () => {
    for (const id of [USERS, "t:@shop/web|app/(marketing)/home/page", "t:web|app/[locale]/users/page", "t:web|app/@modal/(.)tmp/page", "m:@shop/web|app/(admin)/users/page#UsersPage"]) {
      expect(namesAbsolutePath(id), id).toBe(false);
    }
    for (const text of ["/Users/ann/shop", "see /home/ann/x", "C:\\Users\\ann", "~/shop", "(/tmp/x)", "\\\\server\\share", "file:///x"]) {
      expect(namesAbsolutePath(text), text).toBe(true);
    }
  });

  it("names every form of a path: what is refused, and what is not (0.3.0: a leading \\ in an ID is refused, chains of .. are not)", () => {
    const refused = {
      "a drive letter": ["C:\\Users\\ann", "d:/work/shop", "see D:\\x"],
      "a network share (UNC)": ["\\\\server\\share\\x", "//server/share/x"],
      "a home folder": ["~/shop", "~\\shop", "$HOME/shop", "${HOME}/shop", "%USERPROFILE%\\shop", "%APPDATA%\\x"],
      "a leading / into a usual folder of the root": ["/home/ann/x", "/Users/ann", "/etc/passwd", "/var/lib/x", "/tmp/x", "/mnt/c/x", "(/opt/x)"],
      "a file URL": ["file:///x"],
    };
    // In every text, IDs and free texts alike.
    for (const [form, texts] of Object.entries(refused)) {
      for (const text of texts) {
        expect(namesAbsolutePath(text), `${form}: ${text}`).toBe(true);
        expect(idNamesAbsolutePath(text), `${form}: ${text}`).toBe(true);
      }
    }
    // A leading \ (the root of the current drive) only in an ID: in a free text it is an escape such as \n or \d+.
    for (const id of ["\\Users\\ann", "\\shop", "(\\x)", "t:web|\\src\\a", "m:@shop/web|\\x#Y", "\\n"]) {
      expect(idNamesAbsolutePath(id), id).toBe(true);
    }
    for (const text of ["splits lines on \\n", "matches \\d+", "\\n", "\\t and \\r\\n", "see \\src\\x.cs", "\\Users\\ann"]) {
      expect(namesAbsolutePath(text), text).toBe(false);
    }
    // Not refused, in an ID either: a leading / into any other folder (also the form of a web route), chains of ..
    // (relative, the same on every machine; C# names linked files outside the project folder so) and a \ inside a
    // relative path. No reader opens a file by such a path from a shared file: sources come from the model, inside the
    // solution folder.
    const passed = {
      "another leading /": ["/src/app", "GET /api/orders"],
      "a chain of ..": ["../../etc/passwd", "..\\..\\x", "../Shared/Link.cs", "..\\Shared\\Link.cs", "t:@shop/web|../shared/page"],
      "a \\ inside a relative path": ["src\\Shop\\Order.cs", ".\\src\\x", "a\\\\b", "t:@shop/web|src\\a"],
    };
    for (const [form, texts] of Object.entries(passed)) {
      for (const text of texts) {
        expect(namesAbsolutePath(text), `${form}: ${text}`).toBe(false);
        expect(idNamesAbsolutePath(text), `${form}: ${text}`).toBe(false);
      }
    }
  });

  it("bookmarks: an ID with a leading \\ is refused, a name with \\n or \\d+ is kept, reading and writing", () => {
    const at = "2026-12-15T10:00:00.000Z";
    const file = (id: string, name = "View") =>
      JSON.stringify({ schema: "codecivitas.bookmarks/0.1", solutionName: "shop", bookmarks: [{ name, select: [id], lens: "relations", focus: null, frame: [id] }] });
    for (const id of ["t:@shop/web|\\Users\\ann\\page", "\\Users\\ann"]) {
      expect(readBookmarkText(file(id), "shop").problem, id).toMatch(/^Bookmark 1 names an absolute path/);
      const written = bookmarkFileText([{ name: "View", select: [id], lens: "relations", focus: null, frame: [id], savedAt: at }], [], "shop");
      expect(written.pathsLeftOut, id).toBe(1);
      expect(written.added, id).toEqual([]);
    }
    for (const name of ["splits lines on \\n", "matches \\d+"]) {
      const read = readBookmarkText(file(USERS, name), "shop");
      expect(read.problem, name).toBeUndefined();
      expect(read.bookmarks?.map((b) => b.name), name).toEqual([name]);
      const written = bookmarkFileText([{ name, select: [USERS], lens: "relations", focus: null, frame: [USERS], savedAt: at }], [], "shop");
      expect(written.pathsLeftOut, name).toBe(0);
      expect(readBookmarkText(written.text, "shop").bookmarks?.map((b) => b.name), name).toEqual([name]);
    }
    // A chain of .. is relative: the file is taken, as before.
    for (const id of ["t:@shop/web|../shared/page", "t:@shop/web|..\\shared\\page"]) {
      const read = readBookmarkText(file(id), "shop");
      expect(read.problem, id).toBeUndefined();
      expect(read.bookmarks?.map((b) => b.select), id).toEqual([[id]]);
    }
  });

  it("zoning: a target with a leading \\ is refused, a reason or agent with \\n or \\d+ is kept, reading and writing", () => {
    const at = "2026-12-15T10:00:00.000Z";
    const entry = (target: string, reason: string, agent = "Claude") => ({ target, name: "page", kind: "class", agent: { form: "post" as const, reason, agent, at } });
    const file = (target: string, reason: string, agent?: string) => JSON.stringify({ schema: ZONING_SCHEMA, solutionName: "shop", entries: [entry(target, reason, agent)] });
    expect(readZoningText(file("t:@shop/web|\\Users\\ann\\page", "a page"), "shop").problem).toMatch(/^Entry 1 names an absolute path/);
    expect(zoningFileText([entry("t:@shop/web|\\Users\\ann\\page", "a page")] as ZoningEntry[], "shop")).toMatchObject({ pathsLeftOut: 1, types: 0 });
    for (const reason of ["splits lines on \\n", "matches \\d+", "the linked file ..\\..\\Shared\\Link.cs and ../Shared/Link.cs"]) {
      const read = readZoningText(file(USERS, reason, "agent \\n"), "shop");
      expect(read.problem, reason).toBeUndefined();
      expect(read.entries?.[0]?.agent, reason).toMatchObject({ reason, agent: "agent \\n" });
      const written = zoningFileText([entry(USERS, reason, "agent \\n")] as ZoningEntry[], "shop");
      expect(written.pathsLeftOut, reason).toBe(0);
      expect(readZoningText(written.text, "shop").entries?.[0]?.agent, reason).toMatchObject({ reason, agent: "agent \\n" });
    }
    // A real path in a reason is still left out when writing, and the file with it is refused when reading.
    expect(readZoningText(file(USERS, "see C:\\work\\shop"), "shop").problem).toMatch(/^Entry 1 names an absolute path/);
    const cleaned = zoningFileText([entry(USERS, "see C:\\work\\shop")] as ZoningEntry[], "shop");
    expect(cleaned.pathsLeftOut).toBe(1);
    expect(readZoningText(cleaned.text, "shop").entries?.[0]?.agent?.reason).toBeUndefined();
  });

  it("a bookmark on app/(admin)/users/page is shared: written into the repository's file and read from it", () => {
    const bookmark = { name: "Users page", select: [USERS], lens: "relations" as const, focus: null, frame: [USERS], savedAt: "2026-12-15T10:00:00.000Z" };
    const file = bookmarkFileText([bookmark], [], "shop");
    expect(file.pathsLeftOut).toBe(0);
    expect(file.added).toEqual(["Users page"]);
    const read = readBookmarkText(file.text, "shop");
    expect(read.problem).toBeUndefined();
    expect(read.bookmarks?.map((b) => b.select)).toEqual([[USERS]]);
  });
});

describe("source text of a TypeScript model with --source", () => {
  it("shows the code of a module, a page and a member, coloured as TypeScript", { timeout: 60_000 }, async () => {
    const base = mkdtempSync(join(tmpdir(), "codecivitas-ts-"));
    cleanup.push(() => rmSync(base, { recursive: true, force: true }));
    cpSync(new URL("project", FIXTURE), join(base, "shop"), { recursive: true });
    cpSync(new URL("shop.model.json", FIXTURE), join(base, "shop.model.json"));
    const app = new CodeCivitasServer({ home: join(base, "home"), openBrowser: false, pollMs: 30 });
    cleanup.push(() => app.close());
    const { url } = await app.open(join(base, "shop.model.json"), { sourceDir: join(base, "shop") });
    const v = await FakeView.connect(url);
    cleanup.push(() => v.close());
    await v.next("model.status", (m) => m.status.state === "ready", 15_000);
    let n = 0;
    const source = async (id: string) => (await v.request({ type: "source.request", requestId: `s${++n}`, id })) as Extract<ServerMessage, { type: "source" }>;
    const page = await source(PAGE);
    expect(page.type).toBe("source");
    expect(page.source.text).toContain("export default function ShopPage()");
    expect(page.source.language).toBe("tsx");
    const member = await source("m:@shop/web|src/orders/order.service#OrderService.create(static)");
    expect(member.source.language).toBe("typescript");
    expect(member.source.text).toContain("static create(): OrderService");
    expect((await source(USERS)).source.text).toContain("UsersPage");
  });
});

describe("a TS or JS file opens in the editor", () => {
  it("as C# files do", () => {
    const root = mkdtempSync(join(tmpdir(), "codecivitas-local-"));
    cleanup.push(() => rmSync(root, { recursive: true, force: true }));
    cpSync(new URL("project", FIXTURE), root, { recursive: true });
    for (const path of ["apps/web/src/orders/order.service.ts", "apps/web/app/(shop)/page.tsx", "apps/web/next.config.js"]) {
      expect(loadSourceDraft({ root, path }).text.length, path).toBeGreaterThan(0);
    }
  });
});
