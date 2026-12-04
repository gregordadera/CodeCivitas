/**
 * The agent's trail in the window, without DOM and without three.js: what the
 * `trail` message becomes on screen, aged on by the window's own clock.
 *
 *   trailPicture   the marks the renderers draw (`render/trail.ts`)
 *   trailAgents    the agents with their colour and what they read last (legend, panel)
 *   trailCardText  the card's line of a building: "Read by Claude 3 times, last 2 min ago (review_context)"
 *
 * Decisions:
 *
 * - **One colour per agent, kept** while the window lives, given in the order the agents are first seen, so a colour
 *   never moves to another agent while one is looked at. A restarted agent keeps the colour of its earlier run
 *   (`before`); should that run turn out to be at work after all, the later one gets a colour of its own.
 * - **The window ages footprints** with the server's clock (`view.at`): a fresh one becomes recent without a message,
 *   and one older than two hours is not drawn any more.
 * - **A building two agents read** has the colour of the one who read it last as far as the message tells, and a
 *   second colour for the other.
 */

import {
  trailAge,
  TRAIL_TRACE_SINCE,
  type TrailAge,
  type TrailAgentView,
  type TrailBuilding,
  type TrailSetupPlace,
  type TrailWire,
} from "@codecivitas/core";
import type { TrailPicture } from "../render/trail.js";
import {
  TRAIL_FLOORS_MAX,
  TRAIL_GLOW_COLOR,
  TRAIL_GLOWS_MAX,
  TRAIL_PRINTS_MAX,
  TRAIL_STALE_GREY,
} from "../render/trail.js";
import { messages } from "../i18n/i18n.js";
import { ACC_M, moreTextDe, NOM_M } from "../i18n/core/more-de.js";
import type { LegendItem } from "../ui/panels.js";

const m = messages("trail", {
  justNow: { en: "just now", de: "gerade eben" },
  seconds: { en: "{n} s ago", de: "vor {n} s" },
  minutes: { en: "{n} min ago", de: "vor {n} Min." },
  hours: { en: "{n} h ago", de: "vor {n} Std." },
  unnamed: { en: "An agent", de: "Ein Agent" },
  once: { en: "Read by {who} once, last {ago}", de: "Von {who} einmal gelesen, zuletzt {ago}" },
  times: { en: "Read by {who} {n} times, last {ago}", de: "Von {who} {n}-mal gelesen, zuletzt {ago}" },
  and: { en: " and ", de: " und " },
  tools: { en: " ({list})", de: " ({list})" },
  members: { en: { one: "Member read: {list}", other: "Members read: {list}" }, de: { one: "Gelesener Member: {list}", other: "Gelesene Member: {list}" } },
  more: { en: "{list} and {count} more", de: moreTextDe("{list} und {count} {weitere}", NOM_M) },
  // The object of "read last": the accusative.
  moreAcc: { en: "{list} and {count} more", de: moreTextDe("{list} und {count} {weitere}", ACC_M) },
  earlier: { en: "From an earlier state of the code.", de: "Aus einem früheren Stand des Codes." },
  readLast: { en: "read last {what}", de: "las zuletzt {what}" },
  askedNothing: { en: "asked last for something this city does not have", de: "fragte zuletzt nach etwas, das diese Stadt nicht hat" },
});

const p = messages("trail.panel", {
  title: { en: "Footprints", de: "Fußspuren" },
  show: { en: "Footprints in the city", de: "Fußspuren in der Stadt" },
  showHint: { en: "Draw where agents read and the light of what they are likely to read next. A setting of this window.", de: "Zeichnet, wo Agenten gelesen haben, und das Licht, wohin sie wahrscheinlich als Nächstes schauen. Eine Einstellung dieses Fensters." },
  none: { en: "No footprints yet: they appear when an agent asks its AICB about a type or member.", de: "Noch keine Fußspuren: Sie erscheinen, wenn ein Agent sein AICB nach einem Typ oder Member fragt." },
  provider: {
    en: "CodeCivitas sets the footprint folder for the AICB it starts itself. For an agent that runs its own AICB, add this to its AICB entry and restart it:",
    de: "Für das AICB, das CodeCivitas selbst startet, setzt es den Fußspur-Ordner. Für einen Agenten mit eigenem AICB trage dies in seinen AICB-Eintrag ein und starte ihn neu:",
  },
  agent: { en: "Add this to the AICB entry of your agent's MCP configuration, then restart the agent:", de: "Trage dies in den AICB-Eintrag der MCP-Konfiguration deines Agenten ein und starte den Agenten neu:" },
  guide: { en: "Set up another agent", de: "Weiteren Agenten einrichten" },
  copy: { en: "Copy", de: "Kopieren" },
  copyFor: { en: "Copy for {agent}", de: "Für {agent} kopieren" },
  copied: { en: "Snippet copied", de: "Ausschnitt kopiert" },
  "place.claude-json": { en: ".mcp.json (the AICB entry under mcpServers)", de: ".mcp.json (der AICB-Eintrag unter mcpServers)" },
  "place.claude-command": {
    en: "a terminal, to set AICB up with it (if aicb is set up already: claude mcp remove aicb first)",
    de: "ein Terminal, um AICB damit einzurichten (ist aicb schon eingerichtet: zuerst claude mcp remove aicb)",
  },
  "place.claude-trace": {
    en: "a terminal in the project folder, once AICB's entry has the folder: Claude Code's own tools (Read, Edit, Bash …) then show in the timeline. Restart Claude Code afterwards. Needs AICB {version} or later",
    de: "ein Terminal im Projektordner, sobald der AICB-Eintrag den Ordner hat: Dann zeigt die Zeitleiste auch die eigenen Werkzeuge von Claude Code (Read, Edit, Bash …). Danach Claude Code neu starten. Braucht AICB {version} oder neuer",
  },
  "place.codex-toml": {
    en: "~/.codex/config.toml, after the [mcp_servers.aicb] entry. Has that an env already: add only the last line to it (a second env stops Codex from starting)",
    de: "~/.codex/config.toml, nach dem Eintrag [mcp_servers.aicb]. Hat er schon ein env: nur die letzte Zeile dort eintragen (ein zweites env lässt Codex nicht starten)",
  },
  "place.codex-command": {
    en: "a terminal, to set AICB up with it (replaces an aicb entry made before, with its settings)",
    de: "ein Terminal, um AICB damit einzurichten (ersetzt einen früheren aicb-Eintrag samt seinen Einstellungen)",
  },
  "place.opencode-json": { en: "opencode.json (the AICB entry under mcp)", de: "opencode.json (der AICB-Eintrag unter mcp)" },
  folder: { en: "Folder", de: "Ordner" },
  keyRing: { en: "Ring at a building: an agent read it. Full and pulsing: now; solid: in the last 10 minutes; pale: in the last 2 hours.", de: "Ring um ein Gebäude: Ein Agent hat es gelesen. Kräftig und pulsierend: jetzt; deckend: in den letzten 10 Minuten; blass: in den letzten 2 Stunden." },
  keyBand: { en: "Lit band: the member that was read. Dashed and grey: an earlier state of the code.", de: "Leuchtendes Band: der gelesene Member. Gestrichelt und grau: ein früherer Stand des Codes." },
  keyLight: { en: "Warm light: what was read last, and its callers, callees, base types and injected services.", de: "Warmes Licht: zuletzt Gelesenes und dessen Aufrufer, Aufgerufene, Basistypen und injizierte Dienste." },
  legendLight: { en: "likely next", de: "wahrscheinlich als Nächstes" },
  legendStale: { en: "earlier state", de: "früherer Stand" },
  goTo: { en: "Go to what {agent} read last", de: "Zu dem, was {agent} zuletzt gelesen hat" },
});

export const trailPanelWords = () => ({
  title: p("title"),
  show: p("show"),
  showHint: p("showHint"),
  none: p("none"),
  provider: p("provider"),
  agent: p("agent"),
  guide: p("guide"),
  copy: p("copy"),
  copied: p("copied"),
  folder: p("folder"),
  keyRing: p("keyRing"),
  keyBand: p("keyBand"),
  keyLight: p("keyLight"),
  legendLight: p("legendLight"),
  legendStale: p("legendStale"),
});
export const trailCopyFor = (agent: string) => p("copyFor", { agent });
/** Where a setup snippet goes, in the window's language; a snippet without a known place keeps the server's words. */
export const trailSnippetPlace = (s: { file: string; place?: TrailSetupPlace }) =>
  s.place && TRAIL_PLACES.has(s.place) ? p(`place.${s.place}` as "place.claude-json", { version: TRAIL_TRACE_SINCE }) : s.file;
const TRAIL_PLACES: ReadonlySet<string> = new Set<TrailSetupPlace>(["claude-json", "claude-command", "claude-trace", "codex-toml", "codex-command", "opencode-json"]);
export const trailGoTo = (agent: string) => p("goTo", { agent });

/** The legend line's entries while footprints are drawn: one per agent in its colour, the light, an earlier state. */
export function trailLegend(rows: readonly TrailAgentRow[], picture: { glows: boolean; stale: boolean }): LegendItem[] {
  if (rows.length === 0) return [];
  const w = trailPanelWords();
  return [
    // An agent that only asked for things this city does not have colours nothing: it stays in the panel Agent.
    ...rows.filter((r) => r.inCity).map((r) => ({ swatch: "frame" as const, color: r.color, text: r.label })),
    ...(picture.glows ? [{ swatch: "box" as const, color: TRAIL_GLOW_COLOR, text: w.legendLight }] : []),
    ...(picture.stale ? [{ swatch: "dashed" as const, color: TRAIL_STALE_GREY, text: w.legendStale }] : []),
  ];
}

/** Agent colours: distinct from each other and from the light of the cone, and readable by day and at dusk. */
export const TRAIL_AGENT_COLORS = ["#e2672c", "#0f9fb0", "#8b55e8", "#d6327d", "#3b9e43", "#3f6fe0"] as const;

/** One colour per agent key, given in the order first seen and kept. */
export class AgentColors {
  private readonly given = new Map<string, string>();
  private handedOut = 0;

  colorOf(key: string): string {
    let color = this.given.get(key);
    if (!color) {
      color = TRAIL_AGENT_COLORS[this.handedOut++ % TRAIL_AGENT_COLORS.length]!;
      this.given.set(key, color);
    }
    return color;
  }

  /** Gives colours to new agents in an order that does not depend on who read last. */
  meet(agents: readonly Pick<TrailAgentView, "key" | "label" | "before">[]): void {
    const sorted = [...agents].sort((x, y) => x.label.localeCompare(y.label) || x.key.localeCompare(y.key));
    for (const a of sorted) {
      if (this.given.has(a.key)) continue;
      // A restarted agent: the colour of the newest earlier run this window has seen.
      const earlier = [...(a.before ?? [])].reverse().find((k) => this.given.has(k));
      if (earlier !== undefined) this.given.set(a.key, this.given.get(earlier)!);
      else this.colorOf(a.key);
    }
    // Two agents shown at once never share a colour while one is free: the one met first keeps it.
    const present = new Set(sorted.map((a) => a.key));
    const used = new Set<string>();
    for (const [key, color] of this.given) {
      if (!present.has(key)) continue;
      if (!used.has(color)) {
        used.add(color);
        continue;
      }
      const shown = new Set([...present].map((k) => this.given.get(k)));
      const free = TRAIL_AGENT_COLORS.find((c) => !shown.has(c));
      if (free !== undefined) {
        this.given.set(key, free);
        used.add(free);
      }
    }
  }
}

/** "just now", "40 s ago", "3 min ago" in the window's language (as core's `trailAgo` counts). */
export function agoWords(last: number, now: number): string {
  const s = Math.max(0, Math.round((now - last) / 1000));
  if (s < 10) return m("justNow");
  if (s < 60) return m("seconds", { n: s });
  const min = Math.round(s / 60);
  if (min < 60) return m("minutes", { n: min });
  return m("hours", { n: Math.round(min / 60) });
}

const drawn = (age: TrailAge): age is Exclude<TrailAge, "old"> => age !== "old";

export interface TrailAgentRow {
  key: string;
  label: string;
  color: string;
  age: Exclude<TrailAge, "old">;
  /** "read last Mix, Validate · review_context · 12 s ago" */
  text: string;
  /** A symbol of the last call to go to, or null. */
  target: string | null;
  /** The agent has a footprint on a building of this city: only then does the legend name its colour. */
  inCity: boolean;
}

/** The label of an agent: its name, "Claude #2", or "An agent" in the window's language. */
function labelOf(a: TrailAgentView): string {
  return a.client === undefined ? a.label.replace(/^An agent/, m("unnamed")) : a.label;
}

const NAMES_SHOWN = 3;

function listed(names: readonly string[], key: "more" | "moreAcc" = "more"): string {
  const shown = names.slice(0, NAMES_SHOWN).join(", ");
  return names.length > NAMES_SHOWN ? m(key, { list: shown, count: names.length - NAMES_SHOWN }) : shown;
}

/** The agents with footprints that are not old at `now`, newest first. `nameOf` names types the message does not. */
export function trailAgents(wire: TrailWire | null, now: number, colors: AgentColors, nameOf: (id: string) => string): TrailAgentRow[] {
  if (!wire) return [];
  colors.meet(wire.view.agents);
  const out: TrailAgentRow[] = [];
  for (const a of wire.view.agents) {
    const age = trailAge(a.last, now);
    if (!drawn(age)) continue;
    const what = a.lastRead.length > 0 ? m("readLast", { what: listed(a.lastRead.map((id) => wire.names[id] ?? nameOf(id)), "moreAcc") }) : m("askedNothing");
    out.push({ key: a.key, label: labelOf(a), color: colors.colorOf(a.key), age, text: [what, a.lastTool, agoWords(a.last, now)].filter(Boolean).join(" · "), target: a.lastRead[0] ?? null, inCity: wire.view.buildings.some((b) => b.agents.includes(a.key)) });
  }
  return out;
}

/** The colours of a building's footprint: of the agent that read it last as far as the message tells, then another. */
function colorsOf(b: TrailBuilding, wire: TrailWire, colors: AgentColors): [string, string | undefined] {
  const last = wire.view.agents.find((a) => b.agents.includes(a.key) && a.lastRead.some((id) => id === b.type || b.floors.some((f) => f.member === id)));
  const keys = last ? [last.key, ...b.agents.filter((k) => k !== last.key)] : b.agents;
  return [colors.colorOf(keys[0] ?? ""), keys[1] !== undefined ? colors.colorOf(keys[1]) : undefined];
}

/**
 * What the renderers draw at `now`, or null without anything. `indexOf` gives a building's node; `shares` a member's
 * place in its building, when the window knows better than the message (the floors of the opened building).
 */
export function trailPicture(
  wire: TrailWire | null,
  now: number,
  colors: AgentColors,
  indexOf: (id: string) => number | undefined,
  shares?: (member: string) => [number, number] | undefined,
): TrailPicture | null {
  if (!wire) return null;
  colors.meet(wire.view.agents);
  const picture: TrailPicture = { prints: [], floors: [], glows: [] };
  for (const b of wire.view.buildings) {
    const age = trailAge(b.last, now);
    const node = indexOf(b.type);
    if (!drawn(age) || node === undefined) continue;
    const [color, color2] = colorsOf(b, wire, colors);
    if (picture.prints.length < TRAIL_PRINTS_MAX) picture.prints.push({ node, color, ...(color2 ? { color2 } : {}), age, stale: b.earlier === true });
    for (const f of b.floors) {
      const floorAge = trailAge(f.last, now);
      const share = shares?.(f.member) ?? wire.floors[f.member];
      if (!drawn(floorAge) || !share || picture.floors.length >= TRAIL_FLOORS_MAX) continue;
      picture.floors.push({ node, from: share[0], to: share[1], color, age: floorAge, stale: f.earlier === true });
    }
  }
  // The cone is of what was read fresh or recently: once nothing is, it goes out without a message.
  const lit = wire.view.buildings.some((b) => ["fresh", "recent"].includes(trailAge(b.last, now)));
  if (lit) {
    // The cone names the seed its light came from (a type or a member that was read); a ray needs its building.
    const seeds = new Map<string, number | undefined>();
    const buildingOf = (seed: string): number | undefined => {
      if (!seeds.has(seed)) {
        const type =
          wire.cone.buildings.find((b) => b.distance === 0 && b.from === seed)?.type ?? wire.view.buildings.find((b) => b.type === seed || b.floors.some((f) => f.member === seed))?.type;
        seeds.set(seed, indexOf(type ?? seed));
      }
      return seeds.get(seed);
    };
    for (const g of wire.cone.buildings) {
      const node = indexOf(g.type);
      if (node === undefined || picture.glows.length >= TRAIL_GLOWS_MAX) continue;
      const from = g.distance > 0 && typeof g.from === "string" ? buildingOf(g.from) : undefined;
      picture.glows.push({ node, distance: g.distance, ...(from !== undefined && from !== node ? { from } : {}) });
    }
  }
  return picture.prints.length + picture.glows.length > 0 ? picture : null;
}

export interface TrailCardText {
  text: string;
  members: string | null;
  earlier: string | null;
  color: string;
}

/** The card's lines of a building, or null without footprints that are not old. */
export function trailCardText(wire: TrailWire | null, type: string, now: number, colors: AgentColors): TrailCardText | null {
  const b = wire?.view.buildings.find((x) => x.type === type);
  if (!wire || !b || !drawn(trailAge(b.last, now))) return null;
  colors.meet(wire.view.agents);
  const labels = new Map(wire.view.agents.map((a) => [a.key, labelOf(a)] as const));
  const who = b.agents.map((k) => labels.get(k)).filter((x): x is string => x !== undefined);
  const values = { who: who.length > 0 ? who.join(m("and")) : m("unnamed"), ago: agoWords(b.last, now), n: b.count };
  let text = b.count === 1 ? m("once", values) : m("times", values);
  const tools = wire.tools[type];
  if (tools && tools.length > 0) text += m("tools", { list: tools.join(", ") });
  const names = b.floors.map((f) => (wire.names[f.member] ?? f.member).split(".").pop()!);
  return {
    text: `${text}.`,
    members: names.length > 0 ? m("members", { count: names.length, list: listed(names) }) : null,
    earlier: b.earlier ? m("earlier") : null,
    color: colorsOf(b, wire, colors)[0],
  };
}
