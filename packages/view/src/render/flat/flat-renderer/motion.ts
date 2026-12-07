/**
 * How the camera of the 2D map moves: framings and flights, gliding into the free part of the canvas, the wheel, drags
 * that fling, pinches, keys, looking at a place on the ground. A user input ends a flight and a slow turn.
 */

import { Drive, type DriveInput } from "../../drive.js";
import {
  ancestorAtLevel,
  boxOfNodes,
  defaultDistance,
  fitsFree,
  frameInsets,
  freeArea,
  shareInFree,
  type FrameInsets,
  type ScreenRect,
} from "../../framing.js";
import { reducedMotion } from "../../motion-pref.js";
import type { FrameRequest, OrbitEnd } from "../../types.js";
import { flatFlight, flightMs, poseEquals, type FlatFlight, type FlatPose } from "../flat-camera.js";
import type { FlatHost } from "./host.js";
import type { MapState } from "./state.js";

/** The wheel: how much one pixel of scrolling zooms, and how fast the view follows. */
const WHEEL_ZOOM = 0.0018;
const ZOOM_EASE_MS = 70;

/** A press must move this far before it moves the map, so a click does not nudge it. */
const PAN_SLOP_PX = 3;

/** Gliding out after a fling: the speed halves in about this long. */
const GLIDE_HALF_MS = 110;

interface Flight {
  flight: FlatFlight;
  start: number;
  ms: number;
  resolve: () => void;
  reject: (error: Error) => void;
}

/** What this part reads and calls of the renderer and its other parts (`host.ts`). */
export type FlatMotionHost = Pick<
  FlatHost,
  | "canAnimate"
  | "invalidate"
  | "reach"
  | "startFade"
>;

/** The motion of the camera and the input that moves it. */
export class FlatMotion {
  private flight: Flight | null = null;
  private zoomTarget: FlatPose | null = null;
  private glide: { vx: number; vy: number; last: number } | null = null;
  private readonly drive_ = new Drive();
  private orbitEnd: ((end: OrbitEnd) => void) | null = null;
  private pointers = new Map<number, { x: number; y: number }>();
  private press: { x: number; y: number; panning: boolean } | null = null;
  private pinch: { distance: number; x: number; y: number } | null = null;
  private velocity = { vx: 0, vy: 0, at: 0 };

  constructor(
    private readonly map: MapState,
    private readonly host: FlatMotionHost,
  ) {}

  /** The insets of the free part of the canvas, for a framing now. */
  private insetsNow(): FrameInsets | undefined {
    if (!this.map.frameCover) return undefined;
    return frameInsets(this.map.camera.width, this.map.camera.height, this.map.frameCover());
  }

  frame(request: FrameRequest): Promise<void> {
    const index = this.map.index;
    if (!index || this.map.state === "unmounted" || this.map.state === "disposed") return Promise.reject(new Error("frame: the renderer is not mounted or has no city"));
    const nodes = request.nodes.filter((i) => Number.isInteger(i) && i >= 0 && i < index.city.nodeCount);
    let level = request.distance === "floors" ? "close" : (request.distance ?? defaultDistance(index, nodes));
    // An opened building: on the map, where no floors show, the building from close by.
    if (request.distance === "floors") level = "close";
    const framed = nodes.length === 0 || level === "land" ? [0] : nodes.map((i) => ancestorAtLevel(index, i, level));
    const to = this.map.camera.framing(boxOfNodes(index, framed), level, this.insetsNow());
    // Where motion is reduced a flight becomes a short cross-fade: the place changes, nothing flies.
    const fade = request.transition === "fade" || (request.transition === "fly" && reducedMotion());
    return this.flyTo(to, request.transition !== "fly", request.durationMs, request.durationMaxMs, fade);
  }

  private flyTo(to: FlatPose, cut: boolean, durationMs?: number, durationMaxMs?: number, fade = false): Promise<void> {
    this.endOrbit("superseded");
    this.zoomTarget = null;
    this.glide = null;
    this.endFlight(false);
    if (cut || !this.host.canAnimate()) {
      if (fade && this.map.state === "ok" && !document.hidden) this.host.startFade();
      this.setPose(to);
      return Promise.resolve();
    }
    const flight = flatFlight(this.map.camera.pose, to, this.map.camera.width);
    return new Promise<void>((resolve, reject) => {
      this.flight = { flight, start: performance.now(), ms: flightMs(flight, durationMs, durationMaxMs), resolve, reject };
      this.host.invalidate();
    });
  }

  /** The box of the nodes on screen, in normalised device coordinates. */
  private screenRect(nodes: readonly number[]): ScreenRect | null {
    const index = this.map.index;
    if (!index || nodes.length === 0) return null;
    const { camera } = this.map;
    const box = boxOfNodes(index, nodes);
    const [x0, y0] = camera.toScreen(box.minX, box.minZ);
    const [x1, y1] = camera.toScreen(box.maxX, box.maxZ);
    return { x0: (x0 / camera.width) * 2 - 1, x1: (x1 / camera.width) * 2 - 1, y0: 1 - (y1 / camera.height) * 2, y1: 1 - (y0 / camera.height) * 2 };
  }

  framedShare(nodes: readonly number[]): number {
    const insets = this.insetsNow();
    return shareInFree(this.screenRect(nodes), insets ? freeArea(insets, this.map.camera.width, this.map.camera.height) : undefined);
  }

  glideIntoFree(nodes: readonly number[]): Promise<void> {
    const index = this.map.index;
    if (!index || this.map.state === "unmounted" || this.map.state === "disposed") return Promise.reject(new Error("glideIntoFree: the renderer is not mounted or has no city"));
    const valid = nodes.filter((i) => Number.isInteger(i) && i >= 0 && i < index.city.nodeCount);
    if (valid.length === 0) return Promise.resolve();
    const { camera } = this.map;
    const insets = this.insetsNow();
    const free = insets ? freeArea(insets, camera.width, camera.height) : undefined;
    const rect = this.screenRect(valid);
    // Larger than the free part: framed anew, as a flight to it would.
    if (!rect || !fitsFree(rect, free)) return this.frame({ nodes: valid, transition: "fly" });
    const box = boxOfNodes(index, valid);
    const pose = camera.pose;
    const i = insets ?? { left: 0, top: 0, right: 0, bottom: 0 };
    // The middle of the box to the middle of the free part, at the same scale.
    const to = camera.clamp({ x: (box.minX + box.maxX) / 2 - (i.left - i.right) / 2 / pose.scale, z: (box.minZ + box.maxZ) / 2 - (i.top - i.bottom) / 2 / pose.scale, scale: pose.scale });
    return this.flyTo(to, false);
  }

  get flying(): boolean {
    return this.flight !== null;
  }

  orbit(secondsPerTurn: number | null): Promise<OrbitEnd> {
    // The map does not turn. It waits for what would have ended a turn: the user, a flight, or a call to stop.
    this.endOrbit("superseded");
    if (secondsPerTurn === null) return Promise.resolve("stopped");
    return new Promise<OrbitEnd>((resolve) => (this.orbitEnd = resolve));
  }

  drive(input: DriveInput | null): void {
    if (input) this.userMoved();
    this.drive_.set(input);
    this.host.invalidate();
  }

  lookAtGround(x: number, z: number, transition: "fly" | "cut" = "fly"): void {
    if (!this.map.index || !Number.isFinite(x) || !Number.isFinite(z)) return;
    this.userMoved();
    const to = this.map.camera.clamp({ ...this.map.camera.pose, x, z });
    if (transition === "cut" || !this.host.canAnimate()) return this.setPose(to);
    const flight = flatFlight(this.map.camera.pose, to, this.map.camera.width);
    this.flight = { flight, start: performance.now(), ms: Math.min(600, flightMs(flight)), resolve: () => {}, reject: () => {} };
    this.host.invalidate();
  }

  /**
   * Shows the ground a view of the 3D city showed (`GroundView.outline`, x and z pairs), as far as it lies on the land:
   * the map takes over from the city over the same place.
   */
  showGround(outline: ArrayLike<number>): void {
    if (!this.map.index || outline.length < 6) return;
    const r = this.host.reach();
    let minX = Infinity;
    let minZ = Infinity;
    let maxX = -Infinity;
    let maxZ = -Infinity;
    for (let k = 0; k + 1 < outline.length; k += 2) {
      const x = Math.min(r.maxX, Math.max(r.minX, outline[k]!));
      const z = Math.min(r.maxZ, Math.max(r.minZ, outline[k + 1]!));
      minX = Math.min(minX, x);
      minZ = Math.min(minZ, z);
      maxX = Math.max(maxX, x);
      maxZ = Math.max(maxZ, z);
    }
    if (!(maxX > minX) || !(maxZ > minZ)) return;
    this.setPose(this.map.camera.framing({ minX, minZ, maxX, maxZ }, "land", this.insetsNow()));
  }

  holdCamera(hold: boolean): void {
    this.map.held = hold;
    if (hold) {
      this.press = null;
      this.pinch = null;
      this.glide = null;
    }
  }

  /** Moves the camera on: a flight, the wheel, a glide, the keys. Returns true while something still moves. */
  advance(now: number, dt: number): boolean {
    let moving = false;
    const f = this.flight;
    if (f) {
      const t = Math.min(1, (now - f.start) / f.ms);
      this.map.camera.pose = this.map.camera.clamp(f.flight.at(t));
      if (t >= 1) {
        this.flight = null;
        f.resolve();
      } else moving = true;
    }
    if (this.zoomTarget) {
      const k = 1 - Math.exp(-(dt * 1000) / ZOOM_EASE_MS);
      const p = this.map.camera.pose;
      const q = this.zoomTarget;
      const scale = Math.exp(Math.log(p.scale) + (Math.log(q.scale) - Math.log(p.scale)) * k);
      const next = { x: p.x + (q.x - p.x) * k, z: p.z + (q.z - p.z) * k, scale };
      if (Math.abs(Math.log(q.scale / scale)) < 1e-3 && Math.abs(q.x - next.x) * scale < 0.3 && Math.abs(q.z - next.z) * scale < 0.3) {
        this.map.camera.pose = q;
        this.zoomTarget = null;
      } else {
        this.map.camera.pose = next;
        moving = true;
      }
    }
    if (this.glide) {
      const g = this.glide;
      const decay = Math.pow(0.5, (dt * 1000) / GLIDE_HALF_MS);
      g.vx *= decay;
      g.vy *= decay;
      this.map.camera.pose = this.map.camera.panned(g.vx * dt, g.vy * dt);
      if (Math.hypot(g.vx, g.vy) < 20) this.glide = null;
      else moving = true;
    }
    if (this.drive_.active) {
      // Keys move over the ground at a share of what the screen shows per second, as in the city.
      const distance = this.map.camera.height / this.map.camera.pose.scale;
      const step = this.drive_.step(dt, distance);
      if (step) this.map.camera.pose = this.map.camera.clamp({ ...this.map.camera.pose, x: this.map.camera.pose.x + step.right, z: this.map.camera.pose.z - step.forward });
      moving = this.drive_.active;
    }
    return moving;
  }

  /**
   * Where the camera will be in `ms` milliseconds, as far as the map knows: along a flight, at the pose the wheel
   * zooms to, where a glide carries it. A drag and the keys go where the user takes them: the pose now.
   */
  poseAhead(ms: number): FlatPose {
    const f = this.flight;
    if (f) return this.map.camera.clamp(f.flight.at(Math.min(1, Math.max(0, (performance.now() + ms - f.start) / f.ms))));
    if (this.zoomTarget) return this.zoomTarget;
    const g = this.glide;
    if (g) {
      // The speed halves every `GLIDE_HALF_MS`: the way in `ms` is its integral.
      const way = (GLIDE_HALF_MS / 1000 / Math.LN2) * (1 - Math.pow(0.5, ms / GLIDE_HALF_MS));
      return this.map.camera.panned(g.vx * way, g.vy * way);
    }
    return this.map.camera.pose;
  }

  private local(e: { clientX: number; clientY: number }): [number, number] {
    const rect = this.map.input!.getBoundingClientRect();
    return [e.clientX - rect.left, e.clientY - rect.top];
  }

  private setPose(pose: FlatPose): void {
    const before = this.map.camera.pose;
    this.map.camera.pose = this.map.camera.clamp(pose);
    if (!poseEquals(before, this.map.camera.pose)) for (const h of this.map.handlers) h();
    this.host.invalidate();
  }

  /** A user input moves the camera: a flight ends where it is (rejected), a slow turn hears it was the user. */
  private userMoved(): void {
    this.endFlight(true);
    this.endOrbit("user");
  }

  endFlight(interrupted: boolean): void {
    const f = this.flight;
    if (!f) return;
    this.flight = null;
    if (interrupted) f.reject(new Error("the flight was interrupted"));
    else f.resolve();
  }

  endOrbit(end: OrbitEnd): void {
    const done = this.orbitEnd;
    this.orbitEnd = null;
    done?.(end);
  }

  resetCamera(): void {
    const index = this.map.index;
    if (!index) return;
    this.setPose(this.map.camera.framing(boxOfNodes(index, [0]), "land", this.insetsNow()));
  }

  readonly onPointerDown = (e: PointerEvent): void => {
    if (this.map.held || !this.map.index) return;
    this.pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    this.glide = null;
    if (this.pointers.size === 1) {
      this.press = { x: e.clientX, y: e.clientY, panning: false };
      this.velocity = { vx: 0, vy: 0, at: performance.now() };
    } else if (this.pointers.size === 2) this.startPinch();
  };

  private startPinch(): void {
    const [a, b] = [...this.pointers.values()];
    if (!a || !b) return;
    this.pinch = { distance: Math.max(1, Math.hypot(a.x - b.x, a.y - b.y)), x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
    this.press = null;
    this.userMoved();
  }

  readonly onPointerMove = (e: PointerEvent): void => {
    const last = this.pointers.get(e.pointerId);
    if (!last || this.map.held) return;
    const dx = e.clientX - last.x;
    const dy = e.clientY - last.y;
    last.x = e.clientX;
    last.y = e.clientY;
    if (this.pinch && this.pointers.size >= 2) {
      const [a, b] = [...this.pointers.values()];
      if (!a || !b) return;
      const distance = Math.max(1, Math.hypot(a.x - b.x, a.y - b.y));
      const cx = (a.x + b.x) / 2;
      const cy = (a.y + b.y) / 2;
      const [lx, ly] = this.local({ clientX: cx, clientY: cy });
      let pose = this.map.camera.zoomedAt(distance / this.pinch.distance, lx, ly);
      pose = this.map.camera.panned(cx - this.pinch.x, cy - this.pinch.y, pose);
      this.pinch = { distance, x: cx, y: cy };
      this.zoomTarget = null;
      this.setPose(pose);
      return;
    }
    const press = this.press;
    if (!press) return;
    if (!press.panning) {
      if (Math.hypot(e.clientX - press.x, e.clientY - press.y) < PAN_SLOP_PX) return;
      press.panning = true;
      this.userMoved();
      this.zoomTarget = null;
      // The slop counts: the ground under the pointer is where it was pressed.
      this.setPose(this.map.camera.panned(e.clientX - press.x - dx, e.clientY - press.y - dy));
    }
    const now = performance.now();
    const dt = Math.max(1, now - this.velocity.at);
    // Speed of the last moves, smoothed: what a fling carries on with.
    const k = Math.min(1, dt / 50);
    this.velocity = { vx: this.velocity.vx * (1 - k) + (dx / dt) * 1000 * k, vy: this.velocity.vy * (1 - k) + (dy / dt) * 1000 * k, at: now };
    this.setPose(this.map.camera.panned(dx, dy));
  };

  readonly onPointerUp = (e: PointerEvent): void => {
    if (!this.pointers.delete(e.pointerId)) return;
    if (this.pointers.size === 1) {
      // One finger of a pinch stays: it pans on from where it is.
      const [rest] = [...this.pointers.values()];
      this.pinch = null;
      if (rest) this.press = { x: rest.x, y: rest.y, panning: true };
      return;
    }
    if (this.pointers.size > 0) return;
    const press = this.press;
    this.press = null;
    this.pinch = null;
    if (press?.panning && this.host.canAnimate() && performance.now() - this.velocity.at < 60) {
      const speed = Math.hypot(this.velocity.vx, this.velocity.vy);
      if (speed > 200) {
        this.glide = { vx: this.velocity.vx, vy: this.velocity.vy, last: performance.now() };
        this.host.invalidate();
      }
    }
  };

  readonly onWheel = (e: WheelEvent): void => {
    if (!this.map.index) return;
    e.preventDefault();
    this.userMoved();
    this.glide = null;
    const unit = e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? this.map.camera.height : 1;
    const factor = Math.exp(-e.deltaY * unit * WHEEL_ZOOM);
    const [x, y] = this.local(e);
    const from = this.zoomTarget ?? this.map.camera.pose;
    const to = this.map.camera.zoomedAt(factor, x, y, from);
    if (!this.host.canAnimate()) return this.setPose(to);
    this.zoomTarget = to;
    this.host.invalidate();
  };

  readonly onContextMenu = (e: Event): void => {
    // The right button pans like the left one; no menu of the browser over the city.
    e.preventDefault();
  };
}
