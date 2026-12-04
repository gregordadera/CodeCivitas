import { describe, expect, it } from "vitest";
import {
  buildSymbolIndex,
  checkTourSymbols,
  cleanTourText,
  readTour,
  readTourScene,
  readTourStation,
  sceneWithout,
  stationScene,
  stationSeconds,
  stationText,
  tourFileName,
  tourPlainText,
  tourSentences,
  tourTextRuns,
  type Model,
  type Tour,
} from "../src/index.js";
import { readJson, validators } from "./helpers.js";

const example = () => readJson<Record<string, unknown>>("schema/examples/shop-onboarding.tour.json");
const { tour: validateTour } = validators();

describe("tour format codecivitas.tour/0.1", () => {
  it("reads the example without a change", () => {
    const { tour, problems } = readTour(example());
    expect(problems).toEqual([]);
    expect(tour!.stations).toHaveLength(5);
    expect(tour!.origin).toBe("reviewed");
    expect(tour!.stations[2]!.texts).toHaveLength(2);
  });

  it("checks every symbol against the model: a station whose symbol is gone is outdated", () => {
    const model = readJson<Model>("schema/examples/shop.model.json");
    const index = buildSymbolIndex(model);
    const exists = (ref: string) => index.resolve(ref).ok || ref === "InvoiceService.Issue";
    const tour = readTour(example()).tour!;
    expect(checkTourSymbols(tour.stations, exists).map((c) => c.missing)).toEqual([[], [], [], [], []]);

    const renamed = structuredClone(model);
    const t = renamed.types.find((x) => x.qualifiedName === "Shop.Billing.InvoiceService")!;
    t.qualifiedName = "Shop.Billing.BillingService";
    t.name = "BillingService";
    t.id = "t:Shop.Core|Shop.Billing.BillingService";
    const after = buildSymbolIndex(renamed);
    const checks = checkTourSymbols(tour.stations, (ref) => after.resolve(ref).ok);
    expect(checks[1]!.missing).toEqual(["Shop.Billing.InvoiceService"]);
    expect(checks[2]!.missing).toEqual(["Shop.Billing.InvoiceService"]);
    expect(checks[0]!.missing).toEqual([]);
    // Without a model nothing can be checked.
    expect(checkTourSymbols(tour.stations, null).every((c) => c.missing.length === 0)).toBe(true);
  });

  it("treats a tour file as foreign data: unknown fields go, lengths are cut, nothing is interpreted", () => {
    const data = example();
    (data as Record<string, unknown>).run = "rm -rf /";
    const stations = data.stations as Record<string, unknown>[];
    stations[0]!.text = `<script>alert(1)</script> ${"word ".repeat(400)}`;
    stations[0]!.path = "../../etc/passwd";
    stations[1]!.scene = { select: ["Shop.Billing"], camera: { frame: [], position: [1, 2, 3] }, html: "<b>x</b>" };
    stations.push({ scene: {} }, { text: "no scene" });
    const { tour, problems } = readTour(data);
    expect(tour!.stations).toHaveLength(5);
    const first = tour!.stations[0]!;
    expect(first.text.length).toBeLessThanOrEqual(1000);
    expect(first.text.startsWith("<script>alert(1)</script>")).toBe(true); // kept as text, never as HTML
    expect(Object.keys(first)).not.toContain("path");
    expect(tour!.stations[1]!.scene).toEqual({ select: ["Shop.Billing"], camera: { frame: [] } });
    // Named by where and how many, never by the file's own words (they reach the agent).
    expect(problems.join(" ")).toMatch(/Station 2: scene: 1 unknown field left out\./);
    expect(problems.join(" ")).toMatch(/Station 2: scene.camera: 1 unknown field left out \(the camera is semantic/);
    expect(problems.join(" ")).not.toMatch(/html|position|passwd|rm -rf/);
    expect(problems.join(" ")).toMatch(/Station 6: text is missing/);
    expect(problems.join(" ")).toMatch(/Station 7: scene is missing/);
    expect(tourTextRuns(first.text)[0]).toEqual({ kind: "text", text: expect.stringContaining("<script>") });
  });

  it("refuses what is not a tour of this version", () => {
    expect(readTour({ schema: "codecivitas.tour/9", title: "x", stations: [] }).tour).toBeNull();
    expect(readTour([]).tour).toBeNull();
    expect(readTour({ schema: "codecivitas.tour/0.1", title: "x", stations: [{ text: "" }] }).tour).toBeNull();
  });

  it("checks the scene of a station like a scene of the agent", () => {
    const problems: string[] = [];
    const scene = readTourScene({ select: ["A", 3, ""], lens: "nonsense", focus: { direction: "in", depth: 9, rest: "dim" }, open: "A.B", marks: [{ at: "A", text: "x\u0007y" }], clear: ["focus"] }, problems);
    expect(scene).toEqual({ select: ["A"], focus: { direction: "in", depth: 5, rest: "dim" }, open: { symbol: "A.B" }, marks: [{ at: "A", text: "xy" }] });
    expect(problems.join(" ")).toMatch(/lens "nonsense" is unknown/);
    expect(problems.join(" ")).toMatch(/2 entries are not symbol names/);
  });

  it("plays complete scenes: what a station leaves out is reset, the camera frames its subject", () => {
    expect(stationScene({ scene: { select: ["A"] }, text: "t" })).toEqual({ select: ["A"], lens: "overview", metric: null, path: null, focus: null, open: null, marks: [], camera: { frame: ["A"] } });
    // A station keeps the metric of its lens; a metric the format does not know is left out with a word.
    expect(stationScene({ scene: { lens: "complexity", metric: "fanOut" }, text: "t" }).metric).toBe("fanOut");
    const problems: string[] = [];
    expect(readTourScene({ lens: "layers", metric: "churn" }, problems)).toEqual({ lens: "layers" });
    expect(problems[0]).toMatch(/^scene.metric "churn" is unknown/);
    expect(stationScene({ scene: {}, text: "t", symbols: ["B", "C"] }).camera).toEqual({ frame: ["B", "C"] });
    expect(stationScene({ scene: {}, text: "t" }).camera).toBeUndefined();
    const missing = new Set(["A"]);
    expect(stationScene({ scene: { select: ["A", "B"], open: { symbol: "A" }, marks: [{ at: "A", text: "m" }] }, text: "t" }, missing)).toMatchObject({ select: ["B"], open: null, marks: [], camera: { frame: ["B"] } });
    expect(sceneWithout({ camera: { frame: ["A", "B"] } }, missing)).toEqual({ camera: { frame: ["B"] } });
  });

  it("splits texts into runs, plain text and sentences for subtitles and speech", () => {
    const text = "Billing is the `heart` of **the core**. It issues invoices!\n\nSecond paragraph, e.g. with an abbreviation. 3 types depend on it. An unclosed `mark stays.";
    expect(tourTextRuns(text)).toEqual([
      { kind: "text", text: "Billing is the " },
      { kind: "code", text: "heart" },
      { kind: "text", text: " of " },
      { kind: "strong", text: "the core" },
      { kind: "text", text: ". It issues invoices!" },
      { kind: "paragraph", text: "" },
      { kind: "text", text: "Second paragraph, e.g. with an abbreviation. 3 types depend on it. An unclosed `mark stays." },
    ]);
    expect(tourPlainText(text)).toBe("Billing is the heart of the core. It issues invoices!\n\nSecond paragraph, e.g. with an abbreviation. 3 types depend on it. An unclosed `mark stays.");
    expect(tourSentences(text)).toEqual(["Billing is the heart of the core.", "It issues invoices!", "Second paragraph, e.g. with an abbreviation.", "3 types depend on it.", "An unclosed `mark stays."]);
    expect(tourSentences("Das ist z. B. ein Satz. Und „noch einer“.")).toEqual(["Das ist z. B. ein Satz.", "Und „noch einer“."]);
  });

  it("estimates how long a station stays, and takes the given time", () => {
    expect(stationSeconds({ text: "One two three." })).toBe(4);
    expect(stationSeconds({ text: "word ".repeat(50) })).toBe(22);
    expect(stationSeconds({ text: "word ".repeat(500) })).toBe(60);
    expect(stationSeconds({ text: "x", seconds: 12 })).toBe(12);
    expect(readTourStation({ text: "x", scene: {}, seconds: 999 }, 1)!.seconds).toBe(120);
  });

  it("picks the text for a language and level", () => {
    const tour = readTour(example()).tour as Tour;
    const s = tour.stations[2]!;
    expect(stationText(s, tour)).toBe(s.text);
    expect(stationText(s, tour, "de-AT")).toMatch(/^Der Controller/);
    expect(stationText(s, tour, "en", "beginner")).toMatch(/^A controller answers/);
    expect(stationText(s, tour, "fr")).toBe(s.text);
  });

  it("makes safe file names and plain texts", () => {
    expect(tourFileName("Onboarding: Billing & Tax")).toBe("onboarding-billing-tax");
    expect(tourFileName("../../etc/passwd")).toBe("etc-passwd");
    expect(tourFileName("Über.tour.json")).toBe("uber");
    expect(tourFileName("///")).toBe("");
    expect(cleanTourText("a\r\nb\n\n\n\nc\u0000", 100)).toBe("a\nb\n\nc");
    expect(cleanTourText("one two three four", 10)).toBe("one two…");
  });

  it("matches the JSON Schema: the example passes, a station without text or with coordinates does not", () => {
    expect(validateTour(example())).toBe(true);
    const bad = example();
    (bad.stations as Record<string, unknown>[])[0]!.text = "";
    expect(validateTour(bad)).toBe(false);
    const coords = example();
    (coords.stations as Record<string, unknown>[])[0]!.scene = { camera: { frame: [], position: [0, 0, 0] } };
    expect(validateTour(coords)).toBe(false);
    // What readTour writes back is valid again.
    expect(validateTour(JSON.parse(JSON.stringify(readTour(example()).tour)))).toBe(true);
  });
});
