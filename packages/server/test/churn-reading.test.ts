/**
 * The reading of the history against a real repository at the edges of time: a first reading that fails once, and a
 * commit that lands between the HEAD read and the log read.
 */
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { buildCity, type CityPackage, type Model } from "@codecivitas/core";
import { shopModel } from "./fixtures.js";

/** Runs once right after the next `gitHead` returned (a commit by the user would land in that window). */
let afterHead: (() => void) | null = null;
vi.mock("../src/source-git.js", async (original) => {
  const real = await original<typeof import("../src/source-git.js")>();
  return {
    ...real,
    gitHead: async (...args: Parameters<typeof real.gitHead>) => {
      const head = await real.gitHead(...args);
      const f = afterHead;
      afterHead = null;
      f?.();
      return head;
    },
  };
});
const { ChurnTracker } = await import("../src/churn.js");

const hasGit = (() => {
  try {
    execFileSync("git", ["--version"], { stdio: "ignore" });
    return true;
  } catch {
    return false;
  }
})();
const cleanup: (() => unknown)[] = [];
afterEach(async () => {
  afterHead = null;
  for (const c of cleanup.splice(0).reverse()) await c();
});
const pause = (ms: number) => new Promise((r) => setTimeout(r, ms));
const nodesOf = (city: CityPackage) => {
  const m = new Map<string, number>();
  for (let i = 0; i < city.nodeCount; i++) m.set(city.strings[city.idRef[i]!]!, i);
  return m;
};

function repository() {
  const dir = mkdtempSync(join(tmpdir(), "cc-churn-read-"));
  cleanup.push(() => rmSync(dir, { recursive: true, force: true }));
  const model: Model = shopModel();
  model.source.solution = join(dir, "Shop.sln");
  writeFileSync(join(dir, "Shop.sln"), "");
  for (const t of model.types) {
    for (const f of t.files) {
      mkdirSync(dirname(join(dir, f.path)), { recursive: true });
      writeFileSync(join(dir, f.path), "// v1\n");
    }
  }
  const file = model.types[0]!.files[0]!.path;
  const now = Math.floor(Date.now() / 1000);
  const git = (at: number, ...args: string[]) =>
    execFileSync("git", ["-c", "user.name=T", "-c", "user.email=t@example.invalid", "-c", "commit.gpgsign=false", "-c", "core.autocrlf=false", ...args], {
      cwd: dir,
      encoding: "utf8",
      env: { ...process.env, GIT_AUTHOR_DATE: `@${at} +0000`, GIT_COMMITTER_DATE: `@${at} +0000` },
    });
  const commit = (text: string, at: number) => {
    writeFileSync(join(dir, file), `// ${text}\n`);
    git(at, "commit", "-q", "-am", text);
  };
  git(now - 10 * 86_400, "init", "-q");
  git(now - 10 * 86_400, "add", "-A");
  git(now - 10 * 86_400, "commit", "-q", "-m", "import");
  const city = buildCity(model).city;
  return { dir, now, commit, git, store: { model, city, nodeOf: nodesOf(city), solutionDir: dir } };
}

describe.skipIf(!hasGit)("reading the history at the edges of time", { timeout: 60_000 }, () => {
  it("follows HEAD after a first reading that failed", async () => {
    const r = repository();
    r.commit("one", r.now - 5 * 86_400);
    // The first `git log` runs out of time (a cold disk would do the same); later Git is fast again.
    const tracker = new ChurnTracker({ headPollMs: 50, logTimeoutMs: 1 });
    cleanup.push(() => tracker.close());
    tracker.use(r.store);
    await tracker.settled(20_000);
    expect(tracker.churn?.info).toMatchObject({ state: "none", reason: "failed" });
    (tracker as unknown as { options: { logTimeoutMs: number } }).options.logTimeoutMs = 60_000;
    r.commit("two", r.now - 60);
    for (let i = 0; i < 200 && tracker.churn?.info.state !== "ready"; i++) await pause(25);
    await tracker.settled(5000);
    expect(tracker.churn?.info).toMatchObject({ state: "ready", counted: 2 });
  });

  it("counts a commit that lands while the history is read once, with the next reading", async () => {
    const r = repository();
    r.commit("one", r.now - 5 * 86_400);
    const tracker = new ChurnTracker({ headPollMs: 50 });
    cleanup.push(() => tracker.close());
    afterHead = () => r.commit("X", r.now - 3600);
    tracker.use(r.store);
    await tracker.settled(20_000);
    // The reading holds the HEAD it read (without X); X comes with the next reading.
    for (let i = 0; i < 200 && tracker.churn?.info.counted !== 2; i++) await pause(25);
    r.commit("Y", r.now - 60);
    for (let i = 0; i < 200 && tracker.churn?.info.counted !== 3; i++) await pause(25);
    await tracker.settled(5000);
    const history = (tracker as unknown as { history: { commits: { hash: string }[] } }).history;
    const hashes = history.commits.map((c) => c.hash);
    expect(new Set(hashes).size).toBe(hashes.length);
    expect(hashes).toHaveLength(Number(r.git(r.now, "rev-list", "--count", "HEAD").trim()));
    expect(tracker.churn?.info).toMatchObject({ state: "ready", counted: 3 });
  });
});
