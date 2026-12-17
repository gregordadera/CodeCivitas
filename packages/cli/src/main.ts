/**
 * `codecivitas`: the one command of the package.
 *
 *   codecivitas [solution|model|folder]   Standalone (way 2): opens the window and has AICB analyse the solution.
 *   codecivitas --sample                  The sample city, without AICB.
 *   codecivitas mcp                       MCP server over stdio for an agent (way 1).
 *   codecivitas zoning export [solution]  The user's zoning into .codecivitas/zoning.json, for the repository.
 *   codecivitas tours markdown [solution] The curated tours as a Markdown document, for readers without CodeCivitas.
 *   codecivitas tours pdf [solution]      The same as one PDF file, with a picture of the city at each station.
 *   codecivitas bookmarks export [solution] [--name <bookmark>]  The user's bookmarks into .codecivitas/bookmarks.json.
 *   codecivitas city export [solution]    The city as one HTML file without source code, for readers without CodeCivitas.
 *   codecivitas validate <file>...        Checks model, scene, tour and proposal files against the public formats.
 *
 * `bin/codecivitas.mjs` checks the Node version first and then loads this module (bundled as `dist/cli.js`).
 * Standalone, what the user reads goes to stdout and errors to stderr; under MCP stdout belongs to the protocol and
 * everything else goes to stderr. Local paths are printed only as the user typed them: the model files under the
 * CodeCivitas home, the solution's absolute path and AICB's log stay out unless `--verbose` asks for them.
 *
 * One CodeCivitas per solution (`lock.ts`): a window start and the agent's server claim the lock of what they show; a
 * second window start on it brings up that window and ends.
 */

import { closeSync, existsSync, lstatSync, mkdirSync, mkdtempSync, openSync, readdirSync, readFileSync, realpathSync, rmSync, statSync, writeFileSync, writeSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { basename, dirname, join, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { styleText } from "node:util";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { BOOKMARKS_MAX, hasMemberData, modelRefExists, solutionPathOf, TOUR_FILE_SUFFIX, TOURS_DIR, tourSymbolLookup, tourTitleIn, type Model, type ModelStatus, type TourMarkdownOptions } from "@codecivitas/core";
import { AicbProvider, DEFAULT_AICB_LAUNCH, findExecutable, hardenProgramStarts, programPath, SHARED_VARIABLE, windowsProgram } from "@codecivitas/provider-aicb";
import {
  BOOKMARK_FILE_BYTES,
  bookmarkFileOf,
  BookmarkStore,
  checkTourFolder,
  CodeCivitasServer,
  shareBookmarks,
  shareZoning,
  createMcpServer,
  DEFAULT_PORT,
  findRecipe,
  installCrashNet,
  launchDetached,
  MCP_CLOSE_MS,
  stopOnce,
  RECIPES,
  recipeText,
  landNameOf,
  modelOfBytes,
  modelPathIn,
  readTourFile,
  solutionDirOf,
  solutionKeyOf,
  TOUR_FILE_BYTES,
  toursDirOf,
  zoningFileOf,
  zoningSolutionName,
  ZONING_FILE_BYTES,
  ZoningStore,
  type ServerOptions,
} from "@codecivitas/server";
import { tourFileLines, toursCheckAnnotations, toursCheckJson, toursCheckText, toursFolderShown } from "./tours-check.js";
import { linkBoundary, markdownLinkBase, noToursText, pickTour, tourLeftOutText, tourNotFoundText, toursMarkdownDocument, toursMarkdownWrittenText, type NamedTour } from "./tours-markdown.js";
import { zoningExportNothingText, zoningExportText } from "./zoning-export.js";
import { bookmarkFileShown, bookmarksExportNothingText, bookmarksExportText, bookmarksMissingText, bookmarksUnreadableText } from "./bookmarks-export.js";
import { cityExportText, cityPage, defaultCityFile, findTraces, isCityPage, isPageName, machineNames, noAnalysisText, notACityPageText, pageBytes, tracesText } from "./city-export.js";
import { collectCity, exportHome, exportTours, tourFolderOf } from "./city-data.js";
import { BrowserError, findBrowser, isFile, launchBrowser, type Browser } from "./browser.js";
import { defaultPdfFile, isPdf, isPdfName, noBrowserText, PDF_PICTURE_QUALITY, pdfWrittenText, PICTURE_HEIGHT, PICTURE_WIDTH, pictureNames, picturesFolderName, picturesNeedModelText, picturesWrittenText, stalePictures } from "./tour-pictures.js";
import { tourPrintPage } from "./tour-print.js";
import { printPdf, takePictures, type Pictures } from "./tour-shots.js";
import { parseArgs, targetKind, type RunOptions } from "./args.js";
import { findSolutions } from "./find.js";
import { acquireLock, lockKey, lockRecordOf, type AskHandler, type AskReply, type HeldLock, type JumpAnswer, type ShowPlace } from "./lock.js";
import { parsePlace, SHOW_EXIT, showInRunning, showRunText } from "./show.js";
import { installFailed, installSkills, installText, recipeListText, type InstallPlace } from "./recipe-files.js";
import { ensureSample, sampleModelPath } from "./sample.js";
import {
  agentHint,
  aicbMissingText,
  aicbStartedText,
  alreadyShownText,
  cannotWriteText,
  emptyCityText,
  helpText,
  filtersBesideText,
  manySolutionsText,
  noSolutionText,
  noSourceFolderText,
  notFoundText,
  otherSourceText,
  portTakenText,
  quote,
  REPOSITORY,
  silentHolderText,
  slowAnswerText,
  stuckStartText,
  unsupportedText,
  waitingForStartText,
  type Invocation,
  type ShownKind,
} from "./text.js";

const startedAt = performance.now();

const VERSION = readVersion();

const invocation: Invocation = {
  platform: process.platform,
  viaNpx: process.env.npm_command === "exec" || (process.argv[1] ?? "").includes(`${sep}_npx${sep}`),
};

// --- output -------------------------------------------------------------------------------------

const tty = process.stdout.isTTY === true;
let progressShown = false;

// A terminal that closed, or a pipe whose reader ended (`codecivitas … | head`): the next line written is an `error`
// event of the stream, which without a listener ends the process in the middle of its shutdown (the plans and the
// chronicle not flushed). Nobody reads the lines any more; the work goes on.
process.stdout.on("error", () => {});
process.stderr.on("error", () => {});

/**
 * The last net (`crash.ts`): an error that nothing caught is one sentence on stderr instead of
 * a stack trace (the details with --verbose; under MCP always, in the host's log), then the process ends after a short
 * tidy-up. Errors with a message of their own keep it. Never stdout: under MCP it carries the protocol.
 */
const net = installCrashNet({
  write: (text) => {
    const lines = text.split("\n");
    if (net.mode.mcp) for (const line of lines) logTo("codecivitas")(line);
    else {
      clearProgress();
      process.stderr.write(lines.map((l, i) => (i === 0 ? paint("red", l, process.stderr) : l)).join("\n") + "\n");
    }
  },
  known: (e) => cannotWriteText(e as NodeJS.ErrnoException),
  reportTo: `${REPOSITORY}/issues`,
});
net.onCrash(() => releaseLocks());

function paint(format: Parameters<typeof styleText>[0], text: string, stream: NodeJS.WriteStream = process.stdout): string {
  return styleText(format, text, { stream });
}

function clearProgress(): void {
  if (progressShown) process.stdout.write("\r\x1b[2K");
  progressShown = false;
}

/** A line for the user (stdout). */
function say(line = ""): void {
  clearProgress();
  process.stdout.write(line + "\n");
}

/** A line that the next one replaces, in a terminal; elsewhere an ordinary line. */
function progress(line: string): void {
  if (!tty) return say(line);
  process.stdout.write("\r\x1b[2K" + line.slice(0, Math.max(20, (process.stdout.columns ?? 80) - 1)));
  progressShown = true;
}

function fail(message: string, code = 1): never {
  // An unexpected error ends the process already (the net): what fails because its tidy-up closed the server says
  // nothing more. The net drops this throw and ends the process once the tidy-up is done.
  if (net.ending) throw net.hush;
  clearProgress();
  process.stderr.write(message.split("\n").map((l, i) => (i === 0 ? paint("red", l, process.stderr) : l)).join("\n") + "\n");
  process.exit(code);
}

const logTo = (prefix: string) => (line: string) => {
  clearProgress();
  process.stderr.write(`${paint("dim", `[${prefix}]`, process.stderr)} ${line}\n`);
};

// --- main ---------------------------------------------------------------------------------------

async function main(): Promise<void> {
  // A program started by name is never looked up in the current folder (Windows), also by what we start.
  hardenProgramStarts();
  const command = parseArgs(process.argv.slice(2), {
    env: process.env,
    interactive: process.stdin.isTTY === true || process.stdout.isTTY === true,
  });
  if (command.kind === "mcp") net.mode = { mcp: true, verbose: false };
  else if (command.kind === "open" || command.kind === "sample") net.mode = { mcp: false, verbose: command.options.verbose };
  switch (command.kind) {
    case "help":
      return say(helpText(VERSION, invocation));
    case "version":
      return say(VERSION);
    case "error": {
      // "codecivitas tours" with a folder of that name here: the command word took it.
      const folder = command.folder !== undefined && isFolder(command.folder) ? `\n  To open the folder named ${command.folder}, write: codecivitas ./${command.folder}` : "";
      return fail(`${command.message}${folder}\n  codecivitas --help shows what it takes.`, 2);
    }
    case "mcp":
      return runMcp(command.options, command.implicit);
    case "sample": {
      const home = homeDir();
      // Written after the claim: a second start that hands over leaves the folder of the running one alone.
      const write = () => {
        if (!existsSync(join(home, "sample"))) progress("Writing the sample city (once) …");
        ensureSample(home, VERSION);
      };
      return runWindow({ kind: "model", file: sampleModelPath(home), shown: "the sample city", sample: true }, command.options, write);
    }
    case "open":
      return runWindow(withSource(resolveTarget(command.target), command.source), command.options);
    case "tours-check":
      return runToursCheck(command.target, command.model, command.format);
    case "tours-markdown":
      return runToursMarkdown(command);
    case "tours-pdf":
      return runToursPdf(command);
    case "zoning-export":
      return runZoningExport(command.target);
    case "bookmarks-export":
      return runBookmarksExport(command.target, command.names);
    case "city-export":
      return runCityExport(command);
    case "recipes-list":
      say(recipeListText());
      if (isFolder("recipes")) say("\nTo open the folder named recipes, write: codecivitas ./recipes");
      return;
    case "recipes-show": {
      const recipe = findRecipe(command.name);
      if (!recipe) fail(`There is no recipe "${command.name}". There are: ${RECIPES.map((r) => r.name).join(", ")}.`, 2);
      return say(recipeText(recipe, command.target).trimEnd());
    }
    case "recipes-install":
      return runRecipesInstall(command);
    case "show":
      return runShow(command);
    case "validate":
      return runValidate(command);
  }
}

/**
 * `codecivitas validate <file>...`: the findings as lines (or one JSON object) on stdout; exit code 0 when every file
 * passed, 1 when one did not, 2 when the call itself lacks something (`validate.ts`).
 */
async function runValidate(command: Extract<ReturnType<typeof parseArgs>, { kind: "validate" }>): Promise<void> {
  // Loaded here, so that no other command reads the validator and the schemas.
  const { validateFiles, validationJson, validationText, ValidateUsageError, VALIDATE_EXIT } = await import("./validate.js");
  try {
    const run = await validateFiles(command.files, { strict: command.strict, ...(command.model !== undefined ? { model: command.model } : {}), ...(command.result !== undefined ? { result: command.result } : {}) });
    say(command.json ? validationJson(run) : validationText(run));
    process.exitCode = run.ok ? VALIDATE_EXIT.ok : VALIDATE_EXIT.failed;
  } catch (e) {
    if (e instanceof ValidateUsageError) return fail(e.message, VALIDATE_EXIT.usage);
    throw e;
  }
}

function isFolder(path: string): boolean {
  try {
    return statSync(path).isDirectory();
  } catch {
    return false;
  }
}

// --- show: from the editor into the city ----------------------------------------------------------

/**
 * `codecivitas show <file>[:line[:column]] [line]`: the running CodeCivitas whose solution holds the file flies to the
 * building at that line and selects it, or opens its window with it (`show.ts`, exit codes there). The file must exist;
 * it is named to the running one by its real path, so a link or another spelling of the drive finds the same folder.
 */
async function runShow(command: Extract<ReturnType<typeof parseArgs>, { kind: "show" }>): Promise<void> {
  const place = parsePlace(command.place, command.line);
  if ("error" in place) return fail(place.error, SHOW_EXIT.usage);
  let typed = place.path;
  let line = place.line;
  let full = resolve(typed);
  // "notes:12" may be a file of that very name (not on Windows): then it is the file, without a line.
  if (!existsSync(full) && place.whole !== typed && existsSync(resolve(place.whole))) {
    typed = place.whole;
    full = resolve(typed);
    line = undefined;
  }
  if (!existsSync(full)) return fail(`No such file: ${quote(typed)}`, SHOW_EXIT.usage);
  if (isFolder(full)) return fail(`${quote(typed)} is a folder; show takes a file of the solution: codecivitas show src/Shop/Cart.cs:42`, SHOW_EXIT.usage);
  try {
    full = realpathSync.native(full);
  } catch {
    // Keeps its resolved spelling.
  }
  const run = await showInRunning({
    dir: join(homeDir(), "running"),
    place: { path: full, ...(line !== undefined ? { line } : {}) },
    browser: command.browser,
    onWait: () => progress(paint("dim", "The CodeCivitas for this solution is still starting; waiting for its city …")),
  });
  clearProgress();
  const text = showRunText(run, typed);
  if (text.error) return fail(text.lines.join("\n"), text.code);
  text.lines.forEach((l, i) => say(i === 0 ? l : paint("dim", l)));
}

/** What a running window does when `codecivitas show` asks it for a place of the editor (`editor-jump.ts`). */
async function jumpAsk(app: CodeCivitasServer, place: ShowPlace, browser: boolean, mayGiveAddress: boolean, note: (line: string) => void): Promise<AskReply> {
  const result = await app.editorJump(place);
  let jump: JumpAnswer;
  if (result.status === "shown") {
    const { typeId: _id, ...shown } = result;
    jump = shown;
    note(`Your editor asked for ${result.file}${result.line !== undefined ? `:${result.line}` : ""}: selected ${result.type}.`);
  } else jump = result;
  if (result.status !== "shown" || result.window !== "opening") return { opened: false, jump };
  // No window open: it comes with the selection (the server sends it once the window connects).
  if (!browser) return mayGiveAddress ? { opened: false, launchUrl: app.endpoint.launchUrl(), jump } : { opened: false, jump };
  // Two jumps at the same moment would each open a tab: one is enough.
  if (Date.now() - lastBrowserAt >= BROWSER_AGAIN_MS) openInBrowser(app.endpoint.launchUrl(), note);
  return { opened: true, jump };
}

/** The real path of a solution's folder for its lock (`LockRecord.folder`), or undefined. */
function lockFolder(dir: string | null): string | undefined {
  if (!dir) return undefined;
  try {
    return realpathSync.native(dir);
  } catch {
    return resolve(dir);
  }
}

// --- recipes ----------------------------------------------------------------------------------------

function runRecipesInstall(command: Extract<ReturnType<typeof parseArgs>, { kind: "recipes-install" }>): void {
  const base = command.user ? homedir() : resolve(command.folder ?? ".");
  if (!command.user && !isFolder(base)) fail(command.folder === null ? "This folder cannot be read." : `No such folder: ${command.folder}`, 2);
  const place: InstallPlace = { base, user: command.user, claudeConfigDir: process.env.CLAUDE_CONFIG_DIR, ...(command.host ? { host: command.host } : {}) };
  const results = installSkills(place, command.force);
  say(installText(results, place));
  process.exitCode = installFailed(results) ? 1 : 0;
}

// --- zoning export ---------------------------------------------------------------------------------

/**
 * `codecivitas zoning export [solution|folder]`: writes the user's zoning of a solution, as the window and the agent
 * left it in the CodeCivitas home, into `.codecivitas/zoning.json` beside the solution (for a solution filter, beside the
 * solution it filters), without paths. A clone of the repository then opens with the city planned; the server reads
 * the file while a home has no zoning of that solution. Exit code 1 when there is nothing to export or the file cannot
 * be written, 2 when the command cannot run (no such folder, no solution).
 */
function runZoningExport(typed: string | null): void {
  const where = locateSolution(typed);
  if (!where.solution) fail(`No .sln, .slnx or .slnf was found ${typed === null ? "here" : `in ${quote(typed)}`} (or one level down): the zoning belongs to a solution.\n  Name it: codecivitas zoning export path/to/App.sln`, 2);
  const solution = where.solution;
  // Only the home: the file of the repository is what is written here, never a source of it. The window's "Share with
  // the team" writes it the same way (`shareZoning`).
  const shared = shareZoning(ZoningStore.open(homeDir(), solution).list(), where.dir, zoningSolutionName(solution));
  if (!shared.done) {
    if (shared.why === "nothing") fail(zoningExportNothingText(basename(solution), where.shown, existsSync(zoningFileOf(where.dir))), 1);
    if (shared.why === "too-large") fail(`The zoning is larger than ${ZONING_FILE_BYTES / 1024 / 1024} MB, more than a clone would read; it is not written.`, 1);
    fail(shared.code ? `The zoning cannot be written (${shared.code}).` : shared.message, 1);
  }
  const zoning = shared.file;
  for (const line of zoningExportText({ shown: where.shown, file: shared.target, districts: zoning.districts, types: zoning.types, lost: zoning.lost, pathsLeftOut: zoning.pathsLeftOut, unreadable: zoning.unreadable, changed: shared.changed })) say(line);
}

// --- bookmarks export ------------------------------------------------------------------------------

/**
 * `codecivitas bookmarks export [solution|folder] [--name <bookmark>]...`: puts the user's own bookmarks of a solution,
 * as the window left them in the CodeCivitas home, into `.codecivitas/bookmarks.json` beside the solution (for a
 * solution filter, beside the solution it filters), without paths; `names` picks some of them. What the file holds
 * already stays, an own bookmark of the same name replaces it. Whoever opens the solution then finds them as shared
 * bookmarks. Exit code 1 when there is nothing to export, a name is not one of the user's, or the file cannot be
 * used or written; 2 when the command cannot run (no such folder, no solution).
 */
function runBookmarksExport(typed: string | null, names: readonly string[] | undefined): void {
  const where = locateSolution(typed);
  if (!where.solution) fail(`No .sln, .slnx or .slnf was found ${typed === null ? "here" : `in ${quote(typed)}`} (or one level down): bookmarks belong to a solution.\n  Name it: codecivitas bookmarks export path/to/App.sln`, 2);
  const solution = where.solution;
  // Only the home: the file of the repository is what is written here, never a source of own bookmarks.
  const own = BookmarkStore.open(homeDir(), solution).own();
  if (own.length === 0) fail(bookmarksExportNothingText(basename(solution), where.shown, existsSync(bookmarkFileOf(where.dir))), 1);
  const same = (a: string, b: string) => a.replace(/\s+/g, " ").trim().toLowerCase() === b.replace(/\s+/g, " ").trim().toLowerCase();
  if (names) {
    const missing = names.filter((n) => !own.some((b) => same(b.name, n)));
    if (missing.length > 0) fail(bookmarksMissingText(missing, basename(solution), own.map((b) => b.name)), 1);
  }
  const chosen = names ? own.filter((b) => names.some((n) => same(b.name, n))) : own;
  // The checks and the writer of the window's "Share with the team" (`shareBookmarks`): a file the reader leaves aside,
  // or one with bookmarks this version cannot read, is the team's and is not overwritten in passing.
  const shared = shareBookmarks(chosen, where.dir, zoningSolutionName(solution));
  if (!shared.done) {
    switch (shared.why) {
      case "nothing":
        fail(bookmarksExportNothingText(basename(solution), where.shown, existsSync(bookmarkFileOf(where.dir))), 1);
      case "unusable":
        fail(`${bookmarkFileShown(where.shown, shared.file)} is there but cannot be used: ${shared.problem}\n  Fix or remove it first; it is not overwritten.`, 1);
      case "unreadable":
        fail(bookmarksUnreadableText(bookmarkFileShown(where.shown), shared.skipped), 1);
      case "none-fits":
        fail(`None of your bookmarks can go into the repository: ${shared.pathsLeftOut > 0 ? "they name an absolute path of this machine" : "a clone would not read them (a control character in the name or an ID)"}. Nothing was written.`, 1);
      case "too-large":
        fail(`The file would hold more than ${BOOKMARKS_MAX} bookmarks or ${BOOKMARK_FILE_BYTES / 1024 / 1024} MB, more than a clone would read; it is not written.`, 1);
      case "not-written":
        fail(shared.code ? `The bookmarks cannot be written (${shared.code}).` : shared.message, 1);
    }
  }
  const file = shared.file;
  for (const line of bookmarksExportText({ shown: where.shown, file: shared.target, count: file.count, added: file.added, replaced: file.replaced, same: file.same, kept: file.kept, pathsLeftOut: file.pathsLeftOut, unreadable: file.unreadable, changed: shared.changed })) say(line);
}

// --- city export -----------------------------------------------------------------------------------

/**
 * `codecivitas city export [solution|folder|model.json] [--sample] [--output <file.html>]`: the city of the last
 * analysis in the home (or of the model file named, or the sample city) as one HTML file without source code
 * (`city-export.ts`, `city-data.ts`), with the solution's own tours. The city plan, zoning and settings come from the
 * home, so the city stands as in the window; nothing of the home or the solution is written. Exit code 1 when there is
 * no analysis to export, the export would name this machine or the file cannot be written; 2 when the command cannot
 * run (no such solution or file, an output name that is no page, a file in the way the export did not write).
 */
async function runCityExport(command: Extract<ReturnType<typeof parseArgs>, { kind: "city-export" }>): Promise<void> {
  const home = homeDir();
  const template = cityTemplate();
  if (template === null) fail("The page template of this CodeCivitas is missing (city.html beside the command); reinstall it.", 2);
  const temp = mkdtempSync(join(tmpdir(), "codecivitas-city-"));
  // Gone however the command ends, `fail` included.
  process.once("exit", () => rmSync(temp, { recursive: true, force: true }));

  let modelFile: string;
  let userHome: string | null = home;
  if (command.sample) {
    // Generated in the export's own folder: the sample in the home stays as it is.
    modelFile = ensureSample(join(temp, "sample"), VERSION).model;
    userHome = null;
  } else if (command.target !== null && targetKind(command.target) === "model" && !isFolder(command.target)) {
    modelFile = resolve(command.target);
    if (!existsSync(modelFile)) fail(notFoundText(command.target), 2);
  } else {
    if (command.source !== undefined) fail(`--source goes with a model file, not with ${quote(command.target ?? ".")}: a solution has its own folder.`, 2);
    const where = locateSolution(command.target);
    if (!where.solution) fail(`No .sln, .slnx or .slnf was found ${command.target === null ? "here" : `in ${quote(command.target)}`} (or one level down).\n  Name it: codecivitas city export path/to/App.sln`, 2);
    modelFile = modelPathIn(home, where.solution);
    if (!existsSync(modelFile)) fail(noAnalysisText(basename(where.solution), quote(command.target ?? (relative(process.cwd(), where.solution) || "."))), 1);
  }

  let prepared: ReturnType<typeof exportHome>;
  try {
    prepared = exportHome(temp, userHome, modelFile);
  } catch (e) {
    fail(`${command.target !== null ? quote(command.target) : "The analysis"} cannot be read as a model: ${(e as Error).message}`, command.sample ? 1 : 2);
  }
  // A model made through a solution filter goes by the filter's name (core `solutionPathOf`), as its window does.
  const solutionPath = prepared.parsed.source ? solutionPathOf(prepared.parsed.source) || null : null;
  const solution = command.sample ? "Sample.slnx" : basename(solutionPath ?? modelFile);
  // The folder the model file was opened with (`--source`): its tours and the zoning it shares go along, as in that
  // window. Without it, the tours of the solution's folder; none for a model that names no solution file.
  const sourceDir = command.source !== undefined ? resolve(command.source) : null;
  if (command.source !== undefined && !isFolder(sourceDir!)) fail(noSourceFolderText(command.source), 2);
  const solutionDir = command.sample ? null : (sourceDir ?? tourFolderOf(prepared.parsed.source));
  // The land the tours must be for, named as the export's server names it (`landNameOf`).
  const land = command.sample ? null : landNameOf(solutionKeyOf(prepared.parsed, prepared.model, join(prepared.home, "models")));

  const output = command.output ?? defaultCityFile(solution);
  const file = resolve(output);
  if (!isPageName(output)) fail(`${quote(output)} would be no web page; name a .html file, such as ${quote(defaultCityFile(solution))}.`, 2);
  if (isFolder(file)) fail(`${quote(output)} is a folder; name the file to write, such as ${quote(join(output, defaultCityFile(solution)))}.`, 2);
  if (!isFolder(dirname(file))) fail(`The folder of ${quote(output)} does not exist.`, 2);
  if (existsSync(file) && !isCityPage(readHead(file))) fail(notACityPageText(quote(output)), 2);

  // What no part of the page may name: this machine's paths, user and computer.
  const names = machineNames([home, temp, dirname(modelFile), ...(solutionDir ? [solutionDir] : []), process.cwd()]);

  // The tours of this land in that folder, read as the window reads them; one that names this machine stays out.
  const { tours, notes } = exportTours(solutionDir !== null && isFolder(solutionDir) ? solutionDir : null, land, names);
  for (const line of notes) note(line);

  // In a terminal only: piped, stdout carries the lines about the file alone.
  if (tty) progress(`Exporting the city of ${command.sample ? "the sample" : solution} …`);
  const { city, outdated } = await collectCity({ home: prepared.home, model: prepared.model, solution, example: command.sample, version: VERSION, tours, ...(sourceDir !== null ? { sourceDir } : {}) });
  clearProgress();
  for (const t of outdated) note(`The tour ${t.name}${TOUR_FILE_SUFFIX} names what is gone from the code at ${t.stations === 1 ? "1 station" : `${t.stations} stations`}; they show less (codecivitas tours check says more).`);

  const traces = findTraces(city, names);
  const page = cityPage(template!, city);
  if (traces.length === 0) {
    const lower = page.map((piece) => piece.toLowerCase());
    for (const n of names) if (lower.some((piece) => piece.includes(n))) traces.push(`the page: ${n}`);
  }
  if (traces.length > 0) fail(tracesText(traces), 1);

  try {
    writePage(file, page);
  } catch (e) {
    const code = (e as NodeJS.ErrnoException).code;
    fail(code ? `${quote(output)} cannot be written (${code}).` : (e as Error).message, 1);
  }
  for (const line of cityExportText({
    file: output,
    bytes: pageBytes(page),
    solution,
    types: city.model.types.length,
    projects: city.model.projects.length,
    tours: tours.map((t) => t.tour.title),
    example: command.sample,
    left: prepared.left,
    plan: prepared.plan,
  })) say(line);
}

/** The page template: beside the bundle in the package, or the view package's build in the repository. */
function cityTemplate(): string | null {
  for (const at of ["./city.html", "../../view/dist/city/city.html"]) {
    const path = fileURLToPath(new URL(at, import.meta.url));
    if (existsSync(path)) return readFileSync(path, "utf8");
  }
  return null;
}

/** Writes a page piece by piece (`cityPage`): as one string, the page of a large solution would be too long. */
function writePage(file: string, pieces: readonly string[]): void {
  const fd = openSync(file, "w");
  try {
    for (const piece of pieces) {
      const bytes = Buffer.from(piece, "utf8");
      for (let at = 0; at < bytes.length; ) at += writeSync(fd, bytes, at);
    }
  } finally {
    closeSync(fd);
  }
}

/** The first bytes of a file, where a page names what made it. */
function readHead(file: string): string {
  try {
    return readFileSync(file).subarray(0, 4096).toString("utf8");
  } catch {
    return "";
  }
}

// --- tours check ------------------------------------------------------------------------------------

/** The model a tour command looks symbols up in, and why there is none. */
interface ToursModel {
  model: Model | null;
  modelInfo: { shown: string; analyzedAt?: string | undefined; types: number; file?: string; members: boolean } | null;
  noModel?: string;
}

/**
 * The model named with `--model` (exit 2 when it cannot be read), else the last analysis of the solution in the home
 * (none when it cannot be read, with the reason).
 */
function readToursModel(modelTyped: string | undefined, solution: string | null): ToursModel {
  let model: Model | null = null;
  let modelInfo: ToursModel["modelInfo"] = null;
  let noModel: string | undefined;
  const modelFile = modelTyped !== undefined ? resolve(modelTyped) : solution ? modelPathIn(homeDir(), solution) : null;
  if (modelTyped !== undefined && !existsSync(modelFile!)) fail(notFoundText(modelTyped), 2);
  if (modelFile && existsSync(modelFile)) {
    try {
      model = modelOfBytes(readFileSync(modelFile));
      modelInfo = { shown: modelTyped !== undefined ? quote(modelTyped) : "the last analysis in the CodeCivitas home", analyzedAt: model.source?.analyzedAt, types: Array.isArray(model.types) ? model.types.length : 0, members: hasMemberData(model), ...(modelTyped !== undefined ? { file: modelTyped } : {}) };
    } catch (e) {
      if (modelTyped !== undefined) fail(`${quote(modelTyped)} cannot be read as a model: ${(e as Error).message}`, 2);
      noModel = `The last analysis of this solution cannot be read (${(e as Error).message}).`;
      model = null;
    }
  } else if (!solution) noModel = "No .sln, .slnx or .slnf was found here, so there is no model to check against.";
  else noModel = "This solution was not analysed yet.";
  return noModel !== undefined ? { model, modelInfo, noModel } : { model, modelInfo };
}

/**
 * `codecivitas tours check [solution|folder] [--model <file>]`: reads the curated tours of a solution with the reader
 * of the window and checks them against the last analysis in the home (or the model named). Exit code 1 on any
 * problem, 2 when the command cannot run (no such folder, the model named cannot be read). `format`: `json` prints one
 * JSON object (`toursCheckJson`), `github` the lines and then annotations for GitHub Actions.
 */
function runToursCheck(typed: string | null, modelTyped: string | undefined, format: "json" | "github" | undefined): void {
  const where = locateSolution(typed);
  const { model, modelInfo, noModel } = readToursModel(modelTyped, where.solution);
  const check = checkTourFolder(where.dir, model ? modelRefExists(model) : null);
  const input = { shown: where.shown, link: check.link, files: check.files, unlisted: check.unlisted, model: modelInfo, noModel };
  const out = toursCheckText(input);
  if (format === "json") {
    process.stdout.write(`${JSON.stringify(toursCheckJson(input), null, 2)}\n`);
    process.exitCode = out.failed ? 1 : 0;
    return;
  }
  for (const line of out.lines) {
    const word = /^(OK|OUTDATED|FORMAT|BROKEN|IGNORED)\b/.exec(line)?.[1];
    // Annotations go plain: GitHub reads them from the start of the line.
    say(format === "github" ? line : word === "OK" ? paint("green", line) : word ? paint("red", line) : line);
  }
  if (format === "github") {
    // Paths relative to the working folder of the workflow (the root of the repository), with "/".
    const folder = relative(process.cwd(), toursDirOf(where.dir)).split(sep).join("/") || TOURS_DIR;
    const lines = new Map<string, ReturnType<typeof tourFileLines>>();
    for (const f of check.files) {
      try {
        // A tour that cannot play too: its reason gets a line where the file tells. Never through a link.
        const file = join(toursDirOf(where.dir), `${f.name}${TOUR_FILE_SUFFIX}`);
        const stat = lstatSync(file);
        if (stat.isFile() && stat.size <= TOUR_FILE_BYTES) lines.set(f.name, tourFileLines(readFileSync(file, "utf8")));
      } catch {
        // Gone meanwhile: the annotation names the file without a line.
      }
    }
    for (const a of toursCheckAnnotations(input, folder, lines)) say(a);
  }
  process.exitCode = out.failed ? 1 : 0;
}

// --- tours markdown ---------------------------------------------------------------------------------

/** The tours of `tours markdown` and `tours pdf`, read as the window reads them, with the analysis to look up in. */
interface ToursDocument {
  tours: NamedTour[];
  /** Tours left out because they cannot be read (said on stderr already). */
  leftOut: number;
  /** The folder of the solution (or of the tour file). */
  dir: string;
  model: Model | null;
  /** The model file the analysis was read from, for the pictures. */
  modelFile: string | null;
  noModel?: string | undefined;
  options: TourMarkdownOptions;
}

/**
 * The curated tours of a solution (all, or the one named) or one tour file, read with the reader of the window, and the
 * model named or the last analysis in the home. Fails (exit 1 or 2) when there is nothing to write.
 */
function readToursDocument(command: { target: string | null; tour?: string; model?: string; lang?: string }): ToursDocument {
  const typed = command.target;
  const leftOut: string[] = [];
  let tours: NamedTour[] = [];
  let where: { dir: string; solution: string | null };
  if (typed !== null && typed.toLowerCase().endsWith(TOUR_FILE_SUFFIX) && !isFolder(typed)) {
    // One tour file, named by the user: read as the window reads one (no link, at most TOUR_FILE_BYTES).
    if (command.tour !== undefined) fail(`--tour picks one of the tours of a solution; ${quote(typed)} is one tour already.`, 2);
    const full = resolve(typed);
    if (!existsSync(full)) fail(notFoundText(typed), 2);
    const read = readTourFile(full);
    if (!read.tour) fail(tourLeftOutText(basename(full).slice(0, -TOUR_FILE_SUFFIX.length), read.problems[read.problems.length - 1] ?? "it cannot play"), 1);
    tours = [{ name: basename(full).slice(0, -TOUR_FILE_SUFFIX.length), tour: read.tour }];
    // In the tours folder of a solution: that solution's analysis.
    const toursDir = dirname(full);
    const inSolution = basename(toursDir) === "tours" && basename(dirname(toursDir)) === ".codecivitas";
    const dir = inSolution ? dirname(dirname(toursDir)) : toursDir;
    const found = inSolution ? findSolutions(dir) : null;
    where = { dir, solution: found?.kind === "one" ? resolve(dir, found.path) : null };
  } else {
    const at = locateSolution(typed);
    const folder = toursFolderShown(at.shown);
    const check = checkTourFolder(at.dir, null);
    if (check.link) fail(`${folder} is a link or not a folder; tours are read only from a plain folder there.`, 1);
    const names = check.files.map((f) => f.name);
    const picked = command.tour !== undefined ? pickTour(names, command.tour) : null;
    if (command.tour !== undefined && picked === null) fail(tourNotFoundText(command.tour, names), 2);
    for (const name of picked !== null ? [picked] : names) {
      const read = readTourFile(join(toursDirOf(at.dir), `${name}${TOUR_FILE_SUFFIX}`));
      if (read.tour) tours.push({ name, tour: read.tour });
      else leftOut.push(tourLeftOutText(name, read.problems[read.problems.length - 1] ?? "it cannot play"));
    }
    if (tours.length === 0 && leftOut.length === 0) fail(noToursText(folder), 1);
    for (const u of picked === null ? check.unlisted : []) note(`Not in the document: ${u}, the window does not list it (codecivitas tours check says why).`);
    where = { dir: at.dir, solution: at.solution };
  }
  for (const line of leftOut) note(line);
  if (tours.length === 0) fail("No tour could be read: nothing to write.", 1);

  const { model, noModel } = readToursModel(command.model, where.solution);
  if (!model) note(`${noModel ?? "No model."} The symbols are listed as the tours name them; --model <file> names an analysis.`);
  const options: TourMarkdownOptions = { lookup: model ? tourSymbolLookup(model) : null };
  if (model) options.analysis = { analyzedAt: model.source?.analyzedAt, types: Array.isArray(model.types) ? model.types.length : 0 };
  if (where.solution) options.solution = basename(where.solution).replace(/\.sln[xf]?$/i, "");
  if (command.lang !== undefined) options.lang = command.lang;
  const modelFile = !model ? null : command.model !== undefined ? resolve(command.model) : where.solution ? modelPathIn(homeDir(), where.solution) : null;
  return { tours, leftOut: leftOut.length, dir: where.dir, model, modelFile, noModel, options };
}

/**
 * `codecivitas tours markdown [solution|folder|file.tour.json] [--tour <name>] [--model <file>] [--lang <tag>]
 * [--output <file>] [--pictures [--map] [--browser <path>]]`: the curated tours of a solution (all, or the one named)
 * or one tour file, read with the reader of the window, as a Markdown document (`tours-markdown.ts`). Symbols get their
 * files and lines from the model named or the last analysis in the home; without one they are listed as the tours name
 * them. The document goes to stdout, or into `--output` (then with links to the files). `--pictures`: a picture of the
 * city at each station in the folder `<document>-pictures` beside it (`tour-pictures.ts`, `tour-shots.ts`). Exit code
 * 1 when a tour cannot be read (the others are written) or there is none, a station has no picture, or the file cannot
 * be written; 2 when the command cannot run (also: pictures without an analysis or without a browser).
 */
async function runToursMarkdown(command: Extract<ReturnType<typeof parseArgs>, { kind: "tours-markdown" }>): Promise<void> {
  const doc = readToursDocument(command);
  const { tours, options } = doc;
  let failed = doc.leftOut > 0;

  if (command.output === undefined) {
    process.stdout.write(toursMarkdownDocument(tours, options));
  } else {
    const file = resolve(command.output);
    if (command.output.toLowerCase().endsWith(".json")) fail(`${quote(command.output)} would be a JSON file; name a .md file for the document.`, 2);
    if (isFolder(file)) fail(`${quote(command.output)} is a folder; name the file to write, such as ${quote(join(command.output, "tour.md"))}.`, 2);
    if (!isFolder(dirname(file))) fail(`The folder of ${quote(command.output)} does not exist.`, 2);
    const linkBase = markdownLinkBase(dirname(file), doc.dir, linkBoundary(doc.dir, (d) => existsSync(join(d, ".git"))));
    if (linkBase !== undefined) options.linkBase = linkBase;

    let pictures: (string | null)[][] | undefined;
    let picturesLine: string | null = null;
    if (command.pictures) {
      const folder = picturesFolderName(command.output);
      const folderPath = join(dirname(file), folder);
      if (existsSync(folderPath) && (lstatSync(folderPath).isSymbolicLink() || !isFolder(folderPath))) fail(`${quote(join(dirname(command.output), folder))} is in the way of the pictures: it is no folder, or a link.`, 2);
      if (!doc.model || !doc.modelFile) fail(picturesNeedModelText(doc.noModel), 2);
      const shots = await stationPictures(doc, { browser: command.browser, map: command.map === true, format: "png" });
      const names = pictureNames(tours.map((t) => ({ name: t.name, stations: t.tour.stations.length })), "png");
      try {
        mkdirSync(folderPath, { recursive: true });
        shots.pictures.forEach((list, t) =>
          list.forEach((png, i) => {
            if (!png) return;
            const at = join(folderPath, names[t]![i]!);
            // A link there is replaced by the picture, never written through.
            if (existsSync(at) && lstatSync(at).isSymbolicLink()) rmSync(at, { force: true });
            writeFileSync(at, png);
          }),
        );
      } catch (e) {
        const code = (e as NodeJS.ErrnoException).code;
        fail(`The pictures cannot be written into ${quote(join(dirname(command.output), folder))}${code ? ` (${code})` : `: ${(e as Error).message}`}.`, 1);
      }
      // Pictures of an earlier run of these tours that this one does not write again (a tour with fewer stations now).
      const written = names.map((list, t) => list.filter((_, i) => shots.pictures[t]![i] !== null));
      const stale = stalePictures(readdirSync(folderPath), names);
      for (const f of stale) rmSync(join(folderPath, f), { force: true });
      pictures = names.map((list, t) => list.map((name, i) => (shots.pictures[t]![i] !== null ? `${folder}/${name}` : null)));
      const missing = shots.pictures.flat().filter((p) => p === null).length;
      if (missing > 0) failed = true;
      if (shots.uncertain > 0) note(uncertainText(shots.uncertain));
      picturesLine = picturesWrittenText({ folder, pictures: written.flat().length, view: shots.view, missing, removed: stale.length });
    }
    try {
      writeFileSync(file, toursMarkdownDocument(tours, options, pictures));
    } catch (e) {
      const code = (e as NodeJS.ErrnoException).code;
      fail(code ? `${quote(command.output)} cannot be written (${code}).` : (e as Error).message, 1);
    }
    say(toursMarkdownWrittenText({ file: command.output, tours, model: doc.model !== null, linked: linkBase !== undefined }));
    if (picturesLine !== null) say(picturesLine);
  }
  process.exitCode = failed ? 1 : 0;
}

// --- tours pdf --------------------------------------------------------------------------------------

/**
 * `codecivitas tours pdf [solution|folder|file.tour.json] [--tour <name>] [--model <file>] [--lang <tag>] [--output
 * <file.pdf>] [--map] [--browser <path>]`: the document of `tours markdown`, with a picture of the city at each station
 * when there is an analysis, printed as one PDF by a browser without a window (`tour-print.ts`, `tour-shots.ts`). The
 * source files are named, not linked: a PDF has no solution beside it. Written to `--output`, else `<tour>.pdf` or
 * `<solution>-tours.pdf` here; a file in the way that is no PDF stays. Exit codes as `tours markdown`.
 */
async function runToursPdf(command: Extract<ReturnType<typeof parseArgs>, { kind: "tours-pdf" }>): Promise<void> {
  const doc = readToursDocument(command);
  const { tours, options } = doc;
  let failed = doc.leftOut > 0;
  const output = command.output ?? defaultPdfFile(tours, options.solution);
  const file = resolve(output);
  if (!isPdfName(output)) fail(`${quote(output)} would be no PDF; name a .pdf file, such as ${quote(defaultPdfFile(tours, options.solution))}.`, 2);
  if (isFolder(file)) fail(`${quote(output)} is a folder; name the file to write, such as ${quote(join(output, defaultPdfFile(tours, options.solution)))}.`, 2);
  if (!isFolder(dirname(file))) fail(`The folder of ${quote(output)} does not exist.`, 2);
  if (existsSync(file) && !isPdf(readHeadBytes(file))) fail(`${quote(output)} exists and is no PDF; it is left as it is. Name another file with --output, or delete it first.`, 2);
  const exe = browserFor("pdf", command.browser);

  let shots: Pictures | null = null;
  if (doc.model && doc.modelFile) shots = await stationPictures(doc, { browser: command.browser, map: command.map === true, format: "jpeg", exe });
  else note("The PDF has no pictures: they show the city of an analysis, and there is none.");
  const names = pictureNames(tours.map((t) => ({ name: t.name, stations: t.tour.stations.length })), "jpg");
  const data = new Map<string, string>();
  const pictures = shots
    ? names.map((list, t) =>
        list.map((name, i) => {
          const jpeg = shots.pictures[t]![i];
          if (!jpeg) return null;
          data.set(`pictures/${name}`, `data:image/jpeg;base64,${jpeg.toString("base64")}`);
          return `pictures/${name}`;
        }),
      )
    : undefined;
  const missing = shots ? shots.pictures.flat().filter((p) => p === null).length : 0;
  if (shots && shots.uncertain > 0) note(uncertainText(shots.uncertain));
  if (missing > 0) {
    note(`${missing === 1 ? "1 station has" : `${missing} stations have`} no picture: the city did not arrive there in time.`);
    failed = true;
  }
  // No `linkBase`: a PDF has no folder of the solution beside it, so the files are named, not linked.
  const markdown = toursMarkdownDocument(tours, options, pictures);
  const title = tours.length === 1 ? tourTitleIn(tours[0]!.tour, options.lang) : options.solution ? `Tours of ${options.solution}` : "Tours";
  const lang = options.lang ?? (tours.length === 1 ? tours[0]!.tour.lang : undefined);
  const html = tourPrintPage({ markdown, title, ...(lang !== undefined ? { lang } : {}), pictures: data });

  if (tty) progress("Printing the PDF …");
  const pdf = await withBrowser(exe, "The PDF could not be printed", (browser) => printPdf(browser, html));
  clearProgress();
  try {
    writeFileSync(file, pdf);
  } catch (e) {
    const code = (e as NodeJS.ErrnoException).code;
    fail(code ? `${quote(output)} cannot be written (${code}).` : (e as Error).message, 1);
  }
  say(pdfWrittenText({ file: output, bytes: pdf.length, tours, model: doc.model !== null, pictures: data.size, view: shots?.view ?? null }));
  process.exitCode = failed ? 1 : 0;
}

/** The browser for the pictures or the PDF, or the end of the command (exit 2) with how to name one. */
function browserFor(what: "pictures" | "pdf", typed: string | undefined): string {
  const found = findBrowser(typed, { platform: process.platform, env: process.env, isFile, onPath: (c) => findExecutable(c) });
  if (found.path === null) fail(noBrowserText(what, found.named), 2);
  return found.path;
}

/** Runs `work` with a browser without a window, ended afterwards; a failure of the browser ends the command (exit 1). */
async function withBrowser<T>(exe: string, failure: string, work: (browser: Browser) => Promise<T>): Promise<T> {
  let browser: Browser;
  try {
    // The browser names itself so: also as the creator of a PDF, instead of its version and this system.
    browser = await launchBrowser(exe, { userAgent: `CodeCivitas ${VERSION}` });
  } catch (e) {
    fail(`${failure}: ${(e as Error).message}.`, 1);
  }
  try {
    return await work(browser);
  } catch (e) {
    if (e instanceof BrowserError) fail(`${failure}: ${e.message}.`, 1);
    throw e;
  } finally {
    await browser.close();
  }
}

/**
 * A picture of the city at each station of the tours, drawn by a browser without a window from the city of the
 * analysis (`doc.modelFile`), laid out with the user's city plan, zoning and settings as `city export` does: copied
 * into a temporary home, so the user's home is only read. The tours go into the page under names of its own.
 */
async function stationPictures(doc: ToursDocument, how: { browser: string | undefined; map: boolean; format: "png" | "jpeg"; exe?: string }): Promise<Pictures> {
  const exe = how.exe ?? browserFor("pictures", how.browser);
  const template = cityTemplate();
  if (template === null) fail("The page template of this CodeCivitas is missing (city.html beside the command); reinstall it.", 2);
  const temp = mkdtempSync(join(tmpdir(), "codecivitas-pictures-"));
  // Gone however the command ends, `fail` included.
  process.once("exit", () => rmSync(temp, { recursive: true, force: true }));
  let prepared: ReturnType<typeof exportHome>;
  try {
    prepared = exportHome(temp, homeDir(), doc.modelFile!);
  } catch (e) {
    fail(`The analysis cannot be read as a model: ${(e as Error).message}`, 1);
  }
  const solutionPath = typeof prepared.parsed.source?.solution === "string" ? prepared.parsed.source.solution : null;
  const solution = basename(solutionPath ?? doc.modelFile!);
  if (!prepared.plan) note("Your city plan was not found in the CodeCivitas home: the pictures show the city laid out anew, which may stand differently than in your window.");
  const total = doc.tours.reduce((n, t) => n + t.tour.stations.length, 0);
  if (tty) progress(`Drawing the city of ${solution} …`);
  const page = join(temp, "city.html");
  try {
    // A tour file may be named as the tour the page makes itself ("demo"): in the page the tours are numbered.
    const { city } = await collectCity({ home: prepared.home, model: prepared.model, solution, example: false, version: VERSION, tours: doc.tours.map((t, i) => ({ name: `tour-${i + 1}`, tour: t.tour })) });
    writePage(page, cityPage(template!, city));
  } catch (e) {
    fail(`The pictures could not be taken: ${(e as Error).message}`, 1);
  }
  const shots = await withBrowser(exe, "The pictures could not be taken", (browser) =>
    takePictures(browser, {
      page,
      tours: doc.tours.map((t, i) => ({ name: `tour-${i + 1}`, stations: t.tour.stations.length })),
      width: PICTURE_WIDTH,
      height: PICTURE_HEIGHT,
      format: how.format,
      quality: PDF_PICTURE_QUALITY,
      map: how.map,
      lang: (doc.options.lang ?? "en").toLowerCase().startsWith("de") ? "de" : "en",
      progress: (done) => {
        if (tty) progress(`Taking pictures: station ${done + 1} of ${total} …`);
      },
    }),
  );
  clearProgress();
  return shots;
}

/** Pictures of stations the window confirmed only after its own time limit. */
function uncertainText(n: number): string {
  return `${n === 1 ? "1 picture" : `${n} pictures`} may show less than the station (arcs, or the camera not quite there): the window confirmed ${n === 1 ? "it" : "them"} only after its time limit, as on a busy computer.`;
}

/** The first bytes of a file, to see what it is. */
function readHeadBytes(file: string): Buffer {
  try {
    return readFileSync(file).subarray(0, 8);
  } catch {
    return Buffer.alloc(0);
  }
}

/** A line beside the document: stderr, so that stdout carries the document alone. */
function note(line: string): void {
  clearProgress();
  process.stderr.write(`${paint("yellow", line, process.stderr)}\n`);
}

/**
 * The folder whose `.codecivitas/tours` is checked, and the solution in it (for the model). A .sln/.slnx/.slnf names both; a
 * folder that holds the tours folder is taken as it is; else the solution found there (or one level down).
 */
function locateSolution(typed: string | null): { dir: string; shown: string; solution: string | null } {
  const folder = typed ?? ".";
  const full = resolve(folder);
  if (!existsSync(full)) fail(notFoundText(folder), 2);
  if (!statSync(full).isDirectory()) {
    if (targetKind(folder) !== "solution") fail(`${quote(folder)} is no solution: name a .sln, .slnx, .slnf or the folder of the solution.`, 2);
    // A solution filter keeps its tours where the solution it filters lies.
    const dir = solutionDirOf(full);
    return { dir, shown: dir === dirname(full) ? dirname(folder) : dir, solution: full };
  }
  const found = findSolutions(full);
  const prefix = folder === "." ? "" : folder.replace(/[\\/]+$/, "") + "/";
  const solution = found.kind === "one" ? resolve(full, found.path) : null;
  if (existsSync(join(full, ".codecivitas"))) {
    // The tours lie here; the solution counts when it lies here too.
    const own = solution && resolve(dirname(solution)) === full ? solution : null;
    return { dir: full, shown: folder, solution: own };
  }
  if (solution && found.kind === "one") return { dir: dirname(solution), shown: dirname(prefix + found.path), solution };
  return { dir: full, shown: folder, solution: null };
}

interface Target {
  kind: "solution" | "model";
  /** The file to open. */
  file: string;
  /** How it is named to the user: as typed, or as found. */
  shown: string;
  /** The sample city (`--sample`). */
  sample?: boolean;
  /** The folder the paths of a model file are relative to (`--source`): whole, and as typed. */
  source?: { dir: string; shown: string };
}

/** The target with the folder of `--source`, checked before anything starts. */
function withSource(target: Target, typed: string | undefined): Target {
  if (typed === undefined) return target;
  // A folder named like a model file holds a solution.
  if (target.kind !== "model") fail(`--source goes with a model file, not with ${target.shown}.`, 2);
  const dir = resolve(typed);
  if (!isFolder(dir)) fail(noSourceFolderText(typed), 2);
  return { ...target, source: { dir, shown: typed } };
}

/** The file to open from what the user typed (a file, a folder, or nothing: the current folder). */
function resolveTarget(typed: string | null): Target {
  let folder = ".";
  if (typed !== null) {
    const full = resolve(typed);
    if (!existsSync(full)) fail(notFoundText(typed));
    if (!statSync(full).isDirectory()) {
      const kind = targetKind(typed);
      if (kind === "solution" || kind === "model") return { kind, file: full, shown: typed };
      fail(unsupportedText(typed, kind));
    }
    folder = typed;
  }
  const found = findSolutions(resolve(folder));
  const prefix = typed === null || folder === "." ? "" : folder.replace(/[\\/]+$/, "") + "/";
  if (found.kind === "none") {
    fail(prefix === "" ? noSolutionText(found.models) : `No .sln, .slnx or .slnf in ${typed} (or one level down).\n  codecivitas --help shows what it takes.`);
  }
  if (found.kind === "many") fail(manySolutionsText(found.paths.map((p) => prefix + p)));
  const shown = prefix + found.path;
  if (found.twin) say(paint("dim", `${quote(prefix + found.twin)} and ${quote(shown)} are the same solution; opening the .slnx.`));
  if (found.filters) say(paint("dim", filtersBesideText(shown, found.filters.map((p) => prefix + p))));
  return { kind: "solution", file: resolve(shown), shown };
}

// --- the window, standalone (way 2) ---------------------------------------------------------------

async function runWindow(target: Target, options: RunOptions, prepare?: () => void): Promise<void> {
  say(`${paint("bold", "CodeCivitas")} ${VERSION} · ${target.shown}`);
  // One CodeCivitas per solution: a second start brings up the window that runs, before it starts anything itself.
  const lock = await claimWindow(target, options);
  prepare?.();

  const serverOptions = baseOptions(options, options.verbose ? logTo("server") : quietLog);
  // `/health` names the instance of the lock, so a start finds at once whether the port is this one.
  if (lock) serverOptions.instance = lock.instance;
  // The browser opens only once the file opened: a file that is no model ends here, without an empty window.
  let browserUrl: string | null = null;
  serverOptions.launchBrowser = (url) => {
    browserUrl = url;
  };

  const command = options.aicbCommand ?? DEFAULT_AICB_LAUNCH.command;
  const aicbMissing = target.kind === "solution" && options.aicb && !findExecutable(command);
  const aicb = target.kind === "solution" && options.aicb && !aicbMissing;
  // AICB starts once the port is bound, beside the opening of the file, and its version and tools are checked before
  // the browser opens (below). The server takes this start for its first export, starts AICB again after a crash, and
  // ends it on close.
  // `--aicb-shared`: AICB's shared mode by its variable; the user's own AICB_SHARED is inherited.
  const shared: Record<string, string> = options.aicbShared ? { [SHARED_VARIABLE]: "1" } : {};
  const startAicb = (env: Record<string, string>) =>
    AicbProvider.start({ ...DEFAULT_AICB_LAUNCH, command, env: { ...DEFAULT_AICB_LAUNCH.env, ...shared, ...env } }, { log: options.verbose ? logTo("aicb") : () => {} }).then((p) => {
      say(paint("dim", aicbStartedText(p.version, p.processInfo)));
      return p;
    });
  let aicbStart: Promise<AicbProvider> | null = null;
  let aicbTaken = false;
  if (aicb) {
    serverOptions.modelProvider = (context) => {
      if (aicbTaken || !aicbStart) return startAicb(context?.env ?? {});
      aicbTaken = true;
      return aicbStart;
    };
  }
  /** Ends the AICB started here when the server never took it (the file did not open). */
  const dropAicb = async () => {
    if (aicbStart && !aicbTaken) await (await aicbStart.catch(() => null))?.close().catch(() => {});
  };

  // Why no AICB analyses here, for the window's start check: not found, or left out on purpose.
  if (target.kind === "solution" && !aicb) serverOptions.aicbAbsent = aicbMissing ? "missing" : "off";
  const app = new CodeCivitasServer(serverOptions);
  if (aicbMissing) {
    // Without AICB an earlier analysis can still be shown; it only does not follow the sources.
    if (!existsSync(app.modelPathFor(target.file))) fail(aicbMissingText(command, options.aicbCommand === undefined));
    say(paint("yellow", "AICB was not found: showing the last analysis of this solution; it will not be updated."));
  }

  installShutdown(app);
  net.onCrash(() => Promise.all([app.close(), dropAicb()]));
  let result;
  try {
    // The port first, so that the lock names it while the file opens; a port that is taken starts no AICB.
    await app.endpoint.start();
    lock?.update({ port: portOf(app.url) });
    if (aicb) {
      // With the footprint folder of this solution, as the server would start it.
      aicbStart = startAicb(app.trailEnvFor(target.file));
      aicbStart.catch(() => {}); // said below, or by the server's export
    }
    result = await app.open(target.file, target.source ? { sourceDir: target.source.dir } : {});
  } catch (e) {
    await Promise.all([app.close().catch(() => {}), dropAicb()]);
    const err = e as Error & { code?: string; syscall?: string; path?: string };
    if (err.code === "EADDRINUSE") fail(portTakenText(options.port ?? DEFAULT_PORT));
    // EACCES is the port only when listening refused it; a file CodeCivitas may not write says the same code.
    if (err.code === "EACCES" && err.syscall === "listen") fail(`Not allowed to use port ${options.port ?? DEFAULT_PORT}. Choose another with --port <n> (above 1024).`);
    fail(cannotWriteText(err) ?? err.message);
  }
  if (result.status.state === "error") {
    await Promise.all([app.close().catch(() => {}), dropAicb()]);
    fail(`${target.shown} cannot be opened: ${result.status.message ?? "unknown error"}`);
  }
  cityOnScreen = result.status.state === "ready";
  if (aicbStart && !cityOnScreen) {
    // Nothing to show until AICB analysed: an AICB that cannot (too old, no export tool) ends the command here, before
    // a browser opens on a window that would close again. With a city on screen it stays, and the failure is said.
    progress(paint("dim", "Starting AICB …"));
    try {
      await aicbStart;
    } catch (e) {
      await app.close().catch(() => {});
      fail((e as Error).message);
    }
  }
  clearProgress();
  if (browserUrl) openInBrowser(browserUrl);
  say(`Window: ${result.url}${browserUrl ? paint("dim", "  (opened in your browser)") : ""}`);
  if (target.kind === "solution" && !aicb && !options.aicb) {
    if (result.status.state === "waiting") say("Waiting for the model file: an agent writes it with export_model; the window shows it when it appears.");
    else say(paint("dim", "Without AICB: the window shows the last analysis and loads the model file again when an agent writes it."));
    if (options.verbose && result.nextStep) logTo("server")(`next step: ${result.nextStep}`);
  }
  // The folder of the solution, for `codecivitas show` (a model file names it once it is read).
  const folder = target.sample ? undefined : lockFolder(app.solutionFolder);
  if (folder) lock?.update({ folder });
  lock?.serve(portOf(app.url), windowAsks(app, (line) => say(paint("dim", line)), "the one printed here"));
  followStatus(app, target);
}

/**
 * Claims the lock of the target (`lock.ts`), or brings up the window of the CodeCivitas that holds it and ends this
 * start. Null: runs without a lock (the home cannot be written, or --new-window beside a running one).
 */
async function claimWindow(target: Target, options: RunOptions): Promise<HeldLock | null> {
  const kind: ShownKind = target.sample ? "sample" : target.kind;
  const again = target.sample ? "codecivitas --sample --new-window" : `codecivitas ${quote(target.shown)}${target.source ? ` --source ${quote(target.source.shown)}` : ""} --new-window`;
  const startWaitMs = 60_000;
  const acquired = await acquireLock({
    dir: join(homeDir(), "running"),
    key: lockKey(target.file),
    role: "window",
    version: VERSION,
    // A solution names its folder at once, so `codecivitas show` finds (and waits for) a start that is still starting.
    ...(target.kind === "solution" ? { folder: lockFolder(solutionDirOf(target.file))! } : {}),
    handOff: !options.newWindow,
    browser: options.browser,
    startWaitMs,
    onWait: () => progress(paint("dim", waitingForStartText(kind))),
    onSlowAnswer: (holder) => progress(paint("dim", slowAnswerText(kind, holder.pid))),
  });
  clearProgress();
  switch (acquired.kind) {
    case "shown": {
      const { holder, answer } = acquired;
      say(alreadyShownText(kind, { role: holder.role, port: answer.port, pid: holder.pid }, answer, again));
      // Read anew: a window that was still starting named its folder only once the model was read.
      const key = lockKey(target.file);
      if (target.source && (lockRecordOf(join(homeDir(), "running"), key) ?? holder).folder !== lockFolder(target.source.dir)) say(paint("yellow", otherSourceText(quote(target.source.shown), again)));
      process.exit(0);
    }
    case "stuck":
      return fail(stuckStartText(kind, acquired.holder.pid, Math.round(startWaitMs / 1000), again));
    case "busy":
      // It answers on its port as itself, only not the ask: slow, so it is not replaced.
      return fail(
        [
          `The CodeCivitas that shows this ${kind} (process ${acquired.holder.pid}, port ${acquired.holder.port}) runs but did not hand its window over.`,
          `  Use its window (http://localhost:${acquired.holder.port}), wait a moment and start again, or start a window of its own:`,
          `  ${again}`,
        ].join("\n"),
      );
    case "held": {
      const lock = acquired.lock;
      heldLocks.add(lock);
      const replaced = acquired.replaced;
      // A holder that runs and does not answer may come back (a machine that wakes): two would then run, so it is said.
      // One that no longer runs is simply gone.
      if (replaced && replaced.why !== "gone") say(paint("yellow", silentHolderText(kind, replaced.holder.pid)));
      if (replaced && options.verbose) {
        const why = replaced.why === "gone" ? "which no longer runs" : replaced.why === "unreachable" ? "whose port does not answer as CodeCivitas" : "which did not answer the ask";
        logTo("codecivitas")(`took over the lock of process ${replaced.holder.pid}, ${why}`);
      }
      return lock;
    }
    case "unlocked":
      if (acquired.holder) say(paint("dim", `Another CodeCivitas (process ${acquired.holder.pid}) shows this file too; this window runs beside it.`));
      else if (options.verbose) logTo("codecivitas")(`no lock (${acquired.error ?? acquired.why}): a second start on this file will not find this one`);
      return null;
  }
}

/** What a running window does when a second start asks for it: opens it in the browser, or hands out an address. */
function windowAsks(app: CodeCivitasServer, note: (line: string) => void, addressAt: string): AskHandler {
  return (ask, mayGiveAddress) => {
    // `codecivitas show`: a place of the user's editor.
    if (ask.show) return jumpAsk(app, ask.show, ask.browser, mayGiveAddress, note);
    if (!ask.browser) {
      if (!mayGiveAddress) {
        note(`Another start asked for the address of this window: it is ${addressAt}.`);
        return { opened: false };
      }
      note("Another start asked for this window: it got a one-time address.");
      // A one-time code, as for the first browser: the token stays in this process.
      return { opened: false, launchUrl: app.endpoint.launchUrl() };
    }
    // Starts at the same moment (one waited for this one) would each open a tab: one is enough.
    if (Date.now() - lastBrowserAt < BROWSER_AGAIN_MS) {
      note("Another start asked for this window: it opened in your browser a moment ago.");
      return { opened: true };
    }
    openInBrowser(app.endpoint.launchUrl(), note);
    note("Another start asked for this window: opened it in your browser again.");
    return { opened: true };
  };
}

/** Locks this process holds; released first on the way out, so that a start right after finds none. */
const heldLocks = new Set<HeldLock>();
process.on("exit", () => releaseLocks());

function releaseLocks(): void {
  for (const lock of heldLocks) lock.release();
  heldLocks.clear();
}

/** When this process last opened a browser on its window, and how soon an ask does not open another. */
let lastBrowserAt = -Infinity;
const BROWSER_AGAIN_MS = 5_000;

function portOf(url: string): number {
  return Number(new URL(url).port);
}

/**
 * The server's log without --verbose: only what the status does not show. A new analysis that fails while an earlier
 * city is on screen leaves the status as it is (the city stays), so it is said here.
 */
let cityShown = false;
/** A city was on screen when the window opened (an earlier analysis); a failing AICB is then said, not fatal. */
let cityOnScreen = false;

function quietLog(line: string): void {
  const failed = /^export failed: (.*)$/s.exec(line);
  if (failed && (cityShown || cityOnScreen)) say(paint("yellow", `The new analysis failed; the window keeps the last one. ${failed[1]}`));
}

/** Prints the state of the model as it changes: the analysis, the city, an error. */
function followStatus(app: CodeCivitasServer, target: Target): void {
  let last = "";
  let emptySaid = false;
  let lastPrinted = 0;
  const timer = setInterval(() => {
    const status: ModelStatus = app.hub.status;
    const key = `${status.state}|${status.revision ?? ""}|${status.message ?? ""}|${status.progress ?? ""}`;
    if (key === last) return;
    last = key;
    if (status.state === "waiting" || status.state === "loading") {
      if (!tty && Date.now() - lastPrinted < 2000) return;
      lastPrinted = Date.now();
      const share = status.progress !== undefined ? ` · ${Math.round(status.progress * 100)} %` : "";
      const what = status.state === "loading" ? "loading the model" : (status.message ?? "waiting");
      if (target.kind === "solution" || status.state === "loading") progress(paint("dim", `Analysis: ${what}${share}`));
    } else if (status.state === "ready") {
      const counts = status.counts ? `${status.counts.projects} projects, ${status.counts.types} types` : "the city";
      // An empty city is said once, and again only after it had buildings in between.
      const empty = status.counts && !target.sample ? emptyCityText(target.kind, status.counts, status.warnings) : null;
      const sayEmpty = empty !== null && !emptySaid;
      emptySaid = empty !== null;
      if (!cityShown) {
        cityShown = true;
        say(`${paint("green", "City ready:")} ${counts} ${paint("dim", `(${seconds(performance.now() - startedAt)} after start)`)}`);
        if (sayEmpty) say(paint("yellow", empty));
        say(paint("dim", agentHint()));
        say(paint("dim", "Press Ctrl+C to stop."));
      } else {
        say(`${paint("green", "City updated:")} ${counts}`);
        if (sayEmpty) say(paint("yellow", empty));
      }
    } else if (status.state === "error") {
      const message = status.message ?? "unknown error";
      if (!cityShown) {
        // Nothing to show and nothing that would change it by itself: say so and end.
        clearInterval(timer);
        const what = target.kind === "solution" ? "The analysis failed" : `${target.shown} cannot be opened`;
        releaseLocks();
        void app.close().finally(() => fail(`${what}: ${message}`));
        return;
      }
      say(paint("red", `Error: ${message}`));
      if (target.kind === "model") say(paint("dim", "Fix the file; the window loads it again when it changes."));
    }
  }, 150);
  timer.unref();
}

// --- MCP (way 1) ----------------------------------------------------------------------------------

async function runMcp(options: RunOptions, implicit: boolean): Promise<void> {
  const log = logTo("codecivitas");
  const app = new CodeCivitasServer(baseOptions(options, log));
  lockAgentOpens(app, log);
  net.onCrash(() => app.close());
  const server = createMcpServer(app);
  await server.connect(new StdioServerTransport());
  log(`MCP server ${VERSION} ready on stdio${implicit ? " (no terminal, so serving MCP; \"codecivitas mcp\" says so explicitly)" : ""}`);
  // The host closes stdin, sends a signal, or both: one close, and the end after at most MCP_CLOSE_MS.
  const stop = stopOnce({
    close: () => app.close(),
    exit: (code) => process.exit(code),
    graceMs: MCP_CLOSE_MS,
    late: (ms) => log(`the server did not close within ${ms / 1000} s; ending now`),
  });
  const shutdown = () => {
    // The net ends the process already (an unexpected error): its exit code 1 stands, a stop meanwhile adds nothing.
    if (net.ending) return;
    // The lock first: a start right after this one starts anew instead of asking a server that is closing.
    releaseLocks();
    stop();
  };
  process.stdin.on("close", shutdown);
  for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"] as const) process.on(signal, shutdown);
}

/**
 * The agent's server holds the lock of what the agent opened (`lock.ts`, role `agent`), so that a window started from
 * the terminal on the same solution brings up the agent's window instead of a second server and a second AICB. It never
 * gives its own way: the agent steers this window and no other. When a window from the terminal holds the lock already,
 * both run, and the log says so.
 */
function lockAgentOpens(app: CodeCivitasServer, log: (line: string) => void): void {
  let held: HeldLock | null = null;
  const drop = () => {
    if (!held) return;
    held.release();
    heldLocks.delete(held);
    held = null;
  };
  /** Claims the lock of `key` (no hand-off: no network, a few file operations), unless this server holds it still. */
  const claim = async (key: string, port: number) => {
    if (held?.key === key && held.ours) return;
    drop();
    const acquired = await acquireLock({ dir: join(homeDir(), "running"), key, role: "agent", version: VERSION, handOff: false, browser: false, port, state: "ready", instance: app.instance });
    if (acquired.kind === "held") {
      held = acquired.lock;
      heldLocks.add(held);
      held.serve(port, windowAsks(app, log, "the one codecivitas_open returned"));
    } else if (acquired.kind === "unlocked" && acquired.holder) {
      log(`another CodeCivitas (process ${acquired.holder.pid}) shows this file too; both keep plans, notes and the chronicle in the same home`);
    }
  };
  // One open at a time through the lock, in the order the agent sent them.
  let turn: Promise<unknown> = Promise.resolve();
  const open = app.open.bind(app);
  app.open = (path, options) => {
    const run = turn.then(async () => {
      const key = lockKey(path);
      // What was shown before is no longer: a start on it from the terminal starts its own window.
      if (held && held.key !== key) drop();
      // The port before the file loads (seconds for a large model), so that a start meanwhile finds this window.
      await app.endpoint.start();
      await claim(key, portOf(app.url)).catch(() => {});
      try {
        const result = await open(path, options);
        // The folder of the solution, for `codecivitas show`.
        const folder = lockFolder(app.solutionFolder);
        if (folder && held?.key === key) held.update({ folder });
        return result;
      } catch (e) {
        if (held?.key === key) drop();
        throw e;
      }
    });
    turn = run.catch(() => {});
    return run;
  };
}

// --- shared -----------------------------------------------------------------------------------------

function baseOptions(options: RunOptions, log: (line: string) => void): ServerOptions {
  const viewDir = options.viewDir ?? builtWindow();
  const serverOptions: ServerOptions = { log, viewDir, openBrowser: options.browser };
  if (options.port !== undefined) serverOptions.port = options.port;
  else serverOptions.preferredPort = DEFAULT_PORT;
  if (process.env.CODECIVITAS_HOME) serverOptions.home = process.env.CODECIVITAS_HOME;
  return serverOptions;
}

function homeDir(): string {
  return process.env.CODECIVITAS_HOME || join(homedir(), ".codecivitas");
}

/** The built window: beside the bundle in the package, or the view package's build in the repository. */
function builtWindow(): string | null {
  for (const at of ["./window/", "../../view/dist/window/"]) {
    const dir = fileURLToPath(new URL(at, import.meta.url));
    if (existsSync(join(dir, "index.html"))) return dir;
  }
  return null;
}

/**
 * Ctrl+C (and a closed terminal) ends the server and the AICB process it started. A second Ctrl+C, or a close that
 * hangs, ends at once.
 */
function installShutdown(app: CodeCivitasServer): void {
  let stopping = false;
  const stop = () => {
    // The net ends the process already (an unexpected error): its exit code 1 stands.
    if (net.ending) return;
    if (stopping) process.exit(130);
    stopping = true;
    // The lock first: a start right after this one starts anew instead of asking a window that is closing.
    releaseLocks();
    say(paint("dim", "Stopping …"));
    setTimeout(() => process.exit(0), 5000).unref();
    void app.close().finally(() => process.exit(0));
  };
  for (const signal of ["SIGINT", "SIGTERM", "SIGHUP", ...(process.platform === "win32" ? (["SIGBREAK"] as const) : [])] as const) {
    process.on(signal, stop);
  }
}

/**
 * Opens the window in the default browser, as the server would. The URL is ours (localhost, port, a one-time code that
 * the page exchanges for the token), so the command line of the browser holds nothing another process could reuse.
 */
function openInBrowser(url: string, note: (line: string) => void = (line) => say(paint("dim", line))): void {
  const [cmd, args] =
    process.platform === "win32" ? [windowsProgram("rundll32"), ["url.dll,FileProtocolHandler", url]] : [programPath(process.platform === "darwin" ? "open" : "xdg-open"), [url]];
  lastBrowserAt = Date.now();
  // Not fatal: the address is printed. Said, because the line before claims the browser opened.
  // `note`: under MCP the log, never stdout (it carries the protocol).
  launchDetached(cmd, args, () => note("No browser could be started here: open the address above yourself."));
}

function seconds(ms: number): string {
  return `${(ms / 1000).toFixed(1)} s`;
}

function readVersion(): string {
  try {
    const pkg = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8")) as { version?: string };
    return pkg.version ?? "0.0.0";
  } catch {
    return "0.0.0";
  }
}

// What main itself did not catch goes to the same net: a message of its own when it has one, else the one sentence.
main().catch((e) => net.crash(e));
