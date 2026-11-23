// The curated collection upgrade of a hosted catalog (DG-347: its conventions are pack data). The
// release names the collection in `release.curation` (the content engine's RELEASE_CURATION, from
// the organization pack's manifest `catalog.curation`): the vendor whose parts hold it, the id
// prefix of its entries, the icon set of its artwork, the layout marker version, the retired folder
// of the previous layout and the baseline of the previously shipped defaults. Without a curation
// (the neutral pack) there is nothing to upgrade.
import { isAlias, isMap, isScalar, isSeq, parseDocument } from "yaml";
import { validateHierarchy } from "../catalog-hierarchy.mjs";
import { StoreError } from "./store-errors.mjs";
import { YAML_CATALOG_WRITE_LIMITS, yamlWriteProblem } from "./safe-yaml.mjs";

const fail = () => {
  throw new StoreError("invalid-input");
};
const NAME = /^[a-z0-9][a-z0-9-]*$/;
const escape = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const isRecord = (value) =>
  Boolean(value) && typeof value === "object" && !Array.isArray(value);

/** The collection's conventions as matchers; a malformed curation is refused. */
export function curationRules(curation) {
  if (!isRecord(curation)) return null;
  const { vendor, version, idPrefix, iconSet, retiredFolder, baseline } =
    curation;
  if (
    !NAME.test(vendor ?? "") ||
    !Number.isInteger(version) ||
    !/^[a-z0-9][a-z0-9-]*-$/.test(idPrefix ?? "") ||
    !NAME.test(iconSet ?? "") ||
    typeof retiredFolder !== "string" ||
    !retiredFolder.startsWith(`${vendor}/`) ||
    !isRecord(baseline) ||
    !isRecord(baseline.parts) ||
    !isRecord(baseline.folders) ||
    !isRecord(baseline.entries)
  )
    fail();
  const id = `${escape(idPrefix)}[a-z0-9][a-z0-9-]*`;
  const retired = escape(retiredFolder.slice(vendor.length + 1));
  return {
    vendor,
    version,
    idPrefix,
    iconSet,
    retiredFolder,
    baseline,
    id: new RegExp(`^${id}$`),
    alias: new RegExp(
      `^${escape(vendor)}/(?:${id}|${retired}/[a-z0-9][a-z0-9-]*/${id})$`,
    ),
    retiredAlias: `/${retiredFolder.slice(vendor.length + 1)}/`,
  };
}

function yamlMap(text, fallback) {
  const doc = parseDocument(text ?? fallback, { uniqueKeys: true });
  if (doc.errors.length || !isMap(doc.contents) || doc.contents.anchor) fail();
  let value;
  try {
    value = doc.toJS({ maxAliasCount: 1000 });
  } catch {
    fail();
  }
  if (!value || typeof value !== "object" || Array.isArray(value)) fail();
  return { doc, value };
}

function validRelease(release) {
  const rules = curationRules(release?.curation);
  if (!rules) return null;
  if (typeof release?.hierarchy !== "string") return null;
  const hierarchyDoc = yamlMap(release.hierarchy, "");
  if (hierarchyDoc.value.genericCuration !== rules.version) return null;
  const genericDoc = yamlMap(release?.parts?.[rules.vendor], "");
  let hierarchy;
  try {
    hierarchy = validateHierarchy(hierarchyDoc.value);
  } catch {
    fail();
  }
  const parts = genericDoc.value;
  const qdsIds = Object.keys(parts).filter((id) =>
    id.startsWith(rules.idPrefix),
  );
  if (!qdsIds.length) fail();
  for (const id of qdsIds) {
    const entry = parts[id];
    const folder = hierarchy.entries[`${rules.vendor}/${id}`];
    if (
      !rules.id.test(id) ||
      !entry ||
      typeof entry !== "object" ||
      Array.isArray(entry) ||
      entry.icon !== `${rules.iconSet}/${id.slice(rules.idPrefix.length)}` ||
      typeof entry.name !== "string" ||
      typeof entry.description !== "string" ||
      !Array.isArray(entry.tags) ||
      entry.tags.length < 3 ||
      entry.tags.some(
        (tag) => typeof tag !== "string" || tag !== tag.toLowerCase(),
      ) ||
      !["service", "actor", "datastore", "queue", "external", "note"].includes(
        entry.kind,
      ) ||
      typeof folder !== "string" ||
      !folder.startsWith(`${rules.vendor}/`) ||
      folder.startsWith(rules.retiredFolder)
    )
      fail();
  }
  for (const [id, entry] of Object.entries(parts)) {
    if (!entry || typeof entry !== "object" || Array.isArray(entry)) fail();
    const aliases = entry.aliases ?? [];
    if (
      !Array.isArray(aliases) ||
      aliases.some((alias) => typeof alias !== "string")
    )
      fail();
    if (
      id.startsWith(rules.idPrefix) ||
      aliases.some((alias) => rules.alias.test(alias))
    )
      for (const alias of aliases)
        if (rules.alias.test(alias) && alias.includes(rules.retiredAlias)) {
          const oldId = alias.slice(alias.lastIndexOf("/") + 1);
          if (!rules.id.test(oldId)) fail();
        }
  }
  return { parts, hierarchy, rules };
}

/** Return null for releases that do not carry the curated Generic catalog contract. */
export function curatedGeneric(release) {
  return validRelease(release);
}

function normalized(value) {
  if (Array.isArray(value)) return value.map(normalized);
  if (value && typeof value === "object")
    return Object.fromEntries(
      Object.keys(value)
        .sort()
        .map((key) => [key, normalized(value[key])]),
    );
  return value;
}
function deepEqual(a, b) {
  return JSON.stringify(normalized(a)) === JSON.stringify(normalized(b));
}
function anchoredOrAliased(node) {
  if (!node) return false;
  if (isAlias(node) || node.anchor) return true;
  if (isMap(node))
    return node.items.some(
      (pair) => anchoredOrAliased(pair.key) || anchoredOrAliased(pair.value),
    );
  if (isSeq(node)) return node.items.some(anchoredOrAliased);
  return false;
}
function guardNode(node) {
  if (anchoredOrAliased(node)) fail();
}
function mapNode(parent, key, doc, create = false) {
  let node = parent.get(key, true);
  if (!node && create) {
    parent.set(key, doc.createNode({}));
    node = parent.get(key, true);
  }
  if (!isMap(node) || node.anchor) fail();
  return node;
}
function entryNode(root, id) {
  const node = root.get(id, true);
  if (node !== undefined && !isMap(node)) fail();
  return node;
}
function nodeValue(node) {
  if (!node) return undefined;
  try {
    return node.toJSON();
  } catch {
    fail();
  }
}
function assignMapValue(map, key, value, doc) {
  const pair = map.items.find(
    (item) => isScalar(item.key) && item.key.value === key,
  );
  const next = doc.createNode(value);
  if (pair) {
    const current = pair.value;
    if (current) {
      for (const comment of ["commentBefore", "comment", "spaceBefore"])
        if (current[comment] && !next[comment])
          next[comment] = current[comment];
    }
    pair.value = next;
  } else {
    map.set(key, next);
  }
}
function setValue(map, key, value, doc) {
  const existing = map.get(key, true);
  if (existing !== undefined) guardNode(existing);
  assignMapValue(map, key, value, doc);
}
function aliasesOf(entry) {
  const aliases = entry?.aliases ?? [];
  if (
    !Array.isArray(aliases) ||
    aliases.some((alias) => typeof alias !== "string")
  )
    fail();
  return aliases;
}
function addAliases(map, additions, doc, remove = new Set()) {
  const currentNode = map.get("aliases", true);
  if (currentNode !== undefined) guardNode(currentNode);
  const current = currentNode ? nodeValue(currentNode) : [];
  if (
    !Array.isArray(current) ||
    current.some((alias) => typeof alias !== "string")
  )
    fail();
  const next = [...new Set([...current, ...additions])].filter(
    (alias) => !remove.has(alias),
  );
  if (!deepEqual(current, next)) setValue(map, "aliases", next, doc);
}
function genericAliasTargets(parts, rules) {
  const targets = new Map();
  for (const [id, entry] of Object.entries(parts)) {
    if (!Array.isArray(entry.aliases)) continue;
    for (const alias of entry.aliases) {
      const shortPrefix = `${rules.vendor}/`;
      if (
        rules.id.test(alias.slice(shortPrefix.length)) &&
        alias.startsWith(shortPrefix)
      ) {
        const oldId = alias.slice(shortPrefix.length);
        targets.set(oldId, id);
      }
      if (rules.alias.test(alias) && alias.includes(rules.retiredAlias)) {
        const oldId = alias.slice(alias.lastIndexOf("/") + 1);
        targets.set(oldId, id);
      }
    }
  }
  return targets;
}
function sourcePaths(id, { vendor, baseline }) {
  const folder = baseline.entries[`${vendor}/${id}`];
  if (typeof folder !== "string") fail();
  return [`${vendor}/${id}`, `${folder}/${id}`];
}
function ensureHierarchyFields(root, doc) {
  for (const key of ["folders", "entries"]) mapNode(root, key, doc, true);
}
function setMapValue(map, key, value, doc) {
  const current = map.get(key, true);
  if (current !== undefined && deepEqual(nodeValue(current), value))
    return false;
  if (current !== undefined) guardNode(current);
  assignMapValue(map, key, value, doc);
  return true;
}
function deleteMapValue(map, key) {
  const current = map.get(key, true);
  if (current === undefined) return false;
  guardNode(current);
  map.delete(key);
  return true;
}
function currentPartIsBaseline(id, value, baseline) {
  const original = baseline.parts[id];
  return !!original && deepEqual(value, original);
}

/**
 * Three-way merge the approved release subset into managed catalog source text. The baseline
 * protects administrator edits; edits are made on YAML documents so comments and custom fields
 * survive. Unrelated vendors and catalog sections are never passed to this function.
 *
 * DG-443: the tenant's stored parts and hierarchy texts are held to a catalog's YAML write
 * bounds (safe-yaml.mjs `yamlWriteProblem` with `YAML_CATALOG_WRITE_LIMITS`: no alias at all)
 * before either is parsed; one stored before DG-64 past a bound is refused as unreadable text is
 * (`invalid-input`). The release's own texts (`curatedGeneric`) are shipped content.
 */
export function mergeCuratedGeneric(
  { parts: oldPartsText, hierarchy: oldHierarchyText },
  curated,
) {
  if (
    !curated ||
    !curated.parts ||
    typeof curated.parts !== "object" ||
    Array.isArray(curated.parts) ||
    !curated.hierarchy ||
    typeof curated.hierarchy !== "object" ||
    !curated.rules
  )
    fail();
  const { rules } = curated;
  const { baseline, vendor } = rules;
  const QDS_ID = rules.id;
  try {
    validateHierarchy(curated.hierarchy);
  } catch {
    fail();
  }
  const partsSource = oldPartsText ?? "{}\n";
  const hierarchySource =
    oldHierarchyText ?? "version: 1\nfolders: {}\nentries: {}\n";
  for (const text of [partsSource, hierarchySource])
    if (yamlWriteProblem(text, YAML_CATALOG_WRITE_LIMITS) !== null) fail();
  const partsDoc = yamlMap(partsSource, "{}\n");
  const hierarchyDoc = yamlMap(
    hierarchySource,
    "version: 1\nfolders: {}\nentries: {}\n",
  );
  try {
    validateHierarchy(hierarchyDoc.value);
  } catch {
    fail();
  }
  const partsRoot = partsDoc.doc.contents;
  const currentParts = partsDoc.value;
  const hierarchyRoot = hierarchyDoc.doc.contents;
  ensureHierarchyFields(hierarchyRoot, hierarchyDoc.doc);
  const folders = hierarchyRoot.get("folders", true);
  const placements = hierarchyRoot.get("entries", true);
  const incomingParts = curated.parts;
  const incomingHierarchy = curated.hierarchy;
  const aliasesToTargets = genericAliasTargets(incomingParts, rules);
  const existingQdsIds = Object.keys(currentParts).filter((id) =>
    QDS_ID.test(id),
  );
  const freshCollection = existingQdsIds.length === 0;
  let partsChanged = false;
  let hierarchyChanged = false;
  const keptDuplicateAliases = new Map();
  const removedDuplicates = new Set();

  // Deleted release entries are aliases of a canonical entry. Preserve customized old entries;
  // remove only unchanged defaults with the same baseline placement.
  for (const id of Object.keys(baseline.parts).filter((name) =>
    QDS_ID.test(name),
  )) {
    if (Object.hasOwn(incomingParts, id) || !Object.hasOwn(currentParts, id))
      continue;
    const [shortAlias, fullAlias] = sourcePaths(id, rules);
    const targetId = aliasesToTargets.get(id);
    if (!targetId) fail();
    const targetExists = Object.hasOwn(currentParts, targetId);
    const currentFolder = hierarchyDoc.value.entries?.[`${vendor}/${id}`];
    const baselineFolder = baseline.entries[`${vendor}/${id}`];
    const customPart = !currentPartIsBaseline(id, currentParts[id], baseline);
    const customPlacement =
      currentFolder !== undefined && currentFolder !== baselineFolder;
    const keep = customPart || customPlacement || !targetExists;
    if (!keep) {
      const node = entryNode(partsRoot, id);
      guardNode(node);
      partsRoot.delete(id);
      partsChanged = true;
      removedDuplicates.add(id);
      if (deleteMapValue(placements, `${vendor}/${id}`))
        hierarchyChanged = true;
    } else {
      keptDuplicateAliases.set(id, {
        targetId,
        aliases: [shortAlias, fullAlias],
      });
    }
  }

  // Fold generated aliases from duplicate QDS entries away from a kept customized duplicate.
  const aliasesToRemoveByTarget = new Map();
  for (const [, kept] of keptDuplicateAliases) {
    const prior = aliasesToRemoveByTarget.get(kept.targetId) ?? new Set();
    for (const alias of kept.aliases) prior.add(alias);
    aliasesToRemoveByTarget.set(kept.targetId, prior);
  }

  // Merge approved release fields only into curated targets. Existing user deletions remain
  // deleted; a brand-new collection may seed its curated QDS entries into an empty catalog.
  for (const [id, incoming] of Object.entries(incomingParts)) {
    const isQds = QDS_ID.test(id);
    const incomingAliases = aliasesOf(incoming);
    const isTarget = incomingAliases.some((alias) => rules.alias.test(alias));
    if (!isQds && !isTarget) continue;
    const exists = Object.hasOwn(currentParts, id);
    const baselineKnown = Object.hasOwn(baseline.parts, id);
    if (!exists && baselineKnown && !(isQds && freshCollection)) continue;
    const shouldAdd = !exists && (!baselineKnown || (isQds && freshCollection));
    if (!exists && !shouldAdd) continue;
    let entry = entryNode(partsRoot, id);
    if (!entry) {
      partsRoot.set(id, partsDoc.doc.createNode(incoming));
      entry = entryNode(partsRoot, id);
      partsChanged = true;
    } else if (entry.anchor) fail();
    const old = baseline.parts[id];
    for (const [field, value] of Object.entries(incoming)) {
      if (field === "aliases") continue;
      const currentNode = entry.get(field, true);
      if (currentNode === undefined) {
        setValue(entry, field, value, partsDoc.doc);
        partsChanged = true;
      } else if (
        old &&
        Object.hasOwn(old, field) &&
        deepEqual(nodeValue(currentNode), old[field])
      ) {
        if (!deepEqual(nodeValue(currentNode), value)) {
          setValue(entry, field, value, partsDoc.doc);
          partsChanged = true;
        }
      }
    }
    const remove = aliasesToRemoveByTarget.get(id) ?? new Set();
    const safeIncomingAliases = incomingAliases.filter(
      (alias) => !remove.has(alias),
    );
    const before = nodeValue(entry.get("aliases", true)) ?? [];
    addAliases(entry, safeIncomingAliases, partsDoc.doc, remove);
    if (!deepEqual(before, nodeValue(entry.get("aliases", true)) ?? []))
      partsChanged = true;
  }

  // Rehome kept duplicates using the target subject folder, while retaining both historical IDs.
  for (const [id, kept] of keptDuplicateAliases) {
    const entry = entryNode(partsRoot, id);
    if (!entry) fail();
    const priorAliases = nodeValue(entry.get("aliases", true)) ?? [];
    addAliases(entry, kept.aliases, partsDoc.doc);
    if (!deepEqual(priorAliases, nodeValue(entry.get("aliases", true)) ?? []))
      partsChanged = true;
    const targetFolder =
      incomingHierarchy.entries[`${vendor}/${kept.targetId}`];
    if (typeof targetFolder !== "string") fail();
    const oldFolder = baseline.entries[`${vendor}/${id}`];
    const currentFolder = hierarchyDoc.value.entries?.[`${vendor}/${id}`];
    if (currentFolder === undefined || currentFolder === oldFolder) {
      if (
        setMapValue(
          placements,
          `${vendor}/${id}`,
          targetFolder,
          hierarchyDoc.doc,
        )
      )
        hierarchyChanged = true;
    }
  }

  // Use release placements for curated QDS entries only. User-created folders remain in place.
  for (const id of Object.keys(incomingParts).filter((name) =>
    QDS_ID.test(name),
  )) {
    const key = `${vendor}/${id}`;
    if (!Object.hasOwn(currentParts, id) && !freshCollection) continue;
    if (removedDuplicates.has(id)) continue;
    const targetFolder = incomingHierarchy.entries[key];
    if (typeof targetFolder !== "string") fail();
    const currentFolder = hierarchyDoc.value.entries?.[key];
    const oldFolder = baseline.entries[key];
    if (
      currentFolder === undefined ||
      (oldFolder && currentFolder === oldFolder)
    ) {
      if (setMapValue(placements, key, targetFolder, hierarchyDoc.doc))
        hierarchyChanged = true;
    }
  }

  // New subject folders are added. Existing labels change only when they still match the old
  // shipped default; a user's renamed folder remains theirs.
  const releaseFolders = Object.entries(incomingHierarchy.folders)
    .filter(
      ([path]) =>
        path.startsWith(`${vendor}/`) && !path.startsWith(rules.retiredFolder),
    )
    .sort(([a], [b]) => a.split("/").length - b.split("/").length);
  for (const [path, label] of releaseFolders) {
    const current = nodeValue(folders.get(path, true));
    if (current === undefined) {
      if (setMapValue(folders, path, label, hierarchyDoc.doc))
        hierarchyChanged = true;
    } else if (
      Object.hasOwn(baseline.folders, path) &&
      current === baseline.folders[path] &&
      current !== label
    ) {
      if (setMapValue(folders, path, label, hierarchyDoc.doc))
        hierarchyChanged = true;
    }
  }

  // Remove only empty folders in the retired official subtree, deepest first. Placements for
  // custom entries keep their folder and all required ancestors alive.
  const folderData = () => hierarchyDoc.doc.toJS({ maxAliasCount: 1000 });
  let hierarchyData;
  try {
    hierarchyData = folderData();
  } catch {
    fail();
  }
  const oldFolders = Object.keys(hierarchyData.folders ?? {})
    .filter(
      (path) =>
        path === rules.retiredFolder ||
        path.startsWith(`${rules.retiredFolder}/`),
    )
    .sort((a, b) => b.split("/").length - a.split("/").length);
  for (const path of oldFolders) {
    const state = folderData();
    const occupied = Object.values(state.entries ?? {}).includes(path);
    const hasChild = Object.keys(state.folders ?? {}).some((candidate) =>
      candidate.startsWith(`${path}/`),
    );
    if (!occupied && !hasChild && deleteMapValue(folders, path))
      hierarchyChanged = true;
  }

  const curationNode = hierarchyRoot.get("genericCuration", true);
  if (curationNode === undefined || nodeValue(curationNode) !== rules.version) {
    if (curationNode !== undefined) guardNode(curationNode);
    assignMapValue(
      hierarchyRoot,
      "genericCuration",
      rules.version,
      hierarchyDoc.doc,
    );
    hierarchyChanged = true;
  }
  try {
    validateHierarchy(hierarchyDoc.doc.toJS({ maxAliasCount: 1000 }));
  } catch {
    fail();
  }
  return {
    parts: partsChanged ? partsDoc.doc.toString() : oldPartsText,
    hierarchy: hierarchyChanged
      ? hierarchyDoc.doc.toString()
      : oldHierarchyText,
  };
}
