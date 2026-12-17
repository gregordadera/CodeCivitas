import { describe, expect, it } from "vitest";
import { parseArgs, targetKind } from "../src/args.js";

const terminal = { interactive: true };

describe("parseArgs", () => {
  it("opens the solution named, with the defaults", () => {
    expect(parseArgs(["Shop.sln"], terminal)).toEqual({ kind: "open", target: "Shop.sln", options: { browser: true, aicb: true, verbose: false, newWindow: false } });
  });

  it("looks in the current folder without a name", () => {
    expect(parseArgs([], terminal)).toMatchObject({ kind: "open", target: null });
  });

  it("serves MCP when started without arguments and without a terminal (an MCP host)", () => {
    expect(parseArgs([], { interactive: false })).toMatchObject({ kind: "mcp", implicit: true });
    // With any argument the user meant something; no guessing then.
    expect(parseArgs(["--no-browser"], { interactive: false })).toMatchObject({ kind: "open", target: null });
  });

  it("serves MCP on `mcp`, and refuses a file beside it", () => {
    expect(parseArgs(["mcp"], terminal)).toMatchObject({ kind: "mcp", implicit: false });
    expect(parseArgs(["mcp", "--port", "4881"], terminal)).toMatchObject({ kind: "mcp", options: { port: 4881 } });
    expect(parseArgs(["mcp", "Shop.sln"], terminal).kind).toBe("error");
    expect(parseArgs(["mcp", "--sample"], terminal).kind).toBe("error");
  });

  it("reads every option, in both spellings of a value", () => {
    const c = parseArgs(["--port", "4881", "--no-browser", "--no-aicb", "--aicb=C:/tools/aicb.exe", "--verbose", "--new-window", "--view-dir", "w", "x.slnx"], terminal);
    expect(c).toEqual({
      kind: "open",
      target: "x.slnx",
      options: { port: 4881, browser: false, aicb: false, aicbCommand: "C:/tools/aicb.exe", viewDir: "w", verbose: true, newWindow: true },
    });
    expect(parseArgs(["--sample", "--new-window"], terminal)).toMatchObject({ kind: "sample", options: { newWindow: true } });
    expect(parseArgs(["mcp", "--new-window"], terminal).kind).toBe("error");
    expect(parseArgs(["--port=4882"], terminal)).toMatchObject({ options: { port: 4882 } });
  });

  it("starts AICB in its shared mode on --aicb-shared, only where it starts one", () => {
    expect(parseArgs(["--aicb-shared", "Shop.sln"], terminal)).toEqual({ kind: "open", target: "Shop.sln", options: { browser: true, aicb: true, aicbShared: true, verbose: false, newWindow: false } });
    expect(parseArgs(["Shop.sln"], terminal)).not.toHaveProperty("options.aicbShared");
    expect(parseArgs(["--aicb-shared", "--no-aicb", "Shop.sln"], terminal)).toMatchObject({ kind: "error", message: expect.stringContaining("--no-aicb") });
    expect(parseArgs(["mcp", "--aicb-shared"], terminal)).toMatchObject({ kind: "error", message: expect.stringContaining("AICB_SHARED=1") });
    expect(parseArgs(["--sample", "--aicb-shared"], terminal).kind).toBe("error");
    expect(parseArgs(["--aicb-shared=1"], terminal).kind).toBe("error");
  });

  it("takes the server's --open as the file", () => {
    expect(parseArgs(["--open", "a.model.json"], terminal)).toMatchObject({ kind: "open", target: "a.model.json" });
  });

  it("takes the source folder of a model file with --source, and of nothing else", () => {
    const options = { browser: true, aicb: true, verbose: false, newWindow: false };
    expect(parseArgs(["shop.model.json", "--source", "../shop"], terminal)).toEqual({ kind: "open", target: "shop.model.json", source: "../shop", options });
    expect(parseArgs(["--source=C:/work/shop", "--open", "shop.model.json"], terminal)).toMatchObject({ kind: "open", target: "shop.model.json", source: "C:/work/shop" });
    expect(parseArgs(["shop.model.json"], terminal)).not.toHaveProperty("source");
    for (const argv of [["--source", "x"], ["Shop.sln", "--source", "x"], ["shop", "--source", "x"], ["--sample", "--source", "x"], ["mcp", "--source", "x"], ["validate", "shop.model.json", "--source", "x"], ["city", "export", "Shop.sln", "--source", "x"]]) {
      expect(parseArgs(argv, terminal), argv.join(" ")).toMatchObject({ kind: "error", message: expect.stringContaining("--source") });
    }
    expect(parseArgs(["shop.model.json", "--source"], terminal)).toMatchObject({ kind: "error", message: "--source needs a value." });
    // The export of a model file takes the folder it was opened with, as that window (city-export.test.ts).
    expect(parseArgs(["city", "export", "shop.model.json", "--source", "x"], terminal)).toMatchObject({ kind: "city-export", source: "x" });
  });

  it("opens the sample city, alone", () => {
    expect(parseArgs(["--sample", "--port", "4881"], terminal)).toMatchObject({ kind: "sample", options: { port: 4881 } });
    expect(parseArgs(["--sample", "Shop.sln"], terminal).kind).toBe("error");
  });

  it("refuses an option that would do nothing, instead of taking it in silence", () => {
    // Under mcp CodeCivitas starts no AICB, and its whole log goes to stderr anyway.
    for (const extra of [["--aicb", "x"], ["--aicb=x"], ["--no-aicb"], ["--verbose"]]) {
      const c = parseArgs(["mcp", ...extra], terminal);
      expect(c, extra.join(" ")).toMatchObject({ kind: "error", message: expect.stringContaining(extra[0]!.split("=")[0]!) });
      expect(c, extra.join(" ")).toMatchObject({ message: expect.stringContaining("under mcp") });
    }
    // The sample city needs no AICB.
    for (const extra of [["--aicb", "x"], ["--no-aicb"], ["--aicb-shared"]]) {
      expect(parseArgs(["--sample", ...extra], terminal), extra.join(" ")).toMatchObject({ kind: "error", message: `${extra[0]} does not go with --sample: the sample city needs no AICB.` });
    }
    // What does work under mcp stays, and so does the AICB of the environment (meant for windows).
    expect(parseArgs(["mcp", "--port", "4881", "--no-browser", "--view-dir", "w"], terminal)).toMatchObject({ kind: "mcp", options: { port: 4881, browser: false, viewDir: "w" } });
    expect(parseArgs(["mcp"], { ...terminal, env: { CODECIVITAS_AICB: "C:/tools/aicb.exe" } }).kind).toBe("mcp");
    expect(parseArgs(["--sample"], { ...terminal, env: { CODECIVITAS_AICB: "C:/tools/aicb.exe" } }).kind).toBe("sample");
    expect(parseArgs(["--sample", "--verbose", "--no-browser"], terminal)).toMatchObject({ kind: "sample", options: { verbose: true, browser: false } });
  });

  it("answers help and version before anything else", () => {
    expect(parseArgs(["--help"], terminal)).toEqual({ kind: "help" });
    expect(parseArgs(["-h", "--bogus-later"], terminal).kind).toBe("error");
    expect(parseArgs(["help"], terminal)).toEqual({ kind: "help" });
    expect(parseArgs(["Shop.sln", "-h"], terminal)).toEqual({ kind: "help" });
    expect(parseArgs(["--version"], terminal)).toEqual({ kind: "version" });
    expect(parseArgs(["-v"], terminal)).toEqual({ kind: "version" });
  });

  it("names what is wrong", () => {
    expect(parseArgs(["--bogus"], terminal)).toEqual({ kind: "error", message: "Unknown option --bogus." });
    expect(parseArgs(["--port"], terminal)).toEqual({ kind: "error", message: "--port needs a value." });
    expect(parseArgs(["--port", "--no-browser"], terminal)).toEqual({ kind: "error", message: "--port needs a value." });
    for (const bad of ["0", "65536", "80a", "-1", "4.5"]) expect(parseArgs([`--port=${bad}`], terminal).kind).toBe("error");
    expect(parseArgs(["a.sln", "b.sln"], terminal)).toEqual({ kind: "error", message: "Open one file at a time, not 2." });
    expect(parseArgs(["--no-browser=yes"], terminal).kind).toBe("error");
  });

  it("takes the environment the server reads, and options win over it", () => {
    const env = { CODECIVITAS_PORT: "4881", CODECIVITAS_NO_BROWSER: "1", CODECIVITAS_AICB: "/opt/aicb" };
    expect(parseArgs([], { ...terminal, env })).toMatchObject({ options: { port: 4881, browser: false, aicbCommand: "/opt/aicb" } });
    expect(parseArgs(["--port", "4882"], { ...terminal, env })).toMatchObject({ options: { port: 4882 } });
    expect(parseArgs([], { ...terminal, env: { CODECIVITAS_PORT: "x" } }).kind).toBe("error");
  });

  it("takes everything after -- as a file, even when it looks like an option", () => {
    expect(parseArgs(["--", "--odd.sln"], terminal)).toMatchObject({ kind: "open", target: "--odd.sln" });
  });
});

describe("targetKind", () => {
  it("tells solutions, models and projects apart", () => {
    expect(targetKind("A.sln")).toBe("solution");
    expect(targetKind("src/A.SLNX")).toBe("solution");
    expect(targetKind("Compilers.slnf")).toBe("solution");
    expect(targetKind("A.model.json")).toBe("model");
    expect(targetKind("A.csproj")).toBe("project");
    expect(targetKind("A.vbproj")).toBe("project");
    expect(targetKind("A.cs")).toBe("other");
  });
});
