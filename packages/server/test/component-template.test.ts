/**
 * An Angular component from EcmaScope: a type in two files (`order-list.component.ts` first, the `.html` of its
 * `templateUrl` second) and a member `~template` whose `file` is the `.html`. Opening the member shows the template at
 * its lines, coloured as HTML; opening the type shows its code. The model is written by hand in the form EcmaScope's
 * Angular step writes (`core/test/fixtures/ng-shop`).
 */

import { cpSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { buildCity, isTemplatePath, type CityPackage, type Model, type ServerMessage } from "@codecivitas/core";
import { CodeCivitasServer } from "../src/app.js";
import { mapConstruction, SourceIndex, type FileChange } from "../src/construction.js";
import { loadSourceDraft } from "../src/local-source.js";
import { ModelStore } from "../src/store.js";
import { FakeView } from "./fixtures.js";

const FIXTURE = new URL("../../core/test/fixtures/ng-shop/", import.meta.url);
const model = JSON.parse(readFileSync(new URL("ng.model.json", FIXTURE), "utf8")) as Model;

const COMPONENT = "t:@shop/admin|src/app/orders/order-list.component#OrderListComponent";
const TEMPLATE = "m:@shop/admin|src/app/orders/order-list.component#OrderListComponent.~template";
const OPEN = "m:@shop/admin|src/app/orders/order-list.component#OrderListComponent.open";
const HTML = "apps/admin/src/app/orders/order-list.component.html";
const TS = "apps/admin/src/app/orders/order-list.component.ts";

const cleanup: (() => unknown)[] = [];
afterEach(async () => {
  for (const f of cleanup.splice(0).reverse()) await f();
});

describe("the template of a component", () => {
  it("is a member in the second file of its type, the code in the first", () => {
    const details = new ModelStore(model, null).details(COMPONENT);
    expect(details.files.map((f) => f.path)).toEqual([TS, HTML]);
    const template = details.members.find((m) => m.id === TEMPLATE)!;
    expect(template).toMatchObject({ name: "~template", kind: "method", nativeKind: "template", file: 1, start: 1, end: 8 });
    expect(details.members.filter((m) => m.file === 0).map((m) => m.name)).toEqual(["orders", "open"]);
  });

  it("opens at its lines in the .html, coloured as HTML; the type opens at its code", { timeout: 60_000 }, async () => {
    const base = mkdtempSync(join(tmpdir(), "codecivitas-ng-"));
    cleanup.push(() => rmSync(base, { recursive: true, force: true }));
    cpSync(new URL("project", FIXTURE), join(base, "shop"), { recursive: true });
    cpSync(new URL("ng.model.json", FIXTURE), join(base, "ng.model.json"));
    const app = new CodeCivitasServer({ home: join(base, "home"), openBrowser: false, pollMs: 30 });
    cleanup.push(() => app.close());
    const { url } = await app.open(join(base, "ng.model.json"), { sourceDir: join(base, "shop") });
    const v = await FakeView.connect(url);
    cleanup.push(() => v.close());
    await v.next("model.status", (m) => m.status.state === "ready", 15_000);
    let n = 0;
    const source = async (id: string, more: { file?: number; line?: number } = {}) =>
      ((await v.request({ type: "source.request", requestId: `s${++n}`, id, ...more })) as Extract<ServerMessage, { type: "source" }>).source;

    const template = await source(TEMPLATE);
    expect(template).toMatchObject({ path: HTML, language: "html", type: COMPONENT, member: TEMPLATE, file: 1, files: 2, focus: 1, highlight: { start: 1, end: 8 }, totalLines: 8 });
    expect(template.text).toContain('<li (click)="open(order)">{{ order }}</li>');

    // A line of the template, as a relation's place would ask for it.
    expect(await source(TEMPLATE, { line: 4 })).toMatchObject({ path: HTML, file: 1, focus: 4, highlight: { start: 1, end: 8 } });

    const type = await source(COMPONENT);
    expect(type).toMatchObject({ path: TS, language: "typescript", file: 0, files: 2 });
    expect(type.text).toContain("export class OrderListComponent");
    // The second tab of the type.
    expect(await source(COMPONENT, { file: 1 })).toMatchObject({ path: HTML, language: "html", file: 1 });
    // A member written in the code stays in the code.
    expect(await source(OPEN)).toMatchObject({ path: TS, file: 0, highlight: { start: 11, end: 13 } });
  });

  it("opens in the editor like the code", () => {
    const root = mkdtempSync(join(tmpdir(), "codecivitas-ng-local-"));
    cleanup.push(() => rmSync(root, { recursive: true, force: true }));
    cpSync(new URL("project", FIXTURE), root, { recursive: true });
    const store = new ModelStore(model, root);
    expect(store.localSource(COMPONENT, 1)).toMatchObject({ path: HTML });
    expect(store.localSource(COMPONENT, 0)).toMatchObject({ path: TS });
    expect(loadSourceDraft({ root, path: HTML }).text).toContain("@for (order of orders; track order)");
    expect(loadSourceDraft({ root, path: TS }).text).toContain('templateUrl: "./order-list.component.html"');
  });
});

describe("new files beside a component", () => {
  const nodeOf = (city: CityPackage) => {
    const m = new Map<string, number>();
    for (let i = 0; i < city.nodeCount; i++) m.set(city.strings[city.idRef[i]!]!, i);
    return m;
  };
  const { city } = buildCity(model);
  const index = new SourceIndex(model, city, nodeOf(city));
  const folder = "apps/admin/src/app/orders/";

  it("a template the model has is a source file; a new one is not, the code that names it is", () => {
    expect([...index.extensions]).toEqual([".ts"]);
    expect(index.isSource(HTML)).toBe(true);
    expect(index.isSource(HTML.toUpperCase().replace("APPS", "apps"))).toBe(process.platform === "win32" || process.platform === "darwin");
    expect(index.isSource(`${folder}order-detail.component.ts`)).toBe(true);
    for (const path of [`${folder}order-detail.component.html`, "apps/admin/src/index.html", "coverage/lcov-report/index.html", `${folder}chart.component.svg`]) {
      expect(index.isSource(path), path).toBe(false);
    }
    expect(isTemplatePath("a/b.HTM")).toBe(true);
    expect(isTemplatePath("Views/Home.cshtml")).toBe(false);
    expect(isTemplatePath("Pages/Index.razor")).toBe(false);
  });

  it("a new component is one construction site; a changed template is the component's", () => {
    const changes: FileChange[] = [
      { path: `${folder}order-detail.component.ts`, change: "added", at: 2000 },
      { path: `${folder}order-detail.component.html`, change: "added", at: 2000 },
      { path: "coverage/lcov-report/index.html", change: "added", at: 2000 },
      { path: HTML, change: "modified", at: 2000 },
    ];
    const info = mapConstruction(index, changes, { since: "load", baseline: 0, modelTime: 1500 });
    expect(info.newFiles.map((f) => f.path)).toEqual([`${folder}order-detail.component.ts`]);
    expect(info.types.map((t) => t.id)).toEqual([COMPONENT]);
    expect(info.files).toBe(2);
  });
});
