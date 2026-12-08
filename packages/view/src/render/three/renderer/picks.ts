/**
 * Picks in the 3D city and places on screen: the building, slab, aircraft, feature of the land or lot under a point of
 * the window, where a node stands on screen, and which cities and districts are in view.
 */

import { NodeKind } from "@codecivitas/core";
import { AIRPORT, pickAircraft } from "../../airport.js";
import { facadePoint, pickSlab } from "../../cutaway.js";
import { pickFeature, type LandFeature } from "../../land-scene.js";
import { lotHit } from "../../lots.js";
import { carParkAt } from "../../car-parks.js";
import { greensOf } from "../../greens.js";
import { pickSpecialBeside, specialSceneOf } from "../../special-places.js";
import { pixelsPerMetre } from "../../lod.js";
import { boxInFrustum, project, unprojectRay, type Ray, type Vec3 } from "../../math.js";
import { pickRay } from "../../pick.js";
import { NodeState, type AgentCallsHit, type LotHit } from "../../types.js";
import { pointerTarget } from "../../pointer-mark.js";
import type { RendererHost } from "./host.js";
import type { RendererState } from "./state.js";

/** Cities and districts count as "in view" from this size on screen (CSS pixels). */
const IN_VIEW_MIN_PX = 24;

/** What this part reads and calls of the renderer and its other parts (`host.ts`). */
export type ThreePicksHost = Pick<
  RendererHost,
  | "updateMatrices"
>;

/** Picks and places on screen. */
export class ThreePicks {
  constructor(
    private readonly st: RendererState,
    private readonly host: ThreePicksHost,
  ) {}

  pickSlab(clientX: number, clientY: number): number | null {
    const { canvas, rig, index, cut } = this.st;
    if (!canvas || !rig || !index || !cut || this.st.mapOn || this.st.cutLayer?.node !== cut.node) return null;
    const rect = canvas.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return null;
    this.host.updateMatrices();
    const ray = unprojectRay(this.st.inverse, ((clientX - rect.left) / rect.width) * 2 - 1, 1 - ((clientY - rect.top) / rect.height) * 2);
    const hit = pickSlab(ray, index.city.lot, cut.node * 4, cut.slabs);
    if (!hit) return null;
    // Something else in front of the opened building takes the pointer.
    const first = this.pickHit(ray);
    if (first && first.node !== cut.node && first.t < hit.t - 0.05) return null;
    return hit.slab;
  }

  pickAgent(clientX: number, clientY: number): string | null {
    const hit = this.pickAtAirport(clientX, clientY, false);
    return hit === null ? null : this.st.traffic!.aircraft[hit]!.name || null;
  }

  pickAgentCalls(clientX: number, clientY: number): AgentCallsHit | null {
    const hit = this.pickAtAirport(clientX, clientY, true);
    const small = hit === null ? null : this.st.traffic!.shuttles[hit]!;
    return small && small.name !== "" ? { name: small.name, calls: small.calls, running: small.running } : null;
  }

  /** The stand of the aircraft under the pointer, or with `small` the pad of the small aircraft there; else null. */
  private pickAtAirport(clientX: number, clientY: number, small: boolean): number | null {
    const { canvas, rig, traffic } = this.st;
    if (!canvas || !rig || !traffic || !this.st.airport) return null;
    const rect = canvas.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return null;
    this.host.updateMatrices();
    const ray = unprojectRay(this.st.inverse, ((clientX - rect.left) / rect.width) * 2 - 1, 1 - ((clientY - rect.top) / rect.height) * 2);
    const hit = small ? pickAircraft(ray, traffic.shuttles, AIRPORT.shuttle.scale) : pickAircraft(ray, traffic.aircraft);
    if (!hit) return null;
    // Something of the city in front of the aircraft takes the pointer.
    const first = this.pickHit(ray);
    if (first && first.t < hit.t) return null;
    return hit.stand;
  }

  pickFeature(clientX: number, clientY: number): LandFeature | null {
    const { canvas, rig, land } = this.st;
    if (!canvas || !rig) return null;
    const rect = canvas.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return null;
    this.host.updateMatrices();
    const ray = unprojectRay(this.st.inverse, ((clientX - rect.left) / rect.width) * 2 - 1, 1 - ((clientY - rect.top) / rect.height) * 2);
    // A car park lies on the free land of its city: where the ray meets the ground on one.
    const index = this.st.index;
    const parks = index && index.city.stage === "full" ? (greensOf(index.city).carParks ?? []) : [];
    const parkT = parks.length > 0 && ray.dy < -1e-6 ? -ray.oy / ray.dy : -1;
    const park = parkT >= 0 ? parks[carParkAt(parks, ray.ox + ray.dx * parkT, ray.oz + ray.dz * parkT)] : undefined;
    // A special place lies on the meadow of its city: only a building in front of it takes the pointer. Beside the
    // car park on its meadow it takes it only where the ray meets what stands (`pickSpecialBeside`).
    const place = this.st.special && index ? pickSpecialBeside(specialSceneOf(index.city), ray, park ? park.node : -1) : null;
    if (place) {
      const site = specialSceneOf(index!.city).sites[place.site]!;
      const first = this.pickHit(ray);
      const hidden = site.owner >= 0 && ((this.st.states?.[site.owner] ?? 0) & (NodeState.Hidden | NodeState.Dimmed)) !== 0;
      if (!hidden && !(first && first.surface !== "ground" && first.t < place.t - 0.05)) return { kind: "special", index: site.index };
    }
    // The car park, where nothing stands before it.
    if (park && ((this.st.states?.[park.node] ?? 0) & (NodeState.Hidden | NodeState.Dimmed)) === 0) {
      const first = this.pickHit(ray);
      if (!(first && first.surface !== "ground" && first.t < parkT - 0.05)) return { kind: "carPark", node: park.node };
    }
    if (!land || !this.st.landLayer) return null;
    const hit = pickFeature(land, ray);
    if (!hit) return null;
    // A building in front takes the pointer; the ground of land and regions lies under the landscape and does not.
    const first = this.pickHit(ray);
    if (first && first.t < hit.t - 0.05 && (first.surface !== "ground" || (this.st.index?.city.kind[first.node] ?? 0) > NodeKind.Region)) return null;
    return hit.feature;
  }

  pickLot(clientX: number, clientY: number): LotHit | null {
    const { canvas, rig, index } = this.st;
    if (!canvas || !rig || !index || index.city.stage !== "full") return null;
    const rect = canvas.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return null;
    this.host.updateMatrices();
    const ray = unprojectRay(this.st.inverse, ((clientX - rect.left) / rect.width) * 2 - 1, 1 - ((clientY - rect.top) / rect.height) * 2);
    return lotHit(index, ray, { lod: this.st.lod, states: this.st.states });
  }

  screenAim(node: number): { x: number; y: number; behind: boolean } | null {
    const { canvas, rig, index } = this.st;
    if (!canvas || !rig || !index) return null;
    const target = pointerTarget(index.city, this.st.drawnStates, node);
    if (!target) return null;
    const rect = canvas.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return null;
    this.host.updateMatrices();
    const p = project(this.st.viewProjection.elements, target.anchor[0], target.anchor[1], target.anchor[2]);
    const w = p[3]!;
    // Behind the camera the division by a negative w turned the point round: turned back, x and y give its direction.
    const behind = w <= 0;
    const nx = behind ? -p[0]! : p[0]!;
    const ny = behind ? -p[1]! : p[1]!;
    return { x: rect.left + ((nx + 1) / 2) * rect.width, y: rect.top + ((1 - ny) / 2) * rect.height, behind };
  }

  pick(clientX: number, clientY: number): number | null {
    const { canvas, rig } = this.st;
    if (!canvas || !rig || !this.st.index) return null;
    const rect = canvas.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return null;
    this.host.updateMatrices();
    const ray = unprojectRay(this.st.inverse, ((clientX - rect.left) / rect.width) * 2 - 1, 1 - ((clientY - rect.top) / rect.height) * 2);
    return this.pickHit(ray)?.node ?? null;
  }

  screenPoint(node: number, at?: number): { x: number; y: number } | null {
    const { canvas, rig, index } = this.st;
    if (!canvas || !rig || !index || node < 0 || node >= index.city.nodeCount) return null;
    const rect = canvas.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return null;
    this.host.updateMatrices();
    const { lot, height } = index.city;
    const o = node * 4;
    let point: Vec3 = [lot[o]! + lot[o + 2]! / 2, height[node] ?? 0, lot[o + 1]! + lot[o + 3]! / 2];
    if (at !== undefined && Number.isFinite(at) && !this.st.mapOn) {
      // A floor: the point on the side of the building that faces the eye, so the line ends on what is seen.
      rig.sizeEye(this.st.sizeEye);
      point = facadePoint(lot, o, Math.min(Math.max(0, at), point[1]), this.st.sizeEye[0], this.st.sizeEye[2]);
    }
    const p = project(this.st.viewProjection.elements, point[0], point[1], point[2]);
    if (p[3]! <= 0) return null;
    return { x: rect.left + ((p[0]! + 1) / 2) * rect.width, y: rect.top + ((1 - p[1]!) / 2) * rect.height };
  }

  inView(): number[] {
    const { index, rig, canvas } = this.st;
    if (!index || !rig || !canvas) return [];
    this.host.updateMatrices();
    const { kind, lot } = index.city;
    const eye = this.st.sizeEye;
    const ppm = pixelsPerMetre(canvas.clientHeight || 1, rig.camera.fov) * rig.sizeEye(eye);
    const out: number[] = [];
    for (const i of index.plates) {
      const k = kind[i];
      if (k !== NodeKind.City && k !== NodeKind.District) continue;
      if (this.st.states && this.st.states[i]! & NodeState.Hidden) continue;
      const o = i * 4;
      const x = lot[o]!;
      const z = lot[o + 1]!;
      const w = lot[o + 2]!;
      const d = lot[o + 3]!;
      if (!boxInFrustum(this.st.planes, x, z, x + w, z + d, index.subtreeHeight[i]!)) continue;
      const distance = Math.hypot(x + w / 2 - eye[0], eye[1], z + d / 2 - eye[2]);
      if ((Math.sqrt(w * d) * ppm) / Math.max(1e-3, distance) >= IN_VIEW_MIN_PX) out.push(i);
    }
    return out;
  }

  pickHit(ray: Ray, throughOutline = true) {
    return this.st.index ? pickRay(this.st.index, ray, { lod: this.st.lod, states: this.st.drawnStates, ignoreBuilding: throughOutline ? this.st.occluder : -1 }) : null;
  }
}
