/**
 * Programs are started by their absolute path, found on the absolute folders of the PATH only, so a program of the same
 * name in the current folder (a repository) never runs instead.
 */

import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, isAbsolute, join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { findExecutable, hardenProgramStarts, programPath, windowsProgram } from "../src/program.js";

const dirs: string[] = [];
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});
const temp = () => {
  const d = mkdtempSync(join(tmpdir(), "codecivitas-program-"));
  dirs.push(d);
  return d;
};
const exe = process.platform === "win32" ? ".EXE" : "";

describe("finding a program", () => {
  it("skips a relative folder of the PATH, so the current folder does not decide", () => {
    const here = temp();
    const bin = temp();
    writeFileSync(join(here, `tool${exe}`), "");
    writeFileSync(join(bin, `tool${exe}`), "");
    const cwd = process.cwd();
    process.chdir(here);
    try {
      const env = { PATH: [".", bin].join(delimiter), PATHEXT: ".EXE" };
      expect(findExecutable("tool", env)?.toLowerCase()).toBe(join(bin, `tool${exe}`).toLowerCase());
      expect(findExecutable("tool", { PATH: ".", PATHEXT: ".EXE" })).toBeNull();
      // A path the user typed counts from the current folder, and comes back absolute.
      const typed = findExecutable(`./tool${exe}`, env);
      expect(typed !== null && isAbsolute(typed)).toBe(true);
    } finally {
      process.chdir(cwd);
    }
  });

  it("gives the name back when the program is not there, so its start fails as before", () => {
    const empty = temp();
    mkdirSync(join(empty, "x"));
    expect(programPath("no-such-program-here", { PATH: empty })).toBe("no-such-program-here");
  });

  it("names the programs of Windows by their path in the system folder", () => {
    expect(windowsProgram("rundll32", { SystemRoot: "D:\\Win" })).toBe("D:\\Win\\System32\\rundll32.exe");
    expect(windowsProgram("taskkill", { SystemRoot: "relative" })).toBe("C:\\Windows\\System32\\taskkill.exe");
  });

  it("tells Windows to leave the current folder out of the search for a bare name", () => {
    const env: NodeJS.ProcessEnv = {};
    hardenProgramStarts(env, "win32");
    expect(env.NoDefaultCurrentDirectoryInExePath).toBe("1");
    const other: NodeJS.ProcessEnv = {};
    hardenProgramStarts(other, "linux");
    expect(other.NoDefaultCurrentDirectoryInExePath).toBeUndefined();
  });
});
