import { describe, expect, it } from "vitest";
import { BUILDING_FORMS, BuildingForm } from "@codecivitas/core";
import { DETAIL, DETAIL_LEVELS } from "../src/render/detail.js";
import {
  CURTAIN_TONES,
  curtainStyle,
  curtainTone,
  facadeDetailAt,
  fadeIn,
  finestPeriod,
  hasFigure,
  levelOfSettings,
  MATERIAL_AT,
  MATERIAL_LOOK,
  ORNAMENT_AT,
  packGuessAndTrim,
  patternSeen,
  PILASTER_HALF,
  RIVET_PITCH,
  STEEL_HALF,
  TRIM_AT,
  trimOf,
  unpackGuessAndTrim,
  WALL_MATERIAL_OF_FORM,
  WallMaterial,
  wallMaterialKey,
  wallMaterialOf,
} from "../src/render/facade-detail.js";
import { BUILDING_FRAGMENT, BUILDING_VERTEX } from "../src/render/three/building-shaders.js";

describe("wall material: the building form again at eye level (F6)", () => {
  it("gives each form of the concept its material", () => {
    expect(wallMaterialOf(BuildingForm.House)).toBe(WallMaterial.Brick);
    expect(wallMaterialOf(BuildingForm.Office)).toBe(WallMaterial.Glass);
    expect(wallMaterialOf(BuildingForm.Warehouse)).toBe(WallMaterial.Metal);
    expect(wallMaterialOf(BuildingForm.Factory)).toBe(WallMaterial.Metal);
    expect(wallMaterialOf(BuildingForm.Hall)).toBe(WallMaterial.Stone);
    expect(wallMaterialOf(BuildingForm.Hospital)).toBe(WallMaterial.Tile);
    expect(wallMaterialOf(BuildingForm.Shed)).toBe(WallMaterial.Boards);
    expect(wallMaterialOf(BuildingForm.Station)).toBe(WallMaterial.Steel);
    expect(wallMaterialOf(BuildingForm.School)).toBe(WallMaterial.Bands);
    expect(wallMaterialOf(BuildingForm.Post)).toBe(WallMaterial.Pilasters);
  });

  it("has a material for every one of the 17 forms, plaster where a form has none of its own", () => {
    expect(WALL_MATERIAL_OF_FORM).toHaveLength(BUILDING_FORMS.length);
    expect(BUILDING_FORMS).toHaveLength(17);
    expect(wallMaterialOf(BuildingForm.Shop)).toBe(WallMaterial.Plaster);
    expect(wallMaterialOf(BuildingForm.Power)).toBe(WallMaterial.Concrete);
    expect(wallMaterialOf(BuildingForm.Customs)).toBe(WallMaterial.Stone);
    expect(wallMaterialOf(99)).toBe(WallMaterial.Plaster);
  });

  it("keeps brick, glass, boards, tiles, steel, bands and pilasters for one meaning each, so a material does not mislead", () => {
    const users = (material: WallMaterial): number[] => WALL_MATERIAL_OF_FORM.flatMap((m, form) => (m === material ? [form] : []));
    expect(users(WallMaterial.Brick)).toEqual([BuildingForm.House]);
    expect(users(WallMaterial.Glass)).toEqual([BuildingForm.Office]);
    expect(users(WallMaterial.Boards)).toEqual([BuildingForm.Shed]);
    expect(users(WallMaterial.Tile)).toEqual([BuildingForm.Hospital]);
    expect(users(WallMaterial.Steel)).toEqual([BuildingForm.Station]);
    expect(users(WallMaterial.Bands)).toEqual([BuildingForm.School]);
    expect(users(WallMaterial.Pilasters)).toEqual([BuildingForm.Post]);
    expect(users(WallMaterial.Metal)).toEqual([BuildingForm.Warehouse, BuildingForm.Factory]);
  });

  it("draws station, school and post office each with a figure of its own that follows the windows", () => {
    const figures = (m: WallMaterial) => {
      const { band, pilaster, steel } = MATERIAL_LOOK[m];
      return [band, pilaster, steel].map((v) => v !== 1);
    };
    expect(figures(WallMaterial.Steel)).toEqual([false, false, true]);
    expect(figures(WallMaterial.Bands)).toEqual([true, false, false]);
    expect(figures(WallMaterial.Pilasters)).toEqual([false, true, false]);
    // No other material has a figure, so none of the older looks changes.
    for (const m of [WallMaterial.Plaster, WallMaterial.Brick, WallMaterial.Glass, WallMaterial.Metal, WallMaterial.Stone, WallMaterial.Tile, WallMaterial.Boards, WallMaterial.Concrete]) {
      expect(figures(m)).toEqual([false, false, false]);
    }
    // A material with a figure has no blocks: the shader skips the path of the blocks for it.
    for (const m of [WallMaterial.Steel, WallMaterial.Bands, WallMaterial.Pilasters]) {
      expect(MATERIAL_LOOK[m]).toMatchObject({ course: 0, tone: 0, across: 1, along: 1, rib: 0, base: 1 });
    }
    expect(BUILDING_FRAGMENT).toContain("material != MAT_PLASTER && vMatC.w < 0.5");
    // The steel frame is dark, the band under the windows darker, the pilasters lighter than their wall.
    expect(MATERIAL_LOOK[WallMaterial.Steel].steel).toBeLessThan(1);
    expect(MATERIAL_LOOK[WallMaterial.Bands].band).toBeLessThan(1);
    expect(MATERIAL_LOOK[WallMaterial.Pilasters].pilaster).toBeGreaterThan(1);
    // A pilaster fits between the windows of a post office; rivets are small and close.
    expect(2 * PILASTER_HALF).toBeLessThan(0.8);
    expect(STEEL_HALF).toBeLessThan(PILASTER_HALF);
    expect(RIVET_PITCH).toBeLessThan(0.5);
  });

  it("is the same table in the shader", () => {
    expect(BUILDING_VERTEX).toContain(`const int WALL_MATERIAL[17] = int[17](${WALL_MATERIAL_OF_FORM.join(", ")});`);
    const brick = MATERIAL_LOOK[WallMaterial.Brick];
    expect(BUILDING_VERTEX).toContain(`vec4(${[brick.course, brick.length, brick.shift, brick.tone].map((n) => n.toFixed(3)).join(", ")})`);
    expect(BUILDING_VERTEX).toContain("const vec4 MAT_A[11]");
    // The figures that follow the windows ride in the same table path: one more row, read in the vertex shader.
    const looks = Object.values(WallMaterial).map((m) => MATERIAL_LOOK[m]);
    expect(BUILDING_VERTEX).toContain(`const vec4 MAT_C[11] = vec4[11](${looks.map((l) => `vec4(${[l.band, l.pilaster, l.steel, hasFigure(l) ? 1 : 0].map((n) => n.toFixed(3)).join(", ")})`).join(", ")});`);
    // Only station, school and post office take the path of the figures; the other materials do not pay for it.
    expect(Object.values(WallMaterial).filter((m) => hasFigure(MATERIAL_LOOK[m]))).toEqual([WallMaterial.Steel, WallMaterial.Bands, WallMaterial.Pilasters]);
    expect(BUILDING_FRAGMENT).toContain("if (vMatC.w > 0.5 && matSeen > 0.0)");
    expect(BUILDING_VERTEX).toContain("vMatC = MAT_C[material];");
    expect(BUILDING_FRAGMENT).toContain(`const float PILASTER_HALF = ${PILASTER_HALF.toFixed(3)};`);
    expect(BUILDING_FRAGMENT).toContain(`const float MATERIAL_AT = ${MATERIAL_AT.toFixed(3)};`);
    expect(BUILDING_FRAGMENT).toContain(`const int MAT_PLASTER = ${WallMaterial.Plaster};`);
    expect(BUILDING_FRAGMENT).toContain(`const int MAT_GLASS = ${WallMaterial.Glass};`);
  });

  it("changes only brightness and structure: plaster is the plain wall, no material is far from it", () => {
    expect(MATERIAL_LOOK[WallMaterial.Plaster]).toMatchObject({ tone: 0, across: 1, along: 1, rib: 0, base: 1 });
    for (const look of Object.values(MATERIAL_LOOK)) {
      expect(look.base).toBeGreaterThan(0.8);
      expect(look.base).toBeLessThan(1.1);
      expect(look.length).toBeGreaterThan(0);
    }
    // Each material that is not plaster has a pattern of its own.
    const keys = Object.values(MATERIAL_LOOK).map((l) => JSON.stringify(l));
    expect(new Set(keys).size).toBe(keys.length);
  });

  it("draws the few large panels of concrete as strongly as stone, so they read from across a street", () => {
    const concrete = MATERIAL_LOOK[WallMaterial.Concrete];
    const stone = MATERIAL_LOOK[WallMaterial.Stone];
    // A wall of concrete has a tenth of the joints of a wall of bricks: weak ones are lost at 24 m.
    expect(concrete.course * concrete.length).toBeGreaterThan(4 * stone.course * stone.length);
    expect(concrete.across).toBeLessThanOrEqual(stone.across);
    expect(concrete.along).toBeLessThanOrEqual(stone.along);
    expect(concrete.tone).toBeGreaterThanOrEqual(stone.tone);
    // Its panels stay in line, which tells it from stone.
    expect(concrete.shift).toBe(0);
  });

  it("has a line in the city key that names every material", () => {
    const key = wallMaterialKey();
    expect(key.word.length).toBeGreaterThan(0);
    for (const word of ["brick", "glass", "sheet metal", "stone", "tiles", "boards", "steel frame", "bands", "pilasters"]) expect(key.meaning).toContain(word);
  });
});

describe("fading in: by the size on screen, never flickering", () => {
  it("shows the material from about 0.12 m per pixel, ornament from about 0.25", () => {
    expect(MATERIAL_AT).toBe(0.12);
    expect(TRIM_AT).toBe(0.12);
    expect(ORNAMENT_AT).toBe(0.25);
    expect(fadeIn(0.05, MATERIAL_AT)).toBe(1);
    expect(fadeIn(0.2, MATERIAL_AT)).toBe(0);
    expect(fadeIn(0.12, MATERIAL_AT)).toBeCloseTo(0.5, 5);
    expect(fadeIn(0.12, ORNAMENT_AT)).toBe(1);
    expect(fadeIn(0.4, ORNAMENT_AT)).toBe(0);
  });

  it("falls steadily with the distance", () => {
    let last = 1;
    for (let mpp = 0; mpp <= 0.3; mpp += 0.005) {
      const v = fadeIn(mpp, MATERIAL_AT);
      expect(v).toBeLessThanOrEqual(last + 1e-12);
      last = v;
    }
  });

  it("lets a pattern go before its period gets smaller than three pixels", () => {
    for (const period of Object.values(MATERIAL_LOOK).map(finestPeriod)) {
      expect(patternSeen(period, period / 6)).toBe(1);
      expect(patternSeen(period, period / 3)).toBe(0);
      expect(patternSeen(period, period / 2)).toBe(0);
    }
  });

  it("shows the bricks of a house where the material has come in, at eye level", () => {
    // At eye level a wall a few metres away is a few millimetres per pixel.
    expect(fadeIn(0.01, MATERIAL_AT) * patternSeen(finestPeriod(MATERIAL_LOOK[WallMaterial.Brick]), 0.01)).toBe(1);
    // In the overview (a metre per pixel and more) nothing of it is left.
    expect(fadeIn(1, MATERIAL_AT, 1.5)).toBe(0);
  });
});

describe("graphics levels: what means something stays, ornament may go", () => {
  it("shows the material on every level, later on the low ones", () => {
    const reach = DETAIL_LEVELS.map((level) => facadeDetailAt(level).materialReach);
    for (const r of reach) expect(r).toBeGreaterThan(0);
    for (let k = 1; k < reach.length; k++) expect(reach[k]!).toBeGreaterThan(reach[k - 1]!);
    expect(facadeDetailAt(3).materialReach).toBe(1);
    // On the lowest level the material comes in at 0.072 m per pixel instead of 0.12.
    expect(fadeIn(0.05, MATERIAL_AT, facadeDetailAt(1).materialReach)).toBe(1);
  });

  it("leaves ornament out on the lowest level only", () => {
    expect(facadeDetailAt(1).ornament).toBe(false);
    for (const level of [2, 3, 4, 5] as const) expect(facadeDetailAt(level).ornament).toBe(true);
  });

  it("knows the level of the settings the renderer passes", () => {
    for (const level of DETAIL_LEVELS) expect(levelOfSettings(DETAIL[level])).toBe(level);
    expect(levelOfSettings({ ...DETAIL[2] })).toBe(2);
    expect(levelOfSettings({ ...DETAIL[4], windowReach: 7 })).toBe(3);
  });
});

describe("curtains: a tone and a style from the ID of the type", () => {
  it("is fixed by the ID", () => {
    expect(trimOf("T:Shop.Order")).toBe(trimOf("T:Shop.Order"));
    const trims = new Set<number>();
    for (let k = 0; k < 400; k++) trims.add(trimOf(`T:Sample.Type${k}`));
    // Spread over all 32 variants.
    expect(trims.size).toBe(32);
    for (const t of trims) {
      expect(t).toBeGreaterThanOrEqual(0);
      expect(t).toBeLessThan(32);
    }
  });

  it("spreads tones and styles evenly enough", () => {
    const tones = new Array<number>(8).fill(0);
    const styles = new Array<number>(4).fill(0);
    for (let k = 0; k < 4000; k++) {
      const t = trimOf(`N:Namespace.Type${k}`);
      tones[curtainTone(t)]!++;
      styles[curtainStyle(t)]!++;
    }
    for (const n of tones) expect(n).toBeGreaterThan(300);
    for (const n of styles) expect(n).toBeGreaterThan(700);
  });

  it("uses only quiet, light fabric tones, never a strong colour", () => {
    expect(CURTAIN_TONES).toHaveLength(8);
    for (const [r, g, b] of CURTAIN_TONES) {
      const max = Math.max(r, g, b);
      const min = Math.min(r, g, b);
      expect(min).toBeGreaterThan(0.65); // light
      expect((max - min) / max).toBeLessThan(0.22); // low saturation
    }
    expect(BUILDING_FRAGMENT).toContain("const vec3 CURTAIN[8] = vec3[8](vec3(0.930, 0.920, 0.880)");
  });

  it("rides in the byte of 'guessed', which keeps its meaning", () => {
    for (const guessed of [false, true]) {
      for (let trim = 0; trim < 32; trim++) {
        const v = packGuessAndTrim(guessed, trim);
        expect(v).toBeLessThan(256);
        expect(unpackGuessAndTrim(v)).toEqual({ guessed, trim });
        expect(v % 2).toBe(guessed ? 1 : 0);
      }
    }
    // The vertex shader takes "guessed" from bit 0 and the trim from the bits above.
    expect(BUILDING_VERTEX).toContain("mod(iForm.z, 2.0)");
    expect(BUILDING_VERTEX).toContain("vTrim = floor(iForm.z * 0.5 + 0.01);");
  });

  it("are drawn by day only, so they never change the light of a window at night", () => {
    expect(BUILDING_FRAGMENT).toContain("drapeMask * ornate * (1.0 - uWindowGlow)");
    // The share of a pane that is lit comes from the glass alone.
    expect(BUILDING_FRAGMENT).toContain("lit = max(lit, glass * show * NEAR_GLOW * glow);");
  });
});
