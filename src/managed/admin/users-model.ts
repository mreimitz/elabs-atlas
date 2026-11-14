/**
 * The Users table's rules without any drawing (DG-198), so they are unit-tested on their own:
 * what a person's status is, the sort orders, the search and filters, and which of the folders
 * that need a new owner were left by a suspended person.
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

/** The Status filter: the three statuses, everyone, and suspended people with folders to hand over. */
export const USER_STATUS_FILTERS = [
  "all",
  "active",
  "invited",
  "suspended",
  "handover",
] as const;
export type UserStatusFilter = (typeof USER_STATUS_FILTERS)[number];

/** Which people the server is asked for under a Status filter. */
export function serverStatus(
  filter: UserStatusFilter,
): "all" | "active" | "suspended" | "invited" {
  if (filter === "handover") return "suspended";
  return filter;
}

export const USER_ROLE_FILTERS = ["all", "employee", "administrator"] as const;
export type UserRoleFilter = (typeof USER_ROLE_FILTERS)[number];
export const USER_DIRECTORY_FILTERS = [
  "all",
  "eligible",
  "ineligible",
  "unknown",
] as const;
export type UserDirectoryFilter = (typeof USER_DIRECTORY_FILTERS)[number];

export interface UserFilters {
  needle: string;
  status: UserStatusFilter;
  role: UserRoleFilter;
  directory: UserDirectoryFilter;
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

/** The people matching the search and every filter, among those loaded. */
export function filterUsers(
  users: readonly AdminUser[],
  filters: UserFilters,
  folders: readonly OrphanedFolder[],
): AdminUser[] {
  const needle = filters.needle.trim().toLocaleLowerCase();
  return users.filter((user) => {
    if (needle && !user.displayName.toLocaleLowerCase().includes(needle))
      return false;
    if (filters.role !== "all") {
      if ((filters.role === "administrator") !== isAdministrator(user))
        return false;
    }
    if (filters.directory !== "all" && user.eligibility !== filters.directory)
      return false;
    switch (filters.status) {
      case "active":
      case "invited":
        return personStatus(user) === filters.status;
      case "suspended":
        return user.status === "suspended";
      case "handover":
        return foldersLeftBy(user, folders).length > 0;
      default:
        return true;
    }
  });
}

export const USER_SORT_KEYS = [
  "name",
  "role",
  "status",
  "directory",
  "lastSignIn",
  "sessions",
  "keys",
] as const;
export type UserSortKey = (typeof USER_SORT_KEYS)[number];
export interface UserSort {
  key: UserSortKey;
  direction: "ascending" | "descending";
}

const STATUS_ORDER: Record<PersonStatus, number> = {
  active: 0,
  invited: 1,
  suspended: 2,
};
const DIRECTORY_ORDER = { eligible: 0, unknown: 1, ineligible: 2 } as const;

function compare(a: AdminUser, b: AdminUser, key: UserSortKey): number {
  switch (key) {
    case "role":
      return Number(isAdministrator(a)) - Number(isAdministrator(b));
    case "status":
      return STATUS_ORDER[personStatus(a)] - STATUS_ORDER[personStatus(b)];
    case "directory":
      return DIRECTORY_ORDER[a.eligibility] - DIRECTORY_ORDER[b.eligibility];
    case "lastSignIn":
      // Never signed in sorts before every date.
      return (
        (a.lastSignInAt ? Date.parse(a.lastSignInAt) : -Infinity) -
          (b.lastSignInAt ? Date.parse(b.lastSignInAt) : -Infinity) || 0
      );
    case "sessions":
      return a.activeSessions - b.activeSessions;
    case "keys":
      return a.activeApiKeys - b.activeApiKeys;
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
