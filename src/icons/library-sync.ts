/**
 * DG-97 — installs a loaded catalog's uploaded images and replaced logos: the names join
 * `ICON_NAMES` (validation, completions), the marks join the `ServiceLogo` registry (so a
 * provider logo drawn by name follows too), and `icon-library.ts` learns both (`ArchMark`,
 * publish). Called by the catalog service after every live load; never part of the offline
 * viewer, which swaps the catalog service out.
 */
import { registerServiceLogos } from "@elabs-ai/components-icons";
import type { CatalogEntry } from "../catalog/catalog-entry";
import { setUploadedIconNames } from "./icon-names";
import {
  iconReplacements,
  libraryImages,
  resolveIcon,
  setIconLibrary,
} from "./icon-library";
import {
  ICON_INDEX,
  logoDefinition,
  type IconIndexEntry,
} from "./register-packs";

/**
 * A shipped (or uploaded) icon's entry that draws another image than its own, keyed by the icon
 * name (`vendor/slug`; a foldered entry's `name` is its catalog path instead).
 */
function replacementsOf(
  entries: readonly CatalogEntry[],
): Record<string, string> {
  const out: Record<string, string> = {};
  for (const entry of entries) {
    const own = `${entry.vendor}/${entry.slug}`;
    if (!entry.part && !entry.generic && entry.icon !== own)
      out[own] = entry.icon;
  }
  return out;
}

/**
 * An image's own mark, ignoring any replacement — what "Use original logo" draws again. A
 * `ServiceLogo` definition, or undefined for an unknown name.
 */
export function originalLogo(name: string, label?: string) {
  const image = libraryImages()[name];
  return image
    ? { src: image.path, label: label ?? image.label }
    : logoDefinition(name, label);
}

export function syncIconLibrary(
  images: Readonly<Record<string, IconIndexEntry>>,
  entries: readonly CatalogEntry[],
): void {
  const previous = Object.keys(iconReplacements());
  const replacements = replacementsOf(entries);
  setUploadedIconNames(Object.keys(images));
  setIconLibrary({ images, replacements });
  const logos: Record<
    string,
    NonNullable<ReturnType<typeof originalLogo>>
  > = {};
  for (const name of Object.keys(images)) logos[name] = originalLogo(name)!;
  // A replaced name draws its final replacement under its own label; a name no longer
  // replaced gets its own mark back.
  for (const name of new Set([...previous, ...Object.keys(replacements)])) {
    const label = ICON_INDEX[name]?.label ?? images[name]?.label;
    const mark = originalLogo(resolveIcon(name), label);
    if (mark) logos[name] = mark;
  }
  registerServiceLogos(logos);
}
