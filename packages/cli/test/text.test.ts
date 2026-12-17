import { describe, expect, it } from "vitest";
import {
  agentLines,
  aicbMissingText,
  aicbStartedText,
  alreadyShownText,
  cannotWriteText,
  emptyCityText,
  helpText,
  filtersBesideText,
  manySolutionsText,
  noSolutionText,
  quote,
  serverCommand,
  silentHolderText,
  slowAnswerText,
  stuckStartText,
  waitingForStartText,
} from "../src/text.js";

const linux = { platform: "linux", viaNpx: true };
const windows = { platform: "win32", viaNpx: true };

describe("agent lines", () => {
  it("give one line per agent, each starting `codecivitas mcp`", () => {
    const lines = agentLines(linux);
    expect(lines.map((l) => l.agent)).toEqual(["Claude Code", "Codex", "OpenCode"]);
    expect(lines[0]!.line).toBe("claude mcp add codecivitas -- npx -y codecivitas mcp");
    expect(lines[1]!.line).toBe("codex mcp add codecivitas -- npx -y codecivitas mcp");
    expect(lines[2]!.line).toBe('opencode.json: "mcp": { "codecivitas": { "type": "local", "command": ["npx", "-y", "codecivitas", "mcp"] } }');
  });

  it("start npx through cmd /c on Windows, where hosts spawn without a shell", () => {
    expect(serverCommand(windows)).toEqual(["cmd", "/c", "npx", "-y", "codecivitas", "mcp"]);
    expect(agentLines(windows)[0]!.line).toBe("claude mcp add codecivitas -- cmd /c npx -y codecivitas mcp");
  });

  it("use the installed command when CodeCivitas was not run through npx", () => {
    expect(serverCommand({ platform: "darwin", viaNpx: false })).toEqual(["codecivitas", "mcp"]);
  });

  it("are valid JSON for OpenCode", () => {
    const line = agentLines(windows)[2]!.line;
    const json = JSON.parse(`{${line.slice(line.indexOf('"mcp"'))}}`) as { mcp: { codecivitas: { command: string[] } } };
    expect(json.mcp.codecivitas.command).toEqual(serverCommand(windows));
  });
});

describe("help", () => {
  const help = helpText("1.2.3", linux);

  it("names every option and the three ways to run", () => {
    for (const word of ["--port", "--no-browser", "--no-aicb", "--aicb", "--aicb-shared", "AICB_SHARED=1", "--new-window", "--source", "--verbose", "--version", "--help", "codecivitas help", "--sample", "codecivitas mcp"]) {
      expect(help).toContain(word);
    }
    expect(help).toContain("CodeCivitas 1.2.3");
  });

  it("does not tie the city to .NET in its first line: a model in the open format opens too", () => {
    const first = help.split("\n")[0];
    expect(first).toBe("CodeCivitas 1.2.3: your code as a 3D city, from a C# solution or an open-format model, such as one of TypeScript.");
  });

  it("names more agents than one, and how to get AICB", () => {
    for (const agent of ["Claude Code", "Codex", "OpenCode"]) expect(help).toContain(agent);
    expect(help).toContain("dotnet tool install -g aicb-roslyn-mcp");
  });

  it("says what each agent needs beside its line: AICB with its export tools, Codex's timeouts, OpenCode's", () => {
    expect(help).toContain("codex mcp add aicb --env AICB_MCP_TOOLS=lean,model-export -- aicb mcp");
    expect(help).toContain("Claude Code: -e in place of --env");
    // The leave for export_model is only for an AICB that still listed it as destructive.
    // No advice for an AICB that was never on NuGet (before 0.5.530.242 export_model needed leave in Codex).
    expect(help).not.toContain("approval_mode");
    expect(help).not.toContain("0.5.530.");
    for (const word of ["startup_timeout_sec = 60", "tool_timeout_sec = 600", "60000"]) {
      expect(help).toContain(word);
    }
  });

  // 36 lines: what Codex and OpenCode need beside the agent lines takes one more line than the space gained;
  // 37 with `codecivitas zoning export`, one line; 38 with `codecivitas tours markdown`, one line; 39 with
  // `codecivitas bookmarks export`, one line; still 39 with
  // `codecivitas city export`, one line, as `codecivitas tours check` says the same in one line less; 40 with
  // `--pictures` and `codecivitas tours pdf`, one line; 41 with `codecivitas show`, one line; 42 with what the page of
  // `codecivitas city export` holds besides the names (zoning reasons, tour texts), one line; 44 with `codecivitas validate`, two lines; 45 with `--source`, one line.
  it("fits a terminal: short, and no line wider than 120 columns except the OpenCode line", () => {
    const lines = help.split("\n");
    expect(lines.length).toBeLessThanOrEqual(45);
    expect(lines.filter((l) => l.length > 120 && !l.includes("opencode.json"))).toEqual([]);
  });
});

describe("messages", () => {
  it("say what to do when no solution is here", () => {
    const text = noSolutionText(["Shop-1a.model.json"]);
    expect(text).toContain("codecivitas path/to/App.sln");
    expect(text).toContain("codecivitas Shop-1a.model.json");
    expect(text).toContain("codecivitas --sample");
  });

  it("name the solution filters beside the solution opened", () => {
    const one = filtersBesideText("Roslyn.slnx", ["Compilers.slnf"]);
    expect(one).toContain("a solution filter (Compilers.slnf)");
    expect(one).toContain("codecivitas Compilers.slnf");
    expect(filtersBesideText("R.slnx", ["a.slnf", "b.slnf", "c.slnf", "My d.slnf"])).toContain('4 solution filters (a.slnf, b.slnf, c.slnf and 1 more)');
  });

  it("list several solutions as commands to copy, quoted when needed", () => {
    const text = manySolutionsText(["A.sln", "My App/B.slnx"]);
    expect(text).toContain("codecivitas A.sln");
    expect(text).toContain('codecivitas "My App/B.slnx"');
    expect(manySolutionsText(Array.from({ length: 20 }, (_, i) => `S${i}.sln`))).toContain("and 8 more");
  });

  it("tell how to install AICB, and offer the sample", () => {
    const text = aicbMissingText("aicb", true);
    expect(text).toContain("dotnet tool install -g aicb-roslyn-mcp");
    expect(text).toContain("codecivitas --sample");
    expect(aicbMissingText("/opt/aicb", false)).toContain("/opt/aicb");
  });

  it("name the running window on a second start, without its token", () => {
    const again = "codecivitas Shop.sln --new-window";
    const opened = alreadyShownText("solution", { role: "window", port: 4787, pid: 1234 }, { opened: true }, again);
    expect(opened.split("\n")[0]).toBe("CodeCivitas is already showing this solution: http://localhost:4787");
    expect(opened).toContain("Opened its window in your browser.");
    expect(opened).toContain("process 1234");
    expect(opened).not.toContain("token");
    expect(opened).not.toContain("--new-window");

    const address = alreadyShownText("model", { role: "window", port: 4787, pid: 1 }, { opened: false, launchUrl: "http://localhost:4787/?launch=x" }, again);
    expect(address).toContain("this model");
    expect(address).toContain("Open it with: http://localhost:4787/?launch=x  (works once, within two minutes)");
    // No address could be handed out (a home others may read): where the full one is.
    expect(alreadyShownText("solution", { role: "window", port: 4787, pid: 1 }, { opened: false }, again)).toContain("Window line in the terminal where it runs");
    expect(alreadyShownText("solution", { role: "agent", port: 4787, pid: 1 }, { opened: false }, again)).toContain("codecivitas_open returns it");

    const agent = alreadyShownText("solution", { role: "agent", port: 4790, pid: 2 }, { opened: true }, again);
    expect(agent.split("\n")[0]).toBe("Your agent's CodeCivitas is already showing this solution: http://localhost:4790");
    expect(agent).toContain(again);
    expect(alreadyShownText("sample", { role: "agent", port: 4790, pid: 2 }, { opened: true }, again)).toContain("the sample city");
  });

  it("say when a start waits for another, gives up on it, or takes over from a silent one", () => {
    expect(waitingForStartText("solution")).toBe("Another CodeCivitas is starting for this solution; waiting for its window …");
    const stuck = stuckStartText("solution", 77, 60, "codecivitas Shop.sln --new-window");
    expect(stuck).toContain("process 77");
    expect(stuck).toContain("not ready after 60 s");
    expect(stuck).toContain("codecivitas Shop.sln --new-window");
    expect(slowAnswerText("solution", 9)).toBe("The CodeCivitas that shows this solution (process 9) has not answered yet; waiting a moment …");
    expect(silentHolderText("sample", 9)).toBe("The CodeCivitas that showed the sample city (process 9) does not answer; starting a new one.");
  });

  it("explain an empty city, with what the analyser noted", () => {
    expect(emptyCityText("solution", { projects: 3, types: 40 })).toBeNull();
    const none = emptyCityText("solution", { projects: 0, types: 0 })!;
    expect(none.split("\n")[0]).toBe("The solution has no projects (or none could be loaded): the city is empty.");
    expect(none).toContain("dotnet build");
    const noted = emptyCityText("solution", { projects: 0, types: 0 }, ["a", "b", "c", "d", "e"])!;
    expect(noted.split("\n")).toEqual([
      "The solution has no projects (or none could be loaded): the city is empty.",
      "  AICB: a",
      "  AICB: b",
      "  AICB: c",
      "  … and 2 more notes",
    ]);
    expect(emptyCityText("solution", { projects: 2, types: 0 })).toContain("The 2 projects hold no types (or none could be analysed)");
    expect(emptyCityText("solution", { projects: 1, types: 0 })).toContain("The project holds no types");
    expect(emptyCityText("model", { projects: 0, types: 0 })).toBe("The model has no projects: the city is empty.");
    expect(emptyCityText("model", { projects: 4, types: 0 })).toBe("The model has no types: the city has no buildings.");
  });

  it("quote only what the shell would split", () => {
    expect(quote("src/Shop.sln")).toBe("src/Shop.sln");
    expect(quote("C:/My Code/Shop.sln")).toBe('"C:/My Code/Shop.sln"');
  });
});

describe("the line that names AICB at the start", () => {
  it("says shared and the server's process in shared mode, and plainly when shared was asked for but AICB works alone", () => {
    expect(aicbStartedText("0.5.530.240+abc", { shared: true, sharedAsked: true, pid: 4321 })).toBe("AICB 0.5.530.240 · shared (server process 4321)");
    expect(aicbStartedText("0.5.530.240", { sharedAsked: true, pid: 77 })).toBe("AICB 0.5.530.240 · not shared: this AICB works alone (an AICB without shared mode, or its shared server runs another version)");
    expect(aicbStartedText("0.5.530.240", { pid: 77 })).toBe("AICB 0.5.530.240");
    expect(aicbStartedText("0.5.530.240", undefined)).toBe("AICB 0.5.530.240");
  });
});

describe("a file CodeCivitas may not write (final check before 0.1)", () => {
  it("names the file and the way out, instead of a stack trace or a sentence about ports", () => {
    const text = cannotWriteText({ code: "EACCES", syscall: "mkdir", path: "/home/u/.codecivitas/sample" })!;
    expect(text.split("\n")[0]).toBe("Cannot write /home/u/.codecivitas/sample (EACCES). CodeCivitas may not write there.");
    expect(text).toContain("Set CODECIVITAS_HOME to a folder you may write");
    expect(cannotWriteText({ code: "ENOSPC", syscall: "write", path: "x" })).toContain("The disk is full.");
    expect(cannotWriteText({ code: "EROFS" })).toContain("Cannot write a file CodeCivitas keeps (EROFS).");
  });

  it("leaves a port that may not be used, and every other error, to their own words", () => {
    expect(cannotWriteText({ code: "EACCES", syscall: "listen" })).toBeNull();
    expect(cannotWriteText({ code: "ENOENT", path: "x" })).toBeNull();
    expect(cannotWriteText({})).toBeNull();
  });
});
