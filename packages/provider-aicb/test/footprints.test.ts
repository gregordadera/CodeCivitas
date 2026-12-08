// The AICB the server starts writes footprints of its own (AICB_FOOTPRINT_DIR): the provider says
// which track is its own, from server_info (0.5.530.222), else from its process ID. Against the fake AICB.
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AicbProvider, DEFAULT_AICB_LAUNCH, FOOTPRINT_DIR_VARIABLE } from "../src/index.js";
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
const dir = () => mkdtempSync(join(tmpdir(), "codecivitas-fp-"));

describe("the provider's own footprint track", () => {
  it("is what server_info names from 0.5.530.222", async () => {
    const p = await start({ FAKE_AICB_VERSION: "0.5.530.222", [FOOTPRINT_DIR_VARIABLE]: dir() });
    expect(p.footprints).toMatchObject({ stem: expect.stringMatching(/-20260101T000000Z$/), session: "00000000000000aa", pid: expect.any(Number) });
  });

  it("is the process ID below that, and nothing without the variable", async () => {
    const old = await start({ FAKE_AICB_VERSION: "0.5.530.220", [FOOTPRINT_DIR_VARIABLE]: dir() });
    expect(Object.keys(old.footprints ?? {})).toEqual(["pid"]);
    const off = await start({ FAKE_AICB_VERSION: "0.5.530.222" });
    expect(off.footprints).toBe(null);
  });
});
