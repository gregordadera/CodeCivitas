/**
 * Source text for a generated model: C#-like files with usings, the namespace, every type with its braces and
 * every member at the lines the model gives it, plus a `.slnx` that lists the projects. With them a generated
 * model can be opened like a real solution, and the code panel, its member rail and the search have real text.
 *
 * The text only has to look plausible; it does not compile.
 */

import { noteLine, type Edge, type Member, type Model, type TypeNode } from "@codecivitas/core";

const BODY = [
  "var result = _repository.Find(id);",
  'if (result is null) throw new InvalidOperationException($"{nameof(id)} {id} not found");',
  "// Keep the order of the checks: the cheap ones first.",
  '_logger.LogInformation("Handled {Id} in {Ms} ms", id, watch.ElapsedMilliseconds);',
  "foreach (var item in result.Items) total += item.Price * item.Quantity;",
  "await _bus.PublishAsync(new Changed(id), cancellationToken);",
  "return total > 0 ? total : 0m;",
];

const KEYWORDS: Record<string, string> = { class: "class", interface: "interface", struct: "struct", enum: "enum", record: "record", delegate: "delegate" };

/** File path (relative, as in the model) → text. */
export function sampleSources(model: Model): Map<string, string> {
  const files = new Map<string, string[]>();
  const membersOf = new Map<string, Member[]>();
  for (const m of model.members ?? []) {
    const list = membersOf.get(m.type);
    if (list) list.push(m);
    else membersOf.set(m.type, [m]);
  }
  const types = new Map(model.types.map((t) => [t.id, t]));
  const members = new Map((model.members ?? []).map((m) => [m.id, m]));
  // The first lines of a method body call and use what the model says it calls and uses.
  const uses = new Map<string, string[]>();
  for (const e of model.memberEdges ?? []) {
    const from = members.get(e.from);
    const to = members.get(e.to);
    if (!from || !to) continue;
    const line = useLine(e, from, to, types.get(to.type));
    if (!line) continue;
    const list = uses.get(e.from);
    if (list) list.push(line);
    else uses.set(e.from, [line]);
  }
  for (const t of model.types) {
    t.files.forEach((f, fileIndex) => {
      let lines = files.get(f.path);
      if (!lines) {
        lines = [];
        files.set(f.path, lines);
        ["using System;", "using System.Collections.Generic;", "using System.Threading.Tasks;", "", `namespace ${t.ns || "Global"};`, ""].forEach((l, k) => put(lines!, k + 1, l));
      }
      writeType(lines, t, f, fileIndex, membersOf.get(t.id) ?? [], uses);
      // A code note of the model stands in the text as well, in the spelling the model names for its kind.
      for (const n of t.notes ?? []) {
        const example = model.analyses?.notes?.syntax[n.kind]?.example;
        if (n.form === "comment" && n.file === fileIndex && n.line !== undefined && n.text !== undefined && example) put(lines, n.line, noteLine(example, n.text));
      }
    });
  }
  const out = new Map<string, string>();
  for (const [path, lines] of files) out.set(path, lines.join("\n") + "\n");
  return out;
}

/** A `.slnx` listing the projects of the model in their solution folders. */
export function sampleSolution(model: Model): string {
  const byFolder = new Map<string, string[]>();
  for (const p of model.projects) {
    const folder = p.folder ?? "";
    const list = byFolder.get(folder) ?? [];
    list.push(`    <Project Path="${p.path}" />`);
    byFolder.set(folder, list);
  }
  const out = ["<Solution>"];
  for (const [folder, projects] of byFolder) {
    if (folder) out.push(`  <Folder Name="/${folder}/">`, ...projects, "  </Folder>");
    else out.push(...projects.map((l) => l.slice(2)));
  }
  out.push("</Solution>", "");
  return out.join("\n");
}

function put(lines: string[], line: number, text: string): void {
  while (lines.length < line) lines.push("");
  lines[line - 1] = text;
}

/** A line of C# for one member relation: `await _orderService.GetOrder(id, cancellationToken);` and the like. */
function useLine(e: Edge, from: Member, to: Member, toType: TypeNode | undefined): string | null {
  const simple = (toType?.name ?? "Other").replace(/<.*$/, "");
  const self = from.type === to.type;
  const target = self ? "" : `_${simple.charAt(0).toLowerCase()}${simple.slice(1)}.`;
  switch (to.kind) {
    case "constructor":
      return `var created = new ${simple}(_logger);`;
    case "method":
      return `await ${target}${to.name}(id, cancellationToken);`;
    case "operator":
      return `if (left == right) return 0m;`;
    case "indexer":
      return `var item = ${self ? "this" : target.slice(0, -1)}[0];`;
    case "field":
    case "property":
      return `total += ${target}${to.name}.Count;`;
    case "event":
      return `${target}${to.name} += OnChanged;`;
    default:
      return e.kind === "call" ? `${target}Run();` : null;
  }
}

function writeType(lines: string[], t: TypeNode, f: TypeNode["files"][number], fileIndex: number, members: Member[], uses: Map<string, string[]>): void {
  const indent = t.outer ? "    " : "";
  const head = `${indent}${t.access === "public" ? "public" : "internal"} ${(t.modifiers ?? []).filter((m) => m !== "readonly").join(" ")} ${KEYWORDS[t.kind] ?? "class"} ${t.name}`.replace(/ +/g, " ");
  put(lines, f.start, f.start === f.end ? `${head} { }` : head);
  if (f.end > f.start) {
    put(lines, f.start + 1, `${indent}{`);
    put(lines, f.end, `${indent}}`);
  }
  const inner = indent + "    ";
  const simple = t.name.replace(/<.*$/, "");
  for (const m of members) {
    if ((m.file ?? 0) !== fileIndex) continue;
    const vis = m.access === "public" ? "public" : "private";
    const long = m.end > m.start + 1;
    let sig: string;
    switch (m.kind) {
      case "field":
        sig = t.kind === "enum" ? `${m.name},` : `${vis} readonly List<${simple}> ${m.name} = new();`;
        break;
      case "property":
        sig = `${vis} string ${m.name} { get; set; } = "";`;
        break;
      case "event":
        sig = `${vis} event EventHandler? ${m.name};`;
        break;
      case "indexer":
        sig = `${vis} object this[int index] => _items[index];`;
        break;
      case "operator":
        sig = `public static bool operator ==(${simple} left, ${simple} right) => Equals(left, right);`;
        break;
      case "constructor":
        sig = `${vis} ${simple}(ILogger<${simple}> logger)${long ? "" : " => _logger = logger;"}`;
        break;
      default:
        sig = `${vis} async Task<decimal> ${m.name}(Guid id, CancellationToken cancellationToken = default)${long ? "" : " => await Task.FromResult(0m);"}`;
    }
    put(lines, m.start, inner + sig);
    if (long) {
      put(lines, m.start + 1, `${inner}{`);
      const calls = uses.get(m.id) ?? [];
      for (let line = m.start + 2; line < m.end; line++) put(lines, line, inner + "    " + (calls[line - m.start - 2] ?? BODY[(line + m.start * 3) % BODY.length]));
      put(lines, m.end, `${inner}}`);
    } else if (m.end === m.start + 1) put(lines, m.end, `${inner}    // ${m.name}`);
  }
}
