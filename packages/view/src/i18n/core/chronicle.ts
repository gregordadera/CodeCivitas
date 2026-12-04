/**
 * The sentences of the city chronicle in the language of the window. Core writes them in English (`chronicle.ts`:
 * `chronicleSummary`, `chronicleRenameBits`), the words `look` and the agent read; the window says the same in German,
 * built from the same report.
 */

import {
  CHRONICLE_LIST_MAX,
  chronicleDistrictRoots,
  chronicleRenameBits,
  chronicleSummary,
  useTotals,
  type ChronicleRename,
  type ChronicleReport,
  type ChronicleUsage,
} from "@codecivitas/core";
import { formatList, locale } from "../i18n.js";
import { formatNumber } from "../../ui/number.js";
import { english } from "./english.js";

const num = formatNumber;
const de = () => locale() === "de";
const count = (v: number, one: string, other: string) => `${num(v)} ${v === 1 ? one : other}`;

/** "Shop.Billing → Shop.Invoicing": the namespaces alone where the district stayed in its project (as core). */
const renamePair = (x: ChronicleRename) => (x.namespaces ? `${x.namespaces[0]} → ${x.namespaces[1]}` : `${x.from} → ${x.to}`);

/** Renamed districts in a few German words, as core's `districtRenameText`. */
function districtRenameDe(d: ChronicleReport["districts"]): string {
  const n = d.count.renamed;
  if (n === 0) return "";
  const { roots, count: rootCount } = chronicleDistrictRoots(d);
  const first = roots[0] ?? d.renamed[0];
  if (!first) return `${num(n)} Viertel umbenannt`;
  if (n === 1) return `Viertel ${first.from} heißt jetzt ${first.namespaces ? first.namespaces[1] : first.to}`;
  const pairs = [...new Set(roots.map(renamePair))];
  if (rootCount === 1) return `${num(n)} Viertel umbenannt: ${pairs[0]} und die Namespaces darin`;
  if (rootCount === roots.length && pairs.length === 1) return `${num(n)} Viertel umbenannt: ${pairs[0]} in ${num(rootCount)} Städten`;
  if (rootCount === 2) return `${num(n)} Viertel umbenannt: ${pairs[0]} und ${pairs[1]}`;
  return `${num(n)} Viertel umbenannt, z. B. ${pairs[0]}`;
}

/** The changes of use in German, as core's `chronicleUseText`: "1 Typ und 3 Member nicht mehr benutzt, 2 Member jetzt benutzt". */
function useTextDe(u: ChronicleUsage): string {
  const x = useTotals(u);
  const words = (types: number, members: number) => [types > 0 ? count(types, "Typ", "Typen") : "", members > 0 ? `${num(members)} Member` : ""].filter((w) => w !== "").join(" und ");
  const out: string[] = [];
  const lost = words(x.lostTypes, x.lostMembers);
  const gained = words(x.gainedTypes, x.gainedMembers);
  if (lost) out.push(`${lost} nicht mehr benutzt`);
  if (gained) out.push(`${gained} jetzt benutzt`);
  return out.join(", ");
}

/**
 * The report in one sentence without its date, as core's `chronicleSummary`: "3 Typen geändert (2 gewachsen), 1 neu,
 * 2 entfernt; am meisten in Shop.Billing in Shop.Core".
 */
export function chronicleSummaryText(r: ChronicleReport): string {
  if (!de()) return english(chronicleSummary(r));
  const c = r.counts;
  const parts: string[] = [];
  // The first part names the noun: "3 Typen geändert, 1 neu", "1 neuer Typ, 2 entfernt", "2 Typen entfernt".
  const add = (v: number, word: string, first: () => string = () => `${count(v, "Typ", "Typen")} ${word}`) => {
    if (v <= 0) return;
    parts.push(parts.length > 0 ? `${num(v)} ${word}` : first());
  };
  const how: string[] = [];
  if (c.grown > 0) how.push(`${num(c.grown)} gewachsen`);
  if (c.shrunk > 0) how.push(`${num(c.shrunk)} geschrumpft`);
  add(c.changed, "geändert");
  if (c.changed > 0 && how.length > 0) parts[0] += ` (${how.join(", ")})`;
  add(c.added, "neu", () => (c.added === 1 ? "1 neuer Typ" : `${num(c.added)} neue Typen`));
  add(c.removed, "entfernt");
  const d = r.districts;
  // Beside renamed districts or cities, "3 umbenannt" would read as theirs: the types say so.
  const groupsRenamed = d.count.renamed + r.cities.renamed.length > 0;
  add(c.renamed, groupsRenamed && parts.length > 0 ? `${c.renamed === 1 ? "Typ" : "Typen"} umbenannt` : "umbenannt");
  add(c.moved, "verschoben");
  const groups: string[] = [];
  const cityCount = r.cities.renamed.length;
  if (cityCount === 1 || cityCount === 2) for (const x of r.cities.renamed) groups.push(`Stadt ${x.from} heißt jetzt ${x.to}`);
  else if (cityCount > 2) groups.push(`${num(cityCount)}${cityCount >= CHRONICLE_LIST_MAX ? " oder mehr" : ""} Städte umbenannt, z. B. ${r.cities.renamed[0]!.from} → ${r.cities.renamed[0]!.to}`);
  const districts = districtRenameDe(d);
  if (districts) groups.push(districts);
  const names = (list: readonly { name: string }[]) => `${formatList(list.slice(0, 3).map((x) => x.name))}${list.length > 3 ? " und weitere" : ""}`;
  if (r.cities.added.length > 0) groups.push(`${r.cities.added.length === 1 ? "neue Stadt" : "neue Städte"} ${names(r.cities.added)}`);
  if (r.cities.removed.length > 0) groups.push(`${r.cities.removed.length === 1 ? "Stadt" : "Städte"} ${names(r.cities.removed)} verschwunden`);
  if (d.count.added > 0) groups.push(d.count.added === 1 ? `neues Viertel ${d.added[0]!.name}` : `${num(d.count.added)} neue Viertel`);
  if (d.count.removed > 0) groups.push(d.count.removed === 1 ? `Viertel ${d.removed[0]!.name} verschwunden` : `${num(d.count.removed)} Viertel verschwunden`);
  const arch: string[] = [];
  if (r.architecture.layering > 0) arch.push(count(r.architecture.layering, "neue Abhängigkeit gegen die Schichten", "neue Abhängigkeiten gegen die Schichten"));
  const cycles = r.architecture.projectCycles + r.architecture.districtCycles;
  if (cycles > 0) arch.push(count(cycles, "neuer oder gewachsener Zyklus", "neue oder gewachsene Zyklen"));

  const use = r.usage ? useTextDe(r.usage) : "";
  let text = parts.length > 0 ? parts.join(", ") : groups.length > 0 || arch.length > 0 || use ? "kein Typ selbst geändert" : "nichts geändert";
  const top = r.hot[0];
  if (top && top.types !== undefined && top.types >= 2 && parts.length > 0) {
    const second = r.hot[1];
    if (!second || (second.types ?? 0) < top.types) text += `; am meisten in ${top.name}`;
  }
  if (groups.length > 0) text += `; ${groups.join(", ")}`;
  if (arch.length > 0) text += `; ${arch.join(", ")}`;
  if (use) text += `; ${use}`;
  if (c.reidentified > 0) text += `; ${count(c.reidentified, "Typ hat", "Typen haben")} eine neue ID mit demselben Namen`;
  if (r.providerChanged) text += ` (das Analysewerkzeug hat gewechselt, ${r.before.provider} → ${r.after.provider}: manche Unterschiede können daher kommen)`;
  return text;
}

/** What a line of renamed districts says in brackets, as core's `chronicleRenameBits`: "mit 5 Namespaces darin, 76 Typen". */
export function chronicleRenameText(x: ChronicleRename): string {
  if (!de()) return english(chronicleRenameBits(x));
  const within = x.within ?? 0;
  return `${within > 0 ? `mit ${count(within, "Namespace", "Namespaces")} darin, ` : ""}${count(x.types, "Typ", "Typen")}`;
}
