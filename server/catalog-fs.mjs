/**
 * The repository catalog on disk, read-only: `catalog/<vendor>.yaml` (one per icon pack),
 * `catalog/parts/<vendor>.yaml` (hand-written preset nodes), `catalog/.folders.yaml` and
 * `catalog/images/<slug>.svg|png` (the `custom` pack), with the active organization pack's
 * catalog layered over them (DG-347).
 *
 * `readAll` merges them with the icon names into the `CatalogEntry` list the app reads, through
 * `mergeCatalog` in the pure core. Repository scripts (`pnpm dialect:upgrade`,
 * `scripts/kind-baseline.mjs`) and the tests that compare the hosted catalog with the release
 * catalog read it. DG-113 removed its writers with the local mode (owner decision 2026-10-10):
 * the hosted catalog is written through `server/managed/catalog-services.mjs`, and
 * `server/managed/` never imports this module (`scripts/tests/managed-boundary.test.mjs`).
 */
import { existsSync, promises as fs } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  assertVendorName,
  CatalogError,
  CUSTOM_VENDOR,
  MAX_BATCH,
  mergeCatalog,
  missingEntries,
  titleCase,
} from "./catalog-core.mjs";
import { layeredCatalogTexts } from "./pack-catalog-files.mjs";

// The pure readers, validators and constants live in `catalog-core.mjs`; the names the scripts
// and tests import from here stay exported from here.
export {
  catalogBrief,
  catalogEntryDetail,
  CATALOG_KINDS,
  DIAGRAM_KINDS,
  fieldProblems,
  KINDS,
  MAX_BATCH,
  search,
} from "./catalog-core.mjs";

const APP = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const CATALOG_ROOT = path.join(APP, "catalog");
const INDEX_FILE = path.join(APP, "public", "icons", "index.json");
const IMAGES_ROOT = path.join(CATALOG_ROOT, "images");
const IMAGE_FILE = /^([a-z0-9][a-z0-9-]*)\.(svg|png)$/;

async function readText(abs) {
  try {
    return await fs.readFile(abs, "utf8");
  } catch (error) {
    if (error?.code === "ENOENT") return null;
    throw error;
  }
}
/**
 * DG-97: the uploaded images as index entries, `{ "custom/<slug>": { path, label, pack } }`, the
 * shape `scripts/build-icon-index.mjs` writes. An SVG wins over a PNG of the same slug.
 */
export async function customIcons() {
  const files = await fs
    .readdir(IMAGES_ROOT, { withFileTypes: true })
    .catch(() => []);
  const out = {};
  for (const file of files
    .filter((f) => f.isFile())
    .map((f) => f.name)
    .sort()) {
    const match = IMAGE_FILE.exec(file);
    if (!match) continue;
    out[`${CUSTOM_VENDOR}/${match[1]}`] = {
      path: `/icons/${CUSTOM_VENDOR}/${file}`,
      label: titleCase(match[1]),
      pack: CUSTOM_VENDOR,
    };
  }
  return Object.fromEntries(
    Object.entries(out).sort(([a], [b]) => (a < b ? -1 : 1)),
  );
}

/**
 * `public/icons/index.json` (`{ "aws/lambda": { path, label, pack } }`) with the organization
 * pack's icon sets (DG-347) plus the uploaded images.
 */
async function readIndex() {
  return {
    ...(await shippedIconIndex()),
    ...(await customIcons()),
  };
}

/** DG-347: the base icon index with the active organization pack's sets layered in. */
async function shippedIconIndex() {
  if (!existsSync(path.join(APP, "pack")))
    return JSON.parse(await fs.readFile(INDEX_FILE, "utf8"));
  const [{ loadOrganizationPack }, { layeredIconIndex }] = await Promise.all([
    import("./organization-pack.mjs"),
    import("./organization-pack-plugin.mjs"),
  ]);
  return layeredIconIndex(loadOrganizationPack({ root: APP }));
}

/**
 * DG-97: the caller's icon names (the app's `ICON_NAMES`) with exactly the uploaded images on
 * disk now: an image deleted by hand is no longer known, even if the caller still lists it.
 */
async function knownIcons(iconNames) {
  const uploaded = `${CUSTOM_VENDOR}/`;
  return new Set([
    ...[...iconNames].filter((name) => !name.startsWith(uploaded)),
    ...Object.keys(await customIcons()),
  ]);
}

/** The icon packs (`aws`, `azure`, …): the vendors a catalog file may exist for. */
export async function packs() {
  return [
    ...new Set(Object.values(await readIndex()).map((e) => e.pack)),
  ].sort();
}

/**
 * Every catalog entry: one per icon name (`iconNames`, the app's own `ICON_NAMES` — index
 * plus `lucide/*`), overlaid with `catalog/<vendor>.yaml`, plus every part. A file that does
 * not parse, an entry without a valid kind, or a bad part is skipped and reported in
 * `problems` — one broken file never hides the rest of the catalog. The merge itself is
 * `mergeCatalog` in the pure core.
 *
 * @param {ReadonlySet<string>} iconNames
 */
export async function readAll(iconNames) {
  const index = await readIndex();
  iconNames = await knownIcons(iconNames);
  // DG-347: the active organization pack's catalog layers over the files here.
  const layered = await layeredCatalogTexts({ root: APP });
  const vendors = new Map(Object.entries(layered.vendors));
  const parts = new Map(Object.entries(layered.parts));
  const hierarchyText = layered.hierarchy;
  const images = await customIcons();
  return mergeCatalog({
    index,
    iconNames,
    vendors,
    parts,
    hierarchyText,
    images,
  });
}

/**
 * Entries of `vendor` the fill loop still has to write: not curated, and no description or
 * docs. `total` counts all of them; `missing` is the next `limit` in slug order after
 * `after` (so a slug the model skips never blocks the loop).
 */
export async function missing(
  vendor,
  iconNames,
  { limit = MAX_BATCH, after } = {},
) {
  await assertVendor(vendor);
  const { entries } = await readAll(iconNames);
  return missingEntries(entries, vendor, { limit, after });
}

async function assertVendor(vendor) {
  assertVendorName(vendor);
  if (
    !(await packs()).includes(vendor) &&
    (await readText(path.join(CATALOG_ROOT, `${vendor}.yaml`))) === null
  )
    throw new CatalogError(
      400,
      `No catalog vendor "${vendor}". Set create_vendor: true to create it.`,
    );
}
