// @vitest-environment happy-dom
// @vitest-environment-options { "url": "http://127.0.0.1:4891/?token=test" }
//
// The origin of the zoning in the bar of the build mode, with the window on the real page and a real server on a
// solution whose repository brings a zoning (`.codecivitas/zoning.json`): the bar says where the plan comes from, the
// user's own plan makes it offer the repository's, adopting asks first, the city then shows the repository's plan, and
// "Back to my zoning" brings the own one back (`window-shell-kit.ts` has the bridge and the page). "Share with the
// team" names the file before it writes it (zoning in the bar, bookmarks in Places); after a pull the note at the top
// of the city asks before the changed plan is applied, and shared bookmarks come without an analysis.

import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { BuildingForm, type Model } from "@codecivitas/core";
import type { CodeCivitasServer } from "../../server/src/app.js";
import { writeZoningFile, zoningFileOf, zoningFileText } from "../../server/src/zoning-file.js";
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
import { $, buttonIn, press, railButton, settle, shownBody, startShell, stopShell, until } from "./window-shell-kit.js";
import { bookmarkFileOf } from "../../server/src/bookmark-file.js";

const SERVICE = "t:Shop.Core|Shop.Billing.InvoiceService";
const AT = "2026-12-03T10:00:00.000Z";
const REPO: ZoningEntry[] = [
  { target: "~n:p:Shop.Core|Shop.Billing", name: "Shop.Billing", kind: "district", agent: { ring: "core", agent: "Claude", at: AT } },
  { target: SERVICE, name: "Shop.Billing.InvoiceService", kind: "class", user: { form: "post", reason: "sends the invoices", at: AT } },
];

let app: ViewApp;
let server: CodeCivitasServer;
let warnings: string[];

let repoDir: string;

beforeAll(async () => {
  const ws = shopWorkspace();
  repoDir = ws.dir;
  // A repository of its own: the files to share are named relative to it.
  mkdirSync(join(ws.dir, ".git"));
  writeZoningFile(ws.dir, zoningFileText(REPO, "Shop").text);
  ({ app, server, warnings } = await startShell(undefined, {
    home: ws.home,
    open: async (s) => {
      mkdirSync(dirname(s.modelPathFor(ws.slnPath)), { recursive: true });
      writeFileSync(s.modelPathFor(ws.slnPath), JSON.stringify(ws.model));
      await s.open(ws.slnPath);
      await until(() => s.hub.status.state === "ready" && s.hub.status.zoningOrigin !== undefined, "the solution", 60_000);
    },
  }, { repositoryWatch: { pollMs: 40, quietMs: 60 } }));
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

  it("shares the own plan with the team: names the file first, writes only it", async () => {
    await until(() => buttonIn($("build-bar"), "Share with the team…"), "the share button in the bar");
    buttonIn($("build-bar"), "Share with the team…").click();
    await settle();
    expect(bar()).toMatch(/^Write your zoning into \.codecivitas\/zoning\.json\? .*CodeCivitas commits nothing; you commit the file\./);
    // Cancel writes nothing.
    buttonIn($("build-bar"), "Cancel").click();
    await settle();
    expect(readFileSync(zoningFileOf(repoDir), "utf8")).toBe(zoningFileText(REPO, "Shop").text);
    buttonIn($("build-bar"), "Share with the team…").click();
    await settle();
    buttonIn($("build-bar"), "Write the file").click();
    await until(() => bar().includes("Wrote .codecivitas/zoning.json"), "the answer in the bar");
    expect(readFileSync(zoningFileOf(repoDir), "utf8")).toContain('"form": "fire"');
    // The own plan is the repository's now; the server's own write asks nothing.
    await until(() => bar().includes("Your zoning is the repository's"), "the same plan");
    expect($("zoning-notice").hidden).toBe(true);
  });

  it("asks at the top of the city when a pull changes the repository's plan, and applies it on request", async () => {
    press("z");
    await until(() => !app.build.on, "the build mode off");
    // A pull: the repository's plan makes the service a customs gate.
    writeZoningFile(repoDir, zoningFileText([{ ...REPO[1]!, user: { form: "customs", at: AT } }], "Shop").text);
    const notice = await until(() => (!$("zoning-notice").hidden ? $("zoning-notice") : null), "the note at the top of the city");
    expect(notice.textContent).toContain("The zoning plan in the repository has changed – apply it?");
    // Nothing is taken on its own.
    await settle();
    expect(formOf(SERVICE)).toBe(BuildingForm.Fire);
    buttonIn(notice, "Not now").click();
    await until(() => $("zoning-notice").hidden, "the note gone");
    expect(formOf(SERVICE)).toBe(BuildingForm.Fire);
    // Another pull asks again; "Apply" lays the city out with it, the own plan set aside with its date.
    writeZoningFile(repoDir, zoningFileText([{ ...REPO[1]!, user: { form: "customs", reason: "a gate", at: AT } }, REPO[0]!], "Shop").text);
    await until(() => !$("zoning-notice").hidden, "the note again");
    buttonIn($("zoning-notice"), "Apply").click();
    await until(() => formOf(SERVICE) === BuildingForm.Customs, "the repository's customs gate in the city");
    await until(() => $("zoning-notice").hidden, "the note gone after applying");
    press("z");
    await until(() => app.build.on && /Back to my zoning \(.*2026/.test(bar()), "the own plan set aside, with its date");
  });

  it("shares the own bookmarks from Places, and lists the shared ones a pull brings without an analysis", async () => {
    if (app.build.on) press("z");
    app.saveBookmark("Billing desk", []);
    await until(() => app.bookmarks.some((b) => b.name === "Billing desk"), "the own bookmark");
    railButton("places").click();
    const body = () => shownBody()?.textContent ?? "";
    await until(() => body().includes("Billing desk") && buttonIn(shownBody()!, "Share with the team…"), "the share button in Places");
    buttonIn(shownBody()!, "Share with the team…").click();
    await until(() => body().includes("Write your bookmarks into .codecivitas/bookmarks.json?"), "the question naming the file");
    buttonIn(shownBody()!, "Write the file").click();
    await until(() => body().includes("Wrote .codecivitas/bookmarks.json: 1 bookmark."), "the answer in Places");
    expect(readFileSync(bookmarkFileOf(repoDir), "utf8")).toContain('"name": "Billing desk"');
    // A pull brings a bookmark of the team: listed as shared, the model as it was.
    const shown = server.hub.modelStore;
    const text = readFileSync(bookmarkFileOf(repoDir), "utf8").replace('"name": "Billing desk"', '"name": "Team view"');
    writeFileSync(bookmarkFileOf(repoDir), text);
    await until(() => body().includes("Team view") && body().includes("Shared in the repository"), "the shared bookmark in Places");
    expect(server.hub.modelStore).toBe(shown);
    railButton("places").click();
  });

  it("warned of nothing on the way", () => {
    expect(warnings).toEqual([]);
  });
});
