/**
 * What the agent reads about tours: in `look`, as the answer of `codecivitas_tour` and of its `wait`. Plain
 * lines from the state the windows see (`TourInfo`), no state of its own.
 */

import {
  REPAIR_TOUR_NAME,
  type TourFileInfo,
  type TourInfo,
  type TourOrigin,
  type TourPauseReason,
} from "@codecivitas/core";

const PAUSED: Record<TourPauseReason, string> = {
  user: "paused by the user, who looks around in the city (moved, searched or clicked)",
  button: "paused by the user with the pause button",
  agent: "paused by you",
  question: "paused: the user asked a question",
  "no-view": "paused: no window was open to show it",
  edit: "paused: the user is editing the tour in the window",
};

const ORIGIN: Record<TourOrigin, string> = { agent: "by an agent, unchecked wording", reviewed: "reviewed", generated: "generated" };

/**
 * A tour the user composed in the window and has not saved yet (`tour.edit` `new`): the server
 * holds it as `reviewed` without a file, and only a person's `new` makes such a tour (a saved one has its file, the
 * agent's are `agent`, made ones `generated`). The window calls it "your own tour" by the same rule.
 */
const composedUnsaved = (info: Pick<TourInfo, "file" | "origin">): boolean => !info.file && info.origin === "reviewed";

/** "1 station", "3 stations". */
const stationsText = (n: number): string => `${n} ${n === 1 ? "station" : "stations"}`;

/** One quoted line of user text, cut and without line breaks. */
function quoted(text: string, max = 300): string {
  const line = text.replace(/\s+/g, " ").trim();
  return `"${line.length > max ? `${line.slice(0, max - 1)}…` : line}"`;
}

/**
 * The lines about the running tour and the saved ones. A question in `info` that the agent has not read is given in
 * full with the way to answer it. `speech`: whether the leading view can speak (`ViewCapabilities.speech`); left out
 * without a view.
 */
export function tourLookLines(info: TourInfo | null, files: readonly TourFileInfo[], now: number = Date.now(), speech?: boolean, builtins: readonly TourFileInfo[] = []): string[] {
  const out: string[] = [];
  if (info) {
    const station = info.stations[info.index];
    const where = `station ${info.index + 1}/${info.total}${station ? ` "${station.title}"` : ""}${station?.branch ? " (your detour)" : ""}`;
    let state: string;
    if (info.state === "playing") state = "playing; the window moves on by itself when the text is done";
    else if (info.state === "paused") {
      const why = info.pausedBy === "agent" && info.agentAction === "show" ? "paused because you showed a scene of your own" : PAUSED[info.pausedBy ?? "user"];
      state = why + "; resume plays this station again";
    }
    else if (info.state === "waiting") state = `waiting for station ${info.stations.length + 1}: add it with codecivitas_tour do "add"`;
    else state = "ended";
    // The draft author a person's review kept (`draftedBy`): named, so an agent sees whose words a
    // person checked; it is never the agent's to set.
    const drafted = info.origin === "reviewed" && info.draftedBy ? `, drafted by ${quoted(info.draftedBy, 80)}` : "";
    // The user's own tour, not saved yet: the user's, not "reviewed" (no review was made). Not
    // "written by the user": a walk along a path the user took over keeps the words the window made for it.
    const composed = composedUnsaved(info);
    // A walk taken over says so (`madeFrom`): its texts are the window's, not the user's words.
    const walk = composed && info.madeFrom === "walk";
    const origin = walk
      ? "the user's own, taken over from a walk along a path, not saved yet"
      : composed
        ? "the user's own, composed in the window, not saved yet"
        : info.origin === "reviewed" && info.author
          ? `reviewed by ${quoted(info.author, 80)}${drafted}`
          : `${ORIGIN[info.origin]}${drafted}`;
    out.push(`Tour ${quoted(info.title, 120)} (${origin}, ${info.level}, ${info.lang}${info.file ? `, file ${info.file}` : ""}): ${where}, ${state}.`);
    if (composed) {
      // What the agent may do with it: play it, answer with a detour; its own add or save makes the tour its own.
      out.push(
        `${walk ? "The user took this tour over from a walk along a path of the lens Path in the window (its texts are the window's words, the user may not have read them yet)" : "The user composed this tour in the window (from views of the city, or by taking over a walk along a path of the lens Path)"}; it is the user's own, and nothing is written until the user saves it there. You may play it and answer questions with a detour (do "branch"). If you add stations (do "add") or save it (do "save"), it counts as yours (origin "agent", unchecked wording), so leave saving to the user unless asked.`,
      );
    }
    // A person edited it in the window: what the agent planned may have changed; its own save would undo a review.
    else if (info.edited === "unsaved") {
      out.push("The user is editing this tour in the window: texts, order or scenes may differ from what you planned; read the stations again before you change them. The edits are not saved yet.");
    } else if (info.edited === "saved") {
      out.push(
        `The user edited this tour in the window and saved it${info.file ? ` as ${info.file}` : ""}${info.origin === "reviewed" ? ", with its wording marked as reviewed by a person" : ""}.` +
          (info.origin === "reviewed" ? ` If you add stations or save it, it counts as yours again (origin "agent", unchecked).` : ""),
      );
    }
    // Its file changed on disk since it was read or saved here: a save would replace someone's version.
    if (info.file && info.fileChanged) {
      out.push(
        info.fileChanged === "changed"
          ? `Its file ${info.file} changed on disk since it was read here (for example by git pull): to change it, start it by name (do "start", name "${info.file}") to read that version, then save under "${info.file}" to replace it (a version a person reviewed: under another name).`
          : `Its file ${info.file} was removed on disk since it was read here: a save under "${info.file}" is refused once with that reason, the next one writes it anew.`,
      );
    }
    // What the leading window can do with the text: write it for the ear or for the eye.
    if (speech !== undefined && info.state !== "ended") {
      out.push(speech ? "The window can speak the text once the user turns sound on; it always shows it as subtitles, sentence by sentence." : "The window cannot speak: the text shows as subtitles only, sentence by sentence.");
    }
    const outdated = info.stations.map((s, i) => (s.missing && s.missing.length > 0 ? `${i + 1} (${s.missing.slice(0, 3).join(", ")}${s.missing.length > 3 ? " …" : ""})` : "")).filter(Boolean);
    if (outdated.length > 0) out.push(`Outdated stations, symbols gone from the model: ${outdated.join("; ")}. They play with what is left.`);
    const q = info.question;
    if (q && !q.read) {
      const ago = Math.max(0, Math.round((now - Date.parse(q.at)) / 1000));
      const at = info.stations[q.station];
      out.push(
        `Question of the user at station ${q.station + 1}${at ? ` "${at.title}"` : ""} (${ago}s ago): ${quoted(q.text)}. ` +
          `Answer in the window with codecivitas_tour do "branch" (a station whose text is your answer; it plays at once and the tour goes on after it by itself); or answer in the chat.`,
      );
    }
  }
  // Built-in tours: made from the model shown when they start, so they are always current.
  if (builtins.length > 0) {
    const list = builtins.map((b) => `${b.name} ${quoted(b.title, 60)} (${stationsText(b.stations)})`);
    out.push(`Built-in tours, made from the analysis when they start (codecivitas_tour do "start" with name): ${list.join("; ")}. ${REPAIR_TOUR_NAME} weighs the refactor list with the measured coverage and the Git changes.`);
  }
  if (files.length > 0) {
    const list = files.slice(0, 8).map((f) => `${f.name} ${quoted(f.title, 60)} (${stationsText(f.stations)}${f.outdated > 0 ? `, ${f.outdated} outdated` : ""})`);
    out.push(`Saved tours (codecivitas_tour do "start" with name): ${list.join("; ")}${files.length > 8 ? ` and ${files.length - 8} more` : ""}.`);
  }
  return out;
}
