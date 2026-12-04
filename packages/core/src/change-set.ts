/**
 * A proposal of the build mode as a change set: the file changes `evaluate_change_set` of
 * AICB judges ("which findings would this edit introduce?"). Pure: the caller hands in the file texts.
 *
 * - The proposal is checked first (`checkProposal`); targets name the code as the model has it, so every edit is a
 *   range of lines of the model's spans, and all edits of a file are applied together, from the bottom up. Two edits
 *   that overlap are a problem, never a silent merge.
 * - What each operation becomes:
 *   - `remove`: the member's lines (with the doc comment and attributes right above them) or the type's lines in each
 *     of its files; a file that holds nothing else is deleted.
 *   - `rename`: the name at the declaration of the member, or at each declaration of the type with its constructors
 *     and destructor. Uses are not renamed (the model has no places of references): the evaluation sees the new
 *     declaration, and `declarationOnly` says so.
 *   - `move` of a member: out of its type, into the end of the target type, indented as there. Of a type: its
 *     namespace line when the file holds nothing else, else the type into a new file beside it (or into the target
 *     project's folder); uses keep their `using`s (`declarationOnly`).
 *   - `split`: each part a new file beside the type with its `using`s and namespace, its members out of the type.
 *   - `note`: no change of code; left out.
 * - A change is the anchor form AICB prefers (`oldText` once in the file, `newText`), with as much context as makes the
 *   anchor unique; a new or deleted file, or a file whose change cannot be anchored, is sent whole.
 * - Before an edit the text is checked against the model: the declaration line must name the symbol. A file that does
 *   not is `stale` (changed since the model was made), and nothing of it is sent.
 */

import { checkProposal, type ResolvedStep, type SentenceNote } from "./proposal.js";
import type { Member, Model, TypeNode } from "./model.js";
import { MemberIndex } from "./proposal-member.js";

/** One file change as `evaluate_change_set` takes it. Paths are absolute. */
export type FileChange =
  | { filePath: string; oldText: string; newText: string }
  | { filePath: string; operation: "add" | "modify"; newContent: string }
  | { filePath: string; operation: "delete" };

export type ChangeSetProblemCode =
  /** The proposal did not pass `checkProposal`. */
  | "proposal"
  /** The model carries no members, or a span the edit needs. */
  | "noMembers"
  /** A file of the model cannot be read. */
  | "unreadable"
  /** A file's text does not match the model (it changed since the export). */
  | "stale"
  /** Two steps change the same lines. */
  | "overlap"
  /** A new file would replace one that exists. */
  | "fileExists"
  /** A declaration the edit needs was not found (a namespace line, a name). */
  | "notFound"
  /** The change set is larger than `CHANGE_SET_BYTES_MAX`. */
  | "tooLarge";

export interface ChangeSetProblem {
  code: ChangeSetProblemCode;
  step?: number;
  message: string;
  /** The message as key and values; a problem of the proposal's check carries its code only. */
  note?: SentenceNote;
}

export interface ProposalChangeSet {
  changes: FileChange[];
  /** True when every step with code to change became a change (no problems). */
  ok: boolean;
  problems: ChangeSetProblem[];
  /** Simple names of types the change set adds (split parts, a type moved into a new file keeps its name). */
  newTypes: string[];
  /** Steps that change no code (`note`). */
  skipped: number[];
  /** Steps whose uses are not rewritten (renames, moves of types, splits). */
  declarationOnly: number[];
  /** The names those steps declare (new names, split parts): "unused" findings on them follow from that limit. */
  declarationOnlyNames: string[];
  /** Bytes of the texts in the changes. */
  bytes: number;
}

/** The largest change set sent (texts together). */
export const CHANGE_SET_BYTES_MAX = 2 * 1024 * 1024;
/** An anchored block larger than this goes as the whole file. */
const ANCHOR_MAX = 64 * 1024;

export interface ChangeSetInput {
  /** The solution directory: the model's paths are relative to it. */
  solutionDir: string;
  /** The text of a file by absolute path, null when there is none. */
  readFile: (absolutePath: string) => string | null;
}

/** A replacement of lines `start..end` (1-based, inclusive; `end = start - 1` inserts before `start`). */
interface LineEdit {
  start: number;
  end: number;
  lines: string[];
  step: number;
}

interface FileText {
  path: string;
  lines: string[];
  eol: string;
  /** Ends with a line break. */
  trailing: boolean;
}

function splitText(path: string, text: string): FileText {
  const eol = text.includes("\r\n") ? "\r\n" : "\n";
  const trailing = /\r?\n$/.test(text);
  const lines = text.replace(/\r?\n$/, "").split(/\r?\n/);
  return { path, lines, eol, trailing };
}

const joinText = (f: Pick<FileText, "eol" | "trailing">, lines: readonly string[]) => lines.join(f.eol) + (f.trailing && lines.length > 0 ? f.eol : "");
const indentOf = (line: string) => /^[ \t]*/.exec(line)![0];
const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const plainName = (name: string) => name.replace(/<.*$/, "").replace(/^@/, "");

/** Absolute path of a model path. */
function absolute(solutionDir: string, path: string): string {
  return `${solutionDir.replace(/[\\/]+$/, "").replace(/\\/g, "/")}/${path.replace(/\\/g, "/")}`;
}
const dirOf = (p: string) => p.slice(0, Math.max(p.lastIndexOf("/"), 0));

/** Translates a proposal into a change set for `evaluate_change_set`. */
export function proposalChangeSet(proposal: unknown, model: Model, input: ChangeSetInput): ProposalChangeSet {
  const out: ProposalChangeSet = { changes: [], ok: false, problems: [], newTypes: [], skipped: [], declarationOnly: [], declarationOnlyNames: [], bytes: 0 };
  const check = checkProposal(proposal, model);
  if (!check.ok) {
    for (const p of check.problems.filter((x) => x.severity === "error")) out.problems.push({ code: "proposal", ...(p.step !== undefined ? { step: p.step } : {}), message: p.message, note: { key: "set.proposal", values: { code: p.code } } });
    return out;
  }
  if (!model.members) {
    out.problems.push({ code: "noMembers", message: "The model carries no members: a change set needs their lines. Export with members.", note: { key: "set.noMembers" } });
    return out;
  }
  const members = new MemberIndex(model);
  const types = new Map(model.types.map((t) => [t.id, t] as const));
  const texts = new Map<string, FileText | null>();
  const edits = new Map<string, LineEdit[]>();
  const added = new Map<string, string>();
  const deleted = new Set<string>();
  const stale = new Set<string>();
  const problem = (code: ChangeSetProblemCode, step: number, message: string, values: NonNullable<SentenceNote["values"]> = {}, key: string = code) => out.problems.push({ code, step, message, note: { key: `set.${key}`, values } });

  const text = (path: string, step: number): FileText | null => {
    if (!texts.has(path)) {
      const raw = input.readFile(absolute(input.solutionDir, path));
      texts.set(path, raw === null ? null : splitText(path, raw));
      if (raw === null) problem("unreadable", step, `${path} cannot be read.`, { path });
    }
    return texts.get(path) ?? null;
  };
  const edit = (path: string, e: LineEdit) => {
    const list = edits.get(path);
    if (list) list.push(e);
    else edits.set(path, [e]);
  };
  const markStale = (path: string, step: number, what: string) => {
    if (!stale.has(path)) problem("stale", step, `${path} does not show ${what} where the model has it: it changed since the model was made. Analyse again.`, { path, what });
    stale.add(path);
  };
  /** The file and span of a member. */
  const spanOf = (m: Member): { path: string; start: number; end: number } | null => {
    const t = types.get(m.type);
    const f = m.file !== null ? t?.files[m.file] : undefined;
    return f ? { path: f.path, start: m.start, end: m.end } : null;
  };
  /** The member's lines with the doc comment and attributes right above them. */
  const memberBlock = (f: FileText, start: number, end: number): { start: number; end: number } => {
    let s = start;
    while (s > 1 && /^\s*(\/\/\/|\[)/.test(f.lines[s - 2]!)) s--;
    return { start: s, end };
  };
  /** The line of a member's declaration that names it, or -1. */
  const declLine = (f: FileText, m: Member, owner: TypeNode): number => {
    const name = m.kind === "constructor" ? plainName(owner.name) : m.kind === "destructor" ? `~${plainName(owner.name)}` : m.name;
    const re = new RegExp(`(^|[^\\w@])${escapeRe(name)}(?![\\w])(?=\\s*(<[^>]*>)?\\s*(\\(|\\{|=>|;|=|,|$))`);
    for (let l = m.start; l <= Math.min(m.end, f.lines.length); l++) if (re.test(f.lines[l - 1]!)) return l;
    return -1;
  };
  const typeDeclRe = (name: string) => new RegExp(`\\b(class|struct|interface|record|enum)(\\s+(class|struct))?\\s+@?${escapeRe(plainName(name))}\\b`);
  /** The line of a type's declaration in a span, or -1. */
  const typeDeclLine = (f: FileText, t: TypeNode, start: number, end: number): number => {
    const re = typeDeclRe(t.name);
    for (let l = start; l <= Math.min(end, f.lines.length); l++) if (re.test(f.lines[l - 1]!)) return l;
    return -1;
  };
  /** Types of a file, as the model has them. */
  const typesOfFile = (path: string) => model.types.filter((t) => t.files.some((s) => s.path === path));
  /** The type and its nested types. */
  const treeOf = (t: TypeNode): Set<string> => {
    const ids = new Set([t.id]);
    for (let grown = true; grown; ) {
      grown = false;
      for (const x of model.types) if (x.outer && ids.has(x.outer) && !ids.has(x.id)) {
        ids.add(x.id);
        grown = true;
      }
    }
    return ids;
  };
  /** The `using` lines of a file (before the first namespace or type). */
  const usingsOf = (f: FileText): string[] => {
    const out: string[] = [];
    for (const l of f.lines) {
      if (/^\s*(global\s+)?using\s+[^(]/.test(l)) out.push(l.trim());
      else if (/^\s*(namespace|\[assembly|public|internal|class|struct|record|interface|enum|sealed|static|abstract|partial)\b/.test(l)) break;
    }
    return out;
  };
  const fileScoped = (f: FileText) => f.lines.some((l) => /^\s*namespace\s+[\w.]+\s*;/.test(l));
  /** Lines moved from one indentation to another. */
  const reindent = (lines: readonly string[], from: string, to: string) => lines.map((l) => (l.trim() === "" ? "" : l.startsWith(from) ? to + l.slice(from.length) : to + l.trimStart()));
  /** A new file with a type around lines (as their own indentation shows them). */
  const newFile = (like: FileText, ns: string, header: string, body: readonly string[], bodyIndent: string): string => {
    const scoped = fileScoped(like);
    const unit = "    ";
    const lines: string[] = [...usingsOf(like)];
    if (lines.length > 0) lines.push("");
    const typeIndent = ns !== "" && !scoped ? unit : "";
    if (ns !== "") {
      lines.push(scoped ? `namespace ${ns};` : `namespace ${ns}`);
      if (scoped) lines.push("");
      else lines.push("{");
    }
    lines.push(`${typeIndent}${header}`, `${typeIndent}{`, ...reindent(body, bodyIndent, typeIndent + unit), `${typeIndent}}`);
    if (ns !== "" && !scoped) lines.push("}");
    return joinText({ eol: like.eol, trailing: true }, lines);
  };
  const exists = (path: string) => model.types.some((t) => t.files.some((s) => s.path.toLowerCase() === path.toLowerCase())) || input.readFile(absolute(input.solutionDir, path)) !== null || added.has(path);

  check.steps.forEach((s: ResolvedStep, i: number) => {
    const t = types.get(s.targetId)!;
    const m = s.memberId ? members.byId.get(s.memberId) : undefined;
    switch (s.op) {
      case "note":
        out.skipped.push(i);
        return;
      case "remove": {
        if (m) {
          const sp = spanOf(m);
          const f = sp && text(sp.path, i);
          if (!sp || !f) return sp ? undefined : void problem("noMembers", i, `${m.name} has no lines in the model.`, { name: m.name }, "noLines");
          if (declLine(f, m, t) < 0) return markStale(sp.path, i, m.name);
          const b = memberBlock(f, sp.start, sp.end);
          edit(sp.path, { ...b, lines: [], step: i });
          return;
        }
        for (const span of t.files) {
          const f = text(span.path, i);
          if (!f) continue;
          if (typeDeclLine(f, t, span.start, span.end) < 0) {
            markStale(span.path, i, t.name);
            continue;
          }
          const tree = treeOf(t);
          if (typesOfFile(span.path).every((x) => tree.has(x.id))) deleted.add(span.path);
          else edit(span.path, { ...memberBlock(f, span.start, span.end), lines: [], step: i });
        }
        return;
      }
      case "rename": {
        const newName = plainName(s.name);
        if (m) {
          const sp = spanOf(m);
          const f = sp && text(sp.path, i);
          if (!sp || !f) return sp ? undefined : void problem("noMembers", i, `${m.name} has no lines in the model.`, { name: m.name }, "noLines");
          const l = declLine(f, m, t);
          if (l < 0) return markStale(sp.path, i, m.name);
          const re = new RegExp(`(^|[^\\w@])(${escapeRe(m.name)})(?![\\w])(?=\\s*(<[^>]*>)?\\s*(\\(|\\{|=>|;|=|,|$))`);
          edit(sp.path, { start: l, end: l, lines: [f.lines[l - 1]!.replace(re, (_a, pre: string) => `${pre}${newName}`)], step: i });
          out.declarationOnly.push(i);
          out.declarationOnlyNames.push(newName);
          return;
        }
        const old = plainName(t.name);
        for (const span of t.files) {
          const f = text(span.path, i);
          if (!f) continue;
          const l = typeDeclLine(f, t, span.start, span.end);
          if (l < 0) {
            markStale(span.path, i, t.name);
            continue;
          }
          const re = new RegExp(`(\\b(class|struct|interface|record|enum)(\\s+(class|struct))?\\s+@?)${escapeRe(old)}\\b`);
          edit(span.path, { start: l, end: l, lines: [f.lines[l - 1]!.replace(re, `$1${newName}`)], step: i });
        }
        // Constructors and the destructor carry the type's name.
        for (const c of members.of(t.id).filter((x) => x.kind === "constructor" || x.kind === "destructor")) {
          const sp = spanOf(c);
          const f = sp && text(sp.path, i);
          if (!sp || !f || c.implicit) continue;
          const l = declLine(f, c, t);
          if (l < 0) continue;
          edit(sp.path, { start: l, end: l, lines: [f.lines[l - 1]!.replace(new RegExp(`(^|[^\\w@~])(~?)${escapeRe(old)}(?=\\s*\\()`), `$1$2${newName}`)], step: i });
        }
        out.declarationOnly.push(i);
        out.declarationOnlyNames.push(newName);
        return;
      }
      case "move": {
        if (m) {
          const target = types.get(s.toTypeId!)!;
          const sp = spanOf(m);
          const f = sp && text(sp.path, i);
          const into = target.files[0];
          const g = into && text(into.path, i);
          if (!sp || !f || !into || !g) return;
          if (declLine(f, m, t) < 0) return markStale(sp.path, i, m.name);
          const close = into.end;
          if (typeDeclLine(g, target, into.start, into.end) < 0 || !/}/.test(g.lines[close - 1] ?? "")) return markStale(into.path, i, target.name);
          const b = memberBlock(f, sp.start, sp.end);
          const body = f.lines.slice(b.start - 1, b.end);
          const typeIndent = indentOf(g.lines[typeDeclLine(g, target, into.start, into.end) - 1]!);
          const siblings = members.of(target.id).filter((x) => x.file === 0 && x.start > into.start && x.start <= into.end);
          const toIndent = siblings.length > 0 ? indentOf(g.lines[siblings[0]!.start - 1] ?? "") : typeIndent + "    ";
          const before = g.lines[close - 2]?.trim() ?? "";
          const lines = [...(before === "" || before.endsWith("{") ? [] : [""]), ...reindent(body, indentOf(f.lines[b.start - 1]!), toIndent)];
          edit(sp.path, { ...b, lines: [], step: i });
          edit(into.path, { start: close, end: close - 1, lines, step: i });
          return;
        }
        // A type: its namespace, maybe its project.
        const toNs = s.to;
        const project = s.projectId ? model.projects.find((p) => p.id === s.projectId) : undefined;
        const otherProject = project !== undefined && project.id !== t.project;
        out.declarationOnly.push(i);
        out.declarationOnlyNames.push(plainName(t.name));
        for (const span of t.files) {
          const f = text(span.path, i);
          if (!f) continue;
          const decl = typeDeclLine(f, t, span.start, span.end);
          if (decl < 0) {
            markStale(span.path, i, t.name);
            continue;
          }
          const tree = treeOf(t);
          const alone = typesOfFile(span.path).every((x) => tree.has(x.id));
          if (alone && !otherProject) {
            const nsLine = f.lines.findIndex((l) => new RegExp(`^\\s*namespace\\s+${escapeRe(t.ns)}\\s*(;|\\{|$)`).test(l));
            if (t.ns === "" || nsLine < 0) {
              problem("notFound", i, `${span.path} has no namespace line for ${t.ns || "the global namespace"}; the move is not part of the change set.`, { path: span.path, ns: t.ns }, "noNamespaceLine");
              continue;
            }
            edit(span.path, { start: nsLine + 1, end: nsLine + 1, lines: [f.lines[nsLine]!.replace(new RegExp(`namespace\\s+${escapeRe(t.ns)}`), `namespace ${toNs}`)], step: i });
            continue;
          }
          const dir = otherProject ? dirOf(project!.path) : dirOf(span.path);
          const file = `${dir === "" ? "" : `${dir}/`}${plainName(t.name)}${t.files.length > 1 ? `.${t.files.indexOf(span) + 1}` : ""}.cs`;
          if (exists(file)) {
            problem("fileExists", i, `${file} exists: the moved type needs a file of its own.`, { file }, "movedFileExists");
            continue;
          }
          const b = memberBlock(f, span.start, span.end);
          const header = f.lines.slice(b.start - 1, decl).map((l) => l.trim()).join(" ");
          const body = f.lines.slice(decl, span.end);
          // The lines after the declaration up to the closing brace, without the braces of the type.
          const inner = body[0]?.trim() === "{" ? body.slice(1, -1) : body.slice(0, -1);
          added.set(file, newFile(f, toNs, header, inner, indentOf(f.lines[decl - 1]!) + "    "));
          if (alone) deleted.add(span.path);
          else edit(span.path, { ...b, lines: [], step: i });
        }
        return;
      }
      case "split": {
        const span = t.files[0];
        const f = span && text(span.path, i);
        if (!span || !f) return;
        if (typeDeclLine(f, t, span.start, span.end) < 0) return markStale(span.path, i, t.name);
        for (const part of s.into) {
          const moved = part.members.flatMap((n) => members.find(t.id, n)).filter((x) => x.file !== null);
          const body: string[] = [];
          let from = "";
          for (const x of moved.sort((a, b) => a.start - b.start)) {
            const sp = spanOf(x)!;
            const g = text(sp.path, i);
            if (!g) continue;
            if (declLine(g, x, t) < 0) {
              markStale(sp.path, i, x.name);
              continue;
            }
            const b = memberBlock(g, sp.start, sp.end);
            const block = g.lines.slice(b.start - 1, b.end);
            if (from === "") from = indentOf(block[0]!);
            if (body.length > 0) body.push("");
            body.push(...reindent(block, indentOf(block[0]!), from));
            edit(sp.path, { ...b, lines: [], step: i });
          }
          const dir = dirOf(span.path);
          const file = `${dir === "" ? "" : `${dir}/`}${plainName(part.name)}.cs`;
          if (exists(file)) {
            problem("fileExists", i, `${file} exists: the new type ${part.name} needs a file of its own.`, { file, name: part.name }, "partFileExists");
            continue;
          }
          added.set(file, newFile(f, t.ns, `${t.access === "internal" ? "internal" : "public"} class ${part.name}`, body, from || "        "));
          out.newTypes.push(plainName(part.name));
          out.declarationOnlyNames.push(plainName(part.name));
        }
        out.declarationOnly.push(i);
        return;
      }
    }
  });

  // The edits of each file, from the bottom up; overlapping ones are a problem.
  for (const [path, list] of edits) {
    if (stale.has(path) || deleted.has(path)) continue;
    const f = texts.get(path);
    if (!f) continue;
    list.sort((a, b) => b.start - a.start || b.end - a.end);
    let ok = true;
    for (let k = 1; k < list.length; k++) {
      const upper = list[k]!;
      const lower = list[k - 1]!;
      if (upper.end >= lower.start && !(upper.end < upper.start && lower.end < lower.start && upper.start === lower.start)) {
        problem("overlap", lower.step, `Steps ${upper.step + 1} and ${lower.step + 1} change the same lines of ${path}.`, { first: upper.step + 1, second: lower.step + 1, path });
        ok = false;
      }
    }
    if (!ok) continue;
    const lines = [...f.lines];
    for (const e of list) lines.splice(e.start - 1, e.end - e.start + 1, ...e.lines);
    out.changes.push(anchored(absolute(input.solutionDir, path), f, lines));
  }
  for (const path of deleted) if (!stale.has(path)) out.changes.push({ filePath: absolute(input.solutionDir, path), operation: "delete" });
  for (const [path, content] of added) out.changes.push({ filePath: absolute(input.solutionDir, path), operation: "add", newContent: content });
  out.bytes = out.changes.reduce((n, c) => n + ("oldText" in c ? c.oldText.length + c.newText.length : "newContent" in c ? c.newContent.length : 0), 0);
  if (out.bytes > CHANGE_SET_BYTES_MAX) {
    out.problems.push({ code: "tooLarge", message: `The change set holds ${out.bytes} characters, more than ${CHANGE_SET_BYTES_MAX}.`, note: { key: "set.tooLarge", values: { bytes: out.bytes, max: CHANGE_SET_BYTES_MAX } } });
    out.changes = [];
  }
  out.ok = out.problems.length === 0 && out.changes.length > 0;
  return out;
}

/**
 * The line of the file as it is now that a line of the file as a change would leave it stands for (the compile errors of
 * `evaluate_change_set` name lines of the changed text). A line outside the replaced block shifts by the difference of
 * the block's lines; a line inside it is the same line of the old block when that holds it once, else the block's first
 * line (`exact: false`). A whole new content: the same text once in the old file, else unknown. Null: a new file, or
 * not to be told.
 */
export function overlayLine(change: FileChange, original: string, line: number): { line: number; exact: boolean } | null {
  if (!Number.isInteger(line) || line < 1) return null;
  if ("operation" in change && change.operation !== "modify") return null;
  const breaks = (s: string) => s.split("\n").length - 1;
  const oneOf = (lines: readonly string[], text: string): number => {
    const t = text.trim();
    if (t === "") return -1;
    let found = -1;
    for (let k = 0; k < lines.length; k++) {
      if (lines[k]!.trim() !== t) continue;
      if (found >= 0) return -1;
      found = k;
    }
    return found;
  };
  if ("oldText" in change) {
    const at = original.indexOf(change.oldText);
    if (at < 0) return null;
    const start = breaks(original.slice(0, at)) + 1;
    const oldLines = breaks(change.oldText);
    const newLines = breaks(change.newText);
    if (line < start) return { line, exact: true };
    // The block holds whole lines with their breaks, so the lines after it shift by the difference of both.
    if (line >= start + Math.max(newLines, 1)) return { line: line - (newLines - oldLines), exact: true };
    const text = change.newText.split("\n")[line - start] ?? "";
    const k = oneOf(change.oldText.split("\n"), text);
    return k >= 0 ? { line: start + k, exact: true } : { line: start, exact: false };
  }
  if (!("newContent" in change)) return null;
  const text = change.newContent.split("\n")[line - 1];
  if (text === undefined) return null;
  const k = oneOf(original.split("\n"), text);
  return k >= 0 ? { line: k + 1, exact: false } : null;
}

/** The change of a file as an anchor (`oldText` once in the file) with the least context, else the whole text. */
export function anchored(filePath: string, f: Pick<FileText, "lines" | "eol" | "trailing">, after: readonly string[]): FileChange {
  const before = f.lines;
  let p = 0;
  while (p < before.length && p < after.length && before[p] === after[p]) p++;
  let s = 0;
  while (s < before.length - p && s < after.length - p && before[before.length - 1 - s] === after[after.length - 1 - s]) s++;
  const whole = joinText(f, before);
  let a = p;
  let b = before.length - s;
  let c = after.length - s;
  // Whole lines with their line breaks (the last line of a file without one has none), so that replacing the old
  // block by the new one is exact, a removal included.
  const block = (from: number, to: number, lines: readonly string[]) => {
    let s = "";
    for (let k = from; k < to; k++) s += lines[k]! + (k < lines.length - 1 || f.trailing ? f.eol : "");
    return s;
  };
  for (;;) {
    const oldText = block(a, b, before);
    const newText = block(a, c, after);
    if (oldText.length > ANCHOR_MAX) break;
    if (oldText !== "" && occursOnce(whole, oldText)) return { filePath, oldText, newText };
    if (a === 0 && b === before.length) break;
    // One more line of context: above first, then below.
    if (a > 0) a--;
    else {
      b++;
      c++;
    }
    if (b > before.length) break;
  }
  return { filePath, operation: "modify", newContent: joinText(f, after) };
}

function occursOnce(text: string, part: string): boolean {
  const i = text.indexOf(part);
  return i >= 0 && text.indexOf(part, i + 1) < 0;
}
