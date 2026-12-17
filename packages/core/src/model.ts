/**
 * Model file, schema `codecivitas.model/0.1`.
 *
 * Written by a provider (e.g. AICB's `export_model`), read by the CodeCivitas server.
 * JSON Schema: `schema/model-0.1.schema.json`. Unknown fields must be ignored by readers.
 *
 * Conventions:
 * - All paths are relative to the directory of the solution file and use forward slashes.
 * - Line numbers are 1-based and inclusive.
 * - IDs are opaque strings chosen by the provider (see `ids.ts` for the recommended form).
 *   They must stay stable across re-analyses as long as name and project stay the same.
 */

import type { MemberEdgesCompact } from "./member-edges.js";

export const MODEL_SCHEMA = "codecivitas.model/0.1" as const;

export interface Model {
  schema: typeof MODEL_SCHEMA;
  source: ModelSource;
  projects: Project[];
  types: TypeNode[];
  /** Only present when the provider was asked for members (`include: ["members"]`). */
  members?: Member[];
  edges: Edge[];
  /**
   * Relations between members, aggregated per (from, to, kind) like `edges`; `from` and `to` are member IDs. Known
   * kinds here: `call` (a member calls a method, constructor or operator), `use` (reads or writes a field or
   * property), `event` (subscribes to an event). Within one type as well as across types; a relation across types
   * refines a type edge of the same kind. Only present when the provider was asked for them
   * (`include: ["memberEdges"]`); requires `members`.
   */
  memberEdges?: Edge[];
  /**
   * `memberEdges` as rows of numbers (`include: ["memberEdgesCompact"]`, AICB 0.5.530.230; implies `members`). Readers
   * turn it into `memberEdges` when they read the file (`withMemberEdges`), so nothing after the reading sees it.
   */
  memberEdgesCompact?: MemberEdgesCompact;
  /** Non-fatal problems the provider wants to surface (e.g. "2 projects failed to load"). */
  warnings?: string[];
  /**
   * Results of optional analyses, present when the provider was asked for them (`include: ["notes", "usage"]`).
   * A model without them is still complete; readers ignore analyses they do not know.
   */
  analyses?: Analyses;
}

export interface ModelSource {
  /** Short provider name, e.g. "aicb" or "sample". */
  provider: string;
  providerVersion?: string;
  /** Path of the solution file as the provider saw it. Informational only. */
  solution: string;
  /**
   * Full path of the solution filter (`.slnf`) the analysis was made through, forward slashes (AICB 0.5.530.219).
   * `solution` then names the filtered solution. Absent for a solution file, and in models of older providers. What is
   * kept per solution belongs to the filter: see `solutionPathOf`.
   */
  filter?: string;
  /** Opaque revision of the analysed state (e.g. a hash over the file set). */
  revision?: string;
  /** How many of each the export holds, as the provider counted them. */
  counts?: { projects?: number; types?: number; members?: number; edges?: number; memberEdges?: number };
  /** ISO 8601 timestamp. */
  analyzedAt?: string;
  /**
   * Content fingerprints of the source files the analysis read (`include: ["fingerprints"]`, see
   * {@link FingerprintsAnalysis}). A reader can hash a file itself and compare.
   */
  files?: SourceFile[];
  /**
   * The parts the file holds, as the export call named them (AICB 0.5.530.215). With `refactorLimit` and `buildInputs`
   * it lets a provider tell, from the head of the file alone, whether a new export would write the same file.
   */
  parts?: string[];
  /** With the part refactorPriority: how many items it lists at most (0: every candidate). */
  refactorLimit?: number;
  /** A stamp of the build inputs (restore output, build files) the analysis read, e.g. "b1:" and 16 hex digits. */
  buildInputs?: string;
  /**
   * The version of the provider's public rules that map code to projects, types, members and IDs: an integer from 1. It
   * rises exactly when the same code would get other IDs or be split otherwise (new optional fields and analyses do not
   * raise it), and it goes into `revision`. Absent: not said (a provider without published mapping rules), not 1. Two
   * analyses of one land with different versions differ in their mapping, not (only) in their code.
   */
  mappingVersion?: number;
}

/** A source file the analysis read, with its fingerprint. */
export interface SourceFile {
  /** Relative to the solution directory, forward slashes; may start with "../" (a file of a package, for example). */
  path: string;
  /** See {@link FingerprintsAnalysis.format}. */
  hash: string;
  /**
   * A file outside the solution's tree that a project compiles (AICB 0.5.530.210: a file of the NuGet cache, such as
   * the test SDK's `Program.cs`). Absent: a file of the solution, or not known.
   */
  external?: boolean;
}

export interface Project {
  id: string;
  name: string;
  /** Project file, relative to the solution directory. */
  path: string;
  /** Solution folder, nested folders joined with "/". `null` when at the solution root. */
  folder: string | null;
  isTest: boolean;
  /** `false` for projects the provider could not analyse (e.g. VB, F#). They have no types. */
  analyzed: boolean;
  /**
   * The programming language of the project's code, as one lower-case word: `csharp`, `vb`, `fsharp`, `java`, `kotlin`,
   * `typescript`, `javascript`, `python`, `go`, `rust`, `cpp`. Absent: the provider does not say. It tells a reader how
   * to read names, signatures and `nativeKind`; nothing is derived from it.
   */
  language?: string;
  targetFrameworks?: string[];
  /** What the project builds. Present with `include: ["usage"]`. */
  outputKind?: "exe" | "library" | "test";
  /** `external` when code outside the solution may use its public types, with where that is known from. */
  publicApi?: Classified;
  /** Assembly names from `InternalsVisibleTo`. */
  friends?: string[];
  /**
   * Packages the project references directly (`PackageReference`, `packages.config`), in the order of the project
   * file. Present with {@link ReferencesAnalysis}; absent means none, unless the project is in its `notRead`.
   */
  packages?: PackageUse[];
  /** Project references to project files that are not part of the solution (another repository, a neighbour solution). */
  outsideProjects?: OutsideProject[];
  /** References that do not resolve: a file that is missing, a project that failed to load. */
  unresolved?: UnresolvedReference[];
  /**
   * Packages the project pulls in transitively that carry known vulnerabilities (`include: ["packageAudit"]`, AICB
   * 0.5.530.212). A direct package carries its own in `packages[].vulnerabilities`.
   */
  vulnerablePackages?: VulnerablePackage[];
  /**
   * The layer the project name gives its types where no tag or namespace rule decides (`include: ["layerRules"]`, AICB
   * 0.5.530.223). Absent: the name gives none, or the provider does not say (older, test or non-C# project).
   */
  layerByName?: string;
}

/** Known severities of a {@link Vulnerability}, mildest first. */
export const VULNERABILITY_SEVERITIES = ["low", "moderate", "high", "critical"] as const;
export type VulnerabilitySeverity = (typeof VULNERABILITY_SEVERITIES)[number];

/** A known vulnerability of a package version, as the restore's audit reports it. */
export interface Vulnerability {
  severity: VulnerabilitySeverity;
  advisoryUrl?: string;
}

/** A package a project pulls in transitively, with its vulnerabilities. */
export interface VulnerablePackage {
  name: string;
  resolved?: string;
  vulnerabilities: Vulnerability[];
}

/** A package a project uses directly. */
export interface PackageUse {
  /** Package ID as written, e.g. "Serilog". */
  name: string;
  /** Version as written: a version, a range ("[1.0,2.0)") or an unexpanded property ("$(LogVersion)"). Absent when none is known. */
  version?: string;
  /** Version that was restored, when the provider knows it. A reader of the project files never sets it. */
  resolved?: string;
  /** Known vulnerabilities of the restored version (`include: ["packageAudit"]`); absent: none known, or not audited. */
  vulnerabilities?: Vulnerability[];
  /** The version comes from central package management (`PackageVersion` in `Directory.Packages.props`). */
  central?: boolean;
  /** File that declares the reference when it is not the project file, e.g. "Directory.Build.props". Relative to the solution directory. */
  via?: string;
  /** The reference stands under an MSBuild condition that was not evaluated: it may apply to some builds only. */
  conditional?: boolean;
  /**
   * The target frameworks whose evaluated build has the reference, written only where that is not all of the project's
   * `targetFrameworks`; absent means every one. Such a reference is not `conditional`: its condition was evaluated.
   */
  frameworks?: string[];
}

/** A project reference to a project file that is not part of the solution. */
export interface OutsideProject {
  /** File name without extension, e.g. "Shared.Contracts". */
  name: string;
  /** Project file relative to the solution directory, forward slashes; may start with "../". */
  path: string;
  /**
   * `true`: the file exists; `false`: it does not, so the reference does not resolve. Absent: not checked (the path
   * stands behind a property, or the test itself failed). A reader of the project files checks only that the file
   * exists, it never opens it.
   */
  found?: boolean;
  conditional?: boolean;
  /** As {@link PackageUse.frameworks}. */
  frameworks?: string[];
}

/** Known kinds of unresolved references. Readers treat unknown kinds like `assembly`. */
export const UNRESOLVED_KINDS = ["project", "assembly", "package"] as const;
export type KnownUnresolvedKind = (typeof UNRESOLVED_KINDS)[number];

/**
 * Known reasons why a reference does not resolve: `fileMissing` (the path names no file), `notFound` (found by name
 * nowhere), `loadFailed` (the provider could not load it), `restoreFailed` (the package restore reported an error for
 * it). Readers show unknown reasons as written.
 */
export const UNRESOLVED_REASONS = ["fileMissing", "notFound", "loadFailed", "restoreFailed"] as const;
export type KnownUnresolvedReason = (typeof UNRESOLVED_REASONS)[number];

export interface UnresolvedReference {
  kind: KnownUnresolvedKind | (string & {});
  /** Assembly, project or package name, e.g. "Legacy.Interop". */
  name: string;
  /** The path the reference names, relative to the solution directory, when it names one. */
  path?: string;
  reason: KnownUnresolvedReason | (string & {});
  /** The provider's own message, e.g. the diagnostic of the build. One line. */
  message?: string;
  conditional?: boolean;
  /** As {@link PackageUse.frameworks}. */
  frameworks?: string[];
}

/**
 * How the references beside the solution were found (`packages`, `outsideProjects`, `unresolved` on the projects).
 * A provider that evaluated the build writes `source: "fact"`; CodeCivitas reading the project files itself writes
 * `source: "rule"` and `by: "projectFiles"`, an approximation. Both fill the same fields.
 */
export interface ReferencesAnalysis {
  version: number;
  /** `fact` when the build was evaluated (MSBuild), `rule` when the project files were read without evaluating them. */
  source: Origin;
  /** Who found them: `projectFiles` when CodeCivitas read the project files, otherwise the provider's name. */
  by: string;
  /** IDs of projects whose references are not known: the project file is missing, broken or outside the solution directory. */
  notRead?: string[];
  /**
   * Number of elements under an MSBuild condition, which were not evaluated (kept with `conditional`, or left out).
   * Version 2 (AICB): only references read under a condition nobody evaluated; a reference of some target frameworks
   * only is counted in `frameworkSpecific` instead.
   */
  conditional?: number;
  /** Number of references with `frameworks` (present in the build of some target frameworks only). Version 2. */
  frameworkSpecific?: number;
  /** Number of references that could not be checked: the path stands behind a property, or the test for the file failed. */
  notChecked?: number;
  /** Version 3 (`include: ["packageAudit"]`, AICB 0.5.530.212): what the vulnerability audit of the restore covered. */
  audit?: PackageAudit;
  /** Known limits, one sentence each. */
  limits?: string[];
}

/** What the audit of the packages covered: projects audited and not, and the vulnerable packages per severity. */
export interface PackageAudit {
  /** Projects whose restore carried audit data. */
  audited?: number;
  /** Project IDs the audit did not run for, did not say for, or had no data for. */
  notAudited?: string[];
  unknown?: string[];
  noAuditData?: string[];
  /** AICB 0.5.530.213: how many of `unknown` were never restored (no restore output at all). */
  unknownWithoutRestore?: number;
  /**
   * Audited projects whose audit was narrowed (a level above low, or a mode other than all): project IDs, or objects
   * with the values read (AICB since 0.5.530.212). `readPackageAudit` gives objects only.
   */
  narrowed?: (string | NarrowedAudit)[];
  vulnerablePackages?: number;
  bySeverity?: Partial<Record<VulnerabilitySeverity, number>>;
}

/** A project whose package audit was narrowed, with the settings read; absent: not recorded. */
export interface NarrowedAudit {
  /** The project ID. */
  project: string;
  /** The lowest severity the audit reports (NuGetAuditLevel), as read, such as "moderate". */
  level?: string;
  /** Which packages the audit covers (NuGetAuditMode), as read, such as "direct". */
  mode?: string;
}

export const TYPE_KINDS = ["class", "struct", "interface", "enum", "record", "recordStruct", "delegate"] as const;
export type TypeKind = (typeof TYPE_KINDS)[number];

export const ACCESS_LEVELS = [
  "public",
  "internal",
  "protected",
  "protectedInternal",
  "privateProtected",
  "private",
] as const;
export type Access = (typeof ACCESS_LEVELS)[number];

/** Where a derived classification comes from. `fact` and `explicit` are certain, `rule` and `inferred` are not. */
export const ORIGINS = ["fact", "explicit", "rule", "inferred"] as const;
export type Origin = (typeof ORIGINS)[number];

export interface Classified {
  value: string;
  source: Origin;
}

export interface SourceSpan {
  path: string;
  start: number;
  end: number;
  /** The file is machine-written (a designer file, a `.g.cs` in the project). Absent: written by hand, or not known. */
  generated?: boolean;
}

export interface TypeMetrics {
  /** Lines of code over all files of the type. */
  loc: number;
  /** Number of members (methods, properties, fields, events, ...). */
  members: number;
  methods?: number;
  /**
   * Sum of cyclomatic complexity over the code of the type. 0 for a type without code (an enum, an interface of
   * abstract members); absent means not known (one of its units was not measured), never 0.
   */
  complexity?: number;
  /** Cognitive complexity, summed like `complexity`; absent means not known. */
  cognitive?: number;
  /** Providers may add further numeric metrics. */
  [name: string]: number | undefined;
}

export interface TypeNode {
  id: string;
  /** ID of the owning project. */
  project: string;
  /** Namespace, "" for the global namespace. */
  ns: string;
  /** Display name without namespace, including type parameters, e.g. "Repository<T>". */
  name: string;
  /** The name the provider's own tools accept. The LLM passes it on to the provider. */
  qualifiedName: string;
  kind: TypeKind;
  /**
   * What the language itself calls this, where `kind` is only the nearest of the known kinds: "trait" (kind
   * `interface`), "object" or "module" (kind `class`), "union" (kind `enum`), "type alias". Shown as written; absent
   * when `kind` says it all.
   */
  nativeKind?: string;
  access: Access;
  /** Free list, known values: abstract, sealed, static, partial, readonly, ref. */
  modifiers?: string[];
  /** ID of the containing type for nested types, otherwise `null`. */
  outer: string | null;
  generated: boolean;
  /** One entry per file; partial classes have several. May be empty for purely generated types. */
  files: SourceSpan[];
  /**
   * Generated parts of a type that also has written parts: a source generator's part is not in `files`, and its
   * members and relations are not in the model. Paths as the provider names them.
   */
  generatedParts?: string[];
  role?: Classified;
  /** The provider says on purpose that the type has no role (an `<ai role>` tag of none); then `role` is absent. */
  roleExplicitlyNone?: boolean;
  /** Absent for types of test projects unless a tag gives one (AICB 0.5.530.209 and later): the layer check skips test code. */
  layer?: Classified;
  /**
   * The position in `analyses.layers.rules` of the namespace rule that gave the layer (`include: ["layerRules"]`, AICB
   * 0.5.530.219). Only with `layer.source` "rule". Where the model carries the rules, a type with that source and no
   * `layerRule` took its layer from its project's name.
   */
  layerRule?: number;
  metrics: TypeMetrics;
  /** Code notes (`include: ["notes"]`). */
  notes?: CodeNote[];
  /** Every `<ai>` key of the declaration by its published name (`include: ["notes"]`). */
  aiTags?: Record<string, string>;
  /** Absent means used, or not judged (see {@link UsageAnalysis.notJudged}). Computed without the notes. */
  usage?: Usage;
  /** Why it is used: the first step a root reached it by (`analyses.usage` version 3 on). Absent: not reached, or not judged. */
  reachedVia?: ReachedVia;
  /** Markup file (XAML, Razor, `.cshtml`) whose class the type is, relative to the solution directory (`include: ["usage"]`). */
  markupFile?: string;
  /** Fingerprint of the declaration without trivia (`include: ["fingerprints"]`). */
  hash?: string;
  /** How many judged members of the type tests reach, per state (`include: ["tests"]`). Absent: none was judged. */
  testReach?: TypeTestReach;
  /** The first sentence of the XML doc `<summary>` as plain text (`include: ["summaries"]`). Absent: no documentation. */
  summary?: string;
  /** Business area, responsibility and use as an author stated them (`include: ["semantics"]`, see {@link SemanticsAnalysis}). */
  domain?: Classified;
  responsibility?: Classified;
  context?: Classified;
  /** The author stated that the type has none of this axis; then the value is absent. */
  domainExplicitlyNone?: boolean;
  responsibilityExplicitlyNone?: boolean;
  contextExplicitlyNone?: boolean;
  /** Attributes written on the declarations, sorted by name (`include: ["attributes"]`, AICB 0.5.530.211). */
  attributes?: CodeAttribute[];
  /** The tests that reach the type, strongest reason first, at most `analyses.testedBy.cap` (`include: ["testedBy"]`). */
  testedBy?: TestedBy[];
  /** How many tests reach it in all; more than `testedBy` lists when the list is capped. */
  testedByTotal?: number;
  /**
   * The test classes among all tests that reach it, with how many of their methods do (`analyses.testedBy.version` 2,
   * AICB 0.5.600.41). Capped far higher than `testedBy` (`analyses.testedBy.typesCap`); the methods add up to
   * `testedByTotal` unless `testedByTypesTotal` says the list is capped.
   */
  testedByTypes?: TestedByType[];
  /** How many test classes reach it in all; only where `testedByTypes` is capped. */
  testedByTypesTotal?: number;
  /**
   * Compiler diagnostics on the lines of its declarations, on the innermost type (`include: ["diagnostics"]`, AICB
   * 0.5.530.212). Absent: none, or not compiled (see {@link DiagnosticsAnalysis.verdict}).
   */
  diagnostics?: DiagnosticCounts;
  /**
   * Side effects (`include: ["effects"]`, AICB 0.5.530.215): the union over its members that carry effects, and the
   * tokens no member causes itself. `[]`: its members were analysed and touch nothing outside (verified pure). Absent:
   * none of its members was analysed, which says nothing about its effects.
   */
  effects?: EffectToken[];
  /** The tokens of `effects` that reach it only through calls; absent when every token is its own. */
  effectsPropagated?: EffectToken[];
  /** Who creates, provides, injects and refers to the type (`include: ["lifecycle"]`, AICB 0.5.530.215). */
  lifecycle?: TypeLifecycle;
  /**
   * Findings of the provider's insight producers on the type (`include: ["insights"]`, AICB 0.5.530.215), open lines
   * first, at most 10; `member` names the member a line is about where the type holds several of that name.
   */
  insights?: Insight[];
  /** How many lines stand on it in all, when more than `insights` lists. */
  insightsTotal?: number;
}

export interface DiagnosticCounts {
  errors: number;
  warnings: number;
  infos: number;
}

export const MEMBER_KINDS = [
  "method",
  "constructor",
  "property",
  "indexer",
  "field",
  "event",
  "operator",
  "destructor",
] as const;
export type MemberKind = (typeof MEMBER_KINDS)[number];

/**
 * `nativeKind` of a type or member as the provider wrote it (`module`, `type alias`, `function` …), when it wrote one:
 * the language's own word beside the kind of the format. Cut at 40 characters, like any text of a model shown as a word.
 * Every message that names a member takes it from here, so lists and chips say the same word.
 */
export function nativeKindOf(x: { nativeKind?: unknown }): { nativeKind?: string } {
  return typeof x.nativeKind === "string" && x.nativeKind.trim() !== "" ? { nativeKind: x.nativeKind.trim().slice(0, 40) } : {};
}

export interface Member {
  id: string;
  /** ID of the declaring type. */
  type: string;
  name: string;
  kind: MemberKind;
  /** What the language itself calls this, where `kind` is only the nearest of the known kinds: "function", "getter", "initializer". */
  nativeKind?: string;
  access: Access;
  modifiers?: string[];
  /** Index into `files` of the declaring type, `null` if unknown. */
  file: number | null;
  start: number;
  end: number;
  loc: number;
  /** Cyclomatic complexity where the provider measured it; absent means not known (no body, a field, ...), never 0. */
  complexity?: number;
  /** Cognitive complexity, measured like `complexity`; absent means not known. */
  cognitive?: number;
  /** The declaration as written, e.g. "public ColorMixResult Mix(ColorMixRequest request)" or "Green = 2". */
  signature?: string;
  /** The name the provider's own tools take for the member; absent where no tool takes it by name. */
  qualifiedName?: string;
  /** Member ID of the base member this one overrides (members of the model only); AICB writes a list of one ID. */
  overrides?: string[] | string;
  /** Member IDs of the interface members this one implements, sorted (members of the model only). */
  implements?: string[];
  /** An enum member (`kind: "field"`). Its use is its type's: it carries no usage. */
  enumMember?: boolean;
  /** A constructor the compiler supplies (no source of its own). Its use is its type's: it carries no usage. */
  implicit?: boolean;
  /** A primary constructor (`class C(int a)`): loc 0, the signature lists the parameter types only. */
  primary?: boolean;
  /** Fingerprint of the declaration (`include: ["fingerprints"]`); a rename moves it, not `bodyHash`. */
  hash?: string;
  /** Fingerprint of the body alone; absent where there is none. */
  bodyHash?: string;
  /** How tests reach the member (`include: ["members", "tests"]`). Absent: not judged, which says nothing about tests. */
  testReach?: MemberTestReach;
  /** Code notes (`include: ["members", "notes"]`). */
  notes?: CodeNote[];
  /** Every `<ai>` key of the declaration by its published name (`include: ["members", "notes"]`). */
  aiTags?: Record<string, string>;
  /** Absent means used, or not judged (see {@link UsageAnalysis.notJudged}). Members are judged only inside a used type (`include: ["members", "usage"]`). */
  usage?: Usage;
  /** As {@link TypeNode.reachedVia}. */
  reachedVia?: ReachedVia;
  /** As {@link TypeNode.summary}. Never on indexers, enum members, finalizers, implicit and primary constructors. */
  summary?: string;
  /** As {@link TypeNode.domain}; on methods, operators and constructors only. */
  domain?: Classified;
  domainExplicitlyNone?: boolean;
  /**
   * What kind of method its name and return type say it is (`include: ["returnsSemantic"]`, AICB 0.5.530.211; source
   * `inferred`, see {@link ReturnsSemanticAnalysis}). Methods outside test projects only; absent: no rule matched.
   */
  returnsSemantic?: KnownReturnsSemantic | (string & {});
  /** As {@link TypeNode.attributes}. */
  attributes?: CodeAttribute[];
  /**
   * On a method whose own attributes or those of an enclosing type decide whether a caller must be authorized
   * (`[Authorize]`, `[AllowAnonymous]`; `include: ["attributes"]`). Absent: no such attribute stands there, which does
   * not mean open (a base class, a global filter or a fallback policy are not read).
   */
  authorization?: MemberAuthorization;
  /** As {@link TypeNode.testedBy}. */
  testedBy?: TestedBy[];
  testedByTotal?: number;
  testedByTypes?: TestedByType[];
  testedByTypesTotal?: number;
  /**
   * Side effects of its code, its own and what reaches it through calls (`include: ["effects"]`, AICB 0.5.530.215).
   * `[]`: analysed and touches nothing outside (verified pure). Absent: not analysed (a field, an auto-property, a
   * member without a body), which says nothing about its effects.
   */
  effects?: EffectToken[];
  /** The tokens of `effects` its own body does not cause, which reach it only through a call; absent when none. */
  effectsPropagated?: EffectToken[];
  /**
   * Per token of `effectsPropagated` the step it arrives through (`include: ["effectsVia"]`, AICB 0.5.530.221): the ID
   * of a member it calls, one nearest to a member whose own body causes the token, so following the steps ends at such
   * a member; through a call of an interface or abstract member the step names an implementation. A type ID instead:
   * the token arrives through a unit of that type without a member node (its static initialization, or a constructor
   * the compiler adds for field initializers), and the chain ends there. A token without an entry arrives through code
   * the model does not hold.
   */
  effectsVia?: Record<string, string>;
  /** As {@link TypeNode.insights}. */
  insights?: Insight[];
  insightsTotal?: number;
}

/** An attribute on a declaration (AICB 0.5.530.211). */
export interface CodeAttribute {
  /** Without namespace, type arguments and the `Attribute` suffix, e.g. "HttpGet". */
  name: string;
  /** The full name of the attribute class as the compiler binds it; absent where it equals `name`. */
  full?: string;
  /** The argument list as written, whitespace collapsed, cut at 120 characters with "..."; absent without arguments. */
  args?: string;
}

/** Known values of {@link MemberAuthorization.effective}. */
export const AUTHORIZATION_EFFECTS = ["required", "anonymous"] as const;
export type AuthorizationEffect = (typeof AUTHORIZATION_EFFECTS)[number];
/** Where the deciding attribute stands. */
export const AUTHORIZATION_SOURCES = ["member", "type"] as const;
export type AuthorizationSource = (typeof AUTHORIZATION_SOURCES)[number];

/** `[AllowAnonymous]` on the method or an enclosing type wins (`anonymous`); else `[Authorize]` makes it `required`. */
export interface MemberAuthorization {
  effective: AuthorizationEffect;
  from?: AuthorizationSource;
}

/**
 * Known kinds of a method by its name and return type, in the order the provider's rules run (the first that matches
 * decides). Readers keep unknown values as written.
 */
export const RETURNS_SEMANTICS = ["predicate", "validator", "mapper", "factory", "builder", "query", "initializer", "handler", "command"] as const;
export type KnownReturnsSemantic = (typeof RETURNS_SEMANTICS)[number];

/** Known reasons of {@link TestedBy}, strongest first. Readers keep unknown reasons as written. */
export const TESTED_BY_REASONS = ["invokes", "invokes-via", "accesses", "accesses-via", "constructs", "constructs-via"] as const;
export type KnownTestedByReason = (typeof TESTED_BY_REASONS)[number];

/** A test that reaches a type or member (no test was run; reaching is not covering). */
export interface TestedBy {
  /** Type ID of the test class. */
  testType: string;
  /** Member ID of the test method. */
  testMethod: string;
  reason: KnownTestedByReason | (string & {});
}

/**
 * A test class among the tests that reach a node. From `analyses.testedBy.version` 2 an inherited test method counts in
 * each non-abstract class that runs it (`testType` the deriving class, `testMethod` the method of the base).
 */
export interface TestedByType {
  /** Type ID of the test class. */
  testType: string;
  /** How many of its test methods reach the node. */
  methods: number;
}

/** Known kinds of a step of {@link ReachedVia}; the provider explains each in `analyses.usage.reachedViaKinds`. */
export const REACHED_VIA_KINDS = ["call", "use", "event", "inherit", "inject", "reference", "member", "nested", "withType", "dispatch", "user"] as const;
export type KnownReachedViaKind = (typeof REACHED_VIA_KINDS)[number];

/**
 * The step the classification of use first reached a node by, walking from every root at once: following `from` step
 * by step leads to the nearest root. On a node that is used or used by tests only.
 */
export interface ReachedVia {
  kind: KnownReachedViaKind | (string & {});
  /** A node (type or member ID) of the same model that reached it. */
  from?: string;
  /** A user that is no node of the model (a file of top-level statements, generated code), named as the provider does. */
  user?: string;
  /** Where a type was reached through one of its members that is a root itself: the root kind of that member. */
  root?: string;
  /**
   * With kind `user` (AICB 0.5.530.212): what the user is, `accessor` (a property, indexer or event accessor),
   * `file` (top-level statements, generated code, an assembly attribute) or `name` (a name the model cannot resolve);
   * `analyses.usage.reachedViaUserForms` says one sentence each.
   */
  userForm?: KnownUserForm | (string & {});
  /** With `userForm: "accessor"`: the member (or its type) of the model the accessor belongs to; the chain goes on there. */
  userNode?: string;
}

/** Known forms of the user of a step of kind `user`. */
export const USER_FORMS = ["accessor", "file", "name"] as const;
export type KnownUserForm = (typeof USER_FORMS)[number];

/** Known states of {@link MemberTestReach}. */
export const TEST_REACH_STATES = ["direct", "indirect", "none", "unknown"] as const;
export type TestReachState = (typeof TEST_REACH_STATES)[number];

/**
 * How tests reach a method, from recorded calls (no test was run): `direct` a test calls it, `indirect` `depth` calls
 * separate it from one a test calls, `none` measured and no test reaches it, `unknown` a caller the walk does not follow
 * may run it (`why`).
 */
export interface MemberTestReach {
  state: TestReachState | (string & {});
  depth?: number;
  /** The path runs through an interface, abstract or virtual call. */
  viaDispatch?: boolean;
  why?: string[];
}

/** Judged members of a type per state of {@link MemberTestReach}. */
export interface TypeTestReach {
  direct: number;
  indirect: number;
  none: number;
  unknown: number;
}

/**
 * Known edge kinds. Readers must treat unknown kinds like `use`.
 * `inherit` covers both base classes and implemented interfaces.
 */
export const EDGE_KINDS = ["call", "inherit", "use", "inject", "event"] as const;
export type KnownEdgeKind = (typeof EDGE_KINDS)[number];
export type EdgeKind = KnownEdgeKind | (string & {});

/** Aggregated relation between two types: one edge per (from, to, kind). */
export interface Edge {
  from: string;
  to: string;
  kind: EdgeKind;
  /** Number of underlying code locations, at least 1. */
  count: number;
  /** Reflection, dynamic dispatch or unresolvable injection. Default `false`. */
  uncertain?: boolean;
  /** Why it is uncertain, e.g. `implementedOutside` (see `analyses.edges.uncertainReasons`). */
  uncertainReason?: string;
  /**
   * Every reference is a documentation cref (`<see cref="..."/>`): no declaration, body or attribute names the target.
   * Such a relation keeps nothing in use; CodeCivitas does not count it as a relation (`withoutDocRefs`).
   */
  docCrefOnly?: boolean;
  /** How many of the locations are in generated code. */
  generatedCount?: number;
  /**
   * On an `inject` edge (`include: ["injection"]`, AICB 0.5.530.215): the type IDs the production registrations of the
   * injected service bind to it, at most 10. Absent: none known, which does not mean unbound (a registration in a form
   * the provider does not read, or by the framework).
   */
  implementations?: string[];
  /** All bound implementations, written when more than `implementations` lists. */
  implementationsTotal?: number;
  /** A registration of the service binds something the model has no type for (a factory, a runtime value, an outside type). */
  implementationsPartial?: boolean;
}

export function normalizeEdgeKind(kind: EdgeKind): KnownEdgeKind {
  return (EDGE_KINDS as readonly string[]).includes(kind) ? (kind as KnownEdgeKind) : "use";
}

export interface Analyses {
  notes?: NotesAnalysis;
  usage?: UsageAnalysis;
  /** Packages and references beside the solution, see {@link ReferencesAnalysis}. */
  references?: ReferencesAnalysis;
  /** How roles were given (AICB 0.5.530.209 and later). */
  roles?: RolesAnalysis;
  /** The layers and their order (AICB 0.5.530.209 and later). */
  layers?: LayersAnalysis;
  /** What generated code is in the model. */
  generated?: { version: number; limits?: string[] };
  /** What `uncertainReason` and `docCrefOnly` on edges mean. */
  edges?: EdgesAnalysis;
  /** The forms of member IDs and the meaning of the member facts. */
  members?: MembersAnalysis;
  /** Content fingerprints (`include: ["fingerprints"]`). */
  fingerprints?: FingerprintsAnalysis;
  /** How tests reach the code (`include: ["tests"]`). */
  tests?: TestsAnalysis;
  /** Documentation summaries (`include: ["summaries"]`, AICB 0.5.530.209). */
  summaries?: SummariesAnalysis;
  /** Domain, responsibility and context (`include: ["semantics"]`, AICB 0.5.530.209). */
  semantics?: SemanticsAnalysis;
  /** Dependency cycles between types and between projects (`include: ["cycles"]`, AICB 0.5.530.211). */
  cycles?: CyclesAnalysis;
  /** The kinds of methods by name (`include: ["returnsSemantic"]`, AICB 0.5.530.211). */
  returnsSemantic?: ReturnsSemanticAnalysis;
  /** Attributes and authorization (`include: ["attributes"]`, AICB 0.5.530.211). */
  attributes?: AttributesAnalysis;
  /** The tests that reach each type and member (`include: ["testedBy"]`, AICB 0.5.530.211). */
  testedBy?: TestedByAnalysis;
  /** Complex methods no test aims at, most complex first (`include: ["refactorPriority"]`, AICB 0.5.530.212). */
  refactorPriority?: RefactorPriorityAnalysis;
  /** Compiler diagnostics (`include: ["diagnostics"]`, AICB 0.5.530.212). */
  diagnostics?: DiagnosticsAnalysis;
  /** Side effects per member and type (`include: ["effects"]`, AICB 0.5.530.215). */
  effects?: EffectsAnalysis;
  /** Who creates, provides, injects and refers to each type (`include: ["lifecycle"]`, AICB 0.5.530.215). */
  lifecycle?: LifecycleAnalysis;
  /** Registrations of the dependency injection container (`include: ["injection"]`, AICB 0.5.530.215). */
  injection?: InjectionAnalysis;
  /** Findings of the provider's insight producers (`include: ["insights"]`, AICB 0.5.530.215). */
  insights?: InsightsAnalysis;
  /** HTTP routes (`include: ["routes"]`, AICB 0.5.530.215). */
  routes?: RoutesAnalysis;
  /** Outgoing HTTP calls (`include: ["httpCalls"]`): the counterpart of `routes` in the code that calls. */
  httpCalls?: HttpCallsAnalysis;
}

/** The analyses a model can carry under `analyses`, by their names. Readers ignore one they do not know. */
export const ANALYSES = [
  "notes",
  "usage",
  "references",
  "roles",
  "layers",
  "generated",
  "edges",
  "members",
  "fingerprints",
  "tests",
  "summaries",
  "semantics",
  "cycles",
  "returnsSemantic",
  "attributes",
  "testedBy",
  "refactorPriority",
  "diagnostics",
  "effects",
  "lifecycle",
  "injection",
  "insights",
  "routes",
  "httpCalls",
] as const satisfies readonly (keyof Analyses)[];
export type AnalysisName = (typeof ANALYSES)[number];

// ---------------------------------------------------------------------------------------------
// AICB 0.5.530.215: effects, lifecycle, injection, insights, routes. Every vocabulary is open:
// a value a reader does not know is kept as written and counted apart, never dropped and never read as a known one.

/** Known side-effect tokens; `unknown` is an external call no rule classifies, or a delegate invocation. */
export const EFFECT_TOKENS = ["io", "network", "database", "serialization", "logging", "cache", "messaging", "unknown"] as const;
export type KnownEffectToken = (typeof EFFECT_TOKENS)[number];
export type EffectToken = KnownEffectToken | (string & {});

export interface EffectsAnalysis {
  version: number;
  source?: string;
  /** The tokens with what each means. */
  vocabulary?: { token: string; meaning?: string }[];
  /** What `effects` and `effectsPropagated` mean on members and types. */
  fields?: string;
  /** How effects travel through calls. */
  propagation?: string;
  /** What `effectsVia` means on members (AICB 0.5.530.221, with that part). */
  via?: string;
  members?: { analysed?: number; pure?: number; notAnalysed?: number };
  types?: { analysed?: number; pure?: number };
  /** Members per token: `direct` where the member's own body causes it, `propagated` where it arrives through a call. */
  counts?: Record<string, { direct?: number; propagated?: number }>;
  limits?: string[];
}

/** The buckets of {@link TypeLifecycle}: member IDs for `createdBy` and `providedBy`, type IDs for the others. */
export const LIFECYCLE_BUCKETS = ["createdBy", "providedBy", "injectedInto", "referencedBy"] as const;
export type LifecycleBucket = (typeof LIFECYCLE_BUCKETS)[number];

/**
 * Per bucket at most `analyses.lifecycle.cap` IDs (ordinal) and `<bucket>Total` counting all. A total of 0 is measured
 * none; an absent total is not known. The buckets overlap on purpose (a factory that creates a type also provides it).
 */
export interface TypeLifecycle {
  /** Members whose body creates the type (`new T()`, a target-typed `new()`, `with`, a collection expression). */
  createdBy?: string[];
  createdByTotal?: number;
  /** Members whose return type names the type, itself or as a type argument (factories and every other hand-out). */
  providedBy?: string[];
  providedByTotal?: number;
  /** Types that take it as an injected constructor parameter. */
  injectedInto?: string[];
  injectedIntoTotal?: number;
  /** Types with any relation to it (but a documentation cref). */
  referencedBy?: string[];
  referencedByTotal?: number;
}

export interface LifecycleAnalysis {
  version: number;
  /** Most IDs listed per bucket. */
  cap?: number;
  types?: number;
  /** Code units read. */
  units?: number;
  typesWith?: Partial<Record<LifecycleBucket, number>>;
  /** Units that are a site but no member of the model (a constructor the compiler supplies); counted in no total. */
  unitsWithoutMember?: number;
  ambiguousNames?: number;
  rules?: Partial<Record<LifecycleBucket, string>>;
  meaning?: string;
  limits?: string[];
}

/** Known verdicts of {@link InjectionAnalysis}: `notRun` means the registrations are not known (not "none"). */
export const INJECTION_VERDICTS = ["complete", "notRun"] as const;
export type InjectionVerdict = (typeof INJECTION_VERDICTS)[number];
/** Known lifetimes; `dynamic`: a helper takes it from a value its call does not state. */
export const LIFETIMES = ["singleton", "scoped", "transient", "dynamic"] as const;
export type KnownLifetime = (typeof LIFETIMES)[number];
/** Known forms of a service or implementation the provider could not name. */
export const REGISTRATION_FORMS = ["factory", "dynamic", "unknown"] as const;
export type KnownRegistrationForm = (typeof REGISTRATION_FORMS)[number];

/** One registration call of the container (Microsoft DI, MEF). */
export interface Registration {
  /** Type ID when the name resolves to one type of the model. */
  service?: string;
  /** The service as the provider names it; absent with `serviceForm`. */
  serviceName?: string;
  /** `dynamic`: the service is a runtime value. */
  serviceForm?: KnownRegistrationForm | (string & {});
  implementation?: string;
  implementationName?: string;
  /** `factory`, `dynamic` or `unknown`: the implementation could not be named. */
  implementationForm?: KnownRegistrationForm | (string & {});
  lifetime?: KnownLifetime | (string & {});
  /** The call: file relative to the solution directory, line, the member around it, its method, its project ID. */
  file?: string;
  line?: number;
  member?: string;
  declaringMethod?: string;
  project?: string;
  /** A keyed registration's key as written; `keyMayBeNull` when a caller may pass null for it. */
  key?: string;
  keyMayBeNull?: boolean;
  /** The provider's note, e.g. "factory", "TryAdd". */
  note?: string;
  /** The call stands in a test project (a container stub); it binds no edge. */
  test?: boolean;
}

export interface InjectionAnalysis {
  version: number;
  verdict?: InjectionVerdict | (string & {});
  /** With `notRun`: why. */
  reason?: string;
  registrationCount?: number;
  testRegistrations?: number;
  services?: number;
  servicesInModel?: number;
  implementationsInModel?: number;
  keyed?: number;
  ambiguousNames?: number;
  /** Inject edges, of them those with implementations or `implementationsPartial`, and those partial. */
  injectEdges?: number;
  injectEdgesEnriched?: number;
  injectEdgesPartial?: number;
  registrations?: Registration[];
  rule?: string;
  /** Per field (lifetime, serviceForm, implementationForm) one sentence on its values. */
  vocabulary?: Record<string, string>;
  meaning?: string;
  limits?: string[];
}

export const INSIGHT_SEVERITIES = ["critical", "warning", "info", "ok"] as const;
export type KnownInsightSeverity = (typeof INSIGHT_SEVERITIES)[number];
/**
 * Known states of an insight line: `open` is what the provider's list shows; `suppressed` (marked by design) and
 * `dismissed` (marked as seen) are tolerated; `inProgress` and `resolved` have work queued or done.
 */
export const INSIGHT_STATES = ["open", "inProgress", "resolved", "suppressed", "dismissed"] as const;
export type KnownInsightState = (typeof INSIGHT_STATES)[number];

/** A finding of an insight producer on a type or member. */
export interface Insight {
  /** The producer's ID, e.g. "quality-long-methods". */
  producer: string;
  /** The severity of the producer's run, not of the line. */
  severity: KnownInsightSeverity | (string & {});
  state: KnownInsightState | (string & {});
  /** On a type: the member's name the line is about, where the type holds several members of that name. */
  member?: string;
  /** The producer's line, which states the measured value in its words. */
  text: string;
}

export interface InsightsAnalysis {
  version: number;
  source?: string;
  /** The quality profile the thresholds come from. */
  profile?: { id?: string; name?: string; source?: string; thresholds?: Record<string, number> };
  /** `read`: the states come from the provider's triage; `notRead`: no triage was read and every line is open. */
  triage?: "read" | "notRead" | (string & {});
  /**
   * With `triage: "read"`: whether the provider's triage store knows the solution, so that what was dismissed or
   * suppressed there could apply. `false`: the triage was read and holds nothing for this solution, so every line is
   * open for that reason, not because someone looked. Absent: not said.
   */
  solutionKnown?: boolean;
  /** `live`: analysed in this run; `recalled`: taken from a stored session. */
  session?: string;
  states?: string[];
  severities?: string[];
  fields?: string;
  /** Lines placed on types and on members (lines, not nodes; those beyond a node's list included). */
  onTypes?: number;
  onMembers?: number;
  /** Nodes with more lines than they list. */
  cappedNodes?: number;
  /** Lines on no node: about no type, a type not found, a name several types share. */
  unplaced?: { noType?: number; typeNotFound?: number; typeAmbiguous?: number };
  bySeverity?: Record<string, number>;
  byState?: Record<string, number>;
  producers?: InsightProducer[];
  /**
   * The IDs of producers that failed in this run: their findings are missing. A type without a line of such a producer
   * was not found clean by it. Absent: none failed.
   */
  degradedProducers?: string[];
  limits?: string[];
}

export interface InsightProducer {
  id: string;
  severity?: string;
  /** The producer's title, which names its threshold. */
  title?: string;
  /** Every line it found, placed or not. */
  findings?: number;
  states?: Record<string, number>;
  unplaced?: number;
}

/**
 * Known sources of a route: `controller` a method of a controller class, `minimalApi` a call that maps an address onto
 * a handler, `routeHandler` a handler file of a file-based router.
 */
export const ROUTE_SOURCES = ["controller", "minimalApi", "routeHandler"] as const;
export type KnownRouteSource = (typeof ROUTE_SOURCES)[number];
/** Known handlers of a route that a call maps. */
export const ROUTE_HANDLERS = ["method", "lambda", "other"] as const;
/** Where a route's authorization is stated: on the action or its type (attributes), on the Map call or its group. */
export const ROUTE_AUTHORIZATION_SOURCES = ["member", "type", "route", "group"] as const;
export type KnownRouteAuthorizationSource = (typeof ROUTE_AUTHORIZATION_SOURCES)[number];

export interface RouteAuthorization {
  effective: AuthorizationEffect;
  from?: KnownRouteAuthorizationSource | (string & {});
}

/** One HTTP route. */
export interface Route {
  source: KnownRouteSource | (string & {});
  /** HTTP methods, `*` for every one; absent when they are not constants. */
  verbs?: string[];
  /** With a leading slash, prefixes joined and `[controller]` and the like replaced; absent when a part is no constant. */
  template?: string;
  /** Without `template`: the source text of the argument that is no constant. */
  templateExpression?: string;
  /** `false`: an outer part (a group the call is mapped on, a parent router) was not followed, so a prefix may be missing. */
  prefixKnown?: boolean;
  /**
   * The ID this route has in the API description of the service (OpenAPI), exactly as written there. Only where the
   * provider knows it. Compared with the `operationId` of an outgoing call (`HttpCall`).
   */
  operationId?: string;
  /** The name of the route as the framework knows it. Shown; never compared on its own. */
  name?: string;
  /**
   * The action or the handler method (member ID), and the type the route belongs to (type ID): the controller or the
   * module of handlers that answers at this address. Usually that type declares the member. Where several types answer
   * with a member they inherit, a provider may write one entry per concrete type: `type` is then the concrete type
   * and `member` the inherited member of its base type. No reader may assume that `member` lies in `type`.
   */
  member?: string;
  type?: string;
  /** The action's declaration or the call that maps the route. */
  file?: string;
  line?: number;
  /** Where a call maps the route, how its handler is written: `method`, `lambda` or `other`. */
  handler?: string;
  /** Absent: nothing the analysis read states it, which does not mean open. */
  authorization?: RouteAuthorization;
}

export interface RoutesAnalysis {
  version: number;
  /** Every route, also those beyond `cap`. */
  total?: number;
  controller?: number;
  minimalApi?: number;
  /** Routes per source word, every one; for frameworks `controller` and `minimalApi` do not name. */
  bySource?: Record<string, number>;
  /** Public methods of controllers without a route template: reached through conventional routing only. */
  conventionalActions?: number;
  /** `read`, or `notRun` (a recalled session: only controller routes are listed). */
  minimalApiVerdict?: string;
  unboundCalls?: number;
  handlersNotMembers?: number;
  cap?: number;
  meaning?: string;
  items?: Route[];
  limits?: string[];
}

/**
 * Known kinds of client of an outgoing HTTP call: `fetch`, `xhr`, `httpClient` a client object of the platform or
 * framework (Angular's `HttpClient`, .NET's), `axios`, `generated` the call stands in a generated client, `other`.
 */
export const HTTP_CLIENTS = ["fetch", "xhr", "httpClient", "axios", "generated", "other"] as const;
export type KnownHttpClient = (typeof HTTP_CLIENTS)[number];

/**
 * One place in the code that sends an HTTP request (`include: ["httpCalls"]`): where verb and address are named. In a
 * generated client that is the generated method that sends the request; who calls that method is in the relations.
 */
export interface HttpCall {
  client: KnownHttpClient | (string & {});
  /** The HTTP method where it is a constant, upper case; the default of the API counts as one. */
  verb?: string;
  /** Without `verb`: the source text of the expression that gives the method. */
  verbExpression?: string;
  /**
   * The address as far as it is constant: constant parts joined, the others as placeholders the way the code writes
   * them (`/api/orders/${id}`). A constant base address the provider followed stands in front.
   */
  path?: string;
  /** Without `path`: the source text of the expression that gives the address. */
  pathExpression?: string;
  /** `false`: something may stand before the path that the analysis did not follow (a base address, an interceptor). */
  baseKnown?: boolean;
  /** With a generated client: the ID of the operation as the API description writes it, read, never guessed. */
  operationId?: string;
  /** The member that makes the call (member ID), and the type the call stands in (type ID). */
  member?: string;
  type?: string;
  file?: string;
  line?: number;
}

export interface HttpCallsAnalysis {
  version: number;
  /** Every call, also those beyond `cap`. */
  total?: number;
  cap?: number;
  /** Calls per client word, every one. */
  byClient?: Record<string, number>;
  meaning?: string;
  items?: HttpCall[];
  limits?: string[];
}

/** Known test states of a {@link RefactorItem}. */
export const REFACTOR_TEST_STATES = ["none", "indirect", "unknown"] as const;

/** A method of the refactor list. */
export interface RefactorItem {
  /** Member ID. */
  member: string;
  complexity: number;
  parameters?: number;
  /** `none` no test reaches it, `indirect` it runs under a test that does not aim at it, `unknown` the walk cannot tell. */
  testState: (typeof REFACTOR_TEST_STATES)[number] | (string & {});
  depth?: number;
  why?: string[];
}

export interface RefactorPriorityAnalysis {
  version: number;
  rule?: string;
  /** Production methods measured, of them those no test calls directly, and the candidates the rule lists. */
  complex?: number;
  uncovered?: number;
  candidates?: number;
  notMembers?: number;
  reachedOnlyThroughDispatch?: number;
  /** How many items the provider writes at most (`refactorLimit`, default 50); 0: every candidate. */
  limit?: number;
  /** At most `limit`, by complexity, highest first (no score). */
  items?: RefactorItem[];
  limits?: string[];
}

/** Known verdicts of {@link DiagnosticsAnalysis}: `notRun` says nothing about errors (it is not "0 errors"). */
export const DIAGNOSTICS_VERDICTS = ["complete", "partial", "inconclusive", "notRun"] as const;
export type DiagnosticsVerdict = (typeof DIAGNOSTICS_VERDICTS)[number];

export const DIAGNOSTIC_SEVERITIES = ["error", "warning", "info"] as const;

export interface DiagnosticItem {
  /** E.g. "CS0168". */
  id: string;
  severity: (typeof DIAGNOSTIC_SEVERITIES)[number] | (string & {});
  message: string;
  line: number;
  column?: number;
  /**
   * AICB 0.5.530.213: the item stands in a project whose restore output is out of date (a declared package version
   * differs from the restored one); it is likely gone after `dotnet restore`, not an error of the code.
   */
  staleRestore?: true;
}

/** A project whose restore output is out of date (AICB 0.5.530.213): the packages whose versions differ. */
export interface StaleRestore {
  project: string;
  packages: string[];
}

export interface DiagnosticsFile {
  path: string;
  errors: number;
  warnings: number;
  infos: number;
  /** All items of the file when more than `items` lists (at most 20, errors first). */
  itemsTotal?: number;
  items?: DiagnosticItem[];
}

export interface DiagnosticsAnalysis {
  version: number;
  verdict?: DiagnosticsVerdict | (string & {});
  /** With `notRun` (and others): why. */
  reason?: string;
  projectsScanned?: number;
  /** Projects whose core references did not resolve: their diagnostics are neither listed nor counted. */
  incompleteProjects?: string[];
  errorCount?: number;
  warningCount?: number;
  infoCount?: number;
  onTypes?: number;
  outsideTypes?: number;
  files?: DiagnosticsFile[];
  /** Diagnostics without a source location (a reference that does not bind, for example). */
  unlocated?: DiagnosticCounts & { items?: Omit<DiagnosticItem, "line" | "column">[] };
  /** AICB 0.5.530.213: projects with out-of-date restore output, and how many of the counts stand in them. */
  staleRestore?: StaleRestore[];
  inStaleRestore?: DiagnosticCounts;
  limits?: string[];
}

/**
 * A set of two or more nodes each of which reaches every other through the relations (a strongly connected component):
 * every kind of relation but those only a documentation cref makes, tests included.
 */
export interface DependencyCycle {
  /** Type or project IDs of the model, in ordinal order. */
  nodes: string[];
  /** One shortest closed path through `nodes[0]`, in path order; its last node relates back to the first. */
  cycle: string[];
  /** Type cycles: the projects of its types. */
  projects?: string[];
  /** Type cycles: the relations inside it, of which `edges` lists at most 50. */
  edgeCount?: number;
  edges?: { from: string; to: string; kind: string }[];
}

export interface CyclesAnalysis {
  version: number;
  typeCycles?: number;
  typesInCycles?: number;
  projectCycles?: number;
  meaning?: string;
  /** Largest first. */
  types?: DependencyCycle[];
  projects?: DependencyCycle[];
  limits?: string[];
}

export interface ReturnsSemanticAnalysis {
  version: number;
  /** Always `inferred`: a naming convention, not a reading of the body. */
  source?: Origin;
  meaning?: string;
  /** The rules in the order they run, with what each means and how many members it gave. */
  values?: { value: string; meaning?: string; members?: number }[];
  limits?: string[];
}

export interface AttributesAnalysis {
  version: number;
  typesWith?: number;
  membersWith?: number;
  meaning?: string;
  /** What `authorization` means. */
  authorization?: string;
  limits?: string[];
}

export interface TestedByAnalysis {
  version: number;
  /** Test methods that reach something. */
  tests?: number;
  typesWith?: number;
  membersWith?: number;
  /** Most tests listed per node. */
  cap?: number;
  cappedTypes?: number;
  cappedMembers?: number;
  /** Most test classes listed in `testedByTypes` per node (version 2). */
  typesCap?: number;
  /** Types and members whose `testedByTypes` is capped. */
  typesCapped?: number;
  meaning?: string;
  reasons?: { value: string; meaning?: string }[];
  limits?: string[];
}

export interface SummariesAnalysis {
  version: number;
  /** Types and members with a summary, of all. */
  types?: number;
  typesTotal?: number;
  members?: number;
  membersTotal?: number;
  /** Partial types whose declarations carry different summaries. */
  partialConflicts?: number;
  /** How a summary is made from the doc comment. */
  summary?: string;
  limits?: string[];
}

/** The axes of semantics a type can carry; members carry `domain` only. */
export const SEMANTIC_AXES = ["domain", "responsibility", "context"] as const;
export type SemanticAxis = (typeof SEMANTIC_AXES)[number];

export interface SemanticsAnalysis {
  version: number;
  axes?: string[];
  memberAxes?: string[];
  meaning?: string;
  /** Per axis a tally per value (members counted for `domain`); version 2: `rules` names the rules behind a domain. */
  values?: Record<string, (ClassTally & { members?: number; rules?: string[] })[]>;
  /** Per axis: how many stated that they have none. */
  explicitlyNone?: Record<string, number>;
  /** Per axis: how many values the provider derived but left out (they say no more than the metrics). */
  inferredLeftOut?: Record<string, number>;
  /**
   * Version 2 (AICB 0.5.530.210): the domain map of the solution as the provider read it (`domainRules` of the
   * `.aicb.json` beside the solution), each with the name `rule` that `values.domain[].rules` refers to.
   */
  domainRules?: (DomainRule & { rule?: string })[];
  limits?: string[];
}

/**
 * A rule of the domain map: types whose namespace starts with `namespace` (on segment boundaries) and, when given, lie
 * in the project named `project` get the domain `domain` (source `rule`). The longest matching prefix wins, at a tie
 * the rule with a project, then the first; a rule with a project only counts as a prefix of length 0. An author's
 * `<ai domain>` (a value or none) wins over the map. Types only, never members.
 */
export interface DomainRule {
  namespace?: string;
  /** The project's name (not its ID). */
  project?: string;
  domain: string;
}

/** A tally per value with the origins it came from, e.g. `{ value: "Service", types: 4, bySource: { inferred: 4 } }`. */
export interface ClassTally {
  value: string;
  types: number;
  bySource?: Record<string, number>;
}

export interface RolesAnalysis {
  version: number;
  /** The rule behind each role value and its origin. */
  rules?: { value: string; source: Origin; rule: string }[];
  values?: ClassTally[];
  limits?: string[];
}

export interface LayersAnalysis {
  version: number;
  /** The layers in order, e.g. Contracts, Domain, Application, Infrastructure, Presentation. */
  order?: string[];
  /** What a relation against the order is, one sentence. */
  direction?: string;
  profile?: string;
  /** `rankedAs`: the place in `order` a value takes (UI: Presentation); absent: the value has no place and is not judged. */
  values?: (ClassTally & { rankedAs?: string })[];
  /**
   * The namespace rules of the layer profile the layers were judged by, in the order they are tried; the first that
   * matches decides (`include: ["layerRules"]`, AICB 0.5.530.219). `[]` without a profile; absent: not known.
   */
  rules?: ModelLayerRule[];
  limits?: string[];
}

/** A namespace rule of the layer profile as the provider read it (`analyses.layers.rules`). */
export interface ModelLayerRule {
  pattern: string;
  /** How the pattern matches the namespace, ignoring case: "Contains", "StartsWith", "EndsWith", "Exact". */
  matchType: string;
  layer: string;
  /** Only types of the project with this name (AICB 0.5.530.220); absent: types of every project. */
  project?: string;
}

export interface EdgesAnalysis {
  version: number;
  /** Per known `uncertainReason` one sentence. */
  uncertainReasons?: Record<string, string>;
  limits?: string[];
}

export interface MembersAnalysis {
  version: number;
  ids?: string;
  typeIds?: string;
  idForms?: { name: string; form: string; example: string }[];
  stable?: string;
  kin?: string;
  complexity?: string;
  signature?: string;
  limits?: string[];
}

export interface FingerprintsAnalysis {
  /** Hashes are comparable between models of the same version only. */
  version: number;
  /** E.g. "The first 16 lowercase hex digits of a SHA-256." */
  format?: string;
  files?: string;
  types?: string;
  members?: string;
  comparable?: string;
  limits?: string[];
}

export interface TestsAnalysis {
  version: number;
  /** Which members are judged. */
  population?: string;
  /** How many members were judged, and how many per state. */
  judged?: number;
  states?: Partial<Record<TestReachState, number>>;
  /** Members that are not judged (AICB 0.5.530.210 writes a number, before a sentence), and what they are. */
  notMembers?: number | string;
  notMembersMeaning?: string;
  meaning?: string;
  typeTally?: string;
  limits?: string[];
}

/** Known note kinds. Readers skip unknown kinds. The signs (`SIGN_KINDS`) stand in the same list. */
export const NOTE_KINDS = ["keep", "caution"] as const;
export type KnownNoteKind = (typeof NOTE_KINDS)[number];

/**
 * Signs in the code (`notes` version 2): `obsolete` an `[Obsolete]` on the declaration (form `attribute`, via
 * "Obsolete", `text` its message, `error: true` when a use is a compile error), `task` a task comment (form `comment`,
 * `via` its keyword such as TODO, `line`, `text` what follows the keyword). They are no notes about use.
 */
export const SIGN_KINDS = ["obsolete", "task"] as const;
export type KnownSignKind = (typeof SIGN_KINDS)[number];

export const NOTE_FORMS = ["comment", "attribute", "suppression"] as const;
export type NoteForm = (typeof NOTE_FORMS)[number];

/**
 * A note in the code: kept on purpose (`keep`) or to be changed with care (`caution`). `comment` is the provider's
 * own note on the line above the declaration, `attribute` another tool's attribute, `suppression` a suppressed rule.
 */
export interface CodeNote {
  /** `keep` or `caution`; readers ignore unknown kinds. */
  kind: KnownNoteKind | (string & {});
  /** The reason as written; absent when none was given. */
  text?: string;
  form: NoteForm;
  /** The attribute or rule the note was read from, e.g. `UsedImplicitly`, `IDE0051`. */
  via?: string;
  /** Index into `files` of the owning type; absent with `line` when the note stands on another declaration. */
  file?: number;
  line?: number;
  /** With kind `obsolete`: a use is a compile error. */
  error?: boolean;
}

export interface NotesAnalysis {
  version: number;
  /** Per kind an example and a one-line regular expression. Readers find notes with it and never hard-code the spelling. */
  syntax: Record<string, { example: string; pattern: string }>;
  /** Where a note stands, e.g. `lineBeforeDeclaration`. */
  placement: string;
  /** The `<ai>` keys allowed on types and on members. */
  aiTags?: { example?: string; typeKeys?: string[]; memberKeys?: string[] };
  /** Version 2: what the signs (`SIGN_KINDS`) mean and which task keywords are read. */
  signs?: { obsolete?: string; task?: string; taskKeywords?: string[]; limits?: string[] };
}

export const USAGE_STATES = ["unused", "testsOnly", "root"] as const;
export type UsageState = (typeof USAGE_STATES)[number];

/** Known kinds of roots. Readers skip unknown kinds. */
export const ROOT_KINDS = ["entryPoint", "test", "publicApi", "framework", "markup", "declared", "generated"] as const;
export type KnownRootKind = (typeof ROOT_KINDS)[number];

/** Known doubts about a candidate. Readers skip unknown doubts. */
export const USAGE_DOUBTS = [
  "nameInText",
  "registeredByScan",
  "publicInLibrary",
  "friendAssembly",
  "serialized",
  "boundByName",
  "dynamicUse",
  "otherConfiguration",
  /** `analyses.usage` version 4: a candidate with a doubt reaches it. */
  "usedByDoubtful",
] as const;
export type KnownUsageDoubt = (typeof USAGE_DOUBTS)[number];

/**
 * Doubts a provider writes that this reader knows, but that are not yet in `USAGE_DOUBTS`, because every language of
 * the window needs its words first. A candidate with one reads `possible` as with any doubt, without the doubt in its
 * list. None at present (`usedByDoubtful` moved into `USAGE_DOUBTS`); the list stays for the next one.
 */
export const USAGE_DOUBTS_NEXT = [] as readonly string[];

/** Known reasons why something is a candidate. */
export const USAGE_REASONS = ["noReferences", "unreachable", "testsOnly"] as const;
export type KnownUsageReason = (typeof USAGE_REASONS)[number];

/**
 * Classification of use: used is what a root reaches. Computed without the notes, so a node with a `keep` note stays
 * `unused`. The provider never calls code dead: `possible` means at least one doubt.
 */
export interface Usage {
  state: UsageState;
  /** With `state: "root"`: the kind of root. */
  root?: KnownRootKind | (string & {});
  /** `likely` without a doubt, `possible` with at least one. Absent for roots. */
  confidence?: "likely" | "possible";
  reasons?: (KnownUsageReason | (string & {}))[];
  /** 0 = nothing refers to it; 1 = only unused code or an island; n + 1 = its nearest user has depth n. */
  depth?: number;
  doubts?: (KnownUsageDoubt | (string & {}))[];
  /** With a root of kind `entryPoint`, `framework` or `markup`: what kind of entry (`analyses.usage` version 2 on). */
  entry?: UsageEntry;
}

/**
 * Known kinds of {@link UsageEntry}; the provider explains each in `analyses.usage.entryKinds`. Readers keep unknown
 * kinds as written.
 */
export const ENTRY_KINDS = [
  "main",
  "topLevel",
  "controller",
  "action",
  "middleware",
  "filter",
  "hostedService",
  "httpModule",
  "page",
  "pageHandler",
  "viewComponent",
  "hubMethod",
  "view",
  "mcpTool",
  "mcpResource",
  "migration",
  "generatorHost",
  "mefPart",
  "attribute",
  "override",
  "implementation",
  "pattern",
  "role",
] as const;
export type KnownEntryKind = (typeof ENTRY_KINDS)[number];

/** What kind of entry a root is, e.g. `{ kind: "topLevel" }`; `via` names the attribute, member or role where the kind says so. */
export interface UsageEntry {
  kind: KnownEntryKind | (string & {});
  via?: string;
}

export interface UsageAnalysis {
  version: number;
  /** Number of roots per kind. `entryPoint` also counts each production file of top-level statements, which has no node. */
  roots: Record<string, number>;
  /**
   * Projects whose types carry no usage, because code the provider did not read could use them. Test projects
   * (`outputKind: "test"`) and generated types are not judged either and are not listed here.
   */
  notJudged?: string[];
  /** Per entry kind one sentence (version 2 on). */
  entryKinds?: Record<string, string>;
  /** What `reachedVia` means, and per step kind one sentence (version 3 on). */
  reachedVia?: string;
  reachedViaKinds?: Record<string, string>;
  /** Per `userForm` of a step of kind `user` one sentence (AICB 0.5.530.212). */
  reachedViaUserForms?: Record<string, string>;
  /** Known limits, one sentence each. */
  limits?: string[];
}
