/**
 * The history for the lens Hotspots: reading Git's output without processes, mapping it to the buildings (shared
 * files, partial types, renames, sweeping commits, moves, generated files, files not committed), then a real
 * repository in a temp directory: no repository, no commit, a history, a commit on top, a reset, the server's message
 * to the view and `look`.
 */
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  buildCity,
  CHURN_UNKNOWN,
  ChurnBit,
  decodeChurn,
  type CityChurn,
  type CityPackage,
  type Model,
  type ServerMessage,
} from "@codecivitas/core";
import { generateModel } from "@codecivitas/sample";
import { CodeCivitasServer } from "../src/app.js";
import {
  ChurnTracker,
  churnOf,
  churnOfAsync,
  EntryKind,
  LogReader,
  PathTable,
  TreeReader,
  type GitHistory,
} from "../src/churn.js";
import { SourceIndex } from "../src/construction.js";
import { hotspotsLook, hotspotsShowText, lensLook, metricMismatch } from "../src/lens-look.js";
import { FakeView, shopModel, shopWorkspace } from "./fixtures.js";

const SERVICE = "t:Shop.Core|Shop.Billing.InvoiceService";
const LINE = "t:Shop.Core|Shop.Billing.InvoiceService.Line";
const INVOICE = "t:Shop.Core|Shop.Billing.Invoice";
const STORE = "t:Shop.Core|Shop.Billing.IInvoiceStore";
const RATES = "t:Shop.Core|Shop.Tax.RateProvider<TRegion>";
const TESTS = "t:Shop.Core.Tests|Shop.Core.Tests.InvoiceServiceTests";
const PROGRAM = "t:Shop.Web|Shop.Web.Program";

const cleanup: (() => unknown)[] = [];
afterEach(async () => {
  for (const c of cleanup.splice(0).reverse()) await c();
});

const hasGit = (() => {
  try {
    execFileSync("git", ["--version"], { stdio: "ignore" });
    return true;
  } catch {
    return false;
  }
})();

const nodesOf = (city: CityPackage) => {
  const m = new Map<string, number>();
  for (let i = 0; i < city.nodeCount; i++) m.set(city.strings[city.idRef[i]!]!, i);
  return m;
};

interface FakeCommit {
  hash?: string;
  at: number;
  author?: string;
  /** The first commit of the repository (no parent). */
  root?: boolean;
  files: (string | [status: string, path: string] | [status: string, old: string, path: string])[];
}

/** What `git log -z --name-status -M` in `LOG_FORMAT` prints. */
function logText(commits: FakeCommit[]): string {
  let out = "";
  commits.forEach((c, k) => {
    out += `\x1e${c.hash ?? k.toString(16).padStart(40, "0")}\x1f${c.at}\x1f${c.root ? "" : "e".repeat(40)}\x1f${c.author ?? "dev@example.invalid"}\0\n`;
    for (const f of c.files) {
      if (typeof f === "string") out += `M\0${f}\0`;
      else out += `${f.join("\0")}\0`;
    }
  });
  return out;
}

function historyOf(commits: FakeCommit[], tracked: string[], headAt = 1_800_000_000, windowDays = 365): GitHistory {
  const table = new PathTable();
  const reader = new LogReader(table);
  reader.push(logText(commits));
  const tree = new TreeReader(table);
  tree.push(tracked.join("\0") + "\0");
  return { head: "f".repeat(40), headAt, windowDays, since: headAt - windowDays * 86_400, table, tracked: tree.end(), commits: reader.end(), authors: reader.authors, shallow: false, maxCommits: 10_000, ms: 0 };
}

describe("reading Git's output", () => {
  it("reads commits, renames and copies in any chunks, and keeps no address", () => {
    const text = logText([
      { at: 300, author: "A.Person@Example.invalid", files: ["src/a.cs", ["A", "src/new.cs"], ["D", "src/gone.cs"]] },
      { at: 200, author: "a.person@example.invalid ", files: [["R100", "old/b.cs", "src/b.cs"], ["R087", "old/c.cs", "src/c.cs"], ["C075", "src/a.cs", "src/copy.cs"], ["T", "src/t.cs"]] },
      { at: 100, author: "other@example.invalid", files: [] },
    ]);
    for (const step of [1, 2, 3, 7, 64, text.length]) {
      const table = new PathTable();
      const reader = new LogReader(table);
      for (let i = 0; i < text.length; i += step) reader.push(text.slice(i, i + step));
      const commits = reader.end();
      expect(commits).toHaveLength(3);
      const [a, b, c] = commits as [(typeof commits)[0], (typeof commits)[0], (typeof commits)[0]];
      expect(a.at).toBe(300);
      expect([...a.paths].map((p) => table.paths[p])).toEqual(["src/a.cs", "src/new.cs", "src/gone.cs"]);
      expect([...a.kinds]).toEqual([EntryKind.Changed, EntryKind.Added, EntryKind.Deleted]);
      expect([...b.kinds]).toEqual([EntryKind.Moved, EntryKind.Renamed, EntryKind.Added, EntryKind.Changed]);
      expect([...b.from].map((p) => (p < 0 ? null : table.paths[p]))).toEqual(["old/b.cs", "old/c.cs", null, null]);
      expect([...b.paths].map((p) => table.paths[p])).toEqual(["src/b.cs", "src/c.cs", "src/copy.cs", "src/t.cs"]);
      // The same person in another spelling is one author; the address itself is nowhere.
      expect(a.author).toBe(b.author);
      expect(c.author).not.toBe(a.author);
      expect(c.paths.length).toBe(0);
      expect(reader.authors.size).toBe(2);
      expect(JSON.stringify({ commits, authors: [...reader.authors], table })).not.toMatch(/example\.invalid|person/i);
    }
  });

  it("drops a commit cut off by the time limit", () => {
    const table = new PathTable();
    const reader = new LogReader(table);
    const text = logText([{ at: 2, files: ["a.cs"] }, { at: 1, files: ["b.cs", "c.cs"] }]);
    reader.push(text.slice(0, text.length - 4));
    expect(reader.end(false).map((c) => c.at)).toEqual([2]);
  });
});

describe("the history per building", () => {
  /** The shop model in a repository whose top is one folder up ("app/"). */
  function setup(commits: FakeCommit[], untracked: string[] = []) {
    const model = shopModel();
    const { city } = buildCity(model);
    const index = new SourceIndex(model, city, nodesOf(city));
    const files = [...new Set(model.types.flatMap((t) => t.files.map((f) => f.path)))];
    const tracked = files.filter((f) => !untracked.includes(f)).map((f) => `app/${f}`);
    const head = 1_800_000_000;
    const h = historyOf(commits, tracked, head);
    const churn = churnOf(index, h, "app/");
    const nodes = nodesOf(city);
    const at = (id: string) => nodes.get(id)!;
    return { model, city, churn, at, head };
  }
  const day = 86_400;
  const S = "app/src/Shop.Core/Billing/InvoiceService.cs";
  const EXPORT = "app/src/Shop.Core/Billing/InvoiceService.Export.cs";
  const INV = "app/src/Shop.Core/Billing/Invoice.cs";

  it("shares a file by lines, counts a partial type once, follows renames, leaves out moves, deletions and the old", () => {
    const head = 1_800_000_000;
    const { churn, at } = setup([
      // Newest first, as Git gives them.
      { at: head - 1 * day, author: "a@x.invalid", files: [S, EXPORT] },
      { at: head - 2 * day, author: "b@x.invalid", files: [S, "other/Elsewhere.cs", "app/README.md"] },
      { at: head - 3 * day, author: "c@x.invalid", files: [EXPORT] },
      // Invoice.cs came from Old/: its older commit counts for it; the move itself does not.
      { at: head - 4 * day, files: [["R100", "app/Old/Invoice.cs", INV]] },
      { at: head - 5 * day, author: "a@x.invalid", files: ["app/Old/Invoice.cs"] },
      { at: head - 6 * day, files: [["D", "app/src/Shop.Core/Billing/Gone.cs"]] },
      // The first commit: an import, even of two files.
      { at: head - 7 * day, root: true, files: [["A", S], ["A", INV]] },
      // Outside the window of a year.
      { at: head - 400 * day, files: [S, INV] },
    ]);
    const c = churn as Required<CityChurn>;
    expect(c.info).toMatchObject({ state: "ready", commits: 7, counted: 5, sweeping: 1, moves: 1, authors: 4 });
    expect(c.info.sweepingExamples[0]).toMatchObject({ files: 2, first: true });
    // InvoiceService: three commits over its two files (the first touches both: once). Line, nested in the same file
    // with 11 of its 299 lines, gets 2 × 11/299 of a commit: 0.
    expect(c.changes[at(SERVICE)]).toBe(3);
    expect(c.authors[at(SERVICE)]).toBe(3);
    expect(c.lastDay[at(SERVICE)]).toBe(Math.floor((head - day) / day));
    expect(c.bits[at(SERVICE)]! & (ChurnBit.Shared | ChurnBit.Partial)).toBe(ChurnBit.Shared | ChurnBit.Partial);
    expect(c.changes[at(LINE)]).toBe(0);
    expect(c.bits[at(LINE)]! & ChurnBit.Shared).toBe(ChurnBit.Shared);
    expect(c.changes[at(INVOICE)]).toBe(1);
    expect(c.bits[at(INVOICE)]! & ChurnBit.Shared).toBe(0);
    // Tracked and never changed in the window: 0, known.
    expect(c.changes[at(STORE)]).toBe(0);
    expect(c.info.files).toMatchObject({ changed: 3, notCommitted: 0 });
  });

  it("weighs a shared file by lines when many commits change it", () => {
    const head = 1_800_000_000;
    const commits = Array.from({ length: 299 }, (_, k): FakeCommit => ({ at: head - k * 3600, files: ["app/src/Shop.Core/Billing/InvoiceService.cs"] }));
    const { churn, at } = setup(commits);
    // 299 commits, 288 of 299 lines InvoiceService, 11 Line.
    expect(churn.changes![at(SERVICE)]).toBe(288);
    expect(churn.changes![at(LINE)]).toBe(11);
    expect(churn.bits![at(SERVICE)]! & ChurnBit.Frequent).toBe(ChurnBit.Frequent);
    expect(churn.info.frequent).toEqual([{ path: "src/Shop.Core/Billing/InvoiceService.cs", commits: 299, share: 1 }]);
  });

  it("counts a sweeping commit apart, and a file not committed as not known", () => {
    const head = 1_800_000_000;
    const many = Array.from({ length: 25 }, (_, k) => `app/src/Shop.Core/Gen/F${k}.cs`);
    const { churn, at } = setup(
      [
        { at: head - day, files: [S] },
        { hash: "abcdef1".padEnd(40, "0"), at: head - 2 * day, files: [...many, INV, "app/src/Shop.Core/Tax/RateProvider.cs"] },
      ],
      ["tests/Shop.Core.Tests/InvoiceServiceTests.cs"],
    );
    expect(churn.info).toMatchObject({ counted: 1, sweeping: 1, sweepFrom: 20 });
    expect(churn.info.sweepingExamples).toEqual([{ commit: "abcdef1", at: new Date((head - 2 * day) * 1000).toISOString(), files: 27 }]);
    expect(churn.changes![at(RATES)]).toBe(0);
    expect(churn.bits![at(RATES)]! & ChurnBit.OnlySweeping).toBe(ChurnBit.OnlySweeping);
    expect(churn.changes![at(TESTS)]).toBe(CHURN_UNKNOWN);
    expect(churn.bits![at(TESTS)]! & ChurnBit.NotCommitted).toBe(ChurnBit.NotCommitted);
    expect(churn.info.files.notCommitted).toBe(1);
  });

  it("maps in slices exactly as in one go, at a size where it slices", async () => {
    const model = generateModel({ types: 12_000, seed: 5 });
    const { city } = buildCity(model);
    const index = new SourceIndex(model, city, nodesOf(city));
    const paths = [...index.paths.values()];
    let seed = 11;
    const rnd = () => ((seed = (seed * 1_103_515_245 + 12_345) % 2 ** 31) / 2 ** 31);
    const head = 1_800_000_000;
    const commits: FakeCommit[] = Array.from({ length: 400 }, (_, k) => ({
      at: head - k * 40_000,
      author: `d${Math.floor(rnd() * 5)}@x.invalid`,
      files: k === 200 ? paths.slice(0, 3000) : Array.from({ length: 1 + Math.floor(rnd() * 6) }, () => paths[Math.floor(rnd() * rnd() * paths.length)]!),
    }));
    const h = historyOf(commits, paths, head);
    const one = churnOf(index, h, "");
    const sliced = (await churnOfAsync(index, h, ""))!;
    expect({ ...sliced.info, ms: 0 }).toEqual({ ...one.info, ms: 0 });
    for (const c of ["changes", "authors", "lastDay", "bits"] as const) expect(Buffer.from(sliced[c]!.buffer).equals(Buffer.from(one[c]!.buffer))).toBe(true);
    expect(one.info).toMatchObject({ counted: 399, sweeping: 1 });
  });

  it("does not count files that look generated", () => {
    const model = shopModel();
    model.types.find((t) => t.id === PROGRAM)!.files.push({ path: "src/Shop.Web/Program.Designer.cs", start: 1, end: 30 });
    const { city } = buildCity(model);
    const index = new SourceIndex(model, city, nodesOf(city));
    const h = historyOf([{ at: 1_800_000_000 - 3600, files: ["src/Shop.Web/Program.Designer.cs"] }], ["src/Shop.Web/Program.cs", "src/Shop.Web/Program.Designer.cs"]);
    const churn = churnOf(index, h, "");
    const node = nodesOf(city).get(PROGRAM)!;
    expect(churn.changes![node]).toBe(0);
    expect(churn.bits![node]! & ChurnBit.GeneratedFile).toBe(ChurnBit.GeneratedFile);
    expect(churn.info.files.generated).toBe(1);
  });
});

describe("look and show in the lens Hotspots", () => {
  it("name the window, the counting, the hottest with IDs, and what they cannot say", () => {
    const head = 1_800_000_000;
    const model = shopModel();
    const { city } = buildCity(model);
    const index = new SourceIndex(model, city, nodesOf(city));
    const commits = Array.from({ length: 30 }, (_, k): FakeCommit => ({ at: head - k * 86_400, author: `d${k % 3}@x.invalid`, files: k % 3 === 0 ? ["src/Shop.Core/Billing/InvoiceService.Export.cs", "src/Shop.Core/Tax/RateProvider.cs"] : ["src/Shop.Core/Billing/InvoiceService.Export.cs"] }));
    const churn = churnOf(index, historyOf(commits, [...index.paths.values()], head), "");
    const label = (id: string) => city.strings[city.labelRef[nodesOf(city).get(id)!]!]!;
    const lines = hotspotsLook(city, churn, undefined, label);
    expect(lines[0]).toBe(`Hotspots by complexity × changes in the 29 days of history before the last commit (fffffff, ${new Date(head * 1000).toISOString().slice(0, 10)}): 30 commits counted; 3 authors (a count only).`);
    expect(lines).toContain("Tiers, the lower of the complexity tier (fixed scale 5/10/25/50) and the change tier (2/5/10/25 changes): 5 low, 0 moderate, 1 elevated, 1 high, 0 very high; 2 complexity not known, 1 generated, not rated.");
    expect(lines.find((l) => l.startsWith("1 hotspot"))).toMatch(
      new RegExp(`^1 hotspot \\(high or above: complexity 25\\+ and 10\\+ changes\\)\\. Hottest outside tests: InvoiceService = ${SERVICE.replace(/[|.]/g, "\\$&")} \\(complexity 37, high; 30 changes by 3 authors, last \\d{4}-\\d\\d-\\d\\d; in a file most commits change\\)\\.$`),
    );
    expect(lines.find((l) => l.startsWith("Districts outside tests with the most hotspots"))).toMatch(/Billing.*\(1 of \d+\)/);
    expect(lines.find((l) => l.startsWith("Changed most often"))).toMatch(/^Changed most often outside tests \(any complexity\): InvoiceService = .+ \(very often; .+\); RateProvider/);
    expect(lines.find((l) => l.startsWith("Files most commits change"))).toBe("Files most commits change (each type in them counts those commits): src/Shop.Core/Billing/InvoiceService.Export.cs (100 % of the counted commits); src/Shop.Core/Tax/RateProvider.cs (33 % of the counted commits).");
    expect(lines.at(-1)).toMatch(/^Counted per file, not per line: .+ Other metrics \(show with metric\): complexityMax, lines\.$/);
    expect(hotspotsShowText(city, churn, undefined)).toMatch(/^Hotspots by complexity × changes in the 29 days of history .+: 1 hotspot \(complexity 25\+ and 10\+ changes\); hottest outside tests InvoiceService \(37 × 30 changes\)\.$/);
    // A window that does not draw the lens hears it; another metric of the lens Complexity is refused with words.
    expect(lensLook(city, { lens: "hotspots", metric: null }, undefined, label)[0]).toBe("The window does not draw the lens hotspots yet; these are its numbers.");
    expect(metricMismatch("hotspots", "fanIn")).toMatch(/weighs complexity, cognitive, complexityMax, lines against the changes/);
    expect(metricMismatch("hotspots", "lines")).toBeNull();
  });

  it("say honestly when there is no history", () => {
    const { city } = buildCity(shopModel());
    const label = (id: string) => id;
    expect(hotspotsLook(city, null, undefined, label)).toEqual(["Hotspots by complexity × changes: No history: the server does not follow the sources of this solution.", "The lens Complexity shows the complexity alone."]);
    expect(hotspotsShowText(city, null, undefined)).toBe("Hotspots: No history: the server does not follow the sources of this solution; look says more.");
  });
});

function git(dir: string, at: number | null, ...args: string[]): string {
  const env = at === null ? process.env : { ...process.env, GIT_AUTHOR_DATE: `@${at} +0000`, GIT_COMMITTER_DATE: `@${at} +0000` };
  // The test's own calls never run what the repository config names either (the markers would lie).
  return execFileSync("git", ["-c", "core.fsmonitor=false", "-c", "user.name=Test", "-c", "user.email=test@example.invalid", "-c", "core.autocrlf=false", "-c", "commit.gpgsign=false", ...args], { cwd: dir, encoding: "utf8", env });
}

/** The shop workspace with every source file, below a folder "app" of the repository (a solution in a subfolder). */
function workspace() {
  const top = mkdtempSync(join(tmpdir(), "codecivitas-churn-"));
  cleanup.push(() => rmSync(top, { recursive: true, force: true }));
  const ws = shopWorkspace();
  cleanup.push(() => rmSync(ws.dir, { recursive: true, force: true }));
  const dir = join(top, "app");
  mkdirSync(dir);
  const model: Model = ws.model;
  model.source.solution = join(dir, "Shop.sln");
  for (const t of model.types) for (const f of t.files) write(dir, f.path, "v1");
  writeFileSync(join(dir, "Shop.sln"), "");
  writeFileSync(join(top, ".gitignore"), "app/shop.model.json\napp/.home/\n");
  const modelPath = join(dir, "shop.model.json");
  writeFileSync(modelPath, JSON.stringify(model));
  return { top, dir, model, modelPath, home: join(dir, ".home") };
}

function write(dir: string, path: string, text: string): void {
  const full = join(dir, path);
  mkdirSync(dirname(full), { recursive: true });
  writeFileSync(full, Array.from({ length: 320 }, (_, i) => `// ${text} ${i}`).join("\n"));
}

describe.skipIf(!hasGit)("the history of a real repository", { timeout: 60_000 }, () => {
  const now = Math.floor(Date.now() / 1000);

  it("reads the history, adds a commit on top, reads anew after a reset, and tells the view", async () => {
    const ws = workspace();
    git(ws.top, null, "init", "-q");
    git(ws.top, now - 30 * 86_400, "add", "-A");
    git(ws.top, now - 30 * 86_400, "commit", "-q", "-m", "import");
    for (let k = 0; k < 12; k++) {
      write(ws.dir, "src/Shop.Core/Billing/InvoiceService.Export.cs", `v${k + 2}`);
      git(ws.top, now - (29 - k) * 86_400, "commit", "-q", "-am", `work ${k}`);
    }
    // A repository config that names programs the server's calls never start (a pager, a signature check) and settings
    // that would change what log prints: none of them may run or count. Programs Git could start on its own (a file
    // system monitor, an external diff) keep Git away from the repository altogether: security-git.test.ts.
    const marker = join(ws.top, "ran.txt");
    const script = join(ws.top, "run.sh");
    writeFileSync(script, `#!/bin/sh\necho ran > "${marker.replaceAll("\\", "/")}"\n`, { mode: 0o755 });
    for (const [k, v] of [["core.pager", script], ["gpg.program", script], ["log.showSignature", "true"], ["diff.relative", "true"]] as const) git(ws.top, null, "config", k, v.replaceAll("\\", "/"));

    const app = new CodeCivitasServer({ home: ws.home, openBrowser: false, pollMs: 30, sources: { debounceMs: 20, maxDelayMs: 100, metaPollMs: 100 }, churn: { headPollMs: 100 } });
    cleanup.push(() => app.close());
    await app.open(ws.modelPath);
    const view = await FakeView.connect(app.url);
    cleanup.push(() => view.close());
    const ready = await waitChurn(view, (c) => c.info.state === "ready");
    const nodes = nodesOf(app.hub.modelStore!.city);
    expect(ready.info).toMatchObject({ counted: 12, sweeping: 1, commits: 13, authors: 1 });
    expect(ready.changes![nodes.get(SERVICE)!]).toBe(12);
    expect(ready.changes![nodes.get(INVOICE)!]).toBe(0);
    expect(ready.info.sweepingExamples[0]).toMatchObject({ files: 9, first: true });
    expect(existsSync(marker)).toBe(false);
    expect(app.churn!.lastRead!.full).toBe(true);

    // A commit on top: read on top, not anew.
    const from = view.messages.length;
    write(ws.dir, "src/Shop.Core/Billing/Invoice.cs", "v2");
    git(ws.top, now - 3600, "commit", "-q", "-am", "invoice");
    const after = await waitChurn(view, (c) => c.info.state === "ready" && c.info.counted === 13, from);
    expect(after.changes![nodes.get(INVOICE)!]).toBe(1);
    expect(app.churn!.lastRead).toMatchObject({ full: false, commits: 1 });

    // A reset: HEAD is no descendant of what was read, so all of it is read anew.
    const before = view.messages.length;
    git(ws.top, null, "reset", "-q", "--hard", "HEAD~3");
    const reset = await waitChurn(view, (c) => c.info.state === "ready" && c.info.counted === 10, before);
    expect(reset.changes![nodes.get(SERVICE)!]).toBe(10);
    expect(reset.changes![nodes.get(INVOICE)!]).toBe(0);
    expect(app.churn!.lastRead!.full).toBe(true);
    expect(existsSync(marker)).toBe(false);

    // look in the lens, and the view hears churn after the city on connect.
    await app.show({ lens: "hotspots" });
    const look = (await app.look()).text;
    expect(look).toMatch(/Hotspots by complexity × changes in the 10 days of history before the last commit \([0-9a-f]{7}, /);
    expect(look).toMatch(/10 commits counted; 1 sweeping commit not counted/);
    const late = await FakeView.connect(app.url);
    cleanup.push(() => late.close());
    await late.next("churn");
    const types = late.messages.map((m) => m.type);
    expect(types.indexOf("churn")).toBeGreaterThan(types.indexOf("city"));
  });

  it("maps a new city of the same commit from the history kept, straight to ready, without Git", async () => {
    const ws = workspace();
    git(ws.top, null, "init", "-q");
    git(ws.top, now - 30 * 86_400, "add", "-A");
    git(ws.top, now - 30 * 86_400, "commit", "-q", "-m", "import");
    for (let k = 0; k < 5; k++) {
      write(ws.dir, "src/Shop.Core/Billing/InvoiceService.Export.cs", `v${k + 2}`);
      git(ws.top, now - (29 - k) * 86_400, "commit", "-q", "-am", `work ${k}`);
    }
    const app = new CodeCivitasServer({ home: ws.home, openBrowser: false, pollMs: 30, sources: false, churn: { headPollMs: 100 } });
    cleanup.push(() => app.close());
    await app.open(ws.modelPath);
    const view = await FakeView.connect(app.url);
    cleanup.push(() => view.close());
    await waitChurn(view, (c) => c.info.state === "ready");
    const read = app.churn!.lastRead;
    expect(read).toMatchObject({ full: true });

    // A new analysis of the same commit: another city (a type more lines), the same history.
    const from = view.messages.length;
    const before = app.hub.modelStore;
    const next = structuredClone(ws.model);
    next.types[0]!.metrics.loc += 200;
    next.source.analyzedAt = new Date(Date.now() + 5000).toISOString();
    writeFileSync(ws.modelPath, JSON.stringify(next));
    await expect.poll(() => app.hub.modelStore !== before, { timeout: 5000 }).toBe(true);
    const ready = await waitChurn(view, (c) => c.info.state === "ready", from);
    // Before: "pending" first (the lens said "updating history …"), then ready.
    const states = view.messages
      .slice(from)
      .filter((m): m is Churn => m.type === "churn" && m.churn !== null)
      .map((m) => m.churn!.info.state);
    expect(states).toEqual(["ready"]);
    expect(ready.changes![nodesOf(app.hub.modelStore!.city).get(SERVICE)!]).toBe(5);
    // Nothing was read from Git for it.
    expect(app.churn!.lastRead).toBe(read);
    // The mapping is the one of the new city (the window takes it for the city it shows).
    expect(ready.info.nodes).toBe(app.hub.modelStore!.city.nodeCount);
  });

  it("says why there is no history: no repository, no commit, no Git", async () => {
    const ws = workspace();
    const store = { model: ws.model, city: buildCity(ws.model).city, nodeOf: new Map<string, number>(), solutionDir: ws.dir };
    store.nodeOf = nodesOf(store.city);
    const reasons: (string | undefined)[] = [];
    const tracker = new ChurnTracker({ headPollMs: 0 });
    cleanup.push(() => tracker.close());
    tracker.onChange = (c) => reasons.push(c?.info.state === "none" ? c.info.reason : c?.info.state);
    tracker.use(store);
    await tracker.settled(20_000);
    expect(reasons).toEqual(["pending", "no-repository"]);
    git(ws.top, null, "init", "-q");
    const empty = new ChurnTracker({ headPollMs: 0 });
    cleanup.push(() => empty.close());
    empty.use(store);
    expect((await empty.settled(20_000))!.info).toMatchObject({ state: "none", reason: "no-commit" });
    const none = new ChurnTracker({ git: "codecivitas-no-such-git", headPollMs: 0 });
    cleanup.push(() => none.close());
    none.use(store);
    expect((await none.settled(20_000))!.info).toMatchObject({ state: "none", reason: "no-git" });
  });

  it("says why when the sources are not followed (no tracker): none, off", async () => {
    const ws = workspace();
    const app = new CodeCivitasServer({ home: ws.home, openBrowser: false, sources: false });
    cleanup.push(() => app.close());
    expect(app.churn).toBeNull();
    await app.open(ws.modelPath);
    const view = await FakeView.connect(app.url);
    cleanup.push(() => view.close());
    await app.show({ lens: "hotspots" });
    expect((await app.look()).text).toMatch(/Hotspots by complexity × changes: No history: the server does not follow the sources/);
    // The window hears the reason instead of nothing (it said "No history yet"); no columns.
    const churn = view.messages.filter((m): m is Extract<ServerMessage, { type: "churn" }> => m.type === "churn");
    expect(churn.map((m) => m.churn?.info.state)).toEqual(["none"]);
    expect(churn[0]!.churn).toMatchObject({ info: { state: "none", reason: "off" } });
    expect(churn[0]!.churn!.columns).toBeUndefined();
  });
});

type Churn = ServerMessage & { type: "churn" };

async function waitChurn(view: FakeView, test: (c: CityChurn) => boolean, from = 0, timeoutMs = 20_000): Promise<CityChurn> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const found = view.messages
      .slice(from)
      .filter((m): m is Churn => m.type === "churn" && m.churn !== null)
      .map((m) => decodeChurn(m.churn!))
      .find(test);
    if (found) return found;
    if (Date.now() > deadline) throw new Error(`no matching churn; last: ${JSON.stringify(view.messages.filter((m) => m.type === "churn").pop())?.slice(0, 600)}`);
    await new Promise((r) => setTimeout(r, 20));
  }
}
