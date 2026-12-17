/**
 * Members as the last level of the panel Structure, in both views: a type opens to its methods,
 * properties, fields and the rest, in the order of the source text. They come with the details of the type
 * (`details.request`), asked when the type is opened, never for the whole solution. In the view by folders a type
 * row of one file shows only the members of that file. Without DOM, tested in Node.
 *
 * A member entry points at the member's model ID (`target`) and names its type (`owner`): a pick selects the building
 * and its floor, the pointer lights up the building.
 */

import { shortNameOfId } from "@codecivitas/core";
import type { TypeDetails } from "@codecivitas/core";
import { memberLabel } from "./code.js";
import { memberLook } from "./structure-look.js";
import type { TreeEntry, TreeSource } from "./structure-tree.js";

/** Where the members come from: the details the window holds, and a way to ask for them once. */
export interface MemberLayer {
  /** The details of a type when known now, else null. */
  details(typeId: string): TypeDetails | null;
  /** The details of the type could not be had (the server refused): the type shows no members. */
  failed(typeId: string): boolean;
  /** Asks for the details of a type; asking twice is the layer's to avoid. */
  request(typeId: string): void;
  /** The types whose details are known now: the filter searches their members only. */
  loaded(): Iterable<string>;
  /** Changes whenever `details` or `failed` would answer differently; lets a large tree skip asking per entry. */
  version(): number;
}

export type MemberEntry = TreeEntry & { owner: string; file: number; member: NonNullable<TreeEntry["member"]> };

/**
 * The members of a type in source order (file, then line). `file`: only those of that file of the type (a row of
 * the view by folders), with `loose` also those without a known file (they stand under the type's first file);
 * -1 or undefined: all (a type without a file, or the row under its markup file, stands for the whole type).
 */
export function membersIn(details: TypeDetails, file?: number, loose = false): TypeDetails["members"] {
  let list = details.members;
  if (file !== undefined && file >= 0) list = list.filter((m) => m.file === file || (loose && m.file === null));
  return [...list].sort((a, b) => (a.file ?? Infinity) - (b.file ?? Infinity) || a.start - b.start || a.end - b.end || (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
}

/** The short name of a type for constructor rows: "Invoice" of "Shop.Billing.Invoice<T>". */
function simpleName(details: TypeDetails): string {
  const path = shortNameOfId(details.id);
  if (path !== null) return path;
  const q = details.qualifiedName.replace(/<.*$/, "");
  return q.slice(q.lastIndexOf(".") + 1);
}

/** Separator between a type's key and a member's ID in a member's key; never part of a model ID or a path. */
const SEP = "\u001f";

/**
 * `base` with the members of every type as its last level. The entries of `base` that stand for a type become
 * branches; their children are the base's own (nested types in a file) followed by the members, or null until the
 * details are there. Built anew is not needed when details arrive: the source reads the layer each time and keeps
 * what it made per details object.
 */
export function withMembers(base: TreeSource, layer: MemberLayer): TreeSource {
  const made = new Map<string, { of: TypeDetails | null; failed: boolean; keys: string[] | null }>();
  const memberEntries = new Map<string, MemberEntry>();
  const typeEntries = new Map<string, { from: TreeEntry; version: number; e: TreeEntry }>();
  const isType = (e: TreeEntry | undefined): e is TreeEntry & { target: string } => e !== undefined && e.kind === "building" && e.target !== null;

  /** The member keys under a type entry, or null while its details are not there. */
  const membersOf = (e: TreeEntry & { target: string }): string[] | null => {
    const d = layer.details(e.target);
    const failed = d === null && layer.failed(e.target);
    const was = made.get(e.key);
    if (was && was.of === d && was.failed === failed) return was.keys;
    let keys: string[] | null = null;
    if (d) {
      const type = simpleName(d);
      keys = membersIn(d, e.file, !e.parts || e.parts.at === 1).map((m) => {
        const key = `${e.key}${SEP}${m.id}`;
        // The name for the filter; the row shows the declaration as Visual Studio writes it.
        const look = memberLook(m, type, d.kind);
        memberEntries.set(key, { key, label: memberLabel(m.name, m.kind, type), display: look.text, kind: "member", target: m.id, branch: false, owner: e.target, file: m.file ?? -1, member: { kind: m.kind, access: m.access, icon: look.icon } });
        return key;
      });
    } else if (failed) keys = [];
    made.set(e.key, { of: d, failed, keys });
    return keys;
  };
  const ownerKey = (key: string) => {
    const at = key.lastIndexOf(SEP);
    return at < 0 ? null : key.slice(0, at);
  };

  return {
    id: base.id,
    roots: () => base.roots(),
    entry(key) {
      if (key.includes(SEP)) {
        const owner = ownerKey(key)!;
        const e = memberEntries.get(key);
        if (e) return e;
        // A key kept from before (a reload): its entry follows once the type's members are there.
        const type = base.entry(owner);
        if (isType(type)) membersOf(type);
        return memberEntries.get(key);
      }
      const e = base.entry(key);
      if (!isType(e)) return e;
      // Nothing known changed since this entry was made: as it was (the filter asks every entry of a large tree).
      const version = layer.version();
      const was = typeEntries.get(key);
      if (was && was.from === e && was.version === version) return was.e;
      // A type is a branch until its members are known to be none (and it holds no nested types).
      const keys = membersOf(e);
      const branch = e.branch || keys === null || keys.length > 0;
      const shown = was && was.from === e && was.e.branch === branch ? was.e : branch === e.branch ? e : { ...e, branch };
      typeEntries.set(key, { from: e, version, e: shown });
      return shown;
    },
    children(key) {
      if (key.includes(SEP)) return [];
      const e = base.entry(key);
      const own = base.children(key);
      if (!isType(e)) return own;
      const members = membersOf(e);
      if (members === null || own === null) return null;
      return own.length === 0 ? members : [...own, ...members];
    },
    load(key) {
      const e = base.entry(key);
      if (isType(e) && membersOf(e) === null) layer.request(e.target);
      else base.load?.(key);
    },
    parent(key) {
      return key.includes(SEP) ? ownerKey(key) : base.parent(key);
    },
    entriesOf(target) {
      return base.entriesOf(target);
    },
    all() {
      const out = [...base.all()];
      // Members only where they are loaded: the filter says so.
      for (const id of layer.loaded()) {
        for (const key of base.entriesOf(id)) {
          const e = base.entry(key);
          if (isType(e)) for (const k of membersOf(e) ?? []) out.push(k);
        }
      }
      return out;
    },
  };
}

/** The member key under a type entry, for marking the member being read. */
export function memberKey(typeKey: string, memberId: string): string {
  return `${typeKey}${SEP}${memberId}`;
}
