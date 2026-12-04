import { describe, expect, it } from "vitest";
import {
  chronicleLines,
  chronicleOf,
  chronicleSummary,
  chronicleTypeLine,
  printOf,
  typeId,
  type ChronicleInfo,
  type ChronicleReport,
  type Model,
} from "@codecivitas/core";
import { generateModel } from "../../sample/src/generator.js";
import { mutate } from "../../core/test/compare-mutations.js";
import {
  ChronicleNotice,
  chronicleHasNews,
  chronicleKindWord,
  chronicleSentence,
  chronicleState,
  chronicleTab,
  chronicleTypeBits,
  NOTICE_KEY,
  NOTICE_LINGER_MS,
  NOTHING_BLOCKS,
  sectionLine,
  visitBasis,
  visitRow,
} from "../src/app/chronicle.js";
import { localTime } from "../src/ui/changes-line.js";

const SINCE = "2026-11-26T16:40:00.000Z";

function reportOf(before: Model, after: Model): ChronicleReport {
  return chronicleOf(printOf(before), printOf(after), { since: SINCE });
}

/** A visit with a report of `count` random changes to a generated model. */
function infoWith(seed: number, count = 40): ChronicleInfo {
  const model = generateModel({ types: 600, seed, members: true });
  const { model: after } = mutate(model, seed * 17, count);
  const report = reportOf(model, after);
  return { visit: "2026-11-27T06:00:00.000Z", since: SINCE, report, summary: chronicleSummary(report), visits: [] };
}

class MemoryStorage {
  data = new Map<string, string>();
  getItem(k: string) {
    return this.data.get(k) ?? null;
  }
  setItem(k: string, v: string) {
    this.data.set(k, v);
  }
}

describe("the chronicle in the window: state and sentence", () => {
  it("says what it knows: none, pending, first, unreadable, unavailable, ready", () => {
    expect(chronicleState(null)).toBe("none");
    expect(chronicleState({ visit: "v", visits: [], pending: true })).toBe("pending");
    expect(chronicleState({ visit: "v", visits: [], missing: "first" })).toBe("first");
    expect(chronicleState({ visit: "v", visits: [], missing: "unreadable" })).toBe("unreadable");
    expect(chronicleState({ visit: "v", visits: [], missing: "unavailable" })).toBe("unavailable");
    expect(chronicleState(infoWith(1))).toBe("ready");
  });

  it("speaks the sentence of look, in the local time of the window", () => {
    const info = infoWith(2);
    expect(chronicleSentence(info)).toBe(`Since your last visit (${localTime(SINCE)}): ${chronicleSummary(info.report!)}.`);
    expect(chronicleSentence({ visit: "v", visits: [], missing: "first" })).toBeNull();
  });

  it("has news only when something counts: the same model again has none", () => {
    const m = generateModel({ types: 300, seed: 4 });
    expect(chronicleHasNews(reportOf(m, m))).toBe(false);
    expect(chronicleHasNews(infoWith(3).report)).toBe(true);
    expect(chronicleHasNews(null)).toBe(false);
  });
});

describe("the tab Chronicle", () => {
  it("says the same as chronicleLines in look, section by section and type by type", () => {
    for (const seed of [1, 2, 3, 5, 8]) {
      const info = infoWith(seed, 30 + seed * 7);
      const r = info.report!;
      const tab = chronicleTab(info, () => true);
      // Every line of look about groups, the plain notes and the architecture has its twin in the tab.
      const look = chronicleLines(r, { types: 0 });
      const groups = tab.sections.filter((s) => s.title !== "Counts" && s.title !== "Types" && s.title !== "Architecture").map(sectionLine);
      const arch = tab.sections.find((s) => s.title === "Architecture");
      const fromTab = [...groups, ...tab.notes.filter((n) => !n.startsWith("The analyser changed")), ...(arch ? [`Architecture: ${arch.rows.map((x) => x.text).join(", ")} (the lens architecture shows them).`] : [])];
      expect(new Set(fromTab), `seed ${seed}`).toEqual(new Set(look));
      // The types: name, the kind and its details as look says them, ID aside.
      const types = tab.sections.find((s) => s.title === "Types");
      expect(types?.rows.length ?? 0).toBeGreaterThan(0);
      r.types.forEach((t, k) => {
        const bits = chronicleTypeBits(t);
        expect(`${t.qualifiedName} = ${t.id} (${chronicleKindWord(t)}${bits.length > 0 ? `: ${bits.join(", ")}` : ""})`).toBe(chronicleTypeLine(t));
        expect(types!.rows[k]!.sub).toBe(`${chronicleKindWord(t)}${bits.length > 0 ? `: ${bits.join(", ")}` : ""}`);
        expect(types!.rows[k]!.title).toBe(t.qualifiedName);
      });
      expect(tab.summary).toBe(`${chronicleSummary(r).charAt(0).toUpperCase()}${chronicleSummary(r).slice(1)}.`);
    }
  });

  it("flies only where the city has the place: a type that went has no button", () => {
    const info = infoWith(6, 60);
    const tab = chronicleTab(info, (id) => !id.includes("Billing"));
    const types = tab.sections.find((s) => s.title === "Types")!;
    for (const [k, t] of info.report!.types.entries()) {
      const row = types.rows[k]!;
      if (t.kind === "removed" || t.kind === "ambiguous" || t.id.includes("Billing")) expect(row.go).toBeUndefined();
      else expect(row.go).toBe(t.id);
    }
  });

  it("gives renamed groups their old and new name apart, so the window can show the new one first", () => {
    const m = generateModel({ types: 300, seed: 11 });
    // A namespace renamed as a refactoring would: the types keep their files, only their IDs change.
    const after = structuredClone(m);
    const from = m.types[0]!.ns;
    const ids = new Map<string, string>();
    for (const t of after.types) {
      if (!(t.ns === from || t.ns.startsWith(`${from}.`))) continue;
      t.ns = `${from}Renamed${t.ns.slice(from.length)}`;
      t.qualifiedName = `${t.ns}.${t.name}`;
      const id = typeId(t.project.slice(2), t.qualifiedName);
      ids.set(t.id, id);
      t.id = id;
    }
    for (const e of after.edges) {
      e.from = ids.get(e.from) ?? e.from;
      e.to = ids.get(e.to) ?? e.to;
    }
    const report = reportOf(m, after);
    const tab = chronicleTab({ visit: "v", since: SINCE, report, visits: [] });
    const renamed = tab.sections.filter((s) => s.title.includes("renamed")).flatMap((s) => s.rows).filter((r) => r.text !== "…");
    expect(renamed.length).toBeGreaterThan(0);
    for (const r of renamed) expect(r.text).toBe(`${r.was} → ${r.now}`);
    expect(renamed.some((r) => r.now!.includes(`${from}Renamed`))).toBe(true);
    // The namespaces within the renamed one are folded into its row, as look and the sentence say it.
    const districts = tab.sections.find((s) => s.title.startsWith("Districts renamed"))!;
    expect(districts.rows.length).toBe(report.districts.roots!.length);
    expect(chronicleLines(report, { types: 0 })).toContain(sectionLine(districts));
    if (report.districts.count.renamed > 1) expect(chronicleSummary(report)).toContain(`${report.districts.count.renamed} districts renamed`);
  });

  it("counts what changed in the order of the sentence, and the rest of the types", () => {
    const info = infoWith(7, 80);
    const tab = chronicleTab(info, () => true);
    const c = info.report!.counts;
    const counts = tab.sections.find((s) => s.title === "Counts")!.rows;
    const expected = [["changed", c.changed], ["new", c.added], ["removed", c.removed], ["renamed", c.renamed], ["moved", c.moved]].filter(([, n]) => (n as number) > 0);
    expect(counts.map((r) => [r.text, r.count])).toEqual(expected);
    expect(tab.total).toBe(c.added + c.removed + c.renamed + c.moved + c.changed);
    expect(tab.canPaint).toBe(true);
  });

  it("says calmly why there is no report, and lists the visits before", () => {
    const first = chronicleTab({ visit: "v", visits: [], missing: "first" });
    expect(first.stateText).toMatch(/^This is the first visit recorded/);
    expect(first.sections).toEqual([]);
    expect(chronicleTab({ visit: "v", visits: [], pending: true }).stateText).toBe("Comparing with your last visit …");
    expect(chronicleTab({ visit: "v", visits: [], missing: "unreadable" }).stateText).toMatch(/could not be read/);
    const visits = chronicleTab({
      visit: "v",
      visits: [
        { start: "2026-11-26T08:10:00.000Z", end: "2026-11-26T16:40:00.000Z", analyzedAt: "", types: 10, since: "2026-11-25T10:00:00.000Z", counts: { added: 1, removed: 0, ambiguous: 0, renamed: 0, moved: 0, regrouped: 0, reidentified: 0, changed: 3, grown: 1, shrunk: 0, relations: 0, weak: 0 } },
        { start: "2026-11-25T08:00:00.000Z", end: "2026-11-25T10:00:00.000Z", analyzedAt: "", types: 9 },
      ],
      missing: "first",
    }).visits;
    expect(visits.map((v) => v.sub)).toEqual(["3 changed, 1 new", "first visit"]);
    expect(visits[0]!.text).toBe(`${localTime("2026-11-26T08:10:00.000Z")}–${localTime("2026-11-26T16:40:00.000Z").slice(11)}`);
    expect(visitRow({ start: "", end: "2026-11-26T16:40:00.000Z", analyzedAt: "", types: 1, since: "x" }).sub).toBe("nothing compared");
  });

  it("names a new analyser", () => {
    const info = infoWith(9);
    const r = { ...info.report!, providerChanged: true as const, before: { ...info.report!.before, provider: "aicb 1.0" }, after: { ...info.report!.after, provider: "aicb 1.1" } };
    expect(chronicleTab({ ...info, report: r }).notes[0]).toBe("The analyser changed (aicb 1.0 → aicb 1.1): some differences may come from it, not from the code.");
  });
});

describe("the notice when the window opens", () => {
  it("shows once per visit, remembered across windows, and says nothing on a first visit", () => {
    const storage = new MemoryStorage();
    const info = infoWith(2);
    const a = new ChronicleNotice(storage, () => 0);
    expect(a.update({ visit: "v0", visits: [], missing: "first" })).toBe(false);
    expect(a.shown).toBeNull();
    expect(a.update(info)).toBe(true);
    expect(a.shown!.sentence).toBe(chronicleSentence(info));
    expect(a.shown!.title).toBe("Since your last visit");
    expect(storage.getItem(NOTICE_KEY)).toBe(info.visit);
    // Another window of the same visit, or a reload: told already.
    const b = new ChronicleNotice(storage, () => 0);
    expect(b.update(info)).toBe(false);
    expect(b.shown).toBeNull();
    // The next visit tells again.
    expect(b.update({ ...info, visit: "2026-11-28T06:00:00.000Z" })).toBe(true);
  });

  it("waits while a tour, the first start, a suggestion, the build mode or a sheet is there, and comes back after", () => {
    const info = infoWith(3);
    const n = new ChronicleNotice(new MemoryStorage(), () => 0);
    for (const k of ["tour", "firstStart", "suggestion", "busy", "sheet"] as const) {
      expect(n.update(info, { ...NOTHING_BLOCKS, [k]: true }), k).toBe(false);
      expect(n.shown, k).toBeNull();
    }
    expect(n.update(info)).toBe(true);
    // A suggestion of the agent comes: the notice gives way, and returns afterwards.
    expect(n.update(info, { ...NOTHING_BLOCKS, suggestion: true })).toBe(true);
    expect(n.shown).toBeNull();
    expect(n.update(info)).toBe(true);
    expect(n.shown).not.toBeNull();
  });

  it("goes with Dismiss, when the user looks at the chronicle, and by itself a minute after the user worked", () => {
    let now = 0;
    const info = infoWith(4);
    const a = new ChronicleNotice(new MemoryStorage(), () => now);
    a.update(info);
    a.dismiss();
    expect(a.update(info)).toBe(false);
    const b = new ChronicleNotice(new MemoryStorage(), () => now);
    b.update(info);
    b.update(info, { ...NOTHING_BLOCKS, looking: true });
    expect(b.update(info)).toBe(false);
    const c = new ChronicleNotice(new MemoryStorage(), () => now);
    c.update(info);
    now = NOTICE_LINGER_MS + 1;
    // Nobody worked: it stays.
    expect(c.update(info)).toBe(false);
    expect(c.shown).not.toBeNull();
    c.userInput();
    expect(c.update(info)).toBe(true);
    expect(c.shown).toBeNull();
  });

  it("works without storage", () => {
    const broken = { getItem: () => { throw new Error("no"); }, setItem: () => { throw new Error("no"); } };
    const n = new ChronicleNotice(broken, () => 0);
    expect(n.update(infoWith(5))).toBe(true);
  });
});

describe("the lens Changes since the last visit", () => {
  it("can be switched on with a report or while it comes, and says why not otherwise", () => {
    expect(visitBasis(infoWith(1))).toMatchObject({ available: true, pending: false });
    expect(visitBasis({ visit: "v", visits: [], pending: true })).toMatchObject({ available: true, pending: true });
    expect(visitBasis({ visit: "v", visits: [], missing: "first" })).toMatchObject({ available: false, reason: expect.stringMatching(/^Not available: this is the first visit/) });
    expect(visitBasis(null, false).reason).toMatch(/older version/);
    expect(visitBasis(null, true).reason).toMatch(/none is open/);
  });
});
