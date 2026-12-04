/**
 * Packages and references beside the solution, read from the project files: what a provider that
 * evaluates the build (AICB) delivers exactly, CodeCivitas approximates here, without MSBuild, without `dotnet`
 * and without the network. Both fill the same fields of the model (`Project.packages`, `outsideProjects`,
 * `unresolved`, `analyses.references`); what the provider delivers comes first.
 *
 * What is read, per project of the model:
 * - the nearest `Directory.Build.props`, `Directory.Packages.props` and `Directory.Build.targets` on the way up from
 *   the project to the repository root (the nearest folder above the solution with a `.git`; the solution directory
 *   when there is none), the project file itself and a `packages.config` beside it, in the order MSBuild imports them;
 * - plain `<Import>`s (a relative path, or `$([MSBuild]::GetPathOfFileAbove('name', …))`) inside the repository root;
 * - unconditional properties, to expand `$(Name)` in versions and paths;
 * - `PackageReference` (`Include`, `Update`, `Remove`; `Version` and `VersionOverride` as attribute or child),
 *   `PackageVersion` and `GlobalPackageReference` (central package management), `ProjectReference`, and
 *   `Reference` with a `HintPath`.
 *
 * Conditions are not evaluated. An item under a condition is kept and marked `conditional`; a conditional central
 * version is used only when there is no unconditional one; conditional properties and imports are left out. Project
 * files that are not part of the solution and assemblies named by a `HintPath` are never opened: only whether the
 * file exists is checked, wherever it lies. Nothing above the repository root is read.
 *
 * The logic is pure; the file access is the `SolutionFiles` interface (`diskFiles` for the real solution directory,
 * with the same check against leaving it as for source text, the repository root as the limit).
 */

import { readFileSync, realpathSync, statSync } from "node:fs";
import { dirname, isAbsolute, join as joinPath, relative, resolve, sep } from "node:path";
import {
  keepDocRefs,
  type Model,
  type OutsideProject,
  type PackageUse,
  type Project,
  type ReferencesAnalysis,
  type UnresolvedReference,
} from "@codecivitas/core";
import { decodeXmlBytes, parseXml, XmlError, type XmlElement } from "./xml.js";

/**
 * Read access to the solution directory and the repository root above it. Paths are relative to the solution
 * directory, forward slashes; they start with "../" only for files above it, up to `root`.
 */
export interface SolutionFiles {
  /**
   * The repository root relative to the solution directory: "" when it is the solution directory itself (or there is
   * none), "../.." when it lies two folders above. Shared build files are read up to there, never above it.
   */
  readonly root: string;
  /** Text of a file; `null` when it does not exist, is too large, cannot be read or lies above `root`. */
  read(path: string): string | null;
  /** `file` when a file exists there, `missing` when not, `outside` when it lies, or resolves (a link), above `root`. */
  stat(path: string): "file" | "missing" | "outside";
  /**
   * Whether a file exists, without opening it: a path relative to the solution directory (any number of "../") or an
   * absolute one (another drive). `unknown` when the test itself failed.
   */
  exists(path: string): "file" | "missing" | "unknown";
  /** An absolute path relative to the solution directory (may start with "../"), or null when there is none (another drive). */
  relative(absolute: string): string | null;
}

export type NotReadReason = "missing" | "broken" | "outside";

export interface ProjectFilesReport {
  /** Projects of the model, and how many of their project files were read. */
  projects: number;
  read: number;
  notRead: { project: string; name: string; reason: NotReadReason; detail?: string }[];
  /** Files read (project files, props, targets, packages.config), each counted once. */
  files: number;
  /** How many of them lie above the solution directory (shared build files up to the repository root). */
  filesAbove: number;
  /** Up to where shared build files were read, relative to the solution directory: "" (the solution directory itself) or "../..". */
  root: string;
  /** Shared files (props, targets, imports) that are not well formed and were left out. */
  brokenImports: string[];
  /** Distinct packages over all projects. */
  packages: number;
  outsideProjects: number;
  unresolved: number;
  conditional: number;
  notChecked: number;
  ms: number;
}

export interface ProjectReferences {
  packages: PackageUse[];
  outsideProjects: OutsideProject[];
  unresolved: UnresolvedReference[];
}

export const PROJECT_FILES = "projectFiles";

/** The known limits of reading the project files; `root` is the repository root relative to the solution directory. */
export function projectFilesLimits(root: string): string[] {
  return [
    "Read from the project files without MSBuild: conditions, targets and SDK imports are not evaluated, versions stay as written.",
    root === ""
      ? "Shared build files (Directory.Build.props, Directory.Packages.props, Directory.Build.targets) are read inside the solution directory only: no repository root (.git) was found above it."
      : `Shared build files (Directory.Build.props, Directory.Packages.props, Directory.Build.targets) and their imports are read up to the repository root ${root}, nothing above it.`,
    "Project files outside the solution and assemblies named by a HintPath are never opened; only whether the file exists is checked.",
    "Only direct references are listed, no transitive packages.",
  ];
}

/**
 * Does the model already carry references from its provider? Then CodeCivitas leaves them as they are. A provider that
 * could read the references of no project (AICB reads the restore output: a solution never restored lists every project
 * in `notRead`) says nothing about them; then CodeCivitas reads the project files as for a model without them.
 */
export function hasProviderReferences(model: Model): boolean {
  if (model.projects.some((p) => p.packages || p.outsideProjects || p.unresolved)) return true;
  const analysis = model.analyses?.references;
  if (analysis === undefined) return false;
  const notRead = new Set(Array.isArray(analysis.notRead) ? analysis.notRead : []);
  return !(model.projects.length > 0 && model.projects.every((p) => notRead.has(p.id)));
}

/**
 * The model with the references read from the project files, unless the provider already gave them (then the
 * model is returned as it is and the report is null) or no project file could be read (the model stays as it is,
 * the report says why). Projects get only the fields that are not empty.
 */
export function withProjectFiles(model: Model, files: SolutionFiles): { model: Model; report: ProjectFilesReport | null } {
  if (hasProviderReferences(model)) return { model, report: null };
  const { references, analysis, report } = readProjectFiles(model, files);
  // Not one project file could be read (a model without its sources): that says nothing about packages.
  if (report.read === 0) return { model, report };
  const projects = model.projects.map((p): Project => {
    const r = references.get(p.id);
    if (!r) return p;
    const out: Project = { ...p };
    if (r.packages.length > 0) out.packages = r.packages;
    if (r.outsideProjects.length > 0) out.outsideProjects = r.outsideProjects;
    if (r.unresolved.length > 0) out.unresolved = r.unresolved;
    return out;
  });
  return { model: withReferences(model, projects, analysis), report };
}

/**
 * The model with the projects and the analysis of references that `withProjectFiles` made for it, as it makes it: also
 * for the copy of the model the main thread reads while the model worker read the project files.
 */
export function withReferences(model: Model, projects: Project[], analysis: ReferencesAnalysis): Model {
  return keepDocRefs(model, { ...model, projects, analyses: { ...model.analyses, references: analysis } });
}

/** Reads the project file of every project of the model. */
export function readProjectFiles(
  model: Model,
  files: SolutionFiles,
  clock: () => number = () => performance.now(),
): { references: Map<string, ProjectReferences>; analysis: ReferencesAnalysis; report: ProjectFilesReport } {
  const started = clock();
  const root = normalizePath(files.root);
  const reader = new Reader(files, root, new Set(model.projects.map((p) => pathKey(normalizePath(p.path)))));
  const references = new Map<string, ProjectReferences>();
  const notRead: ProjectFilesReport["notRead"] = [];
  const packageNames = new Set<string>();
  let outside = 0;
  let unresolved = 0;
  for (const p of model.projects) {
    const r = reader.project(p.path);
    if ("reason" in r) {
      notRead.push({ project: p.id, name: p.name, reason: r.reason, ...(r.detail ? { detail: r.detail } : {}) });
      continue;
    }
    references.set(p.id, r);
    for (const k of r.packages) packageNames.add(k.name.toLowerCase());
    outside += r.outsideProjects.length;
    unresolved += r.unresolved.length;
  }
  const analysis: ReferencesAnalysis = { version: 1, source: "rule", by: PROJECT_FILES, limits: projectFilesLimits(root) };
  if (notRead.length > 0) analysis.notRead = notRead.map((n) => n.project);
  if (reader.conditional > 0) analysis.conditional = reader.conditional;
  if (reader.notChecked > 0) analysis.notChecked = reader.notChecked;
  const report: ProjectFilesReport = {
    projects: model.projects.length,
    read: references.size,
    notRead,
    files: reader.filesRead,
    filesAbove: reader.filesAbove,
    root,
    brokenImports: [...reader.brokenImports],
    packages: packageNames.size,
    outsideProjects: outside,
    unresolved,
    conditional: reader.conditional,
    notChecked: reader.notChecked,
    ms: Math.round((clock() - started) * 10) / 10,
  };
  return { references, analysis, report };
}

// --- paths ---------------------------------------------------------------------------------------

/** Stands for the solution directory inside expanded paths, so `$(MSBuildThisFileDirectory)..\x` stays relative to it. */
const ROOT = "\u0001/";
const ABSOLUTE = /^([a-zA-Z]:\/|\/)/;

/** Forward slashes, "." and ".." folded; a path above the solution directory keeps its leading "../". */
export function normalizePath(path: string): string {
  const out: string[] = [];
  for (const part of path.replaceAll("\\", "/").split("/")) {
    if (part === "" || part === ".") continue;
    if (part === ".." && out.length > 0 && out[out.length - 1] !== "..") out.pop();
    else out.push(part);
  }
  return out.join("/");
}

const isOutside = (path: string) => path === ".." || path.startsWith("../");
/** How many folders a normalized path climbs above the solution directory ("../../x" climbs 2). */
const climbs = (path: string) => {
  let n = 0;
  for (const part of path.split("/")) {
    if (part !== "..") break;
    n++;
  }
  return n;
};
/** Project paths are compared without regard to case: MSBuild on Windows does, and so do the solution files. */
const pathKey = (path: string) => path.toLowerCase();
const dirOf = (path: string) => (path.includes("/") ? path.slice(0, path.lastIndexOf("/")) : "");
/** The folder above a normalized folder; above the solution directory that is "..", "../.." and so on. */
const parentDir = (dir: string) => (dir === "" ? ".." : climbs(dir) === dir.split("/").length ? `${dir}/..` : dirOf(dir));
const baseName = (path: string) => path.slice(path.lastIndexOf("/") + 1);
const join = (dir: string, path: string) => normalizePath(dir === "" ? path : `${dir}/${path}`);

// --- reading -------------------------------------------------------------------------------------

interface PackageItem {
  name: string;
  version?: string;
  override?: string;
  via?: string;
  conditional: boolean;
}

interface PathItem {
  include: string;
  /** Directory the item's relative path refers to: the project's, not that of the file it stands in. */
  hint?: string;
  conditional: boolean;
}

interface Evaluation {
  projectDir: string;
  props: Map<string, string>;
  packages: PackageItem[];
  central: Map<string, { version: string; via: string; conditional: boolean }>;
  global: PackageItem[];
  projectRefs: PathItem[];
  references: PathItem[];
  /** Files already imported for this project, against cycles. */
  imported: Set<string>;
}

type Parsed = XmlElement | "missing" | "broken" | "outside";

class Reader {
  /** Elements under a condition, each counted once even when a shared file serves many projects. */
  private readonly conditionalElements = new Set<XmlElement>();
  notChecked = 0;
  readonly brokenImports = new Set<string>();
  private readonly cache = new Map<string, Parsed>();
  private readonly nearest = new Map<string, string | null>();
  private brokenDetail = "";

  private readonly rootClimbs: number;

  constructor(
    private readonly files: SolutionFiles,
    /** The repository root relative to the solution directory, normalized ("" or "../.."). */
    private readonly root: string,
    private readonly solutionProjects: Set<string>,
  ) {
    this.rootClimbs = climbs(root);
  }

  get conditional(): number {
    return this.conditionalElements.size;
  }

  get filesRead(): number {
    let n = 0;
    for (const v of this.cache.values()) if (typeof v !== "string" || v === "broken") n++;
    return n;
  }

  get filesAbove(): number {
    let n = 0;
    for (const [k, v] of this.cache) if ((typeof v !== "string" || v === "broken") && isOutside(k)) n++;
    return n;
  }

  /** Shared build files are read inside the repository root, never above it. */
  private withinRoot(path: string): boolean {
    return climbs(path) <= this.rootClimbs;
  }

  project(rawPath: string): ProjectReferences | { reason: NotReadReason; detail?: string } {
    const path = this.toRelative(rawPath);
    if (path === null || isOutside(path)) return { reason: "outside" };
    const root = this.parse(path);
    if (root === "broken") return { reason: "broken", detail: this.brokenDetail };
    if (root === "missing" || root === "outside") return { reason: root };

    const projectDir = dirOf(path);
    const ev: Evaluation = {
      projectDir,
      props: new Map([
        ["msbuildprojectdirectory", ROOT + projectDir],
        ["msbuildprojectname", baseName(path).replace(/\.[^.]+$/, "")],
        ["solutiondir", ROOT],
      ]),
      packages: [],
      central: new Map(),
      global: [],
      projectRefs: [],
      references: [],
      imported: new Set([path]),
    };
    // The order of MSBuild: Directory.Build.props, then Directory.Packages.props (imported by the NuGet props),
    // the project file, Directory.Build.targets.
    this.importNearest(ev, "Directory.Build.props", projectDir);
    this.importNearest(ev, "Directory.Packages.props", projectDir);
    this.walk(ev, root, path, false);
    this.importNearest(ev, "Directory.Build.targets", projectDir);
    return this.finish(ev, path);
  }

  /** A project path of the model or an absolute path, relative to the solution directory; null on another drive. */
  private toRelative(raw: string): string | null {
    const p = raw.replaceAll("\\", "/");
    if (p.startsWith(ROOT)) return normalizePath(p.slice(ROOT.length));
    if (ABSOLUTE.test(p)) {
      const r = this.files.relative(raw);
      return r === null ? null : normalizePath(r);
    }
    return normalizePath(p);
  }

  private parse(path: string): Parsed {
    const known = this.cache.get(path);
    if (known !== undefined) return known;
    let parsed: Parsed;
    const state = this.files.stat(path);
    if (state !== "file") parsed = state;
    else {
      const text = this.files.read(path);
      if (text === null) parsed = "missing";
      else {
        try {
          parsed = parseXml(text);
        } catch (e) {
          if (!(e instanceof XmlError)) throw e;
          this.brokenDetail = e.message;
          parsed = "broken";
        }
      }
    }
    this.cache.set(path, parsed);
    return parsed;
  }

  /**
   * The file of that name in `dir` or the nearest folder above it, up to the repository root. Only the folders on
   * the way up are looked at, never one beside them.
   */
  private findAbove(name: string, dir: string): string | null {
    if (!this.withinRoot(dir)) return null;
    const key = `${name.toLowerCase()}\u0000${pathKey(dir)}`;
    const known = this.nearest.get(key);
    if (known !== undefined) return known;
    const here = join(dir, name);
    let found: string | null;
    if (this.files.stat(here) === "file") found = here;
    // At the root the search ends; above it `withinRoot` ends it in any case.
    else found = dir === this.root ? null : this.findAbove(name, parentDir(dir));
    this.nearest.set(key, found);
    return found;
  }

  private importNearest(ev: Evaluation, name: string, dir: string): void {
    const file = this.findAbove(name, dir);
    if (file) this.importFile(ev, file);
  }

  private importFile(ev: Evaluation, file: string): void {
    if (ev.imported.has(file) || ev.imported.size > 64 || !this.withinRoot(file)) return;
    ev.imported.add(file);
    const root = this.parse(file);
    if (root === "broken") this.brokenImports.add(file);
    if (typeof root === "string") return;
    this.walk(ev, root, file, false);
  }

  /** One element of an MSBuild file and what is below it. `conditional`: an enclosing element has a condition. */
  private walk(ev: Evaluation, el: XmlElement, file: string, conditional: boolean): void {
    const name = el.name.toLowerCase();
    const cond = conditional || hasCondition(el);
    switch (name) {
      case "project":
      case "importgroup":
        for (const c of el.children) this.walk(ev, c, file, cond);
        return;
      case "choose":
        for (const c of el.children) for (const g of c.children) this.walk(ev, g, file, true);
        return;
      case "propertygroup":
        if (cond) return;
        for (const c of el.children) {
          const key = c.name.toLowerCase();
          if (!hasCondition(c)) ev.props.set(key, this.expand(ev, c.text, file));
          // The one condition that is read: a default, `Condition="'$(Name)' == ''"` on the property Name itself.
          else if (isDefaultFor(c) && !ev.props.has(key)) ev.props.set(key, this.expand(ev, c.text, file));
        }
        return;
      case "import":
        this.import(ev, el, file, cond);
        return;
      case "itemgroup":
        for (const c of el.children) this.item(ev, c, file, cond || hasCondition(c));
        return;
      default:
        // Targets, tasks and everything else run at build time; their items are not part of the evaluation.
        return;
    }
  }

  private import(ev: Evaluation, el: XmlElement, file: string, conditional: boolean): void {
    if (conditional || attr(el, "Sdk") !== undefined) return;
    const project = attr(el, "Project") ?? "";
    // The file name may be quoted or not: `GetPathOfFileAbove('Directory.Build.props', …)` or `(Directory.Build.props, …)`.
    const above = /GetPathOfFileAbove\(\s*'?([^',)$\s]+)'?\s*[,)]/i.exec(project);
    if (above) {
      // Usually `$([MSBuild]::GetPathOfFileAbove('Directory.Build.props', '$(MSBuildThisFileDirectory)../'))`.
      const dir = dirOf(file);
      if (dir !== this.root) {
        const found = this.findAbove(above[1]!, parentDir(dir));
        if (found) this.importFile(ev, found);
      }
      return;
    }
    const path = this.expand(ev, project, file);
    if (path === "" || path.includes("$(") || /[*?]/.test(path)) return;
    const target = this.resolvePath(path, dirOf(file));
    if (target === null || !this.withinRoot(target)) return;
    this.importFile(ev, target);
  }

  private item(ev: Evaluation, el: XmlElement, file: string, conditional: boolean): void {
    const kind = el.name.toLowerCase();
    if (!["packagereference", "packageversion", "globalpackagereference", "projectreference", "reference"].includes(kind)) return;
    if (conditional) this.conditionalElements.add(el);
    const include = this.expand(ev, attr(el, "Include") ?? "", file);
    const update = attr(el, "Update");
    const remove = attr(el, "Remove");
    const version = valueOf(el, "Version");
    const override = valueOf(el, "VersionOverride");
    const names = (s: string) => s.split(";").map((x) => x.trim()).filter((x) => x !== "");
    const fromFile = (s: string | undefined) => (s === undefined ? undefined : this.expand(ev, s, file));

    switch (kind) {
      case "packagereference": {
        if (remove !== undefined) {
          const gone = new Set(names(this.expand(ev, remove, file)).map((n) => n.toLowerCase()));
          ev.packages = ev.packages.filter((p) => !gone.has(p.name.toLowerCase()));
          return;
        }
        if (update !== undefined) {
          // Update changes the items that are already there; it never adds one.
          for (const n of names(this.expand(ev, update, file))) {
            for (const p of ev.packages) {
              if (p.name.toLowerCase() !== n.toLowerCase()) continue;
              if (version !== undefined) p.version = fromFile(version)!;
              if (override !== undefined) p.override = fromFile(override)!;
            }
          }
          return;
        }
        for (const n of names(include)) {
          const item: PackageItem = { name: n, conditional };
          if (version !== undefined) item.version = fromFile(version)!;
          if (override !== undefined) item.override = fromFile(override)!;
          if (file !== this.projectFileOf(ev)) item.via = file;
          ev.packages = ev.packages.filter((p) => p.name.toLowerCase() !== n.toLowerCase());
          ev.packages.push(item);
        }
        return;
      }
      case "packageversion": {
        for (const n of names(include)) {
          if (version === undefined) continue;
          const key = n.toLowerCase();
          const known = ev.central.get(key);
          // An unconditional version wins over a conditional one; among equals the later one.
          if (known && !known.conditional && conditional) continue;
          ev.central.set(key, { version: fromFile(version)!, via: file, conditional });
        }
        return;
      }
      case "globalpackagereference":
        for (const n of names(include)) {
          const item: PackageItem = { name: n, conditional, via: file };
          if (version !== undefined) item.version = fromFile(version)!;
          ev.global.push(item);
        }
        return;
      case "projectreference":
        for (const n of names(include)) ev.projectRefs.push({ include: n, conditional });
        return;
      case "reference": {
        const hint = valueOf(el, "HintPath");
        if (hint === undefined) return; // framework or GAC assembly, found by the build
        for (const n of names(include)) ev.references.push({ include: n, hint: this.expand(ev, hint, file), conditional });
        return;
      }
    }
  }

  /** The project file of an evaluation is the first file it imported. */
  private projectFileOf(ev: Evaluation): string {
    return ev.imported.values().next().value!;
  }

  /** `$(Name)` replaced by the properties known so far; `$(MSBuildThisFileDirectory)` is the directory of `file`. */
  private expand(ev: Evaluation, value: string, file: string): string {
    if (!value.includes("$(")) return value.trim();
    return value
      .replace(/\$\(([A-Za-z_][\w.-]*)\)/g, (whole, name: string) => {
        const key = name.toLowerCase();
        if (key === "msbuildthisfiledirectory") return ROOT + (dirOf(file) === "" ? "" : `${dirOf(file)}/`);
        if (key === "msbuildthisfile") return baseName(file);
        return ev.props.get(key) ?? whole;
      })
      .trim();
  }

  /** An expanded path, relative to `dir` unless it starts at the solution directory or is absolute. */
  private resolvePath(path: string, dir: string): string | null {
    const p = path.replaceAll("\\", "/");
    if (p.startsWith(ROOT)) return normalizePath(p.slice(ROOT.length));
    if (p.includes(ROOT)) return null;
    if (ABSOLUTE.test(p)) return this.toRelative(path);
    return join(dir, p);
  }

  private finish(ev: Evaluation, projectFile: string): ProjectReferences {
    const central = ev.props.get("managepackageversionscentrally")?.toLowerCase() === "true";
    const packages: PackageUse[] = [];
    const seen = new Set<string>();
    const add = (item: PackageItem, global: boolean) => {
      const key = item.name.toLowerCase();
      if (seen.has(key)) return;
      seen.add(key);
      const use: PackageUse = { name: item.name };
      const fromCentral = central && !global && item.override === undefined && item.version === undefined ? ev.central.get(key) : undefined;
      const version = item.override ?? item.version ?? fromCentral?.version;
      if (version !== undefined && version !== "") use.version = this.expand(ev, version, projectFile);
      if (fromCentral || global) use.central = true;
      if (item.via !== undefined) use.via = item.via;
      if (item.conditional || fromCentral?.conditional) use.conditional = true;
      packages.push(use);
    };
    for (const item of ev.packages) add(item, false);
    // Global package references belong to central package management and apply only with it.
    if (central) for (const item of ev.global) add(item, true);
    for (const item of this.packagesConfig(ev.projectDir)) add(item, false);

    const outsideProjects: OutsideProject[] = [];
    const seenProjects = new Set<string>();
    for (const ref of ev.projectRefs) {
      const raw = this.expand(ev, ref.include, projectFile);
      if (raw.includes("$(") || /[*?]/.test(raw)) {
        this.notChecked++;
        continue;
      }
      const path = this.resolvePath(raw, ev.projectDir);
      const fileName = baseName(raw.replaceAll("\\", "/"));
      const name = fileName.replace(/\.[^.]+$/, "");
      // Another drive: there is no path relative to the solution directory; the model gets the file name only.
      const key = path === null ? name.toLowerCase() : pathKey(path);
      if ((path !== null && this.solutionProjects.has(key)) || seenProjects.has(key)) continue;
      seenProjects.add(key);
      const entry: OutsideProject = { name, path: path ?? fileName };
      // Not part of the solution: never opened, only whether it exists.
      const state = this.existence(path, raw);
      if (state === "unknown") this.notChecked++;
      else entry.found = state === "file";
      outsideProjects.push(withConditional(entry, ref.conditional));
    }

    const unresolved: UnresolvedReference[] = [];
    for (const ref of ev.references) {
      const hint = ref.hint!;
      if (hint.includes("$(")) {
        this.notChecked++;
        continue;
      }
      const path = this.resolvePath(hint, ev.projectDir);
      // Assemblies in a NuGet packages folder come with the restore, not with the repository.
      if (/(^|\/)packages\//i.test(path ?? hint.replaceAll("\\", "/"))) continue;
      // Never opened, only whether it exists; on another drive the model gets no path.
      const state = this.existence(path, hint);
      if (state === "unknown") this.notChecked++;
      else if (state === "missing") {
        const u: UnresolvedReference = { kind: "assembly", name: ref.include.split(",")[0]!.trim(), reason: "fileMissing" };
        if (path !== null) u.path = path;
        if (ref.conditional) u.conditional = true;
        unresolved.push(u);
      }
    }
    return { packages, outsideProjects, unresolved };
  }

  /** Whether the file of a reference exists, by its path relative to the solution directory or, on another drive, as written. */
  private existence(path: string | null, raw: string): "file" | "missing" | "unknown" {
    if (path !== null) return this.files.exists(path);
    return ABSOLUTE.test(raw.replaceAll("\\", "/")) ? this.files.exists(raw) : "unknown";
  }

  /** The old NuGet format: `<package id="…" version="…" />` in a `packages.config` beside the project file. */
  private packagesConfig(projectDir: string): PackageItem[] {
    const file = join(projectDir, "packages.config");
    const root = this.parse(file);
    if (root === "broken") this.brokenImports.add(file);
    if (typeof root === "string") return [];
    const out: PackageItem[] = [];
    for (const c of root.children) {
      if (c.name.toLowerCase() !== "package") continue;
      const id = attr(c, "id");
      if (!id) continue;
      const item: PackageItem = { name: id, conditional: false, via: file };
      const version = attr(c, "version");
      if (version) item.version = version;
      out.push(item);
    }
    return out;
  }
}

function withConditional<T extends { conditional?: boolean }>(entry: T, conditional: boolean): T {
  if (conditional) entry.conditional = true;
  return entry;
}

/** An attribute by name, ignoring case like MSBuild does. */
function attr(el: XmlElement, name: string): string | undefined {
  const lower = name.toLowerCase();
  for (const [k, v] of Object.entries(el.attrs)) if (k.toLowerCase() === lower) return v;
  return undefined;
}

/** Metadata as attribute or as child element (`<Version>1.0</Version>`). */
function valueOf(el: XmlElement, name: string): string | undefined {
  const a = attr(el, name);
  if (a !== undefined) return a;
  const lower = name.toLowerCase();
  return el.children.find((c) => c.name.toLowerCase() === lower && !hasCondition(c))?.text;
}

/** `<Name Condition="'$(Name)' == ''">value</Name>`: a value for a property nobody set before. */
function isDefaultFor(el: XmlElement): boolean {
  const m = /^\s*'\$\(([A-Za-z_][\w.-]*)\)'\s*==\s*''\s*$/.exec(attr(el, "Condition") ?? "");
  return m !== null && m[1]!.toLowerCase() === el.name.toLowerCase();
}

function hasCondition(el: XmlElement): boolean {
  const c = attr(el, "Condition");
  return c !== undefined && c.trim() !== "";
}

// --- the real solution directory -----------------------------------------------------------------

const MAX_PROJECT_FILE_BYTES = 4 * 1024 * 1024;

/**
 * The nearest folder from `dir` upwards that holds a `.git` (a folder, or a file in a worktree), or null when there is
 * none up to the drive root. Only `.git` in the folders on the way up is looked at.
 */
export function findRepositoryRoot(dir: string): string | null {
  let d = resolve(dir);
  for (;;) {
    try {
      if (statSync(joinPath(d, ".git"), { throwIfNoEntry: false })) return d;
    } catch {
      // Not readable: go on upwards.
    }
    const up = dirname(d);
    if (up === d) return null;
    d = up;
  }
}

export interface DiskFilesOptions {
  /**
   * Up to which folder shared build files are read: undefined finds the repository root (`findRepositoryRoot`), null
   * keeps to the solution directory. A folder that is not the solution directory or above it counts as null.
   */
  repositoryRoot?: string | null;
}

/**
 * The solution directory on disk, and the repository root above it for shared build files. Every path is checked
 * twice before anything is read: as written (it must not climb above the repository root) and after following links
 * (it must still be inside), as for source text. `exists` only asks whether a file is there, wherever it lies.
 */
export function diskFiles(solutionDir: string, options: DiskFilesOptions = {}): SolutionFiles {
  // The same resolution for the root and for every file, so a mapped drive cannot make everything look outside.
  const solution = realpathSync.native(solutionDir);
  const found = options.repositoryRoot === undefined ? findRepositoryRoot(solution) : options.repositoryRoot;
  let top = solution;
  let rootRelative = "";
  let real: string | null = null;
  try {
    real = found === null ? null : realpathSync.native(found);
  } catch {
    real = null; // a root that cannot be resolved is none
  }
  if (real !== null) {
    const up = relative(solution, real);
    // Only the solution directory itself or a folder above it: "..", "../..", never a folder beside or below it.
    if (up !== "" && !isAbsolute(up) && up.split(sep).every((part) => part === "..")) {
      top = real;
      rootRelative = up.split(sep).join("/");
    }
  }
  const topWithSep = top.endsWith(sep) ? top : top + sep;
  const inside =
    process.platform === "win32" ? (full: string) => full.toLowerCase().startsWith(topWithSep.toLowerCase()) : (full: string) => full.startsWith(topWithSep);
  const rootClimbs = rootRelative === "" ? 0 : rootRelative.split("/").length;
  const located = new Map<string, string | "missing" | "outside" | "directory">();
  const locate = (path: string): string | "missing" | "outside" | "directory" => {
    const p = normalizePath(path);
    if (p === "" || isAbsolute(path) || climbs(p) > rootClimbs) return "outside";
    const known = located.get(p);
    if (known !== undefined) return known;
    let result: string | "missing" | "outside" | "directory";
    const lexical = resolve(solution, p);
    if (!inside(lexical)) result = "outside";
    else {
      // Most paths asked for do not exist (a Directory.Build.props per level); a plain stat answers those quickly.
      const stat = statSync(lexical, { throwIfNoEntry: false });
      if (!stat) result = "missing";
      else {
        let full: string | null;
        try {
          full = realpathSync.native(lexical);
        } catch {
          full = null;
        }
        if (full === null) result = "missing";
        else if (!inside(full)) result = "outside";
        else result = stat.isFile() ? full : "directory";
      }
    }
    located.set(p, result);
    return result;
  };
  return {
    root: rootRelative,
    exists(path) {
      // A network path (\\host\share, //host/share, \\?\UNC\…, \\.\…) is never asked: on Windows even a stat opens a
      // connection to that host and hands it the user's credentials (NTLM). A project file in a cloned repository
      // must not be able to make that happen.
      if (/^[\\/]{2}/.test(path)) return "unknown";
      // A plain stat: the file is not opened, its content not read. Links are followed, as the build would.
      try {
        const stat = statSync(isAbsolute(path) ? path : resolve(solutionDir, normalizePath(path)), { throwIfNoEntry: false });
        return stat?.isFile() ? "file" : "missing";
      } catch (e) {
        // A part of the path is a file, not a folder: nothing is there either.
        return (e as NodeJS.ErrnoException).code === "ENOTDIR" ? "missing" : "unknown";
      }
    },
    stat(path) {
      const full = locate(path);
      if (full === "missing" || full === "outside") return full;
      return full === "directory" ? "missing" : "file";
    },
    read(path) {
      const full = locate(path);
      if (full === "missing" || full === "outside" || full === "directory") return null;
      try {
        if (statSync(full).size > MAX_PROJECT_FILE_BYTES) return null;
        return decodeXmlBytes(readFileSync(full));
      } catch {
        return null;
      }
    },
    relative(absolute) {
      // Against the directory as given: absolute paths in project files are written the way the user sees it.
      const r = relative(resolve(solutionDir), absolute);
      return isAbsolute(r) ? null : r.split(sep).join("/");
    },
  };
}
