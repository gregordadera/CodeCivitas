/**
 * Where the zoning plan comes from: the comparison of the own plan with the repository's, adopting the repository's
 * (the own one set aside in the home), bringing the set-aside one back, two CodeCivitas on one home, and the server
 * that shows the repository's plan in the city after the window adopted it.
 */

import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { BuildingForm, decodeCity, type CityPackage, type ServerMessage, type ZoningOrigin } from "@codecivitas/core";
import { CodeCivitasServer } from "../src/app.js";
import { HomeFile } from "../src/home-file.js";
import { reasonOf } from "../src/refusal.js";
import { repositoryZoningReader, repositoryZoningSeed, writeZoningFile, zoningFileOf, zoningFileText } from "../src/zoning-file.js";
import { planKey, samePlan, setAsidePathOf } from "../src/zoning-origin.js";
import { zoningLook, zoningOriginLook } from "../src/zoning-look.js";
import { readSetAside, readSetAsides, zoningPathFor, ZoningStore, type ZoningEntry } from "../src/zoning.js";
import { FakeView, shopWorkspace } from "./fixtures.js";

/** Makes the rename of a staged set-aside file fail, as Windows may refuse it while a scanner holds the file. */
const renames = vi.hoisted(() => ({ fail: false }));
vi.mock("../src/home-file.js", async (original) => {
  const real = await original<typeof import("../src/home-file.js")>();
  return {
    ...real,
    renameWithRetries: (from: string, to: string) => {
      if (renames.fail && to.endsWith(".set-aside.json")) throw Object.assign(new Error("the file is busy"), { code: "EBUSY" });
      return real.renameWithRetries(from, to);
    },
  };
});
afterEach(() => {
  renames.fail = false;
});

const SERVICE = "t:Shop.Core|Shop.Billing.InvoiceService";
const RATES = "t:Shop.Core|Shop.Tax.RateProvider<TRegion>";
const BILLING = "~n:p:Shop.Core|Shop.Billing";
const TAX = "~n:p:Shop.Core|Shop.Tax";
const AT = "2026-12-03T10:00:00.000Z";

/** The plan the repository brings: both districts, the service a post office, the rates provider kept by the rules. */
function repoEntries(): ZoningEntry[] {
  return [
    { target: BILLING, name: "Shop.Billing", kind: "district", agent: { ring: "core", reason: "the heart of the shop", agent: "Claude", at: AT } },
    { target: TAX, name: "Shop.Tax", kind: "district", agent: { ring: "edge", reason: "asks the tax office", agent: "Claude", at: AT } },
    { target: SERVICE, name: "Shop.Billing.InvoiceService", kind: "class", user: { form: "post", reason: "sends the invoices", at: AT } },
    { target: RATES, name: "Shop.Tax.RateProvider<TRegion>", kind: "class", agent: { keep: true, reason: "the rule is right", agent: "Claude", at: AT } },
  ];
}

const target = (id: string, name: string) => ({ id, name, kind: "class" as const });
const serviceTarget = target(SERVICE, "Shop.Billing.InvoiceService");
const ratesTarget = target(RATES, "Shop.Tax.RateProvider<TRegion>");

/** A shop with the repository's plan beside the solution. */
function workspace() {
  const ws = shopWorkspace();
  writeZoningFile(ws.dir, zoningFileText(repoEntries(), "Shop").text);
  return ws;
}

const open = (home: string, sln: string, log?: (line: string) => void) =>
  ZoningStore.open(home, sln, { seed: repositoryZoningSeed(sln, log), repository: repositoryZoningReader(sln) });

const homeFile = (home: string, sln: string) => JSON.parse(readFileSync(zoningPathFor(home, sln), "utf8")) as { from?: string; entries: ZoningEntry[] };
const refusal = (call: () => unknown) => {
  try {
    call();
  } catch (e) {
    return { message: (e as Error).message, ...reasonOf(e) };
  }
  throw new Error("no refusal");
};
/** Temporary files left beside the zoning in the home. */
const leftovers = (home: string) => readdirSync(join(home, "zoning")).filter((f) => f.endsWith(".tmp"));

describe("same or another plan", () => {
  it("compares what decides the city, not reasons, times, names or lost entries", () => {
    const a = repoEntries();
    const b = repoEntries().reverse().map((e) => ({
      ...e,
      name: `${e.name} (renamed)`,
      ...(e.user ? { user: { ...e.user, reason: "another reason", at: "2027-01-01T00:00:00.000Z" } } : {}),
      ...(e.agent ? { agent: { ...e.agent, reason: undefined, agent: "Codex", at: "2027-01-01T00:00:00.000Z" } } : {}),
    })) as ZoningEntry[];
    expect(samePlan(a, b)).toBe(true);
    // An entry of a type that went (`lost`) is not in a repository: it does not count.
    expect(samePlan([...a, { target: "t:Shop.Core|Gone", name: "Gone", kind: "class", user: { form: "fire", at: AT }, lost: true }], a)).toBe(true);
    // Each of these is another plan.
    const changed: ((e: ZoningEntry[]) => void)[] = [
      (e) => (e[2]!.user!.form = "police"),
      (e) => (e[2]!.user!.place = "square"),
      (e) => (e[0]!.agent!.ring = "middle"),
      (e) => delete e[3]!.agent!.keep,
      (e) => {
        e[2]!.agent = { form: "fire", at: AT };
      },
      (e) => {
        e[3]!.user = { ...e[3]!.agent!, at: AT };
        delete e[3]!.agent;
      },
      (e) => e.pop(),
      (e) => (e[2]!.kind = "record"),
    ];
    for (const change of changed) {
      const c = repoEntries();
      change(c);
      expect(samePlan(c, a), String(change)).toBe(false);
    }
    expect(planKey([])).toBe("");
  });
});

describe("the store: adopt the repository's plan and bring the own one back", () => {
  it("says where the plan comes from and whether the repository's differs", () => {
    const ws = workspace();
    const z = open(ws.home, ws.slnPath);
    // A clone: the repository's plan, nothing set aside.
    expect(z.origin()).toEqual({ plan: "repository", repositoryEntries: 4 });
    // The first change makes it the user's own: the same as the repository's but for that change.
    z.set(serviceTarget, { by: "user" }, { form: "police" });
    expect(z.origin()).toEqual({ plan: "own", repositoryEntries: 4, differs: true });
    // Back to what the repository says (other reason, other time): the same plan.
    z.set(serviceTarget, { by: "user" }, { form: "post", reason: "my own words" });
    expect(z.origin()).toEqual({ plan: "own", repositoryEntries: 4 });
    // No repository plan and nothing set aside: nothing to say.
    const bare = shopWorkspace();
    const own = open(bare.home, bare.slnPath);
    own.set(serviceTarget, { by: "user" }, { form: "fire" });
    expect(own.origin()).toBeNull();
    expect(ZoningStore.open(bare.home, bare.slnPath).origin()).toBeNull();
  });

  it("adopts: the own plan goes aside, the city follows the repository, the first change makes it own again", () => {
    const ws = workspace();
    const z = open(ws.home, ws.slnPath);
    z.set(serviceTarget, { by: "user" }, { form: "fire", reason: "mine" });
    z.set(ratesTarget, { by: "user" }, { form: "customs" });
    const mine = z.list();
    const adopted = z.adoptRepository(new Date("2026-12-07T14:05:00.000Z"));
    expect(adopted).toEqual({ entries: 4, setAside: 4 });
    // The home says it follows the repository (with a copy for an older CodeCivitas); the own plan lies beside it.
    expect(homeFile(ws.home, ws.slnPath)).toMatchObject({ from: "repository" });
    expect(samePlan(homeFile(ws.home, ws.slnPath).entries, repoEntries())).toBe(true);
    expect(readSetAside(setAsidePathOf(zoningPathFor(ws.home, ws.slnPath)))).toEqual({ at: "2026-12-07T14:05:00.000Z", entries: mine });
    expect(z.fromRepository).toBe(true);
    expect(samePlan(z.list(), repoEntries())).toBe(true);
    expect(z.origin()).toEqual({ plan: "repository", repositoryEntries: 4, setAside: { at: "2026-12-07T14:05:00.000Z", entries: 4 } });
    // Opened again (another start, another process): it still follows the repository.
    const again = open(ws.home, ws.slnPath);
    expect(again.fromRepository).toBe(true);
    expect(samePlan(again.list(), repoEntries())).toBe(true);
    // The export reads the home without the repository: there is no plan of the user's to export.
    expect(ZoningStore.open(ws.home, ws.slnPath).size).toBe(0);
    // Following renamed types writes nothing while it follows the repository.
    z.follow([]);
    expect(homeFile(ws.home, ws.slnPath).from).toBe("repository");
    // The first change: the repository's plan with that change is the user's own; the set-aside plan stays.
    z.set(ratesTarget, { by: "user" }, { form: "police" });
    const file = homeFile(ws.home, ws.slnPath);
    expect(file.from).toBeUndefined();
    expect(file.entries).toHaveLength(4);
    expect(z.origin()).toMatchObject({ plan: "own", differs: true, setAside: { entries: 4 } });
    expect(leftovers(ws.home)).toEqual([]);
  });

  it("brings the set-aside plan back; an own plan made since goes aside in its place, so nothing is lost", () => {
    const ws = workspace();
    const z = open(ws.home, ws.slnPath);
    z.set(serviceTarget, { by: "user" }, { form: "fire" });
    const mine = planKey(z.list());
    z.adoptRepository();
    // Straight back: the own plan is the home's again, nothing is set aside any more.
    expect(z.bringBack()).toEqual({ entries: 4, setAside: null });
    expect(planKey(z.list())).toBe(mine);
    expect(homeFile(ws.home, ws.slnPath).from).toBeUndefined();
    expect(existsSync(setAsidePathOf(z.path))).toBe(false);
    expect(z.origin()).toEqual({ plan: "own", repositoryEntries: 4, differs: true });

    // Adopted, changed, back: the two own plans change places.
    z.adoptRepository();
    z.set(ratesTarget, { by: "user" }, { form: "police" });
    const since = planKey(z.list());
    expect(z.bringBack()).toEqual({ entries: 4, setAside: 4 });
    expect(planKey(z.list())).toBe(mine);
    expect(planKey(readSetAside(setAsidePathOf(z.path))!.entries)).toBe(since);
    expect(z.bringBack()).toEqual({ entries: 4, setAside: 4 });
    expect(planKey(z.list())).toBe(since);
    expect(planKey(readSetAside(setAsidePathOf(z.path))!.entries)).toBe(mine);
    expect(leftovers(ws.home)).toEqual([]);
  });

  it("refuses what it cannot do, and changes nothing then", () => {
    const ws = workspace();
    const z = open(ws.home, ws.slnPath);
    expect(refusal(() => z.adoptRepository())).toEqual({ message: "The city follows the zoning of the repository already.", reason: "zoning-no-repository-plan" });
    expect(refusal(() => z.bringBack())).toEqual({ message: "No zoning of yours is set aside.", reason: "zoning-nothing-set-aside" });
    expect(existsSync(zoningPathFor(ws.home, ws.slnPath))).toBe(false);
    // No plan in the repository.
    const bare = shopWorkspace();
    const own = open(bare.home, bare.slnPath);
    own.set(serviceTarget, { by: "user" }, { form: "fire" });
    expect(refusal(() => own.adoptRepository())).toMatchObject({ reason: "zoning-no-repository-plan" });
    expect(homeFile(bare.home, bare.slnPath).from).toBeUndefined();
    expect(existsSync(setAsidePathOf(own.path))).toBe(false);
  });

  /** An own plan (fire station), adopted, then changed (police): the set-aside plan and the one made since differ. */
  function changedSinceAdoption() {
    const ws = workspace();
    const z = open(ws.home, ws.slnPath);
    z.set(serviceTarget, { by: "user" }, { form: "fire" });
    const first = planKey(z.list());
    z.adoptRepository(new Date("2026-12-07T10:00:00.000Z"));
    z.set(ratesTarget, { by: "user" }, { form: "police" });
    return { ws, z, first, since: planKey(z.list()) };
  }
  const asideKey = (z: ZoningStore) => planKey(readSetAside(setAsidePathOf(z.path))!.entries);
  const homeKey = (z: ZoningStore) => planKey(homeFile(dirname(dirname(z.path)), z.solution).entries);

  it("loses no plan when the zoning file cannot be written", () => {
    const { ws, z, first, since } = changedSinceAdoption();
    const homeBefore = readFileSync(z.path, "utf8");
    const write = vi.spyOn(HomeFile.prototype, "write").mockImplementation(() => {
      throw new Error("the disk is full");
    });
    try {
      // Back: nothing changes.
      expect(() => z.bringBack()).toThrow("the disk is full");
      expect(asideKey(z)).toBe(first);
      // Adopt: the own plan is set aside before the zoning file would say "follow the repository", so it is in both.
      expect(() => z.adoptRepository()).toThrow("the disk is full");
    } finally {
      write.mockRestore();
    }
    expect(asideKey(z)).toBe(since);
    expect(readFileSync(z.path, "utf8")).toBe(homeBefore);
    expect(planKey(z.list())).toBe(since);
    expect(z.fromRepository).toBe(false);
    expect(leftovers(ws.home)).toEqual([]);
  });

  it("loses no plan when the set-aside file cannot be replaced", () => {
    const { ws, z, first, since } = changedSinceAdoption();
    renames.fail = true;
    // Adopt: nothing changes; the zoning file still holds the own plan.
    expect(() => z.adoptRepository()).toThrow("the file is busy");
    expect(homeFile(ws.home, ws.slnPath).from).toBeUndefined();
    expect(homeKey(z)).toBe(since);
    expect(asideKey(z)).toBe(first);
    // Back: the plan made since would be in a temporary file only; the zoning file gets it back.
    expect(() => z.bringBack()).toThrow("the file is busy");
    expect(homeKey(z)).toBe(since);
    expect(asideKey(z)).toBe(first);
    expect(planKey(z.list())).toBe(since);
    expect(leftovers(ws.home)).toEqual([]);
    // Once the file can be replaced, both work.
    renames.fail = false;
    z.bringBack();
    expect(homeKey(z)).toBe(first);
    expect(asideKey(z)).toBe(since);
  });

  it("keeps the plan set aside before when the own plan is empty or the repository's", () => {
    const { z, first } = changedSinceAdoption();
    // The own plan made since is the repository's again: adopting sets nothing aside.
    z.set(ratesTarget, { by: "user" }, { clear: ["form"] });
    expect(samePlan(z.list(), repoEntries())).toBe(true);
    expect(z.adoptRepository()).toEqual({ entries: 4, setAside: 4 });
    expect(asideKey(z)).toBe(first);
    // An empty own plan (all taken away): neither.
    z.set(ratesTarget, { by: "user" }, { form: "police" });
    for (const e of z.list()) z.remove(e.target);
    expect(z.size).toBe(0);
    z.adoptRepository();
    expect(asideKey(z)).toBe(first);
  });

  it("never takes a change of the repository's file on its own: it names it, applies it on request or puts it off", () => {
    const ws = shopWorkspace();
    const z = open(ws.home, ws.slnPath);
    expect(z.size).toBe(0);
    const at = new Date("2026-12-09T18:00:00.000Z");
    // A pull brings a zoning: the city keeps what it has, the origin asks.
    writeZoningFile(ws.dir, zoningFileText(repoEntries(), "Shop").text);
    expect(z.repositoryNews(at)).toBe(true);
    expect(z.size).toBe(0);
    expect(z.origin()).toEqual({ plan: "own", repositoryEntries: 4, differs: true, repositoryChanged: at.toISOString() });
    // Heard once: asking again without a change of the file is no news.
    expect(z.repositoryNews(at)).toBe(false);
    // Applied: the clone's state, the repository's plan in memory, nothing in the home (there was nothing of the user's).
    expect(z.adoptRepository()).toEqual({ entries: 4, setAside: null });
    expect(z.size).toBe(4);
    expect(existsSync(zoningPathFor(ws.home, ws.slnPath))).toBe(false);
    expect(z.origin()).toEqual({ plan: "repository", repositoryEntries: 4 });
    // Another pull changes it while the city follows the repository: still not taken on its own.
    writeZoningFile(ws.dir, zoningFileText(repoEntries().slice(0, 3), "Shop").text);
    z.repositoryNews(at);
    expect(z.size).toBe(4);
    expect(z.origin()).toEqual({ plan: "repository", repositoryEntries: 3, differs: true, repositoryChanged: at.toISOString() });
    // Not now: the question goes, the city stays; the build mode still offers it (differs).
    expect(z.laterRepository()).toBe(true);
    expect(z.origin()).toEqual({ plan: "repository", repositoryEntries: 3, differs: true });
    expect(z.laterRepository()).toBe(false);
    // Applied later from the build mode: the changed plan, nothing set aside.
    expect(z.adoptRepository()).toEqual({ entries: 3, setAside: null });
    expect(z.size).toBe(3);
    expect(refusal(() => z.adoptRepository())).toMatchObject({ reason: "zoning-no-repository-plan" });
    // An own plan: a change of the file asks too, and applying it sets the own plan aside.
    z.set(serviceTarget, { by: "user" }, { form: "fire" });
    writeZoningFile(ws.dir, zoningFileText(repoEntries(), "Shop").text);
    z.repositoryNews(at);
    expect(z.size).toBe(3);
    expect(z.origin()).toMatchObject({ plan: "own", repositoryEntries: 4, differs: true, repositoryChanged: at.toISOString() });
    expect(z.adoptRepository()).toEqual({ entries: 4, setAside: 3 });
    expect(z.origin()).toMatchObject({ plan: "repository", repositoryEntries: 4, setAside: { entries: 3 } });
    expect(z.origin()!.repositoryChanged).toBeUndefined();
  });

  it("asks nothing for a change that decides the city as before, or that brings what the city follows", () => {
    const ws = workspace();
    const z = open(ws.home, ws.slnPath);
    // Other reasons and times only: the same plan, no question.
    writeZoningFile(ws.dir, zoningFileText(repoEntries().map((e) => (e.user ? { ...e, user: { ...e.user, reason: "said otherwise", at: "2026-12-09T09:00:00.000Z" } } : e)), "Shop").text);
    expect(z.repositoryNews()).toBe(true);
    expect(z.origin()).toEqual({ plan: "repository", repositoryEntries: 4 });
    // The own plan, shared by someone else: the file now brings what the city follows.
    z.set(serviceTarget, { by: "user" }, { form: "fire" });
    const mine = z.list();
    writeZoningFile(ws.dir, zoningFileText(mine, "Shop").text);
    z.repositoryNews();
    expect(z.origin()).toEqual({ plan: "own", repositoryEntries: 4 });
    // A file that goes or cannot be used: nothing to apply.
    writeZoningFile(ws.dir, "{ broken");
    z.repositoryNews();
    expect(z.origin()).toBeNull();
  });

  it("keeps the last five plans set aside, newest first with their times, and brings back any of them", () => {
    const ws = workspace();
    const z = open(ws.home, ws.slnPath);
    const forms = ["fire", "police", "customs", "warehouse", "hospital", "station"] as const;
    const times = forms.map((_, k) => new Date(Date.UTC(2026, 11, 1 + k, 9)));
    for (const [k, form] of forms.entries()) {
      z.set(serviceTarget, { by: "user" }, { form });
      z.adoptRepository(times[k]);
    }
    const aside = (z.origin()!);
    // Six adoptions, five kept: the first (fire) went.
    expect(aside.setAside).toEqual({ at: times[5]!.toISOString(), entries: 4 });
    expect(aside.earlier!.map((p) => p.at)).toEqual([times[4], times[3], times[2], times[1]].map((t) => t!.toISOString()));
    const formOf = (at: Date) => readSetAsides(setAsidePathOf(z.path)).find((p) => p.at === at.toISOString())!.entries.find((e) => e.target === SERVICE)!.user!.form;
    expect(formOf(times[1]!)).toBe("police");
    // An older CodeCivitas reads the newest.
    expect(readSetAside(setAsidePathOf(z.path))!.at).toBe(times[5]!.toISOString());
    // Back to one of the earlier ones (police): it leaves the list; the city followed the repository, nothing goes aside.
    expect(z.bringBack(times[1]!.toISOString())).toEqual({ entries: 4, setAside: 4 });
    expect(z.get(SERVICE)!.user!.form).toBe("police");
    expect(readSetAsides(setAsidePathOf(z.path)).map((p) => p.at)).toEqual([times[5], times[4], times[3], times[2]].map((t) => t!.toISOString()));
    // Back to another while the own plan stands: the own one goes aside as the newest, so five again.
    expect(z.bringBack(times[3]!.toISOString(), new Date("2026-12-09T10:00:00.000Z"))).toEqual({ entries: 4, setAside: 4 });
    expect(z.get(SERVICE)!.user!.form).toBe("warehouse");
    expect(readSetAsides(setAsidePathOf(z.path)).map((p) => p.at)).toEqual(["2026-12-09T10:00:00.000Z", ...[times[5], times[4], times[2]].map((t) => t!.toISOString())]);
    // A time not set aside is refused; nothing changes.
    expect(refusal(() => z.bringBack("2020-01-01T00:00:00.000Z"))).toMatchObject({ reason: "zoning-nothing-set-aside" });
    expect(z.get(SERVICE)!.user!.form).toBe("warehouse");
    // The same plan set aside again is kept once, as the newest.
    z.set(serviceTarget, { by: "user" }, { form: "station" });
    z.adoptRepository(new Date("2026-12-09T11:00:00.000Z"));
    const plans = readSetAsides(setAsidePathOf(z.path));
    expect(plans).toHaveLength(4);
    expect(plans[0]!.at).toBe("2026-12-09T11:00:00.000Z");
    expect(leftovers(ws.home)).toEqual([]);
  });

  it("two CodeCivitas on one home: the other one follows the repository too, and its next change starts from it", () => {
    const ws = workspace();
    const a = open(ws.home, ws.slnPath);
    a.set(serviceTarget, { by: "user" }, { form: "fire" });
    const b = open(ws.home, ws.slnPath);
    expect(b.get(SERVICE)!.user!.form).toBe("fire");
    a.adoptRepository();
    // B reads the home again before it answers: the repository's plan, not the own plan it held.
    expect(b.fromRepository).toBe(true);
    expect(b.get(SERVICE)!.user!.form).toBe("post");
    expect(b.origin()).toMatchObject({ plan: "repository", setAside: { entries: 4 } });
    // B's change starts from the repository's plan; the own plan set aside is not written back.
    b.set(ratesTarget, { by: "user" }, { form: "police" });
    expect(a.get(SERVICE)!.user!.form).toBe("post");
    expect(a.list()).toHaveLength(4);
    // A brings the own plan back; B sees it, and the plan B made is set aside.
    a.bringBack();
    expect(b.get(SERVICE)!.user!.form).toBe("fire");
    expect(b.get(RATES)!.user).toBeUndefined();
    expect(readSetAside(setAsidePathOf(a.path))!.entries.find((e) => e.target === RATES)!.user!.form).toBe("police");
  });

  it("reads the repository again only when its file changed", () => {
    const ws = workspace();
    const read = repositoryZoningReader(ws.slnPath)!;
    const first = read();
    expect(first).toHaveLength(4);
    expect(read()).toBe(first);
    const changed = repoEntries().slice(0, 3);
    writeFileSync(zoningFileOf(ws.dir), zoningFileText(changed, "Shop").text);
    expect(read()).toHaveLength(3);
    writeFileSync(zoningFileOf(ws.dir), "{ broken");
    expect(read()).toBeNull();
    expect(repositoryZoningReader(ws.modelPath)).toBeNull();
  });
});

describe("look", () => {
  it("says where the plan comes from in one line, and that only the user adopts or brings back", () => {
    expect(zoningOriginLook(null)).toBeNull();
    expect(zoningOriginLook({ plan: "own", repositoryEntries: 4 })).toBeNull();
    expect(zoningOriginLook({ plan: "repository", repositoryEntries: 4 })).toBe("Zoning from the repository (.codecivitas/zoning.json, 4 entries); the first change makes it the user's own.");
    expect(zoningOriginLook({ plan: "own", repositoryEntries: 1, differs: true })).toBe(
      "Zoning: the user's own; the repository brings another (.codecivitas/zoning.json, 1 entry), which only the user adopts, in the build mode.",
    );
    expect(zoningOriginLook({ plan: "repository", repositoryEntries: 4, setAside: { at: "2026-12-07T14:05:09.000Z", entries: 2 } })).toBe(
      "Zoning from the repository (.codecivitas/zoning.json, 4 entries); the first change makes it the user's own. A zoning of the user's is set aside since 2026-12-07 14:05 UTC (2 entries); the build mode brings it back.",
    );
    expect(zoningOriginLook({ plan: "own", setAside: { at: AT, entries: 1 } })).toBe("Zoning: the user's own. A zoning of the user's is set aside since 2026-12-03 10:00 UTC (1 entry); the build mode brings it back.");
    // The last five set aside, and a change of the repository's file the window asks about.
    expect(zoningOriginLook({ plan: "own", setAside: { at: AT, entries: 1 }, earlier: [{ at: AT, entries: 2 }, { at: AT, entries: 3 }] })).toBe(
      "Zoning: the user's own. A zoning of the user's is set aside since 2026-12-03 10:00 UTC (1 entry), and 2 set aside before; the build mode brings it back.",
    );
    expect(zoningOriginLook({ plan: "own", repositoryEntries: 4, differs: true, repositoryChanged: "2026-12-09T18:00:00.000Z" })).toBe(
      "Zoning: the user's own; the repository brings another (.codecivitas/zoning.json, 4 entries), which only the user adopts, in the build mode. The repository's zoning changed on disk at 2026-12-09 18:00 UTC (a pull?); the window asks the user whether to apply it.",
    );
    expect(zoningOriginLook({ plan: "repository", repositoryEntries: 3, differs: true, repositoryChanged: AT })).toBe(
      "Zoning from the repository as it was when the solution opened; the file (.codecivitas/zoning.json, 3 entries) has changed since, which only the user applies.",
    );
    // After the line about the entries, also when the zoning is empty.
    expect(zoningLook([], () => true, { plan: "own", repositoryEntries: 1, differs: true })).toHaveLength(1);
    expect(zoningLook(repoEntries(), () => true, { plan: "repository", repositoryEntries: 4 })[1]).toMatch(/^Zoning from the repository/);
  });
});

describe("server: the window adopts the repository's plan and the city shows it", () => {
  const cleanup: (() => Promise<void> | void)[] = [];
  afterEach(async () => {
    for (const c of cleanup.splice(0).reverse()) await c();
  });
  const waitFor = async (test: () => boolean, ms = 10_000) => {
    const end = Date.now() + ms;
    while (!test()) {
      if (Date.now() > end) throw new Error("timed out");
      await new Promise((r) => setTimeout(r, 20));
    }
  };
  const formIn = (city: CityPackage, id: string) => {
    const i = city.strings.indexOf(id);
    for (let k = 0; k < city.nodeCount; k++) if (city.idRef[k] === i) return city.form![k]!;
    return null;
  };

  it("names the origin in the status and in look, adopts, lays the city out with the repository's plan, and goes back", async () => {
    const ws = workspace();
    const lines: string[] = [];
    const app = new CodeCivitasServer({ home: ws.home, openBrowser: false, pollMs: 50, sources: false, chronicle: false, log: (l) => lines.push(l) });
    cleanup.push(() => app.close());
    mkdirSync(dirname(app.modelPathFor(ws.slnPath)), { recursive: true });
    writeFileSync(app.modelPathFor(ws.slnPath), JSON.stringify(ws.model));
    const r = await app.open(ws.slnPath);
    await waitFor(() => app.hub.status.state === "ready" && app.hub.status.zoningOrigin !== undefined);
    const v = await FakeView.connect(r.url);
    cleanup.push(() => v.close());
    await v.next("city", (m) => m.city.stage === "full");
    expect(app.hub.status.zoningOrigin).toEqual({ plan: "repository", repositoryEntries: 4 });
    expect((await app.look()).text).toContain("Zoning from the repository (.codecivitas/zoning.json, 4 entries)");

    // The user's own plan: the service a fire station.
    app.zone([{ target: SERVICE, form: "fire" }], { by: "user" });
    await waitFor(() => formIn(app.hub.modelStore!.city, SERVICE) === BuildingForm.Fire && app.hub.status.zoningOrigin?.differs === true);
    expect(app.hub.status.zoningOrigin).toEqual({ plan: "own", repositoryEntries: 4, differs: true });
    expect((await app.look()).text).toContain("which only the user adopts, in the build mode");

    let n = 0;
    const ask = async (m: Record<string, unknown>) => (await v.request({ ...m, requestId: `o${++n}` } as never)) as ServerMessage;
    const cities = () => v.messages.filter((m) => m.type === "city").length;
    const nextCity = async (seen: number) => decodeCity((await v.next("city", () => cities() > seen)).city);

    // Adopt: the answer, every view's status, then the city with the repository's plan.
    let seen = cities();
    const adopted = (await ask({ type: "zoning.origin", action: "adopt" })) as Extract<ServerMessage, { type: "zoning.switched" }>;
    expect(adopted).toMatchObject({ type: "zoning.switched", action: "adopt", entries: 4, origin: { plan: "repository", repositoryEntries: 4, setAside: { entries: 4 } } });
    const status = await v.next("model.status", (m) => m.status.zoningOrigin?.plan === "repository" && m.status.zoningOrigin.switchedAt !== undefined);
    expect(status.status.zoningOrigin!.switchedAt).toEqual(expect.any(String));
    const city = await nextCity(seen);
    expect(formIn(city, SERVICE)).toBe(BuildingForm.Post);
    // It stays so: a new analysis is built and shown with the repository's plan too, and the home still follows it.
    const shown = app.hub.modelStore!;
    const changed = { ...ws.model, types: ws.model.types.map((t, k) => (k === 0 ? { ...t, metrics: { ...t.metrics, loc: t.metrics.loc + 5 } } : t)) };
    writeFileSync(app.modelPathFor(ws.slnPath), JSON.stringify(changed));
    await waitFor(() => app.hub.modelStore !== shown && app.hub.modelStore!.model !== shown.model);
    expect(formIn(app.hub.modelStore!.city, SERVICE)).toBe(BuildingForm.Post);
    expect(app.zoning!.fromRepository).toBe(true);
    expect(homeFile(ws.home, ws.slnPath).from).toBe("repository");
    expect(lines).toContain("zoning: the city follows the 4 entries of the repository's plan; yours (4 entries) is set aside in the home");
    expect((await app.look()).text).toMatch(/A zoning of the user's is set aside since .* \(4 entries\); the build mode brings it back\./);

    // A second adoption is refused with its reason; nothing changes.
    expect(await ask({ type: "zoning.origin", action: "adopt" })).toMatchObject({ type: "error", code: "bad-zoning", reason: "zoning-no-repository-plan" });
    expect(await ask({ type: "zoning.origin", action: "sideways" })).toMatchObject({ type: "error", code: "bad-zoning" });

    // Back: the fire station comes back, nothing is set aside any more.
    seen = cities();
    expect(await ask({ type: "zoning.origin", action: "back" })).toMatchObject({ type: "zoning.switched", action: "back", entries: 4, origin: { plan: "own", differs: true } });
    expect(formIn(await nextCity(seen), SERVICE)).toBe(BuildingForm.Fire);
    await waitFor(() => app.hub.status.zoningOrigin?.plan === "own" && app.hub.status.zoningOrigin.setAside === undefined);
    expect(await ask({ type: "zoning.origin", action: "back" })).toMatchObject({ type: "error", code: "bad-zoning", reason: "zoning-nothing-set-aside" });
    // The repository's file was never written.
    expect(readFileSync(zoningFileOf(ws.dir), "utf8")).toBe(zoningFileText(repoEntries(), "Shop").text);
  });

  it("a status of another solution or a model alone carries no origin", async () => {
    const ws = shopWorkspace();
    const app = new CodeCivitasServer({ home: ws.home, openBrowser: false, pollMs: 50, sources: false, chronicle: false });
    cleanup.push(() => app.close());
    mkdirSync(dirname(app.modelPathFor(ws.slnPath)), { recursive: true });
    writeFileSync(app.modelPathFor(ws.slnPath), JSON.stringify(ws.model));
    await app.open(ws.slnPath);
    await waitFor(() => app.hub.status.state === "ready");
    const origin: ZoningOrigin | undefined = app.hub.status.zoningOrigin;
    expect(origin).toBeUndefined();
  });
});
