import { describe, expect, it } from "vitest";
import { PANELS, PREVIEW_LENSES, VIEW_PANELS } from "@codecivitas/core";
import {
  AREA_ICONS,
  DRAWN_LENSES,
  areas,
  isPanel,
  badges,
  describeView,
  recentViews,
  Cockpit,
  CODE_COLUMN_MIN,
  LEGEND_HEIGHT,
  layoutFor,
  lensCatalog,
  lensInfo,
  nextZone,
  PANEL_MAX,
  RAIL_WIDTH,
  railKey,
  TAB_BAR,
  TOP_BAR,
  zones,
  type Rect,
} from "../src/ui/cockpit.js";

const right = (r: Rect) => r.left + r.width;
const bottom = (r: Rect) => r.top + r.height;
const overlaps = (a: Rect, b: Rect) => a.left < right(b) && b.left < right(a) && a.top < bottom(b) && b.top < bottom(a);

describe("size stages", () => {
  it("are wide from 1200 px, narrow below 640 px, medium in between", () => {
    expect(layoutFor(1600)).toBe("wide");
    expect(layoutFor(1200)).toBe("wide");
    expect(layoutFor(1199)).toBe("medium");
    expect(layoutFor(640)).toBe("medium");
    expect(layoutFor(639)).toBe("narrow");
    expect(layoutFor(320)).toBe("narrow");
  });
});

describe("zones", () => {
  it("leave the city everything but the bars when no panel is open", () => {
    const z = zones({ width: 1400, height: 900, panel: false, code: false });
    expect(z.city).toEqual({ left: RAIL_WIDTH, top: TOP_BAR, width: 1400 - RAIL_WIDTH, height: 900 - TOP_BAR - LEGEND_HEIGHT });
    expect(z.panel).toBeNull();
    expect(z.code).toBeNull();
  });

  it("give the city the free rectangle beside panel and code, without gaps or overlaps", () => {
    for (const [width, height] of [
      [1600, 1000],
      [1400, 900],
      [1100, 700],
      [800, 600],
      [640, 480],
    ] as const) {
      for (const panel of [false, true]) {
        for (const code of [false, true]) {
          const z = zones({ width, height, panel, code });
          const parts = [z.top, z.rail, z.legend, z.city, ...(z.panel ? [z.panel] : []), ...(z.code ? [z.code] : [])];
          // Together they cover the window exactly once.
          expect(parts.reduce((s, r) => s + r.width * r.height, 0)).toBe(width * height);
          for (let i = 0; i < parts.length; i++) for (let k = i + 1; k < parts.length; k++) expect(overlaps(parts[i]!, parts[k]!)).toBe(false);
          expect(z.city.width).toBeGreaterThan(250);
        }
      }
    }
  });

  it("put the code beside the city when there is room, else below it", () => {
    const wide = zones({ width: 1600, height: 900, panel: false, code: true });
    expect(wide.codeBelow).toBe(false);
    expect(right(wide.code!)).toBe(1600);
    expect(wide.code!.width).toBe(720);
    // A dragged width holds, within what leaves the city room.
    expect(zones({ width: 1600, height: 900, panel: false, code: true, codeWidth: 900 }).code!.width).toBe(900);
    expect(zones({ width: 1600, height: 900, panel: false, code: true, codeWidth: 5000 }).city.width).toBe(320);
    expect(zones({ width: 1600, height: 900, panel: false, code: true, codeWidth: 100 }).code!.width).toBe(360);
    // Opening the panel leaves too little width for a column: the code takes the lower half.
    const narrowed = zones({ width: RAIL_WIDTH + 320 + CODE_COLUMN_MIN - 1, height: 900, panel: true, code: true });
    expect(narrowed.codeBelow).toBe(true);
    expect(narrowed.code!.left).toBe(narrowed.city.left);
    expect(narrowed.code!.top).toBe(bottom(narrowed.city));
  });

  it("let the panel be dragged wider, but never past half of the room or its maximum", () => {
    expect(zones({ width: 1600, height: 900, panel: true, code: false }).panel!.width).toBe(320);
    expect(zones({ width: 1600, height: 900, panel: true, panelWidth: 480, code: false }).panel!.width).toBe(480);
    expect(zones({ width: 1600, height: 900, panel: true, panelWidth: 2000, code: false }).panel!.width).toBe(PANEL_MAX);
    expect(zones({ width: 1600, height: 900, panel: true, panelWidth: 100, code: false }).panel!.width).toBe(320);
    expect(zones({ width: 900, height: 600, panel: true, code: false }).panel!.width).toBe(300);
  });

  it("put the bar at the bottom of a narrow window, with panel or code as a sheet from below", () => {
    const z = zones({ width: 480, height: 800, panel: true, code: false });
    expect(z.layout).toBe("narrow");
    expect(z.rail).toEqual({ left: 0, top: 800 - TAB_BAR, width: 480, height: TAB_BAR });
    expect(bottom(z.legend)).toBe(z.rail.top);
    expect(z.panel!.width).toBe(480);
    expect(bottom(z.panel!)).toBe(z.legend.top);
    expect(bottom(z.city)).toBe(z.panel!.top);
    expect(z.panel!.height).toBeGreaterThanOrEqual(Math.round(800 * 0.45) - 1);
    // The panel has the sheet; the code waits for it to close.
    expect(zones({ width: 480, height: 800, panel: true, code: true }).code).toBeNull();
    expect(zones({ width: 480, height: 800, panel: false, code: true }).code).toEqual(z.panel);
    // Usable down to 320 px.
    const tiny = zones({ width: 320, height: 480, panel: true, code: false });
    expect(tiny.city.height).toBeGreaterThan(60);
  });
});

describe("bar", () => {
  it("lists the areas that can do something, in their order, the agent by its name", () => {
    expect(areas(null).map((a) => a.id)).toEqual(["lenses", "places", "structure", "list", "tours", "agent", "settings"]);
    expect(areas(null).find((a) => a.id === "agent")!.name).toBe("Agent");
    expect(areas("Codex").find((a) => a.id === "agent")!.title).toMatch(/^Codex: /);
    expect(areas(null).filter((a) => a.foot).map((a) => a.id)).toEqual(["settings"]);
    // Every area is a panel the agent may name, but Upkeep and Structure (only `VIEW_PANELS`: the token budget of the tool).
    for (const a of areas(null)) expect(a.id === "structure" ? VIEW_PANELS : PANELS).toContain(a.id);
  });

  it("shows Upkeep with the city chronicle, after Tours, with what changed since the last visit as its count", () => {
    expect(areas(null, { upkeep: true }).map((a) => a.id)).toEqual(["lenses", "places", "structure", "list", "tours", "upkeep", "agent", "settings"]);
    for (const a of areas(null, { upkeep: true })) expect(VIEW_PANELS).toContain(a.id);
    // A scene of the agent cannot open it: it is no panel of PANELS.
    expect(PANELS as readonly string[]).not.toContain("upkeep");
    expect(isPanel("upkeep")).toBe(true);
    expect(AREA_ICONS.upkeep.length).toBeGreaterThan(0);
    expect(badges({ listRows: null, tour: null, marks: 0, suggestion: false, upkeep: 1200 })).toEqual({ upkeep: { text: "1k" } });
  });

  it("draws the lenses as a funnel, not as a magnifier, which the search box at the top already stands for", () => {
    // A ring with a handle read as a second search.
    expect(AREA_ICONS.lenses.some((s) => "circle" in s)).toBe(false);
    expect(AREA_ICONS.lenses).toEqual([{ path: "M4 5h16l-6 7.5V18l-4 2v-7.5z" }]);
  });

  it("gives a long question a short form for the chip, which fits beside a long name", () => {
    for (const l of lensCatalog(DRAWN_LENSES).flatMap((g) => g.lenses)) expect((l.chip ?? l.question).length, l.lens).toBeLessThanOrEqual(42);
    expect(lensInfo("hotspots").chip).toBe("Complex and changed often?");
    expect(lensInfo("hotspots").question).toBe("Where is it complicated and changed often?");
  });

  it("counts rows, the station of a flight and what comes from the agent", () => {
    expect(badges({ listRows: 12, tour: null, marks: 0, suggestion: false })).toEqual({ list: { text: "12" } });
    expect(badges({ listRows: 0, tour: { step: 2, of: 7 }, marks: 3, suggestion: false })).toEqual({ tours: { text: "2/7" }, agent: { text: "3", agent: true } });
    expect(badges({ listRows: 2400, tour: null, marks: 3, suggestion: true })).toEqual({ list: { text: "2k" }, agent: { text: "•", agent: true } });
    expect(badges({ listRows: null, tour: null, marks: 0, suggestion: false })).toEqual({});
    // Orders that wait for the agent count with the marks.
    expect(badges({ listRows: null, tour: null, marks: 1, suggestion: false, orders: 2 })).toEqual({ agent: { text: "3", agent: true } });
    expect(badges({ listRows: null, tour: null, marks: 0, suggestion: false, todos: 4 })).toEqual({ places: { text: "4" } });
  });

  it("is one stop for Tab, the arrows move inside it", () => {
    expect(railKey("ArrowDown", 0, 6, "wide")).toBe(1);
    expect(railKey("ArrowUp", 0, 6, "wide")).toBe(5);
    expect(railKey("ArrowRight", 5, 6, "narrow")).toBe(0);
    expect(railKey("End", 1, 6, "medium")).toBe(5);
    expect(railKey("Enter", 1, 6, "medium")).toBeNull();
  });
});

describe("lenses", () => {
  it("lists only lenses that are built, each with its question, grouped by the kind of question", () => {
    expect(lensCatalog()).toEqual([
      {
        title: "Understand",
        lenses: [
          { lens: "overview", name: "Overview", question: "What is the system made of?", key: "1" },
          { lens: "relations", name: "Relations", question: "Who uses it, what does it use?", key: "2" },
          { lens: "layers", name: "Layers", question: "How is the system structured?", key: "4" },
          { lens: "domain", name: "Domain", question: "Which business area is this?", key: "\u21e71" },
          { lens: "path", name: "Path", question: "How does a call get from A to B?", key: "5" },
          { lens: "wiring", name: "Wiring", question: "Who builds it?", key: "⇧5" },
          { lens: "effects", name: "Effects", question: "What touches the outside?", key: "⇧4" },
        ],
      },
      {
        title: "Assess",
        lenses: [
          { lens: "complexity", name: "Complexity", question: "Where is it complicated?", key: "3" },
          { lens: "hotspots", name: "Hotspots", question: "Where is it complicated and changed often?", chip: "Complex and changed often?", key: "8" },
          { lens: "architecture", name: "Architecture", question: "Where does the code break the rules?", key: "7" },
          { lens: "health", name: "Health", question: "What needs repair first?", key: "\u21e72" },
          { lens: "security", name: "Security", question: "Which entrances are open?", key: "\u21e73" },
          { lens: "unused", name: "Unused", question: "What is no longer used?", key: "0" },
        ],
      },
      {
        title: "Change",
        lenses: [
          { lens: "changes", name: "Changes", question: "What has changed since the last analysis?", key: "9" },
          { lens: "impact", name: "Impact", question: "What is affected if I change this?", key: "6" },
        ],
      },
    ]);
    // The window names what it draws in `hello`: the preview lenses and every lens added since.
    expect(DRAWN_LENSES).toEqual([...PREVIEW_LENSES, "complexity", "layers", "impact", "architecture", "path", "hotspots", "domain", "security", "health", "effects", "wiring"]);
    expect(lensCatalog(PREVIEW_LENSES).flatMap((g) => g.lenses.map((l) => l.lens))).toEqual(["overview", "relations", "unused", "changes"]);
    expect(lensCatalog(["overview", "relations"]).map((g) => g.title)).toEqual(["Understand"]);
    expect(lensCatalog(["overview", "complexity"]).map((g) => g.title)).toEqual(["Understand", "Assess"]);
    expect(lensInfo("hotspots").name).toBe("Hotspots");
  });
});

describe("open panel", () => {
  it("opens one panel at a time; a second click and P close it, P brings back the last one", () => {
    const c = new Cockpit();
    expect(c.togglePanel()).toBe("lenses");
    expect(c.toggle("list")).toBe("list");
    expect(c.toggle("list")).toBeNull();
    expect(c.togglePanel()).toBe("list");
    expect(c.togglePanel()).toBeNull();
  });

  it("is fleeting in medium and narrow windows unless pinned, docked in wide ones", () => {
    const c = new Cockpit();
    c.open("places");
    expect(c.cityClicked("wide")).toBe(false);
    expect(c.closesFirst("wide")).toBe(false);
    expect(c.closesFirst("medium")).toBe(true);
    c.pinned = true;
    expect(c.cityClicked("medium")).toBe(false);
    expect(c.closesFirst("medium")).toBe(false);
    // The sheet of a narrow window covers the city: pinning does not hold it.
    expect(c.cityClicked("narrow")).toBe(true);
    expect(c.panel).toBeNull();
    expect(c.cityClicked("narrow")).toBe(false);
  });
});

describe("F6", () => {
  it("walks the zones that are on screen, forward and back", () => {
    const shown = ["city", "top", "rail", "selection"] as const;
    expect(nextZone("city", shown)).toBe("top");
    expect(nextZone("rail", shown)).toBe("selection");
    expect(nextZone("selection", shown)).toBe("city");
    expect(nextZone("city", shown, true)).toBe("selection");
    expect(nextZone(null, shown)).toBe("city");
    expect(nextZone("panel", shown)).toBe("city");
    expect(nextZone(null, [])).toBeNull();
  });
});

describe("places", () => {
  const view = (select: string[], lens: "overview" | "relations" = "overview", map = false) => ({ select, lens, focus: null, map });
  const label = (id: string) => ({ a: "Invoice", b: "Order" })[id] ?? null;

  it("names a view in a few words", () => {
    expect(describeView(view([]), label)).toBe("whole solution");
    expect(describeView(view(["a"], "relations"), label)).toBe("Invoice · relations");
    expect(describeView(view(["a", "b"], "overview", true), label)).toBe("2 selected · map");
    expect(describeView(view(["gone"]), label)).toBe("gone");
  });

  it("lists recent views newest first, without the current one and without repeats", () => {
    const views = [view([]), view(["a"]), view(["b"]), view(["a"]), view(["b"], "relations")];
    expect(recentViews(views, 4).map((r) => r.position)).toEqual([3, 2, 0]);
    expect(recentViews(views, 1).map((r) => r.position)).toEqual([4, 2, 0]);
    expect(recentViews(views, 4, 2)).toHaveLength(2);
  });
});
