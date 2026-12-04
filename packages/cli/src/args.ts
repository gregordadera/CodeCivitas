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
  /** Open a file or folder; `target` null: look in the current folder. */
  | { kind: "open"; target: string | null; options: RunOptions }
  | { kind: "sample"; options: RunOptions }
  | { kind: "mcp"; options: RunOptions; implicit: boolean }
  /**
   * `codecivitas tours check [solution|folder] [--model <file>] [--json | --github]`: checks the curated tours of
   * a solution, for a team in a pull request. `target` null: the current folder; `model` absent: the last analysis in
   * the home. `format`: `json` prints one JSON object instead of lines, `github` adds annotations for GitHub Actions.
   */
  | { kind: "tours-check"; target: string | null; model?: string; format?: "json" | "github" }
  /**
   * `codecivitas zoning export [solution|folder]`: writes the user's zoning of a solution from the home into
   * `.codecivitas/zoning.json` beside it, without paths, so a clone opens with the city planned. `target` null: the
   * current folder.
   */
  | { kind: "zoning-export"; target: string | null }
  /** `codecivitas recipes`: the list of agent recipes. `codecivitas recipes <name> [target]`: one of them as text. */
  | { kind: "recipes-list" }
  | { kind: "recipes-show"; name: string; target?: string }
  /**
   * `codecivitas recipes install [folder] [--user] [--for claude|codex|opencode] [--force]`: the recipes as skill
   * files of a project (`folder` null: the current one) or, with `user`, of the user.
   */
  | { kind: "recipes-install"; folder: string | null; user: boolean; host?: SkillHost; force: boolean }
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

const FLAGS = new Set(["--no-browser", "--no-aicb", "--aicb-shared", "--sample", "--verbose", "--new-window", "--help", "-h", "--version", "-v", "--json", "--github", "--user", "--force"]);
/** What goes with `recipes install` only. */
const INSTALL_ONLY = ["--user", "--for", "--force"];
/** What goes with `tours check` only. */
const CHECK_ONLY = ["--model", "--json", "--github"];
const VALUED = new Set(["--port", "--aicb", "--view-dir", "--open", "--model", "--for"]);

export function parseArgs(argv: readonly string[], context: ParseContext = {}): CliCommand {
  const env = context.env ?? {};
  const flags = new Set<string>();
  const values = new Map<string, string>();
  const positional: string[] = [];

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

  // `tours check`: no window, no server; only --model, --json and --github go with it. "tours" is the command word: a
  // folder of that name is opened as ./tours (main says so when one exists).
  if (positional[0] === "tours") {
    if (positional[1] !== "check") {
      const other = positional[1];
      if (other === undefined) return { kind: "error", message: `"codecivitas tours" needs what to do: codecivitas tours check [solution].`, folder: "tours" };
      // "codecivitas tours Shop.sln": the check of that solution was meant.
      const path = /[\\/.]/.test(other) && positional.length === 2 ? ` To check the tours of ${other}: codecivitas tours check ${other}.` : "";
      return { kind: "error", message: `Unknown tours command "${other}"; there is: codecivitas tours check [solution].${path}`, folder: "tours" };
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
  if (values.has("--model")) return error(`--model goes with "codecivitas tours check"; to open a model file, name it: codecivitas path/to/x.model.json.`);
  for (const f of ["--json", "--github"]) if (flags.has(f)) return error(`${f} goes with "codecivitas tours check".`);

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

  const open = values.get("--open");
  if (open !== undefined) positional.push(open);

  // An option that would do nothing is refused rather than taken in silence: whoever typed
  // it expects an effect. Only what was typed counts; CODECIVITAS_AICB in the environment is meant for windows.
  if (positional[0] === "mcp") {
    if (positional.length > 1) return error(`"codecivitas mcp" takes no file: the agent names it.`);
    if (flags.has("--sample")) return error(`--sample and mcp do not go together.`);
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
    for (const o of ["--aicb-shared", "--aicb", "--no-aicb"]) {
      if (flags.has(o) || values.has(o)) return error(`${o} does not go with --sample: the sample city needs no AICB.`);
    }
    return { kind: "sample", options };
  }
  if (positional.length === 0 && argv.length === 0 && context.interactive === false) return { kind: "mcp", options, implicit: true };
  return { kind: "open", target: positional[0] ?? null, options };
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
