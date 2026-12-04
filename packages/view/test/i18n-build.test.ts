import { describe, expect, it } from "vitest";
import {
  ZONE_PLACES,
  ZONE_RINGS,
  zoningCardLines as coreZoningCardLines,
  type FreeLotsInfo,
  type PlanningState,
  type TypeZoning,
  type ZoningInfo,
} from "@codecivitas/core";
import { setLocale, withLocale } from "../src/i18n/i18n.js";
import { PLACE_WORDS_DE, RING_WORDS_DE, ringWord, zoningCardLines } from "../src/i18n/core/zoning.js";
import { backLabel, formChoices, freeLotLabel, resetText, ringCardLine } from "../src/app/build-mode.js";
import { decideDrag, dropAction, type DragSubject, type FreeLot } from "../src/app/drag.js";
import { byWords } from "../src/ui/build-panel.js";
import { planningLine } from "../src/ui/planning-line.js";
import type { LotHit } from "../src/render/types.js";

const at = "2026-11-27T10:00:00.000Z";

describe("zoning in German: the words of core", () => {
  it("has a German word for every place and ring of core", () => {
    expect(Object.keys(PLACE_WORDS_DE).sort()).toEqual([...ZONE_PLACES].sort());
    expect(Object.keys(RING_WORDS_DE).sort()).toEqual([...ZONE_RINGS].sort());
    expect(ringWord("core")).toBe("core");
    expect(withLocale("de", () => ringWord("middle"))).toBe("Mitte");
  });

  it("says core's card lines in English, marked in pseudo", () => {
    const z: TypeZoning = { form: { value: "post", by: "user", at, reason: "sends mail" }, place: { value: "edge", by: "agent", agent: "Codex", at } };
    expect(zoningCardLines(z, "office", null)).toEqual(coreZoningCardLines(z, "office", null));
    setLocale("en", { pseudo: true });
    try {
      expect(zoningCardLines(z, "office", null)[0]!.text).toMatch(/^⁅Building: post office/);
    } finally {
      setLocale("en");
    }
  });

  it("says the card lines in German, with the words of the user and the agent as they are", () => {
    withLocale("de", () => {
      expect(zoningCardLines({ form: { value: "post", by: "user", at } }, "Bürohaus", null)).toEqual([{ text: "Gebäude: Postamt, von dir gesetzt", agent: false }]);
      expect(zoningCardLines({ form: { value: "customs", by: "agent", agent: "Claude", at, reason: "calls the payment provider" }, place: { value: "edge", by: "agent", agent: "Claude", at, reason: "calls the payment provider" } }, "Bürohaus", null)).toEqual([
        { text: "✦ Gebäude: Zolltor, steht am Rand seines Viertels, von Claude vorgeschlagen: calls the payment provider", agent: true },
      ]);
      const two = zoningCardLines({ form: { value: "post", by: "agent", at, overruled: true }, place: { value: "square", by: "user", at, reason: "unser Kern" } }, "Rathaus", null);
      expect(two).toEqual([
        { text: "✦ Gebäude: Postamt, von deinem Agenten vorgeschlagen; das Modell bleibt bei „Rathaus“", agent: true },
        { text: "Steht am Platz seines Viertels, von dir gesetzt (unser Kern)", agent: false },
      ]);
      expect(zoningCardLines({}, "Bürohaus", null)).toEqual([]);
    });
  });
});

describe("the build mode in German", () => {
  const D = "~n:p:Shop|Shop.Billing";
  const T = "t:Shop.Billing.Invoice";

  it("says the ring of a district, by the user and suggested by the agent", () => {
    withLocale("de", () => {
      expect(ringCardLine({ id: D, kind: "district", user: { ring: "core", reason: "unsere Domäne" } }, "Claude")).toEqual({ text: "Ring: Kern, von dir gesetzt (unsere Domäne)", agent: false });
      expect(ringCardLine({ id: D, kind: "district", agent: { ring: "edge", reason: "talks to the payment provider", agent: "Codex" } }, "Claude")!.text).toBe("✦ Ring: Rand, von Codex vorgeschlagen: talks to the payment provider");
      expect(ringCardLine({ id: D, kind: "district", agent: { ring: "middle" } }, null)!.text).toBe("✦ Ring: Mitte, von deinem Agenten vorgeschlagen");
    });
  });

  it("offers the way back in German", () => {
    const info: ZoningInfo = { id: T, kind: "class", user: { form: "post" }, agent: { form: "factory", agent: "Claude" } };
    withLocale("de", () => {
      expect(backLabel(info, null)).toBe("Zurück zum Vorschlag von Claude");
      expect(backLabel({ id: T, kind: "class", user: { form: "post" }, agent: { form: "factory" } }, null)).toBe("Zurück zum Vorschlag deines Agenten");
      expect(backLabel({ id: T, kind: "class", user: { place: "edge" } }, "Codex")).toBe("Zurück zu den Regeln");
    });
  });

  it("names the forms of the palette in German", () => {
    withLocale("de", () => {
      const forms = formChoices({ id: T, kind: "class", rule: "office" }, "office");
      expect(forms.find((f) => f.key === "post")!.word).toBe("Postamt");
      expect(forms.find((f) => f.current)!.word).toBe("Bürohaus");
    });
  });

  it("says where a free lot is in German", () => {
    const own = { x: 100, z: 100, w: 6, d: 6 };
    expect(freeLotLabel(own, { x: 130, z: 100, w: 6, d: 6, brownfield: true })).toBe("30 m east, brownfield");
    withLocale("de", () => {
      expect(freeLotLabel(own, { x: 130, z: 100, w: 6, d: 6, brownfield: true })).toBe("30 m östlich, Brache");
      expect(freeLotLabel(own, { x: 100, z: 120, w: 6, d: 6 })).toBe("20 m südlich");
      expect(freeLotLabel(own, { x: 80, z: 80, w: 6, d: 6 })).toBe("28 m nordwestlich");
      expect(freeLotLabel(own, { x: 140, z: 60, w: 6, d: 6 })).toBe("57 m nordöstlich");
    });
  });

  it("says what a reset took away, one and many", () => {
    const user = (id: string): ZoningInfo => ({ id, kind: "class", user: { form: "post" } });
    const agent = (id: string): ZoningInfo => ({ id, kind: "class", agent: { form: "post", agent: "Claude" } });
    expect(resetText([user("a")], false, null)).toBe("Reset to rules: 1 choice of yours taken away. Undo brings it back.");
    withLocale("de", () => {
      expect(resetText([user("a")], false, null)).toBe("Auf die Regeln zurückgesetzt: 1 Entscheidung von dir entfernt. Rückgängig holt es zurück.");
      expect(resetText([user("a"), user("b"), agent("c")], true, null)).toBe(
        "Auf die Regeln zurückgesetzt: 2 Entscheidungen von dir und 1 Vorschlag von Claude entfernt; überall entscheiden die Regeln. Rückgängig holt sie zurück.",
      );
      expect(resetText([{ id: "d", kind: "class", agent: { form: "post" } }], true, null)).toBe("Auf die Regeln zurückgesetzt: 1 Vorschlag deines Agenten entfernt; überall entscheiden die Regeln. Rückgängig holt es zurück.");
    });
  });

  it("says who decided in the card", () => {
    withLocale("de", () => {
      expect(byWords("user", "Claude")).toBe("von dir gesetzt");
      expect(byWords("agent", null)).toBe("von deinem Agenten vorgeschlagen");
      expect(byWords("rules", null)).toBe("nach den Regeln");
    });
  });
});

describe("dragging a building in German", () => {
  const subject: DragSubject = { node: 10, id: "t:A", name: "Alpha", district: 3, lot: { x: 110, z: 110, w: 6, d: 6 } };
  const nameOf = (node: number) => (node === 11 ? "Beta" : node === 12 ? "Gamma" : `#${node}`);
  const free = (lots: FreeLot[]): FreeLotsInfo => ({ id: "t:A", district: "~n:P|N", field: { x: 100, z: 100, w: 60, d: 60 }, lot: subject.lot, lots, more: false });
  const ground = (x: number, z: number, district = 3): LotHit => ({ district, x, z, w: 0, d: 0, occupant: null, at: { x, z } });
  const building = (node: number, x: number, z: number, size = 6, district = 3): LotHit => ({ district, x, z, w: size, d: size, occupant: node, at: { x: x + 1, z: z + size } });

  it("says what letting go does, and why not", () => {
    withLocale("de", () => {
      expect(decideDrag(subject, null, null, nameOf).hint).toBe("Nicht hier");
      expect(decideDrag(subject, building(10, 110, 110), null, nameOf).hint).toBe("Sein eigenes Grundstück: nichts ändert sich");
      const swap = decideDrag(subject, building(11, 130, 110), null, nameOf);
      expect(swap.hint).toBe("Tauschen mit Beta");
      expect(dropAction(subject, swap, nameOf)).toMatchObject({ label: "Alpha und Beta haben die Grundstücke getauscht" });
      const other = decideDrag(subject, building(12, 130, 130, 11), null, nameOf);
      expect(other.hint).toBe("Nicht hier: Gamma hat eine andere Größe");
      expect(dropAction(subject, other, nameOf)).toEqual({ kind: "none", say: "Alpha behält sein Grundstück: Gamma hat eine andere Größe, und nur gleich große Gebäude tauschen ihre Grundstücke." });
      expect(decideDrag(subject, ground(130, 130), null, nameOf).hint).toBe("Einen Moment: suche freie Grundstücke");
      expect(decideDrag(subject, ground(130, 130), free([]), nameOf).hint).toBe("Kein freies Grundstück dieser Größe im Viertel");
      const move = decideDrag(subject, ground(141, 141), free([{ x: 140, z: 140, w: 6, d: 6, brownfield: true }]), nameOf);
      expect(move.hint).toBe("Hierher verschieben (Brache)");
      expect(dropAction(subject, move, nameOf)).toMatchObject({ kind: "move", label: "Alpha verschoben, 42 m südöstlich, Brache" });
      expect(decideDrag(subject, ground(300, 300, 4), free([]), nameOf).hint).toBe("Anderes Viertel: ein Vorhaben für den Agenten, kein Umzug");
    });
  });
});

describe("the planning line in German", () => {
  const state = (s: Partial<PlanningState>): PlanningState => ({ districts: 12, openDistricts: 12, types: 1200, openTypes: 1200, tokens: 84_840, active: false, ...s });

  it("offers the planning, shows the progress and what is left", () => {
    withLocale("de", () => {
      expect(planningLine(state({}), "Claude")).toEqual({
        text: "Die Stadt ist noch nicht geplant (etwa 85.000 Token). Bitte Claude, sie zu planen.",
        title: "Das Offene zu planen kostet Claude etwa 85.000 Token; geplant wird nur, wenn du darum bittest.",
        short: "Stadt noch nicht geplant",
      });
      expect(planningLine(state({ openDistricts: 0, openTypes: 3, tokens: 210 }), "Claude")!.short).toBe("3 Typen noch nicht geplant");
      expect(planningLine(state({}), null)!.text).toBe("Die Stadt ist noch nicht geplant (etwa 85.000 Token). Bitte deinen Agenten, sie zu planen.");
      expect(planningLine(state({ active: true, openDistricts: 9 }), "Codex")!.text).toBe("Codex plant die Stadt: 3 von 12 Vierteln");
      expect(planningLine(state({ active: true, openDistricts: 0, openTypes: 860 }), null)!.text).toBe("Dein Agent plant die Stadt: 340 von 1.200 Typen");
      expect(planningLine(state({ openDistricts: 0, openTypes: 3, tokens: 210 }), "Claude")!.text).toBe("3 Typen noch nicht geplant (etwa 200 Token). Bitte Claude, sie zu planen.");
      expect(planningLine(state({ openDistricts: 1, openTypes: 0, tokens: 70 }), "Claude")!.text).toBe("1 Viertel noch nicht geplant (etwa 100 Token). Bitte Claude, das zu planen.");
      expect(planningLine(state({ openDistricts: 2, openTypes: 1, tokens: 70 }), null)!.text).toBe("2 Viertel und 1 Typ noch nicht geplant (etwa 100 Token). Bitte deinen Agenten, sie zu planen.");
    });
  });
});
