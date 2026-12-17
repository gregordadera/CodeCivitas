/**
 * Proposal, schema `codecivitas.proposal/0.1`: a planned change to the code, as data.
 *
 * The user's click in the city and the agent's suggestion produce the same structure. CodeCivitas never changes the
 * code itself: a proposal is previewed on a copy of the model (`proposal-preview.ts`), turned into an order for the
 * agent only by a human click (`proposal-text.ts`), and checked against the next model (the acceptance, later).
 * JSON Schema: `schema/proposal-0.1.schema.json`.
 *
 * Rules:
 * - Steps apply in order. Targets name the code as it is now (the model), not as earlier steps leave it: a type that
 *   step 1 renames is still called by its old name in step 2.
 * - Targets are types, by ID or by name as in a scene (`resolve.ts`); a name must resolve to exactly one type. With
 *   `members` in the model a target may also be a member (`note`, `remove`, `rename`, `move` into another type), by its
 *   ID or as `Type.Member`, overloads told apart by their parameters (`proposal-member.ts`).
 * - One flat step object for all operations, so that hosts which flatten or drop `oneOf` still show it to the model.
 *   Which fields an operation needs is checked here (`checkProposal`), not in the schema.
 * - A proposal is data. Nothing in it is executed; titles, reasons and note texts are plain text.
 *
 * The name "plan" is taken: `codecivitas.plan` is the city plan of the layout.
 */

import type { Member, Model, TypeNode } from "./model.js";
import {
  MEMBER_FIXED_NAME_KINDS,
  MemberIndex,
  memberDisplaySignature,
  renamedSignature,
  splitMemberRef,
} from "./proposal-member.js";
import { NOTE_ORDER_KINDS, NOTE_REASON_MAX, type NoteOrderKind } from "./protocol.js";
import { symbolIndexSteps, type SymbolIndex, type SymbolIndexSteps } from "./resolve.js";
import type { SymbolRef } from "./scene.js";

export const PROPOSAL_SCHEMA = "codecivitas.proposal/0.1" as const;

/**
 * Operations. `note`, `remove`, `rename` and `move` are previewed; `split` is part of the format only, its preview
 * says "not estimated yet" (what comes first).
 */
export const PROPOSAL_OPS = ["note", "remove", "rename", "move", "split"] as const;
export type ProposalOp = (typeof PROPOSAL_OPS)[number];

/** Who made the proposal: the user (a click in the city) or the agent (a suggestion the user still has to accept). */
export const PROPOSAL_ORIGINS = ["user", "agent"] as const;
export type ProposalOrigin = (typeof PROPOSAL_ORIGINS)[number];

export const PROPOSAL_TITLE_MAX = 200;
export const PROPOSAL_REASON_MAX = 500;
export const PROPOSAL_STEPS_MAX = 200;
export const PROPOSAL_REF_MAX = 500;
export const PROPOSAL_NAME_MAX = 200;
export const PROPOSAL_SPLIT_PARTS_MAX = 20;
export const PROPOSAL_SPLIT_MEMBERS_MAX = 200;

export interface Proposal {
  schema: typeof PROPOSAL_SCHEMA;
  /** Short, plain text, e.g. "Move tax types to Tax". */
  title: string;
  origin: ProposalOrigin;
  /** Why, in one or two sentences. Plain text. */
  reason?: string;
  steps: ProposalStep[];
}

/** Write a code note: the simplest proposal, the same as a `keep` order. */
export interface NoteStep {
  op: "note";
  target: SymbolRef;
  kind: NoteOrderKind;
  /** The reason, one sentence, at most `NOTE_REASON_MAX` characters. */
  text: string;
}

/** Delete a type with its nested types, or a member. */
export interface RemoveStep {
  op: "remove";
  target: SymbolRef;
}

/**
 * Give a type a new simple name in its namespace (type parameters may be left out; they stay as they are), or a member
 * a new name in its type (its parameters stay).
 */
export interface RenameStep {
  op: "rename";
  target: SymbolRef;
  /** New simple name, e.g. "InvoiceTranslator" or "Store<T>". */
  name: string;
}

/**
 * Move a top-level type (with its nested types) to another namespace, and optionally into another project; or a member
 * into another type.
 */
export interface MoveStep {
  op: "move";
  target: SymbolRef;
  /**
   * For a type: the target namespace, e.g. "Shop.Tax". It need not exist yet. "" is the global namespace. For a
   * member: the type it goes into, by ID or name as a target.
   */
  to: string;
  /** Target project by name or ID, for a type only. Absent: the project of the type. */
  project?: SymbolRef;
}

/** Split members off into new types. Format only in 0.1: not previewed. */
export interface SplitStep {
  op: "split";
  target: SymbolRef;
  into: SplitPart[];
}

export interface SplitPart {
  /** Simple name of the new type. */
  name: string;
  /** Member names of the target that go into the new type. */
  members: string[];
}

export type ProposalStep = NoteStep | RemoveStep | RenameStep | MoveStep | SplitStep;

// ---------------------------------------------------------------------------------------------
// Check

export type ProposalProblemCode =
  /** The value does not have the shape of the format (what the schema also says). */
  | "shape"
  /** A target or project names nothing in the model. */
  | "unknownTarget"
  /** A name matches several symbols. */
  | "ambiguousTarget"
  /** A target names a project, namespace or member instead of a type. */
  | "notAType"
  /** Two steps on the same type that cannot both be done. */
  | "conflictingSteps"
  /** The target namespace of a move is not a namespace. */
  | "invalidNamespace"
  /** A new type name is not an identifier, or changes the number of type parameters. */
  | "invalidName"
  /** A nested type is moved on its own. */
  | "nestedType"
  /** A step that changes nothing (rename to the same name, move to where it is). */
  | "noChange"
  /** A note reason that cannot be used. */
  | "invalidText"
  /** A member named in a split that the type does not have (only when the model carries members). */
  | "unknownMember"
  /** Not an error: worth knowing before the order goes out. */
  | "notice";

/**
 * A notice or warning as a key and its values: the English sentence stays for the agent and the
 * order, a window in another language says the same from these. Values are names from the model and counts.
 */
export interface ProposalNotice {
  key: ProposalNoticeKey;
  values?: Record<string, string | number | string[]>;
}

/**
 * A sentence of CodeCivitas as a key and its values, for the sentences that are made of parts:
 * the acceptance of an order and the reasons why a change set could not be built. The English sentence stays beside
 * it; a window that does not know a key shows that one. Values are names from the model, paths and counts.
 */
export interface SentenceNote {
  key: string;
  values?: Record<string, string | number | string[]>;
  /** Sentences inside this one. */
  parts?: SentenceNote[];
}

export type ProposalNoticeKey =
  | "noteExists"
  | "stillReferenced"
  | "keepNote"
  | "nameTaken"
  | "inheritorsName"
  | "estimateReferences"
  | "targetHasType"
  | "sharedFiles"
  | "dependsOnTest"
  | "splitNotEstimated"
  | "noMemberRelations"
  | "overrides"
  | "redeclared"
  | "stillCalled"
  | "memberNameTaken"
  | "overloadOf"
  | "estimateCalls"
  | "leftBehind"
  | "targetAlreadyHas"
  | "projectNotAnalysed"
  | "testAndProduction";

export interface ProposalProblem {
  severity: "error" | "warning";
  code: ProposalProblemCode;
  /** Index of the step, 0-based. Absent for problems of the whole proposal. */
  step?: number;
  /** Field of the step or proposal, e.g. "to". */
  field?: string;
  message: string;
  /** A warning (`notice`) as key and values. */
  note?: ProposalNotice;
}

/** A step with its target resolved against the model. */
export type ResolvedStep = ProposalStep & {
  /** Type ID of the target; for a member, the type that declares it. */
  targetId: string;
  /** Member ID when the target is a member. */
  memberId?: string;
  /** For `move` of a type: project ID of the target project (the type's own when the step names none). */
  projectId?: string;
  /** For `move` of a member: type ID of the type it goes into. */
  toTypeId?: string;
};

export interface ProposalCheck {
  /** True when there are no errors (warnings are allowed). */
  ok: boolean;
  problems: ProposalProblem[];
  /** The proposal as read; null when the value does not have its shape. */
  proposal: Proposal | null;
  /** Per step, with the target resolved; empty unless `ok`. */
  steps: ResolvedStep[];
}

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const isText = (v: unknown, max: number, min = 1): v is string => typeof v === "string" && v.length >= min && v.length <= max;

/** An identifier of C#, with an optional `@`. Letters and digits of any script. */
const IDENTIFIER = /^@?[\p{L}\p{Nl}_][\p{L}\p{Nl}\p{Nd}\p{Mn}\p{Mc}\p{Pc}\p{Cf}]*$/u;

export function isIdentifier(text: string): boolean {
  return IDENTIFIER.test(text);
}

/** "" (the global namespace) or identifiers joined by dots. */
export function isNamespace(text: string): boolean {
  return text === "" || text.split(".").every(isIdentifier);
}

/** The simple name without type parameters: "Repository<T>" → "Repository". */
export function plainTypeName(name: string): string {
  const cut = name.indexOf("<");
  return (cut >= 0 ? name.slice(0, cut) : name).trim();
}

/** Number of type parameters of a display name: "Map<K, V>" → 2, "Repository" → 0. Nested brackets count once. */
export function typeArity(name: string): number {
  const open = name.indexOf("<");
  if (open < 0) return 0;
  let depth = 0;
  let count = 1;
  for (let i = open + 1; i < name.length; i++) {
    const c = name[i];
    if (c === "<") depth++;
    else if (c === ">") {
      if (depth === 0) break;
      depth--;
    } else if (c === "," && depth === 0) count++;
  }
  return count;
}

/** The type parameter list of a display name, "<T>" or "". */
function typeParameters(name: string): string {
  const open = name.indexOf("<");
  return open < 0 ? "" : name.slice(open);
}

/**
 * The new display name of a rename: the given name, with the old type parameters when it names none. Null when the
 * name is not an identifier or changes the number of type parameters.
 */
export function renamedTypeName(oldName: string, name: string): string | null {
  const plain = plainTypeName(name);
  if (!isIdentifier(plain)) return null;
  if (name.includes("<")) {
    if (!/^[^<>]+<[^<>]+(<[^<>]*>[^<>]*)*>$/.test(name.replace(/\s+/g, " "))) return null;
    return typeArity(name) === typeArity(oldName) ? name : null;
  }
  return plain + typeParameters(oldName);
}

/** Reads the shape. Problems go to `problems`; null when the value is not a proposal at all. */
function readShape(value: unknown, problems: ProposalProblem[]): Proposal | null {
  const shape = (message: string, field?: string, step?: number) => {
    const p: ProposalProblem = { severity: "error", code: "shape", message };
    if (step !== undefined) p.step = step;
    if (field !== undefined) p.field = field;
    problems.push(p);
  };
  if (!isObject(value)) {
    shape("A proposal is a JSON object.");
    return null;
  }
  const before = problems.length;
  if (value["schema"] !== PROPOSAL_SCHEMA) shape(`"schema" must be "${PROPOSAL_SCHEMA}".`, "schema");
  if (!isText(value["title"], PROPOSAL_TITLE_MAX)) shape(`"title" must be text of 1 to ${PROPOSAL_TITLE_MAX} characters.`, "title");
  if (!(PROPOSAL_ORIGINS as readonly unknown[]).includes(value["origin"])) shape(`"origin" must be one of ${PROPOSAL_ORIGINS.join(", ")}.`, "origin");
  if (value["reason"] !== undefined && !isText(value["reason"], PROPOSAL_REASON_MAX, 0)) shape(`"reason" must be text of at most ${PROPOSAL_REASON_MAX} characters.`, "reason");
  for (const key of Object.keys(value)) if (!["schema", "title", "origin", "reason", "steps"].includes(key)) shape(`Unknown field "${key}".`, key);
  const steps = value["steps"];
  if (!Array.isArray(steps) || steps.length === 0 || steps.length > PROPOSAL_STEPS_MAX) {
    shape(`"steps" must be a list of 1 to ${PROPOSAL_STEPS_MAX} steps.`, "steps");
    return null;
  }
  const allowed: Record<ProposalOp, readonly string[]> = {
    note: ["op", "target", "kind", "text"],
    remove: ["op", "target"],
    rename: ["op", "target", "name"],
    move: ["op", "target", "to", "project"],
    split: ["op", "target", "into"],
  };
  steps.forEach((s, i) => {
    if (!isObject(s)) return shape("A step is a JSON object.", undefined, i);
    const op = s["op"];
    if (!(PROPOSAL_OPS as readonly unknown[]).includes(op)) return shape(`"op" must be one of ${PROPOSAL_OPS.join(", ")}.`, "op", i);
    const known = allowed[op as ProposalOp];
    for (const key of Object.keys(s)) if (!known.includes(key)) shape(`Field "${key}" does not belong to a ${op} step.`, key, i);
    if (!isText(s["target"], PROPOSAL_REF_MAX)) shape(`"target" must name a type or member (1 to ${PROPOSAL_REF_MAX} characters).`, "target", i);
    switch (op as ProposalOp) {
      case "note":
        if (!(NOTE_ORDER_KINDS as readonly unknown[]).includes(s["kind"])) shape(`"kind" must be one of ${NOTE_ORDER_KINDS.join(", ")}.`, "kind", i);
        if (typeof s["text"] !== "string") shape(`"text" must say why, in one sentence.`, "text", i);
        break;
      case "rename":
        if (!isText(s["name"], PROPOSAL_NAME_MAX)) shape(`"name" must be the new simple name (1 to ${PROPOSAL_NAME_MAX} characters).`, "name", i);
        break;
      case "move":
        if (!isText(s["to"], PROPOSAL_REF_MAX, 0)) shape(`"to" must be the target namespace (for a member: the target type).`, "to", i);
        if (s["project"] !== undefined && !isText(s["project"], PROPOSAL_REF_MAX)) shape(`"project" must name a project.`, "project", i);
        break;
      case "split": {
        const into = s["into"];
        if (!Array.isArray(into) || into.length === 0 || into.length > PROPOSAL_SPLIT_PARTS_MAX) {
          shape(`"into" must list 1 to ${PROPOSAL_SPLIT_PARTS_MAX} new types.`, "into", i);
          break;
        }
        for (const part of into) {
          const ok =
            isObject(part) &&
            isText(part["name"], PROPOSAL_NAME_MAX) &&
            Array.isArray(part["members"]) &&
            part["members"].length > 0 &&
            part["members"].length <= PROPOSAL_SPLIT_MEMBERS_MAX &&
            part["members"].every((m) => isText(m, PROPOSAL_NAME_MAX)) &&
            Object.keys(part).every((k) => k === "name" || k === "members");
          if (!ok) shape(`Each new type needs a "name" and 1 to ${PROPOSAL_SPLIT_MEMBERS_MAX} "members".`, "into", i);
        }
        break;
      }
      case "remove":
        break;
    }
  });
  return problems.length === before ? (value as unknown as Proposal) : null;
}

/**
 * The shape of a proposal alone, without a model: the fields of the format, and per step the fields its operation
 * needs and takes (what the flat schema cannot say: it lists the fields of every operation in one step). For a tool
 * that checks a proposal file where no model is at hand; `checkProposal` checks the same first, then the targets.
 */
export function checkProposalShape(value: unknown): ProposalProblem[] {
  const problems: ProposalProblem[] = [];
  readShape(value, problems);
  return problems;
}

/** What `checkProposal` looks up in a model: types and projects by ID, the symbol index and members, the last two on first use. */
interface ModelLookups {
  /** The lists the lookups were built from and their lengths (`lookupShape`). */
  shape: unknown[];
  types: Map<string, TypeNode>;
  projects: Map<string, Model["projects"][number]>;
  index: SymbolIndex | null;
  members: MemberIndex | null;
}

/** The lists of a model the lookups read and their lengths: replacing or resizing one makes them stale. */
function lookupShape(model: Model): unknown[] {
  return [model.types, model.types.length, model.projects, model.projects.length, model.members, model.members?.length];
}

const lookupsByModel = new WeakMap<Model, ModelLookups>();

/**
 * The lookups of a model, built on its first check and kept as long as the model lives (the same rule as the base of
 * the previews: a model is taken to stay as it is once checked, the server never changes a loaded model). A model whose
 * lists were replaced or changed in size gets new ones.
 */
function lookupsOf(model: Model): ModelLookups {
  const found = freshLookups(model);
  if (found) return found;
  const made = newLookups(model, new Map<string, TypeNode>(model.types.map((t) => [t.id, t])));
  lookupsByModel.set(model, made);
  return made;
}

/** The lookups of a model if they are there and not stale. */
function freshLookups(model: Model): ModelLookups | null {
  const shape = lookupShape(model);
  const found = lookupsByModel.get(model);
  return found && found.shape.length === shape.length && found.shape.every((v, i) => v === shape[i]) ? found : null;
}

function newLookups(model: Model, types: Map<string, TypeNode>): ModelLookups {
  return { shape: lookupShape(model), types, projects: new Map(model.projects.map((p) => [p.id, p])), index: null, members: null };
}

/** Index warm-ups that have not finished, by model (`warmSymbolIndex`); whoever needs the index first finishes it. */
const warming = new WeakMap<Model, SymbolIndexSteps>();

/**
 * The symbol index of a model (`buildSymbolIndex`), built once per model object and shared by every check of it and by
 * whoever else asks (the server's model store), so a model holds one index, not one per user.
 */
export function symbolIndexOf(model: Model): SymbolIndex {
  const w = warming.get(model);
  if (w) return w.finish();
  const l = lookupsOf(model);
  return (l.index ??= symbolIndexSteps(model).finish());
}

/** Types between two looks at the clock while the lookups of a model are built in steps. */
const LOOKUP_STEP_TYPES = 2048;

/**
 * Builds what `symbolIndexOf` gives in steps (the lookups of the checks, then the index): a server warms it in short
 * turns of its event loop after a load instead of one block (about 0.25 s at 100,000 types). Whoever asks for the
 * index before the steps are done (`symbolIndexOf`, a check of a proposal) builds the rest at once and gets the same
 * index. `step(more)` builds while `more()` says so and returns the index once it is there. The model must not
 * change while the steps run; lists replaced or resized meanwhile make the steps start over on what the model is then.
 */
export function warmSymbolIndex(model: Model): SymbolIndexSteps {
  const known = warming.get(model);
  if (known) return known;
  const ready = freshLookups(model)?.index;
  if (ready) return { step: () => ready, finish: () => ready, done: true };
  let types: Map<string, TypeNode> | null = null;
  let at = 0;
  let shape = lookupShape(model);
  let index: SymbolIndexSteps | null = null;
  let result: SymbolIndex | null = null;
  const run = (more: () => boolean): SymbolIndex | null => {
    while (!result) {
      const now = lookupShape(model);
      if (now.length !== shape.length || now.some((v, i) => v !== shape[i])) {
        // The model's lists changed: start over on what it is now.
        shape = now;
        types = null;
        at = 0;
        index = null;
      }
      let lookups = freshLookups(model);
      if (!lookups) {
        // The types by ID first, as `lookupsOf` makes them (the same order; of two equal IDs the last one wins).
        types ??= new Map<string, TypeNode>();
        const list = model.types;
        while (at < list.length) {
          const end = Math.min(list.length, at + LOOKUP_STEP_TYPES);
          for (; at < end; at++) types.set(list[at]!.id, list[at]!);
          if (at < list.length && !more()) return null;
        }
        lookups = newLookups(model, types);
        lookupsByModel.set(model, lookups);
      }
      if (lookups.index) result = lookups.index;
      else {
        index ??= symbolIndexSteps(model);
        const built = index.step(more);
        if (!built) return null;
        // Lookups made anew meanwhile (by a check) are fresh as well: the index goes to the ones now kept.
        result = (freshLookups(model) ?? lookups).index ??= built;
      }
    }
    if (warming.get(model) === steps) warming.delete(model);
    return result;
  };
  const steps: SymbolIndexSteps = {
    step: run,
    finish: () => run(() => true)!,
    get done() {
      return result !== null;
    },
  };
  warming.set(model, steps);
  return steps;
}

/**
 * Checks a proposal against the format and the model: the shape, that every target names exactly one type, that the
 * names and namespaces are valid, and that no two steps contradict each other. Pure; neither argument is changed.
 */
export function checkProposal(value: unknown, model: Model): ProposalCheck {
  const problems: ProposalProblem[] = [];
  const proposal = readShape(value, problems);
  if (!proposal) return { ok: false, problems, proposal: null, steps: [] };

  // What the check looks up in the model is kept per model (`lookupsOf`): a preview checks again on every call.
  const lookups = lookupsOf(model);
  // Building the index costs more than the rest of the check on a large model; IDs do not need it.
  const index = () => (lookups.index ??= symbolIndexOf(model));
  const types = lookups.types;
  const projects = lookups.projects;
  const problem = (severity: ProposalProblem["severity"], code: ProposalProblemCode, step: number, field: string, message: string) =>
    problems.push({ severity, code, step, field, message });
  const error = (code: ProposalProblemCode, step: number, field: string, message: string) => problem("error", code, step, field, message);
  const warn = (step: number, field: string, message: string, note: ProposalNotice) => problems.push({ severity: "warning", code: "notice", step, field, message, note });

  const members = () => (lookups.members ??= new MemberIndex(model));
  /** "InvoiceService.Issue(Shop.Billing.Invoice)", or with the qualified name of the type. */
  const memberLabel = (m: Member, qualified = false) => {
    const t = types.get(m.type);
    const owner = qualified ? (t?.qualifiedName ?? "?") : (t?.name.replace(/<.*$/, "") ?? "?");
    return `${owner}.${memberDisplaySignature(members().signature(m), m.name, m.kind, t?.name ?? "")}`;
  };
  /** A type, or with `members` in the model a member: by ID, as a type name, or as `Type.Member`. */
  const resolveTarget = (ref: string, step: number, field = "target"): { type: TypeNode; member?: Member } | null => {
    const direct = types.get(ref);
    if (direct) return { type: direct };
    const byId = model.members ? members().byId.get(ref) : undefined;
    if (byId) {
      const t = types.get(byId.type);
      if (t) return { type: t, member: byId };
      error("unknownTarget", step, field, `"${ref}" is a member of a type the model does not list.`);
      return null;
    }
    const r = index().resolve(ref);
    if (r.ok) {
      const t = r.ids.length === 1 ? types.get(r.ids[0]!) : undefined;
      if (t) return { type: t };
      error("notAType", step, field, `"${ref}" is not a type or member (a project or namespace). Proposals change types and members.`);
      return null;
    }
    if (r.reason === "ambiguous") {
      error("ambiguousTarget", step, field, `"${ref}" matches several types (${r.candidates.map((c) => index().label(c) ?? c).join(", ")}). Use the qualified name or the ID.`);
      return null;
    }
    // Not a type: "Type.Member", with the type as in a scene.
    const parts = model.members ? splitMemberRef(ref) : null;
    if (parts) {
      let owner = types.get(parts.type);
      if (!owner) {
        const o = index().resolve(parts.type);
        if (!o.ok && o.reason === "ambiguous") {
          error("ambiguousTarget", step, field, `"${parts.type}" in "${ref}" matches several types. Use the qualified name of the type or the member ID.`);
          return null;
        }
        owner = o.ok && o.ids.length === 1 ? types.get(o.ids[0]!) : undefined;
      }
      if (owner) {
        const found = members().find(owner.id, parts.member);
        if (found.length === 1) return { type: owner, member: found[0]! };
        if (found.length > 1) {
          const shown = found.slice(0, 10).map((m) => memberLabel(m));
          error("ambiguousTarget", step, field, `"${ref}" matches several members (${shown.join(", ")}${found.length > 10 ? ", …" : ""}). Give the parameters, e.g. "${shown[0]}", or use the member ID.`);
          return null;
        }
        error("unknownTarget", step, field, `${owner.qualifiedName} has no member "${parts.member}".`);
        return null;
      }
    }
    error("unknownTarget", step, field, `"${ref}" names no type${model.members ? " or member" : ""} in the model.`);
    return null;
  };
  /** The checks of a step whose target is a member. */
  const memberStep = (out: ResolvedStep, m: Member, t: TypeNode, i: number): ResolvedStep | null => {
    out.memberId = m.id;
    const label = memberLabel(m, true);
    const fixed = MEMBER_FIXED_NAME_KINDS.has(m.kind) || m.name === ".ctor" || m.name === ".cctor";
    switch (out.op) {
      case "note": {
        const text = out.text.replace(/\s+/g, " ").trim();
        if (text === "") error("invalidText", i, "text", "Say in one sentence who or what uses it, or what to watch out for.");
        else if (text.length > NOTE_REASON_MAX) error("invalidText", i, "text", `At most ${NOTE_REASON_MAX} characters.`);
        break;
      }
      case "rename": {
        const name = out.name.trim();
        if (fixed) error("invalidName", i, "target", `${label} is a ${m.kind === "method" ? "constructor" : m.kind}: it has no name of its own to change.`);
        else if (!isIdentifier(name)) error("invalidName", i, "name", `"${out.name}" is not a member name: one identifier, without parameters.`);
        else if (name === m.name) error("noChange", i, "name", `${label} is already called ${m.name}.`);
        break;
      }
      case "move": {
        if (out.project !== undefined) error("shape", i, "project", "A member moves into a type (\"to\"); the type decides the project.");
        if (fixed) error("invalidName", i, "target", `${label} belongs to its type: a ${m.kind === "method" ? "constructor" : m.kind} cannot move on its own.`);
        const into = out.to.trim() === "" ? null : resolveTarget(out.to, i, "to");
        if (out.to.trim() === "") error("unknownTarget", i, "to", `"to" names the type ${label} goes into.`);
        if (!into) return null;
        if (into.member) {
          error("notAType", i, "to", `"${out.to}" is a member; a member moves into a type.`);
          return null;
        }
        if (into.type.id === t.id) error("noChange", i, "to", `${label} is already in ${t.qualifiedName}.`);
        out.toTypeId = into.type.id;
        const from = projects.get(t.project);
        const target = projects.get(into.type.project);
        if (target && !target.analyzed) warn(i, "to", `${target.name} could not be analysed: the preview does not know its types and relations.`, { key: "projectNotAnalysed", values: { project: target.name } });
        if (from && target && from.isTest !== target.isTest) warn(i, "to", `This moves ${m.name} between test code and production code.`, { key: "testAndProduction", values: { name: m.name } });
        break;
      }
      case "split":
        error("notAType", i, "target", `${label} is a member: split takes a type and names its members in "into".`);
        break;
      case "remove":
        break;
    }
    return out;
  };
  const resolveProject = (ref: string, step: number): string | null => {
    if (projects.has(ref)) return ref;
    const exact = model.projects.filter((p) => p.name === ref);
    const found = exact.length > 0 ? exact : model.projects.filter((p) => p.name.toLowerCase() === ref.toLowerCase());
    if (found.length === 1) return found[0]!.id;
    if (found.length > 1) error("ambiguousTarget", step, "project", `"${ref}" matches several projects. Use the project ID.`);
    else error("unknownTarget", step, "project", `"${ref}" names no project in the model.`);
    return null;
  };

  const resolved: (ResolvedStep | null)[] = proposal.steps.map((step, i) => {
    const found = resolveTarget(step.target, i);
    if (!found) return null;
    const t = found.type;
    const out = { ...step, targetId: t.id } as ResolvedStep;
    if (found.member) return memberStep(out, found.member, t, i);
    switch (step.op) {
      case "note": {
        const text = step.text.replace(/\s+/g, " ").trim();
        if (text === "") error("invalidText", i, "text", "Say in one sentence who or what uses it, or what to watch out for.");
        else if (text.length > NOTE_REASON_MAX) error("invalidText", i, "text", `At most ${NOTE_REASON_MAX} characters.`);
        break;
      }
      case "rename": {
        const name = renamedTypeName(t.name, step.name);
        if (name === null) error("invalidName", i, "name", `"${step.name}" is not a type name, or it changes the number of type parameters of ${t.name}.`);
        else if (name === t.name) error("noChange", i, "name", `${t.qualifiedName} is already called ${t.name}.`);
        break;
      }
      case "move": {
        if (!isNamespace(step.to)) error("invalidNamespace", i, "to", `"${step.to}" is not a namespace: identifiers joined by dots, e.g. "Shop.Tax".`);
        if (t.outer !== null) {
          const outer = types.get(t.outer);
          error("nestedType", i, "target", `${t.qualifiedName} is nested in ${outer?.qualifiedName ?? "another type"}. Move the outer type, or make it a top-level type first.`);
        }
        const projectId = step.project !== undefined ? resolveProject(step.project, i) : t.project;
        if (projectId === null) return null;
        out.projectId = projectId;
        if (projectId === t.project && step.to === t.ns) error("noChange", i, "to", `${t.qualifiedName} is already in ${step.to === "" ? "the global namespace" : step.to}.`);
        const target = projects.get(projectId);
        if (target && !target.analyzed) warn(i, "project", `${target.name} could not be analysed: the preview does not know its types and relations.`, { key: "projectNotAnalysed", values: { project: target.name } });
        if (target && projects.get(t.project) && target.isTest !== projects.get(t.project)!.isTest)
          warn(i, "project", `This moves ${t.name} between test code and production code.`, { key: "testAndProduction", values: { name: t.name } });
        break;
      }
      case "split": {
        for (const part of step.into) {
          if (!isIdentifier(plainTypeName(part.name))) error("invalidName", i, "into", `"${part.name}" is not a type name.`);
        }
        if (model.members) {
          const names = new Set(model.members.filter((m) => m.type === t.id).map((m) => m.name));
          for (const part of step.into) for (const m of part.members) if (!names.has(m)) error("unknownMember", i, "into", `${t.name} has no member "${m}".`);
        }
        break;
      }
      case "remove":
        break;
    }
    return out;
  });

  // --- contradictions: per type or member, and between an outer type that is removed and steps on what it holds ---
  const ops = new Map<string, { op: ProposalOp; step: number; kind?: string }[]>();
  resolved.forEach((s, i) => {
    if (!s) return;
    const key = s.memberId ?? s.targetId;
    const list = ops.get(key) ?? [];
    const entry: { op: ProposalOp; step: number; kind?: string } = { op: s.op, step: i };
    if (s.op === "note") entry.kind = s.kind;
    list.push(entry);
    ops.set(key, list);
  });
  const name = (id: string) => {
    const m = model.members ? members().byId.get(id) : undefined;
    return m ? memberLabel(m, true) : (types.get(id)?.qualifiedName ?? id);
  };
  for (const [id, list] of ops) {
    const removal = list.find((e) => e.op === "remove");
    // One change per member: a rename and a move of the same member in one proposal cannot be checked step by step
    // (each would look for the other's result). Notes of other kinds may stand beside each other.
    // With a removal the loop below reports every other step on it.
    if (!removal && model.members && members().byId.has(id)) {
      const first = list[0]!;
      for (const e of list.slice(1)) {
        if (e.op === "note" && first.op === "note") continue;
        if (e.op !== first.op) error("conflictingSteps", e.step, "target", `Step ${first.step + 1} already ${first.op}s ${name(id)}: one step per member (rename it in a proposal of its own).`);
      }
    }
    for (const e of list) {
      if (removal && e !== removal) {
        error("conflictingSteps", e.step, "target", `Step ${removal.step + 1} removes ${name(id)}; step ${e.step + 1} cannot also ${e.op === "note" ? "note" : e.op} it.`);
        continue;
      }
      const first = list.find((f) => f.op === e.op && f.kind === e.kind);
      if (first && first !== e) error("conflictingSteps", e.step, "target", `Step ${first.step + 1} already ${e.op === "note" ? `notes ${name(id)} as ${e.kind}` : `${e.op}s ${name(id)}`}.`);
    }
  }
  if (model.members) {
    // Two member steps that end on one signature in one type (two renames to the same name and parameters, or a rename
    // and a move into that type): the type would declare it twice. The signature of a move stays (as in the preview).
    const arrivals = new Map<string, { step: number; label: string }>();
    resolved.forEach((s, i) => {
      if (!s || s.memberId === undefined || (s.op !== "rename" && s.op !== "move")) return;
      const m = members().byId.get(s.memberId)!;
      const sig = members().signature(m);
      const into = s.op === "move" ? s.toTypeId : s.targetId;
      if (into === undefined) return;
      const arriving = s.op === "rename" ? renamedSignature(sig, m.name, s.name.trim()) : sig;
      const key = `${into}\u0000${arriving}`;
      const first = arrivals.get(key);
      const label = `${types.get(into)?.qualifiedName ?? into}.${memberDisplaySignature(arriving, s.op === "rename" ? s.name.trim() : m.name, m.kind, types.get(into)?.name ?? "")}`;
      if (first) error("conflictingSteps", i, s.op === "move" ? "to" : "name", `Step ${first.step + 1} already makes ${first.label}; step ${i + 1} would make it a second time.`);
      else arrivals.set(key, { step: i, label });
    });
  }
  // A split takes members by name: each once, and none that another step removes, renames, moves or notes.
  resolved.forEach((s, i) => {
    if (!s || s.op !== "split" || s.memberId !== undefined) return;
    const named = new Set<string>();
    for (const part of s.into) {
      for (const name of part.members) {
        if (named.has(name)) error("conflictingSteps", i, "into", `${name} is named twice in step ${i + 1}: a member goes into one new type.`);
        named.add(name);
      }
    }
    if (model.members) {
      resolved.forEach((o, j) => {
        if (!o || j === i || o.memberId === undefined || o.targetId !== s.targetId) return;
        const m = members().byId.get(o.memberId)!;
        if (named.has(m.name)) error("conflictingSteps", j, "target", `Step ${i + 1} splits ${memberLabel(m, true)} off into a new type; step ${j + 1} cannot also ${o.op} it (one step per member).`);
      });
    }
  });

  const removedAt = new Map<string, number>();
  resolved.forEach((s, i) => {
    if (s?.op === "remove" && s.memberId === undefined) removedAt.set(s.targetId, i);
  });
  if (removedAt.size > 0) {
    resolved.forEach((s, i) => {
      if (!s) return;
      // A member goes with its type; a type with its outer types.
      const start = s.memberId !== undefined ? s.targetId : (types.get(s.targetId)?.outer ?? null);
      for (let outer = start, guard = 0; outer !== null && guard < 64; outer = types.get(outer)?.outer ?? null, guard++) {
        const at = removedAt.get(outer);
        if (at !== undefined && at !== i) {
          error("conflictingSteps", i, "target", `Step ${at + 1} removes ${name(outer)}, and ${name(s.memberId ?? s.targetId)} with it.`);
          break;
        }
      }
      // A member cannot go into a type that a step removes.
      for (let into = s.toTypeId ?? null, guard = 0; into !== null && guard < 64; into = types.get(into)?.outer ?? null, guard++) {
        const at = removedAt.get(into);
        if (at !== undefined && at !== i) {
          error("conflictingSteps", i, "to", `Step ${at + 1} removes ${name(into)}; ${name(s.memberId ?? s.targetId)} cannot move into it.`);
          break;
        }
      }
    });
  }

  const ok = !problems.some((p) => p.severity === "error");
  return { ok, problems, proposal, steps: ok ? (resolved as ResolvedStep[]) : [] };
}

/** One line per problem, for an agent or a test: "Step 2 (to): "Shop..Tax" is not a namespace …". */
export function proposalProblemText(p: ProposalProblem): string {
  const where = p.step !== undefined ? `Step ${p.step + 1}${p.field ? ` (${p.field})` : ""}` : p.field ? `Proposal (${p.field})` : "Proposal";
  return `${where}: ${p.message}`;
}
