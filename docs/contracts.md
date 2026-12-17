# Contracts (version 0.1)

These contracts let every package be built and tested on its own, without AICB and without each other.
Source of truth is the code in `packages/core/src` and the JSON Schemas in `schema/`. This page is the map.

To build on CodeCivitas, start with [Formats and interfaces](formats.md): it says which of these contracts are open
formats and which are internal and may change in any release.

| Contract | Between | Where | Format |
|---|---|---|---|
| Model `codecivitas.model/0.1` | provider → server | `core/src/model.ts`, `schema/model-0.1.schema.json` | JSON file |
| `export_model` tool | server/LLM → provider | `core/src/provider.ts`, `schema/export-model-0.1.schema.json` | MCP tool, JSON text result |
| Scene `codecivitas.scene/0.1` | LLM ↔ server ↔ view, tours, bookmarks | `core/src/scene.ts`, `schema/scene-0.1.schema.json` | JSON |
| Tour `codecivitas.tour/0.1` | agent/user → server → view; files in the repository | `core/src/tour.ts`, `schema/tour-0.1.schema.json` | JSON |
| City package `codecivitas.city/0.1` | layout (core) → renderer (view) | `core/src/city.ts` | typed arrays; base64 columns on the wire |
| Proposal `codecivitas.proposal/0.1` | user/agent → server → agent (order) | `core/src/proposal.ts`, `schema/proposal-0.1.schema.json` | JSON |
| City plan `codecivitas.plan/0.1` | layout (core) ↔ server (storage) | `core/src/layout/plan.ts` | JSON |
| Zoning of a repository `codecivitas.zoning/0.1` | team → server | `server/src/zoning-file.ts`, `schema/zoning-0.1.schema.json` | JSON file |
| Bookmarks of a repository `codecivitas.bookmarks/0.1` | team → server | `server/src/bookmark-file.ts`, `schema/bookmarks-0.1.schema.json` | JSON file |
| View protocol `codecivitas.ws/0.1` | server ↔ view | `core/src/protocol.ts` | JSON messages over WebSocket |
| MCP tools `codecivitas_*` | LLM → server | `server/src/tools.ts` | MCP |
| Bridge, renderer | inside the view | `view/src/bridge/types.ts`, `view/src/render/types.ts` | TypeScript interfaces |

## Implementing the formats

The formats with a schema in `schema/` are open: model, scene, tour, proposal, the tool `export_model`, and the two
files of a repository (zoning, bookmarks). Anyone may implement them in any software, open source or closed, commercial
or not: write a provider that produces model files, read them in another viewer, or exchange scenes. No permission
and no attribution are needed for that. The schema files themselves are covered by the Apache License 2.0 like the
rest of the repository, so copying or adapting them only needs the usual license notice.

## Package boundaries

```
core      ← knows nobody. No DOM, no Node APIs.
sample    → core      generator, naive layout, sample city
server    → core      MCP (stdio), model store, HTTP + WebSocket on loopback
view      → core      bridge/ render/ app/ ui/ (three.js only in render/)
provider-aicb → core  way 2: starts AICB, calls export_model
```

## Model

- One project per assembly (target frameworks merged), one type per definition (partial classes merged, `files` lists all parts).
- IDs are opaque provider strings, stable across re-analyses. Recommended: `p:<Project>`, `t:<Project>|<TypeKey>`,
  `m:<Project>|<MemberKey>`. IDs starting with `~` are reserved for nodes CodeCivitas derives (land, regions, districts).
- `qualifiedName` is what the provider's own tools accept; the LLM uses it to ask the provider about a selection.
- Edges are aggregated per `(from, to, kind)` between types. Known kinds: `call`, `inherit` (base class or interface),
  `use`, `inject`, `event`. Unknown kinds are treated like `use`. `uncertain` marks reflection or dynamic resolution.
- `role` and `layer` carry their origin: `fact`, `explicit`, `rule`, `inferred`.
- Readers ignore unknown fields. `checkModel()` covers what the schema cannot (unique IDs, references, spans).
- `checkConformance(model, { result })` (`core/src/conformance.ts`) is the check for an author of a provider: what a
  model says against what else it says, and against the answer of the `export_model` call that wrote it. Errors when
  the `counts` of the answer differ from the file (`projects`, `types`, `edges` count the rows of those arrays,
  `members` the rows of `members`, 0 without); warnings and information for the rest. `codecivitas validate` runs it;
  see [Checking files](#checking-files-codecivitas-validate) for every code. The server does not: it loads every model
  `checkModel` finds no error in.
- Languages other than C# (additive, optional): `projects[].language` (one lower-case word), `nativeKind` on types
  and members (the language's own word where `kind` is the nearest of the closed list). The window shows `nativeKind`
  as written in place of the word for `kind` (card, member titles; `TypeDetails.nativeKind` and
  `TypeDetails.members[].nativeKind`, absent without one). One rule derives from it: a type with `nativeKind:
  "module"` (the module of a file) is not static for its building form (`staticForForm`): it holds the code of its
  file and is no shed. `ns` separates its segments with dots whatever the language writes; `name` writes type
  parameters in angle brackets. See [language-neutrality.md](language-neutrality.md).
- IDs in path form (a provider for languages of files and modules, as EcmaScope for TypeScript and JavaScript):
  `t:<package>|<module>`, `t:<package>|<module>#<Type>`, `m:<package>|<module>#<name>`,
  `m:<package>|<module>#<Type>.<name>(static)`. The first `|` ends the package, the first `#` the module; dots and
  parentheses in the module path (`order.service`, `app/(shop)/page`) belong to it. Where CodeCivitas splits a written
  name (a scene, a tour, the search, a member name typed by an agent, names of members that are gone), it splits such a
  name at `#` and at the last dot after it, outside brackets (`core/path-ids.ts`: `pathMemberRef`, `shortNameOfId`,
  `memberShortOfId`, `endsAtPart`); the owner of a member it knows comes from `member.type`, its short name from
  `name`. Names without `#` are read as before, so dotted IDs of C# give the same answers byte for byte. A type is also
  found by the end of its path (`orders/order.service`, `src/orders/cart#Cart`): parts end at `.`, `/`, `#` and `|`. In
  the window's search a building of a city in path form is named by its whole label, and a query with `#` or `|` is a
  full name.
- `analyses` holds the results of optional analyses (`notes`, `usage`); a reader ignores an analysis it does not know.

## export_model

Input `{ sessionId, outputPath, include?: ExportPart[] }` (the parts: `EXPORT_PARTS` in `core/src/provider.ts`, first
"members", "memberEdges", "notes" and "usage"; the later ones are listed with the version that brought them in the
sections below); `sessionId` is the absolute `.sln`/`.slnx`/`.slnf` path (AICB's schema; it also accepts the old name
`solution`; in CodeCivitas' own code the value is `ExportModelInput.solution`, which is not the wire name). The
arguments and the answer are written down once, in `schema/export-model-0.1.schema.json` (`$defs.arguments`,
`$defs.result`). `provider-aicb` sends `sessionId` and asks an AICB that refuses that name once more with `solution`. The
next step CodeCivitas names to an agent uses `sessionId`, and so does the `refresh_session` call it names before it.
The provider writes the model file to
`outputPath` (atomically) and returns one JSON object as text: `{ outputPath, schema, revision?, counts, warnings }`.

A provider started by CodeCivitas (way 2, `provider-aicb`) is an MCP server over stdio. CodeCivitas sends a progress
token with the call and shows the `notifications/progress` it receives (message, and a share when `total` is set);
silence on that channel for ten minutes ends the call, any report restarts the clock. Cancelling sends
`notifications/cancelled`. The provider names its version in the MCP handshake, which CodeCivitas checks before the
first call. The result may carry further members beside the five above; readers ignore them.

CodeCivitas asks for the parts of `EXPORT_INCLUDE` in `core/src/provider.ts` (20 of them; `testedBy`, `diagnostics` and
`insights` only when a view asks for them), on way 2 and in the next step it names to an agent. A provider may refuse
a part it does not know; way 2 leaves out parts newer than the provider's version (`PART_SINCE`), repeats a refused
call without the parts the refusal names (with `members` and `memberEdges` only when it names none) and does not ask
for them again. Whether the analyses arrived shows in the model
(`analyses`), never in a version number.

`memberEdges` (optional, implies `members`) are relations between members, aggregated per (from, to, kind) like the
type edges: `call` (a method, constructor or operator is called), `use` (a field or property is read or written),
`event` (an event is subscribed to). Within one type as well as across types; a relation across types refines a type
edge of the same kind (`checkModel` warns about one without). A model without them works as before: the code panel
then shows no callers.

`notes` (optional) adds code notes and the `<ai>` keys. A note marks code as kept on purpose (`keep`) or as careful to
change (`caution`); it stands on the line above the declaration. `notes[]` on types and members carries `kind`,
`text`, `form` (`comment` for the provider's own note, `attribute` for another tool's attribute, `suppression` for a
suppressed rule), `via`, `file` and `line`; `aiTags` holds every `<ai>` key of the declaration by its published name.
`analyses.notes.syntax` gives one example and one line pattern per kind, and `analyses.notes.aiTags` the keys allowed
on types and on members. CodeCivitas finds new notes with that pattern and never builds the spelling in. A matching
line inside a string or a method body is no note; the notes the file carries are authoritative.

`usage` (optional) classifies code. Used is what a root reaches: entry points, tests, a public API used outside the
solution, the framework, markup, a declared use (an attribute such as `UsedImplicitly`), generated code. `usage.state`
is `unused`, `testsOnly` or `root`, and `usage.root` names the kind of root (the role stays in `role`); a node
without `usage` is used, or not judged. Three cases are not judged, and only the first is listed in
`analyses.usage.notJudged`: the types of the projects in that list, the types of a project with `outputKind: "test"`,
and types with `generated: true`. Top-level statements have no node of their own: each production file of them counts
in `roots.entryPoint`, while no type or member carries `usage.state: "root"` for it. A candidate
carries `confidence` (`likely` without a doubt, `possible` with at least one), `reasons`, `depth` and `doubts`.
`analyses.usage` gives the version, the roots per kind, the projects not judged (`notJudged`) and the known limits.
Projects carry `outputKind`, `publicApi` (a classified value, `external` or `internal`) and `friends`. Members are
judged only inside a used type and come only with `members`. The provider never calls code dead.

**References beside the solution (optional, additive).** A project may carry `packages` (direct package references:
`name`, `version` as written, `resolved` when the provider knows the restored version, `central` for a version from
`Directory.Packages.props`, `via` for the file that declares it when it is not the project file, `conditional`),
`outsideProjects` (project references to project files that are not part of the solution: `name`, `path` relative to
the solution directory, `found` true or false (a reader of the project files only tests whether the file exists, it
never opens it), absent when it could not be checked (behind a property, or the test failed)) and `unresolved` (`kind` project, assembly or package; `name`; `path`; `reason` fileMissing, notFound or
loadFailed; `message`). `analyses.references` says where they come from: `source: "fact"` and the provider's name in
`by` when the build was evaluated, `source: "rule"` and `by: "projectFiles"` when CodeCivitas read the project files
itself (an approximation), plus `notRead` (project IDs whose references are unknown), `conditional` and `notChecked`
(counts) and `limits`. For a project that was read, an absent list means none. What the provider delivers comes
first: CodeCivitas reads the project files only when the model has neither `analyses.references` nor one of the
fields, reading `Directory.Build.props`, `Directory.Packages.props`, `Directory.Build.targets` and their plain imports
up to the repository root (the nearest folder above the solution with a `.git`, else the solution directory), never
above it; `limits` names that root relative to the solution directory. Unknown kinds and reasons are kept and shown as written.
`checkModel` warns about doubled packages, backslashes, absolute paths, a project of the solution listed as outside,
and references without `analyses.references`.

Rules for a reader of `usage` and `notes` (`readUsage` in `core/src/usage.ts` keeps them):

- A node without `usage` is used, or not judged. It is not judged when its project is in `analyses.usage.notJudged`,
  when its project is a test project (`outputKind: "test"` or `isTest`), or when the type is generated. A model
  without `analyses.usage` judges nothing.
- The classification is computed without the notes: a type with a `keep` note stays `unused` and carries the note
  beside it. A reader shows both; a `keep` note on code that is used again is no longer needed.
- What only kept code reaches is still a candidate in the file. CodeCivitas derives that it is held by the note,
  following the relations from the kept node through other candidates, and keeps the provider's verdict beside it.
- Unknown note kinds, root kinds, reasons, doubts and analyses are skipped; they may be added later.
- `possible` reads as "check", never as "delete".

**provider-aicb, AICB shared mode.** `ModelProvider` gains optional `processInfo?:
ProviderProcess | null` (`pid`: the process holding the analysis, AICB's shared server when `shared`; `started`: the
process the provider started; `shared?: true`; `connection?: string`; `sharedAsked?: true`) and `serverGone?: boolean`.
`ProviderFootprints` gains `shared?: true`: such a track is recognised by stem and session only, never by the process
ID in a file name, and never when a line names another client. `closeSession` now resolves to `SessionClosed | void`
(`otherConnections?: number`). `AicbErrorCode` gains `"server-gone"`: AICB's shared server ended during the call
(mediator exit code 2); a fresh provider may make the call again, and the server repeats a running export once. New
exports: `SHARED_VARIABLE` (`AICB_SHARED`), `SERVER_GONE_EXIT_CODE`, `asksShared`, `processOf`, `footprintsOf`,
`closeAnswerOf`, `AicbServerInfo`. All additions; nothing existing changes meaning. The CLI takes `--aicb-shared`, which
sets `AICB_SHARED=1` for the AICB it starts (it never appends `--shared`, which an older AICB would refuse).

## Scene

Partial scenes merge into the current state: present fields change, arrays replace, `null` clears.
Symbols are IDs or names, resolved in this order: ID → qualified name → project name → namespace → simple name
(case-sensitive, then insensitive) → the end of a qualified name (`Caching.PaymentValidator`). Type parameters may be
written or left out (`Repository<T>`, `Repository`). Ambiguity is an error with candidates. The camera is semantic
(`frame` + `distance`), never coordinates. Mark texts are plain text, at most 200 characters.

`metric` (`LENS_METRICS`) says what the lens colours by: `complexity`, `cognitive`, `complexityMax`, `lines`,
`members`, `fanIn`, `fanOut` for the lens complexity; `layer`, `role` for the lens layers. A metric of another lens has
no effect (the server refuses it in `codecivitas_show`); `null` goes back to the lens's default (`complexity`, or
`lines` when the model has no complexity; `layer`); it is kept when the lens changes. A tour station resets it like
the other fields. In the lens `impact`, `focus.kinds` chooses the kinds of relations it follows; direction and depth
of the focus have no effect there. `path` (`"gate" | "between" | "onward" | null`) is the question of the lens Path
and is kept when the lens changes, like `metric`; `null` goes back to the default: no selection means the city gates,
one type means `gate`, two types mean `between`. A tour station without it resets it.

## Model 0.1: fields up to AICB 0.5.530.209

All optional; absent means not known; foreign values are dropped (`core/src/model-facts.ts`).

- `reachedVia {kind, from?, user?, root?}` on types and members ("why used"; `witnessChain` follows `from` to the
  root with a cycle guard and a 64-step limit and ends as root, user, unknown, broken, cycle or limit).
- `testReach`: member state direct|indirect|none|unknown with depth, viaDispatch, why; type counts per state.
- Fingerprints: `hash`/`bodyHash` on types and members, `source.files[] {path, hash}`; compare only within the same
  `analyses.fingerprints.version`.
- Notes kinds `obsolete` (with `error`) and `task`: signs, not notes of use.
- `usage.entry {kind, via?}`; `markupFile`; `generatedParts`, `files[].generated`, `edges[].generatedCount`;
  `roleExplicitlyNone`; `edges[].uncertainReason`, `edges[].docCrefOnly`.
- Member `signature`, `qualifiedName`, `overrides` (AICB writes an array of one ID; readers accept a string too),
  `implements`, `enumMember`, `implicit`, `primary`, `cognitive`.
- `summary` on types and members (part `summaries`); `domain`/`responsibility`/`context` as classified values with
  `<axis>ExplicitlyNone` (part `semantics`).
- `frameworks[]` on package, outside-project and unresolved rows; `analyses.references.frameworkSpecific`; reason
  `restoreFailed`.
- Analyses `roles`, `layers` (`rankedAs`), `generated`, `edges`, `members`, `fingerprints`, `tests`, `summaries`,
  `semantics`.

Reader rules:
- A `docCrefOnly` relation is no relation; it is dropped in `normalizeModel` and in the server's reading and counted
  for `look`.
- Enum members, implicit and primary constructors share their type's use and are never Unused candidates.
- Complexity absent is not known, never 0.
- Types of test projects belong to no layer.
- The `Program` node of top-level statements becomes a gate of kind `entry` (`entry: "topLevel"`); with it, the
  workaround for top-level `Program.cs` switches off by itself.
- `entry.kind` refines the gate kind (`startKindOfEntry`) and is carried in `city.usageInfo.entries`.

Export parts: `fingerprints`, `references`, `tests` (AICB 0.5.530.204), `summaries`, `semantics` (0.5.530.209).

Provider way 2:
- Starts AICB with `AICB_MCP_TOOLS=model-export-only` from 0.5.530.196, checked with `aicb --version`.
- Asks for newer parts by version and, when AICB refuses a part by name, leaves out only that part.
- Compares the `revision` of `refresh_session` with the file it wrote, and sends `unlessRevision`.
- Calls `close_session` on a switch and on close.
- `sdk-not-installed` and `workload-missing` get sentences of their own in the status and in `look`.

## Model 0.1: AICB 0.5.530.210 to .212 fields

All optional; absent means not known; foreign values are dropped (`core/src/model-facts.ts`).

- `analyses.semantics` version 2: `domainRules[] {namespace?, project?, domain, rule?}` and
  `values.domain[].rules[]`. A domain of source `rule` comes from the map. Matching: namespace prefix on segment
  boundaries, the longest prefix wins, at a tie the rule naming the project, then the first; a project-only rule
  counts as length 0; an author's tag wins. Rules give types a domain, never members.
- `source.files[].external`; `analyses.tests.notMembers` (a number) and `notMembersMeaning`.
- `analyses.cycles {version, typeCycles, typesInCycles, projectCycles, types[], projects[]}`; each cycle `{nodes
  (ordinal), cycle (closed path through nodes[0]), projects, edgeCount, edges (≤ 50)}`; every relation kind but
  docCrefOnly; tests included; largest first. Without the analysis, CodeCivitas computes the same sets from `edges`
  (`typeCycles`, source `computed`); on AICB both agree in all 172 cycles, paths included.
- `members[].returnsSemantic` (one of nine kinds, source inferred) and `analyses.returnsSemantic`.
- `attributes[] {name, full?, args?}` on types and members; `members[].authorization {effective required|anonymous,
  from member|type}`; `analyses.attributes`. Absent authorization is unknown, never open.
- `testedBy[] {testType, testMethod, reason}` and `testedByTotal` on types and members; `analyses.testedBy {cap, …}`.
  From `analyses.testedBy.version` 2 (AICB 0.5.600.41): `testedByTypes[] {testType, methods}` (every test class of the
  node, ≤ `typesCap`, 1000 from AICB 0.5.610.1; the methods add up to `testedByTotal`) and `testedByTypesTotal` where that list is capped;
  an inherited test method counts in each non-abstract class that runs it (`testType` the deriving class).
- `analyses.refactorPriority {items[] {member, complexity, parameters?, testState none|indirect|unknown, depth?,
  why?} (≤ 50, by complexity), candidates, …}`.
- `types[].diagnostics {errors, warnings, infos}` and `analyses.diagnostics {verdict
  complete|partial|inconclusive|notRun, reason?, counts, files[] {path, counts, itemsTotal?, items[] ≤ 20},
  unlocated {counts, items}}`. `notRun` is not "0 errors".
- `packages[].vulnerabilities[] {severity low|moderate|high|critical, advisoryUrl?}`, `projects[].vulnerablePackages[]`,
  and `analyses.references` version 3 `audit {audited, notAudited, unknown, noAuditData, narrowed,
  vulnerablePackages, bySeverity}`. An entry of `narrowed` (a project whose audit has a level above low or a mode
  other than all) is a project ID or, as AICB writes it since 0.5.530.212, an object `{project, level?, mode?}` with
  the settings read (absent: not recorded); both forms may stand in one list, and `project` names a project of the
  model (`unknown-audit-project`). `readPackageAudit` gives objects only.
- `reachedVia.userForm accessor|file|name` and `userNode`; `analyses.usage.reachedViaUserForms`. `witnessChain`
  follows `userNode` when it names a node.

Lens data (pure functions in core, keyed by model and district IDs, not in the city package, so cities stay byte
for byte the same): `lens-cycles.ts`, `lens-domain.ts` (`matchDomainRule`, `previewDomains`, `domainRulesFor`,
`domainRulesJson`), `lens-method-kind.ts`, `lens-security.ts` (entrances from `Http*`/`AcceptVerbs`/`Route` or entry
kinds action, pageHandler, hubMethod, mcpTool; access required, anonymous or unknown), `lens-tested-by.ts`,
`lens-refactor.ts`, `lens-diagnostics.ts`, `lens-audit.ts`.

Export parts: `cycles`, `returnsSemantic`, `attributes`, `testedBy` from 0.5.530.211; `refactorPriority`,
`diagnostics`, `packageAudit` from 0.5.530.212. `EXPORT_INCLUDE` leaves out `testedBy` (+28 MB on AICB) and
`diagnostics` (+11 s) (`EXPORT_ON_REQUEST`, `exportIncludeFor`).

Writing the domain map: `ModelProvider.applyDomainRules(solution, rulesJson)` calls `apply_solution_config` with
`domainRulesJson` alone (no dbPath; AICB writes `<Solution>.aicb.json`) and answers `{domainRuleCount,
sidecarPath?}`; AICB 0.5.530.210 to .212 list the tool only with the lean set, so a provider started with
`model-export-only` starts a lean AICB for the call (from 0.5.530.213 the export sets list it, and the provider's own
AICB makes the call). The map is part of the hashed files, so the next export refreshes and carries a new
revision. Way 1: CodeCivitas names `apply_solution_config {"sessionId", "domainRulesJson"}`, then `export_model`.
`server/src/domain-rules.ts` writes nothing when the model does not show the current map.

## TypeDetails: facts of the model for the card

All optional, absent when the model does not carry them (an older model's card is unchanged); built in
`server/src/details-facts.ts`, indexed once per model.

- `summary`; `semantics {domain?, responsibility?, context?}` as Classified or "none"; `roleNone`.
- `whyUsed {end, rootKind?, entry?, user?, userType?, steps[{id, name, type, member?, via?}]}`: `witnessChain` from
  the type; `userType` is the `topLevel` root standing for a user "File (top-level)".
- `testReach` = type counts plus `notJudged` (methods with a measured body and no testReach); absent for test and
  generated types.
- `signs[]` (`CodeSignEntry`: kind, via, text, error, member, memberName, file, line); `generated {whole?, files?,
  parts?}` (`whole` only with `analyses.generated`); `markupFile`; `entry`.
- `members[]` and `MemberDetailFacts`: signature, summary, cognitive, testReach, overrides, implements, overriddenBy,
  implementedBy (`MemberRef`, at most `MEMBER_KIN_MAX` = 12, `kinMore`), signs, livesWithType.

Other additions: `MemberRelation.uncertainReason`; `Arc.uncertainReason` (between two types only);
`ModelFacts.central.summary`; server message `codeSigns {signs: CodeSignsOfType[]}` (id, obsolete warning|error,
tasks, task keyword) after every city; `CityRenderer.setSignMarks?(Map<node, SignMark>)`. `usedByDoubtful` is in
`USAGE_DOUBTS`; `USAGE_DOUBTS_NEXT` is empty. A summary that only repeats the type or member name is not shown.

## Lens data for the window: Domain, Security, Health

- **`codeFacts.request {requestId}`** is answered by `codeFacts {requestId, facts: CodeFacts}`. Parts: `cycles`
  (`source`, `cycles` without edges, `typesInCycles`, `largest`), `domain`, `methodKinds` (without `byMember`),
  `security`, `refactor`, `diagnostics`, `audit`, `testedBy` (`cap`, `tests`, `types`, `members`), and `revision?`. A
  part is `null` when the model does not carry it; the window then says why and never draws an empty city. An older
  server refuses the request or does not answer; the window treats it as older.
- **`domainRules.preview {requestId, picks}`** answers `domainRules {requestId, answer}` with `answer.preview {byType,
  changed}` and writes nothing. **`domainRules.write {requestId, picks}`** writes the domain map through the provider
  (way 2) or returns `answer.call` (way 1); `blocked: true` when the model does not carry the map; at most 500 picks.
- **`exportParts {requestId?, testedBy?, diagnostics?}`** sets the parts written on request; kept per solution in the
  settings store (`exportParts`); `ModelStatus.exportParts` reports them; turning a part on starts a new analysis on
  way 2.
- `ResurveyInfo` gains `groups?` and `ways?`. `TypeDetails` gains `tests? {tests: {testType, testMethod, reason}[],
  total}` and `testsKnown?: true`. Member facts gain `returnsSemantic?`, `tests?` and `entrance? {access, from?, by,
  verbs, route?}`. `CodeSignsOfType.generated?: "parts" | "files"` (prefab panels on the top storey only).
- Scene lenses gain `domain`, `security`, `health`; the lens catalogue shows them only with data. Unknown stays
  unknown: a compiler that did not run is not "clean", an entrance without an attribute is not "open".
- Model (AICB 0.5.530.213): `analyses.diagnostics.staleRestore[] {project, packages[]}`, `inStaleRestore {errors,
  warnings, infos}`, `staleRestore: true` on items (shown apart, "run `dotnet restore`"); `audit.unknownWithoutRestore`.

## Spires from afar, labels clear of spires, floor signs, generated code (view)

- `spireRank(spire, height)` (0 just above the cap … 1 at `SPIRE_MAX_SHARE`) and `spireDrawnLength(spire, height,
  pxPerMetre)`: from afar a spire is drawn at least `SPIRE_LENGTH_PX + SPIRE_LENGTH_GROW_PX × rank²` (4 + 26) px long
  on screen, at most `SPIRE_STRETCH_MAX` (4) times its length; close up as it is. The building shader does the same
  and lightens a spire by `0.4 × rank` (not on dimmed buildings; under the dusk of a lens the lens colour leads).
- `Spire.spire?`, `Spire.height?`: `tallSpires` (now `SPIRES_KEPT_FREE` = 32) gives them, and `placeLabels` keeps
  clear of the drawn needle. Places tried: above the anchor; when that covers a spire, below it (names of regions,
  cities, districts), to the side just clear of the needles (any label; `PlacedLabel.shift`, pixels right), below it
  last (names of buildings). Where no place is free of spires, names of regions, cities and districts, the selection
  and lens badges keep their first place; signs and landmark names are left out. `LabelCandidate.spire?` lifts the
  name of a building above its own drawn needle (`PlacedLabel.drop` negative).
- `CutSlab.sign?: SignMark` (optional): the signs in the code of the members of a slab ("[Obsolete]", "TODO ×2"; red
  where an obsolete one is an error), from `TypeDetails.signs` (`app/floor-signs.ts`). The renderer puts a plate at
  the facade of the slab that faces the eye (`floorSignCandidates`, at most `FLOOR_SIGNS_MAX` = 12, errors first);
  only the opened building, so near only. A renderer without it shows none.
- Buildings with `Flag.Generated` are drawn as prefabricated panels (light joints, every other 1.5 m panel lighter);
  the key to the city names it apart from the gravel of a brownfield.
- `spireMark(…, height?)` on the 2D map: with the height, the shadow of a great outlier is at least
  `SPIRE_SHADOW_GROW_PX × rank²` (22) px long, and outliers of rank ≥ 0.5 show even on a roof smaller than
  `SPIRE_ROOF_MIN_PX`.

## Resurvey counts districts and ways

`ResurveyInfo.moved` stays the count of buildings. The server also counts the districts, cities and regions whose lot
changed, and the ways laid otherwise (`cityMoves`, `movedAnything`, `waysPrint`). A resurvey that moved only those is
kept and undoable, and `look` names them ("no building moved, but 3 ways were laid out anew"). `ResurveyState.fresh`
and the refusal `fresh` now require every lot and every way to stay (`sameLots` with `waysPrint`). Planned protocol
addition: `ResurveyInfo.groups?: number`, `ResurveyInfo.ways?: number`.

## Tour

A tour is a list of stations; each station is a scene (`codecivitas.scene/0.1`), a text (`text`, plain text with
`` `code` ``, `**emphasis**` and an empty line between paragraphs, nothing else interpreted), optional `texts` in other
languages or levels, the symbols it rests on (`symbols`) and an optional `seconds` (how long it stays without speech).
The tour has `title`, `lang` (BCP 47), `level` (`beginner`, `developer`, `architect`: changes the words, never the
facts), `origin` (`agent`: unchecked wording; `reviewed`: a human checked the file; `generated`: from key figures) and
optional `author`, `createdAt`. A station is complete: what its scene leaves out is reset when it plays
(`stationScene`); without a camera it frames its selection, else its evidence. Curated tours lie in
`.codecivitas/tours/<name>.tour.json` in the solution folder; the server reads them as foreign data (`readTour`:
unknown fields dropped, lengths cut, at most 30 stations, 512 KB per file, no links followed, names looked up in the
listing, never used as paths). On loading and with every new model every symbol is resolved; a station with a symbol
that is gone is outdated (`missing`) and plays with what is left. Saving replaces type IDs by qualified names where the
name leads back to the same type, and never replaces another tour's file. The first flight (`I`) can be written in this
format (camera, selection, text, `seconds`, origin `generated`) but is not built from it.

**Editing and review.** `updatedAt` (optional, ISO 8601): when a person last saved the tour from
the window; readers that do not know it drop it. `origin: "reviewed"` is set only by a person in the window
(`tour.save` with `reviewed: true`), never by an agent: the agent's `add` to a reviewed or generated tour, and its
`save`, make it `agent` again with the agent as author; a reviewed tour edited and saved without the check becomes
`agent` and keeps its author. Files are written with a fixed field order (schema, title, lang, level, origin, author,
createdAt, updatedAt, stations) so diffs in pull requests stay quiet. `codecivitas tours check [solution|folder]
[--model <file>]` reads every tour in `.codecivitas/tours` with the server's reader and prints one line per tour: OK,
OUTDATED (station and missing symbols), FORMAT (read corrections), BROKEN; IGNORED for files the window does not list;
a linked tours folder is BROKEN. Exit 1 on any problem, exit 2 when the command cannot run. Without a model (none in
the home and no `--model`) it checks the format only and says so. A model without member data (`members` absent, or
empty while the model has types and `source.parts` does not name `members`) cannot say whether a member is still
there: a member of a type the model has is then named "not checked", never outdated, and is no problem; the head line
says the model has no member data. The window plays such a station without those members and does not count it
outdated either.

**New tour from the window.** `TourEdit` gains `{ op: "new", title, scene, text, stationTitle?,
level?, lang? }` (`TOUR_EDIT_OPS` gains `"new"`; additive). A person starts a tour in the window: one station from the
view's scene (`stationSceneFromView`) and the person's text. `tourByPerson` (core) makes it: title and text are cleaned
like other edits and refused when empty ("A tour needs a title.", "A station needs a text: what does it explain?");
`lang` defaults to `en`, `level` to `developer`; `origin: "reviewed"` (only a window sends `tour.edit`, never the
agent), no author until the person saves (`savedByPerson` sets the reviewer, no `draftedBy`); `createdAt` now. The
server makes it the current tour like `open` (a new tour id, no file), paused at station 0 with `pausedBy: "edit"` and
`edited: "unsaved"`, and shows that station. Nothing is written before `tour.save` with a `name`; a later `new` replaces
an unsaved one without writing it. An older server refuses the op with `bad-tour`. The window calls such a tour (no
file, origin `reviewed`) "your own tour" until it is saved, and its editor saves it as reviewed without the tick box.
The empty list points to "New tour" at the top of the panel, which offers "Draft with <agent>" (the question draft with
its own title) and "Compose it yourself"; the demo offers neither and says what it can do.

**A walk taken over as a tour.** `TourEdit` `new` gains `symbols?: SymbolRef[]` (the evidence of
the first station) and `more?: TourEditStation[]` (the stations after it), with
`TourEditStation = { scene, text, title?, symbols? }`; additive. Each station is cleaned like the first (scene through
`readTourScene`, text and title cut, symbols without control characters, each once, at most `TOUR_LIMITS.symbols`). At
most `TOUR_LIMITS.stations` in all ("A tour has at most 30 stations."); a station without a text refuses the whole edit
("Station N needs a text: what does it explain?"), so no half tour is made. The window sends it for "Take over as your
own tour" of a walk along a path (lens Path): all stations of the walk in order, in the window's language, after the
documentation summaries of its stations came (or 3 s passed). The tour is held like any composed one (`reviewed`, no
file, `edited: "unsaved"`, `total` = its stations). A server without `more` would keep only the first station; server
and window ship together. The window does not replace a tour of the server with unsaved edits without saying so, also
one a walk covers in the bar.

**Where a composed tour came from.** `TourEdit` `new` gains `madeFrom?: TourMadeFrom` and
`TourInfo` gains `madeFrom?: TourMadeFrom`, with `TourMadeFrom = "walk"` (`TOUR_MADE_FROM`); additive. The window sends
`madeFrom: "walk"` when it takes over a walk along a path. The server keeps it beside the tour it holds unsaved and
reports it in every `tour` message, so a window loaded anew (or a second window) still knows that the texts are the
window's words and asks the person to read them before saving. It is server state only: never written to the tour file
(schema `tour-0.1` unchanged), dropped when the person saves the tour or when the agent's `add` or `save` makes the tour
its own. Any other value is refused with `bad-tour` ("madeFrom must be walk."); an older server ignores the field.
`look` names such a tour "the user's own, taken over from a walk along a path, not saved yet". The window takes the
numbers of the walk out of the station titles ("2. Name" becomes "Name") when it takes the walk over, since the station
list numbers by place.

**Translations, editing pause, file changes, project names.**
- A station edit (`tour.edit` `station`) may carry `texts`: the whole list of translations as the person left it (one
  left out is removed; each language and level once, never the tour's own; at most 6). When the station's own `text`
  changes, every translation the same edit leaves unchanged gets `stale: true` (`TourText.stale`, schema `tour-0.1`,
  additive): possibly outdated. A translation the person edits loses the mark; one sent without the mark while the own
  text stays is confirmed. A stale text still plays; `codecivitas tours check` names it (`staleTexts`) without
  failing. Readers that do not know the field leave it out.
- `TourPauseReason` gains `edit`: a person edits the tour, shows a station or opens a saved tour in the editor. It
  replaces any other reason except `question`. A view that does not know it reads it like `user`.
- The server keeps the SHA-256 of the bytes of each tour file it read or wrote for the current tour. Before a save
  replaces that file, and whenever it lists the saved tours, it compares. A change (`git pull`, another editor) or a
  removal is reported as `TourInfo.fileChanged: "changed" | "removed"`. Then the window's `tour.save` to that file is
  refused with `bad-tour` unless it carries `overwrite: true` (additive), and the agent's `save` over its own file is
  refused. Opening the file again (`tour.edit` `open`) takes the version on disk. The content is compared, not the
  time.
- On saving, project IDs (`p:…`) become project names, like type IDs become qualified names, only where the name
  resolves back to the same project. Namespace and member IDs stay.
- `codecivitas tours check --json` prints one object, `schema: "codecivitas.tours-check/0.1"`, with `ok`, `folder`,
  `link`, `checked` (`symbols`|`format`), `model` (`from` `home`|`file`, `file`, `analyzedAt`, `types`, `members`:
  whether it carries member data) or `noModel`, `tours[]` (`name`, `file`, `status` `ok`|`outdated`|`format`|`broken`,
  `title`, `stations`, `problems[]`, `outdated[]` of `{ station, missing[] }`, `unchecked[]` of `{ station, members[] }`
  (members a model without member data cannot check; no problem), `staleTexts[]` of `{ station, lang, level? }`),
  `ignored[]` of `{ file, reason }` and `summary` (`tours`, `problems`, `staleTexts`, `unchecked`); field names are
  stable and only grow, no field is null. `--github` adds a `::warning` per station with members not checked.
  `--github` prints the lines, then GitHub Actions workflow commands (`::error` per problem, `::warning` per
  translation to check, `file` relative to the working folder, `line` where the station starts when known; values
  escaped). The exit code is the same in every format (0 OK, 1 a problem, 2 cannot run). `tours` is a command word: a
  folder of that name is opened as `./tours`; the error says so when such a folder exists.
- The window keeps the editor open for a saved tour opened while no tour plays, until the server's `tour` message
  brings it (`openPending`).

**View rests V, view only, no protocol change.**
- Lens keys: Shift+1 Domain, Shift+2 Health, Shift+3 Security, by the key's place (`KeyboardEvent.code` Digit1 to
  Digit3); a key that types a digit keeps its lens of 0 to 9. Shown in the catalog, the key list and the palette.
- Parts on request: the switch word tells the model apart from the setting: "off · in this analysis" when
  `CodeFacts.diagnostics`/`testedBy` is present while `ExportParts` says off, "on · not in this analysis yet" for the
  reverse.
- A `bad-tour` refusal of a save to the tour's own file without `overwrite` while `TourInfo.fileChanged` is set is
  shown by the editor's conflict box only; the server text is not repeated as a toast. Other `bad-tour` errors are.
- Labels: names of the selection and lens badges over a roof hidden behind a taller building are lifted over it (at
  most 40 m) with a stem to the roof; the 2D map keeps names clear of the 32 tallest spire marks.
- Framing: a building still hidden at the steepest usual tilt is framed steeper (down to 0.03 rad), same azimuth.

**Dashed frame for hidden roofs, view only, no protocol change.**
- `LabelCandidate.occluded?` and `PlacedLabel.occluded?` (optional): the roof the label names is hidden from the eye
  behind another building. Set anew by every layout and never kept on a candidate between layouts. `placeLabels` puts
  such a label on a plate whatever its kind.
- `hiddenLift(index, eye, node, anchor, options)` returns `{ occluded, anchor }`. `liftedAnchor` keeps its signature and
  returns its `anchor`.
- `liftHiddenLabels` marks lifted labels, their fallbacks, and labels that cannot be lifted (more than
  `HIDDEN_LIFT_MAX`) as `occluded`; it never changes the candidates given.
- `SignOptions.hidden?: number`: at most this many signs of hidden roofs are returned after all others, marked
  `occluded`. `liftHiddenLabels` lifts each one (no fallback) or leaves it out. The renderer asks for
  `HIDDEN_SIGNS_MAX` = 6, never more than its sign limit. Missing or 0: left out as before.
- `render/label-frame.ts`: `frameQuads(label)` gives the quads behind a label's text (stem, pin, rim, fill).
  `FrameKind` is in the label shader's `aUv.y`: 0 fill, 1 solid rim or stem, 2 dashed rim, 3 dashed stem. Dashes are
  4 px on and 3 px off on the rim, 3/3 on the stem, counted in CSS pixels from each corner. Stems are drawn under all
  plates.

**Model worker for real AICB models, no contract change.** Every place the server reads a model
file holds it through one function (`heldModelOf`, without `docCrefOnly` edges), in the main thread and in the model
worker alike, so their fingerprints match again; a mismatch names what differs in the log. While a resurvey or its
undo is laid out, `model.status` carries `resurvey.running` and the counts of the city shown, whether the city is laid
out in the model worker or in the main thread.

**Agent side after test III.**
- Way 1 export call: the `export_model` call CodeCivitas names to the agent (`look`, `open`/`nextStep`, the domain
  map request) asks for `exportIncludeFor(exportParts)`, the parts the user turned on in the window. It carries
  `unlessRevision` (the shown model's `source.revision`) only when the shown model file is the call's `outputPath` and
  the call asks for no part that file lacks. When the user turned on a part the shown analysis lacks, `look` names it
  with the call, also without a code change.
- Domain map on way 1: `DomainRulesAnswer.call` is a pure call (`apply_solution_config {sessionId, domainRulesJson}`);
  the export follows in a sentence of its own. The server keeps the request, and every `look` names it until an
  analysis carries that map (rules compared regardless of order).
- Tool-result hint (way 1): after the user saves a domain map or turns on a part, every MCP tool result adds "The user
  asked in the window for something only your provider can do: call codecivitas_look.", until the next `look`.
- Tours, agent save: `save` under the name of the file the current tour was started from or saved as replaces that
  file after the hash check, except a file with `origin: "reviewed"` the agent only read (refused, with the advice to
  save under another name). A file changed on disk is refused with the way out (start it by name, then save under that
  name); a file removed on disk is refused once, the next save writes it anew. Another tour's file is never replaced.
- `codecivitas tours check`: analysis times in local time; summary "The tour is OK.", "All N tours are OK.", "The tour
  has problems." or "K of N tours has/have problems."; a BROKEN tour names its fatal reason first; `--github` gives a
  tour that cannot play a `line=` where the file tells (JSON error position, station named, `schema` key, `stations`
  key, or line 1 for a non-object).
- Diagnostics wording: `analyses.diagnostics.onTypes` and `outsideTypes` count diagnostics, not types; `look` says "N on
  T types, M on no type" and names diagnostics in `staleRestore` projects as likely cleared by `dotnet restore`.

**Window after test III, view only, no protocol change.** A resurvey answer that arrives after the
10 s request timeout is still heard for up to 5 minutes; while the window's own request waits, the top bar says the
city is being surveyed; the result or refusal (also `fresh`) stays as a sentence in the build mode bar. A tour cannot
be saved as reviewed while a translation is marked `stale`. Generated compiler names (`<Main>$`, state machines,
lambdas, closures, backing fields) are shown in a readable form; the raw name stays in the tooltip.

**Layout rests V, no contract change.** The layout of a city (fresh, on an old plan and on its own
plan) is byte-for-byte as before; `LAYOUT_METRIC` stays `ccl-4`. For reference: `ResurveyInfo.groups` and
`ResurveyInfo.ways` are filled by the server for `resurvey` and `resurveyUndo`; `ViewState.map2d` is read
by the server, and `look` then reports the 2D map in one line.

**The land of a tour (world contract B-1, 3.4, rule 3).**
- `Tour.solutionName` (schema `tour-0.1`, additive, optional): the land the tour is for, by the name of its entry, as
  the shared files name it (`landNameOf`): a solution's file name without its ending (`Shop`), any other entry's file
  name with it (`shop.model.json`), `.` for a folder. At most 255 characters, no `/` or `\`, no control character, not
  `..` (`isTourLandName`); a reader leaves another value out and says so, and the tour plays for every land. All tours
  stay in `.codecivitas/tours/`. A tour with the field is listed (`TourFileInfo`, the window's list, `look`) and played
  by name only for the land of that name, case not counted (`tourIsForLand`); started by name in another land it is
  refused with the land it names. A tour without it is listed for every land of the folder, as before. CodeCivitas
  writes it on every save of a tour of a land it knows (the agent's `save`, the window's `tour.save`), after `origin`.
  A reader of 0.2.x leaves the unknown field out and says so; the tour plays. `codecivitas tours check` checks every
  tour of the folder, whichever land it names.

**Draft author and layer direction hint.**
- `Tour.draftedBy` (schema `tour-0.1`, additive, optional, never null): who wrote the draft a person reviewed (an
  agent's name or another person), one line cut like `author`. With `origin: "reviewed"`, `author` names the reviewer.
  Set only by a person's review in the window (`savedByPerson`, `draftAuthorFor`): an existing `draftedBy` stays,
  otherwise the previous author moves there. Left out when that author is the reviewer (any case), and for a tour
  reviewed before the field existed. A save without the check keeps `author` and `draftedBy`. The agent never sets it:
  its `add` to a reviewed or generated tour and its `save` drop it. Files are written with `draftedBy` after `author`;
  `TourInfo.draftedBy` and `TourFileInfo.draftedBy` carry it; readers that do not know it leave it out. `look` says
  "reviewed by "…", drafted by "…""; `codecivitas tours check --json` gives each tour that can play `origin`, and
  `author` and `draftedBy` when the file names them. The text format is unchanged.
- `layerUndirectedOf(city)` (core) and `ArchitectureResult.layerUndirected` (additive): type relations between
  Infrastructure and Application or Domain, either way, at any rank and under every layer direction, tests left out; 0
  when the package has no such layers; null without relations to count. Under `auto` and a count of 0 neither the
  window's layer direction item nor `look` asks for a direction.

**Large solutions.** A model file larger than V8 can hold as one string (536,870,888
characters) is refused with the error `model-too-large`, naming its size and the way out (export without
`memberEdges`/`testedBy`, or a solution filter); the status stays an error and way 1 no longer asks for the same export
again.

**Measured test coverage.**
- Reader (`core/src/coverage.ts`, pure): `CoverageParser` (`write(chunk)`, `end()`) and `parseCoverage(text)` read
  Cobertura (coverlet, `dotnet-coverage --format cobertura`) and OpenCover. No DTD is read and no entity is expanded
  (only the five XML entities and numeric references are decoded); a tag over `COVERAGE_TAG_MAX` (1 MB) or nesting over
  `COVERAGE_DEPTH_MAX` (64) throws `CoverageError`. `mergeCoverage` merges reports (most hits and branches per line).
- Mapping: `mapCoverage(report, model, { solutionDir })` gives `byType`, `byMember`, `totals`, `files` and `mapping`
  {lines, mapped, byPath, bySuffix, byName, outside, unmatched…, generated…, topLevel…, examples, ambiguous}. A line
  belongs to the innermost type span and member span holding it, so compiler names (`<>c`, `<M>d__N`, `<Main>$`) count
  towards their owner. Files match by path relative to the solution directory (case and slashes ignored), else by the
  longest common tail of at least two segments or a unique file name (a tie is not matched); classes of unmatched files
  by name. `coveragePercent` never says 0 % once a line ran, nor 100 % before all did; `coverageBand` 0 / <50 / <80 /
  ≥80 %.
- Protocol (additive): server → view `{ type: "coverage", coverage: CoverageInfo | null }` (`state` none | pending |
  ready | failed, `reason?`, `message?`, `named?`, `files[]` {path, shown, source named|found, format, measuredAt, size},
  `olderFound?`, `analyzedAt?`, `totals?`, `mapping?`, `byType?` as [covered, lines, branchesCovered, branches],
  `staleTypes?`, `staleFiles?`, `notMeasured?`, `members?`); view → server `{ type: "coverage.use", requestId?, path?:
  string | null }` (a path names the file, null goes back to the search, absent looks again; a refused path is answered
  with `error` code `coverage-refused`). `TypeDetails.coverage?`, `TypeDetails.coverageStale?`,
  `MemberDetailFacts.coverage?`.
- Server: `CoverageTracker` reads the named file (kept per solution, `coverageFile`) or the newest `*.cobertura.xml` /
  `*.opencover.xml` per test project under the solution directory; at most 256 MB in 1 MB chunks, never a network path,
  never runs tests. A source file saved after the measurement marks its types stale. `codecivitas_open` with an `.xml`
  path names the coverage file for the city shown (`OpenResult.note`). `look` gives one coverage line and per selection
  whether it is measured. The MCP tool list is unchanged.
- Window: the lens Health has a third view `coverage` (`HealthView`): bands, not in the file hatched grey (not 0 %),
  stale types dotted, card line in every lens apart from static reach, floors by band (`FactFloorMode` "coverage"),
  column "Measured" in the refactor list.

**Large solutions, loading.** The server never reads a model file as one string. Files up to 64 MiB
are parsed whole; larger ones are read in pieces from their bytes, so files beyond V8's string limit (about 536 MB)
load. `model-too-large` now means a real limit: the thread's heap cannot hold the model (estimated at 1.5 × file size),
or the file exceeds 2 GB; the message gives the size, the need and the room, and suggests
`NODE_OPTIONS=--max-old-space-size=<MB>`.
- `ModelStatus.leftOut?: ExportLeftOut` {parts: ("memberEdges")[], bytes (estimated full size), limitBytes
  (min(512 MB, heap / 6))}: present when way 2 left parts out of the shown model because of its size.
- `ExportParts.memberEdges?: boolean`: `true` includes memberEdges even above the threshold, `false` leaves them out;
  absent, the server decides by size (the first export is always full, later ones leave memberEdges out above the
  threshold, hysteresis 0.9; an export too large to read is repeated once without memberEdges). `testedBy` is never left
  out automatically. The view's `exportParts` message gains the same optional `memberEdges`, sent only while it matters.
- `look` names what was left out, the sizes and how to get it anyway.
- Solution filters: `export_model`, `codecivitas_open`, the CLI and the per-solution lock accept `.sln`, `.slnx` and
  `.slnf`. A filter is a solution of its own (keys, plans, settings and lock under the `.slnf` path; folder of the
  filtered solution; only the filtered projects count); a filter and its solution may run at the same time.
- `codeFacts` are computed in the model worker; `codeFacts.request` waits for them.

**Model 0.1: AICB 0.5.530.215 fields.** All optional; absent means not known. Every vocabulary is
open: a value a reader does not know is kept as written and counted apart, never dropped and never read as a known one
(`core/src/effects.ts`, `lifecycle.ts`, `injection.ts`, `insights.ts`, `routes.ts`).
- `effects[]` and `effectsPropagated[]` on members and types (tokens io, network, database, serialization, logging,
  cache, messaging, unknown). `[]` is verified pure; absent is not analysed (a field, an auto-property, a member without
  a body). Direct tokens are `effects` minus `effectsPropagated`. On a type: the union over its members that carry
  effects. `analyses.effects {version, vocabulary, members {analysed, pure, notAnalysed}, types {analysed, pure},
  counts {<token>: {direct, propagated}}, limits}`.
- `types[].lifecycle {createdBy, providedBy (member IDs), injectedInto, referencedBy (type IDs)}`, each at most
  `analyses.lifecycle.cap` (10) with `<bucket>Total` always written: 0 is measured none, an absent total with nothing
  listed is not known.
- `analyses.injection {version, verdict complete|notRun, reason?, counts, registrations[], rule, vocabulary, meaning,
  limits}`; a registration `{service?, serviceName?, serviceForm?, implementation?, implementationName?,
  implementationForm? factory|dynamic|unknown, lifetime singleton|scoped|transient|dynamic, file, line, member,
  declaringMethod, project, key?, keyMayBeNull?, note?, test?}`. `notRun` means not known, not none. Inject edges carry
  `implementations[]` (at most 10), `implementationsTotal` (only above 10) and `implementationsPartial: true` (a
  registration binds something the model has no type for). An inject edge without them is not known to be unbound.
  `injectEdgesEnriched` counts edges with implementations or partial.
- `insights[] {producer, severity critical|warning|info|ok, state open|inProgress|resolved|suppressed|dismissed,
  member? (a member's name on a type), text}` on types and members, at most 10, `insightsTotal` beyond.
  `analyses.insights {version, profile {id, name, source, thresholds}, triage read|notRead, onTypes, onMembers (lines,
  not nodes), cappedNodes, unplaced, bySeverity, byState, producers[], limits}`. Readers: open and inProgress stand,
  suppressed and dismissed are tolerated, resolved is done. With `triage: notRead` every line reads open.
- `analyses.routes {version, total, controller, minimalApi, conventionalActions, minimalApiVerdict read|notRun,
  unboundCalls, handlersNotMembers, cap, meaning, items[], limits}`; an item `{source controller|minimalApi, verbs?,
  template | templateExpression, prefixKnown?, member?, type?, file, line, handler? method|lambda|other,
  authorization? {effective required|anonymous, from member|type|route|group}}`. An absent authorization is unknown,
  never open; a lambda handler names no member.
- `source.parts`, `source.refactorLimit`, `source.buildInputs`.
- `source.mappingVersion` (world contract B-1, 7; additive in `codecivitas.model/0.1`): an integer from 1, the version
  of a provider's public mapping rules; absent means not said. In the schema and so in `codecivitas validate` (0, 1.5
  or a text is a `schema-minimum` or `schema-type` error), in `ModelSource` and in the head of a model file
  (`readModelHead`). No reader acts on it yet: telling a change of mapping from a change of code (no chronicle "all
  removed, all new", no following of bookmarks by guessed renames) comes with the readers of B1.
- Export parts `effects`, `lifecycle`, `injection`, `insights`, `routes` from 0.5.530.215. `EXPORT_INCLUDE` asks for the
  first four (+6.1 MB, +4.9 % on AICB; injection about 6 s once per session) and leaves `insights` on request
  (`exportIncludeFor({ insights: true })`): it runs the insight producers on every export (AICB: about +2.7 s each).
- `export_model` result (additive): `unchanged?: true`, `loaded?: false` (decided before loading the solution),
  `countsUnknown?: true`. An unchanged answer without counts is accepted; `parseExportResult` then sets them to 0 and
  `countsUnknown`. Such counts are placeholders, not numbers: `checkConformance(model, { result })` does not compare
  them with the file and says so (`counts-not-compared`, information); passing them as `{ counts }` compares them,
  as before.
- Second start (way 2): on the first export of a solution in its process the provider reads the head of the existing
  model file in pieces (`readHeadOf`, `ModelHeadReader`: schema and the scalars of `source`, stopping where `source`
  ends) and sends that file's revision as `unlessRevision` only if the file is by aicb and names the same solution, its
  `source.parts` equal the call's parts as a set, with refactorPriority `refactorLimit` is 50, `revision` and
  `buildInputs` are present (only AICB 0.5.530.215 and later write them), and AICB is not older than the file's
  `providerVersion`. AICB then answers `unchanged: true, loaded: false` before loading when nothing changed.

**Lens logic for AICB 0.5.530.215 and layer rules back to AICB 0.5.530.216.** Pure functions in
core, kept per model (WeakMap); each is null when the model does not carry its part.
- `lens-effects.ts`: `effectsFacts` per type `{direct, through, members {analysed, pure, notAnalysed}}` (absent: not
  analysed), `tokens` (legend rows), `ways {from, to, tokens, calls}` (≤ 2000; member calls where the caller gets a
  token only through calls and the callee carries it; type relations without member relations), `sources` (≤ 100).
  `effectStage(fact, filter)`: direct | throughCalls | unclassified (only `unknown`) | without | pure | notAnalysed;
  not analysed is never pure. Filter `all` or a token; `logging` are the street lamps. `effectTrail(model, id, token)`:
  shortest call chains to the node that causes the token (calls and uses, through interface members to their
  implementations). Lines: `effectsCardLine`, `effectsSummaryLine`.
- `lens-wiring.ts`: `wiringFacts` per type `made` (created | provided | injected | neverMade | other | notKnown) and
  `container` (a lifetime as written | mixed | unstated | injectedNotKnown | none | notKnown with `notRun`), production
  registrations as implementation and service, test registrations apart; `ways {from, service, implementations, total,
  state bound|partial|notKnown}` (never "unbound"); `hints` `scopedInSingleton` only when every production registration
  of the consumer is an unkeyed singleton of its type and every one of the service an unkeyed scoped one.
  `registrationRows`, `madeCardLine`, `containerCardLine`, `captiveHintText`.
- `lens-insights.ts`: `findingsFacts` per type (lines on the type and its members) stage open (inProgress included,
  `worst`) | other (a state not known, never open) | tolerated | resolved, `beyond`; lists open/tolerated/resolved
  (≤ 500); `triageNote` with `triage: notRead`. `findingLinesOf`, `findingsCardLine`, `findingsSummaryLine`.
- `lens-routes.ts`: `routesFacts` gates `{text, access required|anonymous|unknown, from?, source, handler?, member?,
  type?, file?, line?}`, by type and member, `unplaced` (no member: lambda handlers) by the project their file lies in
  (`projectOfFile`). `gateLine`, `gatesInOrder`, `mostOpenAccess`, `routesSummaryLine`.
- `securityLens` (additive): with `analyses.routes` every routed member is an entrance (`by` holds "route"), verbs,
  template, `routes[]`; per route the access stated at the route, else the attributes, else unknown; the member shows
  its most open route. `statedAt: "route" | "group"` (then no `from`), `routesRead`, `unplaced[]`, `unplacedTotals`
  (`totals` still counts member entrances).
- `lens-facts-215.ts`: `lensFacts215(model)` = `{effects, wiring, findings, routes}` for `codeFacts`; wiring without
  lifecycle IDs (`counts` in `LIFECYCLE_BUCKETS` order, null = not known).
- Layer rules (`layer-rules.ts`). AICB 0.5.530.216 matches a rule against the namespace, without regard to case,
  `matchType` Contains (default) | StartsWith | EndsWith | Exact; the first matching rule wins; no match: the layer
  from the project name or role. `layerRulesFor(model, picks {node: project or district ID, layer | null}, base)`:
  shortest prefixes on segment boundaries (`StartsWith X`, or `Exact X` + `StartsWith X.` when another namespace starts
  with the text), a majority rule with exceptions first when that takes fewer rules; a district beats its city; new
  rules first (longer pattern first, Exact before StartsWith), the rules of the file after in their order. A rule of the
  file is dropped only when a new one has its pattern and match (`replaced`) or a pick without layer removes its place
  (`removed`); every other one is kept with status active | shadowed | covered | idle. Also `spills`, `conflicts`,
  `refused` (unknown | test | global | tooLong | empty), `unreachable`, `unranked`, `preview`, `changed`;
  `layerRulesJson`, `readLayerRules` (`foreign`: entries AICB would refuse; do not write then), `layerRulesPlanLines`.
- Provider: `applyLayerRules(solution, rulesJson, {layeringPolicy?})` (from 0.5.530.216 and only when the tool's schema
  lists `layerRulesJson`, else `too-old`; `apply_solution_config` with `layerRulesJson` alone, no database; `[]` removes
  the rules and their policy) answers `{layerRuleCount, sidecarPath?}`; the next export refreshes. `readLayerRules` /
  `readLayerRulesFile` read `<Solution>.aicb.json` (`sidecarPathOf`); an unreadable file is refused. Way 1:
  `apply_solution_config {"sessionId", "layerRulesJson"}`, then `export_model`.

**Outgoing HTTP calls and links between two models (additive; since 0.3.0).** A service says which addresses it
offers (`analyses.routes`), a caller says which addresses its code calls (`analyses.httpCalls`). No provider knows
the other side; a reader that holds both models derives the link. Nothing of it is drawn in the window yet.
- Routes, additions only (no field changes name or meaning): an item gains `operationId?` (the identifier of the route
  in the API description of the service; written only when the provider knows it, compared with the `operationId` of
  a call) and `name?` (the route name as the framework knows it; shown, never compared on its own: whether a route
  name is also the operation's identifier only the provider of the service knows, and then it writes both). The
  analysis gains `bySource? {word: count}` for frameworks the counters `controller` and `minimalApi` do not fit.
  The words of `source`, read for any framework: `controller` (a method of a controller class), `minimalApi` (a call
  that maps an address to a handler), and newly known `routeHandler` (a handler file of a file-based router);
  the list stays open. `template` is the address a client calls (not a file path), with a leading slash, prefixes
  joined, placeholders as the framework writes them. `type` is the type the route belongs to (the controller that
  answers at this address), `member` the member that answers; where several controllers inherit an action, a provider
  may write one item per concrete controller, whose `type` is that controller and whose `member` is the inherited
  member of the base type. No reader or check assumes that `member` lies in `type`.
- `analyses.httpCalls {version, total?, cap?, byClient? {word: count}, meaning?, items[]?, limits?}`; an item `{client
  fetch|xhr|httpClient|axios|generated|other (open, kept as written), verb | verbExpression, path | pathExpression,
  baseKnown?, operationId?, member?, type?, file?, line?}`. One item per place that sends a request; in a generated
  client that is the generated method, and who calls it is in the relations of the model. `verb` is upper case and
  includes the default of the interface (`fetch(address)` is `GET`). `path` holds what is constant with placeholders
  as the code writes them (`/api/orders/${id}`); a base address the provider followed stands in front. Without a
  constant the source text goes to `verbExpression` or `pathExpression`; never both forms. `baseKnown: false`: a
  base the analysis did not follow may stand in front (the counterpart of `prefixKnown`). `operationId` only for a
  generated client and only when read (from the generated code or the description it was generated from). An absent
  analysis means nobody looked; `items: []` with `total: 0` means looked and found none.
- Export part `httpCalls` (`EXPORT_PARTS`, `source.parts`). It is not in `EXPORT_INCLUDE`: CodeCivitas does not
  ask AICB for it.
- Readers: `routesOf` carries `operationId` and `name`; `httpCallsOf(model)` (`core/src/http-calls.ts`) gives
  `{calls, total, capped, byType, byMember, byClient}` or null without the analysis; `httpCallText`.
- Normal form of a path (`normalizeHttpPath`, `core/src/http-links.ts`). Providers write placeholders as the code
  does; the comparison is the reader's: scheme and host fall away; a placeholder in front of the first slash
  (`${environment.apiUrl}/orders`) is an unknown base and makes the path open at the front; query and fragment fall
  away; empty segments fall away; a segment that is one placeholder is a parameter (`{id}`, `{id:int}`, `{id?}`,
  `${expr}`, `:id`, `[id]`; optional: `{id?}`, `{id=value}`, `:id?`, `[[...rest]]`; the rest of the path:
  `{*rest}`, `{**rest}`, `[...rest]`, `:rest*`, `*`, `**`); a segment of text and placeholders keeps its text;
  constant text is compared without regard to case.
- Derivation (`deriveHttpLinks(routesModel, callsModel)`, `linkHttpCalls(routes, calls, complete)`): a pure function,
  no window, no world, nothing stored. Null when one of the two analyses is missing: **not examined**, never "no
  connection". Per call, in this order: (1) its `operationId` on exactly one route is a link of grade `fact`; on
  several routes it is `ambiguous`; when verb and path are constant on both sides and contradict, it is a `conflict`
  and no link; on no route the call goes on to (2). (2) verb and path, only where both sides are constant: the verb
  is among the route's `verbs` or the route names `*`; the path fits segment by segment (text only on the same text,
  a parameter of the route takes any segment, a parameter of the call fits only a parameter of the route). If one
  side is open at the front (`baseKnown: false`, `prefixKnown: false`, a placeholder in front) the ends are compared,
  at least one constant segment must agree, and the link carries `prefixAssumed`. Of several fitting routes the one
  with the most agreeing constant segments wins, as routers do; exactly one left is a link of grade `derived`,
  several are `ambiguous`, which is no link. (3) Otherwise `unmatched` (comparable, no counterpart) or
  `notComparable` (nothing constant to compare). The same route name is compared nowhere.
- Result `HttpLinks {links[] {call, route, grade fact|derived, by operationId|verbAndPath, prefixAssumed?},
  outcomes[] (one per call: fact|derived|ambiguous|conflict|unmatched|notComparable), candidates (the routes of an
  ambiguous call), linked, facts, derived, ambiguous, conflicting, unmatched, notComparable, routesNotComparable,
  complete}`. `complete: false` when one of the two lists is capped: "unmatched" is then no safe statement. A reader
  draws `derived` as uncertain.
- `checkConformance` (warnings): `unknown-http-call-ref`, `constant-and-expression`, `duplicate-operation-id`, and
  for the list of calls `absolute-path`, `total-below-list`, `list-over-cap`.
- Roles for entrances of a user interface: a component a routing table names as a view carries `role {value: "page",
  source: "fact"}`, the same word as a page of a file-based router, and becomes the gate `page`; a route handler is
  `endpoint` (gate `request`). Gates from roles exist only while no `usage` analysis judged the project; with one,
  the provider says the same there (`usage.entry.kind: "page"`).
- Examples: `http-backend.model.json` and `http-frontend.model.json` give one fact, one derived link, one ambiguous
  call, one unmatched and one not comparable (`core/test/http-links.test.ts`); the reference provider writes
  `httpCalls` for its sample.

**Measured test coverage and large solutions, rests.**
- Coverage files are read from their bytes: a byte order mark of UTF-16 (FF FE little endian, FE FF big endian) reads
  the file as UTF-16, one of UTF-8 or none as UTF-8 (`CoverageText` in `server/src/coverage.ts`). The size limit counts
  bytes.
- A coverage message of another identity (state, files with time and size, stale types) makes the window ask for the
  `details` of the opened and the selected building again, so floors and card follow a new coverage file at once.
- Scene (additive): `healthView?: "compiler" | "refactor" | "coverage"`, the view of the lens health. No null: absent
  keeps the view the window has (the user's choice, else the first with data). Kept when the lens changes, merged like
  `metric`; in `schema/scene-0.1.schema.json`, the input of `codecivitas_show` and tour stations (an unknown value is a
  problem of the station). The window reports the user's choice in its scene; `look` says "Lens: health, view
  coverage"; `show` gives the lines of that view (in another lens: "The view … shows once the lens is health."). A view
  that does not know the field ignores it. The MCP tool list stays at about 2,187 tokens.
- Built-in tours: the message `tours` gains `builtins?: TourFileInfo[]`, tours the server makes from the model shown
  when they start, listed only when they can be made, started like a saved tour by `name` (`tour.control` start
  `file`, `tour.edit` open, `codecivitas_tour` start `name`); never files. `REPAIR_TOUR_NAME` = `builtin:repair-first`
  (no saved tour can have a colon), "Where to repair first?" (`core/src/tour-repair.ts`, origin `generated`, English
  with a German text per station): the refactor list weighed as complexity ÷ highest × (0.1 + 0.9 × gap) × (0.5 + 0.5 ×
  changes ÷ most changes). The gap is the share of lines the tests did not run, else 0.9 (no test reaches it) or 0.5
  (indirect, unknown, not in the coverage file, no lines); without a Git history changes weigh nothing. At most 5 stops
  between a first station that says what the order rests on and a last one that calls it an estimate. `look` lists the
  built-in tours; `start` without a refactor list is refused with the reason.
- `writeSnapshot` never makes the snapshot JSON one string: pieces of about 1 M characters, hashed in a first pass and
  gzipped as a stream in a second (pieces up to 64 M characters kept from the first). JSON, key and gzip bytes are
  identical to `gzip(JSON.stringify(file), level 1)`, so earlier snapshots are found again.
- The CLI finds solution filters: where a folder (or the level below) holds a `.sln` or `.slnx`, that is opened and the
  `.slnf` beside it are named in one line; where it holds none, one filter is opened and several are listed.
- A model file exported from a filter names the filtered solution in `source.solution` and carries no hint of the
  filter, so a model file opened alone is kept under the keys of that solution (wish to AICB: `source.filter`).

**2D map, 2000 arcs.** `RendererStats.arcs?: { shown: number; fine: number }`: the arcs on screen
(without those to hidden ends) and how many of them are drawn only as fine lines. Of more than 200 arcs the 2D map
draws the 200 that lead in full (most code locations first, then nearest to the focus, then certain before uncertain,
then the earlier in the list; `leadingArcs` in `render/flat/flat-arcs.ts`) and the others as lines one pixel wide under
them, in their colour and pattern. The legend then starts with "1,800 more arcs as fine lines" (`fineArcsLegend` in
`ui/panels.ts`). Missing from a renderer that draws every arc in full (the 3D city): then the legend says nothing. Up
to 200 arcs nothing changes. The 2D map shows its arcs as a picture of their own while stroking them in every frame
would cost more than 8 ms (`render/flat/flat-arc-layer.ts`): the picture is shifted and scaled with the map and
painted anew behind it, a few milliseconds per frame. `stats().lod` names the arcs (`· 2000 arcs`, with `as a picture`
while that holds). `setArcs`, `capture` and the map at rest are as before.

**Agent trail (footprint lines, AICB 0.5.530.218).** When `AICB_FOOTPRINT_DIR=<folder>`
is set, AICB writes one file per process, `<pid>-<yyyyMMddTHHmmssZ>.jsonl`, continued from 5 MB on in
`<stem>-1.jsonl`, `<stem>-2.jsonl`, … (one track). One JSON object per line, version 1, never null: `{v:1, t, session,
client?, solution?, revision?, tool, symbols[], symbolsTotal?, asked[], ok}`. `symbols` are model IDs (at most 32;
`symbolsTotal` counts all), `asked` the names passed, `client` the MCP client name, `session` a tag per AICB process;
`solution`/`revision` only when the call names a held session.
- CodeCivitas reads the folder `<home>/trails/<solution name>-<hash>` (core `trailSetup`): way 2 sets the variable for
  the AICB it starts, way 1 asks the user to add it to the agent's MCP entry for AICB.
- Reading (core `TrailReader`): an unfinished last line waits for its line break; a later part finishes the earlier
  one; lines of another `v` and broken lines are counted, never read; unknown fields are kept.
- Placing (core `TrailPlacer`): a line counts for the shown solution when its `solution` matches (no case, either
  slash), or, without `solution`, when every asked name means exactly one symbol of the model and its IDs are all in
  the model; never the first of several. A line of another `revision` is shown as from an earlier state; IDs the model
  lacks are counted, not drawn.
- Trail (core `AgentTrail`): ages fresh < 60 s, recent < 10 min, earlier < 2 h, then not shown. Agents are told apart
  by `client` and `session`. A member's footprint is a floor of its type's building. Lines `trailLookLines`,
  `trailCardLine`.
- Light cone (core `coneGraph`, `lightCone`): calls, inheritance (overrides, implements) and injection, member
  relations where the model has them; at most 16 neighbours per seed, 6 per next step, 200 buildings, 12 seeds;
  deterministic.

**Agent timeline (event lines, AICB 0.5.600.1 or later).** In the same folder an AICB that writes events adds per
process `<stem>.events.ndjson` (the stem of its footprint file), and its trace hook for Claude Code (`aicb init
--trace` in the project folder, then restart Claude Code) adds per agent session
`agent-<harness>-<sessionKey>.events.ndjson`. Both are continued from 5 MiB on with `-<n>` before `.events.ndjson`.
One JSON object per line, never null, a field without a value left out:
`{ev:1, t, kind: "start"|"end", source: "aicb"|"agent", call?, tool, ok?, ms?, …}`; `source: "aicb"` adds `session,
pid?, client?, solution?, revision?, asked[], symbols?, symbolsTotal?, found?`, `source: "agent"` adds `harness,
agentSession, subagent?, cwd?, paths?, detail?`. The trace hook also writes `{ev:1, t, kind: "turn-end", source:
"agent", harness, agentSession, subagent?, cwd?}` when the agent (or one of its subagents) ends its turn. The
footprint reader never sees these files (their names do not end in `.jsonl`).
- `solution` and `revision` of an AICB line (absolute path with `/`, as in the footprints): an `end` line names the
  state when the call ended. A `start` line (AICB 0.5.600.1 as released) names the solution once it is known at the
  start: a held session gives `solution` and `revision` as the call begins, a solution path handed over directly
  (`.sln`, `.slnx` or `.slnf` that exists) gives `solution` alone, as nothing is analyzed yet; otherwise both are left
  out, never guessed. An earlier AICB writes no `solution` in a start. Two processes may spell the same path in another
  case, so a reader compares `solution` without case (core `trailPathKey`).
- Reading (core `TimelineReader`, `readTimelineLine`, `readTimelineFileName`): as the footprints, from a byte offset;
  an unfinished last line waits for its line break, UTF-8 is decoded across pieces, a line over 256 KB is dropped;
  lines of another `ev`, an unknown `source` or an unknown `kind` are counted and skipped, never read; a `turn-end`
  line is read only with `source: "agent"` (`AgentTurnEndLine`). The track of an AICB line is its file's stem
  (a file and its continuations are one track); the track of an agent line is `agent:<harness>|<agentSession>`, taken
  from the line, because an agent file's name cannot be told from its continuation (a session key may end in
  `-<digits>`).
- Pairing (core `AgentTimeline`): a start and its end are one entry, by `call` within a track (aicb: one session, a
  file and its continuations; agent: one `agentSession`; never within one file only), never by order or time; without `call` the oldest open start of the same tool takes the end (and a start the oldest lone end). An end
  may come before its start, also in the file. A `call` used again after both came is a call of its own.
- An agent start's `t` is approximate (its hook runs apart from the end's and may write later): a pair begins at
  `min(start, end - ms)`, without `ms` at `min(start, end)`, so it never ends before it began. An aicb start
  carries `symbols` only where AICB's id index was built before the call (never on `find_symbol`'s start): an
  entry takes the end's symbols first.
- States (`TimelineState`): `done` and `failed` by the end's `ok` (aicb: `false` also for an answer the server
  refused to send as too large); a pair with an end never runs; a start without an end is `running` while its AICB
  process runs (by `pid`), an agent tool for a time by its kind (`timelineRunningMs`: Read, Grep, Edit and the
  like 1 minute, WebFetch and WebSearch 2, a command or any other tool 10, `Agent`/`Task` 60), else `noEnd`. A refused,
  blocked or cancelled agent tool gets no end at all, and that is common: so an agent tool without an end also stops
  running once the same agent (session and subagent) starts another call more than 2 s later
  (`TIMELINE_NEXT_CALL_MS`); tools of one message that run side by side start together. A subagent (`Agent`/`Task`)
  is exempt: it may work in the background. `refused`: an agent end with `ok: false` and no `ms` was denied before it
  ran (auto mode), so it has no duration; and a start without an end at or before its agent's `turn-end` (same
  session, same subagent or none; `t <= turn-end`) was refused or blocked (`turnEnd: true`). That close is
  provisional: each agent line comes from a process of its own, so the end may land after the turn end, and a lagging
  turn end may carry a time later than a tool started after it; the call's own end replaces the close whenever it
  arrives, and only that end makes it a pair again. A main turn end never closes a subagent's start, and a turn end
  makes no entry and no lane. Not measured: a "No" in the permission prompt may count as an interrupt (no turn end,
  so the start stays open as after Esc), and a subagent's tool line without the subagent's id reads as the main
  agent's, which the main turn end then closes provisionally. `noEnd` and `refused` are never shown as an
  error; their tooltips name the possible reasons. Duration: the end's `ms`, else end minus start.
- Fallback: an AICB process without an event file (an AICB older than 0.5.600.1) is shown from its footprints: one entry per
  footprint line, its end time only, no duration, never running (`footprint: true`). A process with an event file is
  read from its events alone. `TimelineView.has {aicbEvents, agentEvents, footprints}` says what the timeline is made
  of, so the window can say what is missing.
- Places: an AICB call is placed as its footprint would be (`TrailPlacer`; a call of another solution is left out). A
  path an agent tool named is a building only when the model has exactly that file under the solution's folder (core
  `TimelineFiles`), never by its name alone; else it is shown as a path relative to the solution's folder or the
  agent's working folder.
- Lanes (`TimelineLane`): each AICB process (client and session) and each agent session writes into its own lane. An
  agent session and an AICB process share one only when they are of the same harness, their times overlap (60 s
  slack) and neither has another such partner. An AICB lane keeps the footprints' agent key (`trailKey`), so the
  window gives it the same colour.
- Bounds: 8 hours back (`TIMELINE_HORIZON_MS`), 20,000 calls kept, the newest 250 sent (`TIMELINE_ENTRIES_SENT`) and
  every running one besides; `more` counts the rest. At most 6 IDs and 4 paths per entry.
- Setup: `TrailSetupPlace` adds `"claude-trace"`; `trailSetup` adds, last, a Claude Code snippet `aicb init --trace`
  (`TRAIL_TRACE_COMMAND`), which needs AICB `TRAIL_TRACE_SINCE` (0.5.600.1) or later.

**Runtime calls of AICB 0.5.530.217 and .218.**
- Provider way 2: an AICB from 0.5.530.217 on is started with `AICB_MCP_TOOLS=model-export-live` (the tools of
  `model-export-only` plus `get_diagnostics`, `explain_symbol`, `review_context`, `evaluate_change_set`; `find_usages`
  from .218). Same start (0.6 s) and memory as `model-export-only`, measured. Which calls exist is read from the tool
  list (`runtimeCalls`); when the set lists no `export_model`, the next set is started (live, export-only, default).
- Methods (optional on `ModelProvider`): `diagnostics(solution)` (`refresh_session`, then `get_diagnostics` with
  `severityFloor: "warning"`) → `{answer, changed?, revision?, ms, bytes}`; `explainSymbol(solution, symbol, {include,
  budget ≥ 8000, maxBytes 256 KB})` → `{markdown, bytes, clipped, ms}`; `reviewContext(solution, names ≤ 50)`,
  `findUsages(solution, name, {includeTests})` and `evaluateChangeSet(solution, changes ≤ 2 MB, {policy})` → `{value,
  ms, bytes}`. Limits in `LIVE_LIMITS`, at most 10 min in all; error codes `too-old` (with the update sentence),
  `no-tool`, `call-failed`, `timeout`, `too-large`, `cancelled`.
- Core (`code-places.ts`, `live-answers.ts`, `change-set.ts`, pure): `PlaceIndex` lays file and line onto the innermost
  type span and its innermost member span of that file (partial types per file, nested types, namesakes stay apart;
  matching by path, else by the one unique tail; `ambiguousFile`, `outside`, `stale` with `changedFiles`).
  `parseUnifiedDiff` and `changedSymbols` turn Git hunks of the new side into changed members and types.
  `SymbolNames.resolve` lays a name onto model IDs as AICB resolves it (overloads and namesakes all kept, never the
  first); `askName` gives the narrowest name to ask by and what its answer covers (`union`: namesakes | overloads).
  Readers: `readDiagnosticsAnswer`/`diagnosticsOnModel` (`DiagnosticCounts` per type and member; `complete` only when
  nothing is cut, hidden or incomplete), `readReviewAnswer` (`idsFrom` answer | model | none, `ambiguous`,
  `countsUnion`), `readUsagesAnswer`, `readChangeSetAnswer` (`placedBy` answer | model | new | ambiguous | none,
  `declarationOnly`), `reviewRequestFor`, `clipText`. IDs AICB names (from .218) are taken when the model has them; a
  list cut at 10 is completed from the model when it holds every listed ID.
- `proposalChangeSet(proposal, model, {solutionDir, readFile})`: the proposal as file changes, an anchor (`oldText` once
  in the file, whole lines with their line breaks) or a whole file (new, deleted, or an anchor above 64 KB). Renames
  and moves change declarations only (`declarationOnly`, `declarationOnlyNames`); a file whose text does not match the
  model is `stale` and nothing of it is sent.

**Lens data of AICB 0.5.530.215 and layer rules in server and window.**
- Scene 0.1: lenses `effects` and `wiring`. `metric` gains the sights: `effects` | `database` | `network` | `io` |
  `messaging` | `cache` | `serialization` | `logging` | `unclassified` (lens effects), `made` | `container` (lens
  wiring), `entrances` | `routes` (lens security); a view that does not know one shows the lens's default.
  `healthView` gains `findings`. Bookmarks and the history keep `healthView`. A tour problem about `metric` names the
  metrics of the station's lens.
- `CodeFacts` gains optional `effects`, `wiring`, `findings`, `routes` (`lensFacts215`, computed in the model worker;
  `null`: the model lacks the part; absent: an older server).
- `details`: optional `lifecycle` (per bucket `{ids: {id, name}[], total?}`), `findings {open, tolerated, resolved,
  other, beyond}`, `effectTrails {token, chains: {id, name}[][]}[]`; members gain `effects {direct, through}` or
  `effectsNotAnalysed`, and `findings`. A chain follows type relations; where those give none, the calls of a member.
- `EntranceInfo` gains `statedAt` and `routes`.
- `ExportParts.insights` and `exportParts {insights?}`: the export part `insights`, off by default.
- Layer rules: `layerRules.preview` and `layerRules.write` `{requestId, picks: {node, layer | null}[]}` (at most 500)
  answer `layerRules {requestId, answer: LayerRulesAnswer}`. `blocked`: `foreign`, `unreadable`, `tooOld` (`message`
  is the provider's sentence), `noSolution`; nothing is written then. Way 2 writes through `applyLayerRules` and
  analyses again; way 1 answers `call` (`apply_solution_config {sessionId, layerRulesJson}`, then `export_model`), and
  `look` names it until the file holds the rules.
- MCP: `codecivitas_zone` plans accept `layer` ("" removes the rules of the place). `look` has one line per part and
  lines for the selection; not analysed, not known and unknown are counts of their own.
- Window: lenses Effects and Wiring on Shift with 4 and 5. Effects without a selection draws at most 80 ways, from
  production code only. Wiring never calls an unknown relation unbound; registrations in tests are listed apart. Routes
  gathers lambda handlers at their city gate; unknown access is never shown as open.
- An export answered with `loaded: false` is logged as "model file current, AICB has not loaded the solution".

**Model 0.1: AICB 0.5.530.219 and .220 fields, layer rules from the model.** Additive, no null.
- `source.filter?`: full path of the `.slnf` (forward slashes) the analysis was made through; `source.solution` then
  names the filtered solution. `solutionPathOf(source)` (core): the filter where it ends in `.slnf`, else the
  solution; what is kept per solution belongs to it.
- Export part `layerRules` from 0.5.530.219, asked for by default: `analyses.layers.rules[] {pattern, matchType, layer,
  project?}` in the order tried (`[]` without a profile; `project` from .220) and `types[].layerRule`, the index of the
  deciding rule. Only with `layer.source` "rule"; where the rules are carried, such a type without `layerRule` took the
  layer from its project's name.
- A rule with `project` applies only to that project (no case; a framework suffix of the project's name, "(net8.0)",
  is not part of it). An `<ai layer>` tag goes before every rule. A solution filter has its own `<Filter>.aicb.json`;
  the solution's file does not apply to it.
- `readModelLayerRules(model)`; `layerRulesBase(model, file?)` → `{rules, foreign, from model|file|unknown, differs,
  profile, note}`: the model's rules; the file where it differs (a write replaces it) or the model has none.
- `layerRulesFor(model, picks, base, {projectRules})`: with `projectRules`, a namespace whose projects do not all get
  the same layer gets one `Exact` rule per picked project, limited to it, first. Plan (additive): `tagged`,
  `fallbacks`, `fallbacksKnown`, `needsProjectRules` (do not write).
- Provider: `ruleProjects` (0.5.530.220 on); `applyLayerRules` refuses a rule with `project` before that (`too-old`).
  The restart check compares `source.filter ?? source.solution`.
- Lens: `layerRuleOrigin`, `layerRuleLine(model, type)` (rules counted from 1; null without rules in the model).

**Model 0.1: AICB 0.5.530.221, `effectsVia`.** Additive, no null.
- `members[].effectsVia?: {<token>: ID}`: per token of `effectsPropagated` the step it arrives through. A member ID is
  a callee (through an interface or abstract member, an implementation) nearest to a member whose own body causes the
  token. A type ID means a unit of that type without a member node (static initialization, or a constructor the
  compiler adds) and ends the chain. No entry: the token arrives through code the model does not hold.
  `analyses.effects.via?` is the provider's sentence. Types carry no steps.
- Export part `effectsVia` from 0.5.530.221, asked for by default (AICB: +5.4 MB, +4.1 %).
- `effectStepOf(node, token)` reads one step. `effectTrail` (same shape): for a member with steps it returns that one
  chain; it holds without `memberEdges`. Where the caller calls a base of the implementation, the base stands before
  it. Without a step, or with a broken one, the calls are searched as before; type chains are unchanged.
- `effectTrailUnit(model, chain)`: the type a member's chain ends at through such a unit, else null; then say
  `EFFECT_UNIT_WORDS`.

**Agent trail in server and window.**
- Server: on opening a solution it watches `<home>/trails/<name>-<hash>` (`fs.watch` plus a 1.5 s poll), reads each
  file from its last offset (at most 1 MB per read; first read: files changed within 2 h, of a large one its last 2 MB).
  A shorter file is forgotten and read anew, a deleted one finished, a deleted folder made again. Trail files unchanged
  for 24 h are deleted, and above 64 MB the oldest (never one changed in the last 10 minutes). Kept lines (at most 2 h,
  20,000) are laid onto every new model. Foreign texts are cut and stripped of control characters.
- Footprint lines of AICB 0.5.530.222 may carry `found` and `pid`. No footprint for `found: 0`, nor for a failed call
  without symbols.
- The server's own AICB (way 2, started with `AICB_FOOTPRINT_DIR`) is left out: by `stem`/`session` from
  `server_info.structuredContent.footprints`, else by its process ID in the file name, and by the client name
  `codecivitas`. `ModelProvider.footprints?` carries this.
- View protocol (additive): `{type: "trail", trail: TrailWire | null, setup?: TrailSetupWire}` after `hello`, on change
  (at most 4 per second) and when a footprint ages into another stage. `TrailWire {view, cone, names, tools, floors:
  {memberId: [from, to]}, more?}` (at most 400 buildings); ages count from `view.at`. `TrailSetupWire {folder, way,
  snippets}`.
- `look` says what agents read last; once per solution (way 1, empty folder) it names `AICB_FOOTPRINT_DIR` and the
  window's Agent panel, never a path.
- Timeline (server `timeline.ts`): the event files of the same folder are read with the same watch and poll (first read:
  files changed within 8 h, of a large one its last 2 MB); the server's own AICB is left out by the same rule, also
  when it becomes known later. Trail cleaning (24 h unchanged, 64 MB in all) covers `*.events.ndjson` too. Running
  calls are looked at with every poll. The footprints and their message `trail` are unchanged by the event files.
- Other copies of the solution (server `trail-siblings.ts`): the folders `<home>/trails/<same name>-<hash>` beside the
  watched one (no case on Windows; newest first, at most 16, looked for again every 10 s) are read too, never made or
  cleaned. From them only AICB lines whose `solution` is the shown one are taken (a line without `solution`, such as
  the start of a call from an AICB before 0.5.600.1, only when an earlier line of the same track named it), and agent events whose `cwd` lies in the repository of the shown
  solution (the nearest folder with `.git` above it; a path on a share is never looked into). This covers an agent in
  a git worktree whose AICB entry names the folder of the main checkout.
- View protocol (additive): `{type: "timeline", timeline: TimelineWire | null}` after `hello` and on change (at most 4
  per second, never for the server's clock alone). `TimelineWire` is core's `TimelineView` (`at`, `horizonMs`, `lanes`,
  `entries` newest first, `more?`, `has`, `counts`) plus `names` (ID to short name). `null` while no folder is watched.
- Window: the panel Agent shows the timeline first: what runs now (counting on each second from `start` by the
  server's clock), the history below it (40 rows, more on request), filters by agent and by source, and one line on
  what is missing and what would bring it. A row with a building flies there.
- Renderer (optional): `setTrail(picture | null)` with `{prints, floors, glows}`; `stats().trail`.
- `TypeDetails.layerFrom?`: the namespace rule (index, matchType, pattern, project) or the project name that gave the
  layer.
- Keys of a solution use `source.filter` (`solutionPathOf`) only when it is a local absolute `.slnf` that filters
  `source.solution`.
- `LayerRulesAnswer` (additive): `blocked` adds `unknown`, `needsProjectRules`; `tagged?`, `fallbacks?`,
  `needsProjectRules?`, `note?`, `base? {from, differs, profile?}`.

**Runtime calls in server and window.** Way 2 only. `LiveCalls` (`server/src/live.ts`) offers the
calls the started provider lists in `runtimeCalls`.
- Server to view: `{type:"live", live: LiveInfo | null}` (whole state with every change, also after `hello`) and
  `{type:"live.answer", requestId, answer: LiveAnswerInfo}` (`explain`, `usages`, `done`, `failed`). Types in
  `core/src/live.ts`.
- View to server: `live.explain{requestId,id}`, `live.usages{requestId,id}`, `live.review{requestId,scope?:
  "branch"|"uncommitted"}`, `live.evaluate{requestId,proposal}`, `live.diagnostics{requestId}`,
  `live.cancel{requestId,kind}`.
- One call at a time; it waits for a running export, the export never waits. Every call can be cancelled. Answers of
  an older state carry `outdated`.
- Diagnostics run `LIVE_DEBOUNCE_MS` (option `liveDebounceMs`) after a saved source file and are laid over
  `CodeFacts.diagnostics` (`DiagnosticsLens.live`). With `complete: false` counts are lower bounds and a building
  without an entry is not known to be clean.
- Review: Git is only read (`review-git.ts`). Base is the merge base with the default branch (else HEAD), compared with
  the working tree, untracked `.cs` files included. Batches of `REVIEW_BATCH`, at most `REVIEW_ROWS_MAX` rows. Built-in
  tour `builtin:changed-by-risk`; the callers of a symbol become a generated tour.
- Check of a proposal: `compile: true` only where the tool schema has it (`ModelProvider.compilesChanges`). Files are
  read inside the solution directory only.
- `ModelProvider.selectsOverloads` (AICB 0.5.530.226): ask `Type.Member(params)`; a `not_found` falls back to the plain
  name. `selectsDeclarations` (0.5.530.227): a qualified type name beside a namesake answers that declaration alone;
  `ReviewRow.testsOfDeclaration`.
- All provider texts are foreign: bounded in size and shown as text only.
- Additive: `details.effectTrails[].chains[][].unit?: true`; `projects[].layerByName` (schema and reader, AICB
  0.5.530.223). Warnings answered by `export_model` are added to the status warnings and to `look`.

**Compact relations between members (AICB 0.5.530.230).**
- `export_model` include `memberEdgesCompact` (opt-in, implies `members`). Root field `memberEdgesCompact = { kinds:
  string[], rows: [fromIndex, toIndex, kindIndex, count, generatedCount?][] }`: `kinds` sorted and distinct, open;
  `fromIndex`/`toIndex` are positions in `members` as the file lists them; the fifth element only when generatedCount
  > 0. Lossless to `memberEdges`. Additive in `model-0.1.schema.json`; never null.
- Readers expand it once, where a model file is read (`withMemberEdges`, in steps `withMemberEdgesSteps`; server
  `heldModelOf`), before anything sorts or filters members. A file with both keeps `memberEdges`. Invalid rows are left
  out and counted in `warnings`; if no row of a filled list is valid, or the form cannot be read (limits: 10,000,000
  rows, 1,000 kinds, 100 characters per kind), the model has no `memberEdges`. `checkModel` reports
  `bad-member-edge-row`, `bad-member-edges-compact`, and warns `member-edges-forms-differ`.
- The schema states the rows exactly: four or five integers, `fromIndex`, `toIndex`, `kindIndex` from 0, `count` from
  1, `generatedCount` from 0 (two exact tuples under `anyOf`, so that a validator in strict mode takes the schema);
  `kinds` distinct, at most 1,000 of at most 100 characters; at most 10,000,000 rows; `members` required beside it.
- `checkModel` checks the rows without expanding them (`inspectMemberEdgesCompact`, `core/src/member-edges.ts`: typed
  arrays, a counting sort by `from`; two million rows in well under a second): per row its shape, that the numbers are
  whole and in range, that `from` and `to` are positions in `members` and `kind` one in `kinds`, `count` at least 1,
  `generatedCount` from 0. Faulty rows give one `bad-member-edge-row` with the number per reason and the first rows;
  a `(from, to, kind)` written twice is `duplicate-edge`; a kind listed twice is `duplicate-member-edge-kind` (error);
  kinds out of order are `unsorted-member-edge-kinds` (warning); `generatedCount` above `count` is
  `generated-over-count` (warning, `checkConformance`). `self-edge` and `member-edge-without-type-edge` are judged
  as for the long form. A file with both forms is compared by content.
- Requesting: `EXPORT_INCLUDE` still names `memberEdges`; `relationsAs` puts the list in the form the analyser knows.
  Way 2: the provider asks an AICB from 0.5.530.230 for the compact form, an older one for the long one, and repeats
  with the long one if refused; `ModelProvider.compactsMemberEdges` (optional). Way 1: by `source.providerVersion` of
  the model shown; with no model yet the next step names `memberEdges` and one more line names `memberEdgesCompact`.
- Size: the next file is foreseen in the form it takes; the kept size gains optional `compactBytes` and `compactFile`.
  `ExportLeftOut.parts` and `ExportParts.memberEdges` keep the name `memberEdges` for both forms.

**Warm-up, failed design-time builds and notices.** Additive.
- `LiveRun.loads?: true`: the provider loads the solution before it can answer this call.
- `LiveInfo.warming?: { startedAt }`: the server is loading the solution in the background, a few seconds after an
  export that answered `loaded: false`. `ServerOptions.warmUpDelayMs` (`false` turns it off) and the environment
  variable `CODECIVITAS_WARMUP=0` control it. Providers may offer `holds?(solution): boolean` and
  `warmUp?(solution): Promise<boolean>`.
- `LiveDiagnosticsInfo.buildFailures?: { projects, dependents, unconfirmed?, message? }`: projects whose design-time
  build reported a failure, and their dependents. Their diagnostics are unconfirmed; `complete` keeps its meaning. The
  diagnostics lens carries the same as `live.unconfirmed?`.
- `StepPreview.noticeNotes?: ProposalNotice[]` (`{ key, values? }`), one per entry of `notices`;
  `ProposalEntry.warningNotes?`, `ProposalProblem.note?`, `ProposalEntry.staleProblems?`. The English strings stay.
- While the export has reported all documents but not finished, the status message is "finishing the analysis:
  relations, metrics and the model file" and `progress` is absent.

**Large reports and large loads.** Additive.
- Core adds `mergeCoverageSteps(reports)` and `mapCoverageSteps(report, model, options)`: generators that yield after a
  few thousand lines, types or members and return what `mergeCoverage` and `mapCoverage` return. The report and the
  model must not change while they run. The server runs them in turns and stops them when a newer reading or another
  model arrives. Messages are unchanged.
- Internal: the model worker returns `codeFacts` as UTF-8 JSON bytes; the server reads them in steps and sends them on
  unchanged. The tours CodeCivitas makes itself may reach the `tours` message shortly after the city.
- First export on way 1: the call names `memberEdges`; the line beside it tells the agent to send `memberEdgesCompact`
  in its place when the include values of its own `export_model` list it, never both, and to fall back to `memberEdges`
  rather than neither.

**Open points of check IV.** Additive.
- Agent trail: `AgentTrailOptions.ended?: (key) => boolean`. Runs of one agent name are one agent when the earlier run
  has ended and its last line is not after the first line of the later one. The entry carries the key of the newest run,
  calls are summed, `TrailAgentView.before?: string[]` lists the earlier keys (a window keeps their colour). The server
  treats a run as ended only when its process is provably gone.
- Diagnostics after a save: `LiveInfo.afterSave?: boolean`; window message `{ type: "live.afterSave", requestId, on }`.
  Stored per solution in the settings as `diagnosticsAfterSave`; only `false` is written. Off: a save does not compile,
  a compile on request still works, an older result is reported as outdated. Turning it on compiles a missed save.
- Tours: `TourText.title?`, `Tour.titles?`, `TourInfo.titles?` (titles per language); `tour-0.1.schema.json` gains the
  root `titles` and `texts[].title`. `stationTitleIn` / `tourTitleIn` pick a language and fall back to the plain title.
  Editing a title drops its translations.
- Sentences with keys: `SentenceNote { key, values?, parts? }`; `ProposalEntry.acceptance.notes?` (one per sentence),
  `LiveEvaluation.notes?`, `ChangeSetProblem.note`. A window says a note in its language and falls back to the
  sentence; the agent keeps English. Texts of the provider carry no key.
- City name: the land node is named after `source.filter` when the model was made through a solution filter.
- Member search: a query of exactly two words is also tried as `owner.member` in both orders.

**Coverage across checkouts, generated titles, restarted agents.** Additive.
- The report names that stand for one model file are merged per line (most hits, most branches) before they are
  counted. `CoverageReport.origins` (optional, set by `mergeCoverage`) says per file name which reports list it. Names
  carrying the model's whole path are the same file unless one lies inside the root of another; a shorter common tail
  counts only from a run without any whole path; two partial names of one run under different roots are a tie. Files
  left out this way are counted in `unmatchedFiles`/`unmatchedLines` and `ambiguous`, not looked up by class name.
- `TourStationInfo.titles` (optional) is set only when `title` is words CodeCivitas made and holds them in other
  languages. `TourFileInfo.titles` (optional) repeats `Tour.titles` for the list of saved tours. A station list shows
  no numbers of its own when the station titles count themselves. `look` stays English.
- `AgentTrailOptions.overlapped(earlier, later)` (optional): true when the earlier run was still running while the
  later one was already there; the later one is then never shown as its restart.

**Light cone and few lit buildings in 3D.** `TrailGlow.from?: number`: the building that was read and whose
light reaches this one (distance 1 and 2); absent when the cone names no seed or the window does not know its
building. The 3D city draws a band of light on the ground from `from` to the building; the 2D map ignores it.
`RendererStats.trail.rays?: number`: bands of light drawn. `RendererStats.litMarks?: number`: marks over the few
buildings a lens or a scene lights (0 when many are lit or none). Both are additions; nothing existing changed.

**AICB shared in the window.** `LiveInfo.aicb?: { shared: true; pid?: number }` (`LiveAicbInfo`):
the analysis provider runs in AICB's shared mode (`ProviderProcess.shared`), `pid` the shared server's process ID when
known. Present only on way 2 and only when shared; read anew on every start of the provider. Absent from older servers
and when AICB works alone. The window keeps it only with `shared === true` and a `pid` only as a positive whole number,
and shows it as one quiet line in the details of the analysis (popup of the data state, panel Settings) and in the data
state's tooltip. Additive.

**A tour as Markdown, additive.** `tourMarkdown(tour, options)` (core, pure) writes a tour as a CommonMark/GitHub
document: title, who wrote it (`origin`, `author`, `draftedBy`), the stations with text (`code`, `**emphasis**`,
paragraphs), the view in words and the symbols. `tourSymbolLookup(model)` resolves each symbol as the window does
(types, namespaces, projects, simple names, members by ID or `Type.Member`) and gives its kind, namespace, project and
file and line; a file is named only relative to the solution folder (`relativeSourcePath`: no absolute path, drive,
`..` or control character). Everything from the tour or the model is escaped: names and paths are code spans with a
fence longer than any backtick run inside, plain text gets backslashes before every character that could start markup,
web and mail addresses become code spans, emphasis is written only where it opens and closes. No HTML is ever produced;
links are made only to source files, relative, when asked (`linkBase`). The same tour gives the same bytes.
`codecivitas tours markdown [solution|folder|file.tour.json] [--tour <name>] [--model <file>] [--lang <tag>]
[--output <file>]` reads the tours with the server's reader and writes the document to stdout (notes on stderr) or into
a file (then with links from its folder, but only when that folder lies in the solution's Git repository, or in the
solution folder when there is none: a link never climbs out of the repository, which would spell the folders above it;
elsewhere the files are named, not linked). Exit 1 when a tour cannot be read (the others are written), there is none, or
the file cannot be written; 2 when the command cannot run.

**Pictures and PDF.** `codecivitas tours markdown … --output <file.md> --pictures [--map] [--browser <path>]` also
writes a picture of the city at each station into the folder `<document>-pictures/` beside the document
(`<tour>-01.png`, 1600 × 900, names stable for the same tours) and shows it under the station's title
(`![<station title>](<document>-pictures/<tour>-01.png)`); without `--pictures` the document is unchanged.
`codecivitas tours pdf [solution|folder|file.tour.json] [--tour <name>] [--model <file>] [--lang <tag>] [--output
<file.pdf>] [--map] [--browser <path>]` prints the same document as one PDF (A4), with the pictures when there is an
analysis; files are named, not linked; default name `<tour>.pdf` or `<solution>-tours.pdf`. Pictures and PDF need
Chrome, Edge or Chromium installed (or named with `--browser` / `CODECIVITAS_BROWSER`); it runs headless with a profile
of its own that is removed afterwards. The city is drawn from the analysis with the user's city plan, zoning and
settings, copied into a temporary home: the CodeCivitas home is only read, no analysis is started. Each picture shows
the city alone as the station shows it (no panels, no address, reduced motion, light mode); `--map` draws the 2D map.
The PDF has no address, path, user or computer name, no links and no script; its creator is `CodeCivitas <version>`.
Exit code 2 when pictures are asked for without an analysis or without a browser, or a file that is no PDF is in the
way; 1 when a station has no picture or the browser fails. Pictures of an earlier run of the same tours that this run
no longer writes (`<tour>-NN.png`) are removed; other files in the folder stay. The driver in the page is
`view/demo/city-pictures.ts`, typed against `ViewApp`, `TourPlayback` and `CityRenderer`; core adds
`TourMarkdownOptions.pictures`.

## Proposal

A planned change to the code, as data. The user's click and the agent's suggestion produce the same
structure; CodeCivitas never changes code itself. Steps: `note` (kind, text), `remove`, `rename` (name), `move`
(to, optional project), `split` (into; format only, not previewed yet). Targets are types by ID or name, resolved
like scene refs, and name the code as it is now, not as earlier steps leave it. The schema has one flat step object
and no anyOf/oneOf/$ref/null, so hosts that flatten tool schemas keep it whole; `checkProposal()` checks what the
schema cannot: which fields an operation needs, that targets resolve to exactly one type, valid names and
namespaces, and steps that contradict each other (a removed type in another step, the same step twice, a step on a
type nested in a removed one).

`previewProposal(model, proposal)` applies the steps in order to a working copy; the model is not changed. Facts
(lines, files, referrers and their places, names taken, today's relations) and estimates (everything that assumes
all references follow; `estimate: true`, `assumptions`) are kept apart. The chain of a removal follows the provider's
analysis of use when the model has one (`basis: "analysis"`: reachability from roots, kept code, code not judged and
used types the relations do not explain; implementations live with their interface), otherwise the rules of the lens
Unused, stage 1 (`basis: "approximation"`). Moves report relations between districts (namespace in a project) and
projects, new cycles on both levels, new project dependencies against the rank, project references newly needed
(certain edges only), and types that would have to become public. `preview.scope` lists the types and files an
order may touch, for the acceptance ("outside the order"); `inProposalScope(scope, path)` tests a file.

`proposalOrderText(preview)` builds the fixed English order (names quoted, user text cleaned and marked, a branch or
worktree recommended); `proposalStepSentence` and `proposalSummary` give short lines for the card and `look`.

**Member targets.** `target` may name a member: its member ID, `Type.Member`, or `Type.Member(params)` to pick
one overload (a parameter may be written as the end of its qualified name). A type is resolved first, then a member
ID, then `Type.Member`; an ambiguous name is `ambiguousTarget`, listing the candidates. On a member: `remove`,
`rename`, `move` (`to` names the target type, `project` must not be given) and `note`; `split` is `notAType`.
Constructors, destructors, operators and indexers cannot be renamed or moved (`invalidName`). One change per member:
notes may repeat, other combinations are `conflictingSteps`; a member step inside a type that is removed, or a move
into such a type, is a conflict. Old proposal files stay valid.

Conflicts between member steps (`conflictingSteps`): two member steps that end on one signature in one type (two
renames to the same name and parameters, or a rename and a move into that type; a move keeps the signature); a member
named twice in one split; a member a split names that another step removes, renames, moves or notes. Steps on members
are previewed on the members as the steps before left them: a member move changes the type edges of the working copy
(the relations that end go, new ones are new edges), so later steps see the member in its new type and the relations
it made, and name clashes follow earlier renames and removals. The chain of a later removal of a type still follows
the model's relations.

New optional preview fields (absent rather than null):
- `member` on every member step: the member, `relationsKnown`, `callers`, `kin` (`overrides`, `implements`,
  `overriddenBy`, `implementedBy`) and `kept`: model facts. Related members are found by signature along `inherit`.
- `RemovePreview`: `memberChain`, `memberChainTotal` (the private members only this member uses; estimate).
- `RenamePreview`: `newSignature`, `memberConflicts`, `memberOverloads`.
- `MovePreview`: `toType`, `toTypeName`, `leftBehind`, `leftBehindTotal` (members this member uses that stay behind),
  `memberConflicts`, `lot`.
- `SplitPreview.parts[].lot`.
- `lot` is `{ x, z, w, d }` in world metres. Without `estimate` it is a lot that is free now on the server's city
  plan, brownfields first, then free land in reading order (`freeLotsIn(plan, district, sides)` in `layout/plan.ts`).
  When the target district has no free lot for one of its buildings, or does not exist yet, every building of that
  district gets the lot the layout of the city after the steps gives it (the server's plan and zoning, one layout per
  proposal), marked `estimate: true`, with `district?: PreviewGround` (the district after the steps when it grows
  or is new; `from` its lot now, absent when new; `relaid` when it was full, rule 6).
  `ProposalPreview.ground?: { estimate: true, groups, total }` lists every group (land, region, city, district) whose
  lot changes, target districts first, at most 100. An estimated lot may lie on ground of today's city that gives way.
  With the worker of the server (default), every lot of a move or split comes from the layout of the city after the
  steps, at any size: the preview first carries the free lots (none where nothing is free), then the lots of that
  layout replace them once, marked `settled: true`; `estimate` then means the ground is not free now (the district
  grows, is new, gives way, or the lot is taken now by a building that leaves in these steps). `conflict: true` when
  the target already has a type of that name (`MovePreview.conflicts`): as written the move does not compile, the lot
  is where the building stands once it is renamed. No lot when no plan is loaded, and always for a member move;
  without the worker, as before (estimates up to 50,000 types, only where nothing is free).
- `ProposalTotals`: `removedMembers`, `renamedMembers`, `movedMembers`.

The order text names a member by qualified name, line and new signature, with the rule "only this overload".

**Before and after.** `ProposalPreview.effect?: ProposalEffect` is present when a step moves or
removes something; absent in previews made before. It compares the model with the state after the last step and is
always an estimate (`estimate: true`). Fields: `cycles` (`level: "project"|"district"|"type"`, `change:
"dissolved"|"smaller"|"split"|"changed"|"grown"|"new"`, `members` (at most 50), `size`, `left?`, `now?`),
`cycleCounts`, `layers?` (`gone`, `came`, `unjudged`, `unknown`, `pairs`, `style`, `assumed?`; absent without layers),
`flow` (`change: "removed"|"smaller"|"new"`, projects, `before`, `after`, `movedTo?`), `gaps`
(`"removedMember"|"memberRelations"|"split"|"stillUsed"`), `stillUsed?`, `passing?`. A preview could only say what
appears, not what goes. Nothing is reported as gone that is merely unknown.

- `StepPreview.overall?`: in `ProposalEntry.preview` the last step carries a copy of `effect`, so the window gets it
  with the steps it already reads. The stored preview keeps it once.
- `previewProposal(model, proposal, options?: { layerStyle? })`: breaches are judged with the layer direction the user
  set, as the lens Architecture does. Default `auto`.
- core: `layerRuleOf` (lens-architecture), `typeLayer` and `layerLegendEntries` (lens-layers) are shared.
- Assumption: `memberEdges` are a part of the type edges, kind by kind.

## Comparing two models

`compareModels(before, after, options?)` (`core/compare.ts`) compares an earlier and a later model and returns a
`ModelComparison`: plain data that serializes to JSON. `comparisonSummary(comparison)` (`core/compare-text.ts`) turns it
into short English sentences for `look`. Both are pure logic. The result does not depend on the row order of either
model; lists are sorted by ID.

**Matching types, old → new**, strongest first; a type takes part in a step only while it is unmatched:

1. `options.hints` (`{ before, after }[]`), e.g. from an order that renamed a type: `by: "hint"`, certain. A hint that
   names an unknown ID, or a type that two hints name, is ignored and counted in `hints.ignored`.
2. The same ID: `by: "id"`, certain. Exception, with `members` in both models: if the old type shares at most 30 % of its
   member signatures with the type now under its ID (three on each side at least) and exactly one unmatched new type has
   at least 60 % of them, the old type became that one. The type under the old ID is then listed in `types.added` with
   `reusesId: true`.
3. Evidence (`by: "evidence"`): pairs of unmatched types of compatible kind (class and record, struct and recordStruct
   count as one) are scored: full name 3.5, else simple name 1.5; a shared file 2 (1 when the file holds other types),
   else a shared folder 0.5; members 4 × Jaccard of the signatures; relations 2 × Jaccard of the related types matched
   so far (both scaled down below three on either side); size 0.5 × ratio of lines; namespace 0.5; project 0.5; outer
   type 1. Doubts subtract: members below 20 % (−2), relations below 10 % (−1), another kind (−1), nested on one side
   only (−1). A pair needs `MATCH_MIN_SCORE` (3) and one signal beyond names and place: a file of its own, the same full
   name, at least half of at least three members, or at least half of at least two related types. It is taken when each
   is the other's best and both lead their next candidate by `MATCH_MARGIN` (1), in rounds; otherwise the old type is
   listed in `types.ambiguous` and nobody inherits from it. `confidence` is `high` from `MATCH_HIGH_SCORE` (5.5) without
   doubts, else `low`. `evidence` and `doubts` name the signals.

A member signature is the rest of the member ID after the type key (`m:<P>|<TypeKey>.<rest>`, `memberSignature`).
If the member has a new owner but retains its old ID and name, the comparison can read the signature using the
owner key for that exact member ID from the other snapshot. Otherwise an unrecognised ID falls back to the member name.
Projects are matched by ID, then project file, then name (each unique on both sides), then by where at least half of
their types went (`by`).

| Field | Content |
|---|---|
| `types.matched` | `TypePair` for every pair whose ID or content changed: `before`, `after`, `match`, `renamed`, `moved` (`namespace`, `project`), `changes` (only changed fields: name, namespace, project, kind, access, role, loc, members, membersAdded, membersRemoved, memberAccess, modifiers, files, usage). Pairs not listed kept their ID and everything else. |
| `types.added`, `types.removed`, `types.ambiguous` | `TypeRef`s; ambiguous ones with their candidates and scores. |
| `projects` | `matched` (`ProjectPair` with name, path, folder, isTest, analyzed, outputKind, packages, outsideProjects, unresolved), `added`, `removed`; `referencesCompared` when both models have `analyses.references`. |
| `relations` | `types` (added in new IDs, removed in old IDs, per kind), `districts` and `projects` (kinds summed). Old relations are carried over to the new IDs first. District keys are `~n:<projectId>|<namespace>` of the type's namespace (a view resolves them with `Hierarchy.groupOf`); project keys are project IDs; old keys use the new project ID where the project is matched. |
| `cycles` | Strongly connected components between projects and between districts: `new`, `changed` or `gone`, with the new relations inside. |
| `layering` | New project relations against the layer direction: from a lower to a higher rank of the old model (the rank of `deriveModel`, also `projectRanks`), not inside a genuine cycle of the old model (`judgedBy: "before"`); where a project is new, the new model's flow `against` decides (`"after"`). |
| `usageCompared`, `membersCompared` | Whether both models had `analyses.usage`, `members`. |
| `projectNames`, `counts`, `hints` | Names of all project keys; counts; applied and ignored hints. |

`comparisonIndex(comparison)` gives `afterOf(oldId)` (undefined when removed or ambiguous) and `beforeOf(newId)`
(undefined when new); an ID it does not list is taken to have stayed. Stores that hang on type IDs (city plan, zoning,
bookmarks, to-do list) follow renamed types with it. `simpleTypeName` gives the name without namespace, outer types
and type parameters. `groupAfterOf(id, sure?)` gives the new ID of a district, a project (city) or a region (`~r:…`); the ID
itself when it stayed or is not known (the land).

- `districts` (optional; absent in older comparisons): `DistrictPair { before, after, types, counted, sure }` for every
  district (`~n:<project>|<namespace>`, also namespaces above the ones holding types) whose key changed. A district goes
  where more than `DISTRICT_FOLLOW_SHARE` (0.5) of its counted old types went; a type whose namespace below the district
  changed otherwise is not counted, removed and ambiguous ones are. Claims (its own key with the types that stayed, its
  majority target) are taken strongest first, one per old district and one per new key: a district split in two follows
  neither, a new district under the old key of a renamed one inherits nothing, of two merged districts the larger wins.
  `sure`: the majority holds with `certain` and `high` matches alone. `districtSummary(c)` gives one sentence.
- `regions` (optional; absent in older comparisons): `RegionPair { before, after, projects, counted }` for every
  region (`~r:<folder>`, solution folder path joined with "/", also folders above the ones holding projects) whose key
  changed. A region goes where more than `DISTRICT_FOLLOW_SHARE` (0.5) of its counted old projects went; a project
  whose folder below the region changed otherwise is not counted, removed ones and ones moved to the solution root
  are. Claims as for districts: a split region follows neither part, a new region under the old key of a renamed one
  inherits nothing, of two merged regions the larger wins. Projects are always sure, so regions are too. Namespace,
  project and file-folder renames never change a region key; only renaming a solution folder does.
- A nested type with the same simple name inside the outer type it was matched with counts as a signal beyond names
  and place.
- **Nested types after step 4.** The unmatched nested types of the types step 4 paired get the evidence step once
  more: all unmatched types compete, only these nested types are taken (deeper ones round by round), with the same
  scores, bar and lead; the same simple name inside the matched outer type is the signal (`outer`). Undecided ones are
  listed under `ambiguous`. The districts are counted again afterwards.
- **Raised by a sure district.** Last, a `low` match of the evidence step without doubts becomes `high` and gets the
  evidence `district` when the new type has the same simple name and the same place inside the district its old
  district went to (the rest of the namespace kept; top-level on both sides, or nested in the outer type its old outer
  type was matched with) and that district is `sure`. Score and pair stay. This runs after the last count of
  `districts`, so a district is never made sure by the matches it raises. `MATCH_HIGH_SCORE` does not apply to it.
- **Matching step 4: the same place inside a followed district.** After the evidence step, projects are matched by
  their types and districts follow the majority of their types (`districts`). An unmatched top-level old type is then
  paired with the one unmatched top-level new type of the same simple name and the same kind (exactly, not only the
  same kind group) at the same place inside the district its own namespace went to. A district none of whose counted
  types was matched (for example one of enums only) takes the district of the nearest district above it that
  followed, and keeps the part of the namespace below it (`Shop.Billing.Enums` → `Shop.Invoicing.Enums` when
  `Shop.Billing` became `Shop.Invoicing`). A district that stayed, split or follows nobody pairs nothing. Where either
  side has two types of that name and kind there, or a type takes part in an undecided pair of the evidence step,
  nobody is paired and the old type is listed under `ambiguous`. The pair is scored like the evidence step plus 2 and
  needs `MATCH_MIN_SCORE`, so members that differ keep it apart. Its evidence includes `district` (appended to
  `MATCH_EVIDENCE`). It is `high` where the district is `sure` and there are no doubts, otherwise `low`;
  `MATCH_HIGH_SCORE` does not apply to it. When step 4 takes pairs, `districts` is counted again with them, so a
  district of such types follows too. This keeps enums without members, delegates and marker interfaces on their lots
  when a project or namespace is renamed together with its folder. A type removed in one district while a namesake
  appears in a district that is not where the first one went is still not matched: a simple name alone never makes a
  move.

**In the server.** When the server reads a model file again that it shows, it compares the previous model
with the new one. When the new model lacks a type ID of the old, it compares before the layout, so the city plan and
the zoning follow first. Otherwise it compares a second after the load, or at once when `look` asks first. A
re-layout of the same model (`relaid`) compares nothing. Stores follow by this rule:

- The city plan follows every match (`followPlan`), districts, cities and regions too (`groupAfterOf`). Rings of districts
  follow sure districts only (`followDistricts`).
- Zoning, to-do list, bookmarks and local notes follow only `certain` and `high` matches. A weak match carries
  nothing over and is named by `look`. The one exception: when the old ID now names another type (`reusesId`), the
  entry follows even a weak match.
- A type the comparison saw go (removed, ambiguous or weakly matched) is no longer looked for by name in the zoning.

From `COMPARE_WORKER_TYPES` (20,000) types on (server option `compareWorker`: a number of types, or false for never),
the model worker holds the model shown (`ModelWorker`, `server/model-worker.ts`; the thread is `model-thread.ts`). Right
after a load the server moves the bytes it read the model file with to the thread (`StoreOptions.fileBytes`,
`ModelWorker.hold`), with the projects and analyses of the model in memory and a fingerprint (counts of types, edges
and members, `analyzedAt`, first and last type ID). The thread reads them at once and keeps the model; the main thread
keeps no bytes and does not read the file again. The comparison after the next load runs in the thread on the two
models it holds, with the lot of every previous type (`typeLots`); the stores follow in the same order as before, and
the messages and `look` texts are unchanged. The thread keeps only the model shown and the one the next comparison
starts from (`retain`). When a new analysis comes before the comparison of the previous one was made, that comparison
is dropped and the new analysis is compared, in the thread, with the analysis the stores stand on (the one before the
previous); its changes then count from there. A model dropped before the thread read it is not read, and a comparison
cancelled before it started is not made. `look` and the acceptance wait for the worker; the acceptance reuses the
comparison only when it started from its own previous analysis. A failing worker, a wrong fingerprint or a model the
worker does not hold make the server compare in the main thread. From `BUILD_WORKER_BYTES` (512 KiB; server option
`buildWorker`: bytes, or false for never) a new analysis is read, checked and laid out in the model worker, and so is
every re-layout of it. The server reads the file into a `SharedArrayBuffer` (`readShared`); the thread parses and
checks it while the main thread reads its own copy in steps of 8 ms (`jsonSteps`, the same value as `JSON.parse`),
then binds it to the thread's model (fingerprint checked). The city comes in parts (city text, encoded city, city,
plan, derived model) as transferable buffers (`pack`, `unpackSteps`), each unpacked in steps. Only one build runs at a
time (`CityBuild`): a newer analysis stops it, a re-layout asked for meanwhile is made once it is shown, and a plan
that changed while it was laid out is laid out again. The city shown stays valid until then; the status says it
builds (`BUILDING_TEXT`, `BUILDING_NEXT_TEXT`, `RELAYING_TEXT`). Plans go to the thread by token (`planRef`; the
thread keeps the last `PLANS_KEPT`, `PLAN_GONE` sends the plan in full), a plan the layout kept comes back as `same`,
and plan files are written asynchronously, one at a time, awaited by `close`. The comparison before the layout (a type
ID went) runs in the thread too; the zoning follows the renamed types only when the city is shown (the city is laid
out with the zoning foreseen, `zoningAhead`; when the zoning changed meanwhile, it is laid out again). A comparison of
the analysis shown that still waits is set aside during a build and scheduled again when the build is not shown.
Comparisons and Architecture findings of models built in the thread run there. A failing thread makes the main thread
load as before. `runSteps` and `inSlices` use ref'd immediates, so work in steps also goes on when nothing else wakes
the event loop. When the code runs from its TypeScript source (the tests), the thread starts through
`model-thread-source.cjs` (module hooks: `./x.js` to `./x.ts`, `core` from its source), so no build is needed.

**Changes per building (lens "changes").** `cityChanges(comparison, before, after, { since, lotOf?, max? })`
(`core/changes-city.ts`) gives one entry per type of the new model that changed (`ChangedType`, sorted by ID) and one
per old type that went (`GoneType`). Kinds, strongest first: `added` (also a new type under the old ID of a renamed
one, `took`), `moved` (its district now is not where its old district went, `groupAfterOf`; `fromPlace`, `lot` of the
previous city), `renamed` (ID or name changed and it kept its lot, also with a renamed namespace or project;
`from` when the name changed, else `fromPlace`), `changed` (`fields`, `members`, `memberCount`, `lines`), `relations`
(only its relations to other types changed: `uses`, `usedBy`, added and gone). A match of confidence `low` is `weak`
with its `evidence` and `doubts`: an estimate, never shown as a fact. `GoneType` carries qualified name, kind, place,
lines, `lot` and, for an ambiguous one, up to three `candidates`. `counts` covers everything; beyond
`CITY_CHANGES_MAX` (10,000) entries relation-only ones are left out first (`omitted`). `changedTypeLines` and
`goneTypeLine` give the sentences of card and list. `changes` is one of the preview lenses (`PREVIEW_LENSES`).

## City chronicle

The server keeps, per solution, a compact print of the model the user saw last (`codecivitas.print/0.1`,
`core/src/chronicle.ts`). Per type it holds ID, name, qualified name, namespace, project, kind, access, lines, member
count, files, outer type, member signature hashes (24-bit FNV-1a, 4 base64url characters), role, modifiers and the
generated flag, plus delta-coded edges; an ID and a qualified name that follow the recommended form `t:<project>|<qn>`
are derived, not stored. `modelOfPrint` rebuilds a model from a print, so the chronicle compares with `compareModels`
and `cityChanges` like any two models. Member signatures are compared as hashes: a provider that changes the form of
its signatures between versions makes members appear changed, and the report then carries `providerChanged`. A type
with a new ID but the same name and place counts as `reidentified`. `chronicleOf(before, after)` gives the
`ChronicleReport`; `chronicleSummary` the sentence, `chronicleLines` the details.

The files are kept in the home directory under `chronicle/<name>-<hash>/`: `chronicle.json` (schema
`codecivitas.chronicle/0.1`, `seen` plus at most 30 visits) and one `<16 hex>.print.json.gz` (a replaced print is
deleted once it is older than 60 s). Limits: 1 MB for the meta file; 64 MB packed and 512 MB unpacked for the print.
A file that cannot be read means no chronicle. A visit: the signs of the user are a window that connects, a window
whose `userActiveAt` advances, and `codecivitas_open`; tool calls of the agent count only within two hours of the
user's last sign; a new analysis is no sign. A visit begins with a new process or solution, or with a sign after two
hours without one; the baseline (the end of the last visit) stays fixed for the whole visit.

**Use and brownfields in the chronicle.** The print may carry `use` (optional): per type, in the
order of `types`, one code for the type and one per member signature hash in the order of `sigs` (`n` not judged, `u`
used, `r` root, `x` unused, `t` tests only; two members of one hash keep the more used code; `""` when the type and
all its members are used). It is absent when the model has no `analyses.usage`, and in older prints. `checkPrint`
rejects a `use` of the wrong length or with other characters. `ChronicleReport.usage?` (`ChronicleUsage`: `types` and
`members?` with counts `unused`, `testsOnly`, `used`; `list` of at most 20 `ChronicleUseType {id, qualifiedName,
type?, members?: [lost, gained]}`; `count`) lists the types and members whose use crossed the line between used
(`used`, `root`) and a candidate (`unused`, `testsOnly`). Members of a type that crossed are not counted again.
Nothing is said, and `usage` is absent, when either print has no `use`; a side that is not judged and a match on weak
evidence are never counted. `ChronicleReport.brownfields?` (`left`, `moved`, `districts` at most 5, `count`) gives
the lots left free by types removed, or moved to another district, from districts that stay. It is derived from the
comparison of the models, not from the layout, so a city laid out anew makes no brownfield. Sentences:
`chronicleUseText`, `chronicleUseLines`, `chronicleUseBits`, `chronicleBrownfieldTitle`, `chronicleBrownfieldLine`;
the view uses the same words (tab Chronicle, sections "State of use", "Use changed", "Brownfields (…)").

**Brownfields built on.** The print may carry `lots` (optional, `PrintLots`): the `metric` of the
city plan shown with it and, per district with brownfields, `[district ID, brownfields (x, z, side)…, lots (row in
types, x, z, side)…]` relative to its building field, at most `PRINT_LOTS_PER_DISTRICT` (24) lots per district, those
nearest to its brownfields. It is absent in older prints and in prints made without the plan. `checkPrint` rejects lots
with rows out of range, lists of the wrong length, non-finite coordinates or a district ID that is not `~n:…`.
`printOf(model, { plan })` and `withPrintLots(print, plan)` make them; `chronicleOf(before, after, { since, plan })`
takes the plan of now. `ChronicleReport.built?` (`ChronicleBuilt`: `count`, `moved`, `types` of at most 10
`ChronicleBuiltType {id, qualifiedName, districtId, district, moved?}`) names new buildings, meaning types new to the
district (added, or moved here), whose lot covers a brownfield of the last visit, in a district the layout carried
forward: at least 75 % of the buildings that stayed moved by one step (a building field grown to the north), and every
old brownfield, moved by it, is still listed or built on. A district laid out anew, another metric, or a side without a
plan says nothing. Sentences: `chronicleBuiltTitle`, `chronicleBuiltBits`, `chronicleBuiltLine` (in `chronicleLines`,
not in `chronicleSummary`); the view says the same in the tab Chronicle ("Brownfields built on (…)"). Additive;
`ChronicleKeeper.analysis` and `ModelWorker.chronicle` take an optional plan, and the thread message `chronicle` an
optional `plan`/`planRef`.

## Proposals in the server

`ProposalStore` (`server/proposals.ts`) keeps the proposals of a solution in `<home>/proposals/<name>-<hash>.json`.
States: `draft` → `ordered` (the user's click) → `accepted` or `deviates` after a newer analysis; `withdrawn` before
that. `deviates` is checked again with every analysis; `accepted` and `withdrawn` are final. The server sets `origin`
from the author; an agent can make drafts, only the user orders. The preview is stored as the user saw it and is
computed again on the model of the moment when the proposal is ordered. An order carries the fixed text of
`proposalOrderText` and the key of a snapshot of the model it was made from.

`previewProposal(model, proposal)` keeps what it reads from a model before any step (types, edges and their graphs,
the relations between districts and projects, the rank, the reading of use, the chain as it starts, the name indexes)
per model object, and copies per preview only what the steps change; the result is the same as without it. A model
must not be changed in place after its first preview: pass a copy instead. A model whose lists were replaced or
changed in length gets a new base. The server never changes a loaded model.

A preview's `ground` (`PreviewGroundChange`) carries optional `room: PreviewRoomBuilding[]` (at most 50) and
`roomTotal`: buildings of the target districts that stand elsewhere in the field of their district after the steps
(a full district lets up to six buildings move instead of growing). `PreviewRoomBuilding = { id, name, district, x, z,
w, d, from: {x, z, w, d}, distance }`, world metres, `distance` between the centres. `ground` is there also when only
buildings make room (`groups: []`, `total: 0`); a lot in such a district carries `estimate`. Absent from older
servers. The layout after the steps uses `layoutModel` (`core/build.ts`: the layout part of `buildCity`, without
usage, lens data or graph).

`checkProposal` keeps what it looks up in a model (types and projects by ID, the symbol index, the member index) per
model object and builds it again when a list was replaced or changed in length; `symbolIndexOf(model)` gives that
index, which the server's model store shares. The same rule as for previews: a model must not be changed in place
after its first check.

**Wired in.** The server accepts the open orders a second after each new analysis (not on a re-layout), and
`look` waits for it. On the first load after a restart it accepts only orders older than the model file. Orders made
from the previous analysis reuse the comparison the server made for "Changes since" and the model in memory instead
of their snapshot. `look` gives open orders in full the first time (they count as read), drafts and the last
acceptance; every other tool result ends with "N proposal orders from the user: call codecivitas_look." until then.
The MCP tool `codecivitas_propose { title, reason?, steps: [{ op: remove|rename|move|note|split, target, name?, to?,
project?, kind?, text?, into?: [{ name, members }] }] }` makes a draft suggested by the agent; it has no way to order,
and the server sets the origin. Lengths and counts are checked by `checkProposal`, not in the tool schema. `target` is a type or `Type.Member`; for a member move, `to` names a type. `placeProposal(preview, model,
plan)` sets `lot` for type moves (district `namespaceId(toProject, toNamespace)`, side from the plan or the size
class) and for split parts; `ProposalStore.open(home, solution, { plan, ground })` takes a provider of the current city plan and, with
`ground`, of the city now shown and its zoning; with it, previews estimate lots where none is free
(`placeProposal(preview, model, plan, { estimate, city, zoning, maxTypes })`, `server/proposal-lots.ts`).
With `layouts` (`ModelWorker`, `server/model-worker.ts`, which runs `layoutLots` in its thread), the main thread lays out nothing: `ProposalStore.place(ids?)` queues every open proposal with moves or
splits previewed on the analysis shown whose basis (model, plan, zoning, city) changed, the server calls it after every
new city, the store after every new preview. The worker lays out on the model it holds from the load (from
`compareWorker` types on); for smaller models it reads the model file itself (path and time of change, fingerprint,
`projects` from memory), keeps it and the plan, and stops after 120 s without a job. A result is
dropped when the proposal changed, went or was accepted, or a new analysis came; on a new plan of the same analysis it
is laid out again. A failing worker leaves the provisional preview. Without `layouts`, `refresh` estimates in the main
thread for at most 3 s.
A read order that a later acceptance finds deviating is named at the end of every other tool result ("Proposal N
deviates from the plan in the last analysis: call codecivitas_look.") until look has given that acceptance; this is
kept per connection (`ProposalStore.deviations()`). When the acceptance took a pair from the plan (`hints`), the city
plan follows it: the new type takes back the lot its old type had in the previous city, when that lot is free and lies
in its district (`followAcceptanceHints`, `server/acceptance-plan.ts`; it trades lots only with a building that is new
as well), and the city is laid out again. Zoning, to-do list and bookmarks do not follow such a pair.

The snapshot (`server/proposal-snapshot.ts`, `codecivitas.snapshot/0.1`, gzipped) holds what `compareModels` reads:
projects, types without notes and AI tags, type edges and member signatures as tuples by type row, and `analyses`.
Member edges, member places and warnings are left out. It is a model for the comparison only.

`acceptProposal(preview, before, after)` (`server/acceptance.ts`) judges each step by the matching old → new:
`asPlanned`, `deviates` with a reason (`notDone`, `copied`, `removed`, `ambiguous`, `otherName`, `otherPlace`,
`stillThere`, `nestedStillThere`, `noteMissing`) or `notChecked` (`split`, `noNotes`). A type of the planned name
beside the old one is `copied`, never a rename. Only when an old type has no match at all and exactly one new type
carries the planned qualified name, project and kind is that pair taken (`by: "plan"`) and the comparison run again
with it as a hint. Members are paired by signature within the matched type, so a type rename is followed; a
member of the same name in another type does not count, nor does another overload, nor a signature that existed
before. A model without members gives `notChecked` with the reason `noMembers`. The verdict is `asPlanned`, `deviates`, `notStarted` (no checked step shows any work) or
`notChecked`. "Outside the order" lists changed, added and removed types the scope does not name and changed files
outside the scope. Only changed signatures, members and relations count; types whose only changes are in lines or
files are listed in `outside.linesOnly` ("N other types changed only in lines (not counted as outside the order)"),
and a related type with line changes moves back to `outside`. The list does not say who made the change and never makes a step deviate. New and grown cycles and new
dependencies against the layering come from the comparison. `sentences` are short English lines for `look`
(`proposalLook` in `server/proposal-look.ts`).

The store keeps what a proposal was settled on as marks, never the model, plan or city itself; after a new analysis
the main thread holds only the model shown, and the previous one while a comparison or an acceptance still needs it.

## City package

Columnar arrays per node in depth-first pre-order; the subtree of node `i` is `[i, subtreeEnd[i])`.
Levels: land → region → city → district → building. Coordinates in metres, y up, ground at y = 0,
`lot = [x, z, width, depth]` per node. Static properties as `Flag` bits, runtime state (selected, dimmed, ...)
lives in the renderer (`NodeState`). `checkCity()` validates structure and containment.

**Townscape (optional, additive).** A layout may say more about a building than footprint, height, colour and
roof. All of it is optional: a package without these columns is valid, and a view has to work without them (it then
reads the building form from the roof and gives every building one door).

| Column | Meaning |
|---|---|
| `form: Uint8Array` | Building form per node (`BuildingForm` in `core/src/townscape.ts`): office, town hall, station, warehouse, factory, house, shop, school, shed, kiosk, framework (0 to 10), and the public services police station, fire station, hospital, post office, power plant, customs gate (11 to 16). It says what the type is for; the roof keeps saying what kind of type it is. 0 for nodes that are not buildings. New values may be added at the end; a view draws a value it does not know as an office and names it "building". The view has a building of its own for each of the seventeen; how to tell them apart is `BUILDING_FORMS[].look`, the words of the city key. |
| `traits: Uint8Array` | Per node: the number of doors to the street (`Trait.Doors`: 0 = not public, 1 to 3 by the number of public members) and the bit `Trait.Guessed` (the form rests on a name, an inferred role or the project, not on a fact of the model). |
| `fanIn: Uint16Array` | Per node: number of distinct types that depend on the building, saturating at 65,535. |
| `links: Uint32Array` | Main connections between cities, strongest first: triples of (node of the dependent city, node of the city it depends on, code locations over all kinds of relations). |
| `brownfields: Float32Array` | Lots that removed types left behind, four floats each: x, z, width, depth. |
| `projectKind: Uint8Array` | Per node: for a city what its project is for (`ProjectKind`: 0 none, 1 benchmark, 2 sample, 3 integration test), 0 for every other node. See "Special places" below. |
| `metresPerLine: number` | Height of a building per line of code, so a view can say how many lines one storey stands for. |
| `usage: Uint8Array` | Per node: the verdict of the analysis of use, only when the model has `analyses.usage` (see below). |
| `usageWhy: Uint16Array` | Per node: the reasons and doubts of a candidate as bits, or the kind of root. |
| `usageInfo` | Not a column: what the verdict needs beside the nodes (source, limits, islands, notes, members). JSON. |
| `folded: Uint32Array` | Not per node: the pure data types folded into the building of their file (see "Data types" below), four numbers each (`FOLDED_STRIDE`): the type's ID, its display name, what it is (its `nativeKind`, else its kind; all three indices into `strings`) and the node of its building. Such a type has no node of its own; a view that looks up its ID finds that building (core `foldedTypes`, `foldedNodes`). Absent when nothing is folded, so the package of a C# solution has none. |

The columns per node have the length of the package, the others any length. They travel in the binary form of the
package like every other column; a reader that does not know them skips them.

**Landscape (optional, additive).** The layout puts landscape on the borders and ways across them
(`core/src/landscape.ts`). A package without these is valid; a view then draws plain ground.

| Column | Meaning |
|---|---|
| `areas: Float32Array` | Six numbers per area: kind (`Landscape`: 1 forest, 2 water, 3 mountains, 4 coast), the node it borders, x, z, width, depth. Every child of the land and of a region has a belt of four strips around its lot, as wide as its margin plus half the gap of its parent: forest around a city, water around a region. Belts of neighbouring cities touch; a region in a region or in the land keeps a dry shore beyond its belt (`LAYOUT.shore`, 6 m), so the water belts of two neighbouring regions never touch: 12 m of land lie between them, 6 m between a belt and the inner border of the parent, 12 m on a side of that border where a crossing runs along the river (`LAYOUT.rim`, see below). Belts never cover a third lot. Mountains lie on the north, west and east sides of the land, the coast on the south side; the sea is beyond it. |
| `crossings: Uint32Array` | Ten numbers per crossing: kind (`Crossing`: 1 road, 2 bridge, 3 ferry, 4 footbridge), flags (`CrossingFlag`: 1 against the flow, 2 cycle, 4 minor), node of the dependent city, node of the city it depends on, code locations, width in metres, the two sides (children of the lowest group that holds both cities, the side of the dependent first), first point in `crossingPath`, number of points. One per main connection; a road where both sides are cities, a bridge otherwise. The width grows by 2 m per factor of ten in code locations, 4 to 10 m, narrower where the way is tight. A ferry is the only water crossing between two sides with fewer than 10 code locations; a footbridge (2 m) is a back door from `Project.friends` (`InternalsVisibleTo`). |
| `crossingPath: Float32Array` | Centre lines, x and z per point, axis-parallel segments from the edge of the first side to the edge of the second. They stay inside the common group (inside the mountains for the land) and keep 2 m clear of every other child. A way crosses water rather than running along it: it crosses each river straight and goes round over land where there is land; where it must run along a river, ways share one centre line. A crossing between two regions crosses the belt of each side straight and runs on the shore in between; it runs along a river only where no shore wide enough for it exists. Beside a river it keeps its whole deck, not only its centre line, out of the water. Crossings of the same two sides keep their stretches over water apart and may share a stretch on land: a later bridge lands right beside an earlier one, and a road on the shore may pass where an earlier bridge lands. |
| `crossingsComplete: boolean` | Not a column. `true` if every two sides that depend on each other, at least one of them a region, have a crossing; only then does a missing bridge mean independence. |

Margins (0, 4 or 8 m by the share of a child's dependencies that go to its neighbours) are kept in the plan
(`CityPlan.margins`: index, margin), so a forest keeps its width until the city is surveyed again. The shore is a
rule of the metric, not a field of the plan. The wider shore at the inner border is a field: where a crossing runs
along the river of a region that lies at a side of the inner border of a region or the land, with its deck in the
water for more than 20 m, that side gets `LAYOUT.rim` (6 m) more pad and the city is laid out once more (at most three
more rounds). The plan keeps those sides (`CityPlan.rims`: index, sides as bits 1 north, 2 east, 4 south, 8 west;
optional, only groups with a side); layout, free lots and `followPlan` read them. A rim is kept and never taken away
until the city is surveyed again. `LAYOUT_METRIC` `ccl-5` is `ccl-4` (the rims) plus 6 m streets between buildings and
the height-aware skyline of a fresh layout: taller buildings take the more central compatible lots. How the ways are
found may change without a new metric: a plan keeps its lots, and a city laid out anew may need fewer rims. A plan with another
metric is ignored and the city is laid out anew; lots of cities, districts and buildings relative to their parent come
out by the rules of that metric. What such a plan says beyond its lots is carried over (`layout/plan-carry.ts`): the
buildings of each district keep their order (see "Plans of other layout rules").
The ways are kept in the plan (optional fields; they did not require a metric change). `CityPlan.ways`: per
way the kind and bits (`PlanWay`: 0 crossing, 1 footbridge, 2 road abroad in the low two bits; 4 first stretch along
z, 8 every point in full, 16 laid narrower than asked), the plan index of the dependent city, the plan index of the
city it depends on (for a road abroad the index of its border crossing in `gates`), the width in metres, the metres of
its deck in water other than the belts of its own two sides, the number of points, then the points relative to the
corner of the lot of the lowest group that holds both cities (the land for a road abroad): the first point, then for
every further point only the coordinate that changes, or every point in full. `CityPlan.gates`: the keys of the border
crossings abroad in their order (`p|<project path, lower case>` or `u|<kind>|<key>`). `CityPlan.passes`: per border
crossing its side (0 north, 1 west) and the centre of its pass along that side. The next layout keeps a way point for
point while it holds: both ends on the edges of their sides as before, nothing new on it (building, lot, water,
mountain), no wetter than stored, at its stored width (a narrowed way only at that width). It keeps a pass where it is
unless a new pass needs the room. A plan without ways lays them once as before (the package is byte for byte the same)
and keeps them from then on; a resurvey lays them fresh; `followPlan` carries them through renames and drops a way
whose end is gone. The layout report counts `waysKept` and `waysLaid`.
Before a way of the plan is laid anew, it is tried shifted by the move of its group's content since
the plan: a group grown north, or given a north or west rim, keeps its children in place while its corner moves
(`PlannedCrossing.shift`, the shift most children of unchanged size show). It is then mended at its ends
(`repairWay`): where a side grew over the way, the way starts or ends where it leaves or enters that side; where the
side's edge moved off the way by at most `REPAIR_REACH` (60 m), a straight stretch leads out of the side to the old
end. Every other point stays, and `wayHolds` decides. The report counts `waysKept` (point for point, shifted
included), `waysRepaired` and `waysLaid`. `CityPlan.countries` (optional, with `gates`): per neighbour country its
side (0 north, 1 west), its start along that side, n, then n indices into `gates` in the order of its plots. The next
layout keeps a country at that place on that side while it fits there, and keeps its plots in that order while it has
the same projects; a plan without it places the countries by their cities once; `followPlan` carries it.
`summarizeLandscape`, `landscapeAreas` and `cityCrossings` read the columns; `LANDSCAPE_TEXT` and `CROSSING_TEXT` hold
the words for legend, map and `look`.

**Abroad (`abroad`, optional).** The land beyond the solution, written by the layout when the model
carries `packages`, `outsideProjects`, `unresolved` or `analyses.references` (`abroadInput`). Plain JSON in the city
package (not a column; travels as it is), whole metres. Everything except the passes and the roads lies outside the
lot of the land (node 0) and never east of it (the east belongs to the airport). Adding it changes no lot, so
`LAYOUT_METRIC` did not change for it; a model without references gives exactly the package it gave before. Use
`abroadBounds(city)` to frame the land together with abroad.

- `origin`, `by`: from `analyses.references` (`fact` / `rule`, `projectFiles` or the provider).
- `harbour`: `{x, z, w, d}` against the south edge of the land, or `null` without packages.
- `packages[]`: `{name, x, z, w, d, types, users, versions, conditional?}`. One square lot per package (the same
  without regard to case), side 4–20 m by the types in the projects that use it; up to 6 m a container stack
  (`isContainer`), above a warehouse. `users`: city nodes, ascending. More than one entry in `versions` is version
  drift.
- `countries[]`: `{label, side: "north" | "west", x, z, w, d, gates}`. One per folder beyond the solution
  (`countryOf`: `../Shared/...` → "Shared"; "elsewhere" without one); `gates` index the crossings whose city in fog
  lies in it.
- `gates[]`: `{kind: "project" | "unresolved", closed, name, path?, state?, reason?, message?, refKind?, conditional?,
  side, pass, country?, plot?, outer, users}`. A border crossing: `pass` is the gap through the mountains (from the
  edge of the land to their inner foot); `outer` the axis-parallel way beyond it, from the edge of the land to the
  border of the country in front of `plot` (the city in fog), or a short stub for an unresolved reference. `state` is
  `found`, `missing` or `notChecked`; a crossing is closed when the file of the project is missing or the reference
  does not resolve, with `reason` (`fileMissing`, `notFound`, `loadFailed` or the provider's word; `gateReason` gives
  words).
- `roads[]`: `{from, gate, width, path}`. From the edge of the city of a referring project to the inner end of the
  pass, axis-parallel, never through a city or region that does not hold the city; 4 m, or 2 m where a road does not
  fit. The way finder of the crossings (`route`) takes an optional `wet` cost for the water of other regions; it counts
  the water of the group for the crossings between cities as well, and ways along a river share a track. A road first
  looks in a box around its city and its pass; unless the way found there is within 100 m of the shortest possible,
  the way in the whole land competes by the same measure.
- `unrouted`, `omittedRoads` (beyond 200), `omittedGates` (no room for another pass): what is not on the map.

`checkCity` checks that harbour and countries lie beside the land and not east of it, passes and roads inside the
land, and that all indices are in range. Words for the legend: `ABROAD_TEXT`, `ABROAD_STATE_TEXT`,
`UNRESOLVED_REASON_TEXT`; counts: `summarizeAbroad`. `LayoutOptions.abroad?: AbroadInput | null` (`buildCity` fills
it from the model). The generator has the option `references` (default on): packages, outside projects and
unresolved references for the sample city.

**Verdict of use (optional, additive).** `buildCity` reads `usage` from the model (`readUsage`) and writes it into
the package (`attachUsage` in `core/src/usage-city.ts`), so the lens Unused, its list and the card need no round
trip. A package without `usage`, `usageWhy` and `usageInfo` is valid and means: no analysis, the lens stays with
type relations (`hasUsage(city)` decides). The site stage never carries them.
`attachUsage(city, model, reading?, normalized?)`: `normalized` (optional) is the normalized model of the same build;
with it, islands are found from its edges instead of the model's edges. The result is the same either way.

- `usage[i]`: the low three bits are the state (`UsageCode`: `None` 0 for nodes that are not buildings,
  `NotJudged` 1, `Used` 2, `Root` 3, `Unused` 4, `TestsOnly` 5), the bits above it `UsageBit`: `Possible` (a doubt
  speaks against the verdict; without it a candidate is likely), `Kept` (the type carries a keep note of the
  analyser), `Held` (it lives only through kept code), `NoteNotNeeded` (a keep note on code that is used anyway).
- `usageWhy[i]`: for a candidate the reasons in bits 0 to 3 and the doubts in bits 4 to 15, each bit the index in
  the model's list of known codes (`reasonsOf`, `doubtsOf`); for a root the index of its kind plus one
  (`rootKindOf`). A code the reader does not know sets no bit: nothing is invented for it.
- `usageInfo` (`CityUsageInfo`): `provider`, `providerVersion`, `analysis`, `analyzedAt`, `roots` (count per kind)
  and `limits` as the model gives them; `notJudgedProjects`; `islands` (groups of node indices: unused types that
  only refer to each other, two or more); `kept` (node and the note: form, text); `held` (node and the name of what
  holds it); `members` (members the analysis calls unused or used by tests only, inside a type that is used: id,
  name, kind, the node of their type, verdict and reasons in the same encoding, lines, and the note or holder if
  they are kept). Used members and the members of a candidate type are not listed.
- The sentences live in `core` too, one per code (`USAGE_REASON_TEXT`, `USAGE_DOUBT_TEXT`, `ROOT_KIND_TEXT`), so the
  window and `look` say the same. `usageCandidates(city, keptElsewhere?)` gives the list both use (types and
  members, likely before possible before kept, then by lines), `summarizeUsage` and `usageSummaryText` the line
  "37 candidates · about 1,840 lines · 4 kept". `keptElsewhere` (`keptByUser(orders, localNotes)`) adds what the
  user keeps outside the model: local notes and keep orders whose line is already in the file.
- The lines of a type come from the height of its building (`linesOf`), so a capped building counts as "at least".

### Car parks and traffic (2026-12-02)

A car stands for a dependency between two projects. Where it arrives it parks: every city that other cities depend
on has a car park, with one parked car for every project that depends on it. The rule lives in core
(`core/src/car-parks.ts`) and reads nothing but the city package, so the window and `look` judge alike. Layout, city
plan and `LAYOUT_METRIC` are unchanged.

- **`cityDependantSets(city)` → `Map<number, Set<number>>`** (`core/src/special-places.ts`): per city node the other
  cities that depend on it; from the relations between cities when the package carries them, else from its main
  connections. The market is chosen by the same sets.
- **`carParks(city)` → `CarPark[]`** (`{ node, count }`): every analysed city at least one other city depends on, the
  most used first, among equals by ID. Empty for a package that is not laid out in full.
  **`carParkUsers(city, node)`** → the depending cities by ID. **`carParkId`** is the ID of the city.
  **`CAR_PARK_TEXT`**, **`carParkReason`**, **`carParkSign`**: the words of the sign, the key and `look`.
- **ViewState (additive):** `carParks?: { drawn: number; missing: string[] }`: how many car parks the window draws,
  and the IDs of cities the rules give one and the window draws none for (no free land), at most 32. Absent without
  a city and from older views; `look` then names the car parks of the rules.
- **Renderer (additive):** `LandFeature` gains `{ kind: "carPark"; node }` (the city node the car park belongs to).
  `Greens.carParks`, `DecorKind.CarPark` and `StreetPost.Sign` are view internals of the same change. A view puts the
  car park at the end of the largest meadow of its city that carries no special place. A city without such a meadow
  gets it on the east or south end of the meadow of its market, beyond the market by a strip of green
  (`CAR_PARK.beside`): the meadow stays one rectangle and the market keeps its place and size, the car park is one
  more rectangle on top (`CarParkSite.host`). Only the market shares its meadow (`CAR_PARK_HOSTS`). Where neither
  holds a pair of rows there is no car park, and the city is listed in `ViewState.carParks.missing`.
- **Traffic (view only):** cars drive in groups (`flowPattern`), at most one per 60 m of ring road (`ringCars`). A way
  is jammed (`wayJammed`) where it runs against the flow, lies in a cycle, or leads to a closed border crossing:
  nothing drives there, and a queue stands before its end. Where nothing moves for good (reduced motion, the map from
  above, the lowest graphics level: `lifeStands`) the cars of a ring and of a road keep their number and order and
  stand evenly over their line (`stillSpread`, at least `STILL_CLEAR` times the distance of two cars of a group), so
  only the queue of a jam stands bumper to bumper. `Scatter.still` and `FlowInstance.still` carry the place; the
  vertex shader adds `uStill * iStill` in the same steps as `motionAt`.
- **Renderer internals without a contract:** the ground is painted after what stands (`GROUND_ORDER`), a frame of a
  city at rest is drawn from a kept picture (`rest-frame.ts`), and the scene is not walked before a frame
  (`still-scene.ts`). `CityRenderer` and the protocol `codecivitas.ws/0.1` are unchanged.
- **Footprint setup (additive):** `TrailSetupSnippet.place?: TrailSetupPlace` (`"claude-json" | "claude-command" |
  "codex-toml" | "codex-command" | "opencode-json"`) names where a snippet goes as a key, so the window says it in its
  own language; `file` stays the English text and the fallback.
- **Sample city:** `codecivitas --sample` writes its sources with the model's `analyzedAt` as their change time, so a
  first start reports no files changed since the analysis.

### Lenses Complexity and Layers (optional, additive)

`buildCity` writes, through `attachLensData` (`core/src/lens-data.ts`), one column per node for each metric, all
`Uint16Array`. A value the model does not give is `METRIC_UNKNOWN` (65535); a value at or above 65534 is stored as
`METRIC_MAX` ("at least"); nodes that are not buildings hold 0.

| Column | Meaning |
|---|---|
| `complexity` | Cyclomatic complexity summed over the methods (`metrics.complexity`). Absent when no type carries it. |
| `cognitive` | Cognitive complexity (`metrics.cognitive`), when the provider reports it. |
| `complexityMax` | Cyclomatic complexity of the most complex member. Only with members that carry `complexity`; a type with `metrics.complexity` 0 and no such member is 0. |
| `memberCount` | `metrics.members`. |
| `fanOut` | Distinct other types of the solution the building depends on. |
| `lines` | `metrics.loc`, exact also for capped buildings. |
| `layer`, `role` | One byte: bits 0 to 4 the entry of `layerInfo.layers` / `.roles` plus one (0 = none), bits 5 and 6 the origin (index into `ORIGINS`), bit 7 set when CodeCivitas derived the layer from names. |

`layerInfo` is not a column: the entries in legend order (`value`, `slot` 0 to 7 or 8 for the rest, `count`,
`certain`, `byNames`, `rank` for layers, `other`), `tests`, `unknownLayer`, `unknownRole`, `rule { by: "names",
limits }`. Fixed slots keep a colour across solutions: Presentation, Application, Domain, Infrastructure, Shared (0 to
4); other layers take slots 5 to 7 by size. Layers are ordered top down by the mean dependency rank of their projects.

The model's `layer` and `role` come first, whatever their origin. A layer the model does not give is derived from the
project name (from its end), the solution folder, then the namespace (`layerByNames`) as `source: "rule"`. Types in
test projects have no layer and are counted apart. Roles are not derived from names (the building form already reads
the name).

`rateComplexity(city, metric, scale?)` (`core/src/lens-complexity.ts`) rates five tiers (low, moderate, elevated,
high, very high) on fixed bounds per metric: 5/10/25/50; lines 50/100/250/500; `complexityMax` the McCabe bands
6/11/21/51. When the fixed bounds put 90 % or more of at least 20 rated buildings into one tier, the quantiles 50, 75,
90 and 97 % of the solution are used instead (`scale: "relative"`, with the reason). Generated code is not rated
(`Tier.NotRated`); a value not known is `Tier.Unknown`, never "low". `emphasis` (0..1) gives the view its dusk.
`complexityLegend`, `complexityRanking`, `complexityGroups`, `hottestGroups`, `metricAvailability`,
`memberComplexityTier` (floors), `layerLegend`, `layerTotals`, `layersByCity`, `layerRows` and the sentences are the
same for the window and `look`.

### Lenses Impact and Architecture (on demand)

The full city package carries the type relations once, as optional columns (`CityPackage.relations`,
`CityRelations`): incoming relations per building as CSR (`start`, `from`, `bits` with the kind in bits 0 to 2 and
`RelationBit.Uncertain`, `locations`), pairs of a nested type and its outermost type (`outer`), the relations between
cities (`cities`: from, to, locations, edges, flow 0 down, 1 against, 2 cycle) and the dependency rank of the cities
(`ranks`: node, rank, cycle). The rows are in canonical order (from, bits, locations; `sortRelationRows`) on both
sides, so the window finds the same cycles and cuts as `look`. On the wire: `relStart` (Uint32), `relFrom` (3 bytes per
relation little-endian, 4 from 2^24 nodes on; the width follows from the byte length), `relBits` (bits & 15 |
min(locations, 15) << 4), `relHeavy` (Uint32 pairs index, locations for 15 and more), `relOuter`, `relCities`,
`relRanks`. `checkRelations` rejects broken columns; a package without them (older, building land) decodes as before.
`attachLensData` keeps the derived model (`rememberDerived`) and sets `relations` from `cityGraph(city)`;
`cityGraph(city)` (`core/src/lens-graph.ts`) builds once per package, in the node numbers of the package, from the
derived model (`cityGraphFrom`), else from the columns (`cityGraphFromColumns`, `core/src/lens-relations.ts`): incoming
relations as CSR (`inStart`, `inFrom`, `inBits`, `inLocations`), the outermost type of a nested one, the city and the
holder (district or city) of a building, and the relations between cities with their `flow`. Without either both
lenses say "relations not known in this package". At 100,000 types the columns add about 4.2 MB (+25 %).

`impactOf(city, select, { kinds })` (`core/src/lens-impact.ts`): the types that depend on the selection (types, and all
types below a selected district, city or region), by breadth-first search over incoming relations. `kinds` are those of
`Focus.kinds`; direction and depth of the focus do not apply (the stages are the depth). Per node: `stage` 1 (direct),
2, 3 (distance 3 or more), `IMPACT_SELECTED` (255) or 0; `distance`; `certainDistance` (over certain relations only, 0
when only uncertain ones reach it) and `certainVia` (the next type of the certain way the search took, -1 for none);
`bits` (`ImpactBit.Uncertain`: reached only through uncertain relations, `NearerUncertain`: certainly reached, but
nearer only through an uncertain one, `Test`: in a test project, `Generated`); `emphasis` for the dusk. Counts in all,
per city and per district (types outside test projects per stage, types in test projects apart, uncertain,
`nearerUncertain`, generated); `share` of the types outside tests and
outside the selection; `wide` from `WIDE_SHARE` (25 %) and `WIDE_MIN` (100 types) on: stage 3 recedes, the words lead
with stages 1 and 2; `carriers`: the direct dependents with the largest fan-in. Always an approximation
(`IMPACT_LIMITS`): type relations, not members; uncertain relations count but are marked; only the types of the
solution; types in test projects counted by their project. `impactLegend`, `impactRows` (nearest first, `which`,
`limit`), `impactNearerRows` (the first `NearerUncertain` dependents in the order of `impactRows` and their total; it
sorts only those, the card names 3, `look` 5), `impactSummaryText` ("41 types in 4 cities, 9 types in test projects";
under chosen kinds an empty result reads "no dependent types found over inherit"), `impactStagesText`, `impactWayText`
("Direct use possible (through an uncertain relation). A dependency is established in 2 steps (via B).", the types in
between only from `impactCertainWay`, the way that was found), `impactTestsText` and `impactTestsOutsideText` are the
same for the window and `look`. `impactTestTypes(city, r, tests)` keeps two things apart: the dependents in test
projects the kinds followed reach, split into the classes of test methods the provider maps to the selection
(`testType` and `testMethod` of `testedBy` on the selected types and their members) and the rest (fixtures, fakes,
helpers, unmapped tests), which follow the kinds as counts, highlights and lists do; and what the provider maps at all
(`known`), with the mapped classes the kinds do not reach (`outside`: "The provider maps MixerTests.Mixes() to the
selection; the test class lies outside the current filter (use)"). A test method is named only where its member ID is
the key of its class and one more name (`testMethodOf`, overloads apart by their parameters), its class otherwise.
The classes come from `testedByTypes` where the model carries it (`impactMappedTests`): every mapped class is then
named, with its count ("5 test methods of MixerTests", "at least 3" where the type and a member both name the class and
one of them lists fewer), and "the model lists only some of the mapped tests" stays only for tests whose class a capped
class list leaves out; without it, for every test beyond the capped `testedBy`. `known` counts by class, as the provider
does. Without `analyses.testedBy` the texts say the model does not tell, never that the provider maps nothing.

`architectureOf(city)` (`core/src/lens-architecture.ts`), once per package: cycles (strongly connected components of
two or more) of types (nested types count as their outermost type; types outside tests and generated code), of
districts inside one city, and of cities (from the dependency rank of `deriveModel`, the same verdict as
`CrossingFlag.Cycle` and `CrossingFlag.Against`). Per cycle: members, relations, weight (code locations), the closing
relations weakest first (at most `CUTS_KEPT`, after Eades, Lin and Smyth; for a city cycle with a direction the
relations against the flow), `cutCount`, `cutWeight`, `clear` (the closing relations carry at most
`COUNTER_FLOW_LIMIT` of the weight), `closedByUncertain`, the test projects of a city cycle. Apart: `viaTests`, cycles
that need a test type or generated code (`widens`: a cycle above grows through it). `cityAgainst`: relations between
cities against the flow. `layers`: type relations from a lower to a higher layer in the legend order of the lens
Layers (Domain and Infrastructure at equal rank have no direction), with counts by origin (certain, derived by the
provider, derived from names) and examples; `inversions`: canonical layers in reverse order. Per node `bits`
(`ArchitectureBit`) and `emphasis`; `byCity`. `typeCycleSizes(city)` gives the size of the type cycle per node
without the rest.

In a worker: `architectureInput(city)` (a narrow copy of the city), `architectureOfInput(input)` (the same findings
and `cycleSizes` from the relation columns), `rememberArchitecture(city, computed)`, `architectureKnown(city)`. The
server computes the findings in the model worker for models it holds; `show` and `look` in the lens Architecture wait
for them at most 5 s, else the main thread computes them.

### Lens Path and city gates (on demand)

Computed on demand in core from the package columns and the type relations of `cityGraph`; nothing new in the package.
The lens lives in `core/src/lens-path.ts`, which gives every name; its parts are `lens-path-types.ts`, `-graph.ts`,
`-search.ts`, `-ways.ts`, `-from-gates.ts`, `-onward.ts` and `-text.ts`. `core/test/lens-path-fingerprint.test.ts` pins
the answers byte for byte; a change on purpose rewrites `fixtures/lens-path-fingerprint.json` with
`CODECIVITAS_FINGERPRINT=write`.

`gatesOf(city)` (`core/src/lens-gates.ts`) gives, per city, the starts with kind and source. Kinds `entry`, `request`,
`message`, `background`, `page`, `framework` are gates; `publicApi`, `declared` and `generated` are other roots (they
count for "why is it used?" but are not drawn). Sources in this order: the analysis of use, then the role (certain or
from the provider), then the name; cities the analysis did not judge fall back to roles and names. Handlers and
background services by role or name count only with a fan-in of at most 2 (`GATE_FAN_IN_MAX`); abstract, nested and
generated types and interfaces are never gates by role or name. Tests are starts of their own, never gates. Gates are
read only from package columns, so a decoded package has them too.

`pathOf(city, select, mode, { kinds })` (`core/src/lens-path.ts`): `between` gives up to three ways from the first to
the second selected type, the count of equally short ones, `back` (the way the other round) when there is none, and
`around` when a hub was avoided; `gate` gives the nearest gates, roots and tests and how many gates reach the type
(the answer to "why is it used?"); `onward` gives stages, share, `wide` (the rule of the lens Impact), the strongest
chain (at most 8) and the direct neighbours (at most 6). A selected district or city stands for all its types. Each
way lists stations; each station carries node, city, holder and the step (kind including `dispatch`, from a base to
an implementation, never up and then down; kinds; locations; uncertain). Ways are ranked by fewest steps, then by
score: call 0, inject and event 1, inherit 2, use 3, uncertain +6; stations cost as hub 6, gate 4, test 8, generated
4, much used up to 2. A hub (fan-in at least max(30, 2 % of the production types), fan-out at least 10) is avoided
when the way round it is at most one step longer (`DETOUR_MAX`). Always an approximation over type relations.
`pathSummaryText`, `stationNumbers` and `pathTour(city, way)` (a generated tour, one station per step) serve the
window and `look`.

A way passes every type once: where a shorter walk comes back to a type, the search splits (at most `PATH_VARIANTS` =
64 variants, depth first). `limited` is true when that limit or the step budget was reached: a shorter or better way
may exist, and "no way" means none was found within the limit. `equal` counts the distinct sequences of types of the
shortest length, exactly up to about 50,000 steps (`COUNT_STEPS`), beyond that walks. A tour holds at most 30
stations: a longer way keeps the first 29 and the last, and says which are left out. Gates count and list types by
ways that pass every type once; `reached` is an upper bound where a gate could not be decided. The lens Architecture
reads the provider's layer names through `canonicalLayer` (as the legend does); roles alone are no layers.

### Lens Path in the window

The window computes the answer itself (`pathOf` over the relations of the package) and reports `path` in
`ViewCapabilities.lenses`. `scene.path` is the question (absent: the one the selection implies); the way in front and
the station of a walk are settings of the view, not of the scene. "Walk this path" is a tour the window plays itself
from `pathTour`: tour ids from 1,000,000,000, no `scene.ack` for its stations, controls stay in the window, a user or
agent action pauses it, a tour of the server replaces it. Bookmarks carry `path`. Renderer additions:
`RenderArc.pattern: "dotted"` (dispatch), `ArcLabel.at` (a sign on the ground), `setLabelKeepOut` (parts of the window
over the city where no label goes); a label that would reach over the edge of the view is left out.

### Copy as diagram (core and view)

`core/src/mermaid.ts` (additive, no DOM) turns a part of the city into a Mermaid `flowchart LR`:
`neighbourhoodDiagram(city, select, {kinds, maxNodes})` (the selected types, districts or cities with their direct
neighbours, both directions; relations between two neighbours are left out; an empty selection or the land gives
`projectsDiagram`), `wayDiagram(city, way)` (a way of the lens Path; arrows follow the way, `dispatch` from an
interface or base type to its implementation) and `mermaidFlowchart(diagram)`. All read the relations through
`cityGraph`; without them the builders return null. Arrows point from the dependant to its dependency, dotted when
every relation behind them is uncertain, labelled with the kinds. Boxes (`subgraph`) by project and namespace; a box
holding only one other box becomes one. IDs `n_<name>`: ASCII, unique, never a keyword, the same for the same input.
Labels are quoted; the characters `" # & < > | [ ] { } ( ) : ;` and the backtick are written as Mermaid entity codes.
`MERMAID_LIMITS`: 40 nodes (the strongest types stay themselves, the rest is drawn together by namespace, then
project, and only then left out as "… n more types"; a long way keeps its ends around "… n more stations") and 100
arrows (the weakest go, counted in a comment). The window copies the result in a Markdown block fenced as `mermaid`:
*Copy as diagram* on the card and in the search (Ctrl+K); under the lens Path the way in front. The note comes after
`navigator.clipboard.writeText` is fulfilled; a refusal says that it could not copy. Nothing goes to the server.

### Git trust

Before the first Git call the server reads the repository's `.git` (folder, file or link), `commondir`, `config` and
`config.worktree` with every `include`/`includeIf` (any condition, 10 deep) and `objects/info/alternates`, without
Git (`server/src/git-trust.ts`). Git is not called for that repository when one of them names a program Git could
start on `status`, `diff`, `log`, `ls-tree` or a lazy fetch (`filter.*.clean|smudge|process`,
`diff.*.command|textconv`, `diff.external`, `core.fsmonitor` with a program, `core.sshCommand`, `core.gitProxy`,
`core.askPass`, `credential.helper`, `credential.*.helper`, `remote.*.uploadpack|receivepack|proxy|vcs`,
`uploadpack.*`; the values Git LFS writes are allowed), names a network path (`//host`, `\\host`) Git would read, or
cannot be read with certainty. Global and system configuration are trusted, also where `GIT_CONFIG_GLOBAL` and
`GIT_CONFIG_SYSTEM` point; every other `GIT_*` variable of the environment is left out of every call (`gitEnv`), so
Git reads the repository that was checked (`GIT_DIR` is not followed). A `.git` folder counts only when Git takes it
(a valid `HEAD`, `objects`, `refs`); no Git without a `.git` found, and none when Git reads another repository than
the one checked (`unreadable`). Every file the check read or looked for is looked at again before each Git call (a
stat each) and read again when it changed: once it names a program or a network path, Git is not called any more
until the solution is opened again; a `.git` that came or went opens the repository anew. Alternates are C-unquoted
and followed all (at most 64); `diff.orderFile` is a path; includes with `~user/` or `%(prefix)` are `unreadable`. Every call runs with `GIT_NO_LAZY_FETCH=1`; a partial clone's history is read with
`--no-renames`, and a diff without its blob counts the whole file. A refusal is `GitRefusal` (`core/src/construction.ts`:
`kind` `program` | `network` | `unreadable`, `setting` such as `filter.x.clean`, `include.path`, `.git (gitdir)`),
carried by `ConstructionInfo.refused` (with `since: "load"`, buildings follow file times) and `ChurnInfo.refused`
(`reason: "refused"`); `gitRefusalText(refused)` gives the sentence `look` uses.

### Lenses on real solutions

Additive; measured on a small console solution with top-level statements and on a large solution of 5,089 types.

- **Roots without a node.** `CityUsageInfo.unplaced` (optional, `Record<string, number>`): roots of the analysis that
  no type or member carries, per kind; `entryPoint` counts files of top-level statements. `GatesResult.topLevel`
  `{ files, entered }` or null: `entered` are the types the top-level statements most likely start (used, no incoming
  relation from production code, not nested, not in tests, not generated); `GateResult.entered` (`StartWay[]`, kind
  `entry`, start null), `enteredSelf` and `reached.entered` carry the ways from there. Texts always say "most likely".
- **Views and types named in markup.** `usageWhy` bit 8 (`ROOT_WITH_MARKUP_FILE`) on a root of kind `markup` whose
  type has a code-behind file (`.xaml.cs`, `.axaml.cs`, `.razor.cs`, `.cshtml.cs`); `rootKindOf` reads the low byte.
  Such a root is a gate of kind `page`, worded "view" (the class of a markup file: a page, window, user control or
  component). Every other markup root is the new `StartKind` `markup` (a root, not a gate: "type named in markup").
  `ROOT_KINDS_ONLY = ["markup", "publicApi", "declared", "generated"]`.
- **Layers.** Types in test projects have no layer, even when the model gives one, and take no part in the order.
- **Architecture.** Between two projects only a relation against the project reference counts against the layers;
  two names of one canonical layer (UI and Presentation) and Infrastructure against Application or Domain have no
  direction. A breach inside one namespace where at least one layer is inferred is counted apart as
  `ArchitectureResult.layerUnsure` `{ relations, types, examples }`; `layerSkipped` `{ alongReference, sameLayer }`
  says what was not counted and why.
- **Rankings.** `ComplexityRating.testCounts`, `HotspotRating.hotTests`; `RankingOptions { tests?: boolean }` on
  `complexityRanking`, `hottestGroups`, `hotspotRanking`, `churnRanking`, `hottestHotspotGroups`: `look` and `show`
  rank without tests and count them apart ("N of them in test projects"); the colour of a building does not change.
  Ties are broken by label, so `show` and `look` name the same type.
- **Shares.** `shareText(share, base)`: "53 % of the 2,743 types outside tests" (Impact wide, Path onward;
  `OnwardResult.solution`).
- **Proposals.** `RenamePreview.ownPlaces`, `nestedPlaces`, `nestedTypes`; `ProposalTotals.renameNestedPlaces`,
  `movedNested` (optional): "702 places refer to it and 2,300 to its 47 nested types"; "65 types (64 nested) moved".
  `places` stays the total.
- **Helpers for the server** (not yet called there): `SummaryOptions.city` (`CityChangeCounts`, the first sentence
  counts as the lens Changes), `typeChangesText(TypeChanges)` ("2 members added, 1 removed; lines 40 → 52"),
  `ConstructionPart.inserted` `[after, count][]` (optional) and `constructionLinesText(parts, max)` ("9 lines inserted
  after line 42").

### Lens Hotspots (on demand)

Nothing new in the city package; the history reaches the view as its own message. `CityChurn`
(`core/src/lens-hotspots.ts`) holds per node `changes` (u16; `CHURN_UNKNOWN` = 0xffff for not known), `authors` (u8, a
count only; names and addresses are never stored or sent), `lastDay` (u16, days since the Unix epoch, 0 for none) and
`bits` (`ChurnBit`: Shared 1, the commits of a file shared by several types split by lines, estimated; Partial 2, a
partial type counted once per commit; OnlySweeping 4; Frequent 8, a file in at least 30 % of the counted commits and
at least 10; NotCommitted 16; GeneratedFile 32). `info` (`ChurnInfo`) carries state (`none` with a `reason` of `off`,
`no-solution`, `no-git`, `no-repository`, `no-commit`, `failed` or `refused` with `refused: GitRefusal`, see "Git trust"; `pending`; `ready`), the window (`windowDays`,
`from`, `oldest`, `head`, `headAt`), `commits`, `counted`, `sweeping`, `sweepFrom`, up to three `sweepingExamples`
(commit, at, files, first), `moves`, `other`, `limited`, `maxCommits`, `shallow`, `authors`, `files` (known, changed,
notCommitted, generated) and up to five `frequent` files.

Counted are non-merge commits in the 365 days before HEAD (author time, at most 10,000) that change at least one
source file. Not counted: the first commit with more than one source file, commits that change at least
`sweepThreshold(files)` = max(20, min(500, ⌈25 %⌉)) source files, commits that only move files (renames are
followed), commits without source files, deletions, and files generated by name (`isGeneratedFile`).

`rateChurn(city, churn)` rates changes on the fixed scale 2/5/10/25 (`CHURN_BOUNDS`, words `CHURN_WORDS`) without a
relative fallback. `rateHotspots(city, churn, metric)` (metric from `HOTSPOT_METRICS` in `scene.ts`: `complexity`,
`cognitive`, `complexityMax`, `lines`; `lensMetricOf` defaults to `complexity`) gives the tier min(complexity tier,
change tier), `emphasis` (t + √(fc·fh))/5, counts, the 5×5 `matrix`, `hot` (high or above) and `topNode`. Types
without history or generated types stay out (`hotspotUnknownOf`). `hotspotRanking`, `churnRanking`, `hotspotGroups`,
`hottestHotspotGroups`, `hotspotLegend`, `churnLegend` and the `*Text` functions serve the window and `look`.
`encodeChurn`/`decodeChurn` turn `CityChurn` into dense base64 columns and back (`churnFits` checks the node count);
`columnToBase64` and `base64ToBytes` (`city.ts`) are the shared base64 helpers of dense messages.

### Streets by footprint and plazas

- **Layout result (no contract break):** `LAYOUT_METRIC` is `ccl-6`; plans of an older metric are laid anew once, with
  the order of the buildings in their districts carried over and the old plan copied first ("Plans of other layout rules"). The
  street between two buildings is `streetBetween(a, b)` = east yard of a + west yard of b (`STREETS` 7, 7, 8, 9, 10,
  12 m by footprint class, `yardBefore`/`yardAfter` in `layout/pack.ts`). `moveLot` checks this rule instead of
  `buildingGap`. `LAYOUT.buildingGap` is now the narrowest street (7); `districtGap` is 6.
- **CityPackage:** `plazas?: Float32Array`, four floats per plaza (x, z, width, depth; world). A free square in the
  middle of a district of tall buildings (at least 4 buildings of 22 m or more, at least a quarter of the district) on
  which no building stands; the view shows it as a park. Absent when there is none and in older layouts. Encoded as
  the optional column `plazas`; `checkCity` requires four numbers per plaza.
- **CityPlan:** `plazas?: number[]`, five numbers per plaza: index of the district in `ids`, then x, z, width, depth
  relative to its building field. Since ccl-6. Stays free as long as the district is carried forward. `followPlan`
  carries it with the node. `moveLot` answers `occupied` when the yard of the building touches the plaza; `freeLots`
  and `freeLotsIn` offer no lots there. A new lot that would cover a brownfield of the same footprint takes exactly
  that brownfield.

### Park kinds and details from close by (street and ground)

- **Park kinds (view only).** `Greens.style: Uint8Array` (one `ParkStyle` per green rectangle) is computed by
  `assignParkStyles(city, input)` in `render/park-kinds.ts`, pure and deterministic. It depends only on the city
  package: district forms, the `Flag.Test` flag and node ids. It is not stored in the city plan and not part of the
  core contract. The decor meta texture of the ground carries 4 bytes per rectangle (kind, state, style, spare). Park
  furniture (`render/park-furniture.ts`, `scatterFurniture`) is a still, non-pickable instance layer in cells, drawn
  near and from detail level 3. No change to core, the protocol or the `CityRenderer` interface.
- **Details from close by on buildings (view only).** The view draws a wall material per building form
  (`render/facade-detail.ts`, `WALL_MATERIAL_OF_FORM`): brick = house, glass raster = office, sheet metal = warehouse
  and factory, stone = town hall and customs gate, tiles = hospital, boards = shed, concrete = power plant, plaster =
  all other forms. It is derived from the column `form` of the city package; the package and the protocol are
  unchanged. The material changes only brightness and structure, never the colour of the project, and shows from
  about 0.12 m per pixel on every graphics level. Ornament (plinth, ground floor, roof details, window frames, glazing
  bars, curtains) is not on graphics level 1. Curtain tone and style follow from the ID of the type (FNV-1a, 5 bits)
  and are drawn by day only, so the night light of the windows keeps its meaning. Inside the view the third component
  of the per-instance form attribute carries "guessed" in bit 0 and this trim in bits 1 to 5.
  Three more materials: station = riveted steel frame, school = dark bands under the windows, post office = light
  pilasters between the windows (`WallMaterial` Steel 8, Bands 9, Pilasters 10). These three figures follow the window
  bays and storeys of the facade; they ride in the material table of the vertex shader (one more row `MAT_C`, a flat
  varying), with no new attribute and no new draw call. Still view only: the city package, the protocol and the
  `CityRenderer` interface are unchanged.
- **Details of street and ground from close by (view only).** Decoration that means nothing, fixed by the ids and the
  layout. Ground, painted by the shaders of the plates and of the green (`render/three/ground-shaders.ts`, thresholds
  in `render/street-detail.ts`): from about 0.12 m per pixel slabs on the pavement of a district, kerbstones where a
  district lies directly in a city and a row of setts where it lies inside a district, a grain in the asphalt, a
  herringbone on squares, and zebra crossings over the ring road beside every road, bridge and footbridge that leaves a
  city (`streetCrossings`; none at a ferry); from about 0.05 m per pixel blades of grass and small pale flowers in the
  lawn. Things (`render/street-furniture.ts`, models in `render/street-models.ts`, drawn by
  `render/three/street-furniture.ts`): lamps, benches, bins and bicycle stands at the edge of districts, bushes and
  hedges at the side and back walls of ordinary buildings, flower boxes under the windows of houses
  (`BuildingForm.House`); none before a front, on a lot or on any green (parks, meadows, squares, brownfields, hence on
  no special place). Graphics level 1 shows none of it, level 2 the ground alone, from level 3 on the things as well
  (`streetDetailAt`). Under a lens all of it steps back with the dusk and is gone in the dark. At night the glass of a
  lamp is lit, weakly and the same for every lamp, with a faint pool on the ground. Nothing of it is picked, labelled
  or in the legend. The city package, the protocol and `CityRenderer` are unchanged. Inside the view: bit 128 of the
  flags byte of a plate marks a district whose parent is a city, and the shared uniforms `uGroundDetail` (0 on level 1)
  and `uLawnHole` (the lot of the city next to the eye, under which the land draws no lawn) belong to it.

### Special places

A few places of the city are not types: they say what kind of project a city is. The rules live in core
(`core/src/special-places.ts`) and read nothing but the city package, so the window and `look` judge alike.

- **CityPackage (additive):** `projectKind?: Uint8Array`, one byte per node: for a city the kind of its project, 0
  for every other node. `ProjectKind` = `None` 0, `Benchmark` 1, `Sample` 2, `IntegrationTest` 3. Written by
  `buildCity` (`attachProjectKinds`) into every package with buildings, also when every value is 0: the presence of
  the column says that the layout knows special places. Encoded as the optional column `projectKind`; `checkCity`
  requires one value per node. **Why a column:** the kind follows from the packages and the name of a project and
  from `isTest`; the package does not carry the packages of a project, and the view and the server shall not judge
  differently. A package without the column (older, or building land) has no special places at all, also no market
  and no lighthouse, and loads as before. Layout, city plan and `LAYOUT_METRIC` are unchanged.
- **`projectKindOf(project)`**, the first that holds wins: *benchmark* (uses the package BenchmarkDotNet or NBomber
  or a sub-package; else the name has the word Benchmark(s) or Perf, or the words Performance Tests or Load Tests);
  *integration test* (`isTest` and the name has the words Integration Tests, or E2E, Acceptance or Functional);
  *sample* (not a test project, and a segment of the name other than the first is Sample(s), Demo, Example(s),
  Playground, Sandbox or Showcase; the first segment is the name of the solution).
- **`specialPlaces(city)` → `SpecialPlace[]`** (`{ kind, node, package?, count? }`), in the order of
  `SPECIAL_KINDS` = market, sportsField, university, circus, lighthouse:
  - *market:* the city most other cities depend on, with at least `SPECIAL.marketDependants` (3) dependants and
    clearly ahead of the next: `SPECIAL.marketLead` (a fifth) of the count of the next more, at least one more
    (24 against 20 is a market, 23 against 20 is none). Counted from `relations.cities` where the package carries
    them, else from `links` (`cityDependants`). No market where no project is clearly ahead.
  - *sportsField, university, circus:* cities of kind benchmark, integration test, sample. Of each kind the city with
    the most buildings, then by ID; one sports field, one university, up to `SPECIAL.circuses` (3) circuses. A city
    carries at most one place, the market first. Cities without buildings and cities that are not analysed carry
    none.
  - *lighthouse:* `node` -1, `package` = index into `abroad.packages`: the package most cities use, at least
    `SPECIAL.lighthouseUsers` (2); a package referenced only under a condition does not count. Needs the harbour.

  `specialSubject`, `specialReason`, `specialSign` and `SPECIAL_TEXT` give the English words ("sports field:
  Shop.Benchmarks is a benchmark or load-test project"); the view has them in both languages (`ui/special-text.ts`).
  `specialId(city, place)` names a place across the wire: its kind and the ID of its city, for the lighthouse the
  name of its package ("circus:p:Shop.Demo", "lighthouse:Serilog").
- **ViewState (additive):** `specialPlaces?: string[]`, the places the window draws, each as `specialId`. **Why:**
  the rules say which city may carry a place, but only the window knows whether a meadow had room for it; without
  the field `look` could point at a circus that is not there. The window sends it with every state when the rules
  give a place (an empty list where it draws none) and reports a new city that draws other places at once, if it
  leads. Absent where the rules give none and from older views. The server keeps at most 16 names
  (`readViewState`).
- **ViewState (additive, 2026-12-02):** `specialHidden?: string[]`, of the places the window draws those it does not
  show right now because the view hides or dims their city (a lens, a filter, a focus); a place follows its city, the
  lighthouse has none. **Why:** `look` called a market "on the map" while a focus had dimmed its city away. The
  window reports a change after its states changed, once per turn of the event loop, if it leads and is connected.
  Absent while every drawn place shows, and from older views; at most 16 names. `look` then says "Out of sight for
  now, the view hides or dims its city: …"; names of places the window does not draw are ignored.
- **`look`** (`server/src/special-look.ts`) adds one line when the city has a special place: "Special places on the
  map: market (7 projects depend on Shop.Core, more than on any other); … lighthouse at the harbour (3 projects use
  Serilog, more than any other package). They are not types: …". Where the leading window draws fewer places than
  the rules give, the line goes on: "Not on the map, its city has no meadow large enough: circus (Shop.Demo is a
  sample or demo project)."; where it draws none: "Special places: none on the map, …". Without a window, from an
  older view, and where the window names a place the rules do not know (it shows another state of the city), the
  line names the places of the rules.
- **View, pure** (`render/special-places.ts`, `render/special-models.ts`, `render/special-marks.ts`):
  `specialSceneOf(city)` → `{ sites, paint, solid, beams, bounds }`. A place lies on the largest meadow of its city
  (`greensOf`), in its middle; nothing is moved and the layout does not grow. The full form down to `MIN_FULL`
  (0.72) of its size, below that the smallest form (only the pitch, the tent, the hall). No model stands above the
  tallest landmark of the land (`landmarkHeight`); it is made smaller instead. Only where the landmarks themselves
  are lower than a storey, a place stands `CAP_FLOOR` (3 m) high, or it could not be told. The lighthouse, a tower
  in bands of red and white, stands on the head of a mole (`MOLE`) off the harbour, in line with the lot of its
  package. `specialMarks`/`drawSpecialPlaces` draw the signs of the 2D map and the mini map.
- **The meadow of a place is no park** (`render/special-meadows.ts`, pure): `specialMeadows(city, rectangles)` marks
  the largest meadow of every city the rules give a place. `greensOf` hands it to `assignParkStyles` as
  `ParkInput.reserved` (additive): such a meadow is never the city park and has no kind of park, the city
  park of its city is the next largest green. `treeGreens` keeps trees and park furniture off a meadow that carries
  a place (`furnitureOfGreen` gives nothing for a green without a size). **Why:** the city park (see "Park kinds") is the
  largest green of a city, the very meadow a place stands on; a pond, paths and benches would lie in the pitch.
  One thing may share that meadow: the car park of a market city (see "Car parks and traffic"). How a place stands
  on its meadow is `standOnMeadow` in `render/special-meadows.ts`, so the green can ask before it is finished.
- **Renderer (additive):** `LandFeature` gains `{ kind: "special"; index }` (index into `specialPlaces(city)`).
  `pickFeature` returns it where the pointer meets a place and no building stands in front; `pick`, `pickSlab`,
  hover, selection and the search never return a special place. The view asks for it everywhere, not only over the
  land. A place follows its city: where a lens dims or hides the city, the place and its sign on the maps are gone,
  and while a lens asks (dusk) it steps back. `RendererStats.special?: { places, triangles }` as drawn at the level
  in force (level 1 draws the plain forms only). The 3D layer is one painted mesh on the ground, one mesh of what
  stands and, at night, the two beams of the lighthouse: three draw calls at most.
- **Window:** the sign under the pointer is `landHover` ("Zirkus: Shop.Demo ist ein Beispiel- oder Demo-Projekt"),
  a click shows `landCard` and selects the city (for the lighthouse: the cities that use the package). The key of
  the city gains a section with one line per kind the city shows (`specialKey`), in 3D and on the 2D map.
- **Sample:** `generateModel({ special: true })` (CLI `--special`) adds four projects with 58 types on top of
  `types`: `<Solution>.SharedKernel` (32 types, uses nothing; a few types of every other project use it, so it is
  clearly the project most others depend on), `<Solution>.Benchmarks` (BenchmarkDotNet), `<Solution>.Demo` and the
  test project `<Solution>.IntegrationTests`. The last three exercise the code that does something, not the
  contract projects. Default off: a model without it is byte for byte as before. `codecivitas --sample` and the
  online demo ask for it, so the sample city (2,058 types in 26 projects) shows a market, a sports field, a
  university, a circus and the lighthouse.

## From model to city

```
model → normalizeModel → deriveModel → layoutCity → { city, plan }        buildCity(model, { plan }) does all three
                              └→ queryArcs(derived, query) / overviewArcs(derived)
```

All of it lives in `core` (`normalize.ts`, `derive.ts`, `arcs.ts`, `layout/`), without DOM or Node APIs.
The layout (`layout/layout.ts` and its parts `layout/layout-*.ts`) is pinned byte for byte by
`core/test/layout-fingerprint.test.ts`; a deliberate change of the layout rewrites its hashes
(`CODECIVITAS_FINGERPRINT=write`).

In the server, `ModelStore` builds its symbol index (`index`) and its lookups of the model on first use and shares them
with the stores laid out again from it (`relaid`); the server builds the index a second after a new analysis. The
candidates of the planning (`server/survey.ts`) keep their part from the model alone per model. There is no cache of
the encoded city package: every open reads the model file, so a stale city cannot be shown.

- **Normalize**: flat typed columns with one shared string table. Rows with dangling references are skipped and counted.
- **Derive**: the hierarchy (namespace chains with a single child are merged), edges aggregated per district, city and
  project pair, the dependency rank of the projects, centrality (weighted PageRank on the dependency graph, test
  projects left out), landmarks (top 1.5 %, at least 3, at most 30), six size classes, the height cap (98th percentile).
- **Layout**: cities and regions south to north by rank inside their solution folder: the south edge of a city or
  region never lies south of that of one of lower rank (a band per rank where that packs about as well, otherwise the
  ranks share the land, `packRanks`); test projects apart, north of the others or east of them where that packs much
  better; the packing is chosen by area and nearness to the aspect 1.3 (`landAspect`). A region laid out fresh that is
  the whole of its zone is packed once more for the zone beside it (as wide as the others where the tests lie north of
  them), and keeps that shape where the land packs better and becomes no larger (`RankItem.refit`).
  A plan never takes this path. Only a fresh layout packs this
  way; a plan keeps every lot. Districts are alphabetical. Building fields start from deterministic
  alphabetical packing. When the city is laid out without a usable plan, taller buildings then take the more central
  lots among those of the same footprint. 6 m lie
  between buildings, and 15–25 % building land stays free per district. Deterministic and independent of the row order of the model.
  Landscape on the borders: a margin per child of the land and of regions, crossings laid last on the finished lots
  (`layout/landscape.ts`). Ways are found on a grid that counts the corners still to come, `straighten` runs in every
  group, and `shortcut` takes out corners where a way becomes no longer (also the roads abroad). With a plan, every way of
  the plan that still holds stays point for point; only the ways that no longer hold and the new ones are found as
  above, and they may share the tracks of the kept ones. Where the layout chooses with a plan how to
  make room (free land, a strip, a push, buildings that make room, growth to the east or north), it takes the cheapest
  by the lots that move and how far: a lot that moves d metres counts 1 + d / 150 (`moveCost`), so a region does not
  jump a hundred metres to spare a few buildings a few metres. A push to the south also moves the lots of the plan not
  placed yet that lie in its way, and a strip in the south lies straight below the lot where the group is wide enough,
  not at its western border; so does the last-resort strip for a lot of the plan.
- **Townscape** (`townscape.ts`): `classifyBuilding` gives every type its building form, strongest rule first: the
  kind where it is the whole story (interface, enum, delegate), a test project, the role of the model, the last word
  of the name, kind and modifiers, a project of the user interface, otherwise an office. A form from a name, an
  inferred role or the project is marked as a guess. `doorsFor` turns the visibility and the number of public
  members into doors. The layout writes both, the fan-in of every type and the main connections into the package.
  The name decides by its last two or three words, then by a topic before an agent word ("AuthorizationHandler",
  "RetryPolicy", "EmailService"), then by its last word. Records and structs never become a public service by their
  name. The lens Unused (stage 1) does not count a power plant, like a station or a town hall.
  How a form looks is the business of the view (`packages/view/README.md`, Townscape). What the package promises is
  only this: the form says what the type is for, `Trait.Doors` whether and how wide it is open to the street, and
  `Trait.Guessed` that the form is a guess. A view shows a guess with paler details and never by another shape, and
  it shows "public" where the form has something that opens: doors, the gates of a station or a fire station, the
  barrier of a customs gate. No form may rest on colour alone, and none uses the sign of a real authority or
  company (a hospital has an H, not a cross).
- **City plan** `codecivitas.plan/0.1` (`layout/plan.ts`): the lot of every node relative to its parent, plain JSON.
  Passed back into the next layout, it keeps every known lot: a new class takes building land (a class too large for
  every free lot gets a strip that moves nothing, or up to six buildings of the same field move aside for it when that
  moves fewer lots; it may also grow north where that moves fewer lots: the field and everything in it keep their
  place, the groups up the line grow north into free land (a street may narrow to half its width) and push what stands
  in their way north; the land never grows north), a removed class leaves a brownfield, nothing else moves. The server keeps the plan per model file in `<home>/plans/<name>-<hash>.plan.json`
  (the hash of `models/<file name>` for a model in `<home>/models/`, so a home that moves or is copied keeps its plans;
  of the absolute model path otherwise). A plan named the old way (hash of the absolute path, or of
  another home for the same solution) is taken over once: its resurvey backups and then the plan are copied byte for
  byte; the old files stay.
  and continues it after a restart; a file that is not a plan is ignored and replaced (after a copy, see below).
  The optional list `vacant` remembers the brownfields (district, x, z, side), so the next layout can tell them from
  land that was never built on and hand them to the view as `brownfields`. A plan without it has none.
- **Plans of other layout rules** (`layout/plan-carry.ts`, server `plans.ts`): a plan of another `metric` or another
  plan schema (`outdatedPlan`; an older or newer CodeCivitas) cannot be followed. `layoutCity` lays the city out fresh,
  then, where the old plan has buildings in the same district, lets the buildings of one footprint and one zoning place
  of each district trade their fresh lots so that each takes the lot nearest to where it stood, measured relative to
  the building field (`carryArrangement`: nearest pairs first, ties by plan order; groups above 512 in reading order),
  and lays out once more with that plan. Trades and moves among neighbours made by hand stay; a building moved by hand
  onto free land stands among its neighbours again (its spot was one of the old rules). The district is the namespace,
  never a choice; zoning, bookmarks, tours, to-dos and notes live outside the plan and stay. Same model and same plan
  give the same city. `LayoutReport.outdated?: { schema; metric; buildings; moved }` says so; with `moved` 0 the city is
  the fresh layout (`planUsed` false). A plan of now changes nothing (byte for byte as before).
  The server never replaces a plan file that holds no plan of now without a copy: `writePlan` and `writePlanText`
  read the head of the file (`planFileRules`: schema and metric are its first fields; a file whose head names neither
  is read whole) and copy it byte for byte to `<home>/plans/<name>-<hash>.before-new-rules.<time>.plan.json` (`time`
  as `2026-12-10T08-00-00Z`, `keepOldRulesPlan`); the last `OLD_RULES_PLANS_MAX` (3) copies per plan stay, the oldest
  go. When the copy fails, the plan is not written (it lasts for the run). The copy is announced once:
  `ModelStatus.resurvey.newRules?: NewRulesInfo { at; backup (file name); arranged?: true }` (absent `arranged`: the old
  plan could not be read, nothing of it was carried) for the model shown, for the rest of the run; each window says it
  once (`CityActions`, English and German), and the next `look` says it once with the full path of the copy.
- **Zoning** (`zoning.ts`, `layout/zoning-pack.ts`): `LayoutOptions.zoning?: LayoutZoning | null` (optional). The
  zoning of the solution: `types` (by type ID: `user` and `agent` building forms, `place`: "square" | "normal" |
  "edge") and `districts` (by district ID: "core" | "middle" | "edge"). Missing or empty: the layout is byte for byte
  what it was without it. The same model, plan and zoning give the same city. Order for the form: a fact of the kind
  or the test project (interface, enum, delegate, test) > user > a role the model states (`fact`, `explicit`) > agent
  > rules. A form from the user is no guess; a form from the agent is (`Trait.Guessed`). `FormResult.by` gains "user"
  and "agent". Places are reached by trading lots of the same footprint only. Rings place districts around a middle
  (`LayoutZoning.ringForm`, default `"around"`): the innermost ring present is a block in the middle, and each
  outer ring keeps out of the bounding box of the rings inside it; `"bands"` gives the older substitute form (core
  north, edge south). A district without a ring counts as the middle. The plan lists the rings it followed
  (`CityPlan.rings?: number[]`, pairs of node index and ring 0 core, 1 middle, 2 edge; left out while there are none;
  carried by `followPlan`). A group whose districts have other rings than listed is laid out once again; one whose
  rings are as listed keeps its lots however it grows. Without rings the plan has no list and the city is byte for
  byte what it was; `LAYOUT_METRIC` did not change. A class too large for every free lot gets, besides the strip in
  the south and buildings that make room, a strip in the east where its district widens: the groups around it widen
  on free land, and lighter districts beside the field move to free land in their parent; the cheapest of these is
  taken (lots moved, by the plan). Lighter siblings give way at every level up the line, and a strip in the north is
  the fourth choice; `packAround` gives the same result faster. A district or city carried forward from a plan whose child comes out smaller than
  planned (laid out again: rings, a full field) fits its content to its children, keeping its north-western corner; a
  city keeps its building land in the south (`cityReserve`). Regions and the land never shrink, and nothing shrinks
  without such a child. The server keeps the
  zoning per solution in `<home>/zoning/<name>-<hash>.json` (`codecivitas.zoning/0.1`); per field the user wins, an
  agent writes only its own layer. A repository may bring a zoning in `.codecivitas/zoning.json` (see "Zoning from the
  repository").
- **Zoning entry, agent layer: `keep`.** `keep: true` on a type, never together with `form`: the agent looked
  and the form of the rules stays. It changes nothing in the city and marks the type as planned. Writing a form
  removes `keep`; clearing `form` removes it too. Files without `keep` read as before.
- **Lost entries.** An entry may carry `lost: true`: the comparison of two analyses saw its type go without a
  sure successor; the entry stays but is not found again by name. The mark goes as soon as a model has the ID again.
- **Following renames.** `followPlan(plan, succession)` (`layout/plan.ts`) gives the plan of the old model in
  the IDs of the new one (`succession` is `comparisonIndex(c)`), so a renamed type keeps its lot and a moved one gets
  a lot in its new district. An entry already under the new ID gives way and leaves a brownfield. It returns the plan
  passed in when no ID changes. Groups follow when the succession has `groupAfterOf`: a renamed namespace, project or
  solution folder keeps its lot and its buildings keep theirs; a region keeps its margin. Regions (`~r:…`) that follow
  are counted apart ("1 region"). A renamed solution folder alone changes no type ID; the server compares before the
  layout when a type ID or a solution folder went (`idsVanished`). Where an ID would be there twice the node that followed wins; a group
  that gives way leaves with its subtree.
- **Moving to a free lot.** `moveLot(plan, id, x, z)`: `x`, `z` the corner of the new lot in world metres (as
  `lot`), the footprint stays. Refusals (`MoveRefusal`): `unknown`, `not-buildings`, `same`, `outside` (not on the
  building field of its district), `other-district` (the middle lies on the field of another district), `occupied`
  (another footprint there, or closer than `LAYOUT.buildingGap` to a building). Onto a building of the same footprint
  it is `swapLots`. A brownfield it covers leaves `vacant`. `freeLots(plan, id, max = 200)`: the building field and own
  lot in world metres and free squares of its footprint that keep the street to everything and to each other,
  brownfields first, then by distance.
- **Choosable forms and swaps.** `ZONING_FORM_KEYS` (core) are the forms a user or an agent can choose;
  `swapLots(plan, a, b)` (`layout/plan.ts`) lets two buildings of one district and footprint trade lots and returns
  the new plan or a `SwapRefusal` (`unknown`, `same`, `not-buildings`, `other-district`, `other-footprint`).
- **Site stage**: `layoutSite({ source, projects }, { plan })` gives the `site` package from the project list alone.
  With the plan of an earlier layout, regions and cities appear at their known place and size.
- **Arcs on demand**: `queryArcs` answers an `ArcQuery` from memory. Far ends collapse to their district or city
  (`collapse`); an arc end inside the focus is reported as the focus node. `groups` in the answer lists every
  collapsed end with the number of distinct types behind it.

`sampleCity()` in `@codecivitas/sample` runs a generated model through this pipeline. `naiveCity()` is the earlier
stand-in and is kept only as a simple reference.

```
node packages/sample/dist/bench.js            # timings for the presets S, M and L
node packages/core/scripts/build-phases.mjs [--preset S|M|L] [--runs n] [--base <dist>]
                                              # each phase (median, p10..p90); --base runs an older core/dist
                                              # interleaved for an A/B comparison
```

## View protocol

Every message of the protocol, with its purpose in one line. The types are `ServerMessage` and `ViewMessage` in
`core/src/protocol.ts`; the sections below give the details. A view must work without every message that an older
server does not send, and an older server drops a request it does not know.

Server → view:

| Message | Purpose |
|---|---|
| `hello` | Answer to the view's `hello`: protocol, server version, the view's `viewId` and generation, the agent connected over MCP, whether `agent.activity` and `files` are sent. |
| `model.status` | The state of the model and the analysis (`ModelStatus`): loading, freshness, planning, start check, layer direction and more. |
| `city` | The city package to draw, after every new model or layout; `follow` pairs old and new IDs after renames. |
| `scene` (with `seq`) | A scene to apply, from the agent (`llm`), a tour station (`tour`) or the server (`server`); the view confirms it with `scene.ack`. |
| `views.lead` | Which view leads now; the others follow. |
| `arcs` | Answer to `arcs.request`: the relations of a focus as arcs, `truncated` when there were more. |
| `details` | Answer to `details.request`: exact figures of a type for the selection card (`TypeDetails`). |
| `source` | Answer to `source.request`: the source text of a type for the code panel. |
| `source.changes` | The changed lines of that text, after `source`, when the request asked for them and Git can compare. |
| `source.draft` | Answer to `source.edit`: the file text and its revision for the editor of the window. |
| `source.saved` | Answer to `source.save`: the file was written. |
| `source.opened` | Answer to `source.openEditor`: the file was handed to the local editor. |
| `members` | Answer to `members.request`: members found by name. |
| `member.relations` | Answer to `member.relations.request`: callers and callees of a member. |
| `files` | Answer to `files.request`: the solution as folders and files, for the panel Structure. |
| `bookmarks` | All bookmarks of the open solution, after `hello` and on every change. |
| `orders` | Orders for the agent, local notes and the spelling of code notes, after `hello` and on every change. |
| `todos` | The to-do list of the open solution, after `hello` and on every change. |
| `understood` | The types the user marked as understood, after `hello`, with every new analysis and after every change. |
| `proposals` | The proposals of the open solution with their previews, after `hello` and on every change. |
| `agent` | The agent connected over MCP changed: its display name, or `null`. |
| `agent.activity` | The agent called a tool: a short sign of work, at most about once a second. |
| `zoning` | Answer to `zoning.get`, `zoning.set`, `zoning.reset`, `lots.swap` and `lots.move` in the build mode: the zoning now and before. |
| `lots` | Answer to `lots.free`: the free lots a building could move to in its district. |
| `changes` | What changed per building since the previous analysis (lens Changes); `pending` while the server compares. |
| `construction` | Buildings under construction: types whose files changed since the last commit. |
| `codeSigns` | `[Obsolete]` and task comments per type, for the small marks on the signs of the buildings. |
| `churn` | How often the files of each building changed in Git, for the lens Hotspots. |
| `chronicle` | The city chronicle: what changed since the user's last visit. |
| `resurveyed` | Answer to `resurvey` and `resurveyUndo`: how many buildings moved. |
| `reanalyze.queued` | Answer to `reanalyze` while an analysis runs or a city is built: the new analysis follows when that ends. |
| `codeFacts` | Answer to `codeFacts.request`: the data of the lenses Domain, Security and Health. |
| `domainRules` | Answer to `domainRules.preview` and `domainRules.write`. |
| `layerRules` | Answer to `layerRules.preview` and `layerRules.write`. |
| `live` | The state of the provider's runtime calls: what can be asked, what runs, what came last. |
| `live.answer` | Answer to a `live.*` request. |
| `coverage` | Measured test coverage per type, once known and whenever its file changes. |
| `trail` | The agent's trail: what the agents read, what they read last, and where the trail comes from. |
| `timeline` | The agent's timeline: each tool call of AICB and of the agent itself, what runs now and what happened, newest first; `null` while no trail folder is watched. |
| `tour` | The tour running now, with its stations and state, after `hello` and on every change; `null` without one. |
| `tours` | The saved tours of the solution, the files that cannot play and the built-in tours. |
| `tour.saved` | Answer to `tour.save`: the file the tour was written to. |
| `error` | A refusal or failure, with a `code`, a message and the `requestId` of the request when there was one; optionally `reason` and `values`, so the view can say it in its own language (see "Reasons of a refusal"). |

View → server:

| Message | Purpose |
|---|---|
| `hello` | First message on every connection: protocol, the view's capabilities, and `resumeViewId` after a drop. |
| `scene.ack` | The view applied a scene (`seq`), with a report of what it shows. |
| `state` | The view's own scene changed by the user (selection, lens, camera and more), with the time of the last input. |
| `arcs.request` | Asks for the relations of a focus (`arcs`). |
| `details.request` | Asks for the figures of a type (`details`). |
| `source.request` | Asks for the source text of a type or member (`source`, optionally `source.changes`). |
| `source.edit` | Asks for a file to edit in the window (`source.draft`). |
| `source.save` | Writes an edited file, checked against its revision (`source.saved`). |
| `source.openEditor` | Opens a file at a line in a local editor (`source.opened`). |
| `members.request` | Finds members by name (`members`). |
| `member.relations.request` | Asks for the callers and callees of a member (`member.relations`). |
| `files.request` | Asks for the solution as folders and files (`files`). |
| `bookmark.save`, `bookmark.delete` | Saves, renames or deletes a bookmark. |
| `order.create`, `order.withdraw` | Makes an order for the agent (add or remove a code note), or takes it back. |
| `note.save`, `note.delete` | Keeps or deletes a local note. |
| `todo.save`, `todo.done`, `todo.delete` | Puts a type on the to-do list or changes an entry, ticks it off, deletes it. |
| `understood.set`, `understood.undo` | Marks a type as understood or takes the mark away; takes the last such change back. Only from a window in a browser. |
| `zoning.get`, `zoning.set`, `zoning.reset` | Reads and writes the user's zoning in the build mode, or resets it to the rules (`zoning`). |
| `lots.swap`, `lots.move`, `lots.free` | Swaps two lots, moves a building to a free lot, asks for the free lots (`zoning`, `lots`). |
| `proposal.create`, `proposal.order`, `proposal.withdraw`, `proposal.remove`, `proposal.refresh` | Makes a draft proposal, turns it into an order for the agent, takes it back, clears it, previews the drafts again (`proposals`). |
| `tour.control` | The tour bar: start, next, back, go to a station, pause, resume, stop; `auto` when a station's text is done (`tour`). |
| `tour.question` | A question of the user at the current station; the tour pauses and the agent gets it in `look`. |
| `tour.edit` | The user edits the current tour in the window (`tour`). |
| `tour.save` | The user saves the current tour to a file (`tour.saved`). |
| `reanalyze` | The user asks for a new analysis now. |
| `startCheck.later`, `startCheck.ask` | The start check: close the prompt for this start, or ask the agent for the model or the city plan. |
| `resurvey`, `resurveyUndo` | Lays the city out anew, or puts the plan before back (`resurveyed`). |
| `layerStyle` | Sets the layer direction of the solution (answered with `model.status`). |
| `scenery` | Sets the landscape of the solution (answered with `model.status`). |
| `fold` | Folds the pure data types of the land into the building of their file, or gives each a building of its own (answered with `model.status` and a new `city`). |
| `codeFacts.request` | Asks for the data of the lenses Domain, Security and Health (`codeFacts`). |
| `domainRules.preview`, `domainRules.write` | Shows or writes the domain map from the user's picks (`domainRules`). |
| `layerRules.preview`, `layerRules.write` | Shows or writes the layer rules from the user's picks (`layerRules`). |
| `exportParts` | Turns the parts of the model written only on request on or off, and analyses again when needed. |
| `coverage.use` | Names the coverage file, or goes back to looking for one (`coverage`). |
| `live.explain`, `live.usages`, `live.review`, `live.evaluate`, `live.diagnostics`, `live.afterSave`, `live.cancel` | Runtime calls of the provider on the user's click, the diagnostics after a save, and ending a call (`live.answer`, `live`). |

- **Build mode.** `zoning.get { requestId, id }` answers `zoning` with the `ZoningInfo` of a type or district:
  `kind`, both layers (`user`, `agent` with `keep?` and `agent?`), `rule` (key of the form the rules give a type) and
  `fixed` (why no form can be chosen: the kind or the test project decides). `zoning.set { requestId, changes,
  restore? }` writes the user's layer: each `ZoningUserChange` names a target by ID and sets `form`, `place`, `ring`,
  `reason` or takes fields away with `clear`. All changes or none (at most 5,000): IDs only, forms of
  `ZONING_FORM_KEYS` only (not framework, kiosk, school: facts of the code), no form for a type whose kind or test
  project decides it, a ring for districts only. `restore: true` puts back a state an earlier answer named (undo,
  redo) and also takes entries whose target is gone. `zoning.reset { requestId, agent? }` takes away everything the user set;
  the suggestions of agents stay. With `agent: true` they go too and the rules decide everywhere. Only entries of types
  and districts the model has are touched. The answer names both layers before, so undo brings both back:
  `zoning.set { requestId, changes, restore: true, agents? }`, where `agents` (`ZoningAgentRestore[]`: `target`,
  `layer?`) puts the agents' layers back as an earlier answer named them, in the same step (only with `restore`;
  `changes` may then be empty; at most 5,000 per message). A view sends a large undo in several such messages. The answer `zoning { requestId, entries, before? }` names the zoning after and
  before, so the window can undo exactly. A refusal is `error` with the requestId and code `bad-zoning`. The city
  follows as `city` about 50 ms later, laid out from the model in memory.
- **Swap of lots.** `lots.swap { requestId, a, b, restore? }`: two buildings of the same district and the same
  footprint trade lots in the city plan (`swapLots` in `layout/plan.ts`); later layouts keep it like any planned lot.
  Refused with `other-district` across a district border (moving a class to another namespace is a work order for the
  agent) and with `bad-swap` for other footprints. A building the zoning puts at the square or the edge is
  set to normal in the user's layer in the same step, so it stays where the swap puts it. The answer `zoning` carries
  `swapped: [a, b]` and names those targets in `before` and `entries`. Undo is the same swap again with `restore` (the
  user's layer of those targets as `before` named it, `ZoningUserChange[]`), in one request; with `restore` nothing is
  set to normal. A bad `restore` changes neither plan nor zoning.
- `UserAction.action` gains `"build"`: a change in the build mode, with its target.
- **Following renames.** `city { city, follow? }`: pairs of old and new IDs after a new analysis (sure type
  matches, sure districts, matched projects, members with their type), at most `CITY_FOLLOW_MAX` (5,000), the IDs the
  views show first. The hub moves its scene and the reported scenes first. A view moves selection, marks, camera frame,
  open code, history and build steps along; an ID the previous city had and the new one lacks leaves the selection.
- **Changes per building.** `changes { changes: CityChanges | null, pending?: true }` (lens "changes"): after
  `hello` once a model is shown (after the city), and with every new analysis. `null` when there is no earlier
  analysis of this model; `pending: true` while the server still compares (about a second after the city), then
  another `changes` follows. A re-layout of the same analysis sends none: the IDs stay. The server takes the old lots
  from the previous city, so a view can find the brownfield a removed or moved type left. Optional: a view must work
  without it.
- **The agent hears of the build mode.** `look` adds one line per kind for what the user did in the build mode since
  the last `look` (swaps, moves to a free lot, resets with or without the agents' suggestions), then they count as
  read (`server/build-log.ts`). Undo takes back what it undoes: the same swap again, a move back to the corner it left,
  a restore of the targets of a reset. An undo after a `look` of what it named is named as an undo ("undid 1 swap you
  were told of", "moved … back", "undid the reset you were told of"); a redo after it counts again.
- **Move to a free lot.** `lots.free { requestId, id }` answers `lots { requestId, free: FreeLotsInfo }` (`id`,
  `district`, `field`, `lot`, `lots` with `brownfield`, `more`); `lots.move { requestId, id, x, z }` answers `zoning`
  with `moved: { id, x, z, from }` (undo: `lots.move` to `from`) or `swapped`. Refused with `other-district` or
  `bad-move`. A building at the square or the edge is set to normal in the same step, as with `lots.swap`; `lots.move`
  takes `restore?` as well (undo: `lots.move` to `from` with `restore`).
- **Proposals.** Server → view `proposals { proposals: ProposalEntry[], requestId?, id? }` after `hello`, on
  every change, acceptance and new model. View → server `proposal.create { requestId, proposal: { title, reason?,
  steps } }`, `proposal.order { requestId, id }` (the user's click; also sends an open order again),
  `proposal.withdraw`, `proposal.remove`, `proposal.refresh { requestId }`; the window that asked gets `proposals`
  with its requestId and the proposal's `id`, a refusal is `error` with the requestId and `bad-proposal`
  (`no-solution`, `no-model`). `ProposalEntry` carries the preview per step without the scope (facts and estimates
  apart), `summary`, `assumptions`, `warnings`, `current` (previewed on the analysis shown), `stale`, `order { at,
  read, sent }`, `acceptance { at, verdict, sentences }`, `ground` (what the layout after the steps grows or moves,
  `ProposalPreview.ground`) and `placing: true` while the server lays out the city after the steps: the settled lots
  follow in a later `proposals` message. A swap refused with `other-district` is offered in the
  window as a proposal `{ op: "move", target, to, project? }`.
- **Bookmarks with a metric.** `Bookmark.metric?: LensMetric` (optional, additive): what the lens colours by; the
  server keeps it (an unknown value is dropped, not the bookmark) and a bookmark shown sets it again.
  `Bookmark.path?: PathMode` (optional, additive): the question of the lens Path, kept and dropped the same way.
- **Lenses a view draws.** `ViewCapabilities.lenses?` in `hello`: the lenses the view draws (absent:
  `PREVIEW_LENSES`). The server tells the agent, in `show` and `look`, when the leading view does not draw the lens of
  a scene. The window reports `impact` and `architecture` among the lenses it draws. `TypeDetails.members[].complexity?`: cyclomatic complexity of the member, absent when not known.
- **Resume after a drop.** `hello.resumeViewId` (the `viewId` of the previous connection; the window sends it after a
  drop, not after a reload). Within 60 s (`RESUME_VIEW_MS`) the server continues that view: when the same tour station
  still plays (not played again since), it sends neither the station nor the synchronising scene. The view keeps its
  role: a following view does not take the lead and gets `views.lead`. An unknown ID is a new view. A `hello` with the
  `resumeViewId` of a view still connected takes it over; the old socket is closed with code 4000 "continued
  elsewhere".
  `ViewCapabilities.tours?` (additive): the view plays tours; absent: true for `host: "window"`, false for a widget; the
  stub sends false. `auto` counts at once from the leading view; from a following view only when the leading view
  plays no tours, when that view becomes the leading one, or when the leading one has not stepped on 8 s later
  (`FOLLOWER_STEP_MS`).
- **Tours after a reconnect.** (For a new view; see "Resume after a drop".) A view that attaches while a tour plays (`state: "playing"`) gets, after `tour` and
  `tours` and instead of the synchronising scene (`origin: "server"`), exactly one scene with `origin: "tour"` and
  `tour: {id, index}` of the running station (the full shared scene); the tour does not step on. `TourInfo.pausedBy`
  can also be `"button"` (the pause in the tour bar); an older view reads it like `"user"`. A station without a
  selection, with `camera.frame: []` and without code is titled "Overview of <solution>".
- **Checks on view messages.** `state` needs an object with the view's scene, else `error` `bad-message`. Limits:
  select 10,000 ids, an id 1,000 characters, marks 100 entries of 200 characters, 20 actions, 50 `inView`. Action
  words match `^[A-Za-z][A-Za-z.-]{0,31}$`; unknown words are accepted (a newer view). `scene.ack`, capabilities and
  `order.create` are checked too (an unknown kind is `bad-note`). A handler that fails answers `error` `internal`; the
  server keeps running. Messages during `close` are dropped.
- **Tours, checks.** `total` is a whole number from 1 to 30 (`add` and `start`); `camera.frame` refs must resolve, as
  in `show`; `save` writes `origin: "agent"` with the agent as author (a tour saved by the agent is never
  "reviewed"); problems read from a tour file name counts, not values; problems with the agent's input quote at most
  40 characters, control characters shown as `?`. A station keeps `title`, `seconds` and `texts` through MCP; `start`
  finds a tour by its name too.
- **Tours.** Server → view `tour { tour: TourInfo | null }` after `hello` and on every change (step, pause,
  added stations, question, new model), and `tours { tours: TourFileInfo[] }` (curated tours, read and checked). The
  scene of a station is a `scene` with origin `tour` and `tour: { id, index }`; the `tour` message always comes first.
  View → server `tour.control { action, at?, index?, auto?, file?, requestId? }` (`start` with `file`, `next`, `back`,
  `go` with `index`, `pause`, `resume`, `stop`; `auto: true` is the view's own step when a station's text is done and
  is taken only while the tour plays at `at`) and `tour.question { text, requestId? }` (pauses the tour; `look` gives
  it to the agent). Refusals are `error` with `no-tour` or `bad-tour`. A new entry in `lastActions` pauses a playing
  tour; a step the agent asks for less than 3 s after a user input is held (paused) instead of sent; a scene of the
  agent's own (`codecivitas_show`) pauses it too. Tour controls and questions are no user input. The agent answers a
  question with `branch` (stations inserted after the current one, not saved); the detour plays at once and the tour
  goes on after it by itself, and `resume` while the tour plays starts nothing again. A field an
  MCP tool does not know is dropped by its schema; the answer then ends with `Not read: unknown field "x"; …`, naming
  the fields of the tool or what was likely meant (for code: `open`). The window starts a station's text
  once it has confirmed the station's scene (`scene.ack`: camera arrived, arcs there, or the view's time limit);
  without a scene it starts after 6 s (a window that reconnected mid-station). It shows the text sentence by sentence
  (`tourSentences`) and sends `next` with `auto` and `at` only while the tour plays at that station. Without speech a
  station lasts its `seconds`, shared out by sentence length; with speech (only after the user switched it on) each
  sentence is spoken and the station still lasts at least `seconds`. A hidden window waits without speech.
  `ViewCapabilities.speech` is true when the browser has `speechSynthesis`.
- **City chronicle.** `chronicle { chronicle: ChronicleInfo | null }` (additive): what changed since the user's
  last visit of the solution. Sent after `hello` once the visit is known, when the report of a new analysis starts
  (`pending`), when it is made, and when a visit begins after a long pause; `null` without a solution; older servers do
  not send it. `ChronicleInfo`: `visit` (ISO start), `since?` (the end of the last visit the report counts from),
  `report?`, `summary?`, `pending?`, `missing?` (`"first" | "unreadable" | "unavailable"`), `visits` (latest first, at
  most 30). `ChronicleReport`: `before`, `after` (analyzedAt, types, provider), `counts`, `hot`, `hotCities`,
  `districts`, `cities`, `regions`, `architecture`, `types` (at most 30), `city` (`CityChanges`, at most 5,000 entries,
  no lots), `providerChanged?`.
- **City chronicle in the window.** `ViewState.presentAt?: number` (additive): when the leading window came to
  the front (focus, visible); only the leading window sends it, at most every 15 s. A sign for the chronicle, no
  input: it pauses no tour and makes no scene a proposal. `VIEW_PANELS` / `ViewPanelId`: `PANELS` plus `"upkeep"`,
  only for `ViewState.panel` (the agent cannot open Upkeep; the tool's token budget). The server counts a later
  `presentAt` (capped at now) as a sign of the user for the chronicle and nothing else. The window shows a notice once
  per visit (cookie `codecivitas_chronicle_told`, the last 8 visits) with the sentence of `look`, holds it back while a
  tour plays or waits, during the first start, an agent's proposal, build mode, a presentation or (narrow) an open
  sheet, and lets it go 60 s after the user works; `missing: "first"` says nothing. The Upkeep panel has the tab
  Chronicle with the same texts as `look` (`chronicleSummary`, `chronicleLines`, `chronicleTypeLine`). The lens Changes
  can compare with the user's last visit (`ChangesFilter.visit`, a setting of the view, not of the scene): it paints
  `chronicle.report.city`.
- **Editing tours.** View → server `tour.edit { edit: TourEdit, requestId? }`, ops `open {file}`,
  `show {index}`, `station {index, text?, title?}` (an empty title removes it), `delete {index}`, `move {index, to}`,
  `scene {index, scene}`, `add {after?, scene, text, title?}`, `tour {title?, level?}`. Edits are checked like file
  data; a tour keeps 1 to 30 stations. An edit pauses a playing tour (`pausedBy: "user"`) and is no navigation input.
  Answered with `tour` to every view (`edited: "unsaved"`); errors `no-tour`, `bad-tour`. View → server
  `tour.save { name?, reviewed, author?, requestId? }`: without `name` the tour's own file is replaced; with `name` a
  new file `tourFileName(name)`, another tour's file is never replaced. Agent detours are left out; type IDs become
  qualified names. Answered with `tour.saved { requestId?, file, origin }`, then `tour` (`edited: "saved"`) and
  `tours`; errors `no-tour`, `bad-tour` (name taken, no name and no file, link folder), `no-solution`. `tours` gains
  `broken?: { name, problem }[]`; `TourFileInfo` gains `author?`, `notes?` (up to 5 read problems, never quoting the
  file) and `missing?` (up to 10 refs the model lacks); `TourInfo` gains `edited?: "unsaved" | "saved"` and
  `updatedAt?`. `look` names an edit and a review by a person.
- **Tours in several windows.** The window's `hello` carries `capabilities.tours: true`. A step at the end of a station
  that fell into a dropped connection is sent again on reconnect while the player is still `stepping`. Only the
  leading window speaks a tour; a following window shows the bar and the subtitles at its own pace and speaks from the
  sentence shown once it leads.
- **Buildings that make room in the preview.** `PlanPreview.room` (view): buildings with their old and new lot.
  `PreviewPicture.arrows` and `MarkStyle.Arrow = 8`: dashed arrows in the mark buffer, at most
  `PREVIEW_ARROWS_MAX = 64`. The old place is a dashed outline, the new one a hatched ghost.
- **Change history.** `churn { churn: EncodedCityChurn | null }`: the change history of the city shown, for the
  lens Hotspots (see "Lens Hotspots"). Sent after `construction` on attach and after every new history (a new
  commit); it goes stale with a new `city` until the next one. `null` only when no model is shown. While Git reads, `info.state` is `pending`; when the server does not follow the
  sources or no history is possible, `none` with its `reason` (`off`, `no-git`, `refused`, …), never silence. A new city of the same
  commit is mapped from the history kept (no Git): no `pending` unless the mapping takes longer than 1 s.
- **Buildings under construction.** `construction { construction: ConstructionInfo | null }`
  (`core/src/construction.ts`): types whose source files changed since the last commit, taken from the file system and
  Git, not from the analysis. The whole state each time (not a delta): after `hello` once a model is shown (after the
  city), on every change of a source file (debounced, usually 0.1–0.3 s after the save) and with every new model.
  `since` is `commit` (Git: modified, added, deleted, staged or not) or `load` (no repository or no Git: changes since
  the model was loaded, by file time, `baseline`). `types[]` (the most recent first, at most `CONSTRUCTION_TYPES_MAX` =
  5,000, `more` beyond): `id` (always a building; a nested type without one counts for its outer type), `change`
  (`modified`, `added`, `deleted`), `parts[]` (`file`: index into `TypeNode.files`, `change`, `lines?`: changed lines
  inside the type's span when Git gave a diff; one part per changed file, so every part of a partial type counts), `at`
  (ms, file time), `analysed?` (the analysis shown already has the change; it stays under construction until
  committed). `districts[]`: per district with construction, `types`, `newFiles`, `buildings` and `summary`
  (`types + newFiles >= summaryFrom`, `CONSTRUCTION_SUMMARY_FROM` = 10: one sign for the district instead of a scaffold
  per building). `newFiles[]` (at most 200): source files no type of the model is in, with the `district` their folder
  suggests. Paths are relative to the solution directory. `null`: the sources are not followed. Optional: a view must
  work without it. `look` adds "Under construction since the last commit: 3 types in 2 files …", the six most recent
  types with name and ID, new files and summarized districts; nothing when nothing is under construction. Files
  outside the solution directory are not followed. The watcher reads nothing synchronously in a loop. A folder whose
  content changed (a file in it was written) is no event of its own; only a folder that came, went or was renamed is
  looked into: with Git the whole directory is asked for again, without Git the files of the model under it and the
  source files that came with it (read asynchronously). A pass over every file of the model (no file name from the
  watcher, the poll without a watcher) reads file times asynchronously and takes the result in one go.
- **The agent, live.** `hello` may carry `activity: true`: the server sends `agent.activity` on every tool call
  of the agent, reading ones included, at most one per second (the first of a burst at once, the last one at its
  end). `agent { agent: string | null }` goes to every open view when the agent connects over MCP, is renamed or goes
  (the host closes the connection). Over stdio every host starts a server of its own, so a server has one agent at
  most.

- `hello` from the server may carry `agent`, the display name of the agent connected over MCP ("Claude",
  "OpenCode", "Codex"), taken from the client name the host sends when it connects. The view uses it in its texts
  ("Ask Codex") and says "your agent" without it.
- The MCP tool `codecivitas_show` takes the scene fields without null; it resets `focus`, `camera` and `open` with
  `clear: ["focus", "camera", "open"]` instead, because some hosts cannot pass "object or null" schemas to their
  model. The scene itself keeps null for a cleared field.
- Every scene gets an ack within `timeoutMs` (default 4 s), otherwise the LLM learns that no view confirmed.
  The view sends the ack once it has what the report describes (e.g. after the arcs for a relations focus arrived),
  so the LLM is told what is actually visible.
- The human has priority: an LLM scene arriving less than 3 s after a user input becomes a suggestion.
- The most recently used view leads; others dim themselves and release their GPU context. Scenes go to the lead
  only, so when a follower becomes the lead again the server sends it the current scene instead of adopting the
  follower's stale one. A follower takes the lead with a user action newer than any it reported before (the newest
  `lastActions[].at`, kept across a resume); the same history sent again leaves the lead where it is.
- Confirmed scenes count in the order of `seq`: an `applied` ack adds the fields of its scene that no later scene
  already confirmed set, and only while the view it was sent to has led without a break. Each `show` still gets its
  own report (`server/src/scene-ledger.ts`).
- The window connects to `/ws?token=<token>` on the loopback interface; the server checks token, `Origin` and `Host`.
- The page at `/` (and `/index.html`) is served to GET and HEAD with or without a token, `no-store`: it is the
  open-source viewer (the same file as `/view/index.html`) and holds no data and no token. Everything with data needs
  the token: the socket, `/agent/question`, the details of `/health`.
- The page finds its token itself (`view/src/bridge/access.ts`, `windowAccess`): it takes `launch` and `token` out of
  the address at once (`history.replaceState`; other parameters and the fragment stay), then uses, in this order, a
  token in the address, the token a one-time code gives, or the token in the `sessionStorage` of its tab (key
  `codecivitas_token`). A token from the address or the storage is checked with `/health?token=`: one the server does
  not know (a new start has a new token, also on the same port) is dropped from the storage. A token the server took is
  kept in the storage, so a reload works; the token is never an address the browser was sent to, so the address bar and
  the history hold at most a spent one-time code. No cookie, no `localStorage`. A tab without a valid token shows only
  a notice in the window's language: "This CodeCivitas window belongs to an earlier session, or its address is
  incomplete." or, for a used code, "This link to the CodeCivitas window works only once …" (`app/window-access.ts`).
  A server that does not answer `/health` cannot say no: the window starts, and its bridge says what it finds.
- The browser the server starts gets a one-time code, not the token: `http://localhost:<port>/?launch=<code>`. The
  page exchanges it with `POST /launch`, the code as the body (`text/plain;charset=UTF-8`, at most 128 bytes), from
  its own origin (`Origin` equal to `http://` and the `Host`); the answer is `200 { "token" }` (`no-store`) and uses the
  code up, or `401` for a used, unknown or expired code. Another method answers 405, another origin 403, another type
  415, a longer or empty body 413, none of which uses a code up. Loading the page with `?launch=` uses up nothing. A
  code works once and for `LAUNCH_CODE_MS` (2 minutes); at most 8 wait. The address with the token stays the one in
  the result of `codecivitas_open`, in `look` and in the terminal (`LocalEndpoint.url`; `launchUrl()` makes a code); a
  page opened with it cleans its address the same way.
- `script-src` allows `'self'` and the `sha256` hash of each inline script of the page served (taken from the HTML at
  serve time, line ends as LF); there is no `'unsafe-inline'` for scripts. `style-src` keeps `'unsafe-inline'`.
- `/health` answers `{ "ok": true, "app": "codecivitas", "instance" }` to anyone; with the token also `protocol` and
  `views`.
- Messages about a model or tour file never quote it. They give where the JSON broke (line and column, or "it ends
  early"), a schema only when it is one of CodeCivitas, and the error code when the file cannot be read. Control
  characters of paths from a model show as "?".
- A model file opened on its own uses `source.solution` only when it names an existing `.sln` or `.slnx` and the model
  file and that folder lie in one tree (one within the other), or the model file lies in `<home>/models`. Otherwise
  there is no source text, the status starts with `SOLUTION_OUTSIDE_NOTE` and `source.request` answers `no-source`
  with it. Bookmarks, notes, to-dos, proposals and zoning of such a model are kept for the model file
  (`ModelStore.solutionKey`), not for the solution it names. So are those of a model whose `source.solution` is a name
  and no absolute path (a provider without a solution file, as EcmaScope): a name from the model is never a key.
- `codecivitas <model> --source <folder>` (`CodeCivitasServer.open(path, { sourceDir })`) names the folder the paths of
  a model file are relative to, for a model that names no solution file of this computer. It stands in place of the
  folder above, also when the file is read again. Only the command line gives it: never the model, and
  `codecivitas_open` has no such field. Everything that needs the solution directory works on that folder (source text,
  `codecivitas show`, curated tours, Git, project files), inside it only, as for a solution. The repository files of
  bookmarks and zoning are read from its `.codecivitas` folder, watched there and shared into it ("Share with the
  team"), for the entry name of the model file (see "Two lands in one folder"). It changes nothing about whose lists
  the model gets: `solutionKey` is as without it. It goes with a model file only; with another file, or when
  the folder does not exist, the command ends with exit code 2. When a window without this folder shows the model
  already, a second start says so and names `--new-window`.
- Source text is coloured by the extension of its file (`languageOfPath`, core): C#, VB, F#, XML, JSON, and
  TypeScript (`.ts .mts .cts`), TSX, JavaScript (`.js .mjs .cjs`), JSX and Vue. The same files open in the editor and
  can be edited in the window (`LOCAL_SOURCE_EXTENSIONS`, `server/local-source.ts`).
- Programs are started by their absolute path: AICB, Git, the opener of the browser (`rundll32`, `open`, `xdg-open`) and
  `taskkill` (`provider-aicb/program.ts`). A bare name is looked up on the absolute folders of the PATH only, never in
  the current folder; Windows programs come from the system folder. The command line and the server set
  `NoDefaultCurrentDirectoryInExePath=1` for themselves and what they start, so a `git.exe` in a solution folder never
  runs instead of Git.
- Source files are read through one handle (`readInside`, `server/inside.ts`): the path is checked before and after the
  open, and the handle must hold the file checked (device and file ID; on Linux the path the system gives for the
  handle). Only regular files are read, opened without blocking.
- Snapshot keys are 16 hex digits; any other key is neither read nor deleted.
- The endpoint answers every request target it cannot parse (one starting with `//`, a `/view/` path that does not
  decode) with 400 or 404; no request ends the process. The content security policy allows WebSocket connections only
  to the server's own port and sets `object-src`, `base-uri` and `form-action` to `'none'`.
- Paths from foreign files are never followed to the network: a path starting with `\\` or `//` in a project file
  or in `source.solution` of a model is not looked up (Windows would connect and send credentials).
- Tours are read and written only when `.codecivitas` and `.codecivitas/tours` are plain folders inside the solution
  folder (not links); a saved tour is replaced by renaming, never written through a link.
- Git runs with `-c core.fsmonitor=false`, so a repository's configuration cannot start a program.
- `model.status` names the opened solution in `solution`, also while only the building land is shown. With `ready`
  it carries `facts`: the lines of code of the whole model and the most central type with the number of distinct
  types that depend on it (`ModelFacts`). The city package has neither; the view needs both for the captions of
  its first flight. `facts` is optional: a view must work without it.
- `model.status` with `ready` may carry `changes` (`ModelChangesInfo`: `since`, `types`, `lines`, at most
  `CHANGES_LINES_MAX` = 60): the changes since the previous analysis, set once the server compared, possibly a moment
  after the city. Optional. `types` counts like the lens "changes" (`CityChanges.counts`) without the relation-only
  types. A view may add their number from the `changes` message of the same analysis (same `since`).
- `model.status` with `ready` may carry `planning` (`PlanningState`): how far the agent has planned the city.
  `districts` (districts an agent may plan: they have siblings, not in test projects), `openDistricts`, `types`
  (types whose form the rules only guessed or left at the office; a form from a name rule such as "…Repository" counts
  as settled and is not asked for, though the picture still marks it as a guess), `openTypes`, `tokens` (rough cost of what is
  open, 70 per item there and back) and `active` (an agent asked for a batch or sent suggestions in the last two
  minutes, and something is open). Planned means an entry of the user or an agent in the zoning. A view shows the
  offer while nothing is active and the progress while an agent plans; during the short `loading` of a re-layout it
  keeps the last value. Optional and added: older views ignore it.
- `source.request` takes a type or member ID, optionally `line` and `file` (one file of a partial type). The answer
  holds the whole span of the type in that file, with the file head if the type starts within the first 60 lines,
  at most 3,000 lines around the line asked for. It names `type`, `file`, `files`, `member`, `focus` and
  `totalLines`, so the view moves between members without asking again; `highlight` marks the member or line.
  Only the window (same machine) gets `fullPath` for "open in the editor". Paths stay inside the solution directory.
- `members.request` finds members by name (`Issue`, `InvoiceService.Issue`): exact, prefix, word start, contained;
  public first. Members are not in the city package, so the search asks the server. A `MemberHit` (and a `MemberRef`
  of `overrides`, `implements` …) carries `nativeKind` where the model has one (`function`, `enum member`): lists
  and chips show it before the kind (`memberKindShort` in the view, the one place that decides it). C# models have none.
- `member.relations.request` names a member ID; the answer (`MemberRelations`) lists who calls or uses it
  (`callers`) and what it calls or uses (`callees`), most frequent first, at most `limit` per group of each side
  (default 30; the groups are `MEMBER_RELATION_GROUPS`: calls, uses with every kind but call and event, event
  subscriptions), with `moreCallers` / `moreCallees` for the rest and `moreByGroup` for the rest per group. Each entry
  is a `MemberHit` plus `owner` (simple type name), `edge`, `count` and `uncertain`. `known: false` when the model
  has no `memberEdges`. The code panel shows the groups apart ("Calls 4 · Uses 3", "Called by 2"), a use is never
  counted as a call. `look` adds the first five of each group to the member in the code panel ("called by …; calls
  …; uses …").
- The scene's `open.symbol` may name a member (`InvoiceService.Issue` or a member ID); the panel then opens the
  member's file at its lines. The view writes the member being read back into `open` (the LLM sees it in `look`).
- **Opened building.** The type whose code is open is drawn as a stack of floors, one per member. The member
  in `open.symbol` is the chosen floor; no field was added to the scene for it. With the relations lens the arcs
  are then those of that member and start at its floor, as long as the selection is empty or the opened type
  itself; with anything else selected the lens answers for the selection. So
  `show { open: { symbol: "InvoiceService.Issue" }, lens: "relations" }` shows one member with its callers and
  callees, and the view report counts those arcs. The scene is confirmed once the member's relations arrived.
  Without `memberEdges` in the model the arcs stay those of the type.
- `details` carries `callers` and `callees` per member when the model has `memberEdges`: the number of relations
  on either side. Optional, so older views and servers keep working. The opened building shows with them which
  floors take part in relations at all, without one `member.relations.request` per member.
- Bookmarks (`Bookmark`: name, `select`, `lens`, `focus`, `frame`, `savedAt`) belong to a solution. The server keeps
  them in `<home>/bookmarks/<name>-<hash>.json` (schema `codecivitas.bookmarks/0.1`), never in the solution, and
  sends all of them with `bookmarks` after `hello` and on every change, to every view. `bookmark.save` replaces one
  of the same name (case does not matter), `replaces` renames; bad input gets `error` with `bad-bookmark`. `frame`
  is the selection, or the district or city in the middle of the view when nothing is selected. At most 200 per
  solution, names up to 80 characters. The LLM reads the names in `look` and shows one with
  `codecivitas_show { bookmark }`; other fields of that call apply on top, symbols that are gone are left out.
  A repository may share bookmarks in `.codecivitas/bookmarks.json` (see "Bookmarks from the repository").
- `ViewState.mapView` (optional, `true` only): the view shows the map from above instead of the city in
  perspective. It is a state of the view, not part of the scene, so it travels with `state`. `look` then adds a line
  ("View: map from above (2D, north up) …"). A scene with a `camera` from the LLM or a tour leads the view back
  into the city; a scene without one is applied on the map.
- **Panels of the cockpit** (`PANELS`: `lenses`, `places`, `list`, `tours`, `agent`, `settings`). A panel is state
  of the view, not of the scene: bookmarks and the history never open or close one. `ViewState.panel` (optional)
  names the open one, and `look` adds a line ("Panel: list (open on the left of the window)."). The `scene` message
  may carry `panel` beside the scene: the view opens it when it applies the scene; when the scene becomes a
  suggestion, the panel opens only if the user accepts. `codecivitas_show { panel }` sets it; the answer ends with
  "Panel: list." when the view applied it.
- **Lens `unused`** (stage 1): types no other type of the solution refers to (`CityPackage.fanIn` 0). A fact from
  type relations, not a verdict; reflection, DI and configuration are not checked. `approximateUnused(city)` in
  `core` gives a state per node: `NoIncoming`, `NoIncomingPublic` (public: code outside may use it) and
  `NotCounted` (entry points, request handlers, tests, generated code, where nothing refers by design). The lens
  needs no new field in the scene or the protocol, only the value `unused` in `Scene.lens`. `look` adds what it
  sees ("Unused: 86 types without incoming relations (64 public), at least 4,367 lines; not counted: …"), the
  projects that were not analysed and the five largest with their ids. Whether public types are shown is a setting
  of the view, not part of the scene.
- **Lens `unused`, stage 2**: when the city package carries the verdict of use (see City package), the lens shows
  that instead: likely and possible candidates, what only tests use, what is kept on purpose, members of used
  types, islands. Scene and messages stay as they are; the filters (likely only, types or members, hide tests, show
  kept) are settings of the view. The lens never says more than the model: the words are "likely", "possible",
  "candidate", never "dead", and legend and `look` name the source and "candidates, not proof".
  - `TypeDetails.alive` (optional): for a type the analysis calls used, the shortest way from the nearest root along
    the type relations, `{ root?, path: [{ id, name, inherits? }] }`. `root` is the kind of root as the model names it (`entryPoint`,
    `test`, `publicApi`, `framework`, `markup`, `declared`, `generated`; left out for a kind the reader does not know), `path` starts at
    the root and ends at the type; `inherits` marks a step that goes from a base type or interface to what
    implements it. `whyAlive(model, reading)` in `core/src/alive.ts` computes it; it is absent for candidates, for
    code that was not judged, and when the type relations show no way (a type used only by members of a nested type,
    for example). The way is on the level of types; members are not followed.
  - `look` in this lens: "Unused (analysis by …): 37 candidates, about 1,840 lines: 30 likely, 7 possible; 3 of
    them used by tests only; 25 types, 12 members in 9 used types; 2 islands; 4 kept on purpose. Candidates, not
    proof: …", then "Not judged: …", "Roots of the analysis: …", "Largest candidates: Name = id (type, likely, no
    references, island of 3, 120 lines); …" (a member with the id of the member), "Kept on purpose: …" with the
    wording of the note, and "Limits of the analysis: …".
- **Code notes and orders.** The user decides in the city that code stays (`keep`) or needs care (`caution`); the
  agent writes the note into the code; the city follows it. Nothing is written into the solution by CodeCivitas.
  - *Spelling.* The line of a note comes from the model: `analyses.notes.syntax[kind].example` with `<reason>`
    replaced (`noteLine`, `spellingOf` in `core/src/orders.ts`), offered only when the analyser's own `pattern`
    finds the line again. A model without a spelling offers local notes only.
  - *Orders* (`CodeOrder`): `order.create { action: "add" | "remove", kind, target, reason }` makes one; the server
    adds name, file, line of the declaration and the exact line (`comment`), and keeps the orders of a solution in
    `<home>/notes/<name>-<hash>.json` (schema `codecivitas.notes/0.1`). One for the same target, kind and action
    that is not done replaces the earlier one. States: `waiting` → `read` (an agent got it from `look`) → `found`
    (the line is in the file, or gone for `remove`, near the declaration) → `confirmed` (a newer model shows the
    note); `notSeen` after the waiting time (default 10 minutes). Done is what the city shows, not what the agent
    reports. `order.withdraw { id }` takes an order back or clears a done one.
  - *Local notes* (`LocalNote`): `note.save` / `note.delete`, kept in the same file, for code that cannot be changed.
    They are for this user only and hang on the ID.
  - *Notes no longer needed:* a `keep` note on code the analysis finds used again (`noteNotNeeded` of `readUsage`).
    An order with `action: "remove"` asks the agent to delete it.
  - The server sends `orders` (`OrdersInfo`: orders, local notes, spelling, notes no longer needed) after `hello`, on
    every change and with every new model. Bad input gets `error` with `bad-note`.
- **To-do list** (`TodoItem`): types the user remembers for later, each with a kind (`refactor`, `review`, `test`,
  `later`) and an optional one-line text of at most 300 characters. `todo.save { todo: { target, kind, text } }` puts
  a type on the list (only a type the model has); with `id` it changes kind and text of that entry. `todo.done { id,
  done }` ticks an entry off or opens it again, `todo.delete { id }` deletes it. The server keeps the list of a
  solution in `<home>/todos/<name>-<hash>.json` (schema `codecivitas.todos/0.1`, at most 500 entries) and sends
  `todos` after `hello` and on every change. An entry whose type is gone after a new analysis stays and is marked as
  not in the model. Nothing is written into the code; `look` names the open entries. Bad input gets `bad-todo`.
  - `codecivitas_look` gives the open orders in full (file, place, the exact line, the rule "change nothing else"),
    the local notes and the notes no longer needed; every other tool result ends with "1 open order from the user:
    call codecivitas_look." There is no tool of its own for orders. The view copies one short sentence for the chat
    (`ORDER_SENTENCE`); the order itself never goes through the clipboard.
  - `TypeDetails.notes` (optional): the notes the analyser found on the type, for the card.
  - `TypeDetails.zoning?: TypeZoning` (optional): `form?` with `value` (form key), `by` ("user" | "agent"), `agent?`,
    `reason?`, `at`, `overruled?` (a fact keeps its own form); `place?` likewise with `value` "square" | "normal" |
    "edge". The reason of an agent is a word of the AI and is shown as such.

## First start of a view

What a view does by itself after opening (`view/src/app/first-start.ts`):

| Server sends | View |
|---|---|
| `city` with `stage: "site"`, status `waiting` | building land with project names, the camera turns slowly, "analysis running" (a progress value only if `progress` is set) |
| `city` with `stage: "full"` | buildings grow city by city, south to north, in about 4.5 s; then the first flight: three captions from this code base, 15 to 25 s, ending in the overview |
| `city` again for the same model | the city stands; at most new buildings grow |

- Any user input ends the turning and the first flight. A flight that is due less than 3 s after an input does not
  start; a hint offers it instead.
- A scene with origin `llm` or `tour` ends the first flight, is applied and confirmed as usual. The first flight is
  no user input: it never turns a scene into a suggestion, and it does not touch the shared scene.
- The first flight runs once per solution. The view remembers opened solutions as short hashes in a cookie
  (`codecivitas_seen`). A cookie and not `localStorage`, because the port changes with every server start and
  `localStorage` is bound to the port. Which solution a city belongs to is taken from `model.status.solution`.
- Where motion is reduced nothing grows or turns, and each station of the flight appears with a short cross-fade
  and its caption. Whether motion is reduced is a setting of the window (cookie `codecivitas_motion`: `on`, the
  default, also for a missing or unknown value; `auto`, where the system decides (`prefers-reduced-motion`); `off`).
  Every part of the view asks one place (`view/src/render/motion-pref.ts`), and a change shows at once.
- In a hidden tab nothing waits for an animation frame; the first flight waits until the page is visible.
- The first flight is silent with captions, the automatic one and `I` alike. "First flight with
  sound" (panel Tours) and the sound switch at the caption (key `V`) let the window read the captions aloud with the tour
  sound settings; the switch, `V` and `Tab` do not count as input that ends the flight. With sound a station lasts until
  its caption has been spoken (at most 30 s beyond its time). Sound ends with the flight.
- Tour sound settings (voice per language, speed) are kept in the cookie `codecivitas_tour_voice` (voice names and rate
  only) and apply to tours and the first flight. Long sentences are spoken in pieces; subtitles stay sentence by
  sentence. `TourSpeaker` gains an optional `rate` (additive). No room sound: `speechSynthesis` yields no audio stream.

Additions to the renderer contract (`view/src/render/types.ts`) for this: `grow(starts)` (build-up from one start
delay per node, animated in the shader), `orbit(secondsPerTurn)` (slow turn until a flight or an input ends it) and
`FrameRequest.durationMs` (unhurried flights).

`grow(starts, riseSeconds?, sinkSeconds?)`: `sinkSeconds` (optional, default 0) is for buildings that stand when the
call comes ("grown anew"). Those that will rise go into the ground first, all at once, within `sinkSeconds` and at
the latest until the first of them starts to rise; the starts count from the call as before, so the build-up takes
as long as without it. Without the parameter a building is not drawn before its start, as before. A renderer may
ignore it: the 3D city sinks, the 2D map shrinks them into the middle of their lots over the same time (a city
that grows tile by tile fades its tiles out); where nothing should move by itself they are gone at once. During a build-up of some buildings among buildings that stand,
the 3D city draws a far-view block that holds both building by building; no tile changes its level for it, and what
sits on or at a rising building (scaffold, workers, signs and names, marks, the pointer, the trail, the floors of
the opened building) follows its height.

Additions for the flight (all optional):

| Addition | Why |
|---|---|
| `FrameRequest.transition: "fade"` | The view is there at once and the picture of before fades out over it (320 ms): the place changes, nothing flies and nothing turns. Where motion is reduced a `"fly"` becomes a `"fade"` by itself; where no frame can show it (a hidden page) both are a cut. Before, reduced motion meant a hard cut. |
| `FrameRequest.durationMaxMs` | With `durationMs`: a long way may take up to this, so it is flown at the pace of a short one. The first flight asks for 2 s and at most 4.5 s. |
| `FrameRequest.durationMs` without a value | A flight now takes as long as its way: about half a second for a short hop, a little over two for a way across the land (before: about 0.8 s whatever the way). |

A `"fly"` is one line through the air: the ground point, the distance, the tilt and the direction move together, a
long way rises until the view shows about as much ground as the way is long, and the whole flight is lifted over
roofs that would be in its way. It starts from rest and comes to rest, and a camera that was moving when the flight
began keeps that movement at first. A pose set directly ends a flight under way.

Additions for the relations lens (all optional, older views and servers keep working):

| Addition | Why |
|---|---|
| `arcs.request` with an empty `from` | Without a selection the view shows only the main connections between cities. The server answers such a query from `overviewArcs` (at most 200 arcs, `distance` 0) instead of adding a message type. Before, an empty `from` gave an empty answer. |
| `ArcQuery.expand` | The user opens a collapsed end ("12 callers in Web"): districts or cities named here are never collapsed. |
| `groups` in the `arcs` answer (`ArcGroup`: `id`, `dependents`, `dependencies`) | A collapsed end shows how many types stand behind it. The count is over distinct types, which the arcs alone cannot give (one type can appear in several kinds). Left out when nothing collapsed. |
| `ViewReport.visible.truncated` | Tells the LLM that there are more relations than the view draws: the server cut the answer at 500 arcs, or the view kept only the nearest and strongest. |

## Renderer

`CityRenderer` (`view/src/render/types.ts`) is what the lenses talk to. A lens never touches geometry:

- `setStates` (bits per node), `setColors` (palette index per node, for buildings and for the plates of districts
  and cities) and `setDaylight` (the time of day, see below) change attributes and uniforms.
- `setArcs(arcs, labels)` replaces all arcs. An arc is a pair of node indices plus the aggregated relation; colour,
  width and opacity follow from kind, count and distance unless the lens overrides them. `labels` puts a text at
  a node, used for the focus, for related buildings and for collapsed ends.
- `setScenery?(scenery)` (optional): which landscape the land between the cities is drawn as. It changes colours and
  the shape of the trees of the belts, nothing a lens means and nothing inside a city; the dusk of a lens is the same
  in every scenery. It holds across `load` and may be called before it; a renderer without it draws the default. The
  3D renderer builds its scene again from the same package, the 2D map repaints; the camera stays. Palettes live in
  `view/src/render/scenery.ts` (`SCENERY_LOOKS`); a new scenery is an entry there, its names in core `scenery.ts` and
  in `view/src/i18n/core/landscape.ts`, and `view/test/scenery.test.ts` checks its colours against the limits.

The townscape (building forms, windows, doors, parks, people, cars, signs) needs nothing from a lens: the
renderer draws it from the package alone. `setStates`, `setColors` and `setDaylight` reach all of it, so what a lens
dims or hides takes its green, its people and its cars along, and at dusk the details step back. `stats().lod`
also reports how many signs, trees, people and cars are on screen.

People and cars move while they are seen (view only, no contract change). People walk to and fro
along the front of a used building, each on a lane of its own beyond everything that stands before the front; cars
drive round the ring road of a connected city (one way, one speed) and flow along roads and bridges on the right-hand
lane towards the city that is used, keeping their colour from one stretch to the next. The motion is computed in the
life vertex shader from one clock (`render/life-motion.ts` is the tested mirror). The renderer draws frames for it at
about 30 per second only while moving figures are at least 8 px (people) or 5 px (cars) tall on screen; not on the
map, not at dusk, not with reduced motion, not at graphics level 1, not during a benchmark. These frames neither lay
out labels nor call camera handlers; figures are never picked. Counts: people
`max(1, round(1.8·log2(1+fanIn) - 0.6))` up to 16, none for an unused type; cars 2 to 10 per main connection on the
rings (at least 14 m apart), on roads one car every 90 m (weakest crossing) to 32 m (strongest).

`NodeState.Hatched` (`1 << 6`) marks a building whose state carries a doubt: in the lens Unused a public type
(stage 1) or a candidate that is only possible (stage 2), in the lens Changes a weak match. The renderer draws it as
diagonal hatching over the colour, so colour is never the only sign. Any lens may set it, with or without
`Highlighted`. The pattern is anchored in the world, runs from the upper left to the lower right like the legend
(`swatch: "hatch"`), and gets coarser with the distance instead of flickering; a building of a few pixels shows an
even tint instead. A far-view block is hatched if every building in it that stands out (highlighted or hatched, not
hidden) is hatched; the mini map hatches a district by the same rule. A renderer that does not know the bit ignores
it.

Additions for light and dark mode:

| Addition | Why |
|---|---|
| `Daylight` is `day`, `dusk`, `night` or `deep-dusk` (before: `day` or `dusk`) | The time of day follows from two things that do not depend on each other: the appearance (light or dark, a setting of the person at the screen) and whether a lens asks a question. Light mode shows `day` and `dusk` as before. Dark mode shows `night` (dark but readable, nothing glows; the windows of buildings that other types refer to are lit) and `deep-dusk` (the dusk, darker still, so that asking stands apart from the night). `timeOfDay(appearance, lens)` in `view/src/render/daylight.ts` is the table. One call and one value, so a change of both at once is one transition. A renderer that knows only `day` and `dusk` may show `night` as `day` and `deep-dusk` as `dusk`. |
| `setDaylight` cuts before the first frame | A window that starts in dark mode never shows the day. Later changes are soft (0.26 s), or a cut where motion is unwanted or unseen. |
| Lit windows use `CityPackage.fanIn` | At night the windows of a building are lit if its fan-in is above zero, the same column the people in front of a building follow. On or off, nothing in between. A package without the column lights nothing. |

A time of day changes colours only: no geometry, no draw call and no pass is added, and a frame costs the same at
every time of day. The appearance is not part of the scene and not part of the protocol: `look` does not name it,
and no message carries it. The view keeps the setting (`auto`, `light`, `dark`) in the cookie
`codecivitas_appearance`; `auto` follows `prefers-color-scheme`, also while the window is open.

Additions for tilting and the graphics levels:

| Addition | Why |
|---|---|
| `DriveInput.tilt` (`+1` towards the horizon, `-1` towards the ground) | The keys tilt the way they turn: held, eased, faster with Shift. The window maps `PageUp` and `PageDown` to it. The map from above ignores it, as it ignores `turn`. |
| The tilt follows the height of the eye | Close to the ground the view turns flatter by itself, towards the way one stands in a street and looks ahead; zooming out turns it steeper again. This is a rule of the camera, not of the contract: `frame`, `lookAtGround`, bookmarks and flights set their views as before and keep their tilt, and what the user tilts holds as an offset. `view/src/render/tilt.ts` is the rule. |
| `setDetail(setting, autoLevel?)` with `setting` = `"auto"` or a level `1` … `5` | Five graphics levels. A level sets the pixel ratio and from which size on things are drawn (individual buildings, annexes, trees, people, cars, windows, soft shadows, number of signs, smoothness of the arcs); `view/src/render/detail.ts` is the table. Level 3 draws exactly what the renderer drew before there were levels. No level takes away what the legend names; it only shows it later. Selection, marks, arcs of a lens and the labels of landmarks are the same at every level. With `"auto"` the renderer chooses the level itself from what a frame costs while the camera moves; `autoLevel` is the level it starts from (what it found last time). |
| `onDetailChange(handler)` | Called when the level in force changes, by `setDetail` or by the automatic, so an interface can show it ("Auto · 4"). |
| Options `detail` and `autoLevel` of the renderer | The level in force before the first frame, so a window never starts at one level and jumps to another. Without them: level 3. |
| `stats().detail` → `{ setting, level, costMs, measure }` | The setting, the level in force, and for `"auto"` the cost of a frame it measured last (milliseconds, over the middle half of 30 moving frames) and how it measures: `gpu` (timer of the graphics card) or `sync` (waits for the card on every fourth frame). `costMs` is null until a movement was measured, and both are null for a fixed level: then nothing is measured. |

A level changes thresholds and uniforms only: the scene, the city package, `setStates`, `setColors`, picking and
what `look` reports are the same at every level. The graphics level is not part of the scene and not part of the
protocol, and no message carries it; an agent does not notice it. The view keeps the setting in the cookie
`codecivitas_graphics` (`auto`, the default, or `1` … `5`) and the level the automatic found in
`codecivitas_graphics_auto`.

Additions for the map from above and the mini map:

| Addition | Why |
|---|---|
| `setMapView(on, transition?)` | The map from above is the same city with everything the lens shows, seen straight down, north up, without perspective. It is a state of the renderer and not a field of `FrameRequest`, because it changes what the input does (no turning, no tilting), holds across `frame` and `load`, and has to be switchable without moving anywhere. |
| `groundView()` → `{ outline, centre }` | The mini map draws the field of view. It gets the outline of the visible ground and the ground point in the centre of the screen, so it needs to know neither the camera nor its projection. |
| `lookAtGround(x, z, transition?)` | A click on the mini map and dragging its field of view move the view to a ground point. `frame` cannot say that: it frames nodes and chooses a distance. |
| `viewAzimuth?()` | The compass in the window turns with the 3D view. Zero means north is at the top; the flat map returns zero. Renderers that do not expose it get a north-up compass. |

Additions for the opened building (cutaway):

| Addition | Why |
|---|---|
| `setCutaway(cut \| null)` with `Cutaway { node, slabs, seam, mark, hover }` | One building is drawn as a stack of slabs instead of a body: place and colour per slab, the slab being read, the slab under the pointer. The lens logic decides all of it (`view/src/app/floors.ts`), the renderer draws and animates. A node state cannot say this: it replaces the geometry of one building and carries data per slab. On the map from above the building is shown closed. |
| `CutSlab.hatched` (optional) | A floor whose member is only a possible candidate in the lens Unused. Drawn with the hatching of `NodeState.Hatched`: same angle, same spacing, anchored in the world. The frame of the floor being read and the lighter floor under the pointer stay as they are. |
| `pickSlab(clientX, clientY)` | A click on a floor goes to its member, the pointer names it. `pick` keeps answering with the building, so everything that works on buildings is unchanged. |
| `screenPoint(node, height?)` | The anchor line of the code panel ends at the floor being read: a point on the side of the building that faces the eye, at that height. Without `height` it is the roof, as before. |
| `RenderArc.fromHeight`, `toHeight` | The relations of one member start at its floor: the arc attaches to the side of the building at that height instead of at the roof. |
| `FrameRequest.distance: "floors"` | The view an opened building is read from: the building alone, from the side, about half the view tall, from a direction in which its facade is free. The scene has no word for it (`CameraDistance` is unchanged); the view asks for it when the user opens a building, and notes `close` in the scene. |
| `FrameRequest.keepView?: boolean` | Selecting a building in the structure tree uses this option. In the 3D city it shifts the current eye and aim horizontally by the same amount, placing the aim over the building while keeping eye height, angle, distance and field of view. The camera can pass through buildings at this scale. The top-down map uses its regular framing. |

Additions for the airport (all optional, a renderer without them is a full renderer):

| Addition | Why |
|---|---|
| `setAgents?(agents, transition?)` with `AgentPresence { name, working }` | The agents that are connected, all of them on every call. An airport outside the land shows one aircraft per agent at a gate, with its name; an agent that is new lands, one that is missing takes off, one that works has the light at its gate and at the tower on. `transition` is `"fly"` (default) or `"cut"`: with `"cut"` the aircraft stand where they end up at once, which is what a window that loads while an agent is already connected shows. Names are the keys: a name given twice is one agent. The list may be longer than the airport has stands (five); the agents beyond wait out of sight and get a stand when one is free. |
| `pickAgent?(clientX, clientY)` → name or `null` | The aircraft under the pointer. It is a question of its own because an aircraft is not a node: `pick`, `pickSlab`, hover and selection never return it, so everything that works on buildings is unchanged. Something of the city in front of the aircraft takes the pointer. |
| `setAgentCalls?(calls, transition?)` with `AgentCall { id, agent, name, running }` | The tool calls of the agents, all of them on every call: every call that runs, and those that ended a moment ago. A small aircraft lands when an agent begins to call tools, stands on a pad across the runway with its light on while one of its calls runs, and takes off when they have ended. Calls that begin while it is on its way in ride with it; once it stands, the next call brings the next aircraft; with all four pads taken, a new call rides with the newest aircraft of its agent. `agent` tells callers apart (an agent, each of its subagents), `name` is what is shown. A call that is no longer named has ended. `"cut"`: the aircraft stand at once. |
| `pickAgentCalls?(clientX, clientY)` → `AgentCallsHit { name, calls, running }` or `null` | The small aircraft under the pointer: whose calls it carries, how many, and how many still run. Like `pickAgent`, apart from `pick`. |
| `stats().airport?` → `{ aircraft, moving, small? }` | How many aircraft of agents are at the airport, whether one is under way, and how many small aircraft of tool calls stand or move there (`small` is missing from a renderer without them). Its presence says that this renderer draws an airport. |

The airport is not part of the city package, the scene or the protocol: it has no node, no id and no place in the
layout, `frame` and the mini map do not know it, `look` does not report it, and no message carries it. It lies at a
fixed distance outside the middle of the east side of the land, at a fixed size in metres whatever the size of the
land; a renderer derives its place from `CityPackage.lot` alone. The camera may go there: the box that keeps the
camera near the land includes it.

What the airport says comes from what the view already knows, without new data from the server:

- **Connected** is the agent named in `hello.agent` and, later, in `agent` while the view is connected to the server.
  The first `hello` of a window is shown with `"cut"`, everything later with `"fly"`; a lost connection empties the
  list.
- **Working** follows `agent.activity` when the server announces it (`hello.activity`): the agent counts as working
  for 8 seconds after the last signal (`SIGNAL_WORKING_MS`; the usual gap between two calls of one task). A server
  without it leaves the rule of the view: a scene with origin `llm` in the last 20 seconds, applied or held back as a
  suggestion. `AgentPresence` is unchanged.
- **Tool calls** come from the timeline of the agents (message `timeline`): every entry that runs, and those that
  ended at most 10 seconds before the timeline was written (`AIRPORT_RECENT_MS`), without the refused ones and
  those without an end. An agent and each of its subagents count as one caller each. The first timeline of a window
  is shown with `"cut"`, everything later with `"fly"`; a lost connection lets the small aircraft leave.

Nothing at the airport moves unless an agent comes or goes, and the light of a working agent is steady: it fades in
and out once and does not blink. Where an aircraft is follows from the time since its agent came or went, not from
the frames drawn, so a view that was hidden shows the same as one that was watched. At rest the airport draws no
frame of its own. The time of day reaches it like the rest (`setDaylight`): the lights of runway, taxiway and apron
are on at night and, subdued, at dusk; while a lens asks, the airport is a dark shape like the trees and its name
signs are off. At the lowest graphics level it is surfaces and a plain aircraft that stands at its gate without a
flight.

There is one runway for all: one aircraft is on it or in its air at a time, in the order in which they asked, and
the aircraft of an agent goes first at the same moment. While another aircraft waits for the runway, a small
aircraft that holds it (or that had to wait itself) lands or takes off faster (`HURRY`), so two agents that call at
nearly the same time do not keep the second waiting long; a small aircraft alone keeps its calm pace. Positions of
the small aircraft follow the times at which the view learned of their calls. Where nothing moves by itself (reduced motion, the lowest graphics level, the
map) a small aircraft stands on its pad at once while its agent calls tools and is gone 8 seconds after the last
call (`PAD_LINGER_MS`); the ring on its pad and the light of the tower say that a call runs. Small aircraft carry a
name only while those of several agents stand there.

Additions for the landscape and the land abroad (all optional, a renderer without them is a full renderer):

| Addition | Why |
|---|---|
| `pickFeature?(clientX, clientY)` → `LandFeature` or `null` | What of the landscape or of abroad lies under the pointer: `{ kind: "crossing", index }` (a road, bridge, ferry or footbridge; index into `cityCrossings`), `{ kind: "borderRoad", index }` (`abroad.roads`), `{ kind: "gate", index }` (`abroad.gates`: the pass, the way beyond it, the city in fog), `{ kind: "package", index }` (`abroad.packages`), `{ kind: "country", index }` (`abroad.countries`), `{ kind: "harbour" }`. None of them is a node: `pick`, `pickSlab`, hover, selection, the search and the mini map never return them. A building in front takes the pointer; the ground of the land or of a region does not, because ways lie on it. The view asks only where `pick` returns nothing, the land or a region. |
| `stats().landscape?` → `{ surfaces, ways, triangles, forestTrees }` | What the renderer built from `areas`, `crossings` and `abroad`. Its presence says that this renderer draws the landscape and the land abroad, which is what the legend and the city key ask before they explain them. |

A renderer draws the landscape from the package alone; nothing of it is in the scene or the protocol.

- **Areas** (`areas`). Forest is a darker ground with scrub along its outer edge and low trees on a lattice fixed
  in the world (the same trees after every load; a tree follows the state of the city its forest surrounds).
  Water has a bank on both sides, the shallows towards the lot it surrounds, and mirrors the sky at a flat angle;
  it does not move. Mountains are one chain per strip with gaps where `abroad.gates[].pass` lies; their height
  is a share of the width of the strip (0.26 to 0.86), so the layout decides how massive they are. The coast is a
  beach, and the sea beyond it runs to the horizon. With `areas` in the package the plates draw no canal inside
  the border of a region and no meadow south of the land.
- **Crossings** (`crossings`, `crossingPath`). A centre line is cut where it meets water: road on land, deck with
  low walls and lamps over water, in the width of the record. Where the two sides are regions the way is drawn on
  to the two cities if they stand straight ahead within 96 m, so a bridge does not end at a bank. A ferry is a
  dashed line over the water and a boat at rest on its longest stretch; a footbridge is planks with a gate. Weak
  ways are painted first, footbridges last. `CrossingFlag.Against` shows as yellow stripes along both edges and a
  warning triangle at both ends, `CrossingFlag.Cycle` as crossed red stripes and a red diamond: form as well as
  colour, without a lens. Cars drive on roads and bridges, on the right-hand lane towards the city that is used,
  the closer together the more code locations cross.
- **Abroad** (`abroad`). A warehouse or a stack of containers per package (`isContainer`), sized by its lot,
  coloured by its name; more than one version shows as an orange band and ridge or an orange container on top.
  A country is a pale field with a dashed border under fog, with its `label` on a sign. A city in fog is the
  same handful of grey blocks for every project (nothing is known about it); `missing` is a ruin on a crossed-out
  plot, `notChecked` is drawn as outlines only. Every gate has a booth in its pass: barrier up when open; down,
  red and white, with a warning triangle and a red lamp when `closed`. A city whose project was not analysed
  (`Flag.NotAnalyzed`) lies under fog inside the land. The name of the project or reference stands at every gate.
- **Camera.** The box that keeps the camera near the land includes `abroadBounds`. `frame` and "whole land"
  frame the land as before; the map from above shows what lies abroad at its edge.
- **Time of day and lenses.** At night the water is dark and mirrors little, bridges and the quay have a few
  lamps, the red lamp of a closed crossing is on, mountains and halls are darker than the buildings. While a lens
  asks, everything of the landscape is a dark shape like the green; the marks of a way against the flow and of a
  closed crossing keep part of their colour. A way follows the state of its two cities: hidden with one of them,
  dimmed with both.
- **Graphics levels.** At the lowest level the areas are plain colours with plain edges, there are no trees,
  no lamps, no walls, no halls and no fog: a package is its lot in its colour (striped if its versions drift), a
  closed crossing a red and white bar across its pass, the mountains their grey ground. From level 2 on
  everything is drawn.
- **Cost.** Three draw calls (all flat surfaces as instances of one quad, everything solid as one mesh, the fog)
  plus the trees and cars, which are instances of the cells that hold the trees and cars of the city. Nothing is
  built per frame.

What the view says about a feature comes from the package and the words of `core`: `CROSSING_TEXT`,
`AGAINST_FLOW_TEXT`, `ABROAD_TEXT`, `ABROAD_STATE_TEXT`, `gateReason`. A click shows a card (name, what it is, what
is wrong, who uses it); a click on a package, a gate or a country also selects the cities whose projects use it
(`users`), because the model knows the use per project, not per type. With `abroad.origin === "rule"` every card
abroad and the legend say that the picture is approximate.

### Postcard and the window's language

**Renderer: capture (optional).** `capture({ width, height, view: "current" | "city", pixelRatio? }) → { canvas,
scaled } | null` draws the city once at the asked size into a new 2D canvas and restores the window at once (size,
camera, graphics level, kept-out areas). `view: "city"` frames the cities from a raised angle (from the south, or from
the side when that is clearly nearer); the window's camera stays. `pixelRatio` sets the logical window size that
labels and detail follow (default: long side ÷ 1280). Larger than the GPU allows is scaled down in proportion, then
`scaled = true`; `null` when it cannot draw. The postcard is the window's own: preview, then a PNG download or a copy
to the clipboard; nothing goes to the server, no path appears on the card, the agent cannot make one.

**Language of the window.** The window's business only: not in the scene, the protocol or `look`. Cookie
`codecivitas_language` = `auto|en|de`; `?lang=en|de|pseudo` for that window only. Texts the server or core write for
the agent stay English; the window shows its own German forms (`packages/view/src/i18n/core`). Model names and texts
of the agent or a tour are never translated.

**Questions for the connected agent.** The existing question action and its selection text are unchanged. On an
eligible top-level page in the Codex desktop app's built-in browser, the view synchronously feature-detects
`document.oai.annotation.request` and requests an editable annotation draft during the user's click. The visible
selection card is the DOM target (the clicked button or location bar is the fallback target), and flat metadata repeats
the current selection context. An accepted request does not send anything; only the user's later **Send** action does.
If the API is missing, disabled, rejects or throws, or the question exceeds its 240 UTF-16-unit draft limit, the full
question opens in an editable dialog along the bottom of the view. **Copy** copies the current edit and reports
success after `writeText` resolves. Dismissing the dialog takes no action.

For a Codex MCP connection, a successful city open binds the local window address to the UUID in the host's
`tools/call` metadata (`threadId`). The connection closing or opening the city with a different Codex chat disables
the binding for that address. The browser never supplies a recipient. The existing loopback token (the window's own, `WindowOptions.token`, never read from the page address) authorizes
`GET /agent/question` (204 when bound, 404 otherwise). `POST` to the same URL also requires an exact same-origin
header and a fixed-length UTF-8 text body up to 12 KiB. Only an explicit **Send to Codex** click submits the editor's
text. The server calls `codex queue --thread <uuid> --message=<text>` with separate arguments and returns 202 only
after the CLI accepts the item. 202 acknowledges queueing, closes the editor and briefly shows **Handed off to Codex**
over the city. The acknowledgement does not confirm that the chat rendered the message.
The dialog keeps the text on rejection or ambiguous delivery, with no automatic retries. The WebSocket protocol and
the MCP tool schema need no new fields.

### Freshness of the analysis (protocol 0.1)

`model.status` with `ready` may carry `freshness: AnalysisFreshness`: `analyzedAt` (ISO), `changedFiles` (source files
saved after the analysis: changed, gone, new), `examples` (up to 3 paths, newest first), `auto` (the server analyses
again by itself: way 2), and optionally `running` with `runningSince`, `dueAt` (ms) and `failed` (message). It may also
carry `warnings: string[]` (notes of the analyser, at most 5 × 200 characters); `message` then only says what the city
holds ("Ready: 24 types in 5 projects."). Views must work without both.

View → server `{ type: "reanalyze", requestId? }`: way 2 starts a new analysis (answer: the next status with
`freshness.running`). While one runs already, or a model is still being loaded or built, the ask is kept and answered
with `{ type: "reanalyze.queued", requestId?, after: "analysis" | "city", message }`: one more analysis starts when the
running one ends or once the city is shown. Refused with `error` code `no-provider` (way 1) or `busy` (the server
closes; older servers also where newer ones answer `reanalyze.queued`). On way 2 the server analyses again by itself about 2 s after a commit, else after a quiet time
of three times the last export (10 s to 2 min), at the latest after six quiet times; one analysis at a time, never
stacked or stopped; a failed one is repeated only after new changes. Before every repeated export the AICB provider
calls `refresh_session` and keeps the city shown when it answers `changed: false`.

`ViewState` may carry `relations: { incoming, outgoing, truncated?, collapse? }` (what the lens Relations draws around
the selection); `map2d` is now kept by the hub and read by `look`. `TypeDetails.counts.dependents: { types, tests }`
counts the distinct buildings that refer to a type, as Impact counts its direct stage. `counts.dependents.nested?:
{ types, tests }`: of these, the type's own nested types; absent when there are none. The lens
Relations counts all relations (not only the arcs sent to the window) the same way, its own nested types apart, and
Impact names them in its direct stage (`ImpactResult.ownNested`). `TourInfo.agentAction: "show" |
"pause"` with `pausedBy: "agent"`: the agent showed a scene of its own or paused the tour; absent: read as "pause".
`show` no longer confirms a code panel whose file is gone ("except the code panel: it shows no source"). The CSP names
`ws://localhost` and `ws://127.0.0.1`; `'self'` covers the socket on `[::1]`.

### Layer direction, two writers in one home, the way in the status (server)

- **Layer direction (`layerStyle`).** `type LayerStyle = "auto" | "clean" | "classic"`. The view sends
  `{ type: "layerStyle", requestId?, style }`. The server keeps the choice per solution in the home
  (`settings/<name>-<hash>.json`, schema `codecivitas.settings/0.1`; unknown fields are kept). It answers with a new
  `model.status` carrying `layerStyle`, and the lenses are computed again in the worker. Errors: `invalid` for an
  unknown value, `no-model` without a model, `failed` when the setting cannot be written. `ModelStatus.layerStyle` is
  absent when no model is ready; absent means `"auto"`. With `auto`, relations between Infrastructure and
  Application/Domain count in neither direction. With `clean`, Application/Domain → Infrastructure is against the
  layers. With `classic`, Infrastructure → Application/Domain is against the layers. Presentation above Application
  above Domain holds in all three, and so do the rules for tests, project references and same-layer names. `look`
  names the direction in one sentence.
- **Landscape (`scenery`).** `type Scenery = "woodland" | "winter" | "south"`; `woodland` is the default and the
  landscape of everything stored before there was a choice. A scenery is a picture of the same land: the layout
  does not know it, and the city package and the city plan carry nothing about it. The view sends
  `{ type: "scenery", requestId?, scenery }`. The server keeps the choice per solution in the home directory
  (`settings/<name>-<hash>.json`, field `scenery`: absent or unknown means none chosen) and answers with a
  `model.status` carrying `scenery`; no `city` message follows, because nothing was planned. Errors: `invalid` for an
  unknown value, `no-model` without a model, `failed` when the setting cannot be written. `ModelStatus.scenery` is
  absent while nobody chose one for the solution (the view shows the default and may offer the choice) and is sent in
  every state of the status, so a window never shows another landscape first. An older server does not answer the
  message; the view says so after 10 s and stops offering the choice. Both additions are optional; the protocol stays
  `codecivitas.ws/0.1`. The static demo keeps the choice in the cookie `codecivitas_scenery`.
- **Data types (`fold`).** A model of a language of modules has a type for every file (`kind: "class"`,
  `nativeKind: "module"`, `static`) and a type for every interface, enum and type alias in it. A **pure data type** is
  an interface (a type alias is one, with `nativeKind: "type alias"`), an enum or a namespace (`class` with
  `nativeKind: "namespace"`) without code: `metrics.complexity` missing or 0, no member with a complexity above 0, and
  every type nested in it a pure data type too. Its **host** is the module of the same project and namespace whose
  `files` hold every file of the data type, when there is exactly one; for a nested one, the nearest outer type that
  stays a building. Without a host it stays a building. The layout folds such types into their host (core `fold.ts`):
  they get no building, the host's footprint counts each like a member, relations of a folded type are the host's,
  and the host counts every building that uses it or one of its folded types once (`fanIn`). The model, its IDs and
  everything the server reads from it (search by name, details, tools) stay as they are; a scene, tour or bookmark
  naming a folded type shows its host. `ModelStatus.dataTypes?: { count, folded }` says how many pure data types the
  land has and whether they are folded; it is absent when there are none, as in every C# model (AICB writes no
  modules), and then there is nothing to choose and the city is the same, bit for bit. The view sends
  `{ type: "fold", requestId?, fold }`. The server keeps the choice per solution in the home (`settings/<name>-<hash>.json`,
  field `foldDataTypes`; absent means folded), lays the city out again and answers with `model.status` and a new `city`.
  Each state has a city plan of its own (`plans/<name>-<hash>.plan.json` unfolded, `<name>-<hash>.folded.plan.json`
  folded), so switching back and forth puts every building on the lot it had in that state. Errors: `invalid`,
  `no-model`, `nothing` (no data types to fold), `failed`. Optional; the protocol stays `codecivitas.ws/0.1`.
- core: `SCENERIES`, `Scenery`, `DEFAULT_SCENERY`, `isScenery`, `sceneryOf`, `SCENERY_TEXT`, `landscapeText(scenery)`
  and `crossingText(scenery)` (the words of the four borders and of the ways in a scenery; for the default the
  objects `LANDSCAPE_TEXT` and `CROSSING_TEXT` themselves). The meaning of a border is the same sentence in every
  scenery; only its name differs.
- `look` names the landscape when it is not the default: `Landscape "Winter" (the user's choice; the borders mean
  the same in every landscape): pine forest around 3 cities, …`. With the default the line is unchanged.
- core: `architectureOf(city, graph?, options: LayerStyle | { layerStyle? } = "auto")`, `architectureInput(city,
  style = "auto")` (the input carries `layerStyle` only when it is not `auto`), `architectureKnown(city, style)`;
  `rememberArchitecture` keeps a result per `result.layerStyle`. `LAYER_STYLES`, `isLayerStyle`, `styleBreach`. An
  unknown value counts as `auto`; with `auto` the result is byte for byte the one before.
- **`ModelStatus.way?: "agent" | "provider"`**: how this server gets its analysis (the agent's export, or its own
  provider); present while a solution is open. **`ResurveyState.fresh?: true`**: a fresh layout would move nothing;
  the window need not offer to survey anew, and a `resurvey` then answers `error` with code `fresh` (also when a
  resurvey would move no building).
- **`/health`** answers without a token `{ ok: true, app: "codecivitas", instance }`; with the token also `protocol`
  and `views`. The instance is the one in the lock file of the command line, so a start tells the holder from another
  CodeCivitas on the same port at once; a slow but real holder is not pushed out (case `busy`).
- **A window whose server is gone.** After four failed attempts in a row (about five seconds) the window asks
  `/health` with its own token. An answer without `protocol` is another start of CodeCivitas at its address: every
  start has a new token, so the window says that it belongs to an earlier start and stops trying. No answer: it says
  that CodeCivitas is not running, tries on every 10 s (a computer that slept comes back) and asks again each time.
  Its own server answering is a short trouble of the socket: nothing is said. (`Bridge.onLostChange`, optional;
  `ViewApp.serverLost`.)
- **Two writers in one home.** Every store file (bookmarks, to-dos, notes and orders, zoning, proposals, settings, the
  chronicle record) is changed under `<file>.lock` (taken over when its process is gone or it is older than 10 s),
  read again under the lock before the change, and written atomically under a temporary name of its own. Proposals
  are merged by number, visits of the chronicle are merged; a plan is last writer wins and is read again before the
  next layout when another process wrote it.
- `codecivitas_open` says in one sentence when a window of the user shows the solution already.
- `provider-aicb` calls `export_model` and `refresh_session` with `sessionId` (the name it reads from AICB's schema);
  an AICB that refuses it is asked once more with `solution`.

### Layer direction, status fields, footer, spires (view)

- The window offers the layer direction in Settings (`auto`, `clean`, `classic`) and checks the value of
  `ModelStatus.layerStyle` (absent means `auto`), never its own pick. A pick sends `{ type: "layerStyle", requestId
  ("v…"), style }` and counts as taken when a status carries that style. An `error` with its `requestId` (`invalid`,
  `no-model`) is said in the window's words. Without an answer for 10 s (an older server drops the message)
  the choice is free again and the window says why. The lenses Architecture and Layers name a direction other than
  `auto` in the legend line (`LegendItem.line`), and the whole legend says the direction in a sentence; only for a
  city with a layer that reads as Infrastructure. The findings of the lens Architecture are computed for the
  direction of the status (`ArchitectureSource.get(city, style)`, also in its worker).
- `ModelStatus.way` decides way 1 when present; without it the status text "waiting for the model file" does, as
  before. `ModelStatus.resurvey.fresh` disables "Survey anew…" ahead.
- The card names its own nested types apart (`counts.dependents.nested`), as `look` does. The signs of the lens Unused
  come in the order of core `unusedBuildings`. With capped arcs (`truncated`) the filter bar of the lens Relations
  counts all relations of the one selected building as its card does (`relationTotals`: dependents without its own
  nested types, and outgoing), and says so; without those counts it says only that the nearest and strongest are
  drawn.
- `spireFootPx(spire, height)`: from afar the foot of a spire is 2 px plus up to 2.5 px with its share of the building
  (`SPIRE_SHARE` to `SPIRE_MAX_SHARE`); the shader does the same. `LabelView.spires` (`tallSpires`, the 8 tallest): a
  name of a region, city, district or landmark that would cover one stands below its anchor where that is free; it is
  never left out for a spire.
- `PlanningLine.short`: a few words for a footer without room; the window then shows the sentence in the tooltip.

### The window analyses again and surveys anew (view)

- The window declares `capabilities.resurvey: true`. It sends `resurvey` only after the user confirmed, and
  `resurveyUndo` without asking, each with a `requestId` (prefix `v`). It answers `resurveyed` by framing the whole land
  and clearing the build mode's undo stack, and offers the undo while `status.resurvey.undo` is set.
- It sends `reanalyze` only when `status.freshness.auto` is true and nothing runs.
- An `error` with the `requestId` of such a request is shown as a note in the window's words (`busy`, `fresh`,
  `stale`, `nothing-to-undo`, `no-model`, `failed`, `no-provider`). A `busy` refusal of a `reanalyze` that arrives
  after a status with `freshness.running` is taken as answered and not shown. `reanalyze.queued` is shown as a note
  that the solution is analysed again when the running analysis ends, or once the city is shown.
- The window reads `freshness` (`analyzedAt`, `changedFiles`, `examples`, `auto`, `running`, `runningSince`, `dueAt`,
  `failed`) and `warnings` for its data state. Way 1 (waiting for the agent's export) is recognised from the status
  text "waiting for the model file" without progress, as the status has no field for it yet.
- It reports `ViewState.relations` (`incoming`, `outgoing`, `collapse`) while the lens Relations shows arcs around a
  selection, and leaves it out otherwise.

### One CodeCivitas per solution (CLI)

The command line keeps one lock per opened file in `<home>/running/` (folder 0700, files 0600). The key is
`<name>-<12 hex>`: the file name without `.sln`, `.slnx`, `.slnf`, `.model.json` or `.json`, anything outside `[A-Za-z0-9._-]`
replaced by `_`, plus the SHA-256 of the real path (lower-cased on Windows). Solutions, model files and `--sample` are
locked.

- `<key>.json`: `{ "lock": 1, "pid", "port" (null until bound), "state": "starting" | "ready", "role": "window" |
  "agent", "instance" (random), "startedAt", "version" }`. Never a token. A file with another `lock` value is left
  alone and the start runs without a lock.
- `<key>.ask-<id>.json`: `{ "instance", "browser" }`, written by a second start with `wx`.
- `<key>.answer-<id>.json`: `{ "instance", "port", "opened", "launchUrl"? }`, written by the holder. `launchUrl` is a
  one-time `http://localhost:<port>/?launch=…` (once, two minutes), given only when asked without a browser, and on
  Windows only when the home lies in the user's profile. Asks are answered only for the holder's own `instance`, and on
  POSIX only when written by the same uid.
- `<key>.takeover`: held for the moment a stale lock is replaced; one older than 10 s is stale.

A lock is stale when its pid does not run; its port does not answer `GET /health` with `{ "ok": true }` within 2.5 s;
a `starting` lock has no port after 15 s or its port fails twice, one second apart; or an ask is not answered within
5 s. A live, answering `starting` holder is waited for, at most 60 s. A holder releases its lock first when it stops.
`--new-window` starts a window of its own and claims only a free lock. The agent's MCP server claims with role `agent`
once its port is bound and never hands off; a window start hands off to it. A read-only home runs without a lock.

### Surveying the city anew (view → server)

- Capability: a view that offers the button says `capabilities.resurvey: true` in `hello`. Without it, `look` does not
  suggest a resurvey (the agent can only suggest it to the user; there is no tool for it).
- `{ type: "resurvey", requestId? }`: the server sets the plan of the model shown aside and lays the city out fresh
  (large models in the model worker). The new city is sent first, then `{ type: "resurveyed", requestId?, resurvey:
  ResurveyInfo }`.
- `{ type: "resurveyUndo", requestId? }`: puts the plan before the last resurvey back while the plan is still the one
  that resurvey made (also after a restart). Answer: `resurveyed` with `kind: "undo"`.
- `ResurveyInfo { kind: "resurvey" | "undo"; at: string; moved: number; buildings: number; before: LandSize; after:
  LandSize }`, `LandSize { width; depth }` in metres.
- Errors (`error` with the `requestId`): `busy` (a build or another resurvey runs, or the city changed meanwhile),
  `no-model`, `fresh` (nothing would move), `nothing-to-undo`, `stale` (the city changed since), `failed` (plan and undo
  stay as they were).
- `ModelStatus.resurvey?: { running?: "resurvey" | "undo"; undo?: ResurveyInfo; compact?: { land: LandSize; share:
  number } }`: one running, the last one while it can be undone, and the land of a fresh layout when it would be
  markedly more compact (area ≤ 85 % or ≥ 1.25 times as large in a 16:10 overview); `newRules?: NewRulesInfo` when the
  city was laid out anew in this run because its plan was of other layout rules (see "Plans of other layout rules"). `compact` is measured in
  the model worker once per analysis: when `look` asks, or by itself 2 s after a city is shown, for a lead window that
  offers resurvey (a window that comes within 10 min is waited for).
- While a resurvey runs, `lots.swap`, `lots.move` and `lots.free` answer `busy`; zoning stays allowed. A new analysis
  meanwhile is laid out fresh and completes it; the backup follows its renames.
- Zoning, bookmarks, the to-do list, notes and tours stay (they hold IDs, not places); brownfields go; the lens Changes
  loses the lots of the previous city (undo brings them back); the chronicle hears no analysis.
- Files: `<home>/plans/<name>-<hash>.before-resurvey.plan.json` (the plan before, copied byte for byte) and
  `.before-resurvey.json` (schema `codecivitas.resurvey/0.1`, SHA-256 of the plan made, the `ResurveyInfo`); written in
  two steps (`.pending`) and put in place only when the city is shown and something moved.
- Small renames (`core/src/compare-matcher.ts`, `smallRename`): a type with 1–2 members whose signatures are the same and
  unique on both sides is paired when its relations are the same or its file was renamed with it (and a signature has
  parameters); `high` only with both, the same namespace and project. A comparison of one kind only says "1 type
  changed." (`countedChanges`).

### Framing beside the panels (view)

`CityRenderer.setFrameCover?(cover)` takes a function the renderer calls at every `frame` for what the window lays
over the canvas (`CoverRect`: CSS pixels from the top left, optional `side`). `frameInsets` turns it into insets (the
selection card takes the right edge, other panels the edge that costs least, at least half of width and height stay
free); `FrameView.free` (normalised device coordinates) makes `poseForBox`, `mapPoseForBox` and `FlatCamera.framing`
put the middle of the framed box in the middle of the free area, all corners inside, the orbit point still the middle
of the screen. `setLabelKeepOut` now also gets the selection card, the bars of build mode and of a tour and the
caption. The view sends `state` with the current `inView` after every camera flight, the agent's too, at most every
400 ms (`FLIGHT_REPORT_MS`). A proposal picked in the card or the list frames where it starts and where it ends
(`planFrame`); nothing moves on its own.

### Capped buildings, reframing, legend line (view)

A building above the height cap (`Flag.Spire`) carries a spire that grows with every doubling of its lines beyond the
cap: `spireHeight(flags, height, ratio)` = max(6, height × min(1.2, 0.22 + 0.2 × log2(ratio))), with ratio =
`lines × metresPerLine / height` derived by the view (no new field; without `lines` the ratio is 1). The instance
attribute `iSpire` carries it; far-view blocks show a capped building on its own block with its spire, and its foot is
at least 2 px wide on screen. `tileBox` and `boxOfNodes` include the spire (`roofTop`). On the 2D map the spire is a
small pyramid with a shadow to the south-east (`spireMark`).

`CityRenderer.framedShare?(nodes)` returns the share (0..1) of the box of the nodes inside the free area,
`glideIntoFree?(nodes)` moves the camera at the same distance until it is inside (else frames it), `flying?` says
whether a flight runs. The window calls them when the code panel or a panel opens or closes: a selection that was at
least 90 % free (`FRAMED_SHARE`) and is not afterwards glides back; one still free does not move.

`LegendItem.line?`: a shorter form for the legend line under the city; `text` is then its tooltip and stands in the
full legend. `ChangesLine.short`: the line about the changes since the last analysis in a few words. The legend of the
lens takes the line first; the changes (short form), the counts and the planning give way in that order; kinds with 0
go to the end. The files of a partial type in the code panel scroll in a row of their own, from six files on as a list
(`fileChooser`); the page never scrolls sideways (`overflow: clip`).

### 2D map without a GPU

`ViewState.map2d?: "no-webgl" | "context-lost" | "software" | "chosen"`: the window shows the 2D map instead of the 3D
city, with the reason (no WebGL 2; the graphics context was lost for 4 s or three times in 60 s; a software renderer
under the setting Auto; chosen in Settings). Absent: the 3D city. On the map `mapView` is always true and
`capabilities.webgl` is false; heights, floors and the tilt of the camera do not exist there, and camera requests are
carried out from above. The renderer contract (`CityRenderer`, including `capture`) is the same for both. The choice
is the window's: cookie `codecivitas_view` = `auto|3d|2d`, `?view=` for that window only.

### Townscape additions (view)

Inside the view: `render/way-bands.ts` `wayBands(ways)` → `{ fills, open }` (`BAND_GAP` 6 m) draws parallel ways as
one wide street; `SurfaceFlag.OpenLow` = 128, `SurfaceFlag.OpenHigh` = 256; `extra[0]` of a way surface is its start
offset along the way; `wayBoxes(ways, bands?)` (fills with `piece` −1), `wayProps(…, bands?)`. Borders of forest and
shore are frames (`frameParts`); people keep clear of front annexes (`frontAnnexes`, `FrontBox.seen`); a label that
does not fit at the top stands below its anchor (`PlacedLabel.drop`). Dusk: `DUSK.sky` / `DUSK.deepSky`,
`DUSK_LAND`, `deepDusk`, `TOWN_DUSK.skyTopDeep` (blue hour in the light theme, deep neutral dusk in the dark one). The
card of a district names its ring (`ringCardLine`). Core, additive: `ChangedType.memberChanges` / `fromId`,
`MemberChanges`, `CityChanges.members`, `CITY_MEMBERS_LISTED`, `memberChangeOf` (changed members on the floors in the
lens Changes; a selection follows a weak rename as an estimate); `ChronicleRename.namespaces` / `within`,
`districts.roots` / `count.roots`, `chronicleDistrictRoots`, `chronicleRenameBits`, module `signature-hash` (renamed
namespaces are summed up under their root: "6 districts renamed: A → B and the namespaces within it"). The window
reads `churn: null` as "no model"; the event `followed` carries `estimate`.

### Lens Hotspots in the window

`hello` lists `hotspots` in `ViewCapabilities.lenses`. The window treats `{type:"churn", churn:null}` as "not
followed"; without any churn message it says "No history yet". On `pending` for the same city it keeps the history
shown and marks it "updating"; on a new city it carries the previous history by building ID (when at least half is
found) until the city's own arrives, new types count as not known. `LensKey` gains two optional parts:
`matrix?: KeyMatrix` (`{title, rowAxis, colAxis, rows, cols, rowWords, colWords, cells: {count, color, ink, title,
hot}[][]}`, rows from top to bottom) and `sections?: {title, rows: KeyRow[]}[]`. `render/lens-ramp.ts` exports
`HOT_RAMP_STOPS`; `tierColor`, `tierPalette` and `tierSwatch` take optional `stops` (default: the ramp of Complexity),
and `TierInput.ramp` passes them through `paintTiers`. The code panel shows its own short sentences for
`forbidden-path`, `missing-file` and `too-large`, and the server's message for `no-source`.

### Additions for dragging a building (build mode)

Optional, like the airport and the landscape; a renderer without them leaves the build mode with its card.

- `pickLot?(clientX, clientY): LotHit | null`: the lot under the pointer, in world metres. On a building: its lot
  and the building as `occupant`. On a brownfield: its rectangle. On other ground: the point itself with `w` and
  `d` 0. Always with the district the ground belongs to (-1 outside every district); null over the sky and outside
  the land. It follows what is drawn: a hidden building is ground. The package knows the lots of buildings and the
  brownfields; free building land is known to the city plan only, so a view asks the server (`lots.free`) and
  snaps to those squares itself.
- `dragPreview?(node, target, state?, lots?)`: shows where the building `node` would stand, at the lot whose corner
  is `target`; null ends it. `state` is one of `ok`, `swap`, `blocked`, `other-district`:
  - `ok`: a see-through ghost of the building in its form and colour. Its own lot as the target shows no ghost.
  - `swap`: the same, and the building on the target as a ghost on the lot of `node`; both leave their places, so
    the picture is the city after the swap.
  - `blocked`: the ghost hatched in the warning colour with a crossed frame. Where the target is the lot of another
    building of the district, that building is the one hatched.
  - `other-district`: no ghost but the dashed outline of the volume and a dashed frame; the outline shows through
    what stands there.
  Frames on the ground mark the lot it left and the target. With `lots` (the free lots as the server listed them;
  an empty list while it has not answered) they also mark where it could go: those lots and the buildings of its
  district with the same footprint. Without `lots` the picture is the quiet one of a move that waits for its
  answer.
- `holdCamera?(hold)`: while held, pointer input does not move the camera; keys and the wheel still do.
- `stats().drag?`: `{ node, state, ghosts, outline, marks, cameraHeld }`.

Rules: a preview is not a node (`pick`, hover, selection, `frame`, the mini map and the labels never meet it;
picking still finds a building that left its place for a swap, so the pointer stays on its partner). Nothing moves
by itself: a call that changes nothing draws no frame, a preview that stands costs none, and `load` ends it. Form
as well as colour: target a strong frame, the lot it left corners only, blocked hatched and crossed, across the
border dashed. Visible at every graphics level and time of day; under a lens the ghost is a quiet shape, frames
and outline keep their colour. Cost: at most four draw calls of a few hundred triangles.

What a drag does is decided in the view (`app/drag.ts`): press on a building holds the camera, 4 px make it a drag,
`lots.swap` on a building of the same footprint in the same district, `lots.move` on a free lot, nothing where it
is blocked, and across a district border the question whether to make a proposal.

### Additions for previews of proposals and lot marks of a lens

Optional; a renderer without them leaves the card, the list and the lens as they are.

- `planPreview?(plan: PlanPreview | null, options?: { glide?: boolean })`: shows what the city would look like after
  a planned change; null ends it. The city does not change. `PlanPreview` has seven lists, all may be empty:
  - `arrivals: { node, x, z, estimate?, conflict?, w?, d?, height?, label? }`: a see-through ghost of building `node`
    on the lot with corner `x`, `z`, a strong frame on the ground, `label` above it. With `estimate` the ghost is
    hatched and paler and the frame dashed. With `conflict` (the target has a type of that name) it is hatched in the
    warning colour on a crossed frame, as a blocked drag is; `conflict` wins over `estimate`. `w`, `d`, `height` give
    a ghost another size than its building (a part of a split). Its own lot as the target shows nothing.
  - `leaving: number[]`: buildings that go away. The building is not drawn; a pale ghost stands for it in the dashed
    outline of its volume, with corners on its lot. Neutral, not a warning colour.
  - `touched: number[]`: a thin frame around the foot of buildings the change reaches (they refer to what goes).
  - `outlines: { node, district }`: no lot is known: the dashed outline of the volume in the middle of the district
    and a thin dashed line around the district.
  - `areas: { x, z, w, d }`: ground as it would lie after the steps (a district that grows or is new): a thin dashed
    line.
  - `floors: { node, bottom, top, kind: "leaves" | "arrives" }`: a dashed box at a span of heights of a building.
  - `labels: { node, text, height? }`: words above the roof, or at `height` in front of the south facade.
  At most 64 ghosts, 128 boxes, 24 labels and 512 frames; arrivals come first, a building that goes beyond the limit
  keeps its form and the corners (`stats().plan.omitted`). A preview is not a node: `pick`, hover, selection and
  `frame` never meet it. The same plan again draws no frame, a picture that stands costs none. With `glide`, a ghost
  whose building had one in the plan before glides to its new place in about a third of a second; without motion it
  stands there at once. A drag (`dragPreview`) is drawn instead while it runs. `load` ends it.
- `setLotMarks?(marks: { x, z, w, d, color? }[] | null)`: frames on lots for a lens, all of them on every call (at
  most 4096): a frame with a dashed frame inside. They lie under the frames of a preview and stay through
  `setStates`, `setColors` and previews; `load` ends them. Not nodes: `pickLot` answers with the brownfield as before.
- `stats().plan: { shown, arrivals, leaving, estimates, conflicts, gliding, boxes, marks, labels, omitted }` and
  `stats().lotMarks`.

The view derives the plan from the proposal it shows (`app/proposal-city.ts`): of the open proposals on the single
selected type the one the user picked (card or list of the panel Agent), else the newest. Lots come from
`MovePreview.lot` and `SplitPreview.parts[].lot` (`estimate`, `conflict`, `settled`), districts from `entry.ground`
(districts only, at most 24) or `lot.district`. While `entry.placing` is set the places are provisional; when it is
gone the ghosts glide once. Steps on members show at the floor of the opened building, else as words at the building.

The lens Changes marks the brownfields its analysis left (`app/changes-lots.ts`): the lot of each `GoneType` and the
old lot of each moved type, where the package has a brownfield there; older brownfields carry no frame. A click on
the lot of a gone type shows a card (name, kind, `goneTypeLine`, lines, candidates) and leaves the selection; a click
on the lot a type moved away from selects that type.

### Additions for buildings under construction

Optional; a renderer without them draws no building sites, and the card, legend and list still say what is under
construction.

- `setConstruction?(sites: ConstructionSites | null)`: `ConstructionSites = { buildings: BuildingSite[]; districts:
  DistrictSite[] }`, `BuildingSite = { node, kind: "renovation" | "new" | "demolition", at, analysed? }`,
  `DistrictSite = { node, summary, text?, newFiles, pitText? }`. `null` or empty lists take everything down, with a
  short animation unless motion is reduced. Only the last state is kept; `load()` forgets it and the app sets it again
  after `load`.
- `RendererStats.construction?: ConstructionStats` (`sites`, `scaffolds`, `barriers`, `cranes`, `excavators`, `signs`,
  `pits`, `workers`, `summarised`, `open`, `working`, `moving`, `omitted`).
- `CutSlab.construction?: boolean`: the floor carries scaffold tubes in the opened building (flag 16 of the cutaway
  shader).
- Building shader `iMeta.w` = facade code · 2 + opened; facade code 0 none, 1 + percent share of new facade, 101
  finished, 102 demolition. Label `Tag.max?`: the longest text of a sign. The `NodeState` bit 128 stays free.

### Additions for lenses that rate

- `NodeState.Dotted = 1 << 7` (128): dots over the colour, "derived from names". Hatching (64) wins; a far-view block
  is dotted when every building in it that stands out is dotted.
- Far-view blocks: mean colour by area, the buildings that stand out most count three times (`blockWeight`).
  Buildings that stand out force their tile near only while at most max(16, 25 %) of the tiles are concerned
  (`litTilesNear`); selected and opened buildings always do.
- `RelationPaint.strongest?` / `MinimapPaint.strongest?`: the palette rises with strength; a district on the mini map
  shows the colour of its strongest building.
- `classText(city, metric, node)` lives in `core/src/lens-layers.ts`; the server re-exports it.

### Reasons of a refusal

Besides `code` (the kind of refusal) and `message` (an English sentence), an `error` may carry `reason`, which names
the sentence (one of `ERROR_REASONS` in `core/src/protocol.ts`), and `values`, the parts that vary in it
(`Record<string, string | number>`). A view says a known reason in its own language and shows `message` unchanged when
it does not know the reason or a value it needs; `code` keeps its meaning, so a view that ignores both fields works as
before, and a server may leave them out. Reasons are stable: a reason keeps its sentence and its values, a new sentence
gets a new reason.

- Values by reason: `bookmark-invalid` nameMax, symbolsMax; `bookmark-shared` name; `bookmark-limit`,
  `note-reason-long`, `note-limit`, `todo-full` max; `todo-unknown` id; `tour-name-taken` name; `tour-no-station` station (from 1), total; `tour-unknown`
  name, and saved (the saved tours, as a list) when there are any; `tour-disk-changed`, `tour-disk-removed` file;
  `share-nothing`, `share-none-fits`, `share-too-large` what; `share-unusable`, `share-not-written` file;
  `share-unreadable` file, count.
- Reasons without values: `bookmark-no-solution`, `note-no-target`, `note-no-spelling`, `note-reason-empty`,
  `note-no-solution`, `todo-not-type`, `todo-no-model`, `todo-no-solution`, `tour-not-running`,
  `tour-question-empty`, `tour-edit-none`, `tour-save-none`, `tour-save-no-folder`, `tour-list-no-folder`,
  `tour-name-empty`, `tour-no-file`, `tour-no-stations`, `zoning-no-repository-plan`, `zoning-nothing-set-aside`,
  `share-no-folder`.
- The view's texts live in `view/src/ui/server-error-text.ts` (en, de). Refusals without a reason so far: the checks of
  a tour edit in `core/src/tour-edit.ts`, proposals and zoning, `understood-refused`, `coverage-refused`, a setting that
  cannot be saved.

## Agent recipes (MCP prompts, resources, skills)

The MCP server offers three recipes, `onboarding`, `what-breaks` and `can-it-go`, outside the tool list:

- prompts of these names with one optional string argument (`focus` for `onboarding`, else `target`), returning one
  user message. The value is put into the text on one line, at most 300 characters; a host placeholder such as `$1`
  passes through unchanged, and the texts hold no other `$`.
- resources `codecivitas://recipes/<name>` (`text/markdown`), named in the server instructions.

`codecivitas recipes [name [target]]` lists or prints them. `codecivitas recipes install [folder] [--user]
[--for claude|codex|opencode] [--force]` writes `codecivitas-<name>/SKILL.md` below `.claude/skills` (claude) and
`.agents/skills` (codex, opencode), both without `--for`; with `--user` below the home folder (`CLAUDE_CONFIG_DIR` for
the former). A marker line with a checksum lets a later run update untouched files; changed files stay without
`--force`. In a project nothing is written through a link. Exit code 1 when a file could not be written, 2 for a wrong
call.

`can-it-go` has the verdicts "Keep it", "Candidate, not proven" and "Cannot judge", and none that says yes. Names of
prompts, resources and skills only grow.

## Changed lines in the code panel

`source.request` may set `changes: true`. The server then sends, after `source` and with the same `requestId`,
`source.changes` with `SourceChanges`; nothing when there is nothing to compare with (no Git, no repository, no commit,
Git refused). A message of its own, so the text never waits for Git; only on request, so other clients cost no Git call.

- `base`: `kind` `"uncommitted"` (the last commit) or `"branch"` (while a review of the changed places compares with a
  branch: the merge base of HEAD and `ref`, asked anew), `commit` (short hash).
- `state`: `changed`, `unchanged`, `new`, `untracked` (ignored, submodule, assume-unchanged, skip-worktree), `binary`,
  `too-large`, `unmatched` (Git's lines do not read like the text sent), `unavailable`.
- `added`, `changed`: `[first, last]` line ranges; `removed`: `[line, count]`, removed right above `line` (one past the
  last line: at the end). Line numbers of the whole file. All three are empty unless `state` is `changed` or `new`.
- Optional: `renamedFrom`, `otherFiles` (indices into the type's files that differ from the base too), `stale` (saved
  after the analysis shown).

## Changed together

`CityChurn` and `EncodedCityChurn` (message `churn`) may carry `together: CityTogether` with state `ready`; absent from
older servers. It travels with the history it is computed from, so a view needs no request and gets it again with every
new commit and city. Node numbers are those of the city of the columns; columns carried over to a newer city must not
use it.

- `pairs`: `{ a, b, shared, ofA, ofB, via?, viaCount?, partial? }`, strongest first, at most 5,000 (`truncated`).
- `counted`, `large`, `minShared` (5), `minDegree` (0.3, `2*shared / (ofA + ofB)`), `maxFiles` (30).
- `tests` (pairs not compared: test or generated type), `linked` (pairs the code links).
- `hosted`: flat `[node, hostNode, ...]`, buildings without a file of their own.
- `unknown: "no-relations"`: the model holds no relations, so no pair is listed.

A pair is linked when any types in the files of the two have a relation in either direction (documentation crefs
excluded), an injection binds one to the other (`implementations`), one uses a base type or interface the other derives
from or implements, or both share one. `via` names a third type both have a relation with; it is no link. `partial`:
references did not resolve or a type has generated parts.

`RenderArc.even?: boolean` (renderer): the arc keeps its width from end to end, for a pair without direction. A
renderer that does not know it narrows the arc.

## Types marked as understood

- ServerMessage `understood` `{ basis, types: [{ id, state: "understood"|"changed"|"unchecked",
  why?: "no-hash-then"|"no-hash-now"|"version", at }], missing, undo: string[], readOnly?, done?: { id, action } }`.
  Sent after hello, with every analysis and every change; `done` only to the view that asked. States are judged by the
  server; the view says "done" only after it was saved.
- ViewMessage `understood.set` `{ id, on, basis }` and `understood.undo` `{ id }`. Accepted only from a socket that names
  the server's own Origin. `basis` must be the one of the analysis shown, so a mark never lands on newer code. Errors:
  `understood-forbidden`, `understood-outdated`, `understood-refused`, `bad-message`. No tool, scene, tour or proposal
  field sets a mark.
- `TypeDetails.fingerprint?`: `"<version>:<hash>"`. `TourSymbol.type?`: type ID of a member symbol.
- File `<home>/understood/<name>-<hash>.json`, schema `codecivitas.understood/0.1`:
  `{ schema, solution, types: [{ id, name, hash?, version?, at, followed? }] }`. A partly unreadable file is copied to
  `.kept-<time>` before it is written; a newer schema of the family is read only. At most 20,000 marks.

## Static online demo

- `Bridge.limits?: { lacks: ReadonlySet<"agent" | "save" | "analyse">; note(topic): string }`. Absent: a full server.
  One statement of the host, not scattered checks, decides what the window offers.
- `startWindow(doc, { bridge? })`: a page may bring its own bridge.
- `DemoBridge` answers state, details, source, members, member relations, arcs, code facts, tour control and layer
  style (for the open page only). Every other view message gets `error` with code `demo-unavailable` and the note.
- `FactInput.hostNote?`: said by the lenses Coverage, Compiler and Findings instead of how to get missing data.
- `LocalTour` hands on `tour.titles` and the stations' `texts`, so a bilingual tour follows the window's language.
- Data of the demo folder (format 1, written and read by the same build, no public interface): `data/session.json`
  `{ format, serverVersion, messages, chunks }`; `data/types/<n>.json` `{ [typeId]: { details, sources[] } }` with
  `n = FNV-1a32(typeId) % chunks`; `members.json`; `graph.json` (model without members, member edges and warnings);
  `code-facts.json`; `tour.json` `{ tour, labels }`.

## City exported as one page

Additive, no protocol change.
- `codecivitas city export` writes `packages/view/dist/city/city.html` (built by `vite.city.config.ts`, shipped as
  `dist/city.html` in the package) with the city in `<script type="application/gzip" class="codecivitas-city"
  data-encoding="base64">` elements at the template's slot `<!--@@CODECIVITAS_CITY_DATA@@-->`, one per part, in
  order: each the gzip of a part of the JSON `CityFile` (`view/src/bridge/city-file.ts`, format 2) as core
  `writeJsonParts` writes it (at most 16 Mi characters of JSON per part, since no browser holds a string beyond about
  2^29 characters; steps `["v",[],value]`, `["o"|"a",path]`, `["+",path,entries]`, read with `JsonPartsReader` part by
  part): `{ format, version, serverVersion, exportedAt, solution, example, messages, facts, files, model, details,
  tours }`, `format` its first entry (format 1 was one element with the whole JSON). `model`
  has its members, no warnings, `source.solution` = the file name (made through a solution filter: `source.filter` =
  the filter's file name, `solution` and the page's name go by the filter; plan, zoning and settings are the filter's). `tours[]` are `{ name, tour, labels }` with refs as
  IDs. Written and read by the same version; no public interface.
- Plan, zoning and settings come from the user's home under the key the user's server gives the model file
  (`solutionKeyOf`: the solution, the filter, or for a model naming no solution file the model file) and are put where
  the export's own server looks. Tours: those of the folder of the solution the model names by its path, or with
  `--source <folder>` (a model file only) those of that folder; in both, only tours for this land (`tourIsForLand`). With
  `--source` the export's server opens the model with that folder, so the zoning it shares counts while the home has
  none of its own (as in the window); it reads no source text, and the folder is among the paths no part of the page
  may name.
- One file: the module script, the worker of the lens Architecture (`?worker&inline`) and the license texts inline;
  CSP `default-src 'none'`, scripts by hash, `worker-src blob: data:`, `connect-src 'none'`; the inline script must
  leave the HTML tokenizer outside its double escaped state (`endsInScriptData`), else the build fails.
- `CityBridge extends DemoBridge`: `source.request` gets `error` `no-source` with the page's sentence; `limits.note`
  speaks of "this page". `DemoSession.curated?` counts the tours of `data/curated-tours.json` (`NamedDemoTour[]`);
  `tour.control start` takes any listed name. `demoTour(model, facts, { example?, code?, solution? })`,
  `demoGraph(model, solution?)`.
- The model is read without comments (`withoutComments`: `summary`, `aiTags`, `notes[].text`, `attributes[].args`,
  and `responsibility`/`context` with their tally in `analyses.semantics.values`, since AICB states an `<ai>` tag's
  text there again) before the server builds anything of it. `role`, `layer`, `domain` and `<axis>ExplicitlyNone`
  stay.

## Selection in look, coverage across checkouts, titles of built-in tours

Additive.
- `look` adds one sentence on the first selected type in the lenses Unused (candidate or not, why, with what the user
  keeps on purpose; stage 1 the fact from type relations) and Relations (reached only, or also, through an interface or
  base type that other types use, from type relations). Nothing without a selection. Tool descriptions unchanged.
- Coverage mapping: where each run's checkout begins is learnt from its file names that are files of the model (with
  what the model writes before the part found there). Report files the model does not have, copies and ties with the
  same path from there are one file: `unmatchedFiles`/`unmatchedLines`, `generated…`, `topLevel…` and `ambiguous` count
  per file, each line once. A run none of whose names is a file of the model keeps its names apart.
- `TourFileInfo.titles` is also set for the built-in tours in `tours.builtins`.

## Start check

Extension of `codecivitas.ws/0.1`, additive.
- `ModelStatus.start?: StartInfo`: the facts of this start, sent only while a solution is open:
  - `aicb: "own" | "agent" | "missing" | "off"`: how the analysis comes. `own` means CodeCivitas runs AICB (way 2).
    `agent` means an agent over MCP brings it (way 1). `missing` means AICB was not found. `off` means the window was
    started without AICB on purpose.
  - `aicbFailed?: string`: why AICB could not start.
  - `openedAt: number`: when this start began (ms since 1970).
  - `confirmed?: { by: "export" | "agent"; at: string; now?: true }`: an active AICB session vouched for the model shown
    (`now` when it happened in this start).
  - `later?: true`: the user chose "Later" in this start, in some window.
  - `asked?: { model?: number; planning?: number }`: when the user asked the agent to analyse, or agreed to planning.

  Older servers send no `start`; a view shows no prompt then. The window needs the facts of the start to offer what is
  open, and a model file alone cannot tell whether a session vouched for it.
- View messages: `{ type: "startCheck.later" }` closes the prompt for this start in every window.
  `{ type: "startCheck.ask"; step: "model" | "planning" }` records that the user asked the agent to analyse the
  solution, or agreed to the planning at its cost. It is accepted only from a browser window
  (`capabilities.host === "window"`), otherwise the error is `forbidden`, and only while that step offers the action, so
  two windows ask once. The server then names the ask at the end of every MCP tool result until `codecivitas_look`
  returns it. `look` names the export call and how to set AICB up, or says the user agreed to the planning.
- The core exports the pure `startCheck(status, now)`, `canAsk(check, step)` and the constants `AICB_TOOL`,
  `AICB_INSTALL`, `AICB_UPDATE`, `AICB_MCP_COMMAND`.
- Server options: `ServerOptions.aicbAbsent?: "missing" | "off"` (set by the CLI when a solution opens without AICB).
  `App.servesAgent()` is called by the MCP server so that the start check knows way 1. The confirmation is kept per
  model file (its modification time) in the settings of the solution (`analysisConfirmed`).
- New llm-sim flags for tests: `--mcp`, `--no-export`, `--stale-model`, `--aicb own|fail|broken|hang|missing|off`.

## Zoning from the repository

Additive; no change to `codecivitas.ws/0.1`, core types or `CityRenderer`.

- **File.** `.codecivitas/zoning.json` in the folder of the solution (for a solution filter, the folder of the solution
  it filters, as for tours). Schema `codecivitas.zoning/0.1`, as the home's zoning file but without `solution`:
  `{ schema, solutionName?, entries: ZoningEntry[] }`. `solutionName` is the solution's file name without its ending
  (for a filter, that of the solution it filters; `.sln`, its `.slnx` twin and their filters share it). Entries as in
  the home (`target`, `name`, `kind`, `user?`, `agent?`; layers `form?`, `place?`, `ring?`, `keep?`, `reason?`,
  `agent?`, `at`); `lost` is not written and not read. Targets are the provider's IDs (`t:<project>|<type>`,
  `~n:<project>|<namespace>`), which hold names, not paths.
- **Writing.** `codecivitas zoning export [solution|folder]` writes it from the user's zoning in the home: districts
  first, then types, each sorted by target, fields in a fixed order (same zoning, same bytes); no `solution` path, no
  `lost` entries, no reason or agent name that names an absolute path, only what the reader below takes; refused when
  larger than 16 MB. The server writes it only when the user shares from the window ("Share with the team and
  pulls"), the same way.
- **Reading.** Foreign data, read like a tour file: only from a plain `.codecivitas` folder inside the solution folder
  (no symbolic link or junction), only a plain file of at most 16 MB (`ZONING_FILE_BYTES`), never from a network share,
  never for a model file opened on its own. The whole file is left aside when it is not JSON, has another schema,
  has a `solution` field, a `solutionName` of another solution (case does not matter), no `entries` list, more than
  50,000 entries, or an absolute path (drive, UNC, `~/`, `file://`, `/home/`, `/Users/`, …) in a target, name, reason
  or agent name; in a target also a leading `\` since 0.3.0 (`idNamesAbsolutePath`; in a name, reason or agent name
  `\n` or `\d+` is an escape and allowed). Chains of `..` are relative and allowed. Each entry is then checked strictly:
  a target of at most 1,000 characters without control characters,
  a district's starting with `~` and a type's not; a name with a control character becomes the target; a reason or
  agent name with a control character or direction mark is left out; a time that is not an ISO time reads as
  1970-01-01. Bad entries are skipped and counted. The server logs one line: what it took, or why the file is not used.
- **Precedence.** The home wins. While `<home>/zoning/<name>-<hash>.json` does not exist, the zoning of the file is
  used (layout, cards, `look`, `ModelStatus.planning`: its entries count as planned, so the start check offers no
  planning). It is held in memory; following renamed types writes nothing. The first change of the user or an agent
  writes the whole zoning, with that change, into the home; from then on the home is read, also when the file changes.
  An empty zoning in the home also wins.
  Adopting the repository's zoning later and going back: see "Origin of the zoning". A change of the file while the
  solution is open (a pull) is never taken on its own, also while the home follows the repository: see "Share with the
  team and pulls".
- Server: `ZoningStore.open(home, solution, { seed? })`, `ZoningStore.fromRepository`; `zoning-file.ts`:
  `readZoningFile(dir, solutionName?)`, `readZoningText`, `zoningFileText(entries, solutionName)`,
  `writeZoningFile(dir, text, file?)`, `zoningFileToWrite(place)`, `repositoryZoningSeed(land, log?)`, `landPlaceOf`,
  `zoningFolderOf`, `zoningSolutionName`, `namesAbsolutePath`, `ZONING_FILE`, `ZONING_FILE_BYTES`; `zoning.ts`:
  `zoningEntriesOf(raw, strict?)`.
- **Two lands in one folder** (world contract B-1, 3.4; `land-files.ts`). The repository files of a land lie in the
  folder of its entry: beside a solution (of the solution it filters, for a filter), or in the folder a model file was
  opened with (`--source`); never in one the model names (`landPlaceOf`). The name of the entry, written as
  `solutionName`: a solution's file name without its ending (as always), any other entry's file name with its ending
  (`shop.model.json`), `.` for a folder. The second land in a folder keeps its own files, `bookmarks.<name>.json` and
  `zoning.<name>.json`, `<name>` without the ending `.model.json` or `.json` (`bookmarks.shop.json` for
  `shop.model.json`), lower case with every character outside `[a-z0-9._-]` as `_` and a folder as `_folder`
  (`entryNameSlug`). Reading for the land N: `<kind>.<N>.json` when it is there, else `<kind>.json` unless it names
  another land (`other: true` in the read). Writing: the land's own file when it is there; else `<kind>.json` when
  there is none, it is N's, it names no land, or it cannot be used (the share refuses that one, as before); else the
  land's own file. A land's own file that names another land (two names of one spelling) is never overwritten. The
  watch of a land stamps both files. For a solution alone in its folder nothing changes. A second solution in the folder
  of another now writes its own files: before, sharing its bookmarks was refused ("another solution") and sharing its
  zoning overwrote the other's `zoning.json`.

## Origin of the zoning

Additive: `ModelStatus.zoningOrigin?: ZoningOrigin`, the view message `zoning.origin` with its answer
`zoning.switched`, and the error reasons `zoning-no-repository-plan` and `zoning-nothing-set-aside` (code `bad-zoning`,
no values). The protocol stays `codecivitas.ws/0.1`.

- **Status.** `zoningOrigin` is set with `ready` while a solution is open and there is something to say:
  `{ plan: "repository" | "own", repositoryEntries?, differs?: true, setAside?: { at, entries }, earlier?: { at,
  entries }[], repositoryChanged?, switchedAt? }`. `plan` is "repository" while the home has no zoning of its own and
  the repository's is shown. `differs` means the repository's decides the city otherwise than the plan it follows: per
  target, kind plus form, place, ring and keep of both layers; reasons, times, names, agent names and `lost` entries do
  not count. With "repository" it means the file changed since the city took its plan (`repositoryEntries` then counts
  the file's entries). `earlier` (0.3.0): the plans set aside before `setAside`, newest first. `repositoryChanged`
  (0.3.0): when the server heard the file change into a plan that differs (see "Share with the team and pulls").
  `switchedAt` is the last switch by a window of this server; views drop their undo steps when it changes.
- **Adopt** (`{ type: "zoning.origin", requestId, action: "adopt" }`). The own zoning is set aside in
  `<home>/zoning/<name>-<hash>.set-aside.json` as the newest of the last `ZONING_SET_ASIDE_MAX` (5): `{ schema,
  solution, setAsideAt, entries, earlier?: { setAsideAt, entries }[] }`, the newest at the top (as 0.2.2 and older read
  and write it; they drop `earlier` when they set a plan aside), the others newest first in `earlier`; the oldest beyond
  five goes, and a plan that decides the city as the one set aside now is not kept twice. Nothing is set aside when the
  own zoning is empty or the same as the repository's. Then the home's zoning file becomes `{ schema, solution, from:
  "repository", entries: <copy> }`. A server reads that mark as "no zoning of the user's" and shows the repository's (the
  copy is for older versions; a store without the repository, as `codecivitas zoning export` opens it, finds nothing to
  export). The first change of the user or an agent writes the zoning as the user's own again. While the city follows
  the repository already and the file changed since (`differs`), adopting takes the changed plan and sets nothing aside.
  Refused when the repository brings no usable zoning or the city follows it already.
- **Back** (`action: "back"`, optional `at`). The zoning set aside at `at` (`setAside.at` or one of `earlier`), else
  the newest, is written as the user's own and leaves the list. An own zoning made since the adoption (not empty) is
  set aside as the newest in its place; the set-aside file goes with its last plan. Refused when nothing (or nothing at
  `at`) is set aside.
- **Later** (`action: "later"`, 0.3.0). Drops the question about a changed plan of the repository (`repositoryChanged`)
  for every window until the file changes again; nothing is switched. Answered with `zoning.switched`, `action: "later"`.
- Writes run under the zoning file's lock. The set-aside file is written under a temporary name and renamed: adopt
  renames it before marking the zoning file; back writes the zoning file first and, if the rename fails while an own
  zoning made since was to go aside, writes that zoning back.
- `look` names the origin in one line; adopting, going back and "later" are the user's only (no tool).
- Server: `ZoningStore.origin()`, `adoptRepository()`, `bringBack(at?)`, `repositoryNews()`, `laterRepository()`,
  `setAsidePath`, `ZoningOpenOptions.repository`, `readSetAside`, `readSetAsides`; `zoning-origin.ts`: `planKey`,
  `samePlan`, `setAsidePathOf`, `stageFile`, `FOLLOWS_REPOSITORY`; `zoning-file.ts`: `repositoryZoningReader`;
  `zoning-look.ts`: `zoningOriginLook`. Core: `ZONING_SET_ASIDE_MAX`. View: `app/zoning-origin.ts`
  (`ZoningOriginRequests`, `zoningOriginLine`, `adoptQuestion`, `repositoryChangedNote`, `setAsideText`).

## Bookmarks from the repository

Additive: `Bookmark.fromRepository?: true` and the error reason `bookmark-shared` (value `name`); the protocol stays
`codecivitas.ws/0.1`.

- **File.** `.codecivitas/bookmarks.json` in the folder of the solution (for a solution filter, the folder of the
  solution it filters). Schema `codecivitas.bookmarks/0.1`, as the home's bookmark file but without `solution`:
  `{ schema, solutionName?, bookmarks: Bookmark[] }`, each without `savedAt` (read when there, else 1970) and without
  `fromRepository`. IDs are the provider's (`t:<project>|<type>`), which hold names, not paths.
- **Reading.** Foreign data, read like a tour file: only from a plain `.codecivitas` folder inside the solution folder
  (no symbolic link or junction), only a plain file of at most 16 MB (`BOOKMARK_FILE_BYTES`), read from the opened
  handle and never past the limit, never from a network share, never for a model file opened on its own. The whole file
  is left aside when it is not JSON, has another schema, a `solution` field, a `solutionName` of another solution (case
  does not matter), no `bookmarks` list, more than 200 bookmarks, or an absolute path in a name or ID
  (`namesAbsolutePath`: a folder such as `/users/` or `/home/` counts only from the root, not after a name, `)`, `]`,
  `}`, `@` or `$`, so IDs of Next.js routes such as `app/(admin)/users/page` pass; in an ID a leading `\` counts
  since 0.3.0 (`idNamesAbsolutePath`), not in a name, where `\n` is an escape; chains of `..` never; the zoning file the
  same). No file is opened by a path from this file: a bookmark names
  symbols by ID, and code is opened through the model's files, inside the solution folder. Each bookmark is
  then checked as one from a window (`cleanBookmark`) and stricter: one whose name or ID holds a control or format
  character (direction marks, invisible tag characters, soft hyphens, lone surrogates, private use, line separators,
  Hangul fillers), with more than 50 IDs in `select` or `frame`, or with a name taken already is skipped and counted;
  `focus.kinds` is kept once per kind. Unknown fields are dropped. The server logs one line when what it took or why
  it left the file aside changes.
- **Precedence.** The bookmarks of the file are listed after the user's own, marked `fromRepository: true`, in
  `bookmarks`, `look` and `codecivitas_show { bookmark }`. An own bookmark of the same name (case does not matter) hides
  the shared one; deleting the own one shows it again. `bookmark.delete` of a shared name is refused with `bad-bookmark`,
  reason `bookmark-shared`; `bookmark.save` under its name keeps an own copy. Shared bookmarks do not count against
  `BOOKMARKS_MAX` of the user's own. They are read when the solution opens and with every model shown, when the file
  changed (size, time, file ID), and after a pull while the solution is open (see "Share with the team and pulls");
  renamed types are followed in memory only. The server writes the file only when the user shares from the window.
- **Writing.** `codecivitas bookmarks export [solution|folder] [--name <bookmark>]...` puts the user's own bookmarks (all,
  or those named) into the file: one of the same name is replaced where it stood, a new one comes last, the others are
  written back as the file holds them. No `solution` path, no `savedAt`, no bookmark whose name or ID names an absolute
  path, nothing the reader would not take; fields in a fixed order (same bookmarks, same bytes). Refused when the file
  is there but cannot be used, holds bookmarks this version cannot read (they would be lost), or would exceed 200
  bookmarks or 16 MB.
- `look` names shared bookmarks on a line of their own, quoted, at most 20; `show` with an unknown name lists at most
  20 names, shared ones quoted with "(shared)", and an applied shared bookmark adds "The bookmark is shared in the
  repository (the team's)."
- Server: `bookmark-file.ts`: `readBookmarkFile(dir, solutionName?)`, `readBookmarkText`, `repositoryBookmarks(solutionKey,
  log?)`, `bookmarkFileText(own, existing, solutionName, raw?)`, `writeBookmarkFile`, `bookmarkFileOf`, `BOOKMARK_FILE`,
  `BOOKMARK_FILE_BYTES`, `BookmarkFileError`; `bookmarks.ts`: `BookmarkStore.open(home, solution, { shared? })`,
  `refreshShared()`, `own()`, `cleanBookmark`, `SharedBookmarks`; `bookmark-look.ts`: `bookmarkLookLines`,
  `bookmarkNamesText`.

## Share with the team and pulls

Additive (0.3.0): `ModelStatus.shareFiles?: ShareFiles`, the view message `share` with its answer `shared`, the error
code `share-refused` with the reasons `share-no-folder`, `share-nothing`, `share-unusable`, `share-unreadable`,
`share-none-fits`, `share-too-large`, `share-not-written`; `ZoningOrigin.repositoryChanged` and the action `later`
(see "Origin of the zoning"). The protocol stays `codecivitas.ws/0.1`.

- **Files.** `shareFiles` (`{ bookmarks, zoning }`) names `.codecivitas/bookmarks.json` and `.codecivitas/zoning.json` of
  the solution open as the user finds them: relative to the root of the Git repository the solution lies in (the
  nearest folder above holding `.git`), else to the folder above the solution's, "/"-separated. Set while a solution
  (.sln, .slnx, .slnf) is open whose folder exists on this machine; absent for a model file opened on its own, a
  solution on a network share, the demo, the practice tab and older servers. The window offers "Share with the team"
  only while it is there.
- **Share** (`{ type: "share", requestId, what: "bookmarks" | "zoning" }`, only from a view with host "window"). Writes
  the user's own bookmarks or zoning, as the home keeps them, into the file, as `codecivitas bookmarks export` and
  `codecivitas zoning export` do (same text, same checks, same writer: `shareBookmarks`, `shareZoning`): bookmarks
  that name an absolute path, entries and texts (reasons, agent names) that do, and what a clone would not read are
  left out and counted; the bookmarks the file holds stay, one of the same name is replaced. Nothing runs Git: no add,
  no commit. Answer: `{ type: "shared", requestId, what, file, changed, count, pathsLeftOut, unreadable, lost? }`
  (`changed` false: the file held these bytes already). Refused with `error`, code `share-refused`: `share-no-folder`
  (no values), `share-nothing` (`what`: no own bookmark, or no zoning of the user's; a home that follows the
  repository has none), `share-unusable` (`file`: there but left aside by the reader, not overwritten),
  `share-unreadable` (`file`, `count`: bookmarks this version cannot read would be lost), `share-none-fits` (`what`:
  every own bookmark names a path or would not be read), `share-too-large` (`what`), `share-not-written` (`file`: the
  folder or file is a link or not plain, or the system refused). A widget view gets `no-solution`. The window asks
  first, naming the file.
- **Pulls.** While a solution is open the server looks at both files about once a second (`RepositoryFilesWatch`, by
  size, time of change and file ID) and takes a change once the file stood still for half a second; what the server
  wrote itself is no change. Shared bookmarks are then read again as when the solution opens and every view gets
  `bookmarks` when the list changed; no analysis runs. A changed zoning is never taken on its own, also while the home
  follows the repository: when the repository's plan now decides the city otherwise than the plan it follows, and
  otherwise than the repository's did before, `zoningOrigin.repositoryChanged` names when (one line in the log), and
  the window asks "The zoning plan in the repository has changed – apply it?". `adopt` applies it (as a fresh clone
  opens; an own plan is set aside), `later` drops the question until the file changes again. A change of reasons,
  times or names only, or one that brings what the city follows, asks nothing. A change while no solution is open is
  not asked about: the next open takes the file as before.
- Server: `share-files.ts`: `shareBookmarks`, `shareZoning`, `shareFilesOf`, `gitRootOf`, `RepositoryFilesWatch`,
  `repositoryFileStamp`; `app/share-desk.ts`; `ServerOptions.repositoryWatch` (times, or false). The CLI exports use
  `shareBookmarks` and `shareZoning`. View: `app/share-requests.ts` (`ShareRequests`, `shareFilesOf`, `shareWords`,
  `sharedText`), the button in Places (bookmarks) and in the bar of the build mode (zoning), the note `#zoning-notice`.

## Interface guide practice tab

`startWindow(doc, { guide })` starts the window as the practice tab of the interface guide. The window build writes the
practice city to `dist/window/sample/data/` (`scripts/practice.mjs`, run by the view `bundle` script); the server
serves it with the window under `/view/`. `/view/index.html?guide=<chapter>&lang=<l>[&agent=<name>]` opens the practice
tab: demo bridge, no socket, cookies and localStorage written only in memory. No protocol, core or renderer change.

## look on a shared AICB and on the user's own tour

`look` adds one line when the provider of way 2 runs in AICB's shared mode (`LiveInfo.aicb.shared`): other sessions
see the same analysis, and an AICB of the agent's own started with the shared switch uses it. No line when shared mode
was asked for but AICB works alone, and none on way 1. A tour composed in the window and not saved (no file, origin
`reviewed`, the rule the window uses for "your own tour") reads in `look` and in the answers of `codecivitas_tour` as
"the user's own, composed in the window, not saved yet" (composed from views or taken over from a walk along a
path) instead of "reviewed", with what the agent may do; after the
person's save it reads as before. Text only; no type or protocol changed.

## Sound key and sound settings link

View-internal only; no change to `codecivitas.ws/0.1`, core types or `CityRenderer`.
- The key V switches the sound of whatever runs (first flight, tour, interface guide); `TourSound.soundKey` takes it
  first in the document's capture phase, except in text fields, selects and the Structure tree.
  `TourSound.connect("tour" | "guide", source)` joins the tour and the guide.
- `TourSnapshot.soundProblemReason: SpeechResult | null` (additive), `FlightVoice.problemReason`, optional
  `GuideNarrator.problemReason`, and `GuideCardView.sound.reason`. `soundSettingsHelp(reason)` is true for
  `"no-voice"`, which links the line to the tour sound settings.
- Optional `GuideHost.ended()`: called once when the guide ends; the window closes the guide's open draft.

## MCP tool annotations and server instructions

Every `codecivitas_*` tool carries MCP tool annotations (`server/src/mcp.ts`, `TOOL_ANNOTATIONS`). Hosts decide by
them whether to ask the user before a call; they are not part of what the model reads, and the token budget of the
tool list (2,190) is measured without them.

| Tool | readOnlyHint | destructiveHint | openWorldHint |
|---|---|---|---|
| `codecivitas_look`, `codecivitas_survey` | true | (absent) | false |
| `codecivitas_open`, `codecivitas_show`, `codecivitas_zone`, `codecivitas_propose`, `codecivitas_tour` | false | false | false |

- `look` marks what it gave as read (orders, a tour question, the start check); that receipt counts as reading.
- `tour` `save` writes into `.codecivitas/tours/` a new file, or replaces an unchecked draft (origin `agent`) this run
  started or wrote. Never a reviewed tour, never a file changed on disk since it was read.
- A new tool must get an entry; a test lists them all and checks that no tool would need approval under Codex's
  default rule (read-only, or destructive false and open-world false, a missing hint counting as true).
- The server `instructions` keep the tools, the rule on deleting and the three recipe URIs within their first 512
  characters (some hosts show only the start); a test checks it.
- `focus` names its depth bound (1-5) in its description, since some hosts drop `minimum`/`maximum` from schemas.
- "Send to Codex" (`server/src/codex-question.ts`, `findCodexCli`) runs the Codex CLI by absolute path only:
  `CODEX_APP_RUNTIME_CLI_PATH` or `CODEX_CLI_PATH`; then `codex.exe`/`codex.com` (Windows) or `codex` on absolute
  `PATH` entries, on Windows also the script an npm shim `codex.cmd` starts, run by Node; then on Windows the newest
  copy of the Codex desktop app's CLI. Never through a shell; relative `PATH` entries are skipped; none found answers
  `missing-cli` without running anything.
- `trailSetup` (way 1) returns five snippets in this order: Claude Code `.mcp.json`, Claude Code command line, Codex
  `[mcp_servers.aicb.env]` table, Codex command line, OpenCode. The agent labels stay
  `"Claude Code" | "Codex" | "OpenCode"`.
- Way 2, shared mode: a mediator that ends with exit code 2 while it starts (its shared server ended) is the error
  `server-gone`, like one that ends later; the next start launches a new server.

## Panel Structure

- `VIEW_PANELS` / `ViewPanelId` gain `"structure"` (additive). It is not in `PANELS`, so an agent's scene cannot open it
  (the tool list's token budget), and the server does not take it into `ViewState.panel` (`readViewState` keeps `PANELS`
  only), as with `upkeep`.
- The window shows the city package as a tree: land > region > city > district > building. A district named like its
  parent folds into it. Selection goes both ways through the existing `select` path. Hovering an entry sets
  `NodeState.Hovered` like the pointer in the city. No change to `CityRenderer` or `codecivitas.ws/0.1`.
- Tree sources are a view-internal interface (`TreeSource` in `packages/view/src/ui/structure-tree.ts`). Entries have keys
  of their own and point at the city by model ID (`target`); children may load asynchronously (`children()` returns null
  until `load()` delivers them).
- The key of the window is `O`.
- Folder view and members: the window asks `files.request` (request IDs starting `F`) the first
  time the folder view shows, and again after every new `city` while it shows; it keeps the previous tree only while the
  new answer for the same solution is on its way. Members of a type opened in the tree are asked with `details.request`
  (request IDs `dT...`, at most 24 at once); the answers land in the same details cache as the card's but never replace
  the details that choose a partial type's main file. In the folder view a type row of file k shows the members with
  `file === k`; members without a file stand under the first file; the row under a markup file (file -1) and a type
  without files show all members. A pick on a member selects its building and opens the code at the member
  (`source.request { id: memberId }`), which selects its floor. A double click on a type row opens the code of that file
  (`source.request { id, file }`, `file` left out for -1).
- The window keeps, in its own `localStorage` under `codecivitas.structure`, whether the panel is open and, per solution
  (by `solutionKey`, a short hash, never a path), the view and the expanded keys: at most 4000 keys and 12 solutions.
  Every access is guarded; without storage everything works as before.
- Pointing from the tree replaces the hover through `NodeState.Hovered`: hovering an entry calls
  `ViewApp.point(index)` (null when the pointer leaves the tree, the panel closes, or a new city arrives), which calls
  `CityRenderer.setPointer`. The pointer in the city keeps its quiet hover (`ViewApp.hover`). No node state is written,
  so a change of the pointed entry rewrites no buffer of the whole city.
- `CityRenderer.setPointer?(node: number | null)` (optional, additive): a strong mark on one node. A building takes a
  strong tint in the pointer colour (`#1ad8ff`) and a beacon over its roof (beam, arrowhead, ring of at least 13 CSS px
  radius, dark rim) drawn without depth, so it shows through what stands in front of it. An area (land, region, city,
  district) takes a tint on its plate and a thick outline, and the beacon while it is small on screen. A ping runs from
  the ring only where motion is wanted (not with `prefers-reduced-motion`) and while it costs little. A hidden node
  shows no mark and gets it back when it shows again; `load` ends it; the postcard leaves it out; the camera never
  moves. A renderer without it shows nothing for pointing. Pure logic: `render/pointer-mark.ts`.
- `CityRenderer.screenAim?(node)` (optional, additive): `{ x, y, behind }` in client pixels, also outside the canvas;
  behind the camera, x and y give only the direction. Null without a city, for a node out of range, and for a hidden
  one.
- `RendererStats.pointer?` (additive): `{ node, kind: "building" | "area" | null, pinging }` as drawn.
- The window draws an arrow at the edge of the canvas, with the name of the place (`textContent`), while the pointed
  place lies outside the canvas, under a box over it (card, mini map), or behind the camera (`app/pointer-edge.ts`).
  The arrow slides along its edge past those boxes and moves inwards only where an edge has no room. It is placed
  again on every camera change and on every refresh. Element `#pointer-edge`, not focusable, `aria-hidden`.
- `StructurePanel.clearHover()`: forgets the entry under the pointer and reports `hover(null)`.
- The keys point too: a key that moves through the tree (arrows, Home/End, letters, opening and closing, Enter or
  ArrowDown from the filter) makes the active row point at its place through the same `hover` hook. The keys lead
  until the pointer really moves over the tree or the focus leaves it (then `hover(null)`); rows that scroll under
  a resting pointer do not take the lead.
- Drawn as Visual Studio's Solution Explorer draws a solution: a grey chevron and a 16 px symbol
  per row (`ui/structure-look.ts` chooses it, `ui/structure-icons.ts` draws it). The symbols are written once into the
  document's head as stylesheet images for the day and the night (`iconStyleSheet`; classes `ic-<symbol>`,
  `ac-<private|protected|internal>`, `twisty.branch`). Access marks: private a lock; protected, protected internal and
  private protected a star; internal a house; public none. No frame around the tree or a row; the selection is a flat
  fill with a 2 px accent bar (stronger while the tree has the focus); the active row shows a dotted line while
  focused, unless it is selected and alone.
- `TreeEntry.display?` (additive): the text a row shows instead of `label`; the filter and type-ahead keep reading
  `label`. `TreeEntry.member.icon?` (additive): the member's symbol (a const is a constant, a field of an enum a value).
- Members read as Visual Studio writes them, from `MemberDetailFacts.signature` (`memberLook`): `Name(ParamTypes) :
  Return`, constructors without a return type, `Name : Type` for fields, properties, events and constants,
  `this[Types] : Type`, `operator +(...) : T`, `implicit operator T(...)`, enum values by name. Attributes, parameter
  names, default values, constraints and bodies fall away. A signature that cannot be read leaves the name (`Name()`
  for a method).
- `StructureInput.typeLook?(entry)` (additive): a type's symbol, access and kind word, from its details when they are
  there, else from its roof (gable: a general type). `StructureInput.projects?` `{ loaded, total }`: the top row reads
  `Solution "X" (loaded of total projects)`; loaded means not `Flag.NotAnalyzed`. `StructureInput.accessWords?` names
  the access in a row's name.
- `StructureTree.collapseAll()`: closes all but the top entries (under a filter: for as long as the filter stays).
  `StructurePanel.focusFilter()`; `isSearchKey(e)`: Ctrl+; (Ctrl+ü on a German keyboard) opens the panel and puts the
  focus into its search field.
- The bar over the search field: two view buttons (`aria-pressed`), "Collapse all", "Show the selection in the tree"
  (reveals the place selected last), "Only what the lens shows", "Only changed" (`aria-pressed`); each with `title`
  and `aria-label`.
- A solution without a kept view opens by folders. `hello.files` (optional boolean) says whether
  the server answers `files.request`: with `true` (this server and the demo always, as every request gets `files` or
  an `error`) the view stays by folders and waits; only a guard of 10 times the patience below ends the wait as a fault
  of the server, with a message of its own. With `false` the view asks nothing and falls back to namespaces at once.
  Without the field (an older server, which ignores the request silently) the view falls back when `files` is refused
  or not answered within a time that grows with the city (3 s plus 0.06 ms per node). No time runs while the
  connection is down: a request lost with it is asked again with the next `city` (sent after every `hello`), or after
  that time when none comes. A late answer still counts. A view not chosen by the user is
  stored as `""`, so the default is decided anew.
- `hello` from the server may carry `files: boolean`: `true` when the server answers every
  `files.request` (with `files` or an `error`), `false` when it never does. Absent from older servers. Additive.
- Answers to `details.request` count only for the city they were asked for: the window drops an answer that arrives
  after a newer `city` (view-internal; no protocol change).
- Rows that stay in view on a scroll step are kept; rows are written anew when the rows, the paint, the selection or
  the member being read change.

## Files as Visual Studio shows them

- ViewMessage `files.request` `{ requestId }`; ServerMessage `files` `{ requestId, tree: FileTree }`. Made from the
  model the view's city was built from, once per model (in short turns); a view asks again after a new `city`. Error
  `no-model` before a model is shown. The static demo answers it from `data/files.json`.
- `FileTree` `{ strings, rows, typeRows, types, files, revision? }`: rows in depth-first pre-order, children in display
  order, `FILE_TREE_STRIDE` (5) numbers each: kind, parent row (-1 at the top), name (index into `strings`), ref, aux.
  `FileTreeKind`: 0 solution folder; 1 project (ref: ID, aux: its folder relative to the solution directory, both
  strings); 2 folder (a segment below the project folder, or a whole path relative to the solution inside group 6);
  3 file (ref: `FileTreeFlag` bits 1 generated, 2 markup, 4 no types: known only from `source.files`); 4 type (ref: model
  ID = building ID, string; aux: index into its `files`, -1 for none); 5 types without a source file (per project);
  6 files outside the project folder (per project; at the top: files of the analysis in no project's folder).
- A project's folder is the folder of its project file. A partial type stands under each of its files; a nested type
  under its outer type in the same file; types of a file in source order; folders before files, names case-insensitive
  with numbers by value. A code-behind file (`Main.xaml.cs`) stands under its markup file (`markupFile`); a markup class
  without one there stands under the markup file with aux -1. Every type of the model has at least one row.
- Readers: `fileTreeRows`, `fileTreePath` (path of a file or folder row), `fileTreeRowsOf` (rows of a type ID).
- Members of a type row come from `details.request`: those with `file === aux`, by `start`; `source.request` with the
  member ID, or the type ID and `file: aux`.

## Local source actions and camera controls

- `SourceText.localTools?: true` advertises source actions to the local browser window. Older servers and the static
  demo can omit it. No new MCP tool is required.
- `source.edit { requestId, id, file }` returns `source.draft { requestId, draft: { path, text, revision } }`.
  The draft contains the **whole** UTF-8 file, with LF in transit and an opaque revision. The request identifies
  a type and its file index in the current model. The server resolves the path inside the solution.
- `source.save { requestId, id, file, text, revision }` returns `source.saved { requestId }` or a correlated
  `error`. A different on-disk revision yields `source-conflict`. The byte limit is 128 KiB and the server
  keeps the existing LF or CRLF convention and the UTF-8 BOM. Saves replace the file atomically in its directory,
  so source watchers see the change. Linked files and files with mixed line endings are refused.
- `source.openEditor { requestId, id, file, line, editor }` uses the same source lookup and accepts `vscode`
  or `visualstudio`. It returns `source.opened { requestId }` when the process launches or an error such as
  `editor-missing`. These actions require a local window socket with the server's origin.
- `CityRenderer.setNavigation?(fov, autoTilt)` lets the window choose a 3D vertical field of view (30–75°, 45°
  by default) and preserve manual pitch through zoom. The settings are local to the browser. The scene and 2D
  fallback have no new camera fields.
- The existing `Focus.rest: "isolate"` applies to unrelated areas and buildings, for focused, member and overview
  relationships. Areas represented by aggregate endpoints retain their contents and ancestors.

The window edits `source.draft` in a CodeMirror 6 field, loaded on first use, coloured with the code panel's Shiki
grammar and themes line by line; the protocol is unchanged (LF in transit, the 128 KiB check before
`source.save`).

## AICB interface, final check before 0.1

Checked against AICB 0.5.530.242 on a small and a large solution. Additions and corrections; nothing existing changes
meaning.

- core `AICB_AGENT_TOOLS` (`AICB_MCP_TOOLS=lean,model-export`): the variable an agent's AICB entry needs. Plain
  `aicb mcp` does not list `export_model`. The window's start check, the line `look` gives an agent that has no AICB,
  the command's help and every footprint snippet of `trailSetup` now name it (the command snippets replace an entry,
  and one without the variable took the export tools away).
- `checkModel` reports `missing-list` (an error) when `projects`, `types` or `edges` is no list, or `members` or
  `memberEdges` is there and no list, and checks nothing further. The server refuses any other file that has the
  schema but not the shape of a model as `invalid-model` with a sentence, instead of failing on it.
- provider-aicb: a call that fails because the AICB process ended says so ("AICB ended during the analysis …", code
  unchanged: `export-failed`, `call-failed`), and a start that fails because the process ended before it answered
  says that, both with AICB's last stderr lines (at most three, 200 characters each; its routine log entries of
  level info and below are left out). `applyDomainRules` with `[]` takes an
  answer without `domainRuleCount` as an empty map: AICB writes nothing and names no count when there was nothing to
  remove.
- provider-aicb: the head of a model file vouches for the file only to the AICB version that wrote it. After an
  update of AICB the first export writes the file again, once: the revision covers the sources, not the analyser.
- Way 2: when the provider leaves a model file as it was (`unchanged`) and the server cannot read that file, the
  server removes it (its own file under the home) and exports once more. Before, the file was vouched for on every
  start while the sources stayed the same.
- Way 2: the domain map is written by a provider that runs; one that ended since its start is replaced first, as for
  the layer rules.
- core `projectNameLayers`: the version of the provider is read from `source.providerVersion` again (the pattern
  matched no version), so an analysis from AICB 0.5.530.223 on that states no `layerByName` says that no project's
  name gives a layer, also for later version lines (0.5.600 and up).

## Labels as boards and neon (view)

- `LabelCandidate.roof?`: the label names the building whose roof its anchor stands above (`signCandidates`,
  `selectedCandidates`, landmarks). With `LabelStyle.legs?` (pixels, `SIGN_LEGS_PX` = 5) its plate stands that much
  above the usual place, on two legs; `PlacedLabel.legs?` says so and is not part of `drop`. The legs count in the
  overlap grid. `LabelStyle.tracking?` (em) and `PlacedLabel.tracking?` (pixels): wide capitals; `width` includes it.
- `LABEL_STYLES[City].plate` is now true (not on building land). A plate below its anchor stands lower by its padding.
- `FrameKind` gains `Glow` (4), `GlowKept` (5), `Shadow` (6); `FrameQuad.part` gains `"leg" | "shadow" | "glow"`,
  `FrameQuad.radius?`, `FrameQuad.reach?`. `frameQuads(label, look?)`: without a look the plain plate as before.
- `render/label-look.ts`: `LABEL_LOOKS` per `LabelKind` (rim, shadow, glow, `lit`, `kept`), `plainLook` (lowest
  graphics level), `signTube(color)` (frame by day, light at night, in the colour of the node), `labelInks` (a colour
  the label brings always wins), `GlyphStyle` bits. Both renderers read it; a renderer without it shows plain plates.
- Label shader: `aNight` is a `vec4` (w: `GlyphStyle` bits); quads without a glyph carry radius and reach in `aUv`.
  Still one draw call. No uniform of time: the light is still. While a lens asks (`uDusk`), light stays only where
  `kept`, and the colour of a project turns plain.
- `LabelLayer.setEffects(on)`: the renderer calls it with `level > 1`.
- `THEME.signShadow`, `THEME.signLegNight`.
- `flatLabelPaint(kind, plate, light, own, project, thin?)` in `flat/flat-paint.ts`: the same dress on the 2D map, without legs.
- `LabelCandidate.thin?` and `Tag.thin?`: a name of lower rank than its kind (the names abroad and of agents, which
  are landmarks) has the thin frame of a sign (`THIN_RIM` = 1 px, `thinLook(look)`); the strong frame stays with
  cities, landmarks and the selection. Building sites keep theirs.

## From the editor into the city (`codecivitas show`)

The lock folder of the command line (`<home>/running/`), additions in 0.2:

- Lock record (`<key>.json`, format 1 unchanged): optional `folder`, the real path of the folder of the solution shown
  (paths of its model are relative to it). Absent until known, and in locks of versions before 0.2.
- Ask (`<key>.ask-<id>.json`): optional `show: { path, line? }`, an absolute path (at most 4096 characters, no control
  characters) and a line from 1 to 10 000 000. An ask whose `show` is not clean is not answered. Versions before 0.2
  ignore `show` and only bring their window up.
- Answer (`<key>.answer-<id>.json`): optional `jump: { status, file?, line?, type?, member?, how?, window?,
  durationMs?, reason? }`. `status`: `shown` | `unknown-file` | `no-type` | `no-city` | `outside` | `refused`; `how`:
  `member` | `type` | `nearest` | `file`; `window`: `flown` | `opening` | `timeout` | `rejected`. The answer to a `show`
  is written once the window flew (at most about 4 s after the ask).
- The server selects only inside the folder of the solution it shows, by the exact path relative to it; never by a
  file's name or tail, never for a path the model names outside the folder.
- Protocol `codecivitas.ws/0.1`: unchanged. A jump is sent as a `scene` with `origin: "tour"` and no `tour` field: a
  scene the user started, applied at once, never held back as a suggestion.
- core: `editorPlaceOf(model, { path, line? })` (new, pure).

## Grown anew (view)

No contract changes. A start of `STANDS` (`render/growth.ts`) in `CityRenderer.grow` stands from the first frame; only
the others rise. A build-up in which some buildings stand and others rise (a reload, "grown anew") is drawn by the 2D
map building by building: the rising ones leave their tiles and grow from the middle of their lots over the map that
stands; a build-up in which every building rises (a new city) grows tile by tile. In the city in 3D a far-view block
stands as long as one of its buildings stands. The choice of buildings is pure in `view/src/app/new-growth.ts`: only
types of kind `added` (from the chronicle report since the last visit, or from `changes` since the previous analysis)
rise; renamed, moved and changed ones stand.

## Checking files (`codecivitas validate`)

One check for every public format, as a command of the published package and, in a clone, as `pnpm validate`
(`packages/core/scripts/validate.mjs`, a thin wrapper). The logic exists once: `core/src/validate-data.ts` (what a
file is, what a schema error says, the checks beyond the schema; no Node APIs) and `cli/src/validate.ts` (files, the
schema validator, text and JSON). The schemas are shipped with the package (`dist/schema/`); the validator (Ajv, draft
2020-12, strict) is loaded only by this command.

`codecivitas validate <file>... [--strict] [--json] [--model <file>] [--result <file>]`

- **Format.** The `schema` field decides (`detectFormat`); the file name only where there is none
  (`*.model.json`, `*.scene.json`, `*.tour.json`, `*.proposal.json`, `zoning.json`, `bookmarks.json`). A name that says
  another format than the field: error `format-mismatch`, and the file is checked as its field says. A known format
  in another version: error `unsupported-version`, nothing else is checked. A `schema` text of no known format:
  `unknown-schema`. Neither: `unknown-format`. The answer of `export_model` carries the model's schema name and is told
  apart by `outputPath` without the model's lists (`export-result`).
- **Levels.** `error`: the file breaks the format. `warning`: readable, and doubtful or contradictory. `info`: worth
  knowing. `IssueLevel` in `core/src/check.ts`; `checkModel` and `checkConformance` use the same three.
- **Exit code.** 0: every file passed. 1: a file has an error, or with `--strict` a warning; also a file that cannot be
  read or is no JSON (`file-not-read`, `not-json`). 2: the call lacks something (no file, `--model` or `--result`
  unreadable, `--model` no valid model, an unknown option).
- **A finding** (`Finding`): `level`, `code`, `path` (JSON pointer, "" for the file), `message`, and where it helps
  `expected` and `actual`. Schema errors are `schema-<keyword>` (`schema-required`, `schema-enum`, `schema-type`, …)
  with the field, the allowed values or the bound as `expected` and the value found as `actual`; an error that only
  wraps others (`oneOf`, `anyOf`, `if`) is left out where a branch says more.
- **`--json`**: `{ ok, strict, errors, warnings, infos, files: [{ file, format, ok, errors, warnings, infos, findings,
  summary?, bytes?, ms }] }`. The text form names at most 30 findings per file, errors first.
- **`--strict`**: warnings fail; `field-outside-schema` becomes a warning.
- **`--model`**: the model a scene, tour or proposal speaks about (itself checked against the schema first, compact
  relations expanded). Scene: `unknown-symbol`, `ambiguous-symbol` (warnings). Tour: `outdated-station` (warning),
  `symbol-not-checked` (a member, and the model has none). Proposal: `checkProposal` with the model (`proposal-<code>`
  errors, notices as information). Without it: `symbols-not-checked`, `targets-not-checked` (information), and a
  proposal is checked for its shape alone (`checkProposalShape`: which fields an operation takes).
- **`--result`** (one model file): the saved answer of `export_model`, checked against its schema
  (`result-schema-…`) and compared with the file. The `path` of a `result-schema-…`, `count-…` or
  `counts-not-compared` finding points into the answer.

**What a provider may rely on** (from 0.3.0). `codecivitas validate` is a public interface: a provider may call it in
its own tests and in CI. Stable are the exit codes 0, 1 and 2, the options, and the field names of the `--json` output
with their meaning. With `--json`, exit codes 0 and 1 come with exactly one JSON object on stdout; with exit code 2
stdout is empty and stderr says what was wrong with the call. An exit code 1 without JSON is no verdict on a file: the
command could not run (Node.js older than 24, an unexpected error; stderr says which). New fields and new finding
codes may be added: a reader skips what it does not know. `message`, `expected`, `actual`, `summary` and the text form
are for people, and their wording may change. `--strict` may become stricter with a new version, because new warnings
are added: whoever does not want that pins the exact version.

Codes beyond the schemas. A model that is deliberately small gets none of them: a missing part, analysis or optional
field is never a finding.

| Level | Codes |
|---|---|
| error (`checkModel`; the server refuses such a model) | duplicate IDs, references that lead nowhere, spans, reserved IDs; `duplicate-edge`, `member-edges-without-members`, `bad-member-edges-compact`, `bad-member-edge-row`, `duplicate-member-edge-kind` |
| error (`checkConformance` only) | `count-missing`, `count-mismatch` (against the answer of `export_model`); `outer-cycle` (nested types that contain each other over more than one step) |
| warning, structure | `self-edge`, `member-edge-without-type-edge`, `member-edges-forms-differ`, `unsorted-member-edge-kinds`, `generated-over-count`, `member-loc-over-span`, `member-outside-span`, `members-over-count`, `absolute-path`, `backslash-path`, `no-files`, `type-in-unanalyzed-project`, `unknown-overrides`, `overrides-own-type`, `unknown-implements`, `flag-kind-mismatch` (`enumMember`, `primary`, `implicit` on a member of another kind) |
| warning, what the file says about itself | `source-count-mismatch` (`source.counts`), `part-without-data` (`source.parts` names a part the file does not hold), `facts-without-analysis` (facts of an analysis without `analyses.<name>`), `result-revision-mismatch`, `result-parts-mismatch`, `result-schema-mismatch` |
| warning, analyses | `usage-roots-count`, `unknown-not-judged-project`, `root-without-kind`, `root-kind-without-root`, `unknown-reached-via`, `usage-not-carried` (a usage on an enum member or an implicit or primary constructor), `value-and-explicitly-none`, `unknown-tested-by`, `total-below-list`, `list-over-cap`, `propagated-effect-not-in-effects`, `effects-via-not-propagated`, `unknown-effects-via`, `bad-note-file`, `layer-rule-without-rule`, `bad-layer-rule`, `ranked-as-unknown-layer`, `not-run-with-results`, `unknown-lifecycle-ref`, `reason-without-uncertain`, `implementations-not-inject`, `unknown-implementation`, `unknown-cycle-node`, `cycle-path-outside-nodes`, `unknown-route-ref`, `duplicate-operation-id`, `unknown-http-call-ref`, `constant-and-expression`, `unknown-registration-ref`, `unknown-refactor-member`, `stale-restore-over-count`, `unknown-audit-project`, `duplicate-package`, `outside-project-in-solution`, `references-without-analysis`, `unknown-not-read-project` |
| information | `other-part`, `other-analysis`, `other-edge-kind` (a name this version does not describe: an addition, or a typo), `field-outside-schema` (one per kind of place, with the number of places; not for `x-` fields), `counts-not-compared`, and for a scene `metric-without-effect`, `path-without-effect`, `health-view-without-effect`, `focus-without-selection` |

Each code is listed at most 20 times per file (`ISSUES_PER_CODE`), then one line says how many there are in all; a
schema error counts per keyword and kind of place (every type is one kind), a missing field also per field. `errors`,
`warnings` and `infos` count the findings listed. A reference into `members` is judged only when the model lists members (an empty list counts as none).

Measured: a real model of 126 MB (5,518 types, 60,004 members, 53,151 relations, 183,771 compact member relations)
in about 1.6 s, a generated one of 184 MB (100,000 types, 627,458 relations) in about 2.1 s, each with reading the
file, the schema and the checks. A file is read in one piece, so the limit is what Node holds as one text (about
500 MB).

**Schema and types in step.** `core/test/schema-parity.test.ts` reads the interfaces of `model.ts`, `scene.ts`,
`tour.ts`, `proposal.ts` and `provider.ts` (`core/test/ts-shapes.ts`, no compiler) and compares them with the
schemas: every field, required or optional, every closed list and limit, the analyses and the parts. A difference
that is meant is listed in the test with its reason (`MEANT`); any other fails the test with the place. Found by it
and corrected in the model schema: `analyses.diagnostics.staleRestore` and `inStaleRestore`, `staleRestore` on a
diagnostic item, `analyses.insights.solutionKnown` and `degradedProducers` (all written by AICB before, none in the
schema). `server/test/repository-schemas.test.ts` does the same for the zoning and bookmark files against their
writers and readers.

**Examples.** `core/test/examples.test.ts`: every example of `schema/examples/` passes schema and checks and gives a
city; `minimal.model.json` holds exactly the required fields; `members.model.json` and `compact-edges.model.json` say
the same; `custom-provider.model.json` is, byte for byte, what `examples/reference-provider/provider.mjs` writes; a
model with unknown fields, an unknown relation kind, part and analysis is valid and gives the same city.

## Test data

```
pnpm build
node packages/sample/dist/cli.js --preset S --out sample.model.json   # tiny | S (2k) | M (20k) | L (100k types)
node packages/core/scripts/validate.mjs sample.model.json              # codecivitas validate; no argument = examples and fixtures
```

`generateModel` takes `shape`: `tangled` (default; the generator as it always was, one knot of most of the solution)
or `layered`. With `layered`, relations follow the layers (Web/Api → Worker → Core → Contracts, Infrastructure → Core
through interfaces, tests → production) and domains, with small cycles inside projects, a few relations against the
stream and city cycles of at most three cities. Projects, types, members, names and roots are the same as with
`tangled`; only the relations differ. CLI: `--shape layered`; the stability suite measures it with
`CODECIVITAS_SHAPE=layered`.
