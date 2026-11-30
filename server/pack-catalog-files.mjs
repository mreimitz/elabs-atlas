// DG-347: the catalog on disk with the active organization pack's catalog over it, for Node readers
// (the read-only repository catalog `server/catalog-fs.mjs`, the build and tests). The bundled release catalog
// (`src/catalog/release-catalog.ts`) layers the same texts the same way through the build plugin.
// Local only: `server/managed/` never imports this module.
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const APP = fileURLToPath(new URL("../", import.meta.url));
// DG-168: catalog/design.yaml is the Design family of document artwork, never a vendor.
const DESIGN_FILE = "design.yaml";

function texts(dir, skip = () => false) {
  let names;
  try {
    names = readdirSync(dir);
  } catch {
    return {};
  }
  return Object.fromEntries(
    names
      .filter((name) => name.endsWith(".yaml") && !name.startsWith("."))
      .filter((name) => !skip(name))
      .sort()
      .map((name) => [
        name.slice(0, -".yaml".length),
        readFileSync(join(dir, name), "utf8"),
      ]),
  );
}

/** The base catalog folder alone: `{ vendors, parts, hierarchy }` source texts by vendor id. */
export function baseCatalogTexts(root = APP) {
  const catalog = join(root, "catalog");
  let hierarchy = null;
  try {
    hierarchy = readFileSync(join(catalog, ".folders.yaml"), "utf8");
  } catch {
    hierarchy = null;
  }
  return {
    vendors: texts(catalog, (name) => name === DESIGN_FILE),
    parts: texts(join(catalog, "parts")),
    hierarchy,
  };
}

/**
 * The base catalog with the active pack's catalog layered over it (`layerReleaseCatalog`): the
 * texts the release catalog ships. `env.ATLAS_PACK` picks the pack as everywhere else. A tree
 * without `pack/` (an isolated copy of the server modules) has the base catalog alone; the pack
 * modules load only when there is a pack to read.
 */
export async function layeredCatalogTexts({
  root = APP,
  env = process.env,
} = {}) {
  const base = baseCatalogTexts(root);
  if (!existsSync(join(root, "pack"))) return base;
  const [
    { layerReleaseCatalog },
    { loadOrganizationPack },
    { packCatalogTexts },
  ] = await Promise.all([
    import("../src/catalog/pack-catalog.mjs"),
    import("./organization-pack.mjs"),
    import("./organization-pack-plugin.mjs"),
  ]);
  return layerReleaseCatalog(
    base,
    packCatalogTexts(loadOrganizationPack({ root, env })),
  );
}
