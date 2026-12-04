import { describe, expect, it } from "vitest";
import {
  buildCity,
  MEMBER_KINDS,
  previewProposal,
  proposalStepSentence,
  type CityPackage,
  type Model,
  type ProposalEffect,
  type ProposalEntry,
  type ServerMessage,
  type StepPreview,
} from "@codecivitas/core";
import { generateModel, PRESETS } from "../../sample/src/generator.js";
import { setLocale, withLocale } from "../src/i18n/i18n.js";
import {
  effectSentences,
  MEMBER_KIND_WORDS_DE,
  memberKindWord,
  namesDe,
  noticeDe,
  stepSentence,
} from "../src/i18n/core/proposal.js";
import { ACC_M, DAT, NOM_F, NOM_N, NOM_M, weitereDe } from "../src/i18n/core/more-de.js";
import {
  cardProposal,
  crossingOffer,
  floorProposal,
  PROPOSAL_STATE_WORDS,
  proposalAuthor,
  proposalRows,
  Proposals,
  stepLines,
  type FloorTarget,
  type ProposalNote,
} from "../src/app/proposals.js";
import { metresText, planCaption, proposalPlan, roomLine } from "../src/app/proposal-city.js";

const model: Model = generateModel({ ...PRESETS.tiny, seed: 7 });
const city: CityPackage = buildCity(model).city;
const idOf = (i: number) => city.strings[city.idRef[i]!]!;
const nodeOf = (id: string) => {
  for (let i = 0; i < city.nodeCount; i++) if (idOf(i) === id) return i;
  return -1;
};
const types = model.types.filter((t) => t.kind === "class" && !t.outer && !t.generated && nodeOf(t.id) >= 0);
const a = types.find((t) => model.edges.some((e) => e.to === t.id) && types.some((x) => x.project === t.project && x.ns !== t.ns))!;
const b = types.find((t) => t.project === a.project && t.ns !== a.ns)!;
const called = model.members!.find((m) => m.kind === "method" && model.memberEdges!.some((e) => e.to === m.id && model.members!.find((x) => x.id === e.from)?.type !== m.type))!;
const preview = (steps: object[]) => previewProposal(model, { schema: "codecivitas.proposal/0.1", title: "T", origin: "user", steps });
const step = (s: object): StepPreview => preview([s]).steps[0]!;

const entry = (over: Partial<ProposalEntry> = {}): ProposalEntry => ({
  id: 1,
  title: "Rename it",
  origin: "user",
  state: "draft",
  createdAt: "2026-11-26T10:00:00.000Z",
  changedAt: "2026-11-26T10:00:00.000Z",
  steps: [{ op: "rename", target: a.id, name: "Renamed" }],
  preview: [step({ op: "rename", target: a.id, name: "Renamed" })],
  summary: "Rename it: 1 step.",
  assumptions: [],
  basis: "approximation",
  warnings: [],
  current: true,
  ...over,
});

describe("proposals in German: the sentences of core", () => {
  it("has a German word for every member kind of core", () => {
    expect(Object.keys(MEMBER_KIND_WORDS_DE).sort()).toEqual([...MEMBER_KINDS].sort());
    expect(memberKindWord("property")).toBe("property");
    expect(withLocale("de", () => memberKindWord("property"))).toBe("Property");
  });

  it("says core's English by default, and marks it in pseudo", () => {
    const s = step({ op: "remove", target: a.id });
    expect(stepSentence(s)).toBe(proposalStepSentence(s));
    setLocale("en", { pseudo: true });
    try {
      expect(stepSentence(s)).toBe(`⁅${proposalStepSentence(s)}⁆`);
    } finally {
      setLocale("en");
    }
  });

  it("says every kind of step in German", () => {
    withLocale("de", () => {
      expect(stepSentence(step({ op: "remove", target: a.id }))).toMatch(/^Das Entfernen von \S+ gibt [\d.]+ Zeilen? frei; (danach wäre|danach wären|sonst würde nichts ungenutzt)/);
      expect(stepSentence(step({ op: "rename", target: a.id, name: "Renamed" }))).toMatch(/^Das Umbenennen von \S+ in Renamed ändert [\d.]+ Stellen? in [\d.]+ Typ(en)?\.$/);
      expect(stepSentence(step({ op: "move", target: a.id, to: "" }))).toMatch(/^Das Verschieben von \S+ in den globalen Namespace \(Schätzung\): /);
      expect(stepSentence(step({ op: "move", target: a.id, to: "Somewhere.Else" }))).toMatch(/nach Somewhere\.Else \(Schätzung\): .*(keine neuen Zyklen|Zykl)/);
      expect(stepSentence(step({ op: "remove", target: called.id }))).toMatch(/^Das Entfernen von \S+ gibt .* frei; .*\. Jetzt: aufgerufen oder benutzt von [\d.]+ Membern? in [\d.]+ Typ(en)? \([\d.]+ Stellen?\)\.$/);
    });
  });

  it("lists names in German, with the rest counted", () => {
    expect(namesDe([])).toBe("");
    expect(namesDe(["A"])).toBe("A");
    expect(namesDe(["A", "B"])).toBe("A und B");
    expect(namesDe(["A", "B", "C"], 7, { max: 3 })).toBe("A, B, C und 4 weitere");
  });

  it("says the rest in the case and gender of its sentence", () => {
    // One more type or member, standing alone: "weiterer"; a district or project: "weiteres"; a file: "weitere".
    expect(namesDe(["A", "B", "C"], 4, { max: 3 })).toBe("A, B, C und 1 weiterer");
    expect(namesDe(["A"], 2, { max: 1, more: NOM_N })).toBe("A und 1 weiteres");
    expect(namesDe(["a.cs"], 2, { max: 1, more: NOM_F })).toBe("a.cs und 1 weitere");
    // As an object: "hat schon A und 1 weiteren"; after "von" or "zwischen den": "weiteren", one or many.
    expect(namesDe(["A"], 2, { max: 1, more: ACC_M })).toBe("A und 1 weiteren");
    expect(namesDe(["A"], 3, { max: 1, more: ACC_M })).toBe("A und 2 weitere");
    expect(namesDe(["A"], 2, { max: 1, more: DAT })).toBe("A und 1 weiteren");
    expect(withLocale("de", () => namesDe(["A"], 1_235, { max: 1, more: DAT }))).toBe("A und 1.234 weiteren");
    expect([1, 2].flatMap((n) => [NOM_M, NOM_N, NOM_F, ACC_M, DAT].map((g) => weitereDe(n, g)))).toEqual([
      "weiterer", "weiteres", "weitere", "weiteren", "weiteren",
      "weitere", "weitere", "weitere", "weitere", "weiteren",
    ]);
  });

  it("says the rest of a cycle in the dative after \"zwischen den\", and alone in brackets", () => {
    const names = (n: number) => Array.from({ length: n }, (_, k) => ({ id: `~n:p:Shop|Shop.N${k}`, label: `Shop.N${k} in Shop` }));
    const effect = (change: "new" | "grown" | "dissolved", size: number): ProposalEffect => ({
      estimate: true,
      cycles: [{ level: "district", change, members: names(3), size }],
      cycleCounts: { dissolved: change === "dissolved" ? 1 : 0, smaller: 0, split: 0, changed: 0, grown: change === "grown" ? 1 : 0, new: change === "new" ? 1 : 0 },
      flow: [],
      gaps: [],
    });
    withLocale("de", () => {
      expect(effectSentences(effect("new", 4), [])[0]).toBe("Ein neuer Zyklus zwischen den Vierteln Shop.N0, Shop.N1, Shop.N2 und 1 weiteren in Shop.");
      expect(effectSentences(effect("dissolved", 5), [])[0]).toBe("Der Zyklus zwischen den Vierteln Shop.N0, Shop.N1, Shop.N2 und 2 weiteren in Shop löst sich auf.");
      expect(effectSentences(effect("grown", 4), [])[0]).toBe("Ein Zyklus wächst auf 4 Viertel (Shop.N0, Shop.N1, Shop.N2 und 1 weiteres in Shop).");
    });
  });

  it("says the rest of a notice as the notice needs it", () => {
    withLocale("de", () => {
      const six = ["A", "B", "C", "D", "E", "F"];
      expect(noticeDe({ key: "overloadOf", values: { name: "Run", names: six } })).toBe("Run wird eine Überladung von A, B, C, D, E und 1 weiteren.");
      expect(noticeDe({ key: "targetAlreadyHas", values: { type: "Ledger", names: six } })).toBe("Ledger hat schon A, B, C, D, E und 1 weiteren.");
      expect(noticeDe({ key: "nameTaken", values: { name: "Run", names: six } })).toBe("Der Name Run ist vergeben: A, B, C, D, E und 1 weiterer.");
    });
  });

  it("says a type or a member as „er“ and „ihn“, never „es“", () => {
    withLocale("de", () => {
      expect(noticeDe({ key: "keepNote", values: { name: "Ledger" } })).toBe("Ledger hat einen Vermerk KEEP: Jemand hat entschieden, dass er bleibt.");
      expect(noticeDe({ key: "inheritorsName" })).toBe("Typen, die von ihm erben oder ihn implementieren, nennen ihn auch; sie sind mitgezählt.");
      expect(noticeDe({ key: "noMemberRelations" })).toBe("Das Modell kennt keine Beziehungen zwischen Membern: Wer ihn aufruft, ist nicht bekannt, nur welche Typen auf seinen Typ verweisen.");
      const overrides = (op: string) => noticeDe({ key: "overrides", values: { name: "Run", names: ["Base.Run"], op } });
      expect(overrides("rename")).toBe("Run überschreibt oder implementiert Base.Run (gleiche Signatur): gemeinsam umbenennen, sonst tut er das nicht mehr.");
      expect(overrides("remove")).toBe("Run überschreibt oder implementiert Base.Run (gleiche Signatur): ohne ihn läuft anderer Code, oder der Build schlägt fehl.");
      expect(overrides("move")).toBe("Run überschreibt oder implementiert Base.Run (gleiche Signatur): in einem anderen Typ tut er das nicht mehr.");
      expect(noticeDe({ key: "redeclared", values: { count: 1, op: "rename" } })).toBe("1 Typ deklariert ihn mit gleicher Signatur erneut (Überschreibungen oder Implementierungen): gemeinsam umbenennen.");
      expect(noticeDe({ key: "redeclared", values: { count: 2, op: "remove" } })).toBe("2 Typen deklarieren ihn mit gleicher Signatur erneut (Überschreibungen oder Implementierungen): sie überschreiben oder implementieren ihn dann nicht mehr.");
    });
  });

  it("says in German what the comparison assumes", () => {
    const effect = (stillUsed: number): ProposalEffect => ({
      estimate: true,
      cycles: [],
      cycleCounts: { dissolved: 0, smaller: 0, split: 0, changed: 0, grown: 0, new: 0 },
      flow: [],
      layers: { gone: 0, came: 0, unjudged: 0, unknown: 0, pairs: [], style: "auto", assumed: true },
      gaps: ["stillUsed"],
      stillUsed,
    });
    withLocale("de", () => {
      const one = effectSentences(effect(1), []);
      expect(one).toContain("Das setzt voraus, dass der Code, der das Entfernte noch benutzt, es nicht mehr braucht (1 entfernter Typ oder Member wird noch benutzt).");
      expect(one).toContain("Das Modell kennt keine Schichtregeln: Für einen verschobenen Typ wird angenommen, dass er die Schicht seiner neuen Nachbarn bekommt.");
      expect(effectSentences(effect(3), [])).toContain("Das setzt voraus, dass der Code, der das Entfernte noch benutzt, es nicht mehr braucht (3 entfernte Typen oder Member werden noch benutzt).");
    });
  });
});

describe("proposals in German: card, list and notes", () => {
  it("keeps facts and estimates apart in German", () => {
    withLocale("de", () => {
      const remove = stepLines(step({ op: "remove", target: a.id }));
      expect(remove.facts[0]).toMatch(/^Gibt [\d.]+ Zeilen? frei/);
      expect(remove.facts.some((f) => /^Noch benutzt von [\d.]+ Typ(en)? an [\d.]+ Stellen?: /.test(f))).toBe(true);
      expect(remove.estimates[0]).toMatch(/^(Dann wären? [\d.]+ weitere[r]? Typ(en)? ungenutzt|Sonst würde nichts ungenutzt)/);
      const rename = stepLines(step({ op: "rename", target: a.id, name: "Renamed" }));
      expect(rename.facts[0]).toMatch(/^Ändert [\d.]+ Stellen? in [\d.]+ Typ(en)?, die ihn nennen\.$/);
      const move = stepLines(step({ op: "move", target: a.id, to: "" }));
      expect(move.facts[0]).toMatch(/ → globaler Namespace; neuer vollständiger Name /);
      expect(move.estimates.some((e) => /zwischen Vierteln\.$/.test(e))).toBe(true);
      const member = stepLines(step({ op: "remove", target: called.id }));
      expect(member.facts.some((f) => /^Aufgerufen oder benutzt von [\d.]+ Membern? in [\d.]+ Typ(en)? an [\d.]+ Stellen?: /.test(f))).toBe(true);
      const memberRename = stepLines(step({ op: "rename", target: called.id, name: "Renamed" }));
      expect(memberRename.facts[0]).toMatch(/^Ändert [\d.]+ Stellen? in [\d.]+ Typ(en)?, die ihn aufrufen oder benutzen\.$/);
      expect(memberRename.facts.some((f) => f.startsWith("Aufgerufen"))).toBe(false);
    });
  });

  it("names states and authors in German", () => {
    expect(Object.keys(PROPOSAL_STATE_WORDS).sort()).toEqual(["accepted", "deviates", "draft", "ordered", "withdrawn"]);
    withLocale("de", () => {
      expect(PROPOSAL_STATE_WORDS.draft).toBe("Entwurf, nicht beauftragt");
      expect(proposalAuthor(entry(), null)).toBe("von dir");
      expect(proposalAuthor(entry({ origin: "agent", agent: "Codex" }), "Claude")).toBe("von Codex vorgeschlagen");
      expect(proposalAuthor(entry({ origin: "agent" }), null)).toBe("von deinem Agenten vorgeschlagen");
      const rows = proposalRows([entry({ id: 2, state: "ordered", order: { at: "x", read: true, sent: 1 } }), entry({ id: 3, state: "ordered", order: { at: "x", read: false, sent: 1 } })], null);
      expect(rows.map((r) => r.state)).toEqual(["beauftragt, noch nicht gelesen · von dir", "beauftragt, gelesen von deinem Agenten · von dir"]);
      expect(rows[0]!.steps[0]).toMatch(/^Das Umbenennen von /);
    });
  });

  it("titles a draft in the user's words of the window", () => {
    withLocale("de", () => {
      expect(cardProposal("remove", a.id, "Store<T>")!.title).toBe("Store<T> entfernen");
      expect(cardProposal("rename", a.id, "X", "Y")!.title).toBe("X in Y umbenennen");
      expect(cardProposal("move", a.id, "X", "")!.title).toBe("X in den globalen Namespace verschieben");
      expect(cardProposal("move", a.id, "X", "A.B")!.title).toBe("X nach A.B verschieben");
      const floor: FloorTarget = { id: "m:1", name: "Issue", kind: "method", typeName: "InvoiceService" };
      expect(floorProposal("move", floor, "Issue(Order)", "Shop.Tax.TaxRules")!.title).toBe("InvoiceService.Issue(Order) in TaxRules verschieben");
      const offer = crossingOffer(city, nodeOf(a.id), nodeOf(b.id), a.name)!;
      expect(offer.question).toMatch(/^\S+ nach \S+ verschieben\? \(ein Vorhaben für den Agenten\)$/);
    });
  });

  it("tells the answers of the server in German", () => {
    const notes: ProposalNote[] = [];
    const proposals = new Proposals(() => {}, () => "r1", (n) => n && notes.push(n));
    withLocale("de", () => {
      proposals.order(1);
      proposals.receive({ type: "proposals", requestId: "r1", id: 1, proposals: [entry({ state: "ordered" })] } as ServerMessage, null);
      expect(notes.pop()!.text).toBe("Beauftragt: „Rename it“. Dein Agent liest es mit look.");
      proposals.receive({ type: "proposals", proposals: [entry({ state: "ordered" }), entry({ id: 7, title: "Tidy", origin: "agent", agent: "Codex" })] } as ServerMessage, null);
      expect(notes.pop()!.text).toBe("Codex schlägt ein Vorhaben vor: Tidy. Das Panel Agent listet es.");
    });
  });
});

describe("proposals in the city in German", () => {
  it("says the metres with a decimal comma", () => {
    expect(metresText(4.5)).toBe("4.5 m");
    expect(metresText(6)).toBe("6 m");
    withLocale("de", () => {
      expect(metresText(4.5)).toBe("4,5 m");
      expect(metresText(6)).toBe("6 m");
      expect(metresText(23.4)).toBe("23 m");
    });
  });

  it("counts the buildings that make room, one and many", () => {
    const room = (n: number) => entry({ ground: { groups: [], room: Array.from({ length: n }, (_, i) => ({ id: `t${i}`, name: `T${i}`, x: 0, z: 0, w: 0, d: 0, distance: 3 })), roomTotal: n, total: 0 } as unknown as ProposalEntry["ground"] });
    expect(roomLine(room(1))!.text).toBe("1 building makes room (an estimate)");
    withLocale("de", () => {
      expect(roomLine(room(1))!.text).toBe("1 Gebäude macht Platz (eine Schätzung)");
      expect(roomLine(room(3))!.text).toBe("3 Gebäude machen Platz (eine Schätzung)");
      expect(roomLine(room(0))).toBeNull();
    });
  });

  it("says how to read the ghosts in German", () => {
    const e = entry({ preview: [step({ op: "remove", target: a.id })], steps: [{ op: "remove", target: a.id }] });
    const plan = proposalPlan(city, e, { indexOf: (id) => (nodeOf(id) >= 0 ? nodeOf(id) : undefined), floors: null });
    expect(planCaption(e, plan)).toMatch(/^In the city: pale with a dashed outline: goes away/);
    withLocale("de", () => {
      expect(planCaption(e, plan)).toMatch(/^In der Stadt: blass mit gestricheltem Umriss: fällt weg(; dünne Rahmen: Typen, die noch darauf verweisen)?\.$/);
    });
  });
});
