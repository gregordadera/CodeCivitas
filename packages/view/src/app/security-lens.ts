/**
 * The lens Security: which entrances need a sign-in? The entrances from
 * outside (controller actions, endpoints, page handlers, hub methods, MCP tools; core `lens-security.ts`) with the
 * access their attributes give, and the package audit on the lots of the harbour. Pure logic without DOM or three.js.
 *
 * Decisions:
 *
 * - **Three states, never two.** Green: a sign-in is required (`[Authorize]` on the method or its type). Yellow: open,
 *   anonymous callers are allowed (`[AllowAnonymous]`). Grey and hatched: unknown, no attribute says. Unknown is never
 *   drawn as open: a base class, a global filter or a fallback policy registered at startup may still require it, and
 *   the analysis does not read those. The legend says so in so many words.
 * - **A building takes its most open entrance**: one open entrance makes it yellow, else one unknown grey; green only
 *   when every entrance requires a sign-in. The card lists them all, the floors show each.
 * - **Open entrances carry a needle**: a small sign above the building with how many are open ("2 open"), the
 *   buildings with the most first, at most `NEEDLES_MAX`.
 * - **The package audit belongs here**: vulnerable packages are a door from outside too. Their lots in the harbour get
 *   a frame in the colour of their worst severity; a package only pulled in transitively has no lot and is named in
 *   the legend and on the card of the city that pulls it in. A city the audit did not check says "not audited", never
 *   "no findings".
 */

import {
  NodeKind,
  gatesInOrder,
  type CityPackage,
  type CodeFacts,
  type EntranceInfo,
  type LensMetric,
  type RouteGate,
  type RoutesFacts,
  type VulnerabilitySeverity,
} from "@codecivitas/core";
import { gateSignAt } from "./path.js";
import { NodeState, type LotMark } from "../render/types.js";
import type { ArcLabel } from "../render/types.js";
import type { KeyRow, LensKey } from "../ui/lens-key.js";
import type { LegendItem, ListModel, ListRow } from "../ui/panels.js";
import { labelOf, placeText } from "../ui/places.js";
import { formatNumber } from "../ui/number.js";
import { formatList, localeVersion, messages } from "../i18n/i18n.js";
import { dayPaint } from "./lens-tiers.js";
import type { RelationPaint } from "./relations.js";
import { factsMissing, type FactInput } from "./fact-lens.js";

const m = messages("lens.security", {
  none: {
    en: "The analysis carries neither attributes nor entry kinds, so it cannot tell an entrance: it needs AICB 0.5.530.211 or later with the part attributes.",
    de: "Die Analyse enthält weder Attribute noch Einstiegsarten und kann deshalb keinen Eingang erkennen: Dafür braucht es AICB 0.5.530.211 oder neuer mit dem Teil attributes.",
  },
  noEntrances: {
    en: "No entrance from outside: no routing attribute ([HttpGet], [Route], …), controller action, page handler, hub method or MCP tool.",
    de: "Kein Eingang von außen: kein Routing-Attribut ([HttpGet], [Route], …), keine Controller-Aktion, kein Page-Handler, keine Hub-Methode, kein MCP-Tool.",
  },
  noEntrancesLine: { en: "no entrance from outside", de: "kein Eingang von außen" },
  required: { en: "sign-in required", de: "Anmeldung nötig" },
  anonymous: { en: "open (anonymous allowed)", de: "offen (anonym erlaubt)" },
  unknown: { en: "unknown, not open", de: "unbekannt, nicht offen" },
  unknownNote: {
    en: "Unknown is not open: no attribute on the method or its type says, and a base class, a global filter or a fallback policy may still require a sign-in. The analysis does not read those.",
    de: "Unbekannt heißt nicht offen: Kein Attribut an der Methode oder ihrem Typ sagt etwas, und eine Basisklasse, ein globaler Filter oder eine Fallback-Policy kann trotzdem eine Anmeldung verlangen. Die Analyse liest diese nicht.",
  },
  notRead: {
    en: "This analysis did not read the attributes (it needs AICB 0.5.530.211 or later with the part attributes), so it cannot tell an open entrance from one that needs a sign-in: every access is unknown. The entrances come from their entry kinds.",
    de: "Diese Analyse hat die Attribute nicht gelesen (dafür braucht es AICB 0.5.530.211 oder neuer mit dem Teil attributes) und kann deshalb einen offenen Eingang nicht von einem mit Anmeldung unterscheiden: Jeder Zugang ist unbekannt. Die Eingänge kommen aus ihren Einstiegsarten.",
  },
  notReadShort: { en: "access unknown (attributes not read)", de: "Zugang unbekannt (Attribute nicht gelesen)" },
  howTo: {
    en: "Buildings with an entrance from outside wear its access: yellow open (anonymous allowed), green sign-in required, grey unknown. Needles count the open ones. Frames on the harbour lots mark packages with known vulnerabilities. Unknown is not open.",
    de: "Gebäude mit einem Eingang von außen tragen dessen Zugang: gelb offen (anonym erlaubt), grün Anmeldung nötig, grau unbekannt. Nadeln zählen die offenen. Rahmen auf den Hafenplätzen markieren Pakete mit bekannten Schwachstellen. Unbekannt heißt nicht offen.",
  },
  howToNotRead: {
    en: "Buildings with an entrance from outside are grey: the legend says why their access is unknown. Frames on the harbour lots mark packages with known vulnerabilities.",
    de: "Gebäude mit einem Eingang von außen sind grau: Die Legende sagt, warum ihr Zugang unbekannt ist. Rahmen auf den Hafenplätzen markieren Pakete mit bekannten Schwachstellen.",
  },
  buildingNote: { en: "A building shows its most open entrance; the card and the floors show each one.", de: "Ein Gebäude zeigt seinen offensten Eingang; Karte und Etagen zeigen jeden einzeln." },
  title: { en: "Entrances", de: "Eingänge" },
  entrances: { en: { one: "{count} entrance", other: "{count} entrances" }, de: { one: "{count} Eingang", other: "{count} Eingänge" } },
  needle: { en: "{count} open", de: "{count} offen" },
  fromType: { en: "on its type", de: "an seinem Typ" },
  fromMember: { en: "on the method", de: "an der Methode" },
  fromRoute: { en: "on the route", de: "an der Route" },
  fromGroup: { en: "on the route group", de: "an der Routengruppe" },
  // the sight Routes (AICB 0.5.530.215)
  entrancesSight: { en: "Entrances", de: "Eingänge" },
  routesSight: { en: "Routes", de: "Routen" },
  entrancesSightTitle: { en: "The entrances from outside per building, by their access", de: "Die Eingänge von außen je Gebäude, nach ihrem Zugang" },
  routesSightTitle: { en: "The HTTP routes as signs on buildings and floors, lambda handlers at their city gate", de: "Die HTTP-Routen als Schilder an Gebäuden und Etagen, Lambda-Handler am Stadttor" },
  routesOlder: { en: "This server sends no routes yet: it is older than the window. Update CodeCivitas.", de: "Dieser Server sendet noch keine Routen: Er ist älter als das Fenster. CodeCivitas aktualisieren." },
  routesNone: { en: "The analysis carries no HTTP routes: it needs AICB 0.5.530.215 or later with the part routes.", de: "Die Analyse enthält keine HTTP-Routen: Dafür braucht es AICB 0.5.530.215 oder neuer mit dem Teil routes." },
  routesEmpty: { en: "The analysis found no HTTP route with a template.", de: "Die Analyse fand keine HTTP-Route mit einer Vorlage." },
  routesNotRun: { en: "Minimal-API routes were not read: only controller routes are listed.", de: "Minimal-API-Routen wurden nicht gelesen: Nur Controller-Routen sind aufgeführt." },
  routesCapped: { en: "{listed} of {count} routes listed by the analysis.", de: "{listed} von {count} Routen von der Analyse aufgeführt." },
  routesLambda: { en: { one: "{count} route with a lambda handler: its sign stands at the gate of its city.", other: "{count} routes with a lambda handler: their signs stand at the gate of their city." }, de: { one: "{count} Route mit Lambda-Handler: Ihr Schild steht am Tor ihrer Stadt.", other: "{count} Routen mit Lambda-Handler: Ihre Schilder stehen am Tor ihrer Stadt." } },
  routesGate: { en: "{first} +{more}", de: "{first} +{more}" },
  routesHow: {
    en: "Signs carry the routes (“GET /api/orders/{id}”) on their buildings in the colour of their access: yellow open, green sign-in, grey unknown. Routes with a lambda handler stand at the gate of their city. Unknown is not open.",
    de: "Schilder tragen die Routen („GET /api/orders/{id}“) an ihren Gebäuden in der Farbe ihres Zugangs: gelb offen, grün Anmeldung, grau unbekannt. Routen mit Lambda-Handler stehen am Tor ihrer Stadt. Unbekannt heißt nicht offen.",
  },
  routesListTitle: { en: { one: "{count} HTTP route, most open first", other: "{count} HTTP routes, most open first" }, de: { one: "{count} HTTP-Route, offenste zuerst", other: "{count} HTTP-Routen, offenste zuerst" } },
  colStated: { en: "Stated", de: "Angegeben" },
  routesCard: { en: "Routes: {list}", de: "Routen: {list}" },
  routesCardNone: { en: "No HTTP route leads to this building.", de: "Keine HTTP-Route führt zu diesem Gebäude." },
  routesCardCity: { en: "Routes with a lambda handler at its gate: {list}", de: "Routen mit Lambda-Handler an ihrem Tor: {list}" },
  routeAccessUnknown: { en: "unknown, not open", de: "unbekannt, nicht offen" },
  cardLead: { en: { one: "{count} entrance from outside:", other: "{count} entrances from outside:" }, de: { one: "{count} Eingang von außen:", other: "{count} Eingänge von außen:" } },
  cardCounts: { en: "{required} with sign-in · {anonymous} open · {unknown} unknown", de: "{required} mit Anmeldung · {anonymous} offen · {unknown} unbekannt" },
  cardNone: { en: "No entrance from outside in this building.", de: "Kein Eingang von außen in diesem Gebäude." },
  cardPlace: {
    en: { one: "{count} entrance here: {required} with sign-in, {anonymous} open, {unknown} unknown", other: "{count} entrances here: {required} with sign-in, {anonymous} open, {unknown} unknown" },
    de: { one: "{count} Eingang hier: {required} mit Anmeldung, {anonymous} offen, {unknown} unbekannt", other: "{count} Eingänge hier: {required} mit Anmeldung, {anonymous} offen, {unknown} unbekannt" },
  },
  hover: { en: "{count} · {access}", de: "{count} · {access}" },
  by_action: { en: "controller action", de: "Controller-Aktion" },
  by_pageHandler: { en: "page handler", de: "Page-Handler" },
  by_hubMethod: { en: "hub method", de: "Hub-Methode" },
  by_mcpTool: { en: "MCP tool", de: "MCP-Tool" },
  colMethod: { en: "Entrance", de: "Eingang" },
  colBuilding: { en: "Building", de: "Gebäude" },
  colVerbs: { en: "Verbs", de: "Verben" },
  colRoute: { en: "Route", de: "Route" },
  colAccess: { en: "Access", de: "Zugang" },
  colWhere: { en: "Where", de: "Wo" },
  listTitle: { en: { one: "{count} entrance from outside, most open first", other: "{count} entrances from outside, most open first" }, de: { one: "{count} Eingang von außen, offenste zuerst", other: "{count} Eingänge von außen, offenste zuerst" } },
  chipRequired: { en: "{count} with sign-in", de: "{count} mit Anmeldung" },
  chipAnonymous: { en: "{count} open", de: "{count} offen" },
  chipUnknown: { en: "{count} unknown", de: "{count} unbekannt" },
  // package audit
  auditTitle: { en: "Package audit", de: "Paket-Audit" },
  vulnerable: { en: { one: "{count} vulnerable package", other: "{count} vulnerable packages" }, de: { one: "{count} verwundbares Paket", other: "{count} verwundbare Pakete" } },
  vulnerableLine: { en: "vulnerable packages {count} (worst {severity})", de: "verwundbare Pakete {count} (schlimmste {severity})" },
  auditClean: { en: { one: "no known vulnerability in {count} audited project", other: "no known vulnerability in {count} audited projects" }, de: { one: "keine bekannte Schwachstelle in {count} geprüften Projekt", other: "keine bekannte Schwachstelle in {count} geprüften Projekten" } },
  auditNothing: { en: "packages not audited: no restore output with audit data", de: "Pakete nicht geprüft: keine Restore-Ausgabe mit Audit-Daten" },
  notAudited: { en: { one: "{count} city not audited", other: "{count} cities not audited" }, de: { one: "{count} Stadt nicht geprüft", other: "{count} Städte nicht geprüft" } },
  neverRestored: { en: "{count} never restored", de: "{count} nie wiederhergestellt" },
  neverRestoredLong: {
    en: { one: "{count} project not audited: never restored (run dotnet restore)", other: "{count} projects not audited: never restored (run dotnet restore)" },
    de: { one: "{count} Projekt nicht geprüft: nie wiederhergestellt (dotnet restore ausführen)", other: "{count} Projekte nicht geprüft: nie wiederhergestellt (dotnet restore ausführen)" },
  },
  notAuditedNote: {
    en: "A city the audit did not check has no finding because nothing was checked, not because it is clean.",
    de: "Eine Stadt, die das Audit nicht geprüft hat, hat keinen Befund, weil nichts geprüft wurde, nicht weil sie sauber ist.",
  },
  transitive: { en: { one: "{count} more only pulled in transitively (no lot in the harbour)", other: "{count} more only pulled in transitively (no lot in the harbour)" }, de: { one: "{count} weiteres nur transitiv eingezogen (kein Grundstück im Hafen)", other: "{count} weitere nur transitiv eingezogen (kein Grundstück im Hafen)" } },
  auditNote: {
    en: "Lots of vulnerable packages in the harbour carry a frame in the colour of their worst severity. Deprecated packages and old target frameworks are not part of the audit.",
    de: "Grundstücke verwundbarer Pakete im Hafen tragen einen Rahmen in der Farbe ihrer schlimmsten Schwere. Veraltete Pakete und alte Zielframeworks gehören nicht zum Audit.",
  },
  critical: { en: "critical", de: "kritisch" },
  high: { en: "high", de: "hoch" },
  moderate: { en: "moderate", de: "mittel" },
  low: { en: "low", de: "niedrig" },
  packageVulnerable: { en: "Known vulnerabilities: {list}", de: "Bekannte Schwachstellen: {list}" },
  packageWorst: { en: "vulnerable, worst {severity}", de: "verwundbar, schlimmste {severity}" },
  cityAudit: { en: "Vulnerable packages: {list}", de: "Verwundbare Pakete: {list}" },
  cityTransitive: { en: "{name} (transitive)", de: "{name} (transitiv)" },
  cityNotAudited: { en: "Packages: not audited.", de: "Pakete: nicht geprüft." },
});

/**
 * Colours of the access, tones that read by day and at dusk. Unknown is a light grey: at dusk a mid grey was lost
 * among the dimmed buildings, and its route signs with it.
 */
export const ACCESS_COLORS = {
  required: "#3fae6a",
  anonymous: "#f2c230",
  unknown: "#b9c3d3",
} as const;

/** Colours of the worst severity of a package, rising. */
export const SEVERITY_COLORS: Record<VulnerabilitySeverity, string> = {
  low: "#e8d48a",
  moderate: "#f2a23a",
  high: "#e5622d",
  critical: "#d43a5b",
};

const SEVERITY_RANK: Record<VulnerabilitySeverity, number> = { low: 0, moderate: 1, high: 2, critical: 3 };

/** Open entrances named by a needle above their building at most. */
export const NEEDLES_MAX = 24;

type Access = EntranceInfo["access"];
const ACCESS_ORDER: readonly Access[] = ["anonymous", "unknown", "required"];
const fmt = (n: number) => formatNumber(n);

export const accessWord = (a: Access): string => m(a);
export const severityWord = (s: VulnerabilitySeverity): string => m(s);

/** The most open access of a building's entrances. */
export function buildingAccess(counts: Record<Access, number>): Access | null {
  for (const a of ACCESS_ORDER) if (counts[a] > 0) return a;
  return null;
}

/** Why the lens has nothing to show; null when it has. */
export function securityMissing(input: FactInput): string | null {
  const missing = factsMissing(input);
  if (missing) return missing;
  return input.facts!.security ? null : m("none");
}

// --- package audit --------------------------------------------------------------------------------------------------

export interface PackageVerdict {
  worst: VulnerabilitySeverity;
  /** Severities of its vulnerabilities, worst first. */
  severities: VulnerabilitySeverity[];
  /** Referenced by a project itself somewhere (else only pulled in transitively). */
  direct: boolean;
}

const verdicts = new WeakMap<CodeFacts, Map<string, PackageVerdict>>();

/** Per package name (lower case) its worst finding over all projects. */
export function packageVerdicts(facts: CodeFacts | null): ReadonlyMap<string, PackageVerdict> {
  if (!facts?.audit) return new Map();
  const known = verdicts.get(facts);
  if (known) return known;
  const out = new Map<string, PackageVerdict>();
  for (const findings of Object.values(facts.audit.byProject)) {
    for (const f of findings) {
      const key = f.name.toLowerCase();
      const had = out.get(key);
      const severities = [...new Set([...(had?.severities ?? []), ...f.vulnerabilities.map((v) => v.severity)])].sort((a, b) => SEVERITY_RANK[b] - SEVERITY_RANK[a]);
      out.set(key, { worst: severities[0]!, severities, direct: (had?.direct ?? false) || f.direct });
    }
  }
  verdicts.set(facts, out);
  return out;
}

/** Frames on the lots of vulnerable packages in the harbour. */
export function auditMarks(city: CityPackage | null, facts: CodeFacts | null): LotMark[] {
  const packages = city?.abroad?.packages;
  if (!packages || !facts?.audit) return [];
  const v = packageVerdicts(facts);
  const out: LotMark[] = [];
  for (const p of packages) {
    const f = v.get(p.name.toLowerCase());
    if (f) out.push({ x: p.x, z: p.z, w: p.w, d: p.d, color: SEVERITY_COLORS[f.worst] });
  }
  return out;
}

/** The lines the card of a package in the harbour adds; empty when it has no finding or nothing was audited. */
export function packageAuditLines(facts: CodeFacts | null, name: string): { lines: string[]; warning?: string } {
  const f = packageVerdicts(facts).get(name.toLowerCase());
  if (!f) return { lines: [] };
  return { lines: [m("packageVulnerable", { list: f.severities.map(severityWord).join(", ") })], warning: m("packageWorst", { severity: severityWord(f.worst) }) };
}

/** The lines the card of a city adds: its vulnerable packages, or "not audited". */
export function cityAuditLines(input: FactInput, node: number): string[] {
  const a = input.facts?.audit;
  const city = input.city;
  if (!a || !city || city.kind[node] !== NodeKind.City) return [];
  const id = city.strings[city.idRef[node]!]!;
  if (a.notChecked.includes(id)) return [m("cityNotAudited")];
  const findings = a.byProject[id];
  if (!findings || findings.length === 0) return [];
  const names = findings.slice(0, 6).map((f) => `${f.direct ? f.name : m("cityTransitive", { name: f.name })} · ${severityWord(f.worst)}`);
  return [m("cityAudit", { list: formatList(names) })];
}

function auditLegend(input: FactInput): LegendItem[] {
  const a = input.facts?.audit;
  if (!a) return [];
  const v = packageVerdicts(input.facts);
  const items: LegendItem[] = [];
  if (v.size > 0) {
    let worst: VulnerabilitySeverity = "low";
    for (const f of v.values()) if (SEVERITY_RANK[f.worst] > SEVERITY_RANK[worst]) worst = f.worst;
    items.push({ swatch: "frame", color: SEVERITY_COLORS[worst], text: m("vulnerableLine", { count: v.size, severity: severityWord(worst) }) });
  } else if ((a.audit.audited ?? 0) > 0) items.push({ swatch: "none", text: m("auditClean", { count: a.audit.audited ?? 0 }) });
  else items.push({ swatch: "none", text: m("auditNothing") });
  if (a.notChecked.length > 0) {
    const never = a.audit.unknownWithoutRestore ?? 0;
    items.push({ swatch: "none", text: never > 0 ? `${m("notAudited", { count: a.notChecked.length })} (${m("neverRestored", { count: never })})` : m("notAudited", { count: a.notChecked.length }) });
  }
  return items;
}

function auditKey(input: FactInput): { title: string; rows: KeyRow[] } | null {
  const a = input.facts?.audit;
  if (!a) return null;
  const v = packageVerdicts(input.facts);
  const rows: KeyRow[] = [];
  for (const s of ["critical", "high", "moderate", "low"] as const) {
    const count = [...v.values()].filter((f) => f.worst === s).length;
    if (count > 0) rows.push({ swatch: "frame", color: SEVERITY_COLORS[s], label: severityWord(s), count });
  }
  const transitive = [...v.values()].filter((f) => !f.direct).length;
  if (transitive > 0) rows.push({ swatch: "none", label: m("transitive", { count: transitive }), explain: true });
  if (a.notChecked.length > 0) rows.push({ swatch: "none", label: m("notAudited", { count: a.notChecked.length }), detail: m("notAuditedNote"), explain: true });
  if ((a.audit.unknownWithoutRestore ?? 0) > 0) rows.push({ swatch: "none", label: m("neverRestoredLong", { count: a.audit.unknownWithoutRestore! }), explain: true });
  if (rows.length === 0) rows.push({ swatch: "none", label: (a.audit.audited ?? 0) > 0 ? m("auditClean", { count: a.audit.audited ?? 0 }) : m("auditNothing"), explain: true });
  return { title: m("auditTitle"), rows };
}

// --- the lens ------------------------------------------------------------------------------------------------------

const paints = new WeakMap<CityPackage, WeakMap<CodeFacts, RelationPaint>>();

/**
 * Buildings with entrances in the colour of their most open one, at dusk; the rest dimmed. Open entrances carry a
 * needle; vulnerable packages a frame on their lot.
 */
export function paintSecurity(input: FactInput): RelationPaint {
  const { city, facts } = input;
  if (securityMissing(input) || !city || !facts) return dayPaint();
  const s = facts.security!;
  const marks = auditMarks(city, facts);
  if (s.entrances.length === 0) return { ...dayPaint(), marks };
  let byFacts = paints.get(city);
  if (!byFacts) paints.set(city, (byFacts = new WeakMap()));
  const known = byFacts.get(facts);
  if (known) return known;
  const n = city.nodeCount;
  const palette = [...city.palette];
  const at = { required: palette.push(ACCESS_COLORS.required) - 1, unknown: palette.push(ACCESS_COLORS.unknown) - 1, anonymous: palette.push(ACCESS_COLORS.anonymous) - 1 };
  const colors = Uint16Array.from(city.color);
  const states = new Uint8Array(n);
  for (let i = 0; i < n; i++) if (city.kind[i] === NodeKind.Building) states[i] = NodeState.Dimmed;
  const open: { node: number; count: number }[] = [];
  for (const [id, counts] of Object.entries(s.byType)) {
    const node = input.indexOf(id);
    const access = buildingAccess(counts);
    if (node === undefined || access === null) continue;
    colors[node] = at[access];
    states[node] = access === "unknown" ? NodeState.Highlighted | NodeState.Hatched : NodeState.Highlighted;
    if (counts.anonymous > 0) open.push({ node, count: counts.anonymous });
  }
  open.sort((a, b) => b.count - a.count || a.node - b.node);
  const labels: ArcLabel[] = open.slice(0, NEEDLES_MAX).map((o) => ({ node: o.node, text: m("needle", { count: o.count }), color: ACCESS_COLORS.anonymous }));
  const paint: RelationPaint = { ...dayPaint(), daylight: "dusk", states, colors, palette, labels, marks };
  byFacts.set(facts, paint);
  return paint;
}

export function securityLegend(input: FactInput): LegendItem[] {
  const missing = securityMissing(input);
  if (missing) return [{ swatch: "none", text: missing }];
  const s = input.facts!.security!;
  const items: LegendItem[] = [];
  if (s.entrances.length === 0) items.push({ swatch: "none", text: m("noEntrancesLine") });
  else if (!s.attributesRead) items.push({ swatch: "hatch", color: ACCESS_COLORS.unknown, text: `${m("unknown")} ${fmt(s.totals.unknown)}` }, { swatch: "none", text: m("notReadShort") });
  else {
    const t = s.totals;
    items.push(
      { swatch: "box", color: ACCESS_COLORS.anonymous, text: `${m("anonymous")} ${fmt(t.anonymous)}` },
      { swatch: "hatch", color: ACCESS_COLORS.unknown, text: `${m("unknown")} ${fmt(t.unknown)}` },
      { swatch: "box", color: ACCESS_COLORS.required, text: `${m("required")} ${fmt(t.required)}` },
    );
  }
  return [...items, ...auditLegend(input)];
}

export function securityKey(input: FactInput): LensKey {
  const missing = securityMissing(input);
  if (missing) return { title: m("title"), rows: [], notes: [missing] };
  const s = input.facts!.security!;
  const total = s.entrances.length;
  const rows: KeyRow[] =
    total === 0
      ? []
      : ACCESS_ORDER.filter((a) => s.attributesRead || a === "unknown").map((a) => ({ swatch: a === "unknown" ? ("hatch" as const) : ("box" as const), color: ACCESS_COLORS[a], label: m(a), count: s.totals[a], share: s.totals[a] / total }));
  // Without the attributes one sentence says why every access is unknown; "no attribute says" would contradict it.
  const notes = total === 0 ? [m("noEntrances")] : s.attributesRead ? [m("unknownNote"), m("buildingNote")] : [m("notRead")];
  if (total === 0 && !s.attributesRead) notes.push(m("notRead"));
  const audit = auditKey(input);
  const key: LensKey = { title: `${m("title")} · ${m("entrances", { count: total })}`, rows, notes };
  if (audit) key.sections = [audit];
  if (input.facts?.audit) key.notes.push(m("auditNote"));
  if (input.facts?.audit && input.facts.audit.notChecked.length > 0) key.notes.push(m("notAuditedNote"));
  return key;
}

/** What the settings of the lens say: the colours, or without the attributes only what is drawn. */
export function securityHowTo(input: FactInput): string {
  const s = securityMissing(input) ? null : input.facts!.security!;
  return s && !s.attributesRead ? m("howToNotRead") : m("howTo");
}

/** A line of one entrance: "GET api/orders/{id} · GetOrder · sign-in required (on its type)". */
export function entranceText(e: EntranceInfo, name: string): string {
  const head = [e.verbs.join("/"), e.route ?? ""].filter((x) => x).join(" ");
  const kinds = e.by.filter((b) => b === "action" || b === "pageHandler" || b === "hubMethod" || b === "mcpTool").map((b) => m(`by_${b}` as "by_action"));
  const where = e.statedAt ? ` (${e.statedAt === "group" ? m("fromGroup") : m("fromRoute")})` : e.from ? ` (${e.from === "type" ? m("fromType") : m("fromMember")})` : "";
  return [head, name, kinds.join(", ")].filter((x) => x).join(" · ") + ` · ${m(e.access)}${where}`;
}

/** What the card says first: how many entrances and of which access; a district or city counts its buildings'. */
export function securityCard(input: FactInput, node: number): string[] | null {
  if (securityMissing(input) || !input.city) return null;
  const city = input.city;
  const s = input.facts!.security!;
  const id = city.strings[city.idRef[node]!]!;
  if (city.kind[node] === NodeKind.Building) {
    const c = s.byType[id];
    if (!c) return [m("cardNone")];
    const count = c.required + c.anonymous + c.unknown;
    return [m("cardLead", { count }), s.attributesRead ? m("cardCounts", { required: c.required, anonymous: c.anonymous, unknown: c.unknown }) : m("notReadShort")];
  }
  const total = { required: 0, anonymous: 0, unknown: 0 };
  for (const [type, c] of Object.entries(s.byType)) {
    const v = input.indexOf(type);
    if (v === undefined) continue;
    let inside = false;
    for (let q = city.parent[v]!; q > 0; q = city.parent[q]!) if (q === node) inside = true;
    if (!inside) continue;
    total.required += c.required;
    total.anonymous += c.anonymous;
    total.unknown += c.unknown;
  }
  const count = total.required + total.anonymous + total.unknown;
  const lines = count > 0 ? (s.attributesRead ? [m("cardPlace", { count, ...total })] : [`${m("cardLead", { count })} ${m("notReadShort")}`]) : [];
  lines.push(...cityAuditLines(input, node));
  return lines.length > 0 ? lines : null;
}

export function securityHover(input: FactInput, node: number): string | null {
  if (securityMissing(input) || !input.city) return null;
  const c = input.facts!.security!.byType[input.city.strings[input.city.idRef[node]!]!];
  if (!c) return null;
  const access = buildingAccess(c)!;
  return m("hover", { count: m("entrances", { count: c.required + c.anonymous + c.unknown }), access: m(access) });
}

export function securityChips(input: FactInput): { text: string; title: string }[] {
  if (securityMissing(input)) return [];
  const s = input.facts!.security!;
  if (s.entrances.length === 0) return [{ text: m("noEntrancesLine"), title: m("noEntrances") }];
  if (!s.attributesRead) return [{ text: m("chipUnknown", { count: s.totals.unknown }), title: m("notRead") }];
  return [
    { text: m("chipAnonymous", { count: s.totals.anonymous }), title: m("anonymous") },
    { text: m("chipUnknown", { count: s.totals.unknown }), title: m("unknownNote") },
    { text: m("chipRequired", { count: s.totals.required }), title: m("required") },
  ];
}

/** Every entrance, most open first; a click opens its code (its floor shows in the building). */
export function securityList(input: FactInput, memberName: (memberId: string) => string): ListModel | null {
  if (securityMissing(input) || !input.city) return null;
  const city = input.city;
  const s = input.facts!.security!;
  const rows: ListRow[] = [];
  for (const e of s.entrances) {
    const node = input.indexOf(e.type);
    rows.push({
      index: node ?? null,
      open: e.member,
      cells: {
        method: memberName(e.member),
        building: node === undefined ? e.type : labelOf(city, node),
        verbs: e.verbs.join("/"),
        route: e.route ?? "",
        access: ACCESS_ORDER.indexOf(e.access),
        where: node === undefined ? "" : placeText(city, node),
      },
      shown: { access: m(e.access) },
    });
  }
  rows.sort((a, b) => (a.cells.access as number) - (b.cells.access as number));
  return {
    title: m("listTitle", { count: rows.length }),
    columns: [
      { key: "method", label: m("colMethod") },
      { key: "building", label: m("colBuilding") },
      { key: "verbs", label: m("colVerbs") },
      { key: "route", label: m("colRoute") },
      { key: "access", label: m("colAccess") },
      { key: "where", label: m("colWhere") },
    ],
    rows,
    ...(rows.length === 0 ? { empty: m("noEntrances") } : {}),
  };
}

// --- the sight Routes (AICB 0.5.530.215) -----------------------------------------------------------------------------

/** Route signs on buildings at most; a building with several shows its most open one and how many more. */
export const ROUTE_SIGNS_MAX = 40;
/** Gate signs of cities with lambda routes at most. */
export const ROUTE_GATES_MAX = 16;

export type SecuritySight = "entrances" | "routes";
export const securitySightOf = (metric: LensMetric | null | undefined): SecuritySight => (metric === "routes" ? "routes" : "entrances");

/** Why the sight Routes has nothing to show; null when it has. */
export function routesMissing(input: FactInput): string | null {
  const missing = factsMissing(input);
  if (missing) return missing;
  const r = input.facts!.routes;
  if (r === undefined) return m("routesOlder");
  return r === null ? m("routesNone") : null;
}

export function securityChoices(input: FactInput, metric: LensMetric | null | undefined): { metric: LensMetric; label: string; title: string; on: boolean }[] {
  const now = securitySightOf(metric);
  return [
    { metric: "entrances", label: m("entrancesSight"), title: securityMissing(input) ?? m("entrancesSightTitle"), on: now === "entrances" },
    { metric: "routes", label: m("routesSight"), title: routesMissing(input) ?? m("routesSightTitle"), on: now === "routes" },
  ];
}

const ROUTE_RANK: Record<Access, number> = { anonymous: 0, unknown: 1, required: 2 };
const gateAccessWord = (a: Access) => (a === "unknown" ? m("routeAccessUnknown") : m(a));
const fromWord = (from: string): string => (from === "group" ? m("fromGroup") : from === "route" ? m("fromRoute") : from === "type" ? m("fromType") : from === "member" ? m("fromMember") : from);

/** A gate in one line: "GET /api/orders/{id} · sign-in required (on the route group)". */
export function routeGateText(g: RouteGate): string {
  const from = g.access !== "unknown" && g.from ? ` (${fromWord(g.from)})` : "";
  return `${g.text} · ${gateAccessWord(g.access)}${from}`;
}

/** Per city and data the paint of one language (its signs are texts). */
const routePaints = new WeakMap<CityPackage, WeakMap<RoutesFacts, { language: number; paint: RelationPaint }>>();

/** Buildings with routes in the colour of their most open one, signs with the route, lambda routes at the city gate. */
export function paintRoutes(input: FactInput): RelationPaint {
  const { city } = input;
  if (routesMissing(input) || !city) return dayPaint();
  const r = input.facts!.routes!;
  let byFacts = routePaints.get(city);
  if (!byFacts) routePaints.set(city, (byFacts = new WeakMap()));
  const known = byFacts.get(r);
  if (known && known.language === localeVersion()) return known.paint;
  const palette = [...city.palette];
  const at = { required: palette.push(ACCESS_COLORS.required) - 1, unknown: palette.push(ACCESS_COLORS.unknown) - 1, anonymous: palette.push(ACCESS_COLORS.anonymous) - 1 };
  const colors = Uint16Array.from(city.color);
  const states = new Uint8Array(city.nodeCount);
  for (let i = 0; i < city.nodeCount; i++) if (city.kind[i] === NodeKind.Building) states[i] = NodeState.Dimmed;
  const signs: { node: number; gate: RouteGate; more: number }[] = [];
  for (const [type, ids] of Object.entries(r.byType)) {
    const node = input.indexOf(type);
    if (node === undefined || ids.length === 0) continue;
    const gates = ids.map((i) => r.gates[i]!).sort((a, b) => ROUTE_RANK[a.access] - ROUTE_RANK[b.access] || a.text.localeCompare(b.text));
    const access = gates[0]!.access;
    colors[node] = at[access];
    states[node] = access === "unknown" ? NodeState.Highlighted | NodeState.Hatched : NodeState.Highlighted;
    signs.push({ node, gate: gates[0]!, more: gates.length - 1 });
  }
  signs.sort((a, b) => ROUTE_RANK[a.gate.access] - ROUTE_RANK[b.gate.access] || b.more - a.more || a.node - b.node);
  const labels: ArcLabel[] = signs.slice(0, ROUTE_SIGNS_MAX).map((s) => ({ node: s.node, text: s.more > 0 ? m("routesGate", { first: s.gate.text, more: s.more }) : s.gate.text, color: ACCESS_COLORS[s.gate.access] }));
  for (const u of r.unplaced.slice(0, ROUTE_GATES_MAX)) {
    const node = u.project ? input.indexOf(u.project) : undefined;
    if (node === undefined || u.gates.length === 0) continue;
    const gates = u.gates.map((i) => r.gates[i]!).sort((a, b) => ROUTE_RANK[a.access] - ROUTE_RANK[b.access]);
    labels.push({ node, text: gates.length > 1 ? m("routesGate", { first: gates[0]!.text, more: gates.length - 1 }) : gates[0]!.text, color: ACCESS_COLORS[gates[0]!.access], at: gateSignAt(city, node) });
  }
  const paint: RelationPaint = { ...dayPaint(), daylight: "dusk", states, colors, palette, labels, marks: auditMarks(city, input.facts) };
  byFacts.set(r, { language: localeVersion(), paint });
  return paint;
}

export function routesLegend(input: FactInput): LegendItem[] {
  const missing = routesMissing(input);
  if (missing) return [{ swatch: "none", text: missing }];
  const r = input.facts!.routes!;
  if (r.gates.length === 0) return [{ swatch: "none", text: m("routesEmpty") }];
  const a = r.byAccess;
  return [
    { swatch: "box", color: ACCESS_COLORS.anonymous, text: `${m("anonymous")} ${fmt(a.anonymous)}` },
    { swatch: "hatch", color: ACCESS_COLORS.unknown, text: `${m("routeAccessUnknown")} ${fmt(a.unknown)}` },
    { swatch: "box", color: ACCESS_COLORS.required, text: `${m("required")} ${fmt(a.required)}` },
  ];
}

export function routesKey(input: FactInput): LensKey {
  const missing = routesMissing(input);
  if (missing) return { title: m("routesSight"), rows: [], notes: [missing] };
  const r = input.facts!.routes!;
  const total = r.gates.length || 1;
  const rows: KeyRow[] = ACCESS_ORDER.map((a) => ({ swatch: a === "unknown" ? ("hatch" as const) : ("box" as const), color: ACCESS_COLORS[a], label: gateAccessWord(a), count: r.byAccess[a], share: r.byAccess[a] / total }));
  const notes = [m("unknownNote")];
  const lambda = r.unplaced.reduce((n, u) => n + u.gates.length, 0);
  if (lambda > 0) notes.push(m("routesLambda", { count: lambda }));
  if (r.minimalApiVerdict === "notRun") notes.push(m("routesNotRun"));
  if (r.capped) notes.push(m("routesCapped", { listed: fmt(r.gates.length), count: fmt(r.total) }));
  if (r.gates.length === 0) notes.unshift(m("routesEmpty"));
  return { title: `${m("routesSight")} · ${fmt(r.total)}`, rows: r.gates.length === 0 ? [] : rows, notes };
}

export function routesHowTo(): string {
  return m("routesHow");
}

export function routesCard(input: FactInput, node: number): string[] | null {
  if (routesMissing(input) || !input.city) return null;
  const city = input.city;
  const r = input.facts!.routes!;
  const id = city.strings[city.idRef[node]!]!;
  if (city.kind[node] === NodeKind.City) {
    const u = r.unplaced.find((x) => x.project === id);
    return u ? [m("routesCardCity", { list: u.gates.slice(0, 5).map((i) => routeGateText(r.gates[i]!)).join("; ") })] : null;
  }
  if (city.kind[node] !== NodeKind.Building) return null;
  const ids = r.byType[id] ?? [];
  if (ids.length === 0) return [m("routesCardNone")];
  return [m("routesCard", { list: ids.slice(0, 6).map((i) => routeGateText(r.gates[i]!)).join("; ") + (ids.length > 6 ? "; …" : "") })];
}

export function routesHover(input: FactInput, node: number): string | null {
  if (routesMissing(input) || !input.city) return null;
  const r = input.facts!.routes!;
  const ids = r.byType[input.city.strings[input.city.idRef[node]!]!];
  return ids && ids.length > 0 ? ids.slice(0, 2).map((i) => r.gates[i]!.text).join(", ") + (ids.length > 2 ? " …" : "") : null;
}

export function routesChips(input: FactInput): { text: string; title: string }[] {
  if (routesMissing(input)) return [];
  const a = input.facts!.routes!.byAccess;
  return [
    { text: m("chipAnonymous", { count: a.anonymous }), title: m("anonymous") },
    { text: m("chipUnknown", { count: a.unknown }), title: m("unknownNote") },
    { text: m("chipRequired", { count: a.required }), title: m("required") },
  ];
}

export function routesList(input: FactInput): ListModel | null {
  if (routesMissing(input) || !input.city) return null;
  const city = input.city;
  const r = input.facts!.routes!;
  const rows: ListRow[] = gatesInOrder(r).map((g) => {
    const node = g.type ? input.indexOf(g.type) : undefined;
    return {
      index: node ?? null,
      ...(g.member ? { open: g.member } : {}),
      // A lambda has no building: its file and line say where it stands, never under "Building".
      cells: { route: g.text, access: ACCESS_ORDER.indexOf(g.access), stated: g.access !== "unknown" && g.from ? fromWord(g.from) : "", building: node === undefined ? "" : labelOf(city, node), where: node !== undefined ? placeText(city, node) : g.file ? (g.line !== undefined ? `${g.file}:${g.line}` : g.file) : "" },
      shown: { access: gateAccessWord(g.access) },
    };
  });
  return {
    title: m("routesListTitle", { count: r.total }),
    columns: [
      { key: "route", label: m("colRoute") },
      { key: "access", label: m("colAccess") },
      { key: "stated", label: m("colStated") },
      { key: "building", label: m("colBuilding") },
      { key: "where", label: m("colWhere") },
    ],
    rows,
    ...(rows.length === 0 ? { empty: m("routesEmpty") } : {}),
  };
}
