/**
 * The active organization pack's catalog curation settings (docs/organization-pack.md, "Curation
 * tooling"): `pack/<id>/curation/settings.json` names the curation data files beside it, the
 * collection's subject folders, its importer source layout and its artwork paint. The manifest's
 * `catalog.curation` names the collection itself (vendor, id prefix, icon set, retired folder).
 * The curation scripts (curate-pack-catalog.mjs, import-pack-catalog-icons.mjs) read every
 * organization constant from these two; a pack without the settings has nothing to curate.
 */
import { existsSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { loadOrganizationPack } from "../server/organization-pack.mjs";

export class PackCurationError extends Error {}

const readJson = (path) => JSON.parse(readFileSync(path, "utf8"));
const cache = new Map();

/** The active pack's curation, or a PackCurationError naming what is missing. */
export function packCuration(root) {
  const key = resolve(root);
  if (cache.has(key)) return cache.get(key);
  const pack = loadOrganizationPack({ root });
  const folder = join(pack.directory, "curation");
  const settingsFile = join(folder, "settings.json");
  if (!existsSync(settingsFile))
    throw new PackCurationError(
      `Organization pack "${pack.id}" has no catalog curation (pack/${pack.id}/curation/settings.json); nothing to curate.`,
    );
  const collection = pack.manifest.catalog?.curation;
  if (!collection?.iconSet || !collection.idPrefix || !collection.vendor)
    throw new PackCurationError(
      `Organization pack "${pack.id}" names no curated collection (catalog.curation vendor, idPrefix and iconSet).`,
    );
  const sets = (pack.manifest.icons?.sets ?? []).map((set) => set.name);
  const escape = (word) => word.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const served = sets.length
    ? new RegExp(`^public/icons/(${sets.map(escape).join("|")})/`)
    : null;
  const curation = {
    pack,
    settings: readJson(settingsFile),
    collection,
    /** A file beside the settings, by name. */
    file: (name) => join(folder, name),
    /** The served path of the collection's provenance manifest. */
    provenance: `public/icons/${collection.iconSet}/provenance.json`,
    /**
     * The file behind a recorded icon path: provenance records `public/icons/<set>/…`, the path
     * the app serves as `/icons/<set>/…`; a pack icon set's files live in the pack
     * (`pack/<id>/icons/<set>/…`), which the build copies to that URL.
     */
    iconFile: (path) =>
      resolve(
        root,
        served
          ? String(path).replace(served, `pack/${pack.id}/icons/$1/`)
          : String(path),
      ),
  };
  cache.set(key, curation);
  return curation;
}

/** Run a curation command line: a missing curation exits 1 with its message, not a stack. */
export async function runCurationCli(main) {
  try {
    await main();
  } catch (error) {
    if (!(error instanceof PackCurationError)) throw error;
    console.error(error.message);
    process.exitCode = 1;
  }
}
