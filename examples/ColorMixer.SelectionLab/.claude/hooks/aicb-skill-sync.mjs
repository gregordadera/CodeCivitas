#!/usr/bin/env node
/*
 * aicb-skill-sync - the Claude Code SessionStart hook that `aicb init` and the install_agent_hooks tool
 * install (shipped: the aicb binary embeds this very file).
 *
 * WHAT IT DOES. It keeps the project's aicb skill files in step with what the project's aicb server
 * serves, before the session's first prompt, and asks Claude Code to read its skill directories
 * again. It runs
 *
 *     aicb skills sync --auto --project <project dir>
 *
 * which starts no server, opens no solution and runs no analysis: the served tool set comes from the
 * project's .mcp.json aicb entry, the config DB and the binary's own tool catalog, all read without
 * writing. `--auto` is the automatic-caller mode - only files aicb wrote under .claude/skills are
 * rewritten, nothing is created or removed, and nothing is written when automatic skill sync is off
 * in the main settings, .mcp.json holds no aicb entry, or that entry starts another command than aicb.
 * Wired for `startup` only: on resume or clear the running server still serves what it read at its
 * own start, and a rendering of the CURRENT profile would contradict it until the next start.
 *
 * WHY reloadSkills. Claude Code runs skill discovery before SessionStart hooks finish (hooks
 * reference, SessionStart), so a skill this hook rewrites would otherwise be read in its old form.
 * The answer `{"hookSpecificOutput":{"hookEventName":"SessionStart","reloadSkills":true}}` makes it
 * re-scan the skill directories after the hooks complete. It is sent whenever aicb ran, also when it
 * changed nothing or exited non-zero: a re-scan of unchanged files costs nothing, and a non-zero exit
 * can follow a partial write.
 *
 * IT NEVER FAILS THE SESSION. aicb missing from PATH, a non-zero exit, a timeout, unreadable stdin:
 * every path ends in exit 0. On SessionStart plain stdout becomes model context, so stdout carries
 * the JSON answer and nothing else; aicb's own output goes to stderr (shown only in verbose mode).
 *
 * TEST SEAM: AICB_SKILL_SYNC_COMMAND, a JSON array, replaces the `aicb` command (for example
 * ["dotnet", "<path>/AIContextBuilder.Console.dll"] to run a built tree). The selftest uses it.
 */
import { spawnSync } from 'node:child_process';
import { readFileSync, realpathSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

/** How long the sync may take before the session goes on without it (milliseconds). */
export const SYNC_TIMEOUT_MS = 45000;

/** The hook's answer when aicb ran. */
export const RELOAD_ANSWER = JSON.stringify({
  hookSpecificOutput: { hookEventName: 'SessionStart', reloadSkills: true },
});

/** The command prefix: the seam's JSON array, else plain `aicb` from PATH. */
export function commandPrefix(env) {
  const raw = env.AICB_SKILL_SYNC_COMMAND;
  if (raw) {
    try {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed) && parsed.length > 0 && parsed.every((p) => typeof p === 'string')) return parsed;
    } catch {
      // A broken seam value falls back to the real command rather than failing the session.
    }
  }
  return ['aicb'];
}

/** The project directory: CLAUDE_PROJECT_DIR, else the payload's cwd, else this process's. */
export function projectDir(env, payload) {
  return env.CLAUDE_PROJECT_DIR || (payload && typeof payload.cwd === 'string' && payload.cwd) || process.cwd();
}

// A batch file's arguments are re-read by cmd.exe twice (the /c line and the batch's own %*), and
// quoting does not protect `%` (variable expansion) or `!` (delayed expansion) there, nor a
// line break; `"` cannot be quoted at all. An argument holding any of them is not passed to a
// batch file (the sync is skipped, as if aicb were missing), never escaped: escaping cmd is the
// class of bug (BatBadBut) that made Node refuse to spawn a .cmd without a shell.
const BATCH_UNSAFE = /[%!"\r\n\0]/;

/**
 * How a bare command is started on Windows ('aicb' with only aicb.cmd on PATH, 162.92). Node's
 * spawn without a shell tries `.com` and `.exe` only, and refuses a `.cmd`/`.bat` outright, so a
 * shim install was never started. The command is resolved the way cmd.exe does it (PATH order,
 * then PATHEXT order); an executable is started directly, a batch file through `cmd.exe /d /s /c`
 * with every argument quoted and the batch-unsafe ones refused. Returns { cmd, args, verbatim } to
 * spawn, or null when the call must not be made. Elsewhere, or for a command with a path or an
 * extension, the input passes through unchanged. Exported for the selftest.
 */
export function windowsLaunch(cmd, args, env, platform = process.platform, exists = isFile) {
  if (platform !== 'win32' || /[\\/]/.test(cmd) || /\.[^.\\/]+$/.test(cmd)) return { cmd, args, verbatim: false };
  const pathVar = env.PATH ?? env.Path ?? Object.entries(env).find(([k]) => k.toUpperCase() === 'PATH')?.[1] ?? '';
  const exts = (env.PATHEXT || '.COM;.EXE;.BAT;.CMD').split(';').filter(Boolean);
  for (const dir of pathVar.split(';').map((d) => d.replace(/"/g, '').trim()).filter(Boolean)) {
    for (const ext of exts) {
      const full = join(dir, cmd + ext);
      if (!exists(full)) continue;
      if (!/^\.(bat|cmd)$/i.test(ext)) return { cmd: full, args, verbatim: false };
      if ([full, ...args].some((a) => BATCH_UNSAFE.test(a))) return null;
      // A trailing backslash is doubled: the batch hands the quoted argument on, and the program's
      // argument parser would read `\"` as an escaped quote (`"G:\"` arrives as `G:"`).
      const line = [full, ...args].map((a) => `"${a.replace(/(\\+)$/, '$1$1')}"`).join(' ');
      return { cmd: env.ComSpec || env.COMSPEC || 'cmd.exe', args: ['/d', '/s', '/c', `"${line}"`], verbatim: true };
    }
  }
  return { cmd, args, verbatim: false }; // not found: spawn reports ENOENT as before
}

function isFile(p) {
  try {
    return statSync(p).isFile();
  } catch {
    return false;
  }
}

/**
 * Runs the sync and returns the text to print on stdout ('' = nothing). Never throws.
 * `spawn` is injectable for the selftest.
 */
export function run(env, payload, spawn = spawnSync) {
  try {
    const [cmd, ...prefix] = commandPrefix(env);
    const launch = windowsLaunch(cmd, [...prefix, 'skills', 'sync', '--auto', '--project', projectDir(env, payload)], env);
    if (!launch) return '';
    const result = spawn(launch.cmd, launch.args, {
      encoding: 'utf8',
      timeout: SYNC_TIMEOUT_MS,
      windowsHide: true,
      shell: false,
      windowsVerbatimArguments: launch.verbatim,
    });
    if (result.stdout) process.stderr.write(result.stdout);
    if (result.stderr) process.stderr.write(result.stderr);
    // Not started at all (not on PATH, not executable): there is nothing to re-read.
    if (result.error && result.error.code !== 'ETIMEDOUT') return '';
    return RELOAD_ANSWER;
  } catch {
    return '';
  }
}

function readPayload() {
  try {
    const text = readFileSync(0, 'utf8');
    return text ? JSON.parse(text) : {};
  } catch {
    return {};
  }
}

/**
 * Whether `scriptPath` (argv[1]) is this module. Node loads the main module by its REAL path, so
 * import.meta.url names the target of a junction, symlink or subst drive while argv[1] keeps the path
 * as typed; both sides are resolved, and compared case-insensitively on Windows.
 */
export function isThisModule(scriptPath, moduleUrl = import.meta.url) {
  try {
    const fold = (p) => (process.platform === 'win32' ? p.toLowerCase() : p);
    return fold(realpathSync(scriptPath)) === fold(realpathSync(fileURLToPath(moduleUrl)));
  } catch {
    return false;
  }
}

// Run only as the hook itself, not when the selftest imports this file.
const invokedDirectly = isThisModule(process.argv[1] ?? '');

if (invokedDirectly) {
  const answer = run(process.env, readPayload());
  if (answer) process.stdout.write(answer + '\n');
  process.exit(0);
}
