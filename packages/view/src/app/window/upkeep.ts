/**
 * The panel Upkeep and the notice of the city chronicle: what changed since the last visit.
 *
 * It is one part of `startWindow` (`../window.ts`), run once in the order of the page; what it shares with the other
 * parts goes through the context (`context.ts`).
 */

import { lensInfo } from "../../ui/cockpit.js";
import { button, h } from "../../ui/dom.js";
import {
  ChronicleNotice,
  chronicleHasNews,
  chronicleTab,
  type ChronicleRow,
  type NoticeBlockers,
} from "../chronicle.js";
import { formatNumber } from "../../ui/number.js";
import { newGrowthButton, newGrowthText, type GrowthPeriod } from "../new-growth.js";
import { w } from "../window-text.js";
import { share, type WindowContext } from "./context.js";

export function setupUpkeep(ctx: WindowContext): void {
  const {
    doc, $, prefs, app, cockpit, city, go, setLens, card, suggest, playback, tourBar, setPanel, renderRail, rebuild,
    section, item, para,
  } = ctx;
  share(ctx, {
    get chronicleUnseen() { return chronicleUnseen; },
    get openChronicle() { return openChronicle; },
    get renderUpkeep() { return renderUpkeep; },
    get noticeBox() { return noticeBox; },
    get notice() { return notice; },
    get renderNotice() { return renderNotice; },
    get growNew() { return growNew; },
  });

  // --- "Grown anew": the buildings new since the last visit or the previous analysis rise once more -------------------

  /** Runs it and says how many, since when; or why it cannot run. The city shows the rest. */
  const growNew = (period: GrowthPeriod) => {
    const run = app.growNew(period);
    if ("refused" in run) return ctx.say(run.refused);
    ctx.say(newGrowthText(run.found, run.still));
  };

  // --- Upkeep: the city chronicle --------------------------------------------------------------------------------

  /** The report the user has looked at in the tab Chronicle: until then Upkeep counts what changed. */
  let chronicleSeen: string | null = null;
  const chronicleKey = () => {
    const c = app.chronicle;
    return c?.report ? `${c.visit}|${c.since ?? ""}|${c.summary ?? ""}` : null;
  };
  /** Changes since the last visit not looked at yet: the badge of Upkeep. */
  const chronicleUnseen = (): number => {
    const r = app.chronicle?.report;
    if (!chronicleHasNews(r) || chronicleKey() === chronicleSeen) return 0;
    return Math.max(1, chronicleTab(app.chronicle).total);
  };
  /** The lens Changes with the changes since the last visit. */
  const showChangesSinceVisit = () => {
    if (!app.changesFilter.visit) app.setChangesFilter({ ...app.changesFilter, visit: true });
    if (app.scene.lens !== "changes") setLens("changes");
  };
  /** "Show what changed" of the notice, the command of the palette: the tab Chronicle. */
  const openChronicle = () => {
    notice.dismiss();
    renderNotice();
    setPanel("upkeep");
  };
  const chronicleRow = (r: ChronicleRow): HTMLElement => {
    const row = chronicleLine(r);
    // The line under the name wraps to two lines at most (index.html, `.chronicle-row`); the whole of it as a tip.
    row.classList.add("chronicle-row");
    const sub = row.querySelector<HTMLElement>(".t span");
    if (sub?.textContent) sub.title = sub.textContent;
    return row;
  };
  const chronicleLine = (r: ChronicleRow): HTMLElement => {
    // A renamed group: the new name first, the old one under it (a long "from → to" would cut the new name off).
    if (r.now !== undefined && r.was !== undefined) r = { ...r, text: r.now, sub: r.sub ? `${w("was", { name: r.was })} · ${r.sub}` : w("was", { name: r.was }), title: r.title ?? `${r.was} → ${r.now}` };
    const i = r.go !== undefined ? app.indexOf(r.go) : undefined;
    if (i !== undefined || r.lens) {
      const act = () => (r.lens ? setLens(r.lens) : go(i!));
      return item(r.text, r.sub ?? "", act, { hint: r.lens ? w("lensShows", { what: r.text, lens: lensInfo(r.lens).name }) : w("flyThere", { what: r.title ?? r.text }), ...(r.count !== undefined ? { count: formatNumber(r.count) } : {}) });
    }
    // A line without a place in the city (a type or group that went): the same look, no button.
    const line = h(doc, "div", { cls: "item static", ...(r.title ? { title: r.title } : {}) });
    line.append(h(doc, "span", { cls: "t" }, h(doc, "b", { text: r.text }), r.sub ? h(doc, "span", { text: r.sub }) : null));
    if (r.count !== undefined) line.append(h(doc, "kbd", { cls: "count", text: formatNumber(r.count) }));
    return line;
  };
  const renderUpkeep = () => {
    const info = app.chronicle;
    const visit = app.changesFilter.visit === true && app.scene.lens === "changes";
    const key = `${app.chronicleVersion}|${city()?.nodeCount}|${city()?.stage}|${visit}|${app.newGrowth.still}`;
    // Opening the tab is looking at the report: the badge goes.
    const seen = chronicleKey();
    if (seen !== null && seen !== chronicleSeen) {
      chronicleSeen = seen;
      renderRail();
    }
    rebuild("upkeep", key, (body) => {
      const tab = chronicleTab(info, (id) => app.indexOf(id) !== undefined);
      section(body, w("chronicle"));
      if (tab.stateText) body.append(para(tab.stateText));
      if (tab.heading && tab.summary) {
        body.append(h(doc, "div", { cls: "pbox chronicle" }, h(doc, "div", { cls: "muted", text: tab.heading }), h(doc, "b", { text: tab.summary })));
        if (tab.updating) body.append(para(w("chronicleUpdating")));
        if (tab.compared) body.append(para(tab.compared));
        if (tab.canPaint) {
          // New buildings since the last visit: they can grow once more (`new-growth.ts`).
          const grow = info?.report && info.report.counts.added > 0 ? app.newGrowthChoices.find((c) => c.period === "visit" && c.available && c.count > 0) : undefined;
          const growLabel = grow ? newGrowthButton(grow, app.newGrowth.still) : null;
          body.append(
            h(
              doc,
              "div",
              { cls: "acts" },
              visit
                ? button(doc, w("sinceAnalysis"), () => app.setChangesFilter({ ...app.changesFilter, visit: false }), { title: w("sinceAnalysisHint") })
                : button(doc, w("showInCity"), showChangesSinceVisit, { title: w("showInCityHint") }),
              growLabel ? button(doc, growLabel.label, () => growNew("visit"), { title: growLabel.title }) : null,
            ),
          );
        }
        for (const n of tab.notes) body.append(para(n, "note"));
        for (const s of tab.sections) {
          body.append(h(doc, "h4", { text: s.title }));
          for (const r of s.rows) body.append(chronicleRow(r));
        }
      }
      if (tab.visits.length > 0) {
        body.append(h(doc, "h4", { text: w("earlierVisits") }));
        for (const v of tab.visits) body.append(chronicleRow(v));
      }
    });
  };

  // The notice when the window opens: once per visit, calm, never over a tour, a hint or a suggestion.
  const noticeBox = $("chronicle-notice");
  const notice = new ChronicleNotice(prefs);
  $("chronicle-show").onclick = () => openChronicle();
  $("chronicle-dismiss").onclick = () => {
    notice.dismiss();
    renderNotice();
  };
  function renderNotice() {
    // The start check first: the notice of the chronicle waits while its prompt stands at the foot of the city, and
    // the note about motion waits for both.
    ctx.renderStart();
    renderChronicleNotice();
    ctx.renderMotionNotice();
  }

  function renderChronicleNotice() {
    const fs = app.firstStart;
    const blockers: NoticeBlockers = {
      // A tour that plays, waits or is paused; an ended one (its bar says so and offers Play again) does not hold the
      // notice back: the notice stands above the bar.
      tour: (tourBar.shown || playback.active) && app.tour !== null && app.tour.state !== "ended",
      firstStart: city()?.stage !== "full" || (fs.phase !== "done" && fs.phase !== "idle") || fs.caption !== null || fs.hint !== null || fs.welcome,
      suggestion: !suggest.hidden,
      busy: app.build.on || ctx.presenting || ctx.startPrompt.shown || ctx.motionNotice.shown || ctx.sceneryNotice.shown,
      sheet: ctx.layout === "narrow" && (!card.hidden || cockpit.panel !== null),
      looking: cockpit.panel === "upkeep" || (app.scene.lens === "changes" && app.changesFilter.visit === true),
    };
    if (!notice.update(app.chronicle, blockers) && noticeBox.hidden === (notice.shown === null)) return;
    const v = notice.shown;
    noticeBox.hidden = v === null;
    doc.documentElement.style.setProperty("--notice-h", v ? `${noticeBox.offsetHeight + 8}px` : "0px");
    if (!v) return;
    $("chronicle-notice-title").textContent = v.title;
    $("chronicle-notice-when").textContent = ` · ${v.when}`;
    $("chronicle-notice-text").textContent = v.text;
    // Three lines at most (index.html); the whole sentence as a tip, the tab Chronicle has every detail.
    $("chronicle-notice-text").title = v.text;
    noticeBox.setAttribute("aria-label", v.sentence);
    doc.documentElement.style.setProperty("--notice-h", `${noticeBox.offsetHeight + 8}px`);
  }
}
