import { describe, expect, it } from "vitest";
import { allMessages, placeholders, setLocale, withLocale } from "../src/i18n/i18n.js";
import { appearanceChoice, appearanceCommandLabel, appearanceSwitch } from "../src/app/appearance.js";
import { graphicsChoice, graphicsCommandLabel, graphicsHint, graphicsSwitch } from "../src/app/graphics.js";
import { DETAIL_NAMES } from "../src/render/detail.js";
import { agentLine } from "../src/app/agents.js";

describe("appearance in German", () => {
  it("names the settings and what applies now", () => {
    withLocale("de", () => {
      expect(appearanceChoice("auto", "dark")).toBe("Auto (jetzt dunkel)");
      expect(appearanceChoice("light", "dark")).toBe("Hell");
      expect(appearanceCommandLabel("dark", "light")).toBe("Darstellung: Dunkel");
      expect(appearanceSwitch("auto", "light")).toEqual({ icon: "☀", text: "Auto", title: "Darstellung: Auto, folgt dem System (jetzt hell). Klicke zum Wählen." });
      expect(appearanceSwitch("dark", "dark").title).toBe("Darstellung: Dunkel. Klicke zum Wählen.");
    });
    // The table follows the language back.
    expect(appearanceChoice("light", "dark")).toBe("Light");
    expect(appearanceCommandLabel("auto", "dark")).toBe("Appearance: Auto (dark now)");
  });
});

describe("graphics in German", () => {
  it("names the levels, the hints and the switch", () => {
    withLocale("de", () => {
      expect([1, 2, 3, 4, 5].map((l) => DETAIL_NAMES[l as 1])).toEqual(["Sehr niedrig", "Niedrig", "Mittel", "Hoch", "Sehr hoch"]);
      expect(graphicsChoice("auto", 4)).toBe("Auto (jetzt 4)");
      expect(graphicsChoice(3, 4)).toBe("3 · Mittel");
      expect(graphicsCommandLabel(5, 3)).toBe("Grafik: 5 · Sehr hoch");
      expect(graphicsHint("auto")).toBe("Mehr Details, solange die Ansicht flüssig bleibt");
      expect(graphicsHint(2)).toBe("");
      expect(graphicsSwitch(2, 2).title).toBe("Grafik: Stufe 2 von 5 (niedrig). Klicke zum Wählen.");
      // German decimal comma for the cost of a frame.
      expect(graphicsSwitch("auto", 4, 6.25).title).toBe("Grafik: Auto, jetzt Stufe 4 von 5, ein Bild brauchte 6,3 ms. Klicke zum Wählen.");
    });
    expect(DETAIL_NAMES[3]).toBe("Medium");
    expect(graphicsSwitch("auto", 4, 6.25).title).toBe("Graphics: Auto, level 4 of 5 now, a frame took 6.3 ms. Click to choose.");
  });
});

describe("agents in German", () => {
  it("says since when an agent is connected", () => {
    const at = (n: number) => `${n} Uhr`;
    withLocale("de", () => {
      expect(agentLine("Claude", null, at)).toBe("Claude · verbunden");
      expect(agentLine("Codex", { at: 9, seenArriving: true }, at)).toBe("Codex · verbunden seit 9 Uhr");
      expect(agentLine("Codex", { at: 9, seenArriving: false }, at)).toBe("Codex · schon vor 9 Uhr verbunden");
    });
    expect(agentLine("Codex", { at: 9, seenArriving: false }, String)).toBe("Codex · connected since before 9");
  });
});

describe("settings in pseudo", () => {
  it("marks the English texts", () => {
    setLocale("en", { pseudo: true });
    try {
      expect(appearanceChoice("light", "dark")).toMatch(/^⁅.*⁆$/);
      expect(DETAIL_NAMES[1]).toMatch(/^⁅.*⁆$/);
      expect(agentLine("Claude", null, String)).toMatch(/^⁅.*⁆$/);
    } finally {
      setLocale("en");
    }
  });

  it("keeps the same placeholders in both languages", () => {
    for (const area of ["appearance", "graphics", "detail", "agents"]) {
      const table = allMessages().get(area);
      expect(table, area).toBeDefined();
      for (const [key, entry] of Object.entries(table!)) expect(placeholders(entry.de), `${area}.${key}`).toEqual(placeholders(entry.en));
    }
  });
});
