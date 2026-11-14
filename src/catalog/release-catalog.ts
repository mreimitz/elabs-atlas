/**
 * DG-103 — the catalog every release ships: the repository's `catalog/` vendor, parts and folder
 * hierarchy sources, as their exact text. The browser bundle (`catalog-bundle.ts`) merges them for
 * first paint and hosted mode; the managed content engine exports them as the built-in base its
 * catalog adapter resolves `sources: []` selections against. Uploaded images and the README are
 * not release content. DG-347: the organization pack's catalog (`pack-catalog-source.ts`) layers
 * over these base files by vendor and entry id (`pack-catalog.mjs`).
 */
import { catalog as packCatalog } from "./pack-catalog-source";
import hierarchyText from "../../catalog/.folders.yaml?raw";
import { layerReleaseCatalog } from "./pack-catalog.mjs";

// DG-168: catalog/design.yaml is the Design family (`design-catalog.ts`), not a vendor.
const VENDORS = import.meta.glob<string>(["../../catalog/*.yaml", "!../../catalog/design.yaml"], {
  query: "?raw",
  import: "default",
  eager: true,
});
const PARTS = import.meta.glob<string>("../../catalog/parts/*.yaml", {
  query: "?raw",
  import: "default",
  eager: true,
});

/** `"../../catalog/aws.yaml"` → `"aws"`; skips a name starting with "." (none today). */
function byVendor(files: Record<string, string>, prefix: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [path, text] of Object.entries(files)) {
    const name = path.slice(prefix.length, -".yaml".length);
    if (name.startsWith(".")) continue;
    out[name] = text;
  }
  return out;
}

const layered = layerReleaseCatalog(
  {
    vendors: byVendor(VENDORS, "../../catalog/"),
    parts: byVendor(PARTS, "../../catalog/parts/"),
    hierarchy: hierarchyText,
  },
  packCatalog,
);

export const RELEASE_CATALOG: Readonly<{
  vendors: Readonly<Record<string, string>>;
  parts: Readonly<Record<string, string>>;
  hierarchy: string;
}> = Object.freeze({
  vendors: Object.freeze(layered.vendors),
  parts: Object.freeze(layered.parts),
  hierarchy: layered.hierarchy ?? hierarchyText,
});
