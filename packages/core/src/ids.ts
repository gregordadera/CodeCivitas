/**
 * ID helpers.
 *
 * Model IDs are opaque provider strings. The recommended form (used by the sample provider and AICB) is:
 *
 *   p:<ProjectName>                     project
 *   t:<ProjectName>|<TypeKey>           type, TypeKey without "global::", e.g. "Shop.Billing.Invoice<T>"
 *   m:<ProjectName>|<MemberKey>         member, e.g. "Shop.Billing.Invoice<T>.Issue(Shop.Billing.Order)"
 *
 * Nodes that CodeCivitas derives itself use reserved prefixes that providers must not use:
 *
 *   ~root                               the solution ("land")
 *   ~r:<folder>                         region (solution folder)
 *   ~n:<projectId>|<namespace>          district (namespace inside a project)
 */

export const ROOT_ID = "~root";

export function regionId(folder: string): string {
  return `~r:${folder}`;
}

export function namespaceId(projectId: string, ns: string): string {
  return `~n:${projectId}|${ns}`;
}

export function isDerivedId(id: string): boolean {
  return id.startsWith("~");
}

/** Recommended project ID for a project name. */
export function projectId(projectName: string): string {
  return `p:${projectName}`;
}

/** Recommended type ID. */
export function typeId(projectName: string, typeKey: string): string {
  return `t:${projectName}|${typeKey.replace(/^global::/, "")}`;
}

/** Recommended member ID. */
export function memberId(projectName: string, memberKey: string): string {
  return `m:${projectName}|${memberKey.replace(/^global::/, "")}`;
}

/** Parent namespaces of "A.B.C": ["A", "A.B", "A.B.C"]. The global namespace "" has none. */
export function namespaceChain(ns: string): string[] {
  if (ns === "") return [];
  const parts = ns.split(".");
  return parts.map((_, i) => parts.slice(0, i + 1).join("."));
}
