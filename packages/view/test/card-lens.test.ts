import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { LENSES, NodeKind } from "@codecivitas/core";
import { CARD_LENSES, cardReasons, cardSource } from "../src/app/card-lens.js";
import { complexityCard } from "../src/app/complexity.js";
import { sampleCity } from "./helpers.js";
import { readWindowSource } from "./window-source.js";

describe("the lines a lens writes at the head of a card", () => {
  it("asks exactly one source per lens: its own card or the facts", () => {
    for (const lens of LENSES) {
      const asked: string[] = [];
      const source = (name: string) => () => {
        asked.push(name);
        return [name];
      };
      const sources = Object.fromEntries([...CARD_LENSES, "facts"].map((n) => [n, source(n)])) as Parameters<typeof cardReasons>[1];
      const lines = cardReasons(lens, sources);
      expect(asked).toHaveLength(1);
      expect(lines).toEqual([cardSource(lens)]);
      expect(cardSource(lens)).toBe((CARD_LENSES as readonly string[]).includes(lens) ? lens : "facts");
    }
  });

  it("gives the card of a district in Complexity its two lines once (they stood there twice)", () => {
    const city = sampleCity("S");
    let district = -1;
    for (let i = 1; i < city.nodeCount && district < 0; i++) if (city.kind[i] === NodeKind.District) district = i;
    const lines = cardReasons("complexity", {
      unused: () => null,
      complexity: () => complexityCard(city, district, "lines"),
      hotspots: () => null,
      layers: () => null,
      impact: () => null,
      architecture: () => null,
      path: () => null,
      facts: () => null,
    });
    expect(lines).not.toBeNull();
    expect(new Set(lines).size).toBe(lines!.length);
    // The window asks for these lines in one place only, for buildings and places alike.
    const window = readWindowSource();
    expect(window.match(/complexityCard\(/g)).toHaveLength(1);
    expect(window.match(/cardReasons\(/g)).toHaveLength(1);
  });
});

describe("the Vite configurations", () => {
  it("import local files with their extension, as Vite's native config loader wants", () => {
    for (const file of ["vite.config.ts", "vite.window.config.ts", "vite.demo.config.ts"]) {
      const text = readFileSync(new URL(`../${file}`, import.meta.url), "utf8");
      for (const m of text.matchAll(/from\s+"(\.{1,2}\/[^"]+)"/g)) expect(m[1], `${file}: ${m[1]}`).toMatch(/\.(ts|js|mjs|json)$/);
    }
  });
});
