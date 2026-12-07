/**
 * What lies under a point of the 2D map: a ray straight down through the same tile → block → building walk as the 3D
 * city, aircraft at the airport, special places, car parks and the landscape, lots; and where a node lies on screen.
 */

import { NodeKind } from "@codecivitas/core";
import { AIRPORT, pickAircraft } from "../../airport.js";
import { carParkAt } from "../../car-parks.js";
import { greensOf } from "../../greens.js";
import { groundFeature, type LandFeature } from "../../land-scene.js";
import { lotHit } from "../../lots.js";
import type { Ray } from "../../math.js";
import { pickRay } from "../../pick.js";
import { pointerTarget } from "../../pointer-mark.js";
import { specialAt, specialSceneOf } from "../../special-places.js";
import { NodeState, type AgentCallsHit, type LotHit } from "../../types.js";
import type { MapState } from "./state.js";

/** Cities and districts count as "in view" from this size on screen (CSS pixels), as in the city. */
const IN_VIEW_MIN_PX = 24;

/** What lies under a point, and where a node is on screen. */
export class FlatPicks {
  constructor(private readonly map: MapState) {}

  screenAim(node: number): { x: number; y: number; behind: boolean } | null {
    const target = pointerTarget(this.map.index?.city ?? null, this.map.drawnStates, node);
    const input = this.map.input;
    if (!target || !input) return null;
    const rect = input.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return null;
    const [x, y] = this.map.camera.toScreen(target.anchor[0], target.anchor[2]);
    return { x: rect.left + x, y: rect.top + y, behind: false };
  }

  pick(clientX: number, clientY: number): number | null {
    const ray = this.rayAt(clientX, clientY);
    if (!ray || !this.map.index) return null;
    return pickRay(this.map.index, ray, { states: this.map.states })?.node ?? null;
  }

  pickAgent(clientX: number, clientY: number): string | null {
    const ray = this.rayAt(clientX, clientY);
    const traffic = this.map.traffic;
    if (!ray || !traffic || !this.map.index) return null;
    const hit = pickAircraft(ray, traffic.aircraft);
    if (!hit) return null;
    return traffic.aircraft[hit.stand]!.name || null;
  }

  pickAgentCalls(clientX: number, clientY: number): AgentCallsHit | null {
    const ray = this.rayAt(clientX, clientY);
    const traffic = this.map.traffic;
    if (!ray || !traffic || !this.map.index) return null;
    const hit = pickAircraft(ray, traffic.shuttles, AIRPORT.shuttle.scale);
    const small = hit ? traffic.shuttles[hit.stand]! : null;
    return small && small.name !== "" ? { name: small.name, calls: small.calls, running: small.running } : null;
  }

  pickFeature(clientX: number, clientY: number): LandFeature | null {
    const ray = this.rayAt(clientX, clientY);
    const { land, index } = this.map;
    if (!ray || !index) return null;
    const node = pickRay(index, ray, { states: this.map.states });
    // The sign of a special place lies on the meadow of its city: only a building on it takes the pointer.
    const sites = specialSceneOf(index.city).sites;
    const site = sites[specialAt(sites, ray.ox, ray.oz)];
    if (site && (!node || node.surface === "ground")) {
      const away = site.owner >= 0 && ((this.map.states?.[site.owner] ?? 0) & (NodeState.Hidden | NodeState.Dimmed)) !== 0;
      if (!away) return { kind: "special", index: site.index };
    }
    // A car park lies on the free land of its city.
    const parks = index.city.stage === "full" ? (greensOf(index.city).carParks ?? []) : [];
    const park = parks[carParkAt(parks, ray.ox, ray.oz)];
    if (park && (!node || node.surface === "ground") && ((this.map.states?.[park.node] ?? 0) & (NodeState.Hidden | NodeState.Dimmed)) === 0) return { kind: "carPark", node: park.node };
    if (!land) return null;
    // A city, a district or a building on top takes the pointer; the ground of land and regions lies under the landscape.
    if (node && (node.surface !== "ground" || index.city.kind[node.node]! > NodeKind.Region)) return null;
    return groundFeature(land, ray.ox, ray.oz);
  }

  pickLot(clientX: number, clientY: number): LotHit | null {
    const ray = this.rayAt(clientX, clientY);
    const index = this.map.index;
    if (!ray || !index || index.city.stage !== "full") return null;
    return lotHit(index, ray, { states: this.map.states });
  }

  inView(): number[] {
    const index = this.map.index;
    if (!index) return [];
    const v = this.map.camera.visible();
    const { kind, lot } = index.city;
    const scale = this.map.camera.pose.scale;
    const out: number[] = [];
    for (const i of index.plates) {
      const k = kind[i];
      if (k !== NodeKind.City && k !== NodeKind.District) continue;
      if (this.map.states && this.map.states[i]! & NodeState.Hidden) continue;
      const o = i * 4;
      const x = lot[o]!;
      const z = lot[o + 1]!;
      const w = lot[o + 2]!;
      const d = lot[o + 3]!;
      if (x > v.maxX || x + w < v.minX || z > v.maxZ || z + d < v.minZ) continue;
      if (Math.sqrt(w * d) * scale >= IN_VIEW_MIN_PX) out.push(i);
    }
    return out;
  }

  screenPoint(node: number): { x: number; y: number } | null {
    const { input, index } = this.map;
    if (!input || !index || node < 0 || node >= index.city.nodeCount) return null;
    const rect = input.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return null;
    const o = node * 4;
    const lot = index.city.lot;
    const [x, y] = this.map.camera.toScreen(lot[o]! + lot[o + 2]! / 2, lot[o + 1]! + lot[o + 3]! / 2);
    return { x: rect.left + x, y: rect.top + y };
  }

  private rayAt(clientX: number, clientY: number): Ray | null {
    const input = this.map.input;
    if (!input || !this.map.index) return null;
    const rect = input.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return null;
    const [x, z] = this.map.camera.toWorld(clientX - rect.left, clientY - rect.top);
    if (!Number.isFinite(x) || !Number.isFinite(z)) return null;
    // Straight down from above everything: the first thing met is what the map shows on top.
    return { ox: x, oy: 1e4, oz: z, dx: 0, dy: -1, dz: 0 };
  }
}
