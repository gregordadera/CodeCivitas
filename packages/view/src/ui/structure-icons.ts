/**
 * The small symbols of the panel Structure, drawn for CodeCivitas in the spirit of Visual
 * Studio's Solution Explorer: the same families of colour (yellow folders, a green C# mark, violet methods, blue
 * fields), but drawn here, shape by shape, on a 16 px grid. No symbol of Microsoft is copied.
 *
 * Data only, without DOM (tested in Node): every shape names its colour by a class (`f-violet` fills, `s-gray`
 * strokes); `COLOURS` gives each a colour for the day and one for the night, so the symbols read on both. The rows
 * show them as images of a stylesheet made here (`iconStyleSheet`); the buttons of the bar as inline SVG whose
 * classes (`s-tool`, `f-tool`) the window's stylesheet colours.
 */

import type { AccessMark, IconId } from "./structure-look.js";

export interface Shape {
  el: "path" | "rect" | "circle";
  /** Attributes; numbers in the 16 px grid. A shape without a fill class is not filled. */
  a: Record<string, string | number>;
  /** Colour classes: `f-<colour>` fill, `s-<colour>` stroke. */
  c: string;
}

const path = (d: string, c: string, a: Record<string, string | number> = {}): Shape => ({ el: "path", a: { d, ...a }, c });
const rect = (x: number, y: number, width: number, height: number, c: string, a: Record<string, string | number> = {}): Shape => ({ el: "rect", a: { x, y, width, height, ...a }, c });
const circle = (cx: number, cy: number, r: number, c: string, a: Record<string, string | number> = {}): Shape => ({ el: "circle", a: { cx, cy, r, ...a }, c });

const thin = { "stroke-width": 1 };
const mid = { "stroke-width": 1.4, "stroke-linecap": "round", "stroke-linejoin": "round" };
const bold = { "stroke-width": 2, "stroke-linecap": "round", "stroke-linejoin": "round" };

/** A cube seen from above, the sign of what runs (methods) and of what is stored (fields). */
const cube = (colour: string): Shape[] => [
  path("M8 1.5l6 3-6 3-6-3z", `f-${colour}`, { "fill-opacity": 0.55 }),
  path("M2 4.5l6 3v7l-6-3z", `f-${colour}`),
  path("M14 4.5v7l-6 3v-7z", `f-${colour}`, { "fill-opacity": 0.8 }),
];

/** The page of a file with a folded corner. */
const page: Shape[] = [path("M3 1.5h6.5L13 5v9.5H3z", "f-paper s-gray", thin), path("M9.5 1.5V5H13", "s-gray", thin)];

/** A small mark in the lower right corner: green with a hash for C#, orange with angle brackets for markup. */
const hashBadge = (x: number, y: number): Shape[] => [
  rect(x, y, 8.5, 8, "f-green", { rx: 1.5 }),
  path(`M${x + 3} ${y + 1.5}v5M${x + 5.5} ${y + 1.5}v5M${x + 1.5} ${y + 3}h5.5M${x + 1.5} ${y + 5}h5.5`, "s-on", thin),
];

const FOLDER = "M1.5 4v8.5c0 .3.2.5.5.5h12c.3 0 .5-.2.5-.5v-7c0-.3-.2-.5-.5-.5H7.2L5.8 3.5H2c-.3 0-.5.2-.5.5z";

export const ICONS: Readonly<Record<IconId, readonly Shape[]>> = {
  // Places
  solution: [rect(1.5, 2, 13, 12, "f-purple", { rx: 2 }), path("M4.5 6h7M4.5 8.5h7M4.5 11h4", "s-on", mid)],
  folder: [path(FOLDER, "f-folder s-folderEdge", thin)],
  folderOpen: [
    path("M1.5 4v8.5h.8L4.4 7H14V5.5c0-.3-.2-.5-.5-.5H7.2L5.8 3.5H2c-.3 0-.5.2-.5.5z", "f-folderEdge"),
    path("M2.3 13.5h10.5l2.4-6.5H4.6z", "f-folder s-folderEdge", { ...thin, "stroke-linejoin": "round" }),
  ],
  project: [rect(1.5, 2.5, 10, 10, "f-paper s-gray", { ...thin, rx: 1 }), path("M1.5 5.5h10", "s-gray", thin), ...hashBadge(7, 7.5)],
  namespace: [
    path("M6 2.5c-1.4 0-2 .6-2 2v1.6c0 .9-.5 1.4-1.5 1.4v1c1 0 1.5.5 1.5 1.4v1.6c0 1.4.6 2 2 2", "s-gray", mid),
    path("M10 2.5c1.4 0 2 .6 2 2v1.6c0 .9.5 1.4 1.5 1.4v1c-1 0-1.5.5-1.5 1.4v1.6c0 1.4-.6 2-2 2", "s-gray", mid),
  ],
  csharp: [...page, ...hashBadge(7, 7.5)],
  markup: [...page, rect(6.5, 7.5, 9, 8, "f-markup", { rx: 1.5 }), path("M10 9.5l-1.8 2 1.8 2M12 9.5l1.8 2-1.8 2", "s-on", { ...thin, "stroke-linejoin": "round" })],
  file: [...page, path("M5 7.5h5M5 10h5M5 12.5h3", "s-gray", thin)],
  // Types
  class: [rect(2, 3, 12, 10, "f-orange", { rx: 1.5 }), path("M2 6.5h12", "s-on", thin), path("M5 9.5h6", "s-on", thin)],
  record: [rect(2.5, 3.5, 11, 9, "s-orange", { ...mid, rx: 1.5 }), path("M5.5 7h5M5.5 9.5h5", "s-orange", mid)],
  struct: [rect(2, 2, 5.5, 5.5, "f-teal", { rx: 1 }), rect(8.5, 2, 5.5, 5.5, "f-teal", { rx: 1 }), rect(2, 8.5, 5.5, 5.5, "f-teal", { rx: 1 }), rect(8.5, 8.5, 5.5, 5.5, "f-teal", { rx: 1 })],
  // A lollipop: what a type offers to others, a line ending in a ring.
  interface: [path("M1.5 8H7", "s-blue", bold), circle(10.6, 8, 3.4, "s-blue", bold)],
  enum: [rect(2, 2.5, 12, 3, "f-yellow", { rx: 1 }), rect(2, 6.5, 12, 3, "f-yellow", { rx: 1 }), rect(2, 10.5, 8, 3, "f-yellow", { rx: 1 })],
  delegate: [rect(1.5, 4, 8.5, 8, "s-purple", { ...mid, rx: 1.5 }), path("M6.5 8h8M12 5.5l2.5 2.5-2.5 2.5", "s-purple", mid)],
  type: [rect(2, 3, 12, 10, "s-gray", { ...mid, rx: 1.5 }), path("M2 6.5h12", "s-gray", mid)],
  // Members
  method: cube("violet"),
  constructor: [...cube("violet"), path("M3.3 9.3h3M4.8 7.8v3", "s-on", thin)],
  operator: [rect(2, 2, 12, 12, "f-violet", { rx: 2 }), path("M5 8h6M8 5v6", "s-on", bold)],
  property: [path("M3 13l5.6-5.6", "s-gray", { ...bold, "stroke-width": 2.6 }), path("M13.9 4.2A3 3 0 1 1 11.8 2.1", "s-gray", bold)],
  field: cube("blue"),
  event: [path("M9.5 1L3.5 9h4L6 15l6.5-8.5h-4L10 1z", "f-yellow s-yellowEdge", { ...thin, "stroke-linejoin": "round" })],
  constant: [rect(2, 4, 12, 8, "s-gray", { ...mid, rx: 1.5 }), path("M5 7h6M5 9.5h6", "s-gray", mid)],
  enumValue: [rect(2, 4.5, 12, 7, "f-blue", { rx: 1.5 }), path("M5 8h6", "s-on", mid)],
};

/** The mark of access in the lower left corner, on a small plate of the panel's colour so it reads over the symbol. */
export const ACCESS_SHAPES: Readonly<Record<AccessMark, readonly Shape[]>> = {
  private: [rect(0, 8, 8, 8, "f-halo", { rx: 1.5 }), rect(1, 11.5, 6, 4, "f-ov", { rx: 0.8 }), path("M2.4 11.5v-1.3a1.6 1.6 0 0 1 3.2 0v1.3", "s-ov", { "stroke-width": 1.1 })],
  protected: [rect(0, 8, 8, 8, "f-halo", { rx: 1.5 }), path("M4 8.7l1 2.3 2.3 1-2.3 1-1 2.3-1-2.3-2.3-1 2.3-1z", "f-ov")],
  internal: [rect(0, 8, 8, 8, "f-halo", { rx: 1.5 }), path("M4 8.8L1 11.6v3.9h6v-3.9z", "f-ov"), rect(3.2, 13, 1.6, 2.5, "f-halo")],
};

/** The chevron before a branch: points right, the stylesheet turns it down while the branch is open. */
export const CHEVRON: readonly Shape[] = [path("M6 4l4 4-4 4", "s-chev", { "stroke-width": 1.4, "stroke-linecap": "round", "stroke-linejoin": "round" })];

// --- the symbols of the rows as images of the stylesheet ---------------------------------------------------------
//
// A row is written anew whenever it scrolls into view; an SVG element per symbol costs about twice what the whole
// row cost before (measured with 100,000 types). As a background image a symbol costs nothing per row: the stylesheet
// holds each symbol once per appearance, made here from the same shapes.

export type Colour = "folder" | "folderEdge" | "purple" | "violet" | "blue" | "green" | "orange" | "teal" | "yellow" | "yellowEdge" | "gray" | "markup" | "on" | "paper" | "ov" | "halo" | "chev" | "tool";

/** The colours of the symbols by day, and by night (dark, dusk): the same families, lighter at night. */
export const COLOURS: Readonly<Record<"light" | "dark", Readonly<Record<Colour, string>>>> = {
  light: {
    folder: "#dcb04a",
    folderEdge: "#a87f22",
    purple: "#7a4fc2",
    violet: "#6f3fb0",
    blue: "#1f72c4",
    green: "#2f8f3a",
    orange: "#c9721c",
    teal: "#17848f",
    yellow: "#d69e00",
    yellowEdge: "#946a00",
    gray: "#5d6b78",
    markup: "#cf5a1d",
    on: "#ffffff",
    paper: "#ffffff",
    ov: "#26303b",
    halo: "#ffffff",
    chev: "#6b7785",
    tool: "#3f4b57",
  },
  dark: {
    folder: "#d8b35c",
    folderEdge: "#a3812e",
    purple: "#a98be6",
    violet: "#b08ae8",
    blue: "#5eaaf0",
    green: "#5cbf6a",
    orange: "#e59a52",
    teal: "#4cc4cf",
    yellow: "#f0c23c",
    yellowEdge: "#a98410",
    gray: "#a6b3c0",
    markup: "#ef8a55",
    on: "#121924",
    paper: "#1d2838",
    ov: "#e6ecf2",
    halo: "#121924",
    chev: "#93a1b0",
    tool: "#c3ccd6",
  },
};

const xml = (v: string | number) => String(v).replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;");

/** One symbol as SVG markup in the given colours. */
export function svgMarkup(shapes: readonly Shape[], colours: Readonly<Record<Colour, string>>): string {
  const parts = shapes.map((s) => {
    let fill = "none";
    let stroke = "";
    for (const c of s.c.split(" ")) {
      const colour = colours[c.slice(2) as Colour];
      if (!colour) continue;
      if (c.startsWith("f-")) fill = colour;
      else if (c.startsWith("s-")) stroke = colour;
    }
    const attrs = Object.entries(s.a).map(([k, v]) => ` ${k}="${xml(v)}"`).join("");
    return `<${s.el}${attrs} fill="${fill}"${stroke ? ` stroke="${stroke}"` : ""}/>`;
  });
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 16 16" width="16" height="16">${parts.join("")}</svg>`;
}

/** A symbol as a CSS image value. */
export function cssImage(shapes: readonly Shape[], colours: Readonly<Record<Colour, string>>): string {
  return `url("data:image/svg+xml,${encodeURIComponent(svgMarkup(shapes, colours))}")`;
}

/**
 * The stylesheet of the row symbols, for the day and the night: `.structure .ic-<symbol>` (the symbol),
 * `.structure .ac-<mark>::after` (the mark of access over it) and `.structure .twisty.branch` (the chevron).
 * `night`: the selector of the night (dark or dusk) that leads each rule of the night.
 */
export function iconStyleSheet(night: readonly string[] = [":root.dark", "body.dusk"]): string {
  const out: string[] = [];
  for (const theme of ["light", "dark"] as const) {
    const colours = COLOURS[theme];
    const scope = (sel: string) => (theme === "light" ? `.structure ${sel}` : night.map((n) => `${n} .structure ${sel}`).join(", "));
    for (const [id, shapes] of Object.entries(ICONS)) out.push(`${scope(`.ic-${id}`)} { background-image: ${cssImage(shapes, colours)}; }`);
    for (const [mark, shapes] of Object.entries(ACCESS_SHAPES)) out.push(`${scope(`.ac-${mark}::after`)} { background-image: ${cssImage(shapes, colours)}; }`);
    out.push(`${scope(".twisty.branch")} { background-image: ${cssImage(CHEVRON, colours)}; }`);
  }
  return out.join("\n");
}

/** Symbols of the bar over the tree. */
export type ToolIcon = "viewNamespace" | "viewFolder" | "collapseAll" | "showSelection" | "onlyLens" | "onlyChanged";

export const TOOL_ICONS: Readonly<Record<ToolIcon, readonly Shape[]>> = {
  viewNamespace: ICONS.namespace.map((s) => ({ ...s, c: "s-tool" })),
  viewFolder: [path(FOLDER, "s-tool", thin)],
  collapseAll: [path("M5.5 1.5H14V10", "s-tool", thin), rect(2, 4, 9.5, 9.5, "s-tool", { ...thin, rx: 1 }), path("M4.5 8.75h4.5", "s-tool", mid)],
  showSelection: [circle(8, 8, 4.2, "s-tool", mid), path("M8 1v2.5M8 12.5V15M1 8h2.5M12.5 8H15", "s-tool", mid), circle(8, 8, 1.3, "f-tool")],
  onlyLens: [path("M1.5 8S4 3.5 8 3.5 14.5 8 14.5 8 12 12.5 8 12.5 1.5 8 1.5 8z", "s-tool", mid), circle(8, 8, 2, "f-tool")],
  onlyChanged: [path("M8 2.5l6 11H2z", "s-tool", mid), path("M8 7v3", "s-tool", mid), circle(8, 11.8, 0.4, "s-tool", mid)],
};
