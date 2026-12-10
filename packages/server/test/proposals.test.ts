import { existsSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { compareModels, type Model } from "@codecivitas/core";
import { generateModel } from "@codecivitas/sample";
import { proposalLook } from "../src/proposal-look.js";
import { readSnapshot, snapshotModel, writeSnapshot } from "../src/proposal-snapshot.js";
import { ProposalError, ProposalStore, proposalsPathFor, sameAnalysis } from "../src/proposals.js";
import { copyType, moveType, proposal, removeType, renameType, shop, touchType } from "./proposal-helpers.js";

const home = () => mkdtempSync(join(tmpdir(), "codecivitas-proposals-"));
const SOLUTION = join(tmpdir(), "Shop", "Shop.sln");
const RENAME = proposal([{ op: "rename", target: "Shop.Billing.InvoiceMapper", name: "InvoiceTranslator" }], { title: "Clearer mapper name" });
const at = (minute: number) => new Date(Date.UTC(2026, 10, 26, 10, minute));

describe("proposal store", () => {
  it("keeps proposals per solution, outside the solution, across starts", () => {
    const h = home();
    const store = ProposalStore.open(h, SOLUTION);
    expect(store.path).toBe(proposalsPathFor(h, SOLUTION));
    expect(store.path.startsWith(join(h, "proposals"))).toBe(true);
    const p = store.create(RENAME, shop(), { by: "user" }, at(0));
    expect(p).toMatchObject({ id: 1, state: "draft", proposal: { origin: "user", title: "Clearer mapper name" }, previewOf: { provider: "test", types: 10 } });
    expect(p.preview.steps[0]).toMatchObject({ op: "rename", newName: "InvoiceTranslator" });
    const again = ProposalStore.open(h, SOLUTION);
    expect(again.list().map((x) => x.id)).toEqual([1]);
    expect(again.create(proposal([{ op: "remove", target: "Shop.Legacy.FtpUploader" }]), shop(), { by: "user" }).id).toBe(2);
  });

  it("sets the origin from the author and keeps the agent's name; one draft per same steps", () => {
    const store = ProposalStore.open(home(), SOLUTION);
    const a = store.create({ ...RENAME, origin: "user" }, shop(), { by: "agent", agent: "  Codex\n" });
    expect(a.proposal.origin).toBe("agent");
    expect(a.agent).toBe("Codex");
    expect(a.replaced).toBeUndefined();
    const b = store.create(RENAME, shop(), { by: "agent", agent: "Codex" });
    expect(store.list().map((x) => x.id)).toEqual([b.id]);
    // The draft it replaced is named, so what was said of it (a provider check) goes with it.
    expect(b.replaced).toBe(a.id);
    // The user's own draft with the same steps is a draft of its own.
    expect(store.create(RENAME, shop(), { by: "user" }).replaced).toBeUndefined();
    expect(store.list()).toHaveLength(2);
  });

  it("refuses a proposal with errors and says why, writing nothing", () => {
    const h = home();
    const store = ProposalStore.open(h, SOLUTION);
    expect(() => store.create("rename it", shop(), { by: "user" })).toThrow(ProposalError);
    try {
      store.create(proposal([{ op: "rename", target: "Shop.Nowhere", name: "X" }, { op: "move", target: "Shop.Legacy.TaxCalculator", to: "Shop..Tax" }]), shop(), { by: "user" });
      expect.unreachable();
    } catch (e) {
      expect(e).toBeInstanceOf(ProposalError);
      const err = e as ProposalError;
      expect(err.problems.map((p) => p.code)).toEqual(["unknownTarget", "invalidNamespace"]);
      expect(err.message).toMatch(/^The proposal cannot be used:\nStep 1 \(target\): .*\nStep 2 \(to\): /);
    }
    expect(existsSync(store.path)).toBe(false);
  });

  it("orders a draft: previews it again, fixes the text, keeps a snapshot of the model", async () => {
    const h = home();
    const store = ProposalStore.open(h, SOLUTION);
    const draft = store.create(RENAME, shop(), { by: "user" }, at(0));
    // The model changed before the click: the order rests on the newer one.
    const newer = touchType(shop(), "Shop.Billing.InvoiceMapper");
    newer.source.analyzedAt = "2026-11-26T10:05:00Z";
    const ordered = await store.order(draft.id, newer, {}, at(6));
    expect(ordered.state).toBe("ordered");
    expect(ordered.order).toMatchObject({ at: at(6).toISOString(), sent: 1, model: { analyzedAt: "2026-11-26T10:05:00Z" } });
    expect(ordered.order!.text).toContain("CodeCivitas proposal 1 (1 step, from the user)");
    expect(ordered.order!.text).toContain('"codecivitas/proposal-1"');
    expect(ordered.order!.text).toContain('Rename "Shop.Billing.InvoiceMapper" to "InvoiceTranslator"');
    expect(sameAnalysis(ordered.previewOf, newer)).toBe(true);
    expect(readdirSync(store.snapshots)).toEqual([`${ordered.order!.snapshot}.snapshot.json.gz`]);
    const back = await readSnapshot(store.snapshots, ordered.order!.snapshot);
    expect(back!.types.find((t) => t.name === "InvoiceMapper")!.metrics.loc).toBe(87);
    // A second order of the same model shares the snapshot.
    const other = store.create(proposal([{ op: "remove", target: "Shop.Legacy.FtpUploader" }]), newer, { by: "user" });
    const second = await store.order(other.id, newer, { branch: "cleanup/ftp" });
    expect(second.order!.snapshot).toBe(ordered.order!.snapshot);
    expect(second.order!.text).toContain('"cleanup/ftp"');
    expect(readdirSync(store.snapshots)).toHaveLength(1);
  });

  it("refuses to order what no longer fits the model, and marks the draft stale", async () => {
    const store = ProposalStore.open(home(), SOLUTION);
    const draft = store.create(RENAME, shop(), { by: "user" });
    const gone = removeType(shop(), "Shop.Billing.InvoiceMapper");
    await expect(store.order(draft.id, gone)).rejects.toThrow(/cannot be used/);
    expect(store.get(draft.id)).toMatchObject({ state: "draft", stale: [{ code: "unknownTarget" }] });
    expect(existsSync(store.snapshots)).toBe(false);
    // refresh: a model where it fits again clears it.
    const back = shop();
    back.source.analyzedAt = "2026-11-26T11:00:00Z";
    expect(store.refresh(back)).toEqual([draft.id]);
    expect(store.get(draft.id)!.stale).toBeUndefined();
    await expect(store.order(99, shop())).rejects.toThrow(/no proposal 99/);
  });

  it("accepts open orders after a new analysis: one comparison per snapshot, states follow the verdict", async () => {
    const h = home();
    const store = ProposalStore.open(h, SOLUTION);
    const model = shop();
    const rename = await store.order(store.create(RENAME, model, { by: "user" }).id, model);
    const move = await store.order(store.create(proposal([{ op: "move", target: "Shop.Legacy.TaxCalculator", to: "Shop.Tax" }]), model, { by: "user" }).id, model);
    const later = store.create(proposal([{ op: "remove", target: "Shop.Legacy.FtpUploader" }]), model, { by: "user" });
    // The agent renames; the move is not done yet; the user edits Startup by hand.
    const after = touchType(renameType(model, "Shop.Billing.InvoiceMapper", "InvoiceTranslator"), "Shop.Web.Startup");
    const result = await store.accept(after, {}, at(30));
    expect(result.missing).toEqual([]);
    expect(result.runs.map((r) => [r.proposal.id, r.proposal.state, r.proposal.acceptance!.verdict])).toEqual([
      [rename.id, "accepted", "asPlanned"],
      [move.id, "ordered", "notStarted"],
    ]);
    expect(result.runs[0]!.comparison).toBe(result.runs[1]!.comparison);
    expect(store.get(rename.id)!.acceptance).toMatchObject({ at: at(30).toISOString(), outside: { typeTotal: 1 } });
    expect(store.get(later.id)!.state).toBe("draft");
    // Accepted is final: the snapshot stays while the move still needs it.
    expect(readdirSync(store.snapshots)).toHaveLength(1);
    // The agent copies instead of moving: a deviation, checked again with the next analysis.
    const copied = structuredClone(after);
    copied.types.push(moveType(after, "Shop.Legacy.TaxCalculator", "Shop.Tax").types.find((t) => t.qualifiedName === "Shop.Tax.TaxCalculator")!);
    const second = await store.accept(copied);
    expect(second.runs.map((r) => [r.proposal.id, r.proposal.state])).toEqual([[move.id, "deviates"]]);
    // The user sends it again; then the agent does it properly.
    expect((await store.order(move.id, copied)).state).toBe("ordered");
    expect(store.get(move.id)!.order!.sent).toBe(2);
    const third = await store.accept(moveType(after, "Shop.Legacy.TaxCalculator", "Shop.Tax"));
    expect(third.runs.map((r) => [r.proposal.id, r.proposal.state])).toEqual([[move.id, "accepted"]]);
    // No open order needs the snapshot any more.
    expect(readdirSync(store.snapshots)).toEqual([]);
    // Reopened from the file, the acceptance is still there.
    expect(ProposalStore.open(h, SOLUTION).get(move.id)!.acceptance!.verdict).toBe("asPlanned");
  });

  it("withdraws drafts and orders, cleans up snapshots, and reports a missing snapshot", async () => {
    const store = ProposalStore.open(home(), SOLUTION);
    const model = shop();
    const a = await store.order(store.create(RENAME, model, { by: "user" }).id, model);
    expect(store.withdraw(a.id)).toBe(true);
    expect(store.withdraw(a.id)).toBe(false);
    expect(store.get(a.id)!.state).toBe("withdrawn");
    expect(readdirSync(store.snapshots)).toEqual([]);
    await expect(store.order(a.id, model)).rejects.toThrow(/withdrawn/);
    const b = await store.order(store.create(proposal([{ op: "remove", target: "Shop.Legacy.FtpUploader" }]), model, { by: "user" }).id, model);
    writeFileSync(join(store.snapshots, `${b.order!.snapshot}.snapshot.json.gz`), "broken");
    expect(await store.accept(model)).toEqual({ runs: [], missing: [b.id], reused: [] });
    expect(store.remove(b.id)).toBe(true);
    expect(store.remove(b.id)).toBe(false);
    expect(readdirSync(store.snapshots)).toEqual([]);
  });

  it("reads a broken file as no proposals", () => {
    const h = home();
    const store = ProposalStore.open(h, SOLUTION);
    store.create(RENAME, shop(), { by: "user" });
    writeFileSync(store.path, "{ not json");
    expect(ProposalStore.open(h, SOLUTION).list()).toEqual([]);
    writeFileSync(store.path, JSON.stringify({ schema: "codecivitas.proposals/0.1", nextId: 9, proposals: [{ id: 3, state: "odd" }] }));
    const odd = ProposalStore.open(h, SOLUTION);
    expect(odd.list()).toEqual([]);
    expect(odd.create(RENAME, shop(), { by: "user" }).id).toBe(9);
  });

  it("marks orders read once look gave their text", async () => {
    const store = ProposalStore.open(home(), SOLUTION);
    const model = shop();
    const a = await store.order(store.create(RENAME, model, { by: "user" }).id, model);
    store.create(proposal([{ op: "remove", target: "Shop.Legacy.FtpUploader" }]), model, { by: "agent", agent: "Claude" });
    const first = proposalLook(store.list(), { agent: "Claude" });
    expect(first.delivered).toEqual([a.id]);
    expect(first.lines[0]).toMatch(/^Proposal orders from the user \(1\)/);
    expect(first.lines[1]).toBe(a.order!.text);
    expect(first.lines[2]).toBe('Proposals not ordered yet (1): 2 "Test" (1 step, suggested by Claude, yours). Only the user orders them.');
    expect(store.markRead(first.delivered)).toBe(true);
    expect(store.markRead(first.delivered)).toBe(false);
    const second = proposalLook(store.list());
    expect(second.delivered).toEqual([]);
    expect(second.lines[1]).toBe('Proposal 1 "Clearer mapper name" (1 step): read, waiting for the next analysis.');
    expect(proposalLook(store.list(), { full: true }).lines[1]).toBe(a.order!.text);
    // After a copy instead of a rename: the deviation and the last acceptance.
    await store.accept(copyType(model, "Shop.Billing.InvoiceMapper", "InvoiceTranslator"));
    const third = proposalLook(store.list());
    expect(third.lines[1]).toBe('Proposal 1 "Clearer mapper name" deviates from the plan in the last analysis: Step 1: "InvoiceMapper" is still there; a new type "InvoiceTranslator" was added beside it.');
    expect(third.lines.at(-1)).toMatch(/^Last acceptance, proposal 1 "Clearer mapper name": Deviates from the plan: 0 of 1 step as planned\. Step 1: /);
    expect(proposalLook([]).lines).toEqual([]);
  });
});

describe("proposal store, one acceptance after the other", () => {
  it("lets a newer analysis have the last word when two acceptances overlap", async () => {
    const store = ProposalStore.open(home(), SOLUTION);
    const model = shop();
    const p = await store.order(store.create(RENAME, model, { by: "user" }).id, model);
    const done = renameType(model, "Shop.Billing.InvoiceMapper", "InvoiceTranslator");
    const [a, b] = await Promise.all([store.accept(model, {}, at(10)), store.accept(done, {}, at(11))]);
    expect(a.runs[0]!.proposal.state).toBe("ordered");
    expect(b.runs[0]!.proposal.state).toBe("accepted");
    expect(store.get(p.id)).toMatchObject({ state: "accepted", acceptance: { at: at(11).toISOString() } });
  });
});

describe("snapshot of the model", () => {
  it("compares like the whole model, with members and without member edges, and is much smaller", async () => {
    const before = generateModel({ types: 800, seed: 3 });
    expect(before.memberEdges?.length).toBeGreaterThan(0);
    const top = before.types.filter((t) => !t.outer && !before.types.some((x) => x.outer === t.id)).slice(0, 40);
    // The edits work on a copy without member edges: the comparison does not read them, and copies stay cheap.
    let after: Model = { ...before };
    delete after.memberEdges;
    for (const t of top.slice(0, 10)) after = renameType(after, t.qualifiedName, `${t.name}Renamed`);
    for (const t of top.slice(10, 20)) after = moveType(after, t.qualifiedName, `${t.ns}.Moved`);
    for (const t of top.slice(20, 30)) after = removeType(after, t.qualifiedName);
    for (const t of top.slice(30, 40)) after = touchType(after, t.qualifiedName);
    const slim = snapshotModel(before);
    expect(slim.memberEdges).toBeUndefined();
    const full = compareModels(before, after);
    expect(compareModels(slim, after)).toEqual(full);
    expect(full.counts.types.renamed).toBe(10);
    const dir = home();
    const written = await writeSnapshot(dir, before);
    expect(written.bytes).toBeLessThan(JSON.stringify(before).length / 10);
    expect(compareModels((await readSnapshot(dir, written.key))!, after)).toEqual(full);
    expect(readFileSync(join(dir, `${written.key}.snapshot.json.gz`)).length).toBe(written.bytes);
    // The same model again: the same file.
    expect((await writeSnapshot(dir, structuredClone(before))).key).toBe(written.key);
  }, 30_000);
});
