/**
 * Strict guards for the bulk administration routes (DG-198, owner decision 2026-10-24):
 * `POST /api/v1/admin/bulk/suspension` → `BulkSuspensionResult` and
 * `POST /api/v1/admin/bulk/sign-out` → `BulkSignOutResult`. Both answer one entry per
 * requested person, in request order. Exact keys and bounds: a deviating body is refused.
 */
import { array, etagValue, integer, shape, uuid } from "../guards";
import { parseAdminUser, type AdminUser } from "./guards";

/** The most people one bulk request may name (`maxItems` in the contract). */
export const BULK_MAX = 50;

export interface BulkSuspended {
  user: AdminUser;
  /** The person's new ETag. */
  etag: string;
}

export interface BulkSignedOut {
  subjectId: string;
  revokedSessions: number;
  revokedApiKeys: number;
}

export function parseBulkSuspensionResult(
  value: unknown,
  where = "BulkSuspensionResult",
): BulkSuspended[] {
  const v = shape(value, where, ["items"]);
  return array(v.items, `${where}.items`, BULK_MAX, (item, at) => {
    const entry = shape(item, at, ["user", "etag"]);
    return {
      user: parseAdminUser(entry.user, `${at}.user`),
      etag: etagValue(entry.etag, `${at}.etag`),
    };
  });
}

export function parseBulkSignOutResult(
  value: unknown,
  where = "BulkSignOutResult",
): BulkSignedOut[] {
  const v = shape(value, where, ["items"]);
  return array(v.items, `${where}.items`, BULK_MAX, (item, at) => {
    const entry = shape(item, at, [
      "subjectId",
      "revokedSessions",
      "revokedApiKeys",
    ]);
    const count = (field: unknown, name: string) =>
      integer(field, `${at}.${name}`, 0, Number.MAX_SAFE_INTEGER);
    return {
      subjectId: uuid(entry.subjectId, `${at}.subjectId`, 36),
      revokedSessions: count(entry.revokedSessions, "revokedSessions"),
      revokedApiKeys: count(entry.revokedApiKeys, "revokedApiKeys"),
    };
  });
}
