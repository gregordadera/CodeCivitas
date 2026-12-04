import { describe, expect, it } from "vitest";
import {
  cardFiles,
  FILE_TABS_MAX,
  fileChooser,
  fileName,
  fileOrder,
  mainFileIndex,
  type TypeFile,
} from "../src/ui/type-files.js";
import { codeTitle } from "../src/ui/code.js";

const dir = "Shop.Analysis/Analysis/Roslyn/";
const file = (name: string, start: number, end: number, folder = dir): TypeFile => ({ path: `${folder}${name}`, start, end });
/** A partial class as on the review of a real solution: parts by name first, the main file in the middle. */
const partial: TypeFile[] = [
  file("CodeAnalyzer.AccessorFacts.cs", 8, 68),
  file("CodeAnalyzer.AssemblyAttributes.cs", 7, 135),
  file("CodeAnalyzer.cs", 26, 1847),
  file("CodeAnalyzer.Documents.cs", 11, 153),
  file("CodeAnalyzer.g.cs", 1, 4000),
];

describe("the files of a partial type", () => {
  it("takes the file named like the type as the main file, else the largest", () => {
    expect(mainFileIndex(partial, "Shop.Analysis.Roslyn.CodeAnalyzer")).toBe(2);
    expect(mainFileIndex(partial, "CodeAnalyzer")).toBe(2);
    // Generic names: the file carries the name without the type parameters.
    expect(mainFileIndex([file("Repository.Queries.cs", 1, 10), file("Repository.cs", 1, 5)], "Shop.Repository<T>")).toBe(1);
    // No file named like the type: the one with the most lines of it.
    expect(mainFileIndex([file("A.Part1.cs", 1, 10), file("A.Part2.cs", 1, 90), file("A.Part3.cs", 1, 50)], "A")).toBe(1);
    expect(mainFileIndex([file("A.cs", 1, 10)], "B")).toBe(0);
    expect(mainFileIndex([], "A")).toBe(-1);
  });

  it("orders the main file first, then the others by name", () => {
    expect(fileOrder(partial, "CodeAnalyzer")).toEqual([2, 0, 1, 3, 4]);
    expect(fileName("a\\b\\C.cs")).toBe("C.cs");
  });

  it("folds all but the main file on the card, by file name in the same folder and by path elsewhere", () => {
    const shown = cardFiles([...partial, file("CodeAnalyzer.Extra.cs", 3, 9, "Other/")], "CodeAnalyzer");
    expect(shown.shown).toEqual([{ text: `${dir}CodeAnalyzer.cs:26–1847`, index: 2 }]);
    expect(shown.folded.map((f) => f.text)).toEqual([
      "CodeAnalyzer.AccessorFacts.cs:8–68",
      "CodeAnalyzer.AssemblyAttributes.cs:7–135",
      "CodeAnalyzer.Documents.cs:11–153",
      "Other/CodeAnalyzer.Extra.cs:3–9",
      "CodeAnalyzer.g.cs:1–4000",
    ]);
    expect(shown.folded[0]!.title).toBe(`${dir}CodeAnalyzer.AccessorFacts.cs:8–68`);
    // One or two files stand as they are.
    expect(cardFiles(partial.slice(0, 2), "CodeAnalyzer").folded).toEqual([]);
    expect(cardFiles(partial.slice(0, 2), "CodeAnalyzer").shown).toHaveLength(2);
  });

  it("counts the file in the code panel in the order of its tabs", () => {
    const source = { type: "t:X", path: "p", text: "a", startLine: 1, file: 2, files: 5 } as Parameters<typeof codeTitle>[0];
    expect(codeTitle(source, "CodeAnalyzer", fileOrder(partial, "CodeAnalyzer")).detail).toBe("file 1 of 5");
    expect(codeTitle(source, "CodeAnalyzer").detail).toBe("file 3 of 5");
  });

  it("offers a few files as tabs and many as a list (a partial class of 28 files)", () => {
    expect(fileChooser(0)).toBe("none");
    expect(fileChooser(1)).toBe("none");
    expect(fileChooser(Number.NaN)).toBe("none");
    expect(fileChooser(2)).toBe("tabs");
    expect(fileChooser(FILE_TABS_MAX)).toBe("tabs");
    expect(fileChooser(FILE_TABS_MAX + 1)).toBe("list");
    expect(fileChooser(28)).toBe("list");
  });
});
