/**
 * A small, strict XML reader for project files (MSBuild). It knows elements, attributes, text, comments, CDATA,
 * the XML declaration and a DOCTYPE without an internal subset. Namespaces are kept as part of the name. Anything
 * malformed (a tag that is not closed, closed in the wrong order, a second root) throws `XmlError`: a project file
 * that MSBuild could not read either is skipped by the caller rather than guessed at.
 */

export interface XmlElement {
  name: string;
  attrs: Record<string, string>;
  children: XmlElement[];
  /** Text directly inside the element, entities decoded, trimmed. */
  text: string;
}

export class XmlError extends Error {}

const NAME = /[A-Za-z_:][\w.:-]*/y;
const ATTR = /\s+([A-Za-z_:][\w.:-]*)\s*=\s*("([^"]*)"|'([^']*)')/y;

/** The name that starts at `at`, or undefined. */
function nameAt(text: string, at: number): string | undefined {
  NAME.lastIndex = at;
  return NAME.exec(text)?.[0];
}

/** Parses one XML document; throws `XmlError` when it is not well formed. */
export function parseXml(input: string): XmlElement {
  const text = input.charCodeAt(0) === 0xfeff ? input.slice(1) : input;
  const stack: { el: XmlElement; parts: string[] }[] = [];
  let root: XmlElement | null = null;
  let i = 0;
  const fail = (what: string): never => {
    throw new XmlError(`${what} at line ${text.slice(0, i).split("\n").length}`);
  };

  while (i < text.length) {
    const lt = text.indexOf("<", i);
    const chunk = lt === -1 ? text.slice(i) : text.slice(i, lt);
    if (chunk.length > 0) {
      const top = stack.at(-1);
      if (top) top.parts.push(decode(chunk, fail));
      else if (chunk.trim() !== "") fail("Text outside the root element");
    }
    if (lt === -1) break;
    i = lt;

    if (text.startsWith("<!--", i)) {
      const end = text.indexOf("-->", i + 4);
      if (end === -1) fail("Comment not closed");
      i = end + 3;
    } else if (text.startsWith("<![CDATA[", i)) {
      const end = text.indexOf("]]>", i + 9);
      if (end === -1) fail("CDATA not closed");
      const top = stack.at(-1);
      if (!top) fail("CDATA outside the root element");
      top!.parts.push(text.slice(i + 9, end));
      i = end + 3;
    } else if (text.startsWith("<?", i)) {
      const end = text.indexOf("?>", i + 2);
      if (end === -1) fail("Processing instruction not closed");
      i = end + 2;
    } else if (text.startsWith("<!", i)) {
      // DOCTYPE without an internal subset; MSBuild files have none.
      const end = text.indexOf(">", i + 2);
      if (end === -1 || text.slice(i, end).includes("[")) fail("Unsupported declaration");
      i = end + 1;
    } else if (text.startsWith("</", i)) {
      const name = nameAt(text, i + 2);
      if (!name) fail("Bad closing tag");
      const end = text.indexOf(">", i);
      if (end === -1 || text.slice(i + 2 + name!.length, end).trim() !== "") fail("Bad closing tag");
      const top = stack.pop();
      if (!top || top.el.name !== name) fail(`Closing tag </${name}> does not match`);
      top!.el.text = top!.parts.join("").trim();
      i = end + 1;
    } else {
      const name = nameAt(text, i + 1);
      if (!name) fail("Bad tag");
      let j = i + 1 + name!.length;
      const attrs: Record<string, string> = {};
      for (;;) {
        ATTR.lastIndex = j;
        const m = ATTR.exec(text);
        if (!m) break;
        attrs[m[1]!] = decode(m[3] ?? m[4] ?? "", fail);
        j += m[0].length;
      }
      while (j < text.length && /\s/.test(text[j]!)) j++;
      const selfClosing = text.startsWith("/>", j);
      if (!selfClosing && text[j] !== ">") fail(`Bad tag <${name}>`);
      i = j + (selfClosing ? 2 : 1);
      const el: XmlElement = { name: name!, attrs, children: [], text: "" };
      const top = stack.at(-1);
      if (top) top.el.children.push(el);
      else if (root) fail("Second root element");
      else root = el;
      if (!selfClosing) stack.push({ el, parts: [] });
    }
  }
  if (stack.length > 0) throw new XmlError(`Element <${stack.at(-1)!.el.name}> is not closed`);
  if (!root) throw new XmlError("No root element");
  return root;
}

const ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" };

function decode(s: string, fail: (what: string) => never): string {
  if (!s.includes("&")) return s;
  return s.replace(/&(#x[0-9a-fA-F]+|#[0-9]+|[A-Za-z]+);|&/g, (whole, ref: string | undefined) => {
    if (ref === undefined) return fail("Bare &");
    if (ref.startsWith("#x")) return String.fromCodePoint(parseInt(ref.slice(2), 16));
    if (ref.startsWith("#")) return String.fromCodePoint(parseInt(ref.slice(1), 10));
    return ENTITIES[ref] ?? fail(`Unknown entity ${whole}`);
  });
}

/** Text of a project file: UTF-8, or UTF-16 with a byte order mark. */
export function decodeXmlBytes(bytes: Uint8Array): string {
  if (bytes[0] === 0xff && bytes[1] === 0xfe) return new TextDecoder("utf-16le").decode(bytes.subarray(2));
  if (bytes[0] === 0xfe && bytes[1] === 0xff) return new TextDecoder("utf-16be").decode(bytes.subarray(2));
  return new TextDecoder("utf-8").decode(bytes);
}
