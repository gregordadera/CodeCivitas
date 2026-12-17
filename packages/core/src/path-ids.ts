/**
 * IDs and names in the path form of a provider for a language of files and modules, as EcmaScope writes them for
 * TypeScript and JavaScript:
 *
 *   t:<package>|<module>                 a module (one per file)
 *   t:<package>|<module>#<Type>          a type in it; a nested one is <Outer>.<Inner>
 *   m:<package>|<module>#<name>          a function, constant or variable of the module
 *   m:<package>|<module>#<Type>.<name>   a member of a type, with "(static)" at the end when it is static
 *
 * The module is a path with "/" and without its extension: `src/orders/order.service`, `app/(shop)/page`. Its first "#"
 * ends it. Dots and parentheses in it belong to file and folder names, so such IDs must never be cut at their last dot
 * or first parenthesis, as the dotted names of C# are. Names after "#" may hold dots and parentheses in brackets:
 * `[Symbol.iterator]`, `["dark.blue"]`.
 *
 * Every helper here answers only for a text in path form and null otherwise, so a caller keeps its own reading of the
 * dotted names of C# exactly as it was.
 */

/** Where the first "#" of a key in path form is, or -1. A key holds no "#" in the dotted form of C#. */
function hashOf(key: string): number {
  return key.indexOf("#");
}

/** Index of the last "." outside brackets (`[Symbol.iterator]`, `["a.b"]`), or -1. */
function lastTopLevelDot(text: string): number {
  let depth = 0;
  let quote = "";
  let last = -1;
  for (let i = 0; i < text.length; i++) {
    const c = text[i]!;
    if (quote) {
      if (c === "\\") i++;
      else if (c === quote) quote = "";
    } else if (c === '"' || c === "'") {
      if (depth > 0) quote = c;
    } else if (c === "[") depth++;
    else if (c === "]") depth = Math.max(0, depth - 1);
    else if (c === "." && depth === 0) last = i;
  }
  return last;
}

/** Index of the first "(" outside brackets, or -1: where "(static)" or a parameter list starts. */
function firstTopLevelParen(text: string): number {
  let depth = 0;
  let quote = "";
  for (let i = 0; i < text.length; i++) {
    const c = text[i]!;
    if (quote) {
      if (c === "\\") i++;
      else if (c === quote) quote = "";
    } else if (c === '"' || c === "'") {
      if (depth > 0) quote = c;
    } else if (c === "[") depth++;
    else if (c === "]") depth = Math.max(0, depth - 1);
    else if (c === "(" && depth === 0) return i;
  }
  return -1;
}

/**
 * A member ref in path form split into the type or module it belongs to, its name and what follows the name:
 * "@shop/web|src/orders/order.service#OrderService.create(static)" → owner "@shop/web|src/orders/order.service#OrderService",
 * name "create", params "(static)"; "…/order.service#calculateTotal" → owner "…/order.service", name "calculateTotal".
 * With "m:" in front, the owner is the key of the type without "t:". Null for a ref without "#" (the dotted form of C#,
 * or a module itself), and for one without a name.
 */
export function pathMemberRef(ref: string): { owner: string; name: string; params: string } | null {
  const bare = ref.startsWith("m:") ? ref.slice(2) : ref;
  const hash = hashOf(bare);
  if (hash <= 0) return null;
  const module = bare.slice(0, hash);
  const rest = bare.slice(hash + 1);
  const paren = firstTopLevelParen(rest);
  const head = paren < 0 ? rest : rest.slice(0, paren);
  const params = paren < 0 ? "" : rest.slice(paren);
  const dot = lastTopLevelDot(head);
  const owner = dot < 0 ? module : `${module}#${head.slice(0, dot)}`;
  const name = dot < 0 ? head : head.slice(dot + 1);
  return name === "" ? null : { owner, name, params };
}

/**
 * The last part of an ID in path form, as a person calls the thing: "order.service" of a module
 * "t:@shop/web|src/orders/order.service", "create" of "m:…#OrderService.create(static)". Null for an ID that is not in
 * path form: no "#", and no "/" in its key (the dotted IDs of C#).
 */
export function shortNameOfId(id: string): string | null {
  const bar = id.indexOf("|");
  const key = bar >= 0 ? id.slice(bar + 1) : id.replace(/^[a-z]:/, "");
  const hash = hashOf(key);
  if (hash < 0) {
    if (!key.includes("/")) return null;
    return key.slice(key.lastIndexOf("/") + 1) || null;
  }
  const rest = key.slice(hash + 1);
  const paren = firstTopLevelParen(rest);
  const head = paren < 0 ? rest : rest.slice(0, paren);
  const dot = lastTopLevelDot(head);
  return (dot < 0 ? head : head.slice(dot + 1)) || null;
}

/** True when a qualified name or key is in path form: it names its package with "|" or a module with "#". */
export function isPathName(name: string): boolean {
  return name.includes("|") || name.includes("#");
}

/**
 * True when `full` is `want` or ends with it after a separator: "." as in dotted names, and "/", "#" and "|" of the path
 * form. Both in the same case. For dotted names without "/", "#" or "|" this is the old "ends with '.' + want".
 */
export function endsAtPart(full: string, want: string): boolean {
  if (full === want) return true;
  if (!full.endsWith(want) || full.length === want.length) return false;
  const before = full.charAt(full.length - want.length - 1);
  return before === "." || before === "/" || before === "#" || before === "|";
}

/**
 * "OrderService.create" of a member ID in path form ("m:…/order.service#OrderService.create(static)"), "order.service.
 * calculateTotal" of one of a module: its type or module by its last part, then its own name. Null for an ID that is not
 * in path form.
 */
export function memberShortOfId(id: string): string | null {
  const ref = pathMemberRef(id);
  if (!ref) return null;
  return `${shortNameOfId(`t:${ref.owner}`) ?? ref.owner}.${ref.name}`;
}
