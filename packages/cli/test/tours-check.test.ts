/**
 * `codecivitas tours check`: the words and the exit code, and the command itself on a folder of tours (the bundle;
 * skipped without `pnpm build`). The trap: a check that prints a problem but ends with 0 lets a pull request through.
 */
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import type { TourFileCheck } from "@codecivitas/core";
import { parseArgs } from "../src/args.js";
import { localTime, toursCheckText } from "../src/tours-check.js";

const pkgDir = fileURLToPath(new URL("..", import.meta.url));
const repo = join(pkgDir, "..", "..");
const built = existsSync(join(pkgDir, "dist", "cli.js"));
const EXAMPLE = readFileSync(join(repo, "schema", "examples", "shop-onboarding.tour.json"), "utf8");
const MODEL = join(repo, "schema", "examples", "shop.model.json");

const ok = (name: string): TourFileCheck => ({ name, title: "Shop", stations: 5, problems: [], outdated: [], ok: true });

describe("codecivitas tours check: arguments", () => {
  it("takes a solution or folder and --model, and nothing of the window", () => {
    expect(parseArgs(["tours", "check"])).toEqual({ kind: "tours-check", target: null });
    expect(parseArgs(["tours", "check", "src/Shop.sln", "--model", "x.model.json"])).toEqual({ kind: "tours-check", target: "src/Shop.sln", model: "x.model.json" });
    expect(parseArgs(["tours"])).toMatchObject({ kind: "error", message: expect.stringContaining("tours check") });
    expect(parseArgs(["tours", "edit"])).toMatchObject({ kind: "error", message: expect.stringContaining('Unknown tours command "edit"') });
    expect(parseArgs(["tours", "check", "a", "b"])).toMatchObject({ kind: "error" });
    expect(parseArgs(["tours", "check", "--no-browser"])).toMatchObject({ kind: "error", message: expect.stringContaining("--no-browser does not go with") });
    expect(parseArgs(["Shop.sln", "--model", "x"])).toMatchObject({ kind: "error", message: expect.stringContaining("--model goes with") });
  });
});

describe("codecivitas tours check: words and exit code", () => {
  it("passes when every tour is OK, and says when there are none", () => {
    const out = toursCheckText({ shown: ".", link: false, files: [ok("a"), ok("b")], unlisted: [], model: { shown: "the last analysis", analyzedAt: "2026-11-25T10:00:00Z", types: 10 } });
    expect(out.failed).toBe(false);
    // Local time, as look names it.
    expect(out.lines[0]).toBe(`Checking 2 tours in .codecivitas/tours against the analysis of ${localTime("2026-11-25T10:00:00Z")} (10 types, the last analysis).`);
    expect(localTime("2026-11-25T10:00:00Z")).toMatch(/^2026-11-2[56] \d\d:00$/);
    expect(out.lines.at(-1)).toBe("All 2 tours are OK.");
    expect(toursCheckText({ shown: ".", link: false, files: [ok("a")], unlisted: [], model: null }).lines.at(-1)).toBe("The tour is OK.");
    expect(toursCheckText({ shown: "repo", link: false, files: [], unlisted: [], model: null })).toEqual({ lines: ["No curated tours in repo/.codecivitas/tours."], failed: false });
  });

  it("fails on an outdated station, a correction, a broken file, an ignored file and a linked folder", () => {
    const model = { shown: "m", types: 3 };
    const outdated: TourFileCheck = { ...ok("old"), ok: false, outdated: [{ station: 2, missing: ["Shop.Gone", "Gone.Issue"] }] };
    const a = toursCheckText({ shown: ".", link: false, files: [outdated], unlisted: [], model });
    expect(a.failed).toBe(true);
    expect(a.lines).toContain('OUTDATED  old       "Shop" (5 stations): 1 station names symbols the model lacks');
    expect(a.lines.at(-1)).toBe("The tour has problems.");
    expect(toursCheckText({ shown: ".", link: false, files: [outdated, ok("b"), ok("c")], unlisted: [], model }).lines.at(-1)).toBe("1 of 3 tours has problems.");
    expect(a.lines).toContain("                    station 2: Shop.Gone, Gone.Issue");
    const format: TourFileCheck = { ...ok("odd"), ok: false, problems: ["Station 1: scene: 1 unknown field left out."] };
    expect(toursCheckText({ shown: ".", link: false, files: [format], unlisted: [], model }).lines).toContain("                    Station 1: scene: 1 unknown field left out.");
    const broken: TourFileCheck = { name: "bad", title: null, stations: 0, problems: ["Not valid JSON at line 1, column 3."], outdated: [], ok: false };
    const b = toursCheckText({ shown: ".", link: false, files: [broken], unlisted: [], model: null, noModel: "This solution was not analysed yet." });
    expect(b.failed).toBe(true);
    expect(b.lines[0]).toBe("Checking 1 tour in .codecivitas/tours: the format only. This solution was not analysed yet.");
    expect(b.lines).toContain("BROKEN    bad       Not valid JSON at line 1, column 3.");
    expect(toursCheckText({ shown: ".", link: false, files: [], unlisted: ["My Tour.tour.json"], model }).failed).toBe(true);
    expect(toursCheckText({ shown: ".", link: true, files: [], unlisted: [], model })).toMatchObject({ failed: true, lines: [expect.stringMatching(/^BROKEN {4}\.codecivitas\/tours is a link/)] });
  });

  it("prints a symbol name on one line, without control characters", () => {
    const odd: TourFileCheck = { ...ok("x"), ok: false, outdated: [{ station: 1, missing: ["A\nB\u0007C"] }] };
    expect(toursCheckText({ shown: ".", link: false, files: [odd], unlisted: [], model: { shown: "m", types: 1 } }).lines).toContain("                    station 1: A?B?C");
  });
});

describe.skipIf(!built)("codecivitas tours check: the command", () => {
  const run = (args: string[], home: string) => spawnSync(process.execPath, [join(pkgDir, "bin", "codecivitas.mjs"), "tours", "check", ...args], { encoding: "utf8", env: { ...process.env, CODECIVITAS_HOME: home, NO_COLOR: "1", FORCE_COLOR: "0" } });

  function folder(tours: Record<string, string>) {
    const dir = mkdtempSync(join(tmpdir(), "codecivitas-tours-"));
    mkdirSync(join(dir, ".codecivitas", "tours"), { recursive: true });
    for (const [name, text] of Object.entries(tours)) writeFileSync(join(dir, ".codecivitas", "tours", `${name}.tour.json`), text);
    return { dir, home: join(dir, ".home") };
  }

  it("ends with 0 when all tours are current, 1 on a missing symbol, 1 on broken JSON", () => {
    const good = folder({ shop: EXAMPLE });
    const r0 = run([good.dir, "--model", MODEL], good.home);
    expect(r0.stdout).toMatch(/OK +shop +"Shop in five stops" \(5 stations\)/);
    expect(r0.status, r0.stderr).toBe(0);
    const stale = folder({ shop: EXAMPLE.replaceAll("InvoiceService", "BillingService") });
    const r1 = run([stale.dir, "--model", MODEL], stale.home);
    expect(r1.stdout).toMatch(/OUTDATED +shop/);
    expect(r1.stdout).toContain("station 4: Shop.Billing.BillingService, BillingService.Issue");
    expect(r1.status).toBe(1);
    const broken = folder({ shop: EXAMPLE, half: EXAMPLE.slice(0, 200) });
    const r2 = run([broken.dir, "--model", MODEL], broken.home);
    expect(r2.stdout).toMatch(/BROKEN +half +Not valid JSON/);
    expect(r2.status).toBe(1);
  });

  it("checks the format only without a model, and says so", () => {
    const stale = folder({ shop: EXAMPLE.replaceAll("InvoiceService", "BillingService") });
    const r = run([stale.dir], stale.home);
    expect(r.stdout).toMatch(/the format only/);
    expect(r.stdout).toMatch(/OK +shop/);
    expect(r.status).toBe(0);
    expect(run([join(stale.dir, "nothing-here")], stale.home).status).toBe(2);
    expect(run([stale.dir, "--model", join(stale.dir, "none.json")], stale.home).status).toBe(2);
  });

  it("finds the last analysis of the solution in the home", () => {
    const t = folder({ shop: EXAMPLE.replaceAll("InvoiceService", "BillingService") });
    writeFileSync(join(t.dir, "Shop.sln"), "");
    // Where the server keeps the model of this solution (`modelPathIn`).
    const probe = spawnSync(process.execPath, ["--input-type=module", "-e", `import { modelPathIn } from ${JSON.stringify(new URL("../../server/dist/index.js", import.meta.url).href)}; process.stdout.write(modelPathIn(${JSON.stringify(t.home)}, ${JSON.stringify(join(t.dir, "Shop.sln"))}));`], { encoding: "utf8" });
    if (probe.status !== 0) return; // the server package is not built: covered by the other cases
    mkdirSync(join(t.home, "models"), { recursive: true });
    writeFileSync(probe.stdout, readFileSync(MODEL));
    const r = run([join(t.dir, "Shop.sln")], t.home);
    expect(r.stdout).toContain(`against the analysis of ${localTime("2026-11-25T10:00:00Z")} (10 types, the last analysis in the CodeCivitas home)`);
    expect(r.status).toBe(1);
  });
});
