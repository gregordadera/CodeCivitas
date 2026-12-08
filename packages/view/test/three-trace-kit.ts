// A recording stand-in for what the 3D city draws on, for tests that run the whole `ThreeCityRenderer` in Node: a page
// with a canvas whose WebGL 2 context writes down every call with its arguments (buffers and textures as digests of
// their bytes, uniforms as their values), the observers and listeners of a window, and the clock of the 2D kit
// (`flat-trace-kit.ts`), which only moves when the test says so.
//
// three.js runs unchanged on it. The context answers what three.js asks of a graphics card: limits, extensions, and for
// every program the uniforms and attributes its shaders declare and use (read from the GLSL, after its `#if`s). It
// draws nothing; what it gives is the exact order and content of what a graphics card would be told.
//
// Drawing and reading the clock take time on the clock of the kit and the timer of the card answers what the test sets
// (`GlCost`), so the parts of the renderer that decide by cost (the automatic of the graphics levels, the pulse that stops in a slow
// city) decide as they do in a window. Losing and restoring the context is played by the page: the events come with
// the next step of the clock.

import { createHash } from "node:crypto";
import { vi } from "vitest";
import { FakeCanvas, FakeDocument, Kit, ser } from "./flat-trace-kit.js";
import { GL_CONSTANTS } from "./webgl2-constants.js";

/** What drawing costs on the clock of the kit, and what the card says of itself. A test may change it at any time. */
export interface GlCost {
  /** Milliseconds of the clock a draw call takes. */
  drawMs: number;
  /** Milliseconds the timer of the card gives for a frame (`EXT_disjoint_timer_query_webgl2`). */
  gpuMs: number;
  /** Milliseconds reading a pixel back takes: the wait for the card. */
  readMs: number;
  /** Milliseconds linking a program takes. */
  linkMs: number;
}

export interface GlLimits {
  /** Whether the card has a timer (`gpu` mode of the frame meter); without it frames are measured by reading back. */
  timerQuery: boolean;
  /** `WEBGL_debug_renderer_info`: the name of the card; without it the context gives its plain `RENDERER`. */
  rendererInfo: boolean;
  /** The name the card gives; null for a card that fails when asked. */
  rendererName: string | null;
  maxTextureSize: number;
  /** The largest viewport the card says it takes (`MAX_VIEWPORT_DIMS`). */
  maxViewport: number;
  /** The largest drawing buffer the card gives in fact; a canvas asked larger gets this. */
  maxDrawingBuffer: number;
}

/** Milliseconds a reading of the clock takes. */
const CLOCK_READ_MS = 0.0005;

const G = GL_CONSTANTS;
const TIME_ELAPSED_EXT = 0x88bf;
const GPU_DISJOINT_EXT = 0x8fbb;
const UNMASKED_VENDOR_WEBGL = 0x9245;
const UNMASKED_RENDERER_WEBGL = 0x9246;
const MAX_TEXTURE_MAX_ANISOTROPY_EXT = 0x84ff;

/** Text of an argument of a GL call: numbers exactly, short arrays as their values, long ones as a digest of their bytes. */
export function glSer(v: unknown): string {
  if (typeof v === "number") return Object.is(v, -0) ? "-0" : String(v);
  if (typeof v === "string") return v.length > 80 ? `string(${v.length})#${digest(v)}` : JSON.stringify(v);
  if (v === null || v === undefined || typeof v === "boolean") return String(v);
  if (ArrayBuffer.isView(v)) {
    const a = v as unknown as ArrayLike<number> & ArrayBufferView;
    const name = v.constructor.name;
    if (!(v instanceof DataView) && a.length <= 16) return `${name}[${Array.from(a, (x) => glSer(x)).join(",")}]`;
    return `${name}(${v instanceof DataView ? v.byteLength : a.length})#${digest(Buffer.from(v.buffer, v.byteOffset, v.byteLength))}`;
  }
  if (v instanceof ArrayBuffer) return `ArrayBuffer(${v.byteLength})#${digest(Buffer.from(v))}`;
  if (Array.isArray(v)) return `[${v.map((x) => glSer(x)).join(",")}]`;
  if (typeof v === "object") {
    const id = (v as { traceId?: unknown }).traceId;
    if (typeof id === "string") return id;
    return ser(v);
  }
  return String(v);
}

function digest(data: string | Buffer): string {
  return createHash("sha1").update(data).digest("hex").slice(0, 16);
}

// --- GLSL: what a program declares and uses ----------------------------------------------------------------------------

const GLSL_TYPES: Record<string, number> = {
  float: G.FLOAT!, int: G.INT!, uint: G.UNSIGNED_INT!, bool: G.BOOL!,
  vec2: G.FLOAT_VEC2!, vec3: G.FLOAT_VEC3!, vec4: G.FLOAT_VEC4!,
  ivec2: G.INT_VEC2!, ivec3: G.INT_VEC3!, ivec4: G.INT_VEC4!,
  uvec2: G.UNSIGNED_INT_VEC2!, uvec3: G.UNSIGNED_INT_VEC3!, uvec4: G.UNSIGNED_INT_VEC4!,
  bvec2: G.BOOL_VEC2!, bvec3: G.BOOL_VEC3!, bvec4: G.BOOL_VEC4!,
  mat2: G.FLOAT_MAT2!, mat3: G.FLOAT_MAT3!, mat4: G.FLOAT_MAT4!,
  sampler2D: G.SAMPLER_2D!, sampler3D: G.SAMPLER_3D!, samplerCube: G.SAMPLER_CUBE!, sampler2DArray: G.SAMPLER_2D_ARRAY!,
  sampler2DShadow: G.SAMPLER_2D_SHADOW!, samplerCubeShadow: G.SAMPLER_CUBE_SHADOW!, sampler2DArrayShadow: G.SAMPLER_2D_ARRAY_SHADOW!,
  isampler2D: G.INT_SAMPLER_2D!, isampler3D: G.INT_SAMPLER_3D!, usampler2D: G.UNSIGNED_INT_SAMPLER_2D!, usampler3D: G.UNSIGNED_INT_SAMPLER_3D!,
};

/** A condition of `#if`: `defined`, names that are defined to numbers, and the operators of C. */
function condition(text: string, defines: Map<string, string>): boolean {
  let e = text.replace(/\bdefined\s*\(\s*(\w+)\s*\)|\bdefined\s+(\w+)/g, (_m, a: string | undefined, b: string | undefined) => (defines.has((a ?? b)!) ? "1" : "0"));
  for (let round = 0; round < 8 && /[A-Za-z_]/.test(e); round++) e = e.replace(/[A-Za-z_]\w*/g, (name) => defines.get(name)?.trim() || "0");
  if (!/^[\d\s()+\-*/%<>=!&|.]*$/.test(e)) throw new Error(`the kit cannot read the shader condition "${text}"`);
  return Boolean(new Function(`return (${e});`)());
}

/** The lines of a shader that count: comments gone, `#if` and its kin resolved. */
function preprocess(source: string): { text: string; defines: Map<string, string> } {
  const plain = source.replace(/\/\*[\s\S]*?\*\//g, " ").replace(/\/\/[^\n]*/g, "").replace(/\\\r?\n/g, " ");
  const defines = new Map<string, string>();
  // Per open `#if`: whether the lines count now, whether a branch was taken, whether the block around counts.
  const stack: { on: boolean; taken: boolean; outer: boolean }[] = [];
  const out: string[] = [];
  const live = (): boolean => stack.length === 0 || stack[stack.length - 1]!.on;
  for (const line of plain.split(/\r?\n/)) {
    const m = /^\s*#\s*(\w+)\s*(.*)$/.exec(line);
    if (!m) {
      if (live()) out.push(line);
      continue;
    }
    const [, word, rest] = m as unknown as [string, string, string];
    const top = stack[stack.length - 1];
    if (word === "ifdef" || word === "ifndef" || word === "if") {
      const outer = live();
      const yes = outer && (word === "if" ? condition(rest, defines) : defines.has(rest.trim()) === (word === "ifdef"));
      stack.push({ on: yes, taken: yes, outer });
    } else if (word === "elif" && top) {
      const yes = top.outer && !top.taken && condition(rest, defines);
      top.on = yes;
      top.taken ||= yes;
    } else if (word === "else" && top) {
      top.on = top.outer && !top.taken;
      top.taken = true;
    } else if (word === "endif") stack.pop();
    else if (word === "define" && live()) {
      const d = /^(\w+)(\([^)]*\))?\s*(.*)$/.exec(rest);
      if (d) defines.set(d[1]!, d[2] ? "" : d[3]!);
    } else if (word === "undef" && live()) defines.delete(rest.trim());
  }
  return { text: out.join("\n"), defines };
}

interface Declared {
  name: string;
  type: number;
  size: number;
}

function sizeOf(text: string | undefined, defines: Map<string, string>): number {
  if (text === undefined) return 1;
  const n = Number(/^\d+$/.test(text.trim()) ? text : (defines.get(text.trim()) ?? Number.NaN));
  if (!Number.isInteger(n) || n < 1) throw new Error(`the kit cannot read the array size "${text}"`);
  return n;
}

function used(name: string, text: string): boolean {
  return (text.match(new RegExp(`\\b${name}\\b`, "g")) ?? []).length > 1;
}

/** The uniforms and attributes a linked program has: those its shaders declare and use, in the order they stand. */
function interfaceOf(vertex: string, fragment: string): { uniforms: Declared[]; attributes: Declared[] } {
  const v = preprocess(vertex);
  const f = preprocess(fragment);
  const uniforms: Declared[] = [];
  for (const stage of [v, f]) {
    for (const m of stage.text.matchAll(/\buniform\s+(?:(?:highp|mediump|lowp)\s+)?(\w+)\s+([^;{]+);/g)) {
      for (const part of m[2]!.split(",")) {
        const d = /^\s*(\w+)\s*(?:\[\s*(\w+)\s*\])?\s*$/.exec(part);
        if (!d) throw new Error(`the kit cannot read the uniform "${m[0]}"`);
        const name = d[1]!;
        if (uniforms.some((u) => u.name === name || u.name === `${name}[0]`)) continue;
        if (!used(name, v.text) && !used(name, f.text)) continue;
        const type = GLSL_TYPES[m[1]!];
        if (type === undefined) throw new Error(`the kit does not know the type of the uniform "${m[0]}"`);
        uniforms.push({ name: d[2] === undefined ? name : `${name}[0]`, type, size: sizeOf(d[2], stage.defines) });
      }
    }
  }
  const attributes: Declared[] = [];
  for (const m of v.text.matchAll(/^\s*(?:layout\s*\([^)]*\)\s*)?(?:attribute|in)\s+(?:(?:highp|mediump|lowp|flat|smooth)\s+)*(\w+)\s+(\w+)\s*;/gm)) {
    const type = GLSL_TYPES[m[1]!];
    if (type === undefined) throw new Error(`the kit does not know the type of the attribute "${m[0]}"`);
    if (used(m[2]!, v.text)) attributes.push({ name: m[2]!, type, size: 1 });
  }
  return { uniforms, attributes };
}

// --- the context -------------------------------------------------------------------------------------------------------

interface GlObject {
  traceId: string;
}

interface GlShader extends GlObject {
  type: number;
  source: string;
}

interface GlProgram extends GlObject {
  shaders: GlShader[];
  bound: Map<string, number>;
  uniforms: Declared[];
  attributes: Declared[];
  locations: Map<string, number>;
}

/** Triangles a draw call draws, for `drawMs` to tell a large city from a small one. */
function drawCount(name: string, args: unknown[]): number {
  const count = Number(name.startsWith("drawArrays") ? args[2] : args[1]) || 0;
  const instances = name.endsWith("Instanced") ? Number(name.startsWith("drawArrays") ? args[3] : args[4]) || 0 : 1;
  return count * instances;
}

/** The WebGL 2 context of a canvas of the kit: writes everything down, answers as a graphics card would. */
export function recordingGl(kit: ThreeKit, canvas: PageCanvas, attributes: Record<string, unknown>): WebGL2RenderingContext {
  const log = (line: string): void => kit.log(`gl.${line}`);
  let made = 0;
  const make = (kind: string): GlObject => ({ traceId: `${kind}#${++made}` });
  /** When the timer query that is open began, on the clock of the kit. */
  const special: Record<string, (...args: any[]) => unknown> = {
    getContextAttributes: () => ({ alpha: false, antialias: true, depth: true, stencil: false, premultipliedAlpha: true, preserveDrawingBuffer: false, powerPreference: "default", failIfMajorPerformanceCaveat: false, desynchronized: false, ...attributes }),
    isContextLost: () => kit.contextLost,
    getError: () => G.NO_ERROR,
    getSupportedExtensions: () => Object.keys(extensions()),
    getExtension: (name: string) => extensions()[name] ?? null,
    getShaderPrecisionFormat: () => ({ rangeMin: 127, rangeMax: 127, precision: 23 }),
    getParameter: (name: number) => parameter(name),
    createShader: (type: number) => ({ ...make("shader"), type, source: "" }),
    shaderSource: (shader: GlShader, source: string) => void (shader.source = source),
    getShaderParameter: () => true,
    getShaderInfoLog: () => "",
    createProgram: (): GlProgram => ({ ...make("program"), shaders: [], bound: new Map(), uniforms: [], attributes: [], locations: new Map() }),
    attachShader: (program: GlProgram, shader: GlShader) => void program.shaders.push(shader),
    bindAttribLocation: (program: GlProgram, index: number, name: string) => void program.bound.set(name, index),
    linkProgram: (program: GlProgram) => {
      const vertex = program.shaders.find((s) => s.type === G.VERTEX_SHADER)?.source ?? "";
      const fragment = program.shaders.find((s) => s.type === G.FRAGMENT_SHADER)?.source ?? "";
      const found = interfaceOf(vertex, fragment);
      program.uniforms = found.uniforms;
      program.attributes = found.attributes;
      const taken = new Set<number>();
      const rows = (a: Declared): number => (a.type === G.FLOAT_MAT4 ? 4 : a.type === G.FLOAT_MAT3 ? 3 : a.type === G.FLOAT_MAT2 ? 2 : 1);
      for (const a of found.attributes) {
        const at = program.bound.get(a.name);
        if (at !== undefined) {
          program.locations.set(a.name, at);
          for (let k = 0; k < rows(a); k++) taken.add(at + k);
        }
      }
      let next = 0;
      for (const a of found.attributes) {
        if (program.locations.has(a.name)) continue;
        while (Array.from({ length: rows(a) }, (_x, k) => taken.has(next + k)).some(Boolean)) next++;
        program.locations.set(a.name, next);
        for (let k = 0; k < rows(a); k++) taken.add(next + k);
      }
      kit.spend(kit.cost.linkMs);
    },
    getProgramParameter: (program: GlProgram, name: number) =>
      name === G.ACTIVE_UNIFORMS ? program.uniforms.length : name === G.ACTIVE_ATTRIBUTES ? program.attributes.length : name === G.ACTIVE_UNIFORM_BLOCKS ? 0 : true,
    getProgramInfoLog: () => "",
    getActiveUniform: (program: GlProgram, k: number) => program.uniforms[k] ?? null,
    getActiveAttrib: (program: GlProgram, k: number) => program.attributes[k] ?? null,
    getUniformLocation: (program: GlProgram, name: string) => (program.uniforms.some((u) => u.name === name || u.name === `${name}[0]`) ? { traceId: `${program.traceId}.${name}` } : null),
    getAttribLocation: (program: GlProgram, name: string) => program.locations.get(name) ?? -1,
    createBuffer: () => make("buffer"),
    createTexture: () => make("texture"),
    createFramebuffer: () => make("framebuffer"),
    createRenderbuffer: () => make("renderbuffer"),
    createVertexArray: () => make("vertexArray"),
    createQuery: () => make("query"),
    createSampler: () => make("sampler"),
    checkFramebufferStatus: () => G.FRAMEBUFFER_COMPLETE,
    getQueryParameter: (_query: GlObject, name: number) => (name === G.QUERY_RESULT_AVAILABLE ? true : Math.round(kit.cost.gpuMs * 1e6)),
    readPixels: (_x: number, _y: number, _w: number, _h: number, _format: number, _type: number, pixels: ArrayBufferView | null) => {
      // The wait for the card, and a picture that is not empty.
      kit.spend(kit.cost.readMs);
      if (pixels) new Uint8Array(pixels.buffer, pixels.byteOffset, pixels.byteLength).fill(7);
    },
  };
  const parameter = (name: number): unknown => {
    switch (name) {
      case G.VERSION: return "WebGL 2.0 (recording context)";
      case G.SHADING_LANGUAGE_VERSION: return "WebGL GLSL ES 3.00 (recording context)";
      case G.VENDOR: return "kit";
      case G.RENDERER:
      case UNMASKED_RENDERER_WEBGL:
        if (kit.limits.rendererName === null) throw new Error("the card does not give its name");
        return kit.limits.rendererName;
      case UNMASKED_VENDOR_WEBGL: return "kit";
      case GPU_DISJOINT_EXT: return kit.gpuDisjoint;
      case G.MAX_TEXTURE_SIZE: return kit.limits.maxTextureSize;
      case G.MAX_CUBE_MAP_TEXTURE_SIZE: return kit.limits.maxTextureSize;
      case G.MAX_3D_TEXTURE_SIZE: return 2048;
      case G.MAX_ARRAY_TEXTURE_LAYERS: return 2048;
      case G.MAX_RENDERBUFFER_SIZE: return kit.limits.maxTextureSize;
      case G.MAX_VIEWPORT_DIMS: return new Int32Array([kit.limits.maxViewport, kit.limits.maxViewport]);
      case G.MAX_TEXTURE_IMAGE_UNITS: return 16;
      case G.MAX_VERTEX_TEXTURE_IMAGE_UNITS: return 16;
      case G.MAX_COMBINED_TEXTURE_IMAGE_UNITS: return 32;
      case G.MAX_VERTEX_ATTRIBS: return 16;
      case G.MAX_VERTEX_UNIFORM_VECTORS: return 4096;
      case G.MAX_FRAGMENT_UNIFORM_VECTORS: return 1024;
      case G.MAX_VARYING_VECTORS: return 30;
      case G.MAX_SAMPLES: return 4;
      case G.MAX_DRAW_BUFFERS: return 8;
      case G.MAX_COLOR_ATTACHMENTS: return 8;
      case MAX_TEXTURE_MAX_ANISOTROPY_EXT: return 16;
      case G.SAMPLES: return attributes["antialias"] === false ? 0 : 4;
      case G.SCISSOR_BOX:
      case G.VIEWPORT: return new Int32Array([0, 0, canvas.width, canvas.height]);
      case G.IMPLEMENTATION_COLOR_READ_FORMAT: return G.RGBA;
      case G.IMPLEMENTATION_COLOR_READ_TYPE: return G.UNSIGNED_BYTE;
      case G.UNPACK_ROW_LENGTH:
      case G.UNPACK_SKIP_PIXELS:
      case G.UNPACK_SKIP_ROWS:
      case G.UNPACK_IMAGE_HEIGHT:
      case G.UNPACK_SKIP_IMAGES: return 0;
      default: throw new Error(`the kit has no answer for gl.getParameter(${name})`);
    }
  };
  const extensions = (): Record<string, object> => ({
    EXT_color_buffer_float: {},
    EXT_color_buffer_half_float: {},
    OES_texture_float_linear: {},
    EXT_texture_filter_anisotropic: { TEXTURE_MAX_ANISOTROPY_EXT: 0x84fe, MAX_TEXTURE_MAX_ANISOTROPY_EXT },
    ...(kit.limits.rendererInfo ? { WEBGL_debug_renderer_info: { UNMASKED_VENDOR_WEBGL, UNMASKED_RENDERER_WEBGL } } : {}),
    ...(kit.limits.timerQuery ? { EXT_disjoint_timer_query_webgl2: { TIME_ELAPSED_EXT, GPU_DISJOINT_EXT } } : {}),
    WEBGL_lose_context: {
      loseContext: () => {
        log("WEBGL_lose_context.loseContext()");
        kit.loseContext(canvas);
      },
      restoreContext: () => {
        log("WEBGL_lose_context.restoreContext()");
        kit.restoreContext(canvas);
      },
    },
  });

  const props: Record<string, unknown> = { ...G, canvas, drawingBufferColorSpace: "srgb", unpackColorSpace: "srgb" };
  const methods = new Map<string, (...args: unknown[]) => unknown>();
  const method = (name: string) =>
    (...args: unknown[]): unknown => {
      kit.trace.op(name);
      if (name.startsWith("draw")) {
        // Per kind of primitive too: lines are the outline of a building the camera stands in.
        kit.trace.op(`${name}/${glSer(args[0])}`);
        canvas.glDraws++;
        kit.spend(kit.cost.drawMs + drawCount(name, args) * 1e-7);
      }
      const fn = special[name];
      // A question nobody taught the kit to answer must not pass as `undefined`.
      if (!fn && /^(get|is|create|check)[A-Z]/.test(name)) throw new Error(`the kit has no answer for gl.${name}(${args.map(glSer).join(",")})`);
      const out = fn ? fn(...args) : undefined;
      const text = `${name}(${args.map(glSer).join(",")})`;
      log(out === undefined ? text : `${text} -> ${typeof out === "object" && out !== null && !("traceId" in out) && !ArrayBuffer.isView(out) ? glSer(JSON.stringify(out, (_k, x: unknown) => (typeof x === "function" ? "fn" : x))) : glSer(out)}`);
      return out;
    };
  return new Proxy(props, {
    get: (target, prop) => {
      if (typeof prop !== "string") return undefined;
      if (prop === "drawingBufferWidth") return Math.min(canvas.width, kit.limits.maxDrawingBuffer);
      if (prop === "drawingBufferHeight") return Math.min(canvas.height, kit.limits.maxDrawingBuffer);
      if (prop in target) return target[prop];
      let fn = methods.get(prop);
      if (!fn) methods.set(prop, (fn = method(prop)));
      return fn;
    },
    set: (target, prop, value) => {
      log(`${String(prop)}=${glSer(value)}`);
      target[prop as string] = value;
      return true;
    },
    has: (target, prop) => prop in target,
  }) as unknown as WebGL2RenderingContext;
}

// --- the page ----------------------------------------------------------------------------------------------------------

/** A canvas of the page: one a 2D context writes glyphs on, or the one the city is mounted on. */
export class PageCanvas extends FakeCanvas {
  /** The element the canvas lies in; null for a canvas outside the page. */
  parentElement: object | null = null;
  /** Draw calls on its WebGL context. */
  glDraws = 0;
  private gl: WebGL2RenderingContext | null = null;
  private flat: CanvasRenderingContext2D | null = null;
  private readonly captured = new Set<number>();
  /** The 3D kit this canvas belongs to (the canvases of the 2D kit know theirs as `kit`). */
  constructor(
    private readonly page: ThreeKit,
    doc: FakeDocument,
  ) {
    super(page, doc);
  }

  override getContext(type: string, options?: unknown): CanvasRenderingContext2D | null {
    if (type === "webgl2") {
      this.page.log(`${this.traceId}.getContext("webgl2",${ser(options)})`);
      if (!this.page.webgl) return null;
      this.gl ??= recordingGl(this.page, this, (options ?? {}) as Record<string, unknown>);
      return this.gl as unknown as CanvasRenderingContext2D;
    }
    if (type !== "2d") return super.getContext(type, options);
    const base = super.getContext(type, options);
    if (!base) return null;
    this.flat ??= measuringContext(base);
    return this.flat;
  }

  removeAttribute(name: string): void {
    this.page.log(`${this.traceId}.removeAttribute(${ser(name)})`);
  }

  after(el: FakeCanvas): void {
    this.page.log(`${this.traceId}.after(${el.traceId})`);
  }

  setPointerCapture(id: number): void {
    this.captured.add(id);
    this.page.log(`${this.traceId}.setPointerCapture(${id})`);
  }

  releasePointerCapture(id: number): void {
    this.captured.delete(id);
    this.page.log(`${this.traceId}.releasePointerCapture(${id})`);
  }

  hasPointerCapture(id: number): boolean {
    return this.captured.has(id);
  }
}

/**
 * A 2D context that measures text and gives pixels for it, for the atlas of the labels: every character has a width
 * and a box of its own (the same in every run), and what `getImageData` gives is that box, solid with a soft rim.
 */
function measuringContext(base: CanvasRenderingContext2D): CanvasRenderingContext2D {
  let last = { x: 0, y: 0, text: "" };
  const px = (): number => Number(/(\d+(?:\.\d+)?)px/.exec(String(base.font))?.[1] ?? 10);
  const metrics = (text: string) => {
    const size = px();
    let width = 0;
    for (const ch of text) width += ch === " " ? size * 0.28 : size * (0.42 + ((ch.codePointAt(0) ?? 0) % 9) * 0.035);
    const blank = text.trim() === "";
    const low = /[gjpqy,;]/.test(text);
    return {
      width,
      actualBoundingBoxLeft: blank ? 0 : (text.codePointAt(0) ?? 0) % 5 === 0 ? 1.2 : -0.4,
      actualBoundingBoxRight: blank ? 0 : width - 0.6,
      actualBoundingBoxAscent: blank ? 0 : size * (/[A-Zbdfhklt0-9]/.test(text) ? 0.74 : 0.52),
      actualBoundingBoxDescent: blank ? 0 : low ? size * 0.21 : 0.3,
    };
  };
  const own: Record<string, (...args: any[]) => unknown> = {
    measureText: (text: string) => {
      base.measureText(text);
      return metrics(String(text));
    },
    fillText: (text: string, x: number, y: number) => {
      base.fillText(text, x, y);
      last = { x, y, text: String(text) };
    },
    getImageData: (x: number, y: number, w: number, h: number) => {
      const image = base.getImageData(x, y, w, h);
      const m = metrics(last.text);
      const x0 = last.x - m.actualBoundingBoxLeft;
      const x1 = last.x + m.actualBoundingBoxRight;
      const y0 = last.y - m.actualBoundingBoxAscent;
      const y1 = last.y + m.actualBoundingBoxDescent;
      const code = last.text.codePointAt(0) ?? 0;
      for (let py = 0; py < h; py++) {
        for (let pxl = 0; pxl < w; pxl++) {
          const cx = x + pxl + 0.5;
          const cy = y + py + 0.5;
          const inside = Math.min(cx - x0, x1 - cx, cy - y0, y1 - cy);
          // A hole that differs by character, so no two glyphs are the same picture.
          const hole = (pxl * 7 + py * 13 + code) % 11 === 0;
          image.data[(py * w + pxl) * 4 + 3] = inside <= 0 ? 0 : inside < 1 ? Math.round(inside * 255) : hole ? 96 : 255;
        }
      }
      return image;
    },
  };
  return new Proxy(base, {
    get: (target, prop) => (typeof prop === "string" && own[prop] ? own[prop] : Reflect.get(target, prop)),
    set: (target, prop, value) => Reflect.set(target, prop, value),
  });
}

class PageDocument extends FakeDocument {
  constructor(private readonly page: ThreeKit) {
    super(page);
  }

  override createElement(tag: string): FakeCanvas {
    if (tag !== "canvas") throw new Error(`the kit makes canvases only, not ${tag}`);
    const canvas = new PageCanvas(this.page, this);
    this.page.log(`document.createElement(canvas) -> ${canvas.traceId}`);
    return canvas;
  }

  exitPointerLock(): void {
    this.page.log("document.exitPointerLock()");
  }
}

/** The page of one run of the 3D city: the kit of the 2D map plus a WebGL context, a window and its observers. */
export class ThreeKit extends Kit {
  override readonly doc: PageDocument;
  readonly cost: GlCost = { drawMs: 0.004, gpuMs: 3, readMs: 3, linkMs: 0.5 };
  readonly limits: GlLimits = { timerQuery: true, rendererInfo: true, rendererName: "Recording Card 3000", maxTextureSize: 8192, maxViewport: 8192, maxDrawingBuffer: 8192 };
  /** Whether canvases give a WebGL 2 context at all. */
  webgl = true;
  contextLost = false;
  /** What the card says of its timer: true after its clock jumped (the results waiting are void then). */
  gpuDisjoint = false;
  devicePixelRatio = 1.5;
  readonly seen: { callback: (entries: { isIntersecting: boolean }[]) => void; disconnected: boolean }[] = [];

  constructor(keep = false) {
    super(keep);
    this.doc = new PageDocument(this);
  }

  /** The canvas the city is mounted on, laid out in the page. */
  canvas(width: number, height: number): PageCanvas {
    const canvas = this.doc.createElement("canvas") as PageCanvas;
    canvas.parentElement = { traceId: "parent" };
    canvas.layout(width, height);
    return canvas;
  }

  override install(): () => void {
    const kit = this;
    const restore = super.install();
    vi.stubGlobal("window", { get devicePixelRatio() { return kit.devicePixelRatio; } });
    // Reading the clock takes a moment, so what the renderer measures between two readings is never nothing.
    vi.stubGlobal("performance", { now: () => (kit.clock += CLOCK_READ_MS) });
    vi.stubGlobal("DOMRect", class { x = 0; y = 0; width = 0; height = 0; });
    vi.stubGlobal(
      "IntersectionObserver",
      class {
        private readonly entry: (typeof kit.seen)[number];
        constructor(callback: (entries: { isIntersecting: boolean }[]) => void) {
          this.entry = { callback, disconnected: false };
          kit.seen.push(this.entry);
          kit.log("new IntersectionObserver");
        }
        observe(el: { traceId?: string }): void {
          kit.log(`IntersectionObserver.observe(${ser(el)})`);
        }
        disconnect(): void {
          this.entry.disconnected = true;
          kit.log("IntersectionObserver.disconnect()");
        }
      },
    );
    // What three.js and the renderer say on the console belongs to the record, and stays out of the test's output.
    const spies = (["log", "info", "warn", "error"] as const).map((level) =>
      vi.spyOn(console, level).mockImplementation((...args: unknown[]) => kit.log(`console.${level} ${args.map((a) => (a instanceof Error ? a.message : typeof a === "string" ? a : ser(a))).join(" ")}`)),
    );
    return () => {
      for (const spy of spies) spy.mockRestore();
      restore();
    };
  }

  /** The window's size changed: the observers of the canvas hear of it. */
  resized(): void {
    this.log("resize");
    for (const o of this.observers) if (!o.disconnected) o.callback();
  }

  /** The canvas came into view, or left it; without an argument the observer is called with nothing to say. */
  intersect(isIntersecting?: boolean): void {
    this.log(`intersect ${isIntersecting}`);
    for (const o of this.seen) if (!o.disconnected) o.callback(isIntersecting === undefined ? [] : [{ isIntersecting }]);
  }

  /** The page was hidden, or shown again. */
  visibility(hidden: boolean): void {
    this.log(`visibility hidden=${hidden}`);
    this.doc.hidden = hidden;
    this.doc.dispatch("visibilitychange", {});
  }

  /** The context is lost: the canvas hears of it with the next step of the clock, as a page does in a task of its own. */
  loseContext(canvas: PageCanvas): void {
    this.contextLost = true;
    setTimeout(() => {
      this.log("event webglcontextlost");
      canvas.dispatch("webglcontextlost", { preventDefault: () => this.log("webglcontextlost.preventDefault()"), statusMessage: "" });
    }, 0);
  }

  restoreContext(canvas: PageCanvas): void {
    setTimeout(() => {
      this.contextLost = false;
      this.log("event webglcontextrestored");
      canvas.dispatch("webglcontextrestored", {});
    }, 0);
  }
}
