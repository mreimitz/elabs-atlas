/**
 * The Users list's rules without any drawing (DG-198, DG-507), so they are unit-tested on their
 * own: what a person's status is, the sort orders, the search, the filter chips and their counts,
 * and which of the folders that need a new owner were left by a suspended person.
 *
 * "Invited" is derived: the server's `AdminUser.status` is only active or suspended. A person is
 * invited while they have an active invitation and have never signed in (the same rule as
 * `GET /api/v1/admin/users?status=invited`). A person whose invitation was revoked has none and
 * is plainly active; their Last sign-in column says "Never".
 */
import type { AdminUser, OrphanedFolder } from "./guards";
import { isAdministrator } from "./guards";
import { byDisplayName } from "./common";

export type PersonStatus = "active" | "invited" | "suspended";

export function personStatus(
  user: Pick<AdminUser, "status" | "invitation" | "lastSignInAt">,
): PersonStatus {
  if (user.status === "suspended") return "suspended";
  return user.invitation && !user.lastSignInAt ? "invited" : "active";
}

/**
 * The filter chips above the list (DG-507): everyone, the two statuses, administrators, people
 * who never signed in (invited colleagues among them), and suspended people with folders to
 * hand over. One chip is chosen at a time.
 */
export const USER_CHIPS = [
  "all",
  "active",
  "suspended",
  "administrators",
  "not-signed-in",
  "handover",
] as const;
export type UserChip = (typeof USER_CHIPS)[number];

/**
 * Which people the server is asked for under a chip. Active and suspended people are asked for
 * by status, so those lists are complete; the other chips filter everyone loaded so far.
 */
export function chipServerStatus(
  chip: UserChip,
): "all" | "active" | "suspended" {
  if (chip === "active") return "active";
  if (chip === "suspended" || chip === "handover") return "suspended";
  return "all";
}

export interface UserFilters {
  needle: string;
  chip: UserChip;
}
/** Folders that need a new owner and name `user` as a former owner (names are all the server gives). */
export function foldersLeftBy(
  user: Pick<AdminUser, "displayName" | "status">,
  folders: readonly OrphanedFolder[],
): OrphanedFolder[] {
  if (user.status !== "suspended") return [];
  return folders.filter((folder) =>
    folder.formerOwners.some((owner) => owner.displayName === user.displayName),
  );
}

/** Whether another loaded person has the same display name (folders are matched by name). */
export function sharesName(
  user: Pick<AdminUser, "id" | "displayName">,
  users: readonly Pick<AdminUser, "id" | "displayName">[],
): boolean {
  return users.some(
    (other) => other.id !== user.id && other.displayName === user.displayName,
  );
}

/** Whether the search matches the person's name or, where known, their email address. */
export function matchesNeedle(
  user: Pick<AdminUser, "displayName" | "email">,
  needle: string,
): boolean {
  const wanted = needle.trim().toLocaleLowerCase();
  if (!wanted) return true;
  return (
    user.displayName.toLocaleLowerCase().includes(wanted) ||
    (user.email ?? "").toLocaleLowerCase().includes(wanted)
  );
}

/** Whether a person belongs under a chip. Suspended people never count as not signed in yet. */
export function matchesChip(
  user: AdminUser,
  chip: UserChip,
  folders: readonly OrphanedFolder[],
): boolean {
  switch (chip) {
    case "active":
      return personStatus(user) === "active";
    case "suspended":
      return user.status === "suspended";
    case "administrators":
      return isAdministrator(user);
    case "not-signed-in":
      return user.status !== "suspended" && !user.lastSignInAt;
    case "handover":
      return foldersLeftBy(user, folders).length > 0;
    default:
      return true;
  }
}

/** The people matching the search and the chosen chip, among those loaded. */
export function filterUsers(
  users: readonly AdminUser[],
  filters: UserFilters,
  folders: readonly OrphanedFolder[],
): AdminUser[] {
  return users.filter(
    (user) =>
      matchesNeedle(user, filters.needle) &&
      matchesChip(user, filters.chip, folders),
  );
}

/**
 * Each chip's count over the people loaded so far (owner decision 2026-12-01: approximate, no
 * server count). While more pages exist the label says "50+" (`chipCount`).
 */
export function chipCounts(
  users: readonly AdminUser[],
  folders: readonly OrphanedFolder[],
): Record<UserChip, number> {
  const counts = Object.fromEntries(
    USER_CHIPS.map((chip) => [chip, 0]),
  ) as Record<UserChip, number>;
  for (const user of users)
    for (const chip of USER_CHIPS)
      if (matchesChip(user, chip, folders)) counts[chip] += 1;
  return counts;
}

/** A chip's count as shown: "12", or "50+" while more people may be on the next pages. */
export function chipCount(count: number, more: boolean): string {
  return more ? `${count}+` : String(count);
}

export const USER_SORT_KEYS = ["name", "role", "lastSignIn"] as const;
export type UserSortKey = (typeof USER_SORT_KEYS)[number];
export interface UserSort {
  key: UserSortKey;
  direction: "ascending" | "descending";
}

function compare(a: AdminUser, b: AdminUser, key: UserSortKey): number {
  switch (key) {
    case "role":
      return Number(isAdministrator(a)) - Number(isAdministrator(b));
    case "lastSignIn":
      // Never signed in sorts before every date.
      return (
        (a.lastSignInAt ? Date.parse(a.lastSignInAt) : -Infinity) -
          (b.lastSignInAt ? Date.parse(b.lastSignInAt) : -Infinity) || 0
      );
    default:
      return 0;
  }
}

/** The people in the chosen order; equal values fall back to name order, so the order is stable. */
export function sortUsers(
  users: readonly AdminUser[],
  sort: UserSort,
): AdminUser[] {
  const byName = byDisplayName(users);
  if (sort.key === "name")
    return sort.direction === "ascending" ? byName : byName.reverse();
  const sign = sort.direction === "ascending" ? 1 : -1;
  // `byName` is already stable and name-ordered; Array.sort keeps that order for equal keys.
  return [...byName].sort((a, b) => sign * compare(a, b, sort.key));
}
