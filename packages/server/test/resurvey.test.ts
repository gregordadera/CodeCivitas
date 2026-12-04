/**
 * Surveying the city anew: only the user, from the window; the server sets the
 * plan aside, lays the city out fresh, keeps the old plan as a backup and can put it back while nothing changed the
 * plan. `look` tells the agent when a fresh layout would be markedly more compact, once per analysis. What counts:
 * - The city is laid out fresh, the answer counts what moved, the plan file and the backup are as said.
 * - Undo puts the old city back exactly; it lapses once the plan changes; it survives a restart.
 * - Zoning, bookmarks, to-do list and notes stay; the lots of the previous city leave the lens Changes (and come back).
 * - The chronicle hears no new analysis; the hint is measured in the model worker, once, and only for an older plan.
 * - Overlaps: a build that runs (refused), a new analysis during the resurvey (it is laid out fresh and ends it), two at
 *   once, the build mode during it, undo after a new analysis.
 */
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  buildCity,
  NodeKind,
  type CityPackage,
  type CityPlan,
  type Model,
  type ServerMessage,
  type ViewCapabilities,
  type ViewMessage,
} from "@codecivitas/core";
import { generateModel, PRESETS } from "@codecivitas/sample";
import { CodeCivitasServer, type ServerOptions } from "../src/app.js";
import { planPathFor, readPlan, writePlan } from "../src/plans.js";
import {
  backupPathsFor,
  cityMoves,
  compactness,
  compactLine,
  landOf,
  movedAnything,
  movedBuildings,
  resurveyLine,
  waysPrint,
  worthResurvey,
} from "../src/resurvey.js";
import { sameLots } from "../src/model-thread.js";
import { FakeView } from "./fixtures.js";

const cleanup: (() => unknown)[] = [];
afterEach(async () => {
  for (const c of cleanup.splice(0).reverse()) await c();
});
const pause = (ms: number) => new Promise((r) => setTimeout(r, ms));
async function waitFor(test: () => boolean, timeoutMs = 20_000): Promise<void> {
  const until = Date.now() + timeoutMs;
  while (!test()) {
    if (Date.now() > until) throw new Error("timeout");
    await pause(10);
  }
}

/** A model of the sample generator without solution folders (cities straight on the land). */
function sample(types: number, seed = 3): Model {
  const model = generateModel({ ...PRESETS.S, types, seed, members: true });
  for (const p of model.projects) delete p.folder;
  return model;
}

/** The plan of a fresh layout with its cities in one column: a strip, as older plans made of large cities. */
function stripPlan(model: Model): CityPlan {
  const plan = structuredClone(buildCity(model).plan);
  let z = 0;
  let width = 0;
  for (let i = 0; i < plan.ids.length; i++) {
    if (plan.parents[i] !== 0) continue;
    plan.rects[i * 4] = 0;
    plan.rects[i * 4 + 1] = z;
    z += plan.rects[i * 4 + 3]! + 80;
    width = Math.max(width, plan.rects[i * 4 + 2]!);
  }
  plan.rects[2] = width + 88;
  plan.rects[3] = z + 88;
  delete plan.margins;
  delete plan.rims;
  // An older plan has no ways either; the first layout on it lays them once and keeps them.
  delete plan.ways;
  delete plan.gates;
  delete plan.passes;
  return buildCity(model, { plan }).plan;
}

const lotsOf = (city: CityPackage) => {
  const out = new Map<string, string>();
  for (let i = 0; i < city.nodeCount; i++) out.set(city.strings[city.idRef[i]!]!, city.lot.subarray(i * 4, i * 4 + 4).join());
  return out;
};

/** A server on a model file whose plan file holds `plan` already (an older plan), and a window. */
async function serve(model: Model, options: Partial<ServerOptions> & { plan?: CityPlan; capabilities?: Partial<ViewCapabilities>; dir?: string } = {}) {
  const { plan, capabilities, dir: given, ...rest } = options;
  const dir = given ?? mkdtempSync(join(tmpdir(), "codecivitas-resurvey-"));
  const path = join(dir, "app.model.json");
  const home = join(dir, "home");
  if (!given) writeFileSync(path, JSON.stringify(model));
  if (plan) {
    mkdirSync(join(home, "plans"), { recursive: true });
    writePlan(planPathFor(home, path), plan);
  }
  const log: string[] = [];
  const app = new CodeCivitasServer({ home, openBrowser: false, pollMs: 20, sources: false, chronicle: false, log: (l) => log.push(l), ...rest });
  cleanup.push(() => app.close());
  const opened = await app.open(path);
  await app.citySettled();
  const v = await FakeView.connect(opened.url, {}, { resurvey: true, ...capabilities });
  cleanup.push(() => v.close());
  await v.next("city", (m) => m.city.stage === "full");
  const write = (next: Model) => writeFileSync(path, JSON.stringify(next));
  const planFile = planPathFor(home, path);
  return { dir, path, home, app, v, log, write, planFile };
}

let asked = 0;
/** Sends a request of the window and waits for its answer (or an error) with the same requestId. */
async function ask(v: FakeView, m: { type: "resurvey" | "resurveyUndo" } & Record<string, unknown>, timeoutMs = 30_000): Promise<ServerMessage> {
  const requestId = `r${++asked}`;
  const answer = v.next("resurveyed", (x) => x.requestId === requestId, timeoutMs).catch(() => null);
  const error = v.next("error", (x) => x.requestId === requestId, timeoutMs).catch(() => null);
  v.send({ ...m, requestId } as ViewMessage);
  const first = await Promise.race([answer, error]);
  if (!first) throw new Error(`no answer to ${m.type}`);
  return first;
}

describe("the measures and texts of surveying anew", () => {
  it("calls a fresh layout markedly more compact by area or by the overview, and not one that is about as large", () => {
    // AICB: a strip of 1278 × 3218 m, fresh 2237 × 1488 m: 19 % less area, 2.2 times as large in the overview.
    const shown = { width: 1278, depth: 3218 };
    const fresh = { width: 2237, depth: 1488 };
    expect(compactness(shown, fresh).share).toBeCloseTo(0.809, 2);
    expect(compactness(shown, fresh).gain).toBeCloseTo(2.16, 1);
    expect(worthResurvey(shown, fresh)).toBe(true);
    // The average gain of a fresh layout (−13.6 %) at the same shape is not enough; a plan grown a little neither.
    expect(worthResurvey({ width: 1000, depth: 800 }, { width: 930, depth: 744 })).toBe(false);
    expect(worthResurvey({ width: 1000, depth: 800 }, { width: 1000, depth: 790 })).toBe(false);
    // The same area turned from a strip into the window's shape shows much larger: worth it.
    expect(worthResurvey({ width: 500, depth: 2000 }, { width: 1260, depth: 790 })).toBe(true);
    // Larger: never.
    expect(worthResurvey({ width: 1000, depth: 800 }, { width: 1100, depth: 900 })).toBe(false);
    expect(compactLine(shown, fresh)).toBe(
      'Layout: the city stands on an older plan. Laid out fresh, its land would be 2,237 × 1,488 m instead of 1,278 × 3,218 m (19 % less area; in the overview the city would show about 2.2 times as large). Only the user can survey the city anew, with "Survey anew" in the window: every building moves once, and the window can undo it. Suggest it if the city is hard to read as it is.',
    );
  });

  it("says what a resurvey and its undo did, also when nothing moved", () => {
    const at = "2026-11-27T13:05:00.000Z";
    const line = resurveyLine({ kind: "resurvey", at, moved: 2743, buildings: 2743, before: { width: 1278, depth: 3218 }, after: { width: 2237, depth: 1488 } });
    expect(line).toMatch(/^The user surveyed the city anew \(\d\d:\d\d\): 2,743 of 2,743 buildings moved; the land is now 2,237 × 1,488 m \(was 1,278 × 3,218 m, 19 % less area\)\. Zoning, bookmarks/);
    expect(resurveyLine({ kind: "resurvey", at, moved: 0, buildings: 10, before: { width: 1, depth: 1 }, after: { width: 1, depth: 1 } })).toMatch(/nothing moved, the city was laid out fresh already\.$/);
    expect(resurveyLine({ kind: "undo", at, moved: 1, buildings: 10, before: { width: 2, depth: 2 }, after: { width: 1, depth: 3 } })).toMatch(/the plan before it is back, 1 building moved back; the land is 1 × 3 m again\.$/);
  });
});

describe("surveying the city anew in the main thread", () => {
  it("lays a city of an older plan out fresh, answers what moved, keeps a backup, and undo puts the old city back exactly", { timeout: 60_000 }, async () => {
    const model = sample(400);
    const strip = stripPlan(model);
    const s = await serve(model, { plan: strip });
    const before = s.app.hub.modelStore!.city;
    expect(landOf(before)).toEqual({ width: 292, depth: 2495 });
    // look: the city stands on an older plan, laid out fresh it would be compact; measured in the model worker.
    const look = (await s.app.look()).text;
    expect(look).toContain("Layout: the city stands on an older plan. Laid out fresh, its land would be 826 × 643 m instead of 292 × 2,495 m");
    expect(s.app.hub.status.resurvey).toEqual({ compact: { land: { width: 826, depth: 643 }, share: expect.any(Number) } });
    // Once per analysis.
    expect((await s.app.look()).text).not.toContain("older plan");
    const cities = s.v.messages.filter((m) => m.type === "city").length;

    const done = await ask(s.v, { type: "resurvey" });
    expect(done).toMatchObject({ type: "resurveyed", resurvey: { kind: "resurvey", before: { width: 292, depth: 2495 }, after: { width: 826, depth: 643 } } });
    const info = (done as Extract<ServerMessage, { type: "resurveyed" }>).resurvey;
    expect(info.buildings).toBe(400);
    expect(info.moved).toBeGreaterThan(300);
    // The city went out before the answer, and it is the fresh layout.
    expect(s.v.messages.filter((m) => m.type === "city").length).toBe(cities + 1);
    const fresh = buildCity(model);
    expect(lotsOf(s.app.hub.modelStore!.city)).toEqual(lotsOf(fresh.city));
    await s.app.plansWritten();
    expect(JSON.stringify(readPlan(s.planFile))).toBe(JSON.stringify(fresh.plan));
    // The plan before is the backup, a plan file of its own; the meta says what was done.
    const backup = backupPathsFor(s.planFile);
    expect(JSON.stringify(readPlan(backup.plan))).toBe(JSON.stringify(strip));
    expect(JSON.parse(readFileSync(backup.meta, "utf8"))).toMatchObject({ schema: "codecivitas.resurvey/0.1", resurvey: { moved: info.moved } });
    expect(s.app.hub.status.resurvey).toEqual({ undo: info });
    const after = (await s.app.look()).text;
    expect(after).toContain(`The user surveyed the city anew`);
    // Besides the buildings, the districts and ways laid out anew.
    expect(after).toMatch(new RegExp(`${info.moved} of 400 buildings moved, and \\d+ districts, cities or regions and \\d+ ways; the land is now 826 × 643 m \\(was 292 × 2,495 m`));
    expect(after).not.toContain("older plan");

    // Again: refused, nothing would move, the backup stays for the undo.
    expect(await ask(s.v, { type: "resurvey" })).toMatchObject({ type: "error", code: "fresh" });
    expect(JSON.stringify(readPlan(backup.plan))).toBe(JSON.stringify(strip));

    const undone = await ask(s.v, { type: "resurveyUndo" });
    expect(undone).toMatchObject({ type: "resurveyed", resurvey: { kind: "undo", moved: info.moved, before: { width: 826, depth: 643 }, after: { width: 292, depth: 2495 } } });
    expect(lotsOf(s.app.hub.modelStore!.city)).toEqual(lotsOf(before));
    await s.app.plansWritten();
    expect(JSON.stringify(readPlan(s.planFile))).toBe(JSON.stringify(strip));
    expect(existsSync(backup.plan) || existsSync(backup.meta)).toBe(false);
    // The old city is back, and so is what a fresh layout would gain (the window may offer it again); look says it once.
    expect(s.app.hub.status.resurvey).toEqual({ compact: { land: { width: 826, depth: 643 }, share: expect.any(Number) } });
    const undoneLook = (await s.app.look()).text;
    expect(undoneLook).toContain("The user undid surveying the city anew");
    expect(undoneLook).not.toContain("older plan");
    expect(await ask(s.v, { type: "resurveyUndo" })).toMatchObject({ type: "error", code: "nothing-to-undo" });
  });

  it("gives no hint for a city laid out fresh, nor where the window does not offer the button", { timeout: 60_000 }, async () => {
    const model = sample(300);
    const freshCity = await serve(model);
    expect((await freshCity.app.look()).text).not.toContain("older plan");
    // Only that nothing would move: the window need not offer the button.
    expect(freshCity.app.hub.status.resurvey).toEqual({ fresh: true });
    const old = await serve(model, { plan: stripPlan(model), capabilities: { resurvey: false } });
    expect((await old.app.look()).text).not.toContain("older plan");
    // The window can still ask: the button is the window's business, the server does it.
    expect(await ask(old.v, { type: "resurvey" })).toMatchObject({ type: "resurveyed" });
  });

  it("measures a moment after the city is shown, without a look, for a window that offers the button only", { timeout: 60_000 }, async () => {
    const model = sample(400);
    const s = await serve(model, { plan: stripPlan(model) });
    // No agent looks: the window still learns that a fresh layout would be compact.
    await waitFor(() => s.app.hub.status.resurvey?.compact !== undefined, 20_000);
    expect(s.app.hub.status.resurvey).toEqual({ compact: { land: { width: 826, depth: 643 }, share: expect.any(Number) } });
    const measured = s.log.filter((l) => l.startsWith("fresh layout measured")).length;
    // look says it once, from the same measure (no second one).
    expect((await s.app.look()).text).toContain("Laid out fresh, its land would be 826 × 643 m");
    expect(s.log.filter((l) => l.startsWith("fresh layout measured")).length).toBe(measured);
    // A window without the button: nothing is measured by itself.
    const old = await serve(model, { plan: stripPlan(model), capabilities: { resurvey: false } });
    await pause(3_000);
    expect(old.app.hub.status.resurvey).toBeUndefined();
    expect(old.log.some((l) => l.startsWith("fresh layout measured"))).toBe(false);
  });

  it("lets undo lapse once the plan changes (a swap in the build mode), and keeps the backup beside the plan", { timeout: 60_000 }, async () => {
    const model = sample(400);
    const s = await serve(model, { plan: stripPlan(model) });
    await ask(s.v, { type: "resurvey" });
    const plan = s.app.hub.modelStore!.plan;
    const buildings = plan.ids.map((id, i) => ({ id, i })).filter(({ id, i }) => !id.startsWith("~") && plan.ids[plan.parents[i]!]!.startsWith("~n:"));
    const a = buildings.find((x) => buildings.some((y) => y.i !== x.i && plan.parents[y.i] === plan.parents[x.i] && plan.rects[y.i * 4 + 2] === plan.rects[x.i * 4 + 2]))!;
    const b = buildings.find((y) => y.i !== a.i && plan.parents[y.i] === plan.parents[a.i] && plan.rects[y.i * 4 + 2] === plan.rects[a.i * 4 + 2])!;
    expect(await s.v.request({ type: "lots.swap", requestId: "swap", a: a.id, b: b.id } as never)).toMatchObject({ type: "zoning", swapped: [a.id, b.id] });
    s.app.flushRelayout();
    await waitFor(() => s.app.hub.modelStore!.plan !== plan);
    expect(s.app.hub.status.resurvey?.undo).toBeUndefined();
    expect(await ask(s.v, { type: "resurveyUndo" })).toMatchObject({ type: "error", code: "nothing-to-undo" });
    expect(existsSync(backupPathsFor(s.planFile).plan)).toBe(true);
  });

  it("keeps zoning, bookmarks, the to-do list and notes, and hears no new analysis in the chronicle", { timeout: 60_000 }, async () => {
    const model = sample(400);
    const s = await serve(model, { plan: stripPlan(model), chronicle: { delayMs: 10 } });
    const target = model.types.find((t) => t.kind === "class" && !/Test/.test(t.project))!.id;
    s.app.zone([{ target, form: "post" }], { by: "user" });
    s.app.flushRelayout();
    await waitFor(() => s.app.hub.modelStore!.zoning !== null);
    s.v.send({ type: "bookmark.save", bookmark: { name: "here", select: [target], lens: "overview", focus: null, frame: [target] } });
    s.v.send({ type: "todo.save", todo: { target, kind: "refactor", text: "later" } });
    s.v.send({ type: "note.save", note: { target, kind: "keep", reason: "used by the plugin loader" } });
    await waitFor(() => (s.app.hub.bookmarks?.list().length ?? 0) === 1 && (s.app.hub.todos?.list().length ?? 0) === 1 && (s.app.hub.notes?.localNotes().length ?? 0) === 1);
    const zoning = JSON.stringify(s.app.zoning!.list());
    const analysis = vi.spyOn(s.app.chronicle!, "analysis");
    await ask(s.v, { type: "resurvey" });
    expect(analysis).not.toHaveBeenCalled();
    expect(JSON.stringify(s.app.zoning!.list())).toBe(zoning);
    expect(s.app.hub.bookmarks!.list().map((b) => [b.name, b.select])).toEqual([["here", [target]]]);
    expect(s.app.hub.todos!.list().map((t) => t.target)).toEqual([target]);
    expect(s.app.hub.notes!.localNotes().map((n) => n.target)).toEqual([target]);
    // The fresh layout has the zoning: the building keeps the form the user chose.
    const store = s.app.hub.modelStore!;
    expect(store.zoning?.layout.types?.get(target)).toBeDefined();
  });

  it("takes the lots of the previous city out of the lens Changes, and undo puts them back", { timeout: 60_000 }, async () => {
    const model = sample(400);
    const s = await serve(model, { plan: stripPlan(model) });
    const gone = model.types.find((t) => t.kind === "class" && !t.outer && !/Test/.test(t.project))!;
    const next = structuredClone(model);
    next.types = next.types.filter((t) => t.id !== gone.id && t.outer !== gone.id);
    next.edges = next.edges.filter((e) => e.from !== gone.id && e.to !== gone.id);
    next.members = (next.members ?? []).filter((m) => m.type !== gone.id);
    next.memberEdges = [];
    next.source.analyzedAt = new Date(Date.now() + 60_000).toISOString();
    s.write(next);
    await waitFor(() => s.app.hub.modelStore!.model.types.length === next.types.length);
    await s.app.look();
    const withLot = s.app.changes!.city.gone.find((g) => g.id === gone.id)!;
    expect(withLot.lot).toBeDefined();
    await ask(s.v, { type: "resurvey" });
    const changes = s.v.messages.filter((m): m is Extract<ServerMessage, { type: "changes" }> => m.type === "changes").at(-1)!;
    expect(changes.changes!.gone.find((g) => g.id === gone.id)).toBeDefined();
    expect(changes.changes!.gone.find((g) => g.id === gone.id)!.lot).toBeUndefined();
    expect(s.app.hub.modelStore!.city.brownfields?.length ?? 0).toBe(0);
    await ask(s.v, { type: "resurveyUndo" });
    const back = s.v.messages.filter((m): m is Extract<ServerMessage, { type: "changes" }> => m.type === "changes").at(-1)!;
    expect(back.changes!.gone.find((g) => g.id === gone.id)!.lot).toEqual(withLot.lot);
  });

  it("refuses the build mode's trades while the city is surveyed anew, and two resurveys at once", { timeout: 60_000 }, async () => {
    const model = sample(300);
    const s = await serve(model, { plan: stripPlan(model), buildWorker: 0 });
    const ids = s.app.hub.modelStore!.model.types.map((t) => t.id);
    const first = ask(s.v, { type: "resurvey" });
    await waitFor(() => s.app.hub.status.resurvey?.running === "resurvey");
    const second = await ask(s.v, { type: "resurvey" });
    expect(second).toMatchObject({ type: "error", code: "busy" });
    expect(await s.v.request({ type: "lots.swap", requestId: "swap", a: ids[0]!, b: ids[1]! } as never)).toMatchObject({ type: "error", code: "busy" });
    expect(await first).toMatchObject({ type: "resurveyed" });
    expect(s.app.hub.status.resurvey?.running).toBeUndefined();
  });
});

describe("surveying the city anew with a city built in the model worker", () => {
  it("is the same fresh city as in the main thread, says so in the status, and refuses while a build runs", { timeout: 90_000 }, async () => {
    const model = sample(1500);
    const s = await serve(model, { plan: stripPlan(model), buildWorker: 0 });
    // A new analysis is being built: refused.
    const next = structuredClone(model);
    next.types[0]!.metrics.loc += 9;
    s.write(next);
    await waitFor(() => s.app.hub.status.state === "loading");
    expect(await ask(s.v, { type: "resurvey" })).toMatchObject({ type: "error", code: "busy" });
    await waitFor(() => s.app.hub.status.state === "ready" && s.app.hub.modelStore!.model.types[0]!.metrics.loc === next.types[0]!.metrics.loc);
    await s.app.citySettled();
    const statuses: string[] = [];
    const seen = s.v.messages.length;
    const done = await ask(s.v, { type: "resurvey" });
    for (const m of s.v.messages.slice(seen)) if (m.type === "model.status") statuses.push(`${m.status.state}|${m.status.message}|${m.status.resurvey?.running ?? ""}`);
    expect(statuses).toContain("loading|surveying the city anew; the city shown stays until then|resurvey");
    expect(done).toMatchObject({ type: "resurveyed", resurvey: { kind: "resurvey" } });
    expect(lotsOf(s.app.hub.modelStore!.city)).toEqual(lotsOf(buildCity(next).city));
    await s.app.plansWritten();
    expect(JSON.stringify(readPlan(s.planFile))).toBe(JSON.stringify(buildCity(next).plan));
  });

  it("lays a new analysis that comes during the resurvey out fresh, which ends it, and the backup follows a renamed type", { timeout: 90_000 }, async () => {
    const model = sample(1500);
    const strip = stripPlan(model);
    const s = await serve(model, { plan: strip, buildWorker: 0 });
    // A renamed class: the comparison before the layout moves the backup along.
    const t = model.types.find((x) => x.kind === "class" && !x.outer && !/Test/.test(x.project) && model.members!.filter((m) => m.type === x.id).length >= 3)!;
    const renamed = `${t.qualifiedName}Renamed`;
    const newId = t.id.replace(t.qualifiedName, renamed);
    const next = JSON.parse(JSON.stringify(model).split(t.id).join(newId)) as Model;
    const row = next.types.find((x) => x.id === newId)!;
    row.name = `${t.name}Renamed`;
    row.qualifiedName = renamed;
    next.source.analyzedAt = new Date(Date.now() + 60_000).toISOString();
    const answer = ask(s.v, { type: "resurvey" });
    await waitFor(() => s.app.hub.status.resurvey?.running === "resurvey");
    s.write(next);
    const done = await answer;
    expect(done).toMatchObject({ type: "resurveyed", resurvey: { kind: "resurvey" } });
    await s.app.citySettled();
    expect(s.app.hub.modelStore!.model.types.some((x) => x.id === newId)).toBe(true);
    // The city of the new analysis is laid out fresh.
    expect(lotsOf(s.app.hub.modelStore!.city)).toEqual(lotsOf(buildCity(next).city));
    // The backup is the strip, in the IDs of the new analysis.
    const backup = readPlan(backupPathsFor(s.planFile).plan)!;
    expect(backup.ids).toContain(newId);
    expect(backup.ids).not.toContain(t.id);
    expect(existsSync(`${backupPathsFor(s.planFile).plan}.pending`)).toBe(false);
    const undone = await ask(s.v, { type: "resurveyUndo" });
    expect(undone).toMatchObject({ type: "resurveyed", resurvey: { kind: "undo" } });
    expect(landOf(s.app.hub.modelStore!.city)).toEqual(landOf(buildCity(model, { plan: strip }).city));
    expect(s.app.hub.modelStore!.plan.ids).toContain(newId);
  });

  it("can still be undone after a restart while the plan is the one it made, and not once the plan file holds another", { timeout: 90_000 }, async () => {
    const model = sample(1500);
    const strip = stripPlan(model);
    const s = await serve(model, { plan: strip, buildWorker: 0 });
    const before = lotsOf(s.app.hub.modelStore!.city);
    const done = (await ask(s.v, { type: "resurvey" })) as Extract<ServerMessage, { type: "resurveyed" }>;
    await s.app.plansWritten();
    await s.app.close();
    s.v.close();
    const again = await serve(model, { dir: s.dir, buildWorker: 0 });
    expect(again.app.hub.status.resurvey?.undo).toEqual(done.resurvey);
    expect(await ask(again.v, { type: "resurveyUndo" })).toMatchObject({ type: "resurveyed", resurvey: { kind: "undo" } });
    expect(lotsOf(again.app.hub.modelStore!.city)).toEqual(before);
    // The user chose the old city: look says so, and suggests no resurvey of it again in this run.
    const told = (await again.app.look()).text;
    expect(told).toContain("The user undid surveying the city anew");
    expect(told).not.toContain("older plan");

    // Surveyed anew once more, then the plan file changed while no server ran: no undo after the next start.
    expect(await ask(again.v, { type: "resurvey" })).toMatchObject({ type: "resurveyed" });
    await again.app.plansWritten();
    await again.app.close();
    again.v.close();
    const plan = readPlan(again.planFile)!;
    plan.rects[0] = plan.rects[0]! + 0;
    writePlan(again.planFile, { ...plan, rects: plan.rects.map((x, i) => (i === 3 ? x + 10 : x)) });
    const third = await serve(model, { dir: s.dir, buildWorker: 0 });
    expect(third.app.hub.status.resurvey?.undo).toBeUndefined();
    expect(await ask(third.v, { type: "resurveyUndo" })).toMatchObject({ type: "error", code: "nothing-to-undo" });
  });

  it("measures the fresh layout once per analysis in the model worker, and not for a city laid out without a plan", { timeout: 90_000 }, async () => {
    const model = sample(1500);
    const s = await serve(model, { plan: stripPlan(model), buildWorker: 0 });
    const worker = (s.app as unknown as { modelWorker: { counts: { fresh: number } } }).modelWorker;
    expect((await s.app.look()).text).toContain("Layout: the city stands on an older plan.");
    expect(worker.counts.fresh).toBe(1);
    await s.app.look();
    expect(worker.counts.fresh).toBe(1);
    await ask(s.v, { type: "resurvey" });
    // A new analysis on the fresh plan: its city came from that plan, measured again, not worth a hint.
    const next = structuredClone(model);
    next.types[1]!.metrics.loc += 3;
    next.source.analyzedAt = new Date(Date.now() + 60_000).toISOString();
    s.write(next);
    await waitFor(() => s.app.hub.modelStore!.model.types[1]!.metrics.loc === next.types[1]!.metrics.loc);
    await s.app.citySettled();
    expect((await s.app.look()).text).not.toContain("older plan");
    expect(worker.counts.fresh).toBe(2);
    expect(s.app.hub.status.resurvey?.compact).toBeUndefined();
  });
});

describe("a resurvey and the model worker's measure", () => {
  it("counts what moved between two cities by building", () => {
    const model = sample(200);
    const a = buildCity(model, { plan: stripPlan(model) }).city;
    const b = buildCity(model).city;
    const r = movedBuildings(a, b);
    expect(r.buildings).toBe(200);
    expect(r.moved).toBeGreaterThan(150);
    expect(movedBuildings(b, b)).toEqual({ moved: 0, buildings: 200 });
  });

  it("counts districts and ways apart from the buildings, and a fresh city that lays a way otherwise is not the same", () => {
    const model = sample(200);
    const a = buildCity(model).city;
    expect(cityMoves(a, a)).toEqual({ moved: 0, buildings: 200, groups: 0, ways: 0 });
    expect(a.crossingPath!.length).toBeGreaterThan(0);
    // The same lots, one point of one way 2 m off.
    const b: CityPackage = { ...a, crossingPath: a.crossingPath!.slice() };
    b.crossingPath![1]! += 2;
    expect(cityMoves(a, b)).toEqual({ moved: 0, buildings: 200, groups: 0, ways: 1 });
    // A district 1 m wider, its buildings where they were.
    const district = [...a.kind].findIndex((k) => k === NodeKind.District);
    const c: CityPackage = { ...a, lot: a.lot.slice() };
    c.lot[district * 4 + 2]! += 1;
    expect(cityMoves(a, c)).toEqual({ moved: 0, buildings: 200, groups: 1, ways: 0 });
    expect(movedAnything(cityMoves(a, c))).toBe(true);
    expect(movedAnything(cityMoves(a, a))).toBe(false);
    // The worker's "nothing would move": lots and ways.
    const shown = (city: CityPackage) => ({ kind: city.kind, lot: city.lot, ways: waysPrint(city) });
    expect(sameLots(shown(a), a)).toBe(true);
    expect(sameLots(shown(a), b)).toBe(false);
    expect(sameLots(shown(a), c)).toBe(false);
    expect(sameLots({ kind: a.kind, lot: a.lot }, b)).toBe(true);
  });

  it("says what moved besides the buildings", () => {
    const at = "2026-11-28T10:05:00.000Z";
    const land = { width: 100, depth: 80 };
    const info = { kind: "resurvey" as const, at, moved: 0, buildings: 10, before: land, after: land };
    expect(resurveyLine(info)).toMatch(/nothing moved, the city was laid out fresh already\.$/);
    expect(resurveyLine(info, { groups: 0, ways: 0 })).toMatch(/nothing moved/);
    expect(resurveyLine(info, { groups: 0, ways: 3 })).toMatch(/: no building moved, but 3 ways were laid out anew; the land is now 100 × 80 m \(was 100 × 80 m\)\. Zoning/);
    expect(resurveyLine({ ...info, moved: 4 }, { groups: 1, ways: 1 })).toMatch(/: 4 of 10 buildings moved, and 1 district, city or region and 1 way; the land/);
    expect(resurveyLine({ ...info, kind: "undo" }, { groups: 2, ways: 0 })).toMatch(/the plan before it is back, no building moved back, but 2 districts, cities or regions did; the land is 100 × 80 m again\.$/);
  });
});
