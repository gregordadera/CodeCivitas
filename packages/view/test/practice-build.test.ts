// The practice city of the interface guide, as the window build writes it beside the page (`scripts/practice.mjs`): small,
// no trace of this machine, and read by the demo bridge as the practice tab reads it.
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { churnState, encodeChurn, type ServerMessage, type ViewCapabilities } from "@codecivitas/core";
import { generateModel, sampleSolution, sampleSources } from "@codecivitas/sample";
import { CodeCivitasServer, SERVER_VERSION } from "../../server/src/app.js";
import { withUncertainReasons } from "../../server/src/details-facts.js";
import { searchMembers } from "../../server/src/member-search.js";
// @ts-expect-error a build script without types
import { filesOf, leaks, localNames } from "../scripts/demo.mjs";
// @ts-expect-error a build script without types
import { buildPractice, PRACTICE_FOLDER } from "../scripts/practice.mjs";
import { PRACTICE_DATA, PRACTICE_SOLUTION } from "../src/app/guide-practice.js";
import { DemoBridge } from "../src/bridge/demo.js";
import { chunkOf, DEMO_FORMAT, demoGraph, demoMembers } from "../src/bridge/demo-data.js";
import { demoTour } from "../src/bridge/demo-tour.js";

const CAPABILITIES: ViewCapabilities = { host: "window", webgl: true, toolCalls: false, speech: false, tours: true };

let out = "";
let built: { files: number; bytes: number };

beforeAll(async () => {
  out = mkdtempSync(join(tmpdir(), "practice-out-"));
  // The practice city lies beside a built window.
  writeFileSync(join(out, "index.html"), "<!doctype html>");
  built = await buildPractice(out, {
    CodeCivitasServer,
    serverVersion: SERVER_VERSION,
    generateModel,
    sampleSolution,
    sampleSources,
    churnState,
    encodeChurn,
    demoTour,
    demoMembers,
    demoGraph,
    chunkOf,
    DEMO_FORMAT,
  });
}, 180_000);

afterAll(() => {
  if (out) rmSync(out, { recursive: true, force: true });
});

describe("the practice city", () => {
  it("lies in the folder the practice page reads, and is small", () => {
    expect(`${PRACTICE_FOLDER}/`).toBe(PRACTICE_DATA);
    const files: string[] = filesOf(join(out, PRACTICE_FOLDER));
    for (const file of ["data/session.json", "data/tour.json", "data/code-facts.json", "data/graph.json", "data/members.json", "data/files.json"]) expect(files).toContain(file);
    expect(built.files).toBe(files.length);
    expect(built.bytes).toBeLessThan(5 * 1024 * 1024);
    // The window beside it stays.
    expect(readFileSync(join(out, "index.html"), "utf8")).toBe("<!doctype html>");
  });

  it("names no path, user or machine of the build", () => {
    expect(leaks(join(out, PRACTICE_FOLDER), localNames())).toEqual([]);
  });

  it("is the solution whose first flight the practice tab counts as seen, with a central type to practise on", () => {
    const session = JSON.parse(readFileSync(join(out, PRACTICE_FOLDER, "data", "session.json"), "utf8"));
    const status = session.messages.find((m: ServerMessage) => m.type === "model.status").status;
    expect(status.solution).toBe(PRACTICE_SOLUTION);
    expect(status.facts.central.id).toMatch(/^t:/);
    expect(status.counts.types).toBeGreaterThan(200);
  });

  it("is read by the demo bridge: the city, and the card of a type", async () => {
    const heard: ServerMessage[] = [];
    const bridge = new DemoBridge({
      capabilities: CAPABILITIES,
      load: async (path) => JSON.parse(readFileSync(join(out, PRACTICE_FOLDER, path), "utf8")),
      logic: { searchMembers, withUncertainReasons },
    });
    bridge.onMessage((m) => heard.push(m));
    await bridge.connect();
    const city = heard.find((m) => m.type === "city");
    expect(city).toBeDefined();
    const status = heard.find((m) => m.type === "model.status") as Extract<ServerMessage, { type: "model.status" }>;
    bridge.send({ type: "details.request", requestId: "r1", id: status.status.facts!.central!.id });
    const deadline = Date.now() + 5000;
    while (!heard.some((m) => (m as { requestId?: string }).requestId === "r1") && Date.now() < deadline) await new Promise((r) => setTimeout(r, 10));
    const answer = heard.find((m) => (m as { requestId?: string }).requestId === "r1");
    expect(answer?.type).toBe("details");
    bridge.close();
  });
});
