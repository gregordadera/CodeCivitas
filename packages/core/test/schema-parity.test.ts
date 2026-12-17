/**
 * Parity between the TypeScript types of the public formats and their JSON Schemas.
 *
 * The schemas in `schema/` are the public contract; the interfaces in `core/src` are what CodeCivitas itself reads and
 * writes. Both are written by hand, so a field added to one can be forgotten in the other. This test names every such
 * difference: a field only one side knows, a field one side requires and the other does not, a closed list of values
 * that differs, a limit that differs. A difference that is meant is listed in `MEANT` with its reason; anything else
 * fails, and so does an entry of `MEANT` that no longer applies.
 *
 * Not every difference is an error: the model schema is an open exchange format (unknown fields allowed, open
 * vocabularies as patterns), the readers are forgiving, and the MCP tool inputs carry fields a stored scene does not
 * (`clear`, `bookmark`). Those are the reasons in `MEANT`.
 */

import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import {
  ACCESS_LEVELS,
  ANALYSES,
  AUTHORIZATION_EFFECTS,
  AUTHORIZATION_SOURCES,
  CAMERA_DISTANCES,
  CAMERA_TRANSITIONS,
  DIAGNOSTIC_SEVERITIES,
  DIAGNOSTICS_VERDICTS,
  EDGE_KINDS,
  EFFECT_TOKENS,
  ENTRY_KINDS,
  EXPORT_PARTS,
  FOCUS_DEPTH_MAX,
  FOCUS_DIRECTIONS,
  FOCUS_RESTS,
  HEALTH_VIEWS,
  HTTP_CLIENTS,
  INJECTION_VERDICTS,
  INSIGHT_SEVERITIES,
  INSIGHT_STATES,
  LENS_METRICS,
  LENSES,
  LIFETIMES,
  MEMBER_EDGE_KIND_CHARS_MAX,
  MEMBER_EDGE_KINDS_MAX,
  MEMBER_EDGE_ROWS_MAX,
  MEMBER_KINDS,
  NOTE_FORMS,
  NOTE_ORDER_KINDS,
  NOTE_REASON_MAX,
  ORIGINS,
  PATH_MODES,
  PROPOSAL_NAME_MAX,
  PROPOSAL_OPS,
  PROPOSAL_ORIGINS,
  PROPOSAL_REASON_MAX,
  PROPOSAL_REF_MAX,
  PROPOSAL_SPLIT_MEMBERS_MAX,
  PROPOSAL_SPLIT_PARTS_MAX,
  PROPOSAL_STEPS_MAX,
  PROPOSAL_TITLE_MAX,
  REACHED_VIA_KINDS,
  REFACTOR_TEST_STATES,
  REGISTRATION_FORMS,
  RETURNS_SEMANTICS,
  ROUTE_AUTHORIZATION_SOURCES,
  ROUTE_HANDLERS,
  ROUTE_SOURCES,
  TEST_REACH_STATES,
  TESTED_BY_REASONS,
  TOUR_LEVELS,
  TOUR_LIMITS,
  TOUR_ORIGINS,
  TYPE_KINDS,
  UNRESOLVED_KINDS,
  USAGE_STATES,
  USER_FORMS,
  VULNERABILITY_SEVERITIES,
} from "../src/index.js";
import { readJson } from "./helpers.js";
import { interfacesOf, type TsShape } from "./ts-shapes.js";

type Json = Record<string, any>;

const source = (name: string) => readFileSync(fileURLToPath(new URL(`../src/${name}`, import.meta.url)), "utf8");
const schemas = {
  model: readJson<Json>("schema/model-0.1.schema.json"),
  scene: readJson<Json>("schema/scene-0.1.schema.json"),
  tour: readJson<Json>("schema/tour-0.1.schema.json"),
  proposal: readJson<Json>("schema/proposal-0.1.schema.json"),
  exportModel: readJson<Json>("schema/export-model-0.1.schema.json"),
};

/** A place in a schema by a path of keys ("$defs.type.properties.files"); `$ref` inside the same file is followed. */
function at(root: Json, path: string): Json {
  let node: Json = root;
  for (const key of path === "" ? [] : path.split(".")) {
    node = objectOf(root, node)[key] ?? node[key];
    if (node === undefined) throw new Error(`The schema has no ${path} (at ${key})`);
  }
  return node;
}

/**
 * The object a schema node describes: a `$ref` followed, `null` of a `oneOf` set aside, the element of a list taken,
 * and the parts of an `allOf` merged with the node's own properties.
 */
function objectOf(root: Json, node: Json): Json {
  if (typeof node.$ref === "string" && node.$ref.startsWith("#/")) {
    const target = node.$ref.slice(2).split("/").reduce((n: Json, k: string) => n[k], root);
    const { $ref: _ref, ...rest } = node;
    return objectOf(root, { ...target, ...rest, properties: { ...target.properties, ...rest.properties } });
  }
  if (Array.isArray(node.oneOf)) {
    const object = node.oneOf.find((o: Json) => o.type !== "null");
    if (object) return objectOf(root, object);
  }
  if (node.type === "array" && node.items && !node.properties) return objectOf(root, node.items);
  if (Array.isArray(node.allOf)) {
    const parts = node.allOf.map((p: Json) => objectOf(root, p));
    return {
      ...node,
      properties: Object.assign({}, ...parts.map((p: Json) => p.properties), node.properties),
      required: [...new Set([...parts.flatMap((p: Json) => p.required ?? []), ...(node.required ?? [])])],
    };
  }
  return node;
}

/** The differences between a TypeScript shape and the object a schema node describes, one line each. */
function differences(name: string, shape: TsShape, root: Json, node: Json, out: string[] = []): string[] {
  const object = objectOf(root, node);
  const properties: Json = object.properties ?? {};
  const required = new Set<string>(object.required ?? []);
  for (const [key, prop] of shape.props) {
    if (!(key in properties)) {
      out.push(`${name}.${key}: in TypeScript, not in the schema`);
      continue;
    }
    if (!prop.optional && !required.has(key)) out.push(`${name}.${key}: required in TypeScript, optional in the schema`);
    if (prop.optional && required.has(key)) out.push(`${name}.${key}: optional in TypeScript, required in the schema`);
    // An object type written in place is compared where the schema lists its properties too (not where it is an open map).
    const inner = objectOf(root, properties[key]);
    if (prop.props && inner.properties) differences(`${name}.${key}`, prop.props, root, properties[key], out);
  }
  for (const key of Object.keys(properties)) if (!shape.props.has(key)) out.push(`${name}.${key}: in the schema, not in TypeScript`);
  const open = object.additionalProperties !== undefined && object.additionalProperties !== false && typeof object.additionalProperties === "object";
  if (shape.index !== open && (shape.index || object.properties)) out.push(`${name}: ${shape.index ? "TypeScript takes further fields of one type, the schema names none" : "the schema types further fields, TypeScript has no index signature"}`);
  return out;
}

/** Several interfaces as one shape (the flat step of a proposal, an intersection type). */
function merged(shapes: TsShape[], extra: string[] = []): TsShape {
  const out: TsShape = { props: new Map(), index: shapes.some((s) => s.index) };
  const count = new Map<string, number>();
  for (const s of shapes) {
    for (const [key, prop] of s.props) {
      count.set(key, (count.get(key) ?? 0) + 1);
      const known = out.props.get(key);
      out.props.set(key, known ? { ...known, optional: known.optional || prop.optional } : { ...prop });
    }
  }
  // A property not every part has is optional in the whole.
  for (const [key, prop] of out.props) if (count.get(key)! < shapes.length) prop.optional = true;
  for (const key of extra) out.props.set(key, { name: key, optional: true, type: "unknown" });
  return out;
}

// ---------------------------------------------------------------------------------------------------------------
// The model

const model = interfacesOf(source("model.ts"));
const compact = interfacesOf(source("member-edges.ts"));

/** Interface of `model.ts` (or several, read as one) → where the schema describes it. */
const MODEL_PAIRS: [ts: string | string[], schema: string, extra?: string[]][] = [
  ["Model", ""],
  ["ModelSource", "properties.source"],
  ["SourceFile", "properties.source.properties.files"],
  ["Project", "$defs.project"],
  ["Vulnerability", "$defs.vulnerability"],
  ["VulnerablePackage", "$defs.project.properties.vulnerablePackages"],
  ["PackageUse", "$defs.packageUse"],
  ["OutsideProject", "$defs.outsideProject"],
  ["UnresolvedReference", "$defs.unresolvedReference"],
  ["ReferencesAnalysis", "$defs.referencesAnalysis"],
  ["PackageAudit", "$defs.referencesAnalysis.properties.audit"],
  // An entry of narrowed is a project ID or this object; the object is the second form of anyOf.
  ["NarrowedAudit", "$defs.referencesAnalysis.properties.audit.properties.narrowed.items.anyOf.1"],
  ["Classified", "$defs.classified"],
  ["SourceSpan", "$defs.type.properties.files"],
  ["TypeMetrics", "$defs.type.properties.metrics"],
  ["TypeNode", "$defs.type"],
  ["DiagnosticCounts", "$defs.diagnosticCounts"],
  ["Member", "$defs.member"],
  ["CodeAttribute", "$defs.attribute"],
  ["MemberAuthorization", "$defs.member.properties.authorization"],
  ["TestedBy", "$defs.testedBy"],
  ["TestedByType", "$defs.testedByType"],
  ["ReachedVia", "$defs.reachedVia"],
  ["MemberTestReach", "$defs.member.properties.testReach"],
  ["TypeTestReach", "$defs.type.properties.testReach"],
  ["Edge", "$defs.edge"],
  ["Analyses", "properties.analyses"],
  ["EffectsAnalysis", "$defs.effectsAnalysis"],
  ["TypeLifecycle", "$defs.typeLifecycle"],
  ["LifecycleAnalysis", "$defs.lifecycleAnalysis"],
  ["Registration", "$defs.registration"],
  ["InjectionAnalysis", "$defs.injectionAnalysis"],
  ["Insight", "$defs.insight"],
  ["InsightsAnalysis", "$defs.insightsAnalysis"],
  ["InsightProducer", "$defs.insightsAnalysis.properties.producers"],
  ["RouteAuthorization", "$defs.route.properties.authorization"],
  ["Route", "$defs.route"],
  ["RoutesAnalysis", "$defs.routesAnalysis"],
  ["HttpCall", "$defs.httpCall"],
  ["HttpCallsAnalysis", "$defs.httpCallsAnalysis"],
  ["RefactorItem", "$defs.refactorPriorityAnalysis.properties.items"],
  ["RefactorPriorityAnalysis", "$defs.refactorPriorityAnalysis"],
  ["DiagnosticItem", "$defs.diagnosticItem"],
  ["StaleRestore", "$defs.diagnosticsAnalysis.properties.staleRestore"],
  ["DiagnosticsFile", "$defs.diagnosticsAnalysis.properties.files"],
  ["DiagnosticsAnalysis", "$defs.diagnosticsAnalysis"],
  // `unlocated` is `DiagnosticCounts & { items? }`.
  [["DiagnosticCounts"], "$defs.diagnosticsAnalysis.properties.unlocated", ["items"]],
  ["DependencyCycle", "$defs.cycle"],
  ["CyclesAnalysis", "$defs.cyclesAnalysis"],
  ["ReturnsSemanticAnalysis", "$defs.returnsSemanticAnalysis"],
  ["AttributesAnalysis", "$defs.attributesAnalysis"],
  ["TestedByAnalysis", "$defs.testedByAnalysis"],
  ["SummariesAnalysis", "$defs.summariesAnalysis"],
  ["SemanticsAnalysis", "$defs.semanticsAnalysis"],
  // `domainRules` is `(DomainRule & { rule? })[]`.
  [["DomainRule"], "$defs.semanticsAnalysis.properties.domainRules", ["rule"]],
  ["ClassTally", "$defs.classTally"],
  ["RolesAnalysis", "$defs.rolesAnalysis"],
  ["LayersAnalysis", "$defs.layersAnalysis"],
  // `values` is `(ClassTally & { rankedAs? })[]`.
  [["ClassTally"], "$defs.layersAnalysis.properties.values", ["rankedAs"]],
  ["ModelLayerRule", "$defs.layersAnalysis.properties.rules"],
  ["EdgesAnalysis", "$defs.edgesAnalysis"],
  ["MembersAnalysis", "$defs.membersAnalysis"],
  ["FingerprintsAnalysis", "$defs.fingerprintsAnalysis"],
  ["TestsAnalysis", "$defs.testsAnalysis"],
  ["CodeNote", "$defs.note"],
  ["NotesAnalysis", "$defs.notesAnalysis"],
  ["Usage", "$defs.usage"],
  ["UsageEntry", "$defs.usage.properties.entry"],
  ["UsageAnalysis", "$defs.usageAnalysis"],
];

/**
 * Differences that are meant, each with its reason. The schema of the model is forgiving where the type is exact, so
 * that a file of an older or another provider still validates; the type says what CodeCivitas relies on.
 */
const MEANT: Record<string, string> = {
  "DiagnosticCounts.errors: required in TypeScript, optional in the schema": "unlocated: the schema takes an entry that names only some of the counts",
  "DiagnosticCounts.warnings: required in TypeScript, optional in the schema": "as above",
  "DiagnosticCounts.infos: required in TypeScript, optional in the schema": "as above",
};

describe("the comparison itself", () => {
  it("names a field only one side has, and one only one side requires", () => {
    const shape = [...interfacesOf("export interface A {\n  both: string;\n  onlyTs?: number;\n  needed: { inner: string; more?: number }[];\n}\n").values()][0]!;
    const schema = {
      type: "object",
      required: ["both"],
      properties: { both: { type: "string" }, onlySchema: { type: "string" }, needed: { type: "array", items: { type: "object", properties: { inner: { type: "string" } } } } },
    };
    expect(differences("A", shape, schema, schema)).toEqual([
      "A.onlyTs: in TypeScript, not in the schema",
      "A.needed: required in TypeScript, optional in the schema",
      "A.needed.inner: required in TypeScript, optional in the schema",
      "A.needed.more: in TypeScript, not in the schema",
      "A.onlySchema: in the schema, not in TypeScript",
    ]);
  });
});

describe("model: TypeScript and schema name the same fields", () => {
  it("maps every interface of model.ts", () => {
    const mapped = new Set(MODEL_PAIRS.flatMap(([ts]) => ts));
    expect([...model.keys()].filter((name) => !mapped.has(name))).toEqual([]);
  });

  it("has no difference that is not meant", () => {
    const found: string[] = [];
    for (const [ts, path, extra] of MODEL_PAIRS) {
      const names = Array.isArray(ts) ? ts : [ts];
      const shape = Array.isArray(ts) ? merged(names.map((n) => model.get(n)!), extra) : model.get(ts)!;
      expect(shape, `interface ${names.join(" & ")}`).toBeDefined();
      // The counts of `unlocated` are compared under their own name, so the reason in MEANT covers only that place.
      const label = Array.isArray(ts) && path.endsWith("unlocated") ? "DiagnosticCounts" : names.join("&");
      const lines = differences(label, shape, schemas.model, at(schemas.model, path));
      found.push(...lines);
    }
    // `DiagnosticCounts` itself (types[].diagnostics, inStaleRestore) requires all three in both.
    const own = differences("DiagnosticCounts", model.get("DiagnosticCounts")!, schemas.model, at(schemas.model, "$defs.diagnosticCounts"));
    expect(own).toEqual([]);
    const unexpected = [...new Set(found)].filter((line) => !(line in MEANT));
    expect(unexpected).toEqual([]);
    const stale = Object.keys(MEANT).filter((line) => !found.includes(line));
    expect(stale, "entries of MEANT that no longer apply").toEqual([]);
  });

  it("describes the compact member relations as the reader takes them", () => {
    expect(differences("MemberEdgesCompact", compact.get("MemberEdgesCompact")!, schemas.model, at(schemas.model, "$defs.memberEdgesCompact"))).toEqual([]);
    const c = at(schemas.model, "$defs.memberEdgesCompact");
    expect(c.properties.kinds.items.maxLength).toBe(MEMBER_EDGE_KIND_CHARS_MAX);
    expect(c.properties.kinds.uniqueItems).toBe(true);
    // A row is a list of exactly four or exactly five whole numbers; count (the fourth) is at least 1, the others at least 0.
    const [four, five] = c.properties.rows.items.anyOf as Json[];
    for (const [row, length] of [[four!, 4], [five!, 5]] as const) {
      expect([row.minItems, row.maxItems, row.items]).toEqual([length, length, false]);
      expect(row.prefixItems.map((p: Json) => [p.type, p.minimum])).toEqual([["integer", 0], ["integer", 0], ["integer", 0], ["integer", 1], ["integer", 0]].slice(0, length));
    }
    expect(c.properties.rows.maxItems).toBe(MEMBER_EDGE_ROWS_MAX);
    expect(c.properties.kinds.maxItems).toBe(MEMBER_EDGE_KINDS_MAX);
    expect(schemas.model.dependentRequired).toEqual({ memberEdges: ["members"], memberEdgesCompact: ["members"] });
  });

  it("has the closed lists of values of the types", () => {
    const closed: [string, readonly string[]][] = [
      ["$defs.access.enum", ACCESS_LEVELS],
      ["$defs.type.properties.kind.enum", TYPE_KINDS],
      ["$defs.member.properties.kind.enum", MEMBER_KINDS],
      ["$defs.classified.properties.source.enum", ORIGINS],
      ["$defs.referencesAnalysis.properties.source.enum", ORIGINS],
      ["$defs.returnsSemanticAnalysis.properties.source.enum", ORIGINS],
      ["$defs.note.properties.form.enum", NOTE_FORMS],
      ["$defs.usage.properties.state.enum", USAGE_STATES],
      ["$defs.vulnerability.properties.severity.enum", VULNERABILITY_SEVERITIES],
      ["$defs.member.properties.authorization.properties.effective.enum", AUTHORIZATION_EFFECTS],
      ["$defs.member.properties.authorization.properties.from.enum", AUTHORIZATION_SOURCES],
      ["$defs.route.properties.authorization.properties.effective.enum", AUTHORIZATION_EFFECTS],
    ];
    for (const [path, values] of closed) expect(at(schemas.model, path), path).toEqual([...values]);
  });

  it("takes every known value of the open vocabularies (their pattern must not shut one out)", () => {
    const pattern = (path: string) => new RegExp(objectOf(schemas.model, at(schemas.model, path)).pattern as string);
    const open: [string, readonly string[]][] = [
      ["$defs.edge.properties.kind", EDGE_KINDS],
      ["$defs.reachedVia.properties.kind", REACHED_VIA_KINDS],
      ["$defs.reachedVia.properties.userForm", USER_FORMS],
      ["$defs.member.properties.testReach.properties.state", TEST_REACH_STATES],
      ["$defs.member.properties.returnsSemantic", RETURNS_SEMANTICS],
      ["$defs.effectTokens.items", EFFECT_TOKENS],
      ["$defs.insight.properties.severity", INSIGHT_SEVERITIES],
      ["$defs.insight.properties.state", INSIGHT_STATES],
      ["$defs.registration.properties.lifetime", LIFETIMES],
      ["$defs.registration.properties.serviceForm", REGISTRATION_FORMS],
      ["$defs.registration.properties.implementationForm", REGISTRATION_FORMS],
      ["$defs.route.properties.source", ROUTE_SOURCES],
      ["$defs.route.properties.handler", ROUTE_HANDLERS],
      ["$defs.route.properties.authorization.properties.from", ROUTE_AUTHORIZATION_SOURCES],
      ["$defs.httpCall.properties.client", HTTP_CLIENTS],
      ["$defs.injectionAnalysis.properties.verdict", INJECTION_VERDICTS],
      ["$defs.diagnosticsAnalysis.properties.verdict", DIAGNOSTICS_VERDICTS],
      ["$defs.diagnosticItem.properties.severity", DIAGNOSTIC_SEVERITIES],
      ["$defs.refactorPriorityAnalysis.properties.items.items.properties.testState", REFACTOR_TEST_STATES],
      ["$defs.testedBy.properties.reason", TESTED_BY_REASONS],
      ["$defs.usage.properties.entry.properties.kind", ENTRY_KINDS],
      ["$defs.unresolvedReference.properties.kind", UNRESOLVED_KINDS],
    ];
    for (const [path, values] of open) {
      const re = pattern(path);
      for (const value of values) expect(re.test(value), `${path} takes "${value}"`).toBe(true);
    }
  });

  it("lists the same analyses in TypeScript, in the schema and among the parts of export_model", () => {
    const analyses = Object.keys(at(schemas.model, "properties.analyses.properties"));
    expect(analyses.sort()).toEqual([...model.get("Analyses")!.props.keys()].sort());
    expect(analyses).toEqual([...ANALYSES].sort());
    // Every part of export_model that is an analysis of its own has its object under `analyses`.
    const elsewhere = new Set(["members", "memberEdges", "memberEdgesCompact", "packageAudit", "layerRules", "effectsVia"]);
    for (const part of EXPORT_PARTS) if (!elsewhere.has(part)) expect(analyses, `analyses.${part}`).toContain(part);
    expect(at(schemas.exportModel, "$defs.part.anyOf.0.enum")).toEqual([...EXPORT_PARTS]);
  });
});

// ---------------------------------------------------------------------------------------------------------------
// Scene, tour, proposal

describe("scene: TypeScript, schema and limits agree", () => {
  const scene = interfacesOf(source("scene.ts"));

  it("names the same fields", () => {
    const pairs: [string, string][] = [
      ["Scene", ""],
      ["Focus", "properties.focus"],
      ["Camera", "properties.camera"],
      ["OpenCode", "properties.open"],
      ["Mark", "properties.marks"],
    ];
    const found = pairs.flatMap(([ts, path]) => differences(ts, scene.get(ts)!, schemas.scene, at(schemas.scene, path)));
    expect(found).toEqual([]);
  });

  it("has the same lists of values and limits", () => {
    const s = schemas.scene;
    expect([...s.properties.lens.enum].sort()).toEqual([...LENSES].sort());
    expect(s.properties.metric.oneOf[1].enum).toEqual([...LENS_METRICS]);
    expect(s.properties.path.oneOf[1].enum).toEqual([...PATH_MODES]);
    expect(s.properties.healthView.enum).toEqual([...HEALTH_VIEWS]);
    const focus = s.properties.focus.oneOf[1].properties;
    expect(focus.direction.enum).toEqual([...FOCUS_DIRECTIONS]);
    expect(focus.rest.enum).toEqual([...FOCUS_RESTS]);
    expect([focus.depth.minimum, focus.depth.maximum]).toEqual([1, FOCUS_DEPTH_MAX]);
    expect(focus.kinds.items.enum).toEqual([...EDGE_KINDS]);
    const camera = s.properties.camera.oneOf[1].properties;
    expect(camera.distance.enum).toEqual([...CAMERA_DISTANCES]);
    expect(camera.transition.enum).toEqual([...CAMERA_TRANSITIONS]);
    expect(s.properties.select.maxItems).toBe(TOUR_LIMITS.select);
    expect(camera.frame.maxItems).toBe(TOUR_LIMITS.select);
    expect(s.properties.marks.maxItems).toBe(TOUR_LIMITS.marks);
    expect(s.properties.marks.items.properties.text.maxLength).toBe(TOUR_LIMITS.markText);
    expect(s.$defs.ref.maxLength).toBe(TOUR_LIMITS.ref);
  });
});

describe("tour: TypeScript, schema and limits agree", () => {
  const tour = interfacesOf(source("tour.ts"));

  it("names the same fields", () => {
    const pairs: [string, string][] = [
      ["Tour", ""],
      ["TourTitle", "properties.titles"],
      ["TourStation", "properties.stations"],
      ["TourText", "properties.stations.items.properties.texts"],
    ];
    const found = pairs.flatMap(([ts, path]) => differences(ts, tour.get(ts)!, schemas.tour, at(schemas.tour, path)));
    expect(found).toEqual([]);
  });

  it("has the same lists of values and limits", () => {
    const t = schemas.tour;
    const station = t.properties.stations.items.properties;
    expect(t.$defs.level.enum).toEqual([...TOUR_LEVELS]);
    expect(t.properties.origin.enum).toEqual([...TOUR_ORIGINS]);
    expect(t.properties.title.maxLength).toBe(TOUR_LIMITS.title);
    expect(t.properties.titles.maxItems).toBe(TOUR_LIMITS.texts);
    expect(t.properties.author.maxLength).toBe(TOUR_LIMITS.author);
    expect(t.properties.draftedBy.maxLength).toBe(TOUR_LIMITS.author);
    expect(t.properties.stations.maxItems).toBe(TOUR_LIMITS.stations);
    expect(station.title.maxLength).toBe(TOUR_LIMITS.stationTitle);
    expect(t.$defs.text.maxLength).toBe(TOUR_LIMITS.text);
    expect(station.texts.maxItems).toBe(TOUR_LIMITS.texts);
    expect(station.symbols.maxItems).toBe(TOUR_LIMITS.symbols);
    expect(station.symbols.items.maxLength).toBe(TOUR_LIMITS.ref);
    expect(station.seconds.minimum).toBe(TOUR_LIMITS.minSeconds);
    expect(station.seconds.maximum).toBe(TOUR_LIMITS.maxSeconds);
  });
});

describe("proposal: TypeScript, schema and limits agree", () => {
  const proposal = interfacesOf(source("proposal.ts"));

  it("names the same fields: the schema's one flat step holds the fields of every operation", () => {
    const steps = ["NoteStep", "RemoveStep", "RenameStep", "MoveStep", "SplitStep"].map((n) => proposal.get(n)!);
    const found = [
      ...differences("Proposal", proposal.get("Proposal")!, schemas.proposal, schemas.proposal),
      ...differences("Step", merged(steps), schemas.proposal, at(schemas.proposal, "properties.steps")),
      ...differences("SplitPart", proposal.get("SplitPart")!, schemas.proposal, at(schemas.proposal, "properties.steps.items.properties.into")),
    ];
    expect(found).toEqual([]);
  });

  it("has the same lists of values and limits", () => {
    const p = schemas.proposal;
    const step = p.properties.steps.items.properties;
    expect(step.op.enum).toEqual([...PROPOSAL_OPS]);
    expect(p.properties.origin.enum).toEqual([...PROPOSAL_ORIGINS]);
    expect(step.kind.enum).toEqual([...NOTE_ORDER_KINDS]);
    expect(p.properties.title.maxLength).toBe(PROPOSAL_TITLE_MAX);
    expect(p.properties.reason.maxLength).toBe(PROPOSAL_REASON_MAX);
    expect(p.properties.steps.maxItems).toBe(PROPOSAL_STEPS_MAX);
    expect(step.target.maxLength).toBe(PROPOSAL_REF_MAX);
    expect(step.text.maxLength).toBe(NOTE_REASON_MAX);
    expect(step.name.maxLength).toBe(PROPOSAL_NAME_MAX);
    expect(step.to.maxLength).toBe(PROPOSAL_REF_MAX);
    expect(step.project.maxLength).toBe(PROPOSAL_REF_MAX);
    expect(step.into.maxItems).toBe(PROPOSAL_SPLIT_PARTS_MAX);
    expect(step.into.items.properties.name.maxLength).toBe(PROPOSAL_NAME_MAX);
    expect(step.into.items.properties.members.maxItems).toBe(PROPOSAL_SPLIT_MEMBERS_MAX);
    expect(step.into.items.properties.members.items.maxLength).toBe(PROPOSAL_NAME_MAX);
  });

  it("stays flat, so hosts that flatten tool schemas keep it whole", () => {
    expect(JSON.stringify(schemas.proposal)).not.toMatch(/"(anyOf|oneOf|allOf|\$ref|if|then|else)"|"type":\s*"null"/);
  });
});
