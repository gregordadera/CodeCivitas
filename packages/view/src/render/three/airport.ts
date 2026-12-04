/**
 * The airport in the land beyond the land, drawn: where an agent's aircraft lands, stands and takes off.
 *
 * What stands where and where an aircraft is at a time is decided by `render/airport.ts` (pure logic). This class
 * draws it in at most four draw calls:
 *
 *   surfaces   runway, taxiway, apron and stands: instanced flat quads, painted after the plates of the land
 *   boxes      terminal, tower, bridges and lamps: one mesh
 *   aircraft   one instance per stand and per pad of the small aircraft; only while one is there
 *   shadows    one soft shape per aircraft on the ground; only while one is there
 *
 * - **Nothing per frame.** Geometry is built once. While an aircraft moves, two small instance buffers are
 *   written (a pose per stand); at rest nothing is written and nothing is drawn.
 * - **Out of view, out of cost.** The whole airport is one box for the frustum test: looking at the city with the
 *   airport behind the camera adds no draw call.
 * - **Graphics levels.** The lowest level draws the surfaces and the plain form of the aircraft: no boxes, no
 *   markings, no lamps, no shadows. What an aircraft means (an agent is connected, a small one: it calls tools) and
 *   the light of an agent that works (the ring on its stand, and on the pad of a call that runs) are there at every
 *   level.
 */

import {
  BufferAttribute,
  BufferGeometry,
  DoubleSide,
  DynamicDrawUsage,
  Group,
  InstancedBufferAttribute,
  InstancedBufferGeometry,
  Mesh,
  ShaderMaterial,
  Vector3,
  Vector4,
  type IUniform,
} from "three";
import { AIRPORT, AIRPORT_PADS, AIRPORT_STANDS, Part, Surface, type AircraftPose, type AirportSite, type AirportTraffic } from "../airport.js";
import { aircraftModel, boxMesh } from "../airport-model.js";
import { boxInFrustum } from "../math.js";
import { AGENT_COLOR, AIRPORT_COLORS, TOWN, TOWN_DUSK, townRgb } from "../town-colors.js";
import type { SharedUniforms } from "./buildings.js";
import {
  AIRCRAFT_FRAGMENT,
  AIRCRAFT_SHADOW_FRAGMENT,
  AIRCRAFT_SHADOW_VERTEX,
  AIRCRAFT_VERTEX,
  AIRFIELD_FRAGMENT,
  AIRFIELD_VERTEX,
  AIRPORT_BOX_FRAGMENT,
  AIRPORT_BOX_VERTEX,
  AIRPORT_LIGHTS,
} from "./airport-shaders.js";
import { GROUND_DEPTH, GROUND_ORDER } from "./ground-order.js";
import { noiseTexture, rgb, THEME, type ThemeColors } from "./theme.js";

/** Day colour of each part of a box (`Part`); the night grades them like the buildings of the city. */
const PART_COLORS: Record<number, string> = {
  [Part.Wall]: AIRPORT_COLORS.wall,
  [Part.Glass]: TOWN.window,
  [Part.Shaft]: AIRPORT_COLORS.shaft,
  [Part.Cab]: TOWN.window,
  [Part.Roof]: AIRPORT_COLORS.roof,
  [Part.Bridge]: AIRPORT_COLORS.bridge,
  [Part.Mast]: AIRPORT_COLORS.metal,
  [Part.Lamp]: AIRPORT_COLORS.metal,
};

/**
 * A stand as its shader needs it, in metres along the stand from the terminal: where the middle of a parked
 * aircraft is, where its nose wheel stops, and half its length and half its span with some room around them.
 */
function standShape(): Vector4 {
  const { aircraft, standV, gap, terminal } = AIRPORT;
  const middle = standV - gap - terminal.depth;
  return new Vector4(middle, middle - aircraft.noseWheel, aircraft.length / 2 + 2.4, aircraft.span / 2 + 1.3);
}

/** The same for the pad of a small aircraft, along the pad from the runway; its stop line lies before the nose. */
function padShape(): Vector4 {
  const { aircraft, shuttle, padV, runwayV, runwayWidth } = AIRPORT;
  const middle = padV - (runwayV + runwayWidth / 2);
  const length = aircraft.length * shuttle.scale;
  return new Vector4(middle, middle - length / 2 - 0.8, length / 2 + 1.5, (aircraft.span * shuttle.scale) / 2 + 1.1);
}

/** Aircraft the layer can draw: one per stand, then one per pad. */
const PLACES = AIRPORT_STANDS + AIRPORT_PADS;
/** The first light of a pad: after those of the stands and the tower. */
const PAD_LIGHT = AIRPORT_STANDS + 1;

export class AirportLayer {
  readonly group = new Group();
  /** Aircraft drawn at the moment: those of agents, and the small ones of their tool calls. */
  aircraft = 0;
  shuttles = 0;

  private readonly surfaces: Mesh;
  private readonly boxes: Mesh;
  private readonly planes: Mesh;
  private readonly shadows: Mesh;
  private readonly geometries: BufferGeometry[] = [];
  private readonly materials: ShaderMaterial[] = [];
  private readonly noise = noiseTexture();
  private readonly glow: IUniform<Float32Array> = { value: new Float32Array(AIRPORT_LIGHTS) };
  private readonly lamps: IUniform<number> = { value: 1 };
  private readonly pose = new InstancedBufferAttribute(new Float32Array(PLACES * 4), 4);
  private readonly tilt = new InstancedBufferAttribute(new Float32Array(PLACES * 3), 3);
  private readonly planeGeometry = new InstancedBufferGeometry();
  private readonly model = aircraftModel();
  /** Lowest graphics level: surfaces and the plain aircraft only. */
  private plain = false;
  private inView = true;
  private inAir = true;
  private moving = false;

  constructor(
    private readonly site: AirportSite,
    shared: SharedUniforms,
    colors: ThemeColors,
  ) {
    if (AIRPORT_LIGHTS !== PAD_LIGHT + AIRPORT_PADS) throw new Error("airport: the shaders expect one light per stand, one for the tower and one per pad");
    const light = { value: new Vector3(...THEME.lightDirection).normalize() };
    const work = colors.pair(AGENT_COLOR.day, AGENT_COLOR.night);
    const silhouette = colors.dusk(TOWN_DUSK.tree);
    const material = (vertexShader: string, fragmentShader: string, uniforms: Record<string, IUniform>, extra: Partial<ConstructorParameters<typeof ShaderMaterial>[0]> = {}) => {
      const m = new ShaderMaterial({ vertexShader, fragmentShader, uniforms: { ...shared, ...uniforms }, ...extra });
      this.materials.push(m);
      return m;
    };
    const mesh = (geometry: BufferGeometry, m: ShaderMaterial, renderOrder = 0) => {
      const out = new Mesh(geometry, m);
      out.frustumCulled = false;
      out.matrixAutoUpdate = false;
      out.renderOrder = renderOrder;
      this.geometries.push(geometry);
      this.group.add(out);
      return out;
    };
    const quad = {
      index: new BufferAttribute(new Uint16Array([0, 2, 3, 0, 3, 1]), 1),
      position: new BufferAttribute(new Float32Array([-0.5, 0, -0.5, 0.5, 0, -0.5, -0.5, 0, 0.5, 0.5, 0, 0.5]), 3),
    };

    // Surfaces, in the order of the site: each is painted over the one before.
    const n = site.surfaces.length;
    const rect = new Float32Array(n * 4);
    const meta = new Float32Array(n * 4);
    site.surfaces.forEach((s, k) => {
      rect.set(s.rect, k * 4);
      meta.set([s.kind, s.axis, s.flip ? 1 : 0, s.kind === Surface.Pad ? PAD_LIGHT + s.pad : Math.max(0, s.stand)], k * 4);
    });
    const field = new InstancedBufferGeometry();
    field.setIndex(quad.index);
    field.setAttribute("position", quad.position);
    field.setAttribute("aRect", new InstancedBufferAttribute(rect, 4));
    field.setAttribute("aMeta", new InstancedBufferAttribute(meta, 4));
    field.instanceCount = n;
    this.surfaces = mesh(
      field,
      material(
        AIRFIELD_VERTEX,
        AIRFIELD_FRAGMENT,
        {
          uRunway: colors.of("runway"),
          uTaxiway: colors.of("taxiway"),
          uApron: colors.of("apron"),
          uStoneDusk: colors.dusk(TOWN_DUSK.stone),
          uMarking: colors.pair(AIRPORT_COLORS.marking, AIRPORT_COLORS.markingNight),
          uTaxiLine: colors.pair(AIRPORT_COLORS.taxiLine, AIRPORT_COLORS.taxiLineNight),
          uWork: work,
          uGlow: this.glow,
          uLamps: this.lamps,
          uStand: { value: standShape() },
          uPad: { value: padShape() },
          uNoise: { value: this.noise },
        },
        { ...GROUND_DEPTH },
      ),
      // After the plates and the green; like them after everything that stands (`ground-order.ts`).
      GROUND_ORDER.places,
    );

    // Boxes.
    const built = boxMesh(site.boxes, AIRPORT_STANDS);
    const tint = new Uint8Array(built.part.length * 3);
    built.part.forEach((part, i) => tint.set(townRgb(PART_COLORS[part] ?? AIRPORT_COLORS.wall), i * 3));
    const boxes = new BufferGeometry();
    boxes.setIndex(new BufferAttribute(built.index, 1));
    boxes.setAttribute("position", new BufferAttribute(built.position, 3));
    boxes.setAttribute("aColor", new BufferAttribute(tint, 3, true));
    boxes.setAttribute("aLight", new BufferAttribute(built.light, 1));
    this.boxes = mesh(boxes, material(AIRPORT_BOX_VERTEX, AIRPORT_BOX_FRAGMENT, { uGlow: this.glow, uWork: work, uSilhouette: silhouette, uLightDir: light }));

    // Aircraft and their shadows share the two instance buffers.
    this.pose.setUsage(DynamicDrawUsage);
    this.tilt.setUsage(DynamicDrawUsage);
    const planes = this.planeGeometry;
    planes.setIndex(new BufferAttribute(this.model.index, 1));
    planes.setAttribute("position", new BufferAttribute(this.model.position, 3));
    planes.setAttribute("aPart", new BufferAttribute(this.model.part, 1));
    planes.setAttribute("iPose", this.pose);
    planes.setAttribute("iTilt", this.tilt);
    planes.instanceCount = PLACES;
    this.planes = mesh(
      planes,
      material(
        AIRCRAFT_VERTEX,
        AIRCRAFT_FRAGMENT,
        { uBody: { value: rgb(AIRPORT_COLORS.aircraft) }, uAccent: { value: rgb(AGENT_COLOR.day) }, uDark: { value: rgb(TOWN.carGlass) }, uSilhouette: silhouette, uLightDir: light },
        // Wings are thin and seen from both sides.
        { side: DoubleSide },
      ),
    );
    const shadows = new InstancedBufferGeometry();
    shadows.setIndex(quad.index);
    shadows.setAttribute("position", quad.position);
    shadows.setAttribute("iPose", this.pose);
    shadows.setAttribute("iTilt", this.tilt);
    shadows.instanceCount = PLACES;
    this.shadows = mesh(shadows, material(AIRCRAFT_SHADOW_VERTEX, AIRCRAFT_SHADOW_FRAGMENT, { uShadow: colors.of("shadow"), uLightDir: light, uSize: { value: AIRPORT.aircraft.length } }, { transparent: true, depthWrite: false }), -7);
    this.planes.visible = this.shadows.visible = false;
  }

  /** Writes poses and lights as the traffic has them. Called only when its `version` changed. */
  sync(traffic: AirportTraffic): void {
    const pose = this.pose.array as Float32Array;
    const tilt = this.tilt.array as Float32Array;
    const write = (a: AircraftPose, k: number, scale: number): number => {
      const there = a.phase !== "away" && a.fade > 0;
      pose[k * 4] = a.x;
      pose[k * 4 + 1] = a.y;
      pose[k * 4 + 2] = a.z;
      pose[k * 4 + 3] = a.heading;
      tilt[k * 3] = a.pitch;
      tilt[k * 3 + 1] = there ? a.fade : 0;
      tilt[k * 3 + 2] = scale;
      return there ? 1 : 0;
    };
    let shown = 0;
    let small = 0;
    traffic.aircraft.forEach((a, k) => (shown += write(a, k, 1)));
    traffic.shuttles.forEach((a, k) => (small += write(a, AIRPORT_STANDS + k, AIRPORT.shuttle.scale)));
    this.pose.needsUpdate = true;
    this.tilt.needsUpdate = true;
    this.aircraft = shown;
    this.shuttles = small;
    this.moving = traffic.moving;
    this.glow.value.set(traffic.glow, 0);
    this.glow.value[AIRPORT_STANDS] = traffic.tower;
    this.glow.value.set(traffic.padGlow, PAD_LIGHT);
    this.show();
  }

  /** Graphics level: the lowest draws the surfaces and the plain aircraft only. */
  setDetail(plain: boolean): void {
    this.plain = plain;
    this.lamps.value = plain ? 0 : 1;
    this.planeGeometry.setDrawRange(0, plain ? this.model.plain : Infinity);
    this.show();
  }

  /** Notes what of the airport the view can see: what is built, and the air that aircraft pass through. */
  applyView(planes: ArrayLike<number>): void {
    const { bounds, airspace } = this.site;
    this.inView = boxInFrustum(planes, bounds.minX, bounds.minZ, bounds.maxX, bounds.maxZ, bounds.height);
    this.inAir = boxInFrustum(planes, airspace.minX, airspace.minZ, airspace.maxX, airspace.maxZ, airspace.height);
    this.show();
  }

  /** True if the next frame can show something of the airport: it, or the air a moving aircraft is in, is in view. */
  get seen(): boolean {
    return this.moving ? this.inAir : this.inView;
  }

  private show(): void {
    const any = this.aircraft + this.shuttles > 0 && this.seen;
    this.surfaces.visible = this.inView;
    this.boxes.visible = this.inView && !this.plain;
    this.planes.visible = any;
    this.shadows.visible = any && !this.plain;
  }

  dispose(): void {
    for (const g of this.geometries) g.dispose();
    for (const m of this.materials) m.dispose();
    this.noise.dispose();
  }
}
