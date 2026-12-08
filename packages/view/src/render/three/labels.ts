/**
 * Labels for regions, cities, districts and landmarks, and the signs of buildings: instanced glyph quads in one
 * draw call. Which labels appear is decided by `placeLabels` (pure logic); this class only fills the glyph buffers.
 *
 * Signs: once a building is large enough on screen it carries its class name on a small plate above
 * its roof. The candidates change with the camera, so they are collected anew for every layout
 * (`signCandidates`); the labels of the city itself and the lens badges are kept.
 *
 * The plates are drawn as things of the city (`label-look.ts`, `label-frame.ts`): boards with a frame, on two legs
 * where they stand on a roof, with a shadow by day and neon at night. All of it is more quads in the same draw call.
 */

import {
  BufferAttribute,
  DataTexture,
  DynamicDrawUsage,
  InstancedBufferAttribute,
  InstancedBufferGeometry,
  LinearFilter,
  Mesh,
  RedFormat,
  ShaderMaterial,
  UnsignedByteType,
  Vector2,
  type IUniform,
} from "three";
import type { CityIndex } from "../city-index.js";
import {
  LABEL_LINE_HEIGHT,
  LABEL_STYLES,
  labelCandidates,
  LabelKind,
  liftHiddenLabels,
  floorSignCandidates,
  HIDDEN_SIGNS_MAX,
  placeLabels,
  selectedCandidates,
  signCandidates,
  signText,
  SITE_LABEL_STYLES,
  tallSpires,
  type LabelCandidate,
  type LabelView,
  type SignMark,
  type SignOptions,
  type Spire,
} from "../labels-layout.js";
import type { CutSlab } from "../cutaway.js";
import { grownHeight, type GrowthShare } from "../growth.js";
import { FrameKind, frameQuads, type FrameQuad } from "../label-frame.js";
import { GlyphStyle, glyphStyle, LABEL_LOOKS, labelInks, plainLook, thinLook, type LabelLook } from "../label-look.js";
import type { Vec3 } from "../math.js";
import { NodeState } from "../types.js";
import { GlyphAtlas } from "./glyph-atlas.js";
import { LABEL_FRAGMENT, LABEL_VERTEX } from "./shaders.js";
import { hexToBytes, rgb, THEME, THEME_NIGHT, type ThemeColor, type ThemeColors } from "./theme.js";

const MAX_GLYPHS = 6000;

/** Ink per kind of label, as a colour of the theme: dark by day, light at night. */
const INKS: Record<LabelKind, ThemeColor> = {
  [LabelKind.Region]: "labelRegion",
  [LabelKind.City]: "labelCity",
  [LabelKind.District]: "labelDistrict",
  [LabelKind.Landmark]: "labelLandmark",
  [LabelKind.Badge]: "labelCity",
  [LabelKind.Selected]: "labelSelected",
  [LabelKind.Sign]: "labelSign",
};
const inks = (night: boolean): Record<LabelKind, [number, number, number]> => {
  const out = {} as Record<LabelKind, [number, number, number]>;
  for (const [kind, key] of Object.entries(INKS)) out[Number(kind) as LabelKind] = hexToBytes((night ? THEME_NIGHT[key] : undefined) ?? THEME[key]);
  return out;
};
const COLORS = inks(false);
const COLORS_NIGHT = inks(true);

const PLATE = hexToBytes(THEME.signPlate);
const PLATE_NIGHT = hexToBytes(THEME.signPlateDusk);
const SHADOW = hexToBytes(THEME.signShadow);
/** The legs of a board at night: unlit metal. */
const LEG_NIGHT = hexToBytes(THEME.signLegNight);
const PLAIN_LOOKS = Object.fromEntries(Object.entries(LABEL_LOOKS).map(([kind, look]) => [kind, plainLook(look)])) as Record<LabelKind, LabelLook>;
const thinLooks = (looks: Record<LabelKind, LabelLook>) => Object.fromEntries(Object.entries(looks).map(([kind, look]) => [kind, thinLook(look)])) as Record<LabelKind, LabelLook>;
const THIN_LOOKS = thinLooks(LABEL_LOOKS);
const PLAIN_THIN_LOOKS = thinLooks(PLAIN_LOOKS);

/**
 * A name on a plate at a place that is not a node: the agent at its aircraft. Shown like the name of a landmark,
 * once the thing it names (`extent` metres) is a few pixels large, and left out while a lens asks.
 */
export interface Tag {
  text: string;
  anchor: Vec3;
  extent: number;
  /** "#rrggbb": ink by day and at night. */
  color: string;
  colorNight: string;
  /** Longest text before it is cut; default that of a sign (`SIGN_MAX_TEXT`). The sign of a building site counts. */
  max?: number;
  /** A name of lower rank than a landmark (abroad, an agent): the thin frame of a sign (`LabelCandidate.thin`). */
  thin?: boolean;
}

/** A label a lens attaches to a node: text at a world position, placed before all other labels. */
export interface Badge {
  node: number;
  text: string;
  anchor: Vec3;
  /** "#rrggbb" */
  color?: string;
  /** Ink at night, where `color` would not read on a dark plate; default: `color`. */
  colorNight?: string;
  /** On a plate, like the name of the selection: words that have to read on any ground (the preview of a plan). */
  plate?: boolean;
}

export class LabelLayer {
  readonly mesh: Mesh;
  /** Number of labels placed by the last layout. */
  count = 0;

  private readonly geometry = new InstancedBufferGeometry();
  private readonly material: ShaderMaterial;
  private readonly texture: DataTexture;
  /** Badges first, then the labels of the city itself. Names of the selection and signs follow per layout. */
  private candidates: LabelCandidate[];
  private readonly own: LabelCandidate[];
  /** The tallest spires: names keep clear of their tips. */
  private readonly spires: Spire[];
  private selected: LabelCandidate[] = [];
  private tags: LabelCandidate[] = [];
  /** Signs make sense where there are buildings to name. */
  private readonly signs: boolean;
  /** Labels of each kind placed by the last layout (`LabelKind` as index). */
  readonly placedByKind = new Uint16Array(7);
  private styles: typeof LABEL_STYLES;
  /** Graphics level: most signs of buildings in one view. */
  private signLimit: number;
  private readonly anchor = new InstancedBufferAttribute(new Float32Array(MAX_GLYPHS * 3), 3);
  private readonly rect = new InstancedBufferAttribute(new Float32Array(MAX_GLYPHS * 4), 4);
  private readonly uv = new InstancedBufferAttribute(new Float32Array(MAX_GLYPHS * 4), 4);
  private readonly color = new InstancedBufferAttribute(new Uint8Array(MAX_GLYPHS * 4), 4, true);
  /** Ink at night; the shader mixes between the two with the appearance, so a change needs no new layout. */
  private readonly night = new InstancedBufferAttribute(new Uint8Array(MAX_GLYPHS * 4), 4, true);
  /** Shadow and light of the boards and the light of the letters; off at the lowest graphics level. */
  private looks = LABEL_LOOKS;
  private thinLooks = THIN_LOOKS;
  private readonly viewport = new Vector2(1, 1);
  private atlasVersion = -1;
  /** The share of its height every building has while a build-up runs (`setGrowth`); null: everything stands. */
  private share: GrowthShare | null = null;
  /** Per quad of the last layout: the node its label belongs to, and the height of its anchor when that node stands. */
  private readonly quadNode = new Int32Array(MAX_GLYPHS);
  private readonly quadHeight = new Float32Array(MAX_GLYPHS);
  /** Anchors stand lower than the last layout put them: a build-up moved them. */
  private risen = false;

  constructor(
    private readonly index: CityIndex,
    private readonly atlas: GlyphAtlas,
    dusk: IUniform<number>,
    night: IUniform<number>,
    colors: ThemeColors,
  ) {
    this.styles = index.city.stage === "site" ? SITE_LABEL_STYLES : LABEL_STYLES;
    this.signLimit = this.styles[LabelKind.Sign].max ?? 0;
    this.signs = index.city.stage === "full";
    this.own = labelCandidates(index).map((c) => (c.kind === LabelKind.Region ? { ...c, text: c.text.toUpperCase() } : c));
    this.candidates = this.own;
    this.spires = this.signs ? tallSpires(index) : [];
    this.texture = new DataTexture(atlas.data, atlas.size, atlas.size, RedFormat, UnsignedByteType);
    this.texture.magFilter = LinearFilter;
    this.texture.minFilter = LinearFilter;
    this.texture.generateMipmaps = false;
    this.texture.unpackAlignment = 1;

    this.geometry.setIndex(new BufferAttribute(new Uint16Array([0, 1, 2, 2, 1, 3]), 1));
    this.geometry.setAttribute("position", new BufferAttribute(new Float32Array([-0.5, -0.5, 0, 0.5, -0.5, 0, -0.5, 0.5, 0, 0.5, 0.5, 0]), 3));
    for (const a of [this.anchor, this.rect, this.uv, this.color, this.night]) a.setUsage(DynamicDrawUsage);
    this.geometry.setAttribute("aAnchor", this.anchor);
    this.geometry.setAttribute("aRect", this.rect);
    this.geometry.setAttribute("aUv", this.uv);
    this.geometry.setAttribute("aColor", this.color);
    this.geometry.setAttribute("aNight", this.night);
    this.geometry.instanceCount = 0;

    this.material = new ShaderMaterial({
      vertexShader: LABEL_VERTEX,
      fragmentShader: LABEL_FRAGMENT,
      uniforms: {
        uAtlas: { value: this.texture },
        uHalo: colors.of("labelHalo"),
        uPlateDusk: { value: rgb(THEME.signPlateDusk) },
        uViewport: { value: this.viewport },
        uDusk: dusk,
        uNight: night,
      },
      transparent: true,
      depthTest: false,
      depthWrite: false,
    });
    this.mesh = new Mesh(this.geometry, this.material);
    this.mesh.frustumCulled = false;
    this.mesh.matrixAutoUpdate = false;
    this.mesh.renderOrder = 100;
  }

  /**
   * A build-up runs (`share`: the share of its height every building has now) or is over (null): what is anchored on
   * or over a building that rises goes up with it (`grownHeight`), from the ground of its lot before it starts. Which
   * labels are placed, and where on the screen they keep clear of each other, stays as the last `layout` chose it for
   * the city that stands. Called with every frame of a build-up; uploads only if a height changed.
   */
  setGrowth(share: GrowthShare | null): void {
    this.share = share;
    if (this.writeGrowth()) {
      this.anchor.clearUpdateRanges();
      this.anchor.addUpdateRange(0, this.geometry.instanceCount * 3);
      this.anchor.needsUpdate = true;
    }
  }

  /**
   * The heights of the anchors from those of the last layout and the build-up; true if one changed. `fresh`: the
   * layout has just written them for a city that stands, so without a build-up there is nothing to do.
   */
  private writeGrowth(fresh = false): boolean {
    const share = this.share;
    if (!share && (fresh || !this.risen)) {
      this.risen = false;
      return false;
    }
    this.risen = share !== null;
    const anchor = this.anchor.array as Float32Array;
    const top = this.index.city.height;
    let changed = false;
    for (let q = 0; q < this.geometry.instanceCount; q++) {
      let y = this.quadHeight[q]!;
      if (share) {
        const node = this.quadNode[q]!;
        const s = share(node);
        if (s < 1) y = Math.fround(grownHeight(y, top[node] ?? 0, s));
      }
      if (anchor[q * 3 + 1] === y) continue;
      anchor[q * 3 + 1] = y;
      changed = true;
    }
    return changed;
  }

  /** Replaces the badges. They take effect with the next `layout`. */
  setBadges(badges: ReadonlyArray<Badge>): void {
    const extra: LabelCandidate[] = badges.map((b) => ({
      node: b.node,
      kind: b.plate ? LabelKind.Selected : LabelKind.Badge,
      text: b.text,
      anchor: b.anchor,
      extent: 0,
      ...(b.color ? { color: hexToBytes(b.color) } : {}),
      ...(b.colorNight ? { colorNight: hexToBytes(b.colorNight) } : {}),
    }));
    this.candidates = extra.length > 0 ? [...extra, ...this.own] : this.own;
  }

  /** Replaces the tags. They take effect with the next `layout`. */
  setTags(tags: ReadonlyArray<Tag>): void {
    this.tags = tags.map((t) => ({ node: 0, kind: LabelKind.Landmark, text: signText(t.text, t.max), anchor: t.anchor, extent: t.extent, color: hexToBytes(t.color), colorNight: hexToBytes(t.colorNight), ...(t.thin ? { thin: true } : {}) }));
  }

  /**
   * Graphics level: most signs of buildings in one view. Names of landmarks, of the selection and of a lens do
   * not count. Takes effect with the next `layout`.
   */
  setSignLimit(limit: number): void {
    const max = Math.max(0, Math.floor(limit));
    if (max === this.signLimit) return;
    this.signLimit = max;
    this.styles = { ...this.styles, [LabelKind.Sign]: { ...this.styles[LabelKind.Sign], max } };
  }

  /**
   * Graphics level: with `false` the boards lose their shadow and the night its neon; boards, frames and legs stay.
   * Takes effect with the next `layout`.
   */
  setEffects(on: boolean): void {
    this.looks = on ? LABEL_LOOKS : PLAIN_LOOKS;
    this.thinLooks = on ? THIN_LOOKS : PLAIN_THIN_LOOKS;
  }

  /** How a candidate is dressed: the look of its kind, with a thin frame for a name of lower rank. */
  private lookOf(cand: LabelCandidate): LabelLook {
    return (cand.thin ? this.thinLooks : this.looks)[cand.kind];
  }

  /** The colour of a node in the city, the colour of its project; null where the city gives none. */
  private projectColor(node: number): [number, number, number] | null {
    const hex = this.index.city.palette[this.index.city.color[node] ?? -1];
    return hex ? hexToBytes(hex) : null;
  }

  /** The selected buildings: they carry their name at any distance. They take effect with the next `layout`. */
  setSelected(nodes: readonly number[]): void {
    this.selectedNodes = nodes;
    this.selected = this.signs ? selectedCandidates(this.index, nodes, this.marks) : [];
  }

  private selectedNodes: readonly number[] = [];
  private marks: ReadonlyMap<number, SignMark> | null = null;

  private floors: { node: number; slabs: readonly CutSlab[] } | null = null;

  /**
   * The opened building and its slabs, for the signs in the code at its floors; null: none open.
   * Takes effect with the next `layout`, where the plates turn to the eye.
   */
  setFloorSigns(cut: { node: number; slabs: readonly CutSlab[] } | null): void {
    this.floors = cut && cut.slabs.some((s) => s.sign) ? cut : null;
  }

  /** Marks after the names on the signs (the signs in the code). Take effect with the next `layout`. */
  setMarks(marks: ReadonlyMap<number, SignMark> | null): void {
    this.marks = marks && marks.size > 0 ? marks : null;
    this.setSelected(this.selectedNodes);
  }

  /**
   * Chooses the labels for this view and writes their glyphs. `signs` says where single buildings are drawn and
   * where the camera is, for the signs of the buildings that are large on screen; null leaves the signs out.
   * `lift`: the real position of the camera, for the names of the selection and of a lens above roofs hidden behind a
   * taller building (`liftHiddenLabels`); null or absent from above, where nothing hides.
   * Whether a roof is hidden is decided anew by every layout, from this eye: a dashed rim turns
   * solid with the first layout after the roof came into sight. Nothing of it is kept between layouts.
   */
  layout(view: LabelView, states: Uint8Array | null, signs: Pick<SignOptions, "lod" | "occlusionEye"> | null = {}, lift: { eye: Vec3; lod: Uint8Array | null } | null = null): void {
    this.viewport.set(view.width, view.height);
    // More candidates than signs, since some lose their place to other labels.
    // A few signs of roofs hidden behind another building as well, after all others: lifted over it with a dashed rim,
    // only where names are lifted at all.
    const hidden = lift ? Math.min(HIDDEN_SIGNS_MAX, this.signLimit) : 0;
    const named = this.signs && signs && this.signLimit > 0 ? signCandidates(this.index, view, { ...signs, states, limit: this.signLimit * 3, marks: this.marks, hidden }) : [];
    // Tags are signs as well: gone while a lens asks.
    const tags = signs ? this.tags : [];
    // The signs at the floors of the opened building first: they are what is being read there.
    const floors = this.floors ? floorSignCandidates(this.index, this.floors.node, this.floors.slabs, view.eye) : [];
    const all = floors.length + this.selected.length + tags.length + named.length > 0 ? [...floors, ...this.candidates, ...this.selected, ...tags, ...named] : this.candidates;
    const candidates = lift && this.signs ? liftHiddenLabels(this.index, all, lift.eye, { lod: lift.lod, states }) : all;
    const placed = placeLabels(candidates, this.spires.length > 0 ? { ...view, spires: this.spires } : view, (text) => this.atlas.measure(text), states, undefined, this.styles);
    const anchor = this.anchor.array as Float32Array;
    const rect = this.rect.array as Float32Array;
    const uv = this.uv.array as Float32Array;
    const color = this.color.array as Uint8Array;
    const night = this.night.array as Uint8Array;
    this.placedByKind.fill(0);
    let n = 0;
    const inkOf = (cand: LabelCandidate) => {
      const project = cand.kind === LabelKind.Sign || cand.kind === LabelKind.City ? this.projectColor(cand.node) : null;
      const inks = labelInks(cand.kind, this.lookOf(cand), { day: COLORS[cand.kind], night: COLORS_NIGHT[cand.kind] }, cand, project);
      return { ...inks, alpha: states && states[cand.node]! & NodeState.Dimmed ? 110 : 255 };
    };
    /** The quads of a frame (`frameQuads`): written whole or not at all, so a plate never lacks its rim. */
    const writeFrame = (cand: LabelCandidate, quads: readonly FrameQuad[]) => {
      if (quads.length === 0 || n + quads.length >= MAX_GLYPHS) return;
      const { day, night: dark, rimDay, rimNight, tube, alpha } = inkOf(cand);
      for (const q of quads) {
        anchor.set(cand.anchor, n * 3);
        this.quadNode[n] = cand.node;
        this.quadHeight[n] = cand.anchor[1];
        rect.set(q.rect, n * 4);
        // Without a glyph: the radius of the corners twice (equal ends mark such a quad), its kind, and its reach.
        const radius = q.radius ?? 0;
        uv.set([radius, q.kind, radius, q.reach ?? 0], n * 4);
        // The board is light by day and dark at night, its shadow dark. Its frame is its tube, and the light around
        // it the light of that tube. Legs, stem and pin are in the ink of the label.
        const frame = q.part === "rim";
        const [r, g, b] = q.part === "fill" ? PLATE : q.part === "shadow" ? SHADOW : q.part === "glow" ? rimNight : frame ? rimDay : day;
        color.set([r, g, b, Math.round(alpha * q.alpha)], n * 4);
        night.set(q.part === "fill" ? PLATE_NIGHT : q.part === "shadow" ? SHADOW : frame || q.part === "glow" ? rimNight : dark, n * 4);
        // Legs are plain metal, never lit. A frame in the colour of a project says so, for the shader.
        if (q.part === "leg") night.set(LEG_NIGHT, n * 4);
        night[n * 4 + 3] = tube && (frame || q.part === "glow") ? GlyphStyle.Tube : 0;
        n++;
      }
    };
    const frames = placed.map((label) => frameQuads(label, this.lookOf(candidates[label.candidate]!)));
    // First the stems of the names lifted over a taller building in front, drawn over that building: under
    // every plate and text, so a long stem never crosses another name (where signs are lifted too).
    const under = (q: FrameQuad) => q.part === "stem" || q.part === "pin";
    placed.forEach((label, i) => writeFrame(candidates[label.candidate]!, frames[i]!.filter(under)));
    placed.forEach((label, i) => {
      const cand = candidates[label.candidate]!;
      this.placedByKind[cand.kind]!++;
      const { day, night: dark, tube, alpha } = inkOf(cand);
      const [r, g, b] = day;
      // Behind the text: the board with its shadow or light, its legs, its rim (dashed where the roof is hidden) and fill.
      writeFrame(cand, frames[i]!.filter((q) => !under(q)));
      const style = glyphStyle(this.lookOf(cand), label.plate === true, tube);
      const tracking = label.tracking ?? 0;
      // One line, or the lines of a wrapped label stacked upwards, each centred.
      const lines = label.lines ?? [{ text: cand.text, width: label.width }];
      for (let k = 0; k < lines.length; k++) {
        const line = lines[k]!;
        let pen = -line.width / 2 + (label.shift ?? 0);
        const baseline = label.size * (0.55 + (lines.length - 1 - k) * LABEL_LINE_HEIGHT) - (label.drop ?? 0) + (label.legs ?? 0);
        for (const ch of line.text) {
          const glyph = this.atlas.glyph(ch);
          if (glyph.width > 0 && n < MAX_GLYPHS) {
            anchor.set(cand.anchor, n * 3);
            this.quadNode[n] = cand.node;
            this.quadHeight[n] = cand.anchor[1];
            rect.set([pen + glyph.left * label.size, baseline + (glyph.top - glyph.height) * label.size, glyph.width * label.size, glyph.height * label.size], n * 4);
            uv.set([glyph.u0, glyph.v0, glyph.u1, glyph.v1], n * 4);
            color.set([r, g, b, alpha], n * 4);
            night.set(dark, n * 4);
            night[n * 4 + 3] = style;
            n++;
          }
          pen += glyph.advance * label.size + tracking;
        }
      }
    });
    this.count = placed.length;
    this.geometry.instanceCount = n;
    this.writeGrowth(true);
    for (const a of [this.anchor, this.rect, this.uv, this.color, this.night]) {
      a.clearUpdateRanges();
      a.addUpdateRange(0, n * a.itemSize);
      a.needsUpdate = true;
    }
    if (this.atlasVersion !== this.atlas.version) {
      this.atlasVersion = this.atlas.version;
      this.texture.needsUpdate = true;
    }
  }

  dispose(): void {
    this.geometry.dispose();
    this.material.dispose();
    this.texture.dispose();
  }
}
