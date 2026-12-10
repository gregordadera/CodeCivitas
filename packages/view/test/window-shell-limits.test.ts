// @vitest-environment happy-dom
// @vitest-environment-options { "url": "http://127.0.0.1:4891/?token=test" }
//
// The window shell on a host that cannot do everything (`Bridge.limits`), as the static demo: no agent, nothing saved,
// nothing analysed. What would run into nothing is not offered, and a key that leads there says why
// (`window-shell-kit.ts` has the bridge and the page).

import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { HostLimits, HostTopic } from "../src/bridge/types.js";
import type { ViewApp } from "../src/app/view-app.js";
import { $, buildings, buttonIn, panelOpen, press, railButton, selectBuilding, settle, shell, shownBody, startShell, stopShell, toast, until } from "./window-shell-kit.js";

const NOTES: Record<HostTopic, string> = { agent: "No agent here.", save: "Nothing is saved here.", analyse: "Nothing is analysed here." };
const LIMITS: HostLimits = { lacks: new Set<HostTopic>(["agent", "save", "analyse"]), note: (topic) => NOTES[topic] };

let app: ViewApp;
let warnings: string[];

beforeAll(async () => {
  ({ app, warnings } = await startShell(LIMITS));
}, 180_000);

afterAll(stopShell);

describe("the window shell on a host without agent, saving and analysis", () => {
  it("offers no build mode and no question to the agent", () => {
    expect(($("build-toggle") as HTMLButtonElement).style.display).toBe("none");
    expect($("welcome-ask").hidden).toBe(true);
  });

  it("says why for the keys of bookmarks, the to-do list and the build mode", async () => {
    const i = buildings()[0]!;
    await selectBuilding(i);
    press("b");
    await settle();
    expect($("bookmark-form").hidden).toBe(true);
    expect(toast()).toBe(NOTES.save);
    press("t");
    await settle();
    expect(toast()).toBe(NOTES.save);
    expect($("card").querySelector(".todoform")).toBeNull();
    press("z");
    await settle();
    expect(app.build.on).toBe(false);
    press("Escape");
    await until(() => app.scene.select.length === 0, "the empty selection");
  });

  it("leaves what needs a host out of the search", async () => {
    press("k", { ctrlKey: true });
    await settle();
    const input = $("palette-input") as HTMLInputElement;
    input.value = "Build mode";
    input.dispatchEvent(new Event("input", { bubbles: true }));
    await settle();
    expect($("palette-list").textContent).not.toMatch(/Build mode/);
    press("Escape", {}, input);
    await settle();
    expect($("palette").hidden).toBe(true);
  });

  it("still opens its panels", async () => {
    for (const id of ["places", "tours", "settings"] as const) {
      railButton(id).click();
      await settle();
      expect(panelOpen(), id).toBe(true);
      expect(shownBody()?.textContent, id).not.toBe("");
      railButton(id).click();
      await settle();
      expect(panelOpen(), id).toBe(false);
    }
  });

  it("lists the tours a page carries as the user's own, to play, not to edit", async () => {
    railButton("tours").click();
    await settle();
    expect(shownBody()?.textContent).toContain("Saved tours");
    expect(shownBody()?.textContent).toContain(NOTES.save);
    const paying = { name: "paying", title: "Paying", stations: 2, outdated: 0, level: "developer", lang: "en", origin: "human", problems: 0 } as const;
    shell.bridge.receive({ type: "tours", tours: [paying], builtins: [] });
    await settle();
    const body = shownBody()!;
    expect(body.textContent).toContain("Your tours");
    expect(body.textContent).not.toContain("Saved tours");
    expect(body.textContent).not.toContain(NOTES.save);
    expect(buttonIn(body, /^Paying/)).toBeTruthy();
    expect([...body.querySelectorAll("button")].some((b) => b.textContent === "✎")).toBe(false);
    shell.bridge.receive({ type: "tours", tours: [], builtins: [] });
    railButton("tours").click();
    await settle();
    expect(panelOpen()).toBe(false);
  });

  it("warned of nothing on the way", () => {
    expect(warnings).toEqual([]);
  });
});
