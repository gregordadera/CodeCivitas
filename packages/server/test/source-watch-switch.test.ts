/**
 * Another solution while the first `git status` of the solution before still runs: the new one is asked for once that
 * call is done (one Git call at a time), never forgotten. Real repositories; only the first call is held.
 */
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { buildCity, type CityPackage, type Model } from "@codecivitas/core";
import { shopModel } from "./fixtures.js";

/** The call for this directory waits until `release` is called. */
let hold: { dir: string; started: () => void; gate: Promise<void> } | null = null;
vi.mock("../src/source-git.js", async (original) => {
  const real = await original<typeof import("../src/source-git.js")>();
  return {
    ...real,
    gitChanges: async (...args: Parameters<typeof real.gitChanges>) => {
      const h = hold;
      if (h && realpathSync(args[0].cwd) === h.dir) {
        hold = null;
        h.started();
        await h.gate;
      }
      return real.gitChanges(...args);
    },
  };
});
const { SourceTracker } = await import("../src/source-watch.js");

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
  hold = null;
  for (const c of cleanup.splice(0).reverse()) await c();
});
const nodesOf = (city: CityPackage) => {
  const m = new Map<string, number>();
  for (let i = 0; i < city.nodeCount; i++) m.set(city.strings[city.idRef[i]!]!, i);
  return m;
};

function solution(name: string) {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), `cc-switch-${name}-`)));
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
  const git = (...args: string[]) => execFileSync("git", ["-c", "user.name=T", "-c", "user.email=t@example.invalid", "-c", "commit.gpgsign=false", "-c", "core.autocrlf=false", ...args], { cwd: dir, stdio: "ignore" });
  git("init", "-q");
  git("add", "-A");
  git("commit", "-q", "-m", "import");
  // A source file of the model, modified since the commit: under construction.
  writeFileSync(join(dir, model.types[0]!.files[0]!.path), "// v2\n");
  const city = buildCity(model).city;
  return { dir, id: model.types[0]!.id, store: { model, city, nodeOf: nodesOf(city), solutionDir: dir } };
}

describe.skipIf(!hasGit)("another solution while Git runs for the one before", { timeout: 60_000 }, () => {
  it("asks for the new solution once the call before is done", async () => {
    const a = solution("a");
    const b = solution("b");
    let release!: () => void;
    let started!: () => void;
    const running = new Promise<void>((r) => (started = r));
    hold = { dir: a.dir, started, gate: new Promise<void>((r) => (release = r)) };
    const tracker = new SourceTracker({ metaPollMs: 60_000 });
    cleanup.push(() => tracker.close());
    tracker.use(a.store, Date.now(), true);
    await running;
    tracker.use(b.store, Date.now(), true);
    release();
    const info = await tracker.settled(10_000);
    expect(info?.since).toBe("commit");
    expect(info?.types.map((t) => t.id)).toContain(b.id);
    expect(tracker.lastBatch?.full).toBe(true);
  });
});
