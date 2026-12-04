/**
 * How a row of the panel Structure looks, the way Visual Studio's Solution Explorer draws it:
 * which small symbol stands before the name, which mark of access lies over it, and how a member reads, written from
 * its declaration as `Mix(ColorMixRequest) : ColorMixResult`. Without DOM, tested in Node; the symbols themselves are
 * in `structure-icons.ts`.
 *
 * The declaration comes as the provider wrote it (`MemberDetailFacts.signature`, "public ColorMixResult
 * Mix(ColorMixRequest request)"). It is read with a small tokenizer, never evaluated: attributes, modifiers, parameter
 * names, default values, constraints and bodies fall away; generic arguments, arrays, nullable marks, tuples and
 * `params`/`ref`/`out`/`in` stay. What cannot be read leaves the name alone (`Name()` for a method).
 */

import type { Access, MemberKind, TypeKind } from "@codecivitas/core";
import { Roof } from "@codecivitas/core";
import { memberLabel } from "./code.js";
import type { TreeEntry } from "./structure-tree.js";

/** Symbols of a type, by its kind; `type` when the kind is not known. */
export type TypeIcon = "class" | "interface" | "enum" | "struct" | "record" | "delegate" | "type";
/** Symbols of a member. */
export type MemberIcon = "method" | "constructor" | "operator" | "property" | "field" | "event" | "constant" | "enumValue";
/** Symbols of the places above the types. */
export type PlaceIcon = "solution" | "folder" | "folderOpen" | "project" | "namespace" | "csharp" | "markup" | "file";
export type IconId = TypeIcon | MemberIcon | PlaceIcon;
/** The small mark over a symbol: who may use it. Public has none. */
export type AccessMark = "private" | "protected" | "internal";

export const TYPE_ICONS: readonly TypeIcon[] = ["class", "interface", "enum", "struct", "record", "delegate", "type"];
export const MEMBER_ICONS: readonly MemberIcon[] = ["method", "constructor", "operator", "property", "field", "event", "constant", "enumValue"];
export const PLACE_ICONS: readonly PlaceIcon[] = ["solution", "folder", "folderOpen", "project", "namespace", "csharp", "markup", "file"];
export const ACCESS_MARKS: readonly AccessMark[] = ["private", "protected", "internal"];

/**
 * The mark of an access level. `protected internal` and `private protected` take the mark of protected: both are
 * reached through derived types, which is what the mark says.
 */
export function accessMark(access: Access | null | undefined): AccessMark | null {
  switch (access) {
    case "private":
      return "private";
    case "protected":
    case "protectedInternal":
    case "privateProtected":
      return "protected";
    case "internal":
      return "internal";
    default:
      return null;
  }
}

/** The symbol of a type kind. */
export function typeIcon(kind: TypeKind | null | undefined): TypeIcon {
  switch (kind) {
    case "class":
    case "interface":
    case "enum":
    case "struct":
    case "record":
    case "delegate":
      return kind;
    case "recordStruct":
      return "struct";
    default:
      return "type";
  }
}

/**
 * The kind of a type as far as its roof tells (the city package has no kind of its own): the gable roof is shared by
 * structs and records, so it says only "a type". A null for a roof the window does not know.
 */
export function typeKindOfRoof(roof: number | null | undefined): TypeKind | null {
  switch (roof) {
    case Roof.Flat:
      return "class";
    case Roof.Truss:
      return "interface";
    case Roof.Kiosk:
      return "enum";
    case Roof.Other:
      return "delegate";
    default:
      return null;
  }
}

const MARKUP = /\.(xaml|axaml|razor|cshtml|vbhtml|aspx|ascx|master|html?)$/i;
const CSHARP = /\.(cs|csx)$/i;

/** The symbol of a file by its name and its flags (`FileTreeFlag` 2: markup). */
export function fileIcon(name: string, flags: number | undefined): PlaceIcon {
  if (CSHARP.test(name)) return "csharp";
  if ((flags ?? 0) & 2 || MARKUP.test(name)) return "markup";
  return "file";
}

/**
 * The symbol of a row. `open`: the entry shows its children (an open folder). `type`: the symbol of a type entry,
 * which the window knows from the details or the roof; a member carries its own (`entry.member.icon`).
 */
export function entryIcon(entry: Pick<TreeEntry, "kind" | "label" | "flags" | "member">, open: boolean, type?: TypeIcon | null): IconId {
  switch (entry.kind) {
    case "land":
      return "solution";
    case "region":
    case "folder":
      return open ? "folderOpen" : "folder";
    case "city":
      return "project";
    case "district":
      return "namespace";
    case "file":
      return fileIcon(entry.label, entry.flags);
    case "building":
      return type ?? "type";
    case "member":
      return entry.member?.icon ?? memberIcon({ name: entry.label, kind: entry.member?.kind ?? "method" });
  }
}

// --- members as Visual Studio writes them ---------------------------------------------------------------------

/** What is read of a member: its name, its kind, the declaration as written, and whether its use is its type's. */
export interface MemberInput {
  name: string;
  kind: MemberKind;
  signature?: string | undefined;
  livesWithType?: true | undefined;
}

export interface MemberLook {
  /** `Mix(ColorMixRequest) : ColorMixResult`, `_sessions : ISessionRepository`, `Green`. */
  text: string;
  icon: MemberIcon;
  /** The declaration could be read; false: the text is the name alone. */
  read: boolean;
}

/** The symbol of a member; a constant and an enum value are told by the declaration and the kind of the type. */
export function memberIcon(member: MemberInput, typeKind?: TypeKind | null, isConst = false): MemberIcon {
  switch (member.kind) {
    case "method":
    case "destructor":
      return "method";
    case "constructor":
      return "constructor";
    case "operator":
      return "operator";
    case "property":
    case "indexer":
      return "property";
    case "event":
      return "event";
    case "field":
      if (typeKind === "enum" || (member.livesWithType && typeKind == null)) return "enumValue";
      return isConst ? "constant" : "field";
  }
}

type Token = { t: "word"; v: string } | { t: "group"; open: "(" | "[" | "{"; inner: string } | { t: "punct"; v: string } | { t: "string"; v: string };

const MODIFIERS = new Set([
  "public",
  "private",
  "protected",
  "internal",
  "static",
  "readonly",
  "virtual",
  "override",
  "abstract",
  "sealed",
  "async",
  "extern",
  "unsafe",
  "new",
  "partial",
  "volatile",
  "required",
  "file",
  "fixed",
  "const",
  "event",
  "implicit",
  "explicit",
  "delegate",
]);
const PARAM_MODIFIERS = new Set(["this", "params", "ref", "out", "in", "scoped", "readonly"]);
const CLOSE: Record<string, string> = { "(": ")", "[": "]", "{": "}", "<": ">" };
const OPERATOR_CHARS = "+-*/%&|^!~<>=?:";

const isIdentStart = (c: string) => /[\p{L}_@]/u.test(c);
const isIdentChar = (c: string) => /[\p{L}\p{N}_@]/u.test(c);

/** The end (exclusive) of a group that opens at `at`, or -1 when it does not close. Strings and chars are skipped. */
function groupEnd(s: string, at: number): number {
  const stack: string[] = [CLOSE[s[at]!]!];
  for (let i = at + 1; i < s.length; i++) {
    const c = s[i]!;
    if (c === '"' || c === "'") {
      i = quoteEnd(s, i) - 1;
      continue;
    }
    if (c === "(" || c === "[" || c === "{") stack.push(CLOSE[c]!);
    else if (c === ")" || c === "]" || c === "}") {
      if (stack.pop() !== c) return -1;
      if (stack.length === 0) return i + 1;
    }
  }
  return -1;
}

/** The end (exclusive) of a string or char literal at `at` (verbatim and interpolated strings as plain ones). */
function quoteEnd(s: string, at: number): number {
  const q = s[at]!;
  // `@"…"`, `$@"…"` and `@$"…"`: no escapes, a doubled quote is one.
  const verbatim = (at > 0 && s[at - 1] === "@") || (at > 1 && s[at - 1] === "$" && s[at - 2] === "@");
  for (let i = at + 1; i < s.length; i++) {
    const c = s[i]!;
    if (!verbatim && c === "\\") {
      i++;
      continue;
    }
    if (c === q) {
      if (verbatim && s[i + 1] === q) {
        i++;
        continue;
      }
      return i + 1;
    }
  }
  return s.length;
}

/** The end of generic arguments at `at` ('<'), or -1 when what follows is no list of types (a comparison). */
function genericEnd(s: string, at: number): number {
  let depth = 0;
  for (let i = at; i < s.length; i++) {
    const c = s[i]!;
    if (c === "<") depth++;
    else if (c === ">") {
      depth--;
      if (depth === 0) return i + 1;
    } else if (c === "(" || c === "[") {
      const end = groupEnd(s, i);
      if (end < 0) return -1;
      i = end - 1;
    } else if (!/[\p{L}\p{N}_@\s,.?*:]/u.test(c)) return -1;
  }
  return -1;
}

/** The tokens of a declaration at the top level; null when a bracket does not close. */
function tokenize(s: string): Token[] | null {
  const out: Token[] = [];
  let i = 0;
  while (i < s.length) {
    const c = s[i]!;
    if (/\s/.test(c)) {
      i++;
      continue;
    }
    if (c === '"' || c === "'" || ((c === "@" || c === "$") && (s[i + 1] === '"' || (s[i + 1] === "@" || s[i + 1] === "$") && s[i + 2] === '"'))) {
      let q = i;
      while (s[q] !== '"' && s[q] !== "'") q++;
      const end = quoteEnd(s, q);
      out.push({ t: "string", v: s.slice(i, end) });
      i = end;
      continue;
    }
    if (isIdentStart(c) || /\d/.test(c)) {
      let j = i;
      const word = () => {
        while (j < s.length && (isIdentChar(s[j]!) || s[j] === "." || (s[j] === ":" && s[j + 1] === ":") || (s[j] === ":" && s[j - 1] === ":"))) j++;
      };
      word();
      let v = s.slice(i, j);
      const plain = isOperatorWord(v) || v === "this" || v.endsWith(".this") || /^\d/.test(v);
      // What belongs to a type name: generic arguments, a nested name after them, array ranks, `?` and `*`.
      while (!plain && j < s.length) {
        const n = s[j]!;
        if (n === "<") {
          const end = genericEnd(s, j);
          if (end < 0) break;
          v += s.slice(j, end);
          j = end;
          if (s[j] === ".") {
            const from = j;
            j++;
            word();
            v += s.slice(from, j);
          }
        } else if (n === "[") {
          const end = groupEnd(s, j);
          if (end < 0 || !/^\[[\s,]*\]$/.test(s.slice(j, end))) break;
          v += s.slice(j, end);
          j = end;
        } else if (n === "?" || n === "*") {
          // `a ? b : c` never stands in a declaration's head; a `?` right after a name is nullable.
          v += n;
          j++;
        } else break;
      }
      out.push({ t: "word", v });
      i = j;
      continue;
    }
    if (c === "(" || c === "[" || c === "{") {
      const end = groupEnd(s, i);
      if (end < 0) return null;
      // A tuple type with an array rank, `?` or `*` after it (`(int, string)[]`): one type, written as a word.
      if (c === "(") {
        let j = end;
        for (;;) {
          if (s[j] === "?" || s[j] === "*") j++;
          else if (s[j] === "[") {
            const close = groupEnd(s, j);
            if (close < 0 || !/^\[[\s,]*\]$/.test(s.slice(j, close))) break;
            j = close;
          } else break;
        }
        if (j > end) {
          out.push({ t: "word", v: s.slice(i, j) });
          i = j;
          continue;
        }
      }
      out.push({ t: "group", open: c, inner: s.slice(i + 1, end - 1) });
      i = end;
      continue;
    }
    if (c === ")" || c === "]" || c === "}") return null;
    if (c === "," || c === ";") {
      out.push({ t: "punct", v: c });
      i++;
      continue;
    }
    if (c === "=" && s[i + 1] === ">") {
      out.push({ t: "punct", v: "=>" });
      i += 2;
      continue;
    }
    if (OPERATOR_CHARS.includes(c)) {
      let j = i + 1;
      while (j < s.length && OPERATOR_CHARS.includes(s[j]!) && !(s[j] === "=" && s[j + 1] === ">")) j++;
      out.push({ t: "punct", v: s.slice(i, j) });
      i = j;
      continue;
    }
    // Anything else (a stray character): kept as punctuation, so nothing is lost silently.
    out.push({ t: "punct", v: c });
    i++;
  }
  return out;
}

/** Spaces as C# writes them: one after a comma, none inside brackets. */
function tidy(s: string): string {
  return s
    .replace(/\s+/g, " ")
    .replace(/\s*,\s*/g, ", ")
    .replace(/([(<[])\s+/g, "$1")
    .replace(/\s+([)>\]])/g, "$1")
    .replace(/\s*\?/g, "?")
    .replace(/\[[ ,]*\]/g, (x) => `[${x.replace(/[^,]/g, "")}]`)
    .trim();
}

function tokenText(k: Token): string {
  if (k.t === "group") return tidy(`${k.open}${k.inner}${CLOSE[k.open]}`);
  return k.t === "word" ? tidy(k.v) : k.v;
}

/** A type written by tokens: "ref readonly int", "(int, string)", "Task<IReadOnlyList<Invoice>>". */
function typeText(tokens: readonly Token[]): string {
  return tokens.map(tokenText).join(" ");
}

/** The tokens without attributes (`[Obsolete]`, `[return: NotNull]`), which stand as groups of their own. */
function withoutAttributes(tokens: readonly Token[]): Token[] {
  return tokens.filter((k) => !(k.t === "group" && k.open === "["));
}

/** Leading modifiers fall away; once the type began, a word like `readonly` belongs to it (`ref readonly int`). */
function stripModifiers(tokens: readonly Token[], set: ReadonlySet<string>): { rest: Token[]; mods: Set<string> } {
  const mods = new Set<string>();
  let at = 0;
  while (at < tokens.length) {
    const k = tokens[at]!;
    if (k.t !== "word" || !set.has(k.v)) break;
    mods.add(k.v);
    at++;
  }
  return { rest: tokens.slice(at), mods };
}

/** Splits tokens at top-level commas. */
function splitCommas(tokens: readonly Token[]): Token[][] {
  const out: Token[][] = [[]];
  for (const k of tokens) {
    if (k.t === "punct" && k.v === ",") out.push([]);
    else out[out.length - 1]!.push(k);
  }
  return out;
}

/**
 * One parameter as Visual Studio lists it: its modifiers and its type, without name, attributes and default value.
 * `Mixer(int)` (a primary constructor) lists the type alone: one word is the type.
 */
function paramText(tokens: readonly Token[]): string | null {
  let list = withoutAttributes(tokens);
  const eq = list.findIndex((k) => k.t === "punct" && k.v.startsWith("=") && k.v !== "=>");
  if (eq >= 0) list = list.slice(0, eq);
  const mods: string[] = [];
  let at = 0;
  while (at < list.length) {
    const k = list[at]!;
    if (k.t !== "word" || !PARAM_MODIFIERS.has(k.v)) break;
    // `scoped` says nothing a reader of the list needs; `readonly` only follows `ref`.
    if (k.v !== "scoped") mods.push(k.v);
    at++;
  }
  const rest = list.slice(at);
  if (rest.length === 0) return mods.length > 0 ? null : "";
  const last = rest[rest.length - 1]!;
  const type = rest.length >= 2 && last.t === "word" && !last.v.includes("<") && !last.v.includes("[") ? rest.slice(0, -1) : rest;
  if (type.some((k) => k.t === "string")) return null;
  return [...mods, typeText(type)].join(" ");
}

function paramsText(inner: string): string | null {
  const tokens = tokenize(inner);
  if (!tokens) return null;
  if (tokens.length === 0) return "";
  const out: string[] = [];
  for (const p of splitCommas(tokens)) {
    const t = paramText(p);
    if (t === null || t === "") return null;
    out.push(t);
  }
  return out.join(", ");
}

/** Comments and line breaks out; the declaration on one line. */
function clean(signature: string): string {
  // Comments out, but not what only looks like one inside a string ("http://", "/*").
  let out = "";
  for (let i = 0; i < signature.length; i++) {
    const c = signature[i]!;
    if (c === '"' || c === "'") {
      const end = quoteEnd(signature, i);
      out += signature.slice(i, end);
      i = end - 1;
    } else if (c === "/" && signature[i + 1] === "/") {
      const nl = signature.indexOf("\n", i);
      out += " ";
      i = nl < 0 ? signature.length : nl;
    } else if (c === "/" && signature[i + 1] === "*") {
      const close = signature.indexOf("*/", i + 2);
      out += " ";
      i = close < 0 ? signature.length : close + 1;
    } else out += c;
  }
  return out.replace(/\s+/g, " ").trim();
}

/** `operator`, or an operator of an interface implemented explicitly (`IAdditionOperators<…>.operator`). */
function isOperatorWord(v: string): boolean {
  return v === "operator" || v.endsWith(".operator");
}

/** Keywords that name a type and never a member: a "name" like these is a declaration that lost its name. */
const TYPE_KEYWORDS = new Set(["void", "bool", "byte", "sbyte", "char", "decimal", "double", "float", "int", "uint", "long", "ulong", "short", "ushort", "object", "string", "nint", "nuint", "dynamic"]);

const isPunct = (k: Token | undefined, v?: string): boolean => k !== undefined && k.t === "punct" && (v === undefined || k.v === v);
const isWord = (k: Token | undefined): k is { t: "word"; v: string } => k !== undefined && k.t === "word";

/** Where the head of a declaration ends: a body, an initializer, an expression body, the end of a statement. */
function headEnd(tokens: readonly Token[], from = 0): number {
  for (let i = from; i < tokens.length; i++) {
    const k = tokens[i]!;
    if (k.t === "group" && k.open === "{") return i;
    if (k.t === "punct" && (k.v === "=>" || k.v === ";" || k.v === "," || k.v === "=")) return i;
  }
  return tokens.length;
}

/** A method, constructor, destructor or operator: `Name(params) : Return`. */
function readCallable(tokens: Token[], kind: MemberKind): string | null {
  // The parameter list: the first round group right after a name (a tuple return type has no name before it).
  let p = -1;
  for (let i = 1; i < tokens.length; i++) {
    const k = tokens[i]!;
    if (k.t !== "group" || k.open !== "(") continue;
    const before = tokens[i - 1]!;
    // `implicit operator (int, int)(Point p)`: the group right after `operator` is the tuple it converts to.
    if (isWord(before) && isOperatorWord(before.v)) continue;
    if (isWord(before) && !MODIFIERS.has(before.v)) {
      p = i;
      break;
    }
    // `operator +(`, `operator checked +(`, `operator (int, int)(`.
    if ((before.t === "punct" || before.t === "group") && tokens.slice(Math.max(0, i - 3), i - 1).some((t) => isWord(t) && isOperatorWord(t.v))) {
      p = i;
      break;
    }
  }
  if (p < 0) return null;
  const params = paramsText((tokens[p] as { inner: string }).inner);
  if (params === null) return null;
  const head = withoutAttributes(tokens.slice(0, p));
  const op = head.findIndex((k) => isWord(k) && isOperatorWord(k.v));
  let name: string;
  let before: Token[];
  if (op >= 0) {
    const conversion = head.slice(0, op).find((k) => isWord(k) && (k.v === "implicit" || k.v === "explicit")) as { v: string } | undefined;
    const after = head.slice(op + 1);
    if (after.length === 0) return null;
    const symbol = after.map(tokenText).join(" ");
    if (conversion) return `${conversion.v} operator ${symbol}(${params})`;
    // An operator of an interface implemented explicitly keeps the interface: `IAdditionOperators<…>.operator +`.
    const word = tidy((head[op] as { v: string }).v);
    name = `${word.slice(0, word.length - "operator".length)}operator ${symbol}`;
    before = head.slice(0, op);
  } else {
    const last = head[head.length - 1];
    if (!isWord(last) || TYPE_KEYWORDS.has(last.v)) return null;
    name = tidy(last.v);
    before = head.slice(0, -1);
    if (isPunct(before[before.length - 1], "~")) {
      name = `~${name}`;
      before = before.slice(0, -1);
    }
  }
  const { rest } = stripModifiers(before, MODIFIERS);
  if (rest.some((k) => k.t === "string" || (k.t === "punct" && k.v !== "~"))) return null;
  const ret = kind === "constructor" || kind === "destructor" || name.startsWith("~") ? "" : typeText(rest);
  return ret === "" ? `${name}(${params})` : `${name}(${params}) : ${ret}`;
}

/** An indexer: `this[int] : string`. */
function readIndexer(tokens: Token[]): string | null {
  const at = tokens.findIndex((k, i) => isWord(k) && (k.v === "this" || k.v.endsWith(".this")) && tokens[i + 1]?.t === "group" && (tokens[i + 1] as { open: string }).open === "[");
  if (at < 0) return null;
  const params = paramsText((tokens[at + 1] as { inner: string }).inner);
  if (params === null) return null;
  const { rest } = stripModifiers(withoutAttributes(tokens.slice(0, at)), MODIFIERS);
  const name = tidy((tokens[at] as { v: string }).v);
  return rest.length > 0 ? `${name}[${params}] : ${typeText(rest)}` : `${name}[${params}]`;
}

/** A field, property, event or constant: `Name : Type`. `name`: the member's own name among several declarators. */
function readValue(tokens: Token[], ownName: string): { text: string; isConst: boolean } | null {
  const list = withoutAttributes(tokens);
  const end = headEnd(list);
  const head = list.slice(0, end);
  const { rest, mods } = stripModifiers(head, MODIFIERS);
  // `int a = F(1, 2), b = 3;`: the declarators after the first (a top-level comma, initializers before it or not);
  // the member's own name is taken where it stands. Commas inside an initializer's brackets are inside a group.
  const first = rest[rest.length - 1];
  if (!(isWord(first) && first.v === ownName)) {
    for (let i = end + 1; i < list.length; i++) {
      const k = list[i]!;
      if (isWord(k) && k.v === ownName && isPunct(list[i - 1], ",")) {
        const typeOnly = rest.slice(0, -1);
        return typeOnly.length > 0 ? { text: `${ownName} : ${typeText(typeOnly)}`, isConst: mods.has("const") } : null;
      }
      if (isPunct(k, ";")) break;
    }
  }
  const last = rest[rest.length - 1];
  // `fixed char buf[16]`: the size stands after the name.
  const nameAt = last?.t === "group" && last.open === "[" ? rest.length - 2 : rest.length - 1;
  const name = rest[nameAt];
  if (!isWord(name)) return null;
  const type = rest.slice(0, nameAt);
  if (type.some((k) => k.t === "string" || k.t === "punct")) return null;
  const isConst = mods.has("const");
  return type.length > 0 ? { text: `${tidy(name.v)} : ${typeText(type)}`, isConst } : { text: tidy(name.v), isConst };
}

/** The name alone, as Visual Studio shows a member it cannot type: `Name()` for a method. */
export function memberNameText(member: MemberInput, typeName: string): string {
  const name = memberLabel(member.name, member.kind, typeName);
  const callable = member.kind === "method" || member.kind === "constructor" || member.kind === "destructor" || member.kind === "operator";
  if (member.kind === "indexer") return "this[]";
  // A name in words (`<Main>$`: "top-level statements") takes no parentheses.
  return callable && !(/\s/.test(name) && !name.startsWith("operator ")) ? `${name}()` : name;
}

/**
 * A member as Visual Studio's Solution Explorer writes it, from its declaration: `Mix(ColorMixRequest) :
 * ColorMixResult`, `_sessions : ISessionRepository`, `AutoSaveService(ISessionRepository, ISessionPersistenceService)`,
 * `this[int] : string`, `operator +(Money, Money) : Money`, `Green` (an enum value). `typeName`: the simple name of the
 * declaring type; `typeKind`: its kind, when known (an enum's fields are its values).
 */
export function memberLook(member: MemberInput, typeName: string, typeKind?: TypeKind | null): MemberLook {
  const fallback = (isConst = false): MemberLook => ({ text: memberNameText(member, typeName), icon: memberIcon(member, typeKind, isConst), read: false });
  const raw = member.signature ? clean(member.signature) : "";
  if (raw === "") return fallback();
  const tokens = tokenize(raw);
  if (!tokens || tokens.length === 0) return fallback();
  const icon = memberIcon(member, typeKind);
  if (icon === "enumValue") {
    // "Green = 2", "[Obsolete] Green": the name, as Visual Studio lists an enum's values.
    const first = withoutAttributes(tokens)[0];
    return isWord(first) && /^[\p{L}_@][\p{L}\p{N}_]*$/u.test(first.v) ? { text: first.v, icon, read: true } : fallback();
  }
  switch (member.kind) {
    case "method":
    case "constructor":
    case "destructor":
    case "operator": {
      const text = readCallable(tokens, member.kind);
      return text === null ? fallback() : { text, icon, read: true };
    }
    case "indexer": {
      const text = readIndexer(tokens);
      return text === null ? fallback() : { text, icon, read: true };
    }
    case "property":
    case "field":
    case "event": {
      const v = readValue(tokens, member.name);
      if (v === null) return fallback();
      return { text: v.text, icon: memberIcon(member, typeKind, v.isConst), read: true };
    }
  }
}
