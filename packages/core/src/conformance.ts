/**
 * Conformance check for a provider's output: IDs unique, references resolvable, counts
 * consistent. `checkModel` covers the first two as far as a reader needs them to load the file; this adds what a
 * provider owes beyond that: the counts within the model and against the answer of `export_model`, the references of
 * the optional analyses, lists against their totals and caps, and facts that contradict each other. Run it after schema
 * validation, as `checkModel`.
 *
 * Errors break the contract. Warnings mark a model that is valid but likely not what the provider meant: a reader
 * copes with it. Infos are no faults (`IssueLevel`). The checks of this file never refuse a model the server loads:
 * the server asks `checkModel` only.
 *
 * A part a provider leaves out is never an issue: a model without members, without relations between members or
 * without an analysis is complete as far as it goes. Only what a file says is checked against what else it says. Every
 * check is one pass over a list; the issues of one code are named up to `ISSUES_PER_CODE` and counted beyond.
 */

import { inspectModel, IssueList, type Issue } from "./check.js";
import { ANALYSES, EDGE_KINDS, type Analyses, type Edge, type Member, type Model, type TypeNode } from "./model.js";
import { EXPORT_PARTS, type ExportModelResult } from "./provider.js";

export interface ConformanceOptions {
  /**
   * The answer of the `export_model` call that wrote the file, as `parseExportResult` read it. Its counts must match
   * the file: `projects`, `types` and `edges` (type relations) count the rows of those arrays, `members` the rows of
   * `members` (0 without them). An answer that names no counts (`countsUnknown`: the file was current, said before the
   * solution was loaded) is not compared; its revision and parts still are.
   */
  result?: ExportModelResult;
  /** The `counts` of the answer alone. `result` is the safer way: it knows an answer without counts. */
  counts?: ExportModelResult["counts"];
}

const ABSOLUTE = /^([a-zA-Z]:)?[\\/]/;

/**
 * Which analysis explains a fact on a type or member: without its object under `analyses` a reader cannot tell what the
 * fact means, or what its absence means.
 */
const TYPE_FACTS: [analysis: keyof Analyses, fields: readonly (keyof TypeNode)[]][] = [
  ["usage", ["usage", "reachedVia"]],
  ["notes", ["notes", "aiTags"]],
  ["fingerprints", ["hash"]],
  ["tests", ["testReach"]],
  ["summaries", ["summary"]],
  ["semantics", ["domain", "responsibility", "context", "domainExplicitlyNone", "responsibilityExplicitlyNone", "contextExplicitlyNone"]],
  ["attributes", ["attributes"]],
  ["testedBy", ["testedBy", "testedByTotal", "testedByTypes", "testedByTypesTotal"]],
  ["diagnostics", ["diagnostics"]],
  ["effects", ["effects", "effectsPropagated"]],
  ["lifecycle", ["lifecycle"]],
  ["insights", ["insights", "insightsTotal"]],
];
const MEMBER_FACTS: [analysis: keyof Analyses, fields: readonly (keyof Member)[]][] = [
  ["usage", ["usage", "reachedVia"]],
  ["notes", ["notes", "aiTags"]],
  ["fingerprints", ["hash", "bodyHash"]],
  ["tests", ["testReach"]],
  ["summaries", ["summary"]],
  ["semantics", ["domain", "domainExplicitlyNone"]],
  ["attributes", ["attributes", "authorization"]],
  ["returnsSemantic", ["returnsSemantic"]],
  ["testedBy", ["testedBy", "testedByTotal", "testedByTypes", "testedByTypesTotal"]],
  ["effects", ["effects", "effectsPropagated", "effectsVia"]],
  ["insights", ["insights", "insightsTotal"]],
];

/** `checkModel` plus what a provider owes beyond a loadable file. */
export function checkConformance(model: Model, options: ConformanceOptions = {}): Issue[] {
  const { issues, compact } = inspectModel(model);
  // Without its lists the model cannot be looked at further (`missing-list`).
  if (!Array.isArray(model.projects) || !Array.isArray(model.types) || !Array.isArray(model.edges)) return issues;
  const err = (code: string, at: string, message: string) => issues.push({ level: "error", code, at, message });
  const warn = (code: string, at: string, message: string) => issues.push({ level: "warning", code, at, message });
  // The checks added later name the first issues of a code and count the rest.
  const list = new IssueList(issues);
  const flag = (code: string, at: string, message: string) => list.add("warning", code, at, message);
  const note = (code: string, at: string, message: string) => list.add("info", code, at, message);

  // --- against the answer of export_model ---
  const result = options.result;
  const c = result ? (result.countsUnknown ? undefined : result.counts) : options.counts;
  if (result?.countsUnknown) note("counts-not-compared", "/counts", "The answer of export_model names no counts (the file was current before the solution was loaded): nothing to compare");
  if (c) {
    const rows: [keyof ExportModelResult["counts"], number][] = [
      ["projects", model.projects.length],
      ["types", model.types.length],
      ["members", model.members?.length ?? 0],
      ["edges", model.edges.length],
    ];
    for (const [name, inFile] of rows) {
      const said = c[name];
      if (typeof said !== "number") err("count-missing", `/counts/${name}`, `export_model gave no count of ${name}`);
      else if (said !== inFile) err("count-mismatch", `/counts/${name}`, `export_model counted ${said} ${name}, the file has ${inFile}`);
    }
  }
  if (result) {
    if (result.schema !== model.schema) flag("result-schema-mismatch", "/schema", `export_model answered schema "${result.schema}", the file says "${model.schema}"`);
    const revision = model.source?.revision;
    if (result.revision !== undefined && revision !== undefined && result.revision !== revision) flag("result-revision-mismatch", "/source/revision", `export_model answered revision "${result.revision}", the file says "${revision}"`);
    const parts = model.source?.parts;
    if (Array.isArray(result.parts) && Array.isArray(parts) && [...result.parts].sort().join() !== [...parts].sort().join()) {
      flag("result-parts-mismatch", "/source/parts", `export_model answered the parts ${result.parts.join(", ") || "(none)"}, the file names ${parts.join(", ") || "(none)"}`);
    }
  }

  // --- within the model ---
  const types = new Map(model.types.map((t, i) => [t.id, { t, i }]));
  if (model.members) {
    const listed = new Map<string, number>();
    model.members.forEach((m, i) => {
      const at = `/members/${i}`;
      // A constructor the compiler supplies (`implicit`) and a primary constructor (`primary`) are listed but not counted
      // in the metrics of their type (AICB 0.5.530.208).
      if (m.implicit !== true && m.primary !== true) listed.set(m.type, (listed.get(m.type) ?? 0) + 1);
      const owner = types.get(m.type)?.t;
      if (m.loc > m.end - m.start + 1) warn("member-loc-over-span", `${at}/loc`, `Member "${m.id}" has ${m.loc} ${m.loc === 1 ? "line" : "lines"} of code in a span of ${m.end - m.start + 1} ${m.end - m.start + 1 === 1 ? "line" : "lines"}`);
      const file = owner && m.file !== null ? owner.files[m.file] : undefined;
      if (file && (m.start < file.start || m.end > file.end)) {
        warn("member-outside-span", at, `Member "${m.id}" (lines ${m.start}–${m.end}) lies outside its type's span ${file.start}–${file.end} in ${file.path}`);
      }
    });
    // A provider may count members it does not list (compiler-generated ones, say), never fewer than it lists.
    for (const [id, n] of listed) {
      const found = types.get(id);
      if (found && n > found.t.metrics.members) {
        warn("members-over-count", `/types/${found.i}/metrics/members`, `Type "${id}" lists ${n} ${n === 1 ? "member" : "members"} but counts ${found.t.metrics.members}`);
      }
    }
  }

  model.types.forEach((t, i) => {
    for (const [name, value] of Object.entries(t.metrics)) {
      if (value !== undefined && (!Number.isFinite(value) || value < 0)) err("bad-metric", `/types/${i}/metrics/${name}`, `Metric ${name} of "${t.id}" must be a number of at least 0`);
    }
  });

  // Roots of the usage analysis: `roots` counts per kind; `entryPoint` also counts files without a node, so the
  // nodes marked as a root of a kind are never more than the count.
  const usage = model.analyses?.usage;
  if (usage) {
    const marked = new Map<string, number>();
    for (const n of [...model.types, ...(model.members ?? [])]) {
      if (n.usage?.state === "root" && n.usage.root) marked.set(n.usage.root, (marked.get(n.usage.root) ?? 0) + 1);
    }
    for (const [kind, n] of marked) {
      const counted = usage.roots?.[kind];
      if (counted === undefined || n > counted) warn("usage-roots-count", `/analyses/usage/roots/${kind}`, `${n} ${n === 1 ? "node is a root" : "nodes are roots"} of kind ${kind}, the analysis counts ${counted ?? "none"}`);
    }
    const projects = new Set(model.projects.map((p) => p.id));
    usage.notJudged?.forEach((id, j) => {
      if (!projects.has(id)) warn("unknown-not-judged-project", `/analyses/usage/notJudged/${j}`, `"${id}" is not a known project`);
    });
  }

  // --- what the file says against what else it says ---
  const projectIds = new Set(model.projects.map((p) => p.id));
  const typeIds = new Set<string>(types.keys());
  /**
   * Member ID → the ID of its type; null for a model without members, or with an empty list of them: then no reference
   * to a member can be judged (a file cut down to its types still names members in its analyses).
   */
  const memberTypes = model.members && model.members.length > 0 ? new Map(model.members.map((m) => [m.id, m.type])) : null;
  const analyses: Analyses = model.analyses ?? {};

  const isType = (id: string) => typeIds.has(id);
  /** Member references are judged only where the model lists members. */
  const isMember = (id: string) => memberTypes === null || memberTypes.has(id);
  const isProject = (id: string) => projectIds.has(id);
  /** A type or a member; anything where the model lists no members (the ID may be one of a member). */
  const isNode = (id: string) => typeIds.has(id) || memberTypes === null || memberTypes.has(id);
  /** A list of IDs against the known ones: each unknown one is an issue. */
  const refs = (ids: unknown, known: (id: string) => boolean, code: string, at: string, what: string) => {
    if (!Array.isArray(ids)) return;
    ids.forEach((id, j) => {
      if (typeof id === "string" && !known(id)) flag(code, `${at}/${j}`, `"${id}" is not ${what}`);
    });
  };
  /** A total that counts all against the list it counts: never fewer than the list holds. */
  const total = (listed: unknown, said: unknown, at: string, name: string) => {
    if (Array.isArray(listed) && typeof said === "number" && said < listed.length) flag("total-below-list", at, `${name} is ${said}, the list beside it holds ${listed.length}`);
  };
  /** A list against the most entries its analysis says it holds. */
  const capped = (listed: unknown, cap: unknown, at: string, name: string) => {
    if (Array.isArray(listed) && typeof cap === "number" && cap > 0 && listed.length > cap) flag("list-over-cap", at, `${name} holds ${listed.length}, its analysis says at most ${cap}`);
  };

  checkSource(model, compact?.problem === undefined ? compact?.valid : undefined, flag, note);
  checkOuterCycles(model, types, list);

  // Facts on types and members without their analysis: per analysis how many nodes, and the first of them.
  const factsWithout = new Map<string, { n: number; at: string }>();
  const fact = (analysis: string, at: string) => {
    const f = factsWithout.get(analysis);
    if (f) f.n++;
    else factsWithout.set(analysis, { n: 1, at });
  };
  const missingTypeFacts = TYPE_FACTS.filter(([a]) => analyses[a] === undefined);
  const missingMemberFacts = MEMBER_FACTS.filter(([a]) => analyses[a] === undefined);
  const layerRules = analyses.layers?.rules;
  const testedByCap = analyses.testedBy?.cap;
  const testedByTypesCap = analyses.testedBy?.typesCap;
  const lifecycleCap = analyses.lifecycle?.cap;
  const diagnosticsNotRun = analyses.diagnostics?.verdict === "notRun";

  /** The facts types and members share. `files`: how many files the owning type has (the index of a note). */
  const node = (n: TypeNode | Member, at: string, files: number) => {
    const u = n.usage;
    if (u) {
      if (u.state === "root" && !u.root) flag("root-without-kind", `${at}/usage`, `"${n.id}" is a root without the kind of root`);
      if (u.state !== "root" && u.root) flag("root-kind-without-root", `${at}/usage`, `"${n.id}" names the root kind ${u.root} but its state is ${u.state}`);
    }
    const via = n.reachedVia;
    if (via) {
      if (typeof via.from === "string" && !isNode(via.from)) flag("unknown-reached-via", `${at}/reachedVia/from`, `"${via.from}" is no type or member of the model`);
      if (typeof via.userNode === "string" && !isNode(via.userNode)) flag("unknown-reached-via", `${at}/reachedVia/userNode`, `"${via.userNode}" is no type or member of the model`);
    }
    if (n.domain && n.domainExplicitlyNone) flag("value-and-explicitly-none", `${at}/domain`, `"${n.id}" has a domain and says it has none`);
    n.testedBy?.forEach((t, j) => {
      if (!typeIds.has(t.testType)) flag("unknown-tested-by", `${at}/testedBy/${j}/testType`, `"${t.testType}" is no type of the model`);
      if (!isMember(t.testMethod)) flag("unknown-tested-by", `${at}/testedBy/${j}/testMethod`, `"${t.testMethod}" is no member of the model`);
    });
    n.testedByTypes?.forEach((t, j) => {
      if (!typeIds.has(t.testType)) flag("unknown-tested-by", `${at}/testedByTypes/${j}/testType`, `"${t.testType}" is no type of the model`);
    });
    total(n.testedBy, n.testedByTotal, `${at}/testedByTotal`, "testedByTotal");
    total(n.testedByTypes, n.testedByTypesTotal, `${at}/testedByTypesTotal`, "testedByTypesTotal");
    capped(n.testedBy, testedByCap, `${at}/testedBy`, "testedBy");
    capped(n.testedByTypes, testedByTypesCap, `${at}/testedByTypes`, "testedByTypes");
    total(n.insights, n.insightsTotal, `${at}/insightsTotal`, "insightsTotal");
    if (n.effectsPropagated) {
      const own = new Set<string>(n.effects ?? []);
      for (const token of n.effectsPropagated) {
        if (!own.has(token)) flag("propagated-effect-not-in-effects", `${at}/effectsPropagated`, `"${n.id}" names ${token} as arriving through calls, but not among its effects`);
      }
    }
    n.notes?.forEach((k, j) => {
      if (k.file !== undefined && (!Number.isInteger(k.file) || k.file < 0 || k.file >= files)) flag("bad-note-file", `${at}/notes/${j}/file`, `File index ${k.file} out of range (the type has ${files} ${files === 1 ? "file" : "files"})`);
    });
  };

  model.types.forEach((t, i) => {
    const at = `/types/${i}`;
    for (const [analysis, fields] of missingTypeFacts) if (fields.some((f) => t[f] !== undefined)) fact(analysis, at);
    node(t, at, t.files.length);
    if (t.role && t.roleExplicitlyNone) flag("value-and-explicitly-none", `${at}/role`, `"${t.id}" has a role and says it has none`);
    if (t.responsibility && t.responsibilityExplicitlyNone) flag("value-and-explicitly-none", `${at}/responsibility`, `"${t.id}" has a responsibility and says it has none`);
    if (t.context && t.contextExplicitlyNone) flag("value-and-explicitly-none", `${at}/context`, `"${t.id}" has a context and says it has none`);
    if (t.layerRule !== undefined) {
      if (t.layer?.source !== "rule") flag("layer-rule-without-rule", `${at}/layerRule`, `"${t.id}" names a layer rule, but its layer does not come from a rule`);
      if (Array.isArray(layerRules) && (!Number.isInteger(t.layerRule) || t.layerRule < 0 || t.layerRule >= layerRules.length)) flag("bad-layer-rule", `${at}/layerRule`, `Rule ${t.layerRule} is no position in analyses.layers.rules (${layerRules.length} ${layerRules.length === 1 ? "rule" : "rules"})`);
    }
    for (const f of t.files) {
      if (ABSOLUTE.test(f.path)) flag("absolute-path", `${at}/files`, `"${f.path}": paths should be relative to the solution directory`);
    }
    if (t.diagnostics && diagnosticsNotRun) flag("not-run-with-results", `${at}/diagnostics`, `"${t.id}" carries compiler diagnostics, but analyses.diagnostics says the compilation was not run`);
    const life = t.lifecycle;
    if (life) {
      refs(life.createdBy, isMember, "unknown-lifecycle-ref", `${at}/lifecycle/createdBy`, "a member of the model");
      refs(life.providedBy, isMember, "unknown-lifecycle-ref", `${at}/lifecycle/providedBy`, "a member of the model");
      refs(life.injectedInto, isType, "unknown-lifecycle-ref", `${at}/lifecycle/injectedInto`, "a type of the model");
      refs(life.referencedBy, isType, "unknown-lifecycle-ref", `${at}/lifecycle/referencedBy`, "a type of the model");
      for (const bucket of ["createdBy", "providedBy", "injectedInto", "referencedBy"] as const) {
        total(life[bucket], life[`${bucket}Total`], `${at}/lifecycle/${bucket}Total`, `${bucket}Total`);
        capped(life[bucket], lifecycleCap, `${at}/lifecycle/${bucket}`, bucket);
      }
    }
  });

  model.members?.forEach((m, i) => {
    const at = `/members/${i}`;
    for (const [analysis, fields] of missingMemberFacts) if (fields.some((f) => m[f] !== undefined)) fact(analysis, at);
    node(m, at, types.get(m.type)?.t.files.length ?? 0);
    const overrides = typeof m.overrides === "string" ? [m.overrides] : (m.overrides ?? []);
    for (const id of overrides) {
      const owner = memberTypes!.get(id);
      if (owner === undefined) flag("unknown-overrides", `${at}/overrides`, `"${id}" is no member of the model`);
      else if (id === m.id || owner === m.type) flag("overrides-own-type", `${at}/overrides`, `"${m.id}" overrides a member of its own type`);
    }
    m.implements?.forEach((id, j) => {
      if (!memberTypes!.has(id)) flag("unknown-implements", `${at}/implements/${j}`, `"${id}" is no member of the model`);
    });
    if (m.enumMember === true && m.kind !== "field") flag("flag-kind-mismatch", `${at}/kind`, `"${m.id}" is marked as an enum member, but its kind is ${m.kind}`);
    if ((m.implicit === true || m.primary === true) && m.kind !== "constructor") flag("flag-kind-mismatch", `${at}/kind`, `"${m.id}" is marked as ${m.implicit === true ? "an implicit" : "a primary"} constructor, but its kind is ${m.kind}`);
    if ((m.enumMember === true || m.implicit === true) && m.usage) flag("usage-not-carried", `${at}/usage`, `"${m.id}" is ${m.enumMember === true ? "an enum member" : "an implicit constructor"}: its use is its type's, it carries none`);
    if (m.effectsVia) {
      const propagated = new Set<string>(m.effectsPropagated ?? []);
      for (const [token, step] of Object.entries(m.effectsVia)) {
        if (!propagated.has(token)) flag("effects-via-not-propagated", `${at}/effectsVia/${token}`, `"${m.id}" names a step for ${token}, which is not among its effectsPropagated`);
        if (typeof step === "string" && !isNode(step)) flag("unknown-effects-via", `${at}/effectsVia/${token}`, `"${step}" is no member or type of the model`);
      }
    }
  });
  for (const [analysis, f] of factsWithout) {
    flag("facts-without-analysis", f.at, `${f.n} ${f.n === 1 ? "type or member carries" : "types and members carry"} facts of the analysis "${analysis}", but analyses.${analysis} is missing: it says what they mean and what their absence means`);
  }

  // --- relations ---
  const edge = (e: Edge, at: string, typeEdge: boolean) => {
    if (typeof e.generatedCount === "number" && e.generatedCount > e.count) flag("generated-over-count", `${at}/generatedCount`, `generatedCount ${e.generatedCount} is above count ${e.count}: it counts the locations of count that are in generated code`);
    if (e.uncertainReason !== undefined && e.uncertain !== true) flag("reason-without-uncertain", `${at}/uncertainReason`, `The relation gives the reason ${e.uncertainReason} but is not marked uncertain`);
    if (!typeEdge) return;
    if (e.implementations !== undefined || e.implementationsTotal !== undefined || e.implementationsPartial !== undefined) {
      if (e.kind !== "inject") flag("implementations-not-inject", `${at}/implementations`, `Implementations belong on an inject relation; this one is of kind ${e.kind}`);
      refs(e.implementations, isType, "unknown-implementation", `${at}/implementations`, "a type of the model");
      total(e.implementations, e.implementationsTotal, `${at}/implementationsTotal`, "implementationsTotal");
    }
  };
  const otherKinds = new Map<string, number>();
  model.edges.forEach((e, i) => {
    edge(e, `/edges/${i}`, true);
    if (!(EDGE_KINDS as readonly string[]).includes(e.kind)) otherKinds.set(e.kind, (otherKinds.get(e.kind) ?? 0) + 1);
  });
  model.memberEdges?.forEach((e, i) => edge(e, `/memberEdges/${i}`, false));
  if (compact && compact.generatedOverCount.count > 0) {
    const g = compact.generatedOverCount;
    flag("generated-over-count", `/memberEdgesCompact/rows/${g.first[0]}`, `${g.count} ${g.count === 1 ? "row has" : "rows have"} a generatedCount above their count (first: ${g.first.join(", ")})`);
  }
  for (const [kind, n] of otherKinds) note("other-edge-kind", "/edges", `${n} ${n === 1 ? "relation is" : "relations are"} of the kind "${kind}", which is none of ${EDGE_KINDS.join(", ")}: readers treat it like "use"`);

  checkAnalyses(analyses, { refs, total, capped, isType, isMember, isProject, flag });
  list.close();
  return issues;
}

type Say = (code: string, at: string, message: string) => void;

/**
 * `source`: its counts against the lists, its parts against what the file holds. `compactRows`: the valid rows of the
 * compact member relations, when the file has that form and it can be read.
 */
function checkSource(model: Model, compactRows: number | undefined, flag: Say, note: Say): void {
  const source = model.source;
  if (typeof source !== "object" || source === null) return;
  const counts = source.counts;
  if (typeof counts === "object" && counts !== null) {
    const rows: [keyof typeof counts, number][] = [
      ["projects", model.projects.length],
      ["types", model.types.length],
      ["members", model.members?.length ?? 0],
      ["edges", model.edges.length],
      ["memberEdges", model.memberEdges?.length ?? compactRows ?? 0],
    ];
    for (const [name, inFile] of rows) {
      const said = counts[name];
      if (typeof said === "number" && said !== inFile) flag("source-count-mismatch", `/source/counts/${name}`, `source.counts says ${said} ${name}, the file has ${inFile}`);
    }
  }
  if (Array.isArray(source.parts)) {
    const analyses = (model.analyses ?? {}) as Record<string, unknown>;
    const relations = model.memberEdges !== undefined || model.memberEdgesCompact !== undefined;
    // The parts that add something else than an analysis of their name.
    const held: Record<string, boolean> = {
      members: model.members !== undefined,
      memberEdges: relations,
      memberEdgesCompact: relations,
      packageAudit: model.analyses?.references !== undefined,
      layerRules: model.analyses?.layers !== undefined,
      effectsVia: analyses.effects !== undefined,
    };
    source.parts.forEach((part, j) => {
      if (!(EXPORT_PARTS as readonly string[]).includes(part)) note("other-part", `/source/parts/${j}`, `"${part}" is none of the parts of export_model this version knows; what it added is not looked at`);
      else if (!(held[part] ?? analyses[part] !== undefined)) flag("part-without-data", `/source/parts/${j}`, `source.parts names "${part}", but the file does not hold ${part in held ? "what it adds" : `analyses.${part}`}`);
    });
  }
  source.files?.forEach((f, j) => {
    if (typeof f?.path === "string" && ABSOLUTE.test(f.path)) flag("absolute-path", `/source/files/${j}/path`, `"${f.path}": paths should be relative to the solution directory`);
  });
  for (const name of Object.keys(model.analyses ?? {})) {
    if (!(ANALYSES as readonly string[]).includes(name)) note("other-analysis", `/analyses/${name}`, `"${name}" is none of the analyses this version knows; readers ignore it`);
  }
}

/** Outer types that lead back to themselves over more than one step (`outer-self` is the one-step case of `checkModel`). */
function checkOuterCycles(model: Model, types: ReadonlyMap<string, { i: number }>, list: IssueList): void {
  const n = model.types.length;
  const outer = new Int32Array(n).fill(-1);
  model.types.forEach((t, i) => {
    if (typeof t.outer === "string") outer[i] = types.get(t.outer)?.i ?? -1;
  });
  /** 0: not seen, 1: on the walk that is under way, 2: done. */
  const state = new Uint8Array(n);
  const path: number[] = [];
  for (let i = 0; i < n; i++) {
    if (state[i] !== 0) continue;
    path.length = 0;
    let j = i;
    while (j >= 0 && state[j] === 0) {
      state[j] = 1;
      path.push(j);
      j = outer[j]!;
    }
    if (j >= 0 && state[j] === 1) {
      const loop = path.slice(path.indexOf(j));
      if (loop.length > 1) {
        const names = loop.slice(0, 5).map((k) => `"${model.types[k]!.id}"`).join(" in ");
        list.add("error", "outer-cycle", `/types/${j}/outer`, `The outer types form a loop: ${names}${loop.length > 5 ? " ..." : ""} in "${model.types[j]!.id}"`);
      }
    }
    for (const k of path) state[k] = 2;
  }
}

interface AnalysisChecks {
  refs: (ids: unknown, known: (id: string) => boolean, code: string, at: string, what: string) => void;
  total: (listed: unknown, said: unknown, at: string, name: string) => void;
  capped: (listed: unknown, cap: unknown, at: string, name: string) => void;
  isType: (id: string) => boolean;
  isMember: (id: string) => boolean;
  isProject: (id: string) => boolean;
  flag: Say;
}

/** The analyses that name nodes of the model: every ID they name must be one, every total at least its list. */
function checkAnalyses(analyses: Analyses, x: AnalysisChecks): void {
  const { refs, total, capped, isType, isMember, isProject, flag } = x;
  const one = (id: unknown, known: (id: string) => boolean, code: string, at: string, what: string) => {
    if (typeof id === "string" && !known(id)) flag(code, at, `"${id}" is not ${what}`);
  };

  const cycles = analyses.cycles;
  if (cycles) {
    for (const [name, known, what] of [["types", isType, "a type of the model"], ["projects", isProject, "a project of the model"]] as const) {
      const listed = cycles[name];
      if (!Array.isArray(listed)) continue;
      listed.forEach((cycle, j) => {
        const at = `/analyses/cycles/${name}/${j}`;
        refs(cycle.nodes, known, "unknown-cycle-node", `${at}/nodes`, what);
        const nodes = new Set(cycle.nodes);
        refs(cycle.cycle, (id) => nodes.has(id), "cycle-path-outside-nodes", `${at}/cycle`, "among the nodes of its cycle");
        cycle.edges?.forEach((e, k) => {
          if (!nodes.has(e.from) || !nodes.has(e.to)) flag("cycle-path-outside-nodes", `${at}/edges/${k}`, `The relation from "${e.from}" to "${e.to}" leaves the nodes of its cycle`);
        });
        total(cycle.edges, cycle.edgeCount, `${at}/edgeCount`, "edgeCount");
        if (name === "types") refs(cycle.projects, isProject, "unknown-cycle-node", `${at}/projects`, "a project of the model");
      });
    }
    total(cycles.types, cycles.typeCycles, "/analyses/cycles/typeCycles", "typeCycles");
    total(cycles.projects, cycles.projectCycles, "/analyses/cycles/projectCycles", "projectCycles");
  }

  const routes = analyses.routes;
  if (routes) {
    routes.items?.forEach((r, j) => {
      one(r.member, isMember, "unknown-route-ref", `/analyses/routes/items/${j}/member`, "a member of the model");
      one(r.type, isType, "unknown-route-ref", `/analyses/routes/items/${j}/type`, "a type of the model");
    });
    total(routes.items, routes.total, "/analyses/routes/total", "total");
    capped(routes.items, routes.cap, "/analyses/routes/items", "items");
    // An operation ID names one operation of the service: two routes with one ID cannot both be it.
    const operations = new Map<string, number>();
    routes.items?.forEach((r, j) => {
      if (typeof r.operationId !== "string") return;
      const first = operations.get(r.operationId);
      if (first === undefined) operations.set(r.operationId, j);
      else flag("duplicate-operation-id", `/analyses/routes/items/${j}/operationId`, `The routes ${first} and ${j} share the operationId "${r.operationId}": it names one operation, so a reader links neither`);
    });
  }

  const calls = analyses.httpCalls;
  if (calls) {
    calls.items?.forEach((call, j) => {
      const at = `/analyses/httpCalls/items/${j}`;
      one(call.member, isMember, "unknown-http-call-ref", `${at}/member`, "a member of the model");
      one(call.type, isType, "unknown-http-call-ref", `${at}/type`, "a type of the model");
      if (call.verb !== undefined && call.verbExpression !== undefined) flag("constant-and-expression", `${at}/verbExpression`, "The call names a verb and the expression for it: the expression stands only where the verb is no constant");
      if (call.path !== undefined && call.pathExpression !== undefined) flag("constant-and-expression", `${at}/pathExpression`, "The call names a path and the expression for it: the expression stands only where nothing of the address is constant");
      if (typeof call.file === "string" && ABSOLUTE.test(call.file)) flag("absolute-path", `${at}/file`, `"${call.file}": paths should be relative to the solution directory`);
    });
    total(calls.items, calls.total, "/analyses/httpCalls/total", "total");
    capped(calls.items, calls.cap, "/analyses/httpCalls/items", "items");
  }

  const injection = analyses.injection;
  if (injection) {
    injection.registrations?.forEach((r, j) => {
      const at = `/analyses/injection/registrations/${j}`;
      one(r.service, isType, "unknown-registration-ref", `${at}/service`, "a type of the model");
      one(r.implementation, isType, "unknown-registration-ref", `${at}/implementation`, "a type of the model");
      one(r.member, isMember, "unknown-registration-ref", `${at}/member`, "a member of the model");
      one(r.project, isProject, "unknown-registration-ref", `${at}/project`, "a project of the model");
    });
    if (injection.verdict === "notRun" && (injection.registrations?.length ?? 0) > 0) flag("not-run-with-results", "/analyses/injection/registrations", "analyses.injection says it was not run, and lists registrations");
  }

  const refactor = analyses.refactorPriority;
  if (refactor) {
    refactor.items?.forEach((r, j) => one(r.member, isMember, "unknown-refactor-member", `/analyses/refactorPriority/items/${j}/member`, "a member of the model"));
    capped(refactor.items, refactor.limit, "/analyses/refactorPriority/items", "items");
    total(refactor.items, refactor.candidates, "/analyses/refactorPriority/candidates", "candidates");
  }

  const diagnostics = analyses.diagnostics;
  if (diagnostics) {
    diagnostics.files?.forEach((f, j) => total(f.items, f.itemsTotal, `/analyses/diagnostics/files/${j}/itemsTotal`, "itemsTotal"));
    const stale = diagnostics.inStaleRestore;
    if (stale) {
      for (const [part, all] of [["errors", diagnostics.errorCount], ["warnings", diagnostics.warningCount], ["infos", diagnostics.infoCount]] as const) {
        if (typeof all === "number" && stale[part] > all) flag("stale-restore-over-count", `/analyses/diagnostics/inStaleRestore/${part}`, `inStaleRestore counts ${stale[part]} ${part}, the analysis ${all} in all`);
      }
    }
    if (diagnostics.verdict === "notRun" && ((diagnostics.files?.length ?? 0) > 0 || (diagnostics.errorCount ?? 0) + (diagnostics.warningCount ?? 0) + (diagnostics.infoCount ?? 0) > 0)) {
      flag("not-run-with-results", "/analyses/diagnostics", "analyses.diagnostics says the compilation was not run, and names diagnostics");
    }
  }

  const layers = analyses.layers;
  if (layers && Array.isArray(layers.order)) {
    const order = new Set(layers.order);
    layers.values?.forEach((v, j) => {
      if (v.rankedAs !== undefined && !order.has(v.rankedAs)) flag("ranked-as-unknown-layer", `/analyses/layers/values/${j}/rankedAs`, `"${v.rankedAs}" is no layer of analyses.layers.order`);
    });
  }

  const audit = analyses.references?.audit;
  if (audit) {
    for (const name of ["notAudited", "unknown", "noAuditData"] as const) refs(audit[name], isProject, "unknown-audit-project", `/analyses/references/audit/${name}`, "a project of the model");
    // narrowed holds project IDs or objects {project, level?, mode?} (AICB since 0.5.530.212); both name a project.
    if (Array.isArray(audit.narrowed)) {
      audit.narrowed.forEach((entry: unknown, j) => {
        const object = typeof entry === "object" && entry !== null && !Array.isArray(entry);
        const id = object ? (entry as { project?: unknown }).project : entry;
        if (typeof id === "string" && !isProject(id)) flag("unknown-audit-project", `/analyses/references/audit/narrowed/${j}${object ? "/project" : ""}`, `"${id}" is not a project of the model`);
      });
    }
  }
}
