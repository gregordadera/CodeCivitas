/**
 * A preview in the city, drawn (`render/preview.ts`): ghost buildings, boxes of dashed edges, frames on the ground.
 * One layer for the drag of the build mode (`lots.ts`), an open proposal (`plan.ts`) and the lots a
 * lens points at (`setLotMarks`); what stands where is decided there, without GPU.
 *
 *   marks     instanced flat quads on the ground: the lot something left, the target, where it could go, an area
 *             that would grow, the brownfields of a lens. Those of a lens come first, a preview lies on top. The
 *             quiet arrows of buildings that make room are quads of the same kind, laid along the arrow.
 *   ghosts    instances of the building geometry, with the shaders of the buildings (`#define GHOST`): first their
 *             depth alone, then their colour, see-through; so a ghost never shows its own back walls. Drawn a hair
 *             towards the eye: the hatched ghost of a building in the way lies on that building. How a ghost looks
 *             (comes here, cannot be, goes away, an estimate) is per instance.
 *   boxes     instanced boxes whose edges are dashed lines, drawn through everything: a target across a border is
 *             often a building, and a line drawing of what is only proposed may show through it
 *
 * - **A preview is not a thing of the city.** It has no node, no state and no place in the tiles; picking, level of
 *   detail and the labels never meet it. Its words are handed to the label layer by the renderer.
 * - **Nothing per frame.** `set` writes a few small buffers when the picture changes. A picture that stands costs
 *   four draw calls of a few triangles, and without a picture the layer is invisible.
 * - **Every graphics level.** A ghost is always a whole building with its annexes: it is the one thing the user
 *   looks at while dragging or reading a proposal.
 */

import {
  BufferAttribute,
  DoubleSide,
  DynamicDrawUsage,
  Group,
  InstancedBufferAttribute,
  InstancedBufferGeometry,
  Mesh,
  ShaderMaterial,
  Vector3,
  type DataTexture,
} from "three";
import type { CityIndex } from "../city-index.js";
import {
  doorsAt,
  drawnForm,
  formOf,
  isGuessed,
  isReferenced,
  spireHeight,
  spireRatio,
  storeyOf,
} from "../building-shape.js";
import { STANDS } from "../growth.js";
import {
  GhostLook,
  PREVIEW_ARROWS_MAX,
  PREVIEW_BOXES_MAX,
  PREVIEW_GHOSTS_MAX,
  PREVIEW_MARKS_MAX,
  type PreviewMark,
  type PreviewPicture,
} from "../preview.js";
import { MarkStyle } from "../lots.js";
import { NodeState } from "../types.js";
import { BOX_INDEX, boxVertices, detailGeometry, type SharedUniforms } from "./buildings.js";
import { BUILDING_FRAGMENT, BUILDING_VERTEX } from "./building-shaders.js";
import {
  DRAG_MARK_FRAGMENT,
  DRAG_MARK_VERTEX,
  DRAG_OUTLINE_FRAGMENT,
  DRAG_OUTLINE_VERTEX,
  MARK_PAD,
} from "./drag-shaders.js";
import { AFTER_GROUND_ORDER } from "./ground-order.js";
import { hexToBytes, paletteTexture, rgb, THEME, type ThemeColors } from "./theme.js";
import { DRAG_COLORS } from "../preview.js";

export { DRAG_COLORS } from "../preview.js";
/** How see-through a ghost is: enough to read the city behind it, and still a building. */
const GHOST_ALPHA = 0.62;
const GHOSTS_MAX = PREVIEW_GHOSTS_MAX;
// The frames, and the arrows of a picture in the same buffer.
const MARKS_MAX = PREVIEW_MARKS_MAX + PREVIEW_ARROWS_MAX;
const BOXES_MAX = PREVIEW_BOXES_MAX;

export class PreviewLayer {
  readonly group = new Group();
  /** What is drawn at the moment. */
  ghosts = 0;
  marks = 0;
  boxes = 0;

  private readonly markGeometry = new InstancedBufferGeometry();
  private readonly ghostGeometry = new InstancedBufferGeometry();
  private readonly outlineGeometry = new InstancedBufferGeometry();
  private readonly materials: ShaderMaterial[] = [];
  private readonly markMesh: Mesh;
  private readonly depthMesh: Mesh;
  private readonly ghostMesh: Mesh;
  private readonly outlineMesh: Mesh;

  private readonly markRect = new InstancedBufferAttribute(new Float32Array(MARKS_MAX * 4), 4);
  private readonly markStyle = new InstancedBufferAttribute(new Float32Array(MARKS_MAX), 1);
  private readonly markTint = new InstancedBufferAttribute(new Uint8Array(MARKS_MAX * 4), 4, true);
  private readonly lot = new InstancedBufferAttribute(new Float32Array(GHOSTS_MAX * 4), 4);
  private readonly height = new InstancedBufferAttribute(new Float32Array(GHOSTS_MAX), 1);
  private readonly spire = new InstancedBufferAttribute(new Float32Array(GHOSTS_MAX), 1);
  private readonly meta = new InstancedBufferAttribute(new Uint8Array(GHOSTS_MAX * 4), 4);
  private readonly color = new InstancedBufferAttribute(new Float32Array(GHOSTS_MAX), 1);
  private readonly form = new InstancedBufferAttribute(new Uint8Array(GHOSTS_MAX * 4), 4);
  private readonly look = new InstancedBufferAttribute(new Float32Array(GHOSTS_MAX), 1);
  private readonly box = new InstancedBufferAttribute(new Float32Array(BOXES_MAX * 4), 4);
  private readonly span = new InstancedBufferAttribute(new Float32Array(BOXES_MAX * 3), 3);
  private palette: DataTexture = paletteTexture(["#888888", "#888888"]);
  private readonly paletteUniform = { value: this.palette };

  constructor(
    private readonly index: CityIndex,
    shared: SharedUniforms,
    colors: ThemeColors,
  ) {
    const accent = { value: rgb(DRAG_COLORS.accent) };
    const warn = { value: rgb(DRAG_COLORS.warn) };
    const dusk = shared["uDusk"]!;

    // Frames on the ground.
    this.markGeometry.setIndex(new BufferAttribute(new Uint16Array([0, 2, 3, 0, 3, 1]), 1));
    this.markGeometry.setAttribute("position", new BufferAttribute(new Float32Array([-0.5, 0, -0.5, 0.5, 0, -0.5, -0.5, 0, 0.5, 0.5, 0, 0.5]), 3));
    this.markGeometry.setAttribute("aRect", this.markRect);
    this.markGeometry.setAttribute("aStyle", this.markStyle);
    this.markGeometry.setAttribute("aTint", this.markTint);
    this.markGeometry.instanceCount = 0;
    const markMaterial = new ShaderMaterial({
      vertexShader: DRAG_MARK_VERTEX,
      fragmentShader: DRAG_MARK_FRAGMENT,
      uniforms: { uAccent: accent, uWarn: warn, uDusk: dusk, uPad: { value: MARK_PAD } },
      transparent: true,
      depthWrite: false,
      side: DoubleSide,
    });
    this.markMesh = new Mesh(this.markGeometry, markMaterial);
    this.markMesh.renderOrder = -7; // over the shadows of the buildings, under everything else that is blended

    // Ghost buildings: the geometry and the shaders of the buildings.
    const detail = detailGeometry();
    this.ghostGeometry.setIndex(detail.index);
    this.ghostGeometry.setAttribute("position", detail.position);
    this.ghostGeometry.setAttribute("aPart", detail.part);
    this.ghostGeometry.setAttribute("iLot", this.lot);
    this.ghostGeometry.setAttribute("iHeight", this.height);
    this.ghostGeometry.setAttribute("iSpire", this.spire);
    this.ghostGeometry.setAttribute("iMeta", this.meta);
    this.ghostGeometry.setAttribute("iColor", this.color);
    this.ghostGeometry.setAttribute("iGrow", new InstancedBufferAttribute(new Float32Array(GHOSTS_MAX).fill(STANDS), 1));
    this.ghostGeometry.setAttribute("iForm", this.form);
    this.ghostGeometry.setAttribute("iGhost", this.look);
    this.ghostGeometry.instanceCount = 0;
    const ghostMaterial = (colorWrite: boolean) =>
      new ShaderMaterial({
        vertexShader: BUILDING_VERTEX,
        fragmentShader: BUILDING_FRAGMENT,
        defines: { GHOST: "" },
        uniforms: {
          ...shared,
          uPalette: this.paletteUniform,
          uJitter: { value: 0 },
          uDim: colors.of("dim"),
          uHighlight: { value: rgb(THEME.highlight) },
          uSelect: { value: rgb(THEME.select) },
          uScaffold: { value: rgb(THEME.scaffold) },
          uOutline: colors.of("outline"),
          uLightDir: { value: new Vector3(...THEME.lightDirection).normalize() },
          uStorey: { value: storeyOf(index.city.metresPerLine).metres },
          uWindow: { value: rgb(THEME.window) },
          uWindowLit: { value: rgb(THEME.windowLit) },
          uDoor: { value: rgb(THEME.door) },
          uLandmark: { value: rgb(THEME.landmark) },
          uFlag: { value: rgb(THEME.flag) },
          uDetail: { value: 1 },
          uWindowReach: { value: 1 },
          uGhost: { value: GHOST_ALPHA },
          uGhostWarn: warn,
        },
        transparent: true,
        depthWrite: !colorWrite,
        colorWrite,
        polygonOffset: true,
        polygonOffsetFactor: -1,
        polygonOffsetUnits: -2,
      });
    // Depth first, colour second: the nearest wall of a ghost is blended over the city once, and nothing of the
    // ghost shows through itself. The depth comes after the ground, so the ground shows through the ghost.
    this.depthMesh = new Mesh(this.ghostGeometry, ghostMaterial(false));
    this.depthMesh.renderOrder = AFTER_GROUND_ORDER;
    this.ghostMesh = new Mesh(this.ghostGeometry, ghostMaterial(true));
    this.ghostMesh.renderOrder = AFTER_GROUND_ORDER + 1;

    // Boxes of dashed edges: the outline of a volume.
    const unit = boxVertices(() => 0);
    this.outlineGeometry.setIndex(new BufferAttribute(new Uint16Array(BOX_INDEX), 1));
    this.outlineGeometry.setAttribute("position", new BufferAttribute(new Float32Array(unit.position), 3));
    this.outlineGeometry.setAttribute("aBox", this.box);
    this.outlineGeometry.setAttribute("aSpan", this.span);
    this.outlineGeometry.instanceCount = 0;
    const outlineMaterial = new ShaderMaterial({
      vertexShader: DRAG_OUTLINE_VERTEX,
      fragmentShader: DRAG_OUTLINE_FRAGMENT,
      uniforms: { uAccent: accent, uDusk: dusk, uNight: shared["uNight"]! },
      transparent: true,
      depthWrite: false,
      depthTest: false,
      side: DoubleSide,
    });
    this.outlineMesh = new Mesh(this.outlineGeometry, outlineMaterial);
    this.outlineMesh.renderOrder = AFTER_GROUND_ORDER + 2;

    for (const a of [this.markRect, this.markStyle, this.markTint, this.lot, this.height, this.spire, this.meta, this.color, this.form, this.look, this.box, this.span]) a.setUsage(DynamicDrawUsage);
    for (const mesh of [this.markMesh, this.depthMesh, this.ghostMesh, this.outlineMesh]) {
      mesh.frustumCulled = false;
      mesh.matrixAutoUpdate = false;
      mesh.visible = false;
      this.materials.push(mesh.material as ShaderMaterial);
      this.group.add(mesh);
    }
  }

  /**
   * Shows a picture, or nothing with null, on top of the frames a lens put on lots. `colorOf` is the colour a
   * building has at the moment (its project colour, or the colour a lens gave it): a ghost keeps the colour of the
   * building it stands for.
   */
  set(picture: PreviewPicture | null, lensMarks: ReadonlyArray<PreviewMark>, colorOf: (node: number) => string): void {
    const { city } = this.index;
    const rect = this.markRect.array as Float32Array;
    const style = this.markStyle.array as Float32Array;
    const tint = this.markTint.array as Uint8Array;
    let marks = 0;
    // A preview keeps its room: the frames of a lens give way first.
    const own = picture ? Math.min(PREVIEW_MARKS_MAX, picture.marks.length) : 0;
    const lens = Math.min(PREVIEW_MARKS_MAX - own, lensMarks.length);
    const write = (m: PreviewMark) => {
      rect.set([m.x + m.w / 2, m.z + m.d / 2, m.w, m.d], marks * 4);
      style[marks] = m.style;
      if (m.color) tint.set([...hexToBytes(m.color), 255], marks * 4);
      else tint.fill(0, marks * 4, marks * 4 + 4);
      marks++;
    };
    for (let k = 0; k < lens; k++) write(lensMarks[k]!);
    for (let k = 0; k < own; k++) write(picture!.marks[k]!);
    // Arrows lie in the same buffer with a style of their own: start and tip where a frame has centre and size.
    const arrows = picture?.arrows ?? [];
    for (let k = 0; k < arrows.length && k < PREVIEW_ARROWS_MAX && marks < MARKS_MAX; k++) {
      const a = arrows[k]!;
      rect.set([a.x0, a.z0, a.x1, a.z1], marks * 4);
      style[marks] = MarkStyle.Arrow;
      tint.fill(0, marks * 4, marks * 4 + 4);
      marks++;
    }
    this.markGeometry.instanceCount = marks;
    this.marks = marks;
    this.markMesh.visible = marks > 0;
    if (marks > 0) for (const a of [this.markRect, this.markStyle, this.markTint]) upload(a, marks);

    const ghosts = picture ? Math.min(GHOSTS_MAX, picture.ghosts.length) : 0;
    if (ghosts > 0) {
      const lot = this.lot.array as Float32Array;
      const height = this.height.array as Float32Array;
      const spire = this.spire.array as Float32Array;
      const meta = this.meta.array as Uint8Array;
      const color = this.color.array as Float32Array;
      const form = this.form.array as Uint8Array;
      const look = this.look.array as Float32Array;
      const palette: string[] = [];
      for (let k = 0; k < ghosts; k++) {
        const g = picture!.ghosts[k]!;
        const i = g.node;
        const w = g.w ?? city.lot[i * 4 + 2]!;
        const d = g.d ?? city.lot[i * 4 + 3]!;
        lot.set([g.x + w / 2, g.z + d / 2, w, d], k * 4);
        height[k] = g.height ?? city.height[i]!;
        spire[k] = spireHeight(city.flags[i]!, height[k]!, spireRatio(city, i));
        // Roof and flags of the building. No state of the lens: a ghost is neither selected nor dimmed. An
        // estimate is hatched like every building whose state carries a doubt.
        meta.set([city.roof[i]!, city.flags[i]!, g.look === GhostLook.Estimate ? NodeState.Hatched : 0, 0], k * 4);
        color[k] = k;
        form.set([drawnForm(formOf(city, i)), doorsAt(city, i), isGuessed(city, i) ? 1 : 0, isReferenced(city, i) ? 1 : 0], k * 4);
        look[k] = g.look;
        palette.push(colorOf(i));
      }
      // A palette of at least two colours, as the texture of the buildings.
      while (palette.length < 2) palette.push("#888888");
      this.palette.dispose();
      this.palette = paletteTexture(palette);
      this.paletteUniform.value = this.palette;
      for (const a of [this.lot, this.height, this.spire, this.meta, this.color, this.form, this.look]) upload(a, ghosts);
    }
    this.ghostGeometry.instanceCount = ghosts;
    this.ghosts = ghosts;
    this.depthMesh.visible = this.ghostMesh.visible = ghosts > 0;

    const boxes = picture ? Math.min(BOXES_MAX, picture.boxes.length) : 0;
    if (boxes > 0) {
      const box = this.box.array as Float32Array;
      const span = this.span.array as Float32Array;
      for (let k = 0; k < boxes; k++) {
        const b = picture!.boxes[k]!;
        box.set([b.x + b.w / 2, b.z + b.d / 2, b.w, b.d], k * 4);
        span.set([b.bottom, b.top, b.look], k * 3);
      }
      for (const a of [this.box, this.span]) upload(a, boxes);
    }
    this.outlineGeometry.instanceCount = boxes;
    this.boxes = boxes;
    this.outlineMesh.visible = boxes > 0;
  }

  dispose(): void {
    this.markGeometry.dispose();
    this.ghostGeometry.dispose();
    this.outlineGeometry.dispose();
    for (const m of this.materials) m.dispose();
    this.palette.dispose();
  }
}

function upload(attribute: InstancedBufferAttribute, count: number): void {
  attribute.clearUpdateRanges();
  attribute.addUpdateRange(0, count * attribute.itemSize);
  attribute.needsUpdate = true;
}
