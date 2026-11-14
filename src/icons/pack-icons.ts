/**
 * DG-347: the active organization pack's icon sets (manifest `icons.sets`) and their index entries
 * (`{ "<set>/<stem>": { path, label, pack } }`, keys sorted); `icon-index.ts` layers them over the
 * base index and the icon registration reads each set's settings.
 *
 * Every Atlas build (app, managed, content engine, viewer) runs the pack plugin
 * (`server/organization-pack-plugin.mjs`), which replaces this module with the sets of the pack
 * `ATLAS_PACK` selects, so nothing below reaches a built bundle. The code below serves Vite runs
 * without the plugin (unit tests importing app modules): it takes the pack the loader picks when
 * `ATLAS_PACK` is unset (the single pack folder other than `neutral`, else `neutral`) and indexes
 * its set folders the way the plugin does (every `*.svg` directly inside `icons/<set>/`, labels
 * from the file name unless the folder's `labels.json` names them).
 */
export interface PackIconSet {
  /** The set name: icons are `<name>/<stem>`, served at `/icons/<name>/<file>`. */
  readonly name: string;
  /** How people see the set's name (the image picker's filter). */
  readonly label?: string;
  /** Icons with a dark-background variant in the set's `dark/` folder: every one, or these stems. */
  readonly darkVariants?: "all" | readonly string[];
  /** Dark themes' treatment of a set icon without a variant: a mono mask, or the icon as it is. */
  readonly darkFallback?: "mono" | "keep";
  /** The icons keep their own colours in the mono variant. */
  readonly preserveColors?: boolean;
  /** The image picker lists the set's icons although the catalog has no shelf for them. */
  readonly picker?: boolean;
  /** The set the illustration icon slot and the illustration kit draw. */
  readonly illustration?: boolean;
}

export interface PackIconEntry {
  readonly path: string;
  readonly label: string;
  readonly pack: string;
}

const MANIFESTS = import.meta.glob<{ icons?: { sets?: PackIconSet[] } }>(
  "../../pack/*/pack.json",
  { import: "default", eager: true },
);
// Keys only: the files are never loaded here.
const FILES = import.meta.glob("../../pack/*/icons/*/*.svg");
const LABELS = import.meta.glob<Record<string, string>>(
  "../../pack/*/icons/*/labels.json",
  { import: "default", eager: true },
);

const PACKS = "../../pack/";
const ids = Object.keys(MANIFESTS).map(
  (path) => path.slice(PACKS.length).split("/")[0],
);
const others = ids.filter((id) => id !== "neutral");
const active = others.length === 1 ? others[0] : "neutral";
const declared: PackIconSet[] =
  MANIFESTS[`${PACKS}${active}/pack.json`]?.icons?.sets ?? [];

const titleCase = (stem: string) =>
  stem.replace(/[-_]+/g, " ").replace(/\b\w/g, (c) => c.toUpperCase());

function indexOf(sets: readonly PackIconSet[]): Record<string, PackIconEntry> {
  const out: Record<string, PackIconEntry> = {};
  for (const { name } of sets) {
    const folder = `${PACKS}${active}/icons/${name}/`;
    const labels = LABELS[`${folder}labels.json`] ?? {};
    for (const path of Object.keys(FILES)) {
      if (!path.startsWith(folder)) continue;
      const file = path.slice(folder.length);
      const stem = file.slice(0, -".svg".length);
      out[`${name}/${stem}`] = {
        path: `/icons/${name}/${file}`,
        label: labels[stem] ?? titleCase(stem),
        pack: name,
      };
    }
  }
  return Object.fromEntries(
    Object.keys(out)
      .sort()
      .map((key) => [key, out[key]!]),
  );
}

export const sets: readonly PackIconSet[] = declared;
export const index: Readonly<Record<string, PackIconEntry>> = indexOf(declared);
