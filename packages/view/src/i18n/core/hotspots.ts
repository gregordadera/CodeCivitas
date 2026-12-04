/**
 * Words of the lens Hotspots and of the Git history in the language of the window. Core writes them in English
 * (`lens-hotspots.ts`: `CHURN_WORDS`, `churnStateText`, `churnWindowText` …), the words `look` and the agent read;
 * the window says the same in German, built from the same structured input. A test fails when core adds a change
 * tier without a German word here.
 */

import {
  CHURN_BOUNDS,
  CHURN_WORDS,
  churnCountsText,
  churnDayText,
  churnLegend,
  churnRangeText,
  churnStateText,
  churnThinText,
  churnWindowText,
  gitRefusalText,
  hotspotLegend,
  hotspotRangeText,
  hotspotScaleText,
  THIN_COMMITS,
  type ChurnInfo,
  type ChurnRating,
  type GitRefusal,
  type HotspotLegendRow,
  type HotspotRating,
} from "@codecivitas/core";
import { localTable, locale } from "../i18n.js";
import { formatNumber } from "../../ui/number.js";
import { english, englishTable } from "./english.js";
import { COMPLEXITY_METRIC_TEXT_L, TIER_WORDS_L, tierRange } from "./lens-complexity.js";

const fmt = formatNumber;
const de = () => locale() === "de";
/** "1 Commit", "3 Commits": a count with its noun in German. */
const count = (n: number, one: string, other: string) => `${fmt(n)} ${n === 1 ? one : other}`;

/** German words of the change tiers, lowest first ("rarely" … "very often"). */
export const CHURN_WORDS_DE = ["selten", "ab und zu", "regelmäßig", "oft", "sehr oft"] as const satisfies { length: (typeof CHURN_WORDS)["length"] };

/** The change tier words of the window: `CHURN_WORDS_L[t]`. */
export const CHURN_WORDS_L: Readonly<Record<number, string>> = localTable<number, string>(() => ({ ...churnWords() }));

/** The change tier words of the window as a list, lowest first. */
export function churnWords(): readonly string[] {
  return de() ? CHURN_WORDS_DE : englishTable<readonly string[]>(CHURN_WORDS);
}

/** "0–1", "2–4", "25 or more" / "25 oder mehr", as core's `churnRangeText`. */
export function churnRange(t: number): string {
  if (!de()) return english(churnRangeText(t));
  if (t === 0) return `0–${CHURN_BOUNDS[0] - 1}`;
  return tierRange(CHURN_BOUNDS, t);
}

/** A day of the columns: "2026-11-20" in English (as core), "20.11.2026" in German; "" for 0. */
export function churnDay(d: number): string {
  const iso = churnDayText(d);
  return de() ? isoDay(iso) : iso;
}

/** "2026-11-20…" → "20.11.2026"; anything else as it is. */
function isoDay(iso: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso);
  return m ? `${m[3]}.${m[2]}.${m[1]}` : iso;
}

/** "complexity 25+ and 10+ changes" / "Komplexität 25+ und 10+ Änderungen", as core's `hotspotRangeText`. */
export function hotspotRange(r: HotspotRating, t: number): string {
  if (!de()) return english(hotspotRangeText(r, t));
  const short = COMPLEXITY_METRIC_TEXT_L[r.metric].short;
  if (t === 0) return `${short} < ${fmt(r.complexity.bounds[0]!)} oder weniger als ${CHURN_BOUNDS[0]} Änderungen`;
  return `${short} ${fmt(r.complexity.bounds[t - 1]!)}+ und ${CHURN_BOUNDS[t - 1]}+ Änderungen`;
}

/** Core's legend of the lens with labels and ranges in the language of the window. */
export function hotspotLegendL(r: HotspotRating): HotspotLegendRow[] {
  const rows = hotspotLegend(r);
  return rows.map((row) => {
    if (row.kind === "tier") return { ...row, label: TIER_WORDS_L[row.tier]!, range: hotspotRange(r, row.tier) };
    if (!de()) return { ...row, label: english(row.label) };
    const label = row.kind === "unknownHistory" ? "Verlauf nicht bekannt" : row.kind === "unknownComplexity" ? `${COMPLEXITY_METRIC_TEXT_L[r.metric].short} nicht bekannt` : "generiert, nicht bewertet";
    return { ...row, label };
  });
}

/** Core's legend of the changes alone with labels and ranges in the language of the window. */
export function churnLegendL(r: ChurnRating): ReturnType<typeof churnLegend> {
  return churnLegend(r).map((row) =>
    row.kind === "tier" ? { ...row, label: CHURN_WORDS_L[row.tier]!, range: churnRange(row.tier) } : { ...row, label: de() ? "nicht bekannt" : english(row.label) },
  );
}

/** "12 months" / "12 Monate", "9 days" / "9 Tage", as core's span of a window. */
function spanDe(days: number, dative: boolean): string {
  if (days === 365 || days === 366) return dative ? "12 Monaten" : "12 Monate";
  if (days % 30 === 0 && days >= 60) return `${fmt(days / 30)} ${dative ? "Monaten" : "Monate"}`;
  return count(days, "Tag", dative ? "Tagen" : "Tage");
}

function daysBetween(a: string, b: string): number {
  return Math.max(1, Math.round((Date.parse(b) - Date.parse(a)) / 86_400_000));
}

/** German window: "die 12 Monate vor dem letzten Commit (a1b2c3d, 27.11.2026)", or in the dative after "in". */
function windowDe(info: ChurnInfo, dative: boolean): string {
  const head = `dem letzten Commit (${info.head ?? "?"}, ${info.headAt ? isoDay(info.headAt) : "?"})`;
  const shorter = info.oldest && info.from && info.headAt && Date.parse(info.oldest) > Date.parse(info.from) + Math.max(1, info.windowDays / 20) * 86_400_000;
  const days = shorter ? daysBetween(info.oldest!, info.headAt!) : info.windowDays;
  const span = spanDe(days, dative);
  const one = !shorter ? false : days === 1 && !(days % 30 === 0 && days >= 60);
  const article = dative ? (one ? "dem" : "den") : one ? "der" : "die";
  const body = shorter ? `${article} ${span} Verlauf` : `${article} ${span}`;
  return `${body} vor ${head}${info.shallow ? " – das Repository ist ein flacher Klon, der Verlauf endet früh" : ""}`;
}

/** The window in words, as core's `churnWindowText`: "the 12 months before the last commit (…)". */
export function churnWindow(info: ChurnInfo): string {
  return de() ? windowDe(info, false) : english(churnWindowText(info));
}

/**
 * The window as it stands after "in": English as core writes it, German in the dative ("in den 12 Monaten vor dem
 * letzten Commit").
 */
export function churnWindowIn(info: ChurnInfo): string {
  return de() ? windowDe(info, true) : english(churnWindowText(info));
}

/** Why Git is not used, as core's `gitRefusalText`; without a full stop. */
export function gitRefusal(r: GitRefusal | undefined): string {
  if (!de()) return english(gitRefusalText(r));
  const setting = r?.setting ?? "?";
  if (r?.kind === "network")
    return `Git wird hier nicht benutzt: Die eigenen Dateien des Repositorys nennen einen Netzwerkpfad, den Git lesen würde (${setting}), und Git würde sich dort mit deinen Anmeldedaten verbinden; öffne eine lokale Kopie der Solution, um hier Git zu nutzen`;
  if (r?.kind === "unreadable") return `Git wird hier nicht benutzt: Die eigene Konfiguration des Repositorys lässt sich nicht prüfen (${setting}: unlesbar, zu groß oder nicht so, wie Git sie schreibt)`;
  return `Git wird hier nicht benutzt: Die eigene Konfiguration des Repositorys nennt ein Programm, das Git starten könnte (${setting}); wenn du ihm vertraust, verschiebe die Einstellung in deine globale Git-Konfiguration oder entferne sie und öffne die Solution dann neu`;
}

/** The sentence for a history that is not there, as core's `churnStateText`; null when it is ready. */
export function churnState(info: ChurnInfo): string | null {
  if (!de()) {
    const text = churnStateText(info);
    return text === null ? null : english(text);
  }
  if (info.state === "ready") return null;
  if (info.state === "pending") return "Der Verlauf der Quellen wird aus Git gelesen; die Änderungen folgen gleich.";
  switch (info.reason) {
    case "off":
      return "Kein Verlauf: Der Server verfolgt die Quellen dieser Solution nicht.";
    case "no-solution":
      return "Kein Verlauf: Das Modell nennt kein Verzeichnis der Solution, darum lassen sich ihre Dateien nicht in Git nachschlagen.";
    case "no-git":
      return "Kein Verlauf: Git wurde nicht gefunden (nicht installiert oder nicht im PATH); die Linse braucht die Commits der Dateien.";
    case "no-repository":
      return "Kein Verlauf: Die Solution liegt in keinem Git-Repository; die Linse braucht die Commits ihrer Dateien.";
    case "no-commit":
      return "Kein Verlauf: Das Repository hat noch keinen Commit.";
    case "failed":
      return "Kein Verlauf: Git konnte den Verlauf dieses Repositorys nicht lesen.";
    case "refused":
      return `Kein Verlauf: ${gitRefusal(info.refused)}.`;
    default:
      return "Kein Verlauf.";
  }
}

/** How the commits were counted, as core's `churnCountsText`. */
export function churnCounts(info: ChurnInfo): string {
  if (!de()) return english(churnCountsText(info));
  const parts = [`${count(info.counted, "Commit", "Commits")} gezählt`];
  if (info.sweeping > 0)
    parts.push(
      `${count(info.sweeping, "Massen-Commit", "Massen-Commits")} nicht gezählt (der erste Commit oder ${fmt(info.sweepFrom)} oder mehr Quelldateien auf einmal: ein Import, ein Formatierungslauf, ein umbenannter Namespace)`,
    );
  if (info.moves > 0) parts.push(info.moves === 1 ? "1 Commit, der nur Dateien verschob, verfolgt, nicht gezählt" : `${fmt(info.moves)} Commits, die nur Dateien verschoben, verfolgt, nicht gezählt`);
  if (info.limited === "commits") parts.push(`nur die neuesten ${fmt(info.maxCommits)} Commits gelesen`);
  if (info.limited === "time") parts.push(`nur die neuesten ${fmt(info.commits)} Commits gelesen (Zeitlimit)`);
  return parts.join("; ");
}

/** A thin history in words, as core's `churnThinText`; null otherwise. */
export function churnThin(info: ChurnInfo): string | null {
  if (!de()) {
    const text = churnThinText(info);
    return text === null ? null : english(text);
  }
  if (info.state !== "ready" || info.counted >= THIN_COMMITS) return null;
  return info.counted === 0
    ? "Kein Commit im Zeitraum zählt (nur Massen-Commits oder gar keine): Jedes Gebäude erscheint als selten geändert; die Linse sagt etwas, sobald der Verlauf wächst."
    : `Wenig Verlauf: ${count(info.counted, "gezählter Commit", "gezählte Commits")}; die Stufen der Änderungen sagen noch wenig.`;
}

/** The scale of both axes in words, as core's `hotspotScaleText`. */
export function hotspotScale(r: HotspotRating): string {
  if (!de()) return english(hotspotScaleText(r));
  const c = r.complexity;
  const bounds = c.bounds.map(fmt).join("/");
  const scale = c.scale === "relative" ? `relativ zu dieser Solution: ${bounds}` : `feste Skala ${bounds}`;
  return `die niedrigere aus der Stufe für ${COMPLEXITY_METRIC_TEXT_L[r.metric].short} (${scale}) und der Stufe für Änderungen (${CHURN_BOUNDS.join("/")} Änderungen)`;
}

