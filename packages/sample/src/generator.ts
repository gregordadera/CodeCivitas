/**
 * Deterministic generator for synthetic models (`codecivitas.model/0.1`).
 *
 * Same options and seed → byte-identical model. Used for the sample city, tests and benchmarks,
 * so every package can work without AICB.
 *
 * Shape of the generated solution:
 * - Projects named <Solution>.<Domain>.<Layer>, in dependency order: lower index = more foundational.
 *   Cross-project edges mostly point from higher to lower index; about 5 % run against the stream.
 * - Test projects, one project that could not be analysed, entry points in hosting projects.
 * - Log-normal sizes, preferential attachment for edge targets (some types become hubs).
 * - The relations come in two shapes (`GenerateOptions.shape`). `tangled`, the default and the generator as it always
 *   was: inside a project any type may refer to any other, so at size L most types hang in one cycle. `layered`: the
 *   relations follow layers and an order inside each project, cycles stay small (see `layeredEdges`). Projects,
 *   types, members and names are the same in both; only the relations differ.
 */

import {
  MODEL_SCHEMA,
  projectId as makeProjectId,
  typeId as makeTypeId,
  memberId as makeMemberId,
  type Access,
  type Edge,
  type KnownEdgeKind,
  type Member,
  type MemberKind,
  type Model,
  type NotesAnalysis,
  type Project,
  type TypeKind,
  type TypeNode,
} from "@codecivitas/core";
import { simulateReferences } from "./references.js";
import { simulateUsage } from "./usage.js";
import { simulateWiring } from "./wiring.js";

export interface GenerateOptions {
  /** Number of types, including nested and test types. */
  types: number;
  seed?: number;
  /** Default: derived from `types`. */
  projects?: number;
  /** Include members. Default: true up to 20 000 types. */
  members?: boolean;
  /** Include relations between members (`memberEdges`). Default: whenever members are included. */
  memberEdges?: boolean;
  /** Average outgoing aggregated edges per type. Default 6. */
  edgesPerType?: number;
  /** Solution name. Default "Sample". */
  name?: string;
  /** Name a spelling for code notes, as an analyser does (`analyses.notes`). Default true. */
  notes?: boolean;
  /**
   * Add a simulated analysis of use (`analyses.usage`, `usage` on types and members, one `keep` note; see
   * `usage.ts`). Default true. Without it the lens Unused shows its first stage: types without incoming relations.
   */
  usage?: boolean;
  /**
   * Add simulated packages, projects outside the solution and unresolved references (`analyses.references`; see
   * `references.ts`). Default true. They become the harbour, the neighbour countries and the border crossings.
   */
  references?: boolean;
  /**
   * Add simulated side effects, lifecycles, registrations, insights and routes (the parts of AICB 0.5.530.215; see
   * `wiring.ts`). Default false, so a model without it stays as it was.
   */
  wiring?: boolean;
  /**
   * Add four small projects for the special places of the city: `<Solution>.SharedKernel`, which every
   * other project uses (the market), `<Solution>.Benchmarks` (it uses BenchmarkDotNet), `<Solution>.Demo` and the
   * test project `<Solution>.IntegrationTests`, each with a few types that use the production code. Default false,
   * so a model without it stays as it was. They come on top of `types`; projects, types, members and relations of
   * the model without them stay, a few types of every project gain a relation to the kernel, and the simulated
   * analysis of use (with its one keep note) reads the larger model.
   */
  special?: boolean;
  /**
   * How the relations between types run. Default `tangled`: the generator as it always was, byte for byte; at size L
   * most types lie in one cycle, so nearly every type affects nearly the whole solution. `layered`: as real solutions
   * mostly are. Hosts depend on the application layer, that on the core, the core on the contracts; infrastructure
   * implements the interfaces of the core; tests depend on the project they test. Inside a project the namespaces
   * and the types have an order too. Cycles are small (a few types in one namespace, rarely a few hundred at size
   * L), and a few relations run against the stream between namespaces and between projects. Same projects, types,
   * members and names as `tangled`, a comparable number and mix of relations.
   */
  shape?: ModelShape;
}

/** See `GenerateOptions.shape`. */
export type ModelShape = "tangled" | "layered";

/** The shapes, in the order `--shape` lists them. */
export const MODEL_SHAPES: readonly ModelShape[] = ["tangled", "layered"];

/**
 * The spelling of code notes the sample names, the same as the analyser of real models (AICB) writes into
 * `analyses.notes`: a one-line XML comment above the declaration. Readers take it from the model, never from here.
 */
export const SAMPLE_NOTES: NotesAnalysis = {
  version: 1,
  syntax: {
    keep: {
      example: '/// <ai keep="<reason>" />',
      pattern: '^[ \\t]*///[ \\t]*(?:<ai(?:[ \\t]+|>[ \\t]*))?(?:[A-Za-z_][A-Za-z0-9_]*[ \\t]*=[ \\t]*"[^"]*"[ \\t]+)*keep[ \\t]*=[ \\t]*"(?<reason>[^"]*)"',
    },
    caution: {
      example: '/// <ai caution="<reason>" />',
      pattern: '^[ \\t]*///[ \\t]*(?:<ai(?:[ \\t]+|>[ \\t]*))?(?:[A-Za-z_][A-Za-z0-9_]*[ \\t]*=[ \\t]*"[^"]*"[ \\t]+)*caution[ \\t]*=[ \\t]*"(?<reason>[^"]*)"',
    },
  },
  placement: "lineBeforeDeclaration",
};

export const PRESETS = {
  tiny: { types: 40, shape: "layered" },
  S: { types: 2_000, shape: "layered" },
  M: { types: 20_000, shape: "layered" },
  L: { types: 100_000, shape: "layered" },
} as const satisfies Record<string, GenerateOptions>;

export type PresetName = keyof typeof PRESETS;

const DOMAINS = [
  "Billing", "Orders", "Catalog", "Identity", "Shipping", "Payments", "Search", "Reporting", "Inventory",
  "Notifications", "Pricing", "Customers", "Analytics", "Scheduling", "Documents", "Messaging", "Audit", "Media",
];
const LAYERS = ["Contracts", "Core", "Infrastructure", "Worker", "Api", "Web"] as const;
const LAYER_OF: Record<(typeof LAYERS)[number], string> = {
  Contracts: "Domain",
  Core: "Domain",
  Infrastructure: "Infrastructure",
  Worker: "Application",
  Api: "Presentation",
  Web: "Presentation",
};
const SUB_NAMESPACES = [
  "Models", "Services", "Handlers", "Internal", "Extensions", "Validation", "Mapping", "Events", "Queries",
  "Commands", "Storage", "Options", "Http", "Caching",
];
const NOUNS = [
  "Invoice", "Order", "Customer", "Product", "Price", "Tax", "Cart", "Shipment", "Account", "Token", "Session",
  "Report", "Rule", "Policy", "Payment", "Address", "Stock", "Discount", "Coupon", "Ledger", "Refund", "Quote",
  "Channel", "Tenant", "Schedule", "Document", "Upload", "Webhook", "Batch", "Snapshot",
];
const CLASS_SUFFIXES: { suffix: string; role?: string }[] = [
  { suffix: "Service", role: "Service" },
  { suffix: "Repository", role: "Repository" },
  { suffix: "Handler", role: "Handler" },
  { suffix: "Validator" },
  { suffix: "Factory", role: "Factory" },
  { suffix: "Mapper" },
  { suffix: "Provider" },
  { suffix: "Builder" },
  { suffix: "Client" },
  { suffix: "Cache" },
  { suffix: "Calculator" },
  { suffix: "" },
  // Public services (police station to power plant; "Client" above is the customs gate).
  { suffix: "AuthorizationHandler" },
  { suffix: "RetryPolicy" },
  { suffix: "HealthCheck" },
  { suffix: "EventPublisher" },
  { suffix: "Module" },
];

// ---------------------------------------------------------------------------------------------

/** mulberry32: small, fast, deterministic. */
function createRng(seed: number) {
  let a = seed >>> 0;
  const next = () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  return {
    next,
    int: (min: number, max: number) => min + Math.floor(next() * (max - min + 1)),
    pick: <T>(list: readonly T[]): T => list[Math.floor(next() * list.length)]!,
    chance: (p: number) => next() < p,
    normal: () => {
      const u = Math.max(next(), 1e-12);
      return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * next());
    },
    weighted: <T extends string>(weights: readonly (readonly [T, number])[]): T => {
      const total = weights.reduce((s, [, w]) => s + w, 0);
      let r = next() * total;
      for (const [v, w] of weights) {
        r -= w;
        if (r < 0) return v;
      }
      return weights[weights.length - 1]![0];
    },
    /** Index biased toward 0 (preferential attachment). */
    skewed: (n: number, power = 2.5) => Math.min(n - 1, Math.floor(n * Math.pow(next(), power))),
  };
}
type Rng = ReturnType<typeof createRng>;

const KIND_WEIGHTS = [
  ["class", 70],
  ["interface", 12],
  ["record", 6],
  ["enum", 6],
  ["struct", 3],
  ["recordStruct", 1],
  ["delegate", 2],
] as const satisfies readonly (readonly [TypeKind, number])[];

const EDGE_WEIGHTS = [
  ["use", 45],
  ["call", 35],
  ["inject", 8],
  ["inherit", 8],
  ["event", 4],
] as const satisfies readonly (readonly [KnownEdgeKind, number])[];

interface ProjectPlan {
  project: Project;
  layer: (typeof LAYERS)[number] | "Tests";
  dir: string;
  typeIds: string[];
  namespaces: string[];
  /** The domain of the name (`Billing` for `Sample.Billing2.Core`); the subject of a test project. */
  domain: string;
  /** For a test project: the project it tests. */
  subject: ProjectPlan | null;
}

export function generateModel(options: GenerateOptions): Model {
  const seed = options.seed ?? 7;
  const rng = createRng(seed);
  const totalTypes = Math.max(1, Math.floor(options.types));
  const withMembers = options.members ?? totalTypes <= 20_000;
  const edgesPerType = options.edgesPerType ?? 6;
  const sln = options.name ?? "Sample";
  const shape = options.shape ?? "tangled";
  if (!MODEL_SHAPES.includes(shape)) throw new Error(`Unknown shape "${String(shape)}". Use one of: ${MODEL_SHAPES.join(", ")}`);
  const projectCount = Math.max(2, options.projects ?? Math.min(400, Math.round(Math.sqrt(totalTypes) / 2.2) + 1));

  // --- projects --------------------------------------------------------------------------------
  const plans: ProjectPlan[] = [];
  const usedNames = new Set<string>();
  const testCount = projectCount >= 4 ? Math.max(1, Math.round(projectCount * 0.15)) : 0;
  const prodCount = projectCount - testCount;

  for (let i = 0; i < prodCount; i++) {
    // Layer order follows dependency rank: Contracts and Core first, hosts last.
    const layer = LAYERS[Math.min(LAYERS.length - 1, Math.floor((i / prodCount) * LAYERS.length))]!;
    const domain = rng.pick(DOMAINS);
    let name = `${sln}.${domain}.${layer}`;
    for (let n = 2; usedNames.has(name); n++) name = `${sln}.${domain}${n}.${layer}`;
    usedNames.add(name);
    const dir = `src/${name}`;
    plans.push({
      project: { id: makeProjectId(name), name, path: `${dir}/${name}.csproj`, folder: `src/${domain}`, isTest: false, analyzed: true },
      layer,
      dir,
      typeIds: [],
      namespaces: [],
      domain,
      subject: null,
    });
  }
  for (let i = 0; i < testCount; i++) {
    const target = plans[rng.int(0, prodCount - 1)]!;
    let name = `${target.project.name}.Tests`;
    for (let n = 2; usedNames.has(name); n++) name = `${target.project.name}.Tests${n}`;
    usedNames.add(name);
    const dir = `tests/${name}`;
    plans.push({
      project: { id: makeProjectId(name), name, path: `${dir}/${name}.csproj`, folder: "tests", isTest: true, analyzed: true },
      layer: "Tests",
      dir,
      typeIds: [],
      namespaces: [],
      domain: target.domain,
      subject: target,
    });
  }
  const unanalyzed: Project | null =
    projectCount >= 5
      ? { id: makeProjectId(`${sln}.Legacy.Reports`), name: `${sln}.Legacy.Reports`, path: `src/${sln}.Legacy.Reports/${sln}.Legacy.Reports.vbproj`, folder: "src/Legacy", isTest: false, analyzed: false }
      : null;

  // --- distribute types ------------------------------------------------------------------------
  const weights = plans.map(() => Math.exp(rng.normal() * 0.8));
  const weightSum = weights.reduce((a, b) => a + b, 0);
  const quotas = weights.map((w) => Math.max(1, Math.floor((w / weightSum) * totalTypes)));
  let assigned = quotas.reduce((a, b) => a + b, 0);
  for (let i = 0; assigned < totalTypes; i = (i + 1) % quotas.length, assigned++) quotas[i]!++;
  // Every project keeps at least one type while there are enough. With more projects than types, a floor of one could
  // never be brought down to the total (the generator hung): then, once all are down to one, the last projects (tests
  // first, then the hosts) give theirs up and stay empty, as few as possible.
  for (const floor of plans.length > totalTypes ? [1, 0] : [1]) {
    for (let i = quotas.length - 1; assigned > totalTypes && quotas.some((q) => q > floor); i = (i - 1 + quotas.length) % quotas.length) {
      if (quotas[i]! > floor) {
        quotas[i]!--;
        assigned--;
      }
    }
  }

  // --- types -----------------------------------------------------------------------------------
  const types: TypeNode[] = [];
  const members: Member[] = [];
  const typeIndex = new Map<string, TypeNode>();

  plans.forEach((plan, pi) => {
    const quota = quotas[pi]!;
    plan.namespaces = makeNamespaces(rng, plan.project.name, quota);
    const taken = new Set<string>();
    let produced = 0;

    const add = (t: TypeNode) => {
      types.push(t);
      typeIndex.set(t.id, t);
      plan.typeIds.push(t.id);
      produced++;
      if (withMembers) members.push(...makeMembers(rng, plan.project.name, t));
    };

    if ((plan.layer === "Api" || plan.layer === "Web" || plan.layer === "Worker") && quota > 0) {
      add(makeType(rng, plan, plan.project.name, "Program", "class", taken, { role: "EntryPoint", roleSource: "fact", modifiers: ["static"], access: "internal" }));
    }

    while (produced < quota) {
      const ns = plan.namespaces[rng.skewed(plan.namespaces.length, 1.2)]!;
      const kind = plan.layer === "Tests" ? "class" : rng.weighted(KIND_WEIGHTS);
      const { name, role } = typeName(rng, kind, plan);
      const t = makeType(rng, plan, ns, name, kind, taken, role ? { role, roleSource: plan.layer === "Api" && role === "Controller" ? "fact" : "inferred" } : {});
      add(t);
      if (kind === "class" && produced < quota && rng.chance(0.03)) {
        const nested = makeType(rng, plan, ns, `${rng.pick(NOUNS)}Entry`, "recordStruct", taken, { outer: t, access: "private" });
        add(nested);
      }
    }
  });

  // --- edges -----------------------------------------------------------------------------------
  const edgeMap = new Map<string, Edge>();
  /** Adds a relation or, when it is there, its count; true for a new one. */
  const addEdge = (from: string, to: string, kind: KnownEdgeKind, count: number, uncertain: boolean): boolean => {
    if (from === to) return false;
    const key = `${from}\u0000${to}\u0000${kind}`;
    const existing = edgeMap.get(key);
    if (existing) {
      existing.count += count;
      return false;
    }
    const e: Edge = { from, to, kind, count };
    if (uncertain) e.uncertain = true;
    edgeMap.set(key, e);
    return true;
  };

  const prodPlans = plans.filter((p) => !p.project.isTest);
  if (shape === "layered") layeredEdges(rng, seed, plans, typeIndex, edgeMap, addEdge, edgesPerType, totalTypes);
  else plans.forEach((plan, pi) => {
    for (const fromId of plan.typeIds) {
      const from = typeIndex.get(fromId)!;
      if (from.kind === "enum" || from.kind === "delegate") continue;
      const k = Math.round(edgesPerType * Math.exp(rng.normal() * 0.6) * (from.kind === "interface" ? 0.3 : 1));
      for (let j = 0; j < k; j++) {
        let targetPlan: ProjectPlan;
        if (plan.project.isTest) {
          targetPlan = rng.chance(0.3) ? plan : prodPlans[rng.int(0, prodPlans.length - 1)]!;
        } else if (rng.chance(0.6) || pi === 0) {
          targetPlan = plan;
        } else if (rng.chance(0.05)) {
          targetPlan = prodPlans[rng.int(0, prodPlans.length - 1)]!; // against the stream
        } else {
          targetPlan = prodPlans[rng.int(0, Math.max(0, Math.min(pi, prodPlans.length) - 1))]!;
        }
        if (targetPlan.typeIds.length === 0) continue;
        let kind = rng.weighted(EDGE_WEIGHTS);
        let to = typeIndex.get(targetPlan.typeIds[rng.skewed(targetPlan.typeIds.length)]!)!;
        if (kind === "inherit") {
          // inherit from interfaces or abstract classes; try a few times to find one
          for (let tries = 0; tries < 4 && to.kind !== "interface" && !to.modifiers?.includes("abstract"); tries++) {
            to = typeIndex.get(targetPlan.typeIds[rng.int(0, targetPlan.typeIds.length - 1)]!)!;
          }
          if (to.kind !== "interface" && !to.modifiers?.includes("abstract")) kind = "use";
        }
        if (kind === "call" && (to.kind === "enum" || to.kind === "delegate")) kind = "use";
        const count = kind === "inherit" || kind === "inject" ? 1 : 1 + Math.floor(-Math.log(Math.max(rng.next(), 1e-9)) * 2);
        addEdge(from.id, to.id, kind, count, rng.chance(0.02));
      }
    }
  });

  // Forgotten code for the lens Unused: a few types nobody refers to, and an island of three that only refer to
  // each other. Chosen from a random stream of their own; only edges change, the types stay as they are.
  if (totalTypes >= 30) forget(createRng(seed ^ 0xdead), prodPlans.slice(1), typeIndex, edgeMap, addEdge, shape === "layered");

  // Projects for the special places, only on request and from a random stream of their own: everything before stays.
  if (options.special) {
    const srng = createRng(seed ^ 0x5bec1a1);
    // What a benchmark, a demo or an integration test exercises: the code that does something, not the contracts.
    const working = prodPlans.filter((p) => p.layer !== "Contracts");
    const exercised = working.length > 0 ? working : prodPlans;
    const specs = specialProjects(sln, options.references ?? true);
    for (const spec of specs) {
      const plan: ProjectPlan = { project: spec.project, layer: spec.layer, dir: spec.dir, typeIds: [], namespaces: [spec.project.name], domain: "", subject: null };
      const taken = new Set<string>();
      spec.types.forEach((name, k) => {
        const entry = name === "Program";
        const t = makeType(srng, plan, spec.project.name, name, spec.kernel && /^I[A-Z]/.test(name) ? "interface" : "class", taken, entry ? { role: "EntryPoint", roleSource: "fact", modifiers: ["static"], access: "internal" } : spec.kernel ? {} : { modifiers: ["sealed"] });
        types.push(t);
        typeIndex.set(t.id, t);
        plan.typeIds.push(t.id);
        if (withMembers) members.push(...makeMembers(srng, spec.project.name, t));
        // The entry point starts the others; every type uses a few types of the production code.
        if (k > 0 && plan.typeIds.length > 1 && typeIndex.get(plan.typeIds[0]!)!.name === "Program") addEdge(plan.typeIds[0]!, t.id, "call", 1, false);
        for (let j = 0, n = spec.kernel ? 0 : 2 + srng.int(0, 2); j < n; j++) {
          const target = exercised[srng.int(0, exercised.length - 1)]!;
          if (target.typeIds.length === 0) continue;
          const to = typeIndex.get(target.typeIds[srng.skewed(target.typeIds.length)]!)!;
          addEdge(t.id, to.id, to.kind === "enum" || to.kind === "delegate" ? "use" : "call", 1 + srng.int(0, 3), false);
        }
      });
      plans.push(plan);
    }
    // Every other project uses the shared kernel: a few of its types, the larger the project the more.
    const kernel = plans.find((p) => p.project.id === specs.find((s) => s.kernel)?.project.id);
    if (kernel && kernel.typeIds.length > 0) {
      for (const plan of plans) {
        if (plan === kernel || plan.typeIds.length === 0) continue;
        for (let j = 0, n = Math.min(plan.typeIds.length, 2 + Math.floor(plan.typeIds.length / 12)); j < n; j++) {
          const from = plan.typeIds[srng.int(0, plan.typeIds.length - 1)]!;
          const to = typeIndex.get(kernel.typeIds[srng.skewed(kernel.typeIds.length)]!)!;
          addEdge(from, to.id, to.kind === "interface" ? "use" : "call", 1 + srng.int(0, 2), false);
        }
      }
    }
  }

  const projects = plans.map((p) => p.project);
  if (unanalyzed) projects.push(unanalyzed);

  const model: Model = {
    schema: MODEL_SCHEMA,
    source: {
      provider: "sample",
      providerVersion: "0.1.0",
      solution: `${sln}.sln`,
      revision: `sample-${seed}-${totalTypes}`,
      analyzedAt: "2026-01-01T00:00:00Z",
    },
    projects,
    types,
    edges: [...edgeMap.values()],
  };
  if (withMembers) model.members = members;
  // Member edges come last and from a random stream of their own, so everything before stays as it was.
  if (withMembers && (options.memberEdges ?? true)) model.memberEdges = makeMemberEdges(createRng(seed ^ 0x5eed), members, model.edges);
  if (unanalyzed) model.warnings = [`Project ${unanalyzed.name} was not analysed (unsupported language).`];
  if (options.notes ?? true) model.analyses = { notes: SAMPLE_NOTES };
  // The verdict of the analysis comes last, from a random stream of its own: it only adds fields.
  if (options.usage ?? true) simulateUsage(model, seed);
  // References beside the solution: chosen by layer, they only add fields.
  if (options.references ?? true) simulateReferences(model);
  // The parts of AICB 0.5.530.215, only on request: without them the model stays byte for byte as it was.
  if (options.wiring) simulateWiring(model);
  return model;
}

// ---------------------------------------------------------------------------------------------
// Projects for the special places (`GenerateOptions.special`).

/** The types of the shared kernel: what every project of a solution needs and nobody wants to write twice. */
const KERNEL_TYPES = [
  "Result", "Error", "Entity", "AggregateRoot", "ValueObject", "DomainEvent", "IClock", "SystemClock", "Guard", "Money", "Currency", "Percentage",
  "DateRange", "PagedList", "PageRequest", "Specification", "IUnitOfWork", "IRepository", "Slug", "EmailAddress", "PhoneNumber", "PostalAddress",
  "CorrelationId", "TenantId", "UserId", "Maybe", "Unit", "ValidationFailure", "IDomainEventHandler", "Enumeration", "Quantity", "TimeProvider",
];

interface SpecialProject {
  project: Project;
  layer: ProjectPlan["layer"];
  dir: string;
  types: string[];
  /** The shared kernel: it uses nothing, and every other project uses it. */
  kernel?: true;
}

/**
 * A shared kernel every project uses, a benchmark project, a demo and an integration-test project, as the rules of
 * core know them (`specialPlaces`, `projectKindOf`).
 */
function specialProjects(sln: string, references: boolean): SpecialProject[] {
  const make = (name: string, folder: string, root: string, isTest: boolean, layer: ProjectPlan["layer"], types: string[]): SpecialProject => {
    const dir = `${root}/${name}`;
    return { project: { id: makeProjectId(name), name, path: `${dir}/${name}.csproj`, folder, isTest, analyzed: true }, layer, dir, types };
  };
  const bench = make(`${sln}.Benchmarks`, "benchmarks", "benchmarks", false, "Worker", ["Program", "SerializationBenchmarks", "QueryBenchmarks", "PricingBenchmarks", "CacheBenchmarks", "BenchmarkConfig", "BenchmarkData"]);
  // The package that makes it a benchmark project; without simulated references the name alone says so.
  if (references) bench.project.packages = [{ name: "BenchmarkDotNet", version: "0.13.12" }];
  const kernel = make(`${sln}.SharedKernel`, "src/Shared", "src", false, "Contracts", KERNEL_TYPES);
  kernel.kernel = true;
  return [
    kernel,
    bench,
    make(`${sln}.Demo`, "samples", "samples", false, "Worker", ["Program", "DemoHost", "CheckoutWalkthrough", "CatalogBrowser", "ConsoleMenu", "DemoOptions", "OrderScenario", "InvoiceScenario", "SeedData"]),
    make(`${sln}.IntegrationTests`, "tests", "tests", true, "Tests", ["ApiFixture", "DatabaseFixture", "CheckoutFlowTests", "OrderLifecycleTests", "InvoiceExportTests", "SearchIndexTests", "LoginFlowTests", "HealthEndpointTests", "WebFactory", "TestData"]),
  ];
}

// ---------------------------------------------------------------------------------------------
// The shape `layered`.

type AddEdge = (from: string, to: string, kind: KnownEdgeKind, count: number, uncertain: boolean) => boolean;
type ProdLayer = (typeof LAYERS)[number];

/**
 * The layers a layer depends on, with weights; the same layer means the projects listed before it. Hosts use the
 * application layer and the core, the infrastructure implements the core, everything uses the contracts. Only
 * layers listed earlier, so the projects keep the order of `tangled`: lower index, more foundational.
 */
const LAYER_TARGETS: Record<ProdLayer, readonly (readonly [ProdLayer, number])[]> = {
  Contracts: [["Contracts", 1]],
  Core: [["Contracts", 60], ["Core", 40]],
  Infrastructure: [["Core", 55], ["Contracts", 35], ["Infrastructure", 10]],
  Worker: [["Core", 45], ["Contracts", 30], ["Infrastructure", 10], ["Worker", 15]],
  Api: [["Worker", 25], ["Core", 35], ["Contracts", 25], ["Infrastructure", 10], ["Api", 5]],
  Web: [["Worker", 20], ["Core", 35], ["Contracts", 25], ["Infrastructure", 10], ["Web", 10]],
};

/** Order of the namespaces of a project by the last part of the name: models at the bottom, services higher up. */
const NAMESPACE_TIER: Record<string, number> = {
  Models: 0, Events: 0, Options: 0,
  Validation: 1, Mapping: 1, Queries: 1, Commands: 1, Storage: 1, Caching: 1, Internal: 1,
  Services: 2, Handlers: 2, Http: 2, Extensions: 2,
};
/** The root namespace of a project is on top: entry point, controllers and most of the code. */
const ROOT_NAMESPACE_TIER = 3;

/** Share of the relations to another project that stay in the domain (a bounded context). */
const SAME_DOMAIN_SHARE = 0.7;
/**
 * Of the relations to another domain, the share that goes to its contracts instead of the layer drawn: all below the
 * hosts (otherwise the domains tie together and nearly every type reaches nearly all), most from the hosts.
 */
const FOREIGN_CONTRACTS_SHARE = 1;
const FOREIGN_CONTRACTS_HOST_SHARE = 0.6;
/** Share of the relations of a production type that stay in its project, as in `tangled`. */
const INSIDE_SHARE = 0.6;
/** Share of the clusters that hold one type; the others hold 2 to about 30 types of one feature. */
const SINGLE_SHARE = 0.6;
/** Share of the clusters of two or more that are a ring, a cycle. */
const RING_SHARE = 0.8;
/** Share of the relations inside a project that stay in the cluster of the type. */
const CLUSTER_SHARE = 0.15;
/** Share of the projects whose largest namespace is one knot. */
const KNOT_NAMESPACE_SHARE = 0.08;
/** From this size on the solution has one larger knot, in its largest infrastructure project. */
const KNOT_MIN_TYPES = 500;
/** Share of the relations (not of records and structs, not inheriting) to any type below: features do meet. */
const MISC_SHARE = 0.4;
/** Of the other relations, the share to the same feature (the noun of the name) further down; the rest go to a hub. */
const FEATURE_SHARE = 0.55;
/** Of the injected interfaces, the share of the same feature. */
const INJECT_FEATURE_SHARE = 0.8;
/** Of the relations to the same feature, the share to the nearest type of it below: the feature as a chain. */
const CHAIN_SHARE = 0.5;
/** How far below, as a share of the order, a base may lie from the type that inherits from it. */
const INHERIT_SPAN = 0.3;
/** The hubs: the lowest base types of a project, this share of them but at least `HUB_MIN`. */
const HUB_SHARE = 0.25;
const HUB_MIN = 4;
/** Across projects a type uses types up to this much higher in the order than it stands in its own. */
const LEVEL_SLACK = 1.25;
/** Share of the types no root reaches that get a user a root reaches (most code is used); for those tests reach. */
const COVER_SHARE = 0.7;
const COVER_TESTED_SHARE = 0.5;
/** A relation against the order starts in the upper part of its project: at least this far up its order. */
const BACK_FROM_LEVEL = 0.6;
/** Relations against the order between two namespaces of a project, per relation between them. */
const BACK_NAMESPACE_SHARE = 0.005;
/**
 * Pairs of projects with relations against the stream: one per `LEAKY_PAIR_PROJECTS` production projects, at most
 * `LEAKY_PAIRS_MAX`. The first is a knot (back about a third of its relations), the others keep a direction (back
 * about one in twelve, under the limit of 10 % of `graph.ts`).
 */
const LEAKY_PAIR_PROJECTS = 6;
const LEAKY_PAIRS_MAX = 24;
const KNOT_SHARE = 0.35;
const LEAK_SHARE = 0.08;
/** Share of the relations against the stream between projects that are uncertain (reflection, loading by name). */
const BACK_PROJECT_UNCERTAIN = 0.5;
const BACK_WEIGHTS = [
  ["use", 50],
  ["call", 40],
  ["event", 10],
] as const satisfies readonly (readonly [KnownEdgeKind, number])[];

/** The order of the types of one project, bottom (most foundational) first, cut into clusters. */
interface Strata {
  order: TypeNode[];
  /** Per position: first position of its cluster and the one after its last. */
  clusterStart: Int32Array;
  clusterEnd: Int32Array;
  /** Per position: the noun of the name (index into `NOUNS`, -1 for none); per noun its positions, ascending. */
  noun: Int16Array;
  byNoun: Int32Array[];
  /**
   * Positions of the base types (enums, structs, records, delegates), ascending: the hubs. No abstract classes: a hub
   * with implementations would lead everything that uses it to all of them.
   */
  bases: Int32Array;
  /** Per position: the next type of its ring (a cluster that is a cycle), -1 for none. */
  ring: Int32Array;
  pos: Map<string, number>;
}

/** The noun a generated name starts with (`IOrderStore`, `OrderServiceTests`: Order), as an index into `NOUNS`. */
function nounOf(t: TypeNode): number {
  const name = t.kind === "interface" && /^I[A-Z]/.test(t.name) ? t.name.slice(1) : t.name;
  let best = -1;
  NOUNS.forEach((noun, i) => {
    if (name.startsWith(noun) && (best < 0 || noun.length > NOUNS[best]!.length)) best = i;
  });
  return best;
}

/**
 * The order of a project: namespaces by `NAMESPACE_TIER` (random inside a tier); inside a namespace enums and
 * structs, then records and abstract classes, then classes and interfaces, then entry points, controllers and handlers
 * of hosts, each tier grouped by noun. A nested type stays with its outer type. The order is cut into clusters of
 * consecutive types of one namespace and one feature: most of one type, the others of 2 to about 30; most of these
 * are a ring. Knots mix features and namespaces (`cap` types at most). Inside a cluster types may refer to each other
 * in both directions; every other relation of the project runs down the order.
 */
function stratify(rng: Rng, plan: ProjectPlan, typeIndex: Map<string, TypeNode>, cap: number, bigKnot: boolean): Strata {
  const host = plan.layer === "Api" || plan.layer === "Web" || plan.layer === "Worker";
  const tierOf = (t: TypeNode): number => {
    const role = t.role?.value;
    if (role === "EntryPoint" || role === "Controller" || (host && role === "Handler")) return 3;
    if (t.kind === "enum" || t.kind === "struct" || t.kind === "recordStruct" || t.kind === "delegate") return 0;
    if (t.kind === "record" || t.modifiers?.includes("abstract")) return 1;
    return 2;
  };
  const byNs = new Map<string, TypeNode[]>();
  const nested = new Map<string, TypeNode[]>();
  for (const id of plan.typeIds) {
    const t = typeIndex.get(id)!;
    const inner = t.outer !== null && typeIndex.has(t.outer);
    const into = inner ? nested : byNs;
    const key = inner ? t.outer! : t.ns;
    const list = into.get(key);
    if (list) list.push(t);
    else into.set(key, [t]);
  }
  const nsKey = new Map<string, number>();
  for (const ns of byNs.keys()) {
    const tier = ns === plan.project.name ? ROOT_NAMESPACE_TIER : NAMESPACE_TIER[ns.slice(ns.lastIndexOf(".") + 1).replace(/\d+$/, "")] ?? 1;
    nsKey.set(ns, tier + rng.next());
  }
  const order: TypeNode[] = [];
  const clusterStart: number[] = [];
  const clusterEnd: number[] = [];
  const ring: number[] = [];
  const namespaces = [...byNs.keys()].sort((a, b) => nsKey.get(a)! - nsKey.get(b)!);
  const unitsOf = new Map(
    namespaces.map((ns) => [ns, byNs.get(ns)!.map((t) => ({ t, noun: nounOf(t), key: tierOf(t) * 100 + nounOf(t) + rng.next() * 0.5 })).sort((a, b) => a.key - b.key)]),
  );
  // Knots, old code where everything knows everything: in the project that holds the knot of the solution the
  // consecutive namespaces with the most types up to `cap`; elsewhere now and then the largest namespace.
  const knotted = new Set<string>();
  if (bigKnot) {
    let best = { from: 0, to: 0, total: 0 };
    for (let a = 0; a < namespaces.length; a++) {
      let total = 0;
      for (let b = a; b < namespaces.length; b++) {
        total += unitsOf.get(namespaces[b]!)!.length;
        if (total > cap && b > a) break;
        if (Math.min(total, cap) > best.total) best = { from: a, to: b + 1, total: Math.min(total, cap) };
      }
    }
    for (let i = best.from; i < best.to; i++) knotted.add(namespaces[i]!);
  } else if (namespaces.length > 0 && rng.chance(KNOT_NAMESPACE_SHARE)) {
    knotted.add(namespaces.reduce((a, b) => (unitsOf.get(b)!.length > unitsOf.get(a)!.length ? b : a)));
  }
  const segments: { units: { t: TypeNode; noun: number }[]; knot: boolean }[] = [];
  for (const ns of namespaces) {
    const last = segments[segments.length - 1];
    if (knotted.has(ns) && last?.knot) last.units.push(...unitsOf.get(ns)!);
    else segments.push({ units: [...unitsOf.get(ns)!], knot: knotted.has(ns) });
  }
  for (const { units, knot } of segments) {
    for (let u = 0; u < units.length; ) {
      const size = knot ? cap : rng.chance(SINGLE_SHARE) ? 1 : 2 + Math.floor(Math.exp(0.3 + rng.normal() * 0.9));
      // A cluster holds one feature (Order and OrderLine know each other); only a knot mixes them.
      let end = u + 1;
      while (end < units.length && end - u < size && (knot || units[end]!.noun === units[u]!.noun)) end++;
      const start = order.length;
      for (const { t } of units.slice(u, end)) {
        order.push(t);
        for (const inner of nested.get(t.id) ?? []) order.push(inner);
      }
      u = end;
      // Most clusters are a ring: each type refers to the next, the last to the first, so together they are a cycle.
      const active: number[] = [];
      for (let p = start; p < order.length; p++) {
        clusterStart.push(start);
        clusterEnd.push(order.length);
        ring.push(-1);
        if (order[p]!.kind !== "enum" && order[p]!.kind !== "delegate") active.push(p);
      }
      // A ring of records and structs, or of classes and interfaces, whichever the cluster has more of.
      const dataKind = (p: number) => order[p]!.kind === "record" || order[p]!.kind === "struct" || order[p]!.kind === "recordStruct";
      const data = active.filter(dataKind);
      if (!knot && data.length > 0 && data.length < active.length) {
        const keep = data.length * 2 > active.length ? data : active.filter((p) => !dataKind(p));
        active.length = 0;
        active.push(...keep);
      }
      if (active.length >= 2 && (knot || rng.chance(RING_SHARE))) active.forEach((p, i) => (ring[p] = active[(i + 1) % active.length]!));
    }
  }
  const noun = Int16Array.from(order, (t) => nounOf(t.outer !== null && typeIndex.has(t.outer) ? typeIndex.get(t.outer)! : t));
  const positions: number[][] = NOUNS.map(() => []);
  noun.forEach((n, p) => {
    if (n >= 0) positions[n]!.push(p);
  });
  const bases: number[] = [];
  order.forEach((t, p) => {
    if (tierOf(t) <= 1 && !t.modifiers?.includes("abstract")) bases.push(p);
  });
  return {
    order,
    bases: Int32Array.from(bases),
    ring: Int32Array.from(ring),
    clusterStart: Int32Array.from(clusterStart),
    clusterEnd: Int32Array.from(clusterEnd),
    noun,
    byNoun: positions.map((list) => Int32Array.from(list)),
    pos: new Map(order.map((t, p) => [t.id, p])),
  };
}

/** Entries of an ascending list below `limit`. */
function countBelow(list: ArrayLike<number>, limit: number): number {
  let lo = 0;
  let hi = list.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (list[mid]! < limit) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

/**
 * The relations of the shape `layered`. The number of relations per type and their kinds are drawn as in `tangled`;
 * where a relation goes differs.
 *
 * - Between projects they follow `LAYER_TARGETS`, mostly inside the domain (another domain mostly through its
 *   contracts), and reach at most a little higher in the target project than the type stands in its own: a base type
 *   uses base types, a controller anything. An entry point wires up the infrastructure (the composition root); a test
 *   project uses the project it tests.
 * - Inside a project they follow the order of `stratify`: the first relation of a type in a ring goes to the next one
 *   (the cycles), a few go to the cluster, the others down the order: to anything below, to the same feature (the
 *   noun of the name: `OrderController` uses `OrderService` uses `IOrderStore`), else to a hub among the base types.
 *   Records and structs use base types only. A type inherits from an interface or abstract class of its feature just
 *   below it (across projects only the infrastructure and the core, in their domain), and injects interfaces.
 * - A type no root reaches gets a user that one does (`COVER_SHARE`), so the analysis of use finds about as much
 *   unused code as in `tangled`.
 * - Then, from a random stream of their own, relations against the order: between a few pairs of projects whose cycle
 *   holds at most three projects (the first pair a knot, the others with a direction), and a few between the
 *   namespaces of a project; half of them reverse a relation that is there. They start only from types high in their
 *   project, and one is kept only if at most `cap` types reach its start and the cycle it closes has at most `cap`
 *   types: a few per mille of such relations from anywhere tie the solution into one knot again, and one from a type
 *   that many reach puts what it reaches behind all of them.
 *
 * Why not more: the lens Path follows a dispatch from an interface to every implementation. Interfaces used far below
 * their implementations, hubs with implementations, or features mixing everywhere make the reach of nearly every type
 * the whole solution again, as in `tangled` (measured while choosing the shares above).
 */
function layeredEdges(rng: Rng, seed: number, plans: ProjectPlan[], typeIndex: Map<string, TypeNode>, edgeMap: Map<string, Edge>, addEdge: AddEdge, edgesPerType: number, totalTypes: number): void {
  /** The largest cycle of types (S 67, M 212, L 474): a knot at most, and a relation against the order closes no larger one. */
  const cap = Math.max(24, Math.min(500, Math.round(1.5 * Math.sqrt(totalTypes))));
  // The knot of the solution lies in its largest infrastructure project (old data access), or its largest project.
  const production = plans.filter((p) => !p.project.isTest);
  const largest = (list: ProjectPlan[]) => list.reduce<ProjectPlan | null>((a, b) => (!a || b.typeIds.length > a.typeIds.length ? b : a), null);
  const knotPlan = totalTypes >= KNOT_MIN_TYPES ? (largest(production.filter((p) => p.layer === "Infrastructure")) ?? largest(production)) : null;
  const strata = plans.map((plan) => stratify(rng, plan, typeIndex, cap, plan === knotPlan));
  const planIndex = new Map(plans.map((p, i) => [p, i]));

  // Production projects come first in `plans`, by layer; per layer and per layer and domain, ascending.
  const byLayer = new Map<string, number[]>();
  plans.forEach((p, i) => {
    if (p.project.isTest) return;
    for (const key of [p.layer, `${p.layer}\u0000${p.domain}`]) {
      const list = byLayer.get(key);
      if (list) list.push(i);
      else byLayer.set(key, [i]);
    }
  });
  const hostLayer = (plan: ProjectPlan) => plan.layer === "Api" || plan.layer === "Web" || plan.layer === "Worker";
  /** A production project the project `pi` depends on, or -1. */
  const dependency = (pi: number, wanted: ProdLayer | null = null): number => {
    const src = plans[pi]!;
    const layer = src.layer as ProdLayer;
    for (let tries = 0; tries < 6; tries++) {
      let want = wanted ?? rng.weighted(LAYER_TARGETS[layer]);
      // Mostly the own domain (a bounded context); another domain mostly through its contracts.
      const own = rng.chance(SAME_DOMAIN_SHARE);
      if (!own && wanted === null && want !== "Contracts" && rng.chance(hostLayer(src) ? FOREIGN_CONTRACTS_HOST_SHARE : FOREIGN_CONTRACTS_SHARE)) want = "Contracts";
      const list = byLayer.get(own ? `${want}\u0000${src.domain}` : want);
      if (!list) continue;
      const n = want === layer ? countBelow(list, pi) : list.length;
      if (n > 0) return list[rng.int(0, n - 1)]!;
    }
    // Nothing fitting: contracts listed before it, else any project listed before it.
    const contracts = byLayer.get("Contracts") ?? [];
    const n = countBelow(contracts, pi);
    return n > 0 ? contracts[rng.int(0, n - 1)]! : pi > 0 ? rng.int(0, pi - 1) : -1;
  };
  /**
   * A position below `limit` in `s`: for a record or struct a base type; otherwise now and then anything, else of the
   * same feature (often the nearest, which is the top of the feature in another project), else a hub among the lowest
   * base types. Without `hubs` only the feature: -1 if it has nothing below.
   */
  const down = (s: Strata, limit: number, noun: number, feature: boolean, chain: number, hubs: boolean, data: boolean): number => {
    if (limit <= 0) return -1;
    if (data) {
      // A record or a struct holds other records, structs and enums: base types below, half of them anywhere.
      const n = countBelow(s.bases, limit);
      if (n > 0 && rng.chance(0.5)) return s.bases[rng.int(0, n - 1)]!;
    } else if (hubs && rng.chance(MISC_SHARE)) {
      // Now and then anything below: features do meet.
      return rng.int(0, limit - 1);
    } else if (feature && noun >= 0) {
      const list = s.byNoun[noun]!;
      const n = countBelow(list, limit);
      if (n > 0) return rng.chance(chain) ? list[n - 1]! : list[rng.int(0, n - 1)]!;
    }
    if (!hubs) return -1;
    const n = Math.min(countBelow(s.bases, limit), Math.max(HUB_MIN, Math.ceil(HUB_SHARE * s.bases.length)));
    return n > 0 ? s.bases[rng.skewed(n, 1.5)]! : rng.skewed(limit);
  };

  /**
   * The nearest interface or abstract class below `limit` and at most `INHERIT_SPAN` below `level` (a share of the
   * order): of the feature if it has one there, else in the project of the type the nearest of any feature a third
   * of that span below at most (`IClock` beside `SystemClock`). -1 if none.
   */
  const baseBelow = (s: Strata, limit: number, noun: number, level: number, fits: (t: TypeNode) => boolean, own: boolean): number => {
    const floor = Math.max(0, (level - INHERIT_SPAN) * s.order.length);
    if (noun >= 0) {
      const list = s.byNoun[noun]!;
      for (let i = countBelow(list, limit) - 1; i >= 0 && list[i]! >= floor; i--) if (fits(s.order[list[i]!]!)) return list[i]!;
    }
    // Of any feature only close by: a third of the span.
    const near = Math.max(0, (level - INHERIT_SPAN / 3) * s.order.length);
    if (own) for (let q = Math.min(limit, s.order.length) - 1; q >= near; q--) if (fits(s.order[q]!)) return q;
    return -1;
  };

  // Numbers of the types, for the relations against the order.
  const nodes = [...typeIndex.values()];
  const num = new Map(nodes.map((t, i) => [t.id, i]));
  const planOf = new Int32Array(nodes.length);
  plans.forEach((p, pi) => {
    for (const id of p.typeIds) planOf[num.get(id)!] = pi;
  });
  /** Relations between production projects and between namespaces of one, as pairs of numbers. */
  const acrossProjects: number[] = [];
  const acrossNamespaces: number[] = [];

  const isData = (t: TypeNode) => t.kind === "record" || t.kind === "struct" || t.kind === "recordStruct";
  const interfaceOrAbstract = (t: TypeNode) => t.kind === "interface" || t.modifiers?.includes("abstract") === true;
  const isInterface = (t: TypeNode) => t.kind === "interface";

  plans.forEach((plan, pi) => {
    const own = strata[pi]!;
    const subject = plan.subject ? planIndex.get(plan.subject)! : -1;
    for (const fromId of plan.typeIds) {
      const from = typeIndex.get(fromId)!;
      if (from.kind === "enum" || from.kind === "delegate") continue;
      const p = own.pos.get(fromId)!;
      const noun = own.noun[p]!;
      const data = isData(from);
      const k = Math.round(edgesPerType * Math.exp(rng.normal() * 0.6) * (from.kind === "interface" ? 0.3 : 1));
      let again = Math.ceil(k / 2);
      for (let j = 0; j < k; j++) {
        let kind = rng.weighted(EDGE_WEIGHTS);
        if (kind === "inherit" && from.modifiers?.includes("static")) kind = "use";
        const next = j === 0 && !plan.project.isTest ? own.ring[p]! : -1;
        if (next >= 0) {
          const to = own.order[next]!;
          if (kind === "inherit" && !(to.kind === "interface" || to.modifiers?.includes("abstract"))) kind = "use";
          if ((kind === "call" || kind === "inject") && (to.kind === "enum" || to.kind === "delegate")) kind = "use";
          addEdge(from.id, to.id, kind, kind === "inherit" || kind === "inject" ? 1 : 1 + Math.floor(-Math.log(Math.max(rng.next(), 1e-9)) * 2), rng.chance(0.02));
          if (to.ns !== from.ns) acrossNamespaces.push(num.get(from.id)!, num.get(to.id)!);
          continue;
        }
        let ti = pi;
        if (plan.project.isTest) {
          const r = rng.next();
          ti = r < 0.3 || subject < 0 ? pi : r < 0.85 ? subject : dependency(subject);
        } else if (from.role?.value === "EntryPoint" && rng.chance(0.8)) {
          ti = dependency(pi, rng.chance(0.6) ? "Infrastructure" : null);
        } else if (!rng.chance(INSIDE_SHARE)) {
          ti = dependency(pi);
        }
        if (ti < 0) ti = pi;
        // Across projects only the infrastructure implements the interfaces of the core of its domain; the others
        // implement their own, tests derive from their own base classes (the fakes come from a mocking package). A
        // dispatch from an interface far below its implementations would lead nearly every type to nearly all.
        if (kind === "inherit" && ti !== pi && (plan.layer !== "Infrastructure" || plans[ti]!.layer !== "Core" || plans[ti]!.domain !== plan.domain)) ti = pi;
        const target = strata[ti]!;
        if (target.order.length === 0) continue;
        const cs = own.clusterStart[p]!;
        const ce = own.clusterEnd[p]!;
        const inCluster = ti === pi && ce - cs > 1 && (cs === 0 || rng.chance(CLUSTER_SHARE));
        // Inside the project below the cluster; in another project at most as high as the type stands in its own (a
        // base type uses base types, a controller anything); a test anything of the project it tests.
        const limit =
          plan.project.isTest ? target.order.length
          : ti === pi ? cs
          : Math.min(target.order.length, Math.ceil(((p + 1) / own.order.length) * target.order.length * LEVEL_SLACK));
        // A type implements interfaces of its own feature: an interface has one or two implementations, not dozens.
        const feature = kind === "inherit" || rng.chance(kind === "inject" ? INJECT_FEATURE_SHARE : FEATURE_SHARE);
        const chain = CHAIN_SHARE;
        const pick = (hubs: boolean) => {
          if (!inCluster) return down(target, limit, noun, feature, chain, hubs, data);
          const at = rng.int(cs, ce - 2);
          return at >= p ? at + 1 : at;
        };
        const fits = kind === "inherit" ? (from.kind === "interface" ? isInterface : interfaceOrAbstract) : kind === "inject" ? isInterface : null;
        let at: number;
        if (kind === "inherit" && !inCluster) {
          // The nearest interface or abstract class of the feature, not far below: a dispatch from it leads only a
          // little way up the order.
          at = baseBelow(target, limit, noun, (p + 1) / own.order.length, fits!, ti === pi);
          if (at < 0) {
            kind = "use";
            at = pick(true);
          }
        } else {
          at = pick(kind !== "inherit");
          if (fits) {
            // Inherit from a cluster mate that fits, inject interfaces (DI); try a few times to find one.
            for (let tries = 0; tries < 4 && at >= 0 && !fits(target.order[at]!); tries++) at = pick(kind !== "inherit");
            if (kind === "inherit" && (at < 0 || !fits(target.order[at]!))) {
              kind = "use";
              if (at < 0) at = pick(true);
            }
          }
        }
        if (at < 0) continue;
        const to = target.order[at]!;
        if (to === from) continue;
        if (kind === "call" && (to.kind === "enum" || to.kind === "delegate")) kind = "use";
        const count = kind === "inherit" || kind === "inject" ? 1 : 1 + Math.floor(-Math.log(Math.max(rng.next(), 1e-9)) * 2);
        if (!addEdge(from.id, to.id, kind, count, rng.chance(0.02)) && again > 0) {
          again--;
          j--;
          continue;
        }
        if (plan.project.isTest) continue;
        if (ti !== pi) acrossProjects.push(num.get(from.id)!, num.get(to.id)!);
        else if (to.ns !== from.ns) acrossNamespaces.push(num.get(from.id)!, num.get(to.id)!);
      }
    }
  });

  // --- users for the unused --------------------------------------------------------------------------
  // Most code is used: a type that no root reaches gets a user above it that one does, of its feature in its project
  // if there is one, else anywhere above it or in a project that depends on it; from the top of each project down, so
  // what was just reached can be the user of what lies below. The roots are those of the simulated analysis of use
  // (`usage.ts`): entry points, controllers and handlers of hosts, public types of the contracts, generated code. The
  // rest stays unused, as some code is.
  const isProduction = (i: number) => !plans[planOf[i]!]!.project.isTest;
  const usedOut: number[][] = nodes.map(() => []);
  for (const e of edgeMap.values()) {
    const a = num.get(e.from)!;
    if (isProduction(a)) usedOut[a]!.push(num.get(e.to)!);
  }
  for (const t of nodes) if (t.outer !== null && num.has(t.outer)) usedOut[num.get(t.outer)!]!.push(num.get(t.id)!);
  const reached = new Uint8Array(nodes.length);
  const spread = (start: number) => {
    if (reached[start]) return;
    reached[start] = 1;
    const queue = [start];
    for (let i = 0; i < queue.length; i++) {
      for (const v of usedOut[queue[i]!]!) {
        if (reached[v]) continue;
        reached[v] = 1;
        queue.push(v);
      }
    }
  };
  const isRoot = (t: TypeNode, plan: ProjectPlan) => {
    const role = t.role?.value;
    if (t.generated || role === "EntryPoint" || role === "Controller") return true;
    if (role === "Handler" && hostLayer(plan)) return true;
    return plan.layer === "Contracts" && t.access === "public" && t.outer === null;
  };
  nodes.forEach((t, i) => {
    const plan = plans[planOf[i]!]!;
    if (!plan.project.isTest && isRoot(t, plan)) spread(i);
  });
  // What only tests reach: some of it stays so (code kept alive by its tests).
  const tested = new Uint8Array(nodes.length);
  {
    const queue: number[] = [];
    nodes.forEach((t, i) => {
      if (!plans[planOf[i]!]!.project.isTest) return;
      tested[i] = 1;
      queue.push(i);
    });
    const testOut: number[][] = nodes.map(() => []);
    for (const e of edgeMap.values()) testOut[num.get(e.from)!]!.push(num.get(e.to)!);
    for (let i = 0; i < queue.length; i++) {
      for (const v of testOut[queue[i]!]!) {
        if (tested[v]) continue;
        tested[v] = 1;
        queue.push(v);
      }
    }
  }
  const dependents = plans.map((plan, pi) => {
    if (plan.project.isTest) return [];
    const layer = plan.layer as ProdLayer;
    const list: number[] = [];
    // Projects that may depend on it: of its domain, or of any domain for contracts; without such, the hosts.
    plans.forEach((other, oi) => {
      if (other.project.isTest || oi <= pi || (layer !== "Contracts" && other.domain !== plan.domain)) return;
      if (LAYER_TARGETS[other.layer as ProdLayer].some(([l]) => l === layer)) list.push(oi);
    });
    if (list.length === 0) {
      plans.forEach((other, oi) => {
        if (!other.project.isTest && oi > pi && hostLayer(other) && LAYER_TARGETS[other.layer as ProdLayer].some(([l]) => l === layer)) list.push(oi);
      });
    }
    return list;
  });
  // Hosts first (they hold the roots), then down the layers.
  for (let pi = plans.length - 1; pi >= 0; pi--) {
    const plan = plans[pi]!;
    if (plan.project.isTest) continue;
    const s = strata[pi]!;
    for (let p = s.order.length - 1; p >= 0; p--) {
      const t = s.order[p]!;
      const ti = num.get(t.id)!;
      if (reached[ti] || t.outer !== null || !rng.chance(tested[ti] ? COVER_TESTED_SHARE : COVER_SHARE)) continue;
      const noun = s.noun[p]!;
      const ce = s.clusterEnd[p]!;
      const same = noun >= 0 ? s.byNoun[noun]! : null;
      const above = same ? same.length - countBelow(same, ce) : 0;
      const users = dependents[pi]!;
      let source: TypeNode | null = null;
      // Its feature above it, then its feature in a project that depends on it, only then anything above it. A record
      // or a struct uses only base types.
      const base = isData(t) || t.kind === "enum" || t.kind === "delegate";
      for (let tries = 0; tries < 9 && !source; tries++) {
        let c: TypeNode | null = null;
        if (tries < 3) {
          if (same && above > 0) c = s.order[same[same.length - 1 - rng.int(0, above - 1)]!]!;
        } else if (tries < 6) {
          if (users.length > 0 && noun >= 0) {
            const o = strata[users[rng.int(0, users.length - 1)]!]!;
            const mine = o.byNoun[noun]!;
            c = mine.length > 0 ? o.order[mine[rng.int(0, mine.length - 1)]!]! : null;
          }
        } else if (ce < s.order.length && (users.length === 0 || rng.chance(0.5))) {
          c = s.order[rng.int(ce, s.order.length - 1)]!;
        } else if (users.length > 0) {
          const o = strata[users[rng.int(0, users.length - 1)]!]!;
          if (o.order.length > 0) c = o.order[rng.int(0, o.order.length - 1)]!;
        }
        if (c && c.kind !== "enum" && c.kind !== "delegate" && (base || !isData(c)) && reached[num.get(c.id)!]) source = c;
      }
      if (!source) continue;
      // Not inherit: across projects only the infrastructure and the core implement (see above).
      let kind: KnownEdgeKind = rng.weighted(EDGE_WEIGHTS);
      if (kind === "inherit" || (kind === "call" && (t.kind === "enum" || t.kind === "delegate"))) kind = "use";
      const count = kind === "inject" ? 1 : 1 + Math.floor(-Math.log(Math.max(rng.next(), 1e-9)) * 2);
      addEdge(source.id, t.id, kind, count, rng.chance(0.02));
      usedOut[num.get(source.id)!]!.push(ti);
      spread(ti);
      if (source.project !== t.project) acrossProjects.push(num.get(source.id)!, ti);
      else if (source.ns !== t.ns) acrossNamespaces.push(num.get(source.id)!, ti);
    }
  }

  // --- against the order -------------------------------------------------------------------------
  const back = createRng(seed ^ 0xbac4);
  // The cycles are counted as the lens Architecture counts them: a nested type as its outermost type.
  const outermost = Int32Array.from(nodes, (t) => {
    let o = t;
    while (o.outer !== null && typeIndex.has(o.outer)) o = typeIndex.get(o.outer)!;
    return num.get(o.id)!;
  });
  const out: number[][] = nodes.map(() => []);
  const into: number[][] = nodes.map(() => []);
  const link = (a: number, b: number) => {
    const oa = outermost[a]!;
    const ob = outermost[b]!;
    if (oa === ob || !isProduction(a) || !isProduction(b)) return;
    out[oa]!.push(ob);
    into[ob]!.push(oa);
  };
  for (const e of edgeMap.values()) link(num.get(e.from)!, num.get(e.to)!);
  const cycleWith = cycleGuard(out, into, cap);
  // Only a type high in its project refers up the order: few reach it, so what it then reaches is not behind every
  // type of the solution (a base type that did so would put it behind everything that uses the base type).
  const mayReferUp = (x: number) => {
    const t = nodes[x]!;
    if (t.kind === "enum" || t.kind === "delegate" || isData(t)) return false;
    const s = strata[planOf[x]!]!;
    return s.pos.get(t.id)! >= BACK_FROM_LEVEL * s.order.length;
  };
  /** Adds up to `wanted` relations against the order, each from the target `x` of a pair `y → x` back to `y` or to `retarget`. */
  const against = (pairs: number[], wanted: number, uncertainShare: number, retarget: (y: number, x: number) => number) => {
    const count = pairs.length >> 1;
    if (count === 0 || wanted <= 0) return 0;
    // Only from a type high in its project; the pairs to such a type are drawn from.
    const open: number[] = [];
    for (let i = 0; i < count; i++) if (mayReferUp(pairs[2 * i + 1]!)) open.push(i);
    if (open.length === 0) return 0;
    let made = 0;
    for (let attempts = 0; made < wanted && attempts < 8 * wanted; attempts++) {
      const i = open[back.int(0, open.length - 1)]!;
      const y = pairs[2 * i]!;
      const x = pairs[2 * i + 1]!;
      const t = back.chance(0.5) ? y : retarget(y, x);
      if (t < 0 || outermost[t] === outermost[x] || cycleWith(outermost[x]!, outermost[t]!) > cap) continue;
      let kind: KnownEdgeKind = back.weighted(BACK_WEIGHTS);
      if (kind === "call" && (nodes[t]!.kind === "enum" || nodes[t]!.kind === "delegate")) kind = "use";
      addEdge(nodes[x]!.id, nodes[t]!.id, kind, 1 + Math.floor(-Math.log(Math.max(back.next(), 1e-9)) * 2), back.chance(uncertainShare));
      link(x, t);
      made++;
    }
    return made;
  };

  // Between projects: pairs whose cycle holds at most three projects, so a cycle of cities stays a cycle of a few.
  const prodCount = plans.filter((p) => !p.project.isTest).length;
  const projectOut: Set<number>[] = Array.from({ length: prodCount }, () => new Set());
  const projectIn: Set<number>[] = Array.from({ length: prodCount }, () => new Set());
  const between = new Map<number, number[]>();
  for (let i = 0; i < acrossProjects.length; i += 2) {
    const a = planOf[acrossProjects[i]!]!;
    const b = planOf[acrossProjects[i + 1]!]!;
    projectOut[a]!.add(b);
    projectIn[b]!.add(a);
    const key = a * prodCount + b;
    const list = between.get(key);
    if (list) list.push(acrossProjects[i]!, acrossProjects[i + 1]!);
    else between.set(key, [acrossProjects[i]!, acrossProjects[i + 1]!]);
  }
  const reach = (start: number, adjacent: Set<number>[]) => {
    const seen = new Set([start]);
    const queue = [start];
    for (let i = 0; i < queue.length; i++) {
      for (const v of adjacent[queue[i]!]!) {
        if (seen.has(v)) continue;
        seen.add(v);
        queue.push(v);
      }
    }
    return seen;
  };
  const candidates = [...between.keys()].map((key) => ({ key, r: back.next() }));
  candidates.sort((a, b) => {
    const same = (key: number) => (plans[Math.floor(key / prodCount)]!.domain === plans[key % prodCount]!.domain ? 0 : 1);
    return same(a.key) - same(b.key) || a.r - b.r;
  });
  const pairs = Math.min(LEAKY_PAIRS_MAX, Math.max(1, Math.round(prodCount / LEAKY_PAIR_PROJECTS)));
  const taken = new Set<number>();
  const knotMax = Math.max(12, Math.round((acrossProjects.length >> 1) * 0.005));
  let made = 0;
  for (const { key } of candidates) {
    if (made >= pairs) break;
    const hi = Math.floor(key / prodCount);
    const lo = key % prodCount;
    const list = between.get(key)!;
    // The knot takes a pair with few relations, so its relations back stay a few per mille of those across projects.
    if (taken.has(hi) || taken.has(lo) || (made === 0 && list.length >> 1 > knotMax)) continue;
    const from = reach(hi, projectOut);
    let ring = 0;
    for (const v of reach(lo, projectIn)) if (from.has(v)) ring++;
    if (ring > 3) continue;
    const target = strata[hi]!;
    const wanted = Math.max(1, Math.round((list.length >> 1) * (made === 0 ? KNOT_SHARE : LEAK_SHARE)));
    // A pair whose types cannot refer back (no type high enough, the cycles too large) is passed over.
    if (against(list, wanted, BACK_PROJECT_UNCERTAIN, () => num.get(target.order[back.int(0, target.order.length - 1)]!.id)!) === 0) continue;
    taken.add(hi).add(lo);
    projectOut[lo]!.add(hi);
    projectIn[hi]!.add(lo);
    made++;
  }

  // Between namespaces of a project: to a type of a higher cluster.
  against(acrossNamespaces, Math.round((acrossNamespaces.length >> 1) * BACK_NAMESPACE_SHARE), 0.05, (_y, x) => {
    const s = strata[planOf[x]!]!;
    const ce = s.clusterEnd[s.pos.get(nodes[x]!.id)!]!;
    return ce < s.order.length ? num.get(s.order[back.int(ce, s.order.length - 1)]!.id)! : -1;
  });
}

/**
 * For a new relation `x → t` up the order: the size of the cycle it would close (the nodes on the ways from `t` back
 * to `x`, with the cycles they lie in), 0 if it closes none; Infinity when more than `limit` nodes reach `x`. A type
 * that many reach must not refer up the order even without closing a cycle: all of them would then reach what `t`
 * reaches, and the lens Path would find the whole solution behind nearly every type again.
 */
function cycleGuard(out: number[][], into: number[][], limit: number): (x: number, t: number) => number {
  const n = out.length;
  const inside = new Int32Array(n);
  const seen = new Int32Array(n);
  let mark = 0;
  const collect = (start: number, adjacent: number[][], m: number): boolean => {
    const list = [start];
    inside[start] = m;
    for (let i = 0; i < list.length; i++) {
      for (const v of adjacent[list[i]!]!) {
        if (inside[v] === m) continue;
        inside[v] = m;
        list.push(v);
        if (list.length > limit) return false;
      }
    }
    return true;
  };
  const within = (start: number, adjacent: number[][], m: number): number => {
    if (inside[start] !== m) return 0;
    const list = [start];
    seen[start] = m;
    for (let i = 0; i < list.length; i++) {
      for (const v of adjacent[list[i]!]!) {
        if (inside[v] !== m || seen[v] === m) continue;
        seen[v] = m;
        list.push(v);
      }
    }
    return list.length;
  };
  return (x, t) => (collect(x, into, ++mark) ? within(t, out, mark) : Infinity);
}

// ---------------------------------------------------------------------------------------------

/**
 * Cuts the incoming edges of a few ordinary classes so that no other type refers to them: two not public, one public.
 * Three more classes of one namespace become an island: they refer to each other in a ring, nothing outside refers
 * to them. Entry points, roles, nested and generated types are left alone, they are not counted by the lens anyway.
 * With `closed` (shape `layered`) the island also loses the relations among its three before the ring is laid: there,
 * classes side by side in a namespace usually refer to each other already, and the ring would not stand alone.
 */
function forget(rng: Rng, plans: ProjectPlan[], typeIndex: Map<string, TypeNode>, edgeMap: Map<string, Edge>, addEdge: AddEdge, closed = false): void {
  const ordinary = (t: TypeNode) => t.kind === "class" && !t.role && !t.outer && !t.generated && !t.modifiers?.includes("abstract") && !t.modifiers?.includes("static");
  const pool = plans.filter((p) => p.typeIds.length >= 6);
  if (pool.length === 0) return;
  const plan = pool[rng.int(0, pool.length - 1)]!;
  const classes = plan.typeIds.map((id) => typeIndex.get(id)!).filter(ordinary);
  const pickOne = (list: TypeNode[]) => (list.length > 0 ? list[rng.int(0, list.length - 1)]! : null);

  const lonely = new Set<string>();
  const internal = classes.filter((t) => t.access !== "public");
  const publics = classes.filter((t) => t.access === "public");
  for (const t of [pickOne(internal), pickOne(internal.filter((x) => !lonely.has(x.id))), pickOne(publics)]) if (t) lonely.add(t.id);

  // The island: three classes of the namespace with the most candidates left.
  const byNs = new Map<string, TypeNode[]>();
  for (const t of classes) if (!lonely.has(t.id)) byNs.set(t.ns, [...(byNs.get(t.ns) ?? []), t]);
  const crowd = [...byNs.values()].filter((l) => l.length >= 3).sort((a, b) => b.length - a.length)[0];
  const island = crowd ? crowd.slice(0, 3) : [];
  const islandIds = new Set(island.map((t) => t.id));

  for (const [key, e] of edgeMap) {
    if (lonely.has(e.to) || (islandIds.has(e.to) && (closed || !islandIds.has(e.from)))) edgeMap.delete(key);
  }
  island.forEach((t, i) => addEdge(t.id, island[(i + 1) % island.length]!.id, "call", 1 + rng.int(0, 3), false));
}

function makeNamespaces(rng: Rng, root: string, typeCount: number): string[] {
  const count = Math.max(1, Math.min(60, Math.round(Math.sqrt(typeCount) / 1.5)));
  const list = [root];
  const used = new Set(list);
  for (let i = 1; i < count; i++) {
    const parent = list[rng.skewed(list.length, 1.5)]!;
    const depth = parent.split(".").length - root.split(".").length;
    const base = depth >= 2 ? root : parent;
    let ns = `${base}.${rng.pick(SUB_NAMESPACES)}`;
    for (let n = 2; used.has(ns); n++) ns = `${base}.${rng.pick(SUB_NAMESPACES)}${n}`;
    used.add(ns);
    list.push(ns);
  }
  return list;
}

function typeName(rng: Rng, kind: TypeKind, plan: ProjectPlan): { name: string; role?: string } {
  const noun = rng.pick(NOUNS);
  switch (kind) {
    case "interface":
      return { name: `I${noun}${rng.pick(CLASS_SUFFIXES).suffix || "Store"}` };
    case "enum":
      return { name: `${noun}${rng.pick(["State", "Kind", "Status", "Mode"])}` };
    case "record":
    case "recordStruct":
      return { name: `${noun}${rng.pick(["Dto", "Snapshot", "Event", "Request", "Response", "Id"])}`, role: "Entity" };
    case "struct":
      return { name: `${noun}${rng.pick(["Key", "Range", "Amount", "Span"])}` };
    case "delegate":
      return { name: `${noun}Callback` };
    case "class": {
      if (plan.layer === "Tests") return { name: `${noun}${rng.pick(CLASS_SUFFIXES).suffix}Tests` };
      if ((plan.layer === "Api" || plan.layer === "Web") && rng.chance(0.35)) return { name: `${noun}Controller`, role: "Controller" };
      const s = rng.pick(CLASS_SUFFIXES);
      return s.role ? { name: `${noun}${s.suffix}`, role: s.role } : { name: `${noun}${s.suffix}` };
    }
  }
}

interface TypeExtras {
  role?: string;
  roleSource?: "fact" | "inferred";
  modifiers?: string[];
  access?: Access;
  outer?: TypeNode;
}

function makeType(rng: Rng, plan: ProjectPlan, ns: string, baseName: string, kind: TypeKind, taken: Set<string>, extras: TypeExtras): TypeNode {
  let name = baseName;
  if (kind === "class" && !extras.outer && rng.chance(0.04)) name = `${baseName}<T>`;
  const container = extras.outer ? extras.outer.qualifiedName : ns;
  let qualifiedName = `${container}.${name}`;
  for (let n = 2; taken.has(qualifiedName); n++) qualifiedName = `${container}.${name.replace(/(<.*)?$/, `${n}$1`)}`;
  taken.add(qualifiedName);
  name = qualifiedName.slice(container.length + 1);

  const sizeFactor = kind === "interface" || kind === "enum" || kind === "delegate" ? 0.25 : kind === "class" ? 1 : 0.4;
  const loc = Math.max(3, Math.min(8000, Math.round(Math.exp(3.8 + rng.normal()) * sizeFactor)));
  const memberCount = kind === "delegate" ? 1 : Math.max(1, Math.round(loc / 12 + rng.normal() * 2));
  const methods = kind === "enum" ? 0 : Math.max(0, Math.round(memberCount * 0.6));
  const complexity = kind === "interface" || kind === "enum" ? 0 : Math.max(methods, Math.round(methods * (1.2 + rng.next() * 1.5)));

  const rel = ns === plan.project.name ? "" : ns.slice(plan.project.name.length + 1).replaceAll(".", "/") + "/";
  const fileBase = `${plan.dir}/${rel}${(extras.outer?.name ?? name).replace(/<.*$/, "")}`;
  const generated = !extras.outer && kind === "class" && rng.chance(0.015);
  const modifiers = [...(extras.modifiers ?? [])];
  if (kind === "class" && !extras.modifiers) {
    if (rng.chance(0.08)) modifiers.push("abstract");
    else if (rng.chance(0.25)) modifiers.push("sealed");
  }
  const partial = kind === "class" && !generated && !extras.outer && rng.chance(0.02);
  if (partial) modifiers.push("partial");

  let files: TypeNode["files"];
  if (extras.outer) {
    const of = extras.outer.files[0];
    const start = of ? Math.max(of.start, of.end - loc - 2) : 1;
    files = of ? [{ path: of.path, start, end: Math.max(start, of.end - 1) }] : [];
  } else if (generated) {
    files = [{ path: `${fileBase}.g.cs`, start: 1, end: loc + 10 }];
  } else if (partial) {
    const a = Math.round(loc * 0.7);
    files = [
      { path: `${fileBase}.cs`, start: 8, end: 8 + a },
      { path: `${fileBase}.Part.cs`, start: 5, end: 5 + (loc - a) },
    ];
  } else {
    files = [{ path: `${fileBase}.cs`, start: 8, end: 8 + loc - 1 }];
  }

  const t: TypeNode = {
    id: makeTypeId(plan.project.name, qualifiedName),
    project: plan.project.id,
    ns,
    name,
    qualifiedName,
    kind,
    access: extras.access ?? (rng.chance(0.75) ? "public" : "internal"),
    outer: extras.outer ? extras.outer.id : null,
    generated,
    files,
    metrics: { loc, members: memberCount, methods, complexity },
  };
  if (modifiers.length > 0) t.modifiers = modifiers;
  if (extras.role) t.role = { value: extras.role, source: extras.roleSource ?? "inferred" };
  if (plan.layer !== "Tests") t.layer = { value: LAYER_OF[plan.layer], source: "rule" };
  return t;
}

const MEMBER_WEIGHTS = [
  ["method", 55],
  ["property", 25],
  ["field", 10],
  ["constructor", 5],
  ["event", 3],
  ["indexer", 1],
  ["operator", 1],
] as const satisfies readonly (readonly [MemberKind, number])[];

const VERBS = ["Get", "Create", "Update", "Delete", "Validate", "Apply", "Load", "Save", "Find", "Build", "Handle", "Compute", "Send"];

function makeMembers(rng: Rng, projectName: string, t: TypeNode): Member[] {
  const out: Member[] = [];
  const file = t.files.length > 0 ? 0 : null;
  const span = t.files[0];
  let line = span ? span.start + 2 : 1;
  const used = new Set<string>();
  const count = Math.min(t.metrics.members, 200);
  for (let i = 0; i < count; i++) {
    const kind: MemberKind = t.kind === "enum" ? "field" : t.kind === "interface" ? (rng.chance(0.7) ? "method" : "property") : rng.weighted(MEMBER_WEIGHTS);
    let name: string;
    switch (kind) {
      case "constructor": name = ".ctor"; break;
      case "indexer": name = "this[]"; break;
      case "operator": name = "op_Equality"; break;
      case "field": name = t.kind === "enum" ? rng.pick(["None", "Active", "Closed", "Pending", "Failed"]) : `_${rng.pick(NOUNS).toLowerCase()}`; break;
      case "event": name = `${rng.pick(NOUNS)}Changed`; break;
      case "property": name = rng.pick(NOUNS); break;
      default: name = `${rng.pick(VERBS)}${rng.pick(NOUNS)}`;
    }
    const signature = kind === "method" || kind === "constructor" || kind === "operator" ? `(${i})` : "";
    let key = `${t.qualifiedName}.${name}${signature}`;
    for (let n = 2; used.has(key); n++) key = `${t.qualifiedName}.${name}${n}${signature}`;
    used.add(key);
    const loc = kind === "method" ? Math.max(1, Math.round(Math.exp(2 + rng.normal() * 0.8))) : kind === "constructor" ? rng.int(1, 12) : 1;
    const start = line;
    const end = start + loc - 1;
    line = end + 2;
    const m: Member = {
      id: makeMemberId(projectName, key),
      type: t.id,
      name: key.slice(t.qualifiedName.length + 1).replace(/\(.*$/, ""),
      kind,
      access: rng.chance(0.6) ? "public" : "private",
      file,
      start,
      end,
      loc,
    };
    if (kind === "method") m.complexity = Math.max(1, Math.round(loc / 6 + rng.next() * 3));
    out.push(m);
  }
  // Members lie inside the type, between the opening and the closing brace. No random numbers here, so the rest
  // of the model stays the same.
  if (span) fitMembers(out, span.start + 2, span.end - 1);
  return out;
}

/** Members that run code: they call and use other members. */
const ACTING = new Set<MemberKind>(["method", "constructor", "property", "indexer", "operator"]);
const CALLED = new Set<MemberKind>(["method", "constructor", "operator", "indexer"]);
const USED = new Set<MemberKind>(["field", "property"]);

/**
 * Relations between members that refine the type edges: a `call` edge from A to B becomes calls from members of A
 * to methods of B, a `use` edge uses of fields and properties, an `event` edge subscriptions to events. The counts
 * of the member edges add up to the count of their type edge. Inside a type, members call and use each other.
 */
function makeMemberEdges(rng: Rng, members: Member[], typeEdges: Edge[]): Edge[] {
  const byType = new Map<string, Member[]>();
  for (const m of members) {
    const list = byType.get(m.type);
    if (list) list.push(m);
    else byType.set(m.type, [m]);
  }
  const out = new Map<string, Edge>();
  const add = (from: Member, to: Member, kind: KnownEdgeKind, count: number, uncertain: boolean) => {
    if (from.id === to.id) return;
    const key = `${from.id}\u0000${to.id}\u0000${kind}`;
    const existing = out.get(key);
    if (existing) existing.count += count;
    else out.set(key, uncertain ? { from: from.id, to: to.id, kind, count, uncertain } : { from: from.id, to: to.id, kind, count });
  };
  const targetsFor = (list: Member[], kind: KnownEdgeKind) =>
    list.filter((m) => (kind === "call" ? CALLED.has(m.kind) : kind === "use" ? USED.has(m.kind) : m.kind === "event"));

  for (const e of typeEdges) {
    const kind = e.kind as KnownEdgeKind;
    if (kind !== "call" && kind !== "use" && kind !== "event") continue;
    const sources = (byType.get(e.from) ?? []).filter((m) => ACTING.has(m.kind));
    // From another type only what is public can be reached, if the type has such members.
    const fitting = targetsFor(byType.get(e.to) ?? [], kind);
    const open = fitting.filter((m) => m.access === "public");
    const targets = open.length > 0 ? open : fitting;
    if (sources.length === 0 || targets.length === 0) continue;
    // Spread the count over a few pairs; well-known members (the first ones) are called more often.
    let left = e.count;
    const pairs = Math.min(left, 1 + Math.floor(rng.next() * 3));
    for (let k = 0; k < pairs; k++) {
      const count = k === pairs - 1 ? left : 1 + Math.floor(rng.next() * (left - (pairs - k)));
      left -= count;
      add(sources[rng.skewed(sources.length, 1.5)]!, targets[rng.skewed(targets.length, 1.5)]!, kind, count, e.uncertain === true);
    }
  }

  for (const list of byType.values()) {
    const acting = list.filter((m) => ACTING.has(m.kind));
    if (acting.length === 0 || list.length < 2) continue;
    const called = targetsFor(list, "call");
    const used = targetsFor(list, "use");
    const n = Math.round(list.length * 0.8);
    for (let k = 0; k < n; k++) {
      const from = acting[rng.int(0, acting.length - 1)]!;
      const kind: KnownEdgeKind = used.length > 0 && (called.length === 0 || rng.chance(0.4)) ? "use" : "call";
      const pool = kind === "use" ? used : called;
      if (pool.length === 0) continue;
      add(from, pool[rng.int(0, pool.length - 1)]!, kind, 1 + Math.floor(rng.next() * 2), false);
    }
  }
  return [...out.values()];
}

/** Moves members in source order into the lines `first..last`, shortening them if they do not fit. */
function fitMembers(members: Member[], first: number, last: number): void {
  const n = members.length;
  if (n === 0) return;
  const room = Math.max(1, last - first + 1);
  const need = members.reduce((sum, m) => sum + m.loc + 1, -1);
  if (need <= room) return;
  if (room >= 2 * n - 1) {
    // Shorten in proportion, one blank line between members.
    const scale = (room - (n - 1)) / members.reduce((sum, m) => sum + m.loc, 0);
    for (const m of members) m.loc = Math.max(1, Math.floor(m.loc * scale));
    // Members of one line cannot shrink; take what is still too much from the longest.
    for (let over = members.reduce((sum, m) => sum + m.loc, n - 1) - room; over > 0; over--) {
      const longest = members.reduce((a, b) => (b.loc > a.loc ? b : a));
      longest.loc--;
    }
    let line = first;
    for (const m of members) {
      m.start = line;
      m.end = line + m.loc - 1;
      line = m.end + 2;
    }
  } else {
    // Very many members in a short type: one line each, several on a line if need be.
    members.forEach((m, k) => {
      m.loc = 1;
      m.start = m.end = first + Math.floor((k * room) / n);
    });
  }
}
