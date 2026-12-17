import { execFile, spawn } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { accessSync, constants, readSync, renameSync, statSync, unlinkSync, writeFileSync } from "node:fs";
import { delimiter, dirname, extname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { promisify } from "node:util";
import type { LocalEditor, SourceDraft } from "@codecivitas/core";
import { resolveInside, withInsideFile } from "./inside.js";
import { StoreError } from "./store.js";

// Leave room for JSON escaping in the existing 1 MiB WebSocket message limit.
const EDIT_BYTES = 128 * 1024;
const DOTNET_EXTENSIONS = new Set([".cs", ".vb", ".fs", ".fsi", ".xaml", ".razor", ".cshtml"]);
const WEB_EXTENSIONS = new Set([
  // TypeScript and JavaScript (a model of EcmaScope), and Vue single-file components.
  ".ts", ".tsx", ".mts", ".cts", ".js", ".jsx", ".mjs", ".cjs", ".vue",
  // The template of an Angular component, a second file of its type (HTML, or SVG).
  ".html", ".htm", ".svg",
]);
/**
 * Folders no source file of a model lies in, by the kind of file, as each provider never reads them. A .NET file: the
 * stores of version control and of Visual Studio, and the build output of .NET (`bin`, `obj`). A TypeScript,
 * JavaScript or template file: the stores of version control and of Visual Studio, installed packages and the caches
 * of frameworks; not `bin`, where Node keeps its own scripts (`bin/www.js`), and not `dist`, `build` or `coverage`,
 * which EcmaScope reads as source when they hold TypeScript.
 */
const DOTNET_NOT_SOURCE = new Set([".git", ".vs", "bin", "obj"]);
const WEB_NOT_SOURCE = new Set([
  ".git", ".vs", ".hg", ".svn",
  "node_modules", "bower_components", "jspm_packages",
  ".yarn", ".pnpm-store", ".next", ".nuxt", ".output", ".svelte-kit", ".astro", ".turbo", ".cache", ".vercel", ".netlify",
]);

/** The folders a file of this extension never lies in; undefined when CodeCivitas does not open such a file. */
function notSourceFolders(extension: string): ReadonlySet<string> | undefined {
  if (DOTNET_EXTENSIONS.has(extension)) return DOTNET_NOT_SOURCE;
  if (WEB_EXTENSIONS.has(extension)) return WEB_NOT_SOURCE;
  return undefined;
}
const run = promisify(execFile);
type Source = { root: string; path: string };

function checkSourcePath(source: Source, full: string): void {
  const name = (path: string) => process.platform === "win32" ? path.toLowerCase() : path;
  const parts = relative(source.root, full).split(sep);
  const notSource = notSourceFolders(extname(full).toLowerCase());
  if (name(resolve(source.root, source.path)) !== name(full) || !notSource ||
      parts.some((part) => notSource.has(part.toLowerCase()))) {
    throw new StoreError("unsupported-source", "This file is not a local source file that CodeCivitas can open or edit");
  }
}

function readDraft(source: Source) {
  const read = withInsideFile(source.root, source.path, { maxBytes: EDIT_BYTES }, (fd, full, stat) => {
    checkSourcePath(source, full);
    if (stat.nlink !== 1n) throw new StoreError("unsupported-source", "Linked source files cannot be edited");
    const buffer = Buffer.allocUnsafe(EDIT_BYTES + 1);
    let length = 0;
    while (length < buffer.length) {
      const count = readSync(fd, buffer, length, buffer.length - length, null);
      if (count === 0) break;
      length += count;
    }
    if (length > EDIT_BYTES) throw new StoreError("too-large", "The source file exceeds 128 KiB");
    const bytes = buffer.subarray(0, length);
    let text: string;
    try {
      text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
    } catch {
      throw new StoreError("unsupported-source", "This editor supports UTF-8 source files");
    }
    const crlf = text.includes("\r\n");
    const normalized = text.replaceAll("\r\n", "\n");
    if (normalized.includes("\r") || text.includes("\0") || (crlf && text.replaceAll("\r\n", "").includes("\n"))) {
      throw new StoreError("unsupported-source", "This editor requires consistent LF or CRLF line endings and plain text");
    }
    const revision = createHash("sha256").update(full).update("\0").update(String(stat.ino)).update("\0").update(bytes).digest("hex");
    const draft: SourceDraft = { path: source.path, text: normalized, revision };
    return { ok: true as const, draft, full, mode: Number(stat.mode & 0o777n), crlf, bom: bytes.subarray(0, 3).equals(Buffer.from([0xef, 0xbb, 0xbf])) };
  });
  if (!read.ok) throw new StoreError(read.code, read.code === "too-large" ? "The source file exceeds 128 KiB" : read.message);
  return read;
}

export function loadSourceDraft(source: Source): SourceDraft {
  return readDraft(source).draft;
}

export function saveSourceDraft(source: Source, revision: string, text: string): void {
  const before = readDraft(source);
  const conflict = () => new StoreError("source-conflict", "The source file changed on disk since the editor opened it");
  if (before.draft.revision !== revision) throw conflict();
  if (/[\r\0\uD800-\uDFFF]/u.test(text)) throw new StoreError("bad-message", "Invalid source text");
  const contents = Buffer.from((before.bom ? "\ufeff" : "") + (before.crlf ? text.replaceAll("\n", "\r\n") : text), "utf8");
  if (contents.length > EDIT_BYTES) throw new StoreError("too-large", "The source file exceeds 128 KiB");
  if (before.draft.text === text) return;
  const temp = join(dirname(before.full), `.codecivitas-${randomUUID()}.tmp`);
  try {
    accessSync(before.full, constants.W_OK);
    writeFileSync(temp, contents, { flag: "wx", mode: before.mode });
    if (readDraft(source).draft.revision !== revision) throw conflict();
    // Same folder so the replacement is atomic and file watchers see it as a save.
    renameSync(temp, before.full);
  } catch (error) {
    if (error instanceof StoreError) throw error;
    throw new StoreError("source-write-failed", "The source file could not be saved. Check write permissions and try again");
  } finally {
    try { unlinkSync(temp); } catch { /* renamed, or never created */ }
  }
}

const windows = process.platform === "win32";

function executable(path: string): boolean {
  try {
    if (!statSync(path).isFile()) return false;
    accessSync(path, constants.X_OK);
    return true;
  } catch {
    return false;
  }
}

function codeExecutable(): string | undefined {
  const env = process.env;
  const path = (env.PATH ?? "").split(delimiter).filter(isAbsolute);
  if (windows) {
    const installed = [env.LOCALAPPDATA && join(env.LOCALAPPDATA, "Programs"), env.ProgramFiles, env["ProgramFiles(x86)"]]
      .filter((dir): dir is string => !!dir && isAbsolute(dir))
      .map((dir) => join(dir, "Microsoft VS Code", "Code.exe"));
    return [...installed, ...path.map((dir) => join(dir, "Code.exe")),
      ...path.filter((dir) => executable(join(dir, "code.cmd"))).map((dir) => join(dir, "..", "Code.exe"))].find(executable);
  }
  return ["/Applications/Visual Studio Code.app/Contents/Resources/app/bin/code", ...path.map((dir) => join(dir, "code"))].find(executable);
}

async function visualStudioExecutable(): Promise<string | undefined> {
  if (!windows) return;
  const base = process.env["ProgramFiles(x86)"] ?? process.env.ProgramFiles;
  if (!base || !isAbsolute(base)) return;
  const vswhere = join(base, "Microsoft Visual Studio", "Installer", "vswhere.exe");
  if (!executable(vswhere)) return;
  const { stdout } = await run(vswhere, ["-latest", "-prerelease", "-products", "*", "-find", "Common7/IDE/devenv.exe", "-utf8"], { windowsHide: true, timeout: 3000, maxBuffer: 32_768 });
  return stdout.split(/\r?\n/).map((line) => line.trim()).find((path) => isAbsolute(path) && executable(path));
}

export async function openLocalSource(source: Source, editor: LocalEditor, line: number): Promise<void> {
  let program: string | undefined;
  try {
    program = editor === "vscode" ? codeExecutable() : await visualStudioExecutable();
  } catch {
    throw new StoreError("editor-failed", "The editor installation could not be checked");
  }
  if (!program) throw new StoreError("editor-missing", editor === "vscode" ? "VS Code was not found" : "Visual Studio was not found");
  const result = resolveInside(source.root, source.path);
  if (!result.ok) throw new StoreError(result.code, result.message);
  checkSourcePath(source, result.full);
  if (!statSync(result.full).isFile()) throw new StoreError("missing-file", "The source file is no longer available");
  const args = editor === "vscode" ? ["--goto", `${result.full}:${line}`] : [result.full, "/Command", `Edit.GoTo ${line}`];
  await new Promise<void>((ok, fail) => {
    const child = spawn(program!, args, { detached: true, stdio: "ignore", cwd: dirname(program) });
    child.once("error", () => fail(new StoreError("editor-failed", "The editor could not be started")));
    child.once("spawn", () => { child.unref(); ok(); });
  });
}
