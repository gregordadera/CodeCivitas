// Imported by every test file that starts the stand-in AICB (`fake-aicb.mjs`) through `AicbProvider.start`: the
// provider's `aicb --version` is answered here as the fake would answer it (`FAKE_AICB_VERSION`, else its default),
// without starting a process. So the tool set a provider starts with no longer hangs on `VERSION_PROBE_MS` (5 s): on a
// machine busy with a full parallel run, a Node process that loads the MCP SDK took longer than that, the provider then
// went on without a version (the lean set), and tests that expect the set for exports failed. Any other launch is
// asked for real. `probeVersion` itself is tested against the fake in `helpers.test.ts`.

import { basename } from "node:path";
import { probeVersion, versionProbe } from "../src/launch.js";
import { versionOfOutput } from "../src/versions.js";

/** The version the fake reports without `FAKE_AICB_VERSION` (`fake-aicb.mjs`). */
const FAKE_DEFAULT_VERSION = "0.5.530.155+0123abc";

versionProbe.ask = (executable, args, timeoutMs, env = {}) => {
  if (args.length === 0 || basename(args[0]!) !== "fake-aicb.mjs") return probeVersion(executable, args, timeoutMs, env);
  return Promise.resolve(versionOfOutput(`${env.FAKE_AICB_VERSION ?? process.env.FAKE_AICB_VERSION ?? FAKE_DEFAULT_VERSION}\n`));
};
