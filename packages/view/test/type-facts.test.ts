import { describe, expect, it } from "vitest";
import type { TypeDetails } from "@codecivitas/core";
import { withLocale } from "../src/i18n/i18n.js";
import {
  generatedLines,
  markupLine,
  semanticsParts,
  signMarksOf,
  signsView,
  summaryOf,
  testReachText,
  userText,
  whyUsedView,
  WHY_SHOWN_MAX,
} from "../src/app/type-facts.js";
import { complexityText, kinGroups, kinLabel, memberHeadline, memberRows, memberTestText } from "../src/ui/code.js";
import { markedSignText } from "../src/render/labels-layout.js";
import { uncertainText } from "../src/ui/uncertain.js";
import { entryTextL, ENTRY_KIND_TEXT_DE, USAGE_DOUBT_TEXT_L } from "../src/i18n/core/usage.js";
import { verdictCard } from "../src/app/unused-verdict.js";
import { buildCity, ENTRY_KINDS, NodeKind, type Model } from "@codecivitas/core";
import { readFileSync } from "node:fs";

const base = (more: Partial<TypeDetails> = {}): TypeDetails => ({
  id: "t:A|A.Mixer",
  qualifiedName: "A.Mixer",
  kind: "class",
  access: "public",
  modifiers: [],
  files: [{ path: "A/Mixer.cs", start: 1, end: 30 }],
  metrics: { loc: 28, members: 2 },
  members: [],
  counts: { incoming: 1, outgoing: 1 },
  ...more,
});

const step = (id: string, name: string, via?: string) => ({ id, name, type: id, ...(via ? { via } : {}) });

describe("the facts of AICB up to 0.5.530.209 on the card", () => {
  it("says nothing for a model without them: no headings, no unknown", () => {
    const d = base();
    expect(summaryOf(d)).toBeNull();
    expect(semanticsParts(d)).toEqual([]);
    expect(whyUsedView(d)).toBeNull();
    expect(testReachText(d)).toBeNull();
    expect(signsView(d)).toBeNull();
    expect(generatedLines(d)).toEqual([]);
    expect(markupLine(d)).toBeNull();
    expect(signMarksOf([], () => 1).size).toBe(0);
  });

  it("reads the chain from the root to the type, the root with its kind of entry", () => {
    const d = base({ whyUsed: { end: "root", rootKind: "entryPoint", entry: { kind: "topLevel" }, steps: [step("t:A|A.Mixer", "Mixer", "call"), step("t:A|Program", "Program")] } });
    const v = whyUsedView(d)!;
    expect(v.lead).toBe("Why used:");
    expect(v.items.map((i) => (i.kind === "step" ? i.name : i.kind))).toEqual(["Program", "Mixer"]);
    const [root, self] = v.items as Extract<(typeof v.items)[number], { kind: "step" }>[];
    expect(root!.note).toBe("(top-level statements)");
    expect(root!.via).toBeUndefined();
    expect(self!.self).toBe(true);
    expect(self!.via).toBe("reached by a call");
    withLocale("de", () => expect(whyUsedView(d)!.lead).toBe("Warum benutzt:"));
  });

  it("gives every end of a chain its own words", () => {
    const steps = [step("t:A|A.Mixer", "Mixer", "user")];
    const user = whyUsedView(base({ whyUsed: { end: "user", user: "App/Program.cs (top-level)", userType: { id: "t:A|Program", name: "Program" }, steps } }))!;
    expect(user.items[0]).toMatchObject({ kind: "end", text: "top-level statements in Program.cs", go: { id: "t:A|Program" } });
    expect(user.items[1]).toMatchObject({ kind: "step", via: "reached by a user outside the model" });
    expect(userText("UI/Gen/X.g.cs (generated)")).toBe("generated code in X.g.cs");
    expect(userText("global::A.B.C.Structure.get")).toBe("C.Structure.get, outside the model");
    const two = [step("t:A|A.Mixer", "Mixer", "use"), step("t:A|B", "B")];
    expect(whyUsedView(base({ whyUsed: { end: "unknown", steps: two } }))!.items[0]).toMatchObject({ kind: "end", text: "nothing more known" });
    expect(whyUsedView(base({ whyUsed: { end: "cycle", steps: two } }))!.items[0]).toMatchObject({ text: "round in a circle" });
    expect(whyUsedView(base({ whyUsed: { end: "limit", steps: two } }))!.items[0]).toMatchObject({ text: "and more" });
    expect(whyUsedView(base({ whyUsed: { end: "broken", steps: two } }))!.items[0]).toMatchObject({ text: "a step outside the model" });
    withLocale("de", () => expect(userText("App/Program.cs (top-level)")).toBe("Anweisungen auf oberster Ebene in Program.cs"));
  });

  it("says a root itself in one sentence, and folds a long chain", () => {
    const root = whyUsedView(base({ whyUsed: { end: "root", rootKind: "framework", entry: { kind: "mcpTool", via: "Tool" }, steps: [step("t:A|A.Mixer", "Mixer")] } }))!;
    expect(root.items).toEqual([{ kind: "end", text: "a root itself: an MCP tool (via Tool)", title: root.title }]);
    const steps = Array.from({ length: 9 }, (_, k) => step(`t:A|S${k}`, `S${k}`, k < 8 ? "use" : undefined));
    const long = whyUsedView(base({ id: "t:A|S0", whyUsed: { end: "root", rootKind: "test", steps } }))!;
    expect(long.items.length).toBe(5);
    expect(long.items[2]).toMatchObject({ kind: "fold", count: 9 - 4, text: "+5 steps" });
    expect(whyUsedView(base({ id: "t:A|S0", whyUsed: { end: "root", rootKind: "test", steps } }), true)!.items.length).toBe(9);
    expect(WHY_SHOWN_MAX).toBe(5);
  });

  it("counts the methods tests reach, with not judged apart from no test", () => {
    expect(testReachText(base({ testReach: { direct: 3, indirect: 2, none: 1, unknown: 0 } }))!.text).toBe("Tests: 3 methods directly, 2 indirectly and 1 by no test");
    expect(testReachText(base({ testReach: { direct: 0, indirect: 0, none: 2, unknown: 1, notJudged: 4 } }))!.text).toBe("Tests: 2 methods by no test and 1 unclear · 4 not judged");
    expect(testReachText(base({ testReach: { direct: 0, indirect: 0, none: 0, unknown: 0, notJudged: 1 } }))!.text).toBe("Tests: 1 method not judged");
    withLocale("de", () => expect(testReachText(base({ testReach: { direct: 1, indirect: 0, none: 0, unknown: 0, notJudged: 2 } }))!.text).toBe("Tests: 1 Methode direkt · 2 nicht beurteilt"));
  });

  it("lists the signs, the strongest first, and marks the signs of the buildings", () => {
    const d = base({ signs: [{ kind: "obsolete", via: "Obsolete", text: "Use Mixer.", error: true }, { kind: "task", via: "TODO", text: "remove", memberName: "Run", member: "m:1", line: 5 }] });
    const v = signsView(d)!;
    expect(v.level).toBe("error");
    expect(v.summary).toBe("Obsolete (error) · 1 TODO");
    expect(v.rows.map((r) => r.text)).toEqual(["[Obsolete], use is an error: Use Mixer.", "TODO on Run, line 5: remove"]);
    const marks = signMarksOf([{ id: "a", obsolete: "error", tasks: 2, task: "HACK" }, { id: "b", tasks: 1 }, { id: "gone", tasks: 1 }], (id) => (id === "a" ? 3 : id === "b" ? 4 : undefined));
    expect(marks.get(3)).toMatchObject({ text: "[Obsolete] HACK ×2" });
    expect(marks.get(3)!.color).toBeDefined();
    expect(marks.get(4)).toEqual({ text: "TODO" });
    expect(marks.size).toBe(2);
    expect(markedSignText("AVeryLongTypeNameThatIsCutOnASign", { text: "TODO" })).toBe("AVeryLongTypeNameThat… TODO");
  });

  it("names semantics with none stated, generated code and the markup file", () => {
    const d = base({ semantics: { responsibility: { value: "Mixes", source: "explicit" }, context: "none" }, roleNone: true });
    expect(semanticsParts(d).map((p) => p.text)).toEqual(["responsibility: Mixes", "context: none (stated)", "role: none (stated)"]);
    const g = base({ files: [{ path: "a.cs", start: 1, end: 2 }, { path: "a.Designer.cs", start: 1, end: 2 }], generated: { files: [1], parts: ["X/Gen/Regex.g.cs"] }, markupFile: "App/Ui/Main.xaml" });
    expect(generatedLines(g).map((l) => l.text)).toEqual(["1 of its 2 files is generated.", "It has a generated part: Regex.g.cs."]);
    expect(markupLine(g)).toMatchObject({ text: "Markup: Main.xaml" });
    withLocale("de", () => expect(semanticsParts(d)[1]!.text).toBe("Kontext: keine (angegeben)"));
  });
});

describe("the facts of a member in the code panel", () => {
  const d = base({
    members: [
      { id: "m:1", name: "Mix", kind: "method", access: "public", file: 0, start: 3, end: 9, loc: 6, complexity: 4, signature: "public Color Mix(Color a)", cognitive: 6, summary: "Mixes.", testReach: { state: "indirect", depth: 2, viaDispatch: true }, implementedBy: [{ id: "m:2", type: "t:B|B.P", owner: "P", name: "Mix", kind: "method" }], kinMore: 3 },
      { id: "m:3", name: "Run", kind: "method", access: "public", file: 0, start: 10, end: 12, loc: 2 },
      { id: "m:4", name: "Name", kind: "property", access: "public", file: 0, start: 13, end: 13, loc: 1 },
    ],
  });
  const [mix, run, name] = memberRows(d);

  it("shows the declaration and the summary, complexity with – where not known, never 0", () => {
    expect(memberHeadline(mix!)).toBe("public Color Mix(Color a)\nMixes.");
    expect(memberHeadline(run!)).toBe("public method");
    expect(complexityText(mix!)).toBe("complexity 4 · cognitive 6");
    expect(complexityText(run!)).toBe("complexity –");
    expect(complexityText(run!, false)).toBeNull();
    expect(complexityText(name!)).toBeNull();
  });

  it("says how tests reach it and who implements it", () => {
    expect(memberTestText(mix!.facts?.testReach)).toBe("a test reaches it through 2 calls (through a virtual or interface call)");
    expect(memberTestText({ state: "none" })).toBe("no test reaches it");
    expect(memberTestText(undefined)).toBeNull();
    const kin = kinGroups(mix!);
    expect(kin).toEqual([{ label: "Implemented by", refs: mix!.facts!.implementedBy!, more: "+3 more" }]);
    expect(kinLabel(kin[0]!.refs[0]!, "t:A|A.Mixer")).toBe("P.Mix");
    withLocale("de", () => expect(memberTestText({ state: "direct" })).toBe("ein Test ruft ihn auf"));
  });

  it("says why a relation is uncertain, and words every kind of entry in German", () => {
    expect(uncertainText("implementedOutside")).toBe("uncertain: no type of the solution implements it");
    expect(uncertainText("somethingNew")).toBe("uncertain: somethingNew");
    expect(uncertainText(undefined)).toBe("uncertain");
    expect(Object.keys(ENTRY_KIND_TEXT_DE).sort()).toEqual([...ENTRY_KINDS].sort());
    expect(entryTextL({ kind: "mcpTool", via: "Tool" })).toBe("an MCP tool (via Tool)");
    expect(entryTextL({ kind: "newKind" })).toBe("newKind");
    withLocale("de", () => expect(entryTextL({ kind: "mcpTool", via: "Tool" })).toBe("ein MCP-Tool (über Tool)"));
  });
});

describe("the kind of entry in the words of the lens Unused", () => {
  it("says the kind of entry of a root on its card, and the doubt usedByDoubtful in both languages", () => {
    const model = JSON.parse(readFileSync(new URL("../../../schema/examples/facts.model.json", import.meta.url), "utf8")) as Model;
    const city = buildCity(model).city;
    let program = -1;
    for (let i = 0; i < city.nodeCount; i++) if (city.kind[i] === NodeKind.Building && city.strings[city.idRef[i]!] === "t:Paint.App|Program") program = i;
    expect(verdictCard(city, program)?.[0]).toBe("A root of the analysis: an entry point, as top-level statements.");
    withLocale("de", () => expect(verdictCard(city, program)?.[0]).toBe("Eine Wurzel der Analyse: ein Einstiegspunkt, als Anweisungen auf oberster Ebene."));
    expect(USAGE_DOUBT_TEXT_L.usedByDoubtful.short).toBe("used by doubtful code");
    withLocale("de", () => expect(USAGE_DOUBT_TEXT_L.usedByDoubtful.short).toBe("von zweifelhaftem Code benutzt"));
  });
});
