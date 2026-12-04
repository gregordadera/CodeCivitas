/**
 * `codecivitas recipes`: the recipes of the server (`recipes.ts` there) as text and as skill files, for agents that do
 * not list MCP prompts. A skill is a folder with a `SKILL.md`; which folders a host reads:
 *
 *   .claude/skills   Claude Code (OpenCode too)
 *   .agents/skills   Codex, OpenCode
 *
 * The installer writes only these files. A file the user changed stays (unless `--force`): the marker line carries a
 * checksum of what was written. Inside a project nothing is written through a link, as a repository is foreign data.
 */

import { createHash } from "node:crypto";
import { lstatSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { RECIPES, recipeSkill, type Recipe } from "@codecivitas/server";

export const SKILL_HOSTS = ["claude", "codex", "opencode"] as const;
export type SkillHost = (typeof SKILL_HOSTS)[number];

export interface InstallPlace {
  /** The project folder (or the home folder with `user`). */
  base: string;
  /** For all projects of the user: below the home folder, where links are the user's own and are followed. */
  user: boolean;
  /** Absent: every host. */
  host?: SkillHost;
  /** `CLAUDE_CONFIG_DIR`, which moves the user's `.claude` folder. */
  claudeConfigDir?: string | undefined;
}

/** The skill folders to write into, each as the steps from a root that is taken as it is. */
export function skillFolders(place: InstallPlace): { root: string; steps: string[]; shown: string }[] {
  const shown = (dir: string) => (place.user ? `~/${dir}` : dir);
  const claude =
    place.user && place.claudeConfigDir
      ? { root: resolve(place.claudeConfigDir), steps: ["skills"], shown: "$CLAUDE_CONFIG_DIR/skills" }
      : { root: resolve(place.base), steps: [".claude", "skills"], shown: shown(".claude/skills") };
  const agents = { root: resolve(place.base), steps: [".agents", "skills"], shown: shown(".agents/skills") };
  if (place.host === "claude") return [claude];
  if (place.host !== undefined) return [agents];
  return [claude, agents];
}

const MARKER = /^<!-- installed by "codecivitas recipes install"; checksum ([0-9a-f]{16}) -->\n/m;

const checksum = (text: string) => createHash("sha256").update(text).digest("hex").slice(0, 16);

/** The file as written: the skill with its marker line after the front matter. */
export function skillFile(recipe: Recipe): string {
  const marker = `<!-- installed by "codecivitas recipes install"; checksum ${checksum(recipeSkill(recipe))} -->`;
  return recipeSkill(recipe, marker);
}

/** Whether a file on disk is still what an installer wrote (this version or an earlier one). */
export function isUntouched(text: string): boolean {
  const lf = text.replace(/\r\n/g, "\n");
  const found = MARKER.exec(lf);
  if (!found) return false;
  return checksum(lf.slice(0, found.index) + lf.slice(found.index + found[0].length)) === found[1];
}

export type InstallOutcome = "written" | "updated" | "unchanged" | "kept" | "link" | "failed";

export interface InstalledSkill {
  /** Relative to the base, for the user to read. */
  path: string;
  outcome: InstallOutcome;
  why?: string;
}

function linkBelow(root: string, steps: string[]): boolean {
  let at = root;
  for (const step of steps) {
    at = join(at, step);
    try {
      if (lstatSync(at).isSymbolicLink()) return true;
    } catch {
      return false;
    }
  }
  return false;
}

export function installSkills(place: InstallPlace, force: boolean): InstalledSkill[] {
  const out: InstalledSkill[] = [];
  for (const folder of skillFolders(place)) {
    for (const recipe of RECIPES) {
      const steps = [...folder.steps, recipe.skill, "SKILL.md"];
      const path = `${folder.shown}/${recipe.skill}/SKILL.md`;
      const file = join(folder.root, ...steps);
      try {
        if (!place.user && linkBelow(folder.root, steps)) {
          out.push({ path, outcome: "link" });
          continue;
        }
        const wanted = skillFile(recipe);
        let there: string | null = null;
        try {
          there = readFileSync(file, "utf8");
        } catch (e) {
          if ((e as NodeJS.ErrnoException).code !== "ENOENT") throw e;
        }
        if (there !== null && there.replace(/\r\n/g, "\n") === wanted) {
          out.push({ path, outcome: "unchanged" });
          continue;
        }
        if (there !== null && !force && !isUntouched(there)) {
          out.push({ path, outcome: "kept" });
          continue;
        }
        mkdirSync(join(folder.root, ...steps.slice(0, -1)), { recursive: true });
        writeFileSync(file, wanted);
        out.push({ path, outcome: there === null ? "written" : "updated" });
      } catch (e) {
        out.push({ path, outcome: "failed", why: (e as NodeJS.ErrnoException).code ?? (e as Error).message });
      }
    }
  }
  return out;
}

const OUTCOME_TEXT: Record<InstallOutcome, string> = {
  written: "written",
  updated: "updated",
  unchanged: "up to date",
  kept: "kept: you changed it, or something else wrote it (--force replaces it)",
  link: "not written: a link in the project leads elsewhere",
  failed: "not written",
};

export function installText(results: InstalledSkill[], place: InstallPlace): string {
  const lines = results.map((r) => `  ${r.path}  ${OUTCOME_TEXT[r.outcome]}${r.why ? ` (${r.why})` : ""}`);
  const call = (host: SkillHost) => !place.host || place.host === host;
  const how: string[] = [];
  if (call("claude")) how.push(`  Claude Code   /codecivitas-can-it-go, or ask in plain words`);
  if (call("codex")) how.push(`  Codex         $codecivitas-can-it-go, or ask in plain words`);
  if (call("opencode")) how.push(`  OpenCode      ask in plain words`);
  return [
    `Recipes as skills${place.user ? " for all your projects" : ""}:`,
    ...lines,
    "",
    "Start a new agent session, then:",
    ...how,
    "The agent also needs CodeCivitas as an MCP server (codecivitas --help shows the line).",
  ].join("\n");
}

export function installFailed(results: InstalledSkill[]): boolean {
  return results.some((r) => r.outcome === "link" || r.outcome === "failed");
}

export function recipeListText(): string {
  const width = Math.max(...RECIPES.map((r) => r.name.length)) + 2;
  return [
    "Recipes for an agent:",
    ...RECIPES.map((r) => `  ${r.name.padEnd(width)}${r.summary}`),
    "",
    "  codecivitas recipes <name> [target]   Print one, to hand to any agent",
    "  codecivitas recipes install           Add them as skills to the project in this folder",
    "",
    "Hosts that list MCP prompts offer them as commands without installing anything.",
  ].join("\n");
}
