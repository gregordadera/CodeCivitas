// @vitest-environment happy-dom
// @vitest-environment-options { "url": "http://127.0.0.1:4891/?token=test" }
//
// The card of a building with folded data types (`konzept/19`, package B0e): each folded type is a button that
// selects it and opens its code; past the first ones the rest stands behind one line.

import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Model, TypeNode } from "@codecivitas/core";
import type { ViewApp } from "../src/app/view-app.js";
import { $, buttonIn, selectBuilding, settle, startShell, stopShell, until } from "./window-shell-kit.js";

let app: ViewApp;
const HOST = "t:@shop/web|src/orders/status";
const SHIPMENT = `${HOST}#Shipment`;

beforeAll(async () => {
  const home = mkdtempSync(join(tmpdir(), "window-folded-card-"));
  const shop = JSON.parse(readFileSync(join(fileURLToPath(import.meta.url), "../../../core/test/fixtures/ts-shop/shop.model.json"), "utf8")) as Model;
  // Ten data types more in the file of the status, to have more than the card lists.
  const shipment = shop.types.find((t) => t.id === SHIPMENT)!;
  for (let i = 0; i < 10; i++) {
    const name = `Extra${i}`;
    shop.types.push({ ...shipment, id: `${HOST}#${name}`, name, qualifiedName: `${shipment.qualifiedName.replace(/#.*$/, "")}#${name}` } as TypeNode);
  }
  mkdirSync(join(home, "models"), { recursive: true });
  const modelPath = join(home, "models", "shop.model.json");
  writeFileSync(modelPath, JSON.stringify(shop));
  ({ app } = await startShell(undefined, { home, open: (server) => server.open(modelPath) }));
  await until(() => app.cityPackage?.folded !== undefined, "the folded city");
}, 180_000);

afterAll(stopShell);

describe("the card of a host", () => {
  it("lists its folded data types as buttons, the rest behind one line", async () => {
    await selectBuilding(app.indexOf(HOST)!);
    const box = $("card").querySelector(".folded-types")!;
    const shown = [...box.querySelectorAll(":scope > button.folded-type")].map((b) => b.textContent);
    expect(shown).toEqual(["Extra0", "Extra1", "Extra2", "Extra3", "Extra4", "Extra5", "Extra6", "Extra7"]);
    const rest = box.querySelector("details.folded-types")!;
    expect(rest.querySelector("summary")!.textContent).toBe("4 more");
    expect([...rest.querySelectorAll("button.folded-type")].map((b) => b.textContent)).toEqual(["Extra8", "Extra9", "Shipment", "Status"]);
    expect(buttonIn(rest, "Shipment").title).toContain("Shipment");
  });

  it("selects a folded type with a click and opens its code", async () => {
    await selectBuilding(app.indexOf(HOST)!);
    buttonIn($("card"), "Shipment").click();
    await until(() => app.scene.select[0] === SHIPMENT, "the folded type selected");
    expect(app.scene.select).toEqual([SHIPMENT]);
    expect(app.scene.open?.symbol).toBe(SHIPMENT);
    await settle();
    // Its card says where it lies: in the building of its file.
    expect($("card").textContent).toContain("status");
    expect($("card").querySelector(".folded-types")).toBeNull();
  });

  it("shows the details of a folded type selected without opening it, as a hit of the search selects it", async () => {
    await selectBuilding(app.indexOf(HOST)!);
    app.setSelection([SHIPMENT]);
    // Its own details, not those of its host: the card names it and stops waiting.
    await until(() => app.scene.select[0] === SHIPMENT && !$("card").textContent!.includes("loading the details"), "the details of the folded type", 10_000);
    expect($("card").textContent).toContain("Shipment");
    expect($("card").querySelector(".folded-types")).toBeNull();
  }, 30_000);
});
