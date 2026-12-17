/**
 * The command line of `codecivitas`, as pure logic: arguments and environment in, one command out. No file system,
 * no process; `main.ts` carries the command out.
 */

/** What every way of running shares. */
export interface RunOptions {
  /** A fixed port; without it the window takes 47800, or a free one when that is taken. */
  port?: number;
  /** Open the default browser on start. */
  browser: boolean;
  /** Start AICB for a solution (way 2). False: only wait for the model file, as under an agent (way 1). */
  aicb: boolean;
  /** The AICB executable, when not `aicb` from the PATH. */
  aicbCommand?: string;
  /**
   * Start AICB in its shared mode (`--aicb-shared`): `AICB_SHARED=1` in its environment, so the
   * agent's AICB and this one use one AICB server. Without it the user's own `AICB_SHARED` still reaches AICB.
   */
  aicbShared?: true;
  /** Another built window to serve (development). */
  viewDir?: string;
  /** Show the server's and AICB's own log lines. */
  verbose: boolean;
  /**
   * Start a window of its own even when a CodeCivitas shows the same file already (`lock.ts`). Without it, a second
   * start brings up the window that runs.
   */
  newWindow: boolean;
}

export type CliCommand =
  | { kind: "help" }
  | { kind: "version" }
  /**
   * Open a file or folder; `target` null: look in the current folder. `source` (`--source <folder>`, only with a model
   * file): the folder its paths are relative to, so the window shows the source text.
   */
  | { kind: "open"; target: string | null; source?: string; options: RunOptions }
  | { kind: "sample"; options: RunOptions }
  | { kind: "mcp"; options: RunOptions; implicit: boolean }
  /**
   * `codecivitas tours check [solution|folder] [--model <file>] [--json | --github]`: checks the curated tours of
   * a solution, for a team in a pull request. `target` null: the current folder; `model` absent: the last analysis in
   * the home. `format`: `json` prints one JSON object instead of lines, `github` adds annotations for GitHub Actions.
   */
  | { kind: "tours-check"; target: string | null; model?: string; format?: "json" | "github" }
  /**
   * `codecivitas tours markdown [solution|folder|file.tour.json] [--tour <name>] [--model <file>] [--lang <tag>]
   * [--output <file>]`: the curated tours of a solution (or one of them, or one tour file) as a Markdown document, on
   * stdout or into a file. `target` null: the current folder; `model` absent: the last analysis in the home.
   * `pictures` (`--pictures`, only with `output`): a picture of the city at each station, in a folder beside the file,
   * drawn by a browser without a window (`browser`: its path or command; `map`: the 2D map instead of the 3D city).
   */
  | { kind: "tours-markdown"; target: string | null; tour?: string; model?: string; lang?: string; output?: string; pictures?: true; map?: true; browser?: string }
  /**
   * `codecivitas tours pdf [solution|folder|file.tour.json] [--tour <name>] [--model <file>] [--lang <tag>]
   * [--output <file.pdf>] [--map] [--browser <path>]`: the same document as `tours markdown`, with a picture of the city
   * at each station when there is an analysis, printed as one PDF file by a browser without a window. `output` absent:
   * `<tour>.pdf` (one tour) or `<solution>-tours.pdf` here.
   */
  | { kind: "tours-pdf"; target: string | null; tour?: string; model?: string; lang?: string; output?: string; map?: true; browser?: string }
  /**
   * `codecivitas zoning export [solution|folder]`: writes the user's zoning of a solution from the home into
   * `.codecivitas/zoning.json` beside it, without paths, so a clone opens with the city planned. `target` null: the
   * current folder.
   */
  | { kind: "zoning-export"; target: string | null }
  /**
   * `codecivitas bookmarks export [solution|folder] [--name <bookmark>]...`: puts the user's own bookmarks of a solution
   * from the home into `.codecivitas/bookmarks.json` beside it, without paths, so the team sees them. `names`: only
   * these (each `--name` once); absent: all of them. `target` null: the current folder.
   */
  | { kind: "bookmarks-export"; target: string | null; names?: string[] }
  /**
   * `codecivitas city export [solution|folder|model.json] [--sample] [--output <file.html>] [--source <folder>]`: the
   * city of the last analysis in the home (or of the model file named, or the sample city) as one HTML file without
   * source code, for readers without CodeCivitas. `target` null: the current folder; `output` absent:
   * `<solution>.city.html` here. `source`: with a model file, the folder it was opened with (`--source`), whose shared
   * zoning and tours go along as in that window.
   */
  | { kind: "city-export"; target: string | null; sample: boolean; output?: string; source?: string }
  /** `codecivitas recipes`: the list of agent recipes. `codecivitas recipes <name> [target]`: one of them as text. */
  | { kind: "recipes-list" }
  | { kind: "recipes-show"; name: string; target?: string }
  /**
   * `codecivitas recipes install [folder] [--user] [--for claude|codex|opencode] [--force]`: the recipes as skill
   * files of a project (`folder` null: the current one) or, with `user`, of the user.
   */
  | { kind: "recipes-install"; folder: string | null; user: boolean; host?: SkillHost; force: boolean }
  /**
   * `codecivitas show <file>[:line[:column]] [line] [--no-browser]`: the running CodeCivitas whose solution holds the
   * file flies to the building at that line and selects it (`show.ts`). `place` as typed; `line` a line given as a word
   * of its own. `browser`: open the window when none is open (false: print its one-time address).
   */
  | { kind: "show"; place: string; line?: string; browser: boolean }
  /**
   * `codecivitas validate <file>... [--strict] [--json] [--model <file>] [--result <file>]`: checks files of the
   * public formats against their schemas and the checks beyond them (`validate.ts`). `strict`: warnings fail too.
   * `model`: the model a scene, tour or proposal speaks about. `result`: with one model file, the saved answer of the
   * `export_model` call that wrote it.
   */
  | { kind: "validate"; files: string[]; strict: boolean; json: boolean; model?: string; result?: string }
  /**
   * `folder`: the command word may stand for a folder of that name (`codecivitas tours`); when one exists there, `main`
   * adds how to open it (`./tours`).
   */
  | { kind: "error"; message: string; folder?: string };

const SKILL_HOST_NAMES = ["claude", "codex", "opencode"] as const;
type SkillHost = (typeof SKILL_HOST_NAMES)[number];

export interface ParseContext {
  env?: Record<string, string | undefined>;
  /**
   * Whether a person runs the command in a terminal (stdin or stdout is a TTY). Without one and without arguments,
   * an MCP host started it: it then serves MCP, so a host set up with a bare `codecivitas` still works.
   */
  interactive?: boolean;
}

const FLAGS = new Set(["--no-browser", "--no-aicb", "--aicb-shared", "--sample", "--verbose", "--new-window", "--help", "-h", "--version", "-v", "--json", "--github", "--user", "--force", "--pictures", "--map", "--strict"]);
/** What goes with `recipes install` only. */
const INSTALL_ONLY = ["--user", "--for", "--force"];
/** What goes with `tours check` only. */
const CHECK_ONLY = ["--model", "--json", "--github"];
/** What goes with `tours markdown` only (and `--model`, shared with `tours check`). */
const MARKDOWN_ONLY = ["--tour", "--lang", "--output"];
const MARKDOWN_TAKES = ["--model", ...MARKDOWN_ONLY];
/** What goes with the pictures of `tours markdown --pictures` and with `tours pdf` only. */
const PICTURES_ONLY = ["--pictures", "--map", "--browser"];
const VALUED = new Set(["--port", "--aicb", "--view-dir", "--open", "--model", "--for", "--tour", "--lang", "--output", "--name", "--browser", "--result", "--source"]);
/** What goes with `validate` (`--model` and `--json` also go with the tours commands). */
const VALIDATE_TAKES = ["--strict", "--json", "--model", "--result"];
/** A language tag as tours name theirs (BCP 47, loosely). */
const LANG = /^[A-Za-z]{2,3}(-[A-Za-z0-9]{1,8}){0,3}$/;

export function parseArgs(argv: readonly string[], context: ParseContext = {}): CliCommand {
  const env = context.env ?? {};
  const flags = new Set<string>();
  const values = new Map<string, string>();
  const positional: string[] = [];
  /** Every `--name` given (`bookmarks export` takes several); `values` holds the last. */
  const names: string[] = [];

  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]!;
    if (a === "--") {
      positional.push(...argv.slice(i + 1));
      break;
    }
    if (a.startsWith("-") && a !== "-") {
      const eq = a.indexOf("=");
      const name = eq > 0 ? a.slice(0, eq) : a;
      if (VALUED.has(name)) {
        const value = eq > 0 ? a.slice(eq + 1) : argv[i + 1];
        if (value === undefined || value === "" || (eq < 0 && value.startsWith("--"))) return error(`${name} needs a value.`);
        if (eq < 0) i++;
        values.set(name, value);
        if (name === "--name") names.push(value);
        continue;
      }
      if (FLAGS.has(name) && eq < 0) {
        flags.add(name);
        continue;
      }
      return error(`Unknown option ${name}.`);
    }
    positional.push(a);
  }

  if (flags.has("--help") || flags.has("-h") || positional[0] === "help") return { kind: "help" };
  if (flags.has("--version") || flags.has("-v")) return { kind: "version" };

  // `recipes`: text and files only. "recipes" is the command word: a folder of that name is opened as ./recipes.
  if (positional[0] === "recipes") return parseRecipes(positional.slice(1), flags, values);
  const installOnly = INSTALL_ONLY.find((o) => flags.has(o) || values.has(o));
  if (installOnly) return error(`${installOnly} goes with "codecivitas recipes install".`);

  // `validate`: no window, no server. "validate" is the command word: a folder of that name is opened as ./validate.
  if (positional[0] === "validate") {
    const files = positional.slice(1);
    if (files.length === 0) return { kind: "error", message: `"codecivitas validate" needs the files to check: codecivitas validate app.model.json`, folder: "validate" };
    const other = [...flags, ...values.keys()].filter((o) => !VALIDATE_TAKES.includes(o));
    if (other.length > 0) return error(`${other[0]} does not go with "codecivitas validate" (only --strict, --json, --model <file> and --result <file> do).`);
    const model = values.get("--model");
    const result = values.get("--result");
    if (result !== undefined && files.length !== 1) return error(`--result is the answer of the export_model call that wrote one model file; name that one file, not ${files.length}.`);
    return { kind: "validate", files, strict: flags.has("--strict"), json: flags.has("--json"), ...(model !== undefined ? { model } : {}), ...(result !== undefined ? { result } : {}) };
  }
  if (flags.has("--strict")) return error(`--strict goes with "codecivitas validate".`);
  if (values.has("--result")) return error(`--result goes with "codecivitas validate".`);

  // `tours check`: no window, no server; only --model, --json and --github go with it. "tours" is the command word: a
  // folder of that name is opened as ./tours (main says so when one exists).
  if (positional[0] === "tours") {
    if (positional[1] === "markdown") return parseToursMarkdown(positional, flags, values);
    if (positional[1] === "pdf") return parseToursPdf(positional, flags, values);
    const picturesOnly = PICTURES_ONLY.find((o) => flags.has(o) || values.has(o));
    if (picturesOnly) return error(`${picturesOnly} goes with "codecivitas tours markdown --pictures" and "codecivitas tours pdf".`);
    const markdownOnly = MARKDOWN_ONLY.find((o) => values.has(o));
    if (markdownOnly) return error(`${markdownOnly} goes with "codecivitas tours markdown".`);
    if (positional[1] !== "check") {
      const other = positional[1];
      if (other === undefined) return { kind: "error", message: `"codecivitas tours" needs what to do: codecivitas tours check [solution], or codecivitas tours markdown [solution].`, folder: "tours" };
      // "codecivitas tours Shop.sln": the check of that solution was meant.
      const path = /[\\/.]/.test(other) && positional.length === 2 ? ` To check the tours of ${other}: codecivitas tours check ${other}.` : "";
      return { kind: "error", message: `Unknown tours command "${other}"; there are: codecivitas tours check [solution], codecivitas tours markdown [solution] and codecivitas tours pdf [solution].${path}`, folder: "tours" };
    }
    if (positional.length > 3) return error(`"codecivitas tours check" takes one solution or folder, not ${positional.length - 2}.`);
    const other = [...flags].filter((f) => !CHECK_ONLY.includes(f)).concat([...values.keys()].filter((k) => !CHECK_ONLY.includes(k)));
    if (other.length > 0) return error(`${other[0]} does not go with "codecivitas tours check" (only --model <file>, --json and --github do).`);
    if (flags.has("--json") && flags.has("--github")) return error(`--json and --github do not go together: --json prints one JSON object, --github lines with annotations.`);
    const model = values.get("--model");
    const format = flags.has("--json") ? "json" : flags.has("--github") ? "github" : undefined;
    return { kind: "tours-check", target: positional[2] ?? null, ...(model ? { model } : {}), ...(format ? { format } : {}) };
  }
  // `zoning export`: no window, no server, no options. "zoning" is the command word: a folder of that name is opened as
  // ./zoning (main says so when one exists).
  if (positional[0] === "zoning") {
    const other = positional[1];
    if (other !== "export") {
      if (other === undefined) return { kind: "error", message: `"codecivitas zoning" needs what to do: codecivitas zoning export [solution].`, folder: "zoning" };
      const path = /[\\/.]/.test(other) && positional.length === 2 ? ` To export the zoning of ${other}: codecivitas zoning export ${other}.` : "";
      return { kind: "error", message: `Unknown zoning command "${other}"; there is: codecivitas zoning export [solution].${path}`, folder: "zoning" };
    }
    if (positional.length > 3) return error(`"codecivitas zoning export" takes one solution or folder, not ${positional.length - 2}.`);
    const given = [...flags, ...values.keys()];
    if (given.length > 0) return error(`${given[0]} does not go with "codecivitas zoning export" (it takes no options).`);
    return { kind: "zoning-export", target: positional[2] ?? null };
  }
  // `bookmarks export`: no window, no server; only --name goes with it. "bookmarks" is the command word: a folder of that
  // name is opened as ./bookmarks (main says so when one exists).
  if (positional[0] === "bookmarks") {
    const other = positional[1];
    if (other !== "export") {
      if (other === undefined) return { kind: "error", message: `"codecivitas bookmarks" needs what to do: codecivitas bookmarks export [solution] [--name <bookmark>].`, folder: "bookmarks" };
      const path = /[\\/.]/.test(other) && positional.length === 2 ? ` To export the bookmarks of ${other}: codecivitas bookmarks export ${other}.` : "";
      return { kind: "error", message: `Unknown bookmarks command "${other}"; there is: codecivitas bookmarks export [solution] [--name <bookmark>].${path}`, folder: "bookmarks" };
    }
    if (positional.length > 3) return error(`"codecivitas bookmarks export" takes one solution or folder, not ${positional.length - 2}.`);
    const given = [...flags, ...[...values.keys()].filter((k) => k !== "--name")];
    if (given.length > 0) return error(`${given[0]} does not go with "codecivitas bookmarks export" (only --name <bookmark> does).`);
    return { kind: "bookmarks-export", target: positional[2] ?? null, ...(names.length > 0 ? { names } : {}) };
  }
  // `city export`: no window, no server for a window; only --sample, --output and --source go with it. "city" is the command word:
  // a folder of that name is opened as ./city (main says so when one exists).
  if (positional[0] === "city") {
    const other = positional[1];
    if (other !== "export") {
      if (other === undefined) return { kind: "error", message: `"codecivitas city" needs what to do: codecivitas city export [solution].`, folder: "city" };
      const path = /[\\/.]/.test(other) && positional.length === 2 ? ` To export the city of ${other}: codecivitas city export ${other}.` : "";
      return { kind: "error", message: `Unknown city command "${other}"; there is: codecivitas city export [solution].${path}`, folder: "city" };
    }
    if (positional.length > 3) return error(`"codecivitas city export" takes one solution, folder or model file, not ${positional.length - 2}.`);
    const given = [...[...flags].filter((f) => f !== "--sample"), ...[...values.keys()].filter((k) => k !== "--output" && k !== "--source")];
    if (given.length > 0) return error(`${given[0]} does not go with "codecivitas city export" (only --sample, --output <file> and --source <folder> do).`);
    const sample = flags.has("--sample");
    if (sample && positional[2] !== undefined) return error(`--sample exports the sample city; leave out "${positional[2]}".`);
    const output = values.get("--output");
    const source = values.get("--source");
    if (source !== undefined) {
      if (sample) return error(`--source does not go with --sample: the sample city brings its source text.`);
      if (positional[2] === undefined || targetKind(positional[2]) !== "model") {
        return error(`--source goes with a model file: codecivitas city export path/to/x.model.json --source <folder>. A solution has its own folder.`);
      }
    }
    return { kind: "city-export", target: positional[2] ?? null, sample, ...(output !== undefined ? { output } : {}), ...(source !== undefined ? { source } : {}) };
  }
  // `show`: from the editor into the city; only --no-browser goes with it. "show" is the command word: a folder of that
  // name is opened as ./show (main says so when one exists). A solution is never named "show": it has its ending.
  if (positional[0] === "show") {
    const place = positional[1];
    if (place === undefined) return { kind: "error", message: `"codecivitas show" needs a file and a line: codecivitas show src/Shop/Cart.cs:42`, folder: "show" };
    if (positional.length > 3) return error(`"codecivitas show" takes one file and a line, not ${positional.length - 1} words; quote a path with spaces.`);
    const given = [...[...flags].filter((f) => f !== "--no-browser"), ...values.keys()];
    if (given.length > 0) return error(`${given[0]} does not go with "codecivitas show" (only --no-browser does).`);
    return { kind: "show", place, ...(positional[2] !== undefined ? { line: positional[2] } : {}), browser: !flags.has("--no-browser") && env.CODECIVITAS_NO_BROWSER !== "1" };
  }
  if (values.has("--name")) return error(`--name goes with "codecivitas bookmarks export".`);
  if (values.has("--model")) return error(`--model goes with "codecivitas tours check", "codecivitas tours markdown" and "codecivitas validate"; to open a model file, name it: codecivitas path/to/x.model.json.`);
  if (values.has("--output")) return error(`--output goes with "codecivitas tours markdown" and "codecivitas city export".`);
  for (const o of MARKDOWN_ONLY) if (values.has(o)) return error(`${o} goes with "codecivitas tours markdown".`);
  for (const o of PICTURES_ONLY) if (flags.has(o) || values.has(o)) return error(`${o} goes with "codecivitas tours markdown --pictures" and "codecivitas tours pdf".`);
  if (flags.has("--json")) return error(`--json goes with "codecivitas tours check" and "codecivitas validate".`);
  if (flags.has("--github")) return error(`--github goes with "codecivitas tours check".`);

  const options: RunOptions = {
    browser: !flags.has("--no-browser") && env.CODECIVITAS_NO_BROWSER !== "1",
    aicb: !flags.has("--no-aicb"),
    verbose: flags.has("--verbose"),
    newWindow: flags.has("--new-window"),
  };
  const portText = values.get("--port") ?? env.CODECIVITAS_PORT;
  if (portText !== undefined && portText !== "") {
    const port = Number(portText);
    if (!/^\d+$/.test(portText) || !Number.isInteger(port) || port < 1 || port > 65535) {
      return error(`The port must be a number from 1 to 65535, not "${portText}".`);
    }
    options.port = port;
  }
  const aicb = values.get("--aicb") ?? env.CODECIVITAS_AICB;
  if (aicb) options.aicbCommand = aicb;
  if (flags.has("--aicb-shared")) {
    if (flags.has("--no-aicb")) return error(`--aicb-shared and --no-aicb do not go together: --aicb-shared is how the AICB started here runs.`);
    options.aicbShared = true;
  }
  const viewDir = values.get("--view-dir");
  if (viewDir) options.viewDir = viewDir;

  const source = values.get("--source");

  const open = values.get("--open");
  if (open !== undefined) positional.push(open);

  // An option that would do nothing is refused rather than taken in silence: whoever typed
  // it expects an effect. Only what was typed counts; CODECIVITAS_AICB in the environment is meant for windows.
  if (positional[0] === "mcp") {
    if (positional.length > 1) return error(`"codecivitas mcp" takes no file: the agent names it.`);
    if (flags.has("--sample")) return error(`--sample and mcp do not go together.`);
    if (source !== undefined) return error(`--source is for a model file opened here: codecivitas path/to/x.model.json --source <folder>.`);
    if (flags.has("--new-window")) return error(`--new-window is for a window started here; under mcp the agent opens it.`);
    if (flags.has("--aicb-shared")) return error(`--aicb-shared is for a window started here; under mcp CodeCivitas starts no AICB (set AICB_SHARED=1 in the AICB entry of your agent instead).`);
    if (values.has("--aicb")) return error(`--aicb is for a window started here; under mcp CodeCivitas starts no AICB (your agent runs its own AICB entry).`);
    if (flags.has("--no-aicb")) return error(`--no-aicb is for a window started here; under mcp CodeCivitas starts no AICB anyway (your agent runs its own AICB entry).`);
    if (flags.has("--verbose")) return error(`--verbose is for a window started here; under mcp the whole log goes to stderr anyway (your agent's MCP log).`);
    return { kind: "mcp", options, implicit: false };
  }
  if (positional.length > 1) return error(`Open one file at a time, not ${positional.length}.`);
  if (flags.has("--sample")) {
    if (positional.length > 0) return error(`--sample opens the sample city; leave out "${positional[0]}".`);
    if (source !== undefined) return error(`--source does not go with --sample: the sample city brings its source text.`);
    for (const o of ["--aicb-shared", "--aicb", "--no-aicb"]) {
      if (flags.has(o) || values.has(o)) return error(`${o} does not go with --sample: the sample city needs no AICB.`);
    }
    return { kind: "sample", options };
  }
  if (positional.length === 0 && argv.length === 0 && context.interactive === false) return { kind: "mcp", options, implicit: true };
  if (source !== undefined && (positional[0] === undefined || targetKind(positional[0]) !== "model")) {
    return error(`--source goes with a model file: codecivitas path/to/x.model.json --source <folder>. A solution has its own folder.`);
  }
  return { kind: "open", target: positional[0] ?? null, ...(source !== undefined ? { source } : {}), options };
}

/**
 * `codecivitas tours markdown [target] [--tour <name>] [--model <file>] [--lang <tag>] [--output <file>] [--pictures
 * [--map] [--browser <path>]]`.
 */
function parseToursMarkdown(positional: readonly string[], flags: ReadonlySet<string>, values: ReadonlyMap<string, string>): CliCommand {
  if (positional.length > 3) return error(`"codecivitas tours markdown" takes one solution, folder or tour file, not ${positional.length - 2}.`);
  const other = [...[...flags].filter((f) => !PICTURES_ONLY.includes(f)), ...[...values.keys()].filter((k) => !MARKDOWN_TAKES.includes(k) && !PICTURES_ONLY.includes(k))];
  if (other.length > 0) return error(`${other[0]} does not go with "codecivitas tours markdown" (only --tour <name>, --model <file>, --lang <tag>, --output <file> and --pictures do).`);
  const pictures = flags.has("--pictures");
  const forPictures = [...flags, ...values.keys()].find((o) => o !== "--pictures" && PICTURES_ONLY.includes(o));
  if (forPictures && !pictures) return error(`${forPictures} goes with --pictures: codecivitas tours markdown --output <file.md> --pictures ${forPictures}${forPictures === "--browser" ? " <path>" : ""}`);
  if (pictures && !values.has("--output")) return error(`--pictures needs --output <file.md>: the pictures go into a folder beside the document.`);
  const browser = values.get("--browser");
  const lang = values.get("--lang");
  if (lang !== undefined && !LANG.test(lang)) return error(`--lang takes a language tag such as en or de-CH, not "${lang}".`);
  const tour = values.get("--tour");
  const model = values.get("--model");
  const output = values.get("--output");
  return {
    kind: "tours-markdown",
    target: positional[2] ?? null,
    ...(tour !== undefined ? { tour } : {}),
    ...(model !== undefined ? { model } : {}),
    ...(lang !== undefined ? { lang } : {}),
    ...(output !== undefined ? { output } : {}),
    ...(pictures ? { pictures: true as const } : {}),
    ...(flags.has("--map") ? { map: true as const } : {}),
    ...(browser !== undefined ? { browser } : {}),
  };
}

/** `codecivitas tours pdf [target] [--tour <name>] [--model <file>] [--lang <tag>] [--output <file.pdf>] [--map] [--browser <path>]`. */
function parseToursPdf(positional: readonly string[], flags: ReadonlySet<string>, values: ReadonlyMap<string, string>): CliCommand {
  if (positional.length > 3) return error(`"codecivitas tours pdf" takes one solution, folder or tour file, not ${positional.length - 2}.`);
  const takes = [...MARKDOWN_TAKES, "--map", "--browser"];
  const other = [...flags, ...values.keys()].filter((k) => !takes.includes(k));
  if (other.length > 0) {
    const why = other[0] === "--pictures" ? " (the PDF has the pictures whenever there is an analysis)" : " (only --tour <name>, --model <file>, --lang <tag>, --output <file.pdf>, --map and --browser <path> do)";
    return error(`${other[0]} does not go with "codecivitas tours pdf"${why}.`);
  }
  const lang = values.get("--lang");
  if (lang !== undefined && !LANG.test(lang)) return error(`--lang takes a language tag such as en or de-CH, not "${lang}".`);
  const tour = values.get("--tour");
  const model = values.get("--model");
  const output = values.get("--output");
  const browser = values.get("--browser");
  return {
    kind: "tours-pdf",
    target: positional[2] ?? null,
    ...(tour !== undefined ? { tour } : {}),
    ...(model !== undefined ? { model } : {}),
    ...(lang !== undefined ? { lang } : {}),
    ...(output !== undefined ? { output } : {}),
    ...(flags.has("--map") ? { map: true as const } : {}),
    ...(browser !== undefined ? { browser } : {}),
  };
}

function parseRecipes(words: string[], flags: ReadonlySet<string>, values: ReadonlyMap<string, string>): CliCommand {
  const given = [...flags, ...values.keys()];
  if (words[0] !== "install") {
    if (given.length > 0) return error(`${given[0]} does not go with "codecivitas recipes"${INSTALL_ONLY.includes(given[0]!) ? ' (it goes with "recipes install")' : ""}.`);
    if (words.length === 0) return { kind: "recipes-list" };
    // The rest is what the user named: a type, a member or a few words.
    return { kind: "recipes-show", name: words[0]!, ...(words.length > 1 ? { target: words.slice(1).join(" ") } : {}) };
  }
  const other = given.find((o) => !INSTALL_ONLY.includes(o));
  if (other) return error(`${other} does not go with "codecivitas recipes install" (only --user, --for <agent> and --force do).`);
  if (words.length > 2) return error(`"codecivitas recipes install" takes one folder, not ${words.length - 1}.`);
  const folder = words[1] ?? null;
  const user = flags.has("--user");
  if (user && folder !== null) return error(`--user installs for all your projects; leave out "${folder}".`);
  const host = values.get("--for");
  if (host !== undefined && !(SKILL_HOST_NAMES as readonly string[]).includes(host)) {
    return error(`--for takes ${SKILL_HOST_NAMES.join(", ")}, not "${host}".`);
  }
  return { kind: "recipes-install", folder, user, force: flags.has("--force"), ...(host !== undefined ? { host: host as SkillHost } : {}) };
}

function error(message: string): CliCommand {
  return { kind: "error", message };
}

/** The kind of file a path names, by its extension. */
export type TargetKind = "solution" | "model" | "project" | "other";

export function targetKind(path: string): TargetKind {
  const p = path.toLowerCase();
  if (p.endsWith(".sln") || p.endsWith(".slnx") || p.endsWith(".slnf")) return "solution";
  if (p.endsWith(".json")) return "model";
  if (/\.(cs|vb|fs)proj$/.test(p)) return "project";
  return "other";
}
