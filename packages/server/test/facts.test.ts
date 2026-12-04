import { writeFileSync } from "node:fs";
import { afterEach, describe, expect, it } from "vitest";
import { CodeCivitasServer } from "../src/app.js";
import { ModelStore } from "../src/store.js";
import { FakeView, shopModel, shopWorkspace } from "./fixtures.js";

const servers: CodeCivitasServer[] = [];
const views: FakeView[] = [];

afterEach(async () => {
  views.splice(0).forEach((v) => v.close());
  await Promise.all(servers.splice(0).map((s) => s.close()));
});

describe("model facts for the first flight of the view", () => {
  it("sums the lines and names the most central type with its dependants", () => {
    const model = shopModel();
    const facts = new ModelStore(model, null).facts;
    expect(facts.lines).toBe(model.types.reduce((sum, t) => sum + t.metrics.loc, 0));

    const central = facts.central!;
    expect(model.types.some((t) => t.id === central.id)).toBe(true);
    const dependants = new Set(model.edges.filter((e) => e.to === central.id && e.from !== central.id).map((e) => e.from));
    expect(central.dependents).toBe(dependants.size);
    expect(central.dependents).toBeGreaterThan(0);
  });

  it("names no central type when nothing depends on anything", () => {
    const model = shopModel();
    model.edges = [];
    const facts = new ModelStore(model, null).facts;
    expect(facts.central).toBeUndefined();
    expect(facts.lines).toBeGreaterThan(0);
  });

  it("sends the facts with the ready status, after the city", async () => {
    const ws = shopWorkspace();
    const app = new CodeCivitasServer({ home: ws.home, openBrowser: false, pollMs: 50 });
    servers.push(app);
    const opened = await app.open(ws.slnPath);
    expect(opened.status.state).toBe("waiting");
    expect(opened.status.facts).toBeUndefined();

    const view = await FakeView.connect(opened.url);
    views.push(view);
    expect((await view.next("city")).city.stage).toBe("site");

    writeFileSync(app.modelPathFor(ws.slnPath), JSON.stringify(ws.model));
    const full = await view.next("city", (m) => m.city.stage === "full");
    const ready = await view.next("model.status", (m) => m.status.state === "ready");
    expect(view.messages.indexOf(ready)).toBeGreaterThan(view.messages.indexOf(full));
    expect(ready.status.facts?.lines).toBe(ws.model.types.reduce((sum, t) => sum + t.metrics.loc, 0));
    expect(ready.status.facts?.central?.dependents).toBeGreaterThan(0);
  });
});
