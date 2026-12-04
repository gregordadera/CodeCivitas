import { describe, expect, it } from "vitest";
import {
  drawnAtRest,
  REST_MAX_PIXELS,
  REST_WARMUP,
  RestFrames,
  restPixelsFit,
  type DrawnThing,
} from "../src/render/rest-frame.js";
import { AFTER_GROUND_ORDER, GROUND_DEPTH, GROUND_ORDER } from "../src/render/three/ground-order.js";
import { REST_DEPTH_GLSL, restUniforms } from "../src/render/three/rest-shaders.js";
import { WORKER_FRAGMENT } from "../src/render/three/construction-shaders.js";
import { LAND_FOG_FRAGMENT, LAND_SURFACE_FRAGMENT } from "../src/render/three/landscape-shaders.js";
import { Group, Mesh } from "three";
import { placeOnce, settle, stillScene } from "../src/render/three/still-scene.js";
import { DECOR_FRAGMENT, LIFE_FRAGMENT } from "../src/render/three/town-shaders.js";

const thing = (t: Partial<DrawnThing> = {}): DrawnThing => ({ moves: false, live: false, transparent: false, depthTest: true, renderOrder: 0, ...t });

describe("a frame of the city at rest: what is drawn anew", () => {
  it("keeps what stands and draws the figures anew", () => {
    // A building, a tree, a lamp.
    expect(drawnAtRest(thing())).toBe(false);
    // People, cars and the workers of a site.
    expect(drawnAtRest(thing({ moves: true }))).toBe(true);
  });

  it("keeps the ground, which is painted after what stands", () => {
    for (const renderOrder of Object.values(GROUND_ORDER)) expect(drawnAtRest(thing({ renderOrder, ...GROUND_DEPTH }))).toBe(false);
  });

  it("keeps blended paint on the ground and draws anew what is blended over the figures", () => {
    // The soft shadow of the buildings, the shadow of an aircraft, the mark of a drag: under every figure.
    for (const renderOrder of [-8, -7, -6]) expect(drawnAtRest(thing({ transparent: true, renderOrder }))).toBe(false);
    // The cage of a site, the fog and the beam, the arcs, the lit marks, the pointer, the names.
    for (const renderOrder of [0, 2, 4, 5, 49, 50, 60, 90, 100]) expect(drawnAtRest(thing({ transparent: true, renderOrder }))).toBe(true);
    // Drawn over everything without a depth test.
    expect(drawnAtRest(thing({ depthTest: false, renderOrder: AFTER_GROUND_ORDER + 2 }))).toBe(true);
  });

  it("draws anew what changes with the clock without moving, wherever it lies", () => {
    // The glow of a footprint of the agent is blended paint on the ground, and pulses.
    expect(drawnAtRest(thing({ live: true, transparent: true, renderOrder: -8 }))).toBe(true);
    expect(drawnAtRest(thing({ live: true }))).toBe(true);
  });
});

describe("a frame of the city at rest: when the kept picture is used", () => {
  it("draws the first frames at rest in full, keeps the picture then, and uses it from then on", () => {
    const frames = new RestFrames();
    const steps = Array.from({ length: REST_WARMUP + 4 }, () => frames.next(true));
    expect(steps).toEqual([...Array.from({ length: REST_WARMUP }, () => "full"), "keep", "reuse", "reuse", "reuse"]);
    expect(frames.keeping).toBe(true);
  });

  it("starts over with every frame in which something else changed", () => {
    const frames = new RestFrames();
    for (let i = 0; i < REST_WARMUP + 3; i++) frames.next(true);
    // The camera moved, a state changed, something fades.
    expect(frames.next(false)).toBe("full");
    expect(frames.keeping).toBe(false);
    expect(Array.from({ length: REST_WARMUP + 2 }, () => frames.next(true))).toEqual([...Array.from({ length: REST_WARMUP }, () => "full"), "keep", "reuse"]);
    // A pointer that moves over the city changes the picture again and again: nothing is ever kept.
    const hover = new RestFrames();
    const seen = new Set<string>();
    for (let i = 0; i < 40; i++) seen.add(hover.next(i % (REST_WARMUP + 1) !== 0));
    expect([...seen]).toEqual(["full"]);
  });

  it("draws in full where the kept picture would be too large, and after it was lost", () => {
    const frames = new RestFrames();
    for (let i = 0; i < 10; i++) expect(frames.next(true, false)).toBe("full");
    for (let i = 0; i < REST_WARMUP; i++) expect(frames.next(true)).toBe("full");
    expect(frames.next(true)).toBe("keep");
    frames.reset();
    expect(frames.keeping).toBe(false);
    expect(frames.next(true)).toBe("full");
  });

  it("fits the canvas up to the highest graphics level of a full HD window", () => {
    expect(restPixelsFit(1920, 1080)).toBe(true);
    expect(restPixelsFit(2880, 1620)).toBe(true);
    expect(restPixelsFit(3840, 2160)).toBe(false);
    expect(restPixelsFit(0, 1080)).toBe(false);
    expect(2880 * 1620).toBeLessThanOrEqual(REST_MAX_PIXELS);
  });
});

describe("a frame of the city at rest: the shaders", () => {
  it("lets every figure and what is blended over it read the kept depth first", () => {
    for (const shader of [LIFE_FRAGMENT, WORKER_FRAGMENT, LAND_FOG_FRAGMENT]) {
      expect(shader).toContain(REST_DEPTH_GLSL);
      expect(shader).toMatch(/void main\(\) \{\s+restDepth\(\);/);
    }
    // What stands still never reads it.
    for (const shader of [DECOR_FRAGMENT, LAND_SURFACE_FRAGMENT]) expect(shader).not.toContain("uRestDepth");
  });

  it("is off until a frame is drawn over the kept picture", () => {
    const uniforms = restUniforms();
    expect(uniforms.uRest.value).toBe(0);
    expect(uniforms.uRestDepth.value).toBeNull();
    expect(REST_DEPTH_GLSL).toContain("if (uRest > 0.5 && gl_FragCoord.z > texelFetch(uRestDepth, ivec2(gl_FragCoord.xy), 0).r) discard;");
  });
});

describe("the ground is painted after what stands", () => {
  it("keeps the order of its layers, above everything that writes depth, the sky first", () => {
    const { land, landscape, built, green, marks, places, sky } = GROUND_ORDER;
    // The ground writes no depth: only what is painted after the sky covers it.
    expect([sky, land, landscape, built, green, marks, places]).toEqual([...[land, landscape, built, green, marks, places, sky]].sort((a, b) => a - b));
    expect(new Set(Object.values(GROUND_ORDER)).size).toBe(7);
    // Buildings, figures and furniture are drawn at 0, the props of a site at 3.
    expect(sky).toBeGreaterThan(3);
    // Depth that is written so that something blended shows through it comes after all of the ground.
    expect(AFTER_GROUND_ORDER).toBeGreaterThan(places);
  });

  it("tests its depth, never writes it, and stands back behind what stands on it", () => {
    expect(GROUND_DEPTH.depthTest).toBe(true);
    expect(GROUND_DEPTH.depthWrite).toBe(false);
    expect(GROUND_DEPTH.polygonOffset).toBe(true);
    expect(GROUND_DEPTH.polygonOffsetFactor).toBeGreaterThan(0);
    expect(GROUND_DEPTH.polygonOffsetUnits).toBeGreaterThan(0);
  });
});

describe("the scene of the city is not walked before every frame", () => {
  it("leaves its objects where they are, and works out their places once", () => {
    const scene = stillScene();
    expect(scene.matrixWorldAutoUpdate).toBe(false);
    // A layer of the city: a group of meshes at the origin that never move.
    const group = new Group();
    const mesh = new Mesh();
    mesh.matrixAutoUpdate = false;
    group.add(mesh);
    // Something that was placed before the scene was settled.
    const placed = new Mesh();
    placed.position.set(3, 4, 5);
    scene.add(group, placed);
    settle(scene);
    expect(mesh.matrixWorld.elements).toEqual([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]);
    expect(Array.from(placed.matrixWorld.elements.slice(12, 15))).toEqual([3, 4, 5]);
  });

  it("places an object that is added later, once", () => {
    const scene = stillScene();
    settle(scene);
    const outline = new Mesh();
    outline.position.set(10, 2, -6);
    scene.add(outline);
    // Nobody walks the scene for it: without this its place would stay the origin.
    expect(Array.from(outline.matrixWorld.elements.slice(12, 15))).toEqual([0, 0, 0]);
    placeOnce(outline);
    expect(Array.from(outline.matrixWorld.elements.slice(12, 15))).toEqual([10, 2, -6]);
    expect(outline.matrixAutoUpdate).toBe(false);
  });
});
