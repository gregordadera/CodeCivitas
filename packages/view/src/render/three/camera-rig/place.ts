/**
 * Where the camera of the 3D city is and may be: the limits of the land, the pose and the orbit it has and is heading
 * to, the ground point in the centre of the screen, and a move of that point alone (mini map).
 */

import { Box3, Vector3 } from "three";
import type { CollisionGrid } from "../../collision.js";
import type { Orbit } from "../../map-view.js";
import type { Vec3 } from "../../math.js";
import { FLIGHT_SMOOTH_TIME } from "./common.js";
import type { RigHost } from "./host.js";
import type { RigState } from "./state.js";

/** What this part reads and calls of the rig and its other parts (`host.ts`). */
export type RigPlaceHost = Pick<
  RigHost,
  | "enabled"
  | "interrupt"
>;

/** Where the camera is and may be. */
export class RigPlace {
  constructor(
    private readonly st: RigState,
    private readonly host: RigPlaceHost,
  ) {}

  setWorld(minX: number, minZ: number, maxX: number, maxZ: number, grid: CollisionGrid | null, top = 0, also: ReadonlyArray<{ minX: number; minZ: number; maxX: number; maxZ: number } | null | undefined> = []): void {
    const extent = Math.max(100, maxX - minX, maxZ - minZ);
    const pad = extent * 0.1;
    const box = new Box3(new Vector3(minX - pad, 0, minZ - pad), new Vector3(maxX + pad, 0, maxZ + pad));
    for (const more of also) if (more) box.union(new Box3(new Vector3(more.minX, 0, more.minZ), new Vector3(more.maxX, 0, more.maxZ)));
    this.st.controls.setBoundary(box);
    this.st.controls.maxDistance = extent * 3;
    this.st.grid = grid;
    this.st.top = top;
  }

  get azimuth(): number {
    if (this.st.route && !this.st.route.map) return this.st.route.flight.to.azimuth;
    return this.st.controls.getSpherical(this.st.spherical, true).theta;
  }

  get minDistance(): number {
    return this.st.controls.minDistance;
  }

  get maxDistance(): number {
    return this.st.controls.maxDistance;
  }

  /** The orbit the camera is heading to. */
  heading(): Orbit {
    this.st.controls.getTarget(this.st.t, true);
    const s = this.st.controls.getSpherical(this.st.spherical, true);
    return { target: [this.st.t.x, this.st.t.y, this.st.t.z], distance: s.radius, polar: s.phi, azimuth: s.theta };
  }

  centre(): [number, number] {
    this.st.controls.getTarget(this.st.t, false);
    return [this.st.t.x, this.st.t.z];
  }

  lookAtGround(x: number, z: number, transition: boolean): void {
    if (!this.host.enabled) return;
    this.host.interrupt("user");
    this.st.keys.stop();
    this.st.controls.smoothTime = FLIGHT_SMOOTH_TIME;
    void this.st.controls.moveTo(x, 0, z, transition);
    this.st.hooks.invalidate();
  }

  pose(): [Vec3, Vec3] {
    this.st.controls.getPosition(this.st.p, false);
    this.st.controls.getTarget(this.st.t, false);
    return [
      [this.st.p.x, this.st.p.y, this.st.p.z],
      [this.st.t.x, this.st.t.y, this.st.t.z],
    ];
  }
}
