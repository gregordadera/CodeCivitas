// A small checker for the part of the Mermaid flowchart grammar that `mermaidFlowchart` writes, line by line, and a
// reader that gives back what the text says (nodes with their decoded labels and boxes, arrows, marked nodes). Mermaid
// itself is not in the repository; these rules follow its flowchart grammar for the forms used:
//
//   flowchart LR                       the first line
//   %% text                            a comment; never "%%{" (a directive)
//   subgraph ID["label"] … end         a box, nested, balanced
//   ID["label"] | ID[["label"]] | ID("label")   a node, declared once
//   ID --> ID | ID -.-> ID, with |words| after the arrow   an arrow between declared nodes, outside every box
//   classDef name prop:value,…         a style
//   class ID,ID name                   nodes marked with a defined style
//
// IDs are ASCII letters, digits and `_`, start with a letter, are no keyword and are unique among nodes and boxes.
// A label holds no `"` and no character that Mermaid or HTML would read; every `#` starts an entity code `#name;`.
// And no line may match the pattern with which Mermaid shortens style lines (`style.*:\S*#.*;`).

const ID = "[A-Za-z][A-Za-z0-9_]*";
const LABEL = '"([^"]*)"';
const KEYWORDS = new Set(["end", "subgraph", "graph", "flowchart", "direction", "class", "classdef", "click", "style", "linkstyle", "default", "call", "href"]);

export interface ReadNode {
  label: string;
  shape: "type" | "group" | "more";
  boxes: string[];
}
export interface ReadDiagram {
  nodes: Map<string, ReadNode>;
  boxes: Map<string, string>;
  arrows: { from: string; to: string; words: string; dotted: boolean }[];
  marked: string[];
  comments: string[];
}

const ENTITY_TEXT: Record<string, string> = { quot: '"', amp: "&", lt: "<", gt: ">" };
export function decodeLabel(label: string): string {
  return label.replace(/#(\w+);/g, (_, name: string) => (/^\d+$/.test(name) ? String.fromCharCode(Number(name)) : (ENTITY_TEXT[name] ?? `#${name};`)));
}

function labelProblems(label: string, where: string): string[] {
  const out: string[] = [];
  if (/[<>&`|[\]{}()]/.test(label)) out.push(`${where}: raw special character in label ${label}`);
  if (/[\u0000-\u001f]/.test(label)) out.push(`${where}: control character in label`);
  const rest = label.replace(/#\w+;/g, "");
  if (rest.includes("#")) out.push(`${where}: '#' that starts no entity code in ${label}`);
  for (const m of label.matchAll(/#(\w+);/g)) if (!/^\d+$/.test(m[1]!) && !(m[1]! in ENTITY_TEXT)) out.push(`${where}: unknown entity #${m[1]};`);
  return out;
}

/** Problems of a text by the rules above; empty when it is valid. */
export function checkMermaid(text: string): string[] {
  const problems: string[] = [];
  const read = readLines(text, problems);
  if (!read) return problems;
  return problems;
}

/** What the text says; throws with the problems if it breaks a rule. */
export function readMermaid(text: string): ReadDiagram {
  const problems: string[] = [];
  const read = readLines(text, problems);
  if (problems.length > 0 || !read) throw new Error(`invalid Mermaid:\n${problems.join("\n")}\n---\n${text}`);
  return read;
}

function readLines(text: string, problems: string[]): ReadDiagram | null {
  if (!text.endsWith("\n")) problems.push("the text does not end with a line break");
  const lines = text.split("\n");
  if (lines[lines.length - 1] === "") lines.pop();
  if (lines[0] !== "flowchart LR" && lines[0] !== "flowchart TD") {
    problems.push(`first line is not a flowchart: ${lines[0]}`);
    return null;
  }
  const out: ReadDiagram = { nodes: new Map(), boxes: new Map(), arrows: [], marked: [], comments: [] };
  const ids = new Set<string>();
  const styles = new Set<string>();
  const stack: string[] = [];
  const claim = (id: string, where: string) => {
    if (KEYWORDS.has(id.toLowerCase())) problems.push(`${where}: ID ${id} is a keyword`);
    if (ids.has(id.toLowerCase())) problems.push(`${where}: ID ${id} given twice`);
    ids.add(id.toLowerCase());
  };
  const patterns = {
    box: new RegExp(`^subgraph (${ID})\\[${LABEL}\\]$`),
    node: new RegExp(`^(${ID})(?:\\[${LABEL}\\]|\\[\\[${LABEL}\\]\\]|\\(${LABEL}\\))$`),
    arrow: new RegExp(`^(${ID}) (-->|-\\.->)(?:\\|([a-z]+(?:, [a-z]+)*)\\|)? (${ID})$`),
    classDef: /^classDef ([A-Za-z][A-Za-z0-9_]*) ([a-z-]+:[^\s,;]+(?:,[a-z-]+:[^\s,;]+)*)$/,
    cls: new RegExp(`^class (${ID}(?:,${ID})*) ([A-Za-z][A-Za-z0-9_]*)$`),
  };
  let arrowsBegan = false;
  lines.slice(1).forEach((raw, k) => {
    const where = `line ${k + 2}`;
    if (/style.*:\S*#.*;/.test(raw)) problems.push(`${where}: Mermaid would shorten this line as a style line`);
    if (/[\r\t]/.test(raw)) problems.push(`${where}: tab or carriage return`);
    const line = raw.trim();
    if (line === "") return problems.push(`${where}: empty line`);
    if (line.startsWith("%%")) {
      if (line.startsWith("%%{")) problems.push(`${where}: a directive, not a comment`);
      out.comments.push(line.slice(2).trim());
      return;
    }
    let m: RegExpMatchArray | null;
    if ((m = line.match(patterns.box))) {
      if (arrowsBegan) problems.push(`${where}: box after the arrows`);
      claim(m[1]!, where);
      problems.push(...labelProblems(m[2]!, where));
      out.boxes.set(m[1]!, decodeLabel(m[2]!));
      stack.push(decodeLabel(m[2]!));
      return;
    }
    if (line === "end") {
      if (stack.length === 0) problems.push(`${where}: end without a box`);
      stack.pop();
      return;
    }
    if ((m = line.match(patterns.arrow))) {
      arrowsBegan = true;
      if (stack.length > 0) problems.push(`${where}: arrow inside a box`);
      for (const id of [m[1]!, m[4]!]) if (!out.nodes.has(id)) problems.push(`${where}: arrow to an undeclared node ${id}`);
      out.arrows.push({ from: m[1]!, to: m[4]!, words: m[3] ?? "", dotted: m[2] === "-.->" });
      return;
    }
    if ((m = line.match(patterns.node))) {
      if (arrowsBegan) problems.push(`${where}: node after the arrows`);
      claim(m[1]!, where);
      const label = m[2] ?? m[3] ?? m[4]!;
      problems.push(...labelProblems(label, where));
      out.nodes.set(m[1]!, { label: decodeLabel(label), shape: m[2] !== undefined ? "type" : m[3] !== undefined ? "group" : "more", boxes: [...stack] });
      return;
    }
    if ((m = line.match(patterns.classDef))) {
      styles.add(m[1]!);
      return;
    }
    if ((m = line.match(patterns.cls))) {
      if (!styles.has(m[2]!)) problems.push(`${where}: class ${m[2]} not defined`);
      for (const id of m[1]!.split(",")) {
        if (!out.nodes.has(id)) problems.push(`${where}: class for an undeclared node ${id}`);
        out.marked.push(id);
      }
      return;
    }
    problems.push(`${where}: not in the grammar: ${line}`);
  });
  if (stack.length > 0) problems.push(`${stack.length} box(es) not closed`);
  return out;
}
