/**
 * What `look` says about the selected types under "changed together" (`core/co-change.ts`): the types often committed
 * with them although the analysed code shows no relation, with the number of common commits and the days they span.
 * A hint from the history, never a dependency; where the history or the relations are not known, it says so instead of
 * saying there is no partner.
 */

import {
  hostOf,
  NodeKind,
  notCompared,
  partnersOf,
  togetherPeriod,
  type CityChurn,
  type CityPackage,
} from "@codecivitas/core";

/** Selected types with their own lines, and partners named per type. */
const TYPES_MAX = 3;
const PARTNERS_MAX = 8;

export function togetherLook(city: CityPackage, churn: CityChurn | null, nodeOf: ReadonlyMap<string, number>, selected: readonly string[], label: (id: string) => string): string[] {
  const nodes = selected.map((id) => nodeOf.get(id)).filter((v): v is number => v !== undefined && city.kind[v] === NodeKind.Building);
  if (nodes.length === 0 || !churn) return [];
  const { info, together } = churn;
  if (info.state === "pending") return ["Changed together: the Git history is still being read; look again for it."];
  if (info.state === "none" || !together) return [`Changed together: not known, there is no Git history${info.reason ? ` (${info.reason})` : ""}.`];
  if (together.unknown) return ["Changed together: not known, the model holds no relations, so nothing can be said about what the code links."];

  const idOf = (n: number) => city.strings[city.idRef[n]!]!;
  const name = (n: number) => label(idOf(n));
  const period = togetherPeriod(info);
  const span = period ? ` between ${period.from} and ${period.to}` : "";
  const lines: string[] = [];
  for (const node of nodes.slice(0, TYPES_MAX)) {
    const skip = notCompared(city, node);
    if (skip) {
      lines.push(`Changed together: ${name(node)} is ${skip === "test" ? "in a test project" : "generated"}; such types are not compared.`);
      continue;
    }
    const host = hostOf(together, node);
    if (host !== null) {
      lines.push(`Changed together: ${name(node)} shares its file with ${name(host)} = ${idOf(host)}; the commits of the file are compared for that type.`);
      continue;
    }
    const partners = partnersOf(together, node);
    if (partners.length === 0) {
      lines.push(
        `Changed together: no type is listed for ${name(node)}${span} (listed from ${together.minShared} common commits that are ${Math.round(together.minDegree * 100)} % of the two types' average, where no code relation is found; tests and generated types are left out${together.truncated ? "; the weakest pairs of the solution are not listed" : ""}).`,
      );
      continue;
    }
    lines.push(`Changed together with ${name(node)} = ${idOf(node)}, no direct code relation found (commits${span}; a hint from the Git history, not a dependency):`);
    for (const p of partners.slice(0, PARTNERS_MAX)) {
      const via = p.via === undefined ? "" : `; both have a relation with ${name(p.via)}${p.viaCount! > 1 ? ` and ${p.viaCount! - 1} more` : ""}`;
      const partial = p.partial ? "; relations of one of the two are incomplete (unresolved references or generated parts), so a link may be missing from the analysis" : "";
      lines.push(`- ${name(p.node)} = ${idOf(p.node)}: ${p.shared} commits together (${p.own} changed ${name(node)}, ${p.other} changed it)${via}${partial}`);
    }
    if (partners.length > PARTNERS_MAX) lines.push(`- and ${partners.length - PARTNERS_MAX} more.`);
  }
  if (nodes.length > TYPES_MAX) lines.push(`Changed together: ${nodes.length - TYPES_MAX} more selected types are not listed.`);
  lines.push(
    `(Compared: ${together.counted} commits${together.large > 0 ? `; ${together.large} with more than ${together.maxFiles} source files left out` : ""}. "No direct code relation": no relation of any kind, no DI binding, no shared or implemented base type in the analysed model; reflection, configuration, strings, markup and other repositories are not seen.)`,
  );
  // The closing note explains the list: without one it says nothing.
  if (!lines.some((l) => l.startsWith("- "))) lines.pop();
  return lines;
}
