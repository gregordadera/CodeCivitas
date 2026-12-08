/**
 * Buildings and far-view blocks: one instanced draw call per tile and level.
 *
 * Per-instance attributes of all tiles live in a few large arrays ordered like `CityIndex.order`; the
 * attributes of a tile are views into them. A lens change or a state change therefore only rewrites
 * numbers in these arrays and re-uploads the tiles that actually changed. Geometry is never rebuilt.
 */

import {
  BufferAttribute,
  Group,
  InstancedBufferAttribute,
  InstancedBufferGeometry,
  Mesh,
  ShaderMaterial,
  Vector3,
  type BufferGeometry,
  type DataTexture,
  type IUniform,
} from "three";
import type { CityIndex } from "../city-index.js";
import { tileInstances, tileOfInstance } from "../city-index.js";
import { DEFAULT_DETAIL, DETAIL, type DetailSettings } from "../detail.js";
import { blockGrowth, HELD, STANDS } from "../growth.js";
import { blockWeight, BlockStates, litTilesNear, standOut } from "../hatch.js";
import { TileLod } from "../lod.js";
import { facadeDetailAt, levelOfSettings, packGuessAndTrim, trimOf } from "../facade-detail.js";
import { doorsAt, drawnForm, formOf, isGuessed, isReferenced, spireOf, storeyOf } from "../building-shape.js";
import { NodeState } from "../types.js";
import { BUILDING_FRAGMENT, BUILDING_VERTEX } from "./building-shaders.js";
import { SHADOW_FRAGMENT, SHADOW_VERTEX } from "./town-shaders.js";
import { createIndexTexture, paletteTexture, rgb, THEME, type ThemeColors } from "./theme.js";

export type SharedUniforms = Record<string, IUniform>;

/** Box without a bottom: 8 vertices, 10 triangles. Vertex i = (x > 0) + 2·(z > 0) + 4·(y > 0). */
export const BOX_INDEX = [2, 3, 7, 2, 7, 6, 1, 0, 4, 1, 4, 5, 3, 1, 5, 3, 5, 7, 0, 2, 6, 0, 6, 4, 4, 6, 7, 4, 7, 5];

export function boxVertices(part: (i: number) => number): { position: number[]; part: number[] } {
  const position: number[] = [];
  const parts: number[] = [];
  for (let i = 0; i < 8; i++) {
    position.push(i & 1 ? 0.5 : -0.5, i & 4 ? 1 : 0, i & 2 ? 0.5 : -0.5);
    parts.push(part(i));
  }
  return { position, part: parts };
}

/** The bottom of a box, for boxes that can be seen from below (a canopy). */
const BOX_BOTTOM = [0, 1, 3, 0, 3, 2];
/** Indices of body, roof and spire: a building without its annexes is the start of the index list. */
const PLAIN_INDICES = 72;
/** The bit of `FLAG_PART_GENERATED` in the shaders: free in the package flags (`Flag` of core ends at 64). */
const PART_GENERATED_BIT = 128;
/** Annexes and shadows are drawn once the mean building of a tile is this many pixels wide (graphics level 3). */
const ANNEX_MIN_PX = DETAIL[DEFAULT_DETAIL].annexPixels;

/** Annexes per building: two for the eleven technical forms, up to four for a public service. */
const ANNEXES = 4;

/**
 * Body, roof ring, spire and four annexes in one geometry; the vertex shader shapes roof, spire and annexes per
 * instance. An annex is a closed box that the building form places (a canopy, a chimney, a clock tower) and whose
 * top the form may narrow or push aside (a pointed roof, a cooling tower, a raised barrier); a building without
 * one collapses it into a point.
 */
export function detailGeometry(): { position: BufferAttribute; part: BufferAttribute; index: BufferAttribute } {
  const body = boxVertices(() => 0);
  const roof = boxVertices((i) => (i & 4 ? 2 : 1));
  const position = [...body.position, ...roof.position, -0.5, 0, -0.5, 0.5, 0, -0.5, -0.5, 0, 0.5, 0.5, 0, 0.5, 0, 1, 0];
  const part = [...body.part, ...roof.part, 3, 3, 3, 3, 4];
  const spire = [18, 19, 20, 17, 16, 20, 19, 17, 20, 16, 18, 20];
  const closed = [...BOX_INDEX, ...BOX_BOTTOM];
  const index = [...BOX_INDEX, ...BOX_INDEX.map((i) => i + 8), ...spire];
  for (let k = 0; k < ANNEXES; k++) {
    const annex = boxVertices(() => 5 + k);
    index.push(...closed.map((i) => i + position.length / 3));
    position.push(...annex.position);
    part.push(...annex.part);
  }
  return {
    position: new BufferAttribute(new Float32Array(position), 3),
    part: new BufferAttribute(new Float32Array(part), 1),
    index: new BufferAttribute(new Uint16Array(index), 1),
  };
}

/**
 * A far-view block: a box, and the spire that a block carries when it is one capped building by itself
 * (`buildCityIndex`); the vertex shader collapses the spire into a point on every other block.
 */
function blockGeometry(): { position: BufferAttribute; part: BufferAttribute; index: BufferAttribute } {
  const body = boxVertices(() => 0);
  const position = [...body.position, -0.5, 0, -0.5, 0.5, 0, -0.5, -0.5, 0, 0.5, 0.5, 0, 0.5, 0, 1, 0];
  const part = [...body.part, 3, 3, 3, 3, 4];
  const spire = [10, 11, 12, 9, 8, 12, 11, 9, 12, 8, 10, 12];
  return {
    position: new BufferAttribute(new Float32Array(position), 3),
    part: new BufferAttribute(new Float32Array(part), 1),
    index: new BufferAttribute(new Uint16Array([...BOX_INDEX, ...spire]), 1),
  };
}

interface TileMeshes {
  near: Mesh;
  far: Mesh;
  /** Soft shadow on the ground around the buildings of the tile; drawn with the near level, from close by. */
  shadow: Mesh;
  /** The tile is close: its buildings are drawn with their annexes. */
  close: boolean;
  nearMeta: InstancedBufferAttribute;
  nearColor: InstancedBufferAttribute;
  nearGrow: InstancedBufferAttribute;
  farMeta: InstancedBufferAttribute;
  farGrow: InstancedBufferAttribute;
  /**
   * While a build-up runs in which some buildings of a block of this tile stand and some rise: those blocks building by
   * building, drawn with the far level in place of their boxes (`setGrowth`); null otherwise.
   */
  risers: Mesh | null;
}

/** What the buildings of a tile drawn one by one in a build-up share with its near level: everything but their starts. */
const RISER_SHARED = ["position", "aPart", "iLot", "iHeight", "iSpire", "iMeta", "iColor", "iForm"];

export class BuildingLayer {
  readonly group = new Group();
  /** 1 for tiles that must show individual buildings (they contain a selected, highlighted or opened one). */
  readonly forceNear: Uint8Array;
  /**
   * The same from the states alone (2 a selected building, 1 a highlighted one), and the tile of the opened building
   * (-1: none).
   */
  private readonly stateForce: Uint8Array;
  /** Tiles with a highlighted building are drawn near (`litTilesNear`). */
  private litNear = true;
  private openInstance = -1;
  private openTile = -1;
  private occludedInstance = -1;
  /** Instances that carry a facade code under construction (`setWork`). */
  private workInstances: number[] = [];

  private readonly tiles: TileMeshes[] = [];
  private readonly geometries: BufferGeometry[] = [];
  private readonly nearMaterial: ShaderMaterial;
  private readonly farMaterial: ShaderMaterial;
  private readonly shadowMaterial: ShaderMaterial;
  private readonly meta: Uint8Array;
  private readonly color: Float32Array;
  private readonly blockMeta: Uint8Array;
  /** Build-up start per building and per block, see `setGrowth`. */
  private readonly grow: Float32Array;
  private readonly blockGrow: Float32Array;
  private palette: DataTexture;
  private readonly blockColors: DataTexture;
  private paletteBytes: Uint8Array;
  /** From the graphics level: the size from which annexes show, and whether shadows are drawn at all. */
  private annexPixels = ANNEX_MIN_PX;
  private shadows = true;

  constructor(
    private readonly index: CityIndex,
    shared: SharedUniforms,
    colors: ThemeColors,
  ) {
    const { city } = index;
    const n = index.buildingCount;
    const lot = new Float32Array(n * 4);
    const height = new Float32Array(n);
    // Height of the spire of a capped building (`spireOf`): the shader takes it as it is.
    const spire = new Float32Array(n);
    this.meta = new Uint8Array(n * 4);
    this.color = new Float32Array(n);
    this.grow = new Float32Array(n).fill(STANDS);
    // Building form, doors, "guessed" and "other types refer to it" per building (core/townscape.ts and the
    // fan-in of the package); they never change for a package. The last one lights the windows at night. The third
    // also carries the trim of the facade from the ID of the type (curtains, render/facade-detail.ts).
    const form = new Uint8Array(n * 4);
    for (let j = 0; j < n; j++) {
      const i = index.order[j]!;
      form[j * 4] = drawnForm(formOf(city, i));
      form[j * 4 + 1] = doorsAt(city, i);
      form[j * 4 + 2] = packGuessAndTrim(isGuessed(city, i), trimOf(city.strings[city.idRef[i]!] ?? String(i)));
      form[j * 4 + 3] = isReferenced(city, i) ? 1 : 0;
    }
    for (let j = 0; j < n; j++) {
      const i = index.order[j]!;
      const o = i * 4;
      lot[j * 4] = city.lot[o]! + city.lot[o + 2]! / 2;
      lot[j * 4 + 1] = city.lot[o + 1]! + city.lot[o + 3]! / 2;
      lot[j * 4 + 2] = city.lot[o + 2]!;
      lot[j * 4 + 3] = city.lot[o + 3]!;
      height[j] = city.height[i]!;
      spire[j] = spireOf(city, i);
      this.meta[j * 4] = city.roof[i]!;
      this.meta[j * 4 + 1] = city.flags[i]!;
      this.color[j] = city.color[i]!;
    }

    const blocks = index.blockCount;
    const blockLot = new Float32Array(blocks * 4);
    const blockColor = new Float32Array(blocks);
    // A capped building is a block by itself (`buildCityIndex`) and keeps its spire from afar.
    const blockSpire = new Float32Array(blocks);
    this.blockMeta = new Uint8Array(blocks * 4);
    this.blockGrow = new Float32Array(blocks).fill(STANDS);
    for (let b = 0; b < blocks; b++) {
      const o = b * 4;
      blockLot[o] = (index.blockBox[o]! + index.blockBox[o + 2]!) / 2;
      blockLot[o + 1] = (index.blockBox[o + 1]! + index.blockBox[o + 3]!) / 2;
      blockLot[o + 2] = index.blockBox[o + 2]! - index.blockBox[o]!;
      blockLot[o + 3] = index.blockBox[o + 3]! - index.blockBox[o + 1]!;
      blockColor[b] = b;
      if (index.blockStart[b + 1]! - index.blockStart[b]! === 1) blockSpire[b] = spire[index.blockStart[b]!]!;
    }

    this.palette = paletteTexture(city.palette);
    this.paletteBytes = this.palette.image.data as Uint8Array;
    this.blockColors = createIndexTexture(blocks);

    const uniforms = (palette: DataTexture, jitter: number): SharedUniforms => ({
      ...shared,
      uPalette: { value: palette },
      uJitter: { value: jitter },
      uDim: colors.of("dim"),
      uHighlight: { value: rgb(THEME.highlight) },
      uSelect: { value: rgb(THEME.select) },
      uScaffold: { value: rgb(THEME.scaffold) },
      uOutline: colors.of("outline"),
      uLightDir: { value: new Vector3(...THEME.lightDirection).normalize() },
    });
    this.nearMaterial = new ShaderMaterial({
      vertexShader: BUILDING_VERTEX,
      fragmentShader: BUILDING_FRAGMENT,
      uniforms: {
        ...uniforms(this.palette, 0.1),
        uStorey: { value: storeyOf(city.metresPerLine).metres },
        // Glass, doors, gold and flag are drawn in their day colours and graded with the building at night.
        uWindow: { value: rgb(THEME.window) },
        uWindowLit: { value: rgb(THEME.windowLit) },
        uDoor: { value: rgb(THEME.door) },
        uLandmark: { value: rgb(THEME.landmark) },
        uFlag: { value: rgb(THEME.flag) },
        uDetail: { value: 1 },
        // Graphics level: factor for the distance up to which windows and doors are drawn.
        uWindowReach: { value: 1 },
        // Graphics level: 0 leaves out what only adorns a facade (plinth, roof details, frames, curtains).
        uOrnament: { value: 1 },
      },
    });
    this.farMaterial = new ShaderMaterial({
      vertexShader: BUILDING_VERTEX,
      fragmentShader: BUILDING_FRAGMENT,
      uniforms: uniforms(this.blockColors, 0),
      defines: { BLOCK: "" },
    });

    // Contact shadows: one quad per building on the ground, from the same instance data as the buildings.
    this.shadowMaterial = new ShaderMaterial({
      vertexShader: SHADOW_VERTEX,
      fragmentShader: SHADOW_FRAGMENT,
      uniforms: { ...shared, uShadow: colors.of("shadow"), uLightDir: { value: new Vector3(...THEME.lightDirection).normalize() } },
      transparent: true,
      depthWrite: false,
    });
    const quad = {
      position: new BufferAttribute(new Float32Array([-0.5, 0, -0.5, 0.5, 0, -0.5, -0.5, 0, 0.5, 0.5, 0, 0.5]), 3),
      index: new BufferAttribute(new Uint16Array([0, 2, 3, 0, 3, 1]), 1),
    };

    const detail = detailGeometry();
    const block = blockGeometry();
    this.forceNear = new Uint8Array(index.tileCount);
    this.stateForce = new Uint8Array(index.tileCount);
    for (let t = 0; t < index.tileCount; t++) {
      const [s, e] = tileInstances(index, t);
      const near = new InstancedBufferGeometry();
      near.setIndex(detail.index);
      near.setAttribute("position", detail.position);
      near.setAttribute("aPart", detail.part);
      const nearLot = new InstancedBufferAttribute(lot.subarray(s * 4, e * 4), 4);
      const nearHeight = new InstancedBufferAttribute(height.subarray(s, e), 1);
      near.setAttribute("iLot", nearLot);
      near.setAttribute("iHeight", nearHeight);
      near.setAttribute("iSpire", new InstancedBufferAttribute(spire.subarray(s, e), 1));
      const nearMeta = new InstancedBufferAttribute(this.meta.subarray(s * 4, e * 4), 4);
      const nearColor = new InstancedBufferAttribute(this.color.subarray(s, e), 1);
      const nearGrow = new InstancedBufferAttribute(this.grow.subarray(s, e), 1);
      near.setAttribute("iMeta", nearMeta);
      near.setAttribute("iColor", nearColor);
      near.setAttribute("iGrow", nearGrow);
      near.setAttribute("iForm", new InstancedBufferAttribute(form.subarray(s * 4, e * 4), 4));
      near.instanceCount = e - s;

      const bs = index.tileBlockStart[t]!;
      const be = index.tileBlockStart[t + 1]!;
      const far = new InstancedBufferGeometry();
      far.setIndex(block.index);
      far.setAttribute("position", block.position);
      far.setAttribute("aPart", block.part);
      far.setAttribute("iLot", new InstancedBufferAttribute(blockLot.subarray(bs * 4, be * 4), 4));
      far.setAttribute("iHeight", new InstancedBufferAttribute(index.blockHeight.subarray(bs, be), 1));
      far.setAttribute("iSpire", new InstancedBufferAttribute(blockSpire.subarray(bs, be), 1));
      const farMeta = new InstancedBufferAttribute(this.blockMeta.subarray(bs * 4, be * 4), 4);
      const farGrow = new InstancedBufferAttribute(this.blockGrow.subarray(bs, be), 1);
      far.setAttribute("iMeta", farMeta);
      far.setAttribute("iColor", new InstancedBufferAttribute(blockColor.subarray(bs, be), 1));
      far.setAttribute("iGrow", farGrow);
      far.instanceCount = be - bs;

      const shadow = new InstancedBufferGeometry();
      shadow.setIndex(quad.index);
      shadow.setAttribute("position", quad.position);
      shadow.setAttribute("iLot", nearLot);
      shadow.setAttribute("iHeight", nearHeight);
      shadow.setAttribute("iMeta", nearMeta);
      shadow.setAttribute("iGrow", nearGrow);
      shadow.instanceCount = e - s;

      const nearMesh = new Mesh(near, this.nearMaterial);
      const farMesh = new Mesh(far, this.farMaterial);
      const shadowMesh = new Mesh(shadow, this.shadowMaterial);
      for (const mesh of [nearMesh, farMesh, shadowMesh]) {
        mesh.frustumCulled = false; // culling is done per tile in selectLod
        mesh.matrixAutoUpdate = false;
        this.group.add(mesh);
      }
      farMesh.visible = false;
      shadowMesh.renderOrder = -8; // first of what is blended: under arcs and labels
      this.geometries.push(near, far, shadow);
      this.tiles.push({ near: nearMesh, far: farMesh, shadow: shadowMesh, close: true, nearMeta, nearColor, nearGrow, farMeta, farGrow, risers: null });
    }
    this.updateBlockColors();
  }

  /**
   * Shows each tile at its level (`TileLod`). `size` is how large the mean building of each tile is on screen, in
   * pixels: annexes and shadows are only drawn where they can be made out. Further away the buildings are plain
   * boxes with their roofs, as their far-view blocks are plain boxes.
   */
  applyLod(lod: Uint8Array, size?: Float32Array): void {
    for (let t = 0; t < this.tiles.length; t++) {
      const tile = this.tiles[t]!;
      tile.near.visible = lod[t] === TileLod.Near;
      tile.far.visible = lod[t] === TileLod.Far;
      if (tile.risers) tile.risers.visible = tile.far.visible;
      const close = tile.near.visible && (!size || size[t]! >= this.annexPixels || t === this.openTile);
      tile.shadow.visible = close && this.shadows;
      if (close !== tile.close) {
        tile.close = close;
        tile.near.geometry.setDrawRange(0, close ? Infinity : PLAIN_INDICES);
      }
    }
  }

  /**
   * Graphics level: from which size annexes show, whether shadows are drawn, how far windows reach. Takes effect
   * with the next `applyLod`. No geometry changes.
   */
  setDetail(detail: DetailSettings): void {
    this.annexPixels = detail.annexPixels;
    this.shadows = detail.shadows;
    this.nearMaterial.uniforms["uWindowReach"]!.value = detail.windowReach;
    this.nearMaterial.uniforms["uOrnament"]!.value = facadeDetailAt(levelOfSettings(detail)).ornament ? 1 : 0;
  }

  /**
   * Writes the state bits of every building; blocks summarise the states of their buildings (`BlockStates`) and
   * take the colour of those that stand out (`standOut`).
   */
  setStates(states: Uint8Array | null): void {
    const { index, meta, blockMeta } = this;
    const block = new BlockStates();
    // Per tile: 2 a selected building, 1 a highlighted one, 0 none.
    const force = this.stateForce;
    let litTiles = 0;
    let anyChanged = false;
    for (let t = 0; t < index.tileCount; t++) {
      const tile = this.tiles[t]!;
      let nearChanged = false;
      let farChanged = false;
      let selected = false;
      let lit = false;
      for (let b = index.tileBlockStart[t]!; b < index.tileBlockStart[t + 1]!; b++) {
        block.reset();
        for (let j = index.blockStart[b]!; j < index.blockStart[b + 1]!; j++) {
          const s = states?.[index.order[j]!] ?? 0;
          const drawn = j === this.occludedInstance ? s | NodeState.Hidden : s;
          if (meta[j * 4 + 2] !== drawn) {
            meta[j * 4 + 2] = drawn;
            nearChanged = true;
          }
          block.add(s);
        }
        if (block.union & NodeState.Selected) selected = true;
        // A highlighted building carries a lens colour of its own: near, unless the whole city glows (`litTilesNear`).
        if (block.union & NodeState.Highlighted) lit = true;
        const summary = block.summary();
        if (blockMeta[b * 4 + 2] !== summary) {
          blockMeta[b * 4 + 2] = summary;
          farChanged = true;
        }
      }
      force[t] = selected ? 2 : lit ? 1 : 0;
      if (lit && !selected) litTiles++;
      if (nearChanged) tile.nearMeta.needsUpdate = true;
      if (farChanged) tile.farMeta.needsUpdate = true;
      anyChanged ||= nearChanged;
    }
    this.litNear = litTilesNear(litTiles, index.tileCount);
    for (let t = 0; t < index.tileCount; t++) this.forceNear[t] = this.forcedByStates(t) || t === this.openTile ? 1 : 0;
    // Which buildings stand out decides the colour of a block.
    if (anyChanged) this.updateBlockColors();
  }

  /** The states force the tile near: a selected building, or a highlighted one while few tiles have one. */
  private forcedByStates(t: number): boolean {
    const f = this.stateForce[t]!;
    return f === 2 || (f === 1 && this.litNear);
  }

  /** The near tile already draws individual buildings. Update only the two affected instances. */
  setOccluder(node: number, states: Uint8Array | null): void {
    const next = this.index.instanceOf[node] ?? -1;
    for (const j of [this.occludedInstance, next]) {
      if (j < 0) continue;
      const state = states?.[this.index.order[j]!] ?? 0;
      this.meta[j * 4 + 2] = j === next ? state | NodeState.Hidden : state;
      this.tiles[tileOfInstance(this.index, j)]!.nearMeta.needsUpdate = true;
    }
    this.occludedInstance = next;
  }

  /**
   * Takes the body of one building out of the picture (the cutaway layer draws it as slabs), or puts it back with
   * a negative node. Roof and spire stay. The tile of an opened building always shows individual buildings.
   */
  setOpen(node: number): void {
    const instance = node >= 0 ? (this.index.instanceOf[node] ?? -1) : -1;
    if (instance === this.openInstance) return;
    for (const j of [this.openInstance, instance]) {
      if (j < 0) continue;
      // The facade code under construction stays in the bits above (`setWork`).
      this.meta[j * 4 + 3] = (this.meta[j * 4 + 3]! & ~1) | (j === instance ? 1 : 0);
      this.tiles[tileOfInstance(this.index, j)]!.nearMeta.needsUpdate = true;
    }
    if (this.openTile >= 0) this.forceNear[this.openTile] = this.forcedByStates(this.openTile) ? 1 : 0;
    this.openInstance = instance;
    this.openTile = instance >= 0 ? tileOfInstance(this.index, instance) : -1;
    if (this.openTile >= 0) this.forceNear[this.openTile] = 1;
  }

  /** Instances that carry the panels of part generated code on their top storey. */
  private partGenerated: number[] = [];

  /**
   * Buildings part of whose code is machine-written (`CodeSignsOfType.generated`): the shader draws
   * prefabricated panels on their top storey only (`FLAG_PART_GENERATED`, a bit the package does not use). All of them
   * on every call; null or empty: none.
   */
  setPartGenerated(nodes: ReadonlySet<number> | null): void {
    const { index, meta } = this;
    const dirty = new Set<number>();
    for (const j of this.partGenerated) {
      meta[j * 4 + 1] = meta[j * 4 + 1]! & ~PART_GENERATED_BIT;
      dirty.add(j);
    }
    const next: number[] = [];
    for (const node of nodes ?? []) {
      const j = index.instanceOf[node] ?? -1;
      if (j < 0) continue;
      meta[j * 4 + 1] = meta[j * 4 + 1]! | PART_GENERATED_BIT;
      dirty.add(j);
      next.push(j);
    }
    this.partGenerated = next;
    const tiles = new Set<number>();
    for (const j of dirty) tiles.add(tileOfInstance(index, j));
    for (const t of tiles) this.tiles[t]!.nearMeta.needsUpdate = true;
  }

  /**
   * The facades of buildings under construction: a code per node (`FACADE_*` in `render/construction.ts`),
   * all of them on every call; null or an empty map: none. Only the tiles whose buildings change are uploaded.
   */
  setWork(codes: ReadonlyMap<number, number> | null): void {
    const { index, meta } = this;
    const next: number[] = [];
    const dirty = new Set<number>();
    for (const j of this.workInstances) {
      if (meta[j * 4 + 3]! >> 1 === 0) continue;
      meta[j * 4 + 3] = meta[j * 4 + 3]! & 1;
      dirty.add(j);
    }
    for (const [node, code] of codes ?? []) {
      const j = index.instanceOf[node] ?? -1;
      if (j < 0 || !(code > 0)) continue;
      const value = (Math.min(127, Math.round(code)) << 1) | (meta[j * 4 + 3]! & 1);
      if (dirty.has(j) || meta[j * 4 + 3] !== value) dirty.add(j);
      meta[j * 4 + 3] = value;
      next.push(j);
    }
    this.workInstances = next;
    const tiles = new Set<number>();
    for (const j of dirty) tiles.add(tileOfInstance(index, j));
    for (const t of tiles) this.tiles[t]!.nearMeta.needsUpdate = true;
  }

  /**
   * Build-up start per node in seconds (`planGrowth`), null = everything stands. A far-view block starts with
   * its first building where all its buildings rise, and stands where all of them stand. Where some stand and some
   * rise the box of the block cannot show it: it is left out until `endGrowth`, and its buildings are drawn one by one
   * with the far level of their tile (plain boxes with their roofs, as a tile shows them from a middle distance). The
   * level of no tile changes for it.
   */
  setGrowth(starts: Float32Array | null): void {
    const { index, grow, blockGrow } = this;
    this.dropRisers();
    for (let t = 0; t < index.tileCount; t++) {
      const tile = this.tiles[t]!;
      const [s, e] = tileInstances(index, t);
      let risers: Float32Array | null = null;
      for (let b = index.tileBlockStart[t]!; b < index.tileBlockStart[t + 1]!; b++) {
        const from = index.blockStart[b]!;
        const to = index.blockStart[b + 1]!;
        for (let j = from; j < to; j++) grow[j] = starts ? starts[index.order[j]!]! : STANDS;
        const start = blockGrowth(grow.subarray(from, to));
        blockGrow[b] = start;
        if (start !== HELD) continue;
        // Every other building of the tile is drawn by its block: held back here for good.
        risers ??= new Float32Array(e - s).fill(HELD);
        risers.set(grow.subarray(from, to), from - s);
      }
      if (risers) this.addRisers(tile, risers);
      tile.nearGrow.needsUpdate = true;
      tile.farGrow.needsUpdate = true;
    }
  }

  /**
   * The build-up is over: the blocks that were left out stand as boxes again, and what drew their buildings one by one
   * is gone. Draws and uploads nothing where no block was left out.
   */
  endGrowth(): void {
    const { index, blockGrow } = this;
    for (let t = 0; t < index.tileCount; t++) {
      const tile = this.tiles[t]!;
      if (!tile.risers) continue;
      for (let b = index.tileBlockStart[t]!; b < index.tileBlockStart[t + 1]!; b++) if (blockGrow[b] === HELD) blockGrow[b] = STANDS;
      tile.farGrow.needsUpdate = true;
    }
    this.dropRisers();
  }

  /** Tiles that draw buildings one by one with their far level at the moment (`setGrowth`). */
  get riserTiles(): number {
    let count = 0;
    for (const tile of this.tiles) if (tile.risers) count++;
    return count;
  }

  /**
   * The buildings of a tile once more, from the data of its near level with starts of their own (`grow`: the start of
   * a building of a block that is left out, `HELD` for every other one, which is then not drawn).
   */
  private addRisers(tile: TileMeshes, grow: Float32Array): void {
    const near = tile.near.geometry as InstancedBufferGeometry;
    const geometry = new InstancedBufferGeometry();
    geometry.setIndex(near.index);
    for (const name of RISER_SHARED) geometry.setAttribute(name, near.getAttribute(name));
    geometry.setAttribute("iGrow", new InstancedBufferAttribute(grow, 1));
    geometry.instanceCount = near.instanceCount;
    geometry.setDrawRange(0, PLAIN_INDICES);
    const mesh = new Mesh(geometry, this.nearMaterial);
    mesh.frustumCulled = false;
    mesh.matrixAutoUpdate = false;
    mesh.visible = tile.far.visible;
    this.group.add(mesh);
    tile.risers = mesh;
  }

  private dropRisers(): void {
    for (const tile of this.tiles) {
      const mesh = tile.risers;
      if (!mesh) continue;
      tile.risers = null;
      this.group.remove(mesh);
      // What it shares with the near level stays on the graphics card: only its own starts go.
      mesh.geometry.setIndex(null);
      for (const name of RISER_SHARED) mesh.geometry.deleteAttribute(name);
      mesh.geometry.dispose();
    }
  }

  /** Colour index per node and the palette it refers to; null restores the base colours of the package. */
  setColors(colors: Uint16Array | null, palette: readonly string[]): void {
    const { index, color } = this;
    const base = index.city.color;
    for (let t = 0; t < index.tileCount; t++) {
      const [s, e] = tileInstances(index, t);
      let changed = false;
      for (let j = s; j < e; j++) {
        const i = index.order[j]!;
        const c = colors ? colors[i]! : base[i]!;
        if (color[j] !== c) {
          color[j] = c;
          changed = true;
        }
      }
      if (changed) this.tiles[t]!.nearColor.needsUpdate = true;
    }
    const old = this.palette;
    this.palette = paletteTexture(palette);
    this.paletteBytes = this.palette.image.data as Uint8Array;
    this.nearMaterial.uniforms["uPalette"]!.value = this.palette;
    this.nearMaterial.uniforms["uJitter"]!.value = colors ? 0 : 0.1;
    // Under the colours of a lens windows, doors and annexes step back, so the colours lead.
    this.nearMaterial.uniforms["uDetail"]!.value = colors ? 0.45 : 1;
    old.dispose();
    this.updateBlockColors();
  }

  /**
   * Mean colour of the buildings of each block, weighted by footprint and by how much they stand out (`blockWeight`):
   * a block far away glows in the colour of its highlighted buildings, the more the more of it glows.
   */
  private updateBlockColors(): void {
    const { index, color, paletteBytes, meta } = this;
    const { lot } = index.city;
    const data = this.blockColors.image.data as Uint8Array;
    const entries = paletteBytes.length / 4;
    for (let b = 0; b < index.blockCount; b++) {
      let r = 0;
      let g = 0;
      let bl = 0;
      let area = 0;
      let rank = 0;
      for (let j = index.blockStart[b]!; j < index.blockStart[b + 1]!; j++) rank = Math.max(rank, standOut(meta[j * 4 + 2]!));
      for (let j = index.blockStart[b]!; j < index.blockStart[b + 1]!; j++) {
        const w = blockWeight(meta[j * 4 + 2]!, rank);
        if (w === 0) continue;
        const o = index.order[j]! * 4;
        const a = lot[o + 2]! * lot[o + 3]! * w;
        const c = Math.min(entries - 1, color[j]!) * 4;
        r += paletteBytes[c]! * a;
        g += paletteBytes[c + 1]! * a;
        bl += paletteBytes[c + 2]! * a;
        area += a;
      }
      if (area <= 0) area = 1;
      data.set([r / area, g / area, bl / area, 255], b * 4);
    }
    this.blockColors.needsUpdate = true;
  }

  dispose(): void {
    this.dropRisers();
    for (const g of this.geometries) g.dispose();
    this.nearMaterial.dispose();
    this.farMaterial.dispose();
    this.shadowMaterial.dispose();
    this.palette.dispose();
    this.blockColors.dispose();
  }
}
