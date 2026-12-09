import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  buildCity,
  checkCity,
  compareModels,
  comparisonIndex,
  decodeCity,
  followPlan,
  type CityPackage,
  type CityPlan,
  type Model,
  type ServerMessage,
} from "@codecivitas/core";
import { generateModel } from "@codecivitas/sample";
import { mutate } from "../../core/test/compare-mutations.js";
import { CodeCivitasServer } from "../src/app.js";
import { idFollow } from "../src/changes.js";
import { ZoningStore } from "../src/zoning.js";
import { FakeView, shopModel, shopWorkspace } from "./fixtures.js";

const INVOICE = "t:Shop.Core|Shop.Billing.Invoice";
const SERVICE = "t:Shop.Core|Shop.Billing.InvoiceService";
const BILLING = "~n:p:Shop.Core|Shop.Billing";
const TAX = "~n:p:Shop.Core|Shop.Tax";
const RATES = "t:Shop.Core|Shop.Tax.RateProvider<TRegion>";

const cleanup: (() => unknown)[] = [];
afterEach(async () => {
  for (const f of cleanup.splice(0).reverse()) await f();
});

async function waitFor(test: () => boolean, timeoutMs = 6000): Promise<void> {
  const until = Date.now() + timeoutMs;
  while (!test()) {
    if (Date.now() > until) throw new Error("timeout");
    await new Promise((r) => setTimeout(r, 20));
  }
}

const nodeOf = (city: CityPackage, id: string): number => {
  const s = city.strings.indexOf(id);
  for (let k = 0; k < city.nodeCount; k++) if (city.idRef[k] === s) return k;
  return -1;
};
const lotOf = (city: CityPackage, id: string): number[] => {
  const k = nodeOf(city, id);
  if (k < 0) throw new Error(`${id} is not in the city`);
  return [...city.lot.subarray(k * 4, k * 4 + 4)];
};
const rectIn = (plan: CityPlan, id: string): number[] => {
  const i = plan.ids.indexOf(id);
  if (i < 0) throw new Error(`${id} is not in the plan`);
  return plan.rects.slice(i * 4, i * 4 + 4);
};

/** Every type of the namespace `from` (and within) of the project moves below `to`; files, members, relations stay. */
function renameNamespace(model: Model, project: string, from: string, to: string): Model {
  const m = structuredClone(model);
  const ids = new Map<string, string>();
  const memberIds = new Map<string, string>();
  for (const t of m.types) {
    if (t.project !== project || (t.ns !== from && !t.ns.startsWith(`${from}.`))) continue;
    const oldKey = `${project.slice(2)}|${t.qualifiedName}.`;
    t.ns = to + t.ns.slice(from.length);
    t.qualifiedName = to + t.qualifiedName.slice(from.length);
    const id = `t:${project.slice(2)}|${t.qualifiedName}`;
    ids.set(t.id, id);
    for (const x of m.members ?? []) {
      if (x.type !== t.id) continue;
      const was = x.id;
      if (x.id.startsWith(`m:${oldKey}`)) x.id = `m:${project.slice(2)}|${t.qualifiedName}.${x.id.slice(2 + oldKey.length)}`;
      memberIds.set(was, x.id);
      x.type = id;
    }
    t.id = id;
  }
  for (const e of m.edges) {
    e.from = ids.get(e.from) ?? e.from;
    e.to = ids.get(e.to) ?? e.to;
  }
  for (const t of m.types) if (t.outer) t.outer = ids.get(t.outer) ?? t.outer;
  for (const e of m.memberEdges ?? []) {
    e.from = memberIds.get(e.from) ?? e.from;
    e.to = memberIds.get(e.to) ?? e.to;
  }
  return m;
}

function renameProject(model: Model, from: string, to: string): Model {
  const m = structuredClone(model);
  const ids = new Map<string, string>();
  const memberIds = new Map<string, string>();
  const p = m.projects.find((x) => x.id === from)!;
  p.id = to;
  p.name = to.slice(2);
  for (const t of m.types) {
    if (t.project !== from) continue;
    t.project = to;
    const id = `t:${to.slice(2)}|${t.qualifiedName}`;
    ids.set(t.id, id);
    for (const x of m.members ?? []) if (x.type === t.id) {
      const was = x.id;
      x.id = x.id.replace(`m:${from.slice(2)}|`, `m:${to.slice(2)}|`);
      memberIds.set(was, x.id);
      x.type = id;
    }
    t.id = id;
  }
  for (const e of m.edges) {
    e.from = ids.get(e.from) ?? e.from;
    e.to = ids.get(e.to) ?? e.to;
  }
  for (const t of m.types) if (t.outer) t.outer = ids.get(t.outer) ?? t.outer;
  for (const e of m.memberEdges ?? []) {
    e.from = memberIds.get(e.from) ?? e.from;
    e.to = memberIds.get(e.to) ?? e.to;
  }
  for (const x of m.projects) if (x.friends) x.friends = x.friends.map((f) => (f === from ? to : f));
  return m;
}

async function opened() {
  const ws = shopWorkspace();
  const app = new CodeCivitasServer({ home: ws.home, openBrowser: false, ackTimeoutMs: 1500, pollMs: 30 });
  cleanup.push(() => app.close());
  const modelPath = app.modelPathFor(ws.slnPath);
  mkdirSync(dirname(modelPath), { recursive: true });
  writeFileSync(modelPath, JSON.stringify(ws.model));
  const r = await app.open(ws.slnPath);
  await waitFor(() => app.hub.modelStore !== null);
  const v = await FakeView.connect(r.url);
  cleanup.push(() => v.close());
  await v.next("city", (m) => m.city.stage === "full");
  const write = async (model: Model) => {
    const before = app.hub.modelStore;
    model.source.solution = before!.model.source.solution;
    writeFileSync(modelPath, JSON.stringify(model));
    await waitFor(() => app.hub.modelStore !== before && app.hub.modelStore?.model !== before?.model).catch((e) => {
      throw new Error(`${(e as Error).message}: ${JSON.stringify(app.hub.status)}`);
    });
    return app.hub.modelStore!;
  };
  let n = 0;
  const ask = async (m: Record<string, unknown>) => (await v.request({ ...m, requestId: `z${++n}` } as never)) as ServerMessage;
  /** The newest city once more than `seen` came. */
  const nextCity = async (seen: number) => {
    await waitFor(() => v.messages.filter((x) => x.type === "city").length > seen);
    return v.messages.filter((x) => x.type === "city").pop() as Extract<ServerMessage, { type: "city" }>;
  };
  const cities = () => v.messages.filter((x) => x.type === "city").length;
  return { app, v, write, ask, nextCity, cities };
}

describe("districts and cities follow their types in the server", () => {
  it("keeps a renamed namespace with its buildings on its lot, moves its ring and the selection along", { timeout: 15000 }, async () => {
    const { app, write, nextCity, cities } = await opened();
    const before = app.hub.modelStore!;
    app.zone([{ target: BILLING, ring: "core" }], { by: "user" });
    await app.show({ select: [SERVICE, INVOICE] });
    expect(app.hub.scene.select).toEqual([SERVICE, INVOICE]);
    const oldCity = app.hub.modelStore!.city;
    const oldPlan = app.hub.modelStore!.plan;

    const seen = cities();
    const store = await write(renameNamespace(shopModel(), "p:Shop.Core", "Shop.Billing", "Shop.Invoicing"));
    const INVOICING = "~n:p:Shop.Core|Shop.Invoicing";
    const NEW_SERVICE = "t:Shop.Core|Shop.Invoicing.InvoiceService";
    // The rectangles in the plan and in the city: the district and every building stand where they stood.
    expect(rectIn(store.plan, INVOICING)).toEqual(rectIn(oldPlan, BILLING));
    expect(lotOf(store.city, INVOICING)).toEqual(lotOf(oldCity, BILLING));
    for (const t of before.model.types.filter((x) => x.ns === "Shop.Billing")) {
      expect(lotOf(store.city, t.id.replace("Shop.Billing.", "Shop.Invoicing."))).toEqual(lotOf(oldCity, t.id));
    }
    expect(lotOf(store.city, TAX)).toEqual(lotOf(oldCity, TAX));
    expect(store.layout).toMatchObject({ planUsed: true, placed: 0, moved: 0 });
    expect(nodeOf(store.city, BILLING)).toBe(-1);

    // The selection followed the sure match in the hub and in the city message (the window gets the pairs, the shown
    // ones first); the weak match of Invoice moved its lot, but leaves the selection.
    const city = await nextCity(seen);
    expect(city.follow?.[0]).toEqual([SERVICE, NEW_SERVICE]);
    expect(city.follow?.some(([from]) => from === INVOICE)).toBe(false);
    expect(app.hub.scene.select).toEqual([NEW_SERVICE]);
    expect(lotOf(decodeCity(city.city), INVOICING)).toEqual(lotOf(oldCity, BILLING));

    // The ring follows a sure district; look says the district followed.
    const pair = app.changes!.comparison.districts!.find((d) => d.before === BILLING)!;
    expect(pair).toMatchObject({ after: INVOICING });
    // Most of its types matched on weak evidence (no members in the shop): the lot follows, the ring stays.
    expect(pair.sure).toBe(false);
    expect(app.zoning!.get(BILLING)).toMatchObject({ user: { ring: "core" } });
    expect(app.zoning!.get(INVOICING)).toBeUndefined();
    const look = (await app.look()).text;
    expect(look).toContain("1 district followed its types: Shop.Billing → Shop.Invoicing.");
    expect(look).toMatch(/Carried over to the new names: \d+ lots?, 1 district/);
  });

  it("gives a scene still waiting for its confirmation the new IDs, so a late confirmation does not bring back the old", { timeout: 15000 }, async () => {
    const { app, v, write } = await opened();
    v.autoAck = () => null;
    const pending = app.hub.show({ select: [SERVICE] });
    const sent = await v.next("scene", (m) => m.origin === "llm" && (m.scene.select ?? []).includes(SERVICE));
    await write(renameNamespace(shopModel(), "p:Shop.Core", "Shop.Billing", "Shop.Invoicing"));
    const NEW_SERVICE = "t:Shop.Core|Shop.Invoicing.InvoiceService";
    v.send({ type: "scene.ack", seq: sent.seq, report: { status: "applied", focus: [], visible: { buildings: 1, dimmed: 0, incoming: 0, outgoing: 0 }, durationMs: 1 } });
    await pending;
    expect(app.hub.scene.select).toEqual([NEW_SERVICE]);
  });

  it("keeps a renamed project on its lot with its districts, and the selection follows", async () => {
    const { app, write, nextCity, cities } = await opened();
    await app.show({ select: [SERVICE, BILLING, "p:Shop.Core"] });
    const oldCity = app.hub.modelStore!.city;
    const seen = cities();
    const store = await write(renameProject(shopModel(), "p:Shop.Core", "p:Shop.Kernel"));
    expect(lotOf(store.city, "p:Shop.Kernel")).toEqual(lotOf(oldCity, "p:Shop.Core"));
    expect(lotOf(store.city, "~n:p:Shop.Kernel|Shop.Billing")).toEqual(lotOf(oldCity, BILLING));
    expect(lotOf(store.city, "~n:p:Shop.Kernel|Shop.Tax")).toEqual(lotOf(oldCity, TAX));
    expect(lotOf(store.city, "t:Shop.Kernel|Shop.Billing.InvoiceService")).toEqual(lotOf(oldCity, SERVICE));
    expect(lotOf(store.city, "t:Shop.Kernel|Shop.Tax.RateProvider<TRegion>")).toEqual(lotOf(oldCity, RATES));
    expect(store.layout).toMatchObject({ placed: 0, moved: 0 });
    const city = await nextCity(seen);
    expect(city.follow).toEqual(expect.arrayContaining([["p:Shop.Core", "p:Shop.Kernel"]]));
    expect(app.hub.scene.select.sort()).toEqual(["p:Shop.Kernel", "t:Shop.Kernel|Shop.Billing.InvoiceService", "~n:p:Shop.Kernel|Shop.Billing"].sort());
  });

  it("clears a selection whose type went, and sends no pairs for a model without renames", async () => {
    const { app, write, nextCity, cities } = await opened();
    await app.show({ select: [INVOICE] });
    let seen = cities();
    const same = shopModel();
    same.source.analyzedAt = "2026-11-26T10:00:00Z";
    await write(same);
    let city = await nextCity(seen);
    expect(city.follow).toBeUndefined();
    expect(app.hub.scene.select).toEqual([INVOICE]);
    seen = cities();
    const fewer = shopModel();
    fewer.types = fewer.types.filter((t) => t.id !== INVOICE);
    fewer.edges = fewer.edges.filter((e) => e.from !== INVOICE && e.to !== INVOICE);
    fewer.members = (fewer.members ?? []).filter((m) => m.type !== INVOICE);
    await write(fewer);
    city = await nextCity(seen);
    expect(app.hub.scene.select).toEqual([]);
  });

  it("counts a region that followed its renamed solution folder as a region, not as a city", { timeout: 15000 }, async () => {
    const { app, write } = await opened();
    const inFolder = (folder: string) => {
      const m = shopModel();
      for (const p of m.projects) p.folder = folder;
      m.source.analyzedAt = new Date().toISOString();
      return m;
    };
    let store = await write(inFolder("src"));
    const region = lotOf(store.city, "~r:src");
    store = await write(inFolder("code"));
    const look = (await app.look()).text;
    expect(look).toMatch(/Carried over to the new names: [^\n]*1 region\./);
    expect(look).not.toMatch(/Carried over to the new names: [^\n]*cit(y|ies)/);
    // The region keeps its lot: the re-layout ran for it alone.
    await waitFor(() => nodeOf(app.hub.modelStore!.city, "~r:code") >= 0);
    expect(lotOf(app.hub.modelStore!.city, "~r:code")).toEqual(region);
  });

  it("takes members of a renamed type along", () => {
    const after = renameNamespace(shopModel(), "p:Shop.Core", "Shop.Billing", "Shop.Invoicing");
    const f = idFollow(compareModels(shopModel(), after));
    const member = shopModel().members!.find((m) => m.type.startsWith("t:Shop.Core|Shop.Billing."));
    expect(member).toBeDefined();
    if (member) expect(f.next(member.id)).toBe(after.members!.find((m) => m.name === member.name && m.type.includes("Shop.Invoicing"))!.id);
    expect(f.next("t:Nowhere|X")).toBeUndefined();
  });
});

describe("rings of districts follow sure districts only", () => {
  it("moves a ring to the new key, lets a stale entry under it give way, and leaves the rest", () => {
    const dir = mkdtempSync(join(tmpdir(), "codecivitas-rings-"));
    const zoning = ZoningStore.open(dir, join(dir, "Shop.sln"));
    const A = "~n:p:Shop.Core|Shop.A";
    const B = "~n:p:Shop.Core|Shop.B";
    const C = "~n:p:Shop.Core|Shop.C";
    for (const [id, ring] of [[A, "core"], [B, "edge"], [C, "middle"]] as const) zoning.set({ id, name: id.slice(id.indexOf("|") + 1), kind: "district" }, { by: "user" }, { ring });
    expect(zoning.followDistricts(() => undefined)).toBe(0);
    expect(zoning.followDistricts((id) => (id === A ? B : undefined))).toBe(1);
    expect(zoning.get(B)).toMatchObject({ name: "Shop.B", user: { ring: "core" } });
    expect(zoning.get(A)).toBeUndefined();
    expect(zoning.get(C)).toMatchObject({ user: { ring: "middle" } });
    expect(ZoningStore.open(dir, join(dir, "Shop.sln")).get(B)).toMatchObject({ user: { ring: "core" } });
  });
});

describe("moving a building to a free lot", () => {
  it("lists free lots, moves there, undoes, swaps onto the same footprint and refuses the border and the outside", async () => {
    const { app, ask, nextCity, cities } = await opened();
    const store = app.hub.modelStore!;
    const free = (await ask({ type: "lots.free", id: SERVICE })) as Extract<ServerMessage, { type: "lots" }>;
    expect(free).toMatchObject({ type: "lots", free: { id: SERVICE, district: BILLING } });
    expect(free.free.lot).toEqual({ x: lotOf(store.city, SERVICE)[0], z: lotOf(store.city, SERVICE)[1], w: lotOf(store.city, SERVICE)[2], d: lotOf(store.city, SERVICE)[3] });
    expect(free.free.lots.length).toBeGreaterThan(0);
    const target = free.free.lots[0]!;

    let seen = cities();
    const done = (await ask({ type: "lots.move", id: SERVICE, x: target.x, z: target.z })) as Extract<ServerMessage, { type: "zoning" }>;
    expect(done).toMatchObject({ type: "zoning", moved: { id: SERVICE, x: target.x, z: target.z, from: { x: free.free.lot.x, z: free.free.lot.z } } });
    let city = decodeCity((await nextCity(seen)).city);
    expect(lotOf(city, SERVICE).slice(0, 2)).toEqual([target.x, target.z]);
    expect(lotOf(city, INVOICE)).toEqual(lotOf(store.city, INVOICE));
    // Undo: back to the corner it left.
    seen = cities();
    await ask({ type: "lots.move", id: SERVICE, x: done.moved!.from.x, z: done.moved!.from.z });
    city = decodeCity((await nextCity(seen)).city);
    expect(lotOf(city, SERVICE)).toEqual(lotOf(store.city, SERVICE));

    const rates = lotOf(store.city, RATES);
    expect(await ask({ type: "lots.move", id: SERVICE, x: rates[0], z: rates[1] })).toMatchObject({ type: "error", code: "other-district" });
    expect(await ask({ type: "lots.move", id: SERVICE, x: -9999, z: -9999 })).toMatchObject({ type: "error", code: "bad-move" });
    expect(await ask({ type: "lots.move", id: SERVICE, x: "a", z: 0 })).toMatchObject({ type: "error", code: "bad-move" });
    expect(await ask({ type: "lots.free", id: BILLING })).toMatchObject({ type: "error", code: "bad-move" });
    // Onto a building of the same footprint in the district: a swap.
    const plan = app.hub.modelStore!.plan;
    let pair: [string, string] | null = null;
    for (let i = 0; i < plan.ids.length && !pair; i++) {
      if (!plan.ids[i]!.startsWith("t:")) continue;
      const k = plan.ids.findIndex((id, j) => j !== i && id.startsWith("t:") && plan.parents[j] === plan.parents[i] && plan.rects[j * 4 + 2] === plan.rects[i * 4 + 2]);
      if (k >= 0) pair = [plan.ids[i]!, plan.ids[k]!];
    }
    expect(pair).not.toBeNull();
    const [a, b] = pair!;
    const at = lotOf(app.hub.modelStore!.city, b);
    expect(await ask({ type: "lots.move", id: a, x: at[0], z: at[1] })).toMatchObject({ type: "zoning", swapped: [a, b] });
  });
});

describe("following renamed namespaces and projects at random", () => {
  it("keeps every renamed district and its buildings on their rectangles, and never gives a lot twice", { timeout: 120_000 }, () => {
    let districtsKept = 0;
    let buildingsKept = 0;
    for (let seed = 1; seed <= 16; seed++) {
      const base = generateModel({ types: 800, seed });
      const old = buildCity(base);
      const plan = old.plan;
      // A district with at least three buildings of its own, chosen by the seed.
      const districts = plan.ids
        .map((id, i) => ({ id, i }))
        .filter(({ id, i }) => id.startsWith("~n:") && plan.parents.filter((p, k) => p === i && plan.ids[k]!.startsWith("t:")).length >= 3);
      const pick = districts[(seed * 7919) % districts.length]!;
      const project = pick.id.slice(3, pick.id.indexOf("|"));
      const ns = pick.id.slice(pick.id.indexOf("|") + 1);
      const variant = seed % 4;
      let after: Model;
      const from = pick.id;
      let to: string;
      if (variant === 1) {
        after = renameProject(base, project, `${project}Renamed`);
        to = `~n:${project}Renamed|${ns}`;
      } else {
        const renamedNs = `${ns}Renamed${seed}`;
        after = renameNamespace(base, project, ns, renamedNs);
        to = `~n:${project}|${renamedNs}`;
        if (variant === 2) {
          // A new namespace under the old name: it must not inherit the old lot.
          const donor = after.types.find((t) => t.project === project && t.ns === renamedNs && !t.outer)!;
          after.types.push({ ...structuredClone(donor), id: `t:${project.slice(2)}|${ns}.Newcomer`, ns, name: "Newcomer", qualifiedName: `${ns}.Newcomer`, files: [{ path: "elsewhere/Newcomer.cs", start: 1, end: 30 }] });
        }
        if (variant === 3) after = mutate(after, seed, 10).model;
      }
      const c = compareModels(base, after);
      const followed = followPlan(plan, comparisonIndex(c));
      expect(new Set(followed.ids).size, `seed ${seed}`).toBe(followed.ids.length);
      const now = buildCity(after, { plan: followed });
      expect(checkCity(now.city).filter((i) => i.level === "error"), `seed ${seed}`).toEqual([]);
      const pair = c.districts!.find((d) => d.before === from);
      expect(pair?.after, `seed ${seed} ${from}`).toBe(to);
      const i = plan.ids.indexOf(from);
      const j = now.plan.ids.indexOf(to);
      if (j < 0) continue; // The new hierarchy merged it into another district (a chain with one child).
      const parentOld = plan.ids[plan.parents[i]!]!;
      const parentNew = now.plan.ids[now.plan.parents[j]!]!;
      if (comparisonIndex(c).groupAfterOf(parentOld) !== parentNew) continue;
      expect(now.plan.rects.slice(j * 4, j * 4 + 4), `seed ${seed} ${from}`).toEqual(plan.rects.slice(i * 4, i * 4 + 4));
      districtsKept++;
      if (variant === 2) expect(now.plan.ids.indexOf(from), `seed ${seed}`).not.toBe(-1);
      // Its buildings, where nothing about their size changed and the field stayed.
      const fieldOf = (p: CityPlan, n: number) => {
        for (let f = 0; f < p.fields.length; f += 5) if (p.fields[f] === n) return p.fields.slice(f + 1, f + 5).join(",");
        return "";
      };
      if (fieldOf(plan, i) !== fieldOf(now.plan, j) || variant === 3) continue;
      for (const p of c.types.matched) {
        if (p.changes.loc || p.changes.members || p.before === p.after) continue;
        const bi = plan.ids.indexOf(p.before);
        if (bi < 0 || plan.parents[bi] !== i) continue;
        const bj = now.plan.ids.indexOf(p.after);
        expect(now.plan.parents[bj], `seed ${seed} ${p.after}`).toBe(j);
        expect(now.plan.rects.slice(bj * 4, bj * 4 + 4), `seed ${seed} ${p.after}`).toEqual(plan.rects.slice(bi * 4, bi * 4 + 4));
        buildingsKept++;
      }
    }
    expect(districtsKept).toBeGreaterThan(10);
    expect(buildingsKept).toBeGreaterThan(30);
  });
});
