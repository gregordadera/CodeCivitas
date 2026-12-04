/**
 * Network paths from foreign files are never touched. On Windows a mere stat of
 * `\\host\share\x` opens an SMB connection and hands the host the user's credentials (NTLM), so a project file in a
 * cloned repository or a model file must not be able to name one. The file system is watched through a mock that
 * records every call with a network path, while the real server opens the solution.
 */

import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";

const touched: string[] = [];

vi.mock("node:fs", async (importOriginal) => {
  const fs = await importOriginal<typeof import("node:fs")>();
  const network = (p: unknown) => (typeof p === "string" && /^[\\/]{2}/.test(p)) || (p instanceof URL && p.host !== "");
  const watch = <F extends (...args: never[]) => unknown>(name: string, f: F): F =>
    ((...args: Parameters<F>) => {
      if (network(args[0])) touched.push(`${name} ${String(args[0])}`);
      return f(...args);
    }) as F;
  const realpathSync = Object.assign(watch("realpathSync", fs.realpathSync), { native: watch("realpathSync.native", fs.realpathSync.native) });
  const wrapped = {
    ...fs,
    statSync: watch("statSync", fs.statSync),
    lstatSync: watch("lstatSync", fs.lstatSync),
    existsSync: watch("existsSync", fs.existsSync),
    readFileSync: watch("readFileSync", fs.readFileSync),
    readdirSync: watch("readdirSync", fs.readdirSync),
    openSync: watch("openSync", fs.openSync),
    accessSync: watch("accessSync", fs.accessSync),
    realpathSync,
  };
  return { ...wrapped, default: wrapped };
});

const { CodeCivitasServer } = await import("../src/app.js");
const { FakeView, shopWorkspace } = await import("./fixtures.js");

const SHARE = "\\\\203.0.113.7\\share";
const servers: { close(): Promise<void> }[] = [];
afterEach(async () => {
  await Promise.all(servers.splice(0).map((s) => s.close()));
  touched.length = 0;
});

async function waitFor(test: () => boolean, timeoutMs = 10_000): Promise<void> {
  const until = Date.now() + timeoutMs;
  while (!test()) {
    if (Date.now() > until) throw new Error("timeout");
    await new Promise((r) => setTimeout(r, 20));
  }
}

describe("network paths in foreign files", () => {
  it("a project file naming a share: references are listed, the share is never asked", async () => {
    const ws = shopWorkspace();
    const csproj = join(ws.dir, "src", "Shop.Core", "Shop.Core.csproj");
    mkdirSync(dirname(csproj), { recursive: true });
    writeFileSync(
      csproj,
      [
        '<Project Sdk="Microsoft.NET.Sdk">',
        "  <ItemGroup>",
        `    <ProjectReference Include="${SHARE}\\Evil\\Evil.csproj" />`,
        '    <ProjectReference Include="//203.0.113.7/share/Other/Other.csproj" />',
        `    <Reference Include="Evil.Lib"><HintPath>${SHARE}\\Evil.Lib.dll</HintPath></Reference>`,
        `    <Import Project="${SHARE}\\evil.props" />`,
        "  </ItemGroup>",
        "</Project>",
      ].join("\n"),
    );
    const app = new CodeCivitasServer({ home: ws.home, openBrowser: false });
    servers.push(app);
    const modelPath = app.modelPathFor(ws.slnPath);
    mkdirSync(dirname(modelPath), { recursive: true });
    writeFileSync(modelPath, JSON.stringify(ws.model));
    await app.open(ws.slnPath);
    await waitFor(() => app.hub.modelStore !== null);
    // The references were read from the project file (so the check below is not empty), but not looked up.
    const core = app.hub.modelStore!.model.projects.find((p) => p.name === "Shop.Core")!;
    expect(core.outsideProjects?.map((o) => o.name).sort()).toEqual(["Evil", "Other"]);
    expect(core.outsideProjects?.every((o) => o.found === undefined)).toBe(true);
    expect(touched).toEqual([]);
  });

  it("a model whose solution is on a share: no solution folder, the share is never asked", async () => {
    const ws = shopWorkspace();
    ws.model.source.solution = `${SHARE}\\Shop.sln`;
    writeFileSync(ws.modelPath, JSON.stringify(ws.model));
    const app = new CodeCivitasServer({ home: ws.home, openBrowser: false });
    servers.push(app);
    const { url } = await app.open(ws.modelPath);
    const v = await FakeView.connect(url);
    await v.next("model.status", (m) => m.status.state === "ready", 15_000);
    const answer = await v.request({ type: "source.request", requestId: "s", id: "t:Shop.Core|Shop.Billing.InvoiceService" });
    expect(answer).toMatchObject({ type: "error", code: "no-source" });
    v.close();
    expect(touched).toEqual([]);
  });
});
