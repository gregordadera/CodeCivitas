/**
 * The real change behind a proposal, as the tests of its lots compare with: the code carries out the move, the next
 * analysis gives the type a new ID (as the simulator and the sample do), the server compares, follows the plan and lays
 * the city out (`compareModels`, `followPlan`, `buildCity`).
 */
import {
  buildCity,
  compareModels,
  comparisonIndex,
  followPlan,
  type CityPackage,
  type CityPlan,
  type LayoutZoning,
  type Model,
} from "@codecivitas/core";

export type Box = [number, number, number, number];

export const lotOf = (city: CityPackage, i: number): Box => [city.lot[i * 4]!, city.lot[i * 4 + 1]!, city.lot[i * 4 + 2]!, city.lot[i * 4 + 3]!];
export const idOf = (city: CityPackage, i: number) => city.strings[city.idRef[i]!]!;
export const nodeOf = (city: CityPackage, id: string) => {
  for (let i = 0; i < city.nodeCount; i++) if (idOf(city, i) === id) return i;
  return -1;
};
export const box = (l: { x: number; z: number; w: number; d: number }): Box => [l.x, l.z, l.w, l.d];
/** How far apart two lots are: the larger of the distances of their corners along x and z, in metres. */
export const apart = (a: Box, b: Box) => Math.max(Math.abs(a[0] - b[0]), Math.abs(a[1] - b[1]));

/** The model after a real move of `id` to `ns` in `project`: new ID, edges and members follow. */
export function movedModel(before: Model, id: string, ns: string, project: string): { model: Model; id: string } {
  const after = structuredClone(before);
  const t = after.types.find((x) => x.id === id)!;
  t.ns = ns;
  t.project = project;
  t.qualifiedName = ns === "" ? t.name : `${ns}.${t.name}`;
  const next = `t:${project.slice(2)}|${t.qualifiedName}`;
  const oldKey = id.slice(2);
  const newKey = next.slice(2);
  t.id = next;
  for (const e of after.edges) {
    if (e.from === id) e.from = next;
    if (e.to === id) e.to = next;
  }
  const memberIds = new Map<string, string>();
  for (const m of after.members ?? []) {
    if (m.type !== id) continue;
    const nid = m.id.startsWith(`m:${oldKey}.`) ? `m:${newKey}.${m.id.slice(3 + oldKey.length)}` : m.id;
    memberIds.set(m.id, nid);
    m.id = nid;
    m.type = next;
  }
  for (const e of after.memberEdges ?? []) {
    e.from = memberIds.get(e.from) ?? e.from;
    e.to = memberIds.get(e.to) ?? e.to;
  }
  return { model: after, id: next };
}

/** The city after the real move, laid out as the server lays out the next analysis. */
export function realMove(before: Model, plan: CityPlan, id: string, ns: string, project: string, zoning: LayoutZoning | null = null): { city: CityPackage; id: string } {
  const moved = movedModel(before, id, ns, project);
  const followed = followPlan(plan, comparisonIndex(compareModels(before, moved.model)));
  return { city: buildCity(moved.model, { plan: followed, zoning }).city, id: moved.id };
}
