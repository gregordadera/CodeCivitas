/**
 * Reads the `export interface` declarations of a TypeScript source file as plain shapes: per interface its properties,
 * whether each is optional, and the properties of an object type written in place (`counts?: { types?: number }`).
 *
 * For the parity test between the TypeScript types of the public formats and their JSON Schemas
 * (`schema-parity.test.ts`). It reads declarations as the files of `core/src` write them (one member per `;`), not
 * TypeScript at large: no compiler is needed for it, and the `typescript` package (7.x) no longer offers one to call.
 */

export interface TsProp {
  name: string;
  optional: boolean;
  /** The type as written, comments removed, whitespace collapsed. */
  type: string;
  /** The properties of an object type written in place (also as the element of a list: `{ ... }[]`). */
  props?: TsShape;
}

export interface TsShape {
  props: Map<string, TsProp>;
  /** The shape has an index signature (`[name: string]: number`). */
  index: boolean;
}

/** The source without comments; string literals stay as they are. */
export function withoutComments(source: string): string {
  let out = "";
  for (let i = 0; i < source.length; ) {
    const c = source[i]!;
    const next = source[i + 1];
    if (c === "/" && next === "*") {
      const end = source.indexOf("*/", i + 2);
      i = end < 0 ? source.length : end + 2;
      out += " ";
    } else if (c === "/" && next === "/") {
      const end = source.indexOf("\n", i);
      i = end < 0 ? source.length : end;
    } else if (c === '"' || c === "'" || c === "`") {
      let j = i + 1;
      while (j < source.length && source[j] !== c) j += source[j] === "\\" ? 2 : 1;
      out += source.slice(i, j + 1);
      i = j + 1;
    } else {
      out += c;
      i++;
    }
  }
  return out;
}

/** The index of the bracket that closes the one at `open`. */
function closing(text: string, open: number): number {
  const pairs: Record<string, string> = { "{": "}", "[": "]", "(": ")" };
  const stack: string[] = [];
  for (let i = open; i < text.length; i++) {
    const c = text[i]!;
    if (c === '"' || c === "'" || c === "`") {
      i++;
      while (i < text.length && text[i] !== c) i += text[i] === "\\" ? 2 : 1;
      continue;
    }
    if (pairs[c]) stack.push(pairs[c]!);
    else if (c === stack[stack.length - 1]) {
      stack.pop();
      if (stack.length === 0) return i;
    }
  }
  throw new Error(`No closing bracket for the one at ${open}`);
}

/** The members of an interface body, split at the `;` (or `,`) outside every bracket. */
function membersOf(body: string): string[] {
  const out: string[] = [];
  let depth = 0;
  let angle = 0;
  let start = 0;
  for (let i = 0; i < body.length; i++) {
    const c = body[i]!;
    if (c === '"' || c === "'" || c === "`") {
      i++;
      while (i < body.length && body[i] !== c) i += body[i] === "\\" ? 2 : 1;
      continue;
    }
    if (c === "{" || c === "[" || c === "(") depth++;
    else if (c === "}" || c === "]" || c === ")") depth--;
    else if (c === "<") angle++;
    else if (c === ">" && body[i - 1] !== "=") angle = Math.max(0, angle - 1);
    else if ((c === ";" || c === ",") && depth === 0 && angle === 0) {
      out.push(body.slice(start, i));
      start = i + 1;
    }
  }
  out.push(body.slice(start));
  return out.map((m) => m.replace(/\s+/g, " ").trim()).filter((m) => m !== "");
}

/** The shape of an interface body or of an object type written in place (the text between its braces). */
export function shapeOf(body: string): TsShape {
  const shape: TsShape = { props: new Map(), index: false };
  for (const member of membersOf(body)) {
    if (member.startsWith("[")) {
      shape.index = true;
      continue;
    }
    const m = /^(?:readonly )?([A-Za-z_$][\w$]*|"[^"]+")(\?)?\s*:\s*([\s\S]+)$/.exec(member);
    if (!m) throw new Error(`Not a property: ${member}`);
    const prop: TsProp = { name: m[1]!.replace(/^"|"$/g, ""), optional: m[2] === "?", type: m[3]! };
    // An object type in place, alone or as the element of a list.
    if (prop.type.startsWith("{")) {
      const end = closing(prop.type, 0);
      if (/^(\[\])?$/.test(prop.type.slice(end + 1).trim())) prop.props = shapeOf(prop.type.slice(1, end));
    }
    shape.props.set(prop.name, prop);
  }
  return shape;
}

/**
 * Every `export interface` of a source file by name. `extends` is named in `bases`, its properties are not merged.
 * Only the bodies of the interfaces are read (comments removed there): the rest of a file holds regular expressions
 * and texts whose quotes would lead a simple reader astray.
 */
export function interfacesOf(source: string): Map<string, TsShape & { bases: string[] }> {
  const out = new Map<string, TsShape & { bases: string[] }>();
  const re = /^export interface ([A-Za-z_$][\w$]*)(?:<[^{]*>)?(?: extends ([^{]+))?\s*\{/gm;
  for (let m = re.exec(source); m; m = re.exec(source)) {
    const open = m.index + m[0].length - 1;
    // The body ends at the first "}" at the start of a line: the declarations of core/src are written that way.
    const end = source.indexOf("\n}", open);
    if (end < 0) throw new Error(`No end of interface ${m[1]}`);
    const body = withoutComments(source.slice(open + 1, end + 1));
    out.set(m[1]!, { ...shapeOf(body), bases: (m[2] ?? "").split(",").map((b) => b.trim()).filter(Boolean) });
    re.lastIndex = end;
  }
  return out;
}
