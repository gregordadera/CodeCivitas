/**
 * The jump from the user's editor into the city (`codecivitas show src/Shop/Cart.cs:42`): the command line of a second
 * process names a file and a line, the CodeCivitas that shows the solution flies to the building that holds that line
 * and selects it. A jump is an action of the user, not a scene of the agent: the window applies it at once (never as a
 * suggestion), a playing tour pauses as it does when the user moves, and `look` names the selection as the user's,
 * with where in the editor it came from.
 *
 * The path comes from another process (`lock.ts`, the ask file), so it is checked here again: absolute, of bounded
 * length, without control characters, and inside the folder of the solution shown. A path outside it never selects
 * anything, whatever the model lists there.
 */

import { realpathSync } from "node:fs";
import { posix, win32 } from "node:path";
import { editorPlaceOf, mergeScene, PlaceIndex, type EditorPlaceHow, type Model, type Scene } from "@codecivitas/core";
import type { ViewHub } from "../hub.js";
import { WINDOW_START_MS } from "./common.js";
import type { ServerHost } from "./host.js";

/** The longest path a jump takes (Windows' long paths are 32 767 UTF-16 units; nobody's editor names more). */
export const JUMP_PATH_MAX = 4096;
/** The highest line a jump takes. */
export const JUMP_LINE_MAX = 10_000_000;
/** How long `look` names where the selection came from in the editor, while it is still selected. */
const JUMP_LOOK_MS = 30 * 60_000;

/** What a jump asks for: an absolute path and a line from 1 (absent: the file). */
export interface EditorJumpInput {
  path: string;
  line?: number;
}

/**
 * What became of a jump. `outside`: the file is not in the folder of the solution shown. `no-city`: no analysis is
 * shown yet. `unknown-file`: the analysis shown does not know the file (new since, not compiled, not C#). `no-type`:
 * the analysis read it, and it declares no type. `shown`: the building of `type`; `window` says what the window did
 * (`flown`: it flew there, `opening`: no window was open, it is shown once one connects).
 */
export type EditorJumpResult =
  | { status: "refused"; reason: string }
  | { status: "outside" }
  | { status: "no-city" }
  | { status: "unknown-file"; file: string }
  | { status: "no-type"; file: string }
  | {
      status: "shown";
      file: string;
      line?: number;
      typeId: string;
      type: string;
      member?: string;
      how: EditorPlaceHow;
      window: "flown" | "opening" | "timeout" | "rejected";
      durationMs?: number;
    };

/** The last jump, for `look`. */
export interface LastJump {
  at: number;
  file: string;
  line?: number;
  typeId: string;
  type: string;
  member?: string;
  how: EditorPlaceHow;
}

/**
 * The path of `file` relative to `folder` ("/"-separated), or null when it does not lie inside it (another folder, another
 * drive, the folder itself). On Windows without regard to case and with either separator, as its file system does.
 */
export function pathInside(folder: string, file: string, platform: string = process.platform): string | null {
  const p = platform === "win32" ? win32 : posix;
  if (!p.isAbsolute(folder) || !p.isAbsolute(file)) return null;
  const rel = p.relative(p.resolve(folder), p.resolve(file));
  if (rel === "" || rel === ".." || rel.startsWith(`..${p.sep}`) || p.isAbsolute(rel)) return null;
  // A drive-relative or stream name ("C:x", "file.cs:stream") never comes out of `relative` for two absolute paths;
  // checked anyway, as the path came from another process.
  if (rel.includes(":")) return null;
  return rel.split(p.sep).join("/");
}

/** Why a path from another process is not taken, or null when it is. */
export function jumpInputProblem(input: { path?: unknown; line?: unknown }, platform: string = process.platform): string | null {
  const { path, line } = input;
  if (typeof path !== "string" || path.length === 0) return "no path";
  if (path.length > JUMP_PATH_MAX) return "the path is too long";
  // eslint-disable-next-line no-control-regex
  if (/[\u0000-\u001f\u007f-\u009f\u2028\u2029]/.test(path)) return "the path holds control characters";
  if (!(platform === "win32" ? win32 : posix).isAbsolute(path)) return "the path is not absolute";
  if (line !== undefined && (typeof line !== "number" || !Number.isInteger(line) || line < 1 || line > JUMP_LINE_MAX)) return "the line is not a line number";
  return null;
}

/** What this part reads and calls of the server and its other parts (`host.ts`). */
export type EditorJumpHost = Pick<ServerHost, "solution" | "tours">;

export class EditorJumpDesk {
  /** The last jump that selected a building. */
  last: LastJump | null = null;
  /** A jump waiting for a window to connect; a newer jump replaces it. */
  private waitingNo = 0;
  /** The place index of the model shown, built at the first jump into it. */
  private indexOf = new WeakMap<Model, { places: PlaceIndex; members: Map<string, { name: string; kind: string }>; names: Map<string, string> }>();

  constructor(
    private readonly host: EditorJumpHost,
    private readonly hub: ViewHub,
    private readonly platform: string = process.platform,
  ) {}

  /** The folder of the solution shown, as opened and as its real path (a link, another spelling of the drive). */
  private folders(): string[] {
    const dir = this.host.solution?.dir ?? this.hub.modelStore?.solutionDir ?? null;
    if (!dir) return [];
    const out = [dir];
    try {
      const real = realpathSync.native(dir);
      if (real !== dir) out.push(real);
    } catch {
      // A folder that is gone keeps its spelling.
    }
    return out;
  }

  /** Whether a file lies in the folder of the solution shown: its relative path, or null. */
  relativeOf(path: string): string | null {
    for (const folder of this.folders()) {
      const rel = pathInside(folder, path, this.platform);
      if (rel !== null) return rel;
    }
    return null;
  }

  /** Flies to the building at a place of the editor and selects it (see the head of the file). */
  async jump(input: EditorJumpInput): Promise<EditorJumpResult> {
    const problem = jumpInputProblem(input, this.platform);
    if (problem) return { status: "refused", reason: problem };
    const rel = this.relativeOf(input.path);
    if (rel === null) return { status: "outside" };
    const store = this.hub.modelStore;
    if (!store) return { status: "no-city" };
    const model = store.model;
    let cached = this.indexOf.get(model);
    if (!cached) {
      const members = new Map<string, { name: string; kind: string }>();
      for (const m of model.members ?? []) members.set(m.id, { name: m.name, kind: m.kind });
      // The qualified name, as the agent's tools take it and as the user reads it unambiguously.
      const names = new Map(model.types.map((t) => [t.id, t.qualifiedName] as const));
      cached = { places: new PlaceIndex(model), members, names };
      this.indexOf.set(model, cached);
    }
    const answer = editorPlaceOf(model, { path: rel, ...(input.line !== undefined ? { line: input.line } : {}) }, cached.places);
    if (answer.state === "unknownFile") return { status: "unknown-file", file: rel };
    if (answer.state === "noTypes") return { status: "no-type", file: answer.file };
    // The building must stand in the city (a type the city leaves out cannot be flown to).
    if (!store.nodeOf.has(answer.typeId)) return { status: "unknown-file", file: answer.file };
    const member = answer.memberId !== undefined ? cached.members.get(answer.memberId) : undefined;
    const jump: LastJump = {
      at: Date.now(),
      file: answer.file,
      ...(input.line !== undefined ? { line: input.line } : {}),
      typeId: answer.typeId,
      type: cached.names.get(answer.typeId) ?? store.label(answer.typeId),
      ...(member ? { member: member.name } : {}),
      how: answer.how,
    };
    this.last = jump;
    // The user moved: a tour that plays pauses, as when they move in the window.
    this.host.tours.userJumped();
    const scene: Scene = { select: [answer.typeId], camera: { frame: [answer.typeId] } };
    const shown = { status: "shown" as const, file: jump.file, ...(jump.line !== undefined ? { line: jump.line } : {}), typeId: jump.typeId, type: jump.type, ...(jump.member !== undefined ? { member: jump.member } : {}), how: jump.how };
    const no = ++this.waitingNo;
    if (!this.hub.lead) {
      // No window: shown once one connects (the caller opens it), unless a newer jump came meanwhile. A window that
      // comes later than that still starts with the selection: it is the scene the server holds.
      this.hub.scene = mergeScene(this.hub.scene, scene);
      void this.hub.waitForView(WINDOW_START_MS).then((came) => {
        if (came && no === this.waitingNo) void this.hub.show(scene, "tour");
      });
      return { ...shown, window: "opening" };
    }
    // Origin "tour": a scene the user started. The window applies it at once and flies, never as the agent's suggestion.
    const outcome = await this.hub.show(scene, "tour");
    if (outcome.kind === "ack") {
      if (outcome.report.status === "applied") return { ...shown, window: "flown", durationMs: outcome.report.durationMs };
      return { ...shown, window: "rejected" };
    }
    if (outcome.kind === "no-view") return { ...shown, window: "opening" };
    return { ...shown, window: "timeout" };
  }

  /** The line `look` adds to the selection while the building of the last jump is selected. */
  lookLine(select: readonly string[], now = Date.now()): string | null {
    const j = this.last;
    if (!j || now - j.at > JUMP_LOOK_MS || !select.includes(j.typeId)) return null;
    const ago = Math.max(0, Math.round((now - j.at) / 1000));
    const where = `${j.file}${j.line !== undefined ? `:${j.line}` : ""}`;
    const what = j.member !== undefined ? `${j.type}.${j.member}` : j.type;
    const how = j.how === "nearest" ? " (the line lies outside every type; the nearest type of the file)" : j.how === "file" ? " (the file's first type)" : "";
    return `The user selected ${j.type} from their editor ${ago}s ago (codecivitas show): ${where}, in ${what}${how}.`;
  }
}
