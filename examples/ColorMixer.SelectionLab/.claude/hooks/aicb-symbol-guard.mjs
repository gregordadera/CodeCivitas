#!/usr/bin/env node
/*
 * aicb-symbol-guard — C# symbol-search enforcement at the point of action.
 *
 * Purpose: institutionalize the aicb MCP for C# work at the POINT OF ACTION
 * (prose in an agent's instructions can be ignored; a hook cannot).
 *
 *   - Grep TOOL on a C# *symbol* (PascalCase identifier / Type.Member) in a C#
 *     repo -> DENY, redirect to mcp__aicb__*. A MULTI-NAME alternation
 *     (A|B|C, every branch symbol-shaped) is NOT a deny: the semantic tools
 *     take exactly ONE symbol string per call, so no MCP tool can answer the
 *     pattern as written — it gets a WARN naming the branches instead
 *     (measured 2026-09-01: three such patterns were legitimate text searches
 *     for test-method names / model fields and the deny forced workarounds).
 *     EXCEPT when the search is scoped to a non-.cs file OR to a single concrete
 *     FILE (path=): that is an in-file TEXT scan, not a codebase-wide symbol
 *     sweep (the semantic tools navigate the graph, they don't grep within one
 *     already-located file), so it is allowed.
 *   - Bash grep/rg on a symbol-looking pattern               ->  WARN (parsing
 *     arbitrary shell is unreliable, so never hard-block it).
 *   - First Edit/Write of a *.cs this session                ->  WARN nudge
 *     (impact_of_change / refresh_session + get_diagnostics). Codex reaches the
 *     same nudge through `apply_patch`, whose paths are read out of the patch
 *     envelope because that payload carries no file_path — see applyPatchPaths.
 *   - First `dotnet build|test` this session                 ->  WARN nudge
 *     (refresh_session + get_diagnostics pre-check compile errors without a
 *     build; that ORDER is load-bearing — see NUDGE_EDIT_CS).
 *   - Read of a big file without offset/limit                ->  WARN nudge
 *     (>=50 KB once per session; >=100 KB every time — read the needed slice).
 *
 * Design: the ONLY hard block is the binary wrong-tool case (Grep tool on a
 * symbol). Everything else is a non-blocking reminder. Self-gates to repos that
 * contain a *.sln, *.slnx or *.slnf. FAILS OPEN on any error — a hook bug must never break tools.
 *
 * THREE HARNESSES, ONE DECISION — this file has two entry shapes:
 *   - Claude Code / Codex spawn it as a PreToolUse hook; it reads the JSON
 *     payload from stdin and answers with the hook reply protocol (main below).
 *   - OpenCode imports it in-process: the plugin
 *     .opencode/plugins/aicb-symbol-guard.ts calls the exported decide() with a
 *     Claude-Code-shaped input object and never touches stdin. The same file
 *     is installed under .codex/hooks/ and .opencode/plugins/; the CLI entry is
 *     gated by isMainModule() so an import never reads stdin or exits the host.
 *
 * Disable by removing the PreToolUse entry in
 * ../settings.json (Claude Code) / .codex/hooks.json (Codex) / the plugin entry
 * in opencode.json (OpenCode).
 */
import { readdirSync, existsSync, mkdirSync, writeFileSync, statSync, readFileSync, realpathSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename, dirname, isAbsolute, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

// Redirect targets = what blocked agents MEASURABLY reach for, not the intuition set this
// started with: over recorded sessions the six originally-listed tools drew 25 post-block calls, unlisted
// tools 58, led by find_symbol, explain_symbol and calls_external — the latter the only
// route to an EXTERNAL BCL/NuGet member query.
// Glossed by question class: the deny is read under time pressure — route, don't enumerate.
const SYMBOL_TOOLS =
  'mcp__aicb__find_usages (who uses X) / find_symbol (where is X) / explain_symbol (what is X) / ' +
  'calls_external (external BCL/NuGet member) / impact_of_change (blast radius)';

function readStdin() {
  return new Promise((resolve) => {
    let data = '';
    process.stdin.setEncoding('utf8');
    process.stdin.on('data', (c) => (data += c));
    process.stdin.on('end', () => resolve(data));
    // Safety net: never hang if stdin stays open.
    const t = setTimeout(() => resolve(data), 1500);
    if (t.unref) t.unref();
  });
}

function emit(obj) {
  process.stdout.write(JSON.stringify(obj));
  process.exit(0);
}

// The DECISION vocabulary. decide() (below) returns one of these objects; the
// CLI path (main -> emitDecision) translates them back into the hook reply
// protocol, and the OpenCode plugin (importing decide) translates them into its
// own mechanism (throw for deny, tool-result append for warn). The shapes are
// deliberately bare (a tag + one payload field), so no caller can mistake them.
const ALLOW = Object.freeze({ decision: 'allow' });
const deny = (reason) => ({ decision: 'deny', reason });
const warn = (additionalContext) => ({ decision: 'warn', context: additionalContext });

// A solution root is any of the three forms the MCP opens: .sln, .slnx (XML) and .slnf (filter).
function hasSln(dir) {
  return slnNames(dir).length > 0;
}

// The harness directory THIS copy of the guard was installed into — `.claude`, `.codex` or
// `.opencode` — read from the file's own location, never hard-coded.
//
// ★ It used to be the literal '.claude', and that was a real defect once this same script was
// installed for Codex and OpenCode: the marker below then created a `.claude/` directory inside a
// project that had never run Claude Code, and `aicb init` reads exactly that as "this harness is in
// use" - so the next `aicb init` installed Claude Code enforcement into a project that does not use
// it, a detection that fulfilled itself through the guard's own side effect.
//
// The segment is derived, the project root is NOT: the marker stays under `projectDir`, because it
// is scoped to a session working in a project, and anchoring it at the script's own location would
// make every checkout share one marker set.
const HARNESS_DIR = (() => {
  try {
    const parts = fileURLToPath(import.meta.url).split(/[\\/]/);
    // Nearest ancestor directory that starts with a dot: .claude/hooks/x.mjs -> .claude,
    // .opencode/plugins/x.mjs -> .opencode. Searched from the file outwards so a repository that
    // itself lives under a dot-directory cannot capture it.
    for (let i = parts.length - 2; i >= 0; i--) {
      if (parts[i].startsWith('.')) return parts[i];
    }
  } catch {
    /* fall through */
  }
  // A copy loaded from somewhere with no dot-directory above it (a test double, an import from a
  // build output). '.claude' keeps the historical location rather than inventing a new one.
  return '.claude';
})();

// Fire a given warn() at most once per session (marker file under <harness>/cache).
function warnOnce(projectDir, sessionId, key, additionalContext) {
  try {
    const cacheDir = join(projectDir, HARNESS_DIR, 'cache');
    const marker = join(cacheDir, `nudge-${(sessionId || 'x').slice(0, 16)}-${key}`);
    if (existsSync(marker)) return ALLOW;
    mkdirSync(cacheDir, { recursive: true });
    writeFileSync(marker, '');
  } catch {
    /* fail open: if the marker can't be written, still nudge */
  }
  return warn(additionalContext);
}

// Known non-C# (text) file extensions — a search scoped to one of these cannot
// be a C# symbol query (JSON/Markdown/XAML/... are not Roslyn symbol sources).
const NON_CS_EXT =
  /\.(md|markdown|txt|log|output|tsv|csv|json|jsonl|jsonc|ya?ml|xml|xaml|csproj|props|targets|sln|slnx|slnf|resx|config|editorconfig|ini|razor|cshtml|html?|css|sql|ps1|psm1|sh|bat|cmd)$/i;

// Normalize a glob/path token to the literal ".ext" tails the extension sets are tested
// against: a "*.{ts,tsx}" brace list expands to one tail per member ("*.ts", "*.tsx"), then
// wildcards are stripped. Resolving by FINAL extension is what makes multi-dot globs like
// "*.verified.txt" and a literal path like "Views/Foo.xaml" both classify correctly.
//
// Every member, not the first: a first-member collapse read "*.{xaml,cs}" as exempt and
// "*.{cs,xaml}" as not - one scope, two verdicts. An EMPTY member ("*.{xaml,}") names no
// extension and is dropped, so it cannot turn an exempt scope into a sweep. The Grep `glob` arm
// has its own classifier (globIsNonCs).
//
// Bounded cost, because the Bash arm feeds this arbitrary shell words and a hang is the one
// failure `main().catch` cannot cover (an earlier regex with overlapping quantifiers stalled the
// hook for 12.7 s on a 120 KB word with an unclosed brace): the expansion regex is one negated
// class between two literals (no backtracking), and the 256-char cap bounds the rest.
function normTails(token) {
  let t = String(token).trim().toLowerCase();
  if (t.length > 256) t = t.slice(-256);
  const brace = /\{([^{}]*)\}/.exec(t);
  const members = brace ? brace[1].split(',').filter(Boolean) : [];
  const forms = members.length
    ? members.map((m) => t.slice(0, brace.index) + m + t.slice(brace.index + brace[0].length))
    : [t];
  return forms.map((f) => f.replace(/[*?]/g, '')); // drop wildcards -> literal tail
}

// Does a single glob/path token pin the search to a concrete non-C# file? Every brace member
// has to: a .cs member makes the token symbol-relevant, never exempt (NON_CS_EXT has no `cs`
// member, so a .cs tail fails it).
function tokenIsNonCsFile(token) {
  if (!token) return false;
  return normTails(token).every((t) => NON_CS_EXT.test(t));
}

// Is the search scoped AWAY from C# (so it's a text search, not a symbol query)?
// A non-C# ripgrep `type`, or a `glob`/`path` pinned to a concrete non-C# file
// extension, all mean "text". Crucially this honors the deny message's own advice
// ("restrict it to the file type"): *.json, **/*.md, *.verified.txt AND a literal
// non-.cs `path` are exempt — not only the bare "*.ext" glob form.
function scopeIsNonCs(glob, type, path) {
  if (type && type !== 'cs' && type !== 'csharp') return true;
  return globIsNonCs(glob) || tokenIsNonCsFile(path);
}

// The GLOB side reads a concrete final extension other than .cs/.csx as text, not only the
// NON_CS_EXT list (`*.mjs` was denied). The list stays for `path` and the Bash arm, where a word
// like `AIContextBuilder.Tests` is a DIRECTORY whose dot is not an extension. Only a LITERAL
// extension counts: a negated glob (`!*.mjs` searches everything else) and any wildcard in the
// extension (`*.c?`, `*.c*`, `*.verified.*` - the last also matches generator `.verified.cs`
// snapshots) stay sweeps, and a brace list counts only when no member is C#. The Grep tool also
// splits `glob` on whitespace and on commas outside braces (`*.cs *.md` searches both), so every
// piece has to pass on its own.
function globIsNonCs(glob) {
  if (!glob) return false;
  const pieces = String(glob).trim().split(/\s+|,(?![^{]*\})/).filter(Boolean);
  return pieces.length > 0 && pieces.every(globPieceIsNonCs);
}
function globPieceIsNonCs(g) {
  if (g.startsWith('!')) return false;
  const seg = g.split(/[\\/]/).pop().toLowerCase();
  const ext = /\.(\{[^{}]*\}|[^.]*)$/.exec(seg);
  if (!ext) return false;
  const members = ext[1].startsWith('{') ? ext[1].slice(1, -1).split(',') : [ext[1]];
  return members.every((e) => /^[a-z0-9]+$/.test(e.trim()) && e.trim() !== 'cs' && e.trim() !== 'csx');
}

// Does `path` (Grep's PATH arg) pin the search to a single concrete FILE?
// A file-scoped grep is a targeted in-file TEXT scan, not a codebase-wide
// "who-calls-symbol-X" sweep — the semantic MCP tools navigate the symbol graph,
// they do not search text WITHIN one already-located file. So a single-file path
// is exempt EVEN for a *.cs file (which scopeIsNonCs deliberately does not exempt).
// Resolves a relative path against the project dir; fails safe — a missing file, a
// directory, or a stat error is NOT a single file, so the symbol-sweep block still
// applies. (`path` is a literal path, not a glob — Grep has a separate `glob` arg —
// so statSync's own ENOENT handles any glob-ish value; no need to pre-filter it.)
function pathIsSingleFile(path, projectDir) {
  if (!path) return false;
  const p = String(path).trim();
  if (!p) return false;
  try {
    return statSync(isAbsolute(p) ? p : join(projectDir, p)).isFile();
  } catch {
    return false;
  }
}

// The solution file names in `dir`, lower-cased; [] when it holds none or cannot be read.
function slnNames(dir) {
  try {
    return readdirSync(dir)
      .filter((f) => /\.(sln|slnx|slnf)$/i.test(f))
      .map((f) => f.toLowerCase());
  } catch {
    return [];
  }
}

// Does an EXISTING search target lie outside THIS solution? The guard's question is "does this
// search C# source of the solution this session works in?", and aicb answers for that solution
// only, so a search of another one is not the question it redirects. Measured forms: a Grep
// for a type name in another cloned solution, and a Grep for an MSBuild property in the SDK folder.
//
// The NEAREST solution root above the target decides, found by walking up from it: a root whose
// solution file names include one of this project's (the project itself, another worktree or
// checkout of it) is this solution; any other root (another clone, a test fixture solution inside
// the repository that the product build leaves out) is foreign, and so is a
// target with no solution root above it at all. Fails safe like pathIsSingleFile: a target that
// does not exist, or one the hook cannot resolve ($VAR), is NOT foreign, so the sweep rule
// still applies. And a target that CONTAINS the project (a drive root above the repository) searches this
// solution too, so the project folder and its ancestors are never foreign; the walk up from them
// would otherwise reach the drive root without a solution and call the widest sweep foreign.
//
// A Git-Bash drive path (`/c/src/...`, the form the Bash arm sees on Windows) is read as
// `C:\src\...`: resolve() would put it on the project's drive, the stat would fail and the
// fail-safe would keep a search of another solution nudged.
function pathIsForeign(path, projectDir, baseDir) {
  if (!path) return false;
  const p = String(path).trim();
  if (!p || /[$`]/.test(p)) return false;
  const win = (s) => (process.platform === 'win32' ? s.replace(/^\/([a-z])(?=\/|$)/i, (_, d) => `${d.toUpperCase()}:\\`) : s);
  const abs = resolve(projectDir, win(baseDir || '.'), win(p));
  const fold = (s) => (process.platform === 'win32' ? s.toLowerCase() : s);
  const toProject = relative(fold(abs), fold(resolve(projectDir)));
  // Empty (the project itself) or a pure descent (an ancestor of it): this solution is inside.
  if (!isAbsolute(toProject) && !toProject.split(/[\\/]/).includes('..')) return false;
  let dir;
  try {
    dir = statSync(abs).isDirectory() ? abs : dirname(abs);
  } catch {
    return false;
  }
  const own = new Set(slnNames(projectDir));
  for (;;) {
    const names = slnNames(dir);
    if (names.length) return !names.some((n) => own.has(n));
    const up = dirname(dir);
    if (up === dir) return true;
    dir = up;
  }
}

// The paths an `apply_patch` envelope touches.
//
// Why this exists at all: Codex has no Edit/Write/Read tool. It changes files through ONE
// `apply_patch` call whose `tool_input` carries the raw envelope in `command` and — measured
// 2026-08-26 on Codex CLI 0.149.0-alpha.4.3 — NO `file_path`. The Edit/Write branch below
// reads `file_path`, so under Codex it got an empty string and nudged about nothing. The
// wiring was portable; the payload was not.
//
// Deliberately a line scan, not a patch parser: only the four envelope verbs matter, and a
// real parser would be a second definition of the format that can drift from Codex's.
// `Move to:` counts because a rename INTO a .cs is the fan-in-relevant half — renaming a
// .cs away is already covered by the `Update File:`/`Delete File:` line that accompanies it.
//
// TRAILING whitespace only, never `.trim()`. A context line inside a hunk is prefixed with a
// SPACE, so trimming both ends turns ` *** Add File: Evil.cs` — patch CONTENT, e.g. a diff of
// documentation about this very format — into a real verb line. The cost is not a stray
// warning: the `edit-cs` key is warnOnce and shared with the Edit branch, so a false hit BURNS
// the one-shot and the session's next genuine `.cs` edit goes silent. Leaving the leading
// space intact makes `^\*\*\*` miss, which is the whole defence.
//
// A BARE context line (no prefix at all) still slips through. That is an ambiguity of the
// envelope format itself — the reference parser shares it — and closing it needs the
// hunk-aware parser declined above. Named rather than built, because the residue is one
// non-blocking nudge and the parser would be the drift-prone second definition.
const APPLY_PATCH_FILE = /^\*\*\* (?:Add|Update|Delete) File:\s*(.+)$/;
const APPLY_PATCH_MOVE = /^\*\*\* Move to:\s*(.+)$/;
function applyPatchPaths(patch) {
  const out = [];
  for (const raw of String(patch || '').split(/\r?\n/)) {
    const line = raw.replace(/\s+$/, '');
    const m = APPLY_PATCH_FILE.exec(line) || APPLY_PATCH_MOVE.exec(line);
    if (m) {
      const p = m[1].trim();
      if (p) out.push(p);
    }
  }
  return out;
}

// Split an alternation into its normalized branches (empty result = not a bare name search).
// Empty branches are dropped so a trailing "Foo|" cannot dilute the all-branches rule below.
function alternationBranches(pattern) {
  if (!pattern) return [];
  const p = String(pattern);
  // A pattern with REGEX STRUCTURE — groups/char-classes/quantifier-braces "()[]{}" or a
  // "=>" arrow — is a regex or structural TEXT search, never a bare symbol grep (which is a
  // name, "Type.Member", or a simple "A|B" name-alternation). Bail BEFORE the naive '|' split,
  // which would otherwise shatter a group like "(A|B|C)" into phantom PascalCase branches and
  // mis-deny a search like "class (Capturing|Throwing)Renderer|Foo\(\) =>". Escaped parens
  // "\(" carry the literal "(" too, so this covers them; a "\b" anchor has no such char and
  // still resolves to a symbol below (stripped per branch).
  if (/[()[\]{}]|=>/.test(p)) return [];
  return p
    .split('|')
    .map((b) => b.trim().replace(/^\^/, '').replace(/\$$/, '').replace(/^\\b/, '').replace(/\\b$/, ''))
    .filter(Boolean);
}

// Is ONE normalized branch a C# symbol (vs plain text)?
function branchIsSymbol(b) {
  // Text signals -> NOT a symbol.
  if (/\s/.test(b)) return false; // a phrase
  if (/^[a-z0-9_]+$/.test(b)) return false; // all-lower / snake_case
  if (/^[A-Z0-9_]+$/.test(b)) return false; // UPPER_SNAKE const / config key
  if (/\d+\.\d+/.test(b)) return false; // version / path-ish
  if (/[/\\]/.test(b)) return false; // path
  // Symbol signals.
  if (/^I?[A-Z][A-Za-z0-9]{2,}$/.test(b)) return true; // PascalCase / IFoo
  if (/^[A-Z][A-Za-z0-9]+\.[A-Z][A-Za-z0-9]+$/.test(b)) return true; // Type.Member
  // NO declaration rule ("class Foo"): every string matching one carries whitespace, which the
  // /\s/ bail-out above already resolved to text — so such a rule would be unconditionally dead.
  // A declaration grep is a text search for a source line, not a symbol-graph question. Pinned.
  return false;
}

// Does the pattern denote ONE bare symbol query? Exactly one branch, and it is a symbol.
//
// THE HARD DENY IS RESERVED FOR THIS SHAPE, and the boundary is not arbitrary: a single name
// is the one pattern the semantic tools answer 1:1 — deny it, and the remedy (find_usages /
// find_symbol on that name) is exactly the query the agent meant. That remedy argument breaks
// on a multi-name alternation (see allSymbolAlternation below), which is why the deny stops
// here. The aggregation also used to be `every` over ALL branches of any length — one
// symbol-ish branch among several was enough to deny — and that mis-denied a MIXED
// alternation, measured 2026-08-05 on
// "journal_mode|JournalMode|busy_timeout|BusyTimeout|foreign_keys": a search for PRAGMA
// *string literals* where two of five branches happen to be the PascalCase spelling of the
// same token. That class became the WARN of mixedAlternation() below.
function looksLikeSymbol(pattern) {
  const branches = alternationBranches(pattern);
  return branches.length === 1 && branchIsSymbol(branches[0]);
}

// An ALL-SYMBOL multi-name alternation (>=2 branches, EVERY one symbol-shaped) -> the
// branches, else null.
//
// This shape was a DENY until 2026-09-01, and that is the measured false-positive class this
// function retires: three legitimate text searches of ONE session, each a list of three or four
// type and test-method names, were blocked and forced into workarounds (a shell search, a glob, an MCP call that answered
// with an incomplete-run warning). What they shared: every branch symbol-shaped, and the query
// was a NAME-LIST TEXT sweep (locating test methods / model-field assertion sites), not a
// usage question. The deciding argument is the same one that already demoted the mixed case:
// no MCP tool accepts a multi-name pattern — find_usages takes exactly one symbol string, so
// the deny handed out a remedy ("use the semantic tools") that provably cannot be followed
// without splitting the query into N calls. A deny whose remedy does not fit the pattern as
// written is a block that can only cost the agent work. It now warns instead, naming the
// branches and the split steer for the case where the query WAS a batch of usage questions.
// Single-branch patterns — the overwhelming majority — are unaffected: with one branch the
// deny above and the warn here are mutually exclusive by length.
function allSymbolAlternation(pattern) {
  const branches = alternationBranches(pattern);
  return branches.length > 1 && branches.every(branchIsSymbol) ? branches : null;
}

// A MIXED alternation (some branches symbols, some plainly text) -> the symbol branches, else null.
function mixedAlternation(pattern) {
  const branches = alternationBranches(pattern);
  const symbols = branches.filter(branchIsSymbol);
  return symbols.length > 0 && symbols.length < branches.length ? symbols : null;
}

// ── The Bash branch's shell parsing ────────────────────────────────────────────────────
//
// Why this is not one `cmd.match(/['"]([^'"]+)['"]/)` any more: in auto mode practically
// every Bash command opens with `cd "<abs path>" && …`, so "the first quoted token" is the
// PATH, never the pattern — `looksLikeSymbol("C:/src/...")` is false and the nudge never
// fired. Measured over 14,100 grep-ish Bash commands from 345 transcripts (2026-08-21):
// the old one-liner warned 138 times, and only 68 of those were a codebase-wide C# symbol
// sweep — the other 70 were a `cd` path, a `git ls-files` argument, a *.md/*.props target
// or a piped stdout filter, i.e. it was wrong about as often as it was right. Meanwhile a
// single session ran 85 Bash searches without one warning, which reads as perfect discipline and
// only meant the guard was blind.
//
// The parse below is deliberately a real one (segments -> argv -> operands), because every
// exemption depends on knowing which words are FILES:
//   - a search fed by a pipe with no file operand filters another command's stdout;
//   - a search pinned to non-.cs targets is a plain text search, which is what grep is for;
//   - a search on ONE concrete file is an in-file text scan — the same exemption the Grep-tool
//     branch already grants via pathIsSingleFile, and the single largest class by count.
// Measured on the same corpus after the rewrite: 600 warns on a live tree (4.3% of grep-ish
// commands), of 70 sampled at random 2-3 were false (a Views/-only or obj/ sweep) — so red
// means "real" ~96% of the time, which is the bar for a warning worth showing.
//
// ★ The no-operand case is NOT one question, and reading it as one cost 21 true positives in
// the first version (found in review): `rg` recurses the CWD by default and GNU
// `grep -r` does too, so "no file operand" means "sweep everything" for them and "read stdin"
// only for a non-recursive grep. All 21 were `grep -rn "Symbol" --include=*.cs` — the exact
// shape this guard exists for. See RECURSES_BY_DEFAULT / RECURSIVE_FLAG.
//
// NOT handled on purpose: a heredoc body is parsed like shell. Measured, after the first
// figure here was wrong by a factor of 45: 445 of 14,100 commands contain a heredoc (3.2%),
// and stripping every heredoc body changes the warn count by exactly 0 (1,070 -> 1,070, zero
// verdict differences) — the bodies hold no segment that parses as a symbol sweep WITH a file
// operand. The decision rests on that, not on rarity.

// Split a command line into segments at UNQUOTED && || | ; and newlines, remembering the
// operator that introduced each one (`pipe` = this segment reads another command's stdout).
function shellSegments(cmd) {
  const out = [];
  let cur = '';
  let q = null;
  let sep = 'start';
  const push = (next) => {
    if (cur.trim()) out.push({ text: cur.trim(), sep });
    cur = '';
    sep = next;
  };
  for (let i = 0; i < cmd.length; i++) {
    const ch = cmd[i];
    if (q) {
      cur += ch;
      if (ch === q && cmd[i - 1] !== '\\') q = null;
      continue;
    }
    if (ch === '"' || ch === "'") {
      q = ch;
      cur += ch;
      continue;
    }
    if (ch === '\n') {
      push('nl');
      continue;
    }
    if (ch === '|' || ch === '&') {
      const doubled = cmd[i + 1] === ch;
      if (doubled) i++;
      push(ch === '|' ? (doubled ? 'or' : 'pipe') : 'and');
      continue;
    }
    if (ch === ';') {
      push('semi');
      continue;
    }
    cur += ch;
  }
  push(null);
  return out;
}

// Quote-aware word split. Two flags per word, and they are NOT the same question:
//   `quoted`        — the word contained a quote anywhere (used for the command word);
//   `startedQuoted` — the word BEGAN with one, i.e. its leading character is data, not syntax.
// The flag branch keys on `startedQuoted`, because `--include="*.cs"` starts unquoted and IS a
// flag, while `"-weird-file"` starts quoted and is an operand. Keying it on `quoted` (the first
// version) put `--include="*.cs"` into the FILE list — which then corrupts `files.length`, and
// that count carries the single-file exemption. Measured: `--include=*.cs` and `--include="*.cs"`,
// the same intent typed two ways, landed on opposite verdicts.
//
// A backslash escapes a quote only inside DOUBLE quotes — POSIX does not honour it inside
// single quotes. Note what this deliberately does NOT do: `cd "D:\Foo\Bar\" && grep …` leaves
// an unterminated string here, which is exactly what bash sees too (the `\"` escapes the
// quote), so the command is malformed and emitting no nudge is the correct outcome, not a gap.
function shellWords(seg) {
  const out = [];
  let cur = '';
  let q = null;
  let quoted = false;
  let startedQuoted = false;
  let has = false;
  const push = () => {
    if (has) out.push({ value: cur, quoted, startedQuoted });
    cur = '';
    quoted = false;
    startedQuoted = false;
    has = false;
  };
  for (let i = 0; i < seg.length; i++) {
    const ch = seg[i];
    if (q) {
      if (ch === q && !(q === '"' && seg[i - 1] === '\\')) q = null;
      else {
        cur += ch;
        has = true;
      }
      continue;
    }
    if (ch === '"' || ch === "'") {
      q = ch;
      quoted = true;
      if (!has) startedQuoted = true;
      has = true;
      continue;
    }
    if (/\s/.test(ch)) {
      push();
      continue;
    }
    cur += ch;
    has = true;
  }
  push();
  return out;
}

// One list, two readers — the outer gate in main() and the command-word test. Held apart they
// drift, and the gate wins silently.
const SEARCH_CMDS = ['grep', 'egrep', 'fgrep', 'rg', 'findstr'];
const SEARCH_RE = new RegExp(`^(?:.*[/\\\\])?(${SEARCH_CMDS.join('|')})(?:\\.exe)?$`, 'i');
const SEARCH_GATE = new RegExp(`\\b(${SEARCH_CMDS.join('|')})\\b`, 'i');
// Which searches sweep the WORKING DIRECTORY when given no path operand — the question that
// decides the no-operand case below. Two independent sources:
//   - `rg` always does (that is its default; grep/findstr read stdin instead), and
//   - GNU `grep -r` does too, since 2.11: with `-r` and no operand it searches ".".
// Both were missed in the first version, and both are the guard's most on-target shape — a
// whole-tree symbol sweep, often `--include`-pinned to *.cs.
const RECURSES_BY_DEFAULT = /^(?:.*[/\\])?rg(?:\.exe)?$/i;
const RECURSIVE_FLAG = /^(?:--(?:recursive|dereference-recursive)|-[A-Za-z]*[rR][A-Za-z]*)$/;

// Flags whose VALUE is the next word. Splitting them off matters twice: `-A 8` would otherwise
// contribute "8" as a file operand, and `-e Foo` carries the pattern itself.
//
// Measured over the 14,100-command corpus: NONE of the long flags is ever written in the
// space form (`--include` appears 3,016 times, always as `--include=…`, which the `=` branch
// handles without touching this set). They stay anyway, and the reason is asymmetric: a
// value-taking flag MISSING from this set turns its value into a phantom file operand, which
// is precisely what the four exemptions below exist to prevent — so an unused entry costs six
// characters, while a missing one costs a wrong verdict on the day someone types a space.
const LONG_VALUE_FLAGS = new Set([
  '--include', '--exclude', '--exclude-dir', '--glob', '--iglob', '--type', '--type-not',
  '--regexp', '--file', '--after-context', '--before-context', '--context', '--max-count',
  '--color', '--colour', '--devices', '--directories', '--binary-files', '--label', '--max-depth',
]);
const SHORT_VALUE_FLAGS = new Set(['A', 'B', 'C', 'm', 'e', 'f', 'd', 'D', 'g', 't', 'T', 'M']);
// Windows `findstr` spells its switches `/S /I /N`, which the `-` rule would read as operands —
// `/S` would become the "pattern" and the real symbol a file. Rare here (a Git Bash repo), but
// listing a command whose syntax we then misparse is worse than not listing it.
const FINDSTR_FLAG = /^\/[a-z](?::.*)?$/i;

// Parse ONE segment into {cmd, patterns, files, scopeGlobs}, or null if it runs no search
// command. `git grep` / `xargs grep` are covered: the command word is looked up by scan, not by
// position — and it must be UNQUOTED, so a pattern that happens to read "grep" is not mistaken
// for the command itself.
function parseSearchSegment(seg) {
  const words = shellWords(seg);
  const idx = words.findIndex((w) => !w.quoted && SEARCH_RE.test(w.value));
  if (idx < 0) return null;
  const cmd = words[idx].value;
  const isFindstr = /findstr/i.test(cmd);
  let recursive = RECURSES_BY_DEFAULT.test(cmd);
  const patterns = [];
  const files = [];
  const scopeGlobs = [];
  let positional = 0;
  let patternFromFlag = false;
  let endOfFlags = false;
  for (let i = idx + 1; i < words.length; i++) {
    const w = words[i];
    const v = w.value;
    // Redirections are not operands. `2>/dev/null` would otherwise read as a file target,
    // which breaks BOTH exemptions below: a stdin filter looks like it has a file, and a
    // one-file grep looks like a two-file sweep.
    if (!w.startedQuoted && /^\d*(>>?|<)/.test(v)) {
      if (/^\d*(>>?|<)&?$/.test(v)) i++; // `2> /dev/null` — the target is the next word
      continue;
    }
    if (isFindstr && !w.startedQuoted && FINDSTR_FLAG.test(v)) continue;
    if (!endOfFlags && !w.startedQuoted && v === '--') {
      endOfFlags = true; // `git grep -n "X" -- <pathspec>`
      continue;
    }
    if (!endOfFlags && !w.startedQuoted && v.startsWith('-') && v.length > 1) {
      if (RECURSIVE_FLAG.test(v)) recursive = true;
      const eq = v.startsWith('--') ? v.indexOf('=') : -1;
      if (eq > 0) {
        const val = v.slice(eq + 1);
        if (v.slice(0, eq) === '--regexp') {
          patterns.push(val);
          patternFromFlag = true;
        } else scopeGlobs.push(scopeValue(v.slice(0, eq), val));
        continue;
      }
      if (v.startsWith('--')) {
        if (LONG_VALUE_FLAGS.has(v) && words[i + 1]) {
          const val = words[++i].value;
          if (v === '--regexp') {
            patterns.push(val);
            patternFromFlag = true;
          } else scopeGlobs.push(scopeValue(v, val));
        }
        continue;
      }
      const cluster = v.slice(1);
      if (/^[A-Za-z]*[A-Za-z]\d+$/.test(cluster)) continue; // -A5 / -m3: value attached
      const last = cluster[cluster.length - 1];
      if (SHORT_VALUE_FLAGS.has(last) && words[i + 1]) {
        const val = words[++i].value;
        if (last === 'e') {
          patterns.push(val);
          patternFromFlag = true;
        } else if (last === 'g' || last === 't') scopeGlobs.push(val);
        else if (last === 'T') scopeGlobs.push(scopeValue('-T', val));
      }
      continue;
    }
    positional++;
    if (positional === 1 && !patternFromFlag) patterns.push(v);
    else files.push(v);
  }
  return { cmd, patterns, files, scopeGlobs, recursive };
}
const isUnresolvable = (t) => /[$`]/.test(t);

// An EXCLUSION flag names what the search leaves out, not what it is pinned to: `--exclude=*.md`
// searches everything else, the .cs files included. Its value is recorded in the glob's own
// negated form, so one rule below reads `--exclude=*.md`, `-T md` and `-g '!*.md'` alike - the
// same reason globPieceIsNonCs refuses a negated Grep glob.
const EXCLUDE_FLAGS = new Set(['--exclude', '--exclude-dir', '--type-not', '-T']);
const scopeValue = (flag, val) => (EXCLUDE_FLAGS.has(flag) ? `!${val}` : val);

// Is this segment a codebase-wide C# SYMBOL sweep? Returns the pattern, else null.
// `sep` is the operator that introduced the segment — `pipe` means its input is another
// command's stdout, which is the only way to tell a stdin filter from a whole-tree sweep.
function symbolSweepPattern(seg, sep, projectDir, baseDir) {
  const parsed = parseSearchSegment(seg);
  if (!parsed) return null;
  const { patterns, files, scopeGlobs, recursive } = parsed;
  // The Bash channel keeps parity with the Grep-tool branch: a single-name sweep OR a
  // multi-name all-symbol alternation nudges (warn only — shell parsing is never hard-blocked).
  const hit = patterns.find((p) => looksLikeSymbol(p) || allSymbolAlternation(p));
  if (!hit) return null;
  // No file operand — and here the tools genuinely differ, so one rule cannot cover both.
  // `grep`/`findstr` read STDIN, so with no operand they can only be filtering another
  // command's output: exempt. `rg` RECURSES THE CWD instead, so the very same shape is the
  // broadest possible sweep — `rg -n "Foo" --glob "*.cs"` is this guard's most on-target case
  // and was silently exempt until 2026-08-21. Piped input is a filter for both.
  if (files.length === 0) {
    if (sep === 'pipe') return null;
    if (!recursive) return null;
  }
  // A target this hook cannot resolve ($VAR, command substitution): stay quiet rather than
  // guess. The measured false-alarm class lives exactly here — a grep for the localized
  // words of dotnet test output over a captured log file held in a shell variable.
  if (files.some(isUnresolvable) || scopeGlobs.some(isUnresolvable)) return null;
  // Every target in another solution (or the `cd` target, for an operand-less rg that recurses
  // it): not a search of THIS solution, so no nudge - the same rule the Grep branch applies.
  if ((files.length ? files : ['.']).every((f) => pathIsForeign(f, projectDir, baseDir))) return null;
  // A negated tail excludes and pins nothing, so it can never carry the "pinned away" exemption;
  // a search whose only scope is a negation is a sweep.
  const tails = [...files, ...scopeGlobs].flatMap(normTails).filter((t) => !t.startsWith('!'));
  const sawCs = tails.some((t) => /\.cs$/.test(t));
  if (!sawCs && tails.some((t) => NON_CS_EXT.test(t))) return null; // pinned away from C#
  // One concrete FILE = in-file text scan, exactly as pathIsSingleFile reasons for the Grep
  // tool. Relative to the segment's own `cd` target when the command set one.
  if (files.length === 1) {
    const p = files[0];
    try {
      if (statSync(isAbsolute(p) ? p : join(baseDir || projectDir, p)).isFile()) return null;
    } catch {
      /* unknown target: fall through and nudge */
    }
  }
  return hit;
}

// Scan a whole Bash command line for a C# symbol sweep.
function bashSymbolSweep(cmd, projectDir) {
  let baseDir = null;
  for (const s of shellSegments(cmd)) {
    const cd = s.text.match(/^cd\s+(.+)$/i);
    if (cd) {
      const w = shellWords(cd[1])[0];
      if (w && !isUnresolvable(w.value)) baseDir = w.value;
      continue;
    }
    const hit = symbolSweepPattern(s.text, s.sep, projectDir, baseDir);
    if (hit) return hit;
  }
  return null;
}

// `canRelease`: the sentence about the way past the deny is printed only where that way exists:
// a Claude Code transcript. OpenCode passes none, and a Codex rollout has another shape that
// scanSession does not read, so in both the promise would be false.
const DENY_MSG = (pattern, canRelease) =>
  `aicb-guard: this is a C# SYMBOL query (pattern='${pattern}'). grep misses overloads, ` +
  `aliasing, partial types and interface dispatch — use the semantic MCP tools instead: ${SYMBOL_TOOLS}. ` +
  `No separate analyze step needed: pass the .sln/.slnx/.slnf directly as sessionId (sessionId="<abs path to it>") and the tool self-initializes. ` +
  `If this is genuinely a TEXT search (string literal / comment / log / config), restrict it to the file type ` +
  `(Grep glob e.g. "*.xaml" or "*.md") or open the specific file with Read.` +
  (canRelease ? ' If an aicb answer about this name does not cover your question, this Grep is allowed once that aicb call is made.' : '');

// The two ways past the deny. Both stay visible as a warn, so a reader of the transcript sees why
// the search went ahead.
const RELEASE_AFTER_AICB = (pattern, tool) =>
  `aicb-guard: '${pattern}' allowed - this session already asked aicb about it (${tool}). ` +
  `A text search on top is fine when that answer did not cover the question. If aicb was wrong or ` +
  `incomplete for this name, that is worth reporting.`;
const RELEASE_FOREIGN = (pattern) =>
  `aicb-guard: '${pattern}' allowed - the search path lies outside this solution (in another solution, ` +
  `or in no solution at all), and aicb answers for this solution only.`;
const RELEASE_AICB_UNAVAILABLE = (pattern, why) =>
  `aicb-guard: '${pattern}' allowed - aicb is not available here (${why}), so a text search is the only ` +
  `search there is. With aicb configured, ${SYMBOL_TOOLS} answer this exactly.`;

function readText(p) {
  try {
    return readFileSync(p, 'utf8');
  } catch {
    return null;
  }
}
function parseJson(t) {
  if (t == null) return null;
  try {
    return JSON.parse(t);
  } catch {
    return null;
  }
}
// homedir() throws for a uid without a passwd entry and no HOME (an arbitrary-uid container);
// on the deny path that throw would fail the hook open and lose the deny.
function userHome() {
  try {
    return homedir();
  } catch {
    return null;
  }
}

// ---------- the session record: release 1 and the strongest "aicb is here" signal ----------
//
// Release 1 exists because the deny blocked the agent that had already followed the rule: an
// aicb call on the name, and then a text search because the answer did not cover the question
// (measured). A FAILED call counts too - an expired session or a gave-up
// analysis is aicb not working right now. The fact comes from the transcript, never from a flag
// the agent sets, and only TOOL CALLS count: the deny text itself names aicb and the pattern.

// mcp__aicb__find_usages, or mcp__plugin_<plugin>_aicb__find_usages for a plugin-installed server.
function isAicbTool(name) {
  if (typeof name !== 'string' || !name.startsWith('mcp__')) return false;
  const end = name.indexOf('__', 5);
  return end > 5 && name.slice(5, end).includes('aicb');
}

// The transcripts of the session, and which one belongs to the ASKING agent. A subagent keeps its
// own file under `<session>/subagents/agent-<id>.jsonl`; the hook docs put `agent_id` on a
// subagent's PreToolUse but do not say which file `transcript_path` names there (checked
// 2026-11-18; for SubagentStop it is the parent's), so both payload shapes resolve:
//   - the payload names a subagent file: that file is the asker's;
//   - else an `agent_id` names it (the docs show it with and without the `agent-` prefix);
//   - else the asker is the main agent and the payload names its file.
// `all` is every transcript of the session: availability is a session fact (release 2), while
// release 1 credits only the asker's own calls (otherwise a sibling's or the parent's call would
// release a subagent that never asked).
function sessionTranscripts(transcriptPath, agentId) {
  const p = String(transcriptPath);
  const sub = /^(.*)[\\/]subagents[\\/][^\\/]+\.jsonl$/i.exec(p);
  const sessionDir = sub ? sub[1] : p.replace(/\.jsonl$/i, '');
  const all = [p];
  if (sub) all.push(sessionDir + '.jsonl');
  try {
    for (const f of readdirSync(join(sessionDir, 'subagents'))) {
      const fp = join(sessionDir, 'subagents', f);
      if (/^agent-.*\.jsonl$/i.test(f) && resolve(fp) !== resolve(p)) all.push(fp);
    }
  } catch {
    /* no subagents directory */
  }
  const id = typeof agentId === 'string' ? agentId.replace(/^agent-/i, '') : '';
  const own = id && !(sub && basename(p).toLowerCase() === `agent-${id}.jsonl`.toLowerCase())
    ? join(sessionDir, 'subagents', `agent-${id}.jsonl`)
    : p;
  return { all, own: resolve(own), ownIsSubagent: /[\\/]subagents[\\/][^\\/]+\.jsonl$/i.test(String(own)) };
}

// Does a tool input name the symbol? String VALUES are tested, never the serialized JSON (an
// escape like \n before the name would hide it). Left out because nearly every aicb call carries
// them: the session argument, the FILE-path arguments, and any path-shaped token - otherwise one
// get_diagnostics call releases a Grep for every PascalCase directory on the solution path. A bare
// `path` key stays in: find_binding_usages names the bound member there.
const FILE_PATH_KEY = /^(session\w*|solutionPath|dbPath|outputPath|filePath|sidecarPath|baselineDllPath|currentDllPath)$/i;
function inputNames(value, nameRe, key = '') {
  if (typeof value === 'string') {
    if (FILE_PATH_KEY.test(key)) return false;
    return nameRe.test(value.replace(/\S*[\\/]\S*/g, ' '));
  }
  if (Array.isArray(value)) return value.some((v) => inputNames(v, nameRe, key));
  if (value && typeof value === 'object') return Object.entries(value).some(([k, v]) => inputNames(v, nameRe, k));
  return false;
}

// One pass over the session's transcripts.
//   asked:  the aicb tool whose arguments named the symbol in the ASKING agent's own transcript
//           (release 1), or null.
//   status: what the session says about aicb, the LATEST event winning - 'present' (an aicb tool
//           was called, or a `deferred_tools_delta` added aicb tools), 'gone' (a delta removed the
//           last aicb tool, or listed an aicb server under `failedMcpServers`), or null (no word).
// Deltas are read in file order to keep the net set of aicb tools; every event carries the
// line's timestamp, so a call in a subagent file is ordered against the parent's deltas.
function scanSession(transcriptPath, pattern, agentId) {
  const result = { asked: null, status: null };
  if (!transcriptPath) return result;
  const branch = alternationBranches(pattern)[0];
  const nameRe = new RegExp(`(?<![A-Za-z0-9_])${branch.split('.').pop()}(?![A-Za-z0-9_])`);
  const events = [];
  const { all, own, ownIsSubagent } = sessionTranscripts(transcriptPath, agentId);
  for (const file of all) {
    const mine = resolve(file) === own;
    const raw = readText(file);
    if (raw == null || !raw.includes('aicb')) continue;
    const net = new Set();
    for (const line of raw.split('\n')) {
      if (!line.includes('aicb')) continue;
      const j = parseJson(line);
      if (!j) continue;
      const ts = typeof j.timestamp === 'string' ? j.timestamp : '';
      const a = j.attachment;
      if (a && a.type === 'deferred_tools_delta') {
        const list = (v) => (Array.isArray(v) ? v : []);
        let touched = false;
        for (const n of [...list(a.addedNames), ...list(a.readdedNames)]) {
          if (isAicbTool(n)) {
            net.add(n);
            touched = true;
          }
        }
        for (const n of list(a.removedNames)) {
          if (isAicbTool(n)) {
            net.delete(n);
            touched = true;
          }
        }
        if (list(a.failedMcpServers).some((s) => s && typeof s.name === 'string' && /aicb/i.test(s.name))) {
          net.clear();
          touched = true;
        }
        if (touched) events.push({ ts, present: net.size > 0 });
        continue;
      }
      const content = j.message && j.message.content;
      if (!Array.isArray(content)) continue;
      for (const b of content) {
        if (!b || b.type !== 'tool_use' || !isAicbTool(b.name)) continue;
        events.push({ ts, present: true });
        // A sidechain line in the MAIN file is a subagent's call (the layout before the
        // subagents directory kept them inline), so it is not the asker's question either. In a
        // subagent's own file every assistant line is a sidechain line (measured 2026-11-19 on a
        // real session: 3671 of 3671 assistant tool_use lines in 32 agent files carry
        // isSidechain: true), so there the flag says nothing about who asked.
        if (mine && (ownIsSubagent || j.isSidechain !== true) && inputNames(b.input, nameRe)) {
          result.asked = b.name;
          return result;
        }
      }
    }
  }
  if (events.length) {
    events.sort((x, y) => (x.ts < y.ts ? -1 : x.ts > y.ts ? 1 : 0));
    result.status = events[events.length - 1].present ? 'present' : 'gone';
  }
  return result;
}

// ---------- release 2: aicb is not available ----------
//
// A deny that points at tools the agent does not have can only cost it work. Not seen in measured
// sessions, so this is a safety net, and every doubt resolves to "available".
//   1. The session decides when it has a word (scanSession's status): the host records when a
//      server's tools arrive, leave, or the server fails. That is the "aicb stopped running" case.
//   2. With no word from the session, aicb counts as missing only when NO config file this harness
//      reads mentions it at all. A plain text search on purpose: every attempt to read the config
//      formats properly (server keys, TOML spellings, command resolution) found another spelling
//      it missed, and each miss switched the guard off for a user who has aicb (two reviews).
function harnessConfigFiles(projectDir, home) {
  const claudeDirs = [process.env.CLAUDE_CONFIG_DIR, home && join(home, '.claude')].filter(Boolean);
  const managed =
    process.platform === 'win32'
      ? [process.env.ProgramFiles || 'C:\\Program Files', process.env.ProgramData || 'C:\\ProgramData'].map((d) => join(d, 'ClaudeCode', 'managed-mcp.json'))
      : process.platform === 'darwin'
        ? ['/Library/Application Support/ClaudeCode/managed-mcp.json']
        : ['/etc/claude-code/managed-mcp.json'];
  const cfgHome = process.env.XDG_CONFIG_HOME || (home && join(home, '.config'));
  return {
    '.claude': [
      join(projectDir, '.mcp.json'),
      ...[process.env.CLAUDE_CONFIG_DIR, home].filter(Boolean).map((d) => join(d, '.claude.json')),
      ...claudeDirs.map((d) => join(d, 'plugins', 'installed_plugins.json')),
      ...managed,
    ],
    '.codex': [join(projectDir, '.codex'), process.env.CODEX_HOME, home && join(home, '.codex')]
      .filter(Boolean)
      .map((d) => join(d, 'config.toml')),
    '.opencode': [
      join(projectDir, 'opencode.json'),
      join(projectDir, 'opencode.jsonc'),
      process.env.OPENCODE_CONFIG,
      cfgHome && join(cfgHome, 'opencode', 'opencode.json'),
      cfgHome && join(cfgHome, 'opencode', 'opencode.jsonc'),
    ].filter(Boolean),
  };
}
const HARNESS_LABEL = { '.claude': 'Claude Code', '.codex': 'Codex', '.opencode': 'OpenCode' };

// A reason when aicb is not available, else null.
function aicbUnavailable(projectDir, session) {
  if (session.status === 'present') return null;
  if (session.status === 'gone') return 'its tools were removed or its server failed in this session';
  const all = harnessConfigFiles(projectDir, userHome());
  const files = all[HARNESS_DIR] || Object.values(all).flat();
  if (files.some((p) => /aicb/i.test(readText(p) || ''))) return null;
  return `no aicb server is registered for ${HARNESS_LABEL[HARNESS_DIR] || 'this agent'}`;
}

const WARN_MIXED = (symbols) =>
  `aicb-guard: mixed alternation — symbol-shaped branches (${symbols.join(', ')}) next to plain-text ones. ` +
  `Allowed, because the text branches are exactly what grep is for and no MCP tool can answer them. ` +
  `If the symbol branch is the one that matters, split it out: ${SYMBOL_TOOLS}.`;

const WARN_ALL_SYMBOL = (pattern, symbols) =>
  `aicb-guard: '${pattern}' is a multi-name alternation and every branch (${symbols.join(', ')}) is ` +
  `symbol-shaped — but no MCP tool accepts a multi-name pattern (${SYMBOL_TOOLS} each take exactly ONE ` +
  `symbol string), so this is treated as a TEXT search and allowed. If it was a batch of usage questions, ` +
  `the one-call semantic form is mcp__aicb__batch with N find_usages sub-queries (the same split, one ` +
  `round trip); for finding test methods / assertion sites / model fields by name, grep is the right tool.`;

const WARN_BASH_GREP = (pattern) =>
  `aicb-guard: '${pattern}' looks like a C# symbol. Prefer the semantic MCP tools over grep/rg: ${SYMBOL_TOOLS} — ` +
  `pass the .sln/.slnx/.slnf as sessionId to self-init. (Genuine text search? Ignore this.)`;

// Deliberately no evaluate_change_set and no save_session/compare_with_previous sentence here.
// Both were in this nudge and were measured: agents did not call them from it, because at the first
// .cs edit build, tests, get_diagnostics and git already answer the question those tools would.
// Do not re-add them.
const NUDGE_EDIT_CS =
  'aicb-reminder: editing C#. Before ANY edit to a symbol other code names — a rename counts, so does a signature, ' +
  'a default value or a shared enum/interface/DTO — run mcp__aicb__impact_of_change; ' +
  'it gives the TRANSITIVE fan-in a compile does not check. After your edits, mcp__aicb__refresh_session and THEN ' +
  'mcp__aicb__get_diagnostics is a faster "does it still compile" than a full build. That order is not cosmetic: ' +
  'get_diagnostics compiles the SESSION snapshot, so without the refresh it reports the pre-edit source (it now ' +
  'says so in a leading verdict:"stale" — the refresh is the cheap fix).';

const NUDGE_BUILD =
  'aicb-reminder: a full build/test is fine. mcp__aicb__refresh_session + mcp__aicb__get_diagnostics (Roslyn, no ' +
  'build needed) pre-checks compile errors — refresh FIRST, or the diagnostics describe the pre-edit source.';

// Read discipline: `Read` is the single largest context consumer
// of the whole tracked window — 86% of ALL tool-result context; within Read, results
// > 50k chars are 254 of 1390 calls carrying 70.8% of the Read mass, > 100k chars are
// 115 calls carrying 42.4%, max 223,218 chars (~56k tokens in ONE call). The thresholds
// below are grounded in that distribution (on-disk bytes ~ result chars minus the line-
// number prefixes). Two tiers: >= READ_BIG nudges once per session (the general habit);
// >= READ_HUGE nudges EVERY time — a single such read costs ~25k+ tokens, so a ~350-char
// reminder is always a good trade. A Read that already passes offset/limit is the
// disciplined case and is never nudged. Measured over recorded sessions: 48.4% of reads now carry
// offset/limit and text reads >= 50k fell 225 -> 4 — the only nudge in this file that changed
// behaviour, because it asks for two parameters on a call the agent is already making.
const READ_BIG = 50_000; // bytes on disk
const READ_HUGE = 100_000;

// Binary / paged formats where offset/limit does not apply (images render, PDFs page
// via `pages`) — size-nudging them would give inapplicable advice.
const READ_SKIP_EXT = /\.(png|jpe?g|gif|bmp|ico|webp|pdf|ipynb|zip|dll|exe|pdb|db)$/i;

const NUDGE_READ = (bytes, isCs) =>
  `aicb-reminder: this file is ${Math.round(bytes / 1024)} KB — a full Read puts ~${Math.round(bytes / 4000)}k tokens ` +
  'into context. Locate the target first (Grep -n on this file), then Read the slice with offset/limit.' +
  (isCs ? ' For a C# symbol question, mcp__aicb__symbol_signature / find_symbol return the relevant shape without the file.' : '') +
  ' Reading the whole file IS right before a full-file rewrite or review — then just proceed.';

// The whole decision in ONE exported, side-effect-free-of-stdio function. The
// CLI path below feeds it the parsed stdin payload and translates the result
// back into the hook reply protocol; the OpenCode plugin calls it directly with
// a Claude-Code-shaped input and never touches this file's stdin/exit paths.
//
// The input contract is the hook wire format: { tool_name, tool_input,
// session_id, cwd }. projectDir resolution keeps the CLI's exact precedence —
// CLAUDE_PROJECT_DIR (set by Claude Code at spawn), then input.cwd (what the
// OpenCode plugin passes), then process.cwd().
export function decide(input = {}) {
  const tool = input.tool_name || '';
  const ti = input.tool_input || {};
  const projectDir = process.env.CLAUDE_PROJECT_DIR || input.cwd || process.cwd();
  const sessionId = input.session_id || '';

  // Self-gate: only act inside a C# solution.
  if (!hasSln(projectDir)) return ALLOW;

  if (tool === 'Grep') {
    const pattern = ti.pattern || '';
    // Scope beats the pattern: a search pinned away from C# cannot be a symbol sweep, so it is
    // neither denied nor warned about.
    if (scopeIsNonCs(ti.glob, ti.type, ti.path) || pathIsSingleFile(ti.path, projectDir)) return ALLOW;
    if (looksLikeSymbol(pattern)) {
      // A search of another solution is not a question about this one (pathIsForeign). It stays
      // a visible warn, like the two releases below, so a reader of the transcript sees why the
      // search went ahead.
      if (pathIsForeign(ti.path, projectDir)) return warn(RELEASE_FOREIGN(pattern));
      const session = scanSession(input.transcript_path, pattern, input.agent_id);
      if (session.asked) return warn(RELEASE_AFTER_AICB(pattern, session.asked));
      const why = aicbUnavailable(projectDir, session);
      if (why) return warn(RELEASE_AICB_UNAVAILABLE(pattern, why));
      return deny(DENY_MSG(pattern, HARNESS_DIR === '.claude' && !!input.transcript_path));
    }
    // Per call, not warnOnce: the text names the concrete branches, so a later alternation
    // carries different information (same reasoning as WARN_BASH_GREP, which also repeats).
    const allSymbols = allSymbolAlternation(pattern);
    if (allSymbols) return warn(WARN_ALL_SYMBOL(pattern, allSymbols));
    const mixed = mixedAlternation(pattern);
    if (mixed) return warn(WARN_MIXED(mixed));
    return ALLOW;
  }

  if (tool === 'Edit' || tool === 'Write' || tool === 'MultiEdit') {
    const fp = (ti.file_path || '').toLowerCase();
    if (fp.endsWith('.cs')) return warnOnce(projectDir, sessionId, 'edit-cs', NUDGE_EDIT_CS);
    return ALLOW;
  }

  // Codex's equivalent of the branch above — see applyPatchPaths for why it needs its own.
  // The `edit-cs` key is shared on purpose: it is the same fact about the same session, so a
  // session that already got the nudge from an Edit must not get it again from a patch.
  if (tool === 'apply_patch') {
    if (applyPatchPaths(ti.command).some((p) => p.toLowerCase().endsWith('.cs'))) {
      return warnOnce(projectDir, sessionId, 'edit-cs', NUDGE_EDIT_CS);
    }
    return ALLOW;
  }

  if (tool === 'Read') {
    const fp = String(ti.file_path || '').trim();
    // offset/limit present IS the discipline; pages is the PDF equivalent. An explicit
    // offset of 0 without a limit is still a full read, so it does not count.
    if (!fp || ti.limit != null || (ti.offset != null && ti.offset > 0) || ti.pages != null || READ_SKIP_EXT.test(fp)) return ALLOW;
    let size = 0;
    try {
      size = statSync(isAbsolute(fp) ? fp : join(projectDir, fp)).size;
    } catch {
      return ALLOW; // missing/unreadable: the Read itself will surface that — nothing to nudge
    }
    if (size >= READ_BIG) {
      const msg = NUDGE_READ(size, /\.cs$/i.test(fp));
      // The HUGE tier warns every time and deliberately does NOT claim the 'read-big'
      // marker: in the CLI it exits before warnOnce runs, so a later BIG read must
      // still warn — decide() preserves that parity exactly.
      if (size >= READ_HUGE) return warn(msg);
      return warnOnce(projectDir, sessionId, 'read-big', msg);
    }
    return ALLOW;
  }

  if (tool === 'Bash') {
    const cmd = ti.command || '';
    // grep/rg/findstr on a symbol -> warn only (a shell command can do anything, so this
    // stays a nudge; the hard block is reserved for the Grep TOOL, where the input is typed).
    if (SEARCH_GATE.test(cmd)) {
      const pattern = bashSymbolSweep(cmd, projectDir);
      if (pattern) return warn(WARN_BASH_GREP(pattern));
      return ALLOW;
    }
    // dotnet build/test -> one-time pre-flight reminder.
    if (/\bdotnet\s+(build|test)\b/i.test(cmd)) {
      return warnOnce(projectDir, sessionId, 'dotnet-build', NUDGE_BUILD);
    }
    return ALLOW;
  }

  return ALLOW;
}

// Translate a decision back into the hook reply protocol — byte-for-byte the
// JSON the CLI emitted before decide() was extracted.
function emitDecision(d) {
  if (d.decision === 'allow') process.exit(0);
  if (d.decision === 'deny') {
    emit({ hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'deny', permissionDecisionReason: d.reason } });
  }
  emit({ hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'allow', additionalContext: d.context } });
}

// Is THIS process a CLI invocation of this file (as opposed to an import)? Node loads the main
// module by its REAL path, so import.meta.url names the target of a junction, symlink or subst
// drive while argv[1] keeps the path as typed: both sides are resolved to their real paths,
// else a guard started through a linked hooks folder emits nothing
// and every Grep passes silently. Case folds on Windows. An import under OpenCode/Bun
// has argv[1] pointing at the host binary, never at this file, so the gate stays shut and
// stdin/exit are untouched. Kept local, not imported: this file ships alone (OpenCode plugin
// folder, `aicb init`), and a static import outside it would kill the module before it decides.
function isMainModule() {
  try {
    const fold = (p) => (process.platform === 'win32' ? p.toLowerCase() : p);
    return fold(realpathSync(process.argv[1] ?? '')) === fold(realpathSync(fileURLToPath(import.meta.url)));
  } catch {
    return false;
  }
}

async function main() {
  let input = {};
  try {
    input = JSON.parse((await readStdin()) || '{}');
  } catch {
    emitDecision(ALLOW);
  }
  emitDecision(decide(input));
}

if (isMainModule()) main().catch(() => process.exit(0)); // fail open
