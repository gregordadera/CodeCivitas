/**
 * What the code panel shows, without DOM: the members of a type in source order, the member at a line,
 * search in the text, the pieces a line is drawn from, the editor link and the anchor line to the building.
 *
 * Members are the floors of the building: in the order of the source text, top first. Clicking one moves the
 * code there; scrolling the code tells which member is being read.
 */

import {
  MEMBER_RELATION_GROUPS,
  memberRelationGroup,
  type Access,
  type MemberDetailFacts,
  type MemberKind,
  type MemberRef,
  type MemberRelation,
  type MemberRelationGroup,
  type MemberRelations,
  type MemberTestReach,
  type SourceText,
  type TypeDetails,
} from "@codecivitas/core";
import { localTable, locale, messages } from "../i18n/i18n.js";
import { memberKindWord } from "../i18n/core/proposal.js";
import { moreTextDe, NOM_M } from "../i18n/core/more-de.js";
import { uncertainText } from "./uncertain.js";
import { sameWords } from "../app/type-facts.js";
import { readableName } from "./generated-names.js";

const m = messages("code", {
  kindMethod: { en: "method", de: "Methode" },
  kindConstructor: { en: "ctor", de: "Konstr." },
  kindProperty: { en: "prop", de: "Prop." },
  kindIndexer: { en: "indexer", de: "Indexer" },
  kindField: { en: "field", de: "Feld" },
  kindEvent: { en: "event", de: "Ereignis" },
  kindOperator: { en: "op", de: "Op." },
  kindDestructor: { en: "dtor", de: "Destr." },
  accessPublic: { en: "public", de: "public" },
  accessInternal: { en: "internal", de: "internal" },
  accessProtected: { en: "protected", de: "protected" },
  accessProtectedInternal: { en: "protected internal", de: "protected internal" },
  accessPrivateProtected: { en: "private protected", de: "private protected" },
  accessPrivate: { en: "private", de: "private" },
  memberTitle: { en: "{access} {kind}", de: "{kind} · {access}" },
  callIn: { en: "{member} calls this", de: "{member} ruft diesen Member auf" },
  callOut: { en: "calls {member}", de: "ruft {member} auf" },
  useIn: { en: "{member} uses this", de: "{member} benutzt diesen Member" },
  useOut: { en: "uses {member}", de: "benutzt {member}" },
  eventIn: { en: "{member} subscribes to this", de: "{member} abonniert dieses Ereignis" },
  eventOut: { en: "subscribes to {member}", de: "abonniert {member}" },
  // The label of a group of the relations bar: calls and uses apart, a use is no call.
  callGroupIn: { en: "Called by {count}", de: "Aufgerufen von {count}" },
  callGroupOut: { en: "Calls {count}", de: "Ruft {count} auf" },
  useGroupIn: { en: "Used by {count}", de: "Benutzt von {count}" },
  useGroupOut: { en: "Uses {count}", de: "Benutzt {count}" },
  eventGroupIn: { en: "Subscribed to by {count}", de: "Abonniert von {count}" },
  eventGroupOut: { en: "Subscribes to {count}", de: "Abonniert {count}" },
  noneGroupIn: { en: "Called or used by", de: "Aufgerufen oder benutzt von" },
  noneGroupOut: { en: "Calls or uses", de: "Ruft auf oder benutzt" },
  times: { en: "{count}×", de: "{count}×" },
  uncertain: { en: "uncertain", de: "unsicher" },
  fileOf: { en: "file {n} of {files}", de: "Datei {n} von {files}" },
  linesOf: { en: "lines {from}–{to} of {total}", de: "Zeilen {from}–{to} von {total}" },
  noSourceForType: { en: "No source text for this type.", de: "Für diesen Typ gibt es keinen Quelltext." },
  forbiddenPath: { en: "This file is outside the solution folder.", de: "Diese Datei liegt außerhalb des Solution-Ordners." },
  missingFile: { en: "The file was not found.", de: "Die Datei wurde nicht gefunden." },
  tooLarge: { en: "The file is too large to show.", de: "Die Datei ist zu groß zum Anzeigen." },
  noSourceBecause: { en: "No source text: {message}", de: "Kein Quelltext: {message}" },
  noSource: { en: "No source text.", de: "Kein Quelltext." },
});

export interface Floor {
  id: string;
  name: string;
  kind: MemberKind;
  /** What the language calls the member where `kind` is only the nearest (`function`, `template`); for its titles. */
  nativeKind?: string;
  access: Access;
  /** Index into the files of the type, `null` if unknown. */
  file: number | null;
  start: number;
  end: number;
  loc: number;
  /** Members that call or use it, and members it calls or uses; missing when the model knows no such relations. */
  callers?: number;
  callees?: number;
  /** Cyclomatic complexity of the member, when the model gives it (`TypeDetails.members[].complexity`). */
  complexity?: number;
  /** What the model says beside place and size: declaration, summary, tests, kin, signs. */
  facts?: MemberDetailFacts;
}

/** All members of a type, ordered by file and line; members without a known place come last. */
export function memberRows(details: TypeDetails | null | undefined): Floor[] {
  if (!details) return [];
  return details.members
    .map((m): Floor => ({
      id: m.id,
      name: m.name,
      kind: m.kind,
      ...(m.nativeKind !== undefined ? { nativeKind: m.nativeKind } : {}),
      access: m.access,
      file: m.file,
      start: m.start,
      end: m.end,
      loc: m.loc,
      ...(m.callers !== undefined ? { callers: m.callers } : {}),
      ...(m.callees !== undefined ? { callees: m.callees } : {}),
      ...(m.complexity !== undefined ? { complexity: m.complexity } : {}),
      ...factsOf(m),
    }))
    .sort((a, b) => (a.file ?? Infinity) - (b.file ?? Infinity) || a.start - b.start || a.end - b.end);
}

/** The members in one file of the type, in source order. */
export function floorsOf(details: TypeDetails | null | undefined, file: number): Floor[] {
  return memberRows(details).filter((m) => m.file === file);
}

/**
 * The member a line belongs to: the one whose lines contain it, between two members the one above (its comment
 * block or blank line), above the first member null.
 */
export function floorAt(floors: readonly Floor[], line: number): Floor | null {
  let lo = 0;
  let hi = floors.length - 1;
  let found = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (floors[mid]!.start <= line) {
      found = mid;
      lo = mid + 1;
    } else hi = mid - 1;
  }
  if (found < 0) return null;
  // Members on the same lines (a field list) or nested spans: the innermost one that contains the line.
  for (let k = found; k >= 0 && k >= found - 8; k--) {
    const f = floors[k]!;
    if (f.start <= line && line <= f.end) return f;
  }
  return floors[found]!;
}

/** The short sign of a member kind: "method", "ctor" / "Methode", "Konstr.". Lists and chips take {@link memberKindShort}. */
export const MEMBER_KIND_SHORT: Record<MemberKind, string> = localTable(() => ({
  method: m("kindMethod"),
  constructor: m("kindConstructor"),
  property: m("kindProperty"),
  indexer: m("kindIndexer"),
  field: m("kindField"),
  event: m("kindEvent"),
  operator: m("kindOperator"),
  destructor: m("kindDestructor"),
}));

const ACCESS_WORDS: Record<Access, string> = localTable(() => ({
  public: m("accessPublic"),
  internal: m("accessInternal"),
  protected: m("accessProtected"),
  protectedInternal: m("accessProtectedInternal"),
  privateProtected: m("accessPrivateProtected"),
  private: m("accessPrivate"),
}));

/** How a member is reachable: its C# keywords in both languages, as the code says it ("protected internal"). */
export function accessWord(access: Access): string {
  return ACCESS_WORDS[access] ?? access;
}

/** What a member is named by: its kind in the format and, where the provider wrote one, the language's own word. */
export interface KindOfMember {
  kind: MemberKind;
  nativeKind?: string | undefined;
}

/**
 * The kind of a member where lists and chips show it: the language's own word where the provider wrote one ("function",
 * "constant", as written), else the short sign of the kind ("method", "ctor" / "Methode", "Konstr."). The one place
 * that decides it: a TS function never reads "method" here while its title says "function". C# has no such word.
 */
export function memberKindShort(member: KindOfMember): string {
  return member.nativeKind ?? MEMBER_KIND_SHORT[member.kind];
}

/**
 * The kind of a member as a sign in front of its name, the props of its `span`: `native` marks the language's own
 * word, which may be longer than the short signs a column of them is made for.
 */
export function memberKindMark(member: KindOfMember): { cls: string; text: string } {
  return { cls: member.nativeKind !== undefined ? "kind native" : "kind", text: memberKindShort(member) };
}

/**
 * The kind of a member written out, for titles: the language's own word where the provider wrote one, else "method" /
 * "Methode". `short` keeps the short English sign ("ctor"); German always writes the word out.
 */
export function memberKindText(member: KindOfMember, short = false): string {
  return member.nativeKind ?? (locale() === "de" ? memberKindWord(member.kind) : short ? MEMBER_KIND_SHORT[member.kind] : member.kind);
}

/**
 * What a member is, for titles: "public method" / "Methode · öffentlich". `short` keeps the short English sign of the
 * kind ("public ctor", the floors under the pointer); German always writes the word out.
 */
export function memberTitle(member: { access: Access } & KindOfMember, short = false): string {
  return m("memberTitle", { access: accessWord(member.access), kind: memberKindText(member, short) });
}

const OPERATORS: Record<string, string> = {
  op_Equality: "==",
  op_Inequality: "!=",
  op_Addition: "+",
  op_Subtraction: "-",
  op_Multiply: "*",
  op_Division: "/",
  op_Modulus: "%",
  op_LessThan: "<",
  op_GreaterThan: ">",
  op_LessThanOrEqual: "<=",
  op_GreaterThanOrEqual: ">=",
  op_Implicit: "implicit",
  op_Explicit: "explicit",
  op_UnaryNegation: "-",
  op_LogicalNot: "!",
};

/**
 * A member name the way it reads in C#: ".ctor" becomes the type name, "op_Equality" becomes "operator ==", "<Main>$"
 * "top-level statements".
 */
export function memberLabel(name: string, kind: MemberKind, typeName: string): string {
  const simple = typeName.replace(/<.*$/, "");
  if (name === ".ctor" || name === ".cctor") return simple;
  if (kind === "destructor" || name === "Finalize") return `~${simple}`;
  if (kind === "operator" && OPERATORS[name]) return `operator ${OPERATORS[name]}`;
  // A name the compiler made up (`<Main>$` of top-level statements) in words.
  return readableName(name);
}

// --- relations of the member being read ---------------------------------------------------------------------------

/** One entry of the relations bar: "InvoiceController.Post ×2". */
export interface RelationChip {
  relation: MemberRelation;
  /** Owner and name; only the name for a member of the same type. */
  label: string;
  /** "calls · 2× · method · uncertain". */
  title: string;
}

/** The relations of one group on one side: "Calls 4", "Used by 3". */
export interface RelationGroup {
  group: MemberRelationGroup;
  chips: RelationChip[];
  /** Those not shown, beyond `max` and beyond what the server sent. */
  more: number;
  /** All of the group: shown and not shown. */
  total: number;
}

export interface RelationsBar {
  /** Who calls, uses or subscribes to the member, one entry per group that has any, in `MEMBER_RELATION_GROUPS` order. */
  callers: RelationGroup[];
  /** What the member calls, uses or subscribes to, the same way. */
  callees: RelationGroup[];
}

/**
 * The bar for the member being read: who calls or uses it, what it calls or uses, calls and uses apart (a use is no
 * call), most frequent first, at most `max` of each group. A group without any is left out. Null when the model knows
 * no relations between members.
 */
export function relationsBar(r: MemberRelations | null, ownType: string, max = 6): RelationsBar | null {
  if (!r || !r.known) return null;
  const chip = (x: MemberRelation, incoming: boolean): RelationChip => {
    // A constructor reads "new Invoice"; other members carry their type unless it is the type being read.
    const ctor = x.kind === "constructor";
    const name = ctor ? `new ${x.owner}` : memberLabel(x.name, x.kind, x.owner);
    const full = ctor ? name : `${x.owner}.${name}`;
    const edge = memberRelationGroup(x.edge);
    const parts = [m(`${edge}${incoming ? "In" : "Out"}`, { member: full }), m("times", { count: x.count }), memberKindText(x)];
    if (x.uncertain) parts.push(uncertainText(x.uncertainReason));
    return { relation: x, label: `${x.type === ownType || ctor ? name : full}${x.count > 1 ? ` ×${x.count}` : ""}`, title: parts.join(" · ") };
  };
  const side = (list: readonly MemberRelation[], beyond: Partial<Record<MemberRelationGroup, number>>, incoming: boolean): RelationGroup[] =>
    MEMBER_RELATION_GROUPS.flatMap((group) => {
      const all = list.filter((x) => memberRelationGroup(x.edge) === group);
      const chips = all.slice(0, max).map((x) => chip(x, incoming));
      const more = Math.max(0, all.length - max) + (beyond[group] ?? 0);
      return chips.length + more > 0 ? [{ group, chips, more, total: chips.length + more }] : [];
    });
  return { callers: side(r.callers, r.moreByGroup.callers, true), callees: side(r.callees, r.moreByGroup.callees, false) };
}

/** The label of a group of the relations bar with its count: "Calls 4", "Used by 3" / "Ruft 4 auf", "Benutzt von 3". */
export function relationGroupLabel(g: Pick<RelationGroup, "group" | "total">, incoming: boolean): string {
  return m(`${g.group}Group${incoming ? "In" : "Out"}`, { count: g.total });
}

/** The label of a side of the relations bar without any: "Called or used by" / "Aufgerufen oder benutzt von". */
export function relationSideLabel(incoming: boolean): string {
  return m(incoming ? "noneGroupIn" : "noneGroupOut");
}

// --- reading position ------------------------------------------------------------------------------------------

/**
 * The line being read: a third down the visible part, where the eye rests when scrolling. `first` is the line
 * number of the first row of the text.
 */
export function readingLine(scrollTop: number, viewHeight: number, rowHeight: number, first: number, rows: number): number {
  if (rows <= 0 || rowHeight <= 0) return first;
  const row = Math.floor((scrollTop + viewHeight / 3) / rowHeight);
  return first + Math.max(0, Math.min(rows - 1, row));
}

/**
 * The line the head of the code panel names (path:line) and the editor link opens. While the text stands where the
 * panel put it (`opened` given) and the opened line is in view, that line: a short file cannot scroll far enough to
 * bring it a third down, and the reading line alone would name a line below the one opened (line 23 for a class
 * declared at line 8). Once the user scrolled (`opened` null), or the opened line is out of view, the reading line.
 */
export function shownLine(scrollTop: number, viewHeight: number, rowHeight: number, first: number, rows: number, opened: number | null): number {
  const reading = readingLine(scrollTop, viewHeight, rowHeight, first, rows);
  if (opened === null || rows <= 0 || rowHeight <= 0) return reading;
  const top = first + Math.floor(scrollTop / rowHeight);
  const bottom = Math.min(first + rows - 1, first + Math.floor((scrollTop + viewHeight) / rowHeight) - 1);
  return opened >= top && opened <= bottom ? opened : reading;
}

/**
 * The member being read. A highlighted member whose first line is in view is the one being read, even if the
 * reading line lies elsewhere: a short type cannot scroll far enough to bring it a third down, and a bar above the
 * text may take some of the room. Otherwise the member at the reading line.
 */
export function readingFloor(
  floors: readonly Floor[],
  line: number,
  highlight: { start: number; end: number } | null,
  visible: { first: number; last: number },
): Floor | null {
  if (highlight && highlight.start >= visible.first && highlight.start <= visible.last) {
    const marked = floorAt(floors, highlight.start);
    if (marked) return marked;
  }
  return floorAt(floors, line);
}

/** Row to scroll to so that `line` sits a third down the view. */
export function scrollTopFor(line: number, viewHeight: number, rowHeight: number, first: number): number {
  return Math.max(0, (line - first) * rowHeight - viewHeight / 3 + rowHeight / 2);
}

// --- search ----------------------------------------------------------------------------------------------------

export interface TextMatch {
  /** Row index into the lines of the text (not the line number). */
  row: number;
  from: number;
  to: number;
}

export const MATCH_LIMIT = 5000;

/** Matches of `query` in the lines. Smart case: a query with a capital letter matches case-sensitively. */
export function findMatches(lines: readonly string[], query: string, limit = MATCH_LIMIT): TextMatch[] {
  if (query === "") return [];
  const exact = query !== query.toLowerCase();
  const q = exact ? query : query.toLowerCase();
  const out: TextMatch[] = [];
  for (let row = 0; row < lines.length; row++) {
    const text = exact ? lines[row]! : lines[row]!.toLowerCase();
    for (let at = text.indexOf(q); at >= 0; at = text.indexOf(q, at + q.length)) {
      out.push({ row, from: at, to: at + q.length });
      if (out.length >= limit) return out;
    }
  }
  return out;
}

/** The match to go to from `current` (-1: none yet) in `step` direction; the first one from `row` on if none yet. */
export function stepMatch(matches: readonly TextMatch[], current: number, step: 1 | -1, row = 0): number {
  if (matches.length === 0) return -1;
  if (current < 0) {
    const k = matches.findIndex((m) => m.row >= row);
    return step === 1 ? (k < 0 ? 0 : k) : (k <= 0 ? matches.length - 1 : k - 1);
  }
  return (current + step + matches.length) % matches.length;
}

// --- drawing a line --------------------------------------------------------------------------------------------

/** One coloured run of a line, as the highlighter gives it. Colours are "#rrggbb" for the light and dark theme. */
export interface Token {
  text: string;
  light?: string;
  dark?: string;
  /** Bit 1 italic, 2 bold, 4 underline (Shiki's font style). */
  style?: number;
}

export interface Piece extends Token {
  mark?: "match" | "current";
}

/** Cuts the tokens of a line at the search matches, so a match can be drawn over the colours. */
export function markPieces(tokens: readonly Token[], marks: readonly { from: number; to: number; current: boolean }[]): Piece[] {
  if (marks.length === 0) return tokens.slice();
  const out: Piece[] = [];
  let at = 0;
  for (const t of tokens) {
    const end = at + t.text.length;
    let pos = at;
    for (const m of marks) {
      if (m.to <= pos || m.from >= end) continue;
      if (m.from > pos) out.push({ ...t, text: t.text.slice(pos - at, m.from - at) });
      const to = Math.min(end, m.to);
      out.push({ ...t, text: t.text.slice(Math.max(pos, m.from) - at, to - at), mark: m.current ? "current" : "match" });
      pos = to;
    }
    if (pos < end) out.push({ ...t, text: t.text.slice(pos - at) });
    at = end;
  }
  return out.filter((p) => p.text !== "");
}

// --- around the panel ------------------------------------------------------------------------------------------

/** "Shop.Billing.InvoiceService · file 2 of 3 · lines 1–313 of 320" */
export function codeTitle(source: SourceText, typeName: string | null, order?: readonly number[]): { title: string; detail: string } {
  const parts: string[] = [];
  // "file 1 of 31" counts in the order the tabs show the files (the main file first), when the panel knows it.
  const at = source.file !== undefined && order ? order.indexOf(source.file) : -1;
  if (source.files !== undefined && source.files > 1 && source.file !== undefined) parts.push(m("fileOf", { n: (at >= 0 ? at : source.file) + 1, files: source.files }));
  const rows = source.text === "" ? 0 : source.text.split("\n").length;
  const last = source.startLine + rows - 1;
  if (source.totalLines !== undefined && (source.startLine > 1 || last < source.totalLines)) {
    parts.push(m("linesOf", { from: source.startLine, to: last, total: source.totalLines }));
  }
  return { title: typeName ?? source.path, detail: parts.join(" · ") };
}

/**
 * What the code panel says in place of the text when the server has none (an `error` answering `source.request`).
 * `no-source`: the server's own sentence (why the source text is off, e.g. a model file outside its solution folder),
 * as it is; a file outside the solution folder or a missing file: a short sentence of the window (the server's message
 * names a path from the model); anything else with the server's words after "No source text".
 */
export function sourceProblemText(code: string, message: string): string {
  // The server's own words stay as they are: they come from the server, not from the window.
  if (code === "no-source") return message.trim() || m("noSourceForType");
  if (code === "forbidden-path") return m("forbiddenPath");
  if (code === "missing-file") return m("missingFile");
  if (code === "too-large") return m("tooLarge");
  return message.trim() ? m("noSourceBecause", { message: message.trim() }) : m("noSource");
}

/** "src/Billing/InvoiceService.cs:88" for the clipboard. */
export function locationText(path: string, line: number): string {
  return `${path}:${line}`;
}

/**
 * Link that opens the file at the line in VS Code (`vscode://file/<path>:<line>`). Other editors register
 * their own schemes; this one is the most common and harmless when nothing handles it.
 */
export function editorLink(fullPath: string, line: number): string {
  const p = fullPath.replace(/\\/g, "/");
  const encoded = encodeURI(p).replace(/#/g, "%23").replace(/\?/g, "%3F");
  return `vscode://file${p.startsWith("/") ? "" : "/"}${encoded}:${line}`;
}

export interface Rect {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

/**
 * The anchor line from the panel to the building: from the panel edge facing the
 * building, at the height of the building but inside the panel, to the building. Null when the building is
 * under the panel or off screen.
 */
export function anchorLine(panel: Rect, point: { x: number; y: number } | null, screen: { width: number; height: number }): { x1: number; y1: number; x2: number; y2: number } | null {
  if (!point) return null;
  const { x, y } = point;
  if (x < 0 || y < 0 || x > screen.width || y > screen.height) return null;
  if (x >= panel.left && x <= panel.right && y >= panel.top && y <= panel.bottom) return null;
  const inset = 12;
  const y1 = Math.max(panel.top + inset, Math.min(panel.bottom - inset, y));
  const x1 = x < panel.left ? panel.left : x > panel.right ? panel.right : (panel.left + panel.right) / 2;
  const y1edge = x >= panel.left && x <= panel.right ? (y < panel.top ? panel.top : panel.bottom) : y1;
  return { x1, y1: y1edge, x2: x, y2: y };
}

// --- facts of a member ---------------------------------------------------------------------------------------------

const f = messages("code.facts", {
  complexity: { en: "complexity {value}", de: "Komplexität {value}" },
  cognitive: { en: "cognitive {value}", de: "kognitiv {value}" },
  complexityTitle: {
    en: "Cyclomatic complexity (paths through the code) and cognitive complexity (how hard it is to read); – where it is not measured.",
    de: "Zyklomatische Komplexität (Pfade durch den Code) und kognitive Komplexität (wie schwer er zu lesen ist); – wo sie nicht gemessen ist.",
  },
  notKnown: { en: "–", de: "–" },
  testDirect: { en: "a test calls it", de: "ein Test ruft ihn auf" },
  testIndirect: { en: { one: "a test reaches it through {count} call", other: "a test reaches it through {count} calls" }, de: { one: "ein Test erreicht ihn über {count} Aufruf", other: "ein Test erreicht ihn über {count} Aufrufe" } },
  testIndirectBare: { en: "a test reaches it indirectly", de: "ein Test erreicht ihn indirekt" },
  testDispatch: { en: "{text} (through a virtual or interface call)", de: "{text} (über einen virtuellen oder Schnittstellenaufruf)" },
  testNone: { en: "no test reaches it", de: "kein Test erreicht ihn" },
  testUnknown: { en: "unclear whether a test reaches it", de: "unklar, ob ein Test ihn erreicht" },
  testUnknownWhy: { en: "unclear whether a test reaches it: {why}", de: "unklar, ob ein Test ihn erreicht: {why}" },
  testTitle: { en: "From recorded calls; no test was run.", de: "Aus aufgezeichneten Aufrufen; kein Test wurde ausgeführt." },
  overrides: { en: "Overrides", de: "Überschreibt" },
  implements: { en: "Implements", de: "Implementiert" },
  overriddenBy: { en: "Overridden by", de: "Überschrieben von" },
  implementedBy: { en: "Implemented by", de: "Implementiert von" },
  kinMore: { en: "+{count} more", de: moreTextDe("+{count} {weitere}", NOM_M) },
  livesWithType: { en: "used whenever its type is", de: "benutzt, wann immer sein Typ benutzt wird" },
  livesWithTypeTitle: {
    en: "An enum member, a constructor the compiler supplies or a primary constructor: its use is its type's.",
    de: "Ein Enum-Member, ein vom Compiler erzeugter Konstruktor oder ein primärer Konstruktor: Seine Benutzung ist die seines Typs.",
  },
  signObsolete: { en: "obsolete", de: "veraltet" },
  signObsoleteError: { en: "obsolete (error)", de: "veraltet (Fehler)" },
  signTasks: { en: { one: "{count} task comment", other: "{count} task comments" }, de: { one: "{count} Aufgabenkommentar", other: "{count} Aufgabenkommentare" } },
});

/** The facts a floor keeps from `TypeDetails.members` (only those the model gives). */
function factsOf(member: TypeDetails["members"][number]): { facts?: MemberDetailFacts } {
  const out: MemberDetailFacts = {};
  if (member.signature !== undefined) out.signature = member.signature;
  // A summary that only repeats the name says nothing the floor does not (`sameWords`).
  if (member.summary !== undefined && !sameWords(member.summary, member.name)) out.summary = member.summary;
  if (member.cognitive !== undefined) out.cognitive = member.cognitive;
  if (member.testReach !== undefined) out.testReach = member.testReach;
  if (member.overrides !== undefined) out.overrides = member.overrides;
  if (member.implements !== undefined) out.implements = member.implements;
  if (member.overriddenBy !== undefined) out.overriddenBy = member.overriddenBy;
  if (member.implementedBy !== undefined) out.implementedBy = member.implementedBy;
  if (member.kinMore !== undefined) out.kinMore = member.kinMore;
  if (member.signs !== undefined) out.signs = member.signs;
  if (member.livesWithType) out.livesWithType = true;
  // The kind by name, the tests that reach it, the entrance.
  if (member.returnsSemantic !== undefined) out.returnsSemantic = member.returnsSemantic;
  if (member.tests !== undefined) out.tests = member.tests;
  if (member.entrance !== undefined) out.entrance = member.entrance;
  // The measured coverage of its lines.
  if (member.coverage !== undefined) out.coverage = member.coverage;
  return Object.keys(out).length > 0 ? { facts: out } : {};
}

/** Kinds of members that have a body to measure: for them a complexity not measured reads "–" (an auto-property has none). */
const MEASURED_KINDS: ReadonlySet<MemberKind> = new Set(["method", "constructor", "operator", "destructor"]);

/**
 * "complexity 6 · cognitive 8", or "complexity –" for a member with a body whose complexity is not known (never 0).
 * Null for a field or event, and for a member without a known complexity of a model that gives none at all.
 */
export function complexityText(floor: Pick<Floor, "complexity" | "kind" | "facts">, measured = true): string | null {
  const cc = floor.complexity;
  const cog = floor.facts?.cognitive;
  if (cc === undefined && cog === undefined) return measured && MEASURED_KINDS.has(floor.kind) && !floor.facts?.livesWithType ? f("complexity", { value: f("notKnown") }) : null;
  const parts = [f("complexity", { value: cc === undefined ? f("notKnown") : String(cc) })];
  if (cog !== undefined) parts.push(f("cognitive", { value: String(cog) }));
  return parts.join(" · ");
}

export const complexityTitle = (): string => f("complexityTitle");

/** "a test calls it", "a test reaches it through 2 calls", "no test reaches it", "unclear …"; null when not judged. */
export function memberTestText(r: MemberTestReach | undefined): string | null {
  if (!r) return null;
  let text: string;
  switch (r.state) {
    case "direct":
      text = f("testDirect");
      break;
    case "indirect":
      text = r.depth !== undefined && r.depth > 0 ? f("testIndirect", { count: r.depth }) : f("testIndirectBare");
      break;
    case "none":
      text = f("testNone");
      break;
    case "unknown":
      text = r.why && r.why.length > 0 ? f("testUnknownWhy", { why: r.why.join("; ") }) : f("testUnknown");
      break;
    default:
      return null;
  }
  return r.viaDispatch ? f("testDispatch", { text }) : text;
}

export const memberTestTitle = (): string => f("testTitle");

/** The members a member overrides or implements, and those that override or implement it, with their headings. */
export function kinGroups(floor: Pick<Floor, "facts">): { label: string; refs: MemberRef[]; more?: string }[] {
  const x = floor.facts;
  if (!x) return [];
  const out: { label: string; refs: MemberRef[]; more?: string }[] = [];
  if (x.overrides?.length) out.push({ label: f("overrides"), refs: x.overrides });
  if (x.implements?.length) out.push({ label: f("implements"), refs: x.implements });
  if (x.overriddenBy?.length) out.push({ label: f("overriddenBy"), refs: x.overriddenBy });
  if (x.implementedBy?.length) out.push({ label: f("implementedBy"), refs: x.implementedBy });
  if (x.kinMore && out.length > 0) out[out.length - 1]!.more = f("kinMore", { count: x.kinMore });
  return out;
}

/** "InvoiceService.Issue", the name of the type left out for one of the same type. */
export function kinLabel(ref: MemberRef, ownType: string): string {
  const name = memberLabel(ref.name, ref.kind, ref.owner);
  return ref.type === ownType ? name : `${ref.owner}.${name}`;
}

/** The signs of a member in a few words: "obsolete (error) · 1 task comment"; null without any. */
export function memberSignsText(floor: Pick<Floor, "facts">): string | null {
  const s = floor.facts?.signs;
  if (!s) return null;
  const parts: string[] = [];
  if (s.obsolete) parts.push(s.obsolete === "error" ? f("signObsoleteError") : f("signObsolete"));
  if (s.tasks) parts.push(f("signTasks", { count: s.tasks }));
  return parts.length > 0 ? parts.join(" · ") : null;
}

/** "used whenever its type is" for an enum member or a constructor of the compiler; null otherwise. */
export function livesWithTypeText(floor: Pick<Floor, "facts">): { text: string; title: string } | null {
  return floor.facts?.livesWithType ? { text: f("livesWithType"), title: f("livesWithTypeTitle") } : null;
}

/**
 * What a member is, for its tooltip: the declaration as written where the model gives it, else "public method"; and
 * its summary on a line of its own.
 */
export function memberHeadline(floor: Pick<Floor, "access" | "kind" | "nativeKind" | "facts">): string {
  const head = floor.facts?.signature ?? memberTitle(floor);
  return floor.facts?.summary ? `${head}\n${floor.facts.summary}` : head;
}
