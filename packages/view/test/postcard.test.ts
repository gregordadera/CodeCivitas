import { afterEach, describe, expect, it } from "vitest";
import { setLocale } from "../src/i18n/i18n.js";
import {
  DEFAULT_POSTCARD,
  fitText,
  formatChoice,
  layoutPostcard,
  POSTCARD_COLORS,
  POSTCARD_FORMATS,
  postcardFileName,
  postcardSize,
  postcardWords,
  solutionName,
  type Measure,
  type PostcardInput,
  type PostcardOptions,
} from "../src/ui/postcard.js";
import { parsePostcardCookie, postcardCookie } from "../src/ui/postcard-panel.js";

/** A measure like a canvas, roughly: each letter 0.55 of the font size, bold a little wider. */
const measure: Measure = (text, font) => {
  const size = Number(/(\d+(?:\.\d+)?)px/.exec(font)?.[1] ?? 16);
  const bold = font.startsWith("600") ? 1.08 : 1;
  return [...text].length * size * 0.55 * bold;
};

const input = (over: Partial<PostcardInput> = {}): PostcardInput => ({
  solution: "Shop.Core",
  date: new Date(2026, 10, 27, 12),
  types: 1234,
  projects: 12,
  lens: {
    name: "Complexity",
    items: [
      { color: "#4caf50", text: "tier 1: few lines" },
      { color: "#ffc107", text: "tier 2: some" },
      { color: "#f44336", text: "tier 3: many" },
      { color: null, text: "floors: members" },
    ],
  },
  ...over,
});

const options = (over: Partial<PostcardOptions> = {}): PostcardOptions => ({ ...DEFAULT_POSTCARD, name: "Shop.Core", ...over });

afterEach(() => setLocale("en"));

describe("postcard words", () => {
  it("says name, date with size, lens and a short legend", () => {
    const w = postcardWords(input(), options());
    expect(w.name).toBe("Shop.Core");
    expect(w.facts).toBe("Nov 27, 2026 · 1,234 types · 12 projects");
    expect(w.lens).toBe("Lens Complexity");
    expect(w.legend.map((i) => i.text)).toEqual(["Tier 1", "Tier 2", "Tier 3"]);
    expect(w.mark).toBe("CodeCivitas");
  });

  it("speaks German with German numbers and dates", () => {
    setLocale("de");
    const w = postcardWords(input({ lens: { name: "Komplexität", items: [] } }), options());
    expect(w.facts).toBe("27. Nov. 2026 · 1.234 Typen · 12 Projekte");
    expect(w.lens).toBe("Linse Komplexität");
  });

  it("leaves out what the user switched off, and the legend of the overview", () => {
    const w = postcardWords(input({ lens: null }), options({ showName: false, showFacts: false }));
    expect(w).toMatchObject({ name: null, facts: null, lens: null, legend: [] });
    expect(postcardWords(input(), options({ showLens: false })).legend).toEqual([]);
    expect(postcardWords(input(), options({ name: "   " })).name).toBeNull();
  });

  it("counts one type and leaves out zero projects", () => {
    expect(postcardWords(input({ types: 1, projects: 0 }), options()).facts).toBe("Nov 27, 2026 · 1 type");
  });
});

describe("postcard sizes and file", () => {
  it("has three formats, each also twice as large", () => {
    expect(POSTCARD_FORMATS.map((f) => postcardSize({ format: f, large: false }))).toEqual([
      { width: 1920, height: 1080 },
      { width: 1080, height: 1080 },
      { width: 1080, height: 1350 },
    ]);
    expect(postcardSize({ format: "wide", large: true })).toEqual({ width: 3840, height: 2160 });
    expect(formatChoice("wide", true).size).toBe("3,840 × 2,160");
  });

  it("names the file after the solution and the day, without anything else", () => {
    const day = new Date(2026, 0, 5);
    expect(postcardFileName("Shop.Core", day)).toBe("codecivitas-shop-core-2026-01-05.png");
    expect(postcardFileName("Größe & Maß", day)).toBe("codecivitas-grosse-mass-2026-01-05.png");
    expect(postcardFileName(null, day)).toBe("codecivitas-2026-01-05.png");
    expect(postcardFileName("../../etc", day)).toBe("codecivitas-etc-2026-01-05.png");
    expect(postcardFileName("x".repeat(200), day).length).toBeLessThanOrEqual("codecivitas--2026-01-05.png".length + 48);
  });

  it("keeps the choices in a short cookie and reads back only known values", () => {
    const o = { ...DEFAULT_POSTCARD, format: "square" as const, large: true, view: "current" as const, showFacts: false };
    expect(parsePostcardCookie(postcardCookie(o))).toEqual(o);
    expect(parsePostcardCookie(null)).toEqual(DEFAULT_POSTCARD);
    expect(parsePostcardCookie("huge.9.space.1x1")).toEqual({ ...DEFAULT_POSTCARD, large: false });
  });
});

describe("solutionName", () => {
  it("gives the name of the solution, never its path", () => {
    expect(solutionName("C:\\src\\shop\\Shop.Core.slnx")).toBe("Shop.Core");
    expect(solutionName("/home/me/work/Shop.sln")).toBe("Shop");
    expect(solutionName("Shop")).toBe("Shop");
    expect(solutionName("C:\\src\\")).toBe("src");
    expect(solutionName(null)).toBeNull();
    expect(solutionName("  ")).toBeNull();
  });
});

describe("fitText", () => {
  it("cuts with an ellipsis and never exceeds the width", () => {
    const font = "400 20px system-ui";
    expect(fitText("short", font, 1000, measure)).toBe("short");
    const cut = fitText("A rather long name of a solution", font, 120, measure);
    expect(cut.endsWith("…")).toBe(true);
    expect(measure(cut, font)).toBeLessThanOrEqual(120);
    expect(fitText("Name", font, 5, measure)).toBe("");
  });
});

describe("postcard layout", () => {
  const within = (layout: ReturnType<typeof layoutPostcard>) => {
    for (const op of layout.ops) {
      if (op.kind === "text") {
        const left = op.align === "left" ? op.x : op.x - op.width;
        expect(left).toBeGreaterThanOrEqual(0);
        expect(left + op.width).toBeLessThanOrEqual(layout.width + 0.5);
        expect(op.y).toBeLessThanOrEqual(layout.height);
        // No word on the picture: every text stands on the strip below it.
        expect(op.y).toBeGreaterThan(layout.picture.y + layout.picture.height);
        expect(measure(op.text, op.font)).toBeCloseTo(op.width, 5);
      }
    }
  };
  /** Texts on one line must not overlap each other. */
  const apart = (layout: ReturnType<typeof layoutPostcard>) => {
    const boxes = layout.ops.flatMap((op) => (op.kind === "text" ? [{ l: op.align === "left" ? op.x : op.x - op.width, r: op.align === "left" ? op.x + op.width : op.x, y: op.y, size: Number(/(\d+(?:\.\d+)?)px/.exec(op.font)![1]) }] : []));
    for (const a of boxes) for (const b of boxes) {
      if (a === b) continue;
      // From the top of the capitals to the bottom of the descenders.
      const sameLine = a.y - 0.8 * a.size < b.y + 0.25 * b.size && b.y - 0.8 * b.size < a.y + 0.25 * a.size;
      if (sameLine) expect(a.r <= b.l || b.r <= a.l).toBe(true);
    }
  };

  for (const format of POSTCARD_FORMATS) {
    for (const large of [false, true]) {
      it(`keeps every word inside the ${format}${large ? " large" : ""} card`, () => {
        const size = postcardSize({ format, large });
        const long = input({ solution: "A.Very.Long.Solution.Name.That.Goes.On.And.On.Enterprise.Platform.Services" });
        for (const o of [options(), options({ name: long.solution }), options({ showFacts: false }), options({ showLens: false }), options({ showName: false, showFacts: false, showLens: false })]) {
          const layout = layoutPostcard(postcardWords(long, o), size, POSTCARD_COLORS.light, measure);
          expect(layout.width).toBe(size.width);
          expect(layout.picture.width).toBeGreaterThan(size.width * 0.9);
          expect(layout.picture.height).toBeGreaterThan(size.height * 0.8);
          within(layout);
          apart(layout);
          expect(layout.ops.some((op) => op.kind === "text" && op.text === "CodeCivitas")).toBe(true);
        }
      });
    }
  }

  it("cuts a long name instead of letting it run into the legend", () => {
    const layout = layoutPostcard(postcardWords(input(), options({ name: "N".repeat(120) })), { width: 1080, height: 1080 }, POSTCARD_COLORS.dark, measure);
    const name = layout.ops.find((op) => op.kind === "text" && op.text.startsWith("N"));
    expect(name && name.kind === "text" && name.text.endsWith("…")).toBe(true);
  });

  it("draws a swatch in the colour of each legend entry it shows", () => {
    const layout = layoutPostcard(postcardWords(input(), options()), { width: 1920, height: 1080 }, POSTCARD_COLORS.light, measure);
    const swatches = layout.ops.filter((op) => op.kind === "rect" && op.radius !== undefined);
    expect(swatches.map((s) => s.kind === "rect" && s.color)).toEqual(["#4caf50", "#ffc107", "#f44336"]);
  });
});
