/**
 * Measured test coverage in the server: which coverage file, read in
 * chunks, laid onto the model shown (`core/src/coverage.ts`), its age against the analysis and the source files,
 * and the message `coverage` for the window, the lines of `look` and the facts of `details`.
 *
 * Decisions:
 *
 * - **Never runs the tests.** It reads what a run left: a file the user or the agent named (kept per solution), else
 *   the newest `*.cobertura.xml` or `*.opencover.xml` under the solution directory (depth 8, at most 20,000
 *   directories, not in `.git`, `node_modules`, `bin`, `obj`, `.vs`), one per test project (the folder above its
 *   `TestResults`), merged. Older runs of the same test project are counted, not read.
 * - **The file is untrusted**: at most {@link COVERAGE_BYTES_MAX}, read in chunks of 256 KB (the event loop runs between
 *   them), no entity expanded (the reader in core), a network path is never touched (a stat of `\\host\share` hands the
 *   host the user's credentials on Windows), only `.xml` files are read when named.
 * - **Age per file by modification time**: a source file of the model saved after the measurement makes its types
 *   "possibly out of date"; the oldest file of a merged measurement counts (the safe side). Git is not asked: the
 *   time a file was saved is what matters, and a stat is cheap.
 * - **Never holds the server**: merging and laying onto the model run in turns of a few
 *   milliseconds (`runSteps`); a newer reading or another model stops them.
 * - **Follows the file**: its time and size are checked every few seconds and a changed file is read again; the search
 *   runs again with every new analysis, on `coverage.use` without a path, and at most every 30 s for `look`.
 */

import { createReadStream } from "node:fs";
import { readdir, stat } from "node:fs/promises";
import { TextDecoder } from "node:util";
import { basename, isAbsolute, join, relative, resolve, sep } from "node:path";
import {
  coveragePercent,
  CoverageError,
  CoverageParser,
  mapCoverageSteps,
  mergeCoverageSteps,
  type CoverageCounts,
  type CoverageFileInfo,
  type CoverageFormat,
  type CoverageInfo,
  type CoverageMap,
  type CoverageReport,
  type CoverageTuple,
  type Model,
  type RepairTourInput,
} from "@codecivitas/core";
import { isNetworkPath } from "./git-trust.js";
import { runSteps, StepsStopped } from "./slices.js";

/** The largest coverage file read. */
export const COVERAGE_BYTES_MAX = 256 * 1024 * 1024;
/** Bytes read and parsed per turn: 1 MB held the event loop 25 to 50 ms each time. */
const CHUNK = 1 << 18;
const SEARCH_DEPTH = 8;
const SEARCH_DIRS_MAX = 20_000;
const SKIP_DIRS = new Set([".git", "node_modules", "bin", "obj", ".vs", ".idea", ".vscode", "packages", ".codecivitas"]);
/** A file name the search takes for a coverage report. */
export const isCoverageName = (name: string) => /\.(cobertura|opencover)\.xml$/i.test(name);

export interface CoverageOptions {
  /** How often the files read are checked for a change (ms); 0: never. Default 3 s. */
  pollMs?: number;
  /** Most bytes of one file. */
  maxBytes?: number;
  log?: (line: string) => void;
  /** The members whose coverage goes out with `coverage` (the refactor list), so its rows can say it. */
  listed?: (model: Model) => readonly string[];
}

export interface CoverageModel {
  model: Model;
  solutionDir: string | null;
}

interface Found {
  path: string;
  mtimeMs: number;
  size: number;
}

const tuple = (c: CoverageCounts): CoverageTuple => [c.covered, c.lines, c.branchesCovered, c.branches];

/** The coverage files under a directory, newest first per test project; and how many older ones were left. */
export async function findCoverageFiles(dir: string): Promise<{ files: Found[]; older: number }> {
  const found: Found[] = [];
  let dirs = 0;
  const walk = async (at: string, depth: number): Promise<void> => {
    if (depth > SEARCH_DEPTH || dirs >= SEARCH_DIRS_MAX) return;
    dirs++;
    let entries;
    try {
      entries = await readdir(at, { withFileTypes: true });
    } catch {
      return;
    }
    for (const e of entries) {
      if (e.isDirectory()) {
        if (!SKIP_DIRS.has(e.name.toLowerCase()) && !e.name.startsWith(".")) await walk(join(at, e.name), depth + 1);
      } else if (e.isFile() && isCoverageName(e.name)) {
        try {
          const s = await stat(join(at, e.name));
          found.push({ path: join(at, e.name), mtimeMs: s.mtimeMs, size: s.size });
        } catch {
          // Gone meanwhile.
        }
      }
    }
  };
  await walk(dir, 0);
  // One per test project: the folder above `TestResults`, else the folder of the file.
  const groups = new Map<string, Found>();
  for (const f of found) {
    const parts = f.path.split(/[\\/]/);
    const at = parts.findIndex((p) => p.toLowerCase() === "testresults");
    const key = (at >= 0 ? parts.slice(0, at) : parts.slice(0, -1)).join("/").toLowerCase();
    const had = groups.get(key);
    if (!had || f.mtimeMs > had.mtimeMs) groups.set(key, f);
  }
  const files = [...groups.values()].sort((a, b) => b.mtimeMs - a.mtimeMs);
  return { files, older: found.length - files.length };
}

/**
 * Text of a coverage file from its bytes, chunk by chunk. The first bytes decide: a byte order
 * mark of UTF-16 (FF FE little endian, FE FF big endian) reads the file as UTF-16, one of UTF-8 (EF BB BF) or none as
 * UTF-8 (the XML declaration is not asked: XML wants a mark for UTF-16, and `dotnet-coverage` on Windows writes one).
 * The mark itself is not part of the text. A character split between chunks is kept for the next one; malformed
 * bytes become U+FFFD, as before.
 */
export class CoverageText {
  private decoder: TextDecoder | null = null;
  /** Big endian: bytes are swapped in pairs and read as little endian, which every build of Node has. */
  private swap = false;
  /** Leading bytes held back until there are enough to tell the mark (a first chunk of one or two bytes). */
  private head: Buffer | null = Buffer.alloc(0);
  /** A byte of a big endian pair whose other half is in the next chunk. */
  private odd: number | null = null;
  encoding: "utf-8" | "utf-16le" | "utf-16be" = "utf-8";

  write(bytes: Uint8Array): string {
    let data = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    if (this.head) {
      data = Buffer.concat([this.head, data]);
      if (data.length < 3) {
        this.head = data;
        return "";
      }
      this.head = null;
      this.start(data);
    }
    return this.decode(data, true);
  }

  end(): string {
    if (this.head) {
      const data = this.head;
      this.head = null;
      this.start(data);
      return this.decode(data, false);
    }
    return this.decode(Buffer.alloc(0), false);
  }

  private start(data: Buffer): void {
    if (data[0] === 0xff && data[1] === 0xfe) this.encoding = "utf-16le";
    else if (data[0] === 0xfe && data[1] === 0xff) this.encoding = "utf-16be";
    this.swap = this.encoding === "utf-16be";
    // `ignoreBOM: false` (the default) takes the mark away; for big endian the swapped mark reads as FF FE.
    this.decoder = new TextDecoder(this.encoding === "utf-8" ? "utf-8" : "utf-16le");
  }

  private decode(data: Buffer, stream: boolean): string {
    if (this.swap) {
      if (this.odd !== null) data = Buffer.concat([Buffer.from([this.odd]), data]);
      this.odd = data.length % 2 === 1 ? data[data.length - 1]! : null;
      const even = Buffer.from(data.subarray(0, data.length - (this.odd === null ? 0 : 1)));
      even.swap16();
      data = even;
      if (!stream && this.odd !== null) {
        // A last lone byte: malformed, as the decoder of little endian says it.
        data = Buffer.concat([data, Buffer.from([this.odd])]);
        this.odd = null;
      }
    }
    return this.decoder!.decode(data, { stream });
  }
}

/** Reads one coverage file in chunks: UTF-8, or UTF-16 with its byte order mark. Throws `CoverageError` or a file error. */
export async function readCoverageFile(path: string, maxBytes = COVERAGE_BYTES_MAX): Promise<CoverageReport> {
  const parser = new CoverageParser();
  const text = new CoverageText();
  let bytes = 0;
  const stream = createReadStream(path, { highWaterMark: CHUNK });
  for await (const chunk of stream as AsyncIterable<Buffer>) {
    bytes += chunk.length;
    if (bytes > maxBytes) {
      stream.destroy();
      throw new CoverageError("malformed", "The file grew beyond the size read.");
    }
    const part = text.write(chunk);
    if (part) parser.write(part);
  }
  const rest = text.end();
  if (rest) parser.write(rest);
  return parser.end();
}

type Refusal = NonNullable<CoverageInfo["reason"]>;

export class CoverageTracker {
  /** Every change of what the window should show. */
  onChange: ((info: CoverageInfo | null) => void) | null = null;
  private current: CoverageModel | null = null;
  private named: string | null = null;
  private infoNow: CoverageInfo | null = null;
  private map: CoverageMap | null = null;
  private stale = new Set<string>();
  private read: Found[] = [];
  private run: Promise<void> = Promise.resolve();
  private runNo = 0;
  private timer: NodeJS.Timeout | null = null;
  private searchedAt = 0;
  private analyzedAt: string | null = null;
  private closed = false;
  /** The time of the measurement read and the solution directory, for the age per file. */
  private measured: { at: number; dir: string | null } | null = null;
  private restaling = false;

  constructor(private readonly options: CoverageOptions = {}) {}

  /** What the window shows; null without a model. */
  get info(): CoverageInfo | null {
    return this.infoNow;
  }

  /** The map of the model shown, while it is current. */
  get coverage(): CoverageMap | null {
    return this.map;
  }

  /** The reading that runs now (or none). */
  settled(): Promise<void> {
    return this.run;
  }

  /**
   * A model is shown (a new analysis, or another solution): reads the named file or looks for one again. `named` is
   * the file kept for the solution, `analyzedAt` the time of the analysis.
   */
  use(model: CoverageModel | null, named: string | null, analyzedAt: number | null): void {
    // The same model laid out again: what was read stays.
    if (model && this.current && model.model === this.current.model && model.solutionDir === this.current.solutionDir && (named === null ? null : resolve(named)) === this.named) return;
    this.current = model;
    this.named = named !== null && this.check(named) === null ? resolve(named) : null;
    this.analyzedAt = analyzedAt !== null && Number.isFinite(analyzedAt) ? new Date(analyzedAt).toISOString() : null;
    if (!model) {
      this.stop();
      this.publish(null);
      return;
    }
    this.refresh();
  }

  /** The file to read: a path (checked), or null to look under the solution directory again. Returns the refusal, if any; then nothing changes. */
  name(path: string | null): Refusal | null {
    if (path !== null) {
      const refusal = this.check(path);
      // A refused path changes nothing: the reading shown stays.
      if (refusal) return refusal;
      this.named = resolve(path);
    } else this.named = null;
    this.refresh();
    return null;
  }

  /** The file named now, as resolved; null: the server looks for one. */
  get namedPath(): string | null {
    return this.named;
  }

  /** Looks again (the window asked, or `look` after 30 s). */
  refresh(): void {
    if (!this.current || this.closed) return;
    const no = ++this.runNo;
    const previous = this.run;
    if (this.infoNow === null || this.infoNow.state === "none") this.publish({ state: "pending", files: [] });
    this.run = previous.then(() => this.load(no)).catch((e: unknown) => this.options.log?.(`coverage: ${(e as Error).message}`));
  }

  /** For `look`: looks again when the last search is 30 s old, then waits for it (at most 2 s). */
  async lookFresh(): Promise<void> {
    if (this.current && !this.named && Date.now() - this.searchedAt > 30_000) this.refresh();
    await Promise.race([this.run, new Promise((r) => setTimeout(r, 2000).unref())]);
  }

  private check(path: string): Refusal | null {
    if (isNetworkPath(path)) return "network-path";
    if (!isAbsolute(path)) return "not-found";
    if (!/\.xml$/i.test(path)) return "not-xml";
    return null;
  }

  private async load(no: number): Promise<void> {
    const model = this.current;
    if (!model || no !== this.runNo || this.closed) return;
    const dir = model.solutionDir && !isNetworkPath(model.solutionDir) ? model.solutionDir : null;
    let files: Found[];
    let older = 0;
    if (this.named) {
      try {
        const s = await stat(this.named);
        if (!s.isFile()) return this.fail(no, "not-found");
        files = [{ path: this.named, mtimeMs: s.mtimeMs, size: s.size }];
      } catch {
        return this.fail(no, "not-found");
      }
    } else {
      if (!dir) return this.none(no, "no-solution");
      const found = await findCoverageFiles(dir);
      this.searchedAt = Date.now();
      files = found.files;
      older = found.older;
      if (files.length === 0) return this.none(no, "no-file");
    }
    if (no !== this.runNo) return;
    const max = this.options.maxBytes ?? COVERAGE_BYTES_MAX;
    const big = files.find((f) => f.size > max);
    if (big) return this.fail(no, "too-large", big.path);
    const reports: CoverageReport[] = [];
    const t0 = Date.now();
    for (const f of files) {
      try {
        reports.push(await readCoverageFile(f.path, max));
      } catch (e) {
        if (e instanceof CoverageError) return this.fail(no, e.code === "not-coverage" ? "not-coverage" : "malformed", f.path);
        return this.fail(no, "unreadable", f.path);
      }
      if (no !== this.runNo) return;
    }
    // Wanted while no newer reading started and the same model is shown.
    const wanted = () => no === this.runNo && this.current === model && !this.closed;
    let map: CoverageMap;
    try {
      map = await runSteps(
        (function* () {
          return yield* mapCoverageSteps(yield* mergeCoverageSteps(reports), model.model, { solutionDir: model.solutionDir });
        })(),
        wanted,
      );
    } catch (e) {
      if (e instanceof StepsStopped) return;
      throw e;
    }
    const measured = Math.min(...files.map((f) => f.mtimeMs));
    const { stale, staleFiles } = await staleOf(map, dir, measured);
    if (!wanted()) return;
    // A turn of its own for what is read off the model for the message (a large model: some ten milliseconds each).
    const turn = () => new Promise<void>((resolve) => setImmediate(resolve));
    await turn();
    if (!wanted()) return;
    const notMeasured = notMeasuredOf(model.model, map);
    await turn();
    if (!wanted()) return;
    const listed = this.options.listed?.(model.model) ?? [];
    await turn();
    if (!wanted()) return;
    this.map = map;
    this.stale = stale;
    this.read = files;
    this.measured = { at: measured, dir };
    const formats = reports.map((r) => r.format);
    const info: CoverageInfo = {
      state: "ready",
      files: files.map((f, i) => fileInfo(f, formats[i]!, this.named ? "named" : "found", dir)),
      ...(older > 0 ? { olderFound: older } : {}),
      ...(this.named ? { named: this.named } : {}),
      ...(this.analyzedAt ? { analyzedAt: this.analyzedAt } : {}),
      totals: map.totals,
      mapping: map.mapping,
      byType: Object.fromEntries(Object.entries(map.byType).map(([id, c]) => [id, tuple(c)])),
      staleTypes: [...stale],
      staleFiles,
      notMeasured,
    };
    if (listed.length > 0) {
      const members: Record<string, CoverageTuple> = {};
      for (const id of listed) {
        const c = map.byMember[id];
        if (c) members[id] = tuple(c);
      }
      info.members = members;
    }
    this.options.log?.(`coverage: ${files.length} ${files.length === 1 ? "file" : "files"} read in ${Date.now() - t0} ms, ${map.mapping.mapped} of ${map.mapping.lines} lines on types (${coveragePercent(map.totals)} measured)`);
    this.publish(info);
    this.watch();
  }

  private none(no: number, reason: Refusal): void {
    if (no !== this.runNo) return;
    this.map = null;
    this.stale = new Set();
    this.read = [];
    this.publish({ state: "none", reason, files: [], ...(this.analyzedAt ? { analyzedAt: this.analyzedAt } : {}) });
    this.watch();
  }

  private fail(no: number, reason: Refusal, path?: string): void {
    if (no !== this.runNo) return;
    this.map = null;
    this.stale = new Set();
    this.read = [];
    const named = this.named;
    this.publish({ state: "failed", reason, message: refusalText(reason, path ?? named ?? ""), files: [], ...(named ? { named } : {}), ...(this.analyzedAt ? { analyzedAt: this.analyzedAt } : {}) });
    this.watch();
  }

  private publish(info: CoverageInfo | null): void {
    this.infoNow = info;
    this.onChange?.(info);
  }

  /** Checks the files read (or the one named) for a change every few seconds. */
  private watch(): void {
    this.stop();
    const ms = this.options.pollMs ?? 3000;
    if (ms <= 0 || this.closed) return;
    const seen = this.read.map((f) => `${f.mtimeMs}:${f.size}`).join("|");
    const paths = this.read.length > 0 ? this.read.map((f) => f.path) : this.named ? [this.named] : [];
    if (paths.length === 0) return;
    this.timer = setInterval(() => {
      void Promise.all(paths.map((p) => stat(p).then((s) => `${s.mtimeMs}:${s.size}`, () => "gone"))).then((now) => {
        if (this.closed || now.join("|") === seen) return;
        this.refresh();
      });
    }, ms);
    this.timer.unref();
  }

  private stop(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }

  close(): void {
    this.closed = true;
    this.stop();
  }

  /** The coverage of a type and its members for `details`; null without a coverage file. */
  detailsOf(model: Model, typeId: string): { coverage?: CoverageTuple; stale?: true; members: Map<string, CoverageTuple> } | null {
    const map = this.map;
    if (!map || this.current?.model !== model) return null;
    const members = new Map<string, CoverageTuple>();
    for (const m of model.members ?? []) {
      if (m.type !== typeId) continue;
      const c = map.byMember[m.id];
      if (c && c.lines > 0) members.set(m.id, tuple(c));
    }
    const c = map.byType[typeId];
    return { ...(c ? { coverage: tuple(c) } : {}), ...(this.stale.has(typeId) ? { stale: true as const } : {}), members };
  }

  /**
   * Source files were saved (the sources tracker heard it): checks again which types are possibly out of date, without
   * reading the coverage file again, and sends the coverage when that changed.
   */
  restale(): void {
    const map = this.map;
    const m = this.measured;
    const info = this.infoNow;
    if (!map || !m || !m.dir || !info || info.state !== "ready" || this.restaling) return;
    this.restaling = true;
    void staleOf(map, m.dir, m.at)
      .then(({ stale, staleFiles }) => {
        if (this.map !== map || this.infoNow !== info) return;
        if (staleFiles === info.staleFiles && stale.size === this.stale.size && [...stale].every((t) => this.stale.has(t))) return;
        this.stale = stale;
        this.publish({ ...info, staleTypes: [...stale], staleFiles });
      })
      .finally(() => (this.restaling = false));
  }

  /** The measured coverage of a member: its tuple, "absent" when the file lacks it, undefined without a file. */
  measuredOf(member: string): CoverageTuple | "absent" | undefined {
    if (!this.map || this.infoNow?.state !== "ready") return undefined;
    const c = this.map.byMember[member];
    return c ? tuple(c) : "absent";
  }

  /** What the tour "Where to repair first?" says of the coverage: the file and its age, or why none. */
  repairBasis(): RepairTourInput["coverage"] {
    const info = this.infoNow;
    if (!info || !this.map || info.state !== "ready") {
      if (info?.state === "pending") return { state: "pending", why: "the coverage file is still being read" };
      if (info?.state === "failed") return { state: "failed", why: (info.message ?? "the coverage file could not be read").replace(/\.$/, "") };
      return { state: "none", why: info?.reason === "no-solution" ? "the model was opened without its solution" : "no coverage file under the solution" };
    }
    const files = info.files;
    const at = Math.min(...files.map((f) => Date.parse(f.measuredAt)));
    const stale = info.staleTypes?.length ?? 0;
    return {
      state: "ready",
      file: files.length === 1 ? files[0]!.shown : `${files.length} files merged`,
      age: `measured ${ago(at)}`,
      ageDe: `gemessen ${agoDe(at)}`,
      ...(stale > 0 ? { staleTypes: stale } : {}),
    };
  }

  /** For `look` in the lens Health: what the coverage file says of the methods of the refactor list. */
  refactorLine(members: readonly string[]): string | null {
    const map = this.map;
    if (!map || members.length === 0) return null;
    let measured = 0;
    let none = 0;
    let high = 0;
    for (const id of members) {
      const c = map.byMember[id];
      if (!c || c.lines === 0) continue;
      measured++;
      if (c.covered === 0) none++;
      else if (c.covered / c.lines >= 0.8) high++;
    }
    if (measured === 0) return `Measured: none of the ${fmt(members.length)} methods of the refactor list is in the coverage file.`;
    return `Measured: ${fmt(measured)} of the ${fmt(members.length)} methods of the refactor list are in the coverage file; ${fmt(none)} never ran, ${fmt(high)} ran at 80 % or more (the window shows it beside each row; the order stays by complexity).`;
  }

  /** One line for `look`, and a line for the selection. */
  lookLines(label: (id: string) => string, select: readonly string[]): string[] {
    const info = this.infoNow;
    if (!info || !this.current) return [];
    const how = `name one with ${"codecivitas_open"} {"path": "<file>.cobertura.xml"}`;
    if (info.state === "pending") return ["Coverage: reading the coverage file."];
    if (info.state === "none") {
      if (info.reason === "no-solution") return [`Coverage: none (the model was opened without its solution); ${how}.`];
      return [`Coverage: no coverage file under the solution (CodeCivitas never runs tests; after dotnet test --collect:"XPlat Code Coverage" it finds the newest by itself); or ${how}.`];
    }
    if (info.state === "failed") return [`Coverage: ${info.message ?? info.reason ?? "failed"}; ${how}.`];
    const map = this.map!;
    const m = map.mapping;
    const files = info.files;
    const ages = `${files.length === 1 ? files[0]!.shown : `${files.length} files merged (newest ${files[0]!.shown})`}, measured ${ago(Math.min(...files.map((f) => Date.parse(f.measuredAt))))}${info.analyzedAt ? `, analysis ${ago(Date.parse(info.analyzedAt))}` : ""}`;
    const types = Object.values(map.byType).filter((c) => c.lines > 0);
    const zero = types.filter((c) => c.covered === 0).length;
    const lost = m.lines - m.mapped;
    const lines = [
      `Coverage (measured, beside the static test reach): ${coveragePercent(map.totals)} of ${fmt(map.totals.lines)} lines on ${fmt(types.length)} types, ${fmt(zero)} of them at 0 % (${ages}).` +
        (lost > 0 ? ` Not mapped: ${fmt(lost)} of ${fmt(m.lines)} lines (${unmappedParts(m).join(", ")}).` : ` All ${fmt(m.lines)} lines mapped.`) +
        ((info.notMeasured?.length ?? 0) > 0 ? ` Not in the file: ${fmt(info.notMeasured!.length)} types with code outside tests (not measured, which is not 0 %).` : "") +
        ((info.staleFiles ?? 0) > 0 ? ` Possibly out of date: ${fmt(info.staleFiles!)} source ${info.staleFiles === 1 ? "file was" : "files were"} saved after the measurement (${fmt(info.staleTypes?.length ?? 0)} types).` : "") +
        ` The window shows it in lens health, sight coverage; ${how} to use another file.`,
    ];
    for (const id of select.slice(0, 3)) {
      const c = map.byType[id] ?? map.byMember[id];
      if (c && c.lines > 0) lines.push(`${label(id)}: measured ${coveragePercent(c)} (${fmt(c.covered)} of ${fmt(c.lines)} lines${c.branches > 0 ? `, ${fmt(c.branchesCovered)} of ${fmt(c.branches)} branches` : ""})${this.stale.has(id) ? ", possibly out of date" : ""}.`);
      else if (c) lines.push(`${label(id)}: no measured line (no code the coverage file lists).`);
      else if (this.current.model.types.some((t) => t.id === id)) lines.push(`${label(id)}: not in the coverage file (not measured, which is not 0 %).`);
    }
    return lines;
  }
}

/** Possibly out of date: the types of the model's source files saved after the (oldest) measurement. Never a network path. */
async function staleOf(map: CoverageMap, dir: string | null, measured: number): Promise<{ stale: Set<string>; staleFiles: number }> {
  const stale = new Set<string>();
  let staleFiles = 0;
  if (!dir) return { stale, staleFiles };
  const root = resolve(dir) + sep;
  await Promise.all(
    Object.entries(map.files).map(async ([path, types]) => {
      const full = resolve(dir, path);
      if (isNetworkPath(full) || !full.startsWith(root)) return;
      try {
        if ((await stat(full)).mtimeMs > measured + 1000) {
          staleFiles++;
          for (const t of types) stale.add(t);
        }
      } catch {
        // Gone: the next analysis says so.
      }
    }),
  );
  return { stale, staleFiles };
}

/**
 * Types with code of their own that the report does not have: not in a test project, not generated, not an interface,
 * enum or delegate, with a method or a measured member. A report lists no file without code, so the rest is no gap.
 */
export function notMeasuredOf(model: Model, map: CoverageMap): string[] {
  const tests = new Set(model.projects.filter((p) => p.isTest).map((p) => p.id));
  const withCode = new Set<string>();
  for (const m of model.members ?? []) if (m.complexity !== undefined && m.loc > 0) withCode.add(m.type);
  return model.types
    .filter((t) => !map.byType[t.id] && !tests.has(t.project) && !t.generated && t.files.length > 0 && t.kind !== "interface" && t.kind !== "enum" && t.kind !== "delegate" && ((t.metrics.methods ?? 0) > 0 || withCode.has(t.id)))
    .map((t) => t.id);
}

function unmappedParts(m: CoverageMap["mapping"]): string[] {
  const out: string[] = [];
  if (m.unmatchedLines > 0) out.push(`${fmt(m.unmatchedLines)} in ${fmt(m.unmatchedFiles)} ${m.unmatchedFiles === 1 ? "file" : "files"} the model does not have${m.examples.length > 0 ? `, e.g. ${m.examples[0]}` : ""}`);
  if (m.generatedLines > 0) out.push(`${fmt(m.generatedLines)} in generated files`);
  if (m.topLevelLines > 0) out.push(`${fmt(m.topLevelLines)} of top-level statements without a type`);
  if (m.outside > 0) out.push(`${fmt(m.outside)} outside any type`);
  return out;
}

const fmt = (n: number) => n.toLocaleString("en-US");

function agoDe(ms: number): string {
  const s = Math.max(0, (Date.now() - ms) / 1000);
  if (s < 90) return "gerade eben";
  if (s < 5400) return `vor ${Math.round(s / 60)} min`;
  if (s < 129_600) return `vor ${Math.round(s / 3600)} h`;
  return `vor ${Math.round(s / 86_400)} Tagen`;
}

function ago(ms: number): string {
  const s = Math.max(0, (Date.now() - ms) / 1000);
  if (s < 90) return "just now";
  if (s < 5400) return `${Math.round(s / 60)} min ago`;
  if (s < 129_600) return `${Math.round(s / 3600)} h ago`;
  return `${Math.round(s / 86_400)} days ago`;
}

function fileInfo(f: Found, format: CoverageFormat, source: "named" | "found", dir: string | null): CoverageFileInfo {
  const rel = dir ? relative(dir, f.path) : "";
  const inside = dir !== null && rel !== "" && !rel.startsWith("..") && !isAbsolute(rel);
  return { path: f.path, shown: inside ? rel.replace(/\\/g, "/") : f.path, source, format, measuredAt: new Date(f.mtimeMs).toISOString(), size: f.size };
}

/** The sentence for a refusal or a failed reading. */
export function refusalText(reason: Refusal, path: string): string {
  const name = path ? basename(path) || path : "the file";
  switch (reason) {
    case "network-path":
      return "a network path is never read";
    case "not-xml":
      return `${name} is no .xml file`;
    case "not-found":
      return path && !isAbsolute(path) ? "give the absolute path of the file" : `${name} does not exist`;
    case "too-large":
      return `${name} is larger than ${Math.round(COVERAGE_BYTES_MAX / 1024 / 1024)} MB`;
    case "unreadable":
      return `${name} could not be read`;
    case "not-coverage":
      return `${name} is no Cobertura or OpenCover report`;
    case "malformed":
      return `${name} is broken (not well-formed XML)`;
    default:
      return reason;
  }
}
