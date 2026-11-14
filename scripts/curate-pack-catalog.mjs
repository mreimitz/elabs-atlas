import { readFileSync, writeFileSync } from "node:fs";
import { resolve, dirname, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { parseDocument } from "yaml";
import { packCuration, runCurationCli } from "./pack-curation.mjs";
import {
  catalogFileVendor,
  layerEntriesText,
  layerLayoutText,
} from "../src/catalog/pack-catalog.mjs";

// The active pack's curation (scripts/pack-curation.mjs): its settings name the metadata files,
// subject folders and generated-block marker; the manifest names the collection.
const readJson = (path) => JSON.parse(readFileSync(path, "utf8"));
/** The collection's subject folders, `<folder>` (under the vendor) to label. */
export const curatedFolders = (root) => packCuration(root).settings.folders;
export function curatedMetadata(root) {
  const { settings, file } = packCuration(root);
  const metadata = Object.assign(
    {},
    ...settings.metadata.map((name) => readJson(file(name))),
  );
  const review = readJson(file(settings.review));
  for (const [id, patch] of Object.entries(review.corrections))
    Object.assign(metadata[id], patch);
  for (const [id, duplicateOf] of Object.entries(review.duplicates))
    metadata[id].duplicateOf = duplicateOf;
  return metadata;
}

/**
 * DG-347: the curated collection lives in the active organization pack (manifest
 * `catalog.curation`): its entries in the pack's parts file for the curated vendor, layered after
 * the base entries of `catalog/parts/<vendor>.yaml`, and its folders in the pack's layout.
 */
function curationFiles(root) {
  const { pack } = packCuration(root);
  const { curation, parts = [], layout } = pack.manifest.catalog ?? {};
  const index = parts.findIndex(
    (path) => catalogFileVendor(path) === curation?.vendor,
  );
  if (!curation || index < 0 || !layout)
    throw new Error(
      `Organization pack "${pack.id}" has no curated collection to regenerate.`,
    );
  const rel = (field) => relative(root, pack.files[field]);
  return {
    base: `catalog/parts/${curation.vendor}.yaml`,
    parts: rel(`catalog.parts.${index}`),
    layout: rel("catalog.layout"),
    idPrefix: curation.idPrefix,
    vendor: curation.vendor,
    retiredFolder: curation.retiredFolder,
  };
}

/**
 * The regenerated parts text split back into its files. The pack's share is its text before the
 * first collection id (its notes, release header and base-entry overrides), then the regenerated
 * entries from the first collection id on; the base file keeps its text. The base file with that
 * pack file over it must give the regenerated text, or curation changed a base entry, whose
 * override in the pack file then needs updating by hand.
 */
function packShare(text, baseText, packText, idPrefix) {
  const first = text.search(new RegExp(`^${idPrefix}`, "m"));
  if (first < 0) throw new Error("The curated collection has no entries.");
  const head = packText.search(new RegExp(`^${idPrefix}`, "m"));
  const pack =
    (head < 0 ? packText : packText.slice(0, head)) + text.slice(first);
  if (layerEntriesText(baseText, pack) !== text)
    throw new Error(
      "Curation changed a base part; update its override in the pack's parts file.",
    );
  return { base: baseText, pack };
}

/** One subject hierarchy. Duplicate imports become reference aliases of a canonical part. */
export function curatePackCatalog(root, provenance) {
  const metadata = curatedMetadata(root);
  const folders = curatedFolders(root);
  const files = curationFiles(root);
  const { settings } = packCuration(root);
  const text = (path) => readFileSync(resolve(root, path), "utf8");
  const escape = (word) => word.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const marker = new RegExp(
    `^# (?:BEGIN|END) ${escape(settings.collectionMarker)}\\n`,
    "gm",
  );
  const strip = (s) => s.replace(marker, "");
  const vendor = `${files.vendor}/`;
  const packPartsText = text(files.parts);
  const parts = parseDocument(
    strip(layerEntriesText(text(files.base), packPartsText)),
  );
  const hierarchy = parseDocument(
    strip(layerLayoutText(text("catalog/.folders.yaml"), text(files.layout))),
  );
  const original = parts.toJS();
  const sources = Object.entries(provenance.collection);
  if (sources.length !== Object.keys(metadata).length)
    throw new Error("Curation must cover every source icon.");
  const semanticByIcon = new Map();
  for (const [id, fields] of Object.entries(original))
    if (!id.startsWith(files.idPrefix) && !semanticByIcon.has(fields.icon))
      semanticByIcon.set(fields.icon, id);
  const target = new Map();
  for (const [, asset] of sources) {
    const m = metadata[asset.entry];
    if (
      !m ||
      !m.name ||
      !m.description ||
      m.tags.length < 3 ||
      !folders[
        m.folder.startsWith(vendor) ? m.folder.slice(vendor.length) : m.folder
      ]
    )
      throw new Error(`Incomplete curation: ${asset.entry}`);
    target.set(
      asset.entry,
      m.duplicateOf ?? semanticByIcon.get(asset.icon) ?? asset.entry,
    );
  }
  const canonical = (id, seen = new Set()) => {
    if (seen.has(id)) throw new Error(`Duplicate cycle: ${id}`);
    seen.add(id);
    const next = target.get(id);
    if (next && next !== id) return canonical(next, seen);
    if (!next && !original[id])
      throw new Error(`Unknown canonical part: ${id}`);
    return id;
  };
  for (const [, asset] of sources) {
    parts.delete(asset.entry);
    hierarchy.deleteIn(["entries", `${vendor}${asset.entry}`]);
  }
  for (const [, asset] of sources) {
    const id = canonical(asset.entry);
    if (id !== asset.entry) continue;
    const { name, description, tags, kind, folder } = metadata[id];
    parts.set(
      id,
      parts.createNode({ name, icon: asset.icon, kind, description, tags }),
    );
    hierarchy.setIn(["entries", `${vendor}${id}`], folder);
  }
  for (const [source, asset] of sources) {
    const id = canonical(asset.entry);
    const aliases = parts.getIn([id, "aliases"])?.toJSON() ?? [];
    const oldPath = `${files.retiredFolder}/${source.split("/")[1]}/${asset.entry}`;
    const refs =
      id === asset.entry ? [oldPath] : [`${vendor}${asset.entry}`, oldPath];
    parts.setIn(
      [id, "aliases"],
      parts.createNode([...new Set([...aliases, ...refs])]),
    );
    const tags = parts.getIn([id, "tags"])?.toJSON() ?? [];
    parts.setIn(
      [id, "tags"],
      parts.createNode(
        [...new Set([...tags, ...metadata[asset.entry].tags])].slice(0, 8),
      ),
    );
    const folder = hierarchy.getIn(["entries", `${vendor}${id}`]);
    asset.catalogEntry = id;
    asset.folder = folder;
  }
  const used = new Set(Object.values(hierarchy.toJS().entries));
  for (const folder of [...used]) {
    const segments = folder.split("/");
    while (segments.length > 2) {
      segments.pop();
      used.add(segments.join("/"));
    }
  }
  for (const folder of Object.keys(hierarchy.toJS().folders)) {
    if (folder.startsWith(files.retiredFolder) && !used.has(folder))
      hierarchy.deleteIn(["folders", folder]);
  }
  for (const [folder, label] of Object.entries(folders)) {
    if (used.has(`${vendor}${folder}`))
      hierarchy.setIn(["folders", `${vendor}${folder}`], label);
  }
  hierarchy.set("genericCuration", 2);
  const share = packShare(
    parts.toString({ lineWidth: 0 }),
    text(files.base),
    packPartsText,
    files.idPrefix,
  );
  return new Map([
    [files.base, share.base],
    [files.parts, share.pack],
    [files.layout, hierarchy.toString({ lineWidth: 0 })],
  ]);
}

/** The file behind a recorded icon path (`public/icons/<set>/…`; scripts/pack-curation.mjs). */
export const packIconFile = (root, path) => packCuration(root).iconFile(path);

if (process.argv[1] === fileURLToPath(import.meta.url))
  await runCurationCli(() => {
    const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
    const { provenance } = packCuration(root);
    const manifest = readJson(packIconFile(root, provenance));
    for (const [path, value] of curatePackCatalog(root, manifest))
      writeFileSync(packIconFile(root, path), value);
    writeFileSync(
      packIconFile(root, provenance),
      JSON.stringify(manifest, null, 2) + "\n",
    );
  });
