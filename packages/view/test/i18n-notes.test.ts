import { describe, expect, it } from "vitest";
import {
  NOTE_REASON_MAX,
  ORDER_SENTENCE,
  orderStateText as coreOrderStateText,
  reasonProblem as coreReasonProblem,
  type CodeOrder,
  type MemberRelation,
  type OrderState,
  type OrdersInfo,
  type SourceText,
  type TodoItem,
} from "@codecivitas/core";
import { allMessages, placeholders, setLocale, withLocale } from "../src/i18n/i18n.js";
import { orderSentence, orderStateText, reasonProblem } from "../src/i18n/core/orders.js";
import { NOTE_KIND_NAMES, NOTE_PROMPTS, orderRows } from "../src/app/notes.js";
import {
  TODO_KIND_HINTS,
  TODO_KIND_NAMES,
  TODO_LIST_SENTENCE,
  todoListSentence,
  todoRequest,
} from "../src/app/todos.js";
import "../src/ui/code-panel.js";
import "../src/ui/search-box.js";
import {
  accessWord,
  codeTitle,
  MEMBER_KIND_SHORT,
  memberKindShort,
  memberTitle,
  relationGroupLabel,
  relationSideLabel,
  relationsBar,
  sourceProblemText,
} from "../src/ui/code.js";

const STATES: OrderState[] = ["waiting", "read", "found", "confirmed", "notSeen"];
const order = (over: Partial<CodeOrder> = {}): CodeOrder => ({
  id: 7,
  action: "add",
  kind: "keep",
  target: "m:Shop.Billing.InvoiceService.Issue",
  name: "Shop.Billing.InvoiceService.Issue",
  file: "src/InvoiceService.cs",
  line: 12,
  reason: "Loaded by name",
  comment: "// KEEP: Loaded by name",
  state: "waiting",
  createdAt: "2026-11-27T10:00:00Z",
  changedAt: "2026-11-27T10:00:00Z",
  ...over,
});
const todo = (over: Partial<TodoItem> = {}): TodoItem => ({ id: 1, target: "t:x|Shop.A", name: "Shop.A", kind: "refactor", text: "", done: false, createdAt: "", changedAt: "", ...over });

describe("orders: core's texts in the window", () => {
  it("are core's own words in English", () => {
    for (const state of STATES) {
      for (const action of ["add", "remove"] as const) {
        const o = order({ state, action });
        expect(orderStateText(o, "Codex")).toBe(coreOrderStateText(o, "Codex"));
        expect(orderStateText(o, null)).toBe(coreOrderStateText(o, null));
      }
    }
    expect(orderSentence()).toBe(ORDER_SENTENCE);
    expect(reasonProblem("")).toBe(coreReasonProblem(""));
    expect(reasonProblem("fine")).toBeNull();
  });

  it("speak German", () => {
    withLocale("de", () => {
      expect(orderSentence()).toBe("Bitte führe meine offenen CodeCivitas-Aufträge aus (codecivitas_look listet sie).");
      expect(orderStateText(order(), "Codex")).toBe("wartet auf Codex");
      expect(orderStateText(order(), null)).toBe("wartet auf deinen Agenten");
      expect(orderStateText(order({ state: "found", action: "remove" }), null)).toBe("Zeile aus der Datei verschwunden, noch nicht analysiert");
      expect(orderStateText(order({ state: "confirmed" }), null)).toBe("von der Analyse bestätigt");
      expect(reasonProblem("")).toBe("Sag in einem Satz, wer oder was ihn benutzt.");
      expect(reasonProblem("x".repeat(NOTE_REASON_MAX + 1))).toMatch(/^Höchstens \d+ Zeichen\.$/);
      expect(reasonProblem("passt")).toBeNull();
    });
  });

  it("are marked in pseudo", () => {
    setLocale("en", { pseudo: true });
    try {
      expect(orderSentence()).toBe(`⁅${ORDER_SENTENCE}⁆`);
      expect(orderStateText(order(), null)).toBe(`⁅${coreOrderStateText(order(), null)}⁆`);
    } finally {
      setLocale("en");
    }
  });
});

describe("notes and to-dos in German", () => {
  it("names the kinds and follows the language back", () => {
    withLocale("de", () => {
      expect(NOTE_KIND_NAMES).toEqual({ keep: "Behalten", caution: "Vorsicht" });
      expect(NOTE_PROMPTS.keep).toMatch(/^Wer oder was benutzt ihn\?/);
      expect(TODO_KIND_NAMES).toEqual({ refactor: "Umbauen", review: "Prüfen", test: "Testen", later: "Später" });
      expect(Object.values(TODO_KIND_HINTS).every((h) => h !== "")).toBe(true);
    });
    expect(NOTE_KIND_NAMES.keep).toBe("Keep");
    expect(TODO_KIND_NAMES.later).toBe("Later");
  });

  it("titles the rows of orders", () => {
    const info: OrdersInfo = { orders: [order(), order({ id: 8, action: "remove", kind: "caution", state: "confirmed" })], localNotes: [], spelling: {}, notNeeded: [] };
    withLocale("de", () => {
      const rows = orderRows(info, null);
      expect(rows.map((r) => r.title)).toEqual(["7 · Behalten · InvoiceService.Issue", "8 · „Vorsicht“ entfernen · InvoiceService.Issue"]);
      expect(rows[0]!.state).toBe("wartet auf deinen Agenten");
    });
  });

  it("asks the agent in the language of the window, the constant stays English", () => {
    const english = TODO_LIST_SENTENCE;
    withLocale("de", () => {
      expect(todoRequest(todo())).toBe("Bitte baue Shop.A um.");
      expect(todoRequest(todo({ kind: "test", text: "Randfälle" }))).toBe("Bitte schreib Tests für Shop.A: Randfälle");
      expect(todoRequest(todo({ kind: "later" }))).toBe("Bitte sieh dir Shop.A an.");
      expect(todoListSentence()).not.toBe(english);
    });
    expect(TODO_LIST_SENTENCE).toBe(english);
    expect(todoListSentence()).toBe(english);
    expect(todoRequest(todo({ kind: "review", text: "Locks" }))).toBe("Please review Shop.A: Locks");
  });
});

describe("the code panel in German", () => {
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
  const source = (patch: Partial<SourceText>): SourceText => ({ path: "src/A.cs", language: "csharp", startLine: 1, text: "a\nb\nc", ...patch });

  it("names what a member is", () => {
    withLocale("de", () => {
      expect(memberTitle({ access: "public", kind: "method" })).toBe("Methode · public");
      expect(memberTitle({ access: "protectedInternal", kind: "constructor" }, true)).toBe("Konstruktor · protected internal");
      expect(accessWord("privateProtected")).toBe("private protected");
      expect(MEMBER_KIND_SHORT.constructor).toBe("Konstr.");
    });
    expect(memberTitle({ access: "public", kind: "constructor" })).toBe("public constructor");
    expect(memberTitle({ access: "public", kind: "constructor" }, true)).toBe("public ctor");
    expect(memberTitle({ access: "privateProtected", kind: "field" })).toBe("private protected field");
    expect(MEMBER_KIND_SHORT.constructor).toBe("ctor");
  });

  it("says callers, callees and the part of the file", () => {
    withLocale("de", () => {
      const bar = relationsBar({ id: "m:x", known: true, callers: [rel("InvoiceController", "Post", 1200, { uncertain: true })], callees: [rel("Bus", "Paid", 1, { edge: "event", kind: "event" })], moreCallers: 0, moreCallees: 0, moreByGroup: { callers: {}, callees: {} } }, SERVICE)!;
      expect(bar.callers[0]!.chips[0]!.title).toBe("InvoiceController.Post ruft diesen Member auf · 1.200× · Methode · unsicher");
      expect(bar.callees[0]!.chips[0]!.title).toBe("abonniert Bus.Paid · 1× · Ereignis");
      expect(codeTitle(source({ file: 1, files: 2, startLine: 10, totalLines: 4000 }), "Shop.A").detail).toBe("Datei 2 von 2 · Zeilen 10–12 von 4.000");
    });
  });

  it("says calls and uses apart in the labels of the relations bar", () => {
    const labels = (incoming: boolean) => (["call", "use", "event"] as const).map((group) => relationGroupLabel({ group, total: 4 }, incoming));
    withLocale("de", () => {
      expect(labels(true)).toEqual(["Aufgerufen von 4", "Benutzt von 4", "Abonniert von 4"]);
      expect(labels(false)).toEqual(["Ruft 4 auf", "Benutzt 4", "Abonniert 4"]);
      expect([relationSideLabel(true), relationSideLabel(false)]).toEqual(["Aufgerufen oder benutzt von", "Ruft auf oder benutzt"]);
    });
    expect(labels(true)).toEqual(["Called by 4", "Used by 4", "Subscribed to by 4"]);
    expect(labels(false)).toEqual(["Calls 4", "Uses 4", "Subscribes to 4"]);
    expect([relationSideLabel(true), relationSideLabel(false)]).toEqual(["Called or used by", "Calls or uses"]);
  });

  it("signs a member by the language's own word in both languages, a C# member as before", () => {
    withLocale("de", () => {
      expect(memberKindShort({ kind: "method", nativeKind: "function" })).toBe("function");
      expect(memberKindShort({ kind: "method" })).toBe("Methode");
      expect(memberKindShort({ kind: "constructor" })).toBe("Konstr.");
    });
    expect(memberKindShort({ kind: "method", nativeKind: "function" })).toBe("function");
    expect(memberKindShort({ kind: "method" })).toBe("method");
  });

  it("says why there is no source text, the server's own words as they are", () => {
    withLocale("de", () => {
      expect(sourceProblemText("no-source", "")).toBe("Für diesen Typ gibt es keinen Quelltext.");
      expect(sourceProblemText("no-source", "Source is off.")).toBe("Source is off.");
      expect(sourceProblemText("forbidden-path", "x")).toBe("Diese Datei liegt außerhalb des Solution-Ordners.");
      expect(sourceProblemText("unknown-symbol", "nope")).toBe("Kein Quelltext: nope");
      expect(sourceProblemText("other", " ")).toBe("Kein Quelltext.");
    });
  });
});

describe("tables of notes, to-dos, orders and the code panel", () => {
  it("keep the same placeholders in both languages", () => {
    for (const area of ["notes", "todos", "code", "code.panel", "search.box"]) {
      const table = allMessages().get(area);
      expect(table, area).toBeDefined();
      for (const [key, entry] of Object.entries(table!)) expect(placeholders(entry.de), `${area}.${key}`).toEqual(placeholders(entry.en));
    }
  });
});
