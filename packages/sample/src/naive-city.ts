/**
 * Naive city layout: turns any model into a valid city package (`codecivitas.city/0.1`).
 *
 * NOT the real layout. It is not stable across model changes and ignores dependency rank, building land and
 * the saved city plan. It was the stand-in while the real layout was being built and is kept as a simple
 * reference. Use `buildCity` from `@codecivitas/core`, or `sampleCity` from this package, instead.
 *
 * Hierarchy: land → region (top-level solution folder) → city (project) → district (one per namespace, flat)
 * → building (type). Children are packed in rows ("shelf packing"), sorted alphabetically.
 */

import {
  allocateCity,
  Flag,
  namespaceId,
  NodeKind,
  regionId,
  ROOT_ID,
  Roof,
  type CityPackage,
  type Model,
  type TypeKind,
  type TypeNode,
} from "@codecivitas/core";

interface TreeNode {
  kind: NodeKind;
  id: string;
  label: string;
  children: TreeNode[];
  type?: TypeNode;
  flags: number;
  color: number;
  // layout
  w: number;
  d: number;
  x: number;
  z: number;
  height: number;
}

/** Six footprint classes on a square-root scale of the member count. */
const FOOTPRINTS = [4, 6, 8, 11, 15, 20];
const GAP: Record<NodeKind, number> = { 0: 24, 1: 16, 2: 8, 3: 3, 4: 0 };
const PAD: Record<NodeKind, number> = { 0: 10, 1: 8, 2: 4, 3: 2, 4: 0 };
const PALETTE = ["#9aa3ad", "#6b8fb5", "#7fae8a", "#c2a36b", "#b07a8f", "#8a7fb8", "#6fa8a8", "#b5866b", "#8ca35f", "#a88fb0"];

export function footprintClass(members: number): number {
  return Math.min(FOOTPRINTS.length - 1, Math.floor(Math.sqrt(Math.max(0, members)) / 1.6));
}

export function roofOf(kind: TypeKind): Roof {
  switch (kind) {
    case "class":
      return Roof.Flat;
    case "interface":
      return Roof.Truss;
    case "record":
    case "recordStruct":
    case "struct":
      return Roof.Gable;
    case "enum":
      return Roof.Kiosk;
    default:
      return Roof.Other;
  }
}

export function naiveCity(model: Model): CityPackage {
  // --- heights: linear in LOC, capped at the 98th percentile --------------------------------------
  const locs = model.types.map((t) => t.metrics.loc).sort((a, b) => a - b);
  const cap = Math.max(1, locs[Math.floor((locs.length - 1) * 0.98)] ?? 1);
  const metresPerLine = 60 / cap; // the cap height is 60 m

  // --- tree ------------------------------------------------------------------------------------
  const node = (kind: NodeKind, id: string, label: string, flags = 0, color = 0): TreeNode => ({
    kind, id, label, children: [], flags, color, w: 0, d: 0, x: 0, z: 0, height: 0,
  });
  const solutionName = model.source.solution.replace(/^.*[\\/]/, "").replace(/\.slnx?$/i, "");
  const land = node(NodeKind.Land, ROOT_ID, solutionName);
  const regions = new Map<string, TreeNode>();
  const cities = new Map<string, TreeNode>();

  [...model.projects]
    .sort((a, b) => a.name.localeCompare(b.name))
    .forEach((p, i) => {
      const top = p.folder?.split("/")[0] ?? null;
      let parent = land;
      if (top) {
        let r = regions.get(top);
        if (!r) {
          r = node(NodeKind.Region, regionId(top), top);
          regions.set(top, r);
          land.children.push(r);
        }
        parent = r;
      }
      let flags = 0;
      if (p.isTest) flags |= Flag.Test;
      if (!p.analyzed) flags |= Flag.NotAnalyzed;
      const c = node(NodeKind.City, p.id, p.name, flags, (i % (PALETTE.length - 1)) + 1);
      cities.set(p.id, c);
      parent.children.push(c);
    });

  const districts = new Map<string, TreeNode>();
  for (const t of model.types) {
    const city = cities.get(t.project);
    if (!city) continue;
    const did = namespaceId(t.project, t.ns);
    let d = districts.get(did);
    if (!d) {
      const label = t.ns === "" ? "(global)" : t.ns.startsWith(city.label + ".") ? t.ns.slice(city.label.length + 1) : t.ns;
      d = node(NodeKind.District, did, t.ns === city.label ? city.label : label, city.flags & Flag.Test, city.color);
      districts.set(did, d);
      city.children.push(d);
    }
    let flags = city.flags & Flag.Test;
    if (t.modifiers?.includes("abstract") || t.kind === "interface") flags |= Flag.Abstract;
    if (t.generated) flags |= Flag.Generated;
    if (t.outer !== null) flags |= Flag.Nested;
    if (t.metrics.loc > cap) flags |= Flag.Spire;
    const b = node(NodeKind.Building, t.id, t.name, flags, city.color);
    b.type = t;
    const size = FOOTPRINTS[footprintClass(t.metrics.members)]!;
    b.w = size;
    b.d = size;
    b.height = Math.max(1.5, Math.min(t.metrics.loc, cap) * metresPerLine);
    d.children.push(b);
  }

  // --- layout: bottom-up sizes, then top-down positions ---------------------------------------------
  const sortTree = (n: TreeNode) => {
    n.children.sort((a, b) => a.label.localeCompare(b.label) || a.id.localeCompare(b.id));
    n.children.forEach(sortTree);
  };
  sortTree(land);

  const measure = (n: TreeNode): void => {
    if (n.kind === NodeKind.Building) return;
    n.children.forEach(measure);
    if (n.children.length === 0) {
      n.w = n.d = n.kind === NodeKind.City ? 20 : 8;
      return;
    }
    const gap = GAP[n.kind];
    const pad = PAD[n.kind];
    const area = n.children.reduce((s, c) => s + (c.w + gap) * (c.d + gap), 0);
    const widest = Math.max(...n.children.map((c) => c.w));
    const rowWidth = Math.max(widest, Math.sqrt(area) * 1.15);
    let x = 0;
    let z = 0;
    let rowDepth = 0;
    let maxX = 0;
    for (const c of n.children) {
      if (x > 0 && x + c.w > rowWidth) {
        z += rowDepth + gap;
        x = 0;
        rowDepth = 0;
      }
      c.x = x; // relative for now
      c.z = z;
      x += c.w + gap;
      rowDepth = Math.max(rowDepth, c.d);
      maxX = Math.max(maxX, x - gap);
    }
    n.w = maxX + 2 * pad;
    n.d = z + rowDepth + 2 * pad;
  };
  measure(land);

  const place = (n: TreeNode, originX: number, originZ: number): void => {
    n.x += originX;
    n.z += originZ;
    const pad = PAD[n.kind];
    for (const c of n.children) place(c, n.x + pad, n.z + pad);
  };
  place(land, 0, 0);

  // --- emit in pre-order -------------------------------------------------------------------------
  const order: TreeNode[] = [];
  const walk = (n: TreeNode) => {
    order.push(n);
    n.children.forEach(walk);
  };
  walk(land);

  const city = allocateCity(order.length, { provider: model.source.provider, solution: model.source.solution, ...(model.source.revision ? { revision: model.source.revision } : {}) }, "full");
  const strings = new Map<string, number>();
  const intern = (s: string) => {
    let i = strings.get(s);
    if (i === undefined) {
      i = strings.size;
      strings.set(s, i);
    }
    return i;
  };
  const index = new Map<TreeNode, number>();
  order.forEach((n, i) => index.set(n, i));
  const subtreeEnd = (n: TreeNode): number => (n.children.length === 0 ? index.get(n)! + 1 : subtreeEnd(n.children[n.children.length - 1]!));

  let maxHeight = 0;
  const parentOf = new Map<TreeNode, TreeNode>();
  order.forEach((n) => n.children.forEach((c) => parentOf.set(c, n)));
  order.forEach((n, i) => {
    city.kind[i] = n.kind;
    city.parent[i] = n === land ? -1 : index.get(parentOf.get(n)!)!;
    city.subtreeEnd[i] = subtreeEnd(n);
    city.idRef[i] = intern(n.id);
    city.labelRef[i] = intern(n.label);
    city.lot.set([n.x, n.z, n.w, n.d], i * 4);
    city.height[i] = n.kind === NodeKind.Building ? n.height : 0;
    city.color[i] = n.color;
    city.roof[i] = n.type ? roofOf(n.type.kind) : Roof.Flat;
    city.flags[i] = n.flags;
    maxHeight = Math.max(maxHeight, city.height[i]!);
  });
  city.strings = [...strings.keys()];
  city.palette = [...PALETTE];
  city.bounds = { minX: land.x, minZ: land.z, maxX: land.x + land.w, maxZ: land.z + land.d, maxHeight };
  return city;
}
