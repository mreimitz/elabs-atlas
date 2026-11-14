/**
 * Values of the active organization pack for the browser scripts in tests/ (Playwright and
 * agent-browser runs in plain Node): the stored theme names, the browser storage keys and the
 * pack's sample data for scenarios that show the organization's own content. A script names no
 * organization: it reads these, and `ATLAS_PACK` chooses the pack as it does for the app.
 *
 * Sample data that only the organization's content makes true (its starter diagrams, their titles
 * and node ids) lives in the pack, at `pack/<id>/checks/fixtures/tests/<name>`. A pack without the
 * file stops the script with a message naming the pack and the file.
 */
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { loadOrganizationPack } from "../server/organization-pack.mjs";

const active = loadOrganizationPack();

/** The active pack's id. */
export const PACK_ID = active.id;
/** The active pack's stored light and dark theme names. */
export const LIGHT_THEME = active.manifest.theme.schemes.light;
export const DARK_THEME = active.manifest.theme.schemes.dark;
/** Both stored theme names, light first. */
export const THEMES = [LIGHT_THEME, DARK_THEME];
/** The stored theme name of `scheme` (`"dark"`, otherwise light). */
export const themeValue = (scheme) =>
  scheme === "dark" ? DARK_THEME : LIGHT_THEME;
/** The browser storage keys of the active pack (`theme.storagePrefix`). */
export const THEME_KEY = `${active.manifest.theme.storagePrefix}-theme`;
export const THEME_PREFERENCE_KEY = `${active.manifest.theme.storagePrefix}-theme-preference`;

/**
 * A browser init script (`context.addInitScript(PACK_INIT_SCRIPT)`, registered before the
 * scripts that read it) that gives the page `globalThis.__atlasPack`: `{ themeKey,
 * preferenceKey, light, dark }`, so an init script that runs in the page can write the pack's
 * storage keys and theme names.
 */
export const PACK_INIT_SCRIPT = `globalThis.__atlasPack = Object.freeze(${JSON.stringify(
  {
    themeKey: THEME_KEY,
    preferenceKey: THEME_PREFERENCE_KEY,
    light: LIGHT_THEME,
    dark: DARK_THEME,
  },
)});`;

/** The path of the pack's sample file `name` under `checks/fixtures/tests/`. */
export const packFixturePath = (name) =>
  join(active.directory, "checks", "fixtures", "tests", name);

/** The pack's sample data `name` (JSON parsed, other files as text), or a thrown error. */
export function packFixture(name) {
  const path = packFixturePath(name);
  if (!existsSync(path))
    throw new Error(
      `This script needs the sample data ${name} of the active pack; pack/${PACK_ID}/checks/fixtures/tests/${name} does not exist.`,
    );
  const text = readFileSync(path, "utf8");
  return name.endsWith(".json") ? JSON.parse(text) : text;
}

/** The active pack's organization name (`organization.name`), as the app's wording shows it. */
export const ORGANIZATION_NAME = active.manifest.organization.name;

/**
 * The active pack's spelling of the base dialect value `base` in its alias table `table` (`keys`,
 * `themes`, `styles`, `issueCodes`), or `base` itself when the pack spells it the base way.
 */
export const packAlias = (table, base) =>
  Object.entries(active.manifest.dialect?.aliases?.[table] ?? {}).find(
    ([, value]) => value === base,
  )?.[0] ?? base;

/** The active pack's theme family (`dialect.themeFamily`: `{ name, hero }`), or null. */
export const THEME_FAMILY = active.manifest.dialect?.themeFamily ?? null;

/** The active pack's theme family, or a thrown error for a pack without one. */
export function themeFamily() {
  if (!THEME_FAMILY)
    throw new Error(
      `This script shows the organization's theme family; the active pack (${PACK_ID}) has none (dialect.themeFamily).`,
    );
  return THEME_FAMILY;
}

/** The active pack's guidance text `key` (`guidance.text`), or a thrown error. */
export function packText(key) {
  const text = active.manifest.guidance?.text?.[key];
  if (text === undefined)
    throw new Error(
      `This script needs the guidance text ${key}; the active pack (${PACK_ID}) has none.`,
    );
  return text;
}

/** The absolute path of `rel` (`templates/x.yaml`) in the active pack's starter folder. */
export function packStarterFile(rel) {
  const folder = active.manifest.starters?.folder;
  if (!folder)
    throw new Error(
      `This script edits the starter ${rel}; the active pack (${PACK_ID}) ships no starters.`,
    );
  return join(active.directory, folder, rel);
}

/** The absolute path of `rel` inside the active pack's directory. */
export const packFile = (rel) => join(active.directory, rel);

/** A regular expression that matches `text` literally. */
export const textPattern = (text) =>
  new RegExp(text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
