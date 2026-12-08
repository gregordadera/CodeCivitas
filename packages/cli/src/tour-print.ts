/**
 * The page a PDF of tours is printed from (`codecivitas tours pdf`), as pure logic: the Markdown document of the tours
 * (`tourMarkdown` of core, the text `tours markdown` writes) read back into one HTML page, with the pictures of the
 * stations inside it.
 *
 * - **Reads what `tourMarkdown` writes, and no more**: ATX headings, paragraphs, "-" and "1." lists, the thematic break
 *   between two tours, code spans of any fence, `*emphasis*` and `**strong**`, backslash escapes, links and pictures.
 *   Every other character is text. Data from a tour or a model reaches the document escaped (core), so an unescaped
 *   mark there is always one of the document's own.
 * - **Everything is text in HTML**: each character of the document goes through `escapeHtml`; the only elements are
 *   those this module writes. A link shows its text alone: a PDF has no folder of the solution beside it.
 * - **Nothing runs and nothing loads**: the page's policy allows no script, no connection and no file; its one style
 *   element by its hash; pictures only as `data:` URLs of PNG or JPEG, handed in by their address in the document. A
 *   picture not handed in is left out.
 * - **Nothing of this machine**: no URL, no path and no time in the page; its title is the tours' own.
 */

import { createHash } from "node:crypto";

/** Each page of the PDF: A4, the margins of a printed document; each tour starts on a page of its own. */
const STYLE = [
  "@page { size: A4; margin: 16mm 16mm 18mm; }",
  "html { -webkit-print-color-adjust: exact; print-color-adjust: exact; }",
  "body { margin: 0; font: 10.5pt/1.45 system-ui, -apple-system, 'Segoe UI', Roboto, 'Helvetica Neue', Arial, sans-serif; color: #1d232b; }",
  "h1 { font-size: 20pt; line-height: 1.2; margin: 0 0 10pt; }",
  "h2 { font-size: 13.5pt; line-height: 1.25; margin: 18pt 0 6pt; break-after: avoid; }",
  "h3, h4, h5, h6 { font-size: 11pt; margin: 12pt 0 4pt; break-after: avoid; }",
  "p { margin: 0 0 7pt; }",
  // "Symbols:" and the like stay with their list.
  "p:has(+ ul), p:has(+ ol) { break-after: avoid; }",
  "ul, ol { margin: 0 0 8pt; padding-left: 18pt; }",
  "li { margin: 0 0 2pt; }",
  "code { font: 9.2pt/1.3 ui-monospace, 'Cascadia Mono', Consolas, 'SF Mono', Menlo, monospace; background: #eef1f4; border-radius: 3px; padding: 0 2px; overflow-wrap: anywhere; }",
  "figure { margin: 4pt 0 10pt; break-inside: avoid; }",
  "figure img { display: block; width: 100%; height: auto; border: 0.5pt solid #c9d0d8; border-radius: 3px; }",
  "hr { border: 0; margin: 0; break-after: page; }",
].join("\n");

/** Characters HTML could read as markup, in text and in attribute values. */
export function escapeHtml(text: string): string {
  return text.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
}

/** A picture as the page takes it: PNG or JPEG in base64, nothing else. */
const PICTURE_URL = /^data:image\/(?:png|jpeg);base64,[A-Za-z0-9+/]+={0,2}$/;

/** What CommonMark lets a backslash escape: ASCII punctuation. */
const PUNCTUATION = /[!-/:-@[-`{-~]/;

/** A link or picture at `at` (its `[`): its text, its destination and where it ends; null when it is none. */
function linkAt(md: string, at: number): { label: string; href: string; end: number } | null {
  let depth = 0;
  for (let i = at; i < md.length; i++) {
    const c = md[i]!;
    if (c === "\\") {
      i++;
      continue;
    }
    if (c === "`") {
      // A code span inside the text: its brackets count for nothing.
      const run = /^`+/.exec(md.slice(i))![0];
      const close = closingRun(md, i + run.length, run.length);
      if (close >= 0) i = close + run.length - 1;
      else i += run.length - 1;
      continue;
    }
    if (c === "[") depth++;
    else if (c === "]" && --depth === 0) {
      if (md[i + 1] !== "(") return null;
      const close = md.indexOf(")", i + 2);
      if (close < 0) return null;
      const href = md.slice(i + 2, close);
      if (/\s/.test(href)) return null;
      return { label: md.slice(at + 1, i), href, end: close + 1 };
    }
  }
  return null;
}

/** Where a run of exactly `length` backticks starts after `from`, or -1. */
function closingRun(md: string, from: number, length: number): number {
  for (let i = from; i < md.length; ) {
    if (md[i] !== "`") {
      i++;
      continue;
    }
    const run = /^`+/.exec(md.slice(i))![0].length;
    if (run === length) return i;
    i += run;
  }
  return -1;
}

/** The text of inline Markdown without its marks: a picture's alternative text. */
function plainText(md: string): string {
  return md.replace(/\\([!-/:-@[-`{-~])/g, "$1").replace(/\*+/g, "").replace(/`+ ?| ?`+/g, "");
}

/** One line (or the lines of one paragraph) of inline Markdown as HTML. */
function inlineHtml(md: string, pictures: ReadonlyMap<string, string>): string {
  let out = "";
  const open: ("strong" | "em")[] = [];
  for (let i = 0; i < md.length; ) {
    const c = md[i]!;
    if (c === "\\" && i + 1 < md.length && PUNCTUATION.test(md[i + 1]!)) {
      out += escapeHtml(md[i + 1]!);
      i += 2;
      continue;
    }
    if (c === "`") {
      const run = /^`+/.exec(md.slice(i))![0];
      const close = closingRun(md, i + run.length, run.length);
      if (close < 0) {
        out += escapeHtml(run);
        i += run.length;
        continue;
      }
      let code = md.slice(i + run.length, close).replace(/\n/g, " ");
      if (code.length >= 2 && code.startsWith(" ") && code.endsWith(" ") && code.trim() !== "") code = code.slice(1, -1);
      out += `<code>${escapeHtml(code)}</code>`;
      i = close + run.length;
      continue;
    }
    if (c === "!" && md[i + 1] === "[") {
      const picture = linkAt(md, i + 1);
      if (picture) {
        const src = pictures.get(picture.href);
        if (src !== undefined && PICTURE_URL.test(src)) out += `<img src="${escapeHtml(src)}" alt="${escapeHtml(plainText(picture.label))}">`;
        i = picture.end;
        continue;
      }
    }
    if (c === "[") {
      const link = linkAt(md, i);
      if (link) {
        out += inlineHtml(link.label, pictures);
        i = link.end;
        continue;
      }
    }
    if (c === "*") {
      const tag = md.startsWith("**", i) ? "strong" : "em";
      if (open[open.length - 1] === tag) {
        open.pop();
        out += `</${tag}>`;
      } else {
        open.push(tag);
        out += `<${tag}>`;
      }
      i += tag === "strong" ? 2 : 1;
      continue;
    }
    out += escapeHtml(c);
    i++;
  }
  while (open.length > 0) out += `</${open.pop()}>`;
  return out;
}

const HEADING = /^(#{1,6}) (.*)$/;
const BULLET = /^- (.*)$/;
const ORDERED = /^(\d{1,9})\. (.*)$/;
/** A paragraph that is one picture and nothing else. */
const PICTURE_LINE = /^!\[.*\]\([^\s)]*\)$/;

/** The Markdown of the tours as the body of the page. */
export function markdownBodyHtml(md: string, pictures: ReadonlyMap<string, string> = new Map()): string {
  const lines = md.replace(/\r\n?/g, "\n").split("\n");
  const out: string[] = [];
  for (let i = 0; i < lines.length; ) {
    const line = lines[i]!;
    if (line.trim() === "") {
      i++;
      continue;
    }
    const heading = HEADING.exec(line);
    if (heading) {
      const level = heading[1]!.length;
      out.push(`<h${level}>${inlineHtml(heading[2]!.trim(), pictures)}</h${level}>`);
      i++;
      continue;
    }
    if (line === "---") {
      out.push("<hr>");
      i++;
      continue;
    }
    if (BULLET.test(line) || ORDERED.test(line)) {
      const ordered = ORDERED.exec(line);
      const items: string[] = [];
      const pattern = ordered ? ORDERED : BULLET;
      for (; i < lines.length && pattern.test(lines[i]!); i++) {
        const m = pattern.exec(lines[i]!)!;
        items.push(`<li>${inlineHtml(m[m.length - 1]!, pictures)}</li>`);
      }
      const start = ordered && ordered[1] !== "1" ? ` start="${Number(ordered[1])}"` : "";
      out.push(ordered ? `<ol${start}>${items.join("")}</ol>` : `<ul>${items.join("")}</ul>`);
      continue;
    }
    const paragraph: string[] = [];
    for (; i < lines.length && lines[i]!.trim() !== ""; i++) paragraph.push(lines[i]!);
    const text = paragraph.join("\n");
    if (paragraph.length === 1 && PICTURE_LINE.test(text)) {
      const html = inlineHtml(text, pictures);
      if (html !== "") out.push(`<figure>${html}</figure>`);
    } else out.push(`<p>${inlineHtml(text, pictures)}</p>`);
  }
  return out.join("\n");
}

/** A language tag for the page (`lang`), or "en". */
function pageLang(lang: string | undefined): string {
  return lang !== undefined && /^[A-Za-z]{2,3}(-[A-Za-z0-9]{1,8}){0,3}$/.test(lang) ? lang : "en";
}

/**
 * The page to print: the document as HTML, its title (the PDF's title), the pictures by their address in the document
 * (`data:` URLs), and its policy: no script, nothing from outside, the one style element by its hash.
 */
export function tourPrintPage(input: { markdown: string; title: string; lang?: string; pictures?: ReadonlyMap<string, string> }): string {
  const styleHash = createHash("sha256").update(STYLE, "utf8").digest("base64");
  const policy = ["default-src 'none'", "img-src data:", `style-src 'sha256-${styleHash}'`, "base-uri 'none'", "form-action 'none'"].join("; ");
  const title = input.title.replace(/[\u0000-\u001f\u007f-\u009f\u2028\u2029]/g, " ").trim() || "Tour";
  return [
    "<!DOCTYPE html>",
    `<html lang="${escapeHtml(pageLang(input.lang))}">`,
    "<head>",
    '<meta charset="utf-8">',
    `<meta http-equiv="Content-Security-Policy" content="${policy}">`,
    '<meta name="referrer" content="no-referrer">',
    `<title>${escapeHtml(title)}</title>`,
    `<style>${STYLE}</style>`,
    "</head>",
    "<body>",
    markdownBodyHtml(input.markdown, input.pictures ?? new Map()),
    "</body>",
    "</html>",
    "",
  ].join("\n");
}
