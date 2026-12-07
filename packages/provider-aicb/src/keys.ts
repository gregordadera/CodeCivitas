/**
 * How the provider compares solutions and sets of parts: as keys. Pure functions, used by the provider and by the
 * modules of its calls alike.
 */

/** The parts of a call as a key. */
export function partsKey(include: readonly string[] | undefined): string {
  return [...(include ?? [])].sort().join(",");
}

/** A solution path as a key: case does not matter on Windows and macOS, nor which slash. */
export function solutionKey(path: string): string {
  const p = path.replace(/\\/g, "/");
  return process.platform === "win32" || process.platform === "darwin" ? p.toLowerCase() : p;
}
