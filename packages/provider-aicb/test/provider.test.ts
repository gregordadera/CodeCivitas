import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  aicbCodeOf,
  AicbError,
  AicbProvider,
  DEFAULT_AICB_LAUNCH,
  EXPORT_ONLY_TOOLS,
  isAtLeast,
  readHeadOf,
  UNLOCK_SENTENCE,
  versionOfOutput,
  type AicbLaunch,
  type ExportProgress,
} from "../src/index.js";
// `aicb --version` of the stand-in answered without a process (see the module).
import "./fake-version.js";

const fake = fileURLToPath(new URL("./fake-aicb.mjs", import.meta.url));
const providers: AicbProvider[] = [];

function launch(env: Record<string, string> = {}): AicbLaunch {
  return { command: process.execPath, args: [fake], env: { ...DEFAULT_AICB_LAUNCH.env, ...env } };
}

async function start(env: Record<string, string> = {}): Promise<AicbProvider> {
  const p = await AicbProvider.start(launch(env));
  providers.push(p);
  return p;
}

async function startError(l: AicbLaunch): Promise<AicbError> {
  try {
    providers.push(await AicbProvider.start(l));
  } catch (e) {
    expect(e).toBeInstanceOf(AicbError);
    return e as AicbError;
  }
  throw new Error("start succeeded");
}

/**
 * For a test that starts AICB three times, one after the other: each start of the fake is a Node process with the MCP
 * SDK, about half a second alone and several seconds when the machine is busy with other test files. Its own limit,
 * not the 5 s of every test.
 */
const THREE_STARTS_MS = 30_000;

// Every test here starts the fake at least once (with `aicb --version` first), and several export through it: under
// the load of a full parallel run one such test took more than the default 5 s (four tests did). The
// limit of a test is the limit of its starts, not of its own work.
vi.setConfig({ testTimeout: 20_000 });

afterEach(async () => {
  await Promise.all(providers.splice(0).map((p) => p.close()));
});

describe("AICB provider (way 2)", () => {
  it("exports through AICB, forwards its progress and returns the summary", async () => {
    const provider = await start();
    const out = join(mkdtempSync(join(tmpdir(), "codecivitas-aicb-")), "models", "shop.model.json");
    const seen: ExportProgress[] = [];

    const result = await provider.exportModel({ solution: "C:/repo/Shop.sln", outputPath: out }, { onProgress: (p) => seen.push(p) });

    expect(provider.version).toBe("0.5.530.155+0123abc");
    expect(result.counts.types).toBe(2);
    expect(result.revision).toBe("v2:1");
    expect(JSON.parse(readFileSync(out, "utf8")).solution).toBe("C:/repo/Shop.sln");
    // The last notification can lose the race against the answer under load (the SDK drops progress for a call it has
    // already answered); what holds is that the reports arrive, in order and unchanged.
    const sent = [
      { progress: 1, total: 4, message: "Opening solution 'Shop.sln' (MSBuild)..." },
      { progress: 4, total: 4, message: "Analyzing documents: 4 / 4" },
    ];
    expect(seen.length).toBeGreaterThan(0);
    expect(seen).toEqual(sent.slice(0, seen.length));
  }, THREE_STARTS_MS);

  it("repeats the export with the basic parts when AICB does not know notes and usage", async () => {
    const dir = mkdtempSync(join(tmpdir(), "codecivitas-aicb-"));
    const written = (name: string) => JSON.parse(readFileSync(join(dir, name), "utf8")).include;
    const all = ["members", "memberEdges", "notes", "usage"] as const;

    const current = await start();
    await current.exportModel({ solution: "Shop.sln", outputPath: join(dir, "a.model.json"), include: [...all] });
    expect(written("a.model.json")).toEqual(all);

    const older = await start({ FAKE_AICB_PARTS: "members,memberEdges" });
    const result = await older.exportModel({ solution: "Shop.sln", outputPath: join(dir, "b.model.json"), include: [...all] });
    expect(result.counts.types).toBe(2);
    expect(written("b.model.json")).toEqual(["members", "memberEdges"]);
    // Later exports of the same AICB ask for the basic parts right away.
    await older.exportModel({ solution: "Shop.sln", outputPath: join(dir, "c.model.json"), include: [...all] });
    expect(written("c.model.json")).toEqual(["members", "memberEdges"]);

    // Another refusal is passed on unchanged.
    const oldest = await start({ FAKE_AICB_PARTS: "members" });
    await expect(oldest.exportModel({ solution: "Shop.sln", outputPath: join(dir, "d.model.json"), include: ["memberEdges"] })).rejects.toMatchObject({
      code: "export-failed",
      message: expect.stringContaining("Unknown include value(s): memberEdges"),
    });
  }, THREE_STARTS_MS);

  it("refreshes AICB's analysis before every export after the first of a solution", async () => {
    const provider = await start();
    const dir = mkdtempSync(join(tmpdir(), "codecivitas-aicb-"));
    const file = (name: string) => JSON.parse(readFileSync(join(dir, name), "utf8")) as { export: number; refreshes: number };

    await provider.exportModel({ solution: "C:/repo/Shop.sln", outputPath: join(dir, "a.model.json") });
    // The first export of a solution opens it fresh: no refresh before it.
    expect(file("a.model.json")).toEqual(expect.objectContaining({ export: 1, refreshes: 0 }));
    const second = await provider.exportModel({ solution: "C:/repo/Shop.sln", outputPath: join(dir, "a.model.json") });
    expect(second.unchanged).toBeUndefined();
    expect(file("a.model.json")).toEqual(expect.objectContaining({ export: 2, refreshes: 1 }));
    // Another solution is new to this AICB: exported without a refresh. Case and slashes do not make it another.
    await provider.exportModel({ solution: "C:/repo/Other.sln", outputPath: join(dir, "b.model.json") });
    expect(file("b.model.json")).toEqual(expect.objectContaining({ export: 3, refreshes: 1 }));
    await provider.exportModel({ solution: "c:\\REPO\\shop.sln", outputPath: join(dir, "a.model.json") });
    expect(file("a.model.json").refreshes).toBe(process.platform === "win32" || process.platform === "darwin" ? 2 : 1);
  });

  it("does not write the file again when AICB says nothing changed and the file is as it left it", async () => {
    const provider = await start();
    const dir = mkdtempSync(join(tmpdir(), "codecivitas-aicb-"));
    const out = join(dir, "a.model.json");
    const solution = "C:/repo/Shop.unchanged.sln";
    const first = await provider.exportModel({ solution, outputPath: out });
    const again = await provider.exportModel({ solution, outputPath: out });
    expect(again).toEqual({ ...first, unchanged: true });
    expect(JSON.parse(readFileSync(out, "utf8")).export).toBe(1);

    // The file changed meanwhile (another export wrote it): exported again, whatever AICB says.
    writeFileSync(out, JSON.stringify({ schema: "codecivitas.model/0.1", export: 99, padding: "x".repeat(64) }));
    const written = await provider.exportModel({ solution, outputPath: out });
    expect(written.unchanged).toBeUndefined();
    expect(JSON.parse(readFileSync(out, "utf8")).export).toBe(2);
    // Another output path: exported.
    expect((await provider.exportModel({ solution, outputPath: join(dir, "b.model.json") })).unchanged).toBeUndefined();
  });

  it("exports when the refresh fails or AICB does not offer it", async () => {
    const provider = await start();
    const dir = mkdtempSync(join(tmpdir(), "codecivitas-aicb-"));
    const solution = "C:/repo/Shop.refreshfail.sln";
    await provider.exportModel({ solution, outputPath: join(dir, "a.model.json") });
    const after = await provider.exportModel({ solution, outputPath: join(dir, "a.model.json") });
    expect(after.unchanged).toBeUndefined();
    expect(JSON.parse(readFileSync(join(dir, "a.model.json"), "utf8"))).toEqual(expect.objectContaining({ export: 2, refreshes: 1 }));

    const without = await start({ FAKE_AICB_REFRESH: "0" });
    await without.exportModel({ solution: "C:/repo/Shop.unchanged.sln", outputPath: join(dir, "c.model.json") });
    const plain = await without.exportModel({ solution: "C:/repo/Shop.unchanged.sln", outputPath: join(dir, "c.model.json") });
    expect(plain.unchanged).toBeUndefined();
    expect(JSON.parse(readFileSync(join(dir, "c.model.json"), "utf8"))).toEqual(expect.objectContaining({ export: 2, refreshes: 0 }));
  }, THREE_STARTS_MS);

  it("cancels a running export and stays usable", async () => {
    const provider = await start();
    const dir = mkdtempSync(join(tmpdir(), "codecivitas-aicb-"));
    const run = new AbortController();
    const hanging = provider.exportModel(
      { solution: "C:/repo/Shop.sln", outputPath: join(dir, "hang.model.json") },
      { onProgress: () => run.abort(), signal: run.signal },
    );

    await expect(hanging).rejects.toMatchObject({ code: "cancelled" });
    const next = await provider.exportModel({ solution: "C:/repo/Shop.sln", outputPath: join(dir, "next.model.json") });
    expect(next.counts.edges).toBe(3);
  });

  it("reports an AICB that ended during the export as closed", async () => {
    const provider = await start();
    expect(provider.closed).toBe(false);
    const out = join(mkdtempSync(join(tmpdir(), "codecivitas-aicb-")), "crash.model.json");
    // Said as what happened, not as the transport's "MCP error -32000: Connection closed".
    await expect(provider.exportModel({ solution: "Shop.sln", outputPath: out })).rejects.toMatchObject({
      code: "export-failed",
      message: expect.stringMatching(/^AICB ended during the analysis.*: its process stopped before it answered\./),
    });
    await expect.poll(() => provider.closed).toBe(true);
  });

  it("says what AICB wrote last when it ends before it answers the start", async () => {
    // As a .NET tool without its runtime: a line on stderr, then the end.
    const dead = await startError({ command: process.execPath, args: ["-e", "console.error('You must install .NET to run this application.'); process.exit(150)"] });
    expect(dead.code).toBe("start-failed");
    expect(dead.message).toContain("its process ended before it answered.");
    expect(dead.message).toContain("AICB's last output: You must install .NET to run this application.");
    expect(dead.message).not.toContain("-32000");
    // Nothing said: nothing quoted. AICB's routine log entries (info and below) say what it did, not why it ended.
    const silent = await startError({ command: process.execPath, args: ["-e", "process.exit(1)"] });
    expect(silent.message).toMatch(/its process ended before it answered\.$/);
    const routine = await startError({ command: process.execPath, args: ["-e", "console.error('info: Some.Category[0]\\n      Server starting.\\ndbug: Other[1]\\n      Reading.'); process.exit(1)"] });
    expect(routine.message).toMatch(/its process ended before it answered\.$/);
    const failed = await startError({ command: process.execPath, args: ["-e", "console.error('info: Some.Category[0]\\n      Server starting.\\nfail: Loader[0]\\n      Out of memory.'); process.exit(1)"] });
    expect(failed.message).toMatch(/AICB's last output: fail: Loader\[0\] \| Out of memory\.$/);
    // A long line does not push the later ones out: each is cut by itself.
    const long = await startError({ command: process.execPath, args: ["-e", "console.error('x'.repeat(900) + '\\nUnhandled exception. System.OutOfMemoryException'); process.exit(134)"] });
    expect(long.message).toMatch(/x{200}… \| Unhandled exception\. System\.OutOfMemoryException$/);
  });

  it("passes AICB's own error on", async () => {
    const provider = await start();
    const out = join(mkdtempSync(join(tmpdir(), "codecivitas-aicb-")), "fail.model.json");

    await expect(provider.exportModel({ solution: "x.sln", outputPath: out })).rejects.toMatchObject({
      code: "export-failed",
      message: "No solution file at 'x.sln'.",
    });
  });

  it("names the next step when AICB is missing, too old or without the tool", async () => {
    const missing = await startError({ ...DEFAULT_AICB_LAUNCH, command: "aicb-that-does-not-exist-4711" });
    expect(missing.code).toBe("not-found");
    expect(missing.message).toContain("dotnet tool install -g aicb-roslyn-mcp");

    const old = await startError(launch({ FAKE_AICB_VERSION: "0.5.530.154" }));
    expect(old.code).toBe("too-old");
    expect(old.message).toContain("0.5.530.155");
    expect(old.message).toContain("dotnet tool update -g aicb-roslyn-mcp");

    const off = await startError({ ...launch(), env: { AICB_MCP_TOOLS: "lean" } });
    expect(off.code).toBe("no-tool");
    expect(off.message).toContain("AICB_MCP_TOOLS=lean,model-export");
  }, THREE_STARTS_MS);
});

describe("how the solution is named", () => {
  const model = (out: string) => JSON.parse(readFileSync(out, "utf8")) as { solution: string; argument: string; named: string[] };

  it("names it sessionId, as AICB's schema says, in export_model and refresh_session", async () => {
    const dir = mkdtempSync(join(tmpdir(), "codecivitas-aicb-"));
    const p = await start();
    await p.exportModel({ solution: "C:/repo/Shop.sln", outputPath: join(dir, "a.model.json") });
    await p.exportModel({ solution: "C:/repo/Shop.sln", outputPath: join(dir, "b.model.json") });
    const m = model(join(dir, "b.model.json"));
    expect(m.solution).toBe("C:/repo/Shop.sln");
    expect(m.named).toEqual(["export_model:sessionId", "refresh_session:sessionId", "export_model:sessionId"]);
  });

  it("asks an older AICB that refuses sessionId once more with solution, and from then on with it", async () => {
    const dir = mkdtempSync(join(tmpdir(), "codecivitas-aicb-"));
    const p = await start({ FAKE_AICB_ARG: "solution" });
    const result = await p.exportModel({ solution: "C:/repo/Shop.sln", outputPath: join(dir, "a.model.json") });
    expect(result.counts.types).toBe(2);
    expect(model(join(dir, "a.model.json")).named).toEqual(["export_model:sessionId", "export_model:solution"]);
    await p.exportModel({ solution: "C:/repo/Shop.sln", outputPath: join(dir, "b.model.json") });
    // The refresh is refused once too, then named solution; the export is named solution at once.
    expect(model(join(dir, "b.model.json")).named.slice(2)).toEqual(["refresh_session:sessionId", "refresh_session:solution", "export_model:solution"]);
    expect(model(join(dir, "b.model.json")).solution).toBe("C:/repo/Shop.sln");
  });

  it("names it solution at once when the schema of an older AICB says so, and passes AICB's own errors on", async () => {
    const dir = mkdtempSync(join(tmpdir(), "codecivitas-aicb-"));
    const p = await start({ FAKE_AICB_ARG: "solution-listed" });
    await p.exportModel({ solution: "Shop.sln", outputPath: join(dir, "a.model.json") });
    expect(model(join(dir, "a.model.json")).named).toEqual(["export_model:solution"]);
    // A solution that cannot be opened is no refused name: no second call.
    const current = await start();
    await expect(current.exportModel({ solution: "x.sln", outputPath: join(dir, "fail.model.json") })).rejects.toThrow(/No solution file/);
  }, THREE_STARTS_MS);
});

describe("version check", () => {
  it.each([
    ["0.5.530.154", true],
    ["0.5.530.154+fac4d491b", true],
    ["0.5.530.200", true],
    ["0.5.540.1", true],
    ["0.6.0.0", true],
    ["0.5.530.153", false],
    ["0.5.520.999", false],
    ["0.5.530", false],
    ["", false],
    ["dev", false],
  ])("%s is at least 0.5.530.154: %s", (version, expected) => {
    expect(isAtLeast(version, "0.5.530.154")).toBe(expected);
  });
});

describe("AICB", () => {
  const model = (out: string) => JSON.parse(readFileSync(out, "utf8")) as { export: number; tools: string; include: string[]; unlessRevision: string | null };

  it("starts AICB 0.5.530.196 and later with its own tool set for exports, older ones with the lean set", async () => {
    const dir = mkdtempSync(join(tmpdir(), "codecivitas-aicb-"));
    const current = await start({ FAKE_AICB_VERSION: "0.5.530.208+22c5f4291" });
    expect(current.toolSet).toBe(EXPORT_ONLY_TOOLS);
    await current.exportModel({ solution: "Shop.sln", outputPath: join(dir, "a.model.json") });
    expect(model(join(dir, "a.model.json")).tools).toBe("model-export-only");

    const older = await start({ FAKE_AICB_VERSION: "0.5.530.195+abc" });
    expect(older.toolSet).toBe("lean,model-export");
    // A launch that names its own tool set is left as it is.
    const own = await AicbProvider.start(launch({ FAKE_AICB_VERSION: "0.5.530.208", AICB_MCP_TOOLS: "model-export" }));
    providers.push(own);
    expect(own.toolSet).toBe("model-export");
  }, THREE_STARTS_MS);

  it("reads the version as aicb --version prints it", () => {
    expect(versionOfOutput("0.5.530.208+22c5f4291bd66e4d5a86d81768dddfff6edcc78b\n")).toBe("0.5.530.208");
    expect(versionOfOutput("0.5.530.176\r\n")).toBe("0.5.530.176");
    expect(versionOfOutput("Usage: aicb [command]")).toBeNull();
    expect(versionOfOutput("")).toBeNull();
  });

  it("skips the export by the revision AICB holds, not by 'nothing changed' alone", async () => {
    const dir = mkdtempSync(join(tmpdir(), "codecivitas-aicb-"));
    const out = join(dir, "a.model.json");
    const p = await start({ FAKE_AICB_REVISION: "1" });
    const solution = "C:/repo/Shop.unchanged.sln";
    const first = await p.exportModel({ solution, outputPath: out, include: ["members", "usage"] });
    // Nothing changed and AICB holds the revision of the file: not written again.
    const again = await p.exportModel({ solution, outputPath: out, include: ["members", "usage"] });
    expect(again).toEqual({ ...first, unchanged: true });
    expect(model(out).export).toBe(1);
    // Other parts: written, though nothing changed.
    await p.exportModel({ solution, outputPath: out, include: ["members"] });
    expect(model(out).export).toBe(2);
    expect(model(out).include).toEqual(["members"]);
  });

  it("exports when another client refreshed the session in between, though AICB says nothing changed", async () => {
    const dir = mkdtempSync(join(tmpdir(), "codecivitas-aicb-"));
    const out = join(dir, "a.model.json");
    // FAKE_AICB_BUMP: every call on this solution finds a newer analysis, as after a refresh by another client.
    const p = await start({ FAKE_AICB_REVISION: "1", FAKE_AICB_BUMP: "Bumped.unchanged.sln" });
    const solution = "C:/repo/Bumped.unchanged.sln";
    const first = await p.exportModel({ solution, outputPath: out });
    const second = await p.exportModel({ solution, outputPath: out });
    expect(second.unchanged).toBeUndefined();
    expect(second.revision).not.toBe(first.revision);
    expect(model(out).export).toBe(2);
  });

  it("asks AICB to write nothing for the revision of the file (unlessRevision) after a refresh that changed something", async () => {
    const dir = mkdtempSync(join(tmpdir(), "codecivitas-aicb-"));
    const out = join(dir, "a.model.json");
    const p = await start({ FAKE_AICB_REVISION: "1" });
    const first = await p.exportModel({ solution: "C:/repo/Shop.sln", outputPath: out });
    expect(model(out).unlessRevision).toBeNull();
    // The refresh changed something: the export asks with the revision of the file, which AICB no longer holds.
    const second = await p.exportModel({ solution: "C:/repo/Shop.sln", outputPath: out });
    expect(second.unchanged).toBeUndefined();
    expect(model(out).unlessRevision).toBe(first.revision);
    expect(model(out).export).toBe(2);
  });

  it("keeps the parts an older AICB knows when it refuses only the newer ones", async () => {
    const dir = mkdtempSync(join(tmpdir(), "codecivitas-aicb-"));
    const p = await start({ FAKE_AICB_PARTS: "members,memberEdges,notes,usage" });
    const all = ["members", "memberEdges", "notes", "usage", "fingerprints", "references", "tests"] as const;
    await p.exportModel({ solution: "Shop.sln", outputPath: join(dir, "a.model.json"), include: [...all] });
    expect(model(join(dir, "a.model.json")).include).toEqual(["members", "memberEdges", "notes", "usage"]);
    // Later exports leave the refused parts out at once.
    await p.exportModel({ solution: "Other.sln", outputPath: join(dir, "b.model.json"), include: [...all] });
    expect(model(join(dir, "b.model.json")).include).toEqual(["members", "memberEdges", "notes", "usage"]);
  });

  it("closes the session of a solution on request and the sessions of all solutions when it closes", async () => {
    const dir = mkdtempSync(join(tmpdir(), "codecivitas-aicb-"));
    const p = await start({ FAKE_AICB_CLOSE: "1" });
    await p.exportModel({ solution: "C:/repo/A.sln", outputPath: join(dir, "a.model.json") });
    await p.closeSession("C:/repo/A.sln");
    const b = await p.exportModel({ solution: "C:/repo/B.sln", outputPath: join(dir, "b.model.json") });
    expect((b as unknown as { closed: string[] }).closed).toEqual(["C:/repo/A.sln"]);
    // A's last export is forgotten: its next export opens it anew, without a refresh.
    const again = await p.exportModel({ solution: "C:/repo/A.sln", outputPath: join(dir, "a.model.json") });
    expect((again as unknown as { refreshes: number }).refreshes).toBe(0);
    await p.close();
    expect(p.closed).toBe(true);

    // An AICB without close_session: closing a session is nothing to do.
    const older = await start();
    await expect(older.closeSession("C:/repo/A.sln")).resolves.toEqual({});
  });

  it("names a missing .NET SDK with a sentence of its own", async () => {
    const p = await start();
    const out = join(mkdtempSync(join(tmpdir(), "codecivitas-aicb-")), "a.model.json");
    await expect(p.exportModel({ solution: "C:/repo/Shop.nosdk.sln", outputPath: out })).rejects.toMatchObject({
      code: "sdk-not-installed",
      message: expect.stringMatching(/^AICB found no \.NET SDK .*Code: sdk-not-installed\.$/),
    });
    expect(aicbCodeOf("A workload is missing: run dotnet workload restore. Code: workload-missing.")).toBe("workload-missing");
    expect(aicbCodeOf("No solution file at 'x.sln'.")).toBeNull();
  });

  it("asks for each newer part only an AICB whose version knows it", async () => {
    const dir = mkdtempSync(join(tmpdir(), "codecivitas-aicb-"));
    const all = ["members", "memberEdges", "notes", "usage", "fingerprints", "references", "tests", "summaries", "semantics"] as const;
    const parts = all.join(",");
    const v208 = await start({ FAKE_AICB_VERSION: "0.5.530.208+22c5f4291", FAKE_AICB_PARTS: parts });
    await v208.exportModel({ solution: "Shop.sln", outputPath: join(dir, "a.model.json"), include: [...all] });
    expect(model(join(dir, "a.model.json")).include).toEqual(all.slice(0, 7));
    const v209 = await start({ FAKE_AICB_VERSION: "0.5.530.209+45009b2bd", FAKE_AICB_PARTS: parts });
    await v209.exportModel({ solution: "Shop.sln", outputPath: join(dir, "b.model.json"), include: [...all] });
    expect(model(join(dir, "b.model.json")).include).toEqual(all);
  }, THREE_STARTS_MS);

  it("carries AICB's sentence that switches the export tools on (way 1)", () => {
    expect(UNLOCK_SENTENCE).toMatch(/^export_model and close_session are in the opt-in bundle 'model-export': restart aicb mcp with AICB_MCP_TOOLS=lean,model-export/);
  });
});

describe("AICB 0.5.530.210 and .211", () => {
  const model = (out: string) =>
    JSON.parse(readFileSync(out, "utf8")) as { export: number; tools: string; include: string[]; refreshes: number; domainRules: unknown };
  const all = ["members", "memberEdges", "notes", "usage", "fingerprints", "references", "tests", "summaries", "semantics", "cycles", "returnsSemantic", "attributes", "testedBy"] as const;
  const RULES = '[{"namespace":"Shop.Billing","project":"Shop","domain":"Billing"}]';

  it("asks for cycles, returnsSemantic, attributes and testedBy only an AICB 0.5.530.211 or later", async () => {
    const dir = mkdtempSync(join(tmpdir(), "codecivitas-aicb-"));
    const parts = all.join(",");
    const v210 = await start({ FAKE_AICB_VERSION: "0.5.530.210+9dd80476", FAKE_AICB_PARTS: parts });
    await v210.exportModel({ solution: "Shop.sln", outputPath: join(dir, "a.model.json"), include: [...all] });
    expect(model(join(dir, "a.model.json")).include).toEqual(all.slice(0, 9));
    const v211 = await start({ FAKE_AICB_VERSION: "0.5.530.211+8dbf87dd", FAKE_AICB_PARTS: parts });
    await v211.exportModel({ solution: "Shop.sln", outputPath: join(dir, "b.model.json"), include: [...all] });
    expect(model(join(dir, "b.model.json")).include).toEqual(all);
  }, THREE_STARTS_MS);

  it("asks for refactorPriority, diagnostics and packageAudit only an AICB 0.5.530.212 or later", async () => {
    const dir = mkdtempSync(join(tmpdir(), "codecivitas-aicb-"));
    const parts = [...all, "refactorPriority", "diagnostics", "packageAudit"] as const;
    const v211 = await start({ FAKE_AICB_VERSION: "0.5.530.211", FAKE_AICB_PARTS: parts.join(",") });
    await v211.exportModel({ solution: "Shop.sln", outputPath: join(dir, "a.model.json"), include: [...parts] });
    expect(model(join(dir, "a.model.json")).include).toEqual(all);
    const v212 = await start({ FAKE_AICB_VERSION: "0.5.530.212+266f3df5e", FAKE_AICB_PARTS: parts.join(",") });
    await v212.exportModel({ solution: "Shop.sln", outputPath: join(dir, "b.model.json"), include: [...parts] });
    expect(model(join(dir, "b.model.json")).include).toEqual(parts);
  }, THREE_STARTS_MS);

  it("leaves out only a new part a newer AICB refuses by name", async () => {
    const dir = mkdtempSync(join(tmpdir(), "codecivitas-aicb-"));
    const p = await start({ FAKE_AICB_VERSION: "0.5.530.211", FAKE_AICB_PARTS: all.filter((x) => x !== "testedBy").join(",") });
    await p.exportModel({ solution: "Shop.sln", outputPath: join(dir, "a.model.json"), include: [...all] });
    expect(model(join(dir, "a.model.json")).include).toEqual(all.slice(0, 12));
  });

  it("writes the domain map through a lean AICB when its own export set lacks the tool, and the next export reads it", async () => {
    const dir = mkdtempSync(join(tmpdir(), "codecivitas-aicb-"));
    const solution = join(dir, "Shop.sln");
    const out = join(dir, "a.model.json");
    const p = await start({ FAKE_AICB_VERSION: "0.5.530.211", FAKE_AICB_PARTS: all.join(",") });
    expect(p.toolSet).toBe(EXPORT_ONLY_TOOLS);
    await p.exportModel({ solution, outputPath: out, include: ["members", "semantics"] });
    expect(model(out).domainRules).toBeNull();
    const written = await p.applyDomainRules(solution, RULES);
    expect(written).toEqual({ domainRuleCount: 1, sidecarPath: join(dir, "Shop.aicb.json") });
    expect(JSON.parse(readFileSync(join(dir, "Shop.aicb.json"), "utf8")).domainRules).toEqual(JSON.parse(RULES));
    const second = await p.exportModel({ solution, outputPath: out, include: ["members", "semantics"] });
    expect(second.unchanged).toBeUndefined();
    expect(model(out)).toMatchObject({ export: 2, refreshes: 1, domainRules: JSON.parse(RULES) });
  }, THREE_STARTS_MS);

  it("says what the lean AICB wrote last when it does not start, without the user's home folder", async () => {
    const dir = mkdtempSync(join(tmpdir(), "codecivitas-aicb-"));
    const p = await start({ FAKE_AICB_VERSION: "0.5.530.211", FAKE_AICB_LEAN_FAILS: "1" });
    expect(p.toolSet).toBe(EXPORT_ONLY_TOOLS);
    const e = (await p.applyDomainRules(join(dir, "Shop.sln"), RULES).catch((x: unknown) => x)) as AicbError;
    expect(e).toBeInstanceOf(AicbError);
    expect(e.code).toBe("start-failed");
    expect(e.message).toMatch(/AICB's last output: Unhandled exception\. System\.IO\.IOException: ~[\\/]\.aicb[\\/]config\.db is locked\.$/);
    expect(e.message.toLowerCase()).not.toContain(homedir().toLowerCase());
  }, THREE_STARTS_MS);

  it("writes it with its own AICB when that lists the tool, and exports again though AICB says nothing changed", async () => {
    const dir = mkdtempSync(join(tmpdir(), "codecivitas-aicb-"));
    const solution = join(dir, "Shop.unchanged.sln");
    const out = join(dir, "a.model.json");
    const p = await AicbProvider.start(launch({ FAKE_AICB_VERSION: "0.5.530.211", FAKE_AICB_REVISION: "1" }), { exportOnly: false });
    providers.push(p);
    await p.exportModel({ solution, outputPath: out });
    expect((await p.exportModel({ solution, outputPath: out })).unchanged).toBe(true);
    await expect(p.applyDomainRules(solution, "[]")).resolves.toMatchObject({ domainRuleCount: 0 });
    const after = await p.exportModel({ solution, outputPath: out });
    expect(after.unchanged).toBeUndefined();
    expect(model(out).export).toBe(2);
    // From then on as before: nothing changed, the file is as the export left it.
    expect((await p.exportModel({ solution, outputPath: out })).unchanged).toBe(true);
  });

  it("exports again after a map written while an export ran, though AICB says nothing changed", async () => {
    const dir = mkdtempSync(join(tmpdir(), "codecivitas-aicb-"));
    const solution = join(dir, "Shop.unchanged.sln");
    const out = join(dir, "a.model.json");
    const p = await AicbProvider.start(launch({ FAKE_AICB_VERSION: "0.5.530.211", FAKE_AICB_REVISION: "1", FAKE_AICB_EXPORT_DELAY_MS: "400" }), { exportOnly: false });
    providers.push(p);
    await p.exportModel({ solution, outputPath: out });
    await p.applyDomainRules(solution, "[]");
    // The export after the first map runs; a second map is written while it runs, after it read the first.
    let writing: Promise<unknown> | null = null;
    let written = false;
    await p.exportModel(
      { solution, outputPath: out },
      {
        onProgress: () => {
          writing ??= p.applyDomainRules(solution, RULES).then(() => (written = true));
        },
      },
    );
    expect(written).toBe(true);
    await writing;
    expect(model(out).export).toBe(2);
    // The second map is not in the file yet: the next export writes it again.
    const after = await p.exportModel({ solution, outputPath: out });
    expect(after.unchanged).toBeUndefined();
    expect(model(out).export).toBe(3);
    expect((JSON.parse(readFileSync(out, "utf8")) as { domainRules: unknown[] }).domainRules).toHaveLength(1);
    expect((await p.exportModel({ solution, outputPath: out })).unchanged).toBe(true);
  });

  it("refuses a map that is no array and an AICB before 0.5.530.210", async () => {
    const p = await start({ FAKE_AICB_VERSION: "0.5.530.211" });
    await expect(p.applyDomainRules("Shop.sln", '{"domain":"x"}')).rejects.toMatchObject({ code: "config-failed" });
    await expect(p.applyDomainRules("Shop.sln", "not json")).rejects.toMatchObject({ code: "config-failed" });
    const old = await start({ FAKE_AICB_VERSION: "0.5.530.209" });
    await expect(old.applyDomainRules("Shop.sln", RULES)).rejects.toMatchObject({ code: "too-old", message: expect.stringMatching(/0\.5\.530\.210/) });
  }, THREE_STARTS_MS);
});

describe("AICB 0.5.530.215", () => {
  const model = (out: string) => JSON.parse(readFileSync(out, "utf8")) as { export: number; include: string[]; unlessRevision: string | null; source?: { parts: string[] } };
  const parts = ["members", "memberEdges", "notes", "usage", "refactorPriority", "effects", "lifecycle", "injection", "insights", "routes"] as const;
  const v215 = { FAKE_AICB_VERSION: "0.5.530.215+0184639cb", FAKE_AICB_PARTS: parts.join(","), FAKE_AICB_REVISION: "1", FAKE_AICB_HEAD: "1" };

  it("asks for effects, lifecycle, injection, insights and routes only an AICB 0.5.530.215 or later", async () => {
    const dir = mkdtempSync(join(tmpdir(), "codecivitas-aicb-"));
    const v214 = await start({ FAKE_AICB_VERSION: "0.5.530.214", FAKE_AICB_PARTS: parts.join(",") });
    await v214.exportModel({ solution: "Shop.sln", outputPath: join(dir, "a.model.json"), include: [...parts] });
    expect(model(join(dir, "a.model.json")).include).toEqual(parts.slice(0, 5));
    const p = await start(v215);
    await p.exportModel({ solution: "Shop.sln", outputPath: join(dir, "b.model.json"), include: [...parts] });
    expect(model(join(dir, "b.model.json")).include).toEqual(parts);
  }, THREE_STARTS_MS);

  it("asks for effectsVia only an AICB 0.5.530.221 or later", async () => {
    const dir = mkdtempSync(join(tmpdir(), "codecivitas-aicb-"));
    const include = ["members", "effects", "effectsVia"] as const;
    const old = await start({ FAKE_AICB_VERSION: "0.5.530.220", FAKE_AICB_PARTS: include.join(",") });
    await old.exportModel({ solution: "Shop.sln", outputPath: join(dir, "a.model.json"), include: [...include] });
    expect(model(join(dir, "a.model.json")).include).toEqual(["members", "effects"]);
    const p = await start({ FAKE_AICB_VERSION: "0.5.530.221+99339303b", FAKE_AICB_PARTS: include.join(",") });
    await p.exportModel({ solution: "Shop.sln", outputPath: join(dir, "b.model.json"), include: [...include] });
    expect(model(join(dir, "b.model.json")).include).toEqual(include);
  }, THREE_STARTS_MS);

  it("asks an AICB 0.5.530.230 or later for the compact relations between members, an older one for the long ones", async () => {
    const dir = mkdtempSync(join(tmpdir(), "codecivitas-aicb-"));
    const known = "members,memberEdges,memberEdgesCompact,notes";
    const old = await start({ FAKE_AICB_VERSION: "0.5.530.229+99339303b", FAKE_AICB_PARTS: known });
    expect(old.compactsMemberEdges).toBe(false);
    await old.exportModel({ solution: "Shop.sln", outputPath: join(dir, "a.model.json"), include: ["members", "memberEdges", "notes"] });
    expect(model(join(dir, "a.model.json")).include).toEqual(["members", "memberEdges", "notes"]);
    // A caller that asks an older AICB for the compact form gets the relations in the long one, not none.
    await old.exportModel({ solution: "Other.sln", outputPath: join(dir, "b.model.json"), include: ["members", "memberEdgesCompact"] });
    expect(model(join(dir, "b.model.json")).include).toEqual(["members", "memberEdges"]);
    const p = await start({ FAKE_AICB_VERSION: "0.5.530.230+96ddedbd7", FAKE_AICB_PARTS: known });
    expect(p.compactsMemberEdges).toBe(true);
    await p.exportModel({ solution: "Shop.sln", outputPath: join(dir, "c.model.json"), include: ["members", "memberEdges", "notes"] });
    expect(model(join(dir, "c.model.json")).include).toEqual(["members", "memberEdgesCompact", "notes"]);
    // Without the relations it stays without them.
    await p.exportModel({ solution: "Other.sln", outputPath: join(dir, "d.model.json"), include: ["members", "notes"] });
    expect(model(join(dir, "d.model.json")).include).toEqual(["members", "notes"]);
  }, THREE_STARTS_MS);

  it("asks again with the long relations when AICB refuses the compact form", async () => {
    const dir = mkdtempSync(join(tmpdir(), "codecivitas-aicb-"));
    const p = await start({ FAKE_AICB_VERSION: "0.5.530.230", FAKE_AICB_PARTS: "members,memberEdges,notes" });
    await p.exportModel({ solution: "Shop.sln", outputPath: join(dir, "a.model.json"), include: ["members", "memberEdges", "notes"] });
    expect(model(join(dir, "a.model.json")).include).toEqual(["members", "memberEdges", "notes"]);
    expect(p.compactsMemberEdges).toBe(false);
    await p.exportModel({ solution: "Other.sln", outputPath: join(dir, "b.model.json"), include: ["members", "memberEdges"] });
    expect(model(join(dir, "b.model.json")).include).toEqual(["members", "memberEdges"]);
  });

  it("after a restart sends the revision of the file's head, and AICB answers before loading", async () => {
    const dir = mkdtempSync(join(tmpdir(), "codecivitas-aicb-"));
    const solution = join(dir, "Shop.unchanged.sln");
    const out = join(dir, "shop.model.json");
    const first = await start(v215);
    const written = await first.exportModel({ solution, outputPath: out, include: [...parts] });
    expect(model(out)).toMatchObject({ export: 1, unlessRevision: null, source: { parts: [...parts] } });
    await first.close();

    // A new process: no export of the solution yet in it. The parts are the same set in another order.
    const second = await start(v215);
    const result = await second.exportModel({ solution, outputPath: out, include: [...parts].reverse() });
    expect(result).toMatchObject({ unchanged: true, loaded: false, countsUnknown: true, revision: written.revision });
    expect(model(out).export).toBe(1);
    // From then on as after any export: refreshed first, and the file is still current.
    const again = await second.exportModel({ solution, outputPath: out, include: [...parts].reverse() });
    expect(again.unchanged).toBe(true);
    expect(model(out).export).toBe(1);
  }, THREE_STARTS_MS);

  it("loads when the head shows other parts, other build inputs, or no parts at all", async () => {
    const dir = mkdtempSync(join(tmpdir(), "codecivitas-aicb-"));
    const solution = join(dir, "Shop.sln");
    const out = join(dir, "shop.model.json");
    const few = [...parts.slice(0, 4)];
    await (await start(v215)).exportModel({ solution, outputPath: out, include: [...parts] });

    // Other parts: the head does not match, nothing is sent.
    await (await start(v215)).exportModel({ solution, outputPath: out, include: few });
    expect(model(out)).toMatchObject({ unlessRevision: null, include: few });

    // Same parts, but a restore changed the build inputs: sent, and AICB loads.
    const restored = await (await start({ ...v215, FAKE_AICB_BUILD: "b1:00000000000000ff" })).exportModel({ solution, outputPath: out, include: few });
    expect(restored.unchanged).toBeUndefined();
    expect(model(out).unlessRevision).toBe(restored.revision);

    // A file of an AICB before 0.5.530.215 has no parts in its head: nothing is sent.
    const old = join(dir, "old.model.json");
    await (await start({ ...v215, FAKE_AICB_HEAD: "0" })).exportModel({ solution, outputPath: old, include: few });
    await (await start(v215)).exportModel({ solution, outputPath: old, include: few });
    expect(model(old).unlessRevision).toBeNull();
  }, 60_000);

  it("does not send the head's revision for another solution, nor to an AICB older than the file's", async () => {
    const dir = mkdtempSync(join(tmpdir(), "codecivitas-aicb-"));
    const out = join(dir, "shop.model.json");
    const few = [...parts.slice(0, 4)];
    await (await start(v215)).exportModel({ solution: join(dir, "Shop.sln"), outputPath: out, include: few });
    await (await start(v215)).exportModel({ solution: join(dir, "Other.sln"), outputPath: out, include: few });
    expect(model(out).unlessRevision).toBeNull();
    await (await start({ ...v215, FAKE_AICB_VERSION: "0.5.530.216" })).exportModel({ solution: join(dir, "Shop.sln"), outputPath: out, include: few });
    await (await start(v215)).exportModel({ solution: join(dir, "Shop.sln"), outputPath: out, include: few });
    expect(model(out).unlessRevision).toBeNull();
  }, 60_000);

  it("has a newer AICB write the file of an older one again, once", async () => {
    const dir = mkdtempSync(join(tmpdir(), "codecivitas-aicb-"));
    const solution = join(dir, "Shop.unchanged.sln");
    const out = join(dir, "shop.model.json");
    const few = [...parts.slice(0, 4)];
    await (await start(v215)).exportModel({ solution, outputPath: out, include: few });
    // After an update of AICB the sources are the same, but the analyser is not: its file replaces the old one.
    const updated = { ...v215, FAKE_AICB_VERSION: "0.5.600.1+abc" };
    const first = await (await start(updated)).exportModel({ solution, outputPath: out, include: few });
    expect(first.unchanged).toBeUndefined();
    expect(model(out)).toMatchObject({ unlessRevision: null, source: { providerVersion: "0.5.600.1" } });
    // The same version again (whatever its commit): the head vouches for the file.
    const second = await (await start({ ...updated, FAKE_AICB_VERSION: "0.5.600.1+def" })).exportModel({ solution, outputPath: out, include: few });
    expect(second).toMatchObject({ unchanged: true, loaded: false });
  }, 60_000);

  it("reads the head of a file in pieces, past a long list of files, and nothing that is no model", () => {
    const dir = mkdtempSync(join(tmpdir(), "codecivitas-aicb-"));
    const files = Array.from({ length: 40_000 }, (_, i) => ({ path: `src/Folder${i}/File ${i} \u00e4\u00f6\u00fc "quoted" {braces} [and] \\back.cs`, hash: "0123456789abcdef" }));
    const big = join(dir, "big.model.json");
    writeFileSync(big, JSON.stringify({ schema: "codecivitas.model/0.1", source: { provider: "aicb", solution: "C:/x/Shop.sln", files, revision: "v2:AB", parts: ["members"], buildInputs: "b1:0000000000000001" }, projects: [], types: [], edges: [] }));
    expect(readHeadOf(big)).toEqual({ schema: "codecivitas.model/0.1", source: { provider: "aicb", solution: "C:/x/Shop.sln", revision: "v2:AB", parts: ["members"], buildInputs: "b1:0000000000000001" } });
    const none = join(dir, "none.json");
    writeFileSync(none, "[1, 2, 3]");
    expect(readHeadOf(none)).toBeNull();
    expect(readHeadOf(join(dir, "missing.json"))).toBeNull();
    const cut = join(dir, "cut.json");
    writeFileSync(cut, '{"schema":"codecivitas.model/0.1","source":{"revision":"v2:A"');
    expect(readHeadOf(cut)).toBeNull();
  });
});
