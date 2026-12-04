/**
 * Special places: a few places that are not types and say what kind of project a city is.
 *
 *   sports field   a benchmark or load-test project
 *   circus         a sample or demo project
 *   market         the project most other projects depend on
 *   university     an integration-test project
 *   lighthouse     at the harbour: the package most projects use
 *
 * A special place appears only where its meaning holds; a city never gets one for decoration. At most one of each
 * kind in the land, up to three circuses, and at most one per city. A view puts it on free land of its city (the
 * largest meadow) and never selects it like a building; under the pointer it shows a sign with its reason.
 *
 * So that the window and `look` judge alike, the rules live here and read nothing but the city package. What the
 * package cannot say by itself, the kind of a project (its packages and its name), travels in the small additional
 * column `projectKind`, written by `buildCity` (`attachProjectKinds`). A package without that column (an older
 * layout, building land) has no special places.
 */

import { Flag, NodeKind, type CityPackage } from "./city.js";
import type { Model, Project } from "./model.js";

// ---------------------------------------------------------------------------------------------
// The kind of a project

/** What a project is for, as far as a special place shows it. One value per project; 0 for every other project. */
export const ProjectKind = { None: 0, Benchmark: 1, Sample: 2, IntegrationTest: 3 } as const;
export type ProjectKind = (typeof ProjectKind)[keyof typeof ProjectKind];

/** Packages that make a project a benchmark or load-test project, lower case. Also their sub-packages ("x.y"). */
export const BENCHMARK_PACKAGES: readonly string[] = ["benchmarkdotnet", "nbomber"];
/** A segment of a project name, other than the first, that makes it a sample or demo project. Lower case. */
export const SAMPLE_SEGMENTS: readonly string[] = ["sample", "samples", "demo", "example", "examples", "playground", "sandbox", "showcase"];

const WORD = /[A-Z]+(?=[A-Z][a-z])|[A-Z]?[a-z]+|[A-Z]+|[0-9]+/g;
/** "E2E" as a word of its own: "Shop.E2E", "Shop.E2ETests", "Shop.e2e"; not the middle of "Free2express". */
const E2E = /(^|[^A-Za-z])[Ee]2[Ee](?![a-z])|[a-z0-9]E2[Ee](?![a-z])/;

/** The segments of a project name: "Shop.Billing-Api" → Shop, Billing, Api. */
function segmentsOf(name: string): string[] {
  return name.split(/[.\-_\s]+/).filter((s) => s !== "");
}

/** The words of a project name, lower case: "Shop.PerformanceTests" → shop, performance, tests. */
function wordsOf(name: string): string[] {
  return segmentsOf(name).flatMap((s) => s.match(WORD) ?? []).map((w) => w.toLowerCase());
}

const hasPair = (words: readonly string[], first: string, second: readonly string[]): boolean => words.some((w, i) => w === first && second.includes(words[i + 1] ?? ""));
const TESTS = ["test", "tests"] as const;

/**
 * The kind of a project, from its packages, its name and whether it is a test project:
 *
 * - **Benchmark:** it uses BenchmarkDotNet or NBomber; else its name has the word Benchmark(s) or Perf, or the words
 *   Performance Tests or Load Tests.
 * - **Integration test:** a test project whose name has the words Integration Tests, or E2E, Acceptance or
 *   Functional.
 * - **Sample:** not a test project, and a segment of its name other than the first is Sample(s), Demo, Example(s),
 *   Playground, Sandbox or Showcase. The first segment does not count: it is the name of the solution, and every
 *   project of a solution called "Sample" would be one.
 *
 * The first that holds wins: what a project measures or tests says more than what it is called.
 */
export function projectKindOf(project: Pick<Project, "name" | "isTest"> & Partial<Pick<Project, "packages">>): ProjectKind {
  const words = wordsOf(project.name);
  const usesBenchmark = (project.packages ?? []).some((k) => {
    const name = k.name.toLowerCase();
    return BENCHMARK_PACKAGES.some((b) => name === b || name.startsWith(`${b}.`));
  });
  if (usesBenchmark || words.includes("benchmark") || words.includes("benchmarks") || words.includes("perf") || hasPair(words, "performance", TESTS) || hasPair(words, "load", TESTS)) {
    return ProjectKind.Benchmark;
  }
  if (project.isTest && (hasPair(words, "integration", TESTS) || E2E.test(project.name) || words.includes("acceptance") || words.includes("functional"))) {
    return ProjectKind.IntegrationTest;
  }
  if (!project.isTest && segmentsOf(project.name).slice(1).some((s) => SAMPLE_SEGMENTS.includes(s.toLowerCase()))) return ProjectKind.Sample;
  return ProjectKind.None;
}

/**
 * Writes the column `projectKind` into a package with buildings: per city node the kind of its project, 0 for every
 * other node. The column is written even when every project is of no kind: its presence says that the layout knows
 * special places, so the market and the lighthouse (which need no kind) are shown.
 */
export function attachProjectKinds(city: CityPackage, model: Pick<Model, "projects">): void {
  if (city.stage !== "full") return;
  const kinds = new Map<string, ProjectKind>();
  for (const p of model.projects) kinds.set(p.id, projectKindOf(p));
  const column = new Uint8Array(city.nodeCount);
  for (let i = 0; i < city.nodeCount; i++) {
    if (city.kind[i] === NodeKind.City) column[i] = kinds.get(city.strings[city.idRef[i]!]!) ?? ProjectKind.None;
  }
  city.projectKind = column;
}

// ---------------------------------------------------------------------------------------------
// The places

export const SPECIAL_KINDS = ["market", "sportsField", "university", "circus", "lighthouse"] as const;
export type SpecialKind = (typeof SPECIAL_KINDS)[number];

/** Limits of the rules. */
export const SPECIAL = {
  /** Circuses in one land, at most; of every other kind one. */
  circuses: 3,
  /** A market needs this many dependent projects … */
  marketDependants: 3,
  /** … and this share more than the next project has: a fifth more, at least one. 24 against 20 is a market. */
  marketLead: 0.2,
  /** A lighthouse needs a package that this many projects use. */
  lighthouseUsers: 2,
} as const;

export interface SpecialPlace {
  kind: SpecialKind;
  /** Node of the city the place belongs to; -1 for the lighthouse, which stands at the harbour. */
  node: number;
  /** For the lighthouse: index into `abroad.packages`. */
  package?: number;
  /** For the market: projects that depend on the city. For the lighthouse: projects that use the package. */
  count?: number;
}

const ordinal = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

/** True if the package says what kind its projects are: only then it has special places. */
export function hasSpecialPlaces(city: CityPackage | null | undefined): city is CityPackage & { projectKind: Uint8Array } {
  return !!city && city.stage === "full" && !!city.projectKind && city.projectKind.length === city.nodeCount;
}

/**
 * Per city node the other cities that depend on it. From the relations between cities when the package carries them
 * (all of them), else from its main connections (`links`, the strongest two hundred).
 */
export function cityDependantSets(city: CityPackage): Map<number, Set<number>> {
  const sets = new Map<number, Set<number>>();
  const add = (from: number, to: number): void => {
    if (from === to || city.kind[from] !== NodeKind.City || city.kind[to] !== NodeKind.City) return;
    let set = sets.get(to);
    if (!set) sets.set(to, (set = new Set()));
    set.add(from);
  };
  const all = city.relations?.cities;
  if (all && all.length > 0) for (let k = 0; k + 4 < all.length; k += 5) add(all[k]!, all[k + 1]!);
  else if (city.links) for (let k = 0; k + 2 < city.links.length; k += 3) add(city.links[k]!, city.links[k + 1]!);
  return sets;
}

/** Per city node the number of other cities that depend on it (`cityDependantSets`). */
export function cityDependants(city: CityPackage): Map<number, number> {
  const out = new Map<number, number>();
  for (const [node, set] of cityDependantSets(city)) out.set(node, set.size);
  return out;
}

/**
 * The special places of a package, in the order of `SPECIAL_KINDS`. Deterministic: of several cities of a kind the
 * one with the most buildings is taken, among equals the one whose ID comes first. A city holds at most one place;
 * the market goes first.
 */
export function specialPlaces(city: CityPackage | null | undefined): SpecialPlace[] {
  if (!hasSpecialPlaces(city)) return [];
  const out: SpecialPlace[] = [];
  const idOf = (i: number): string => city.strings[city.idRef[i]!] ?? "";
  const buildings = new Map<number, number>();
  const size = (i: number): number => {
    let n = buildings.get(i);
    if (n === undefined) {
      n = 0;
      for (let c = i + 1; c < city.subtreeEnd[i]!; c++) if (city.kind[c] === NodeKind.Building) n++;
      buildings.set(i, n);
    }
    return n;
  };
  const usable = (i: number): boolean => city.kind[i] === NodeKind.City && !(city.flags[i]! & Flag.NotAnalyzed) && size(i) > 0;
  const taken = new Set<number>();

  // Market: clearly more dependent projects than any other city.
  const ranked = [...cityDependants(city)].filter(([node]) => usable(node)).sort((a, b) => b[1] - a[1] || ordinal(idOf(a[0]), idOf(b[0])));
  const top = ranked[0];
  const next = ranked[1]?.[1] ?? 0;
  if (top && top[1] >= SPECIAL.marketDependants && top[1] - next >= Math.max(1, Math.ceil(next * SPECIAL.marketLead - 1e-9))) {
    out.push({ kind: "market", node: top[0], count: top[1] });
    taken.add(top[0]);
  }

  const byKind = (kind: ProjectKind): number[] => {
    const list: number[] = [];
    for (let i = 1; i < city.nodeCount; i++) if (city.projectKind[i] === kind && usable(i) && !taken.has(i)) list.push(i);
    return list.sort((a, b) => size(b) - size(a) || ordinal(idOf(a), idOf(b)));
  };
  const take = (kind: SpecialKind, of: ProjectKind, most: number): void => {
    for (const node of byKind(of).slice(0, most)) {
      out.push({ kind, node });
      taken.add(node);
    }
  };
  take("sportsField", ProjectKind.Benchmark, 1);
  take("university", ProjectKind.IntegrationTest, 1);
  take("circus", ProjectKind.Sample, SPECIAL.circuses);

  // Lighthouse: the package most projects use; among equals the one with more types behind it, then by name. A
  // package whose every use stands under a condition nobody evaluated does not count: it may not be used at all.
  const a = city.abroad;
  if (a?.harbour && a.packages.length > 0) {
    let best = -1;
    a.packages.forEach((p, k) => {
      if (p.conditional) return;
      const b = best < 0 ? null : a.packages[best]!;
      if (!b || p.users.length > b.users.length || (p.users.length === b.users.length && (p.types > b.types || (p.types === b.types && ordinal(p.name.toLowerCase(), b.name.toLowerCase()) < 0)))) best = k;
    });
    const p = a.packages[best];
    if (p && p.users.length >= SPECIAL.lighthouseUsers) out.push({ kind: "lighthouse", node: -1, package: best, count: p.users.length });
  }
  return out;
}

// ---------------------------------------------------------------------------------------------
// Words. The same for the sign, the key and `look`.

export const SPECIAL_TEXT: Readonly<Record<SpecialKind, { word: string; many: string; legend: string; look: string }>> = {
  market: { word: "market", many: "markets", legend: "market: the project most other projects depend on", look: "an open square with a low hall under an arched roof, stalls and lorries" },
  sportsField: { word: "sports field", many: "sports fields", legend: "sports field: a benchmark or load-test project", look: "a running track around a pitch, a stand, floodlights" },
  university: { word: "university", many: "universities", legend: "university: an integration-test project", look: "a campus: a lawn quadrangle and a hall with a dome" },
  circus: { word: "circus", many: "circuses", legend: "circus: a sample or demo project", look: "a striped round tent, caravans in a circle, flags" },
  lighthouse: { word: "lighthouse", many: "lighthouses", legend: "lighthouse at the harbour: the package most projects use", look: "a red and white striped tower on the quay; its lamp is lit at night" },
};

/** Name of the city or the package a place stands for. */
export function specialSubject(city: CityPackage, place: SpecialPlace): string {
  if (place.kind === "lighthouse") return city.abroad?.packages[place.package ?? -1]?.name ?? "";
  return city.strings[city.labelRef[place.node]!] ?? "";
}

const plural = (n: number, one: string, many: string): string => `${n.toLocaleString("en-US")} ${n === 1 ? one : many}`;

/** Why the place is there, as a sentence without a full stop: "Shop.Demo is a sample or demo project". */
export function specialReason(city: CityPackage, place: SpecialPlace): string {
  const name = specialSubject(city, place);
  switch (place.kind) {
    case "market":
      return `${plural(place.count ?? 0, "project depends", "projects depend")} on ${name}, more than on any other`;
    case "sportsField":
      return `${name} is a benchmark or load-test project`;
    case "university":
      return `${name} is an integration-test project`;
    case "circus":
      return `${name} is a sample or demo project`;
    case "lighthouse":
      return `${plural(place.count ?? 0, "project uses", "projects use")} ${name}, more than any other package`;
  }
}

/**
 * A name for a place that holds across the wire: its kind and the ID of its city, for the lighthouse the name of its
 * package ("circus:p:Shop.Demo", "lighthouse:Serilog"). A window reports the places it draws by it
 * (`ViewState.specialPlaces`).
 */
export function specialId(city: CityPackage, place: SpecialPlace): string {
  if (place.kind === "lighthouse") return `lighthouse:${specialSubject(city, place)}`;
  return `${place.kind}:${city.strings[city.idRef[place.node]!] ?? ""}`;
}

/** The sign under the pointer: "circus: Shop.Demo is a sample or demo project". */
export function specialSign(city: CityPackage, place: SpecialPlace): string {
  return `${SPECIAL_TEXT[place.kind].word}: ${specialReason(city, place)}`;
}
