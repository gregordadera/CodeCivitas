/**
 * The panel Places: the to-do list, buildings under construction, bookmarks (the user's own and those the repository
 * shares), recent views and the map.
 *
 * It is one part of `startWindow` (`../window.ts`), run once in the order of the page; what it shares with the other
 * parts goes through the context (`context.ts`).
 */

import { TODO_KINDS, type TodoKind } from "@codecivitas/core";
import { describeBookmark } from "../../ui/bookmarks.js";
import { describeView, recentViews } from "../../ui/cockpit.js";
import { button, h } from "../../ui/dom.js";
import { TODO_COLORS, TODO_KIND_NAMES, todoListSentence, todoCounts, todoRequest, todoRows } from "../todos.js";
import {
  CONSTRUCTION_WORDS,
  constructionCounts,
  constructionRefusedText,
  constructionRows,
  constructionSummary,
  type ConstructionFilter,
  type ConstructionKind,
} from "../construction.js";
import { formatNumber } from "../../ui/number.js";
import { shareWords } from "../share-requests.js";
import { w } from "../window-text.js";
import { share, type WindowContext } from "./context.js";

export function setupPlacesPanel(ctx: WindowContext): void {
  const {
    doc, bridge, lacks, app, history, city, go, say, restore, agentName, labelOfId, openBookmarkForm, goBookmark,
    toggleMap, openPostcard, goTo, copyText, toggleMinimap, rebuild, section, item, para,
  } = ctx;
  share(ctx, {
    get renderPlaces() { return renderPlaces; },
  });

  /** The question before "Share with the team" writes the bookmarks into the repository is on screen. */
  let shareAsked = false;
  const renderPlaces = () => {
    const shareKey = `${shareAsked}|${JSON.stringify(app.teamShare.files)}|${app.teamShare.asking ?? ""}|${app.teamShare.note("bookmarks")?.text ?? ""}`;
    const key = `${shareKey}|${app.constructionVersion}:${ctx.constructionTick}:${ctx.siteFilter}|${JSON.stringify(app.todos)}|${ctx.todoFilter}|${ctx.todoShowDone}|${app.agent}|${app.bookmarks.map((b) => `${b.name}:${b.select.join(",")}:${b.lens}:${b.fromRepository ? "r" : ""}`).join("|")}|${history.size}|${history.position}|${app.mapView}|${ctx.minimapWanted}|${city()?.stage}|${city()?.nodeCount}`;
    rebuild("places", key, (body) => {
      // Buildings under construction since the last commit: the list of sites, most recent first.
      const head = city()?.stage === "full" ? constructionSummary(app.construction) : null;
      if (head) {
        section(body, w("underConstruction"));
        body.append(para(head));
        // A repository whose own configuration keeps Git from being called: why the sites count by file time.
        const refused = constructionRefusedText(app.construction);
        if (refused) body.append(para(refused, "note"));
        const counts = constructionCounts(app.construction);
        if (ctx.siteFilter !== "all" && counts[ctx.siteFilter] === 0) ctx.siteFilter = "all";
        const chips = h(doc, "div", { cls: "opts", attrs: { role: "radiogroup", "aria-label": w("siteKind") } });
        const chip = (k: ConstructionFilter, text: string) =>
          chips.append(button(doc, text, () => {
            ctx.siteFilter = k;
            renderPlaces();
          }, { attrs: { role: "radio", "aria-checked": String(ctx.siteFilter === k) } }));
        chip("all", w("allCount", { count: counts.all }));
        for (const k of ["renovation", "new", "demolition", "file"] as ConstructionKind[]) if (counts[k] > 0) chip(k, `${CONSTRUCTION_WORDS[k]} ${formatNumber(counts[k])}`);
        body.append(chips);
        const list = constructionRows(city(), app.construction, (id) => app.indexOf(id), ctx.siteFilter, Date.now());
        for (const r of list.rows) {
          body.append(item(r.title, r.detail, () => {
            if (r.index === null) return say(r.id ? w("notInCity", { name: r.title }) : w("noDistrictYet", { name: r.title }));
            go(r.index);
          }, { hint: r.kind === "file" ? w("siteFileHint") : app.construction?.since === "load" ? w("siteSinceLoad", { kind: CONSTRUCTION_WORDS[r.kind] }) : w("siteSinceCommit", { kind: CONSTRUCTION_WORDS[r.kind] }) }));
        }
        if (list.more > 0) body.append(para(w("andMoreDots", { count: list.more })));
      }
      section(body, w("todoSection"));
      const counts = todoCounts(app.todos);
      if (lacks("save")) body.append(para(bridge.limits!.note("save"), "muted"));
      else if (app.todos.length === 0) body.append(para(w("todoEmpty")));
      else {
        if (ctx.todoFilter && counts.byKind[ctx.todoFilter] === 0 && !ctx.todoShowDone) ctx.todoFilter = null;
        const chips = h(doc, "div", { cls: "opts", attrs: { role: "radiogroup", "aria-label": w("todoKind") } });
        const chip = (k: TodoKind | null, text: string) =>
          chips.append(button(doc, text, () => {
            ctx.todoFilter = k;
            renderPlaces();
          }, { attrs: { role: "radio", "aria-checked": String(ctx.todoFilter === k) } }));
        chip(null, w("allCount", { count: counts.open }));
        for (const k of TODO_KINDS) if (counts.byKind[k] > 0 || ctx.todoFilter === k) chip(k, `${TODO_KIND_NAMES[k]} ${counts.byKind[k]}`);
        body.append(chips);
        const rows = todoRows(app.todos, (id) => app.indexOf(id) !== undefined, { kind: ctx.todoFilter, done: ctx.todoShowDone });
        if (rows.length === 0) body.append(para(counts.open === 0 ? w("allDone") : w("noOpenKind")));
        for (const r of rows) {
          const t = r.item;
          const what = t.done ? w("openAgain") : w("tickOff");
          const tick = button(doc, t.done ? "☑" : "☐", () => app.setTodoDone(t.id, !t.done), { cls: "remove tick", title: what, attrs: { role: "checkbox", "aria-checked": String(t.done), "aria-label": `${what}: ${r.title}` } });
          tick.style.color = TODO_COLORS[t.kind];
          const open = item(r.title, r.detail, () => {
            if (app.indexOf(t.target) === undefined) return say(w("notInModel", { name: t.name }));
            goTo(t.target);
          }, { hint: todoRequest(t) });
          const remove = button(doc, "×", () => {
            app.deleteTodo(t.id);
            say(w("todoDeletedName", { name: r.title }));
          }, { cls: "remove", title: w("delete"), attrs: { "aria-label": w("deleteName", { name: r.title }) } });
          body.append(h(doc, "div", { cls: `row-item todo${t.done ? " done" : ""}` }, tick, open, remove));
        }
        const acts = h(doc, "div", { cls: "acts" });
        if (counts.done > 0) acts.append(button(doc, ctx.todoShowDone ? w("hideDone") : w("showDone", { count: counts.done }), () => {
          ctx.todoShowDone = !ctx.todoShowDone;
          renderPlaces();
        }, { attrs: { "aria-pressed": String(ctx.todoShowDone) } }));
        if (counts.open > 0) acts.append(button(doc, w("copySentence"), () => void copyText(todoListSentence(), w("sentenceCopiedShort")), { title: w("forAgent", { agent: agentName(), text: todoListSentence() }) }));
        body.append(acts);
      }
      section(body, w("bookmarks"));
      // The user's own, which can be deleted here; those the repository shares follow on their own, read-only.
      const own = app.bookmarks.filter((b) => !b.fromRepository);
      const shared = app.bookmarks.filter((b) => b.fromRepository);
      if (lacks("save")) body.append(para(bridge.limits!.note("save"), "muted"));
      else if (own.length === 0) body.append(para(w("noBookmarks")));
      for (const b of own) {
        const remove = button(doc, "×", () => {
          app.deleteBookmark(b.name);
          say(w("bookmarkDeleted", { name: b.name }));
        }, { cls: "remove", title: w("cmdUnbookmark", { name: b.name }), attrs: { "aria-label": w("cmdUnbookmark", { name: b.name }) } });
        body.append(h(doc, "div", { cls: "row-item" }, item(`★ ${b.name}`, describeBookmark(b, labelOfId), () => goBookmark(b.name)), remove));
      }
      // "Share with the team" where the server names the repository's file (a solution in a folder of this machine);
      // elsewhere the way by the command line, as before.
      const file = lacks("save") || own.length === 0 ? null : (app.teamShare.files?.bookmarks ?? null);
      if (file === null) shareAsked = false;
      const words = file !== null ? shareWords("bookmarks", file) : null;
      if (!lacks("save")) {
        const acts = h(doc, "div", { cls: "acts" }, button(doc, w("saveView"), openBookmarkForm, { title: w("saveViewHint") }));
        if (words && !shareAsked) {
          const shareButton = button(doc, words.button, () => {
            shareAsked = true;
            renderPlaces();
          }, { title: words.title });
          shareButton.disabled = app.teamShare.asking !== null;
          acts.append(shareButton);
        }
        body.append(acts);
      }
      if (words && shareAsked) {
        // The question names the file before anything is written.
        body.append(para(words.question, ""), h(doc, "div", { cls: "acts" },
          button(doc, words.confirm, () => {
            shareAsked = false;
            app.teamShare.share("bookmarks");
            renderPlaces();
          }, { cls: "primary" }),
          button(doc, words.cancel, () => {
            shareAsked = false;
            renderPlaces();
          }),
        ));
      }
      if (words) {
        const said = app.teamShare.asking === "bookmarks" ? app.teamShare.busyText : (app.teamShare.note("bookmarks")?.text ?? null);
        if (said) body.append(para(said, "note"));
      } else if (!lacks("save") && own.length > 0) body.append(para(w("bookmarksShareHint"), "note"));
      if (shared.length > 0) {
        section(body, w("sharedBookmarks"));
        body.append(para(w("sharedBookmarksText"), "note"));
        for (const b of shared) body.append(h(doc, "div", { cls: "row-item shared" }, item(`★ ${b.name}`, describeBookmark(b, labelOfId), () => goBookmark(b.name), { hint: w("sharedBookmarkHint") })));
      }
      section(body, w("recent"));
      const recent = recentViews(history.views, history.position);
      if (recent.length === 0) body.append(para(w("noRecent")));
      for (const r of recent) body.append(item(describeView(r.view, labelOfId), "", () => {
        const v = history.go(r.position);
        if (v) restore(v);
      }));
      section(body, w("map"));
      const map = button(doc, w("cmdMap"), toggleMap, { title: w("mapHint"), attrs: { "aria-pressed": String(app.mapView) } });
      map.disabled = app.map2d !== null;
      map.append(h(doc, "kbd", { text: "M" }));
      const mini = button(doc, w("minimap"), toggleMinimap, { title: w("minimapHint"), attrs: { "aria-pressed": String(ctx.minimapWanted) } });
      body.append(h(doc, "div", { cls: "acts" }, map, mini));
      // The postcard: a picture of this city to show, saved in the browser.
      section(body, w("postcard"));
      body.append(para(w("postcardText")));
      const card = button(doc, w("postcardOpen"), () => openPostcard(), { cls: "primary", title: w("postcardHint") });
      card.disabled = city()?.stage !== "full";
      body.append(h(doc, "div", { cls: "acts" }, card));
    });
  };
}
