import { spawnSync } from "node:child_process";
import { fileURLToPath, pathToFileURL } from "node:url";
import { describe, expect, it } from "vitest";
import {
  buildCity,
  checkCity,
  checkModel,
  encodeCity,
  ProjectKind,
  projectKindOf,
  specialPlaces,
  specialSubject,
} from "@codecivitas/core";
import { generateModel, PRESETS } from "../src/generator.js";
import { validators } from "../../core/test/helpers.js";

const { model: validateModel } = validators();

describe("generateModel", () => {
  it("is deterministic for the same seed", () => {
    const a = JSON.stringify(generateModel({ types: 300, seed: 3 }));
    expect(JSON.stringify(generateModel({ types: 300, seed: 3 }))).toBe(a);
    expect(JSON.stringify(generateModel({ types: 300, seed: 4 }))).not.toBe(a);
  });

  for (const preset of ["tiny", "S"] as const) {
    it(`produces a valid, conformant model for preset ${preset}`, () => {
      const m = generateModel(PRESETS[preset]);
      expect(m.types.length).toBe(PRESETS[preset].types);
      const ok = validateModel(m);
      expect(validateModel.errors ?? []).toEqual([]);
      expect(ok).toBe(true);
      expect(checkModel(m).filter((i) => i.level === "error")).toEqual([]);
      expect(m.members?.length ?? 0).toBeGreaterThan(0);
    });
  }

  it("has realistic structure at size S", () => {
    const m = generateModel(PRESETS.S);
    const perType = m.edges.length / m.types.length;
    expect(perType).toBeGreaterThan(2);
    expect(perType).toBeLessThan(10);
    expect(m.projects.some((p) => p.isTest)).toBe(true);
    expect(m.projects.some((p) => !p.analyzed)).toBe(true);
    expect(m.types.some((t) => t.outer !== null)).toBe(true);
    expect(m.types.some((t) => t.files.length > 1)).toBe(true);
    expect(m.types.some((t) => t.role?.value === "EntryPoint")).toBe(true);
    const kinds = new Set(m.edges.map((e) => e.kind));
    expect([...kinds].sort()).toEqual(["call", "event", "inherit", "inject", "use"]);
  });

  it("puts members inside their type, in source order", () => {
    const m = generateModel(PRESETS.S);
    const types = new Map(m.types.map((t) => [t.id, t]));
    const last = new Map<string, number>();
    for (const member of m.members ?? []) {
      const span = types.get(member.type)!.files[member.file ?? 0];
      if (!span) continue;
      expect(member.start).toBeGreaterThan(span.start);
      // Inside the braces; a type of three lines has no room between them, there the closing line is used.
      expect(member.end).toBeLessThanOrEqual(Math.max(span.end - 1, span.start + 2));
      expect(member.end).toBeGreaterThanOrEqual(member.start);
      expect(member.start).toBeGreaterThanOrEqual(last.get(member.type) ?? 0);
      last.set(member.type, member.start);
    }
  });

  it("relates members along the type edges, without changing the rest of the model", () => {
    const m = generateModel(PRESETS.S);
    const edges = m.memberEdges ?? [];
    expect(edges.length).toBeGreaterThan(m.types.length);
    expect(checkModel(m).filter((i) => i.code.startsWith("member-edge") || i.level === "error")).toEqual([]);
    // The simulated analysis of use judges members by their relations, so it is left out of this comparison.
    const plain = generateModel({ ...PRESETS.S, usage: false });
    const without = generateModel({ ...PRESETS.S, usage: false, memberEdges: false });
    expect(without.memberEdges).toBeUndefined();
    expect(JSON.stringify({ ...plain, memberEdges: undefined })).toBe(JSON.stringify(without));
    expect(plain.memberEdges).toEqual(m.memberEdges);

    // Across types the counts of the member edges add up to the count of their type edge.
    const typeOf = new Map((m.members ?? []).map((x) => [x.id, x.type]));
    const sums = new Map<string, number>();
    for (const e of edges) {
      const from = typeOf.get(e.from)!;
      const to = typeOf.get(e.to)!;
      if (from === to) continue;
      const key = `${from} ${to} ${e.kind}`;
      sums.set(key, (sums.get(key) ?? 0) + e.count);
    }
    const typeEdges = new Map(m.edges.map((e) => [`${e.from} ${e.to} ${e.kind}`, e.count]));
    for (const [key, sum] of sums) expect(sum).toBe(typeEdges.get(key));
    expect(new Set(edges.map((e) => e.kind))).toEqual(new Set(["call", "use", "event"]));
  });

  it("leaves a few ordinary classes forgotten and an island of three that only refer to each other", () => {
    const m = generateModel(PRESETS.S);
    const incoming = new Map<string, Set<string>>();
    for (const e of m.edges) incoming.set(e.to, (incoming.get(e.to) ?? new Set()).add(e.from));
    const ordinary = m.types.filter((t) => t.kind === "class" && !t.role && !t.outer && !t.generated);
    const forgotten = ordinary.filter((t) => !incoming.has(t.id));
    expect(forgotten.some((t) => t.access === "public")).toBe(true);
    expect(forgotten.some((t) => t.access !== "public")).toBe(true);
    // An island: a ring of three, each referred to only from inside the ring.
    const islands = ordinary.filter((t) => {
      const from = incoming.get(t.id);
      if (!from || from.size !== 1) return false;
      const [a] = from;
      const b = [...(incoming.get(a!) ?? [])];
      const c = b.length === 1 ? [...(incoming.get(b[0]!) ?? [])] : [];
      return c.length === 1 && c[0] === t.id;
    });
    expect(islands.length).toBeGreaterThanOrEqual(3);
    expect(m.types.length).toBe(PRESETS.S.types);
  });

  it("scales to preset M without members", () => {
    const m = generateModel({ ...PRESETS.M, members: false });
    expect(m.types.length).toBe(20_000);
    expect(m.members).toBeUndefined();
    expect(checkModel(m).filter((i) => i.level === "error")).toEqual([]);
  });

  it("adds four projects for the special places on request, and leaves the rest of the model as it was", () => {
    for (const preset of ["tiny", "S"] as const) {
      const base = generateModel({ ...PRESETS[preset], seed: 5 });
      const m = generateModel({ ...PRESETS[preset], seed: 5, special: true });
      expect(JSON.stringify(generateModel({ ...PRESETS[preset], seed: 5, special: false }))).toBe(JSON.stringify(base));
      // Valid and conformant, with members.
      expect(validateModel(m), JSON.stringify(validateModel.errors)).toBe(true);
      expect(checkModel(m).filter((i) => i.level === "error")).toEqual([]);
      // Four projects more: a shared kernel, and three of the kinds the rules of core know; every other project as
      // it was.
      const known = new Set(base.projects.map((p) => p.id));
      const added = m.projects.filter((p) => !known.has(p.id));
      expect(added.map((p) => [p.name.split(".").pop(), p.isTest, projectKindOf(p)])).toEqual([
        ["SharedKernel", false, ProjectKind.None],
        ["Benchmarks", false, ProjectKind.Benchmark],
        ["Demo", false, ProjectKind.Sample],
        ["IntegrationTests", true, ProjectKind.IntegrationTest],
      ]);
      expect(added[1]!.packages?.map((p) => p.name)).toEqual(["BenchmarkDotNet"]);
      expect(m.projects.filter((p) => known.has(p.id))).toEqual(base.projects);
      // Their types come on top; the types, members and edges of the model without them are all still there. Only
      // the reading of who uses what is made anew, over the larger model (a type the demo calls is no longer unused),
      // and with it the one note that keeps an unused type.
      const extra = new Set(added.map((p) => p.id));
      const bare = <T extends { usage?: unknown; notes?: unknown }>(list: T[]) => list.map(({ usage: _usage, notes: _notes, ...rest }) => rest);
      expect(bare(m.types.filter((t) => !extra.has(t.project)))).toEqual(bare(base.types));
      expect(m.types.length).toBe(base.types.length + 58);
      for (const p of added) expect(m.types.filter((t) => t.project === p.id).length).toBeGreaterThanOrEqual(7);
      const extraTypes = new Set(m.types.filter((t) => extra.has(t.project)).map((t) => t.id));
      // Every relation of the model without them is still there, in its order. What a type of the old projects
      // gains leads to the kernel and nowhere else; the kernel itself uses nothing.
      const kernelTypes = new Set(m.types.filter((t) => t.project === added[0]!.id).map((t) => t.id));
      expect(kernelTypes.size).toBe(32);
      const edgeKey = (e: (typeof m.edges)[number]) => JSON.stringify(e);
      const had = new Set(base.edges.map(edgeKey));
      const fromOld = m.edges.filter((e) => !extraTypes.has(e.from));
      expect(fromOld.filter((e) => had.has(edgeKey(e)))).toEqual(base.edges);
      const gained = fromOld.filter((e) => !had.has(edgeKey(e)));
      expect(gained.length).toBeGreaterThan(0);
      expect(gained.every((e) => kernelTypes.has(e.to))).toBe(true);
      expect(m.edges.some((e) => kernelTypes.has(e.from))).toBe(false);
      expect(m.edges.some((e) => extraTypes.has(e.from) && !extraTypes.has(e.to))).toBe(true);
      // Nothing of the old projects uses the benchmarks, the demo or the tests.
      expect(m.edges.every((e) => !extraTypes.has(e.to) || kernelTypes.has(e.to) || extraTypes.has(e.from))).toBe(true);
      // Every other project that has types uses the kernel.
      const typeProject = new Map(m.types.map((t) => [t.id, t.project]));
      const users = new Set(m.edges.filter((e) => kernelTypes.has(e.to)).map((e) => typeProject.get(e.from)));
      for (const p of m.projects) if (p.id !== added[0]!.id && m.types.some((t) => t.project === p.id)) expect(users.has(p.id), p.name).toBe(true);
      expect(bare((m.members ?? []).filter((x) => !extraTypes.has(x.type)))).toEqual(bare(base.members ?? []));
      // The city shows what they are for.
      const city = buildCity(m).city;
      const places = specialPlaces(city);
      for (const kind of ["market", "sportsField", "university", "circus"]) expect(places.map((p) => p.kind)).toContain(kind);
      // The market is the kernel: more projects depend on it than on any of the contract projects.
      expect(specialSubject(city, places.find((p) => p.kind === "market")!)).toBe(added[0]!.name);
    }
    // Without simulated references the benchmark project is known by its name alone.
    const plain = generateModel({ ...PRESETS.tiny, special: true, references: false });
    const bench = plain.projects.find((p) => p.name.endsWith(".Benchmarks"))!;
    expect(bench.packages).toBeUndefined();
    expect(projectKindOf(bench)).toBe(ProjectKind.Benchmark);
  });

  // Finding: with more projects than types the generator never returned (each project kept at least one
  // type, which could not add up). A hang cannot be timed out inside the test thread, so the generator first runs in a
  // child process with a time limit; only then here, where the city is built too.
  const crowded = [
    { types: 35, projects: 38, seed: 3036 },
    { types: 35, projects: 38, seed: 1 },
    { types: 35, projects: 36, seed: 1 },
    { types: 1, seed: 1 },
    { types: 5, projects: 10, seed: 1 },
    { types: 3, projects: 40, seed: 2 },
  ];
  it("returns with more projects than types; the fewest projects stay empty", { timeout: 60_000 }, () => {
    const child = generateInChild(crowded, 30_000);
    expect(child.error?.message ?? "", "the generator did not return in time").toBe("");
    expect(child.status, child.stderr).toBe(0);
    expect(JSON.parse(child.stdout)).toEqual(crowded.map((o) => o.types));
    for (const options of crowded) {
      const m = generateModel(options);
      expect(m.types.length).toBe(options.types);
      const plans = Math.max(2, options.projects ?? 2);
      const analysed = m.projects.filter((p) => p.analyzed);
      expect(analysed.length).toBe(plans);
      const empty = analysed.filter((p) => !m.types.some((t) => t.project === p.id));
      expect(empty.length).toBe(Math.max(0, plans - options.types));
      expect(validateModel(m), JSON.stringify(validateModel.errors)).toBe(true);
      expect(checkModel(m).filter((i) => i.level === "error")).toEqual([]);
      const built = buildCity(m);
      expect(checkCity(built.city)).toEqual([]);
      expect(JSON.stringify(encodeCity(buildCity(m, { plan: built.plan }).city))).toBe(JSON.stringify(encodeCity(built.city)));
    }
  });
});

/**
 * Runs `generateModel` from the sources in a child Node process (types erased by Node itself; `.js` imports resolved to
 * the `.ts` beside them, the core package to its sources) and returns the type counts as JSON, or a timeout error.
 */
function generateInChild(options: object[], timeout: number) {
  const here = (path: string) => pathToFileURL(fileURLToPath(new URL(path, import.meta.url))).href;
  const hooks = `export async function resolve(spec, ctx, next) {
    if (spec === "@codecivitas/core") return { url: ${JSON.stringify(here("../../core/src/index.ts"))}, shortCircuit: true };
    try { return await next(spec, ctx); } catch (e) { if (spec.endsWith(".js")) return next(spec.slice(0, -3) + ".ts", ctx); throw e; }
  }`;
  const register = `import { register } from "node:module"; register(${JSON.stringify(`data:text/javascript,${encodeURIComponent(hooks)}`)});`;
  const code = `import(${JSON.stringify(here("../src/generator.ts"))}).then((g) => console.log(JSON.stringify(${JSON.stringify(options)}.map((o) => g.generateModel(o).types.length))));`;
  return spawnSync(process.execPath, ["--no-warnings", "--experimental-transform-types", "--import", `data:text/javascript,${encodeURIComponent(register)}`, "--input-type=module", "-e", code], { timeout, encoding: "utf8", killSignal: "SIGKILL" });
}
