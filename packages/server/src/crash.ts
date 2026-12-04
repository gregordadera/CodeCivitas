/**
 * The last net under the command: an error that nothing caught, thrown or rejected. Node would
 * print its stack trace and end at once; here the user reads one sentence (what happened, that CodeCivitas ends, what
 * to do), and the process ends after a short tidy-up: the servers closed, the AICB it started ended. It never goes on
 * after such an error: the state it left is unknown (Node advises the same).
 *
 * Errors with a message of their own keep it (`known`): a folder CodeCivitas may not write, for example. Under MCP
 * nothing goes to stdout (it carries the protocol), and the details always go to stderr, which the agent's host keeps
 * as the server's log; in a terminal they follow only with `--verbose`.
 */

/** How the command runs: what the net may print, and where the user finds the details. */
export interface CrashMode {
  /** Serving an agent over stdio (`codecivitas mcp`): stderr is the host's log. */
  mcp: boolean;
  /** `--verbose`: the details follow the sentence. */
  verbose: boolean;
}

/** What the user can name the error by, without a path or a message that may hold one: its code, else its class. */
export function errorKind(error: unknown): string {
  if (error instanceof Error) {
    const code = (error as NodeJS.ErrnoException).code;
    if (typeof code === "string" && /^[A-Z][A-Z0-9_]{1,40}$/.test(code)) return code;
    return /^[A-Za-z][A-Za-z0-9_]{0,60}$/.test(error.name) ? error.name : "Error";
  }
  return error === null ? "null" : typeof error;
}

/** The details: the stack (or the value thrown), and how it reached the net. */
export function crashDetails(error: unknown, how: "exception" | "rejection"): string {
  const shown = error instanceof Error ? (error.stack ?? `${error.name}: ${error.message}`) : safeString(error);
  return `${how === "rejection" ? "Unhandled promise rejection" : "Uncaught exception"}: ${shown}`;
}

/**
 * What the net writes to stderr: one sentence, and with the details (MCP or --verbose) the stack after it and where
 * to report it. Never a stack without `verbose` in a terminal.
 */
export function crashText(error: unknown, how: "exception" | "rejection", mode: CrashMode, reportTo?: string): string {
  const kind = errorKind(error);
  const details = mode.mcp || mode.verbose;
  const sentence = mode.mcp
    ? `CodeCivitas stopped after an unexpected error (${kind}): your agent starts it again with its next session, or when you reconnect it in the agent's list of MCP servers; the details follow.`
    : details
      ? `CodeCivitas stopped after an unexpected error (${kind}): start it again; the details follow.`
      : `CodeCivitas stopped after an unexpected error (${kind}): start it again, and should it happen again, add --verbose to see the details.`;
  if (!details) return sentence;
  return [sentence, crashDetails(error, how), ...(reportTo ? [`Please report it, with these lines: ${reportTo}`] : [])].join("\n");
}

function safeString(value: unknown): string {
  try {
    return typeof value === "string" ? value : (JSON.stringify(value) ?? String(value));
  } catch {
    return String(value);
  }
}

export interface CrashNetOptions {
  /** Writes the text (stderr; never stdout). */
  write: (text: string) => void;
  /**
   * The message of its own for an error the command knows (null: the general sentence). Called with the error that
   * reached the net.
   */
  known?: (error: unknown) => string | null;
  /** Where to report an unexpected error (shown with the details). */
  reportTo?: string;
  /** How long the tidy-up may take before the process ends anyway. Default 3 s. */
  graceMs?: number;
  /** Ends the process (tests replace it). Default `process.exit`. */
  exit?: (code: number) => void;
}

export interface CrashNet {
  /** How the command runs; set once the arguments are read (until then: a terminal, without --verbose). */
  mode: CrashMode;
  /** Adds a tidy-up to run before the process ends (close the server, end AICB). */
  onCrash(cleanup: () => unknown): void;
  /** Takes an error to the net, as if nothing had caught it. */
  crash(error: unknown, how?: "exception" | "rejection"): void;
  /** True once the net ends the process: what fails in its tidy-up (an open cut short) need not say so. */
  readonly ending: boolean;
  /**
   * Thrown in place of a message while the net ends the process (`ending`): it reaches the net again and is dropped
   * without a word, so the user reads the one sentence and not a failure it caused.
   */
  readonly hush: Error;
  /** Takes the net down again (tests). */
  remove(): void;
}

/** The exit code after an unexpected error. */
export const CRASH_EXIT_CODE = 1;

/**
 * Listens for uncaught exceptions and unhandled rejections of this process. The first one is said and ends the
 * process after the tidy-ups (at most `graceMs`); any further one while it ends is only written with the details.
 */
export function installCrashNet(options: CrashNetOptions): CrashNet {
  const exit = options.exit ?? ((code: number) => process.exit(code));
  const graceMs = options.graceMs ?? 3000;
  const cleanups: (() => unknown)[] = [];
  let ending = false;
  const hush = new Error("CodeCivitas is ending after an unexpected error.");
  const write = (text: string) => {
    try {
      options.write(text);
    } catch {
      // Nobody reads stderr any more (a closed terminal): the process still ends.
    }
  };
  const net: CrashNet = {
    mode: { mcp: false, verbose: false },
    onCrash(cleanup) {
      cleanups.push(cleanup);
    },
    get ending() {
      return ending;
    },
    hush,
    crash(error, how = "exception") {
      if (ending) {
        if (error !== hush && (net.mode.mcp || net.mode.verbose)) write(`While ending: ${crashDetails(error, how)}`);
        return;
      }
      ending = true;
      let text: string | null = null;
      try {
        text = options.known?.(error) ?? null;
      } catch {
        text = null;
      }
      write(text ?? crashText(error, how, net.mode, options.reportTo));
      const done = () => exit(CRASH_EXIT_CODE);
      // Not unref'd: it must fire even when a tidy-up hangs on something that holds the process.
      const timer = setTimeout(done, graceMs);
      const tidy = cleanups.map((c) => {
        try {
          return Promise.resolve(c()).catch(() => {});
        } catch {
          return Promise.resolve();
        }
      });
      void Promise.all(tidy).then(() => {
        clearTimeout(timer);
        done();
      });
    },
    remove() {
      process.off("uncaughtException", onException);
      process.off("unhandledRejection", onRejection);
    },
  };
  const onException = (error: unknown) => net.crash(error, "exception");
  const onRejection = (reason: unknown) => net.crash(reason, "rejection");
  process.on("uncaughtException", onException);
  process.on("unhandledRejection", onRejection);
  return net;
}
