import { describe, expect, it } from "vitest";
import type { CodeOrder, OrdersInfo, TypeDetails } from "@codecivitas/core";
import { localRows, noteLines, notePreview, noteWays, orderRows, shortName } from "../src/app/notes.js";

const T = "t:Shop.Core|Shop.Billing.InvoiceService";
const order = (id: number, over: Partial<CodeOrder> = {}): CodeOrder => ({
  id,
  action: "add",
  kind: "keep",
  target: T,
  name: "Shop.Billing.InvoiceService",
  file: "src/InvoiceService.cs",
  line: 12,
  reason: "Loaded by name.",
  comment: '/// <ai keep="Loaded by name." />',
  state: "waiting",
  createdAt: "2026-11-26T10:00:00Z",
  changedAt: "2026-11-26T10:00:00Z",
  ...over,
});
const info = (over: Partial<OrdersInfo> = {}): OrdersInfo => ({
  orders: [],
  localNotes: [],
  spelling: { keep: '/// <ai keep="<reason>" />', caution: '/// <ai caution="<reason>" />' },
  notNeeded: [],
  ...over,
});

describe("code notes in the view", () => {
  it("shows the line a note becomes, in the analyser's spelling, and none without it", () => {
    expect(notePreview(info(), "keep", 'Read by "Reports".')).toBe("/// <ai keep=\"Read by 'Reports'.\" />");
    expect(notePreview(info(), "caution", "")).toBe('/// <ai caution="…" />');
    expect(notePreview(info({ spelling: {} }), "keep", "x")).toBeNull();
  });

  it("offers agent and clipboard only with a spelling and a reason; a local note needs only the reason", () => {
    expect(noteWays(info(), "keep", "Read by reports.")).toEqual({ order: true, copy: true, local: true, problem: null });
    expect(noteWays(info({ spelling: {} }), "keep", "Read by reports.")).toMatchObject({ order: false, copy: false, local: true });
    expect(noteWays(info(), "keep", " ")).toMatchObject({ order: false, local: false });
  });

  it("names in the card what is in the code, kept locally and on its way, each with its way out", () => {
    const details = { id: T, notes: [{ kind: "keep", form: "comment", text: "Loaded by name." }, { kind: "keep", form: "attribute", via: "UsedImplicitly" }] } as unknown as TypeDetails;
    const lines = noteLines(
      info({ orders: [order(3, { state: "read" }), order(4, { target: "t:other" })], localNotes: [{ target: T, name: "Shop.Billing.InvoiceService", kind: "caution", reason: "Wire format.", savedAt: "" }] }),
      T,
      details,
      "Codex",
    );
    expect(lines.map((l) => l.text)).toEqual([
      "Kept on purpose: Loaded by name. (note in the code)",
      "Kept on purpose (attribute UsedImplicitly)",
      "Caution: Wire format. (local note, only you)",
      "Order 3 · Keep note: read by Codex",
    ]);
    expect(lines[2]!.remove).toEqual({ label: "Delete local note", local: { target: T, kind: "caution" } });
    expect(lines[3]!.remove).toEqual({ label: "Withdraw order", order: 3 });
    expect(noteLines(info({ orders: [order(5, { state: "confirmed" })] }), T, null, null)[0]!.remove!.label).toBe("Clear from the list");
  });

  it("lists orders for the panel, open ones first, newest first", () => {
    const rows = orderRows(info({ orders: [order(1, { state: "confirmed" }), order(2), order(3, { state: "found", action: "remove", target: "m:Shop.Core|Shop.Billing.InvoiceService.Issue()", name: "Shop.Billing.InvoiceService.Issue" })] }), null);
    expect(rows.map((r) => [r.order.id, r.open])).toEqual([[2, true], [3, false], [1, false]]);
    expect(rows[0]!.title).toBe("2 · Keep · InvoiceService");
    expect(rows[0]!.state).toBe("waiting for your agent");
    expect(rows[1]!.title).toBe("3 · Remove keep · InvoiceService.Issue");
    expect(localRows(info({ localNotes: [{ target: "t:b", name: "B.Zeta", kind: "keep", reason: "x", savedAt: "" }, { target: "t:a", name: "A.Alpha", kind: "keep", reason: "y", savedAt: "" }] })).map((n) => n.short)).toEqual(["Alpha", "Zeta"]);
    expect(shortName("Shop.Repo<T>", "t:x")).toBe("Repo");
  });
});
