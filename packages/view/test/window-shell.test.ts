// @vitest-environment happy-dom
// @vitest-environment-options { "url": "http://127.0.0.1:4891/?token=test" }
//
// The window shell as a whole: `startWindow` on the real page (`window/index.html`), in a DOM without a graphics card,
// talking to a real CodeCivitas server in this process through a bridge of its hub (no socket). Without WebGL the
// window starts on the 2D map; a small stand-in for the canvas lets the map draw into nothing (`window-shell-kit.ts`).
//
// What it holds: the start with the sample city, the selection reaching the card, every panel opening and closing,
// the lenses, the search, the code, bookmarks (own and shared), the to-do list, proposals, the change of language, a single key and the
// setting that turns them off, a tour in the tour bar, and the build mode. Clicks and keys go through the page as a
// user's would.

import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { encodeCity } from "@codecivitas/core";
import type { CodeCivitasServer } from "../../server/src/app.js";
import { BookmarkStore } from "../../server/src/bookmarks.js";
import type { ViewApp } from "../src/app/view-app.js";
import {
  $,
  buildings,
  buttonIn,
  cardText,
  panelOpen,
  panelTitle,
  press,
  railButton,
  selectBuilding,
  settle,
  shell,
  shownBody,
  startShell,
  stopShell,
  toast,
  until,
  type Shell,
} from "./window-shell-kit.js";

let app: ViewApp;
let server: CodeCivitasServer;
let handles: Shell["handles"];
let warnings: string[];

beforeAll(async () => {
  ({ app, server, handles, warnings } = await startShell());
}, 180_000);

afterAll(stopShell);

describe("the window shell, started on the sample city", () => {
  it("shows the city on the 2D map, where no graphics card draws", () => {
    expect(app.map2d).not.toBeNull();
    expect(app.connected).toBe(true);
    expect(document.title).toMatch(/· CodeCivitas$/);
    // The path bar names the land, the bar of areas has its buttons, the 2D map says why it shows.
    expect($("path").textContent).toContain(app.labelOf(0));
    expect($("rail").querySelectorAll("button").length).toBeGreaterThanOrEqual(7);
    expect($("view-2d").hidden).toBe(false);
    expect($("map-toggle").hidden).toBe(true);
    expect($("data-text").textContent).not.toBe("");
    expect($("legend-items").textContent).not.toBe("");
  });

  it("brings a selected building to the card and the path bar, and Esc lets it go", async () => {
    const i = buildings()[0]!;
    await selectBuilding(i);
    expect($("card").querySelector("h2, .title, button")).not.toBeNull();
    expect($("path").textContent).toContain(app.labelOf(i));
    expect(document.title).toContain(app.labelOf(0));
    press("Escape");
    await until(() => app.scene.select.length === 0, "the empty selection");
    await until(() => $("card").hidden, "the card going");
  });

  it("opens and closes each panel from its button in the bar", async () => {
    for (const id of ["lenses", "places", "structure", "list", "tours", "agent", "settings"] as const) {
      const b = railButton(id);
      b.click();
      await settle();
      expect(panelOpen(), id).toBe(true);
      expect(b.getAttribute("aria-expanded"), id).toBe("true");
      expect(panelTitle(), id).not.toBe("");
      expect(shownBody()?.textContent, id).not.toBe("");
      b.click();
      await settle();
      expect(panelOpen(), id).toBe(false);
      expect(b.getAttribute("aria-expanded"), id).toBe("false");
    }
    // The close button of the panel, and P for the last panel.
    railButton("places").click();
    await settle();
    $("panel-close").click();
    await settle();
    expect(panelOpen()).toBe(false);
    press("p");
    await settle();
    expect(panelOpen()).toBe(true);
    expect(panelTitle()).toMatch(/Places/);
    press("p");
    await settle();
    expect(panelOpen()).toBe(false);
  });

  it("opens the list with L and the structure with O, and closes them again", async () => {
    press("l");
    await settle();
    expect(panelOpen()).toBe(true);
    expect(shownBody()?.querySelector(".list-table, table")).not.toBeNull();
    press("l");
    await settle();
    expect(panelOpen()).toBe(false);
    press("o");
    await settle();
    expect(panelOpen()).toBe(true);
    expect(panelTitle()).toMatch(/Structure/);
    expect(shownBody()?.querySelector('[role="tree"]')?.textContent).not.toBe("");
    press("o");
    await settle();
    expect(panelOpen()).toBe(false);
  });

  it("changes the lens with a digit; the chip, the legend and the panel Lenses follow", async () => {
    const legendBefore = $("legend-items").textContent;
    press("3");
    await until(() => app.scene.lens === "complexity", "the lens Complexity");
    await settle();
    expect($("lens-chip").textContent).toMatch(/Complexity/);
    expect($("legend-items").textContent).not.toBe(legendBefore);
    $("lens-chip").click();
    await settle();
    expect(panelOpen()).toBe(true);
    expect(panelTitle()).toMatch(/Lenses/);
    // The whole legend of the lens: the key opens in the panel Lenses.
    $("key-open").click();
    await settle();
    expect(panelOpen()).toBe(true);
    expect($("legend-full").isConnected).toBe(true);
    railButton("lenses").click();
    await settle();
    expect(panelOpen()).toBe(false);
    press("1");
    await until(() => app.scene.lens === "overview", "the lens Overview");
  });

  it("finds a type with Ctrl+K and goes there with Enter", async () => {
    const i = buildings()[3]!;
    const name = app.labelOf(i);
    press("k", { ctrlKey: true });
    await settle();
    expect($("palette").hidden).toBe(false);
    const input = $("palette-input") as HTMLInputElement;
    input.value = name;
    input.dispatchEvent(new Event("input", { bubbles: true }));
    await settle();
    expect($("palette-list").textContent).toContain(name);
    input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }));
    await until(() => app.scene.select.length === 1 && app.indexOf(app.scene.select[0]!) === i, "the type found");
    expect($("palette").hidden).toBe(true);
    await until(() => cardText().includes(name), "its card");
    press("Escape");
    await until(() => app.scene.select.length === 0, "the empty selection");
  });

  it("opens the code of a building with C and closes it again", async () => {
    press("c");
    await settle();
    expect(toast()).toMatch(/Select a building/);
    const i = buildings()[1]!;
    await selectBuilding(i);
    press("c");
    await until(() => !$("code").hidden && ($("code").textContent ?? "").length > 0, "the code panel");
    await until(() => app.scene.open !== null, "the opened building");
    press("c");
    await until(() => $("code").hidden, "the code panel closing");
    press("Escape");
    await until(() => app.scene.select.length === 0, "the empty selection");
  });

  it("keeps a bookmark (B) and lists it in Places", async () => {
    const i = buildings()[2]!;
    await selectBuilding(i);
    press("b");
    await settle();
    const form = $("bookmark-form") as HTMLFormElement;
    expect(form.hidden).toBe(false);
    const name = $("bookmark-name") as HTMLInputElement;
    expect(name.value).toContain(app.labelOf(i));
    name.value = "Shell test";
    form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
    await until(() => app.bookmarks.some((b) => b.name === "Shell test"), "the saved bookmark");
    expect(form.hidden).toBe(true);
    expect(toast()).toMatch(/Shell test/);
    railButton("places").click();
    await settle();
    expect(shownBody()?.textContent).toContain("Shell test");
    railButton("places").click();
    // Esc in the form closes the form only.
    press("b");
    await settle();
    expect(form.hidden).toBe(false);
    form.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
    await settle();
    expect(form.hidden).toBe(true);
    expect(app.scene.select.length).toBe(1);
    press("Escape");
    await until(() => app.scene.select.length === 0, "the empty selection");
  });

  it("lists the bookmarks the repository shares apart, read-only, and opens one as its own", async () => {
    const own = server.hub.bookmarks!;
    const target = app.idOf(buildings()[1]!);
    // A store of another solution whose repository shares two bookmarks (the sample city brings no repository).
    const shared = BookmarkStore.open(shell.home, join(shell.home, "Team.sln"), {
      shared: () => [
        { name: "Team view", select: [target], lens: "relations", focus: null, frame: [target], savedAt: new Date(0).toISOString() },
        { name: "Whole city", select: [], lens: "overview", focus: null, frame: [], savedAt: new Date(0).toISOString() },
      ],
    });
    server.hub.setBookmarks(shared);
    try {
      await until(() => app.bookmarks.length === 2 && app.bookmarks.every((b) => b.fromRepository), "the shared bookmarks");
      railButton("places").click();
      await settle();
      const body = shownBody()!;
      const headings = [...body.querySelectorAll("h3")].map((x) => x.textContent);
      expect(headings).toEqual(expect.arrayContaining(["Bookmarks", "Shared in the repository"]));
      // No own ones yet; the shared ones stand under their heading, without a button to delete them.
      expect(body.textContent).toContain("No bookmarks yet.");
      const rows = [...body.querySelectorAll(".row-item.shared")];
      expect(rows.map((r) => r.querySelector(".item b")?.textContent)).toEqual(["★ Team view", "★ Whole city"]);
      expect(rows.every((r) => r.querySelector("button.remove") === null)).toBe(true);
      expect(rows[0]!.querySelector(".item")!.getAttribute("title")).toBe("Shared in the repository: read-only here");
      expect(body.textContent).not.toContain("codecivitas bookmarks export");
      // Opening one shows its scene, as with one's own.
      (rows[0]!.querySelector(".item") as HTMLButtonElement).click();
      await until(() => app.scene.select.length === 1 && app.scene.select[0] === target && app.scene.lens === "relations", "the shared bookmark's scene");

      // The search finds a shared one, marked as such, and offers no command to delete it.
      const palette = (query: string) => {
        press("k", { ctrlKey: true });
        const input = $("palette-input") as HTMLInputElement;
        input.value = query;
        input.dispatchEvent(new Event("input", { bubbles: true }));
      };
      palette("Team view");
      await settle();
      expect($("palette-list").textContent).toContain("Team view");
      expect($("palette-list").textContent).toContain("shared");
      expect($("palette-list").textContent).not.toContain("Delete bookmark “Team view”");
      ($("palette-input") as HTMLInputElement).dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
      await settle();
      expect($("palette").hidden).toBe(true);

      // Deleting one anyway (an older window, the agent's host) is refused in the window's words.
      app.deleteBookmark("Team view");
      await until(() => /shared in the repository/.test(toast()), "the refusal");
      expect(toast()).toMatch(/“Team view” is shared in the repository \(\.codecivitas\/bookmarks\.json\)/);
      expect(app.bookmarks.map((b) => b.name)).toEqual(["Team view", "Whole city"]);
      // The window notes every refusal on the console; this one was asked for.
      const noted = warnings.findIndex((w) => w.startsWith("[codecivitas] bad-bookmark:") && w.includes('"Team view" is shared'));
      expect(noted).toBeGreaterThanOrEqual(0);
      warnings.splice(noted, 1);

      // Saving under its name keeps a copy of the user's own, in its place; the hint to share it appears.
      press("b");
      await settle();
      const form = $("bookmark-form") as HTMLFormElement;
      ($("bookmark-name") as HTMLInputElement).value = "team view";
      form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
      await until(() => app.bookmarks.some((b) => b.name === "team view" && !b.fromRepository), "the own copy");
      expect(toast()).toMatch(/saved as your own\. The one shared in the repository stays there/);
      expect(app.bookmarks.map((b) => [b.name, b.fromRepository ?? false])).toEqual([["team view", false], ["Whole city", true]]);
      await settle();
      expect(shownBody()!.textContent).toContain("codecivitas bookmarks export");
      expect(shownBody()!.querySelectorAll(".row-item.shared")).toHaveLength(1);
      railButton("places").click();
      // The own copy can be deleted from the search.
      palette("team view");
      await settle();
      expect($("palette-list").textContent).toContain("Delete bookmark “team view”");
      ($("palette-input") as HTMLInputElement).dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
      await settle();
    } finally {
      server.hub.setBookmarks(own);
    }
    await until(() => !app.bookmarks.some((b) => b.fromRepository), "the own bookmarks again");
    press("Escape");
    await until(() => app.scene.select.length === 0, "the empty selection");
  });

  it("puts a building on the to-do list (T) and shows it in the card and in Places", async () => {
    const i = buildings()[4]!;
    await selectBuilding(i);
    press("t");
    await until(() => $("card").querySelector(".todoform"), "the form of the to-do list");
    const text = $("card").querySelector<HTMLInputElement>(".todoform .todo-text")!;
    text.value = "check the shell";
    text.dispatchEvent(new Event("input", { bubbles: true }));
    buttonIn($("card").querySelector(".todoform")!, "Remember").click();
    await until(() => app.todos.some((t) => t.text === "check the shell"), "the saved to-do");
    await until(() => $("card").querySelector(".noteline.todo"), "the entry in the card");
    expect($("card").querySelector(".todoform")).toBeNull();
    railButton("places").click();
    await settle();
    expect(shownBody()?.textContent).toContain("check the shell");
    railButton("places").click();
    await settle();
    press("Escape");
    await until(() => app.scene.select.length === 0, "the empty selection");
  });

  it("draws the list and the to-do pins anew for a new city with as many nodes as the one before", async () => {
    const before = app.cityPackage!;
    const lens = app.scene.lens;
    const target = app.todos.find((t) => t.text === "check the shell")!.target;
    const pinOf = () => [...$("todo-pins").querySelectorAll<HTMLButtonElement>(".todo-pin")][0];
    const listText = () => shownBody()?.querySelector(".list-table")?.textContent ?? "";
    await until(() => pinOf(), "the pin of the to-do");
    // A lens that lists the types and draws no arcs: nothing but the city changes between the two lists.
    app.setLens("complexity");
    railButton("list").click();
    await until(() => listText() !== "", "the list");
    await settle();
    expect(listText()).not.toMatch(/ next/);
    // The next analysis: as many nodes, every one under another name.
    const strings = [...before.strings];
    const labelRef = new Uint32Array(before.labelRef);
    for (let i = 0; i < before.nodeCount; i++) {
      labelRef[i] = strings.length;
      strings.push(`${before.strings[before.labelRef[i]!]} next`);
    }
    try {
      shell.bridge.receive({ type: "city", city: encodeCity({ ...before, strings, labelRef }) });
      await settle();
      expect(app.cityPackage!.nodeCount).toBe(before.nodeCount);
      const newLabel = app.labelOf(app.indexOf(target)!);
      expect(newLabel).toMatch(/ next$/);
      // The list names the types of the new city, the pin its type as it is called now.
      expect(listText()).toMatch(/ next/);
      expect(pinOf()!.title.split("\n")[0]).toBe(newLabel);
      // A click on the pin goes to the type in the city on screen.
      pinOf()!.click();
      await until(() => app.scene.select[0] === target, "the type of the pin selected");
    } finally {
      shell.bridge.receive({ type: "city", city: encodeCity(before) });
      railButton("list").click();
      app.setLens(lens);
      await settle();
      press("Escape");
      await until(() => app.scene.select.length === 0, "the empty selection");
    }
  });

  it("ends a drag of the panel's grip when the browser takes the pointer", async () => {
    railButton("list").click();
    await settle();
    const grip = $("panel-grip");
    // happy-dom has no pointer capture; the grip only asks for it.
    grip.setPointerCapture = () => undefined;
    const pointer = (type: string, clientX: number) => grip.dispatchEvent(new PointerEvent(type, { pointerId: 1, clientX, bubbles: true, cancelable: true }));
    const width = () => $("panel").style.width;
    try {
      pointer("pointerdown", 300);
      pointer("pointermove", 330);
      const narrower = width();
      pointer("pointermove", 400);
      const wider = width();
      expect(wider).not.toBe(narrower);
      // A touch that became a scroll: the browser cancels the pointer. Later moves drag nothing.
      pointer("pointercancel", 400);
      pointer("pointermove", 330);
      expect(width()).toBe(wider);
      // The same when the capture is lost without a cancel.
      pointer("pointerdown", 400);
      pointer("lostpointercapture", 400);
      pointer("pointermove", 330);
      expect(width()).toBe(wider);
    } finally {
      // Back to the width of a panel nobody dragged.
      pointer("pointerdown", 0);
      pointer("pointermove", 0);
      pointer("pointerup", 0);
      railButton("list").click();
      await settle();
    }
  });

  it("drafts a proposal from the card", async () => {
    const i = buildings()[5]!;
    await selectBuilding(i);
    buttonIn($("card"), "Rename…").click();
    await until(() => $("card").querySelector(".proposalform"), "the form of the proposal");
    const field = $("card").querySelector<HTMLInputElement>(".proposalform .proposal-name")!;
    field.value = `${app.labelOf(i)}Renamed`;
    field.dispatchEvent(new Event("input", { bubbles: true }));
    buttonIn($("card").querySelector(".proposalform")!, "Make a draft").click();
    await until(() => app.proposals.list.length > 0, "the proposal");
    await until(() => !$("card").querySelector(".proposalform"), "the form going");
    await until(() => cardText().includes(`${app.labelOf(i)}Renamed`), "the proposal in the card");
    // The panel of the agent lists the proposal as well.
    railButton("agent").click();
    await settle();
    expect(shownBody()?.textContent).toContain(`${app.labelOf(i)}Renamed`);
    railButton("agent").click();
    await settle();
    press("Escape");
    await until(() => app.scene.select.length === 0, "the empty selection");
  });

  it("speaks German after the change of language, and English again", async () => {
    const english = { search: $("search-open").title, lists: railButton("list").getAttribute("aria-label") };
    handles.setLanguage("de");
    await settle();
    expect(document.documentElement.lang).toBe("de");
    expect($("search-open").title).not.toBe(english.search);
    expect(railButton("list").getAttribute("aria-label")).toMatch(/^Liste/);
    railButton("settings").click();
    await settle();
    expect(panelTitle()).toMatch(/Einstellungen/);
    // The setting in the panel takes the window back to English.
    buttonIn(shownBody()!, "English").click();
    await settle();
    expect(document.documentElement.lang).toBe("en");
    expect($("search-open").title).toBe(english.search);
    expect(panelTitle()).toMatch(/Settings/);
    railButton("settings").click();
    await settle();
  });

  it("obeys a single key, and not while single keys are off", async () => {
    press("l");
    await settle();
    expect(panelOpen()).toBe(true);
    press("l");
    await settle();
    expect(panelOpen()).toBe(false);
    railButton("settings").click();
    await settle();
    const group = shownBody()!.querySelector<HTMLElement>('[role="radiogroup"][aria-label="Single-key shortcuts"]')!;
    buttonIn(group, "Off").click();
    await settle();
    expect(document.body.dataset.singleKeys).toBe("off");
    railButton("settings").click();
    await settle();
    press("l");
    await settle();
    expect(panelOpen()).toBe(false);
    // Ctrl+K stays.
    press("k", { ctrlKey: true });
    await settle();
    expect($("palette").hidden).toBe(false);
    press("Escape", {}, $("palette-input"));
    await settle();
    railButton("settings").click();
    await settle();
    buttonIn(shownBody()!.querySelector<HTMLElement>('[role="radiogroup"][aria-label="Single-key shortcuts"]')!, "On").click();
    await settle();
    expect(document.body.dataset.singleKeys).toBe("on");
    railButton("settings").click();
    await settle();
    press("l");
    await settle();
    expect(panelOpen()).toBe(true);
    press("l");
    await settle();
  });

  it("plays a small tour in the tour bar and ends it with Esc", async () => {
    const [a, b] = buildings();
    void server.tour({ do: "start", title: "Shell tour", stations: [{ text: "First stop.", scene: { select: [app.idOf(a!)] } }, { text: "Second stop.", scene: { select: [app.idOf(b!)] } }] });
    await until(() => !$("tour-bar").hidden, "the tour bar");
    expect(document.body.classList.contains("touring")).toBe(true);
    expect($("tour-bar").textContent).toContain("Shell tour");
    await until(() => app.tour?.index === 0, "the first station");
    // The panel Tours shows the tour that runs.
    railButton("tours").click();
    await settle();
    expect(shownBody()?.textContent).toContain("Shell tour");
    railButton("tours").click();
    await settle();
    press("ArrowRight");
    await until(() => app.tour?.index === 1, "the second station");
    press("Escape");
    await until(() => app.tour === null || app.tour.state === "ended", "the end of the tour");
    press("Escape");
    await until(() => $("tour-bar").hidden, "the tour bar going");
    expect(document.body.classList.contains("touring")).toBe(false);
    app.select(null);
    await settle();
  });

  it("switches the build mode on and off", async () => {
    const toggle = $("build-toggle") as HTMLButtonElement;
    expect(toggle.style.display).not.toBe("none");
    toggle.click();
    await until(() => app.build.on, "the build mode");
    await settle();
    expect($("build-bar").hidden).toBe(false);
    expect(($("build-bar").textContent ?? "").length).toBeGreaterThan(0);
    // Esc leaves it, Z enters and leaves it.
    press("Escape");
    await until(() => !app.build.on, "the end of the build mode");
    await settle();
    expect($("build-bar").hidden).toBe(true);
    press("z");
    await until(() => app.build.on, "the build mode by Z");
    press("z");
    await until(() => !app.build.on, "the end of the build mode by Z");
  });

  it("says that a new analysis asked for while one runs or the city is built follows, never 'try again'", async () => {
    // The server keeps the ask (way 2 while an analysis runs or a city is built; `freshness.test.ts` has the server).
    const real = server.hub.reanalyzeHandler;
    let after: "analysis" | "city" = "analysis";
    server.hub.reanalyzeHandler = (message, reply) =>
      reply({ type: "reanalyze.queued", ...(message.requestId !== undefined ? { requestId: message.requestId } : {}), after, message: "An analysis runs already; the solution is analysed again when it ends." });
    try {
      expect(app.cityActions.reanalyze()).toBe(true);
      await until(() => toast() === "An analysis is running; the solution is analysed again when it ends.", "the note that it follows");
      // The button is free again: the status says when the new analysis runs.
      expect(app.cityActions.asking("reanalyze")).toBe(false);
      handles.setLanguage("de");
      await settle();
      after = "city";
      expect(app.cityActions.reanalyze()).toBe(true);
      await until(() => toast() === "Die Stadt wird noch gebaut; die Solution wird neu analysiert, sobald sie steht.", "the note in German");
      expect(toast()).not.toMatch(/versuch es gleich noch einmal/);
    } finally {
      server.hub.reanalyzeHandler = real;
      handles.setLanguage("en");
      await settle();
    }
  });

  it("warned of nothing on the way", () => {
    expect(warnings).toEqual([]);
  });
});
