import { describe, expect, it } from "vitest";
import { lineTokenizer } from "../src/ui/highlight.js";
import { EditorState } from "@codemirror/state";
import {
  adaptPieces,
  changedLines,
  ColorModel,
  languageOfPath,
  lineSplice,
  type LineTokenizer,
  type Piece,
} from "../src/ui/source-colors.js";

/** A grammar with one state: inside a block comment or not. Each line is one piece in the colour of its start. */
function commentTokenizer(): LineTokenizer<boolean> & { calls: number } {
  const t = {
    calls: 0,
    initial: false,
    line(text: string, inside: boolean) {
      t.calls++;
      let state = inside;
      for (let k = 0; k < text.length - 1; k++) {
        if (!state && text.startsWith("/*", k)) state = true;
        else if (state && text.startsWith("*/", k)) state = false;
      }
      return { pieces: text ? [{ text, color: inside ? "comment" : "code" }] : [], end: state };
    },
    same: (a: boolean, b: boolean) => a === b,
  };
  return t;
}

const all = () => true;
const never = () => false;
const join = (pieces: Piece[]) => pieces.map((p) => p.text).join("");

describe("lineSplice", () => {
  it("replaces only the lines an edit touched", () => {
    expect(lineSplice(["a", "b", "c"], "a\nB\nc")).toEqual({ from: 1, removed: 1, added: ["B"] });
    expect(lineSplice(["a", "b", "c"], "a\nb\nx\nc")).toEqual({ from: 2, removed: 1, added: ["x", "c"] });
    expect(lineSplice(["a", "b", "c"], "a\nc")).toEqual({ from: 1, removed: 2, added: ["c"] });
    expect(lineSplice(["a", "b"], "a\nb\n")).toEqual({ from: 1, removed: 1, added: ["b", ""] });
    expect(lineSplice([""], "x")).toEqual({ from: 0, removed: 1, added: ["x"] });
    expect(lineSplice(["x", "x", "x"], "x\nx")).toEqual({ from: 1, removed: 2, added: ["x"] });
  });

  it("always rebuilds the new text, for random edits", () => {
    let seed = 7;
    const rnd = (n: number) => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff) % n);
    const alphabet = ["a", "b", "\n", "\n", "x", " "];
    for (let round = 0; round < 3000; round++) {
      const old = Array.from({ length: rnd(12) }, () => alphabet[rnd(alphabet.length)]).join("");
      const at = rnd(old.length + 1);
      const cut = rnd(old.length - at + 1);
      const insert = Array.from({ length: rnd(5) }, () => alphabet[rnd(alphabet.length)]).join("");
      const next = old.slice(0, at) + insert + old.slice(at + cut);
      const lines = old.split("\n");
      const s = lineSplice(lines, next);
      const rebuilt = [...lines.slice(0, s.from), ...s.added, ...lines.slice(s.from + s.removed)];
      expect(rebuilt.join("\n")).toBe(next);
    }
  });
});

describe("changedLines", () => {
  it("turns CodeMirror changes into the lines they replaced, for random edits", () => {
    let seed = 11;
    const rnd = (n: number) => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff) % n);
    const bits = ["a", "\n", "xy", "\n\n", ""];
    let state = EditorState.create({ doc: "one\ntwo\nthree" });
    const model = new ColorModel(state.doc.toString());
    for (let round = 0; round < 500; round++) {
      const len = state.doc.length;
      // One or two changes in one transaction, as a multi-range paste would make.
      const a = rnd(len + 1);
      const b = Math.min(len, a + rnd(4));
      const changes = [{ from: a, to: b, insert: bits[rnd(bits.length)]! }];
      if (rnd(3) === 0 && b + 2 <= len) changes.push({ from: b + 1 + rnd(len - b - 1), to: len, insert: bits[rnd(bits.length)]! });
      const tr = state.update({ changes });
      const ranges: [number, number, number, number][] = [];
      tr.changes.iterChangedRanges((fa, ta, fb, tb) => ranges.push([fa, ta, fb, tb]));
      if (ranges.length) model.replaceLines(changedLines(state.doc, tr.state.doc, ranges));
      state = tr.state;
      expect(model.text).toBe(state.doc.toString());
    }
  });
});

describe("languageOfPath", () => {
  it("names the language like the server", () => {
    expect(languageOfPath("src/A.cs")).toBe("csharp");
    expect(languageOfPath("App.CSPROJ")).toBe("xml");
    expect(languageOfPath("a.vb")).toBe("vb");
    expect(languageOfPath("README")).toBe("text");
    expect(languageOfPath("dir.cs/file")).toBe("text");
  });
});

describe("adaptPieces", () => {
  const old: Piece[] = [{ text: "var", color: "kw" }, { text: " x = " }, { text: "\"hi\"", color: "str" }, { text: ";" }];
  it("keeps the colours around a typed character", () => {
    const got = adaptPieces(old, 'var x = "hi";', 'var x = "hio";');
    expect(join(got)).toBe('var x = "hio";');
    expect(got).toEqual([{ text: "var", color: "kw" }, { text: " x = " }, { text: '"hio"', color: "str" }, { text: ";" }]);
  });
  it("handles deletion, typing at the start and an empty old line", () => {
    expect(join(adaptPieces(old, 'var x = "hi";', 'var x = "i";'))).toBe('var x = "i";');
    expect(adaptPieces(old, 'var x = "hi";', 'Xvar x = "hi";')[0]).toEqual({ text: "Xvar", color: "kw" });
    expect(adaptPieces([], "", "abc")).toEqual([{ text: "abc" }]);
    expect(adaptPieces(old, 'var x = "hi";', "")).toEqual([]);
  });
});

describe("ColorModel", () => {
  it("colours a new text, then on an edit only the lines up to where the state is the same again", () => {
    const tok = commentTokenizer();
    const model = new ColorModel(Array.from({ length: 100 }, (_, k) => `line ${k}`).join("\n"));
    model.setTokenizer(tok);
    expect(model.pending).toBe(true);
    expect(model.work(never)).toHaveLength(100);
    expect(model.pending).toBe(false);
    expect(tok.calls).toBe(100);

    // A character in line 50 does not change the state: one line again. Its adapted colours were already right,
    // so no row has to be drawn again.
    tok.calls = 0;
    expect(model.setText(model.text.replace("line 50", "line 5x0"))).toEqual({ from: 50, removed: 1, added: ["line 5x0"] });
    expect(model.work(never)).toEqual([]);
    expect(tok.calls).toBe(1);
    model.setText(model.text.replace("line 5x0", "line 5x0 /* */"));
    expect(model.work(never)).toEqual([]);
    model.setText(model.text.replace("line 5x0 /* */", "/* */ line 5x0"));
    expect(model.pieces(50)).toEqual([{ text: "/* */ line 5x0", color: "code" }]);

    // Opening a comment changes every line after it.
    tok.calls = 0;
    model.setText(model.text.replace("line 60", "line 60 /*"));
    expect(model.work(never)).toEqual(Array.from({ length: 39 }, (_, k) => 61 + k));
    expect(model.pieces(80)[0]!.color).toBe("comment");
    // Closing it two lines further: three lines, and the rest is code again.
    tok.calls = 0;
    model.setText(model.text.replace("line 62", "*/ line 62"));
    model.work(never);
    expect(model.pieces(80)[0]!.color).toBe("code");
    expect(model.pieces(61)[0]!.color).toBe("comment");
    expect(tok.calls).toBeLessThanOrEqual(40);
  });

  it("works in slices, keeps the old colours meanwhile and stays right across interrupted passes", () => {
    const tok = commentTokenizer();
    const lines = Array.from({ length: 200 }, (_, k) => `l${k}`);
    const model = new ColorModel(lines.join("\n"));
    model.setTokenizer(tok);
    model.work(never);
    // Open a comment at 10, colour only a part, then open another one further down, then close the first.
    model.setText(model.text.replace("l10\n", "l10 /*\n"));
    let slice = 0;
    model.work(() => ++slice > 20);
    expect(model.pending).toBe(true);
    expect(model.pieces(150)[0]!.color).toBe("code"); // not reached yet: the previous colour
    model.setText(model.text.replace("l120\n", "l120 /*\n"));
    model.setText(model.text.replace("l10 /*\n", "l10\n"));
    while (model.pending) model.work(() => true);
    // Same as colouring the final text from scratch.
    const fresh = new ColorModel(model.text);
    fresh.setTokenizer(commentTokenizer());
    fresh.work(never);
    for (let row = 0; row < model.lineCount; row++) expect(model.pieces(row)).toEqual(fresh.pieces(row));
    expect(model.pieces(100)[0]!.color).toBe("code");
    expect(model.pieces(150)[0]!.color).toBe("comment");
  });

  it("adapts the colours of an edited line until it is coloured, and starts over for a new tokenizer", () => {
    const tok = commentTokenizer();
    const model = new ColorModel("a\n/* b\nc */\nd");
    model.setTokenizer(tok);
    model.work(never);
    model.setText("a\n/* b\nc x */\nd");
    expect(model.pieces(2)).toEqual([{ text: "c x */", color: "comment" }]);
    // A line break typed into a line: both halves keep their colours.
    model.setText("a\n/* b\nc x\n */\nd");
    expect(model.pieces(2)).toEqual([{ text: "c x", color: "comment" }]);
    expect(model.pieces(3)).toEqual([{ text: " */", color: "comment" }]);
    model.work(never);
    tok.calls = 0;
    model.setTokenizer(tok);
    expect(model.pending).toBe(true);
    model.work(never);
    expect(tok.calls).toBe(model.lineCount);
    expect(model.setText(model.text)).toBeNull();
  });

  it("matches colouring from scratch with the C# grammar after random edits", async () => {
    const tok = (await lineTokenizer("csharp", "light"))!;
    const base = [
      "class A {",
      '  string s = $"x {y} z";',
      '  string v = @"one',
      'two ""q"" three";',
      '  string r = """',
      '    raw "text" {b}',
      '    """;',
      "  /* block",
      "     comment */",
      "  int n = 1; // end",
      "}",
    ].join("\n");
    const model = new ColorModel(base);
    model.setTokenizer(tok);
    model.work(never);
    let seed = 3;
    const rnd = (n: number) => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff) % n);
    const bits = ['"', "/*", "*/", "\n", "@", "$", '"""', "{", "}", "x", " "];
    for (let round = 0; round < 60; round++) {
      const text = model.text;
      const at = rnd(text.length + 1);
      const next = text.slice(0, at) + bits[rnd(bits.length)] + text.slice(at + rnd(3));
      model.setText(next);
      let slice = 0;
      model.work(() => ++slice > 3);
    }
    while (model.pending) model.work(all);
    const fresh = new ColorModel(model.text);
    fresh.setTokenizer(tok);
    fresh.work(never);
    for (let row = 0; row < model.lineCount; row++) {
      expect(join(model.pieces(row))).toBe(model.lineText(row));
      expect(model.pieces(row)).toEqual(fresh.pieces(row));
    }
  });

  it("colours C# strings and comments with the code panel's theme colours", async () => {
    const light = (await lineTokenizer("csharp", "light"))!;
    const dark = (await lineTokenizer("csharp", "dark"))!;
    const text = 'var s = $"a {b} c";\nvar v = @"one\ntwo";\n/* x\ny */ int z;';
    const colours = (tok: LineTokenizer) => {
      const model = new ColorModel(text);
      model.setTokenizer(tok);
      model.work(never);
      return model;
    };
    const l = colours(light);
    const d = colours(dark);
    const colourOf = (model: ColorModel, row: number, part: string) => model.pieces(row).find((p) => p.text.includes(part))?.color;
    // The second line of the verbatim string is a string, the second line of the comment a comment.
    expect(colourOf(l, 2, "two")).toBe(colourOf(l, 1, "one"));
    expect(colourOf(l, 4, "y")).toBe(colourOf(l, 3, "x"));
    expect(colourOf(l, 4, "int")).not.toBe(colourOf(l, 4, "y"));
    expect(colourOf(l, 0, "var")).toMatch(/^#[0-9a-f]{6}$/i);
    expect(colourOf(d, 0, "var")).not.toBe(colourOf(l, 0, "var"));
    expect(await lineTokenizer("text", "light")).toBeNull();
  });

  it("keeps raw string literals over several lines a string, and code after them code", async () => {
    const light = (await lineTokenizer("csharp", "light"))!;
    const text = ['var r = """', '    a "quoted" {brace}', '    """;', 'var j = $$"""', '    {"v": {{x}}}', '    """;', "int after = 1;"].join("\n");
    const model = new ColorModel(text);
    model.setTokenizer(light);
    model.work(never);
    const colourOf = (row: number, part: string) => model.pieces(row).find((p) => p.text.includes(part))?.color;
    const string = colourOf(0, '"""');
    expect(colourOf(1, "quoted")).toBe(string);
    expect(colourOf(4, '"v"')).toBe(string);
    expect(colourOf(6, "int")).not.toBe(string);
    expect(colourOf(6, "int")).toBe(colourOf(0, "var"));
  });
});

describe("the editor module", () => {
  it("loads outside a browser, so a broken theme or extension fails here and not in the dialog", async () => {
    const { SourceSurface } = await import("../src/ui/source-surface.js");
    expect(typeof SourceSurface).toBe("function");
  });
});
