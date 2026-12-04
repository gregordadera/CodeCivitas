/**
 * Starting a program that outlives the server (the browser with the window).
 *
 * Node reports a program that is not there (`xdg-open` on a machine without a desktop: a container, WSL, a host reached
 * over SSH) not from `spawn` itself but later, as an `error` event of the child. Without a listener that event is an
 * uncaught exception and ends the process: the agent's server would die on its first `codecivitas_open`.
 */

import { spawn } from "node:child_process";

/** Starts `command` detached and never fails; `failed` hears when it could not be started. */
export function launchDetached(command: string, args: string[], failed?: (error: Error) => void): void {
  try {
    spawn(command, args, { stdio: "ignore", detached: true })
      .on("error", (e) => failed?.(e))
      .unref();
  } catch (e) {
    failed?.(e as Error);
  }
}
