#!/usr/bin/env node
/**
 * A reference provider: a small program that analyses code and writes a CodeCivitas model (codecivitas.model/0.1).
 *
 * It is here to be read. It shows, in one file and without any dependency, everything a provider has to get right:
 * stable IDs, one type per definition, relations aggregated per (from, to, kind), member relations in both forms,
 * honest metrics (absent where not measured), the counts, the revision, an atomic write, and the short answer of
 * `export_model`. It knows nothing of AICB, Roslyn or .NET: it reads a small subset of JavaScript, by lines.
 *
 *   node provider.mjs <folder> --out <file> [--include members,memberEdges,memberEdgesCompact,httpCalls] [--at <ISO time>]
 *
 * The subset it reads (enough for the sample beside it, not a JavaScript parser):
 *   - a project is a folder below <folder>/packages with a package.json; its code lies in src/
 *   - top-level declarations start in column 0 and are exported: `export class`, `export function`, `export const`;
 *     a class or function ends at the next line that is just `}`
 *   - members of a class are indented by two spaces and end at the next line that is just `  }`; a field is one line
 *   - names come into a file by `import { A, B } from "./relative/file.js";`
 *
 * How JavaScript is laid onto the model:
 *   - package            -> project (language "javascript")
 *   - folder below src/  -> namespace, joined with dots, below the project's name
 *   - class              -> type of kind "class"
 *   - the functions and constants of a file -> one type of kind "class" with nativeKind "module", static members
 *   - `new X(...)`, `X.f(...)`, `f(...)` -> a "call" relation; `extends X` -> "inherit";
 *     any other mention of X -> "use"; `@param {X}` on a constructor -> "inject"
 *   - `fetch(address, { method: "POST" })` -> an entry of the analysis `httpCalls`: an address the code calls
 * Calls on a value (`book.describe()`) are not resolved: this program does not know the types of values, and the model
 * says so in `warnings` instead of guessing.
 */

import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname, join, posix, relative, resolve } from "node:path";

const MODEL_SCHEMA = "codecivitas.model/0.1";
const PROVIDER = "reference-provider";
const VERSION = "0.1.0";
/** The parts this provider can deliver beside projects, types and relations. A part it does not know is refused. */
const PARTS = ["members", "memberEdges", "memberEdgesCompact", "httpCalls"];

function fail(message, code = 2) {
  process.stderr.write(`${message}\n`);
  process.exit(code);
}

// ---------------------------------------------------------------------------------------------------------------
// The call

const args = process.argv.slice(2);
const option = (name) => {
  const i = args.indexOf(name);
  if (i < 0) return undefined;
  const value = args[i + 1];
  if (value === undefined) fail(`${name} needs a value.`);
  args.splice(i, 2);
  return value;
};
const out = option("--out");
const includeText = option("--include");
const at = option("--at") ?? new Date().toISOString();
const rootArg = args[0];
if (!rootArg || !out || args.length !== 1) fail("Usage: node provider.mjs <folder> --out <file> [--include members,memberEdges,memberEdgesCompact,httpCalls] [--at <ISO time>]");

const include = new Set(includeText ? includeText.split(",").map((p) => p.trim()).filter(Boolean) : []);
const unknown = [...include].filter((p) => !PARTS.includes(p));
// The contract's words for a part a provider does not know: the caller reads the names after the colon and asks again without them.
if (unknown.length > 0) fail(`Unknown include value(s): ${unknown.join(", ")}`);
// Relations between members need the members.
if (include.has("memberEdges") || include.has("memberEdgesCompact")) include.add("members");

const root = resolve(rootArg);
const packagesDir = join(root, "packages");
if (!existsSync(packagesDir)) fail(`No packages folder in ${rootArg}.`, 1);

// ---------------------------------------------------------------------------------------------------------------
// Reading the code

/** Paths in a model are relative to the analysed folder, with forward slashes: a model names no machine. */
const rel = (path) => relative(root, path).split("\\").join("/");

function filesBelow(dir) {
  const found = [];
  for (const entry of readdirSync(dir, { withFileTypes: true }).sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0))) {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) found.push(...filesBelow(path));
    else if (entry.name.endsWith(".js")) found.push(path);
  }
  return found;
}

/**
 * The code of some lines without comments and without the text of strings, so that a word in a sentence is not taken
 * for a name. The expressions inside `${...}` of a template stay.
 */
function codeOnly(text) {
  let result = "";
  let i = 0;
  const skipString = (quote) => {
    i++;
    while (i < text.length && text[i] !== quote) i += text[i] === "\\" ? 2 : 1;
    i++;
  };
  const template = () => {
    i++;
    while (i < text.length && text[i] !== "`") {
      if (text[i] === "\\") i += 2;
      else if (text[i] === "$" && text[i + 1] === "{") {
        i += 2;
        let depth = 1;
        let inner = "";
        while (i < text.length && depth > 0) {
          if (text[i] === "{") depth++;
          else if (text[i] === "}") depth--;
          if (depth > 0) inner += text[i];
          i++;
        }
        result += ` ${codeOnly(inner)} `;
      } else i++;
    }
    i++;
  };
  while (i < text.length) {
    const c = text[i];
    if (c === "/" && text[i + 1] === "/") while (i < text.length && text[i] !== "\n") i++;
    else if (c === "/" && text[i + 1] === "*") {
      i = text.indexOf("*/", i + 2);
      i = i < 0 ? text.length : i + 2;
    } else if (c === '"' || c === "'") skipString(c);
    else if (c === "`") template();
    else {
      result += c;
      i++;
    }
  }
  return result;
}

/** Cyclomatic complexity as this provider measures it: one, plus one per branch (if, loops, case, catch, &&, ||, ??, ?:). */
function complexityOf(code) {
  return 1 + (code.match(/\b(if|for|while|case|catch)\b|&&|\|\||\?\?|\?(?![.?])/g) ?? []).length;
}

/** The `@param {Type}` types of the doc comment that ends right above a line. */
function docTypesAbove(lines, index) {
  if (index === 0 || !lines[index - 1].trim().endsWith("*/")) return [];
  const types = [];
  for (let i = index - 1; i >= 0; i--) {
    for (const m of lines[i].matchAll(/@param\s+\{(\w+)\}/g)) types.push(m[1]);
    if (lines[i].includes("/**")) break;
  }
  return types;
}

/** What one file declares: its imports, its classes and what stands at its top level beside them. */
function readFile(path) {
  const text = readFileSync(path, "utf8").replace(/\r\n/g, "\n");
  const lines = text.split("\n");
  const imports = new Map();
  const classes = [];
  const functions = [];
  // The last line of a block that starts at `from`: the next line that is exactly the closing brace at this depth.
  const endOf = (from, closing) => {
    for (let i = from; i < lines.length; i++) if (lines[i] === closing) return i;
    return lines.length - 1;
  };
  const body = (from, to) => codeOnly(lines.slice(from, to + 1).join("\n"));
  const linesOfCode = (from, to) => codeOnly(lines.slice(from, to + 1).join("\n")).split("\n").filter((l) => l.trim() !== "").length;

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    let m;
    if ((m = /^import\s+\{([^}]+)\}\s+from\s+"(\.[^"]+)";/.exec(line))) {
      for (const name of m[1].split(",").map((n) => n.trim()).filter(Boolean)) imports.set(name, resolve(dirname(path), m[2]));
    } else if ((m = /^export class (\w+)(?: extends (\w+))? \{$/.exec(line))) {
      const end = endOf(i, "}");
      const type = { name: m[1], base: m[2] ?? null, start: i, end, members: [], loc: linesOfCode(i, end) };
      for (let j = i + 1; j < end; j++) {
        const member = lines[j];
        let k;
        if ((k = /^ {2}(static )?(async )?(get |set )?(#?\w+)\(([^)]*)\) \{$/.exec(member))) {
          const last = endOf(j, "  }");
          const isConstructor = k[4] === "constructor";
          type.members.push({
            name: k[4],
            kind: isConstructor ? "constructor" : k[3] ? "property" : "method",
            nativeKind: k[3] ? `${k[3].trim()}ter` : undefined,
            parameters: k[5].split(",").map((p) => p.trim()).filter(Boolean),
            isStatic: k[1] !== undefined,
            access: k[4].startsWith("#") ? "private" : "public",
            start: j,
            end: last,
            signature: member.trim().slice(0, -2),
            code: body(j, last),
            docTypes: docTypesAbove(lines, j),
          });
          j = last;
        } else if ((k = /^ {2}(static )?(#?\w+)(?: = .*)?;$/.exec(member))) {
          type.members.push({ name: k[2], kind: "field", isStatic: k[1] !== undefined, access: k[2].startsWith("#") ? "private" : "public", start: j, end: j, signature: member.trim().slice(0, -1), code: body(j, j), docTypes: [] });
        }
      }
      classes.push(type);
      i = end;
    } else if ((m = /^export function (\w+)\(([^)]*)\) \{$/.exec(line))) {
      const end = endOf(i, "}");
      functions.push({ name: m[1], kind: "method", nativeKind: "function", parameters: m[2].split(",").map((p) => p.trim()).filter(Boolean), isStatic: true, access: "public", start: i, end, signature: line.slice("export ".length, -2), code: body(i, end), docTypes: docTypesAbove(lines, i) });
      i = end;
    } else if ((m = /^export const (\w+) = .*;$/.exec(line))) {
      functions.push({ name: m[1], kind: "field", nativeKind: "constant", isStatic: true, isConstant: true, access: "public", start: i, end: i, signature: line.slice("export ".length, -1), code: body(i, i), docTypes: [] });
    }
  }
  return { path, text, lines, imports, classes, functions, linesOfCode };
}

// ---------------------------------------------------------------------------------------------------------------
// Projects, types and members

const warnings = [];
const projects = [];
const types = [];
const members = [];
/** For every file: the names it declares, as the things of the model they became. */
const declared = new Map();
const sources = [];

for (const entry of readdirSync(packagesDir, { withFileTypes: true }).sort((a, b) => (a.name < b.name ? -1 : 1))) {
  const manifest = join(packagesDir, entry.name, "package.json");
  if (!entry.isDirectory() || !existsSync(manifest)) continue;
  const name = JSON.parse(readFileSync(manifest, "utf8")).name ?? entry.name;
  const src = join(packagesDir, entry.name, "src");
  // IDs: chosen by the provider, the same in every run for the same code. Never an ID that starts with "~".
  const project = { id: `p:${name}`, name, path: rel(manifest), folder: "packages", isTest: name.endsWith("-tests"), analyzed: existsSync(src), language: "javascript" };
  projects.push(project);
  if (!project.analyzed) {
    // A project that could not be analysed stays in the model, without types, and the model says why.
    warnings.push(`${name}: no src folder, the project has no types in this model`);
    continue;
  }
  for (const path of filesBelow(src)) {
    const file = readFile(path);
    sources.push(file);
    const names = new Map();
    declared.set(path, names);
    const folder = posix.dirname(rel(path).slice(rel(src).length + 1));
    const ns = folder === "." ? name : `${name}.${folder.split("/").join(".")}`;
    const addType = (typeName, parts) => {
      const qualifiedName = `${ns}.${typeName}`;
      const type = { id: `t:${name}|${qualifiedName}`, project: project.id, ns, name: typeName, qualifiedName, ...parts };
      types.push(type);
      return type;
    };
    const addMembers = (type, list) => {
      const own = [];
      for (const m of list) {
        // The parameters are part of the ID: two members of one name must not share an ID.
        const key = m.kind === "field" ? m.name : `${m.name}(${(m.parameters ?? []).join(",")})`;
        const member = {
          id: `m:${name}|${type.qualifiedName}.${key}`,
          type: type.id,
          name: m.name,
          kind: m.kind,
          ...(m.nativeKind ? { nativeKind: m.nativeKind } : {}),
          access: m.access,
          ...(m.isStatic ? { modifiers: m.isConstant ? ["static", "readonly"] : ["static"] } : {}),
          file: 0,
          // Lines count from 1.
          start: m.start + 1,
          end: m.end + 1,
          loc: file.linesOfCode(m.start, m.end),
          // A field has no code to measure: the number is left out, never written as 0.
          ...(m.kind === "field" ? {} : { complexity: complexityOf(m.code) }),
          signature: m.signature,
        };
        own.push({ ...m, member, typeId: type.id });
      }
      return own;
    };
    for (const c of file.classes) {
      const type = addType(c.name, { kind: "class", access: "public", outer: null, generated: false, files: [{ path: rel(path), start: c.start + 1, end: c.end + 1 }] });
      const own = addMembers(type, c.members);
      const methods = own.filter((m) => m.kind !== "field");
      type.metrics = { loc: c.loc, members: own.length, methods: methods.length, complexity: methods.reduce((n, m) => n + m.member.complexity, 0) };
      names.set(c.name, { type, base: c.base, members: own });
    }
    if (file.functions.length > 0) {
      // JavaScript has code outside classes, the model has none outside types: the functions of a file become one type.
      const start = Math.min(...file.functions.map((f) => f.start));
      const end = Math.max(...file.functions.map((f) => f.end));
      const moduleName = posix.basename(rel(path), ".js");
      const type = addType(moduleName, { kind: "class", nativeKind: "module", access: "public", modifiers: ["static"], outer: null, generated: false, files: [{ path: rel(path), start: start + 1, end: end + 1 }] });
      const own = addMembers(type, file.functions);
      const methods = own.filter((m) => m.kind !== "field");
      type.metrics = { loc: own.reduce((n, m) => n + m.member.loc, 0), members: own.length, methods: methods.length, complexity: methods.reduce((n, m) => n + m.member.complexity, 0) };
      for (const m of own) names.set(m.name, { type, member: m });
      names.set(`module:${moduleName}`, { type, members: own });
    }
  }
}

// ---------------------------------------------------------------------------------------------------------------
// Relations

/** Relations are counted per (from, to, kind): one entry however often the code says it, with the number of places. */
class Relations {
  byKey = new Map();
  add(from, to, kind) {
    const key = `${from}\n${to}\n${kind}`;
    const known = this.byKey.get(key);
    if (known) known.count++;
    else this.byKey.set(key, { from, to, kind, count: 1 });
  }
  sorted() {
    const order = (a, b) => (a < b ? -1 : a > b ? 1 : 0);
    return [...this.byKey.values()].sort((a, b) => order(a.from, b.from) || order(a.to, b.to) || order(a.kind, b.kind));
  }
}
const typeEdges = new Relations();
const memberEdges = new Relations();
let unresolvedCalls = 0;

const mentions = (code, pattern) => (code.match(pattern) ?? []).length;
const word = (name) => name.replace(/[$#]/g, "\\$&");

for (const file of sources) {
  const own = declared.get(file.path);
  // What a name means in this file: what it declares itself, and what it imports.
  const scope = new Map([...own].filter(([name]) => !name.startsWith("module:")));
  for (const [name, from] of file.imports) {
    const target = declared.get(from)?.get(name);
    if (target) scope.set(name, target);
    else warnings.push(`${rel(file.path)}: import ${name} leads to nothing this provider read`);
  }
  const holders = [...own.values()].filter((d) => d.members);
  for (const holder of holders) {
    const from = holder.type.id;
    // A relation of a type to itself is none: only relations between two types are written.
    const relate = (to, kind, fromMember, toMember) => {
      if (to !== from) typeEdges.add(from, to, kind);
      if (fromMember && toMember) memberEdges.add(fromMember.id, toMember.id, kind === "call" ? "call" : "use");
    };
    if (holder.base) {
      const base = scope.get(holder.base);
      if (base?.members) relate(base.type.id, "inherit");
    }
    for (const m of holder.members) {
      for (const [name, target] of scope) {
        const n = word(name);
        const all = mentions(m.code, new RegExp(`(?<![.\\w$#])${n}(?![\\w$])`, "g"));
        if (target.member) {
          // A function or constant of a module.
          if (target.member.member.id === m.member.id) continue;
          const calls = mentions(m.code, new RegExp(`(?<![.\\w$#])${n}\\(`, "g"));
          for (let i = 0; i < calls; i++) relate(target.type.id, "call", m.member, target.member.member);
          for (let i = calls; i < all; i++) relate(target.type.id, "use", m.member, target.member.member);
        } else {
          // A class: created, called statically, or only named.
          const created = mentions(m.code, new RegExp(`\\bnew ${n}\\(`, "g"));
          const constructor = target.members.find((x) => x.kind === "constructor");
          for (let i = 0; i < created; i++) relate(target.type.id, "call", m.member, constructor?.member);
          let statics = 0;
          for (const s of m.code.matchAll(new RegExp(`(?<![.\\w$#])${n}\\.(\\w+)\\(`, "g"))) {
            statics++;
            relate(target.type.id, "call", m.member, target.members.find((x) => x.isStatic && x.name === s[1])?.member);
          }
          for (let i = created + statics; i < all; i++) relate(target.type.id, "use");
        }
      }
      // The doc comment names types the code cannot: handed to a constructor they are injected, elsewhere used.
      for (const typeName of m.docTypes) {
        const target = scope.get(typeName);
        if (target?.members) relate(target.type.id, m.kind === "constructor" ? "inject" : "use");
      }
      // Inside its own type a member reaches the others through `this`.
      for (const t of m.code.matchAll(/\bthis\.(#?\w+)(\()?/g)) {
        const other = holder.members.find((x) => x.name === t[1] && x.member.id !== m.member.id);
        if (other) memberEdges.add(m.member.id, other.member.id, t[2] && other.kind !== "field" ? "call" : "use");
      }
      // Calls on a value, `book.describe()`: whose method that is depends on the type of the value. Not known here.
      unresolvedCalls += mentions(m.code, /(?<!\bthis)\.(\w+)\(/g) - mentions(m.code, new RegExp(`\\b(${[...scope.keys()].map(word).join("|") || "-"})\\.\\w+\\(`, "g"));
    }
  }
}
if (unresolvedCalls > 0) warnings.push(`${unresolvedCalls} calls on values are not in the model: this provider does not know the types of values, so who is called there is not known (not: nobody)`);

// ---------------------------------------------------------------------------------------------------------------
// Outgoing HTTP calls (the optional part "httpCalls")

/** One argument of a call, from `at` on: its text and where it ends (at the comma or the closing bracket of the call). */
function argumentAt(text, at) {
  let i = at;
  let depth = 0;
  while (i < text.length) {
    const c = text[i];
    if (c === '"' || c === "'" || c === "`") {
      // A string or a template is passed over as a whole: a comma or a bracket inside it ends nothing.
      i++;
      while (i < text.length && text[i] !== c) i += text[i] === "\\" ? 2 : 1;
    } else if (c === "(" || c === "[" || c === "{") depth++;
    else if (c === ")" || c === "]" || c === "}") {
      if (depth === 0) break;
      depth--;
    } else if (c === "," && depth === 0) break;
    i++;
  }
  return { text: text.slice(at, i).trim(), end: i };
}

/**
 * The places where the code sends an HTTP request. This provider knows one way to do that, `fetch(...)`, and reads a
 * call whose arguments stand on one line. It writes what the code says and nothing more:
 *   - what is constant goes to `verb` and `path`; a placeholder stays as the code writes it (`/api/books/${title}`),
 *     it is not rewritten to the notation of any server
 *   - what is not constant goes to `verbExpression` or `pathExpression`, as source text; never both forms at once
 *   - `fetch(address)` without options sends GET: the default of the interface counts as constant
 * Which service answers is not its business. No provider knows the other side: a reader that holds the model of the
 * service (its `analyses.routes`) and this one derives the link.
 */
function httpCalls(withMemberIds) {
  const items = [];
  let skipped = 0;
  for (const file of sources) {
    for (const holder of [...declared.get(file.path).values()].filter((d) => d.members)) {
      for (const m of holder.members) {
        for (let n = m.start; n <= m.end; n++) {
          // Asked of the code alone, so that the word in a comment or in a text is no call.
          if (!/(?<![.\w$#])fetch\(/.test(codeOnly(file.lines[n]))) continue;
          const line = file.lines[n];
          const open = line.search(/(?<![.\w$#])fetch\(/) + "fetch(".length;
          const address = argumentAt(line, open);
          if (address.text === "" || address.end >= line.length) {
            // The call goes on in the next line: counted, not read.
            skipped++;
            continue;
          }
          const options = line[address.end] === "," ? argumentAt(line, address.end + 1).text : null;
          const item = { client: "fetch" };
          if (options === null || (options.startsWith("{") && !/\bmethod\b/.test(codeOnly(options)))) item.verb = "GET";
          else {
            const method = /\bmethod:\s*(?:"(\w+)"|'(\w+)'|([^,}]+))/.exec(options);
            const constant = method?.[1] ?? method?.[2];
            if (constant) item.verb = constant.toUpperCase();
            else if (method) item.verbExpression = method[3].trim();
            // Options handed over as a value (`fetch(address, options)`): the method is not known, so neither field is written.
          }
          // One string or one template, as a whole: its text is the address. Anything else (a name, a sum) is an expression.
          if (/^(["'`])(?:\\.|(?!\1).)*\1$/.test(address.text)) item.path = address.text.slice(1, -1);
          else item.pathExpression = address.text;
          // A reference names only what the file holds: without the part "members" there is no member to point to.
          if (withMemberIds) item.member = m.member.id;
          item.type = holder.type.id;
          item.file = rel(file.path);
          item.line = n + 1;
          items.push(item);
        }
      }
    }
  }
  return {
    version: 1,
    // All calls, also those that were only counted.
    total: items.length + skipped,
    byClient: items.length + skipped > 0 ? { fetch: items.length + skipped } : {},
    meaning: "One entry per place in the code that sends an HTTP request with fetch.",
    items,
    // What this analysis cannot know belongs into the model, so that "no entry" is not read as "no call".
    limits: [
      "Only calls of fetch are seen. A request sent another way (XMLHttpRequest, a library) is not in the list.",
      "A call whose arguments span several lines is counted in total, not listed.",
      "An address that is handed in as a value is written as pathExpression: where it leads is not known.",
    ],
  };
}

// ---------------------------------------------------------------------------------------------------------------
// The model

types.sort((a, b) => (a.id < b.id ? -1 : 1));
const memberList = [];
for (const type of types) {
  const holder = [...declared.values()].flatMap((names) => [...names.values()]).find((d) => d.members && d.type === type);
  memberList.push(...holder.members.map((m) => m.member));
}
const edges = typeEdges.sorted();
const betweenMembers = memberEdges.sorted();

// The revision names the analysed state: the same code gives the same revision, any change another.
const hash = createHash("sha256");
for (const file of sources) hash.update(rel(file.path)).update("\0").update(file.text).update("\0");
const revision = `r1:${hash.digest("hex").slice(0, 16)}`;

const withMembers = include.has("members");
const withLong = include.has("memberEdges");
const withCompact = include.has("memberEdgesCompact");
const withHttpCalls = include.has("httpCalls");
const counts = {
  projects: projects.length,
  types: types.length,
  members: withMembers ? memberList.length : 0,
  edges: edges.length,
  memberEdges: withLong || withCompact ? betweenMembers.length : 0,
};
const parts = PARTS.filter((p) => include.has(p));

const model = {
  schema: MODEL_SCHEMA,
  source: { provider: PROVIDER, providerVersion: VERSION, solution: rootArg.split("\\").join("/"), revision, counts, analyzedAt: at, parts },
  projects,
  types,
  ...(withMembers ? { members: memberList } : {}),
  edges,
  ...(withLong ? { memberEdges: betweenMembers } : {}),
  ...(withCompact ? { memberEdgesCompact: compact(betweenMembers, memberList) } : {}),
  // An analysis that was not asked for is left out, not written empty: absent means "nobody looked".
  ...(withHttpCalls ? { analyses: { httpCalls: httpCalls(withMembers) } } : {}),
  ...(warnings.length > 0 ? { warnings } : {}),
};

/**
 * The relations between members as rows of numbers: [from, to, kind, count], `from` and `to` as positions in
 * `members`, `kind` as a position in `kinds`. The same relations as the long form, in a fraction of the bytes.
 */
function compact(relations, list) {
  const position = new Map(list.map((m, i) => [m.id, i]));
  const kinds = [...new Set(relations.map((r) => r.kind))].sort();
  const rows = relations.map((r) => [position.get(r.from), position.get(r.to), kinds.indexOf(r.kind), r.count]);
  rows.sort((a, b) => a[0] - b[0] || a[1] - b[1] || a[2] - b[2]);
  return { kinds, rows };
}

// Written beside the target first and then renamed: a reader never sees half a file.
const target = resolve(out);
mkdirSync(dirname(target), { recursive: true });
const temporary = `${target}.${process.pid}.tmp`;
writeFileSync(temporary, `${JSON.stringify(model, null, 2)}\n`);
renameSync(temporary, target);

// The answer of export_model: short, because an agent reads it. The model itself is in the file.
process.stdout.write(`${JSON.stringify({ outputPath: target.split("\\").join("/"), schema: MODEL_SCHEMA, revision, counts, warnings, parts })}\n`);
