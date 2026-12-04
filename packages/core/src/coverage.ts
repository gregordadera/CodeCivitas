/**
 * Measured test coverage: a Cobertura or OpenCover file read and laid onto
 * the types (buildings) and members (floors) of the model. It sits beside the static test reach (`testReach`,
 * `testedBy`, `refactorPriority`), which come from recorded calls; this one comes from a run of the tests.
 *
 * Formats: Cobertura as coverlet (`--collect:"XPlat Code Coverage"`) and `dotnet-coverage --format cobertura` write
 * it, and OpenCover as coverlet writes it (`Format=opencover`). Pure logic without Node: the server reads the file in
 * chunks and hands them to {@link CoverageParser}.
 *
 * Decisions:
 *
 * - **The file is untrusted.** A small pull tokenizer of its own reads it, never a DOM: no DTD is read, no entity is
 *   defined or expanded (only the five of XML and numeric references are decoded; any other stays as written), a
 *   document type declaration is skipped, a single tag longer than {@link COVERAGE_TAG_MAX} or nesting deeper than
 *   {@link COVERAGE_DEPTH_MAX} ends the reading with an error. The size limit is the server's (it reads in chunks).
 * - **By file and line first.** A line belongs to the innermost type span of the model that holds it, and to the
 *   innermost member span of that type. So the lines of lambdas, local functions, async state machines (`<M>d__3`),
 *   display classes (`<>c`) and top-level statements (`<Main>$`) count where they are written, towards their owner,
 *   whatever the compiler named them. Lines of a nested type belong to the nested type (its own building).
 * - **Paths:** a file name of the report is taken as written (absolute) or against each `<source>`; it is matched
 *   with the model's paths relative to the solution directory, without regard to case and slashes. A report written
 *   elsewhere (CI, another clone) is matched by the longest common tail of path segments, at least two segments
 *   or a file name that is unique in the model; a tie is not matched.
 * - **By name last.** A class whose file the model does not know is matched by its name (generated parts cut off at
 *   `/<` or `+<`, nested `/` and `+` read as `.`, generic arity dropped) to a type's qualified name; its lines then go
 *   by line into that type's file of the same name, else to the type as a whole (and to members by name).
 * - **What is not mapped is said**: files the model does not have (generated files apart: `obj/`, `.g.cs`,
 *   `.designer.cs`; files of top-level statements without a type apart), lines outside any type of a known file,
 *   files whose tail matches several files of the model. Measured 0 % is a type with lines that never ran; a type none
 *   of whose files is in the report is not measured, which is not 0 %.
 * - **Several reports are merged** (one per test project): per line the most hits, per line the most branches.
 * - **One model file, one count**: reports of several checkouts (CI runners under Linux and
 *   Windows, a local run beside them) name the same source file differently; the lines of all those names are merged
 *   per line before they are counted. Another file with the same end of the path is not thrown in with them: a copy
 *   that lies inside the checkout of another name, and a shorter common tail of a run that also has files matching
 *   by their whole path. Two names of one run that both match only in part are a tie. Such files count as files the
 *   model does not have (and are not looked up by class name: a copy carries the same names).
 * - **One file the model does not have, one count**: where a run's checkout begins is learnt
 *   from its names that are files of the model; two names of files the model does not have (or of copies, or of ties)
 *   with the same path from there are one file, each line once. A run none of whose names is a file of the model keeps
 *   its names apart.
 * - **In steps**: merging and mapping also come as generators that yield after a few thousand
 *   lines, types or members, for a server that must keep answering: 622,045 lines in three files on RavenDB's 20,386
 *   types and 125,578 members held it 0.7 s in one block. The plain functions run the same steps to their end.
 */

import type { Model } from "./model.js";

export const COVERAGE_FORMATS = ["cobertura", "opencover"] as const;
export type CoverageFormat = (typeof COVERAGE_FORMATS)[number];

/** Longest single tag, comment or declaration the reader accepts. */
export const COVERAGE_TAG_MAX = 1 << 20;
/** Deepest nesting the reader accepts. */
export const COVERAGE_DEPTH_MAX = 64;
/** Highest line number the reader accepts; a sequence point spans at most `SPAN_MAX` lines. */
const LINE_MAX = 10_000_000;
const SPAN_MAX = 2_000;

/** Hits of one line: how often it ran, and its branches where the report has them. */
export interface LineHits {
  hits: number;
  branches: number;
  branchesCovered: number;
}

/** A class or a method of the report with the lines it lists (`file`: key into {@link CoverageReport.files}). */
export interface ReportUnit {
  name: string;
  file: string | null;
  lines: number[];
}

export interface ReportClass extends ReportUnit {
  methods: ReportUnit[];
}

/** A coverage file as read: per file the lines with their hits, and the classes with their methods. */
export interface CoverageReport {
  format: CoverageFormat;
  /** When the tests ran, as the report says (Cobertura `timestamp`, Unix ms); absent when it does not. */
  timestamp?: number;
  /** Cobertura `<source>` directories as written. */
  sources: string[];
  /** Per file name as the report writes it (Cobertura: relative to a source; OpenCover: absolute). */
  files: Map<string, Map<number, LineHits>>;
  classes: ReportClass[];
  /** Set by a merge: per file name the reports (by their place in the list) that list it. */
  origins?: Map<string, number[]>;
}

export class CoverageError extends Error {
  constructor(
    readonly code: "not-coverage" | "malformed" | "too-deep" | "tag-too-long",
    message: string,
  ) {
    super(message);
  }
}

// --- the tokenizer -----------------------------------------------------------------------------------------------

const PREDEFINED: Record<string, string> = { lt: "<", gt: ">", amp: "&", quot: '"', apos: "'" };

/** Decodes the five entities of XML and numeric character references; any other reference stays as written. */
export function decodeXmlText(s: string): string {
  if (!s.includes("&")) return s;
  return s.replace(/&(#x[0-9a-fA-F]{1,6}|#[0-9]{1,7}|[a-zA-Z]{2,4});/g, (whole, ref: string) => {
    if (ref.startsWith("#")) {
      const code = ref[1] === "x" ? parseInt(ref.slice(2), 16) : parseInt(ref.slice(1), 10);
      return code > 0 && code <= 0x10ffff && !(code >= 0xd800 && code <= 0xdfff) ? String.fromCodePoint(code) : whole;
    }
    return PREDEFINED[ref] ?? whole;
  });
}

const ATTR = /([^\s=/>]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g;

function attributesOf(body: string): Record<string, string> {
  const out: Record<string, string> = {};
  ATTR.lastIndex = 0;
  for (let m = ATTR.exec(body); m; m = ATTR.exec(body)) out[m[1]!] = decodeXmlText(m[2] ?? m[3] ?? "");
  return out;
}

interface XmlHandler {
  open(name: string, attrs: Record<string, string>): void;
  close(name: string): void;
  text(text: string): void;
}

/** A pull tokenizer over chunks of text: elements, attributes and text; no DTD, no entities of its own. */
class XmlTokens {
  private buf = "";
  private depth = 0;

  constructor(private readonly handler: XmlHandler) {}

  write(chunk: string): void {
    this.buf = this.buf.length === 0 ? chunk : this.buf + chunk;
    this.drain(false);
  }

  end(): void {
    this.drain(true);
    if (this.buf.trim().length > 0) throw new CoverageError("malformed", "The file ends inside a tag.");
  }

  private drain(last: boolean): void {
    const b = this.buf;
    let pos = 0;
    for (;;) {
      const lt = b.indexOf("<", pos);
      if (lt < 0) {
        // Text up to the end may continue in the next chunk; keep it unless this is the last one.
        if (last) {
          if (pos < b.length) this.handler.text(b.slice(pos));
          pos = b.length;
        }
        break;
      }
      if (lt > pos) this.handler.text(b.slice(pos, lt));
      pos = lt;
      const end = this.tokenEnd(b, lt);
      if (end < 0) {
        if (b.length - lt > COVERAGE_TAG_MAX) throw new CoverageError("tag-too-long", "A tag is longer than the reader accepts.");
        break;
      }
      if (end - lt > COVERAGE_TAG_MAX) throw new CoverageError("tag-too-long", "A tag is longer than the reader accepts.");
      this.token(b.slice(lt, end));
      pos = end;
    }
    this.buf = pos === 0 ? b : b.slice(pos);
  }

  /** The index after the construct that starts at `lt`, or -1 when it is not complete yet. */
  private tokenEnd(b: string, lt: number): number {
    if (b.startsWith("<!--", lt)) {
      const e = b.indexOf("-->", lt + 4);
      return e < 0 ? -1 : e + 3;
    }
    if (b.startsWith("<![CDATA[", lt)) {
      const e = b.indexOf("]]>", lt + 9);
      return e < 0 ? -1 : e + 3;
    }
    if (b.startsWith("<?", lt)) {
      const e = b.indexOf("?>", lt + 2);
      return e < 0 ? -1 : e + 2;
    }
    if (b.startsWith("<!", lt)) {
      // A document type declaration, perhaps with an internal subset: skipped whole, never read.
      let depth = 0;
      let quote = "";
      for (let i = lt + 2; i < b.length; i++) {
        const c = b[i]!;
        if (quote) {
          if (c === quote) quote = "";
        } else if (c === '"' || c === "'") quote = c;
        else if (c === "[") depth++;
        else if (c === "]") depth--;
        else if (c === ">" && depth <= 0) return i + 1;
      }
      return -1;
    }
    // A tag: the first ">" outside quotes.
    let quote = 0;
    for (let i = lt + 1; i < b.length; i++) {
      const c = b.charCodeAt(i);
      if (quote) {
        if (c === quote) quote = 0;
      } else if (c === 34 || c === 39) quote = c;
      else if (c === 62) return i + 1;
    }
    return -1;
  }

  private token(t: string): void {
    if (t.startsWith("<![CDATA[")) return this.handler.text(t.slice(9, -3));
    if (t.startsWith("<!") || t.startsWith("<?")) return;
    if (t.startsWith("</")) {
      this.depth--;
      if (this.depth < 0) throw new CoverageError("malformed", "A closing tag without an opening one.");
      return this.handler.close(t.slice(2, -1).trim());
    }
    const selfClosing = t.endsWith("/>");
    const body = t.slice(1, selfClosing ? -2 : -1);
    const space = body.search(/\s/);
    const name = space < 0 ? body : body.slice(0, space);
    if (name.length === 0) throw new CoverageError("malformed", "A tag without a name.");
    if (!selfClosing && ++this.depth > COVERAGE_DEPTH_MAX) throw new CoverageError("too-deep", "The file nests deeper than a coverage file does.");
    this.handler.open(name, space < 0 ? {} : attributesOf(body.slice(space)));
    if (selfClosing) this.handler.close(name);
  }
}

// --- the reader --------------------------------------------------------------------------------------------------

const wholeNumber = (v: string | undefined, max = Number.MAX_SAFE_INTEGER): number | null => {
  if (v === undefined || !/^\s*\d{1,15}\s*$/.test(v)) return null;
  const n = Number(v);
  return n <= max ? n : null;
};

/**
 * Reads a Cobertura or OpenCover file in chunks. `write` each chunk, then `end` for the report. The format is taken
 * from the root element; any other root ends the reading with `not-coverage`.
 */
export class CoverageParser {
  private readonly tokens: XmlTokens;
  private format: CoverageFormat | null = null;
  private timestamp: number | undefined;
  private readonly sources: string[] = [];
  private readonly files = new Map<string, Map<number, LineHits>>();
  private readonly classes: ReportClass[] = [];
  private readonly stack: string[] = [];
  private text = "";
  private collecting = false;
  // Cobertura
  private cls: ReportClass | null = null;
  private method: ReportUnit | null = null;
  // OpenCover
  private fileIds = new Map<string, string>();
  private ocClass: ReportClass | null = null;
  private ocMethod: ReportUnit | null = null;

  constructor() {
    this.tokens = new XmlTokens({
      open: (name, attrs) => this.open(name, attrs),
      close: (name) => this.close(name),
      text: (t) => {
        if (this.collecting) this.text += t;
      },
    });
  }

  write(chunk: string): void {
    this.tokens.write(chunk);
  }

  end(): CoverageReport {
    this.tokens.end();
    if (!this.format) throw new CoverageError("not-coverage", "The file has no coverage root (coverage or CoverageSession).");
    if (this.stack.length > 0) throw new CoverageError("malformed", "The file ends before its root closes.");
    return { format: this.format, ...(this.timestamp !== undefined ? { timestamp: this.timestamp } : {}), sources: this.sources, files: this.files, classes: this.classes };
  }

  private hit(file: string, line: number, hits: number, branches = 0, covered = 0): void {
    let lines = this.files.get(file);
    if (!lines) this.files.set(file, (lines = new Map()));
    const had = lines.get(line);
    if (!had) lines.set(line, { hits, branches, branchesCovered: Math.min(covered, branches) });
    else {
      had.hits = Math.max(had.hits, hits);
      had.branches = Math.max(had.branches, branches);
      had.branchesCovered = Math.min(had.branches, Math.max(had.branchesCovered, covered));
    }
  }

  private open(name: string, a: Record<string, string>): void {
    if (this.stack.length === 0) {
      if (this.format) throw new CoverageError("malformed", "The file has a second root.");
      if (name === "coverage") {
        this.format = "cobertura";
        const ts = wholeNumber(a.timestamp);
        // Seconds (coverlet) or milliseconds (some writers).
        if (ts !== null && ts > 0) this.timestamp = ts > 1e11 ? ts : ts * 1000;
      } else if (name === "CoverageSession") this.format = "opencover";
      else throw new CoverageError("not-coverage", "The file is no Cobertura or OpenCover report.");
    }
    this.stack.push(name);
    if (this.format === "cobertura") this.openCobertura(name, a);
    else this.openOpenCover(name, a);
  }

  private close(name: string): void {
    const top = this.stack.pop();
    if (top !== name) throw new CoverageError("malformed", "Tags do not nest.");
    if (this.collecting) {
      const t = decodeXmlText(this.text).trim();
      this.collecting = false;
      this.text = "";
      this.closeText(name, t);
    }
    if (this.format === "cobertura") {
      if (name === "method") this.method = null;
      else if (name === "class") this.cls = null;
    } else if (name === "Method") {
      const m = this.ocMethod;
      if (m && this.ocClass) {
        this.ocClass.methods.push(m);
        if (this.ocClass.file === null) this.ocClass.file = m.file;
      }
      this.ocMethod = null;
    } else if (name === "Class") this.ocClass = null;
  }

  private closeText(name: string, t: string): void {
    if (this.format === "cobertura") {
      if (name === "source" && t.length > 0 && this.sources.length < 64) this.sources.push(t);
      return;
    }
    if (name === "FullName" && this.ocClass && !this.ocMethod) this.ocClass.name = t;
    else if (name === "Name" && this.ocMethod) this.ocMethod.name = openCoverMethodName(t);
  }

  private openCobertura(name: string, a: Record<string, string>): void {
    if (name === "source") {
      this.collecting = true;
      this.text = "";
    } else if (name === "class") {
      this.cls = { name: a.name ?? "", file: a.filename ? a.filename : null, lines: [], methods: [] };
      this.classes.push(this.cls);
    } else if (name === "method" && this.cls) {
      this.method = { name: a.name ?? "", file: this.cls.file, lines: [] };
      this.cls.methods.push(this.method);
    } else if (name === "line" && this.cls) {
      const line = wholeNumber(a.number, LINE_MAX);
      const hits = wholeNumber(a.hits);
      if (line === null || line < 1 || hits === null) return;
      let branches = 0;
      let covered = 0;
      const cc = /\((\d{1,9})\/(\d{1,9})\)/.exec(a["condition-coverage"] ?? "");
      if (cc) {
        covered = Number(cc[1]);
        branches = Number(cc[2]);
      }
      (this.method ?? this.cls).lines.push(line);
      this.hit(this.cls.file ?? `?${this.cls.name}`, line, hits, branches, covered);
    }
  }

  private openOpenCover(name: string, a: Record<string, string>): void {
    if (name === "Module") this.fileIds = new Map();
    else if (name === "File" && a.uid !== undefined && a.fullPath) this.fileIds.set(a.uid, a.fullPath);
    else if (name === "Class") {
      this.ocClass = { name: "", file: null, lines: [], methods: [] };
      this.classes.push(this.ocClass);
    } else if ((name === "FullName" && this.ocClass && !this.ocMethod) || (name === "Name" && this.ocMethod)) {
      this.collecting = true;
      this.text = "";
    } else if (name === "Method" && this.ocClass) this.ocMethod = { name: "", file: null, lines: [] };
    else if (name === "FileRef" && this.ocMethod && a.uid !== undefined) this.ocMethod.file = this.fileIds.get(a.uid) ?? null;
    else if (name === "SequencePoint" && this.ocMethod) {
      const sl = wholeNumber(a.sl, LINE_MAX);
      const el = wholeNumber(a.el, LINE_MAX);
      const vc = wholeNumber(a.vc);
      const file = a.fileid !== undefined ? (this.fileIds.get(a.fileid) ?? null) : this.ocMethod.file;
      if (sl === null || sl < 1 || vc === null || !file) return;
      if (this.ocMethod.file === null) this.ocMethod.file = file;
      const last = el !== null && el >= sl ? Math.min(el, sl + SPAN_MAX) : sl;
      for (let line = sl; line <= last; line++) {
        this.ocMethod.lines.push(line);
        this.hit(file, line, vc);
      }
    } else if (name === "BranchPoint" && this.ocMethod) {
      const sl = wholeNumber(a.sl, LINE_MAX);
      const vc = wholeNumber(a.vc);
      const file = a.fileid !== undefined ? (this.fileIds.get(a.fileid) ?? null) : this.ocMethod.file;
      if (sl === null || sl < 1 || vc === null || !file) return;
      let lines = this.files.get(file);
      if (!lines) this.files.set(file, (lines = new Map()));
      const had = lines.get(sl);
      // A branch on a line without a sequence point of its own still makes it a line of code.
      if (!had) lines.set(sl, { hits: 0, branches: 1, branchesCovered: vc > 0 ? 1 : 0 });
      else {
        had.branches++;
        if (vc > 0) had.branchesCovered++;
      }
    }
  }
}

/** "System.Int32 Ns.C::M(System.String)" → "M". */
function openCoverMethodName(full: string): string {
  const colon = full.lastIndexOf("::");
  const rest = colon < 0 ? full : full.slice(colon + 2);
  const paren = rest.indexOf("(");
  return paren < 0 ? rest : rest.slice(0, paren);
}

/** Reads a whole coverage file at once (tests, small files). */
export function parseCoverage(text: string): CoverageReport {
  const p = new CoverageParser();
  p.write(text);
  return p.end();
}

/** Several reports as one: per file and line the most hits and branches. The format of the first one. */
export function mergeCoverage(reports: readonly CoverageReport[]): CoverageReport {
  return finished(mergeCoverageSteps(reports));
}

/** Work between two yields of the steps: about this many lines, members or (ten times as costly) types. */
const STEP_WORK = 4_000;

/** Yields once `STEP_WORK` work gathered. */
function stepCounter(): (work: number) => boolean {
  let gathered = 0;
  return (work) => {
    gathered += work;
    if (gathered < STEP_WORK) return false;
    gathered = 0;
    return true;
  };
}

function finished<T>(steps: Generator<void, T, undefined>): T {
  for (;;) {
    const r = steps.next();
    if (r.done) return r.value;
  }
}

/** `mergeCoverage` in steps. */
export function* mergeCoverageSteps(reports: readonly CoverageReport[]): Generator<void, CoverageReport, undefined> {
  if (reports.length === 1) return reports[0]!;
  const due = stepCounter();
  const files = new Map<string, Map<number, LineHits>>();
  const origins = new Map<string, number[]>();
  const classes: ReportClass[] = [];
  let timestamp: number | undefined;
  for (const [at, r] of reports.entries()) {
    // File names relative to a source differ between reports: each report's names are resolved with its own source.
    const key = (f: string) => (r.sources.length > 0 && !isAbsolutePath(f) && !f.startsWith("?") ? joinPath(r.sources[0]!, f) : f);
    for (const [f, lines] of r.files) {
      const k = key(f);
      let into = files.get(k);
      if (!into) files.set(k, (into = new Map()));
      const of = origins.get(k);
      if (!of) origins.set(k, [at]);
      else if (of[of.length - 1] !== at) of.push(at);
      for (const [line, h] of lines) {
        const had = into.get(line);
        if (!had) into.set(line, { ...h });
        else {
          had.hits = Math.max(had.hits, h.hits);
          had.branches = Math.max(had.branches, h.branches);
          had.branchesCovered = Math.min(had.branches, Math.max(had.branchesCovered, h.branchesCovered));
        }
      }
      if (due(lines.size)) yield;
    }
    for (const c of r.classes) {
      classes.push({ ...c, file: c.file === null ? null : key(c.file), methods: c.methods.map((x) => ({ ...x, file: x.file === null ? null : key(x.file) })) });
      if (due(4 * (1 + c.methods.length))) yield;
    }
    if (r.timestamp !== undefined) timestamp = Math.max(timestamp ?? 0, r.timestamp);
  }
  // The names are resolved with their sources already: none are left.
  return { format: reports[0]!.format, ...(timestamp !== undefined ? { timestamp } : {}), sources: [], files, classes, origins };
}

// --- paths -------------------------------------------------------------------------------------------------------

export const isAbsolutePath = (p: string) => /^[a-zA-Z]:[\\/]/.test(p) || p.startsWith("/") || p.startsWith("\\");

function joinPath(dir: string, file: string): string {
  return `${dir.replace(/[\\/]+$/, "")}/${file}`;
}

/** Forward slashes, no "." or empty segments, ".." folded, lower case: the key a path is compared by. */
export function pathKey(p: string): string {
  const parts: string[] = [];
  for (const seg of p.replace(/\\/g, "/").split("/")) {
    if (seg === "" || seg === ".") continue;
    if (seg === ".." && parts.length > 0 && parts[parts.length - 1] !== "..") parts.pop();
    else parts.push(seg);
  }
  const lead = /^[\\/]/.test(p) ? "/" : "";
  return (lead + parts.join("/")).toLowerCase();
}

/** A file the tests do not write by hand: build output, source generators, designers. */
export function isGeneratedPath(p: string): boolean {
  const k = pathKey(p);
  return /(^|\/)obj\//.test(k) || /\.(g|g\.i|designer|generated|assemblyinfo|assemblyattributes)\.cs$/.test(k) || /(^|\/)generated\//.test(k);
}

// --- mapping onto the model --------------------------------------------------------------------------------------

/** Lines of code (that the report lists) and how many ran; branches where the report has them. */
export interface CoverageCounts {
  covered: number;
  lines: number;
  branchesCovered: number;
  branches: number;
}

const zero = (): CoverageCounts => ({ covered: 0, lines: 0, branchesCovered: 0, branches: 0 });

function add(c: CoverageCounts, h: LineHits): void {
  c.lines++;
  if (h.hits > 0) c.covered++;
  c.branches += h.branches;
  c.branchesCovered += h.branchesCovered;
}

/** What could not be laid onto the model, and how the rest was. */
export interface CoverageMapping {
  /** Lines of code in the report (each file and line once; the names of one model file count as one file). */
  lines: number;
  /** Of them, lines on a type of the model. */
  mapped: number;
  /** Mapped lines by how their file was found: its path, the tail of its path, the class name. */
  byPath: number;
  bySuffix: number;
  byName: number;
  /** Lines in files of the model that lie outside every type (a using, an attribute of the assembly). */
  outside: number;
  /** Files of the report the model does not have, written by hand, and their lines (one file under several names of known checkouts once). */
  unmatchedFiles: number;
  unmatchedLines: number;
  /** Generated files of the report (`obj/`, `.g.cs`, designers): not in the model by nature. */
  generatedFiles: number;
  generatedLines: number;
  /** Files of top-level statements (a class `Program` with `<Main>$`) for which the model has no type, and their lines. */
  topLevelFiles: number;
  topLevelLines: number;
  /** Up to five unmatched files as the report names them, and up to five places outside any type as the model names the file ("src/App/Program.cs:3"). */
  examples: string[];
  outsideExamples: string[];
  /**
   * Files of the report left unmatched because they could not be told apart: a tail that matches more than one file
   * of the model, or another file with the same end as one the report has under its whole path. Counted per file as
   * `unmatchedFiles` is.
   */
  ambiguous: number;
}

export interface CoverageMap {
  format: CoverageFormat;
  /** Per type ID its own lines (without those of its nested types). A type of a matched file without lines has zeros. */
  byType: Record<string, CoverageCounts>;
  /** Per member ID the lines of its span. */
  byMember: Record<string, CoverageCounts>;
  /** Over all mapped lines. */
  totals: CoverageCounts;
  mapping: CoverageMapping;
  /** The model's files (paths as in the model) the report has lines of, with the types they hold, for the age per file. */
  files: Record<string, string[]>;
}

interface Span {
  id: string;
  start: number;
  end: number;
}

interface ModelFile {
  path: string;
  types: Span[];
  /** Per type ID its members' spans in this file. */
  members: Map<string, Span[]>;
}

type How = "byPath" | "bySuffix" | "byName";
const HOW_RANK: Record<How, number> = { byPath: 0, bySuffix: 1, byName: 2 };

/**
 * How a report file was found in the model: `n` of the `full` segments of the model's path agree; `root` is what
 * stands before them in the report's path.
 */
interface Match {
  file: ModelFile;
  how: "byPath" | "bySuffix";
  n: number;
  full: number;
  root: string;
}

/** A report file that says it is a certain model file, with the runs that list it. */
interface Claim {
  name: string;
  n: number;
  full: number;
  root: string;
  origins: readonly number[];
}

/** The lines of a model file under all its names. `owned`: `lines` is a copy, not a report's own map. */
interface Bucket {
  lines: Map<number, LineHits>;
  owned: boolean;
  how: How;
  origins: Set<number>;
}

/** Lines found by class name for a type as a whole, and the lines of its members. */
interface TypeBucket {
  typeId: string;
  lines: Map<number, LineHits>;
  members: Map<string, Set<number>>;
  origins: Set<number>;
}

const ONE_RUN: readonly number[] = [0];

/**
 * Of several report files that claim one model file, those that are it (in other checkouts); the rest are other files
 * with the same end of the path.
 *
 * - Names that carry the whole path of the model are the same file, except one whose root lies inside the root of
 *   another: a copy inside the checkout.
 * - A name with only a part of the path is another folder layout when no run that lists it has a whole path anywhere
 *   (`knowWhole`), else another file. Among such parts only the longest count, and two of them in one run under
 *   different roots are a tie: neither.
 */
function sameFile(claims: readonly Claim[], knowWhole: ReadonlySet<number>): Set<Claim> {
  const out = new Set<Claim>();
  const wholes = claims.filter((c) => c.n >= c.full).sort((a, b) => a.root.length - b.root.length);
  const roots: string[] = [];
  for (const c of wholes) {
    if (roots.some((r) => c.root.startsWith(`${r}/`))) continue;
    out.add(c);
    if (c.root !== "") roots.push(c.root);
  }
  const parts = claims.filter((c) => c.n < c.full && (wholes.length === 0 || !c.origins.some((o) => knowWhole.has(o))));
  const best = parts.reduce((n, c) => Math.max(n, c.n), 0);
  const longest = parts.filter((c) => c.n === best);
  const rootOfRun = new Map<number, string>();
  for (const c of longest) {
    for (const o of c.origins) {
      const had = rootOfRun.get(o);
      if (had !== undefined && had !== c.root) return out;
      rootOfRun.set(o, c.root);
    }
  }
  for (const c of longest) out.add(c);
  return out;
}

/** Adds the lines of another name of a file: per line the most hits and branches. `into` must be a copy. */
function mergeLines(into: Map<number, LineHits>, lines: ReadonlyMap<number, LineHits>): void {
  for (const [line, h] of lines) {
    const had = into.get(line);
    if (!had) into.set(line, h);
    else {
      const branches = Math.max(had.branches, h.branches);
      // A new object: the one there may be a report's own.
      into.set(line, { hits: Math.max(had.hits, h.hits), branches, branchesCovered: Math.min(branches, Math.max(had.branchesCovered, h.branchesCovered)) });
    }
  }
}

/** The innermost span that holds the line, or null. */
function innermost(spans: readonly Span[], line: number): Span | null {
  let best: Span | null = null;
  for (const s of spans) {
    if (line < s.start || line > s.end) continue;
    if (!best || s.end - s.start < best.end - best.start) best = s;
  }
  return best;
}

/** "Ns.Outer/Inner`1/<M>d__3" → "ns.outer.inner": a coverage class name as a key of a qualified type name. */
export function classKey(name: string): string | null {
  let n = name;
  const gen = n.search(/[/+]</);
  if (gen >= 0) n = n.slice(0, gen);
  if (n.startsWith("<") || n.length === 0) return null;
  return n
    .replace(/[/+]/g, ".")
    .replace(/`\d+/g, "")
    .replace(/<[^<>]*>/g, "")
    .toLowerCase();
}

/** A qualified type name of the model as a key: generic arguments dropped ("Ns.Repo<T>" → "ns.repo"). */
function typeKey(qualifiedName: string): string {
  let q = qualifiedName;
  for (let i = 0; i < 4 && q.includes("<"); i++) q = q.replace(/<[^<>]*>/g, "");
  return q.replace(/`\d+/g, "").replace(/\+/g, ".").toLowerCase();
}

/**
 * The model member a compiler name stands for, as a lower-case name: `<Mix>b__0_0`, `<Mix>g__Local|0_0` and the
 * `MoveNext` of `<Mix>d__3` are `mix`, `get_Name` is `name`, `.ctor` the type's name, `<Main>$` `main`.
 */
export function memberKey(method: string, className: string): string {
  if (method === "MoveNext") {
    const sm = /[/+]<([^>]+)>d__\d+/.exec(className);
    if (sm) return sm[1]!.toLowerCase();
  }
  const gen = /^<([^>]+)>/.exec(method);
  if (gen) return gen[1]!.toLowerCase();
  if (method === ".ctor" || method === ".cctor") {
    const outer = className.split(/[/+]/)[0]!;
    return outer.slice(outer.lastIndexOf(".") + 1).replace(/`\d+$/, "").toLowerCase();
  }
  const acc = /^(?:get|set|init|add|remove)_(.+)$/.exec(method);
  if (acc) return acc[1]!.toLowerCase();
  return method.toLowerCase();
}

export interface CoverageMapOptions {
  /** The solution directory: the model's paths are relative to it. Without it, paths match by their tail only. */
  solutionDir?: string | null;
}

/** Lays a report onto the model: per type and member the lines that ran, and what could not be mapped. */
export function mapCoverage(report: CoverageReport, model: Pick<Model, "types" | "members">, options: CoverageMapOptions = {}): CoverageMap {
  return finished(mapCoverageSteps(report, model, options));
}

/** `mapCoverage` in steps. The report and the model must not change while they run. */
export function* mapCoverageSteps(report: CoverageReport, model: Pick<Model, "types" | "members">, options: CoverageMapOptions = {}): Generator<void, CoverageMap, undefined> {
  const due = stepCounter();
  const solutionKey = options.solutionDir ? pathKey(options.solutionDir) : null;
  // The model's files, by key relative to the solution directory and by file name.
  const modelFiles = new Map<string, ModelFile>();
  const byBase = new Map<string, ModelFile[]>();
  // By the path as the model writes it too: every type and member of a file asks for it.
  const asWritten = new Map<string, ModelFile>();
  const fileOf = (path: string): ModelFile => {
    const had = asWritten.get(path);
    if (had) return had;
    const k = pathKey(path);
    let f = modelFiles.get(k);
    if (!f) {
      modelFiles.set(k, (f = { path, types: [], members: new Map() }));
      const base = k.slice(k.lastIndexOf("/") + 1);
      const list = byBase.get(base);
      if (list) list.push(f);
      else byBase.set(base, [f]);
    }
    asWritten.set(path, f);
    return f;
  };
  const typeById = new Map(model.types.map((t) => [t.id, t] as const));
  const typesByKey = new Map<string, string[]>();
  for (const t of model.types) {
    for (const s of t.files) fileOf(s.path).types.push({ id: t.id, start: s.start, end: s.end });
    const k = typeKey(t.qualifiedName || (t.ns ? `${t.ns}.${t.name}` : t.name));
    const list = typesByKey.get(k);
    if (list) list.push(t.id);
    else typesByKey.set(k, [t.id]);
    if (due(10)) yield;
  }
  const membersByName = new Map<string, Map<string, string[]>>();
  for (const m of model.members ?? []) {
    if (due(1)) yield;
    const t = typeById.get(m.type);
    if (!t) continue;
    let names = membersByName.get(t.id);
    if (!names) membersByName.set(t.id, (names = new Map()));
    const key = m.kind === "constructor" ? t.name.replace(/<.*$/, "").toLowerCase() : m.name.toLowerCase();
    const same = names.get(key);
    if (same) same.push(m.id);
    else names.set(key, [m.id]);
    if (m.file === null) continue;
    const span = t.files[m.file];
    if (!span) continue;
    const f = fileOf(span.path);
    let spans = f.members.get(t.id);
    if (!spans) f.members.set(t.id, (spans = []));
    spans.push({ id: m.id, start: m.start, end: m.end });
  }

  // Each report file to a model file: the whole path, else the longest tail.
  const resolved = (name: string): string[] => {
    if (isAbsolutePath(name) || report.sources.length === 0) return [pathKey(name)];
    return [...report.sources.map((s) => pathKey(joinPath(s, name))), pathKey(name)];
  };
  const relative = (abs: string): string | null => (solutionKey && abs.startsWith(`${solutionKey}/`) ? abs.slice(solutionKey.length + 1) : null);
  /** The segments a path of the model can share with a path written elsewhere ("../" leads out of the checkout's part). */
  const wholeLength = (f: ModelFile) => pathKey(f.path).split("/").filter((s) => s !== "..").length;
  /** Report files that could not be told apart: counted per file once the checkouts are known (`ambiguous`). */
  const unclear: string[] = [];
  const matchFile = (name: string): Match | null => {
    const keys = resolved(name);
    for (const k of keys) {
      const rel = relative(k) ?? (isAbsolutePath(name) ? null : k);
      const f = rel !== null ? modelFiles.get(rel) : undefined;
      if (f) return { file: f, how: "byPath", n: wholeLength(f), full: wholeLength(f), root: k.slice(0, k.length - rel!.length).replace(/\/$/, "") };
    }
    const segs = keys[0]!.split("/");
    const candidates = byBase.get(segs[segs.length - 1]!) ?? [];
    let best: ModelFile | null = null;
    let bestLen = 0;
    let tie = false;
    for (const c of candidates) {
      const cs = pathKey(c.path).split("/");
      let n = 0;
      while (n < cs.length && n < segs.length && cs[cs.length - 1 - n] === segs[segs.length - 1 - n]) n++;
      if (n > bestLen) {
        best = c;
        bestLen = n;
        tie = false;
      } else if (n === bestLen) tie = true;
    }
    if (!best) return null;
    if (tie) {
      unclear.push(name);
      return null;
    }
    // One segment (the file name) only when no other file of the model has that name.
    if (bestLen < 2 && candidates.length > 1) return null;
    return { file: best, how: "bySuffix", n: bestLen, full: wholeLength(best), root: segs.slice(0, segs.length - bestLen).join("/") };
  };

  const byType: Record<string, CoverageCounts> = {};
  const byMember: Record<string, CoverageCounts> = {};
  const totals = zero();
  const files: Record<string, string[]> = {};
  const mapping: CoverageMapping = {
    lines: 0,
    mapped: 0,
    byPath: 0,
    bySuffix: 0,
    byName: 0,
    outside: 0,
    unmatchedFiles: 0,
    unmatchedLines: 0,
    generatedFiles: 0,
    generatedLines: 0,
    topLevelFiles: 0,
    topLevelLines: 0,
    examples: [],
    outsideExamples: [],
    ambiguous: 0,
  };
  const countFor = (rec: Record<string, CoverageCounts>, id: string) => (rec[id] ??= zero());

  /** Lays the lines of a report file onto a model file, line by line. */
  const layLines = (file: ModelFile, lines: Iterable<[number, LineHits]>, how: How): void => {
    const touched = (files[file.path] ??= []);
    for (const t of file.types) {
      if (!touched.includes(t.id)) touched.push(t.id);
      countFor(byType, t.id);
    }
    for (const [line, h] of lines) {
      const owner = innermost(file.types, line);
      if (!owner) {
        mapping.outside++;
        if (mapping.outsideExamples.length < 5) mapping.outsideExamples.push(`${file.path}:${line}`);
        continue;
      }
      mapping.mapped++;
      mapping[how]++;
      add(countFor(byType, owner.id), h);
      add(totals, h);
      const m = innermost(file.members.get(owner.id) ?? [], line);
      if (m) add(countFor(byMember, m.id), h);
    }
  };

  // Classes by file, for the fallback by name.
  const classesByFile = new Map<string, ReportClass[]>();
  for (const c of report.classes) {
    const k = c.file ?? `?${c.name}`;
    const list = classesByFile.get(k);
    if (list) list.push(c);
    else classesByFile.set(k, [c]);
    if (due(1)) yield;
  }

  // Which report files are which model file, before a line is counted: several names may be one file.
  const originsOf = (name: string): readonly number[] => report.origins?.get(name) ?? ONE_RUN;
  const matches = new Map<string, Match>();
  const claims = new Map<ModelFile, Claim[]>();
  /** The runs that have a file matching the model by its whole path: they know the layout of the solution. */
  const knowWhole = new Set<number>();
  for (const [name, lines] of report.files) {
    // A file whose path has to be searched costs about as much as half its lines.
    if (due(10 + (lines.size >> 2))) yield;
    const hit = name.startsWith("?") ? null : matchFile(name);
    if (!hit) continue;
    matches.set(name, hit);
    const claim: Claim = { name, n: hit.n, full: hit.full, root: hit.root, origins: originsOf(name) };
    const list = claims.get(hit.file);
    if (list) list.push(claim);
    else claims.set(hit.file, [claim]);
    if (hit.how === "byPath" || (hit.n >= hit.full && hit.full >= 2)) for (const o of claim.origins) knowWhole.add(o);
  }
  /** Report files that end like a file of the model and are another file. */
  const others = new Set<string>();
  for (const list of claims.values()) {
    if (list.length < 2) continue;
    if (due(list.length)) yield;
    const same = sameFile(list, knowWhole);
    for (const c of list) if (!same.has(c)) others.add(c.name);
  }

  // Where each run's checkout begins in its file names, learnt from the files that are a file of the model: per run its
// roots, each with what the model writes before the part found under it ("" for a whole path,
  // "src" for a run that left that folder out). A root that stands for two different beginnings is not used (null).
  const rootsOfRun = new Map<number, Map<string, string | null>>();
  for (const [file, list] of claims) {
    const segs = pathKey(file.path).split("/");
    if (segs.includes("..")) continue;
    for (const c of list) {
      if (others.has(c.name)) continue;
      const prefix = segs.slice(0, segs.length - Math.min(c.n, segs.length)).join("/");
      for (const o of c.origins) {
        let roots = rootsOfRun.get(o);
        if (!roots) rootsOfRun.set(o, (roots = new Map()));
        const had = roots.get(c.root);
        if (had === undefined) roots.set(c.root, prefix);
        else if (had !== prefix) roots.set(c.root, null);
      }
    }
  }
  /**
   * What a report file is across checkouts: its path from the start of the solution when a run that lists it has a
   * root it lies under (the longest), else its name. Two names with the same path from there are one file.
   */
  const fileKeys = new Map<string, string>();
  const fileKeyOf = (name: string): string => {
    const known = fileKeys.get(name);
    if (known !== undefined) return known;
    let key = name;
    let rootLength = -1;
    if (!name.startsWith("?")) {
      const keys = resolved(name);
      for (const o of originsOf(name)) {
        for (const [root, prefix] of rootsOfRun.get(o) ?? []) {
          if (prefix === null || root.length <= rootLength) continue;
          for (const k of keys) {
            const rest = root === "" ? (isAbsolutePath(k) ? null : k) : k.startsWith(`${root}/`) ? k.slice(root.length + 1) : null;
            if (rest === null) continue;
            key = `\u0000${prefix === "" ? rest : `${prefix}/${rest}`}`;
            rootLength = root.length;
            break;
          }
        }
      }
    }
    fileKeys.set(name, key);
    return key;
  };

  /** The lines of one model file under all its names, each line once. */
  const byFile = new Map<ModelFile, Bucket>();
  const bucket = (lines: Map<number, LineHits>, how: How, origins: readonly number[]): Bucket => ({ lines, owned: false, how, origins: new Set(origins) });
  /** Adds the lines of another name of the same file; a report's own map is copied before it is changed. */
  const pour = (into: Bucket, lines: Map<number, LineHits>, how: How, origins: readonly number[]): void => {
    if (!into.owned) {
      into.lines = new Map(into.lines);
      into.owned = true;
    }
    mergeLines(into.lines, lines);
    if (HOW_RANK[how] < HOW_RANK[into.how]) into.how = how;
    for (const o of origins) into.origins.add(o);
  };
  /** Lines of report files nothing of the model takes, per file across checkouts (`fileKeyOf`), each line once. */
  const leftOvers = new Map<string, { name: string; lines: Map<number, LineHits>; owned: boolean; classes: readonly ReportClass[] }>();
  const gather = (name: string, lines: Map<number, LineHits>, classes: readonly ReportClass[]): void => {
    const key = fileKeyOf(name);
    const had = leftOvers.get(key);
    if (!had) {
      leftOvers.set(key, { name, lines, owned: false, classes });
      return;
    }
    if (!had.owned) {
      had.lines = new Map(had.lines);
      had.owned = true;
    }
    mergeLines(had.lines, lines);
    had.classes = [...had.classes, ...classes];
  };
  /** A report file nothing of the model takes: counted apart by what it is. */
  const leftOver = (name: string, size: number, classes: readonly ReportClass[]): void => {
    mapping.lines += size;
    const topLevel = classes.length > 0 && classes.every((c) => /(^|\.)Program$/.test(c.name.split(/[/+]/)[0]!)) && classes.some((c) => c.methods.some((x) => x.name === "<Main>$"));
    if (topLevel) {
      mapping.topLevelFiles++;
      mapping.topLevelLines += size;
    } else if (isGeneratedPath(name)) {
      mapping.generatedFiles++;
      mapping.generatedLines += size;
    } else {
      mapping.unmatchedFiles++;
      mapping.unmatchedLines += size;
      if (mapping.examples.length < 5) mapping.examples.push(name.startsWith("?") ? name.slice(1) : shortPath(name));
    }
  };

  const byName: string[] = [];
  for (const [name, lines] of report.files) {
    const hit = matches.get(name);
    if (!hit) {
      byName.push(name);
      continue;
    }
    if (others.has(name)) {
      unclear.push(name);
      gather(name, lines, classesByFile.get(name) ?? []);
      continue;
    }
    const had = byFile.get(hit.file);
    if (!had) byFile.set(hit.file, bucket(lines, hit.how, originsOf(name)));
    else {
      if (due(lines.size)) yield;
      pour(had, lines, hit.how, originsOf(name));
    }
  }

  // By name: each class of the file to a type, its lines into that type's file of the same name, else to the type. Two
  // checkouts are merged here too: report files of one base name from different runs.
  const named = new Map<ModelFile, Map<string, Bucket[]>>();
  const whole = new Map<string, TypeBucket[]>();
  const apart = (a: ReadonlySet<number>, b: readonly number[]) => !b.some((o) => a.has(o));
  for (const name of byName) {
    const lines = report.files.get(name)!;
    if (due(10 + lines.size)) yield;
    const left = new Map(lines);
    const classes = classesByFile.get(name) ?? [];
    const base = pathKey(name).split("/").pop()!;
    const origins = originsOf(name);
    const intoFiles = new Map<ModelFile, Map<number, LineHits>>();
    const intoTypes = new Map<string, Omit<TypeBucket, "typeId" | "origins">>();
    for (const c of classes) {
      if (due(10 + c.lines.length)) yield;
      const k = classKey(c.name);
      const ids = k ? (typesByKey.get(k) ?? []) : [];
      if (ids.length !== 1) continue;
      const t = typeById.get(ids[0]!)!;
      const own = [...new Set([...c.lines, ...c.methods.flatMap((x) => x.lines)])].filter((l) => left.has(l));
      if (own.length === 0) continue;
      const spans = t.files.filter((s) => pathKey(s.path).split("/").pop() === base);
      const span = spans.length === 1 ? spans[0]! : t.files.length === 1 ? t.files[0]! : null;
      if (span) {
        const file = modelFiles.get(pathKey(span.path))!;
        let into = intoFiles.get(file);
        if (!into) intoFiles.set(file, (into = new Map()));
        for (const l of own) into.set(l, left.get(l)!);
      } else {
        // The type as a whole; its members by name.
        let into = intoTypes.get(t.id);
        if (!into) intoTypes.set(t.id, (into = { lines: new Map(), members: new Map() }));
        for (const l of own) into.lines.set(l, left.get(l)!);
        const names = membersByName.get(t.id);
        for (const method of c.methods) {
          const ids2 = names?.get(memberKey(method.name, c.name)) ?? [];
          if (ids2.length !== 1) continue;
          let of = into.members.get(ids2[0]!);
          if (!of) into.members.set(ids2[0]!, (of = new Set()));
          for (const l of method.lines) if (left.has(l)) of.add(l);
        }
      }
      for (const l of own) left.delete(l);
    }
    for (const [file, part] of intoFiles) {
      // A file another name already brought by its path: the same file when the base name agrees and no run has both.
      const byItsPath = base === pathKey(file.path).split("/").pop() ? byFile.get(file) : undefined;
      if (byItsPath && apart(byItsPath.origins, origins)) {
        pour(byItsPath, part, "byName", origins);
        continue;
      }
      let bases = named.get(file);
      if (!bases) named.set(file, (bases = new Map()));
      const list = bases.get(base);
      const same = list?.find((b) => apart(b.origins, origins));
      if (same) pour(same, part, "byName", origins);
      else if (list) list.push(bucket(part, "byName", origins));
      else bases.set(base, [bucket(part, "byName", origins)]);
    }
    for (const [typeId, part] of intoTypes) {
      const key = `${typeId} ${base}`;
      const list = whole.get(key);
      const same = list?.find((b) => apart(b.origins, origins));
      if (!same) {
        const fresh: TypeBucket = { typeId, ...part, origins: new Set(origins) };
        if (list) list.push(fresh);
        else whole.set(key, [fresh]);
        continue;
      }
      mergeLines(same.lines, part.lines);
      for (const [id, of] of part.members) {
        const had = same.members.get(id);
        if (had) for (const l of of) had.add(l);
        else same.members.set(id, of);
      }
      for (const o of origins) same.origins.add(o);
    }
    if (left.size > 0) gather(name, left, classes);
  }
  for (const l of leftOvers.values()) {
    if (due(10 + l.lines.size)) yield;
    leftOver(l.name, l.lines.size, l.classes);
  }

  // Each line once onto the model.
  const laid: [ModelFile, Bucket][] = [...byFile];
  for (const [file, bases] of named) for (const list of bases.values()) for (const b of list) laid.push([file, b]);
  for (const [file, b] of laid) {
    if (due(10 + b.lines.size)) yield;
    mapping.lines += b.lines.size;
    layLines(file, b.lines, b.how);
  }
  for (const list of whole.values()) {
    for (const b of list) {
      if (due(10 + b.lines.size)) yield;
      mapping.lines += b.lines.size;
      for (const h of b.lines.values()) {
        mapping.mapped++;
        mapping.byName++;
        add(countFor(byType, b.typeId), h);
        add(totals, h);
      }
      for (const [id, of] of b.members) for (const l of of) add(countFor(byMember, id), b.lines.get(l)!);
    }
  }
  mapping.ambiguous = new Set(unclear.map(fileKeyOf)).size;
  return { format: report.format, byType, byMember, totals, mapping, files };
}

/** The last three segments of a path, for a message. */
function shortPath(p: string): string {
  const segs = p.replace(/\\/g, "/").split("/").filter((s) => s.length > 0);
  return segs.length <= 3 ? segs.join("/") : `…/${segs.slice(-3).join("/")}`;
}

/** The share of lines that ran, 0..1; null without lines. */
export function coverageShare(c: Pick<CoverageCounts, "covered" | "lines">): number | null {
  return c.lines > 0 ? c.covered / c.lines : null;
}

/** "72 %": a share as a whole percent, never 100 % before every line ran nor 0 % once one did; "–" without lines. */
export function coveragePercent(c: Pick<CoverageCounts, "covered" | "lines">): string {
  if (c.lines === 0) return "–";
  const r = c.covered === c.lines ? 100 : c.covered === 0 ? 0 : Math.min(99, Math.max(1, Math.round((c.covered / c.lines) * 100)));
  return `${r} %`;
}

/** The band of a share for colours and legends: 0 no line ran, 1 under 50 %, 2 under 80 %, 3 from 80 %; null without lines. */
export function coverageBand(c: Pick<CoverageCounts, "covered" | "lines">): 0 | 1 | 2 | 3 | null {
  if (c.lines === 0) return null;
  if (c.covered === 0) return 0;
  const s = c.covered / c.lines;
  return s < 0.5 ? 1 : s < 0.8 ? 2 : 3;
}

/** The members per type of a map, for the floors: `byMember` split by the type the model gives each member. */
export function membersOfType(map: Pick<CoverageMap, "byMember">, model: Pick<Model, "members">, typeId: string): Record<string, CoverageCounts> {
  const out: Record<string, CoverageCounts> = {};
  for (const m of model.members ?? []) if (m.type === typeId && map.byMember[m.id]) out[m.id] = map.byMember[m.id]!;
  return out;
}
