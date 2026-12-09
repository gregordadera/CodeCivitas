/**
 * A tour as a Markdown document (`tour-markdown.ts`). The trap: a document that looks right for the example tour can
 * turn names with generics, underscores or backticks, or a hostile text, into markup (HTML, links, emphasis, lists) and
 * can name absolute paths of the machine that made the analysis.
 */
import { describe, expect, it } from "vitest";
import {
  markdownCode,
  markdownText,
  memberId,
  readTour,
  relativeLinkBase,
  relativeSourcePath,
  stationViewMarkdown,
  tourMarkdown,
  tourSymbolLookup,
  tourTextMarkdown,
  TOUR_SCHEMA,
  typeId,
  type Member,
  type Model,
  type Scene,
  type Tour,
  type TourStation,
} from "@codecivitas/core";
import { makeModel } from "./model-builder.js";
import { readJson } from "./helpers.js";

const station = (text: string, symbols: string[] = [], scene: Scene = {}, title?: string): TourStation => ({ scene, text, symbols, ...(title !== undefined ? { title } : {}) });
const tourOf = (stations: TourStation[], more: Partial<Tour> = {}): Tour => ({ schema: TOUR_SCHEMA, title: "Shop tour", lang: "en", level: "developer", origin: "agent", stations, ...more });

/**
 * The content of a code span as CommonMark reads it: a fence of n backticks, the text up to the next run of exactly n,
 * one space taken off each end when both have one and the text is not all spaces.
 */
function codeSpanContent(span: string): string {
  const fence = /^`+/.exec(span)![0];
  expect(span.endsWith(fence)).toBe(true);
  let inner = span.slice(fence.length, span.length - fence.length);
  // The closing fence is the first run of exactly that length.
  for (const m of inner.matchAll(/`+/g)) expect(m[0].length).not.toBe(fence.length);
  if (inner.length >= 2 && inner.startsWith(" ") && inner.endsWith(" ") && inner.trim() !== "") inner = inner.slice(1, -1);
  return inner;
}

/**
 * The Markdown without its code spans: what is left must hold no character that starts markup unless a backslash
 * escapes it (only `**` of the emphasis this module writes, and `[`/`]` of its file links, are counted apart).
 */
function unescapedMarkup(md: string): string[] {
  // The headings this module writes start their lines.
  const withoutCode = md.replace(/(`+)(?:(?!\1)[\s\S])*?\1/g, "").replace(/^#{1,2} /gm, "");
  const bad: string[] = [];
  for (let i = 0; i < withoutCode.length; i++) {
    const c = withoutCode[i]!;
    if (c === "\\") {
      i++;
      continue;
    }
    if ("<>`_[]|~&$#".includes(c)) bad.push(`${c} at ${i}: ${withoutCode.slice(Math.max(0, i - 10), i + 10)}`);
  }
  return bad;
}

describe("escaping", () => {
  it("escapes every character that could start markup in plain text", () => {
    expect(markdownText("a*b_c`d<e>[f](g) #h |i ~j &amp; $x$ \\")).toBe("a\\*b\\_c\\`d\\<e\\>\\[f\\](g) \\#h \\|i \\~j \\&amp; \\$x\\$ \\\\");
    expect(markdownText("<script>alert(1)</script>")).toBe("\\<script\\>alert(1)\\</script\\>");
    expect(markdownText("![img](x.png)")).toBe("!\\[img\\](x.png)");
  });

  it("escapes what would open a block at the start of a line, and takes off indentation", () => {
    expect(markdownText("- item")).toBe("\\- item");
    expect(markdownText("+ item")).toBe("\\+ item");
    expect(markdownText("1. first")).toBe("1\\. first");
    expect(markdownText("2) second")).toBe("2\\) second");
    expect(markdownText("===")).toBe("\\===");
    expect(markdownText("---")).toBe("\\---");
    expect(markdownText("# heading")).toBe("\\# heading");
    expect(markdownText("> quote")).toBe("\\> quote");
    expect(markdownText("    code block")).toBe("code block");
    // Within a line the same characters are plain.
    expect(markdownText("a - b 1. c")).toBe("a - b 1. c");
  });

  it("keeps one line: line breaks and control characters become spaces", () => {
    const ls = String.fromCharCode(0x2028);
    expect(markdownText(`a\nb\r\nc\u0007d${ls}e`)).toBe("a b c d e");
    expect(markdownCode(`a\nb`)).toBe("`a b`");
  });

  it("writes names with generics, underscores and backticks as code spans that read back as the name", () => {
    expect(markdownCode("List<T>")).toBe("`List<T>`");
    expect(markdownCode("Dictionary<TKey, TValue>")).toBe("`Dictionary<TKey, TValue>`");
    expect(markdownCode("Repository_Base")).toBe("`Repository_Base`");
    expect(markdownCode("Foo`1")).toBe("``Foo`1``");
    expect(markdownCode("`x`")).toBe("`` `x` ``");
    expect(markdownCode("a``b")).toBe("```a``b```");
    expect(markdownCode("   ")).toBe("");
    for (const name of ["List<T>", "Dictionary<TKey, TValue>", "Foo`1", "`x`", "a``b", "``", " a ", "a ", "_x_", "*y*", "<b>", "[l](u)", "|", "$m$"]) {
      expect(codeSpanContent(markdownCode(name))).toBe(name);
    }
  });

  it("writes the marks of a station text as Markdown and escapes everything else", () => {
    expect(tourTextMarkdown("Use **Core** and `List<T>`.\n\nThen _this_ <b>x</b> [l](javascript:alert(1)) *y*.")).toBe(
      "Use **Core** and `List<T>`.\n\nThen \\_this\\_ \\<b\\>x\\</b\\> \\[l\\](javascript:alert(1)) \\*y\\*.",
    );
    // Code inside emphasis stays code.
    expect(tourTextMarkdown("**Who uses `X<T>`?**")).toBe("**Who uses** `X<T>`**?**");
    // A paragraph that starts like a list stays a paragraph.
    expect(tourTextMarkdown("- not a list\n\n1. nor this")).toBe("\\- not a list\n\n1\\. nor this");
  });

  it("keeps two code spans or two emphases in a row apart", () => {
    expect(tourTextMarkdown("see `List<T>``Foo` end")).toBe("see `List<T>` `Foo` end");
    expect(tourTextMarkdown("**a****b**")).toBe("**a** **b**");
    // An address is a code span too.
    expect(tourTextMarkdown("see www.x.com`y` end")).toBe("see `www.x.com` `y` end");
    expect(tourTextMarkdown("`y`https://a.b/c")).toBe("`y` `https://a.b/c`");
    // A code run of spaces only is left out, and does not count as the space after emphasis.
    expect(tourTextMarkdown("**x.**` `a")).toBe("x.a");
  });

  it("writes emphasis only where its marks open and close, else plain text", () => {
    // `x**-**b` would bold "b"; `a**(b)**` would show the asterisks.
    expect(tourTextMarkdown("x**-**b")).toBe("x-b");
    expect(tourTextMarkdown("a**(b)** c")).toBe("a(b) c");
    expect(tourTextMarkdown("a **(b)** c")).toBe("a **(b)** c");
    expect(tourTextMarkdown("**a_**b")).toBe("a\\_b");
  });

  it("shows web and mail addresses as written, never as a broken or made link", () => {
    expect(tourTextMarkdown("See https://example.com/a_b?x=1&y=2#frag.")).toBe("See `https://example.com/a_b?x=1&y=2#frag`.");
    expect(markdownText("Mail a.b@example.co or www.x.com/~u")).toBe("Mail `a.b@example.co` or `www.x.com/~u`");
    expect(markdownText("ftp://x.y/a_b")).toBe("`ftp://x.y/a_b`");
  });
});

describe("paths", () => {
  it("names a file only relative to the folder of the solution", () => {
    expect(relativeSourcePath("src/Shop/A.cs")).toBe("src/Shop/A.cs");
    expect(relativeSourcePath("src\\Shop\\A.cs")).toBe("src/Shop/A.cs");
    expect(relativeSourcePath("./src//A.cs")).toBe("src/A.cs");
    for (const p of ["C:/Users/x/A.cs", "C:A.cs", "/home/x/A.cs", "\\\\server\\share\\A.cs", "~/A.cs", "../outside/A.cs", "a/../../A.cs", "a/.. /A.cs", "a/.../A.cs", "", "a/b\u0000.cs", "file:///x/A.cs"]) {
      expect(relativeSourcePath(p), p).toBeNull();
    }
  });

  it("links only from a relative base", () => {
    expect(relativeLinkBase("../..")).toBe("../../");
    expect(relativeLinkBase("")).toBe("");
    expect(relativeLinkBase("examples\\Shop")).toBe("examples/Shop/");
    for (const p of ["C:/x", "/x", "\\\\server\\x", "~/x"]) expect(relativeLinkBase(p), p).toBeNull();
  });
});

/** A model whose names carry generics, underscores, a backtick, and files with absolute and relative paths. */
function trickyModel(withMembers = true): Model {
  const model = makeModel(
    [{ name: "Shop.Core" }],
    [
      { project: "Shop.Core", ns: "Shop.Data", name: "Repository<T>" },
      { project: "Shop.Core", ns: "Shop.Data", name: "Cache_Entry" },
      { project: "Shop.Core", ns: "Shop.Data", name: "Lookup<TKey, TValue>" },
      { project: "Shop.Core", ns: "Shop.Data", name: "Secret" },
      { project: "Shop.Core", ns: "", name: "Program" },
    ],
  );
  const byName = (n: string) => model.types.find((t) => t.name === n)!;
  byName("Repository<T>").files = [{ path: "src/Shop.Core/Data/Repository (generic).cs", start: 7, end: 50 }];
  byName("Secret").files = [{ path: "C:/Users/someone/Shop/Secret.cs", start: 3, end: 9 }];
  byName("Lookup<TKey, TValue>").files = [{ path: "../outside/Lookup.cs", start: 1, end: 9 }];
  if (withMembers) {
    const repo = byName("Repository<T>");
    const member = (name: string, start: number, file: number | null = 0): Member => ({ id: memberId("Shop.Core", `Shop.Data.Repository<T>.${name}(${start})`), type: repo.id, name, kind: "method", access: "public", file, start, end: start + 3, loc: 4 });
    model.members = [member("Get_All", 12), member("Find", 20), member("Find", 30)];
  } else model.members = [];
  return model;
}

const TRICKY = tourOf([
  station("The repository is generic: `Repository<T>` and **Lookup<TKey, TValue>**.", ["Shop.Data.Repository<T>", "Cache_Entry", "Lookup<TKey, TValue>", "Repository.Get_All", "Repository.Find", "Secret", "Program", "Shop.Data.Gone"], { lens: "relations", select: ["Shop.Data.Repository<T>"], focus: { direction: "in", depth: 2, rest: "isolate" }, open: { symbol: "Repository.Get_All", line: 3 } }, "Generic_names <here>"),
]);

describe("the document", () => {
  it("lists the symbols with namespace, relative file and line, and nothing becomes markup", () => {
    const md = tourMarkdown(TRICKY, { lookup: tourSymbolLookup(trickyModel()), analysis: { analyzedAt: "2026-12-04T10:18:05Z", types: 5 }, solution: "Shop" });
    expect(md).toContain("## 1. Generic\\_names \\<here\\>");
    expect(md).toContain("- `Shop.Data.Repository<T>` · class · namespace `Shop.Data` · `src/Shop.Core/Data/Repository (generic).cs:7`");
    expect(md).toContain("- `Shop.Data.Cache_Entry` · class · namespace `Shop.Data` · `Shop.Core/Cache_Entry.cs:1`");
    expect(md).toContain("- `Shop.Data.Repository<T>.Get_All` · method · namespace `Shop.Data` · `src/Shop.Core/Data/Repository (generic).cs:12`");
    expect(md).toContain("- `Shop.Data.Repository<T>.Find` · method, 2 overloads · namespace `Shop.Data` · `src/Shop.Core/Data/Repository (generic).cs:20`");
    expect(md).toContain("- `Program` · class · global namespace · `Shop.Core/Program.cs:1`");
    expect(md).toContain("- `Shop.Data.Gone` · not in the analysis (renamed or removed since the tour was written?)");
    expect(md).toContain("*This station names symbols the analysis does not have: it may be outdated.*");
    expect(md).toContain("The repository is generic: `Repository<T>` and **Lookup\\<TKey, TValue\\>**.");
    expect(md).toContain("**In the city:** lens *Relations* (who uses it, what does it use?); selected: `Shop.Data.Repository<T>`; relations coming in, 2 steps, the rest hidden; the camera frames the selection; the code of `Repository.Get_All` opens at line 3.");
    expect(md).toContain("Symbols, files and lines are those of the analysis of 2026-12-04 (5 types)");
    expect(unescapedMarkup(md.replace(/\*\*/g, ""))).toEqual([]);
  });

  it("never names an absolute path or one outside the solution folder", () => {
    const md = tourMarkdown(TRICKY, { lookup: tourSymbolLookup(trickyModel()), linkBase: "../" });
    expect(md).not.toMatch(/Users|someone|outside|[A-Z]:\//);
    // The types are still listed, without a file.
    expect(md).toContain("- `Shop.Data.Secret` · class · namespace `Shop.Data`\n");
    expect(md).toContain("- `Shop.Data.Lookup<TKey, TValue>` · class · namespace `Shop.Data`\n");
    // Links: relative, encoded, to the line.
    expect(md).toContain("[`src/Shop.Core/Data/Repository (generic).cs:7`](../src/Shop.Core/Data/Repository%20%28generic%29.cs#L7)");
    expect(tourMarkdown(TRICKY, { lookup: tourSymbolLookup(trickyModel()), linkBase: "C:/repo" })).not.toContain("](");
  });

  it("says when the analysis has no member data, and names the type's file for its members", () => {
    const md = tourMarkdown(TRICKY, { lookup: tourSymbolLookup(trickyModel(false)) });
    expect(md).toContain("- `Shop.Data.Repository<T>.Get_All` · member, not checked (the analysis has no member data) · namespace `Shop.Data` · type in `src/Shop.Core/Data/Repository (generic).cs:7`");
  });

  it("is a sensible document without an analysis: names as the tour has them, no files", () => {
    const md = tourMarkdown(TRICKY);
    expect(md).toContain("Written without an analysis of the code: the symbols are named as the tour names them, without files and lines.");
    // The scene's symbols first, then the evidence, each once.
    expect(md).toContain("- `Shop.Data.Repository<T>`\n- `Repository.Get_All`\n- `Cache_Entry`\n- `Lookup<TKey, TValue>`\n- `Repository.Find`");
    expect(md).not.toContain(".cs");
    expect(md).not.toContain("not in the analysis");
    expect(unescapedMarkup(md.replace(/\*\*/g, ""))).toEqual([]);
  });

  it("says that a tour without stations has none", () => {
    const md = tourMarkdown(tourOf([], { title: "Empty_tour" }));
    expect(md).toBe(
      [
        "# Empty\\_tour",
        "",
        "A guided tour in 0 stations, for developers. Drafted by an AI agent; no person has checked the words yet.",
        "",
        "Written without an analysis of the code: the symbols are named as the tour names them, without files and lines.",
        "To walk the tour in the 3D city, open the solution with CodeCivitas and choose the tour in the panel Tours.",
        "",
        "This tour has no stations.",
        "",
      ].join("\n"),
    );
  });

  it("names who stands behind the words, escaped", () => {
    expect(tourMarkdown(tourOf([station("x")], { origin: "reviewed", author: "Ann_<b>", draftedBy: "Codex" }))).toContain("Checked by Ann\\_\\<b\\>, drafted by Codex.");
    expect(tourMarkdown(tourOf([station("x")], { origin: "generated" }))).toContain("Generated from key figures of the code, without AI.");
    expect(tourMarkdown(tourOf([station("x")], { author: "*Bot*" }))).toContain("Drafted by \\*Bot\\*; no person has checked the words yet.");
  });

  it("reads the texts in another language where the tour has them, and says where it has not", () => {
    const tour = tourOf([
      { ...station("Own text.", [], {}, "One"), texts: [{ lang: "de", text: "Deutscher Text.", title: "Eins" }] },
      { ...station("Changed text.", [], {}, "Two"), texts: [{ lang: "de", text: "Alter Text.", stale: true }] },
      station("Only English.", [], {}, "Three"),
    ]);
    const md = tourMarkdown(tour, { lang: "de" });
    expect(md).toContain("## 1. Eins\n\nDeutscher Text.");
    expect(md).toContain("Alter Text.\n\n*This translation was written before the station's text changed; it may be outdated.*");
    expect(md).toContain("## 3. Three\n\n*No de text for this station; it is shown in en.*\n\nOnly English.");
  });

  it("gives the same bytes for the same tour, with line feeds only and one at the end", () => {
    const a = tourMarkdown(TRICKY, { lookup: tourSymbolLookup(trickyModel()) });
    expect(tourMarkdown(TRICKY, { lookup: tourSymbolLookup(trickyModel()) })).toBe(a);
    expect(a).not.toContain("\r");
    expect(a.endsWith("\n") && !a.endsWith("\n\n")).toBe(true);
  });

  it("does not trip over values a reader would refuse", () => {
    expect(() => stationViewMarkdown({ lens: "constructor" as never, camera: { frame: [], distance: "constructor" as never }, focus: { direction: "out", depth: "<b>" as never, rest: "dim" }, open: { symbol: "X", line: "<s>" as never } })).not.toThrow();
    const view = stationViewMarkdown({ lens: "constructor" as never, camera: { frame: [], distance: "constructor" as never }, focus: { direction: "out", depth: "<b>" as never, rest: "dim" }, open: { symbol: "X", line: "<s>" as never } });
    expect(view).toBe("**In the city:** lens `constructor`; relations going out, the rest dimmed; in view: the whole land; the code of `X` opens.");
    expect(stationViewMarkdown({ open: { symbol: 5 as never }, select: [7 as never] })).toContain("selected: `7`");
  });

  it("makes the example tour of the repository a document with every station, checked against the example model", () => {
    const tour = readTour(readJson("schema/examples/shop-onboarding.tour.json")).tour!;
    const model = readJson<Model>("schema/examples/shop.model.json");
    const md = tourMarkdown(tour, { lookup: tourSymbolLookup(model), analysis: { analyzedAt: model.source.analyzedAt, types: model.types.length } });
    expect(md.match(/^## \d+\. /gm)).toHaveLength(tour.stations.length);
    expect(md).toContain("Checked by Shop team.");
    expect(md).toContain("`Shop.Billing.InvoiceService` · class · namespace `Shop.Billing` · `src/Shop.Core/Billing/InvoiceService.cs:12`");
    expect(md).not.toContain("not in the analysis");
    expect(typeId("Shop.Core", "Shop.Billing.InvoiceService")).toBe(model.types[0]!.id);
  });
});

describe("members named by ID: one overload", () => {
  /** `Mixer` with one overload `Mix(Paint.Core.Color)` at line 5 (or without member data). */
  function paintModel(withMembers: boolean): Model {
    const model = makeModel([{ name: "Paint.Core" }], [{ project: "Paint.Core", ns: "Paint.Core", name: "Mixer" }, { project: "Paint.Core", ns: "Paint.Core", name: "Color", kind: "struct" }]);
    const mixer = model.types[0]!;
    mixer.files = [{ path: "Paint.Core/Mixer.cs", start: 3, end: 20 }];
    model.members = withMembers ? [{ id: memberId("Paint.Core", "Paint.Core.Mixer.Mix(Paint.Core.Color)"), type: mixer.id, name: "Mix", kind: "method", access: "public", file: 0, start: 5, end: 9, loc: 5 }] : [];
    return model;
  }
  const WRONG = "m:Paint.Core|Paint.Core.Mixer.Mix(int)";
  const RIGHT = "m:Paint.Core|Paint.Core.Mixer.Mix(Paint.Core.Color)";
  const tour = tourOf([
    station("A number.", [WRONG], { select: ["Paint.Core.Mixer", WRONG], open: { symbol: WRONG, line: 2 }, marks: [{ at: WRONG, text: "here" }] }, "Int"),
    station("A color.", [RIGHT], { open: { symbol: RIGHT } }, "Color"),
    station("Any.", ["Mixer.Mix"], { open: { symbol: "Mixer.Mix" } }, "Short"),
  ]);
  const stationOf = (md: string, n: number) => md.split(/^## /m).find((s) => s.startsWith(`${n}. `))!;

  it("keeps a station whose member ID the analysis lacks, marks it outdated and links no other overload", () => {
    const md = tourMarkdown(tour, { lookup: tourSymbolLookup(paintModel(true)), linkBase: "" });
    const one = stationOf(md, 1);
    expect(one).toContain("A number.");
    expect(one).toContain(`the code of \`${WRONG}\` would open, but the analysis does not have it (outdated).`);
    expect(one).toContain(`selected: \`Paint.Core.Mixer\` and \`${WRONG}\` (not in the analysis)`);
    expect(one).toContain(`- \`${WRONG}\` (not in the analysis): here`);
    expect(one).toContain(`- \`${WRONG}\` · not in the analysis (renamed or removed since the tour was written?)`);
    expect(one).toContain("*This station names symbols the analysis does not have: it may be outdated.*");
    expect(one).not.toContain("Mixer.cs:5");
    expect(one).not.toContain("#L5");
    expect(one).not.toContain("opens at line");
  });

  it("links the overload a member ID names exactly, and every overload of a short name as before", () => {
    const md = tourMarkdown(tour, { lookup: tourSymbolLookup(paintModel(true)), linkBase: "" });
    expect(stationOf(md, 2)).toContain(`the code of \`${RIGHT}\` opens.`);
    expect(stationOf(md, 2)).toContain("- `Paint.Core.Mixer.Mix(Paint.Core.Color)` · method · namespace `Paint.Core` · [`Paint.Core/Mixer.cs:5`](Paint.Core/Mixer.cs#L5)");
    expect(stationOf(md, 3)).toContain("the code of `Mixer.Mix` opens.");
    expect(stationOf(md, 3)).toContain("- `Paint.Core.Mixer.Mix` · method · namespace `Paint.Core` · [`Paint.Core/Mixer.cs:5`](Paint.Core/Mixer.cs#L5)");
    expect(md.match(/may be outdated/g)).toHaveLength(1);
  });

  it("leaves a member ID unchecked when the analysis has no member data", () => {
    const md = tourMarkdown(tour, { lookup: tourSymbolLookup(paintModel(false)) });
    expect(md).not.toContain("outdated");
    expect(md).not.toContain("not in the analysis");
    expect(stationOf(md, 1)).toContain(`the code of \`${WRONG}\` opens at line 2.`);
    expect(stationOf(md, 1)).toContain("- `Paint.Core.Mixer.Mix(int)` · member, not checked (the analysis has no member data) · namespace `Paint.Core` · type in `Paint.Core/Mixer.cs:3`");
  });

  it("keeps two overloads named by their IDs apart in the symbol list, generic or not checked", () => {
    // Without member data: each ID stays an entry of its own, with its parameters.
    const both = tourOf([station("Both.", [WRONG, RIGHT], {}, "Both")]);
    const unchecked = stationOf(tourMarkdown(both, { lookup: tourSymbolLookup(paintModel(false)) }), 1);
    expect(unchecked).toContain("- `Paint.Core.Mixer.Mix(int)` · member, not checked");
    expect(unchecked).toContain("- `Paint.Core.Mixer.Mix(Paint.Core.Color)` · member, not checked");
    // Generic overloads found by their IDs: both listed, each with its own line.
    const model = paintModel(true);
    const mixer = model.types[0]!;
    const one = "m:Paint.Core|Paint.Core.Mixer.Blend<T>(T)";
    const two = "m:Paint.Core|Paint.Core.Mixer.Blend<T>(T, int)";
    model.members!.push(
      { id: one, type: mixer.id, name: "Blend", kind: "method", access: "public", file: 0, start: 11, end: 12, loc: 2 },
      { id: two, type: mixer.id, name: "Blend", kind: "method", access: "public", file: 0, start: 14, end: 15, loc: 2 },
    );
    const generic = stationOf(tourMarkdown(tourOf([station("Generic.", [one, two], {}, "Generic")]), { lookup: tourSymbolLookup(model) }), 1);
    expect(generic).toContain("- `Paint.Core.Mixer.Blend<T>(T)` · method · namespace `Paint.Core` · `Paint.Core/Mixer.cs:11`");
    expect(generic).toContain("- `Paint.Core.Mixer.Blend<T>(T, int)` · method · namespace `Paint.Core` · `Paint.Core/Mixer.cs:14`");
  });
});

describe("pictures of the stations", () => {
  const tour = tourOf([station("One."), station("Two.", [], {}, "A [title] *with* `marks`"), station("Three.")]);

  it("leaves the document as it was without pictures, or with none for any station", () => {
    const plain = tourMarkdown(tour);
    expect(tourMarkdown(tour, { pictures: [] })).toBe(plain);
    expect(tourMarkdown(tour, { pictures: [null, null, null] })).toBe(plain);
    expect(plain).not.toContain("![");
  });

  it("puts each picture under its station's title, with the title as its text and a relative address", () => {
    const md = tourMarkdown(tour, { pictures: ["tour-pictures/shop-01.png", null, "tour-pictures/shop-03.png"] });
    expect(md).toContain("## 1. Station 1\n\n![Station 1](tour-pictures/shop-01.png)\n\nOne.");
    expect(md).toContain("## 2. A \\[title\\] \\*with\\* \\`marks\\`\n\nTwo.");
    expect(md).toContain("## 3. Station 3\n\n![Station 3](tour-pictures/shop-03.png)\n\nThree.");
    expect(md.match(/^!\[/gm)).toHaveLength(2);
  });

  it("escapes the title in the picture's text and encodes its address, so neither ends the picture early", () => {
    const md = tourMarkdown(tour, { pictures: [null, "my pictures/a (1).png", null] });
    expect(md).toContain("![A \\[title\\] \\*with\\* \\`marks\\`](my%20pictures/a%20%281%29.png)");
  });

  it("shows no picture at an absolute address, a drive, outside the document's folder or with control characters", () => {
    for (const bad of ["/tmp/a.png", "C:\\x\\a.png", "C:a.png", "../a.png", "a/../../b.png", "~/a.png", "\\\\server\\a.png", "a\u0000.png", ""]) {
      expect(tourMarkdown(tour, { pictures: [bad, null, null] }), bad).toBe(tourMarkdown(tour));
    }
  });
});
