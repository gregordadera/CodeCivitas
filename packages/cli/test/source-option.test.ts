/**
 * `codecivitas <model> --source <folder>` as a process: the folder is checked first, and a second start says when the
 * window running does not use it. Needs `pnpm build`; without the bundle it is skipped.
 */

import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";

const bin = fileURLToPath(new URL("../bin/codecivitas.mjs", import.meta.url));
const built = existsSync(fileURLToPath(new URL("../dist/cli.js", import.meta.url)));

let dir: string;
const children: ChildProcessWithoutNullStreams[] = [];

beforeAll(() => {
  dir = mkdtempSync(join(tmpdir(), "codecivitas-source-option-"));
  mkdirSync(join(dir, "shop"));
  writeFileSync(join(dir, "shop", "cart.ts"), "export class Cart {}\n");
  const type = { id: "t:shop|cart#Cart", project: "p:shop", ns: "", name: "Cart", qualifiedName: "cart#Cart", kind: "class", access: "public", outer: null, generated: false, files: [{ path: "cart.ts", start: 1, end: 1 }], metrics: { loc: 1, members: 0 } };
  const model = { schema: "codecivitas.model/0.1", source: { provider: "example", solution: "shop" }, projects: [{ id: "p:shop", name: "shop", path: "package.json", folder: null, isTest: false, analyzed: true }], types: [type], edges: [] };
  writeFileSync(join(dir, "shop.model.json"), JSON.stringify(model));
});
afterEach(async () => {
  await Promise.all(children.splice(0).map((c) => (c.exitCode !== null ? null : new Promise((ok) => (c.once("close", ok), c.kill())))));
});
afterAll(() => rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }));

function start(args: string[]) {
  const child = spawn(process.execPath, [bin, ...args], { cwd: dir, env: { ...process.env, CODECIVITAS_HOME: join(dir, "home"), CODECIVITAS_NO_BROWSER: "1", NO_COLOR: "1", FORCE_COLOR: "0" } });
  children.push(child);
  const out = { stdout: "", stderr: "", code: null as number | null };
  child.stdout.on("data", (d: Buffer) => (out.stdout += d.toString()));
  child.stderr.on("data", (d: Buffer) => (out.stderr += d.toString()));
  const ended = new Promise<typeof out>((ok) => child.on("close", (code) => ok(Object.assign(out, { code }))));
  return { out, ended };
}

describe.skipIf(!built)("codecivitas <model> --source <folder>: the command", () => {
  it("ends with exit code 2 when there is no such folder, before a window starts", async () => {
    const r = await start(["shop.model.json", "--source", "shops"]).ended;
    expect(r.code).toBe(2);
    expect(r.stdout).toBe("");
    expect(r.stderr).toContain("there is no folder shops");
  }, 25_000);

  it("opens the city, and a second start with another folder says that the window does not use it", async () => {
    const first = start(["shop.model.json", "--source", "shop"]);
    await expect.poll(() => first.out.stdout, { timeout: 20_000 }).toContain("City ready: 1 projects, 1 types");
    const same = await start(["shop.model.json", "--source", "./shop"]).ended;
    expect(same.code).toBe(0);
    expect(same.stdout).toContain("CodeCivitas is already showing this model");
    expect(same.stdout).not.toContain("--source");
    const other = await start(["shop.model.json", "--source", "."]).ended;
    expect(other.code).toBe(0);
    expect(other.stdout).toContain("started without the source folder .");
    expect(other.stdout).toContain("codecivitas shop.model.json --source . --new-window");
  }, 60_000);
});
