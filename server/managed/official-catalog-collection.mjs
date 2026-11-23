import { isMap, isScalar, parseDocument } from "yaml";
import { validateHierarchy } from "../catalog-hierarchy.mjs";
import { curationRules } from "./curated-generic-catalog.mjs";
import { YAML_CATALOG_WRITE_LIMITS, yamlWriteProblem } from "./safe-yaml.mjs";
import { StoreError } from "./store-errors.mjs";

const fail = () => {
  throw new StoreError("invalid-input");
};
const inFolder = (prefix, folder) =>
  typeof folder === "string" &&
  (folder === prefix || folder.startsWith(`${prefix}/`));
function document(text) {
  const doc = parseDocument(text);
  if (doc.errors.length || !isMap(doc.contents)) fail();
  return doc;
}
/**
 * DG-443: a tenant's stored text, held to a catalog source's YAML write bounds
 * (`YAML_CATALOG_WRITE_LIMITS`: no alias at all) before it is parsed. A text stored before DG-64
 * may be past one; it is refused as an unreadable one is. The release's texts are shipped.
 */
function storedDocument(text) {
  if (yamlWriteProblem(text, YAML_CATALOG_WRITE_LIMITS) !== null) fail();
  return document(text);
}

/**
 * Trusted release subset for the separately receipted full-library correction: the previous
 * layout of the release's curated collection (pack curation, DG-347), kept in its retired folder.
 */
export function officialCollection(release) {
  const rules = curationRules(release?.curation);
  if (!rules) return null;
  const PREFIX = rules.retiredFolder;
  const inCollection = (folder) => inFolder(PREFIX, folder);
  if (typeof release?.parts?.[rules.vendor] !== "string") return null;
  if (
    release.hierarchy &&
    document(release.hierarchy).get("genericCuration") === rules.version
  )
    return null;
  const parts = document(release.parts[rules.vendor]);
  const entries = new Map();
  for (const pair of parts.contents.items) {
    const id = isScalar(pair.key) && pair.key.value;
    if (typeof id !== "string" || !id.startsWith(rules.idPrefix)) continue;
    if (!rules.id.test(id) || !isMap(pair.value)) fail();
    if (
      pair.value.get("icon") !==
      `${rules.iconSet}/${id.slice(rules.idPrefix.length)}`
    )
      fail();
    entries.set(id, pair.value);
  }
  if (!entries.size) return null;
  if (typeof release.hierarchy !== "string") fail();
  const hierarchy = document(release.hierarchy);
  let data;
  try {
    data = validateHierarchy(hierarchy.toJS());
  } catch {
    fail();
  }
  const folders = new Map(
    Object.entries(data.folders).filter(([path]) => inCollection(path)),
  );
  if (!folders.has(PREFIX)) fail();
  const placements = new Map();
  for (const id of entries.keys()) {
    const key = `${rules.vendor}/${id}`;
    const folder = data.entries[key];
    if (!inCollection(folder) || !folders.has(folder)) fail();
    placements.set(key, folder);
  }
  return { vendor: rules.vendor, entries, folders, placements };
}

function writableMap(map) {
  if (!isMap(map) || map.anchor) fail();
  return map;
}

/** Add missing collection defaults; collisions retain metadata except the approved icon. */
export function mergeOfficialCollectionParts(source, collection) {
  const doc = storedDocument(source ?? "{}\n");
  const root = writableMap(doc.contents);
  let changed = false;
  for (const [id, incoming] of collection.entries) {
    if (!root.has(id)) {
      root.set(id, incoming.clone());
      changed = true;
      continue;
    }
    const existing = writableMap(root.get(id, true));
    for (const pair of incoming.items) {
      const field = pair.key.value;
      if (!existing.has(field)) {
        existing.set(field, pair.value?.clone() ?? null);
        changed = true;
      } else if (field === "icon" && existing.get(field) !== pair.value.value) {
        if (existing.get(field, true)?.anchor) fail();
        existing.set(field, pair.value.clone());
        changed = true;
      }
    }
  }
  return changed ? doc.toString() : source;
}

/** Only collection folders and placements are added/updated; custom labels survive. */
export function mergeOfficialCollectionHierarchy(source, collection) {
  const doc = storedDocument(
    source ?? "version: 1\nfolders: {}\nentries: {}\n",
  );
  writableMap(doc.contents);
  let changed = false;
  for (const field of ["folders", "entries"]) {
    if (!doc.has(field)) {
      doc.set(field, doc.createNode({}));
      changed = true;
    }
    writableMap(doc.get(field, true));
  }
  const folders = doc.get("folders", true);
  const placements = doc.get("entries", true);
  for (const [path, label] of collection.folders) {
    if (!folders.has(path)) {
      folders.set(path, label);
      changed = true;
    }
  }
  for (const [id, folder] of collection.placements) {
    if (placements.get(id) !== folder) {
      if (placements.get(id, true)?.anchor) fail();
      placements.set(id, folder);
      changed = true;
    }
  }
  try {
    validateHierarchy(doc.toJS());
  } catch {
    fail();
  }
  return changed ? doc.toString() : source;
}
