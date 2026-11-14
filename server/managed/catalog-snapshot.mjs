import { catalogEntryNames } from "../catalog-hierarchy.mjs";
import { hashMetadata } from "./content-compatibility.mjs";

/** A marketecture tile's copy (DG-93): `{ short, caption? }`, both strings, as the catalog normalizes it. */
function validTile(value) {
  return (
    Boolean(value) &&
    Object.getPrototypeOf(value) === Object.prototype &&
    typeof value.short === "string" &&
    Object.entries(value).every(
      ([key, item]) =>
        ["short", "caption"].includes(key) && typeof item === "string",
    )
  );
}

/** A part's default artifacts (DG-240): 1 to 8 `{ name, version }`, both non-empty strings. */
function validArtifacts(value) {
  return (
    Array.isArray(value) &&
    value.length > 0 &&
    value.length <= 8 &&
    value.every(
      (item) =>
        Boolean(item) &&
        Object.getPrototypeOf(item) === Object.prototype &&
        Object.keys(item).length === 2 &&
        typeof item.name === "string" &&
        item.name !== "" &&
        typeof item.version === "string" &&
        item.version !== "",
    )
  );
}

/** Persist only the CatalogEntry JSON vocabulary; arbitrary JSON has other number/key rules. */
export function validCatalogSnapshotEntry(entry) {
  if (
    !entry ||
    Object.getPrototypeOf(entry) !== Object.prototype ||
    typeof entry.name !== "string"
  )
    return false;
  const strings = new Set([
    "name",
    "legacyName",
    "folder",
    "vendor",
    "slug",
    "label",
    "layoutRole",
    "capability",
    "description",
    "documentation",
    "docs",
    "kind",
    "icon",
    "iconPath",
  ]);
  const booleans = new Set(["curated", "generic", "docsUnverified"]);
  const stringArray = (value) =>
    Array.isArray(value) && value.every((item) => typeof item === "string");
  return Object.entries(entry).every(([key, value]) =>
    strings.has(key)
      ? typeof value === "string"
      : booleans.has(key)
        ? typeof value === "boolean"
        : key === "tile"
          ? validTile(value)
          : key === "usableIn"
            ? stringArray(value) &&
              value.length > 0 &&
              value.length <= 7 &&
              new Set(value).size === value.length &&
              value.every((kind) =>
                [
                  "architecture",
                  "sequence",
                  "marketecture",
                  "process",
                  "tree",
                  "erd",
                  "illustration",
                ].includes(kind),
              )
            : ["tags", "aliases"].includes(key)
              ? stringArray(value)
              : key === "part" &&
                value &&
                Object.getPrototypeOf(value) === Object.prototype &&
                Object.entries(value).every(([partKey, partValue]) =>
                  partKey === "subtitle"
                    ? typeof partValue === "string"
                    : partKey === "badges"
                      ? stringArray(partValue)
                      : partKey === "artifacts"
                        ? validArtifacts(partValue)
                        : partKey === "replicas" &&
                          Number.isInteger(partValue) &&
                          partValue >= 1 &&
                          partValue <= 999,
                ),
  );
}

export function requiredCatalogSourceSlots(entry) {
  const vendor = entry.vendor ?? entry.name.split("/")[0];
  const slots = [{ role: "hierarchy", vendor: null }];
  if (vendor !== "lucide")
    slots.push({ role: entry.part ? "parts" : "vendor", vendor });
  const iconVendor = entry.icon?.split("/")[0];
  if (entry.part && iconVendor && iconVendor !== "lucide")
    slots.push({ role: "vendor", vendor: iconVendor });
  return slots;
}
export function completeCatalogSnapshotSources(entry, sources, registration) {
  return requiredCatalogSourceSlots(entry).every(({ role, vendor }) => {
    const key = JSON.stringify([role, vendor]);
    return (
      registration.has(key) &&
      (registration.get(key) === null ||
        sources.some(
          (source) =>
            source.role === role &&
            source.vendor === vendor &&
            (source.authority?.type === "publication"
              ? source.authority.targetDocumentId
              : source.documentId) === registration.get(key),
        ))
    );
  });
}

const SNAPSHOT_HASH = /^(?:sha256:)?[a-f0-9]{64}$/;

/**
 * Why the repository's `addManifest` would refuse one catalog snapshot, as a short reason, or
 * null when it would store it. `slots` maps `JSON.stringify([role, vendor])` to the registered
 * document ID (or null). Pure, so a save's inspection and validation refuse exactly what the
 * repository would, instead of the save failing only when the revision is written.
 */
export function catalogSnapshotProblem(snapshot, slots) {
  const s = snapshot;
  if (!validCatalogSnapshotEntry(s?.catalogEntry))
    return "its catalog entry has data Atlas cannot store";
  if (
    !s.reference?.startsWith("catalog/") ||
    s.reference !== `catalog/${s.catalogEntry.name}` ||
    s.adapterVersion !== "atlas-catalog-v1" ||
    !Array.isArray(s.requestedReferences) ||
    !Array.isArray(s.sources) ||
    s.sources.length > 64 ||
    !SNAPSHOT_HASH.test(s.metadataHash ?? "") ||
    s.metadataHash.replace(/^sha256:/, "") !== hashMetadata(s.catalogEntry)
  )
    return "its catalog snapshot is inconsistent";
  if (!completeCatalogSnapshotSources(s.catalogEntry, s.sources, slots))
    return "a catalog source it needs is missing from the snapshot";
  if (
    !["builtin", "managed-catalog"].includes(s.provenance) ||
    (s.provenance === "builtin") !== (s.sources.length === 0)
  )
    return "its catalog provenance is inconsistent";
  if (s.provenance === "builtin") {
    const vendors = [
      s.catalogEntry.name.split("/")[0],
      s.catalogEntry.icon?.split("/")[0],
    ].filter((v) => v && v !== "lucide");
    if (
      slots.get(JSON.stringify(["hierarchy", null])) !== null ||
      vendors.some((vendor) =>
        ["vendor", "parts"].some(
          (role) => slots.get(JSON.stringify([role, vendor])) !== null,
        ),
      )
    )
      return "it uses the built-in catalog where Public/Catalog registers a file";
  }
  for (const source of s.sources) {
    const target =
      source?.authority?.type === "publication"
        ? source.authority.targetDocumentId
        : source?.documentId;
    const key = JSON.stringify([source?.role, source?.vendor ?? null]);
    if (!slots.has(key) || slots.get(key) !== target)
      return "a pinned catalog source is not the file Public/Catalog registers for it";
  }
  return null;
}

/**
 * DG-280: why one revision's catalog snapshots (manifest form, `{reference, catalogEntry,
 * sources}`) cannot stand together, as `{reference, problem}`, or null. Pins belong to each
 * entry: independent entries may pin different revisions or publications of the same catalog
 * source document (a part saved before a catalog edit keeps its pin, a part added after it
 * carries the newer one). Across all entries a document still fills one slot, a registered
 * target stands for one slot, and one immutable revision is pinned the same way everywhere.
 * An entry and the icon entries that supply its icon (the whole chain, stricter than the
 * compiler's single-level suppliedBy) must pin the same source for every slot they share.
 * Pure: the save's inspection, the repository's `addManifest` and the policy's closure
 * traversal apply this one rule. It decides consistency only; every pin is still authorized
 * on its own.
 */
export function catalogPinsProblem(snapshots) {
  const documentSlots = new Map();
  const targetSlots = new Map();
  const revisionPins = new Map();
  const bySnapshot = new Map();
  const byName = new Map();
  const disagree = (reference) => ({
    reference,
    problem:
      "it pins a catalog source differently from another entry it must agree with",
  });
  for (const s of snapshots ?? []) {
    if (!s || !Array.isArray(s.sources) || !s.catalogEntry)
      return disagree(s?.reference ?? null);
    const pins = new Map();
    for (const source of s.sources) {
      const authority = source?.authority ?? { type: "direct" };
      const publication = authority.type === "publication";
      const slot = JSON.stringify([source?.role, source?.vendor ?? null]);
      const target = publication
        ? authority.targetDocumentId
        : source?.documentId;
      const revision = JSON.stringify([source?.documentId, source?.revisionId]);
      const signature = JSON.stringify([
        source?.documentId,
        source?.revisionId,
        String(source?.contentHash ?? "").replace(/^sha256:/, ""),
        authority.type,
        publication ? authority.publicationId : null,
        publication ? authority.targetDocumentId : null,
      ]);
      for (const [map, key, value] of [
        [documentSlots, source?.documentId, slot],
        [targetSlots, target, slot],
        [revisionPins, revision, signature],
        [pins, slot, signature],
      ]) {
        if (map.has(key) && map.get(key) !== value)
          return disagree(s.reference);
        map.set(key, value);
      }
    }
    bySnapshot.set(s, pins);
    for (const name of catalogEntryNames(s.catalogEntry)) byName.set(name, s);
  }
  for (const [s, pins] of bySnapshot) {
    const visited = new Set([s]);
    for (
      let supplier = byName.get(s.catalogEntry.icon);
      supplier && !visited.has(supplier);
      supplier = byName.get(supplier.catalogEntry.icon)
    ) {
      visited.add(supplier);
      for (const [slot, signature] of bySnapshot.get(supplier))
        if (pins.has(slot) && pins.get(slot) !== signature)
          return disagree(s.reference);
    }
  }
  return null;
}

/** Count UTF-8 canonical entry/alias bytes without allocating/sorting/hashing JSON.
 * Stop at the caller's remaining closure budget, before canonical metadata work. */
export function boundedCatalogMetadataBytes(snapshot, maximum) {
  if (!Number.isSafeInteger(maximum) || maximum < 0) return null;
  let bytes = 0;
  const ancestors = new Set();
  const add = (amount) => {
    bytes += amount;
    return bytes <= maximum;
  };
  function text(value) {
    if (!add(2)) return false;
    for (let i = 0; i < value.length; i++) {
      const code = value.charCodeAt(i);
      let size;
      if (code === 34 || code === 92) size = 2;
      else if (code < 32) size = [8, 9, 10, 12, 13].includes(code) ? 2 : 6;
      else if (code < 128) size = 1;
      else if (code < 2048) size = 2;
      else if (
        code >= 0xd800 &&
        code <= 0xdbff &&
        i + 1 < value.length &&
        value.charCodeAt(i + 1) >= 0xdc00 &&
        value.charCodeAt(i + 1) <= 0xdfff
      ) {
        size = 4;
        i++;
      } else if (code >= 0xd800 && code <= 0xdfff) return false;
      else size = 3;
      if (!add(size)) return false;
    }
    return true;
  }
  function visit(value) {
    if (typeof value === "string") return text(value);
    if (typeof value === "boolean") return add(value ? 4 : 5);
    if (!value || typeof value !== "object" || ancestors.has(value))
      return false;
    ancestors.add(value);
    let valid = add(2);
    if (Array.isArray(value)) {
      for (let i = 0; valid && i < value.length; i++)
        valid =
          Object.hasOwn(value, i) && (i === 0 || add(1)) && visit(value[i]);
    } else if (Object.getPrototypeOf(value) === Object.prototype) {
      let first = true;
      for (const key of Object.keys(value)) {
        if (!valid) break;
        valid = (first || add(1)) && text(key) && add(1) && visit(value[key]);
        first = false;
      }
    } else valid = false;
    ancestors.delete(value);
    return valid;
  }
  return snapshot &&
    visit(snapshot.catalogEntry) &&
    visit(snapshot.requestedReferences)
    ? bytes
    : null;
}
