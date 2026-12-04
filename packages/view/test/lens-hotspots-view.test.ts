import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  buildCity,
  CHURN_UNKNOWN,
  ChurnBit,
  churnRanking,
  churnState,
  decodeChurn,
  encodeChurn,
  gitRefusalText,
  COMPLEXITY_TIERS,
  hotspotRanking,
  NodeKind,
  rateHotspots,
  Tier,
  type CityChurn,
  type CityPackage,
  type ChurnInfo,
  type Model,
} from "@codecivitas/core";
import {
  carryChurn,
  churnBitWords,
  DEFAULT_HOTSPOTS_LIST,
  historySentence,
  historyStage,
  hotspotMatrix,
  hotspotMetricOptions,
  hotspotRatingOf,
  hotspotsCard,
  hotspotsChipName,
  hotspotsChips,
  hotspotsHover,
  hotspotsKey,
  hotspotsLegendLine,
  hotspotsRowCount,
  hotspotsRows,
  hotspotSign,
  NO_HISTORY,
  paintHotspots,
  shownHotspotMetric,
  toggleHotspotsList,
  type HotspotHistory,
} from "../src/app/hotspots.js";
import { paintComplexity } from "../src/app/complexity.js";
import {
  GLOW_TIER,
  HOT_RAMP_STOPS,
  hexRgb,
  luminance,
  RAMP_STEPS,
  RAMP_STOPS,
  TIER_STATE_COLORS,
  tierColor,
  tierPalette,
} from "../src/render/lens-ramp.js";
import { NodeState } from "../src/render/types.js";
import { DRAWN_LENSES, lensInfo } from "../src/ui/cockpit.js";
import { sourceProblemText } from "../src/ui/code.js";

const SERVICE = "t:Shop.Core|Shop.Billing.InvoiceService";
const LINE = "t:Shop.Core|Shop.Billing.InvoiceService.Line";
const INVOICE = "t:Shop.Core|Shop.Billing.Invoice";
const STORE = "t:Shop.Core|Shop.Billing.IInvoiceStore";
const RATES = "t:Shop.Core|Shop.Tax.RateProvider<TRegion>";
const CONTROLLER = "t:Shop.Web|Shop.Web.Controllers.InvoiceController";
const PROGRAM = "t:Shop.Web|Shop.Web.Program";
const ROUTES = "t:Shop.Web|Shop.Web.Generated.RouteTable";
const TESTS = "t:Shop.Core.Tests|Shop.Core.Tests.InvoiceServiceTests";

const shopModel = () => JSON.parse(readFileSync(new URL("../../../schema/examples/shop.model.json", import.meta.url), "utf8")) as Model;
const shop: CityPackage = buildCity(shopModel()).city;
const nodeOf = (city: CityPackage, id: string) => {
  for (let i = 0; i < city.nodeCount; i++) if (city.strings[city.idRef[i]!] === id) return i;
  throw new Error(`no node ${id}`);
};

function info(city: CityPackage, over: Partial<ChurnInfo> = {}): ChurnInfo {
  return {
    ...churnState(city, "none").info,
    state: "ready",
    head: "a1b2c3d",
    headAt: "2026-11-27T10:00:00.000Z",
    from: "2025-11-27T10:00:00.000Z",
    oldest: "2025-11-28T10:00:00.000Z",
    commits: 140,
    counted: 120,
    sweeping: 2,
    sweepFrom: 20,
    moves: 1,
    authors: 5,
    ...over,
  };
}

/** A history by hand: changes per type ID (absent: 0; null: not known). */
function churnFor(city: CityPackage, changes: Record<string, number | null>, over: Partial<ChurnInfo> = {}): CityChurn {
  const n = city.nodeCount;
  const c: CityChurn = { info: info(city, over), changes: new Uint16Array(n), authors: new Uint8Array(n), lastDay: new Uint16Array(n), bits: new Uint8Array(n) };
  for (const [id, v] of Object.entries(changes)) {
    const i = nodeOf(city, id);
    c.changes![i] = v === null ? CHURN_UNKNOWN : v;
    c.authors![i] = v ? 3 : 0;
    c.lastDay![i] = v ? 20_418 : 0;
  }
  return c;
}

const ready = (churn: CityChurn): HotspotHistory => ({ info: churn.info, churn, carried: false, updating: false });
/** InvoiceService (37) × 30: hotspot (high); InvoiceController (15) × 10 and RateProvider (12) × 9: elevated; Line: history not known. */
const history = () => {
  const churn = churnFor(shop, { [SERVICE]: 30, [CONTROLLER]: 10, [RATES]: 9, [INVOICE]: 40, [STORE]: 1, [LINE]: null });
  churn.bits![nodeOf(shop, SERVICE)] = ChurnBit.Shared | ChurnBit.Frequent;
  churn.bits![nodeOf(shop, LINE)] = ChurnBit.NotCommitted;
  return ready(churn);
};

describe("lens Hotspots: the ramp", () => {
  it("glows warm, never on the cool ramp of Complexity, and grows lighter with every step", () => {
    expect(HOT_RAMP_STOPS.slice(0, GLOW_TIER)).toEqual(RAMP_STOPS.slice(0, GLOW_TIER));
    const lum: number[] = [];
    for (let t = GLOW_TIER; t < COMPLEXITY_TIERS; t++) {
      expect(tierColor(t, 0.5, HOT_RAMP_STOPS)).not.toBe(tierColor(t, 0.5));
      for (let s = 0; s < RAMP_STEPS; s++) lum.push(luminance(hexRgb(tierColor(t, (s + 0.5) / RAMP_STEPS, HOT_RAMP_STOPS))));
    }
    for (let k = 1; k < lum.length; k++) expect(lum[k]!).toBeGreaterThan(lum[k - 1]!);
    // Warm: red over blue in every glowing tier (the cool ramp has blue over red).
    for (let t = GLOW_TIER; t < COMPLEXITY_TIERS; t++) {
      const [r, , b] = hexRgb(tierColor(t, 0.5, HOT_RAMP_STOPS));
      expect(r).toBeGreaterThan(b);
    }
    const p = tierPalette(["#000000"], 5, HOT_RAMP_STOPS);
    expect(p.palette[p.unknown]).toBe(TIER_STATE_COLORS.unknown);
    expect(p.palette[p.index(4, 0.99)]).toBe(tierColor(4, (RAMP_STEPS - 0.5) / RAMP_STEPS, HOT_RAMP_STOPS));
  });
});

describe("lens Hotspots: the city", () => {
  it("stays in daylight without a history, and says why in every part", () => {
    for (const h of [NO_HISTORY, { ...NO_HISTORY, info: churnState(shop, "pending").info }, { ...NO_HISTORY, info: churnState(shop, "none", "no-git").info }]) {
      expect(paintHotspots(shop, h, "complexity").daylight).toBe("day");
      expect(hotspotsCard(shop, h, nodeOf(shop, SERVICE), "complexity")).toEqual([historySentence(h)]);
      expect(hotspotsRows(shop, h, "complexity")!.empty).toBe(historySentence(h));
      expect(hotspotsKey(shop, h, "complexity").rows).toEqual([]);
      expect(hotspotsKey(shop, h, "complexity").notes[0]).toBe(historySentence(h));
      expect(hotspotsHover(shop, h, nodeOf(shop, SERVICE), "complexity")).toBeNull();
    }
    expect(historyStage(NO_HISTORY)).toBe("waiting");
    expect(hotspotsChips(shop, NO_HISTORY, "complexity")).toEqual([{ text: "no history yet", title: historySentence(NO_HISTORY) }]);
    const pending = { ...NO_HISTORY, info: churnState(shop, "pending").info };
    expect(historyStage(pending)).toBe("pending");
    expect(hotspotsChips(shop, pending, "complexity")[0]!.text).toBe("reading history …");
    expect(hotspotsLegendLine(shop, pending, "complexity")).toEqual([{ swatch: "none", text: "Hotspots: reading the history from Git …" }]);
    const none = { ...NO_HISTORY, info: churnState(shop, "none", "no-repository").info };
    expect(historyStage(none)).toBe("none");
    expect(hotspotsChips(shop, none, "complexity")[0]).toEqual({ text: "no history", title: "No history: the solution is not in a Git repository; the lens needs the commits of its files." });
    expect(hotspotsLegendLine(shop, none, "complexity")[0]!.text).toBe("Hotspots · No history: the solution is not in a Git repository; the lens needs the commits of its files");
  });

  it("names why Git is refused and why the history is off, in the sentence of look, after the way over the wire", () => {
    const refusal = { kind: "program" as const, setting: "filter.x.clean" };
    const refused = { ...NO_HISTORY, info: decodeChurn(encodeChurn(churnState(shop, "none", "refused", refusal))).info };
    expect(refused.info.refused).toEqual(refusal);
    expect(historyStage(refused)).toBe("none");
    expect(historySentence(refused)).toBe(`No history: ${gitRefusalText(refusal)}.`);
    expect(hotspotsChips(shop, refused, "complexity")[0]!.title).toBe(historySentence(refused));
    expect(hotspotsKey(shop, refused, "complexity").notes[0]).toBe(historySentence(refused));
    // Not followed: the server sends "none" with the reason; null means no model, and the lens waits.
    const off = { ...NO_HISTORY, info: decodeChurn(encodeChurn(churnState(shop, "none", "off"))).info };
    expect(historySentence(off)).toBe("No history: the server does not follow the sources of this solution.");
    expect(historyStage(NO_HISTORY)).toBe("waiting");
  });

  it("paints the tiers of rateHotspots at dusk: hotspots glow warm, not known is hatched grey, never like rarely changed", () => {
    const h = history();
    const r = rateHotspots(shop, h.churn, "complexity")!;
    const p = paintHotspots(shop, h, "complexity");
    expect(p.daylight).toBe("dusk");
    expect(p.strongest).toBe(true);
    const service = nodeOf(shop, SERVICE);
    const line = nodeOf(shop, LINE);
    const invoice = nodeOf(shop, INVOICE);
    expect(r.tier[service]).toBe(3);
    expect(p.states![service]).toBe(NodeState.Highlighted);
    // On the warm ramp, not the cool one of Complexity.
    const colour = p.palette![p.colors![service]!]!;
    expect([...Array(RAMP_STEPS).keys()].map((s) => tierColor(3, (s + 0.5) / RAMP_STEPS, HOT_RAMP_STOPS))).toContain(colour);
    const complexity = paintComplexity(shop, "complexity");
    expect(complexity.palette![complexity.colors![service]!]).not.toBe(colour);
    // History not known: grey, glowing a little and hatched. Rarely changed (Invoice: complexity 1): dimmed, no pattern.
    expect(p.states![line]).toBe(NodeState.Highlighted | NodeState.Hatched);
    expect(p.palette![p.colors![line]!]).toBe(TIER_STATE_COLORS.unknown);
    expect(p.states![invoice]).toBe(NodeState.Dimmed);
    expect(p.states![nodeOf(shop, ROUTES)]).toBe(NodeState.Dimmed);
    // The hottest of those that glow carry their name with both numbers.
    expect(p.labels.map((l) => l.text)).toEqual(["InvoiceService · 37 × 30", "InvoiceController · 15 × 10", "RateProvider<TRegion> · 12 × 9"]);
    expect(p.labels.every((l) => l.node !== invoice)).toBe(true);
    // Kept per history and metric: the same object again.
    expect(paintHotspots(shop, h, "complexity")).toBe(p);
    // A new history (a commit) is a new paint.
    const next = history();
    expect(paintHotspots(shop, next, "complexity")).not.toBe(p);
  });

  it("stays in daylight when the metric is not in the model, and says so", () => {
    const h = history();
    expect(paintHotspots(shop, h, "cognitive").daylight).toBe("day");
    expect(hotspotsChips(shop, h, "cognitive")[0]!.text).toBe("cognitive: not known in this model");
    expect(hotspotsKey(shop, h, "cognitive").notes[0]).toMatch(/^Cognitive complexity not known in this model/);
  });
});

describe("lens Hotspots: legend, chips and matrix", () => {
  const h = history();
  const r = hotspotRatingOf(shop, h, "complexity")!;

  it("counts like core and explains a city with few hotspots", () => {
    const key = hotspotsKey(shop, h, "complexity");
    expect(key.title).toBe("Hotspots · complexity × changes");
    expect(key.rows.slice(0, 5).map((row) => [row.label, row.count])).toEqual([4, 3, 2, 1, 0].map((t) => [["low", "moderate", "elevated", "high", "very high"][t], r.counts[t]]));
    expect(key.rows.find((row) => row.label === "history not known")).toMatchObject({ swatch: "hatch-fill", count: 1 });
    expect(key.rows.find((row) => row.label === "generated, not rated")?.count).toBe(1);
    expect(key.notes.some((n) => n.startsWith("Only 1 hotspot: most types here are simple, or changed rarely"))).toBe(true);
    expect(key.notes.some((n) => n.includes("a count only"))).toBe(true);
    // The changes alone, the second axis, with "not known".
    expect(key.sections![0]!.title).toBe("Changes alone (any complexity)");
    expect(key.sections![0]!.rows.map((row) => row.label)).toEqual(["very often", "often", "regularly", "now and then", "rarely", "not known"]);
    const line = hotspotsLegendLine(shop, h, "complexity");
    expect(line[0]).toEqual({ swatch: "none", text: "Hotspots (complexity × changes):" });
    expect(line.map((i) => i.text)).toContain("high 1");
    expect(line.map((i) => i.text)).toContain("history not known 1");
    expect(hotspotsChips(shop, h, "complexity")[0]!.text).toBe("1 hotspot · high or above");
  });

  it("draws the matrix of complexity by changes as core counts it, very high on top", () => {
    const m = hotspotMatrix(r);
    expect(m.cells).toHaveLength(5);
    expect(m.rowWords[0]).toBe("very high");
    expect(m.colWords).toEqual(["rarely", "now and then", "regularly", "often", "very often"]);
    expect(m.rows).toEqual(["50+", "25–49", "10–24", "5–9", "< 5"]);
    expect(m.cols).toEqual(["0–1", "2–4", "5–9", "10–24", "25+"]);
    for (let c = 0; c < 5; c++) for (let x = 0; x < 5; x++) expect(m.cells[4 - c]![x]!.count).toBe(r.matrix[c * 5 + x]);
    // InvoiceService: high (row 1 from the top) and very often (column 4): a hotspot cell.
    expect(m.cells[1]![4]).toMatchObject({ count: 1, hot: true });
    expect(m.cells[1]![4]!.title).toBe("complexity high (25–49) and changed very often (25 or more): 1 type, tier high");
    // The diagonal rule: the colour is the lower tier of the two (very high but rarely changed is as dark as low).
    expect(m.cells[0]![0]!.hot).toBe(false);
    expect(m.cells[0]![4]!.hot).toBe(true);
    expect(m.cells[0]![0]!.color).toBe(m.cells[4]![0]!.color);
  });

  it("names the lens with its metric and offers only the metrics it weighs", () => {
    expect(hotspotsChipName("lines")).toBe("Hotspots · lines");
    expect(hotspotsChipName("complexity")).toBe("Hotspots · cyclomatic");
    expect(hotspotMetricOptions(shop, "complexity").map((o) => [o.metric, o.available, o.on])).toEqual([
      ["complexity", true, true],
      ["cognitive", false, false],
      ["complexityMax", true, false],
      ["lines", true, false],
    ]);
    // A metric of Complexity only (fan-in) is not weighed: the default.
    expect(shownHotspotMetric(shop, "fanIn")).toBe("complexity");
    expect(shownHotspotMetric(shop, "lines")).toBe("lines");
  });
});

describe("lens Hotspots: card and pointer", () => {
  const h = history();

  it("says the tier with both numbers, authors as a count, the last day, the bits in words and the window", () => {
    const card = hotspotsCard(shop, h, nodeOf(shop, SERVICE), "complexity")!;
    expect(card[0]).toBe("Hotspot, high · complexity 37 (high) × 30 changes (very often)");
    expect(card[1]).toBe("30 changes by 3 authors (a count only) · last 2025-11-26");
    expect(card[2]).toBe("estimated · frequent file");
    expect(card[3]).toMatch(/^In the 12 months before the last commit \(a1b2c3d, 2026-11-27\)\.$/);
    expect(hotspotsCard(shop, h, nodeOf(shop, INVOICE), "complexity")![0]).toBe("Not a hotspot: low · complexity 1 (low) × 40 changes (very often)");
    expect(hotspotsCard(shop, h, nodeOf(shop, CONTROLLER), "complexity")![0]).toBe("Nearly a hotspot: elevated · complexity 15 (elevated) × 10 changes (often)");
    // Not known is not "never changed".
    expect(hotspotsCard(shop, h, nodeOf(shop, LINE), "complexity")).toEqual(["History not known: a file of this type is not in the last commit (new, or outside the repository).", "Not known is not “never changed”."]);
    expect(hotspotsCard(shop, h, nodeOf(shop, ROUTES), "complexity")).toEqual(["Generated code: not rated."]);
    // A district: its hotspots and the hottest.
    const billing = shop.parent[nodeOf(shop, SERVICE)]!;
    expect(hotspotsCard(shop, h, billing, "complexity")![1]).toBe("Hottest: InvoiceService (37 × 30 changes, high)");
    expect(churnBitWords(ChurnBit.Partial | ChurnBit.NotCommitted | ChurnBit.GeneratedFile | ChurnBit.OnlySweeping).map((w) => w.word)).toEqual(["partial", "not committed", "generated file", "only sweeping commits"]);
  });

  it("names value, changes and tier under the pointer", () => {
    expect(hotspotsHover(shop, h, nodeOf(shop, SERVICE), "complexity")).toBe("complexity 37 × 30 changes · high");
    expect(hotspotsHover(shop, h, nodeOf(shop, LINE), "complexity")).toBe("history not known");
    expect(hotspotsHover(shop, h, nodeOf(shop, ROUTES), "complexity")).toBe("generated, not rated");
    expect(hotspotsHover(shop, h, nodeOf(shop, STORE), "complexity")).toBe("complexity 0 × 1 change · low");
    expect(hotspotsHover(shop, h, 0, "complexity")).toBeNull();
  });
});

describe("lens Hotspots: the list", () => {
  const h = history();
  const r = hotspotRatingOf(shop, h, "complexity")!;

  it("lists the rated types hottest first, the hotspots alone on demand, and counts without building", () => {
    // By default outside tests, as look ranks; the switch brings the tests back.
    const all = hotspotsRows(shop, h, "complexity", toggleHotspotsList(DEFAULT_HOTSPOTS_LIST, "tests"))!;
    expect(all.tabs!.map((t) => [t.label, t.on])).toEqual([["Hotspots", true], ["Changed most", false], ["Districts", false]]);
    expect(all.rows.map((row) => row.index)).toEqual(hotspotRanking(shop, h.churn, r).map((e) => e.node));
    expect(all.rows[0]!.cells.name).toBe("InvoiceService");
    expect(all.rows[0]!.shown!.tier).toBe("high");
    // Tier and both numbers first: what ranks them shows in a narrow panel.
    expect(all.columns.slice(0, 3).map((c) => c.label)).toEqual(["Name", "Tier", "Score"]);
    expect(all.rows[0]!.shown!.score).toBe("37 × 30");
    expect(all.rows[0]!.cells.score).toBe(37 * 30);
    expect(all.title).toBe(`1 hotspot · ${all.rows.length} rated types, hottest first`);
    expect(hotspotsRowCount(shop, h, "complexity", toggleHotspotsList(DEFAULT_HOTSPOTS_LIST, "tests"))).toBe(all.rows.length);
    const outside = hotspotsRows(shop, h, "complexity")!;
    expect(outside.rows.some((row) => row.index === nodeOf(shop, TESTS))).toBe(false);
    expect(outside.title).toMatch(/ · outside tests$/);
    const hot = toggleHotspotsList(DEFAULT_HOTSPOTS_LIST, "hot");
    const only = hotspotsRows(shop, h, "complexity", hot)!;
    expect(only.rows.map((row) => row.cells.name)).toEqual(["InvoiceService"]);
    expect(hotspotsRowCount(shop, h, "complexity", hot)).toBe(1);
    const noTests = DEFAULT_HOTSPOTS_LIST;
    expect(hotspotsRows(shop, h, "complexity", noTests)!.rows.some((row) => row.index === nodeOf(shop, TESTS))).toBe(false);
    expect(hotspotsRowCount(shop, h, "complexity", noTests)).toBe(hotspotsRows(shop, h, "complexity", noTests)!.rows.length);
    // Kept per rating and settings.
    expect(hotspotsRows(shop, h, "complexity")).toBe(outside);
    // Text only where it differs from the number the window formats for the rows on screen (seconds at L otherwise).
    expect(all.rows[0]!.shown!.value).toBeUndefined();
    expect(all.rows[0]!.shown!.authors).toBeUndefined();
    expect(all.rows[0]!.cells.value).toBe(37);
  });

  it("lists what changed most whatever its complexity, so the tab has rows when nothing is a hotspot", () => {
    const calm = ready(churnFor(shop, { [INVOICE]: 40, [PROGRAM]: 3 }));
    const changed = hotspotsRows(shop, calm, "complexity", toggleHotspotsList(DEFAULT_HOTSPOTS_LIST, "changed"))!;
    expect(changed.rows.map((row) => row.cells.name)).toEqual(["Invoice", "Program"]);
    expect(changed.rows.map((row) => row.index)).toEqual(churnRanking(shop, calm.churn, hotspotRatingOf(shop, calm, "complexity")!).map((e) => e.node));
    expect(changed.columns.map((c) => c.label)).toEqual(["Name", "Changes", "Authors", "Last", "Cyclomatic", "Hotspot", "Where"]);
    expect(changed.rows[0]!.shown!.last).toBe("2025-11-26");
    expect(hotspotsRowCount(shop, calm, "complexity", toggleHotspotsList(DEFAULT_HOTSPOTS_LIST, "changed"))).toBe(2);
    const none = hotspotsRows(shop, calm, "complexity", toggleHotspotsList(DEFAULT_HOTSPOTS_LIST, "hot"))!;
    expect(none.rows).toEqual([]);
    expect(none.empty).toMatch(/^No hotspot: .+ “Changed most” lists what changes often\.$/);
  });

  it("orders districts and cities by their hotspots, then by complexity × changes", () => {
    const districts = hotspotsRows(shop, h, "complexity", toggleHotspotsList(DEFAULT_HOTSPOTS_LIST, "districts"))!;
    expect(districts.rows[0]!.cells.name).toBe("Billing");
    expect(districts.rows[0]!.shown!.hot).toMatch(/^1 of \d+$/);
    expect(districts.rows.every((row) => shop.kind[row.index!] === NodeKind.District)).toBe(true);
    expect(districts.chips!.map((c) => c.label)).toEqual(["whole cities", "hide tests"]);
    const cities = hotspotsRows(shop, h, "complexity", toggleHotspotsList(toggleHotspotsList(DEFAULT_HOTSPOTS_LIST, "districts"), "cities"))!;
    expect(cities.tabs!.find((t) => t.on)?.label).toBe("Districts");
    expect(cities.rows.every((row) => shop.kind[row.index!] === NodeKind.City)).toBe(true);
    expect(cities.rows[0]!.cells.name).toBe(shop.strings[shop.labelRef[shop.parent[shop.parent[nodeOf(shop, SERVICE)]!]!]!]);
  });
});

describe("lens Hotspots: a new city", () => {
  it("takes the history of the city before by ID until its own comes; a new type is not known", () => {
    const h = history();
    const again = buildCity(shopModel()).city;
    const carried = carryChurn(shop, h.churn, again)!;
    expect(carried.info.nodes).toBe(again.nodeCount);
    expect(carried.changes![nodeOf(again, SERVICE)]).toBe(30);
    expect(carried.bits![nodeOf(again, SERVICE)]).toBe(ChurnBit.Shared | ChurnBit.Frequent);
    // A model with one more type: the new one is not known, the rest keeps its history.
    const m = shopModel();
    m.types.push({ ...m.types.find((t) => t.id === PROGRAM)!, id: "t:Shop.Web|Shop.Web.Startup", name: "Startup", qualifiedName: "Shop.Web.Startup" });
    const grown = buildCity(m).city;
    const next = carryChurn(shop, h.churn, grown)!;
    expect(next.changes![nodeOf(grown, "t:Shop.Web|Shop.Web.Startup")]).toBe(CHURN_UNKNOWN);
    expect(next.changes![nodeOf(grown, CONTROLLER)]).toBe(10);
    expect(rateHotspots(grown, next, "complexity")!.tier[nodeOf(grown, "t:Shop.Web|Shop.Web.Startup")]).toBe(Tier.Unknown);
    // Nothing to carry: no history, building land, or another solution (few IDs found).
    expect(carryChurn(shop, null, again)).toBeNull();
    expect(carryChurn(null, h.churn, again)).toBeNull();
    const other = shopModel();
    other.types = other.types.map((t) => ({ ...t, id: `${t.id}X` }));
    expect(carryChurn(shop, h.churn, buildCity(other).city)).toBeNull();
  });
});

describe("lens Hotspots in the window", () => {
  it("is drawn, so `show` and `look` no longer say it is not, on key 8", () => {
    expect(DRAWN_LENSES).toContain("hotspots");
    expect(lensInfo("hotspots")).toEqual({ lens: "hotspots", name: "Hotspots", question: "Where is it complicated and changed often?", chip: "Complex and changed often?", key: "8" });
  });

  it("signs a hotspot with both numbers", () => {
    const h = history();
    const r = hotspotRatingOf(shop, h, "complexity")!;
    expect(hotspotSign(shop, hotspotRanking(shop, h.churn, r, 1)[0]!)).toBe("InvoiceService · 37 × 30");
  });
});

describe("code panel without source text", () => {
  it("shows the server's sentence for no-source and short words of its own for a path", () => {
    const outside = "Source text is off: the model file lies outside the folder of the solution it names, so CodeCivitas reads nothing there.";
    expect(sourceProblemText("no-source", outside)).toBe(outside);
    expect(sourceProblemText("no-source", "")).toBe("No source text for this type.");
    expect(sourceProblemText("forbidden-path", "../../x.cs is outside the solution directory")).toBe("This file is outside the solution folder.");
    expect(sourceProblemText("missing-file", "src/A.cs does not exist")).toBe("The file was not found.");
    expect(sourceProblemText("too-large", "big")).toBe("The file is too large to show.");
    expect(sourceProblemText("unknown-symbol", "\"X\" is neither a type nor a member")).toBe("No source text: \"X\" is neither a type nor a member");
  });
});
