/**
 * Two CodeCivitas on one home: a window started from the command line and the agent's MCP server,
 * or `--new-window`. Each opens its own stores; what one writes must not be lost by the other's next write. Here two
 * store objects stand for the two processes (each holds its own copy in memory, each its own lock handle); the test
 * with real processes is `home-writers-processes.test.ts`.
 */

import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { gzipSync } from "node:zlib";
import { describe, expect, it } from "vitest";
import { BookmarkStore } from "../src/bookmarks.js";
import { fileStamp, HomeFile, LOCK_STALE_MS } from "../src/home-file.js";
import { NoteStore } from "../src/orders.js";
import { ProposalStore } from "../src/proposals.js";
import { SolutionSettings } from "../src/settings.js";
import { TodoStore } from "../src/todos.js";
import { ZoningStore } from "../src/zoning.js";
import { proposal, shop } from "./proposal-helpers.js";

const home = () => mkdtempSync(join(tmpdir(), "codecivitas-writers-"));
const SOLUTION = join(tmpdir(), "Shop", "Shop.sln");
const mark = (name: string) => ({ name, lens: "relations" as const, select: [], frame: [] });

describe("two writers on one home", () => {
  it("keeps the bookmarks of both, and a removal of either", () => {
    const h = home();
    const a = BookmarkStore.open(h, SOLUTION);
    const b = BookmarkStore.open(h, SOLUTION);
    a.save(mark("one"));
    b.save(mark("two"));
    a.save(mark("three"));
    expect(BookmarkStore.open(h, SOLUTION).list().map((x) => x.name)).toEqual(["one", "two", "three"]);
    // Each sees what the other wrote, without a change of its own.
    expect(b.list().map((x) => x.name)).toEqual(["one", "two", "three"]);
    b.remove("one");
    a.save(mark("four"));
    expect(BookmarkStore.open(h, SOLUTION).list().map((x) => x.name)).toEqual(["two", "three", "four"]);
  });

  it("numbers the to-dos of both without giving a number twice", () => {
    const h = home();
    const a = TodoStore.open(h, SOLUTION);
    const b = TodoStore.open(h, SOLUTION);
    const x = a.save({ target: "T:A", kind: "review" }, "A");
    const y = b.save({ target: "T:B", kind: "test" }, "B");
    const z = a.save({ target: "T:C", kind: "later" }, "C");
    expect([x.id, y.id, z.id]).toEqual([1, 2, 3]);
    b.setDone(1, true);
    expect(TodoStore.open(h, SOLUTION).list().map((t) => [t.id, t.done])).toEqual([[1, true], [2, false], [3, false]]);
  });

  it("keeps the orders and local notes of both", () => {
    const h = home();
    const a = NoteStore.open(h, SOLUTION);
    const b = NoteStore.open(h, SOLUTION);
    const target = { name: "Shop.A", file: "A.cs", line: 3 };
    const o1 = a.create({ action: "add", kind: "keep", target: "T:A", reason: "Called by reflection from the plugin host." }, target, "// keep");
    const o2 = b.create({ action: "add", kind: "caution", target: "T:B", reason: "The tax rules depend on this order." }, { ...target, name: "Shop.B" }, "// caution");
    expect(o2.id).toBe(o1.id + 1);
    a.saveLocal({ target: "T:C", kind: "keep", reason: "Kept for the migration next quarter." }, "Shop.C");
    const fresh = NoteStore.open(h, SOLUTION);
    expect(fresh.orders().map((o) => o.target)).toEqual(["T:A", "T:B"]);
    expect(fresh.localNotes().map((n) => n.target)).toEqual(["T:C"]);
  });

  it("keeps the zoning of both, also inside a batch", () => {
    const h = home();
    const a = ZoningStore.open(h, SOLUTION);
    const b = ZoningStore.open(h, SOLUTION);
    const t = (id: string) => ({ id, name: `Shop.${id}`, kind: "class" as const });
    a.set(t("A"), { by: "user" }, { place: "square" });
    b.batch(() => {
      b.set(t("B"), { by: "agent", agent: "Codex" }, { place: "edge" });
      b.set(t("C"), { by: "agent", agent: "Codex" }, { place: "edge" });
    });
    a.set(t("D"), { by: "user" }, { place: "edge" });
    expect(ZoningStore.open(h, SOLUTION).list().map((e) => e.target)).toEqual(["A", "B", "C", "D"]);
  });

  it("merges the proposals of both by number: new ones, changes and removals", () => {
    const h = home();
    const a = ProposalStore.open(h, SOLUTION);
    const b = ProposalStore.open(h, SOLUTION);
    const model = shop();
    const p1 = a.create(proposal([{ op: "rename", target: "Shop.Billing.InvoiceMapper", name: "InvoiceTranslator" }], { title: "One" }), model, { by: "user" });
    // b had not seen p1: it takes it in before it gives its own a number.
    const p2 = b.create(proposal([{ op: "remove", target: "Shop.Legacy.FtpUploader" }], { title: "Two" }), model, { by: "agent", agent: "Codex" });
    expect([p1.id, p2.id]).toEqual([1, 2]);
    expect(a.list().map((p) => p.id)).toEqual([1, 2]);
    // a withdraws its own, b removes it from the list later: the removal wins, the other proposal stays.
    a.withdraw(1);
    expect(b.get(1)?.state).toBe("withdrawn");
    b.remove(1);
    const p3 = a.create(proposal([{ op: "rename", target: "Shop.Billing.InvoiceMapper", name: "InvoiceText" }], { title: "Three" }), model, { by: "user" });
    expect(p3.id).toBe(3);
    expect(ProposalStore.open(h, SOLUTION).list().map((p) => [p.id, p.state])).toEqual([[2, "draft"], [3, "draft"]]);
  });

  it("keeps an order read that the other side read, though reading changes no time", async () => {
    const h = home();
    const a = ProposalStore.open(h, SOLUTION);
    const b = ProposalStore.open(h, SOLUTION);
    const model = shop();
    const p = a.create(proposal([{ op: "rename", target: "Shop.Billing.InvoiceMapper", name: "InvoiceTranslator" }]), model, { by: "user" });
    await a.order(p.id, model);
    expect(b.unreadOrders()).toBe(1);
    a.markRead([p.id]);
    expect(b.unreadOrders()).toBe(0);
    b.create(proposal([{ op: "remove", target: "Shop.Legacy.FtpUploader" }]), model, { by: "agent" });
    expect(ProposalStore.open(h, SOLUTION).unreadOrders()).toBe(0);
  });

  it("leaves a young snapshot of the other side, and collects its own at once", async () => {
    const h = home();
    const a = ProposalStore.open(h, SOLUTION);
    const b = ProposalStore.open(h, SOLUTION);
    const model = shop();
    // b orders and withdraws: its own snapshot goes at once.
    const p = b.create(proposal([{ op: "remove", target: "Shop.Legacy.FtpUploader" }]), model, { by: "user" });
    await b.order(p.id, model);
    b.withdraw(p.id);
    expect(readdirSync(b.snapshots)).toEqual([]);
    // A snapshot another CodeCivitas wrote a moment ago, its order not yet in the file: a's collection leaves it.
    mkdirSync(a.snapshots, { recursive: true });
    writeFileSync(join(a.snapshots, "0123456789abcdef.snapshot.json.gz"), gzipSync("{}"));
    const q = a.create(proposal([{ op: "rename", target: "Shop.Billing.InvoiceMapper", name: "InvoiceTranslator" }]), model, { by: "user" });
    await a.order(q.id, model);
    a.withdraw(q.id);
    expect(readdirSync(a.snapshots)).toEqual(["0123456789abcdef.snapshot.json.gz"]);
  });

  it("keeps what it holds while the file is there but cannot be read", () => {
    const h = home();
    const a = BookmarkStore.open(h, SOLUTION);
    a.save(mark("one"));
    rmSync(a.path);
    mkdirSync(a.path);
    expect(a.list().map((x) => x.name)).toEqual(["one"]);
    rmSync(a.path, { recursive: true });
    a.save(mark("two"));
    expect(BookmarkStore.open(h, SOLUTION).list().map((x) => x.name)).toEqual(["one", "two"]);
  });

  it("keeps the layer direction one set, and reads what the other set", () => {
    const h = home();
    const a = SolutionSettings.open(h, SOLUTION);
    const b = SolutionSettings.open(h, SOLUTION);
    expect(a.layerStyle).toBe("auto");
    expect(a.setLayerStyle("clean")).toBe(true);
    expect(b.layerStyle).toBe("clean");
    expect(b.setLayerStyle("clean")).toBe(false);
    // A field of another version stays.
    const file = JSON.parse(readFileSync(a.path, "utf8")) as Record<string, unknown>;
    writeFileSync(a.path, JSON.stringify({ ...file, later: { kept: true } }));
    expect(b.setLayerStyle("classic")).toBe(true);
    expect(JSON.parse(readFileSync(a.path, "utf8"))).toMatchObject({ layerStyle: "classic", later: { kept: true } });
    expect(a.layerStyle).toBe("classic");
  });
});

describe("the home file", () => {
  it("writes atomically under a name of its own and sees another writer by the stamp", () => {
    const h = home();
    const path = join(h, "x", "file.json");
    const f = new HomeFile(path);
    expect(f.read()).toBeNull();
    expect(f.changed()).toBe(false);
    f.write("one");
    expect(f.changed()).toBe(false);
    const other = new HomeFile(path);
    other.write("two");
    expect(f.changed()).toBe(true);
    expect(f.read()).toBe("two");
    expect(f.changed()).toBe(false);
    expect(fileStamp(path)).not.toBeNull();
    // No temp file and no lock stays behind.
    f.locked(() => f.write("three"));
    expect(existsSync(`${path}.lock`)).toBe(false);
  });

  it("takes over a lock whose process is gone or that is too old", () => {
    const h = home();
    const path = join(h, "file.json");
    const f = new HomeFile(path);
    // A pid that does not run.
    writeFileSync(`${path}.lock`, "999999999 2026-11-27T00:00:00.000Z\n");
    expect(f.locked(() => 1)).toBe(1);
    expect(f.unlocked).toBe(0);
    // This process holds it through another handle (alive), and old enough to be stale.
    writeFileSync(`${path}.lock`, `${process.pid} x\n`);
    const old = new Date(Date.now() - LOCK_STALE_MS - 1000);
    utimesSync(`${path}.lock`, old, old);
    expect(f.locked(() => 2)).toBe(2);
    expect(existsSync(`${path}.lock`)).toBe(false);
  });

  it("lets go only of its own lock: one taken over meanwhile stays", () => {
    const h = home();
    const path = join(h, "file.json");
    const f = new HomeFile(path);
    f.locked(() => {
      // Another process took the lock over (it judged this one stale) and holds it now.
      writeFileSync(`${path}.lock`, "4242 other x\n");
    });
    expect(readFileSync(`${path}.lock`, "utf8")).toBe("4242 other x\n");
  });
});
