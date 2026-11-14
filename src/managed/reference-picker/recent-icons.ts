/**
 * DG-202: the catalog entries a person inserted from the reference picker, newest first, for the
 * picker's Icons view (owner 2026-10-27: Recent shows only there, and "used" means inserted).
 * Kept per signed-in account in this browser (`account-storage.ts`, removed at sign-out); only
 * catalog names are stored.
 */
import { readAccountValue, writeAccountValue } from "../account-storage";

export const RECENT_ICONS_LIMIT = 12;

/** The account storage name (`atlas.managed.recent-icons.v1:<tenant>:<subject>`). */
export const RECENT_ICONS_STORAGE_NAME = "recent-icons";

/** A catalog name a `catalog/` reference can hold (`aws/storage/simple-storage-service`). */
const CATALOG_NAME = /^[a-z0-9][a-z0-9-]*(?:\/[a-z0-9][a-z0-9-]*){1,8}$/;

const isList = (value: unknown): value is unknown[] => Array.isArray(value);

/** The account's recent icons: valid names only, once each, newest first, capped. */
export function recentIcons(): string[] {
  const names: string[] = [];
  for (const value of readAccountValue(RECENT_ICONS_STORAGE_NAME, isList, [])) {
    if (typeof value !== "string" || !CATALOG_NAME.test(value)) continue;
    if (!names.includes(value)) names.push(value);
  }
  return names.slice(0, RECENT_ICONS_LIMIT);
}

/** The catalog entry `name` was inserted: it leads the list. */
export function rememberIcon(name: string): void {
  if (!CATALOG_NAME.test(name)) return;
  writeAccountValue(
    RECENT_ICONS_STORAGE_NAME,
    [name, ...recentIcons().filter((known) => known !== name)].slice(
      0,
      RECENT_ICONS_LIMIT,
    ),
  );
}

/** The catalog name a directive inserts, if it inserts a catalog entry. */
export function insertedIcon(spec: {
  name: string;
  attributes: Readonly<Record<string, string>>;
}): string | null {
  const ref = spec.attributes.ref;
  return spec.name === "catalog" && ref?.startsWith("catalog/")
    ? ref.slice("catalog/".length)
    : null;
}
