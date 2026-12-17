/**
 * The city plans of the model files: kept per file for this run, read from and written to the home (`plans.ts`)
 * without blocking, with what another CodeCivitas on the same home wrote meanwhile, and the backup of the plan
 * before a resurvey. A part of its own because every layout reads its plan here and every part that moves buildings
 * keeps the plan here, and because what it does with files can be read and tested without the rest of the server.
 */

import { existsSync, readFileSync } from "node:fs";
import { open, readFile } from "node:fs/promises";
import { basename } from "node:path";
import { outdatedPlan, type CityPlan } from "@codecivitas/core";
import { jsonSteps } from "../model-text.js";
import { adoptLegacyPlan, isPlan, ofPlanKey, planPathFor, readPlan, samePlan, writePlan, writePlanText, type OldRulesPlan } from "../plans.js";
import { fileStamp } from "../home-file.js";
import { backupPathsFor, copyPlanToBackup, planHash, readMeta, writeBackupPlan } from "../resurvey.js";
import { nextTurn, runSteps, StepsStopped } from "../slices.js";
import type { Resurveyed } from "./common.js";
import type { ServerOptions } from "./options.js";
import type { ServerHost } from "./host.js";

/** What this part reads and calls of the server and its other parts (`host.ts`). */
export type PlanKeeperHost = Pick<ServerHost, "closed" | "home" | "resurveying"> & Partial<Pick<ServerHost, "relaidByNewRules">>;

/**
 * The model paths of the plan keeper are plan keys (`planKey` in `plans.ts`): the server passes the key of the state of
 * folding shown (`fold-setting.ts`), so a folded city continues a plan of its own.
 */
export class PlanKeeper {
  constructor(private readonly host: PlanKeeperHost, private readonly options: ServerOptions) {}

  /**
   * City plan of the last layout per model file. A reload of the same file continues that plan, so the city does
   * not rearrange itself when the model changes; the plan is also written to disk (`plans.ts`), so the next start
   * of the server continues it too.
   */
  readonly plans = new Map<string, CityPlan | null>();
  /** Plan files being written without blocking (`writePlanLater`), and the plan to write next. */
  private readonly planWrites = new Map<string, { next: { plan: CityPlan; text: Uint8Array | null } | null; done: Promise<void> }>();
  /** The last resurvey per model file while it can be undone: the plan it made is still the plan. */
  readonly resurveys = new Map<string, Resurveyed>();
  /** The plan each plan file holds as far as this run knows (read or written), so a backup can copy the file. */
  private readonly diskPlans = new Map<string, CityPlan>();
  /** The stamp of each plan file as this run last read or wrote it (`fileStamp`), to see what another CodeCivitas wrote. */
  private readonly planStamps = new Map<string, string | null>();
  /** The reads of `readAhead` under way, per model file, and whether this run had a plan of it when each began. */
  private readonly aheadReads = new Map<string, { done: Promise<void>; known: boolean }>();
  /** Every read of `readAhead` under way, also one a later call no longer shares (`plansWritten` waits for them). */
  private readonly readsRunning = new Set<Promise<void>>();
  /**
   * The plan files `readAhead` holds open now, and how many times. On Windows a file cannot be replaced while it is
   * open, and the read needs this thread to go on, so `keepPlan` writes such a file without blocking (`writePlanLater`).
   */
  private readonly openReads = new Map<string, number>();

  /** The plan for a model file: from this run, else from disk, else none (the layout starts fresh). */
  planFor(modelPath: string): CityPlan | null {
    if (this.plans.has(modelPath)) this.planFromOther(modelPath);
    else {
      const file = planPathFor(this.host.home, modelPath);
      // A plan of the earlier naming (named after where the home stood) is taken over once.
      if (!existsSync(file)) adoptLegacyPlan(this.host.home, modelPath, this.options.log);
      const stamp = fileStamp(file);
      this.takeFirst(modelPath, file, stamp, readPlan(file));
    }
    return this.plans.get(modelPath) ?? null;
  }

  /**
   * The plan of the plan file, read for the first time in this run (`planFor`, `readAhead`), as of the stamp it had.
   * `bytes`: the file as read for it, when there is one.
   */
  private takeFirst(modelPath: string, file: string, stamp: string | null, plan: CityPlan | null, bytes?: Uint8Array): void {
    this.planStamps.set(file, stamp);
    this.plans.set(modelPath, plan);
    if (plan) {
      this.diskPlans.set(file, plan);
      this.resumeResurvey(modelPath, file, plan, bytes);
    }
  }

  /**
   * Reads the plan file `planFor` would read for a model file now, without blocking: read asynchronously and parsed in
   * short turns (the plan of 100,000 types is 10 MB, some 40 ms in one block). The caller calls `planFor` after it as
   * before, which then finds the plan in this run. What was read is taken only when it is still what `planFor` would
   * take: the file is as it was when the read began, and this run has no plan of that file yet (none was kept
   * meanwhile, by a layout shown or a resurvey), or, for a file another CodeCivitas wrote, still the one it had then.
   * Else, and when the file cannot be read, nothing is taken, and `planFor` reads as it always did. Two calls for one
   * model file share one read, unless this run took a plan of it since the first began (that read is refused).
   */
  readAhead(modelPath: string): Promise<void> {
    const known = this.plans.has(modelPath);
    const running = this.aheadReads.get(modelPath);
    if (running && running.known === known) return running.done;
    const entry = { known, done: Promise.resolve() };
    entry.done = this.readAheadOnce(modelPath)
      .catch(() => {})
      .finally(() => {
        if (this.aheadReads.get(modelPath) === entry) this.aheadReads.delete(modelPath);
        this.readsRunning.delete(entry.done);
      });
    this.aheadReads.set(modelPath, entry);
    this.readsRunning.add(entry.done);
    return entry.done;
  }

  private async readAheadOnce(modelPath: string): Promise<void> {
    const file = planPathFor(this.host.home, modelPath);
    const known = this.plans.has(modelPath);
    const before = this.plans.get(modelPath);
    // Nothing to read: a plan of this run nobody else wrote since, or no plan file (one of the earlier naming is
    // taken over by `planFor`, once).
    const stamp = known ? this.otherStamp(modelPath, file) : existsSync(file) ? fileStamp(file) : null;
    if (stamp === null) return;
    const { plan, bytes } = await this.readPlanInTurns(file);
    if (this.host.closed || fileStamp(file) !== stamp) return;
    if (!known) {
      if (!this.plans.has(modelPath)) this.takeFirst(modelPath, file, stamp, plan, bytes);
    } else if (this.plans.get(modelPath) === before && this.otherStamp(modelPath, file) === stamp) this.takeOther(modelPath, file, stamp, plan);
  }

  /**
   * `readPlan` without blocking, with the bytes read: `plan` null when the file holds no plan; throws when it cannot be
   * read or this run closed.
   */
  private async readPlanInTurns(file: string): Promise<{ plan: CityPlan | null; bytes: Buffer }> {
    this.openReads.set(file, (this.openReads.get(file) ?? 0) + 1);
    let bytes: Buffer;
    try {
      bytes = await readWhole(file);
    } finally {
      const n = this.openReads.get(file)! - 1;
      if (n > 0) this.openReads.set(file, n);
      else this.openReads.delete(file);
    }
    let value: unknown;
    try {
      value = await runSteps(jsonSteps(bytes), () => !this.host.closed);
    } catch (e) {
      if (e instanceof StepsStopped) throw e;
      return { plan: null, bytes };
    }
    // Checked in a turn of its own (some 8 ms at 100,000 types).
    await nextTurn();
    const plan = typeof value === "object" && value !== null && isPlan(value as Partial<CityPlan>) ? (value as CityPlan) : null;
    return { plan, bytes };
  }

  /**
   * Two CodeCivitas on one home (a window started from the command line beside the agent's MCP server): a plan the
   * other one wrote since this run last read or wrote the file is the basis of the next layout here, so
   * what was moved there is continued, not undone. Not while a resurvey of that file runs here or a plan of it is being
   * written. Two plans are not merged: each is a whole layout, and the later one is the newer intent.
   */
  private planFromOther(modelPath: string): void {
    const file = planPathFor(this.host.home, modelPath);
    const stamp = this.otherStamp(modelPath, file);
    if (stamp !== null) this.takeOther(modelPath, file, stamp, readPlan(file));
  }

  /** The stamp of a plan file another CodeCivitas wrote since this run last read or wrote it, when `planFromOther` reads it; else null. */
  private otherStamp(modelPath: string, file: string): string | null {
    if (!this.planStamps.has(file) || this.planWrites.has(file) || this.host.resurveying?.path === ofPlanKey(modelPath).modelPath) return null;
    const stamp = fileStamp(file);
    return stamp === null || stamp === this.planStamps.get(file) ? null : stamp;
  }

  /** The plan of a file another CodeCivitas wrote, as of the stamp it had; a file that holds no plan is passed over. */
  private takeOther(modelPath: string, file: string, stamp: string, plan: CityPlan | null): void {
    this.planStamps.set(file, stamp);
    if (!plan) return;
    this.plans.set(modelPath, plan);
    this.diskPlans.set(file, plan);
    this.options.log?.(`city plan: another CodeCivitas wrote ${basename(file)}; the next layout continues from it`);
  }

  /** Before a plan is written: one another CodeCivitas wrote meanwhile is replaced, and the log says so. */
  private noteOtherPlan(file: string): void {
    const known = this.planStamps.get(file);
    if (known === undefined) return;
    const stamp = fileStamp(file);
    if (stamp !== null && stamp !== known) this.options.log?.(`city plan: another CodeCivitas wrote ${basename(file)} during this layout; this layout replaces it`);
  }

  /** Keeps the plan of a layout; writes it only when it changed. A plan that cannot be written lasts for this run. */
  keepPlan(modelPath: string, plan: CityPlan, text: Uint8Array | null = null): void {
    const before = this.plans.get(modelPath);
    this.plans.set(modelPath, plan);
    // The undo of a resurvey lapses once the plan is another than the one it made; its backup stays.
    const last = this.resurveys.get(modelPath);
    if (last && plan !== last.after && !samePlan(plan, last.after)) this.resurveys.delete(modelPath);
    if (before === plan) return;
    const file = planPathFor(this.host.home, modelPath);
    // The text of a plan the model worker laid out is written without blocking, and so is every plan of that file while
    // one is written, so that they reach the file in their order.
    if (text || this.planWrites.has(file)) return this.writePlanLater(modelPath, file, plan, text);
    // Compared without serializing (L: 44 → 6 ms); the plan is serialized once, and only when it is written.
    if (before && samePlan(before, plan)) {
      if (this.diskPlans.get(file) === before) this.diskPlans.set(file, plan);
      return;
    }
    // While `readAhead` reads the file, without blocking too.
    if (this.openReads.has(file)) return this.writePlanLater(modelPath, file, plan, null);
    try {
      this.noteOtherPlan(file);
      const was = this.diskPlans.get(file);
      const kept = writePlan(file, plan);
      this.planStamps.set(file, fileStamp(file));
      this.diskPlans.set(file, plan);
      if (kept) this.keptOldRules(modelPath, kept, was);
    } catch (e) {
      this.diskPlans.delete(file);
      this.options.log?.(`could not keep the city plan: ${(e as Error).message}`);
    }
  }

  /** Writes plans of one file one after the other without blocking; of those that wait, only the last is written. */
  private writePlanLater(modelPath: string, file: string, plan: CityPlan, text: Uint8Array | null): void {
    const waiting = this.planWrites.get(file);
    if (waiting) {
      waiting.next = { plan, text };
      return;
    }
    const entry: { next: { plan: CityPlan; text: Uint8Array | null } | null; done: Promise<void> } = { next: { plan, text }, done: Promise.resolve() };
    this.planWrites.set(file, entry);
    entry.done = (async () => {
      while (entry.next) {
        const n = entry.next;
        entry.next = null;
        try {
          this.noteOtherPlan(file);
          const was = this.diskPlans.get(file);
          const kept = await writePlanText(file, n.text ?? new TextEncoder().encode(JSON.stringify(n.plan)));
          this.planStamps.set(file, fileStamp(file));
          this.diskPlans.set(file, n.plan);
          if (kept) this.keptOldRules(modelPath, kept, was);
        } catch (e) {
          this.diskPlans.delete(file);
          this.options.log?.(`could not keep the city plan: ${(e as Error).message}`);
        }
      }
      this.planWrites.delete(file);
    })();
  }

  /**
   * The plan file held a plan of other layout rules (an older or newer CodeCivitas) and was copied before the plan of
   * this layout replaced it (`keepOldRulesPlan`): the log and the server hear of it, so the window and `look` say once
   * that the city was laid out anew and where the old plan lies. `was`: the plan this run read from the file; the layout
   * carried the arrangement of its buildings when it was a plan of other rules (`outdatedPlan`).
   */
  private keptOldRules(modelPath: string, kept: OldRulesPlan, was: CityPlan | undefined): void {
    const rules = kept.metric !== undefined ? `metric ${kept.metric}` : kept.schema !== undefined ? `schema ${kept.schema}` : "no plan of this version";
    this.options.log?.(`city plan: the plan file held a plan of other layout rules (${rules}); the city was laid out anew, the old plan is kept as ${basename(kept.path)}`);
    this.host.relaidByNewRules?.(ofPlanKey(modelPath).modelPath, kept, outdatedPlan(was) !== null);
  }

  /** Waits until every plan kept is in its file and no plan file is read ahead any more (tests, `close`). */
  async plansWritten(): Promise<void> {
    while (this.planWrites.size > 0 || this.readsRunning.size > 0) {
      await Promise.all([...[...this.planWrites.values()].map((w) => w.done), ...this.readsRunning]);
    }
  }
  /**
   * Writes the plan before a resurvey beside its backup (`finishResurvey` puts it in place when something moved): a copy
   * of the plan file once it holds that plan, else its text.
   */
  async backupPlan(path: string, plan: CityPlan): Promise<void> {
    const file = planPathFor(this.host.home, path);
    while (this.planWrites.has(file)) await this.planWrites.get(file)!.done;
    if (this.diskPlans.get(file) === plan && existsSync(file)) await copyPlanToBackup(file);
    else writeBackupPlan(file, JSON.stringify(plan));
  }

  /** The plan in the backup of a plan file, read in short turns (it is a plan file of the whole city); null when it is none. */
  async readBackupPlan(file: string): Promise<CityPlan | null> {
    try {
      const bytes = await readFile(backupPathsFor(file).plan);
      const value = (await runSteps(jsonSteps(bytes), () => !this.host.closed)) as Partial<CityPlan>;
      return isPlan(value) ? value : null;
    } catch {
      return null;
    }
  }

  /**
   * After a restart: the last resurvey of a plan file can still be undone when its backup is there and the plan file
   * holds the plan it made (its SHA-256 in the meta file).
   */
  private resumeResurvey(path: string, file: string, plan: CityPlan, bytes?: Uint8Array): void {
    const meta = readMeta(file);
    if (!meta || !existsSync(backupPathsFor(file).plan)) return;
    try {
      if (planHash(bytes ?? readFileSync(file)) !== meta.after) return;
    } catch {
      return;
    }
    this.resurveys.set(path, { before: null, after: plan, info: meta.resurvey });
  }
}

/**
 * A whole file in one read: opened, its size asked, read, closed. `readFile` reads in pieces of 512 KB, each of which
 * waits for this thread, so the file stayed open (and could not be replaced on Windows) for as long as the thread was
 * busy elsewhere.
 */
async function readWhole(file: string): Promise<Buffer> {
  const handle = await open(file, "r");
  try {
    const stat = await handle.stat();
    // As `readFile`: what is not a file (a folder) cannot be read.
    if (!stat.isFile()) throw new Error(`not a file: ${file}`);
    const size = stat.size;
    const bytes = Buffer.allocUnsafe(size);
    let at = 0;
    while (at < size) {
      const { bytesRead } = await handle.read(bytes, at, size - at, at);
      if (bytesRead === 0) break;
      at += bytesRead;
    }
    // A file changed meanwhile has another stamp, and what was read is not taken.
    return at < size ? bytes.subarray(0, at) : bytes;
  } finally {
    await handle.close();
  }
}
