// What the other test files reach only in passing: finding and asking the executable, the environment AICB starts
// with, what the provider reads from AICB's version and tool list, the checks of a runtime call's request, and the
// small readers of AICB's messages and files. Against the fake AICB where a process is needed.
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it, vi } from "vitest";
import { CHANGE_SET_BYTES_MAX, LIVE_TOOL_SET } from "@codecivitas/core";
import {
  AicbProvider,
  DEFAULT_AICB_LAUNCH,
  EXPORT_ONLY_TOOLS,
  LIVE_NAME_MAX,
  aicbCodeOf,
  batchCommandLine,
  findExecutable,
  probeVersion,
  sidecarPathOf,
  type AicbLaunch,
} from "../src/index.js";
// `aicb --version` of the stand-in answered without a process (see the module).
import "./fake-version.js";

const fake = fileURLToPath(new URL("./fake-aicb.mjs", import.meta.url));
const providers: AicbProvider[] = [];
const launch = (env: Record<string, string> = {}): AicbLaunch => ({ command: process.execPath, args: [fake], env: { ...DEFAULT_AICB_LAUNCH.env, ...env } });
async function start(env: Record<string, string> = {}, options: { live?: boolean } = {}): Promise<AicbProvider> {
  const p = await AicbProvider.start(launch(env), options);
  providers.push(p);
  return p;
}
afterEach(async () => {
  vi.unstubAllEnvs();
  await Promise.all(providers.splice(0).map((p) => p.close()));
});

/** Up to three starts of the fake, each a Node process with the MCP SDK. */
const STARTS_MS = 30_000;
// Every test with the fake starts it at least once; under the load of a full parallel run a start takes seconds.
vi.setConfig({ testTimeout: 20_000 });

describe("finding the executable", () => {
  it("takes a path as it is, finds a name on PATH (with PATHEXT on Windows), and nothing else", () => {
    const dir = mkdtempSync(join(tmpdir(), "codecivitas-exe-"));
    const windows = process.platform === "win32";
    const file = join(dir, windows ? "tool.cmd" : "tool");
    writeFileSync(file, "");
    // On Windows a name without extension is tried with each of PATHEXT, in its spelling.
    const found = windows ? join(dir, "tool") + ".CMD" : file;
    // Empty entries are skipped, a quoted one is read without its quotes.
    const env = { PATH: ["", " ", `"${dir}"`].join(delimiter), PATHEXT: ".EXE;.CMD" };
    expect(findExecutable("tool", env)).toBe(found);
    expect(findExecutable(file, env)).toBe(file);
    expect(findExecutable("tool-that-is-not-there", env)).toBeNull();
    expect(findExecutable(join(dir, "missing"), env)).toBeNull();
    // A folder is no executable.
    mkdirSync(join(dir, "folder"));
    expect(findExecutable(join(dir, "folder"), env)).toBeNull();
    // `Path`, as Windows spells it, when there is no `PATH`.
    expect(findExecutable("tool", { Path: dir, PATHEXT: ".CMD" })).toBe(found);
  });
});

describe("asking AICB for its version", () => {
  it("runs the launch without mcp and with --version, in the environment given", async () => {
    await expect(probeVersion(process.execPath, [fake, "mcp"], 10_000, { FAKE_AICB_VERSION: "0.5.530.218+22c5f4291" })).resolves.toBe("0.5.530.218");
  });

  it("is null for an answer that is no version, and for a program that does not answer in time", async () => {
    const dir = mkdtempSync(join(tmpdir(), "codecivitas-probe-"));
    const prose = join(dir, "prose.mjs");
    writeFileSync(prose, "console.log('hello');\n");
    await expect(probeVersion(process.execPath, [prose], 10_000)).resolves.toBeNull();
    const slow = join(dir, "slow.mjs");
    writeFileSync(slow, "setTimeout(() => console.log('1.2.3'), 10000);\n");
    await expect(probeVersion(process.execPath, [slow], 300)).resolves.toBeNull();
  });

  it("quotes the command line of a .cmd or .bat file for cmd.exe, each part whole", () => {
    expect(batchCommandLine("C:\\Program Files\\x\\aicb.cmd", ["--version"])).toBe('C:\\Program^ Files\\x\\aicb.cmd ^^^"--version^^^"');
    // A quote, a trailing backslash and the characters of cmd.exe stay the argument's own.
    expect(batchCommandLine("aicb.cmd", ['say "hi"', "dir\\", "a&b|c"])).toBe(
      'aicb.cmd ^^^"say^^^ \\^^^"hi\\^^^"^^^" ^^^"dir\\\\^^^" ^^^"a^^^&b^^^|c^^^"',
    );
  });

  it.runIf(process.platform === "win32")("asks a .cmd in a folder with a space in its path, its arguments whole", async () => {
    const dir = join(mkdtempSync(join(tmpdir(), "codecivitas-probe-")), "with space & more");
    mkdirSync(dir);
    const expected = ["C:\\some dir\\", 'say "hi"', "a&b|c", "50%", "(x)", "--version"];
    const script = join(dir, "answer.mjs");
    writeFileSync(script, `console.log(JSON.stringify(process.argv.slice(2)) === ${JSON.stringify(JSON.stringify(expected))} ? "0.5.600.41+abc" : "wrong: " + JSON.stringify(process.argv.slice(2)));\n`);
    const shim = join(dir, "aicb.cmd");
    writeFileSync(shim, `@echo off\r\n"${process.execPath}" "${script}" %*\r\n`);
    await expect(probeVersion(shim, ["C:\\some dir\\", 'say "hi"', "a&b|c", "50%", "(x)", "mcp"], 10_000)).resolves.toBe("0.5.600.41");
  });
});

describe("the environment AICB starts with", () => {
  it("is the whole environment of this process, beside the launch's own variables", async () => {
    // The SDK alone would pass a short safe list, without this variable.
    vi.stubEnv("FAKE_AICB_VERSION", "0.5.530.218");
    // The version AICB reports over MCP.
    const p = await start();
    expect(p.version).toBe("0.5.530.218");
  }, STARTS_MS);
});

describe("what the provider reads from AICB's version and tool list", () => {
  it("one overload from 0.5.530.226, one declaration from .227, the compile of a change set where the tool takes it", async () => {
    const p225 = await start({ FAKE_AICB_VERSION: "0.5.530.225", FAKE_AICB_COMPILE: "1" });
    expect([p225.selectsOverloads, p225.selectsDeclarations, p225.compilesChanges, p225.ruleProjects]).toEqual([false, false, true, true]);
    const p226 = await start({ FAKE_AICB_VERSION: "0.5.530.226" });
    expect([p226.selectsOverloads, p226.selectsDeclarations, p226.compilesChanges]).toEqual([true, false, false]);
    const p227 = await start({ FAKE_AICB_VERSION: "0.5.530.227+abc" });
    expect([p227.selectsOverloads, p227.selectsDeclarations]).toEqual([true, true]);
  }, STARTS_MS);

  it("sends compile only when asked and only to an AICB whose tool takes it", async () => {
    const change = [{ filePath: "/a.cs", oldText: "a", newText: "b" }];
    const p = await start({ FAKE_AICB_VERSION: "0.5.530.225", FAKE_AICB_COMPILE: "1" });
    expect((await p.evaluateChangeSet("Shop.sln", change, { compile: true })).value).toMatchObject({ compiled: true, policy: "block_on_critical" });
    const plain = (await p.evaluateChangeSet("Shop.sln", change, { policy: "advisory" })).value;
    expect(plain).toMatchObject({ policy: "advisory" });
    expect(plain).not.toHaveProperty("compiled");
    const without = await start({ FAKE_AICB_VERSION: "0.5.530.225" });
    expect((await without.evaluateChangeSet("Shop.sln", change, { compile: true })).value).not.toHaveProperty("compiled");
  }, STARTS_MS);

  it("refuses a change set over its size before it asks AICB", async () => {
    const p = await start({ FAKE_AICB_VERSION: "0.5.530.218" });
    const size = "/a.cs".length + CHANGE_SET_BYTES_MAX + 1;
    await expect(p.evaluateChangeSet("Shop.sln", [{ filePath: "/a.cs", operation: "modify", newContent: "x".repeat(CHANGE_SET_BYTES_MAX + 1) }])).rejects.toMatchObject({
      code: "too-large",
      message: `The change set holds ${size} characters, more than ${CHANGE_SET_BYTES_MAX}.`,
    });
  });

  it("says which tool set lacks a call, and that an ended AICB cannot make one", async () => {
    const p = await start({ FAKE_AICB_VERSION: "0.5.530.218" }, { live: false });
    expect(p.toolSet).toBe(EXPORT_ONLY_TOOLS);
    await expect(p.diagnostics("Shop.sln")).rejects.toMatchObject({
      code: "no-tool",
      message: `AICB 0.5.530.218 does not offer get_diagnostics with this launch (tool set ${p.toolSet}); it comes with the tool set ${LIVE_TOOL_SET}.`,
    });
    const live = await start({ FAKE_AICB_VERSION: "0.5.530.218" });
    await live.close();
    await expect(live.explainSymbol("Shop.sln", "A")).rejects.toMatchObject({ code: "start-failed", message: "AICB has ended; explain a symbol needs a running AICB." });
  }, STARTS_MS);
});

describe("parts AICB refuses without naming them", () => {
  it("are left out with every part after the basic ones, from then on without a refusal first", async () => {
    const dir = mkdtempSync(join(tmpdir(), "codecivitas-parts-"));
    const model = (name: string) => JSON.parse(readFileSync(join(dir, name), "utf8")) as { include: string[]; named: string[] };
    const exports = (name: string) => model(name).named.filter((n) => n.startsWith("export_model:")).length;
    const all = ["members", "memberEdges", "notes", "usage"] as const;
    const p = await start({ FAKE_AICB_PARTS: "members,memberEdges", FAKE_AICB_UNNAMED_PARTS: "1" });
    await p.exportModel({ solution: "Shop.sln", outputPath: join(dir, "a.model.json"), include: [...all] });
    expect(model("a.model.json").include).toEqual(["members", "memberEdges"]);
    // The refused call and the one after it.
    expect(exports("a.model.json")).toBe(2);
    await p.exportModel({ solution: "Other.sln", outputPath: join(dir, "b.model.json"), include: [...all] });
    expect(model("b.model.json").include).toEqual(["members", "memberEdges"]);
    expect(exports("b.model.json")).toBe(3);
  });
});

describe("the name in a runtime call", () => {
  it("is trimmed, on one line and at most LIVE_NAME_MAX characters, and the session is held after the call", async () => {
    const p = await start({ FAKE_AICB_VERSION: "0.5.530.218" });
    expect(p.holds("Shop.sln")).toBe(false);
    expect((await p.explainSymbol("Shop.sln", "  A.M  ")).markdown).toContain('symbol: "A.M"');
    expect(p.holds("Shop.sln")).toBe(true);
    expect((await p.findUsages("Shop.sln", " A ")).value).toMatchObject({ symbol: "A", includeTests: true });
    expect((await p.findUsages("Shop.sln", "A", { includeTests: false })).value).toMatchObject({ includeTests: false });
    const long = "x".repeat(LIVE_NAME_MAX + 1);
    await expect(p.findUsages("Shop.sln", long)).rejects.toMatchObject({ code: "call-failed", message: `"${"x".repeat(80)}" is no symbol name (one line, 1 to ${LIVE_NAME_MAX} characters).` });
    await expect(p.explainSymbol("Shop.sln", "   ")).rejects.toMatchObject({ code: "call-failed" });
  });
});

describe("small readers", () => {
  it("reads the code AICB ends a message with", () => {
    expect(aicbCodeOf("The solution could not be loaded. Code: sdk-not-installed.")).toBe("sdk-not-installed");
    expect(aicbCodeOf("Code: Not-Found  ")).toBe("not-found");
    expect(aicbCodeOf("No code at the end. Code: x1. More.")).toBeNull();
  });

  it("puts the .aicb.json beside the solution, for .sln, .slnx and .slnf", () => {
    expect(sidecarPathOf("C:/repo/Shop.sln")).toBe("C:/repo/Shop.aicb.json");
    expect(sidecarPathOf("/repo/Shop.SLNX")).toBe("/repo/Shop.aicb.json");
    expect(sidecarPathOf("/repo/Shop.Web.slnf")).toBe("/repo/Shop.Web.aicb.json");
    expect(sidecarPathOf("/repo/Shop")).toBe("/repo/Shop.aicb.json");
  });
});
