/**
 * "Changed together" in the server: the commits of the history read for the lens Hotspots become pairs of buildings
 * (renames followed, generated files out), they travel with the history, and `look` says them for a selected type.
 * All names are invented.
 */
import { describe, expect, it } from "vitest";
import {
  buildCity,
  churnState,
  decodeChurn,
  encodeChurn,
  partnersOf,
  type CityChurn,
  type CityPackage,
} from "@codecivitas/core";
import { makeModel, tid } from "../../core/test/model-builder.js";
import { churnOf, churnOfAsync, LogReader, PathTable, TreeReader, type GitHistory } from "../src/churn.js";
import { SourceIndex } from "../src/construction.js";
import { togetherLook } from "../src/together-look.js";

const ref = (name: string) => `Shop|Shop.${name}`;
const model = makeModel(
  [{ name: "Shop" }, { name: "Shop.Tests", isTest: true }],
  [...["Sender", "Receiver", "Clock", "Timer"].map((name) => ({ project: "Shop", ns: "Shop", name })), { project: "Shop.Tests", ns: "Shop.Tests", name: "SenderTests" }],
  [[ref("Clock"), ref("Timer")]],
);
const city: CityPackage = buildCity(model).city;
const nodeOf = new Map<string, number>();
for (let i = 0; i < city.nodeCount; i++) nodeOf.set(city.strings[city.idRef[i]!]!, i);
const index = new SourceIndex(model, city, nodeOf);
const node = (name: string) => nodeOf.get(tid(ref(name)))!;
const label = (id: string) => city.strings[city.labelRef[nodeOf.get(id)!]!]!;

/** Commits, newest first: per file its path, or old and new path of a rename. */
function historyOf(commits: (string | [string, string])[][]): GitHistory {
  const headAt = 1_800_000_000;
  let log = "";
  commits.forEach((files, k) => {
    log += `\x1e${k.toString(16).padStart(40, "0")}\x1f${headAt - k * 86_400}\x1f${"e".repeat(40)}\x1f\0\n`;
    for (const f of files) log += typeof f === "string" ? `M\0${f}\0` : `R090\0${f[0]}\0${f[1]}\0`;
  });
  const table = new PathTable();
  const reader = new LogReader(table);
  reader.push(log);
  const tree = new TreeReader(table);
  tree.push(["Shop/Sender.cs", "Shop/Receiver.cs", "Shop/Clock.cs", "Shop/Timer.cs", "Shop.Tests/SenderTests.cs"].join("\0") + "\0");
  return { head: "f".repeat(40), headAt, windowDays: 365, since: headAt - 365 * 86_400, table, tracked: tree.end(), commits: reader.end(), authors: reader.authors, shallow: false, maxCommits: 10_000, ms: 0 };
}

const times = <T>(n: number, v: T): T[] => Array.from({ length: n }, () => v);
const history = historyOf([
  ...times(3, ["Shop/Sender.cs", "Shop/Receiver.cs", "Shop.Tests/SenderTests.cs"]),
  // The commit that renamed the receiver, and older ones under its old name.
  [["Shop/Inbox.cs", "Shop/Receiver.cs"], "Shop/Sender.cs"],
  ...times(3, ["Shop/Sender.cs", "Shop/Inbox.cs", "Shop.Tests/SenderTests.cs", "README.md"]),
  ["Shop/Clock.cs"],
]);

describe("changed together in the server", () => {
  const churn = churnOf(index, history, "");

  it("compares the commits of the history, following renames, and leaves tests out", () => {
    expect(churn.together).toMatchObject({ counted: 8, large: 0, tests: 2 });
    expect(partnersOf(churn.together, node("Sender"))).toEqual([{ node: node("Receiver"), shared: 7, own: 7, other: 7 }]);
  });

  it("gives the same in slices, and travels with the history", async () => {
    const sliced = await churnOfAsync(index, history, "");
    expect(sliced!.together).toEqual(churn.together);
    expect(decodeChurn(JSON.parse(JSON.stringify(encodeChurn(churn)))).together).toEqual(churn.together);
    expect(decodeChurn(encodeChurn(churnState(city, "pending"))).together).toBeUndefined();
  });

  const look = (h: CityChurn | null, name: string, id = tid(ref(name))) => togetherLook(city, h, nodeOf, [id], label);

  it("names the partners, the common commits and the days, as a hint", () => {
    const lines = look(churn, "Sender");
    expect(lines[0]).toBe(`Changed together with Sender = ${tid(ref("Sender"))}, no direct code relation found (commits between 2027-01-08 and 2027-01-15; a hint from the Git history, not a dependency):`);
    expect(lines[1]).toBe(`- Receiver = ${tid(ref("Receiver"))}: 7 commits together (7 changed Sender, 7 changed it)`);
    expect(lines[2]).toContain("Compared: 8 commits.");
    expect(lines).toHaveLength(3);
    expect(lines.join("\n")).not.toMatch(/depends on|coupled/i);
  });

  it("says what is not known instead of saying there is no partner", () => {
    expect(look(churnState(city, "pending"), "Sender")).toEqual(["Changed together: the Git history is still being read; look again for it."]);
    expect(look(churnState(city, "none", "no-git"), "Sender")).toEqual(["Changed together: not known, there is no Git history (no-git)."]);
    expect(look({ ...churn, together: { ...churn.together!, pairs: [], unknown: "no-relations" } }, "Sender")[0]).toContain("the model holds no relations");
    expect(look(churn, "Clock")).toEqual([expect.stringContaining("Changed together: no type is listed for Clock between 2027-01-08 and 2027-01-15")]);
    expect(look(churn, "SenderTests", tid("Shop.Tests|Shop.Tests.SenderTests"))).toEqual(["Changed together: SenderTests is in a test project; such types are not compared."]);
    expect(look(churn, "Sender", "p:Shop")).toEqual([]);
    expect(look(null, "Sender")).toEqual([]);
  });
});
