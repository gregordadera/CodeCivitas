/**
 * The agent's timeline in the window, without DOM: what the `timeline` message becomes in the panel Agent.
 *
 *   timelinePanel   what runs now (one block per agent), the history below it (newest first), the agents and sources
 *                   to filter by, and one honest line about what the timeline cannot show yet and what would bring it
 *   durationWords   "62 ms", "4.9 s", "2 min 5 s"
 *   airportCalls    the calls the airport shows as small aircraft: what runs, and what ended a moment ago
 *
 * Decisions:
 *
 * - **Newest first.** The panel holds more than the timeline; what just happened stands at its top, under what runs.
 *   Each row says its time of day, so the order is read at a glance either way.
 * - **A running call counts on in the window** from its start (by the server's clock, `at`): the server sends no
 *   message per second. Its state (running or not) is the server's.
 * - **Colours are the footprints' colours**: a lane whose AICB has footprints gets that agent's colour.
 * - Nothing is invented: a call from a footprint has no duration and no start; a call without end says so.
 */

import {
  TRAIL_TRACE_SINCE,
  TRAIL_TRACE_COMMAND,
  type TimelineEntry,
  type TimelineLane,
  type TimelineSource,
  type TimelineState,
  type TimelineWire,
} from "@codecivitas/core";
import { formatClock, formatDateTime, formatDecimal, messages } from "../i18n/i18n.js";
import type { AgentCall } from "../render/airport.js";
import type { AgentColors } from "./trail.js";

const m = messages("timeline", {
  title: { en: "Timeline", de: "Zeitleiste" },
  runningNow: { en: "Running now", de: "Läuft gerade" },
  history: { en: "What happened", de: "Verlauf" },
  nothingRuns: { en: "No call is running.", de: "Gerade läuft kein Aufruf." },
  empty: { en: "No calls yet: they appear when an agent works with AICB or with its own tools.", de: "Noch keine Aufrufe: Sie erscheinen, wenn ein Agent mit AICB oder mit seinen eigenen Werkzeugen arbeitet." },
  emptyFiltered: { en: "No call matches the filter.", de: "Kein Aufruf passt zum Filter." },
  allAgents: { en: "All agents", de: "Alle Agenten" },
  allSources: { en: "All calls", de: "Alle Aufrufe" },
  sourceAicb: { en: "aicb", de: "aicb" },
  sourceAgent: { en: "Agent tools", de: "Agent-Werkzeuge" },
  filterAgent: { en: "Show the calls of", de: "Zeige die Aufrufe von" },
  filterSource: { en: "Show which calls", de: "Zeige welche Aufrufe" },
  unnamed: { en: "An agent", de: "Ein Agent" },
  subagent: { en: "subagent", de: "Subagent" },
  running: { en: "running for {time}", de: "läuft seit {time}" },
  failed: { en: "failed", de: "fehlgeschlagen" },
  noEnd: { en: "no end written", de: "ohne Ende" },
  refused: { en: "refused", de: "abgelehnt" },
  refusedOrBlocked: { en: "refused or blocked", de: "abgelehnt oder blockiert" },
  refusedHint: {
    en: "Refused before it ran (auto mode): the tool never ran. It is no error.",
    de: "Abgelehnt, bevor es lief (Auto-Modus): Das Werkzeug lief nie. Ein Fehler ist es nicht.",
  },
  refusedTurnHint: {
    en: "The agent ended its turn without an end of this tool: it was refused or blocked (by the user, a rule or a hook). It is no error.",
    de: "Der Agent beendete seine Runde ohne ein Ende dieses Werkzeugs: Es wurde abgelehnt oder blockiert (vom Nutzer, einer Regel oder einem Hook). Ein Fehler ist es nicht.",
  },
  noEndAicb: {
    en: "No end was written for this call: its AICB process ended before it.",
    de: "Für diesen Aufruf wurde kein Ende geschrieben: Sein AICB-Prozess endete vorher.",
  },
  noEndAgent: {
    en: "No end was written for this tool: it was refused, blocked by a hook or cancelled, or it ran longer than a tool is shown running. It is no error.",
    de: "Für dieses Werkzeug wurde kein Ende geschrieben: Es wurde abgelehnt, von einem Hook blockiert oder abgebrochen, oder es lief länger, als ein Werkzeug als laufend gilt. Ein Fehler ist es nicht.",
  },
  footprint: { en: "end only (footprint)", de: "nur Ende (Fußspur)" },
  footprintHint: { en: "From a footprint: only when it ended is known, not how long it took.", de: "Aus einer Fußspur: Bekannt ist nur, wann er endete, nicht wie lange er dauerte." },
  ms: { en: "{n} ms", de: "{n} ms" },
  seconds: { en: "{n} s", de: "{n} s" },
  minutes: { en: "{m} min {s} s", de: "{m} Min. {s} s" },
  hours: { en: "{h} h {m} min", de: "{h} Std. {m} Min." },
  more: { en: "{list} and {count} more", de: "{list} und {count} weitere" },
  asked: { en: "asked for {list}", de: "fragte nach {list}" },
  notThere: { en: "not found: {list}", de: "nicht gefunden: {list}" },
  earlier: { en: "(earlier state)", de: "(früherer Stand)" },
  inFile: { en: "{path} ({type})", de: "{path} ({type})" },
  inFileMore: { en: "{path} ({type} and {count} more)", de: "{path} ({type} und {count} weitere)" },
  goTo: { en: "Go to {what}", de: "Gehe zu {what}" },
  noTarget: { en: "Not a building of this city", de: "Kein Gebäude dieser Stadt" },
  started: { en: "Started {when}", de: "Begonnen {when}" },
  ended: { en: "ended {when}", de: "beendet {when}" },
  showMore: { en: "Show {count} more", de: "{count} weitere zeigen" },
  notSent: {
    en: { one: "One earlier call is not listed here (the newest {shown} are).", other: "{count} earlier calls are not listed here (the newest {shown} are)." },
    de: { one: "Ein früherer Aufruf steht hier nicht (die neuesten {shown} schon).", other: "{count} frühere Aufrufe stehen hier nicht (die neuesten {shown} schon)." },
  },
  reach: { en: "Reaches back {hours} h.", de: "Reicht {hours} Std. zurück." },
  // What is missing, and what would bring it: one line.
  onlyFootprints: {
    en: "Only footprints so far: when aicb calls that named a symbol ended. Durations, running calls and all other calls come with AICB {version} or later; Read, Edit, Bash … of Claude Code with its hook ({command} in the project folder).",
    de: "Bisher nur Fußspuren: wann aicb-Aufrufe mit einem Symbol endeten. Dauer, laufende und alle anderen Aufrufe kommen mit AICB {version} oder neuer; Read, Edit, Bash … von Claude Code mit dessen Hook ({command} im Projektordner).",
  },
  noHook: {
    en: "The agent's own tools (Read, Edit, Bash …) are missing: they come with AICB's hook for Claude Code ({command} in the project folder, then restart Claude Code). Codex and OpenCode have none yet.",
    de: "Die eigenen Werkzeuge des Agenten (Read, Edit, Bash …) fehlen: Sie kommen mit dem Hook von AICB für Claude Code ({command} im Projektordner, danach Claude Code neu starten). Codex und OpenCode haben noch keinen.",
  },
  someFootprints: {
    en: "Some aicb calls come from footprints only (an AICB older than {version}): no duration, and only calls that named a symbol.",
    de: "Manche aicb-Aufrufe stammen nur aus Fußspuren (ein AICB älter als {version}): ohne Dauer und nur Aufrufe mit einem Symbol.",
  },
});

/** Rows of the history the panel shows at first, and more with each "Show more". */
export const TIMELINE_ROWS_SHOWN = 40;

/** The texts the panel needs besides the rows. */
export const timelineWords = () => ({
  title: m("title"),
  runningNow: m("runningNow"),
  history: m("history"),
  nothingRuns: m("nothingRuns"),
  allAgents: m("allAgents"),
  allSources: m("allSources"),
  sourceAicb: m("sourceAicb"),
  sourceAgent: m("sourceAgent"),
  filterAgent: m("filterAgent"),
  filterSource: m("filterSource"),
});
export const timelineShowMore = (count: number) => m("showMore", { count });
export const timelineRunning = (ms: number) => m("running", { time: durationWords(ms) });

/** A duration for people: "62 ms", "4.9 s", "42 s", "2 min 5 s", "1 h 3 min". */
export function durationWords(ms: number): string {
  const v = Math.max(0, Math.round(ms));
  if (v < 1000) return m("ms", { n: v });
  if (v < 10_000) return m("seconds", { n: formatDecimal(Math.floor(v / 100) / 10, 1) });
  const s = Math.floor(v / 1000);
  if (s < 60) return m("seconds", { n: s });
  if (s < 3600) return m("minutes", { m: Math.floor(s / 60), s: s % 60 });
  return m("hours", { h: Math.floor(s / 3600), m: Math.floor((s % 3600) / 60) });
}

export interface TimelineFilter {
  /** A lane's key, or null for all. */
  lane: string | null;
  source: TimelineSource | null;
}

export interface TimelineRow {
  id: string;
  lane: string;
  /** "Claude", "Codex #2"; with "subagent" for a subagent's call. */
  who: string;
  color: string;
  source: TimelineSource;
  /** The time of day the call began (else ended), with seconds. */
  clock: string;
  tool: string;
  /** What it read, asked, changed, searched or ran; "" when the call names nothing. */
  what: string;
  /** A model ID (type or member) to go to, or null. */
  target: string | null;
  /** The tooltip: when, what in full, and why a state is what it is. */
  hint: string;
  state: TimelineState;
  /** "failed", "no end written", "end only (footprint)"; "" when done. */
  stateText: string;
  /** "62 ms" for a call with an end; null while it runs or when nobody measured it. */
  duration: string | null;
  /** For a running call: its start by the window's clock, to count on from. */
  since: number | null;
}

export interface TimelineLaneChoice {
  key: string;
  label: string;
  color: string;
}

export interface TimelinePanel {
  running: TimelineRow[];
  /** The history, filtered, newest first; running calls stand above it, not in it. */
  rows: TimelineRow[];
  lanes: TimelineLaneChoice[];
  /** Whether the timeline has calls of both sources (a filter by source only then). */
  sources: TimelineSource[];
  /** What the timeline cannot show yet and what would bring it; null when it shows everything it may. */
  note: string | null;
  /** Calls not sent (only the newest are), as a sentence; null when all are here. */
  notSent: string | null;
  /** How far it reaches back. */
  reach: string;
  /** Nothing to show (with or without filter). */
  empty: string | null;
}

const NAMES_SHOWN = 3;

function listed(names: readonly string[], more = 0): string {
  const shown = names.slice(0, NAMES_SHOWN).join(", ");
  const rest = names.length - Math.min(names.length, NAMES_SHOWN) + more;
  return rest > 0 ? m("more", { list: shown, count: rest }) : shown;
}

const laneLabel = (l: TimelineLane): string => (l.unnamed ? l.label.replace(/^An agent/, m("unnamed")) : l.label);

/**
 * A call that ended at most this long ago still counts for the airport. The timeline comes with every change, so a
 * call that began and ended between two messages is first seen as ended: it still brings its aircraft. Longer ago
 * is history, and the airport shows what happens now.
 */
export const AIRPORT_RECENT_MS = 10_000;

/**
 * The tool calls the airport shows (`CityRenderer.setAgentCalls`): every call that runs, and those that ended a
 * moment before the timeline was written. A call that was refused never ran, and one without an end has no time: both
 * are left out. An agent and each of its subagents count as one caller each, so their calls arrive apart.
 */
export function airportCalls(wire: TimelineWire | null, recentMs: number = AIRPORT_RECENT_MS): AgentCall[] {
  if (!wire) return [];
  const lanes = new Map(wire.lanes.map((l) => [l.key, l] as const));
  const calls: AgentCall[] = [];
  for (const e of wire.entries) {
    const running = e.state === "running";
    if (!running && (e.state === "refused" || e.state === "noEnd" || e.end === undefined || wire.at - e.end > recentMs)) continue;
    const lane = lanes.get(e.lane);
    const who = lane ? laneLabel(lane) : m("unnamed");
    calls.push({ id: e.id, agent: e.subagent ? `${e.lane}\u0000${e.subagent}` : e.lane, name: e.subagent ? `${who} · ${e.subagent}` : who, running });
  }
  return calls;
}

/** What one call was about, in words, and the place to go to. */
function whatOf(e: TimelineEntry, names: Record<string, string>, nameOf: (id: string) => string): { what: string; target: string | null } {
  const name = (id: string) => names[id] ?? nameOf(id);
  const parts: string[] = [];
  let target: string | null = null;
  if (e.ids && e.ids.length > 0) {
    parts.push(listed(e.ids.map(name), e.idsMore ?? 0));
    target = e.ids[0]!;
  } else if (e.asked && e.asked.length > 0) {
    parts.push(e.notThere ? m("notThere", { list: listed(e.asked) }) : m("asked", { list: listed(e.asked) }));
  }
  if (e.earlier) parts.push(m("earlier"));
  if (e.paths && e.paths.length > 0) {
    const shown = e.paths.map((p) => (p.type === undefined ? p.text : p.types ? m("inFileMore", { path: p.text, type: name(p.type), count: p.types }) : m("inFile", { path: p.text, type: name(p.type) })));
    parts.push(listed(shown, e.pathsMore ?? 0));
    target ??= e.paths.find((p) => p.type !== undefined)?.type ?? null;
  }
  if (e.detail) parts.push(e.paths && e.paths.length > 0 ? `“${e.detail}”` : e.detail);
  return { what: parts.join(" · "), target };
}

/**
 * The panel at `now` (the server's clock, as the window keeps it). `nameOf` names IDs the message does not; `toLocal`
 * turns a time of the server's clock into the window's (for the time of day shown).
 */
export function timelinePanel(
  wire: TimelineWire | null,
  now: number,
  filter: TimelineFilter,
  colors: AgentColors,
  nameOf: (id: string) => string,
  toLocal: (serverTime: number) => number = (t) => t,
): TimelinePanel | null {
  if (!wire) return null;
  const lanes = new Map(wire.lanes.map((l) => [l.key, l] as const));
  const colorOf = (l: TimelineLane | undefined, key: string) => colors.colorOf(l?.trailKey ?? key);
  const running: TimelineRow[] = [];
  const rows: TimelineRow[] = [];
  const sources = new Set<TimelineSource>();
  for (const e of wire.entries) {
    sources.add(e.source);
    if (filter.lane !== null && e.lane !== filter.lane) continue;
    if (filter.source !== null && e.source !== filter.source) continue;
    const lane = lanes.get(e.lane);
    const who = lane ? laneLabel(lane) : m("unnamed");
    const at = e.start ?? e.end ?? wire.at;
    const { what, target } = whatOf(e, wire.names, nameOf);
    const stateText =
      e.state === "failed" ? m("failed") : e.state === "refused" ? m(e.turnEnd ? "refusedOrBlocked" : "refused") : e.state === "noEnd" ? m("noEnd") : e.footprint ? m("footprint") : "";
    const duration = e.ms !== undefined && e.state !== "running" ? durationWords(e.ms) : null;
    const hints = [
      e.start !== undefined ? m("started", { when: formatDateTime(toLocal(e.start)) }) + (e.end !== undefined ? `, ${m("ended", { when: formatClock(toLocal(e.end)) })}` : "") : formatDateTime(toLocal(at)),
      what,
      e.state === "noEnd"
        ? m(e.source === "agent" ? "noEndAgent" : "noEndAicb")
        : e.state === "refused"
          ? m(e.turnEnd ? "refusedTurnHint" : "refusedHint")
          : e.footprint
            ? m("footprintHint")
            : "",
      target ? m("goTo", { what: wire.names[target] ?? nameOf(target) }) : what ? m("noTarget") : "",
    ].filter(Boolean);
    const row: TimelineRow = {
      id: e.id,
      lane: e.lane,
      who: e.subagent ? `${who} · ${m("subagent")}` : who,
      color: colorOf(lane, e.lane),
      source: e.source,
      clock: formatClock(toLocal(at)),
      tool: e.tool,
      what,
      target,
      hint: hints.join("\n"),
      state: e.state,
      stateText,
      duration,
      since: e.state === "running" && e.start !== undefined ? toLocal(e.start) : null,
    };
    if (e.state === "running") running.push(row);
    else rows.push(row);
  }
  // The longest running first: it is the one to look at.
  running.sort((a, b) => (a.since ?? 0) - (b.since ?? 0));
  const has = wire.has;
  const words = { version: TRAIL_TRACE_SINCE, command: TRAIL_TRACE_COMMAND };
  const some = has.aicbEvents || has.agentEvents || has.footprints;
  const note = !some
    ? null
    : !has.aicbEvents && !has.agentEvents
      ? m("onlyFootprints", words)
      : !has.agentEvents
        ? m("noHook", words)
        : has.footprints
          ? m("someFootprints", words)
          : null;
  const filtered = filter.lane !== null || filter.source !== null;
  return {
    running,
    rows,
    lanes: wire.lanes.map((l) => ({ key: l.key, label: laneLabel(l), color: colorOf(l, l.key) })),
    sources: [...sources].sort(),
    note,
    notSent: wire.more ? m("notSent", { count: wire.more, shown: wire.entries.length }) : null,
    reach: m("reach", { hours: Math.round(wire.horizonMs / 3_600_000) }),
    empty: running.length + rows.length > 0 ? null : filtered && wire.entries.length > 0 ? m("emptyFiltered") : m("empty"),
  };
}
