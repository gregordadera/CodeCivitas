import type { CityPackage, ServerMessage, ViewCapabilities, ViewMessage } from "@codecivitas/core";
import type { SeenStorage } from "../src/app/first-start.js";
import type { Bridge } from "../src/bridge/types.js";
import type { CityRenderer, FrameRequest, OrbitEnd, RenderArc } from "../src/render/types.js";

/**
 * Renderer double for the first start: records what it is asked to do and lets a test decide when the build-up
 * ends, what ends a turn of the camera and how long a flight takes.
 */
export class StageRenderer implements CityRenderer {
  loaded: CityPackage | null = null;
  states = new Uint8Array(0);
  arcs: ReadonlyArray<RenderArc> = [];
  frames: FrameRequest[] = [];
  /** Map from above on or off, as last set. */
  mapView = false;
  /** Start delays of every `grow` call. */
  grows: Float32Array[] = [];
  /** Arguments of every `orbit` call, null = stop. */
  orbits: (number | null)[] = [];
  suspended = false;
  /** `real` = flights take their `durationMs`, `never` = they do not arrive, `instant` = they arrive at once. */
  flights: "instant" | "real" | "never" = "instant";
  private growing: (() => void)[] = [];
  private turning: ((end: OrbitEnd) => void) | null = null;
  private flying: ((error: unknown) => void) | null = null;

  mount() {}
  load(city: CityPackage) {
    this.loaded = city;
  }
  setStates(states: Uint8Array) {
    this.states = new Uint8Array(states);
  }
  setColors() {}
  setArcs(arcs: ReadonlyArray<RenderArc>) {
    this.arcs = arcs;
  }
  setDaylight() {}

  grow(starts: Float32Array | null) {
    if (!starts) return Promise.resolve();
    this.grows.push(starts);
    return new Promise<void>((resolve) => this.growing.push(resolve));
  }
  /** The last building stands. */
  finishGrowth() {
    this.growing.splice(0).forEach((resolve) => resolve());
  }

  orbit(secondsPerTurn: number | null) {
    this.orbits.push(secondsPerTurn);
    this.endOrbit("stopped");
    if (secondsPerTurn === null) return Promise.resolve<OrbitEnd>("stopped");
    return new Promise<OrbitEnd>((resolve) => (this.turning = resolve));
  }
  get orbiting(): boolean {
    return this.turning !== null;
  }
  endOrbit(end: OrbitEnd) {
    const turning = this.turning;
    this.turning = null;
    turning?.(end);
  }

  frame(request: FrameRequest) {
    this.frames.push(request);
    this.endOrbit("superseded");
    if (this.flights === "instant" || request.transition !== "fly") return Promise.resolve();
    return new Promise<void>((resolve, reject) => {
      this.flying = reject;
      if (this.flights === "real") setTimeout(resolve, request.durationMs ?? 800);
    });
  }
  /** The camera notices a pointer or the wheel during a flight. */
  interruptFlight() {
    this.flying?.({ name: "FlightInterrupted", reason: "user" });
    this.flying = null;
  }

  pick() {
    return null;
  }
  onCameraChange() {
    return () => {};
  }
  inView() {
    return [];
  }
  screenPoint() {
    return null;
  }
  setCutaway() {}
  pickSlab() {
    return null;
  }
  drive() {}
  setMapView(on: boolean) {
    this.mapView = on;
  }
  groundView() {
    return null;
  }
  lookAtGround() {}
  setDetail() {}
  onDetailChange() {
    return () => {};
  }
  stats() {
    return { fps: 0, drawCalls: 0, triangles: 0, gpu: "fake", lod: "" };
  }
  suspend() {
    this.suspended = true;
  }
  resume() {
    this.suspended = false;
  }
  dispose() {}
}

export class MemoryStorage implements SeenStorage {
  readonly items = new Map<string, string>();
  getItem(key: string) {
    return this.items.get(key) ?? null;
  }
  setItem(key: string, value: string) {
    this.items.set(key, value);
  }
}

/** Bridge double: a test plays the server with `receive` and reads what the view sent. */
export class StageBridge implements Bridge {
  readonly capabilities: ViewCapabilities = { host: "window", webgl: true, toolCalls: false, speech: false };
  sent: ViewMessage[] = [];
  private handlers: ((message: ServerMessage) => void)[] = [];
  connect() {
    return Promise.resolve();
  }
  send(message: ViewMessage) {
    this.sent.push(message);
  }
  onMessage(handler: (message: ServerMessage) => void) {
    this.handlers.push(handler);
    return () => {};
  }
  onConnectionChange() {
    return () => {};
  }
  close() {}
  receive(message: ServerMessage) {
    this.handlers.forEach((handler) => handler(message));
  }
  all<T extends ViewMessage["type"]>(type: T): Extract<ViewMessage, { type: T }>[] {
    return this.sent.filter((m) => m.type === type) as Extract<ViewMessage, { type: T }>[];
  }
  last<T extends ViewMessage["type"]>(type: T): Extract<ViewMessage, { type: T }> | undefined {
    return this.all(type).at(-1);
  }
}
