import { describe, expect, it } from "vitest";
import { layoutSite, NodeKind } from "@codecivitas/core";
import { buildCityIndex } from "../src/render/city-index.js";
import { poseForBox } from "../src/render/framing.js";
import {
  LABEL_STYLES,
  labelCandidates,
  LabelKind,
  placeLabels,
  SITE_LABEL_STYLES,
  wrapLabel,
  type LabelView,
} from "../src/render/labels-layout.js";
import { pixelsPerMetre } from "../src/render/lod.js";
import { camera } from "./helpers.js";

/** Building land: the cities carry their project names before any building stands. */

const measure = (text: string) => text.length * 0.55;

const NAMES = [
  "Shop.Billing.Contracts",
  "Shop.Billing.Core",
  "Shop.Billing.Infrastructure",
  "Shop.Catalog.Api",
  "Shop.Identity.Web",
  "Shop.Notifications.Infrastructure",
  "Shop.Orders.Worker",
  "Shop.Web",
];
const site = layoutSite({
  source: { provider: "solution-file", solution: "Shop.sln" },
  projects: NAMES.map((name, i) => ({ id: `p:${name}`, name, folder: i < 4 ? "src/Domain" : "src/Apps", isTest: false })),
});
const index = buildCityIndex(site);

function overview(width: number, height: number): LabelView {
  const { minX, minZ, maxX, maxZ } = site.bounds;
  const pose = poseForBox({ minX, minZ, maxX, maxZ, height: 0 }, "land", { fovY: 45, aspect: width / height, azimuth: 0 });
  const cam = camera(pose.position, pose.target, 45, width / height);
  return { viewProjection: cam.viewProjection, eye: pose.position, width, height, pixelsPerMetre: pixelsPerMetre(height, 45) };
}

describe("wrapLabel", () => {
  it("breaks a long name after its dots", () => {
    expect(wrapLabel("Shop.Notifications.Infrastructure", 8, 3, measure)).toEqual(["Shop.", "Notifications.", "Infrastructure"]);
    expect(wrapLabel("Shop.Notifications.Infrastructure", 11, 3, measure)).toEqual(["Shop.Notifications.", "Infrastructure"]);
    // No more lines than allowed: the rest stays on the last one.
    expect(wrapLabel("Shop.Notifications.Infrastructure", 8, 2, measure)).toEqual(["Shop.", "Notifications.Infrastructure"]);
  });

  it("leaves short names and names without dots alone", () => {
    expect(wrapLabel("Shop.Web", 8, 3, measure)).toEqual(["Shop.Web"]);
    expect(wrapLabel("InfrastructureAndNothingElse", 8, 3, measure)).toEqual(["InfrastructureAndNothingElse"]);
    expect(wrapLabel("Shop.Notifications.Infrastructure", 8, 1, measure)).toEqual(["Shop.Notifications.Infrastructure"]);
  });
});

describe("labels on building land", () => {
  const candidates = labelCandidates(index);

  it("puts the project names first", () => {
    const cities = candidates.filter((c) => c.kind === LabelKind.City);
    expect(cities.map((c) => c.text).sort()).toEqual([...NAMES].sort());
    expect(candidates.slice(0, cities.length).every((c) => c.kind === LabelKind.City)).toBe(true);
    expect(candidates.some((c) => c.kind === LabelKind.Region)).toBe(true);
    expect(cities.every((c) => site.kind[c.node] === NodeKind.City)).toBe(true);
  });

  it("names every city in an ordinary window, where the usual rules would name hardly any", () => {
    for (const [width, height] of [[1280, 800], [800, 600]] as const) {
      const placed = placeLabels(candidates, overview(width, height), measure, null, undefined, SITE_LABEL_STYLES);
      expect(placed.filter((p) => candidates[p.candidate]!.kind === LabelKind.City)).toHaveLength(NAMES.length);
    }
    const usual = placeLabels(candidates, overview(800, 600), measure).filter((p) => candidates[p.candidate]!.kind === LabelKind.City);
    expect(usual.length).toBeLessThan(NAMES.length);
  });

  it("wraps names that are wider than their lot and keeps the labels apart", () => {
    const view = overview(800, 600);
    const placed = placeLabels(candidates, view, measure, null, undefined, SITE_LABEL_STYLES);
    const long = placed.find((p) => candidates[p.candidate]!.text === "Shop.Notifications.Infrastructure")!;
    expect(long.lines!.length).toBeGreaterThan(1);
    expect(long.lines!.map((l) => l.text).join("")).toBe("Shop.Notifications.Infrastructure");
    expect(long.width).toBe(Math.max(...long.lines!.map((l) => l.width)));
    const short = placed.find((p) => candidates[p.candidate]!.text === "Shop.Web")!;
    expect(short.lines).toBeUndefined();

    const box = (p: (typeof placed)[number]) => {
      const half = p.size * 0.7 + (p.lines ? ((p.lines.length - 1) * p.size * 1.15) / 2 : 0);
      return { x0: p.x - p.width / 2, x1: p.x + p.width / 2, y0: p.y - half, y1: p.y + half };
    };
    for (let a = 0; a < placed.length; a++) {
      for (let b = a + 1; b < placed.length; b++) {
        const A = box(placed[a]!);
        const B = box(placed[b]!);
        expect(A.x0 < B.x1 && B.x0 < A.x1 && A.y0 < B.y1 && B.y0 < A.y1).toBe(false);
      }
    }
  });

  it("leaves the labels of a full city as they were", () => {
    expect(LABEL_STYLES[LabelKind.City].maxLines).toBeUndefined();
    expect(SITE_LABEL_STYLES[LabelKind.District]).toBe(LABEL_STYLES[LabelKind.District]);
  });
});
