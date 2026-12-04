/**
 * What `look` says about the land beyond the solution as the map shows it (`core/src/abroad.ts`): the harbour with its
 * packages, the neighbour countries behind the mountains, the border crossings and which of them are closed, and why.
 * `abroad-look.ts` says what the model knows; this says where it stands, so the agent can point at it ("the closed
 * crossing in the west").
 *
 * Not wired into `look` yet: it describes a drawing of the land abroad, and the agent must not describe what the user cannot see.
 * Without the land abroad in the package there is nothing to say.
 */

import { ABROAD_TEXT, gateReason, hasAbroad, summarizeAbroad, type CityPackage } from "@codecivitas/core";

/** At most this many names per list. */
const LISTED = 5;
const number = (n: number) => n.toLocaleString("en-US");
const count = (n: number, one: string, many = `${one}s`) => `${number(n)} ${n === 1 ? one : many}`;
const more = (total: number) => (total > LISTED ? ` and ${number(total - LISTED)} more` : "");

/**
 * The lines of `look` about abroad on the map:
 *
 *   Abroad on the map: harbour in the south with 26 packages (24 warehouses, 2 container stacks; 1 in more than one version); 3 neighbour countries behind the mountains: Shared (west, 2 projects), Platform.Auth (west, 1), vendor (north, 1); 6 border crossings, 3 closed.
 *   Closed border crossings: Platform.Auth.Client (project, west: file missing), Legacy.Interop (assembly, west: file missing), Acme.Barcode (package, north: not found: Package Acme.Barcode 2.1.0 is not on any configured feed.).
 */
export function abroadLayoutLook(city: CityPackage | null): string[] {
  if (!hasAbroad(city)) return [];
  const s = summarizeAbroad(city)!;
  const a = city.abroad;
  const parts: string[] = [];
  if (s.packages > 0) {
    const kinds = [s.warehouses > 0 ? count(s.warehouses, ABROAD_TEXT.warehouse.word) : "", s.containers > 0 ? count(s.containers, ABROAD_TEXT.container.word) : ""].filter((k) => k !== "");
    const drift = s.drifting > 0 ? `; ${number(s.drifting)} in more than one version` : "";
    parts.push(`harbour in the south with ${count(s.packages, "package")} (${kinds.join(", ")}${drift})`);
  } else parts.push("no harbour (no packages)");
  if (s.countries.length > 0) {
    const listed = s.countries.slice(0, LISTED).map((c, i) => `${c.label} (${c.side}, ${i === 0 ? count(c.projects, "project") : number(c.projects)})`);
    parts.push(`${count(s.countries.length, "neighbour country", "neighbour countries")} behind the mountains: ${listed.join(", ")}${more(s.countries.length)}`);
  }
  if (a.gates.length > 0) parts.push(`${count(a.gates.length, ABROAD_TEXT.gate.word, ABROAD_TEXT.gate.many)}${s.closed > 0 ? `, ${number(s.closed)} closed` : ""}`);
  const out = [`Abroad on the map: ${parts.join("; ")}.`];

  const closed = a.gates.filter((g) => g.closed);
  if (closed.length > 0) {
    const what = (g: (typeof closed)[number]) => (g.kind === "project" ? "project" : (g.refKind ?? "reference"));
    out.push(`Closed ${ABROAD_TEXT.gate.many}: ${closed.slice(0, LISTED).map((g) => `${g.name} (${what(g)}, ${g.side}: ${gateReason(g)})`).join(", ")}${more(closed.length)}.`);
  }
  const missing = s.unrouted + s.omittedRoads;
  if (missing > 0 || s.omittedGates > 0) {
    const gaps = [missing > 0 ? `${count(missing, "road")} to the border` : "", s.omittedGates > 0 ? count(s.omittedGates, ABROAD_TEXT.gate.word, ABROAD_TEXT.gate.many) : ""].filter((g) => g !== "");
    out.push(`Not on the map: ${gaps.join(" and ")} (no way or no room).`);
  }
  return out;
}
