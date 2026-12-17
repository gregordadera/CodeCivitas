/**
 * Starting a program by its name without letting the folder it runs in choose the program.
 *
 * On Windows a bare name (`git`, `aicb`, `rundll32`) is looked up in the current folder of the process before the
 * PATH. CodeCivitas runs Git in the folder of the solution it shows, and the agent's server often runs in a repository:
 * a `git.exe` or `aicb.cmd` in that repository would run instead of the real program. So every program is found first,
 * on the absolute folders of the PATH only, and started by its absolute path; and `NoDefaultCurrentDirectoryInExePath`
 * tells Windows (and Node's own lookup, which follows it) to leave the current folder out for whatever is still started
 * by name, also by a child of ours.
 */

import { existsSync, statSync } from "node:fs";
import { delimiter, extname, isAbsolute, join, resolve, win32 } from "node:path";

/**
 * Sets `NoDefaultCurrentDirectoryInExePath` for this process and every process it starts (Windows): a bare program
 * name is not looked up in the current folder. Called once by each way in (the command line, the server).
 */
export function hardenProgramStarts(env: NodeJS.ProcessEnv = process.env, platform: NodeJS.Platform = process.platform): void {
  if (platform === "win32") env.NoDefaultCurrentDirectoryInExePath = "1";
}

/**
 * The file a command runs, as an absolute path: itself when it is a path (relative to the current folder, as typed by
 * the user), else the first match in an absolute folder of the PATH, with the endings of PATHEXT on Windows. A relative
 * PATH entry (".") is skipped: it would let the current folder decide. Null when there is none.
 */
export function findExecutable(command: string, env: NodeJS.ProcessEnv = process.env): string | null {
  const isFile = (p: string) => {
    try {
      return existsSync(p) && statSync(p).isFile();
    } catch {
      return false;
    }
  };
  const extensions = process.platform === "win32" && extname(command) === ""
    ? (env.PATHEXT ?? ".COM;.EXE;.BAT;.CMD").split(";").filter((e) => e !== "")
    : [""];
  const firstFile = (base: string) => extensions.map((e) => base + e).find(isFile) ?? null;
  if (isAbsolute(command) || command.includes("/") || command.includes("\\")) return firstFile(resolve(command));
  for (const entry of (env.PATH ?? env.Path ?? "").split(delimiter)) {
    const dir = entry.trim().replace(/^"|"$/g, "");
    if (dir === "" || !isAbsolute(dir)) continue;
    const hit = firstFile(join(dir, command));
    if (hit) return hit;
  }
  return null;
}

/**
 * A program of Windows itself (`rundll32`, `taskkill`) by its absolute path in the system folder: `%SystemRoot%`, an
 * absolute path, else `C:\Windows`.
 */
export function windowsProgram(name: "rundll32" | "taskkill", env: NodeJS.ProcessEnv = process.env): string {
  const root = env.SystemRoot ?? env.SYSTEMROOT ?? env.windir;
  return win32.join(root && win32.isAbsolute(root) ? root : "C:\\Windows", "System32", `${name}.exe`);
}

/** `findExecutable`, or the name itself when the program is not found: its start then fails as before ("not found"). */
export function programPath(command: string, env: NodeJS.ProcessEnv = process.env): string {
  return findExecutable(command, env) ?? command;
}
