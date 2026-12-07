// @vitest-environment happy-dom
// @vitest-environment-options { "url": "http://127.0.0.1:4891/?token=test" }
//
// The origin of the zoning in the bar of the build mode, with the window on the real page and a real server on a
// solution whose repository brings a zoning (`.codecivitas/zoning.json`): the bar says where the plan comes from, the
// user's own plan makes it offer the repository's, adopting asks first, the city then shows the repository's plan, and
// "Back to my zoning" brings the own one back (`window-shell-kit.ts` has the bridge and the page).

import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { BuildingForm, type Model } from "@codecivitas/core";
import type { CodeCivitasServer } from "../../server/src/app.js";
import { writeZoningFile, zoningFileText } from "../../server/src/zoning-file.js";
import type { ZoningEntry } from "../../server/src/zoning.js";

/** The shop of the schema's examples as a solution: its .sln, its model, a home (as the server's tests make it). */
function shopWorkspace() {
  const dir = mkdtempSync(join(tmpdir(), "window-shell-zoning-"));
  const model = JSON.parse(readFileSync(join(fileURLToPath(import.meta.url), "../../../../schema/examples/shop.model.json"), "utf8")) as Model;
  model.source.solution = join(dir, "Shop.sln");
  const project = (name: string, n: number) => [`Project("{9A19103F-16F7-4668-BE54-9A1E7A4F7556}") = "${name}", "src\\${name}\\${name}.csproj", "{22222222-0000-0000-0000-00000000000${n}}"`, "EndProject"];
  writeFileSync(join(dir, "Shop.sln"), [...project("Shop.Core", 1), ...project("Shop.Web", 2)].join("\n"));
  return { dir, model, slnPath: join(dir, "Shop.sln"), home: join(dir, ".home") };
}
import type { ViewApp } from "../src/app/view-app.js";
import { $, buttonIn, press, settle, startShell, stopShell, until } from "./window-shell-kit.js";

const SERVICE = "t:Shop.Core|Shop.Billing.InvoiceService";
const AT = "2026-12-03T10:00:00.000Z";
const REPO: ZoningEntry[] = [
  { target: "~n:p:Shop.Core|Shop.Billing", name: "Shop.Billing", kind: "district", agent: { ring: "core", agent: "Claude", at: AT } },
  { target: SERVICE, name: "Shop.Billing.InvoiceService", kind: "class", user: { form: "post", reason: "sends the invoices", at: AT } },
];

let app: ViewApp;
let server: CodeCivitasServer;
let warnings: string[];

beforeAll(async () => {
  const ws = shopWorkspace();
  writeZoningFile(ws.dir, zoningFileText(REPO, "Shop").text);
  ({ app, server, warnings } = await startShell(undefined, {
    home: ws.home,
    open: async (s) => {
      mkdirSync(dirname(s.modelPathFor(ws.slnPath)), { recursive: true });
      writeFileSync(s.modelPathFor(ws.slnPath), JSON.stringify(ws.model));
      await s.open(ws.slnPath);
      await until(() => s.hub.status.state === "ready" && s.hub.status.zoningOrigin !== undefined, "the solution", 60_000);
    },
  }));
}, 180_000);

afterAll(stopShell);

const bar = () => $("build-bar").textContent ?? "";
const formOf = (id: string) => {
  const c = server.hub.modelStore!.city;
  const s = c.strings.indexOf(id);
  for (let k = 0; k < c.nodeCount; k++) if (c.idRef[k] === s) return c.form![k];
  return undefined;
};

describe("the origin of the zoning in the build mode", () => {
  it("says that the plan comes from the repository", async () => {
    press("z");
    await until(() => app.build.on, "the build mode");
    await until(() => bar().includes("Zoning from the repository"), "the origin in the bar");
    expect(formOf(SERVICE)).toBe(BuildingForm.Post);
    expect(bar()).not.toContain("Adopt");
  });

  it("offers the repository's plan beside the user's own, asks first, and shows it in the city", async () => {
    // The user's own plan, made in the build mode: the service a fire station, a step undo could take back.
    app.build.change([{ target: SERVICE, form: "fire" }], "InvoiceService: fire station");
    await until(() => formOf(SERVICE) === BuildingForm.Fire && bar().includes("Your own zoning; the repository brings another"), "the own plan");
    expect(app.build.history.canUndo).toBe(true);
    buttonIn($("build-bar"), "Adopt the repository's zoning…").click();
    await settle();
    expect(bar()).toMatch(/^Adopt the zoning of the repository \(2 entries\)\?/);
    // "Keep mine" changes nothing.
    buttonIn($("build-bar"), "Keep mine").click();
    await settle();
    expect(bar()).toContain("Your own zoning; the repository brings another");
    buttonIn($("build-bar"), "Adopt the repository's zoning…").click();
    await settle();
    buttonIn($("build-bar"), "Adopt").click();
    await until(() => bar().includes("Zoning from the repository") && /Back to my zoning \(/.test(bar()), "the adopted plan in the bar");
    await until(() => formOf(SERVICE) === BuildingForm.Post, "the repository's post office in the city");
    expect(app.build.history.canUndo).toBe(false);
  });

  it("brings the own plan back", async () => {
    buttonIn($("build-bar"), /^Back to my zoning \(/).click();
    await until(() => formOf(SERVICE) === BuildingForm.Fire, "the own fire station in the city");
    await until(() => bar().includes("Your own zoning; the repository brings another") && !/Back to my zoning/.test(bar()), "the own plan in the bar");
  });

  it("warned of nothing on the way", () => {
    expect(warnings).toEqual([]);
  });
});
