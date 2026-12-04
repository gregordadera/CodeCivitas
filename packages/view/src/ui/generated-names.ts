/**
 * Names the C# compiler makes up, in a form a person can read: the model names the
 * method of top-level statements `Program.<Main>$`, a lambda `<Run>b__0_1`, an async method's state machine
 * `<LoadAsync>d__4`. The card, the lists and the chain "Why used" show `Program (top-level statements)` instead; the
 * raw name stays in the tooltip where the window has one. Pure logic without DOM.
 *
 * Decisions:
 *
 * - **Only the known shapes** of Roslyn's generated names are rewritten; anything else stays as it is, angle brackets
 *   and all, so nothing is hidden that the model says.
 * - **Each part of a dotted name** is read on its own: `Program.<Main>$` becomes `Program (top-level statements)`, a
 *   generated part after a type name its explanation in brackets.
 */

import { messages } from "../i18n/i18n.js";

const m = messages("names.generated", {
  topLevel: { en: "top-level statements", de: "Anweisungen auf oberster Ebene" },
  clone: { en: "copy of the record", de: "Kopie des Records" },
  backingField: { en: "{name}, its backing field", de: "{name}, sein Hintergrundfeld" },
  stateMachine: { en: "{name}, its state machine", de: "{name}, sein Zustandsautomat" },
  lambda: { en: "a lambda in {name}", de: "ein Lambda in {name}" },
  localFunction: { en: "{local}, a local function in {name}", de: "{local}, eine lokale Funktion in {name}" },
  closure: { en: "a closure", de: "ein Closure" },
  lambdas: { en: "the lambdas of the type", de: "die Lambdas des Typs" },
  compilerData: { en: "data of the compiler", de: "Daten des Compilers" },
  anonymousType: { en: "an anonymous type", de: "ein anonymer Typ" },
});

/** One generated part, read; null when it is no generated name the window knows. */
function readPart(part: string): string | null {
  if (part === "<Main>$") return m("topLevel");
  if (part === "<Clone>$") return m("clone");
  if (part === "<>c") return m("lambdas");
  if (part === "<PrivateImplementationDetails>") return m("compilerData");
  let g = /^<([^<>]+)>k__BackingField$/.exec(part);
  if (g) return m("backingField", { name: g[1]! });
  g = /^<([^<>]+)>d__\d+$/.exec(part);
  if (g) return m("stateMachine", { name: g[1]! });
  g = /^<([^<>]*)>b__\d+(_\d+)?$/.exec(part);
  if (g) return g[1] ? m("lambda", { name: g[1] }) : m("lambdas");
  g = /^<([^<>]+)>g__([^|]+)\|\d+(_\d+)?$/.exec(part);
  if (g) return m("localFunction", { local: g[2]!, name: g[1]! });
  if (/^<>c__DisplayClass\d+(_\d+)?$/.test(part)) return m("closure");
  if (/^<>f__AnonymousType\d+/.test(part)) return m("anonymousType");
  return null;
}

/** Splits a dotted name at the dots outside angle brackets (a generated part may hold a dot: `<Ns.Run>b__0`). */
function parts(name: string): string[] {
  const out: string[] = [];
  let depth = 0;
  let start = 0;
  for (let i = 0; i < name.length; i++) {
    const c = name[i];
    if (c === "<") depth++;
    else if (c === ">") depth = Math.max(0, depth - 1);
    else if (c === "." && depth === 0) {
      out.push(name.slice(start, i));
      start = i + 1;
    }
  }
  out.push(name.slice(start));
  return out;
}

/** Whether a name holds a part the compiler made up (one `readableName` rewrites). */
export function hasGeneratedPart(name: string): boolean {
  return name.includes("<") && parts(name).some((p) => readPart(p) !== null);
}

/**
 * `Program.<Main>$` → "Program (top-level statements)", `OrderService.<LoadAsync>d__4` → "OrderService (LoadAsync, its
 * state machine)"; a name without a generated part comes back as it is.
 */
export function readableName(name: string): string {
  if (!name.includes("<")) return name;
  const ps = parts(name);
  const out: string[] = [];
  for (const p of ps) {
    const read = readPart(p);
    if (read === null) out.push(p);
    else if (out.length > 0) out[out.length - 1] = `${out[out.length - 1]} (${read})`;
    else out.push(read);
  }
  return out.join(".");
}
