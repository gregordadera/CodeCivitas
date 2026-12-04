/**
 * Helpers for the tests of proposals and their acceptance: a small shop, and edits of a model as an agent (or the
 * user) would make them in the code, in the recommended ID form (`t:<Project>|<qualifiedName>`,
 * `m:<Project>|<qualifiedName>.<rest>`). Every edit returns a new model; the one passed in stays as it is.
 */
import type { Member, Model, Proposal, ProposalStep, TypeNode } from "@codecivitas/core";
import { makeModel, type EdgeSpec, type TypeSpec } from "../../core/test/model-builder.js";

export const proposal = (steps: ProposalStep[], over: Partial<Proposal> = {}): Proposal => ({ schema: "codecivitas.proposal/0.1", title: "Test", origin: "user", steps, ...over });

const SHOP = [{ name: "Shop.Core" }, { name: "Shop.Web" }, { name: "Shop.Data" }];
const TYPES: TypeSpec[] = [
  { project: "Shop.Core", ns: "Shop.Billing", name: "InvoiceMapper", loc: 80 },
  { project: "Shop.Core", ns: "Shop.Billing", name: "InvoiceService", loc: 200 },
  { project: "Shop.Core", ns: "Shop.Billing", name: "Invoice", loc: 60 },
  { project: "Shop.Core", ns: "Shop.Tax", name: "TaxRules", loc: 90 },
  { project: "Shop.Core", ns: "Shop.Legacy", name: "TaxCalculator", loc: 120 },
  { project: "Shop.Core", ns: "Shop.Legacy", name: "FtpUploader", loc: 300 },
  { project: "Shop.Core", ns: "Shop.Legacy", name: "FtpClient", loc: 50 },
  { project: "Shop.Web", ns: "Shop.Web", name: "InvoiceController", loc: 70 },
  { project: "Shop.Web", ns: "Shop.Web", name: "Startup", loc: 40 },
  { project: "Shop.Data", ns: "Shop.Data", name: "InvoiceStore", loc: 110 },
];
const EDGES: EdgeSpec[] = [
  ["Shop.Core|Shop.Billing.InvoiceService", "Shop.Core|Shop.Billing.InvoiceMapper", "call", 3],
  ["Shop.Core|Shop.Billing.InvoiceMapper", "Shop.Core|Shop.Billing.Invoice", "use", 2],
  ["Shop.Core|Shop.Legacy.TaxCalculator", "Shop.Core|Shop.Billing.Invoice", "use", 1],
  ["Shop.Core|Shop.Billing.InvoiceService", "Shop.Core|Shop.Legacy.TaxCalculator", "call", 1],
  ["Shop.Core|Shop.Legacy.FtpUploader", "Shop.Core|Shop.Legacy.FtpClient", "call", 4],
  ["Shop.Core|Shop.Billing.InvoiceService", "Shop.Core|Shop.Legacy.FtpUploader", "call", 1],
  ["Shop.Web|Shop.Web.InvoiceController", "Shop.Core|Shop.Billing.InvoiceService", "call", 4],
  ["Shop.Web|Shop.Web.Startup", "Shop.Web|Shop.Web.InvoiceController", "use", 1],
  ["Shop.Data|Shop.Data.InvoiceStore", "Shop.Core|Shop.Billing.Invoice", "use", 2],
  ["Shop.Web|Shop.Web.InvoiceController", "Shop.Data|Shop.Data.InvoiceStore", "call", 1],
];
const MEMBERS: Record<string, string[]> = {
  "Shop.Billing.InvoiceMapper": ["Map(Shop.Billing.Invoice)", "MapLines(int)", "Options", ".ctor()"],
  "Shop.Billing.InvoiceService": ["Issue(Shop.Billing.Invoice)", "Export(System.IO.Stream)", "Cancel(int)"],
  "Shop.Billing.Invoice": ["Number", "Total", "Lines"],
  "Shop.Tax.TaxRules": ["RateFor(string)", "Rules"],
  "Shop.Legacy.TaxCalculator": ["Compute(Shop.Billing.Invoice)", "Round(decimal)", "Rates", "Clear()"],
  "Shop.Legacy.FtpUploader": ["Upload(string)", "Retry(int)", "Client"],
  "Shop.Legacy.FtpClient": ["Connect()", "Send(byte[])"],
  "Shop.Web.InvoiceController": ["Get(int)", "Post(Shop.Billing.Invoice)"],
  "Shop.Web.Startup": ["Configure()"],
  "Shop.Data.InvoiceStore": ["Load(int)", "Save(Shop.Billing.Invoice)", "Delete(int)"],
};

/** Shop.Core is the lowest layer; Shop.Data uses it, Shop.Web uses both. Members in the recommended ID form. */
export function shop(): Model {
  const model = makeModel(SHOP, TYPES, EDGES, "Shop.sln");
  const members: Member[] = [];
  for (const t of model.types) {
    for (const rest of MEMBERS[t.qualifiedName] ?? []) {
      const name = rest.replace(/\(.*$/, "");
      members.push({ id: `m:${t.id.slice(2)}.${rest}`, type: t.id, name, kind: rest.includes("(") ? "method" : "property", access: "public", file: 0, start: 2, end: 3, loc: 2 });
    }
  }
  model.members = members;
  return model;
}

export const typeOf = (model: Model, qualifiedName: string): TypeNode => {
  const t = model.types.find((x) => x.qualifiedName === qualifiedName);
  if (!t) throw new Error(`no type ${qualifiedName}`);
  return t;
};

const projectName = (projectId: string) => projectId.slice(2);
const folderOf = (path: string) => (path.includes("/") ? path.slice(0, path.lastIndexOf("/")) : "");

/** Gives a top-level type a new identity; rewrites edges and members. */
function reidentify(model: Model, qualifiedName: string, next: { name?: string; ns?: string; project?: string; file?: string }): Model {
  const m = structuredClone(model);
  const t = typeOf(m, qualifiedName);
  const oldId = t.id;
  if (next.project) t.project = next.project;
  if (next.ns !== undefined) t.ns = next.ns;
  if (next.name) t.name = next.name;
  t.qualifiedName = t.ns === "" ? t.name : `${t.ns}.${t.name}`;
  t.id = `t:${projectName(t.project)}|${t.qualifiedName}`;
  if (next.file) t.files = t.files.map((f) => ({ ...f, path: next.file! }));
  for (const e of m.edges) {
    if (e.from === oldId) e.from = t.id;
    if (e.to === oldId) e.to = t.id;
  }
  for (const x of m.types) if (x.outer === oldId) x.outer = t.id;
  for (const mem of m.members ?? []) {
    if (mem.type !== oldId) continue;
    mem.id = `m:${t.id.slice(2)}${mem.id.slice(2 + oldId.slice(2).length)}`;
    mem.type = t.id;
  }
  return m;
}

/** Renames a type; its file is renamed with it unless `keepFile`. */
export function renameType(model: Model, qualifiedName: string, name: string, keepFile = false): Model {
  const t = typeOf(model, qualifiedName);
  const path = t.files[0]!.path;
  return reidentify(model, qualifiedName, keepFile ? { name } : { name, file: `${folderOf(path)}/${name}.cs` });
}

/** Moves a type to another namespace (and project); its file moves into a folder of that name. */
export function moveType(model: Model, qualifiedName: string, ns: string, project?: string): Model {
  const t = typeOf(model, qualifiedName);
  const p = project ? `p:${project}` : t.project;
  return reidentify(model, qualifiedName, { ns, project: p, file: `${projectName(p)}/${ns.split(".").pop()}/${t.name}.cs` });
}

/** Deletes a type, its members and every edge from or to it. */
export function removeType(model: Model, qualifiedName: string): Model {
  const m = structuredClone(model);
  const id = typeOf(m, qualifiedName).id;
  m.types = m.types.filter((t) => t.id !== id);
  m.edges = m.edges.filter((e) => e.from !== id && e.to !== id);
  if (m.members) m.members = m.members.filter((x) => x.type !== id);
  return m;
}

/** Adds a copy of a type under a new simple name in its namespace (the old one stays): what a careless rename does. */
export function copyType(model: Model, qualifiedName: string, name: string): Model {
  const m = structuredClone(model);
  const t = typeOf(m, qualifiedName);
  const qn = t.ns === "" ? name : `${t.ns}.${name}`;
  const id = `t:${projectName(t.project)}|${qn}`;
  m.types.push({ ...structuredClone(t), id, name, qualifiedName: qn, files: t.files.map((f) => ({ ...f, path: `${folderOf(f.path)}/${name}.cs` })) });
  for (const e of model.edges.filter((x) => x.from === t.id)) m.edges.push({ ...e, from: id });
  for (const mem of (model.members ?? []).filter((x) => x.type === t.id)) m.members!.push({ ...mem, id: `m:${id.slice(2)}${mem.id.slice(2 + t.id.slice(2).length)}`, type: id });
  return m;
}

/** An edit in the body of a type: more lines and one member more. */
export function touchType(model: Model, qualifiedName: string): Model {
  const m = structuredClone(model);
  const t = typeOf(m, qualifiedName);
  t.metrics.loc += 7;
  t.metrics.members += 1;
  m.members?.push({ id: `m:${t.id.slice(2)}.Extra()`, type: t.id, name: "Extra", kind: "method", access: "public", file: 0, start: 1, end: 2, loc: 2 });
  return m;
}

/** A new edge between two types. */
export function addEdge(model: Model, from: string, to: string): Model {
  const m = structuredClone(model);
  m.edges.push({ from: typeOf(m, from).id, to: typeOf(m, to).id, kind: "call", count: 1 });
  return m;
}
