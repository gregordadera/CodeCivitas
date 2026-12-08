// The warm-up after a restart: an export decided before loading leaves the session empty; warmUp
// loads it once through refresh_session. Against the fake AICB.
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AicbProvider, DEFAULT_AICB_LAUNCH } from "../src/index.js";
// `aicb --version` of the stand-in answered without a process (see the module).
import "./fake-version.js";

const fake = fileURLToPath(new URL("./fake-aicb.mjs", import.meta.url));
const providers: AicbProvider[] = [];
async function start(env: Record<string, string>): Promise<AicbProvider> {
  const p = await AicbProvider.start({ command: process.execPath, args: [fake], env: { ...DEFAULT_AICB_LAUNCH.env, ...env } });
  providers.push(p);
  return p;
}
afterEach(async () => {
  await Promise.all(providers.splice(0).map((p) => p.close()));
});
vi.setConfig({ testTimeout: 30_000 });

const env = { FAKE_AICB_VERSION: "0.5.530.218", FAKE_AICB_REVISION: "1", FAKE_AICB_HEAD: "1" };

describe("warm-up", () => {
  it("loads a session an export answered without loading, once", async () => {
    const dir = mkdtempSync(join(tmpdir(), "codecivitas-warm-"));
    const input = { solution: join(dir, "Shop.sln"), outputPath: join(dir, "a.model.json"), include: ["members" as const] };
    const first = await start(env);
    const written = await first.exportModel(input);
    expect(written.loaded).not.toBe(false);
    expect(first.holds(input.solution)).toBe(true);
    await first.close();

    // A restart: decided from the file's head, nothing held.
    const second = await start(env);
    const skipped = await second.exportModel(input);
    expect(skipped.loaded).toBe(false);
    expect(second.holds(input.solution)).toBe(false);
    const [a, b] = await Promise.all([second.warmUp(input.solution), second.warmUp(input.solution)]);
    expect([a, b]).toEqual([true, true]);
    expect(second.holds(input.solution)).toBe(true);
    expect(await second.warmUp(input.solution)).toBe(true);
  });

  it("forgets the session it closes", async () => {
    const dir = mkdtempSync(join(tmpdir(), "codecivitas-warm-"));
    const solution = join(dir, "Shop.sln");
    const p = await start({ ...env, FAKE_AICB_CLOSE: "1" });
    await p.exportModel({ solution, outputPath: join(dir, "a.model.json"), include: ["members"] });
    await p.closeSession(solution);
    expect(p.holds(solution)).toBe(false);
  });

  it("closes a session only after its warm-up, and not when it was opened again", async () => {
    const dir = mkdtempSync(join(tmpdir(), "codecivitas-warm-"));
    const solution = join(dir, "Shop.sln");
    const p = await start({ ...env, FAKE_AICB_CLOSE: "1" });
    const warm = p.warmUp(solution);
    const closed = p.closeSession(solution);
    expect(await warm).toBe(true);
    await closed;
    expect(p.holds(solution)).toBe(false);
  });

  it("does nothing without refresh_session", async () => {
    const p = await start({ FAKE_AICB_VERSION: "0.5.530.218", FAKE_AICB_REFRESH: "0" });
    expect(await p.warmUp("Shop.sln")).toBe(false);
  });
});
