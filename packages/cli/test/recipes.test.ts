import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { RECIPES } from "@codecivitas/server";
import { parseArgs } from "../src/args.js";
import {
  installFailed,
  installSkills,
  installText,
  isUntouched,
  recipeListText,
  skillFile,
  skillFolders,
} from "../src/recipe-files.js";
import { helpText } from "../src/text.js";

const terminal = { interactive: true };
const made: string[] = [];
afterEach(() => {
  for (const dir of made.splice(0)) rmSync(dir, { recursive: true, force: true });
});
function folder(): string {
  const dir = mkdtempSync(join(tmpdir(), "codecivitas-recipes-"));
  made.push(dir);
  return dir;
}
const at = (dir: string, host: ".claude" | ".agents", skill = "codecivitas-can-it-go") => join(dir, host, "skills", skill, "SKILL.md");

describe("codecivitas recipes: the command line", () => {
  it("lists, shows and installs", () => {
    expect(parseArgs(["recipes"], terminal)).toEqual({ kind: "recipes-list" });
    expect(parseArgs(["recipes", "can-it-go"], terminal)).toEqual({ kind: "recipes-show", name: "can-it-go" });
    expect(parseArgs(["recipes", "what-breaks", "Shop.Billing.Invoice"], terminal)).toEqual({ kind: "recipes-show", name: "what-breaks", target: "Shop.Billing.Invoice" });
    expect(parseArgs(["recipes", "onboarding", "the", "billing", "part"], terminal)).toMatchObject({ target: "the billing part" });
    expect(parseArgs(["recipes", "install"], terminal)).toEqual({ kind: "recipes-install", folder: null, user: false, force: false });
    expect(parseArgs(["recipes", "install", "../app", "--for", "codex", "--force"], terminal)).toEqual({ kind: "recipes-install", folder: "../app", user: false, host: "codex", force: true });
    expect(parseArgs(["recipes", "install", "--user", "--for=claude"], terminal)).toEqual({ kind: "recipes-install", folder: null, user: true, host: "claude", force: false });
  });

  it("refuses what does not go together", () => {
    for (const argv of [
      ["recipes", "install", "--for", "nobody"],
      ["recipes", "install", "here", "--user"],
      ["recipes", "install", "a", "b"],
      ["recipes", "install", "--sample"],
      ["recipes", "--user"],
      ["recipes", "can-it-go", "--force"],
      ["Shop.sln", "--force"],
      ["mcp", "--for", "codex"],
    ]) {
      expect(parseArgs(argv, terminal).kind, argv.join(" ")).toBe("error");
    }
    // A folder of that name is still opened with ./recipes.
    expect(parseArgs(["./recipes"], terminal)).toMatchObject({ kind: "open", target: "./recipes" });
  });

  it("is in the help, and the list names every recipe", () => {
    expect(helpText("1.0.0", { platform: "linux", viaNpx: true })).toContain("codecivitas recipes install");
    for (const r of RECIPES) expect(recipeListText()).toContain(r.name);
  });
});

describe("codecivitas recipes install", () => {
  it("writes a skill per recipe for every host, and says it is up to date the second time", () => {
    const base = folder();
    const first = installSkills({ base, user: false }, false);
    expect(first.map((r) => r.outcome)).toEqual(Array(6).fill("written"));
    for (const host of [".claude", ".agents"] as const) {
      for (const r of RECIPES) expect(readFileSync(at(base, host, r.skill), "utf8")).toBe(skillFile(r));
    }
    // The front matter comes first, as hosts need it.
    expect(readFileSync(at(base, ".claude"), "utf8").startsWith("---\nname: codecivitas-can-it-go\n")).toBe(true);
    expect(installSkills({ base, user: false }, false).map((r) => r.outcome)).toEqual(Array(6).fill("unchanged"));
    expect(installFailed(first)).toBe(false);
    expect(installText(first, { base, user: false })).toContain("/codecivitas-can-it-go");
  });

  it("writes only the folder of the agent named", () => {
    for (const [host, dir, other] of [["claude", ".claude", ".agents"], ["codex", ".agents", ".claude"], ["opencode", ".agents", ".claude"]] as const) {
      const base = folder();
      expect(installSkills({ base, user: false, host }, false)).toHaveLength(3);
      expect(existsSync(at(base, dir))).toBe(true);
      expect(existsSync(join(base, other))).toBe(false);
    }
  });

  it("replaces an older version nobody touched, but keeps what the user changed", () => {
    const base = folder();
    installSkills({ base, user: false, host: "codex" }, false);
    const file = at(base, ".agents");
    const written = readFileSync(file, "utf8");
    expect(isUntouched(written)).toBe(true);
    // Git may have turned the line ends.
    writeFileSync(file, written.replace(/\n/g, "\r\n"));
    expect(isUntouched(readFileSync(file, "utf8"))).toBe(true);

    writeFileSync(file, `${written}My own rule.\n`);
    const kept = installSkills({ base, user: false, host: "codex" }, false);
    expect(kept.filter((r) => r.outcome === "kept")).toHaveLength(1);
    expect(readFileSync(file, "utf8")).toContain("My own rule.");
    expect(installFailed(kept)).toBe(false);

    // A file of an earlier version: its checksum fits its own text.
    const older = olderVersion(written);
    writeFileSync(file, older);
    expect(installSkills({ base, user: false, host: "codex" }, false).filter((r) => r.outcome === "updated")).toHaveLength(1);
    expect(readFileSync(file, "utf8")).toBe(written);

    writeFileSync(file, "mine\n");
    expect(installSkills({ base, user: false, host: "codex" }, true).filter((r) => r.outcome === "updated")).toHaveLength(1);
    expect(readFileSync(file, "utf8")).toBe(written);
  });

  it("writes nothing through a link of the project", () => {
    const base = folder();
    const elsewhere = folder();
    symlinkSync(elsewhere, join(base, ".agents"), process.platform === "win32" ? "junction" : "dir");
    const results = installSkills({ base, user: false, host: "codex" }, true);
    expect(results.map((r) => r.outcome)).toEqual(["link", "link", "link"]);
    expect(existsSync(join(elsewhere, "skills"))).toBe(false);
    expect(installFailed(results)).toBe(true);
  });

  it("says when a file cannot be written", () => {
    const base = folder();
    writeFileSync(join(base, ".agents"), "a file where the folder belongs");
    const results = installSkills({ base, user: false, host: "codex" }, false);
    expect(results.every((r) => r.outcome === "failed")).toBe(true);
    expect(installText(results, { base, user: false, host: "codex" })).toContain("not written");
  });

  it("installs for the user below the home folder, following CLAUDE_CONFIG_DIR", () => {
    const home = folder();
    const config = join(folder(), "claude-config");
    mkdirSync(config);
    const place = { base: home, user: true, claudeConfigDir: config };
    expect(skillFolders(place).map((f) => f.shown)).toEqual(["$CLAUDE_CONFIG_DIR/skills", "~/.agents/skills"]);
    installSkills(place, false);
    expect(existsSync(join(config, "skills", "codecivitas-onboarding", "SKILL.md"))).toBe(true);
    expect(existsSync(at(home, ".agents"))).toBe(true);
    expect(existsSync(join(home, ".claude"))).toBe(false);
    // A project install does not look at it.
    expect(skillFolders({ base: home, user: false, claudeConfigDir: config }).map((f) => f.shown)).toEqual([".claude/skills", ".agents/skills"]);
  });
});

/** The file as an earlier version would have written it: other text, with its own checksum. */
function olderVersion(written: string): string {
  const marker = /^<!-- installed by "codecivitas recipes install"; checksum ([0-9a-f]{16}) -->\n/m.exec(written)!;
  const plain = written.replace(marker[0], "").replace("## How to report", "## How to report (older)");
  const sum = createHash("sha256").update(plain).digest("hex").slice(0, 16);
  return plain.replace("---\n\n", `---\n${marker[0].replace(marker[1]!, sum)}\n`);
}
