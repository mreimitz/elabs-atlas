/**
 * DG-506: who has access, as data. Outside Public, Catalog and Design the dialog shows one
 * General access choice (owner decision 2026-11-30, lead readings 2026-12-01):
 *
 * - "listed": only the people listed, a restricted folder without the Everyone signed in grant;
 * - "everyone": that Reader grant is present, the folder's access mode kept as it was;
 * - "parent": the same as the folder above, an inherited folder without the grant.
 *
 * A single item has no restricted mode (its grants add to its folder's): it offers Everyone
 * signed in or Same as its folder, and Everyone signed in is its grant, added or removed. A
 * folder without a parent (a Personal root) offers no Same as.
 *
 * The people who reach it through a folder above are listed after the people listed here, one
 * row per principal, never edited here; a row is hidden when the same principal is listed here
 * with an equal or higher role. A server from DG-506 on says who they are (`inherited`) and the
 * General access value; an older one says neither, and the dialog derives both from what it
 * reads (today's grants, access mode and the folders above), so it works against either.
 */
import {
  EVERYONE_SIGNED_IN,
  type FolderRole,
  type GeneralAccessValue,
  type Grant,
  type InheritedGrant,
  type ManagedFolder,
} from "./guards";
import { principalKey, type InheritedSource } from "./access-model";

export const CHOICE_LABELS = {
  title: "General access",
  listed: "Only people listed",
  listedHint: "Nobody else at your company can open it",
  everyone: "Everyone signed in to Atlas",
  everyoneHint: "Everyone signed in can open it (Reader)",
  parent: (name: string) => `Same as “${name}”`,
  parentHint: (name: string) => `Who has access to “${name}” has access here`,
  parentUnnamed: "Same as the folder above",
  parentUnnamedHint: "Who has access to the folder above has access here",
  through: (name: string) => `Through “${name}”`,
  throughUnnamed: "Through a folder above",
  pending: "New · not shared until Done",
} as const;

export interface GeneralOption {
  value: GeneralAccessValue;
  label: string;
  hint: string;
}

/** Whether a principal is the built-in Everyone signed in to Atlas. */
export function isEveryone(principal: Pick<Grant["principal"], "type">) {
  return principal.type === EVERYONE_SIGNED_IN;
}

/**
 * General access of a folder or item: what the server reported, else derived the same way the
 * server derives it (the grant wins, else the access mode; an item has no restricted mode).
 */
export function generalAccessOf({
  reported,
  kind,
  accessMode,
  grants,
}: {
  reported?: GeneralAccessValue;
  kind: "folder" | "document";
  accessMode: ManagedFolder["accessMode"];
  grants: readonly Pick<Grant, "principal">[];
}): GeneralAccessValue {
  if (reported) return reported;
  if (grants.some((grant) => isEveryone(grant.principal))) return "everyone";
  return kind === "folder" && accessMode === "restricted" ? "listed" : "parent";
}

/**
 * The choices offered. None inside Public, Catalog or Design (`curated`), which keep their own
 * rows. `parent`: the folder above (for an item, its folder), `null` when it has none, its
 * `name` `null` when the person may not read it. A folder without a parent still shows Same as
 * when that is what it is now, so the control never shows a value it does not list.
 */
export function generalOptions({
  kind,
  curated,
  parent,
  current,
}: {
  kind: "folder" | "document";
  curated: boolean;
  parent: { name: string | null } | null;
  current?: GeneralAccessValue;
}): GeneralOption[] {
  if (curated) return [];
  const options: GeneralOption[] = [];
  if (kind === "folder")
    options.push({
      value: "listed",
      label: CHOICE_LABELS.listed,
      hint: CHOICE_LABELS.listedHint,
    });
  options.push({
    value: "everyone",
    label: CHOICE_LABELS.everyone,
    hint: CHOICE_LABELS.everyoneHint,
  });
  if (parent !== null || current === "parent") {
    const name = parent?.name ?? null;
    options.push({
      value: "parent",
      label: name ? CHOICE_LABELS.parent(name) : CHOICE_LABELS.parentUnnamed,
      hint: name
        ? CHOICE_LABELS.parentHint(name)
        : CHOICE_LABELS.parentUnnamedHint,
    });
  }
  return options;
}

/** The rows without Everyone signed in, and that row (the choice stands for it). */
export function splitEveryone<T extends Pick<Grant, "principal">>(
  rows: readonly T[],
): { rows: T[]; everyone: T | null } {
  return {
    rows: rows.filter((row) => !isEveryone(row.principal)),
    everyone: rows.find((row) => isEveryone(row.principal)) ?? null,
  };
}

/** The rows a save sends for a choice: Everyone signed in's Reader row only for "everyone". */
export function rowsForChoice<T extends Pick<Grant, "principal">>(
  rows: readonly T[],
  choice: GeneralAccessValue,
  everyone: T,
): T[] {
  const others = rows.filter((row) => !isEveryone(row.principal));
  return choice === "everyone" ? [...others, everyone] : others;
}

/** The access mode a folder has under a choice; Everyone signed in keeps the one it had. */
export function accessModeFor(
  choice: GeneralAccessValue,
  saved: ManagedFolder["accessMode"],
): ManagedFolder["accessMode"] {
  if (choice === "listed") return "restricted";
  if (choice === "parent") return "inherited";
  return saved;
}

/**
 * What a folder save sends as General access: the choice, when the server reported one (so it
 * takes it), except Same as on a folder without a parent, which the server refuses; then the
 * save sends the access mode, as before DG-506.
 */
export function generalToSend({
  reported,
  choice,
  hasParent,
}: {
  reported: boolean;
  choice: GeneralAccessValue;
  hasParent: boolean;
}): GeneralAccessValue | undefined {
  if (!reported) return undefined;
  if (choice === "parent" && !hasParent) return undefined;
  return choice;
}

const RANK: Record<FolderRole, number> = {
  reader: 0,
  contributor: 1,
  "folder-owner": 2,
};

/** One inherited row as the dialog shows it. */
export interface InheritedRow extends InheritedGrant {
  key: string;
}

/**
 * The access folders above pass down as one list, nearest first: one row per principal with the
 * highest role met on the walk (on a tie, the nearest folder). The client's own walk (a server
 * before DG-506, and Public) gives the folders with their grants; a folder whose people the
 * person may not read is `unreadable`.
 */
export function inheritedFromSources(sources: readonly InheritedSource[]): {
  rows: InheritedGrant[];
  unreadable: Pick<ManagedFolder, "id" | "name">[];
} {
  const best = new Map<string, InheritedGrant>();
  const unreadable: Pick<ManagedFolder, "id" | "name">[] = [];
  for (const { folder, rows } of sources) {
    if (rows === null) {
      unreadable.push({ id: folder.id, name: folder.name });
      continue;
    }
    for (const row of rows) {
      const key = principalKey(row.principal);
      const seen = best.get(key);
      if (seen && RANK[seen.role] >= RANK[row.role]) continue;
      best.set(key, {
        principal: row.principal,
        role: row.role,
        through: { folderId: folder.id, name: folder.name || null },
      });
    }
  }
  return { rows: [...best.values()], unreadable };
}

/**
 * The inherited rows to show beside the people `listed` here: a row is hidden when the same
 * principal is listed with an equal or higher role (it says nothing more there).
 */
export function visibleInherited(
  inherited: readonly InheritedGrant[],
  listed: readonly Pick<Grant, "principal" | "role">[],
): InheritedRow[] {
  const here = new Map(
    listed.map((row) => [principalKey(row.principal), row.role]),
  );
  const shown: InheritedRow[] = [];
  const seen = new Set<string>();
  for (const row of inherited) {
    const key = principalKey(row.principal);
    if (seen.has(key)) continue;
    seen.add(key);
    const role = here.get(key);
    if (role !== undefined && RANK[role] >= RANK[row.role]) continue;
    shown.push({ ...row, key: `inherited:${key}` });
  }
  return shown;
}

/** An inherited row's one muted line: the folder it comes through. */
export function throughLine(through: InheritedGrant["through"]): string {
  return through.name
    ? CHOICE_LABELS.through(through.name)
    : CHOICE_LABELS.throughUnnamed;
}
