/**
 * The Access dialog's people list as data (DG-134). Outside Public every explicit grant counts
 * and is edited with the roles its principal may hold. Inside Public only a person's Co-owner
 * grant on an ordinary folder counts (`server/managed/policy.mjs`): any other grant there is
 * listed as having no effect and the next save drops it, because the server refuses to store
 * one below the Public root. A hidden Public folder (owner request 2026-11-06: a folder
 * published for chosen people) is the one exception: there a person's Reader grant counts too.
 */
import {
  EVERYONE_SIGNED_IN,
  type FolderRole,
  type Grant,
  type ManagedFolder,
} from "./guards";

export interface AccessRow {
  key: string;
  principal: Grant["principal"];
  role: FolderRole;
  /** Read from the server; `false` for a row added in the dialog (`CHOICE_LABELS.pending`). */
  saved: boolean;
  /** Inside Public, a grant other than a person's Co-owner grant: no effect, dropped on save. */
  inert: boolean;
}

const ALL_ROLES: FolderRole[] = ["reader", "contributor", "folder-owner"];

/** `hidden`: the folder is a hidden Public folder, where a person's Reader grant counts too. */
function countsInPublic(
  grant: Pick<Grant, "principal" | "role">,
  hidden = false,
): boolean {
  return (
    grant.principal.type === "user" &&
    (grant.role === "folder-owner" || (hidden && grant.role === "reader"))
  );
}

/** The rows for a folder's explicit grants, in the server's order. */
export function accessRows(
  grants: readonly Grant[],
  inPublic: boolean,
  hidden = false,
): AccessRow[] {
  return grants.map((grant) => ({
    key: grant.id,
    principal: grant.principal,
    role: grant.role,
    saved: true,
    inert: inPublic && !countsInPublic(grant, hidden),
  }));
}

/** The rows a save sends: every row that counts. */
export function rowsToSave(rows: readonly AccessRow[]): AccessRow[] {
  return rows.filter((row) => !row.inert);
}

/**
 * The roles a listed principal may be given. Everyone signed in reads only and a group never
 * owns a folder; inside Public a person is a Co-owner or not listed, and nothing else is offered.
 */
export function rolesFor(
  type: Grant["principal"]["type"],
  inPublic: boolean,
  hidden = false,
): FolderRole[] {
  if (inPublic) return type === "user" ? addRoles(true, hidden) : [];
  if (type === EVERYONE_SIGNED_IN) return ["reader"];
  if (type === "group") return ["reader", "contributor"];
  return ALL_ROLES;
}

/** The roles the add row offers for the people found; a hidden Public folder adds Reader. */
export function addRoles(inPublic: boolean, hidden = false): FolderRole[] {
  if (!inPublic) return ALL_ROLES;
  return hidden ? ["reader", "folder-owner"] : ["folder-owner"];
}

/** A row for a principal added in the dialog. */
export function newRow(
  principal: Grant["principal"],
  role: FolderRole,
): AccessRow {
  return {
    key: `new:${principal.type}:${principal.objectId}`,
    principal,
    role,
    saved: false,
    inert: false,
  };
}

/**
 * Whether a save that removes the person's own Co-owner row must be confirmed first: only when
 * they would stop managing the folder. Inside Public an administrator manages it by role, and a
 * co-owner of a folder above it keeps managing it.
 */
export function confirmLeaving({
  leaving,
  inPublic,
  administrator,
  coOwnsAbove,
}: {
  leaving: boolean;
  inPublic: boolean;
  administrator: boolean;
  coOwnsAbove: boolean;
}): boolean {
  return leaving && !(inPublic && (administrator || coOwnsAbove));
}

/** The roles from least to most: a move down the list is a demotion. */
const RANK: Record<FolderRole, number> = {
  reader: 0,
  contributor: 1,
  "folder-owner": 2,
};

/** Whether `to` gives less than `from` (DG-197: a demotion asks first, on the row). */
export function lowersRole(from: FolderRole, to: FolderRole): boolean {
  return RANK[to] < RANK[from];
}

/**
 * A change to a saved row that asks first, on the row itself (DG-197): removing it, or giving
 * it a lower role. Nothing is written by confirming; Done writes.
 */
export type RowConfirm =
  | { key: string; kind: "remove" }
  | { key: string; kind: "demote"; role: FolderRole };

/** Whether a change to `row` asks first: only a row read from the server does. */
export function asksFirst(
  row: Pick<AccessRow, "saved" | "role">,
  change: { kind: "remove" } | { kind: "role"; role: FolderRole },
): boolean {
  if (!row.saved) return false;
  return change.kind === "remove" || lowersRole(row.role, change.role);
}

/** A principal's directory identity, the same for its saved row and a re-added one. */
export function principalKey(
  principal: Pick<Grant["principal"], "type" | "objectId">,
): string {
  return `${principal.type}:${principal.objectId}`;
}

/**
 * Access a folder receives from above (DG-197): a folder above it whose grants reach it, and
 * those grants as rows (`null` when the person may not read them). Never edited here; Manage
 * opens that folder's own dialog.
 */
export interface InheritedSource<
  F extends InheritanceFolder = InheritanceFolder,
> {
  folder: F;
  rows: AccessRow[] | null;
}

export type InheritanceFolder = Pick<
  ManagedFolder,
  "id" | "parentId" | "name" | "accessMode" | "slot"
>;

/**
 * The folders whose access reaches `folder`, nearest first. Outside Public a folder inherits
 * from its parent unless it is restricted, and a restricted folder above it is the last one
 * that counts. Inside Public only the co-owners of the ordinary folders up to the Public root
 * count (`coOwnsPublicFolder`); the root and the fixed folders list nobody. A hidden Public
 * folder (restricted, owner request 2026-11-06) is a boundary there too: it receives nothing
 * (the server keeps the co-owners above it as its own), and it is the last folder that counts
 * for a folder inside it.
 */
export function inheritanceChain<F extends InheritanceFolder>(
  folder: F,
  folders: readonly F[],
  inPublic: boolean,
): F[] {
  const byId = new Map(folders.map((f) => [f.id, f]));
  const chain: F[] = [];
  if (
    folder.accessMode === "restricted" &&
    (!inPublic || folder.slot === undefined)
  )
    return chain;
  let parent = folder.parentId ? byId.get(folder.parentId) : undefined;
  for (let depth = 0; parent && depth < 64; depth += 1) {
    if (inPublic) {
      if (parent.slot === "public-root" || parent.slot === "catalog-root")
        break;
      if (parent.slot === undefined) chain.push(parent);
      if (parent.slot === undefined && parent.accessMode === "restricted")
        break;
    } else {
      chain.push(parent);
      if (parent.accessMode === "restricted") break;
    }
    parent = parent.parentId ? byId.get(parent.parentId) : undefined;
  }
  return chain;
}

/**
 * The rows a folder above passes down: inside Public only a person's Co-owner grant, and from
 * a hidden Public folder (`hidden`) a person's Reader grant too.
 */
export function inheritedRows(
  folderId: string,
  grants: readonly Grant[],
  inPublic: boolean,
  hidden = false,
): AccessRow[] {
  return grants
    .filter((grant) => !inPublic || countsInPublic(grant, hidden))
    .map((grant) => ({
      key: `inherited:${folderId}:${grant.id}`,
      principal: grant.principal,
      role: grant.role,
      saved: true,
      inert: false,
    }));
}

const ROLE_NOUNS: Record<FolderRole, readonly [string, string]> = {
  reader: ["reader", "readers"],
  contributor: ["contributor", "contributors"],
  "folder-owner": ["co-owner", "co-owners"],
};

const noun = (role: FolderRole, count: number) =>
  ROLE_NOUNS[role][count === 1 ? 0 : 1];

export const SUMMARY_LABELS = {
  added: (count: number, role: FolderRole) => `+${count} ${noun(role, count)}`,
  removed: (count: number, role: FolderRole) =>
    `−${count} ${noun(role, count)}`,
  roles: (count: number) =>
    count === 1 ? "1 role changed" : `${count} roles changed`,
  restricted: "restricted to the people listed",
  inherited: "inherits access from above",
  owner: (name: string) => `new owner: ${name}`,
} as const;

/**
 * DG-197: what Done applies, in one line ("+1 contributor", "+1 reader, 1 role changed"), or
 * `null` when nothing changed. `before` and `after` are the rows that count (`rowsToSave`):
 * a grant with no effect in Public is not a change of anyone's access.
 */
export function changeSummary({
  before,
  after,
  modeBefore,
  modeAfter,
  owner,
}: {
  before: readonly Pick<AccessRow, "principal" | "role">[];
  after: readonly Pick<AccessRow, "principal" | "role">[];
  modeBefore?: ManagedFolder["accessMode"];
  modeAfter?: ManagedFolder["accessMode"];
  /** The name of the staged new owner of a diagram. */
  owner?: string | null;
}): string | null {
  const was = new Map(before.map((row) => [principalKey(row.principal), row]));
  const now = new Map(after.map((row) => [principalKey(row.principal), row]));
  const added = new Map<FolderRole, number>();
  const removed = new Map<FolderRole, number>();
  let changed = 0;
  for (const [key, row] of now) {
    const old = was.get(key);
    if (!old) added.set(row.role, (added.get(row.role) ?? 0) + 1);
    else if (old.role !== row.role) changed += 1;
  }
  for (const [key, row] of was)
    if (!now.has(key)) removed.set(row.role, (removed.get(row.role) ?? 0) + 1);
  const parts: string[] = [];
  for (const role of ALL_ROLES) {
    const count = added.get(role);
    if (count) parts.push(SUMMARY_LABELS.added(count, role));
  }
  for (const role of ALL_ROLES) {
    const count = removed.get(role);
    if (count) parts.push(SUMMARY_LABELS.removed(count, role));
  }
  if (changed > 0) parts.push(SUMMARY_LABELS.roles(changed));
  if (
    modeBefore !== undefined &&
    modeAfter !== undefined &&
    modeBefore !== modeAfter
  )
    parts.push(
      modeAfter === "restricted"
        ? SUMMARY_LABELS.restricted
        : SUMMARY_LABELS.inherited,
    );
  if (owner) parts.push(SUMMARY_LABELS.owner(owner));
  if (parts.length === 0) return null;
  const line = parts.join(", ");
  return line.charAt(0).toUpperCase() + line.slice(1);
}
