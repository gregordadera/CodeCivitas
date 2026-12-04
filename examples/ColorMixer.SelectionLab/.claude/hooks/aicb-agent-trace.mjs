#!/usr/bin/env node
/*
 * aicb-agent-trace - the opt-in Claude Code hook that `aicb init --trace` and the install_agent_hooks tool
 * (trace: true) install (shipped: the aicb binary embeds this very file).
 *
 * WHAT IT DOES. It writes the agent's own tool calls - Read, Grep, Edit, Bash and the rest - as start and end
 * lines into the folder the project's aicb server writes its footprints to, so a viewer can show one timeline
 * of what the agent did and read, also what never went through aicb. The aicb server writes its own calls
 * there itself (<stem>.events.ndjson); this hook writes agent-<harness>-<session>.events.ndjson. Same line
 * format, `source: "agent"`. The hook skips aicb's own MCP tools: the server's lines about them are richer.
 *
 * WHICH FOLDER. AICB_FOOTPRINT_DIR in the hook's own environment; else the env of the aicb entry in the order
 * Claude Code itself resolves a server name: the project's entry in ~/.claude.json (local scope), the
 * project's .mcp.json, the user-wide entry in ~/.claude.json. A value from a config file gets ${VAR} and
 * ${VAR:-default} filled in, as Claude Code does before it starts the server; a relative folder is taken from
 * the project folder, where the server starts. No folder: it writes nothing. Without the variable in its own
 * environment the hook reads those two files on every tool event (in the background, see below).
 *
 * WHAT IT NEVER WRITES. File contents, edit texts, tool answers, command arguments. A Bash line carries the
 * call's description, or, where there is none, only the program the command starts (`git`, `dotnet`): an
 * argument can hold a secret.
 *
 * WHEN A CALL GETS NO END. Claude Code sends no post event for a tool that never ran: refused in the
 * permission prompt, denied by a rule, blocked by another PreToolUse hook (aicb's own symbol guard is one),
 * or cancelled. So the hook also writes: an `end` with ok false where Claude Code says the auto-mode
 * classifier denied a call (PermissionDenied, it names the call), and a `turn-end` line when the agent has
 * finished its turn (Stop; SubagentStop for a subagent that names itself). A start of that agent before a
 * `turn-end` that has no end by then most likely did not run to completion; its own end, should one still
 * arrive (both lines come from separate background processes), wins.
 *
 * IT NEVER FAILS OR DELAYS A TOOL. Wired with "async": true on PreToolUse, PostToolUse, PostToolUseFailure,
 * PermissionDenied, Stop and SubagentStop; it prints nothing and every path ends in exit 0.
 */
import { appendFileSync, mkdirSync, readFileSync, realpathSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename, dirname, isAbsolute, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

/** The format version of an event line (`ev`). */
export const EVENT_VERSION = 1;
/** The ending of every event file. */
export const EVENT_SUFFIX = '.events.ndjson';
/** A file is continued in the next one once it holds this many bytes (as the server's files). */
export const ROTATE_BYTES = 5 * 1024 * 1024;
/** The longest `detail` written. */
export const DETAIL_MAX = 200;
/** The variable that names the folder, as the aicb server reads it. */
export const FOLDER_VARIABLE = 'AICB_FOOTPRINT_DIR';

const HOOK_KINDS = {
  PreToolUse: 'start', PostToolUse: 'end', PostToolUseFailure: 'end', PermissionDenied: 'end',
  Stop: 'turn-end', SubagentStop: 'turn-end',
};

// aicb's own tools, served directly (mcp__aicb__x) or by a Claude Code plugin (mcp__plugin_<plugin>_aicb__x).
const AICB_TOOL = /^mcp__(?:plugin_.*_)?aicb__/;

/** The harness this copy belongs to, read from the directory it was installed into. */
export function harnessOf(scriptPath) {
  return basename(dirname(dirname(scriptPath))) === '.codex' ? 'codex' : 'claude-code';
}

function slashes(p) {
  return String(p).replace(/\\/g, '/');
}

function clip(text) {
  const t = String(text).replace(/\s+/g, ' ').trim();
  return t.length > DETAIL_MAX ? t.slice(0, DETAIL_MAX) : t;
}

function absolute(p, cwd) {
  if (typeof p !== 'string' || p.trim() === '') return null;
  const full = isAbsolute(p) || !cwd ? p : resolve(cwd, p);
  return slashes(full);
}

/** The files a tool names, absolute with `/`. */
export function pathsOf(tool, input, cwd) {
  const i = input && typeof input === 'object' ? input : {};
  const one = i.file_path ?? i.notebook_path ?? (tool === 'Grep' || tool === 'Glob' || tool === 'LS' ? i.path : undefined);
  const p = absolute(one, cwd);
  return p ? [p] : [];
}

/**
 * The program a command starts - its first word without path, quotes or a PowerShell `&` - or null where the
 * first word is no plain program name (an assignment such as `TOKEN=x cmd` carries a value).
 */
export function programOf(command) {
  const m = /^\s*(?:&\s*)?(?:"([^"]+)"|'([^']+)'|(\S+))/.exec(String(command ?? ''));
  const word = m ? (m[1] ?? m[2] ?? m[3]) : '';
  if (word.includes('=')) return null;
  const name = slashes(word).split('/').pop();
  return /^[A-Za-z0-9._+-]+$/.test(name) ? name : null;
}

/** At most DETAIL_MAX characters that say what the call was about, or null. Never a file's content. */
export function detailOf(tool, input) {
  const i = input && typeof input === 'object' ? input : {};
  let text = null;
  if (tool === 'Grep' || tool === 'Glob') text = i.pattern;
  else if (tool === 'Bash' || tool === 'PowerShell') text = i.description || programOf(Array.isArray(i.command) ? i.command[0] : i.command);
  else if (tool === 'Agent' || tool === 'Task') text = i.description;
  else if (tool === 'WebFetch') text = i.url;
  else if (tool === 'WebSearch') text = i.query;
  else if (tool === 'Skill') text = i.skill;
  return typeof text === 'string' && text.trim() !== '' ? clip(text) : null;
}

function nonEmpty(value) {
  return typeof value === 'string' && value !== '' ? value : null;
}

/** The harness session a payload belongs to, `unknown` where it names none. */
export function sessionOf(payload) {
  return nonEmpty(payload?.session_id) ?? 'unknown';
}

/**
 * The event line for one hook payload, or null for a payload that is no tool or turn event, names an aicb tool,
 * or is a subagent's stop that does not say which subagent. No field is null: a field without a value is left out.
 */
export function eventLine(payload, harness, now = new Date()) {
  const event = payload?.hook_event_name;
  const kind = HOOK_KINDS[event];
  if (!kind) return null;
  const subagent = nonEmpty(payload.agent_id);
  const cwd = nonEmpty(payload.cwd);
  const line = {
    ev: EVENT_VERSION,
    t: now.toISOString(),
    kind,
    source: 'agent',
    harness,
    agentSession: sessionOf(payload),
  };
  if (kind === 'turn-end') {
    // A subagent's stop that does not name the subagent would read as the main agent's turn end.
    if (event === 'SubagentStop' && !subagent) return null;
    if (subagent) line.subagent = subagent;
    if (cwd) line.cwd = slashes(cwd);
    return JSON.stringify(line);
  }
  const tool = payload.tool_name;
  if (typeof tool !== 'string' || tool === '' || AICB_TOOL.test(tool)) return null;
  const call = nonEmpty(payload.tool_use_id);
  if (call) line.call = call;
  if (subagent) line.subagent = subagent;
  line.tool = tool;
  if (cwd) line.cwd = slashes(cwd);
  const paths = pathsOf(tool, payload.tool_input, cwd);
  if (paths.length > 0) line.paths = paths;
  const detail = detailOf(tool, payload.tool_input);
  if (detail) line.detail = detail;
  if (kind === 'end') {
    line.ok = event === 'PostToolUse';
    if (Number.isFinite(payload.duration_ms)) line.ms = Math.round(payload.duration_ms);
  }
  return JSON.stringify(line);
}

/** The file name for a harness session: characters outside [A-Za-z0-9_-] dropped, at most 64 kept. */
export function eventFileName(harness, session, part = 0) {
  const key = String(session).replace(/[^A-Za-z0-9_-]/g, '').slice(0, 64) || 'unknown';
  return `agent-${harness}-${key}${part > 0 ? `-${part}` : ''}${EVENT_SUFFIX}`;
}

function readJson(path, read) {
  try {
    return JSON.parse(read(path));
  } catch {
    return null;
  }
}

function folderOfServers(servers) {
  if (!servers || typeof servers !== 'object') return null;
  const entries = Object.entries(servers);
  const named = entries.filter(([name]) => name === 'aicb');
  const other = entries.filter(([name, s]) => name !== 'aicb'
    && /(^|[\\/])aicb(\.exe)?$/i.test(String(s?.command ?? '')));
  for (const [, server] of [...named, ...other]) {
    const value = server?.env?.[FOLDER_VARIABLE];
    if (typeof value === 'string' && value.trim() !== '') return value.trim();
  }
  return null;
}

function sameDir(a, b) {
  const fold = (p) => slashes(p).replace(/\/+$/, '').toLowerCase();
  return fold(a) === fold(b);
}

/**
 * A config value with ${VAR} and ${VAR:-default} filled in from `env`, as Claude Code fills them in before it
 * starts a server; null where a ${VAR} without default is not set (Claude Code then does not start the server).
 */
export function expandVariables(value, env) {
  let missing = false;
  const out = value.replace(/\$\{([A-Za-z_][A-Za-z0-9_]*)(?::-([^}]*))?\}/g, (_, name, fallback) => {
    const set = env?.[name];
    if (fallback !== undefined) return nonEmpty(set) ?? fallback;
    if (typeof set === 'string') return set;
    missing = true;
    return '';
  });
  return missing ? null : out;
}

function placed(folder, projectDir) {
  if (folder === null || folder.trim() === '') return null;
  const f = folder.trim();
  if (isAbsolute(f)) return f;
  return projectDir ? resolve(projectDir, f) : null;
}

/**
 * The footprint folder: the hook's own AICB_FOOTPRINT_DIR, else the aicb entry's env in Claude Code's scope order -
 * the project's entry in ~/.claude.json, the project's .mcp.json, the user-wide servers in ~/.claude.json. A config
 * value has its variables filled in; a relative folder is taken from the project folder. null when none names one.
 */
export function footprintFolder(env, projectDir, home, read = (p) => readFileSync(p, 'utf8')) {
  const own = env?.[FOLDER_VARIABLE];
  if (typeof own === 'string' && own.trim() !== '') return placed(own, projectDir);
  const fromConfig = (value) => (value ? placed(expandVariables(value, env), projectDir) : null);
  const user = home ? readJson(join(home, '.claude.json'), read) : null;
  if (user && projectDir && user.projects && typeof user.projects === 'object') {
    for (const [dir, settings] of Object.entries(user.projects)) {
      if (sameDir(dir, projectDir)) {
        const fromLocal = folderOfServers(settings?.mcpServers);
        if (fromLocal) return fromConfig(fromLocal);
      }
    }
  }
  if (projectDir) {
    const fromProject = folderOfServers(readJson(join(projectDir, '.mcp.json'), read)?.mcpServers);
    if (fromProject) return fromConfig(fromProject);
  }
  return fromConfig(folderOfServers(user?.mcpServers));
}

/** Appends `line` to the session's file in `folder`, continuing in the next file once one is full. */
export function appendEvent(folder, harness, session, line) {
  mkdirSync(folder, { recursive: true });
  let part = 0;
  let file = join(folder, eventFileName(harness, session, part));
  for (;;) {
    const size = statSync(file, { throwIfNoEntry: false })?.size ?? 0;
    if (size < ROTATE_BYTES || part >= 1000) break;
    part++;
    file = join(folder, eventFileName(harness, session, part));
  }
  appendFileSync(file, line + '\n');
  return file;
}

/** The whole hook for one payload: the file written, or null when nothing was written. Never throws. */
export function run(env, payload, scriptPath, now = new Date()) {
  try {
    const harness = harnessOf(scriptPath);
    const line = eventLine(payload, harness, now);
    if (!line) return null;
    const projectDir = env?.CLAUDE_PROJECT_DIR || payload?.cwd || null;
    const home = env?.USERPROFILE || env?.HOME || homedir();
    const folder = footprintFolder(env, projectDir, home);
    if (!folder) return null;
    return appendEvent(folder, harness, sessionOf(payload), line);
  } catch {
    return null;
  }
}

function readPayload() {
  try {
    return JSON.parse(readFileSync(0, 'utf8'));
  } catch {
    return null;
  }
}

/** Whether `scriptPath` (argv[1]) is this module, junctions and case on Windows resolved. */
export function isThisModule(scriptPath, moduleUrl = import.meta.url) {
  try {
    const fold = (p) => (process.platform === 'win32' ? p.toLowerCase() : p);
    return fold(realpathSync(scriptPath)) === fold(realpathSync(fileURLToPath(moduleUrl)));
  } catch {
    return false;
  }
}

// Run only as the hook itself, not when the selftest imports this file.
if (isThisModule(process.argv[1] ?? '')) {
  run(process.env, readPayload(), fileURLToPath(import.meta.url));
  process.exit(0);
}
