/**
 * A simulated analysis of use for a generated model (`analyses.usage`, `usage` on types and members, one `keep`
 * note): what a provider like AICB writes, worked out here from the generated relations so the sample city can show
 * the lens Unused with a verdict. It is consistent with the model (what a root reaches is used, what only tests
 * reach is `testsOnly`, an island is `unreachable`), but it judges generated names, not code: the analysis says so
 * in its `limits`.
 *
 * - Roots: entry points, controllers and handlers of the hosting projects, and the public types of the contract
 *   projects (they are the libraries used outside the solution, `publicApi: external`).
 * - Used is what the roots reach along the type relations; a nested type lives with its outer type. Generated types
 *   and test projects are not judged; what they refer to counts as reached, by tests as `testsOnly`.
 * - Doubts: `publicInLibrary` for a public candidate in a library that is not used outside; `nameInText` and
 *   `registeredByScan` for a few, from a random stream of its own. A doubt makes `possible`.
 * - Members: in some used types one or two members nothing calls become candidates, private ones `likely`.
 * - One candidate carries a `keep` note as a comment, in the spelling `analyses.notes` names.
 * - Every project names its own test projects as friends (`InternalsVisibleTo`); the city shows a footbridge.
 *
 * Only fields are added; types, members and relations stay as they are, and so do the lots laid out from them (the
 * friends only add footbridges to the landscape).
 */

import type { Edge, Member, Model, Project, TypeNode, Usage, UsageAnalysis } from "@codecivitas/core";

/** The reason of the one `keep` note of the sample. */
export const SAMPLE_KEEP_REASON = "Loaded by name from plugins.json.";

type Layer = "Contracts" | "Api" | "Web" | "Worker" | "Other";
const layerOf = (p: Project): Layer => {
  const last = p.name.split(".").pop() ?? "";
  return last === "Contracts" || last === "Api" || last === "Web" || last === "Worker" ? last : "Other";
};

/** mulberry32, as in the generator. */
function createRng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Writes the simulated analysis into `model`. The random numbers come from a stream of its own. */
export function simulateUsage(model: Model, seed: number): void {
  const next = createRng(seed ^ 0xa11ce);
  const projects = new Map(model.projects.map((p) => [p.id, p]));
  for (const p of model.projects) {
    if (!p.analyzed) continue;
    const layer = layerOf(p);
    p.outputKind = p.isTest ? "test" : layer === "Api" || layer === "Web" || layer === "Worker" ? "exe" : "library";
    p.publicApi = { value: layer === "Contracts" && !p.isTest ? "external" : "internal", source: "rule" };
    // A project lets its own test projects see its internals (`InternalsVisibleTo`), as is common: a back door.
    p.friends = p.isTest ? [] : model.projects.filter((t) => t.isTest && t.name.startsWith(`${p.name}.Tests`)).map((t) => t.name);
  }
  const inTests = (t: TypeNode) => projects.get(t.project)?.isTest === true;
  const external = (t: TypeNode) => projects.get(t.project)?.publicApi?.value === "external";
  const hosting = (t: TypeNode) => projects.get(t.project)?.outputKind === "exe";

  const types = new Map(model.types.map((t) => [t.id, t]));
  const out = new Map<string, string[]>();
  const into = new Map<string, string[]>();
  const link = (map: Map<string, string[]>, key: string, value: string) => {
    const list = map.get(key);
    if (list) list.push(value);
    else map.set(key, [value]);
  };
  for (const e of model.edges) {
    link(out, e.from, e.to);
    link(into, e.to, e.from);
  }
  // A nested type lives with its outer type.
  for (const t of model.types) if (t.outer !== null) link(out, t.outer, t.id);

  // --- roots and what they reach ------------------------------------------------------------------------
  const roots: Record<string, number> = { entryPoint: 0, test: 0, publicApi: 0, framework: 0, markup: 0, declared: 0, generated: 0 };
  const rootKind = new Map<string, "entryPoint" | "framework" | "publicApi">();
  for (const t of model.types) {
    if (inTests(t)) {
      roots.test = roots.test! + 1;
      continue;
    }
    if (t.generated) continue;
    const role = t.role?.value;
    if (role === "EntryPoint") rootKind.set(t.id, "entryPoint");
    else if (role === "Controller" || (role === "Handler" && hosting(t))) rootKind.set(t.id, "framework");
    else if (external(t) && t.access === "public" && t.outer === null) rootKind.set(t.id, "publicApi");
  }
  for (const kind of rootKind.values()) roots[kind] = roots[kind]! + 1;

  const reach = (starts: string[], seen: Set<string>) => {
    const queue = starts.filter((id) => !seen.has(id));
    for (const id of queue) seen.add(id);
    for (let i = 0; i < queue.length; i++) {
      for (const to of out.get(queue[i]!) ?? []) {
        if (seen.has(to)) continue;
        seen.add(to);
        queue.push(to);
      }
    }
    return seen;
  };
  const production = model.types.filter((t) => !inTests(t));
  const used = reach([...rootKind.keys(), ...production.filter((t) => t.generated).map((t) => t.id)], new Set());
  const byTests = reach(model.types.filter(inTests).map((t) => t.id), new Set(used));

  // --- verdicts on types ----------------------------------------------------------------------------------
  const unused = new Set<string>();
  for (const t of production) if (!t.generated && !used.has(t.id) && !byTests.has(t.id)) unused.add(t.id);
  // Depth: 0 when nothing refers to it; otherwise one more than the nearest unused type that does; 1 on an island.
  const depth = new Map<string, number>();
  const level: string[] = [];
  for (const id of unused) {
    if ((into.get(id) ?? []).length === 0) {
      depth.set(id, 0);
      level.push(id);
    }
  }
  for (let i = 0; i < level.length; i++) {
    for (const to of out.get(level[i]!) ?? []) {
      if (!unused.has(to) || depth.has(to)) continue;
      depth.set(to, depth.get(level[i]!)! + 1);
      level.push(to);
    }
  }

  const doubtsOf = (t: TypeNode): string[] => {
    const doubts: string[] = [];
    if (t.access === "public" && !hosting(t) && !external(t)) doubts.push("publicInLibrary");
    if (next() < 0.06) doubts.push("nameInText");
    if ((t.role?.value === "Service" || t.role?.value === "Repository" || t.role?.value === "Handler") && next() < 0.25) doubts.push("registeredByScan");
    return doubts;
  };
  const candidate = (state: "unused" | "testsOnly", reason: string, doubts: string[], d?: number): Usage => {
    const usage: Usage = { state, confidence: doubts.length > 0 ? "possible" : "likely", reasons: [reason], doubts };
    if (d !== undefined) usage.depth = d;
    return usage;
  };
  for (const t of production) {
    if (t.generated) continue;
    const root = rootKind.get(t.id);
    if (root) t.usage = { state: "root", root };
    else if (unused.has(t.id)) {
      const d = depth.get(t.id) ?? 1;
      t.usage = candidate("unused", d === 0 ? "noReferences" : "unreachable", doubtsOf(t), d);
    } else if (!used.has(t.id)) t.usage = candidate("testsOnly", "testsOnly", doubtsOf(t));
  }

  // --- one keep note ------------------------------------------------------------------------------------
  // On a candidate nothing refers to, not public, with a free line above its declaration.
  const keepable = production.filter((t) => t.usage?.state === "unused" && t.usage.depth === 0 && t.access !== "public" && t.outer === null && (t.files[0]?.start ?? 0) > 1);
  const kept = keepable.length > 0 ? keepable[Math.floor(next() * keepable.length)]! : null;
  if (kept && model.analyses?.notes?.syntax["keep"]) {
    kept.usage = candidate("unused", "noReferences", ["nameInText"], 0);
    kept.notes = [{ kind: "keep", text: SAMPLE_KEEP_REASON, form: "comment", file: 0, line: kept.files[0]!.start - 1 }];
  }

  // --- members of used types --------------------------------------------------------------------------------
  if (model.members && model.memberEdges) judgeMembers(model.members, model.memberEdges, types, (t) => used.has(t.id) && !inTests(t) && !t.generated, (t) => !hosting(t) && !external(t), next);

  const analysis: UsageAnalysis = {
    version: 1,
    roots,
    notJudged: [],
    limits: [
      "Simulated by the sample generator from the generated type relations: it judges made-up names, not code.",
      "Members are judged only inside a used type; constructors and operators live with their type.",
      "Code in test projects and generated code is not judged; what it reaches counts as reached.",
    ],
  };
  model.analyses = { ...model.analyses, usage: analysis };
}

/** In about one used type of twenty: one or two methods, properties or fields that no member calls or uses. */
function judgeMembers(members: Member[], memberEdges: Edge[], types: Map<string, TypeNode>, judged: (t: TypeNode) => boolean, library: (t: TypeNode) => boolean, next: () => number): void {
  const called = new Set<string>();
  for (const e of memberEdges) called.add(e.to);
  const byType = new Map<string, Member[]>();
  for (const m of members) {
    const list = byType.get(m.type);
    if (list) list.push(m);
    else byType.set(m.type, [m]);
  }
  for (const [typeId, list] of byType) {
    const t = types.get(typeId);
    if (!t || !judged(t) || t.kind === "enum" || t.kind === "interface" || t.kind === "delegate") continue;
    if (next() >= 0.05) continue;
    const idle = list.filter((m) => !called.has(m.id) && (m.kind === "method" || m.kind === "property" || m.kind === "field"));
    const count = Math.min(idle.length, 1 + Math.floor(next() * 2));
    for (let k = 0; k < count; k++) {
      const m = idle.splice(Math.floor(next() * idle.length), 1)[0]!;
      const doubts = m.access === "public" && t.access === "public" && library(t) ? ["publicInLibrary"] : [];
      m.usage = { state: "unused", confidence: doubts.length > 0 ? "possible" : "likely", reasons: ["noReferences"], depth: 0, doubts };
    }
  }
}
