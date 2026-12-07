// @vitest-environment happy-dom
// @vitest-environment-options { "url": "http://127.0.0.1:4891/?token=test" }
//
// "Copy as diagram" in the window shell (`window-shell-kit.ts` has the bridge and the page): the button on the card
// and the command of the search copy the selection with its neighbours, the way of the lens Path, or the projects, as
// Mermaid in a Markdown block; the note comes only once the clipboard took it, and says so when it did not.

import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { ViewApp } from "../src/app/view-app.js";
import { shownWays } from "../src/app/path.js";
import { checkMermaid, readMermaid } from "../../core/test/mermaid-check.js";
import { $, buildings, buttonIn, press, selectBuilding, settle, startShell, stopShell, toast, until } from "./window-shell-kit.js";

let app: ViewApp;

/** A clipboard that keeps what it is given and answers when the test lets it (`release`), or refuses (`refuse`). */
const clipboard = {
  written: [] as string[],
  hold: false,
  refuse: false,
  pending: [] as (() => void)[],
  release() {
    this.pending.splice(0).forEach((f) => f());
  },
};

beforeAll(async () => {
  ({ app } = await startShell());
  Object.defineProperty(navigator, "clipboard", {
    configurable: true,
    value: {
      writeText: (text: string) =>
        new Promise<void>((resolve, reject) => {
          const answer = () => {
            if (clipboard.refuse) return reject(new Error("denied"));
            clipboard.written.push(text);
            resolve();
          };
          if (clipboard.hold) clipboard.pending.push(answer);
          else answer();
        }),
    },
  });
}, 180_000);

afterAll(stopShell);

/** The Mermaid inside the Markdown block that was copied last, checked against the grammar. */
const lastDiagram = () => {
  const text = clipboard.written[clipboard.written.length - 1]!;
  expect(text.startsWith("```mermaid\nflowchart LR\n")).toBe(true);
  expect(text.endsWith("\n```\n")).toBe(true);
  const mermaid = text.slice("```mermaid\n".length, -"```\n".length);
  expect(checkMermaid(mermaid)).toEqual([]);
  return readMermaid(mermaid);
};

/** Runs a command of the search (Ctrl+K) by the words of its label. */
const runCommand = async (words: string) => {
  press("k", { ctrlKey: true });
  await settle();
  const input = $("palette-input") as HTMLInputElement;
  input.value = `>${words}`;
  input.dispatchEvent(new Event("input", { bubbles: true }));
  await settle();
  const listed = $("palette-list").textContent ?? "";
  input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }));
  await settle();
  return listed;
};

describe("copy as diagram", () => {
  it("copies the selected type with its neighbours from the card, and says so once the clipboard took it", async () => {
    // A building with relations: the one most others depend on.
    const c = app.cityPackage!;
    const i = buildings().reduce((best, b) => ((c.fanIn?.[b] ?? 0) > (c.fanIn?.[best] ?? 0) ? b : best));
    await selectBuilding(i);
    const copy = buttonIn($("card"), "Copy as diagram");
    expect(copy.title).toMatch(/direct neighbours as a Mermaid diagram/);
    clipboard.hold = true;
    copy.click();
    await settle();
    // Nothing said before the clipboard answered.
    expect(toast()).not.toMatch(/Mermaid/);
    expect(clipboard.written).toHaveLength(0);
    clipboard.release();
    clipboard.hold = false;
    await settle();
    expect(toast()).toMatch(/^The selection and its neighbours copied as a Mermaid diagram/);
    const read = lastDiagram();
    const name = app.labelOf(i);
    const marked = read.marked.map((id) => read.nodes.get(id)!.label);
    expect(marked).toEqual([name]);
    // Its dependants point to it.
    const self = read.marked[0]!;
    expect(read.arrows.some((a) => a.to === self)).toBe(true);
    expect(read.comments[0]).toContain(`Neighbourhood of ${name}`);
  });

  it("offers the same as a command of the search", async () => {
    const before = clipboard.written.length;
    const listed = await runCommand("diagram");
    expect(listed).toContain("Copy the selection as diagram (Mermaid)");
    await until(() => clipboard.written.length > before, "the copy");
    lastDiagram();
    press("Escape");
    await until(() => app.scene.select.length === 0, "the empty selection");
  });

  it("copies the projects without a selection", async () => {
    const listed = await runCommand("diagram");
    expect(listed).toContain("Copy the projects as diagram (Mermaid)");
    await until(() => /projects copied/.test(toast()), "the note");
    const read = lastDiagram();
    const cities = new Set<string>();
    const c = app.cityPackage!;
    for (let v = 0; v < c.nodeCount; v++) if (c.kind[v] === 2) cities.add(app.labelOf(v));
    expect(new Set([...read.nodes.values()].map((n) => n.label))).toEqual(cities);
  });

  it("copies the way in front under the lens Path", async () => {
    press("5");
    await until(() => app.scene.lens === "path", "the lens Path");
    // A building that a gate leads to in a few steps.
    let found: number | null = null;
    for (const b of buildings()) {
      await selectBuilding(b);
      const ways = shownWays(app.pathAnswer);
      if (ways.length > 0 && ways[0]!.way.stations.length >= 3) {
        found = b;
        break;
      }
    }
    expect(found).not.toBeNull();
    const way = shownWays(app.pathAnswer)[0]!.way;
    const copy = buttonIn($("card"), "Copy as diagram");
    expect(copy.title).toMatch(/way shown/);
    copy.click();
    await until(() => /The way copied/.test(toast()), "the note");
    expect(toast()).toContain(`(${way.stations.length} stations)`);
    const read = lastDiagram();
    expect(read.comments[0]).toMatch(/^Way from /);
    expect(read.nodes.size).toBe(way.stations.length);
    expect(read.arrows).toHaveLength(way.stations.length - 1);
    expect(await runCommand("diagram")).toContain("Copy the way as diagram (Mermaid)");
    press("Escape");
    await until(() => app.scene.select.length === 0, "the empty selection");
    press("1");
    await until(() => app.scene.lens === "overview", "the lens Overview");
  });

  it("says that it could not copy when the clipboard refuses", async () => {
    await selectBuilding(buildings()[0]!);
    clipboard.refuse = true;
    buttonIn($("card"), "Copy as diagram").click();
    await until(() => toast() === "Could not copy to the clipboard.", "the refusal");
    clipboard.refuse = false;
    press("Escape");
    await until(() => app.scene.select.length === 0, "the empty selection");
  });

  it("speaks German", async () => {
    const handles = (globalThis as unknown as { __codecivitas: { setLanguage(s: "auto" | "en" | "de"): void } }).__codecivitas;
    handles.setLanguage("de");
    await settle();
    await selectBuilding(buildings()[0]!);
    const copy = buttonIn($("card"), "Als Diagramm kopieren");
    copy.click();
    await until(() => /Mermaid-Diagramm kopiert/.test(toast()), "the German note");
    handles.setLanguage("en");
    await settle();
    press("Escape");
    await until(() => app.scene.select.length === 0, "the empty selection");
  });
});
