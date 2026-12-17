/**
 * The panel of the agent: the question for the chat, the agent's suggestion and marks, orders and proposals, its
 * footprints and the timeline of its calls.
 *
 * It is one part of `startWindow` (`../window.ts`), run once in the order of the page; what it shares with the other
 * parts goes through the context (`context.ts`).
 */

import { shortNameOfId } from "@codecivitas/core";
import { trailCopyFor, trailGoTo, trailPanelWords, trailSnippetPlace, type TrailAgentRow } from "../trail.js";
import {
  TIMELINE_ROWS_SHOWN,
  timelineRunning,
  timelineShowMore,
  timelineWords,
  type TimelineFilter,
  type TimelineRow,
} from "../timeline.js";
import { button, h } from "../../ui/dom.js";
import { localRows, NOTE_KIND_NAMES, orderRows } from "../notes.js";
import { roomLine } from "../proposal-city.js";
import { proposalRows } from "../proposals.js";
import { orderSentence } from "../../i18n/core/orders.js";
import { w } from "../window-text.js";
import { share, type WindowContext } from "./context.js";

/** "0": the footprints of the agents are not drawn in the city. */
const FOOTPRINTS_COOKIE = "codecivitas_footprints";

export function setupAgentPanel(ctx: WindowContext): void {
  const {
    doc, prefs, bridge, lacks, app, panelOpen, go, askLabel, agentName, questionText, ask, goTo, copySentence, copyText,
    ghosts, frameProposal, proposalButtons, proposalCheck, bodies, rebuild, section, item, para, sentenceBox, radios,
  } = ctx;
  share(ctx, {
    get suggestionText() { return suggestionText; },
    set suggestionText(value) { suggestionText = value; },
    get renderAgent() { return renderAgent; },
  });

  let suggestionText: string | null = null;
  /** The filter of the timeline in the panel of the agent, and how many rows of its history it shows. */
  let timelineFilter: TimelineFilter = { lane: null, source: null };
  let timelineShown = TIMELINE_ROWS_SHOWN;
  const renderAgent = () => {
    const who = agentName();
    const question = questionText();
    const proposalKey = app.proposals.list.map((p) => `${p.id}:${p.state}:${p.changedAt}:${p.current}:${p.order?.read}:${p.placing ?? ""}:${p.ground?.roomTotal ?? 0}`).join(",");
    const trails = app.trailAgentRows;
    const setup = app.trailSetup;
    const timelineKey = `${app.timelineVersion}|${timelineFilter.lane ?? ""}|${timelineFilter.source ?? ""}|${timelineShown}`;
    const key = `${app.live.version}|${app.trailVersion}|${trails.map((r) => r.text).join(";")}|${setup?.folder}|${app.footprints}|${app.agent}|${question}|${suggestionText}|${JSON.stringify(app.scene.marks)}|${JSON.stringify(app.orders)}|${proposalKey}|${ghosts.shown?.id ?? ""}|${timelineKey}`;
    rebuild("agent", key, (body) => {
      if (lacks("agent")) return void body.append(para(bridge.limits!.note("agent")));
      // What the agent does now and did before stands first, then what the agents read (footprints); without
      // footprints the guide to get them stands at the end.
      timelineSection(body);
      if (trails.length > 0) footprintSection(body, trails);
      // Orders first: they wait for the agent, and the user follows them here.
      section(body, w("orders"));
      const rows = orderRows(app.orders, app.agent);
      if (rows.length === 0) body.append(para(w("noOrders", { agent: who })));
      for (const r of rows) {
        const label = r.open ? w("withdrawOrder", { id: r.order.id }) : w("clearOrder", { id: r.order.id });
        const remove = button(doc, "×", () => app.withdrawOrder(r.order.id), { cls: "remove", title: label, attrs: { "aria-label": label } });
        body.append(h(doc, "div", { cls: "row-item" }, item(r.title, r.state, () => goTo(r.order.target), { hint: `${r.order.comment} · ${r.order.file}:${r.order.line}` }), remove));
      }
      if (rows.some((r) => r.open)) body.append(h(doc, "div", { cls: "acts" }, button(doc, w("copySentence"), () => void copySentence(""), { title: orderSentence() })));
      // Proposals: drafts wait for the user, orders for the agent, the acceptance follows the next analysis.
      section(body, w("proposalsSection"));
      const proposals = proposalRows(app.proposals.list, app.agent);
      if (proposals.length === 0) body.append(para(app.agent ? w("noProposals", { agent: app.agent }) : w("noProposalsYours")));
      for (const r of proposals) {
        const p = r.entry;
        const shown = ghosts.shown?.id === p.id;
        const row = h(doc, "div", { cls: `proposal-row ${p.origin}${p.state === "accepted" || p.state === "withdrawn" ? " done" : ""}${shown ? " shown" : ""}` });
        // A click goes to its first type and picks it: the card shows it in full, the city what it would change.
        row.append(item(`${p.origin === "agent" ? "✦ " : ""}${r.title}`, shown ? w("shownInCity", { state: r.state }) : r.state, () => {
          // Its first type is selected; the camera frames the whole change, or that type when the city shows nothing.
          const first = app.indexOf(p.preview[0]?.target ?? r.target);
          if (first !== undefined) app.select(first);
          ghosts.pick(p.id);
          ctx.refresh();
          if (!frameProposal() && first !== undefined) go(first);
        }, { hint: r.summary, pressed: shown }));
        for (const st of r.steps) row.append(para(st, "muted step"));
        // Before and after, and the acceptance: each a box with its label over a list, one item per sentence, as the
        // card draws them (estimates dashed, the acceptance in the colour of its verdict).
        if (r.overall.length > 0) row.append(sentenceBox("pestimates", r.overallLabel, r.overall));
        const room = roomLine(p);
        if (room) row.append(para(`${room.text}: ${room.named.map((b) => `${b.name} ${b.distance}`).join(", ")}${room.more > 0 ? ` ${w("andMore", { count: room.more })}` : ""}.`, "muted step"));
        for (const x of r.stale) row.append(para(w("staleFit", { what: x }), "note warn"));
        if (r.acceptance.length > 0) row.append(sentenceBox(`pacceptance ${p.acceptance?.verdict ?? ""}`, w("acceptanceLong"), r.acceptance, w("acceptance")));
        row.append(proposalButtons(r));
        const check = proposalCheck(r);
        if (check) row.append(check);
        body.append(row);
      }
      const local = localRows(app.orders);
      if (local.length > 0) {
        section(body, w("localNotes"));
        body.append(para(w("localNotesText")));
        for (const n of local) {
          const label = w("deleteLocalNote", { name: n.short });
          const remove = button(doc, "×", () => app.deleteLocalNote(n.target, n.kind), { cls: "remove", title: label, attrs: { "aria-label": label } });
          body.append(h(doc, "div", { cls: "row-item" }, item(`${NOTE_KIND_NAMES[n.kind]} · ${n.short}`, n.reason, () => goTo(n.target)), remove));
        }
      }
      const stale = app.orders.notNeeded;
      if (stale.length > 0) {
        section(body, w("notesNotNeeded"));
        body.append(para(w("notesNotNeededText")));
        for (const n of stale) {
          const remove = button(doc, w("pRemove"), () => {
            app.sendOrder("remove", "keep", n.target, n.text ?? "");
            void copySentence(w("orderMade"));
          }, { title: w("deleteNoteHint", { agent: who }) });
          body.append(h(doc, "div", { cls: "row-item" }, item(shortNameOfId(n.target) ?? n.name.split(".").pop() ?? n.name, n.text ?? "", () => goTo(n.target)), remove));
        }
      }
      section(body, w("ask"));
      body.append(para(w("askText")));
      body.append(h(doc, "div", { cls: "pbox agent" }, h(doc, "div", { cls: "text", text: question })));
      body.append(h(doc, "div", { cls: "acts" }, button(doc, askLabel(), (e) => void ask(e.currentTarget as HTMLElement), { title: w("askHint") })));
      if (suggestionText !== null) {
        section(body, w("suggestion"));
        body.append(
          h(doc, "div", { cls: "pbox agent" }, h(doc, "div", { cls: "text", text: `✦ ${suggestionText}` })),
          h(doc, "div", { cls: "acts" }, button(doc, w("show"), () => app.acceptSuggestion()), button(doc, w("dismiss"), () => app.dismissSuggestion())),
        );
      }
      section(body, w("marks"));
      if (app.scene.marks.length === 0) body.append(para(w("noMarks", { agent: who })));
      for (const m of app.scene.marks) {
        const i = app.indexOf(m.at);
        body.append(item(`✦ ${app.label(m.at)}`, m.text, () => go(i ?? null), { hint: m.text }));
      }
      if (trails.length === 0 && setup) footprintSection(body, trails);
      section(body, w("connection"));
      body.append(para(app.agent ? w("startedBy", { agent: app.agent }) : w("startedByUnknown")));
    });
  };

  /**
   * Footprints in the panel of the agent: the switch, the agents with what they read last, what the marks mean,
   * and how to set an agent up (open while there are no footprints).
   */
  const footprintSection = (body: HTMLElement, rows: readonly TrailAgentRow[]) => {
    const words = trailPanelWords();
    const setup = app.trailSetup;
    section(body, words.title);
    const toggle = button(doc, `${app.footprints ? "☑" : "☐"} ${words.show}`, () => setFootprints(!app.footprints), { title: words.showHint, attrs: { role: "switch", "aria-checked": String(app.footprints) } });
    body.append(h(doc, "div", { cls: "acts" }, toggle));
    for (const r of rows) {
      const go1 = () => (r.target ? goTo(r.target) : undefined);
      const row = item(r.label, r.text, go1, { hint: trailGoTo(r.label) });
      row.classList.add("trail-agent");
      row.prepend(h(doc, "span", { cls: `trail-dot ${r.age}`, attrs: { "aria-hidden": "true" } }));
      (row.firstElementChild as HTMLElement).style.borderColor = r.color;
      if (r.age !== "earlier") (row.firstElementChild as HTMLElement).style.background = r.color;
      body.append(row);
    }
    if (rows.length > 0) body.append(para(words.keyRing, "muted trail-key"), para(words.keyBand, "muted trail-key"), para(words.keyLight, "muted trail-key"));
    else body.append(para(words.none));
    if (!setup) return;
    const guide = h(doc, "details", { cls: "trail-setup", ...(rows.length === 0 ? { attrs: { open: "" } } : {}) }, h(doc, "summary", { text: words.guide }));
    guide.append(para(setup.way === "provider" ? words.provider : words.agent));
    for (const s of setup.snippets) {
      guide.append(
        h(doc, "div", { cls: "trail-snippet" },
          h(doc, "div", { cls: "muted", text: `${s.agent}: ${trailSnippetPlace(s)}` }),
          h(doc, "code", { cls: "call", text: s.text }),
          button(doc, words.copy, () => void copyText(s.text, words.copied), { cls: "link", title: trailCopyFor(s.agent), attrs: { "aria-label": trailCopyFor(s.agent) } }),
        ),
      );
    }
    guide.append(h(doc, "div", { cls: "muted trail-folder", text: `${words.folder}: ${setup.folder}`, title: setup.folder }));
    body.append(guide);
  };
  /**
   * The agent's timeline in the panel of the agent: what runs now (counting on each second), the history below it,
   * filters by agent and by source as groups of buttons (the panel is rebuilt with each message, which would close an
   * open drop-down), and one line about what the timeline cannot show yet. A row with a building flies there.
   */
  const setTimelineFilter = (next: TimelineFilter) => {
    timelineFilter = next;
    timelineShown = TIMELINE_ROWS_SHOWN;
    renderAgent();
  };
  const timelineRow = (r: TimelineRow, now: number): HTMLElement => {
    const go1 = r.target;
    const row = go1 ? button(doc, "", () => goTo(go1), { cls: `item tl-row ${r.state}`, title: r.hint }) : h(doc, "div", { cls: `item static tl-row ${r.state}`, attrs: { title: r.hint } });
    const dot = h(doc, "span", { cls: `trail-dot${r.state === "running" ? " running" : ""}`, attrs: { "aria-hidden": "true" } });
    dot.style.borderColor = r.color;
    if (r.state !== "noEnd" && r.state !== "refused") dot.style.background = r.color;
    const meta = r.since !== null ? timelineRunning(now - r.since) : [r.duration, r.stateText].filter(Boolean).join(" · ");
    const metaEl = meta ? h(doc, "em", { cls: "tl-meta", text: meta }) : null;
    if (metaEl && r.since !== null) metaEl.dataset.tlSince = String(r.since);
    row.append(
      dot,
      h(doc, "span", { cls: "t" },
        h(doc, "b", {}, h(doc, "time", { cls: "tl-time", text: r.clock }), doc.createTextNode(` ${r.tool} `), h(doc, "small", { text: r.who })),
        r.what ? h(doc, "span", { text: r.what }) : null,
      ),
      ...(metaEl ? [metaEl] : []),
    );
    return row;
  };
  const timelineSection = (body: HTMLElement) => {
    if (!app.hasTimeline) return;
    const words = timelineWords();
    // A filter for an agent that is no longer there shows all again.
    let panel = app.timelinePanel(timelineFilter);
    if (panel && timelineFilter.lane !== null && !panel.lanes.some((l) => l.key === timelineFilter.lane)) {
      timelineFilter = { ...timelineFilter, lane: null };
      panel = app.timelinePanel(timelineFilter);
    }
    if (!panel) return;
    const now = Date.now();
    section(body, words.title);
    if (panel.lanes.length > 1) {
      body.append(radios(words.filterAgent, [
        { text: words.allAgents, on: timelineFilter.lane === null, pick: () => setTimelineFilter({ ...timelineFilter, lane: null }) },
        ...panel.lanes.map((l) => ({ text: l.label, on: timelineFilter.lane === l.key, pick: () => setTimelineFilter({ ...timelineFilter, lane: l.key }) })),
      ]));
    }
    if (panel.sources.length > 1 || timelineFilter.source !== null) {
      body.append(radios(words.filterSource, [
        { text: words.allSources, on: timelineFilter.source === null, pick: () => setTimelineFilter({ ...timelineFilter, source: null }) },
        { text: words.sourceAicb, on: timelineFilter.source === "aicb", pick: () => setTimelineFilter({ ...timelineFilter, source: "aicb" }) },
        { text: words.sourceAgent, on: timelineFilter.source === "agent", pick: () => setTimelineFilter({ ...timelineFilter, source: "agent" }) },
      ]));
    }
    if (panel.empty) body.append(para(panel.empty));
    else {
      body.append(h(doc, "h4", { text: words.runningNow }));
      if (panel.running.length === 0) body.append(para(words.nothingRuns));
      const running = h(doc, "div", { cls: "tl-list running" });
      for (const r of panel.running) running.append(timelineRow(r, now));
      if (panel.running.length > 0) body.append(running);
      body.append(h(doc, "h4", { text: words.history }));
      const history = h(doc, "div", { cls: "tl-list" });
      for (const r of panel.rows.slice(0, timelineShown)) history.append(timelineRow(r, now));
      body.append(history);
      const rest = panel.rows.length - timelineShown;
      if (rest > 0) body.append(h(doc, "div", { cls: "acts" }, button(doc, timelineShowMore(Math.min(rest, TIMELINE_ROWS_SHOWN)), () => {
        timelineShown += TIMELINE_ROWS_SHOWN;
        renderAgent();
      })));
      if (panel.notSent) body.append(para(panel.notSent, "muted tl-foot"));
    }
    body.append(para(panel.reach, "muted tl-foot"));
    if (panel.note) body.append(para(panel.note, "note tl-note"));
  };
  // A running call counts on each second while the panel of the agent is open; the server says when it stops.
  setInterval(() => {
    if (!panelOpen("agent")) return;
    const now = Date.now();
    for (const el of bodies.agent.querySelectorAll<HTMLElement>("[data-tl-since]")) el.textContent = timelineRunning(now - Number(el.dataset.tlSince));
  }, 1000);
  const setFootprints = (on: boolean) => {
    prefs.setItem(FOOTPRINTS_COOKIE, on ? "1" : "0");
    app.setFootprints(on);
  };
  if (prefs.getItem(FOOTPRINTS_COOKIE) === "0") app.setFootprints(false);
}
