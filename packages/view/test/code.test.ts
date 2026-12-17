import { describe, expect, it } from "vitest";
import { languageOfPath, type MemberRelation, type MemberRelations, type SourceText, type TypeDetails } from "@codecivitas/core";
import {
  anchorLine,
  codeTitle,
  editorLink,
  findMatches,
  floorAt,
  floorsOf,
  markPieces,
  memberHeadline,
  memberKindMark,
  memberKindShort,
  memberLabel,
  memberRows,
  relationsBar,
  readingFloor,
  readingLine,
  shownLine,
  scrollTopFor,
  stepMatch,
  type RelationGroup,
} from "../src/ui/code.js";
import { canHighlight, highlight } from "../src/ui/highlight.js";

const member = (id: string, file: number | null, start: number, end: number, kind: TypeDetails["members"][number]["kind"] = "method") => ({
  id,
  name: id,
  kind,
  access: "public" as const,
  file,
  start,
  end,
  loc: end - start + 1,
});

const details: TypeDetails = {
  id: "t:A",
  qualifiedName: "Shop.A",
  kind: "class",
  access: "public",
  modifiers: ["partial"],
  files: [{ path: "A.cs", start: 3, end: 80 }, { path: "A.Export.cs", start: 1, end: 30 }],
  metrics: { loc: 108, members: 5 },
  members: [member("Late", 0, 60, 70), member("Export", 1, 5, 20), member("Field", 0, 5, 5, "field"), member("Ctor", 0, 8, 14, "constructor"), member("Lost", null, 0, 0)],
  counts: { incoming: 0, outgoing: 0 },
};

describe("members as floors", () => {
  it("orders members by file and line, unknown places last", () => {
    expect(memberRows(details).map((m) => m.id)).toEqual(["Field", "Ctor", "Late", "Export", "Lost"]);
    expect(floorsOf(details, 0).map((m) => m.id)).toEqual(["Field", "Ctor", "Late"]);
    expect(floorsOf(details, 1).map((m) => m.id)).toEqual(["Export"]);
    expect(memberRows(null)).toEqual([]);
  });

  it("keeps the language's own word of a member for its titles, and adds none where the model wrote none", () => {
    const component: TypeDetails = {
      ...details,
      files: [{ path: "order-list.component.ts", start: 4, end: 14 }, { path: "order-list.component.html", start: 1, end: 8 }],
      members: [{ ...member("~template", 1, 1, 8), nativeKind: "template" }, member("open", 0, 11, 13)],
    };
    const rows = memberRows(component);
    expect(rows.find((m) => m.id === "~template")!.nativeKind).toBe("template");
    expect(memberHeadline(rows.find((m) => m.id === "~template")!)).toBe("public template");
    expect("nativeKind" in rows.find((m) => m.id === "open")!).toBe(false);
    expect(memberRows(details).some((m) => "nativeKind" in m)).toBe(false);
  });

  it("finds the member a line belongs to", () => {
    const floors = floorsOf(details, 0);
    expect(floorAt(floors, 3)).toBeNull(); // above the first member
    expect(floorAt(floors, 5)?.id).toBe("Field");
    expect(floorAt(floors, 7)?.id).toBe("Field"); // the blank line below belongs to the member above
    expect(floorAt(floors, 8)?.id).toBe("Ctor");
    expect(floorAt(floors, 30)?.id).toBe("Ctor");
    expect(floorAt(floors, 65)?.id).toBe("Late");
    expect(floorAt(floors, 500)?.id).toBe("Late");
    expect(floorAt([], 10)).toBeNull();
    // Several members on one line: the one that contains the line, not just the last that starts before it.
    const nested = [member("Outer", 0, 10, 40), member("Inner", 0, 12, 14)];
    expect(floorAt(nested, 13)?.id).toBe("Inner");
    expect(floorAt(nested, 20)?.id).toBe("Outer");
  });

  it("names members the way they read in C#", () => {
    expect(memberLabel(".ctor", "constructor", "Repository<T>")).toBe("Repository");
    expect(memberLabel("Finalize", "destructor", "Handle")).toBe("~Handle");
    expect(memberLabel("op_Equality", "operator", "Money")).toBe("operator ==");
    expect(memberLabel("op_Weird", "operator", "Money")).toBe("op_Weird");
    expect(memberLabel("Issue", "method", "InvoiceService")).toBe("Issue");
  });
});

describe("reading position", () => {
  it("reads a third down the view and scrolls a line there", () => {
    // Rows of 18 px, view 540 px high: a third is 180 px = 10 rows.
    expect(readingLine(0, 540, 18, 1, 300)).toBe(11);
    expect(readingLine(18 * 50, 540, 18, 1, 300)).toBe(61);
    expect(readingLine(1e6, 540, 18, 1, 300)).toBe(300);
    expect(readingLine(0, 540, 18, 7, 0)).toBe(7);
    // The head names the line the panel opened while the text stands where the panel put it: a class at line 8 of a
    // short file (it cannot scroll), not the reading line a third down (line 11 here, 23 in a taller panel).
    expect(shownLine(0, 540, 18, 1, 60, 8)).toBe(8);
    expect(shownLine(0, 1260, 18, 1, 60, 8)).toBe(8);
    expect(readingLine(0, 1260, 18, 1, 60)).toBe(24);
    // Out of view, or the user scrolled (no opened line): the reading line.
    expect(shownLine(18 * 50, 540, 18, 1, 300, 8)).toBe(61);
    expect(shownLine(0, 540, 18, 1, 60, null)).toBe(11);
    expect(shownLine(0, 540, 18, 7, 0, 8)).toBe(7);
    const top = scrollTopFor(61, 540, 18, 1);
    expect(readingLine(top, 540, 18, 1, 300)).toBe(61);
    expect(scrollTopFor(2, 540, 18, 1)).toBe(0);
  });
});

describe("search in the code", () => {
  const lines = ["var invoice = Invoice.Create();", "// no match", "invoice.Issue(invoice);"];

  it("finds every match, smart case", () => {
    expect(findMatches(lines, "invoice")).toEqual([
      { row: 0, from: 4, to: 11 },
      { row: 0, from: 14, to: 21 },
      { row: 2, from: 0, to: 7 },
      { row: 2, from: 14, to: 21 },
    ]);
    expect(findMatches(lines, "Invoice")).toEqual([{ row: 0, from: 14, to: 21 }]);
    expect(findMatches(lines, "")).toEqual([]);
    expect(findMatches(["aaaa"], "aa")).toHaveLength(2); // no overlaps
    expect(findMatches(lines, "i", 3)).toHaveLength(3);
  });

  it("steps through the matches, starting at the row in view", () => {
    const matches = findMatches(lines, "invoice");
    expect(stepMatch(matches, -1, 1, 1)).toBe(2);
    expect(stepMatch(matches, -1, -1, 1)).toBe(1);
    expect(stepMatch(matches, -1, 1, 9)).toBe(0);
    expect(stepMatch(matches, 3, 1)).toBe(0);
    expect(stepMatch(matches, 0, -1)).toBe(3);
    expect(stepMatch([], -1, 1)).toBe(-1);
  });

  it("cuts coloured tokens at the matches", () => {
    const tokens = [{ text: "var ", light: "#d73a49" }, { text: "invoice", light: "#24292e" }, { text: " = 1;" }];
    const pieces = markPieces(tokens, [{ from: 2, to: 6, current: false }, { from: 11, to: 13, current: true }]);
    expect(pieces.map((p) => [p.text, p.mark ?? "", p.light ?? ""])).toEqual([
      ["va", "", "#d73a49"],
      ["r ", "match", "#d73a49"],
      ["in", "match", "#24292e"],
      ["voice", "", "#24292e"],
      [" =", "current", ""],
      [" 1;", "", ""],
    ]);
    expect(pieces.map((p) => p.text).join("")).toBe("var invoice = 1;");
    expect(markPieces(tokens, [])).toEqual(tokens);
  });
});

describe("around the panel", () => {
  const source = (patch: Partial<SourceText>): SourceText => ({ path: "src/A.cs", language: "csharp", startLine: 1, text: "a\nb\nc", ...patch });

  it("titles the text with the file and the part shown", () => {
    expect(codeTitle(source({}), "Shop.A")).toEqual({ title: "Shop.A", detail: "" });
    expect(codeTitle(source({ totalLines: 3 }), null)).toEqual({ title: "src/A.cs", detail: "" });
    expect(codeTitle(source({ file: 1, files: 2, startLine: 10, totalLines: 400 }), "Shop.A").detail).toBe("file 2 of 2 · lines 10–12 of 400");
  });

  it("links to VS Code for Windows and Unix paths", () => {
    expect(editorLink("G:\\Work\\Shop\\src\\A.cs", 88)).toBe("vscode://file/G:/Work/Shop/src/A.cs:88");
    expect(editorLink("/home/me/my shop/A#1.cs", 3)).toBe("vscode://file/home/me/my%20shop/A%231.cs:3");
  });

  it("anchors the panel to the building from the facing edge", () => {
    const panel = { left: 600, top: 10, right: 1000, bottom: 700 };
    const screen = { width: 1000, height: 720 };
    expect(anchorLine(panel, { x: 300, y: 400 }, screen)).toEqual({ x1: 600, y1: 400, x2: 300, y2: 400 });
    // Above the panel's reach: the line starts a little inside the corner.
    expect(anchorLine(panel, { x: 300, y: 2 }, screen)).toEqual({ x1: 600, y1: 22, x2: 300, y2: 2 });
    expect(anchorLine(panel, { x: 800, y: 300 }, screen)).toBeNull(); // under the panel
    expect(anchorLine(panel, { x: -5, y: 300 }, screen)).toBeNull(); // off screen
    expect(anchorLine(panel, null, screen)).toBeNull();
    // The panel in the lower half (narrow window): the line leaves from the top edge.
    expect(anchorLine({ left: 8, top: 360, right: 992, bottom: 700 }, { x: 500, y: 200 }, screen)).toEqual({ x1: 500, y1: 360, x2: 500, y2: 200 });
  });
});

describe("highlighting with Shiki", () => {
  it("colours C# in chunks that carry the grammar state on", async () => {
    // A block comment across the chunk border (120 rows) must stay a comment in the second chunk.
    const lines = Array.from({ length: 130 }, (_, k) => `    int x${k} = ${k};`);
    lines[118] = "    /* a comment";
    lines[121] = "       still the comment */";
    const chunks: number[] = [];
    const rows: { text: string; light?: string; dark?: string }[][] = [];
    const job = highlight(lines.join("\n"), "csharp", (first, got) => {
      chunks.push(first);
      got.forEach((r, k) => (rows[first + k] = r));
    });
    expect(await job.done).toBe(true);
    expect(chunks).toEqual([0, 120]);
    expect(rows).toHaveLength(130);
    rows.forEach((r, k) => expect(r.map((t) => t.text).join("")).toBe(lines[k]));
    const keyword = rows[0]!.find((t) => t.text === "int")!;
    const comment = rows[121]!.find((t) => t.text.includes("still"))!;
    expect(keyword.light).toMatch(/^#[0-9a-f]{6}$/i);
    expect(keyword.dark).toMatch(/^#[0-9a-f]{6}$/i);
    expect(comment.light).toBe(rows[118]!.find((t) => t.text.includes("comment"))!.light);
    expect(comment.light).not.toBe(keyword.light);
  });

  it("colours the template of a component as HTML, with the language from its path", async () => {
    const language = languageOfPath("src/app/orders/order-list.component.html");
    expect(canHighlight(language)).toBe(true);
    const lines = ['<ul class="orders">', '  <li (click)="open(order)">{{ order.number }}</li>', "</ul>"];
    const rows: { text: string; light?: string; dark?: string }[][] = [];
    expect(await highlight(lines.join("\n"), language, (first, got) => got.forEach((r, k) => (rows[first + k] = r))).done).toBe(true);
    expect(rows).toHaveLength(3);
    rows.forEach((r, k) => expect(r.map((t) => t.text).join("")).toBe(lines[k]));
    const tag = rows[0]!.find((t) => t.text === "ul")!;
    const text = rows[1]!.find((t) => t.text.includes("order.number"))!;
    expect(tag.light).toMatch(/^#[0-9a-f]{6}$/i);
    expect(tag.dark).toMatch(/^#[0-9a-f]{6}$/i);
    expect(text.light).not.toBe(tag.light);
  });

  it("leaves unknown languages plain and can be cancelled", async () => {
    expect(canHighlight("csharp")).toBe(true);
    expect(canHighlight("text")).toBe(false);
    let calls = 0;
    expect(await highlight("x", "text", () => calls++).done).toBe(false);
    const job = highlight(Array.from({ length: 400 }, () => "int a;").join("\n"), "csharp", () => calls++);
    job.cancel();
    expect(await job.done).toBe(false);
    expect(calls).toBeLessThanOrEqual(1);
  });
});

describe("relationsBar", () => {
  const SERVICE = "t:Shop.Core|Shop.Billing.InvoiceService";
  const rel = (owner: string, name: string, count: number, extra: Partial<MemberRelation> = {}): MemberRelation => ({
    id: `m:${owner}.${name}`,
    type: owner === "InvoiceService" ? SERVICE : `t:x|${owner}`,
    owner,
    name,
    kind: "method",
    access: "public",
    file: 0,
    line: 1,
    edge: "call",
    count,
    ...extra,
  });
  const relations = (callers: MemberRelation[], callees: MemberRelation[], moreUses = 0): MemberRelations => ({
    id: "m:x",
    known: true,
    callers,
    callees,
    moreCallers: moreUses,
    moreCallees: 0,
    moreByGroup: { callers: moreUses > 0 ? { use: moreUses } : {}, callees: {} },
  });
  const labels = (groups: RelationGroup[]) => groups.map((g) => [g.group, g.total, g.chips.map((c) => c.label)]);

  it("names callers with their type, members of the same type by name, and counts above one", () => {
    const bar = relationsBar(relations([rel("InvoiceController", "Post", 2, { uncertain: true })], [rel("InvoiceService", "Export", 1), rel("InvoiceService", ".ctor", 1, { kind: "constructor" })]), SERVICE)!;
    expect(labels(bar.callers)).toEqual([["call", 1, ["InvoiceController.Post ×2"]]]);
    expect(bar.callers[0]!.chips[0]!.title).toBe("InvoiceController.Post calls this · 2× · method · uncertain");
    expect(labels(bar.callees)).toEqual([["call", 2, ["Export", "new InvoiceService"]]]);
    expect(bar.callees[0]!.chips[0]!.title).toBe("calls InvoiceService.Export · 1× · method");
  });

  it("shows at most a few of each group and counts the rest, also those the server left out", () => {
    const many = Array.from({ length: 9 }, (_, k) => rel(`T${k}`, "Run", 9 - k, { edge: "use", kind: "property" }));
    const bar = relationsBar(relations(many, [], 4), SERVICE, 6)!;
    expect(bar.callers).toHaveLength(1);
    expect(bar.callers[0]!.chips).toHaveLength(6);
    expect(bar.callers[0]!.more).toBe(3 + 4);
    expect(bar.callers[0]!.total).toBe(9 + 4);
    expect(bar.callers[0]!.chips[0]!.title).toBe("T0.Run uses this · 9× · property");
  });

  it("tells calls and uses apart: a use is never counted as a call, each group has its own limit, empty groups are left out", () => {
    // EcmaScope A2: "Calls 7" for a member that called 4 and read 3. Most frequent first would have let the uses
    // crowd out the calls; each group keeps its own few.
    const callees = [
      rel("Store", "items", 20, { edge: "use", kind: "property" }),
      rel("Store", "total", 15, { edge: "use", kind: "field" }),
      rel("Store", "tax", 12, { edge: "use", kind: "field" }),
      rel("Cart", "add", 3),
      rel("Cart", "remove", 2),
      rel("Cart", "clear", 1),
      rel("Cart", "save", 1),
    ];
    const bar = relationsBar(relations([], callees), SERVICE, 3)!;
    expect(labels(bar.callees)).toEqual([
      ["call", 4, ["Cart.add ×3", "Cart.remove ×2", "Cart.clear"]],
      ["use", 3, ["Store.items ×20", "Store.total ×15", "Store.tax ×12"]],
    ]);
    expect(bar.callees.map((g) => g.more)).toEqual([1, 0]);
    expect(bar.callers).toEqual([]);
    const subscribed = relationsBar(relations([rel("Bus", "Paid", 1, { edge: "event", kind: "event" })], []), SERVICE)!;
    expect(labels(subscribed.callers)).toEqual([["event", 1, ["Bus.Paid"]]]);
  });

  it("counts what the server left out in the group it belongs to", () => {
    const r: MemberRelations = { ...relations([rel("A", "Run", 2)], [rel("B", "Go", 1)]), moreCallers: 5, moreCallees: 2, moreByGroup: { callers: { use: 5 }, callees: { call: 2 } } };
    const bar = relationsBar(r, SERVICE)!;
    // No use was sent, yet five lie beyond the limit: the group is there, with its count and without chips.
    expect(labels(bar.callers)).toEqual([["call", 1, ["A.Run ×2"]], ["use", 5, []]]);
    expect(labels(bar.callees)).toEqual([["call", 3, ["B.Go"]]]);
  });

  it("is absent when the model knows no relations between members", () => {
    expect(relationsBar(null, SERVICE)).toBeNull();
    expect(relationsBar({ ...relations([], []), known: false }, SERVICE)).toBeNull();
    expect(relationsBar(relations([], []), SERVICE)).toEqual({ callers: [], callees: [] });
  });

  it("titles a related member by the language's own word where the model has one", () => {
    const bar = relationsBar(relations([rel("cart", "useCart", 1, { nativeKind: "function" })], []), SERVICE)!;
    expect(bar.callers[0]!.chips[0]!.title).toBe("cart.useCart calls this · 1× · function");
  });
});

describe("memberKindShort", () => {
  // EcmaScope A2: a free TS function read "method" in the lists while its title said "function".
  it("takes the language's own word first, the short sign of the kind otherwise", () => {
    expect(memberKindShort({ kind: "method", nativeKind: "function" })).toBe("function");
    expect(memberKindShort({ kind: "field", nativeKind: "enum member" })).toBe("enum member");
    expect(memberKindShort({ kind: "method" })).toBe("method");
    expect(memberKindShort({ kind: "constructor" })).toBe("ctor");
  });

  it("marks the language's own word, which may be longer than the column is made for", () => {
    expect(memberKindMark({ kind: "method", nativeKind: "function" })).toEqual({ cls: "kind native", text: "function" });
    expect(memberKindMark({ kind: "method" })).toEqual({ cls: "kind", text: "method" });
  });
});

describe("readingFloor", () => {
  const floor = (id: string, start: number, end: number) => ({ id, name: id, kind: "method" as const, access: "public" as const, file: 0, start, end, loc: end - start + 1 });
  const floors = [floor("A", 10, 21), floor("B", 23, 40)];

  it("keeps a highlighted member as the one being read while its first line is in view", () => {
    // A short type: the reading line (8) lies above the member that was opened.
    expect(readingFloor(floors, 8, { start: 10, end: 21 }, { first: 1, last: 30 })?.id).toBe("A");
    expect(readingFloor(floors, 8, { start: 10, end: 21 }, { first: 5, last: 14 })?.id).toBe("A");
  });

  it("follows the reading line once the highlighted member leaves the view, or without one", () => {
    expect(readingFloor(floors, 30, { start: 10, end: 21 }, { first: 15, last: 60 })?.id).toBe("B");
    expect(readingFloor(floors, 12, { start: 23, end: 40 }, { first: 1, last: 20 })?.id).toBe("A");
    expect(readingFloor(floors, 8, null, { first: 1, last: 30 })).toBeNull();
  });
});
