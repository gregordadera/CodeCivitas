import { allocateCity, buildCity, checkCity, NodeKind, type CityPackage } from "@codecivitas/core";
import { generateModel, PRESETS, type ModelShape, type PresetName } from "../../sample/src/generator.js";
import { invert, lookAt, multiply, perspective, type Vec3 } from "../src/render/math.js";

/** City from the model generator and the layout in core, as the development page uses it. */
/** `shape` overrides the preset's (`layered`), e.g. `tangled` for a test that needs one knot of many cities. */
export function sampleCity(preset: PresetName, seed = 7, shape?: ModelShape): CityPackage {
  return buildCity(generateModel({ ...PRESETS[preset], seed, members: false, ...(shape ? { shape } : {}) })).city;
}

export interface GridCity {
  city: CityPackage;
  cities: number[];
  districts: number[];
  /** Buildings per district, row by row. */
  buildings: number[][];
}

/**
 * Small hand-made city with known coordinates:
 * land 0..220 × 0..110, two cities side by side, two districts per city, 3 × 3 buildings per district.
 * Buildings are 6 × 6 m on a 10 m pitch; heights are 5, 10, …, 45 m within a district.
 */
export function gridCity(): GridCity {
  interface N { kind: number; parent: number; lot: [number, number, number, number]; height: number; label: string }
  const nodes: N[] = [{ kind: NodeKind.Land, parent: -1, lot: [0, 0, 220, 110], height: 0, label: "Land" }];
  const cities: number[] = [];
  const districts: number[] = [];
  const buildings: number[][] = [];
  for (let c = 0; c < 2; c++) {
    const cx = 10 + c * 110;
    const cityIndex = nodes.length;
    cities.push(cityIndex);
    nodes.push({ kind: NodeKind.City, parent: 0, lot: [cx, 10, 90, 90], height: 0, label: `City${c}` });
    for (let d = 0; d < 2; d++) {
      const dx = cx + 5 + d * 42;
      const districtIndex = nodes.length;
      districts.push(districtIndex);
      nodes.push({ kind: NodeKind.District, parent: cityIndex, lot: [dx, 15, 38, 38], height: 0, label: `District${c}${d}` });
      const list: number[] = [];
      for (let r = 0; r < 3; r++) {
        for (let k = 0; k < 3; k++) {
          list.push(nodes.length);
          nodes.push({ kind: NodeKind.Building, parent: districtIndex, lot: [dx + 4 + k * 10, 19 + r * 10, 6, 6], height: 5 * (r * 3 + k + 1), label: `B${c}${d}${r}${k}` });
        }
      }
      buildings.push(list);
    }
  }
  const city = allocateCity(nodes.length, { provider: "test", solution: "Grid.sln" }, "full");
  city.strings = nodes.map((n) => n.label);
  city.palette = ["#888888", "#6b8fb5", "#7fae8a"];
  nodes.forEach((n, i) => {
    city.kind[i] = n.kind;
    city.parent[i] = n.parent;
    city.idRef[i] = i;
    city.labelRef[i] = i;
    city.lot.set(n.lot, i * 4);
    city.height[i] = n.height;
    city.color[i] = n.kind === NodeKind.Land ? 0 : 1;
  });
  // Subtree ends: the next node that is not a descendant.
  for (let i = nodes.length - 1; i >= 0; i--) {
    let end = i + 1;
    while (end < nodes.length && isDescendant(nodes, end, i)) end++;
    city.subtreeEnd[i] = end;
  }
  city.bounds = { minX: 0, minZ: 0, maxX: 220, maxZ: 110, maxHeight: 45 };
  const problems = checkCity(city);
  if (problems.length > 0) throw new Error(`gridCity is invalid: ${problems.join("; ")}`);
  return { city, cities, districts, buildings };
}

function isDescendant(nodes: { parent: number }[], node: number, ancestor: number): boolean {
  for (let i = nodes[node]!.parent; i >= 0; i = nodes[i]!.parent) if (i === ancestor) return true;
  return false;
}

export interface TestCamera {
  eye: Vec3;
  viewProjection: Float64Array;
  inverse: Float64Array;
  fovY: number;
  aspect: number;
}

export function camera(eye: Vec3, target: Vec3, fovY = 45, aspect = 16 / 9, near = 0.5, far = 1e5): TestCamera {
  const viewProjection = multiply(perspective(fovY, aspect, near, far), lookAt(eye, target));
  return { eye, viewProjection, inverse: invert(viewProjection), fovY, aspect };
}

/** Centre of the roof of a building. */
export function roofCentre(city: CityPackage, i: number): Vec3 {
  return [city.lot[i * 4]! + city.lot[i * 4 + 2]! / 2, city.height[i]!, city.lot[i * 4 + 1]! + city.lot[i * 4 + 3]! / 2];
}
