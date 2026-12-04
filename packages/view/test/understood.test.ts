import { afterEach, describe, expect, it } from "vitest";
import { Flag, NodeKind, type CityPackage, type UnderstoodMessage } from "@codecivitas/core";
import {
  paintUnderstood,
  Reading,
  readUnderstood,
  stationTypes,
  tourMarks,
  UNDERSTOOD_COLORS,
  understoodCard,
  understoodLegend,
  understoodRefusal,
} from "../src/app/understood.js";
import { setLocale } from "../src/i18n/i18n.js";
import { NodeState } from "../src/render/types.js";

afterEach(() => setLocale("en"));

/** Land, a district, five buildings (the last one generated). */
function city(): CityPackage {
  const kind = Uint8Array.from([NodeKind.Land, NodeKind.District, NodeKind.Building, NodeKind.Building, NodeKind.Building, NodeKind.Building, NodeKind.Building]);
  const flags = new Uint16Array(7);
  flags[6] = Flag.Generated;
  return { stage: "full", nodeCount: 7, kind, flags, color: new Uint16Array(7), palette: ["#000000"] } as unknown as CityPackage;
}
const ids = ["~root", "~n", "t:a", "t:b", "t:c", "t:d", "t:g"];
const indexOf = (id: string) => (ids.includes(id) ? ids.indexOf(id) : undefined);

const message = (over: Partial<UnderstoodMessage> = {}): UnderstoodMessage => ({
  type: "understood",
  basis: 1,
  types: [
    { id: "t:a", state: "understood", at: "2026-11-29T10:00:00Z" },
    { id: "t:b", state: "changed", at: "2026-11-29T10:00:00Z" },
    { id: "t:c", state: "unchecked", why: "version", at: "2026-11-29T10:00:00Z" },
  ],
  missing: 0,
  undo: [],
  ...over,
});
const context = { changedFiles: 0, moved: false, fingerprint: true as boolean | undefined };

describe("understood in the window", () => {
  it("lights what is not marked, darkens what is understood, and marks change by a pattern, not by colour alone", () => {
    const paint = paintUnderstood(city(), readUnderstood(message()), indexOf);
    const colour = (i: number) => paint.palette![paint.colors![i]!];
    expect(paint.daylight).toBe("dusk");
    expect([colour(2), paint.states![2]]).toEqual([UNDERSTOOD_COLORS.understood, 0]);
    expect([colour(3), paint.states![3]]).toEqual([UNDERSTOOD_COLORS.changed, NodeState.Highlighted | NodeState.Hatched]);
    expect([colour(4), paint.states![4]]).toEqual([UNDERSTOOD_COLORS.understood, NodeState.Dotted]);
    expect([colour(5), paint.states![5]]).toEqual([UNDERSTOOD_COLORS.unmarked, NodeState.Highlighted]);
    expect(paint.states![6]).toBe(NodeState.Dimmed);
    expect(paint.states![1]).toBe(0);
    expect(paint.arcs).toEqual([]);
  });

  it("names in the legend only what is on screen, and never counts what is understood", () => {
    const texts = (m: UnderstoodMessage) => understoodLegend(city(), readUnderstood(m)).map((i) => i.text);
    expect(texts(message({ types: [] }))).toEqual(["nothing marked yet: “I understand this” on a building's card", "bright: not marked yet", "dark: understood, unchanged", "faded: generated code, left out"]);
    expect(texts(message({ missing: 2 }))).toContain("2 marks are for types not in this analysis; they are kept");
    expect(texts(message())).toContain("violet, hatched: changed since you understood it");
    expect(texts(message()).join(" ")).not.toMatch(/%|\d+ of /);
  });

  it("offers on the card what fits the state, and undo after a change", () => {
    const data = readUnderstood(message({ undo: ["t:b", "t:d"] }));
    const actions = (id: string, c = context) => understoodCard(data, id, c).buttons.map((b) => b.action);
    expect(actions("t:x")).toEqual(["mark"]);
    // Nothing to mark before the details of the type are there.
    expect(actions("t:x", { ...context, fingerprint: undefined })).toEqual([]);
    expect(actions("t:b", { ...context, fingerprint: undefined })).toEqual(["remove", "undo"]);
    expect(understoodCard(data, "t:x", context).text).toBeNull();
    // A mark that holds is not renewed; one that lapsed is.
    expect(actions("t:a")).toEqual(["remove"]);
    expect(actions("t:b")).toEqual(["mark", "remove", "undo"]);
    expect(actions("t:c")).toEqual(["mark", "remove"]);
    expect(actions("t:c", { ...context, fingerprint: false })).toEqual(["remove"]);
    expect(actions("t:d")).toEqual(["mark", "undo"]);
    expect(understoodCard(data, "t:b", context).text).toContain("Changed since you understood it");
    expect(understoodCard(data, "t:c", context).notes[0]).toContain("fingerprint version");
    expect(understoodCard(data, "t:x", { ...context, fingerprint: false }).notes[0]).toContain("cannot tell later");
    expect(actions("t:a")).not.toContain("mark");
    expect(understoodCard(readUnderstood(message({ readOnly: true })), "t:b", context).buttons).toEqual([]);
  });

  it("does not say 'unchanged' without saying that it is by the last analysis", () => {
    const data = readUnderstood(message());
    expect(understoodCard(data, "t:a", context).text).toContain("By the last analysis");
    expect(understoodCard(data, "t:a", { ...context, changedFiles: 2 }).notes.join(" ")).toContain("Source files changed after this analysis");
    expect(understoodCard(data, "t:c", context).text).not.toContain("unchanged");
    setLocale("de");
    expect(understoodCard(data, "t:a", context).text).toContain("Laut letzter Analyse");
    expect(understoodCard(data, "t:c", context).text).toContain("nicht feststellbar");
  });

  it("notices when the code changed under the reader's hands", () => {
    const r = new Reading();
    r.select("t:a");
    expect(r.details("t:a", "2:aaaa")).toBe(false);
    expect(r.details("t:a", "2:aaaa")).toBe(false);
    expect(r.details("t:a", "2:bbbb")).toBe(true);
    expect(r.moved("t:a")).toBe(true);
    r.seen("t:a");
    expect(r.moved("t:a")).toBe(false);
    // Selected anew, the reader starts with the code as it is.
    r.details("t:a", "2:cccc");
    r.select("t:b");
    r.select("t:a");
    expect(r.details("t:a", "2:dddd")).toBe(false);
    // Another version of the fingerprints says nothing about the code.
    expect(r.details("t:a", "3:eeee")).toBe(false);
    // A renamed type stays the one being read.
    r.follow((id) => (id === "t:a" ? "t:z" : undefined));
    expect(r.details("t:z", "3:ffff")).toBe(true);
    r.follow((id) => (id === "t:z" ? "t:a" : undefined));
    r.seen("t:a");
    expect(r.moved("t:a")).toBe(false);
    // Details of another type, or without a fingerprint, say nothing.
    expect(r.details("t:b", "eeee")).toBe(false);
    expect(r.details("t:a", undefined)).toBe(false);
  });

  it("takes the types of a station from its evidence and selection, a member standing for its type", () => {
    const types = stationTypes(city(), [{ id: "m:x", label: "D.Run", type: "t:d" }, { id: "t:a", label: "A" }, { id: "~n", label: "District" }], ["t:a", "t:b"], indexOf, (i) => ids[i]!.toUpperCase());
    expect(types).toEqual([{ id: "t:d", name: "T:D" }, { id: "t:a", name: "T:A" }, { id: "t:b", name: "T:B" }]);
  });

  it("marks one type at a station with one click, and several only one by one from a menu", () => {
    const data = readUnderstood(message());
    const one = tourMarks(data, [{ id: "t:d", name: "D" }])!;
    expect(one).toMatchObject({ label: "I understand D", direct: true, items: [{ id: "t:d", action: "mark" }] });
    // Taking a mark away is never a single click.
    expect(tourMarks(data, [{ id: "t:a", name: "A" }])).toMatchObject({ direct: false, items: [{ action: "remove", label: "A: remove mark" }] });
    expect(tourMarks(data, [{ id: "t:b", name: "B" }])).toMatchObject({ direct: true, items: [{ action: "mark" }] });
    const many = tourMarks(readUnderstood(message({ undo: ["t:a"] })), [{ id: "t:a", name: "A" }, { id: "t:d", name: "D" }])!;
    expect(many.direct).toBe(false);
    expect(many.items.map((i) => `${i.id} ${i.action}`)).toEqual(["t:a remove", "t:a undo", "t:d mark"]);
    expect(tourMarks(data, [])).toBeNull();
    expect(tourMarks(null, [{ id: "t:a", name: "A" }])).toBeNull();
    expect(tourMarks(readUnderstood(message({ readOnly: true })), [{ id: "t:a", name: "A" }])).toBeNull();
  });

  it("says a refusal in the language of the window", () => {
    setLocale("de");
    expect(understoodRefusal("understood-outdated", "x")).toContain("neue Analyse");
    expect(understoodRefusal("understood-refused", "At most 20000")).toBe("At most 20000");
    expect(understoodRefusal("bad-todo", "x")).toBeNull();
  });
});
