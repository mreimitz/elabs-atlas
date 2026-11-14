/**
 * DG-348: the release Design family as the active organization pack layers it: the base
 * `catalog/design.yaml` with the pack's `decorations.catalog` pieces, and every piece's file,
 * from `public/icons/design/` or the pack's `decorations.artwork` folder. Tests that read the
 * family's text or files read them here, so they see what a build ships at `/icons/design/`.
 */
import { readdirSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { loadOrganizationPack } from "../../../server/organization-pack.mjs";
import {
  BASE_DESIGN_ARTWORK,
  layeredDesignCatalogText,
  packDesignArtwork,
} from "../../../server/organization-pack-decorations.mjs";

const root = fileURLToPath(new URL("../../../", import.meta.url));
const activePack = () => loadOrganizationPack({ root });

/** The release's `catalog/design.yaml` text with the active pack's pieces. */
export const releaseDesignText = () =>
  layeredDesignCatalogText({ root, pack: activePack() });

/** Every served design file, name (`<slug>.<ext>`) to its absolute path. */
export function releaseDesignFiles() {
  const files = new Map();
  for (const name of readdirSync(join(root, BASE_DESIGN_ARTWORK)))
    files.set(name, join(root, BASE_DESIGN_ARTWORK, name));
  for (const { name, file } of packDesignArtwork(activePack()))
    files.set(name, file);
  return files;
}

/** The absolute path of the file served at `/icons/design/<name>`. */
export const releaseDesignFile = (name) =>
  releaseDesignFiles().get(name) ?? join(root, BASE_DESIGN_ARTWORK, name);
