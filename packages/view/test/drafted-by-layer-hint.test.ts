/**
 * Who drafted a reviewed tour (`draftedBy`) shown
 * where the author is shown (tour bar, panel Tours), and the layer direction item that no longer asks for a direction
 * when Infrastructure has no relation to Application or Domain. Words in English and German.
 */
import { afterEach, describe, expect, it } from "vitest";
import type { TourInfo } from "@codecivitas/core";
import { setLocale, withLocale } from "../src/i18n/i18n.js";
import { layerStyleLensItem } from "../src/app/layer-style.js";
import { originLine } from "../src/ui/tour-text.js";

afterEach(() => setLocale("en"));

type Who = Pick<TourInfo, "origin" | "author" | "draftedBy">;

describe("the author of the draft beside the reviewer", () => {
  it("names both for a reviewed tour that kept its draft author", () => {
    setLocale("en");
    expect(originLine({ origin: "reviewed", author: "Jane", draftedBy: "Codex" } as Who, "Claude")).toEqual({ text: "drafted by Codex, reviewed by Jane", agent: false });
    expect(originLine({ origin: "reviewed", draftedBy: "Codex" } as Who, null).text).toBe("drafted by Codex, reviewed by a person");
    withLocale("de", () => {
      expect(originLine({ origin: "reviewed", author: "Jane", draftedBy: "Codex" } as Who, null).text).toBe("Entwurf von Codex, geprüft von Jane");
      expect(originLine({ origin: "reviewed", draftedBy: "Codex" } as Who, null).text).toBe("Entwurf von Codex, von einem Menschen geprüft");
    });
  });

  it("keeps the old words without a draft author, and for a tour no longer reviewed", () => {
    setLocale("en");
    expect(originLine({ origin: "reviewed", author: "Jane" } as Who, null).text).toBe("by Jane, reviewed");
    // Edited and saved without the check: unchecked wording, by its author, as before.
    expect(originLine({ origin: "agent", author: "Jane", draftedBy: "Codex" } as Who, null)).toEqual({ text: "by Jane, wording unchecked", agent: true });
  });
});

describe("the layer direction item at 0 relations", () => {
  it("does not ask for a direction when nothing is to be directed, and still leads to Settings", () => {
    setLocale("en");
    expect(layerStyleLensItem("auto", 0)).toEqual({ title: "Layer direction: Auto", sub: "No relation between Infrastructure and Application or Domain: nothing to direct" });
    expect(layerStyleLensItem("auto", 4).sub).toBe("Infrastructure without a direction: set it in Settings");
    // Not known yet (no relations to count): as before.
    expect(layerStyleLensItem("auto", null).sub).toBe("Infrastructure without a direction: set it in Settings");
    // A direction the user set is shown whatever the count.
    expect(layerStyleLensItem("clean", 0).sub).toBe("Change it in Settings");
    withLocale("de", () => expect(layerStyleLensItem("auto", 0).sub).toBe("Keine Beziehung zwischen Infrastructure und Application oder Domain: nichts festzulegen"));
  });
});
