// The starter files of the active organization pack, layered over the base (DG-348,
// docs/organization-pack.md "Starters"). The base is the repository's workspace/ folder; a pack
// adds a folder with the same layout (`starters.folder`). Every file is known by its key, its
// path inside that layout (`examples/lakehouse-aws.yaml`, `starters/process/approval.yaml`), which
// is also the key the starter seed stores (`item_key`) and the path the New diagram list shows.
// A pack file adds a key or replaces the base file of the same key; it never removes one.
// Reads files only; never imports or runs anything from a pack.
import { readdirSync } from "node:fs";
import { join, resolve } from "node:path";

/** The seeded starter content groups (scripts/build-managed.mjs stages them). */
export const STARTER_CONTENT_GROUPS = Object.freeze([
  "components",
  "examples",
  "templates",
]);
/** One path segment of a seeded starter file (as scripts/build-managed.mjs always allowed). */
const CONTENT_SEGMENT = /^[A-Za-z0-9][A-Za-z0-9 ._-]*$/;
/** The New diagram starters: `starters/<kind>/<id>.yaml` (scripts/managed-release-sources.mjs). */
const STARTER_KIND = /^[a-z]+$/;
const STARTER_FILE = /^[a-z0-9][a-z0-9-]*\.yaml$/;

const entries = (dir) => {
  try {
    return readdirSync(dir, { withFileTypes: true });
  } catch (error) {
    if (error?.code === "ENOENT" || error?.code === "ENOTDIR") return [];
    throw error;
  }
};

/** Keys and files of one layer: the content groups (YAML, and Markdown in templates). */
function contentFiles(layerRoot, out) {
  const walk = (dir, markdown) => {
    for (const entry of entries(join(layerRoot, dir))) {
      if (!CONTENT_SEGMENT.test(entry.name)) continue;
      const key = `${dir}/${entry.name}`;
      // Links are never followed or read: only real folders and regular files.
      if (entry.isDirectory()) walk(key, markdown);
      else if (
        entry.isFile() &&
        (entry.name.endsWith(".yaml") ||
          (markdown && entry.name.endsWith(".md")))
      )
        out.set(key, join(layerRoot, key));
    }
  };
  for (const group of STARTER_CONTENT_GROUPS)
    walk(group, group === "templates");
}

/** Keys and files of one layer: the New diagram starters. */
function starterFiles(layerRoot, out) {
  for (const kind of entries(join(layerRoot, "starters"))) {
    if (!kind.isDirectory() || !STARTER_KIND.test(kind.name)) continue;
    for (const file of entries(join(layerRoot, "starters", kind.name)))
      if (file.isFile() && STARTER_FILE.test(file.name)) {
        const key = `starters/${kind.name}/${file.name}`;
        out.set(key, join(layerRoot, key));
      }
  }
}

const sortedKeys = (map) =>
  [...map.keys()].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));

function layered(list, { root, pack }) {
  const files = new Map();
  list(join(resolve(root), "workspace"), files);
  const base = new Set(files.keys());
  const folder = pack?.files?.["starters.folder"];
  if (folder) list(folder, files);
  return sortedKeys(files).map((key) => ({
    key,
    file: files.get(key),
    origin: files.get(key).startsWith(join(resolve(root), "workspace") + "/")
      ? "base"
      : base.has(key)
        ? "pack-override"
        : "pack",
  }));
}

/**
 * The seeded starter content (`components/`, `examples/`, `templates/`): `{ key, file, origin }`
 * sorted by key, `origin` "base", "pack" (a key the base lacks) or "pack-override". `pack` is a
 * loaded pack (`loadOrganizationPack`); without one, the base only.
 */
export function layeredStarterContent({ root, pack } = {}) {
  return layered(contentFiles, { root, pack });
}

/** The New diagram starters (`starters/<kind>/<id>.yaml`), the same shape. */
export function layeredStarters({ root, pack } = {}) {
  return layered(starterFiles, { root, pack });
}
