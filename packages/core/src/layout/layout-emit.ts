/**
 * The city package and the plan from the lots of a pass, top-down: absolute positions, colours, heights, flags, the
 * townscape of every building, brownfields and plazas, and how each lot compares with the plan (the report).
 */

import { allocateCity, Flag, FOLDED_STRIDE, NodeKind, Roof, type CitySource } from "../city.js";
import type { Derived } from "../derive.js";
import { ACCESS_LEVELS, ORIGINS, TYPE_KINDS } from "../model.js";
import { ProjectFlag, TypeFlag } from "../normalize.js";
import { compareStrings, hashString } from "../text.js";
import { classifyBuilding, doorsFor, isUiProject, packTraits } from "../townscape.js";
import { zonedForm, ZONE_RINGS } from "../zoning.js";
import { RimSide } from "./landscape.js";
import { LAYOUT, LAYOUT_METRIC } from "./params.js";
import { planNode, PLAN_SCHEMA, type CityPlan } from "./plan.js";
import type { PassState } from "./layout-state.js";

const GROUND_COLOUR = "#9aa3ad";
const ROOF_BY_KIND: Record<(typeof TYPE_KINDS)[number], Roof> = {
  class: Roof.Flat,
  struct: Roof.Gable,
  interface: Roof.Truss,
  enum: Roof.Kiosk,
  record: Roof.Gable,
  recordStruct: Roof.Gable,
  delegate: Roof.Other,
};
const INTERFACE_KIND = TYPE_KINDS.indexOf("interface");
const PUBLIC_ACCESS = ACCESS_LEVELS.indexOf("public");

/** The city package and the plan of a pass (`emitCity`), and what the landscape and the ways read from it. */
export type Emitted = ReturnType<typeof emitCity>;

export function emitCity(state: PassState) {
  const { derived, options, stage, index, rim, model, h, types, projects, strings, groupCount, tc, padAt, zonedTypes, zonedDistricts, report, typeId } = state;
  const { gx, gz, gw, gd, fx, fz, fw, fd, bx, bz, footprint, vacant, plazaOf, margin } = state;
  // --- colours: one family per region, one muted tone per city --------------------------------------------------
  const palette: string[] = [GROUND_COLOUR];
  const paletteIndex = new Map<string, number>([[GROUND_COLOUR, 0]]);
  const colour = new Uint16Array(groupCount);
  for (let g = 1; g < groupCount; g++) {
    const kind = h.kind[g]!;
    if (kind === NodeKind.District) colour[g] = colour[h.parent[g]!]!;
    if (kind !== NodeKind.City) continue;
    const region = h.parent[g]!;
    const tone = cityColour(region > 0 ? h.id[region]! : h.id[g]!, h.id[g]!);
    let i = paletteIndex.get(tone);
    if (i === undefined) {
      i = palette.length;
      palette.push(tone);
      paletteIndex.set(tone, i);
    }
    colour[g] = i;
  }

  // --- top-down: absolute positions, city package and plan -----------------------------------------------------
  let nodeCount = 0;
  if (stage !== "site") for (let g = 0; g < groupCount; g++) nodeCount += h.types[g]!.length;
  for (let g = 0; g < groupCount; g++) if (stage !== "site" || h.kind[g]! !== NodeKind.District) nodeCount++;
  const source: CitySource = { provider: model.source.provider, solution: model.source.solution };
  if (model.source.revision !== undefined) source.revision = model.source.revision;
  const city = allocateCity(nodeCount, source, stage);
  const plan: CityPlan = { schema: PLAN_SCHEMA, metric: LAYOUT_METRIC, ids: new Array<string>(nodeCount), parents: new Array<number>(nodeCount), rects: new Array<number>(nodeCount * 4), fields: [] };
  const stringIndex = new Map<string, number>();
  const intern = (text: string): number => {
    let i = stringIndex.get(text);
    if (i === undefined) {
      i = city.strings.length;
      city.strings.push(text);
      stringIndex.set(text, i);
    }
    return i;
  };
  // The same for a string of the model's table: each one is looked up once, the names of buildings repeat.
  const internedRow = new Int32Array(strings.length).fill(-1);
  const internRow = (row: number): number => {
    let i = internedRow[row]!;
    if (i < 0) internedRow[row] = i = intern(strings[row]!);
    return i;
  };

  const perLine = LAYOUT.heightAtCap / derived.locCap;
  let maxHeight = 0;
  let cursor = 0;

  // --- townscape: what a building is for, its doors, how much it is used (townscape.ts) -------------------
  const full = stage === "full";
  const form = new Uint8Array(full ? nodeCount : 0);
  const traits = new Uint8Array(full ? nodeCount : 0);
  const fanIn = new Uint16Array(full ? nodeCount : 0);
  const brownfields: number[] = [];
  const plazas: number[] = [];
  const nodeOfGroup = new Int32Array(groupCount).fill(-1);
  const uiProject = new Uint8Array(projects.count);
  if (full) for (let p = 0; p < projects.count; p++) uiProject[p] = isUiProject(strings[projects.name[p]!]!) ? 1 : 0;
  const { members, edges } = model;
  const staticFlag = TypeFlag.Static;
  const townscape = (b: number, t: number, inTest: boolean): void => {
    const role = types.role[t]! >= 0 ? { value: strings[types.role[t]!]!, source: ORIGINS[types.roleSource[t]!]! } : undefined;
    const kind = TYPE_KINDS[types.kind[t]!]!;
    const rule = classifyBuilding({
      kind,
      name: strings[types.name[t]!]!,
      role,
      isStatic: (types.flags[t]! & staticFlag) !== 0,
      inTest,
      inUi: uiProject[types.project[t]!] === 1,
    });
    // Zoning: the user before the agent before the rules; a fact of the kind or the test project stays.
    const result = zonedTypes ? zonedForm(rule, kind, zonedTypes.get(typeId(t))) : rule;
    let publicMembers: number | null = null;
    if (members) {
      publicMembers = 0;
      for (let m = types.memberStart[t]!, end = types.memberStart[t + 1]!; m < end; m++) if (members.access[m] === PUBLIC_ACCESS) publicMembers++;
    }
    form[b] = result.form;
    traits[b] = packTraits(doorsFor(ACCESS_LEVELS[types.access[t]!]!, publicMembers), result.guessed);
    // Distinct types that depend on this one. The incoming edges are grouped by source, one row per kind.
    let dependants = 0;
    const guests = foldedInto?.get(t);
    if (guests) dependants = buildingsUsing(t, guests);
    else {
      let previous = -1;
      for (let i = derived.inStart[t]!, end = derived.inStart[t + 1]!; i < end; i++) {
        const source = edges.from[derived.inEdge[i]!]!;
        if (source !== previous) dependants++;
        previous = source;
      }
    }
    fanIn[b] = Math.min(0xffff, dependants);
  };
  // A host of folded types (`derived.folded`) is used by whoever uses one of them: its users and theirs, each building
  // counted once (a folded user as its host), the host itself and its own folded types not.
  const into = derived.folded;
  let foldedInto: Map<number, number[]> | null = null;
  if (into && full) {
    foldedInto = new Map();
    for (let t = 0; t < into.length; t++) {
      const host = into[t]!;
      if (host < 0) continue;
      const list = foldedInto.get(host);
      if (list) list.push(t);
      else foldedInto.set(host, [t]);
    }
  }
  const buildingsUsing = (host: number, guests: number[]): number => {
    const users = new Set<number>();
    for (const t of [host, ...guests]) {
      for (let i = derived.inStart[t]!, end = derived.inStart[t + 1]!; i < end; i++) {
        const source = edges.from[derived.inEdge[i]!]!;
        const building = into![source]! >= 0 ? into![source]! : source;
        if (building !== host) users.add(building);
      }
    }
    return users.size;
  };
  const record = (i: number, id: string, parent: number, parentId: string | null, x: number, z: number, w: number, d: number): void => {
    plan.ids[i] = id;
    plan.parents[i] = parent;
    plan.rects[i * 4] = x;
    plan.rects[i * 4 + 1] = z;
    plan.rects[i * 4 + 2] = w;
    plan.rects[i * 4 + 3] = d;
    const node = index ? planNode(index, id, parentId) : -1;
    if (node < 0) report.placed++;
    else {
      const r = index!.plan.rects;
      if (r[node * 4] === x && r[node * 4 + 1] === z && r[node * 4 + 2] === w && r[node * 4 + 3] === d) report.kept++;
      else report.moved++;
    }
  };

  const emit = (g: number, parent: number, x: number, z: number): void => {
    const i = cursor++;
    nodeOfGroup[g] = i;
    const kind = h.kind[g]!;
    const id = h.id[g]!;
    const p = h.project[g]!;
    let flags = 0;
    if (p >= 0 && projects.flags[p]! & ProjectFlag.Test) flags |= Flag.Test;
    if (kind === NodeKind.City && !(projects.flags[p]! & ProjectFlag.Analyzed)) flags |= Flag.NotAnalyzed;
    city.kind[i] = kind;
    city.parent[i] = parent;
    city.idRef[i] = intern(id);
    city.labelRef[i] = intern(h.label[g]!);
    city.lot[i * 4] = x;
    city.lot[i * 4 + 1] = z;
    city.lot[i * 4 + 2] = gw[g]!;
    city.lot[i * 4 + 3] = gd[g]!;
    city.color[i] = colour[g]!;
    city.roof[i] = Roof.Flat;
    city.flags[i] = flags;
    record(i, id, parent, parent < 0 ? null : plan.ids[parent]!, gx[g]!, gz[g]!, gw[g]!, gd[g]!);
    if (margin[g]! > 0) (plan.margins ??= []).push(i, margin[g]!);
    if (rim[g]! > 0) (plan.rims ??= []).push(i, rim[g]!);
    const ring = zonedDistricts && kind === NodeKind.District ? zonedDistricts.get(id) : undefined;
    if (ring !== undefined) (plan.rings ??= []).push(i, ZONE_RINGS.indexOf(ring));

    const padX = padAt(g, RimSide.West);
    const padZ = padAt(g, RimSide.North);
    const list = stage === "site" ? [] : h.types[g]!;
    if (list.length > 0) {
      plan.fields.push(i, fx[g]!, fz[g]!, fw[g]!, fd[g]!);
      const fieldX = x + padX + fx[g]!;
      const fieldZ = z + padZ + fz[g]!;
      const inherited = flags & Flag.Test;
      const lots = vacant[g];
      if (lots) {
        plan.vacant ??= [];
        for (let k = 0; k < lots.length; k += 3) {
          plan.vacant.push(i, lots[k]!, lots[k + 1]!, lots[k + 2]!);
          brownfields.push(fieldX + lots[k]!, fieldZ + lots[k + 1]!, lots[k + 2]!, lots[k + 2]!);
        }
      }
      const square = plazaOf[g];
      if (square) {
        (plan.plazas ??= []).push(i, square.x, square.z, square.w, square.d);
        plazas.push(fieldX + square.x, fieldZ + square.z, square.w, square.d);
      }
      for (const t of list) {
        const b = cursor++;
        const s = footprint[t]!;
        const typeFlags = types.flags[t]!;
        const loc = types.loc[t]!;
        const counted = options.generatedHeights === true || !(typeFlags & TypeFlag.Generated);
        let f = inherited;
        if (typeFlags & TypeFlag.Abstract || types.kind[t] === INTERFACE_KIND) f |= Flag.Abstract;
        if (typeFlags & TypeFlag.Generated) f |= Flag.Generated;
        if (types.outer[t]! >= 0) f |= Flag.Nested;
        if (derived.isLandmark[t]) f |= Flag.Landmark;
        if (counted && loc > derived.locCap) f |= Flag.Spire;
        const height = counted ? Math.max(LAYOUT.minHeight, Math.min(loc, derived.locCap) * perLine) : LAYOUT.minHeight;
        city.kind[b] = NodeKind.Building;
        city.parent[b] = i;
        city.subtreeEnd[b] = b + 1;
        city.idRef[b] = internRow(types.id[t]!);
        city.labelRef[b] = internRow(types.name[t]!);
        city.lot[b * 4] = fieldX + bx[t]!;
        city.lot[b * 4 + 1] = fieldZ + bz[t]!;
        city.lot[b * 4 + 2] = s;
        city.lot[b * 4 + 3] = s;
        city.height[b] = height;
        city.color[b] = colour[g]!;
        city.roof[b] = ROOF_BY_KIND[TYPE_KINDS[types.kind[t]!]!];
        city.flags[b] = f;
        if (city.height[b]! > maxHeight) maxHeight = city.height[b]!;
        townscape(b, t, inherited !== 0);
        record(b, typeId(t), i, id, bx[t]!, bz[t]!, s, s);
        if (nodeOfType) nodeOfType[t] = b;
      }
    }
    for (const c of h.children[g]!) {
      if (stage === "site" && h.kind[c] === NodeKind.District) continue;
      emit(c, i, x + padX + gx[c]!, z + padZ + gz[c]!);
    }
    city.subtreeEnd[i] = cursor;
  };
  const nodeOfType = derived.folded && full ? new Int32Array(tc).fill(-1) : null;
  emit(0, -1, 0, 0);
  const folded = nodeOfType ? foldedColumn(derived, nodeOfType, internRow, intern) : undefined;
  if (folded) city.folded = folded;

  city.palette = palette;
  city.bounds = { minX: 0, minZ: 0, maxX: gw[0]!, maxZ: gd[0]!, maxHeight };

  return { city, plan, nodeOfGroup, perLine, full, form, traits, fanIn, brownfields, plazas };
}

/**
 * The column `folded` of the package (`CityPackage.folded`): every folded type with its host's node, ordered by the
 * host's node, then by name and ID, so the same city gives the same bytes whatever the row order of the model.
 */
function foldedColumn(derived: Derived, nodeOfType: Int32Array, internRow: (row: number) => number, intern: (text: string) => number): Uint32Array | undefined {
  const { types, strings } = derived.model;
  const into = derived.folded!;
  const rows: number[] = [];
  for (let t = 0; t < types.count; t++) if (into[t]! >= 0 && nodeOfType[into[t]!]! >= 0) rows.push(t);
  if (rows.length === 0) return undefined;
  const name = (t: number) => strings[types.name[t]!]!;
  const id = (t: number) => strings[types.id[t]!]!;
  rows.sort((a, b) => nodeOfType[into[a]!]! - nodeOfType[into[b]!]! || compareStrings(name(a), name(b)) || compareStrings(id(a), id(b)));
  const out = new Uint32Array(rows.length * FOLDED_STRIDE);
  rows.forEach((t, k) => {
    const what = types.nativeKind[t]! >= 0 ? strings[types.nativeKind[t]!]! : TYPE_KINDS[types.kind[t]!]!;
    out[k * FOLDED_STRIDE] = internRow(types.id[t]!);
    out[k * FOLDED_STRIDE + 1] = internRow(types.name[t]!);
    out[k * FOLDED_STRIDE + 2] = intern(what);
    out[k * FOLDED_STRIDE + 3] = nodeOfType[into[t]!]!;
  });
  return out;
}

/**
 * A muted tone per city. The hue family comes from the region that holds the city (or from the city itself
 * if it lies directly in the land), the shade from the city. Both are hashes of the IDs, so a city keeps its
 * colour when other projects come and go.
 */
function cityColour(familyId: string, cityId: string): string {
  const family = hashString(familyId);
  const own = hashString(cityId);
  const hue = ((family % 24) * 15 + (((own >>> 8) % 5) - 2) * 10 + 360) % 360;
  const lightness = 0.5 + (((own >>> 16) % 3) - 1) * 0.08;
  const saturation = (own >>> 24) % 2 === 0 ? 0.26 : 0.36;
  return hslToHex(hue, saturation, lightness);
}

function hslToHex(h: number, s: number, l: number): string {
  const a = s * Math.min(l, 1 - l);
  const channel = (n: number): string => {
    const k = (n + h / 30) % 12;
    const value = l - a * Math.max(-1, Math.min(k - 3, 9 - k, 1));
    return Math.round(value * 255).toString(16).padStart(2, "0");
  };
  return `#${channel(0)}${channel(8)}${channel(4)}`;
}
