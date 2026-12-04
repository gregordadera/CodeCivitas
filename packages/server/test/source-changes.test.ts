// The changed lines of the source text in the code panel (idea 3), on real Git repositories in temp directories: which
// lines exactly, with CRLF, a byte order mark, removed lines, renames, new, ignored and binary files, a base of a
// branch, the other files of a partial type, a file saved meanwhile, and the messages of the server.
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import type { ServerMessage } from "@codecivitas/core";
import { CodeCivitasServer } from "../src/app.js";
import { changesOfSource, fileChanges, type FileChangesInput } from "../src/source-changes.js";
import { FakeView, shopWorkspace } from "./fixtures.js";

const cleanup: (() => unknown)[] = [];
afterEach(async () => {
  for (const f of cleanup.splice(0).reverse()) await f();
});

const git = (dir: string, ...args: string[]) => execFileSync("git", ["-C", dir, "-c", "user.name=t", "-c", "user.email=t@t", ...args], { encoding: "utf8" }).trim();

const numbered = (n: number, prefix = "line") => Array.from({ length: n }, (_, i) => `${prefix} ${i + 1};`);

function repo(files: Record<string, string>, autocrlf = "false") {
  const dir = mkdtempSync(join(tmpdir(), "codecivitas-changes-"));
  cleanup.push(() => rmSync(dir, { recursive: true, force: true }));
  git(dir, "init", "-q", "-b", "main");
  git(dir, "config", "core.autocrlf", autocrlf);
  const write = (path: string, text: string | Buffer) => {
    mkdirSync(dirname(join(dir, path)), { recursive: true });
    writeFileSync(join(dir, path), text);
  };
  for (const [path, text] of Object.entries(files)) write(path, text);
  git(dir, "add", "-A");
  git(dir, "commit", "-qm", "base");
  return { dir, write };
}

/** The changes of a whole file as it is on disk, as if the panel showed all of it. */
function ask(dir: string, path: string, more: Partial<FileChangesInput> = {}) {
  const lines = readFileSync(join(dir, path), "utf8").split(/\r?\n/);
  if (lines.at(-1) === "") lines.pop();
  return fileChanges({ git: "git", solutionDir: dir, path, shown: { startLine: 1, text: lines.join("\n") }, ...more });
}

/** Line 3 replaced, two lines new after line 6, lines 9 and 10 gone, the last line gone. */
const edited = (old: string[]) => [...old.slice(0, 2), "three changed;", ...old.slice(3, 6), "new a;", "new b;", ...old.slice(6, 8), ...old.slice(10, -1)];
const EXPECTED = {
  state: "changed",
  changed: [[3, 3]],
  added: [[7, 8]],
  // "line 11;" stands on line 11 now (+2 -2): the two lines were above it. The last line was above the end, 22.
  removed: [[11, 2], [20, 1]],
};

describe("changed lines of a file", () => {
  it("marks exactly the changed, added and removed lines", async () => {
    const old = numbered(20);
    const { dir, write } = repo({ "src/A.cs": `${old.join("\n")}\n` });
    write("src/A.cs", `${edited(old).join("\n")}\n`);
    const r = (await ask(dir, "src/A.cs"))!;
    expect(r).toMatchObject(EXPECTED);
    expect(r.base).toEqual({ kind: "uncommitted", commit: git(dir, "rev-parse", "HEAD").slice(0, 10) });
  });

  it("is not misled by CRLF, by a byte order mark or by settings that join hunks", async () => {
    const old = numbered(20);
    for (const autocrlf of ["false", "true"]) {
      const { dir, write } = repo({ "A.cs": `﻿${old.join("\r\n")}\r\n` }, autocrlf);
      git(dir, "config", "diff.interHunkContext", "5");
      git(dir, "config", "diff.noprefix", "true");
      write("A.cs", `﻿${edited(old).join("\r\n")}\r\n`);
      expect(await ask(dir, "A.cs")).toMatchObject(EXPECTED);
    }
    // Saved with LF where the commit has CRLF and autocrlf converts: nothing is a changed line.
    const { dir, write } = repo({ "A.cs": "a;\r\nb;\r\n" }, "true");
    write("A.cs", "a;\nb;\n");
    expect(await ask(dir, "A.cs")).toMatchObject({ state: "unchanged", added: [], changed: [], removed: [] });
  });

  it("marks removed lines above the first line and a change of the first line behind a byte order mark", async () => {
    const { dir, write } = repo({ "A.cs": "a;\nb;\nc;\n", "B.cs": "﻿a;\nb;\n" });
    write("A.cs", "b;\nc;\n");
    write("B.cs", "﻿A;\nb;\n");
    expect(await ask(dir, "A.cs")).toMatchObject({ state: "changed", removed: [[1, 1]], added: [], changed: [] });
    expect(await ask(dir, "B.cs")).toMatchObject({ state: "changed", changed: [[1, 1]] });
  });

  it("follows a renamed and edited file, staged or committed", async () => {
    const old = numbered(30);
    const { dir, write } = repo({ "src/Old name.cs": `${old.join("\n")}\n` });
    git(dir, "mv", "src/Old name.cs", "src/New.cs");
    write("src/New.cs", `${[...old.slice(0, 4), "five changed;", ...old.slice(5)].join("\n")}\n`);
    expect(await ask(dir, "src/New.cs")).toMatchObject({ state: "changed", changed: [[5, 5]], added: [], removed: [], renamedFrom: "src/Old name.cs" });
  });

  it("says that a file is new, ignored, binary or unchanged instead of guessing", async () => {
    const { dir, write } = repo({ "A.cs": "a;\n", ".gitignore": "gen/\n", "Bin.cs": Buffer.from([0x61, 0, 0x62]).toString() });
    write("New.cs", "x;\ny;\n");
    write("Staged.cs", "x;\n");
    git(dir, "add", "Staged.cs");
    write("gen/G.cs", "g;\n");
    write("Bin.cs", "a\0c\n");
    expect(await ask(dir, "New.cs")).toMatchObject({ state: "new", added: [[1, 2]] });
    expect(await ask(dir, "Staged.cs")).toMatchObject({ state: "new", added: [[1, 1]] });
    expect(await ask(dir, "gen/G.cs")).toMatchObject({ state: "untracked", added: [] });
    expect(await ask(dir, "Bin.cs")).toMatchObject({ state: "binary", added: [], changed: [] });
    expect(await ask(dir, "A.cs")).toMatchObject({ state: "unchanged" });
  });

  it.runIf(process.platform === "win32")("finds a file whose path the model spells in another case", async () => {
    const { dir, write } = repo({ "Src/A.cs": "a;\nb;\n" });
    write("Src/A.cs", "a;\nB;\n");
    expect(await ask(dir, "src/a.cs")).toMatchObject({ state: "changed", changed: [[2, 2]] });
  });

  it("marks nothing when the file is not the text shown any more", async () => {
    const { dir, write } = repo({ "A.cs": "a;\nb;\nc;\n" });
    write("A.cs", "a;\nB;\nc;\n");
    const r = await fileChanges({ git: "git", solutionDir: dir, path: "A.cs", shown: { startLine: 1, text: "a;\nb;\nc;" } });
    expect(r).toMatchObject({ state: "unmatched", added: [], changed: [], removed: [] });
  });

  it("compares with the base of the branch for a review, and with HEAD once that is no ancestor", async () => {
    const { dir, write } = repo({ "A.cs": "a;\nb;\nc;\n1;\n2;\n3;\n4;\n5;\n" });
    const base = git(dir, "rev-parse", "HEAD");
    git(dir, "checkout", "-qb", "feature");
    write("A.cs", "a;\nB;\nc;\n1;\n2;\n3;\n4;\n5;\n");
    git(dir, "commit", "-qam", "on the branch");
    write("A.cs", "a;\nB;\nc;\n1;\n2;\n3;\n4;\n5;\nd;\n");
    const review = { reviewRef: "main" };
    expect(await ask(dir, "A.cs", review)).toMatchObject({ state: "changed", changed: [[2, 2]], added: [[9, 9]], base: { kind: "branch", ref: "main", commit: base.slice(0, 10) } });
    expect(await ask(dir, "A.cs")).toMatchObject({ state: "changed", changed: [], added: [[9, 9]], base: { kind: "uncommitted" } });
    // The branch merged its base since: what main brought is no change of the branch.
    git(dir, "commit", "-qam", "more");
    git(dir, "checkout", "-q", "main");
    write("A.cs", "a;\nb;\nc;\n1;\nof main;\n3;\n4;\n5;\n");
    git(dir, "commit", "-qam", "on main");
    const tip = git(dir, "rev-parse", "HEAD");
    git(dir, "checkout", "-q", "feature");
    git(dir, "merge", "-q", "main", "-m", "merge");
    expect(await ask(dir, "A.cs", review)).toMatchObject({ changed: [[2, 2]], added: [[9, 9]], base: { commit: tip.slice(0, 10) } });
    // On main itself, or on a line of work main does not know, only the uncommitted work counts.
    git(dir, "checkout", "-q", "main");
    expect((await ask(dir, "A.cs", review))!.base.kind).toBe("uncommitted");
    git(dir, "checkout", "-qf", "--orphan", "other");
    git(dir, "commit", "-qm", "unrelated");
    expect((await ask(dir, "A.cs", review))!.base.kind).toBe("uncommitted");
    expect(base).not.toBe(tip);
  });

  it("compares no file Git is told not to look at, which it would answer from its index", async () => {
    for (const flag of ["--assume-unchanged", "--skip-worktree"]) {
      const { dir, write } = repo({ "A.cs": `${numbered(10).join("\n")}\n` });
      git(dir, "update-index", flag, "A.cs");
      write("A.cs", `completely;\ndifferent;\n`);
      expect(await ask(dir, "A.cs")).toMatchObject({ state: "untracked", added: [], removed: [] });
    }
  });

  it("marks nothing where Git reads another text than the panel, as with a working tree encoding", async () => {
    const utf16 = (s: string) => Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from(s, "utf16le")]).toString("latin1");
    const dir = mkdtempSync(join(tmpdir(), "codecivitas-wte-"));
    cleanup.push(() => rmSync(dir, { recursive: true, force: true }));
    git(dir, "init", "-q");
    writeFileSync(join(dir, ".gitattributes"), "*.cs text working-tree-encoding=UTF-16LE-BOM eol=lf\n");
    writeFileSync(join(dir, "A.cs"), Buffer.from(utf16("a\nb\nc\nd\ne\n"), "latin1"));
    git(dir, "add", "-A");
    git(dir, "commit", "-qm", "base");
    writeFileSync(join(dir, "A.cs"), Buffer.from(utf16("a\nb\nc\ne\n"), "latin1"));
    expect(await ask(dir, "A.cs")).toMatchObject({ state: "unmatched", added: [], removed: [] });
  });

  it("says the removed lines of an emptied file", async () => {
    const { dir, write } = repo({ "A.cs": "a;\nb;\nc;\n" });
    write("A.cs", "");
    expect(await fileChanges({ git: "git", solutionDir: dir, path: "A.cs", shown: { startLine: 1, text: "" } })).toMatchObject({ state: "changed", removed: [[1, 3]] });
  });

  it("names the other files of a partial type that changed too", async () => {
    const { dir, write } = repo({ "A.cs": "a;\n", "A.B.cs": "b;\n", "A.C.cs": "c;\n" });
    write("A.B.cs", "B;\n");
    write("A.D.cs", "d;\n");
    const others = [{ index: 1, path: "A.B.cs" }, { index: 2, path: "A.C.cs" }, { index: 3, path: "A.D.cs" }];
    expect(await ask(dir, "A.cs", { others })).toMatchObject({ state: "unchanged", otherFiles: [1, 3] });
  });

  it.runIf(process.platform === "win32")("names another file of a partial type that Git spells in another case", async () => {
    const { dir } = repo({ "A.cs": "a;\n", "part.cs": "b;\n" });
    renameSync(join(dir, "part.cs"), join(dir, "Part.cs"));
    writeFileSync(join(dir, "Part.cs"), "B;\n");
    expect(await ask(dir, "A.cs", { others: [{ index: 1, path: "Part.cs" }] })).toMatchObject({ otherFiles: [1] });
  });

  it("works in a solution folder below the top of the repository", async () => {
    const { dir, write } = repo({ "app/A.cs": "a;\nb;\n" });
    write("app/A.cs", "a;\nb;\nc;\n");
    expect(await ask(join(dir, "app"), "A.cs")).toMatchObject({ state: "changed", added: [[3, 3]] });
  });

  it("takes the base of a review of the branch, and says when the file was saved after the analysis", async () => {
    const { dir, write } = repo({ "A.cs": "a;\nb;\n" });
    git(dir, "checkout", "-qb", "feature");
    write("A.cs", "a;\nB;\n");
    git(dir, "commit", "-qam", "work");
    const source = { path: "A.cs", language: "csharp", startLine: 1, text: "a;\nB;", type: "t:A", file: 0 };
    const store = { solutionDir: dir, model: { types: [{ id: "t:A", files: [{ path: "A.cs" }] }] } };
    const review = { state: "ready" as const, at: 0, base: { kind: "branch" as const, ref: "main", commit: "0000000000" }, rows: [], changed: { members: 0, types: 0, testMembers: 0, files: 0, unplacedFiles: 0, outsideLines: 0 }, cut: 0 };
    const input = { git: "git", store, source, review, savedSince: [] as string[] };
    expect(await changesOfSource(input)).toMatchObject({ base: { kind: "branch", ref: "main" }, changed: [[2, 2]] });
    expect((await changesOfSource(input))!.stale).toBeUndefined();
    expect(await changesOfSource({ ...input, savedSince: ["A.cs"] })).toMatchObject({ stale: true, changed: [[2, 2]] });
    // Without a review: the last commit.
    expect(await changesOfSource({ ...input, review: null })).toMatchObject({ state: "unchanged", base: { kind: "uncommitted" } });
    expect(await changesOfSource({ ...input, git: false })).toBeNull();
  });

  it("says nothing without a repository or without a commit", async () => {
    const dir = mkdtempSync(join(tmpdir(), "codecivitas-nogit-"));
    cleanup.push(() => rmSync(dir, { recursive: true, force: true }));
    writeFileSync(join(dir, "A.cs"), "a;\n");
    expect(await ask(dir, "A.cs")).toBeNull();
    git(dir, "init", "-q");
    expect(await ask(dir, "A.cs")).toBeNull();
  });

  it("gives back the old text from the marks, for many random edits", async () => {
    let seed = 7;
    const random = (n: number) => (seed = (seed * 48271) % 2147483647) % n;
    const old = numbered(60).map((l, i) => (i % 7 === 0 ? "}" : l));
    const { dir, write } = repo({ "A.cs": `${old.join("\r\n")}\r\n` });
    for (let round = 0; round < 25; round++) {
      const now = old.slice();
      for (let k = 0; k <= random(6); k++) {
        const at = random(now.length);
        const what = random(3);
        if (what === 0) now.splice(at, 1 + random(3));
        else if (what === 1) now.splice(at, 0, ...(random(2) ? ["}", ""] : [`new ${round}.${k};`]));
        else now[at] = `changed ${round}.${k};`;
      }
      write("A.cs", `${now.join("\r\n")}\r\n`);
      const r = (await ask(dir, "A.cs"))!;
      if (r.state === "unchanged") continue;
      expect(r.state).toBe("changed");
      const marked = new Set<number>();
      for (const [a, b] of [...r.added, ...r.changed]) for (let l = a; l <= b; l++) marked.add(l);
      // Every line not marked is a line of the old text, in order.
      let at = 0;
      for (let line = 1; line <= now.length; line++) {
        if (marked.has(line)) continue;
        const found = old.indexOf(now[line - 1]!, at);
        expect(found, `round ${round}, line ${line}`).toBeGreaterThanOrEqual(0);
        at = found + 1;
      }
      // And what Git itself counts as added is what is marked.
      const added = Number(git(dir, "diff", "--numstat", "HEAD", "--", "A.cs").split("\t")[0]);
      expect(marked.size).toBe(added);
    }
  }, 60_000);
});

describe("source.request with changes", () => {
  const SOURCE = "src/Shop.Core/Billing/InvoiceService.cs";
  const SERVICE = "t:Shop.Core|Shop.Billing.InvoiceService";

  it("sends source.changes after the text, only when asked", async () => {
    const ws = shopWorkspace();
    git(ws.dir, "init", "-q", "-b", "main");
    git(ws.dir, "config", "core.autocrlf", "false");
    git(ws.dir, "add", SOURCE, "Shop.sln");
    git(ws.dir, "commit", "-qm", "base");
    writeFileSync(join(ws.dir, SOURCE), readFileSync(join(ws.dir, SOURCE), "utf8").replace("// line 100\n", "// line 100 changed\n"));
    const app = new CodeCivitasServer({ home: ws.home, openBrowser: false, sources: false });
    cleanup.push(() => app.close());
    const modelPath = app.modelPathFor(ws.slnPath);
    mkdirSync(dirname(modelPath), { recursive: true });
    writeFileSync(modelPath, JSON.stringify(ws.model));
    await app.open(ws.slnPath);
    await app.endpoint.start();
    const view = await FakeView.connect(app.url);
    cleanup.push(() => view.close());
    await view.next("city", (m) => m.city.stage === "full");

    view.send({ type: "source.request", requestId: "s1", id: SERVICE });
    await view.next("source", (m) => m.requestId === "s1");
    view.send({ type: "source.request", requestId: "s2", id: SERVICE, changes: true });
    const changes = await view.next("source.changes", (m) => m.requestId === "s2", 10_000);
    expect(changes.changes).toMatchObject({ state: "changed", changed: [[100, 100]], added: [], removed: [] });
    const order = view.messages.filter((m: ServerMessage) => m.type === "source" || m.type === "source.changes").map((m) => `${m.type} ${(m as { requestId: string }).requestId}`);
    expect(order).toEqual(["source s1", "source s2", "source.changes s2"]);
    // A file renamed on disk: the request fails as before, and nothing else comes.
    renameSync(join(ws.dir, SOURCE), join(ws.dir, `${SOURCE}.bak`));
    view.send({ type: "source.request", requestId: "s3", id: SERVICE, changes: true });
    expect((await view.next("error", (m) => m.requestId === "s3")).code).toBe("missing-file");
  }, 30_000);
});
