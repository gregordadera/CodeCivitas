/**
 * The panel Structure: the solution as a tree of namespaces or of folders and files, with members as the last level.
 *
 * It is one part of `startWindow` (`../window.ts`), run once in the order of the page; what it shares with the other
 * parts goes through the context (`context.ts`).
 */

import { Flag, NodeKind, type CityPackage, type FileTree } from "@codecivitas/core";
import { accessWord, memberLabel, memberRows, memberTitle } from "../../ui/code.js";
import { lensInfo } from "../../ui/cockpit.js";
import { openMenu } from "../../ui/dom.js";
import { askText } from "../../ui/panels.js";
import { labelOf } from "../../ui/places.js";
import { StructurePanel } from "../../ui/structure-panel.js";
import { typeIcon, typeKindOfRoof } from "../../ui/structure-look.js";
import { countBelow, namespaceSource, type TreeEntry, type TreeSource } from "../../ui/structure-tree.js";
import {
  buildingDot,
  changedWord,
  filesMessage,
  folderGroupLabel,
  folderView,
  legendWords,
  lensLeavesOut,
  lensShows,
  memberAskKind,
  memberMenuLabel,
  memberMenuWords,
  membersFilterNote,
  namespaceView,
  noFileTypeText,
  structureMenuLabel,
  structureMenuWords,
  structureOnCard,
} from "../../ui/structure-paint.js";
import { folderSource, type FolderSource } from "../../ui/structure-files.js";
import { FilesAsk } from "../../ui/structure-files-ask.js";
import { withMembers, type MemberLayer } from "../../ui/structure-members.js";
import {
  loadStructureMemory,
  saveStructureMemory,
  saveStructureOpen,
  type KeyValueStore,
} from "../../ui/structure-state.js";
import { solutionKey } from "../first-start.js";
import { changesOn } from "../changes.js";
import { localeVersion } from "../../i18n/i18n.js";
import { typeKindWord } from "../window-text.js";
import { solutionName } from "../../ui/postcard.js";
import { share, type WindowContext } from "./context.js";

export function setupStructure(ctx: WindowContext): void {
  const {
    doc, bridge, lacks, app, cockpit, detailsById, detailsOf, city, whereOf, go, say, setLens, askLabel, openQuestion,
    typeSimpleName, code, openBuilding, trail, openBookmarkForm, card, pointAt,
  } = ctx;
  share(ctx, {
    get structurePanel() { return structurePanel; },
    get renderStructure() { return renderStructure; },
  });

  // --- Structure: the solution as a tree ----------------------------------------------------------------------
  //
  // Both ways: a pick in the tree selects in the city (and flies there), any selection of the city (a click, the
  // search, the path bar, the agent, a tour) opens the tree down to its entry. The tree is computed when the city, the
  // filter or what is expanded changes; a move of the camera only compares a few keys.

  // A second view by folders and files (the server's `files` answer, asked the first time it shows and again
  // after a new city), members as the last level of both (the type's details, asked when it is opened), and what is
  // expanded kept across a reload per solution (`structure-state.ts`).

  let structureFor: { city: CityPackage; source: ReturnType<typeof namespaceSource>; shown: TreeSource } | null = null;
  /** The namespace view of the city shown, read once per city; `shown` with the members as the last level. */
  const structureBase = () => {
    const c = city();
    if (!c) return null;
    if (structureFor?.city !== c) {
      const source = namespaceSource(c);
      structureFor = { city: c, source, shown: withMembers(source, memberLayer) };
    }
    return structureFor;
  };

  // Members: the details of a type, asked once per city when the type is opened in the tree. The answer lands in
  // `detailsById` (like the card's and the code panel's); a refusal is told by the request's ID.
  let membersFor: CityPackage | null = null;
  const membersPending = new Set<string>();
  const membersFailed = new Set<string>();
  const membersAsked = new Map<string, string>();
  let membersNo = 0;
  /** Grows with every refusal (and a new city): with `detailsVersion` it says when the members known changed. */
  let membersFailNo = 0;
  const membersCity = () => {
    if (membersFor === city()) return;
    membersFor = city();
    membersPending.clear();
    membersFailed.clear();
    membersAsked.clear();
    membersFailNo++;
  };
  const memberLayer: MemberLayer = {
    details: (id) => detailsOf(id),
    failed: (id) => {
      membersCity();
      return membersFailed.has(id);
    },
    loaded: () => detailsById.keys(),
    version: () => {
      membersCity();
      return ctx.detailsVersion * 1_000_000 + membersFailNo;
    },
    request: (id) => {
      membersCity();
      if (membersPending.has(id) || membersFailed.has(id) || detailsOf(id)) return;
      if (app.indexOf(id) === undefined) {
        membersFailed.add(id);
        membersFailNo++;
        // Asked while the rows were computed: they are computed again after this round, without "loading".
        queueMicrotask(() => {
          structurePanel.tree.invalidate(true);
          renderStructure();
        });
        return;
      }
      // At most so many at once (many types kept open across a reload): the rest is asked as answers come in, since
      // every answer computes the rows anew and an open type without members asks again.
      if (membersPending.size >= 24) return;
      membersPending.add(id);
      // "d…": an error to it counts as one of details in the app; only this window's tree reads the rest of the ID.
      // Through the app, which drops an answer that comes after the next city.
      const requestId = `dT${++membersNo}`;
      membersAsked.set(requestId, id);
      app.requestDetails(id, requestId);
    },
  };

  // Folders and files: asked when the view first shows, and again after each new city while it shows. The tree shown
  // stays until the new one is there; an answer to an older request is dropped. An older server stays silent: the
  // wait is bounded by the solution's size (some 3 to 10 s), and a dropped connection is no silence. A
  // server that says in `hello` whether it answers is waited for, or not asked at all.
  // Assumed connected until the bridge says otherwise: a request is only made once a city came from the server.
  const files = new FilesAsk<CityPackage>({
    send: (requestId) => bridge.send({ type: "files.request", requestId }),
    setTimer: (fn, ms) => setTimeout(fn, ms),
    clearTimer: (handle) => clearTimeout(handle as ReturnType<typeof setTimeout>),
    changed: () => renderStructure(),
  });
  bridge.onConnectionChange((connected) => files.connection(connected));
  const askFiles = () => {
    const c = city();
    if (c) files.ask(c);
  };
  bridge.onMessage((msg) => {
    // Whether the server answers at all (`hello.files`): no guessing by time when it says so.
    if (msg.type === "hello") return files.server(msg.files);
    if (msg.type === "files") {
      if (files.answer(msg.requestId, msg.tree, memoryOf)) renderStructure();
      return;
    }
    if (msg.type !== "error" || msg.requestId === undefined) return;
    if (files.refuse(msg.requestId, { code: msg.code, message: msg.message })) return renderStructure();
    const id = membersAsked.get(msg.requestId);
    if (id !== undefined) {
      membersAsked.delete(msg.requestId);
      membersPending.delete(id);
      membersFailed.add(id);
      membersFailNo++;
      structurePanel.tree.invalidate(true);
      renderStructure();
    }
  });
  let folderFor: { tree: FileTree; locale: number; land: string; source: FolderSource; shown: TreeSource } | null = null;
  const folderNow = (c: CityPackage) => {
    const tree = files.tree;
    // The tree of an older city stays only while the new one is on its way for the same solution: a refusal, a slow
    // answer or another solution show their message instead of an old tree.
    if (!tree || !files.usable(c, memoryOf)) return null;
    const land = solutionName(app.status.solution) ?? labelOf(c, 0);
    if (folderFor?.tree !== tree || folderFor.locale !== localeVersion() || folderFor.land !== land) {
      const source = folderSource(tree, { root: { label: land, target: app.idOf(0) }, groupLabel: folderGroupLabel });
      folderFor = { tree, locale: localeVersion(), land, source, shown: withMembers(source, memberLayer) };
    }
    return folderFor;
  };

  // Kept across a reload: open or closed, the view and what is expanded, per solution (by a short hash).
  const structureStore: KeyValueStore | null = (() => {
    try {
      return doc.defaultView?.localStorage ?? null;
    } catch {
      return null;
    }
  })();
  let structureView: "namespace" | "folder" = "namespace";
  /** The view is the default one, not chosen: it falls back to namespaces when the folders cannot be had. */
  let structureViewByDefault = false;
  /** The solution whose memory the tree holds now; null before a city. */
  let memoryOf: string | null = null;
  let openRestored = false;
  let structureShownBefore: boolean | null = null;
  let saveTimer: ReturnType<typeof setTimeout> | undefined;
  const solutionHash = () => {
    const c = city();
    const name = app.status.solution ?? (c ? app.idOf(0) : null);
    return name ? solutionKey(name) : null;
  };
  const saveStructure = () => {
    clearTimeout(saveTimer);
    saveTimer = setTimeout(() => {
      const open = cockpit.panel === "structure";
      if (memoryOf === null) return void saveStructureOpen(structureStore, open);
      // A view not chosen is not kept: the default (by folders, or namespaces without them) is decided anew.
      saveStructureMemory(structureStore, memoryOf, { open, view: structureViewByDefault ? "" : structureView, expanded: [...structurePanel.tree.expanded] }, Date.now());
    }, 400);
  };
  /** A city of another solution (or the first one): the tree takes what was kept for it. */
  const restoreStructure = () => {
    const hash = solutionHash();
    if (hash === null || hash === memoryOf) return;
    memoryOf = hash;
    const kept = loadStructureMemory(structureStore, hash);
    const tree = structurePanel.tree;
    tree.expanded.clear();
    for (const k of kept.expanded) tree.expanded.add(k);
    // A solution without a kept view opens by folders, as Visual Studio shows it; back to namespaces when
    // the server cannot send the folders (`renderStructure`). A kept view stays.
    structureView = kept.view === "folder" || kept.view === "" ? "folder" : "namespace";
    structureViewByDefault = kept.view === "";
    // The panel was open before the reload: open again, once per page, after this round of drawing.
    if (!openRestored) {
      openRestored = true;
      if (kept.open && cockpit.panel === null) queueMicrotask(() => cockpit.panel === null && ctx.setPanel("structure", false));
    }
  };

  /** What the lens paints, read for the tree once per paint: legend words, counts, the changed types. */
  let structurePaint: { key: string; words: Map<string, string>; leavesOut: boolean; changed: Set<string> | null; counts: Map<string, number> | null } | null = null;
  /** A number per source object: counts follow a new tree of the same view. */
  const sourceNos = new WeakMap<TreeSource, number>();
  let sourceCount = 0;
  const sourceNo = (s: TreeSource) => {
    let n = sourceNos.get(s);
    if (n === undefined) sourceNos.set(s, (n = ++sourceCount));
    return n;
  };
  const structurePaintNow = (c: CityPackage, source: TreeSource) => {
    const p = app.lensPaint;
    const key = `${p.version}|${ctx.legendKey}|${app.scene.lens}|${app.changesVersion}|${localeVersion()}|${c.nodeCount}|${sourceNo(source)}`;
    if (structurePaint?.key === key) return structurePaint;
    const on = changesOn(c, app.changes);
    const changed = on ? new Set([...on.byNode.keys()].map((i) => app.idOf(i))) : null;
    // A folder counts only where the lens counts something clear: the changed types under the lens Changes.
    const counts = app.scene.lens === "changes" && changed ? countBelow(source, changed) : null;
    structurePaint = { key, words: legendWords(ctx.legendNow), leavesOut: lensLeavesOut(c, p.states), changed, counts };
    return structurePaint;
  };
  /** Selects a member's building and its floor: the code goes to the member, as a click on the floor does. */
  const pickMember = (typeId: string, memberId: string, fly: boolean) => {
    const i = app.indexOf(typeId);
    if (i === undefined) return;
    if (app.scene.select.length !== 1 || app.scene.select[0] !== typeId) app.select(i);
    ctx.trailType = typeId;
    const floor = memberRows(detailsOf(typeId)).find((f) => f.id === memberId);
    if (code.showing?.type === typeId && floor && code.jump(floor)) return;
    app.openCode(memberId);
    if (fly) app.frameOpened(i);
  };
  const structurePanel = new StructurePanel(doc, {
    select: (target, how, entry) => {
      if (entry.kind === "member" && entry.owner) {
        const i = app.indexOf(entry.owner);
        if (how.toggle) return i === undefined ? undefined : app.select(i, { toggle: true });
        return pickMember(entry.owner, target, how.fly);
      }
      const i = app.indexOf(target);
      if (i === undefined) return;
      if (how.toggle) return app.select(i, { toggle: true });
      // The land is the whole solution: no selection, the whole land in view.
      if (i === 0) return how.fly ? go(0) : app.select(null);
      app.select(i, { fly: how.fly && (entry.kind === "building" ? "keep-view" : true) });
    },
    open: (target, entry) => {
      if (entry.kind === "member" && entry.owner) return pickMember(entry.owner, target, true);
      const i = app.indexOf(target);
      if (i === undefined) return;
      app.select(i);
      // A type in one of its files (the view by folders): the code of that file.
      if (entry.file !== undefined && entry.file >= 0) {
        trail.length = 0;
        app.openCode(target, { file: entry.file });
        app.frameOpened(i);
        return;
      }
      openBuilding(i);
    },
    openFile: (entry) => {
      const first = folderFor?.source.firstTypeIn(entry.key) ?? null;
      const i = first ? app.indexOf(first.target) : undefined;
      if (!first || i === undefined) {
        say(noFileTypeText(entry.label));
        return false;
      }
      app.select(i);
      trail.length = 0;
      app.openCode(first.target, first.file >= 0 ? { file: first.file } : {});
      app.frameOpened(i);
      return true;
    },
    // Showing without going: the place gets the strong mark of pointing, and an arrow at the edge
    // where it lies outside the picture; the camera stays. Not `app.hover`, which stays the quiet hover of the pointer
    // in the city: the source is the call, so neither path needs to be told where it comes from.
    hover: (target) => pointAt(target === null ? null : (app.indexOf(target) ?? null)),
    menu: (target, anchor, entry) => (entry.kind === "member" && entry.owner ? openMemberMenu(entry.owner, target, anchor) : openStructureMenu(target, anchor)),
    view: (id) => {
      const next = id === "folder" ? "folder" : "namespace";
      if (next === structureView) return;
      structureView = next;
      structureViewByDefault = false;
      saveStructure();
      renderStructure();
    },
  });
  structurePanel.tree.onExpandedChange = saveStructure;
  /**
   * The projects of a view for the solution's row, `(12 of 13 projects)`: its project entries, and of them those the
   * analysis could read (not `Flag.NotAnalyzed`), as Visual Studio counts the loaded ones. Counted once per source.
   */
  const projectCounts = new WeakMap<TreeSource, { loaded: number; total: number }>();
  const structureProjects = (c: CityPackage, source: TreeSource) => {
    let counts = projectCounts.get(source);
    if (counts) return counts;
    const ids = new Map<string, number>();
    for (let i = 0; i < c.nodeCount; i++) if (c.kind[i] === NodeKind.City) ids.set(app.idOf(i), i);
    counts = { loaded: 0, total: 0 };
    // Projects stand above the types: walk the branches down to them, never the types or members.
    const walk = (keys: readonly string[]) => {
      for (const k of keys) {
        const e = source.entry(k);
        if (!e) continue;
        if (e.kind === "city") {
          counts!.total++;
          const id = e.target ?? (k.startsWith("p:") ? k.slice(2) : null);
          const i = id === null ? undefined : ids.get(id);
          if (i === undefined || (c.flags[i]! & Flag.NotAnalyzed) === 0) counts!.loaded++;
        } else if (e.kind === "land" || e.kind === "region") walk(source.children(k) ?? []);
      }
    };
    walk(source.roots());
    projectCounts.set(source, counts);
    return counts;
  };
  let structureDetails = -1;
  const renderStructure = () => {
    const c = city();
    const shown = cockpit.panel === "structure";
    // A closed panel points at nothing: the mark in the city goes with it.
    if (!shown) {
      structurePanel.clearHover();
      if (app.pointedAt !== null) pointAt(null);
    }
    if (shown !== structureShownBefore) {
      // Open or closed is kept too; not the first look at it after loading the page.
      if (structureShownBefore !== null) saveStructure();
      structureShownBefore = shown;
    }
    if (c) restoreStructure();
    // Members arrived (or a new city cleared them): the tree reads them anew, the filter too.
    if (ctx.detailsVersion !== structureDetails) {
      structureDetails = ctx.detailsVersion;
      for (const id of membersPending) if (detailsOf(id)) membersPending.delete(id);
      structurePanel.tree.invalidate(true);
    }
    const views = [namespaceView(), folderView()];
    const off = { available: false, keep: () => true, version: "" };
    const empty = { selected: [], dot: () => null, count: () => null, paintVersion: "", onlyLens: off, onlyChanged: off, views, view: structureView };
    // A new city is read into a tree only once the panel shows (a solution of 100,000 types: some 20 ms).
    const base = c && (shown || structureFor?.city === c) ? structureBase() : null;
    if (!c || !base) return structurePanel.update({ source: null, ...empty }, shown);
    let source: TreeSource | null = base.shown;
    let message: string | null = null;
    // The default view by folders, when the server cannot send them (refused, or an older server that stays silent):
    // the view by namespace, as with an older server; nothing is kept of it, so a later server tries the folders again.
    if (structureView === "folder" && structureViewByDefault && files.cannot(c)) structureView = "namespace";
    if (structureView === "folder") {
      // Asked the first time the view shows, and again for a new city; the tree of the old one stays meanwhile.
      if (shown && files.asked !== c) askFiles();
      const folder = folderNow(c);
      source = folder?.shown ?? null;
      if (!source) message = files.error ? filesMessage({ kind: "error", ...files.error }) : files.unsupported ? filesMessage({ kind: "none" }) : files.slow ? filesMessage({ kind: files.broke ? "late" : "old" }) : filesMessage({ kind: "loading" });
    }
    if (!source) return structurePanel.update({ source: null, ...empty, message }, shown);
    const paint = structurePaintNow(c, source);
    const p = app.lensPaint;
    const lensName = app.scene.lens === "overview" ? null : lensInfo(app.scene.lens).name;
    const indexOf = (target: string | null) => (target === null ? -1 : (base.source.indexOf(target) ?? -1));
    const dotOf = (target: string) => {
      const i = indexOf(target);
      return buildingDot(c, i, p, i > 0 && c.kind[i] === NodeKind.Building ? ctx.lensHoverWord(c, i) : null, paint.words, lensName);
    };
    const isType = (e: TreeEntry) => e.kind === "building" && e.target !== null;
    const reading = code.showing && ctx.readingMember ? { type: code.showing.type, member: ctx.readingMember } : null;
    structurePanel.update(
      {
        source,
        selected: app.scene.select,
        dot: (e) => (isType(e) ? dotOf(e.target!) : null),
        count: (e) => {
          const n = paint.counts?.get(e.key) ?? 0;
          return n > 0 ? changedWord(n) : null;
        },
        paintVersion: paint.key,
        onlyLens: { available: paint.leavesOut, keep: (e) => isType(e) && lensShows(p.states, indexOf(e.target)), version: paint.key },
        onlyChanged: { available: paint.changed !== null && paint.changed.size > 0, keep: (e) => isType(e) && paint.changed!.has(e.target!), version: paint.key },
        views,
        view: structureView,
        filterNote: membersFilterNote(detailsById.size),
        reading,
        memberWords: (mm) => memberTitle(mm, true),
        // The symbol of a type from its details when they are there (record, struct), else from its roof.
        typeLook: (e) => {
          const d = detailsOf(e.target ?? undefined);
          if (d) return { icon: typeIcon(d.kind), access: d.access, word: typeKindWord(d.kind) };
          const i = indexOf(e.target);
          const kind = i >= 0 && c.kind[i] === NodeKind.Building ? typeKindOfRoof(c.roof[i]) : null;
          return { icon: typeIcon(kind), access: null, word: kind ? typeKindWord(kind) : null };
        },
        projects: structureProjects(c, source),
        accessWords: accessWord,
      },
      shown,
    );
  };
  /**
   * The context menu of a member: its place in the code, the relations of the member where the model has some, and
   * the question to the agent. Nothing of the building's card: those act on the type, not on the member.
   */
  const openMemberMenu = (typeId: string, memberId: string, anchor: HTMLElement) => {
    const d = detailsOf(typeId);
    const member = d?.members.find((x) => x.id === memberId);
    if (!d || !member) return;
    const words = memberMenuWords();
    const name = memberLabel(member.name, member.kind, typeSimpleName(typeId));
    const items: { label: string; hint?: string; onPick(): void }[] = [{ label: words.showCode, onPick: () => pickMember(typeId, memberId, true) }];
    if ((member.callers ?? 0) + (member.callees ?? 0) > 0) {
      items.push({
        label: words.relations,
        onPick: () => {
          // The arcs of the lens Relations start at the floor being read.
          if (app.scene.lens !== "relations") setLens("relations");
          pickMember(typeId, memberId, true);
        },
      });
    }
    if (!lacks("agent")) {
      items.push({
        label: askLabel(),
        onPick: () => {
          const i = app.indexOf(typeId);
          const text = askText(`${d.qualifiedName}.${name}`, memberAskKind(member.kind), i === undefined ? "" : whereOf(i));
          void openQuestion(text, anchor);
        },
      });
    }
    openMenu(doc, anchor.isConnected ? anchor : structurePanel.root, items, memberMenuLabel(name));
  };
  /**
   * The context menu of an entry: fly there, a bookmark, and the actions of the selection card for it (the city has no
   * menu of its own; the card is where its actions are). The entry is selected first, without a flight; a type waits a
   * moment for its details, which the card's actions need. Where the card makes way for the panel (a narrow window),
   * the panel closes and the focus goes to the card's actions.
   */
  const openStructureMenu = (target: string, anchor: HTMLElement) => {
    const i = app.indexOf(target);
    const c = city();
    if (i === undefined || !c) return;
    if (app.scene.select.length !== 1 || app.scene.select[0] !== target) app.select(i);
    const actionsSelector = "#card .card-actions button, #card .understood-buttons button";
    const show = () => {
      // Selecting wrote the rows anew: the row of the entry now, else the box of the tree.
      const at = structurePanel.rowOf(target) ?? (anchor.isConnected ? anchor : structurePanel.root);
      if (card.hidden && i !== 0) {
        ctx.setPanel(null);
        card.querySelector<HTMLElement>(".card-actions button")?.focus();
        say(structureOnCard(app.labelOf(i)));
        return;
      }
      const words = structureMenuWords();
      const items: { label: string; hint?: string; onPick(): void }[] = [{ label: words.flyThere, onPick: () => go(i) }];
      if (!lacks("save") && c.stage === "full") items.push({ label: words.bookmark, onPick: () => openBookmarkForm() });
      for (const b of card.querySelectorAll<HTMLButtonElement>(actionsSelector)) {
        const label = b.textContent ?? "";
        if (label === "" || b.disabled) continue;
        items.push({
          label,
          ...(b.title ? { hint: b.title } : {}),
          // The card may have been written anew meanwhile: the button of the same name now, else the one seen.
          onPick: () => ([...card.querySelectorAll<HTMLButtonElement>(actionsSelector)].find((x) => x.textContent === label) ?? b).click(),
        });
      }
      openMenu(doc, at, items, structureMenuLabel(app.labelOf(i)));
    };
    if (c.kind[i] !== NodeKind.Building || detailsOf(target)) return show();
    let done = false;
    const finish = () => {
      if (done) return;
      done = true;
      off();
      show();
    };
    const off = app.subscribe((e) => {
      if (e.type === "details" && e.details?.id === target) queueMicrotask(finish);
    });
    setTimeout(finish, 1500);
  };
}
