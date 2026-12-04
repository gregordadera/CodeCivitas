/**
 * The Markdown of a provider's explanation, shown safely: it is foreign text, so it becomes blocks
 * first (`parseMarkdown`, pure) and elements whose words are set with `textContent` only. No HTML of it is ever
 * interpreted, links stay text and images are not loaded. What it cannot place stays a line of text.
 *
 * `explain_symbol` of AICB writes a comment line, sections in `<NAME>` tags and legends in `<…_LEGEND>`: the comment
 * becomes a small note, a section a small heading, a legend a fold. Long comments are written for agents (what was cut,
 * which call shows more) and run to thousands of characters: they go together into one closed fold after the content.
 */

import { h } from "./dom.js";

export type Inline = { text: string; style?: "code" | "strong" };
export type Block =
  | { kind: "heading"; level: 1 | 2 | 3; text: string }
  | { kind: "note"; text: string }
  | { kind: "paragraph"; lines: Inline[][] }
  | { kind: "list"; items: { depth: number; parts: Inline[] }[] }
  | { kind: "code"; text: string }
  | { kind: "legend"; title: string; blocks: Block[] };

/** A comment longer than this is an agent's note: folded after the content. */
export const MARKDOWN_NOTE_MAX = 160;

/** Lines read at most; the rest is left out with a note. */
export const MARKDOWN_LINES_MAX = 4000;

const TAG = /^<(\/?)([A-Z][A-Z0-9_]*)(?:\s[^<>]*)?>$/;

/** `code` and **strong**; everything else as written. */
export function parseInline(text: string): Inline[] {
  const out: Inline[] = [];
  const re = /`([^`]+)`|\*\*([^*]+)\*\*/g;
  let last = 0;
  for (let m = re.exec(text); m; m = re.exec(text)) {
    if (m.index > last) out.push({ text: text.slice(last, m.index) });
    out.push(m[1] !== undefined ? { text: m[1], style: "code" } : { text: m[2]!, style: "strong" });
    last = m.index + m[0].length;
  }
  if (last < text.length) out.push({ text: text.slice(last) });
  return out;
}

const tagWords = (name: string) => name.replace(/_/g, " ").toLowerCase().replace(/^./, (c) => c.toUpperCase());

export function parseMarkdown(markdown: string): { blocks: Block[]; cut: boolean } {
  const all = markdown.replace(/\r\n?/g, "\n").split("\n");
  const cut = all.length > MARKDOWN_LINES_MAX;
  const lines = cut ? all.slice(0, MARKDOWN_LINES_MAX) : all;
  const blocks: Block[] = [];
  let legend: Extract<Block, { kind: "legend" }> | null = null;
  let legendTag = "";
  let paragraph: Inline[][] | null = null;
  let list: Extract<Block, { kind: "list" }> | null = null;
  let table: string[] | null = null;
  const into = () => (legend ? legend.blocks : blocks);
  const flush = () => {
    if (paragraph) into().push({ kind: "paragraph", lines: paragraph });
    if (list) into().push(list);
    if (table) into().push({ kind: "code", text: table.join("\n") });
    paragraph = null;
    list = null;
    table = null;
  };
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!;
    const t = line.trim();
    if (t.startsWith("```")) {
      flush();
      const code: string[] = [];
      while (++i < lines.length && !lines[i]!.trim().startsWith("```")) code.push(lines[i]!);
      into().push({ kind: "code", text: code.join("\n") });
      continue;
    }
    if (t === "") {
      flush();
      continue;
    }
    if (t.startsWith("<!--")) {
      // A comment, on one line or several; one that never closes stays text.
      let end = i;
      while (end < lines.length && !lines[end]!.includes("-->")) end++;
      if (end < lines.length && lines[end]!.trim().endsWith("-->")) {
        flush();
        const text = lines.slice(i, end + 1).join("\n").trim().slice(4, -3).trim();
        if (text) into().push({ kind: "note", text });
        i = end;
        continue;
      }
    }
    const tag = TAG.exec(t);
    if (tag) {
      flush();
      const [, close, name] = tag as unknown as [string, string, string];
      if (close) {
        if (legend && name === legendTag) {
          blocks.push(legend);
          legend = null;
        }
      } else if (name.endsWith("_LEGEND") && !legend) {
        legend = { kind: "legend", title: tagWords(name), blocks: [] };
        legendTag = name;
      } else into().push({ kind: "heading", level: 3, text: tagWords(name) });
      continue;
    }
    const head = /^(#{1,6})\s+(.*)$/.exec(t);
    if (head) {
      flush();
      into().push({ kind: "heading", level: Math.min(3, head[1]!.length) as 1 | 2 | 3, text: head[2]! });
      continue;
    }
    if (t.startsWith("|")) {
      if (!table) flush();
      (table ??= []).push(t);
      continue;
    }
    const item = /^(\s*)(?:[-*+]|\d{1,4}\.)\s+(.*)$/.exec(line);
    if (item) {
      if (!list) {
        flush();
        list = { kind: "list", items: [] };
      }
      list.items.push({ depth: Math.min(3, Math.floor(item[1]!.length / 2)), parts: parseInline(item[2]!) });
      continue;
    }
    if (list || table) flush();
    (paragraph ??= []).push(parseInline(t));
  }
  flush();
  if (legend) blocks.push(legend);
  return { blocks, cut };
}

function inline(doc: Document, parts: readonly Inline[]): Node[] {
  return parts.map((p) => (p.style ? h(doc, p.style === "code" ? "code" : "strong", { text: p.text }) : doc.createTextNode(p.text)));
}

function renderBlock(doc: Document, b: Block): HTMLElement {
  switch (b.kind) {
    case "heading":
      return h(doc, b.level === 1 ? "h3" : b.level === 2 ? "h4" : "h5", {}, ...inline(doc, parseInline(b.text)));
    case "note":
      return h(doc, "p", { cls: "md-note muted", text: b.text });
    case "paragraph": {
      const p = h(doc, "p");
      b.lines.forEach((l, k) => {
        if (k > 0) p.append(h(doc, "br"));
        p.append(...inline(doc, l));
      });
      return p;
    }
    case "list": {
      const ul = h(doc, "ul");
      for (const item of b.items) {
        const li = h(doc, "li", {}, ...inline(doc, item.parts));
        if (item.depth > 0) li.style.marginLeft = `${item.depth * 14}px`;
        ul.append(li);
      }
      return ul;
    }
    case "code":
      return h(doc, "pre", { text: b.text });
    case "legend": {
      const fold = h(doc, "details", { cls: "md-legend" }, h(doc, "summary", { text: b.title }));
      for (const x of b.blocks) fold.append(renderBlock(doc, x));
      return fold;
    }
  }
}

/** The long top-level comments moved into one fold at the end, so the content comes first. */
export function foldLongNotes(blocks: readonly Block[], title: string): Block[] {
  const long = (b: Block) => b.kind === "note" && b.text.length > MARKDOWN_NOTE_MAX;
  const notes = blocks.filter(long);
  if (notes.length === 0) return [...blocks];
  return [...blocks.filter((b) => !long(b)), { kind: "legend", title, blocks: notes }];
}

/** The explanation as elements; `cutText` is said where it had more lines than are read, `notesTitle` heads the fold of long notes. */
export function renderMarkdown(doc: Document, markdown: string, cutText: string, notesTitle: string): HTMLElement {
  const box = h(doc, "div", { cls: "markdown" });
  const parsed = parseMarkdown(markdown);
  const blocks = foldLongNotes(parsed.blocks, notesTitle);
  const cut = parsed.cut;
  for (const b of blocks) box.append(renderBlock(doc, b));
  if (cut) box.append(h(doc, "p", { cls: "muted", text: cutText }));
  return box;
}
