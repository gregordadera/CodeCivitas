/**
 * A tour as a Markdown document: an onboarding text a team can read without CodeCivitas (in a repository, a wiki, a
 * pull request). Pure logic: a tour and, when an analysis is at hand, what it says of each symbol, in; the text out.
 *
 * - **Everything that comes from a tour file or a model is escaped.** Titles, texts, authors and mark texts are plain
 *   text with backslash escapes for every character Markdown (CommonMark, GitHub) could read as markup, including
 *   `<` (no HTML ever reaches the page), `[` (no link is made from data), `$` (no math) and `&` (no entity). Names,
 *   paths and code of a station text become code spans whose fence is longer than any backtick run inside, so
 *   `Dictionary<TKey, TValue>`, `Repository_Base` and a name with a backtick stay as they are.
 * - **The marks of a station text** (`` `code` ``, `**emphasis**`, an empty line between paragraphs; `tourTextRuns`)
 *   become their Markdown counterparts; nothing else in the text is interpreted.
 * - **No absolute path.** A file is named relative to the folder of the solution, with "/", and only when the analysis
 *   gives it so: an absolute path, a drive, a path that leaves the solution folder ("..") or holds control characters is
 *   left out. Links to the files are made only on request (`linkBase`, relative too).
 * - **Without an analysis** the symbols are listed as the tour names them, and the head of the document says so.
 * - **The same tour gives the same bytes**: no time of the export, dates as the tour and the analysis name them.
 */

import { pathMemberRef } from "./path-ids.js";
import { buildSymbolIndex } from "./resolve.js";
import type { Model, TypeNode } from "./model.js";
import type { CameraDistance, Lens, Scene, SymbolRef } from "./scene.js";
import {
  hasMemberData,
  memberRefOwner,
  stationRefs,
  stationText,
  stationTitleIn,
  tourTextRuns,
  tourTitleIn,
  type Tour,
  type TourLevel,
  type TourStation,
} from "./tour.js";

// ---------------------------------------------------------------------------------------------------------------
// Escaping

/**
 * Characters that could start markup anywhere on a line, and the backslash itself: code, emphasis, links and images
 * (`[`, `]`), HTML and autolinks (`<`, `>`), headings' closing `#`, tables (`|`), strikethrough (`~`), entities (`&`) and
 * GitHub's math (`$`). CommonMark lets a backslash escape each of them.
 */
const ESCAPED = /[\\`*_[\]<>#|~&$]/g;
/** Control characters (also line and paragraph separators): never part of one line of text. */
// eslint-disable-next-line no-control-regex
const CONTROL = /[\u0000-\u001f\u007f-\u009f\u2028\u2029]/g;

/**
 * What GitHub links by itself in plain text (a web address, an e-mail address), up to the punctuation that ends a
 * sentence. Escapes inside it would show and corrupt the link, so it becomes a code span: shown as written, not linked.
 */
const LINKABLE = /(?:https?:\/\/|ftp:\/\/|www\.)[^\s<>`]+|[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)+/gi;

/** Text with every character escaped that could start markup within a line; control characters become spaces. */
function escapeInline(text: string): string {
  const line = text.replace(CONTROL, " ");
  let out = "";
  let at = 0;
  for (const m of line.matchAll(LINKABLE)) {
    const found = m[0].replace(/[.,;:!?)\]'"]+$/, "");
    out += line.slice(at, m.index).replace(ESCAPED, "\\$&") + markdownCode(found);
    at = m.index + found.length;
  }
  return out + line.slice(at).replace(ESCAPED, "\\$&");
}

/**
 * What would open a block at the start of a line, escaped: a list item ("- ", "+ ", "1. ", "1) "), a heading underline
 * or thematic break ("===", "---"). A quote (">") and a heading ("#") are escaped already. Leading spaces (an indented
 * code block) are taken off.
 */
function escapeLineStart(line: string): string {
  return line
    .trimStart()
    .replace(/^([-+=])/, "\\$1")
    .replace(/^(\d+)([.)])/, "$1\\$2");
}

/**
 * Plain text for one line of Markdown: control characters and line breaks become spaces, every character that could
 * start markup gets a backslash, and what would open a block at the start of a line is escaped there too. The result
 * reads as the text, wherever on a line it stands.
 */
export function markdownText(text: string): string {
  return escapeLineStart(escapeInline(text.replace(CONTROL, " ").replace(/ {2,}/g, " ").trim()));
}

/**
 * A code span: the text as it is, between fences one backtick longer than the longest run of backticks inside, padded
 * with a space where the text starts or ends with a backtick (or with a space on both ends). Control characters and line
 * breaks become spaces. Empty text gives an empty string.
 */
export function markdownCode(text: string): string {
  const line = String(text).replace(CONTROL, " ");
  if (line.trim() === "") return "";
  const longest = Math.max(0, ...(line.match(/`+/g) ?? []).map((run) => run.length));
  const fence = "`".repeat(longest + 1);
  const pad = line.startsWith("`") || line.endsWith("`") || (line.startsWith(" ") && line.endsWith(" ")) ? " " : "";
  return `${fence}${pad}${line}${pad}${fence}`;
}

/**
 * A path relative to the folder of the solution as the document may name it ("/"-separated, without "./"), or null:
 * absolute ("/x", "\\server", "C:x", "~/x"), with a drive or stream (":"), leaving the folder (".."), empty, or with
 * control characters.
 */
export function relativeSourcePath(path: string): string | null {
  const p = path.replace(/\\/g, "/");
  CONTROL.lastIndex = 0;
  if (p === "" || CONTROL.test(p) || p.startsWith("/") || p.startsWith("~") || p.includes(":")) return null;
  const parts = p.split("/").filter((s) => s !== "" && s !== ".");
  // "..", and what Windows reads as it (".. ", "..."): trailing dots and spaces are dropped there.
  if (parts.length === 0 || parts.some((s) => s.replace(/[. ]+$/, "") === "")) return null;
  return parts.join("/");
}

/**
 * The start of a link to a source file: the folder of the solution seen from the folder of the document, "/"-separated
 * and ending in "/" ("" for the same folder). Null when it is absolute, names a drive or holds control characters; ".."
 * is fine here (the document may lie in a folder of its own).
 */
export function relativeLinkBase(base: string): string | null {
  const p = base.replace(/\\/g, "/");
  CONTROL.lastIndex = 0;
  if (CONTROL.test(p) || p.startsWith("/") || p.startsWith("~") || p.includes(":")) return null;
  const parts = p.split("/").filter((s) => s !== "" && s !== ".");
  return parts.length === 0 ? "" : `${parts.join("/")}/`;
}

/** A link destination: every segment percent-encoded (also parentheses), so nothing in it ends the link. */
function linkHref(path: string): string {
  return path
    .split("/")
    .map((s) => (s === ".." ? s : encodeURIComponent(s).replace(/[()!'*~]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`)))
    .join("/");
}

// ---------------------------------------------------------------------------------------------------------------
// What an analysis says of a symbol

export type TourSymbolKind = "project" | "namespace" | "type" | "member";

/** What the analysis knows of a symbol a station names. */
export interface TourSymbolFacts {
  kind: TourSymbolKind;
  /** The full name: the project's name, the namespace, the type's qualified name, "Namespace.Type.Member". */
  name: string;
  /** The kind in the analysis' words: "class", "interface", "method", "property", ... */
  detail?: string;
  /** The namespace of a type or member ("" for the global namespace). */
  namespace?: string;
  /** The project of a type, member or namespace (absent for a namespace in several projects). */
  project?: string;
  /** The file, relative to the folder of the solution as the analysis gives it; checked again before it is shown. */
  file?: string;
  /** 1-based line the symbol starts on in `file`. */
  line?: number;
  /** Several members of that name (overloads): `line` is the first. */
  overloads?: number;
}

/**
 * What the analysis says of a ref: found (with its facts), missing (renamed or removed since the tour was written),
 * ambiguous (it names several symbols), or unchecked (a member of a type the analysis has, while it carries no member
 * data: the facts are those of the type).
 */
export type TourSymbolAnswer =
  | { status: "found"; facts: TourSymbolFacts }
  | { status: "unchecked"; facts: TourSymbolFacts }
  | { status: "missing" }
  | { status: "ambiguous"; count: number };

export type TourSymbolLookup = (ref: SymbolRef) => TourSymbolAnswer;

/** The first file of a type that is written by hand, else its first file. */
function typeSpan(type: TypeNode): { path: string; start: number } | undefined {
  return type.files.find((f) => !f.generated) ?? type.files[0];
}

/**
 * What a model says of the symbols of a tour, as the window resolves them (`buildSymbolIndex`: IDs, qualified names,
 * projects, namespaces, simple names), and members by ID or as "Type.Member" like the check of a tour does
 * (`modelRefExists`). A member ID ("m:Project|Ns.Type.Mix(int)") names one overload and must match exactly: with member
 * data, one the model lacks is missing, never another overload of that name; without, it is unchecked like any member.
 * "Type.Member" names every overload of that name.
 */
export function tourSymbolLookup(model: Model): TourSymbolLookup {
  const index = buildSymbolIndex(model);
  const types = new Map(model.types.map((t) => [t.id, t]));
  const projects = new Map(model.projects.map((p) => [p.id, p]));
  const withMembers = hasMemberData(model);
  const members = new Map((model.members ?? []).map((m) => [m.id, m]));
  let byType: Map<string, NonNullable<Model["members"]>> | null = null;
  const membersOf = (typeId: string) => {
    if (!byType) {
      byType = new Map();
      for (const m of model.members ?? []) {
        const list = byType.get(m.type);
        if (list) list.push(m);
        else byType.set(m.type, [m]);
      }
    }
    return byType.get(typeId) ?? [];
  };
  const projectName = (id: string) => projects.get(id)?.name;
  const typeFacts = (t: TypeNode): TourSymbolFacts => {
    const span = typeSpan(t);
    const facts: TourSymbolFacts = { kind: "type", name: t.qualifiedName, detail: t.kind, namespace: t.ns };
    const project = projectName(t.project);
    if (project !== undefined) facts.project = project;
    if (span) {
      facts.file = span.path;
      facts.line = span.start;
    }
    return facts;
  };
  const memberFacts = (t: TypeNode, found: NonNullable<Model["members"]>, exact = false): TourSymbolFacts => {
    const first = [...found].sort((a, b) => a.start - b.start)[0]!;
    // Named by its ID, a member is that one overload: its key ("Ns.Type.Mix(Ns.Color)", "Ns.Type.Mix<T>(T)") says which.
    const key = first.id.slice(first.id.indexOf("|") + 1);
    const name = exact && first.id.startsWith("m:") && key.startsWith(`${t.qualifiedName}.`) ? key : `${t.qualifiedName}.${first.name}`;
    const facts: TourSymbolFacts = { kind: "member", name, detail: first.kind, namespace: t.ns };
    const project = projectName(t.project);
    if (project !== undefined) facts.project = project;
    const file = first.file !== null ? t.files[first.file] : undefined;
    if (file) {
      facts.file = file.path;
      facts.line = first.start;
    }
    if (found.length > 1) facts.overloads = found.length;
    return facts;
  };
  const typeOf = (nameOrId: string): string | null => {
    const r = index.resolve(nameOrId);
    return r.ok && r.ids.length === 1 && types.has(r.ids[0]!) ? r.ids[0]! : null;
  };
  return (ref) => {
    if (typeof ref !== "string") return { status: "missing" };
    const r = index.resolve(ref);
    if (!r.ok && r.reason === "ambiguous") return { status: "ambiguous", count: r.candidates.length };
    if (r.ok) {
      const id = r.ids[0]!;
      const type = types.get(id);
      if (r.ids.length === 1 && type) return { status: "found", facts: typeFacts(type) };
      const project = projects.get(id);
      if (r.ids.length === 1 && project) {
        const facts: TourSymbolFacts = { kind: "project", name: project.name };
        if (project.path) facts.file = project.path;
        return { status: "found", facts };
      }
      const member = members.get(id);
      const owner = member ? types.get(member.type) : undefined;
      if (r.ids.length === 1 && member && owner) return { status: "found", facts: memberFacts(owner, [member], true) };
      // A namespace: one district per project that has it.
      const label = index.label(id);
      if (id.startsWith("~n:") && label !== undefined) {
        const facts: TourSymbolFacts = { kind: "namespace", name: label, namespace: label };
        const inProject = /^~n:([^|]*)\|/.exec(id)?.[1];
        const name = r.ids.length === 1 && inProject !== undefined ? projectName(inProject) : undefined;
        if (name !== undefined) facts.project = name;
        return { status: "found", facts };
      }
      return { status: "missing" };
    }
    const ownerId = memberRefOwner(ref, typeOf);
    const owner = ownerId !== null ? types.get(ownerId) : undefined;
    if (!owner) return { status: "missing" };
    // In path form ("…/order.service#calculateTotal") the name follows the "#" or the last dot after it.
    const path = pathMemberRef(ref);
    const bare = path ? "" : (ref.startsWith("m:") ? ref.slice(2) : ref).replace(/\(.*$/, "");
    const name = path ? path.name : bare.slice(bare.lastIndexOf(".") + 1);
    if (!withMembers) {
      const facts = typeFacts(owner);
      // A member ID keeps its parameters: two overloads stay two entries.
      const params = !ref.startsWith("m:") ? "" : path ? path.params : ref.includes("(") ? ref.slice(ref.indexOf("(")) : "";
      return { status: "unchecked", facts: { ...facts, kind: "member", name: `${owner.qualifiedName}.${name}${params}`, detail: "member" } };
    }
    // A member ID names one overload: it matches exactly (resolved above) or not at all, never another overload of
    // that name, so the document does not link the code of `Mix(Color)` for a tour that names `Mix(int)`.
    if (ref.startsWith("m:")) return { status: "missing" };
    const list = membersOf(owner.id);
    const exact = list.filter((m) => m.name === name);
    const found = exact.length > 0 ? exact : list.filter((m) => m.name.toLowerCase() === name.toLowerCase());
    return found.length > 0 ? { status: "found", facts: memberFacts(owner, found) } : { status: "missing" };
  };
}

// ---------------------------------------------------------------------------------------------------------------
// The document

export interface TourMarkdownOptions {
  /** What the analysis says of each symbol; absent or null: no analysis, the symbols are listed as the tour names them. */
  lookup?: TourSymbolLookup | null;
  /** The analysis looked up in: its time (ISO 8601) and number of types, for the head of the document. */
  analysis?: { analyzedAt?: string | undefined; types?: number | undefined };
  /** The name of the solution (no path), for the head of the document. */
  solution?: string;
  /** Read the texts in this language (BCP 47) where the tour has them; the words around them stay English. */
  lang?: string;
  /**
   * Link each file to the source: the folder of the solution seen from the document's folder (`relativeLinkBase`).
   * Absent: files are named, not linked.
   */
  linkBase?: string;
  /**
   * A picture of the city at each station, by the station's index: its address relative to the document ("/"-separated,
   * inside the document's folder; `relativeSourcePath` checks it), shown under the station's title. Absent, or null for
   * a station: no picture there, and the document is as without this option.
   */
  pictures?: readonly (string | null)[];
}

/** The lenses in words, as the window names them. */
const LENS_WORDS: Record<Lens, [name: string, question: string]> = {
  overview: ["Overview", "what is the system made of?"],
  relations: ["Relations", "who uses it, what does it use?"],
  unused: ["Unused", "what is no longer used?"],
  changes: ["Changes", "what has changed since the last analysis?"],
  complexity: ["Complexity", "where is it complicated?"],
  layers: ["Layers", "how is the system structured?"],
  impact: ["Impact", "what is affected if I change this?"],
  architecture: ["Architecture", "where does the code break the rules?"],
  path: ["Path", "how does a call get from A to B?"],
  hotspots: ["Hotspots", "where is it complicated and changed often?"],
  domain: ["Domain", "which business area is this?"],
  security: ["Security", "which entrances are open?"],
  health: ["Health", "what needs repair first?"],
  effects: ["Effects", "what touches the outside?"],
  wiring: ["Wiring", "who builds it?"],
};

const DISTANCE_WORDS: Record<CameraDistance, string> = {
  land: "the whole land",
  city: "a whole city (project)",
  district: "a district (namespace)",
  building: "one building (type)",
  close: "close up",
};

const LEVEL_WORDS: Record<TourLevel, string> = { beginner: "for beginners", developer: "for developers", architect: "for architects" };

const count = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;

/** The entry of a table of words for a value, own entries only ("constructor" is none). */
function wordOf<T>(table: Readonly<Record<string, T>>, key: unknown): T | undefined {
  return typeof key === "string" && Object.hasOwn(table, key) ? table[key] : undefined;
}

/** "2026-12-04" of an ISO time, the day as the time names it; null when it is no time. */
function day(iso: string | undefined): string | null {
  if (iso === undefined || Number.isNaN(Date.parse(iso))) return null;
  return /^\d{4}-\d{2}-\d{2}/.exec(iso)?.[0] ?? new Date(iso).toISOString().slice(0, 10);
}

/** What a station's view says after a ref the analysis does not have. */
const NOT_IN_ANALYSIS = " (not in the analysis)";

/** A list of code spans: "`A`, `B` and `C`"; a ref in `missing` is marked as one the analysis does not have. */
function codeList(refs: readonly string[], missing?: ReadonlySet<SymbolRef>): string {
  const items = refs.map((r) => {
    const code = markdownCode(r);
    return code !== "" && missing?.has(r) ? `${code}${NOT_IN_ANALYSIS}` : code;
  }).filter((s) => s !== "");
  if (items.length <= 1) return items.join("");
  return `${items.slice(0, -1).join(", ")} and ${items[items.length - 1]}`;
}

const PUNCTUATION = /[\p{P}\p{S}]/u;
const SPACE = /\s/u;
/** Nothing, a space or punctuation on that side: a `**` beside it may open or close emphasis by CommonMark's rules. */
const free = (c: string | undefined) => c === undefined || c === "" || SPACE.test(c) || PUNCTUATION.test(c);

/**
 * The pieces of a paragraph on one line. Two code spans or two emphases in a row get a space between them (else their
 * fences would run together into one). Emphasis is kept only where its `**` open and close by the flanking rules of
 * CommonMark: text that starts with punctuation needs a space or punctuation before it, text that ends with punctuation
 * one after it; else it stays plain text rather than bolding the wrong words.
 */
function joinPieces(all: readonly { kind: "text" | "code" | "strong"; md: string }[]): string {
  const pieces = all.filter((p) => p.md !== "");
  let out = "";
  let last: string | null = null;
  pieces.forEach((piece, i) => {
    // A code span here or in the text before (an address is one) must not touch another fence.
    if ((piece.kind === "strong" && last === "strong") || (out.endsWith("`") && piece.md.startsWith("`"))) out += " ";
    if (piece.kind !== "strong") {
      out += piece.md;
      last = piece.md === "" ? last : piece.kind;
      return;
    }
    const next = pieces[i + 1];
    const after = next === undefined ? undefined : next.kind === "strong" ? " " : next.md[0];
    const first = piece.md[0]!;
    const end = piece.md[piece.md.length - 1]!;
    const opens = !PUNCTUATION.test(first) || free(out[out.length - 1]);
    const closes = !PUNCTUATION.test(end) || free(after);
    if (opens && closes) {
      out += `**${piece.md}**`;
      last = "strong";
    } else {
      out += piece.md;
      last = "text";
    }
  });
  return out;
}

/** A station text in Markdown: paragraphs, code spans and emphasis; everything else escaped. */
export function tourTextMarkdown(text: string): string {
  const paragraphs: { kind: "text" | "code" | "strong"; md: string }[][] = [[]];
  for (const run of tourTextRuns(text)) {
    const pieces = paragraphs[paragraphs.length - 1]!;
    if (run.kind === "paragraph") paragraphs.push([]);
    else if (run.kind === "code") pieces.push({ kind: "code", md: markdownCode(run.text) });
    else if (run.kind === "strong") {
      // Emphasis holds only when it starts and ends on a character: the spaces go outside.
      const inner = escapeInline(run.text.trim());
      if (/^\s/.test(run.text)) pieces.push({ kind: "text", md: " " });
      if (inner !== "") pieces.push({ kind: "strong", md: inner });
      if (/\s$/.test(run.text) && inner !== "") pieces.push({ kind: "text", md: " " });
    } else pieces.push({ kind: "text", md: escapeInline(run.text) });
  }
  // Each paragraph is one line (`tourTextRuns` joins its lines): only its start can open a block.
  return paragraphs
    .map((pieces) => joinPieces(pieces))
    .map((p) => escapeLineStart(p).trimEnd())
    .filter((p) => p !== "")
    .join("\n\n");
}

/**
 * The station's view in words: lens, selection, focus, camera, code panel; one sentence, Markdown. `missing`: refs the
 * analysis does not have (outdated); they are named as the tour names them and marked, and the code panel is not said
 * to open on them.
 */
export function stationViewMarkdown(scene: Scene, missing: ReadonlySet<SymbolRef> = new Set()): string {
  const parts: string[] = [];
  const lens = scene.lens ?? "overview";
  const words = wordOf(LENS_WORDS, lens);
  // A lens this version does not know (a newer file) is named as written.
  let lensPart = words ? `lens *${words[0]}* (${words[1]})` : `lens ${markdownCode(String(lens))}`;
  if (scene.metric) lensPart += `, colored by ${markdownCode(String(scene.metric))}`;
  if (scene.lens === "path" && scene.path) lensPart += `, question ${markdownCode(String(scene.path))}`;
  if (scene.lens === "health" && scene.healthView) lensPart += `, view ${markdownCode(String(scene.healthView))}`;
  parts.push(lensPart);
  const select = Array.isArray(scene.select) ? scene.select : [];
  if (select.length > 0) parts.push(`selected: ${codeList(select, missing)}`);
  if (scene.focus) {
    const f = scene.focus;
    const way = f.direction === "out" ? "going out" : f.direction === "in" ? "coming in" : "both ways";
    const kinds = f.kinds && f.kinds.length > 0 ? ` (${codeList(f.kinds)})` : "";
    const depth = Number.isInteger(f.depth) && f.depth > 0 ? `, ${count(f.depth, "step")}` : "";
    parts.push(`relations ${way}${kinds}${depth}, the rest ${f.rest === "isolate" ? "hidden" : "dimmed"}`);
  }
  const camera = scene.camera;
  if (camera) {
    const distance = camera.distance ? wordOf(DISTANCE_WORDS, camera.distance) : undefined;
    const frame = Array.isArray(camera.frame) ? camera.frame : [];
    if (frame.length === 0) parts.push(`in view: ${distance && camera.distance !== "land" ? distance : "the whole land"}`);
    else parts.push(`in view: ${codeList(frame, missing)}${distance ? `, seen as ${distance}` : ""}`);
  } else if (select.length > 0) parts.push("the camera frames the selection");
  if (scene.open && missing.has(scene.open.symbol)) {
    parts.push(`the code of ${markdownCode(scene.open.symbol)} would open, but the analysis does not have it (outdated)`);
  } else if (scene.open) {
    const line = scene.open.line;
    parts.push(`the code of ${markdownCode(scene.open.symbol)} opens${Number.isInteger(line) && line! > 0 ? ` at line ${line}` : ""}`);
  }
  return `**In the city:** ${parts.join("; ")}.`;
}

/** One symbol of a station as a list item. */
function symbolItem(ref: SymbolRef, answer: TourSymbolAnswer | null, options: TourMarkdownOptions): string {
  if (!answer) return `- ${markdownCode(ref)}`;
  if (answer.status === "missing") return `- ${markdownCode(ref)} · not in the analysis (renamed or removed since the tour was written?)`;
  if (answer.status === "ambiguous") return `- ${markdownCode(ref)} · names ${answer.count} symbols in the analysis`;
  const f = answer.facts;
  const bits: string[] = [markdownCode(f.name)];
  if (answer.status === "unchecked") bits.push("member, not checked (the analysis has no member data)");
  else bits.push(markdownText(f.kind === "project" || f.kind === "namespace" ? f.kind : `${f.detail ?? f.kind}${f.overloads ? `, ${f.overloads} overloads` : ""}`));
  if (f.kind === "type" || f.kind === "member") {
    if (f.namespace) bits.push(`namespace ${markdownCode(f.namespace)}`);
    else if (f.namespace === "") bits.push("global namespace");
  } else if (f.kind === "namespace" && f.project) bits.push(`in project ${markdownCode(f.project)}`);
  const file = f.file !== undefined ? relativeSourcePath(f.file) : null;
  if (file !== null) {
    // An unchecked member: the line is its type's, so the file is named as the type's.
    const line = f.line !== undefined && Number.isInteger(f.line) && f.line > 0 ? f.line : undefined;
    const label = markdownCode(line !== undefined ? `${file}:${line}` : file);
    const base = options.linkBase !== undefined ? relativeLinkBase(options.linkBase) : null;
    const shown = base !== null ? `[${label}](${linkHref(base + file)}${line !== undefined ? `#L${line}` : ""})` : label;
    bits.push(answer.status === "unchecked" ? `type in ${shown}` : shown);
  }
  return `- ${bits.join(" · ")}`;
}

/** The text of a station in the language asked for, and whether it is a translation marked as possibly outdated. */
function textIn(station: TourStation, tour: Tour, lang: string | undefined): { text: string; stale: boolean; fallback: boolean } {
  const text = stationText(station, tour, lang);
  if (!lang) return { text, stale: false, fallback: false };
  const base = (l: string) => l.toLowerCase().split("-")[0];
  const own = base(lang) === base(tour.lang);
  const used = own ? undefined : station.texts?.find((t) => t.text === text && base(t.lang) === base(lang));
  return { text, stale: used?.stale === true, fallback: !own && used === undefined };
}

/** Who stands behind the words, in a sentence. */
function originSentence(tour: Tour): string {
  const author = tour.author ? markdownText(tour.author) : null;
  if (tour.origin === "reviewed") {
    const drafted = tour.draftedBy ? `, drafted by ${markdownText(tour.draftedBy)}` : "";
    return `Checked by ${author ?? "a person"}${drafted}.`;
  }
  if (tour.origin === "generated") return "Generated from key figures of the code, without AI.";
  return `Drafted by ${author ?? "an AI agent"}; no person has checked the words yet.`;
}

/**
 * The tour as a Markdown document: title, a short introduction (solution, stations, level, who wrote it, against what
 * analysis the symbols were looked up), the list of stations, then each station with its title, text, view in words and
 * symbols. Ends with a line break.
 */
export function tourMarkdown(tour: Tour, options: TourMarkdownOptions = {}): string {
  const lookup = options.lookup ?? null;
  const lang = options.lang;
  const out: string[] = [];
  const title = markdownText(tourTitleIn(tour, lang)) || "Tour";
  out.push(`# ${title}`, "");
  const of = options.solution ? ` of ${markdownCode(options.solution)}` : "";
  const stations = tour.stations.length;
  out.push(`A guided tour${of} in ${count(stations, "station")}, ${wordOf(LEVEL_WORDS, tour.level) ?? "for developers"}. ${originSentence(tour)}`);
  const created = day(tour.createdAt);
  const updated = day(tour.updatedAt);
  const dates = [created ? `Written ${created}` : null, updated && updated !== created ? `last saved ${updated}` : null].filter((s) => s !== null);
  if (dates.length > 0) out.push(`${dates.join(", ")}.`);
  out.push("");
  if (lookup) {
    const when = day(options.analysis?.analyzedAt);
    const types = options.analysis?.types;
    const what = [when ? `of ${when}` : null, types !== undefined ? `(${count(types, "type")})` : null].filter((s) => s !== null).join(" ");
    out.push(`Symbols, files and lines are those of the analysis${what ? ` ${what}` : ""}; files are named relative to the folder of the solution.`);
  } else {
    out.push("Written without an analysis of the code: the symbols are named as the tour names them, without files and lines.");
  }
  out.push("To walk the tour in the 3D city, open the solution with CodeCivitas and choose the tour in the panel Tours.", "");
  if (stations === 0) {
    out.push("This tour has no stations.");
    return `${out.join("\n")}\n`;
  }
  const titles = tour.stations.map((s, i) => markdownText(stationTitleIn(s, tour.lang, lang)) || `Station ${i + 1}`);
  if (stations > 1) {
    out.push("## Stations", "");
    titles.forEach((t, i) => out.push(`${i + 1}. ${t}`));
    out.push("");
  }
  tour.stations.forEach((station, i) => {
    out.push(`## ${i + 1}. ${titles[i]}`, "");
    const picture = options.pictures?.[i];
    const src = typeof picture === "string" ? relativeSourcePath(picture) : null;
    if (src !== null) out.push(`![${titles[i]}](${linkHref(src)})`, "");
    const text = textIn(station, tour, lang);
    if (text.fallback) out.push(`*No ${markdownText(lang ?? "")} text for this station; it is shown in ${markdownText(tour.lang)}.*`, "");
    const body = tourTextMarkdown(text.text);
    if (body !== "") out.push(body, "");
    if (text.stale) out.push("*This translation was written before the station's text changed; it may be outdated.*", "");
    const refs = stationRefs(station).filter((r) => typeof r === "string" && markdownCode(r) !== "");
    const answers = refs.map((r) => ({ ref: r, answer: lookup ? lookup(r) : null }));
    const missing = new Set(answers.filter((a) => a.answer?.status === "missing").map((a) => a.ref));
    out.push(stationViewMarkdown(station.scene, missing), "");
    const marks = station.scene.marks ?? [];
    if (marks.length > 0) {
      out.push("**Marks in the city:**", "");
      for (const m of marks) out.push(`- ${markdownCode(m.at)}${missing.has(m.at) ? NOT_IN_ANALYSIS : ""}: ${markdownText(m.text)}`);
      out.push("");
    }
    if (refs.length > 0) {
      // Two names of one symbol ("Program" and its qualified name) are listed once.
      const seen = new Set<string>();
      const items: string[] = [];
      for (const { ref, answer } of answers) {
        const key = answer && (answer.status === "found" || answer.status === "unchecked") ? `${answer.facts.kind}:${answer.facts.name}:${answer.facts.project ?? ""}` : `ref:${ref}`;
        if (seen.has(key)) continue;
        seen.add(key);
        items.push(symbolItem(ref, answer, options));
      }
      if (missing.size > 0) {
        out.push("*This station names symbols the analysis does not have: it may be outdated.*", "");
      }
      out.push("**Symbols:**", "", ...items, "");
    }
  });
  while (out[out.length - 1] === "") out.pop();
  return `${out.join("\n")}\n`;
}
