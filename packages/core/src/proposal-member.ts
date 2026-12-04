/**
 * Members as targets of a proposal (decision of 2026-11-26: "remove this method", "rename this property", "move this
 * method to another type"). Pure helpers for `checkProposal` and `previewProposal`; nothing here changes a model.
 *
 * - A member is named by its ID, or as `Type.Member` with the type as in a scene (`resolve.ts`) and the member by its
 *   name. Overloads (one name, other parameters) are told apart by the parameters, `Type.Issue(Shop.Order)` or
 *   `Type.Issue(Order)` (the end of a qualified parameter type is enough), or by the ID; a name that matches several
 *   members is an error with the candidates, never a guess.
 * - The signature of a member is the one of the comparison (`memberSignature` in `compare.ts`): the rest of the member
 *   ID after the type key, e.g. "Issue(Shop.Billing.Invoice)", which a rename of the type keeps. The acceptance pairs
 *   members of a matched type by it, so a renamed member is one signature gone and one added in the same type.
 * - Constructors, destructors, operators and indexers have no name of their own: they can be removed, not renamed or
 *   moved on their own.
 * - What the model says about a member: who calls or uses it (`memberEdges`, when the provider exported them),
 *   and members of the same signature along the `inherit` relations of its type (overrides and implementations, read
 *   from the model by signature, not from the compiler).
 */

import { memberSignature } from "./compare.js";
import type { Edge, Member, MemberKind, Model } from "./model.js";

/** Member kinds that carry the name of their type, or none of their own: not renamed or moved on their own. */
export const MEMBER_FIXED_NAME_KINDS: ReadonlySet<MemberKind> = new Set<MemberKind>(["constructor", "destructor", "operator", "indexer"]);

/** "Shop.Billing.InvoiceService.Issue(Shop.Order)" → type "Shop.Billing.InvoiceService", member "Issue(Shop.Order)". */
export function splitMemberRef(ref: string): { type: string; member: string } | null {
  let depth = 0;
  for (let i = ref.length - 1; i > 0; i--) {
    const c = ref[i];
    if (c === ")" || c === ">" || c === "]") depth++;
    else if (c === "(" || c === "<" || c === "[") depth--;
    else if (c === "." && depth === 0) {
      // "Type..ctor()": the dot before "ctor" belongs to the name of the constructor.
      const cut = ref[i - 1] === "." ? i - 1 : i;
      const type = ref.slice(0, cut).trim();
      const member = ref.slice(cut + 1).trim();
      return type !== "" && member !== "" ? { type, member } : null;
    }
  }
  return null;
}

/** The parameter list of a signature without the brackets, "Issue(Shop.Order, int)" → ["Shop.Order", "int"]; null without one. */
export function signatureParameters(signature: string): string[] | null {
  const open = signature.indexOf("(");
  if (open < 0) return null;
  let depth = 0;
  let close = -1;
  for (let i = open; i < signature.length; i++) {
    const c = signature[i];
    if (c === "(") depth++;
    else if (c === ")" && --depth === 0) {
      close = i;
      break;
    }
  }
  const inner = signature.slice(open + 1, close < 0 ? signature.length : close).replace(/\s+/g, "");
  if (inner === "") return [];
  const out: string[] = [];
  let level = 0;
  let start = 0;
  for (let i = 0; i < inner.length; i++) {
    const c = inner[i];
    if (c === "<" || c === "[" || c === "(" || c === "{") level++;
    else if (c === ">" || c === "]" || c === ")" || c === "}") level--;
    else if (c === "," && level === 0) {
      out.push(inner.slice(start, i));
      start = i + 1;
    }
  }
  out.push(inner.slice(start));
  return out;
}

/** Does a parameter as a person writes it ("Order", "order") name the parameter of a signature ("Shop.Billing.Order")? */
function parameterMatches(written: string, actual: string): boolean {
  const a = actual.toLowerCase();
  const w = written.toLowerCase();
  return a === w || a.endsWith(`.${w}`);
}

/** The name of a member as people read it: a constructor is called after its type, a destructor `~Type`. */
export function memberDisplayName(name: string, kind: MemberKind, typeName: string): string {
  const simple = typeName.replace(/<.*$/, "");
  if (name === ".ctor" || name === ".cctor" || kind === "constructor") return simple;
  if (kind === "destructor" || name === "Finalize") return `~${simple}`;
  return name;
}

/** A signature as people read it: the name part with the display name, "InvoiceMapper(int)" for ".ctor(int)". */
export function memberDisplaySignature(signature: string, name: string, kind: MemberKind, typeName: string): string {
  const shown = memberDisplayName(name, kind, typeName);
  if (shown === name) return signature;
  return signature.startsWith(name) ? shown + signature.slice(name.length) : shown;
}

/**
 * The signature after a rename: the name part replaced, the parameters kept ("Issue(Order)" → "Send(Order)").
 * For a signature that does not start with the name (IDs not of the recommended form) the new name.
 */
export function renamedSignature(signature: string, oldName: string, newName: string): string {
  if (signature === oldName) return newName;
  if (signature.startsWith(oldName)) {
    const next = signature.charAt(oldName.length);
    // "Map``1(…)" and "Map(…)": the name ends where parameters or the arity begin.
    if (next === "(" || next === "`" || next === "<" || next === "[") return newName + signature.slice(oldName.length);
  }
  return newName;
}

/** The signature with the name part left out: what overloads differ in, "(Shop.Order)" for "Issue(Shop.Order)". */
export function signatureRest(signature: string, name: string): string {
  if (signature.startsWith(name)) return signature.slice(name.length);
  const open = signature.indexOf("(");
  return open < 0 ? "" : signature.slice(open);
}

/** Members of a model by ID and by type, and the member relations both ways; built on first use. */
export class MemberIndex {
  readonly byId = new Map<string, Member>();
  private readonly byType = new Map<string, Member[]>();
  private incoming: Map<string, Edge[]> | null = null;
  private outgoing: Map<string, Edge[]> | null = null;
  /** True when the model carries relations between members. */
  readonly relationsKnown: boolean;

  constructor(private readonly model: Model) {
    for (const m of model.members ?? []) {
      if (this.byId.has(m.id)) continue;
      this.byId.set(m.id, m);
      const list = this.byType.get(m.type);
      if (list) list.push(m);
      else this.byType.set(m.type, [m]);
    }
    this.relationsKnown = model.memberEdges !== undefined;
  }

  get has(): boolean {
    return this.model.members !== undefined;
  }

  of(typeId: string): readonly Member[] {
    return this.byType.get(typeId) ?? [];
  }

  signature(m: Member): string {
    return memberSignature(m.id, m.type, m.name);
  }

  /** Relations into a member (who calls or uses it), self-relations left out. */
  callers(id: string): readonly Edge[] {
    if (!this.incoming) this.buildRelations();
    return this.incoming!.get(id) ?? [];
  }

  /** Relations out of a member (what it calls or uses), self-relations left out. */
  callees(id: string): readonly Edge[] {
    if (!this.outgoing) this.buildRelations();
    return this.outgoing!.get(id) ?? [];
  }

  private buildRelations(): void {
    this.incoming = new Map();
    this.outgoing = new Map();
    for (const e of this.model.memberEdges ?? []) {
      if (e.from === e.to || !this.byId.has(e.from) || !this.byId.has(e.to)) continue;
      const a = this.outgoing.get(e.from);
      if (a) a.push(e);
      else this.outgoing.set(e.from, [e]);
      const b = this.incoming.get(e.to);
      if (b) b.push(e);
      else this.incoming.set(e.to, [e]);
    }
  }

  /**
   * Members of a type that a written member part names: "Issue", "issue", "Issue(Order)", "Issue()" or the signature.
   * The exact name first, then without regard to case; with parameters only those whose parameters match.
   */
  find(typeId: string, part: string): Member[] {
    const all = this.of(typeId);
    const exactSig = all.filter((m) => this.signature(m) === part);
    if (exactSig.length > 0) return exactSig;
    const paren = part.indexOf("(");
    const name = (paren >= 0 ? part.slice(0, paren) : part).trim();
    const ctor = name === ".ctor" || name === "ctor";
    const named = (exact: boolean) =>
      all.filter((m) => (ctor ? (m.kind === "constructor" || m.name === ".ctor") && m.name !== ".cctor" : exact ? m.name === name : m.name.toLowerCase() === name.toLowerCase()));
    let list = named(true);
    if (list.length === 0) list = named(false);
    if (paren < 0) return list;
    const written = signatureParameters(part) ?? [];
    return list.filter((m) => {
      const actual = signatureParameters(this.signature(m));
      if (actual === null) return false;
      return actual.length === written.length && actual.every((p, k) => parameterMatches(written[k]!, p));
    });
  }
}
