/**
 * "N weitere in Entfernung 3 und mehr" in the lenses Impact and Way (onward) takes the form the
 * German needs for types (der Typ, nominative): "1 weiterer", "2 weitere". English stays core's text.
 */

import { describe, expect, it } from "vitest";
import { impactStagesText, type CityPackage, type ImpactResult, type PathResult } from "@codecivitas/core";
import { withLocale } from "../src/i18n/i18n.js";
import { furtherTypesDe, impactStages } from "../src/i18n/core/impact.js";
import { pathSummaryText } from "../src/i18n/core/lens-path.js";

const wideImpact = (far: number) =>
  ({
    wide: true,
    total: { stages: [0, 968, 4000, far], types: 4968 + far, tests: 0, uncertain: 0, generated: 0 },
    ownNested: { types: 0, tests: 0 },
    groups: [],
    selection: [1, 2],
    share: 0.62,
    solution: 23000,
    maxDistance: 7,
  }) as unknown as ImpactResult;

const wideOnward = (far: number) =>
  ({
    mode: "onward",
    unknown: [],
    available: true,
    stages: [0, 12, 20, far],
    types: 32 + far,
    tests: 0,
    uncertain: 0,
    share: 0.7,
    solution: 60,
    wide: true,
    maxDistance: 5,
  }) as unknown as PathResult;

const city = {} as CityPackage;

describe("the rest of the stages in German", () => {
  it("counts the further types in the nominative masculine", () => {
    withLocale("de", () => {
      expect(furtherTypesDe(1)).toBe("1 weiterer");
      expect(furtherTypesDe(2)).toBe("2 weitere");
      expect(furtherTypesDe(9400)).toBe("9.400 weitere");
      expect(furtherTypesDe(0)).toBe("0 weitere");
    });
  });

  it("says it right in the lens Impact, wide", () => {
    withLocale("de", () => {
      expect(impactStages(wideImpact(1))).toBe("968 direkt, 4.000 in Entfernung 2 und 1 weiterer in Entfernung 3 und mehr, 62 % der 23.000 Typen außerhalb der Tests");
      expect(impactStages(wideImpact(9400))).toBe("968 direkt, 4.000 in Entfernung 2 und 9.400 weitere in Entfernung 3 und mehr, 62 % der 23.000 Typen außerhalb der Tests");
    });
    // English is core's text, unchanged.
    expect(impactStages(wideImpact(1))).toBe(impactStagesText(wideImpact(1)));
  });

  it("says it right in the lens Way, onward and wide", () => {
    withLocale("de", () => {
      expect(pathSummaryText(city, wideOnward(1))).toBe("führt zu 33 Typen (12 direkt, 20 in Entfernung 2 und 1 weiterer in Entfernung 3 und mehr, 70 % der 60 Typen außerhalb der Tests)");
      expect(pathSummaryText(city, wideOnward(5))).toBe("führt zu 37 Typen (12 direkt, 20 in Entfernung 2 und 5 weitere in Entfernung 3 und mehr, 70 % der 60 Typen außerhalb der Tests)");
    });
  });
});
