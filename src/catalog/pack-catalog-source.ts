/**
 * DG-347: the active organization pack's catalog files as text, `{ vendors, parts, hierarchy }` by
 * vendor id (file name without `.yaml`); `release-catalog.ts` layers them over the base catalog.
 *
 * Every Atlas build (app, managed, content engine, viewer) runs the pack plugin
 * (`server/organization-pack-plugin.mjs`), which replaces this module with the exact files of the
 * pack `ATLAS_PACK` selects, so nothing below reaches a built bundle. The code below serves Vite
 * runs without the plugin (unit tests importing app modules): it takes the pack the loader picks
 * when `ATLAS_PACK` is unset (the single pack folder other than `neutral`, else `neutral`) and the
 * files its manifest's `catalog` section lists.
 */
interface CatalogSection {
  vendors?: string[];
  parts?: string[];
  layout?: string;
  placement?: Record<string, Record<string, { after: string }>>;
}

const MANIFESTS = import.meta.glob<{ catalog?: CatalogSection }>("../../pack/*/pack.json", {
  import: "default",
  eager: true,
});
const FILES = import.meta.glob<string>("../../pack/*/**/*.yaml", {
  query: "?raw",
  import: "default",
  eager: true,
});

const PACKS = "../../pack/";
const ids = Object.keys(MANIFESTS).map((path) => path.slice(PACKS.length).split("/")[0]);
const others = ids.filter((id) => id !== "neutral");
const active = others.length === 1 ? others[0] : "neutral";
const section: CatalogSection = MANIFESTS[`${PACKS}${active}/pack.json`]?.catalog ?? {};

function text(path: string): string {
  const found = FILES[`${PACKS}${active}/${path}`];
  if (typeof found !== "string")
    throw new Error(`Organization pack "${active}": catalog file ${path} is missing.`);
  return found;
}
const vendorId = (path: string) => path.slice(path.lastIndexOf("/") + 1, -".yaml".length);
const texts = (paths: string[] = []) =>
  Object.fromEntries(paths.map((path) => [vendorId(path), text(path)]));

export const catalog: Readonly<{
  vendors: Readonly<Record<string, string>>;
  parts: Readonly<Record<string, string>>;
  hierarchy: string | null;
  placement: Readonly<Record<string, Readonly<Record<string, { readonly after: string }>>>>;
}> = Object.freeze({
  vendors: Object.freeze(texts(section.vendors)),
  parts: Object.freeze(texts(section.parts)),
  hierarchy: section.layout ? text(section.layout) : null,
  placement: Object.freeze({ ...section.placement }),
});
export default catalog;
