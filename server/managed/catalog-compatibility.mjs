import { catalogEntryNames } from "../catalog-hierarchy.mjs";
import { Lexer, parseDocument, isAlias, isCollection, isPair } from "yaml";
import contract from "../../schema/managed-api.v1.json" with { type: "json" };
import { validCatalogPath } from "../catalog-hierarchy.mjs";
import {
  hashContent,
  hashMetadata,
  canonicalMetadata,
} from "./content-compatibility.mjs";
import { YAML_CATALOG_WRITE_LIMITS, yamlWriteProblem } from "./safe-yaml.mjs";

export const CATALOG_ADAPTER_VERSION = "atlas-catalog-v1";
export const CATALOG_LIMITS = Object.freeze({
  sourceCount: 64,
  sourceBytes: 2 * 1024 * 1024,
  totalBytes: 16 * 1024 * 1024,
  references: 1024,
  icons: 50000,
});
const hash = /^(?:sha256:)?([a-f0-9]{64})$/;
const boundedId = (value) =>
  typeof value === "string" && value.trim() !== "" && value.length <= 256;
const record = (value) =>
  value !== null &&
  typeof value === "object" &&
  !Array.isArray(value) &&
  Object.getPrototypeOf(value) === Object.prototype;

export function validateCatalogSourceDescriptor(value) {
  if (
    !record(value) ||
    value.format !== CATALOG_ADAPTER_VERSION ||
    !["vendor", "parts", "hierarchy"].includes(value.role) ||
    (value.role === "hierarchy"
      ? value.vendor !== null
      : typeof value.vendor !== "string" ||
        value.vendor.length > 64 ||
        !validCatalogPath(value.vendor) ||
        value.vendor.includes("/") ||
        value.vendor === "lucide") ||
    Object.keys(value).some(
      (key) => !["format", "role", "vendor"].includes(key),
    )
  )
    throw new TypeError("Invalid catalog source descriptor.");
  return { format: value.format, role: value.role, vendor: value.vendor };
}
const slotKey = ({ role, vendor }) => `${role}:${vendor ?? ""}`;
/**
 * DG-443: the problem of stored catalog text past a catalog source's YAML write bounds
 * (safe-yaml.mjs `yamlWriteProblem` with `YAML_CATALOG_WRITE_LIMITS`: no alias at all), or null.
 * A text stored before DG-64 may be past one; no engine parser ever reads it. A governed source
 * or a hosted base file past one is read as an unparseable one is: an error diagnostic
 * (`catalog-yaml-unreadable`, the bound's sentence, `skipped`) and no entries; a hierarchy past
 * one is the hierarchy problem an unparseable one is (governed) or no hierarchy (base, overlay).
 */
const catalogBound = (text) =>
  typeof text === "string"
    ? yamlWriteProblem(text, YAML_CATALOG_WRITE_LIMITS)
    : null;
const sourceLabel = (role, vendor) =>
  role === "parts"
    ? `catalog/parts/${vendor}.yaml`
    : role === "vendor"
      ? `catalog/${vendor}.yaml`
      : "catalog hierarchy";
/** The texts of a stored catalog with those past a bound read as empty, and their problems. */
function boundedCatalog(catalog) {
  const refused = new Map();
  const texts = (role, files) =>
    Object.fromEntries(
      Object.entries(files ?? {}).map(([vendor, text]) => {
        const found = catalogBound(text);
        if (found === null) return [vendor, text];
        refused.set(slotKey({ role, vendor }), found);
        return [vendor, ""];
      }),
    );
  const hierarchy = catalog.hierarchy ?? null;
  return {
    release: {
      vendors: texts("vendor", catalog.vendors),
      parts: texts("parts", catalog.parts),
      hierarchy: catalogBound(hierarchy) === null ? hierarchy : null,
    },
    refused,
  };
}
function authorityOf(value = { type: "direct" }) {
  if (!record(value)) throw new TypeError("Invalid catalog source authority.");
  if (value.type === "direct" && Object.keys(value).length === 1)
    return { type: "direct" };
  if (
    value.type === "publication" &&
    boundedId(value.publicationId) &&
    boundedId(value.targetDocumentId) &&
    Object.keys(value).length === 3
  )
    return { ...value };
  throw new TypeError("Invalid catalog source authority.");
}
function verifiedHash(value, actual) {
  if (typeof value !== "string" || hash.exec(value)?.[1] !== actual)
    throw new TypeError(
      "Catalog snapshot content hash does not match its exact bytes.",
    );
  return actual;
}

// One bounded normalization/hash path for inspection and trusted build profiles.
function registryHash(index, names) {
  if (
    !record(index) ||
    !(names instanceof Set) ||
    Object.keys(index).length > CATALOG_LIMITS.icons ||
    names.size > CATALOG_LIMITS.icons ||
    [...names].some((name) => typeof name !== "string" || name.length > 256) ||
    Object.entries(index).some(
      ([name, icon]) =>
        name.length > 256 ||
        !names.has(name) ||
        !record(icon) ||
        Object.keys(icon).some((k) => !["path", "label", "pack"].includes(k)) ||
        !["path", "label", "pack"].every(
          (k) => typeof icon[k] === "string" && icon[k].length <= 2048,
        ),
    )
  )
    throw new TypeError("Invalid static icon registry.");
  return hashMetadata({ index, names: [...names].sort() });
}

/** Pure exact-source adapter. Authorization and publication tuple validation belong to the caller. */
/** DG-129: a base catalog with a person's own files replacing theirs, slot by slot. */
function withOverlay(release, overlay) {
  const out = {
    vendors: { ...release.vendors },
    parts: { ...release.parts },
    hierarchy: release.hierarchy,
  };
  for (const source of overlay.sources) {
    // DG-443: a person's stored file past a catalog bound is read as empty (no hierarchy).
    const within = catalogBound(source.yamlText) === null;
    if (source.role === "vendor")
      out.vendors[source.vendor] = within ? source.yamlText : "";
    else if (source.role === "parts")
      out.parts[source.vendor] = within ? source.yamlText : "";
    else out.hierarchy = within ? source.yamlText : null;
  }
  return out;
}
function references(engine, release) {
  const merged = engine.mergeCatalog({
    index: engine.ICON_INDEX,
    iconNames: new Set(engine.ICON_NAMES),
    vendors: { ...release.vendors },
    parts: { ...release.parts },
  });
  let hierarchy = engine.EMPTY_HIERARCHY;
  if (release.hierarchy !== null) {
    const parsed = engine.parseCatalogSource(
      release.hierarchy,
      "catalog hierarchy",
    );
    if (!("problem" in parsed))
      try {
        hierarchy = engine.validateHierarchy(parsed.data);
      } catch {
        // An invalid hierarchy resolves nothing; the entries stay ungrouped.
      }
  }
  const names = new Set();
  for (const entry of engine.applyHierarchy(merged.entries, hierarchy))
    if (entry.vendor !== "lucide")
      for (const name of catalogEntryNames(entry)) names.add(`catalog/${name}`);
  return Object.freeze(names);
}
function contextEntries(engine, release) {
  return engine.mergeCatalog({
    index: engine.ICON_INDEX,
    iconNames: new Set(engine.ICON_NAMES),
    vendors: { ...release.vendors },
    parts: { ...release.parts },
  }).entries;
}
function contextDescriptors(entries, requested) {
  const vendors = new Set(requested);
  const queue = [...vendors];
  for (let i = 0; i < queue.length; i++)
    for (const entry of entries)
      if (
        entry.part &&
        entry.vendor === queue[i] &&
        !entry.icon.startsWith("lucide/")
      ) {
        const icon = entry.icon.split("/")[0];
        if (!vendors.has(icon)) {
          vendors.add(icon);
          queue.push(icon);
        }
      }
  vendors.delete("lucide");
  const descriptor = (role, vendor) =>
    Object.freeze({ format: "atlas-catalog-v1", role, vendor });
  return Object.freeze([
    descriptor("hierarchy", null),
    ...[...vendors]
      .sort()
      .flatMap((vendor) => [
        descriptor("vendor", vendor),
        descriptor("parts", vendor),
      ]),
  ]);
}
export function createCatalogCompatibility({
  loadEngine = () => import("../../.managed/content-engine.mjs"),
  currentCatalog = null,
} = {}) {
  let enginePromise;
  // Memoised per catalog version (DG-108): a changed catalog never reuses an older derivation.
  let builtIns;
  let releaseContext;
  // DG-129: derivations for a person's own catalog overlay, keyed by base version and the
  // overlay's exact revisions; a few recent ones are kept.
  const overlaid = new Map();
  const remember = (key, compute) => {
    if (overlaid.has(key)) return overlaid.get(key);
    const value = compute();
    overlaid.set(key, value);
    if (overlaid.size > 16) overlaid.delete(overlaid.keys().next().value);
    return value;
  };
  const bounded = new WeakMap();
  if (currentCatalog !== null && typeof currentCatalog !== "function")
    throw new TypeError("currentCatalog must be a function.");
  /**
   * The catalog the built-in base is read from: the injected provider's current catalog
   * (`{ vendors, parts, hierarchy, version }`, the hosted database catalog), or the engine's
   * release catalog while the provider has none (before seeding) or is absent.
   */
  async function baseCatalog(engine) {
    const current = (await currentCatalog?.()) ?? null;
    if (current) {
      // DG-443: the hosted catalog is stored text, held to the bounds once per catalog object
      // (the provider returns the same one until its version changes).
      if (!bounded.has(current)) bounded.set(current, boundedCatalog(current));
      const { release, refused } = bounded.get(current);
      return { version: `catalog:${current.version}`, release, refused };
    }
    // The engine's release catalog is shipped content.
    return {
      version: "engine",
      release: engine.RELEASE_CATALOG ?? {
        vendors: {},
        parts: {},
        hierarchy: null,
      },
      refused: new Map(),
    };
  }
  const load = () =>
    (enginePromise ??= Promise.resolve()
      .then(loadEngine)
      .catch((error) => {
        enginePromise = undefined;
        builtIns = undefined;
        releaseContext = undefined;
        throw error;
      }));
  async function inspect(input, enumeration = null) {
    const reserveArtifact = (index, names) => {
      if (!enumeration) return;
      let count = 0,
        bytes = 0;
      if (index !== undefined) {
        if (!record(index))
          throw new TypeError("Invalid static icon registry.");
        for (const name in index) {
          if (++count > CATALOG_LIMITS.icons)
            throw new TypeError("Invalid static icon registry.");
          const icon = index[name];
          enumeration.charge("work", 1);
          if (name.length > 256 || !record(icon))
            throw new TypeError("Invalid static icon registry.");
          let fields = 0;
          for (const key in icon)
            if (++fields > 3 || !["path", "label", "pack"].includes(key))
              throw new TypeError("Invalid static icon registry.");
          const priorBytes = bytes;
          bytes += Buffer.byteLength(name, "utf8") + 32;
          for (const key of ["path", "label", "pack"]) {
            const value = icon[key];
            if (typeof value !== "string" || value.length > 2048)
              throw new TypeError("Invalid static icon registry.");
            bytes += Buffer.byteLength(value, "utf8") + 8;
          }
          enumeration.charge("work", Math.ceil((bytes - priorBytes) / 64));
        }
        enumeration.charge("work", count * Math.ceil(Math.log2(count + 1)));
      }
      if (names !== undefined) {
        let n = 0;
        for (const name of names) {
          if (
            ++n > CATALOG_LIMITS.icons ||
            typeof name !== "string" ||
            name.length > 256
          )
            throw new TypeError("Invalid static icon names.");
          enumeration.charge(
            "work",
            1 + Math.ceil(Buffer.byteLength(name, "utf8") / 64),
          );
        }
        enumeration.charge("work", n * Math.ceil(Math.log2(n + 1)));
      }
    };
    if (enumeration) enumeration.charge("work", 1);
    reserveArtifact(input.iconIndex, input.iconNames);
    // Capture all inputs before asynchronous loading; metadata must be plain JSON.
    if (
      !record(input) ||
      !Array.isArray(input.sources) ||
      input.sources.length > CATALOG_LIMITS.sourceCount ||
      !Array.isArray(input.requestedReferences) ||
      input.requestedReferences.length > CATALOG_LIMITS.references
    )
      throw new TypeError(
        "Catalog inputs exceed source/reference bounds or are malformed.",
      );
    if (
      input.requestedReferences.some(
        (reference) => typeof reference !== "string" || reference.length > 1024,
      ) ||
      new Set(input.requestedReferences).size !==
        input.requestedReferences.length
    )
      throw new TypeError("Invalid or duplicate requested catalog reference.");
    if (
      input.iconNames !== undefined &&
      (!(Array.isArray(input.iconNames) || input.iconNames instanceof Set) ||
        (input.iconNames.size ?? input.iconNames.length) >
          CATALOG_LIMITS.icons ||
        [...input.iconNames].some(
          (name) => typeof name !== "string" || name.length > 256,
        ))
    )
      throw new TypeError("Invalid static icon names.");
    if (
      input.iconIndex !== undefined &&
      (!record(input.iconIndex) ||
        Object.keys(input.iconIndex).length > CATALOG_LIMITS.icons ||
        Object.entries(input.iconIndex).some(
          ([name, icon]) =>
            name.length > 256 ||
            !record(icon) ||
            Object.keys(icon).some(
              (key) => !["path", "label", "pack"].includes(key),
            ) ||
            !["path", "label", "pack"].every(
              (key) =>
                typeof icon[key] === "string" && icon[key].length <= 2048,
            ),
        ))
    )
      throw new TypeError("Invalid static icon registry.");
    if (
      !record(input.registrationSnapshot) ||
      !Array.isArray(input.registrationSnapshot.slots) ||
      input.registrationSnapshot.slots.length >
        CATALOG_LIMITS.sourceCount * 3 ||
      Object.keys(input.registrationSnapshot).some(
        (key) => !["version", "complete", "generation", "slots"].includes(key),
      )
    )
      throw new TypeError("Invalid catalog registration snapshot.");
    let inputBytes = 0;
    if (input.candidate !== undefined) {
      if (
        !record(input.candidate) ||
        Object.keys(input.candidate).some(
          (key) =>
            ![
              "documentId",
              "targetDocumentId",
              "descriptor",
              "yamlText",
              "contentHash",
            ].includes(key),
        )
      )
        throw new TypeError("Invalid catalog validation candidate.");
      canonicalMetadata(input.candidate);
    }
    for (const source of [
      ...input.sources,
      ...(input.candidate ? [input.candidate] : []),
    ]) {
      if (
        !record(source) ||
        typeof source.yamlText !== "string" ||
        Buffer.from(source.yamlText, "utf8").toString("utf8") !==
          source.yamlText ||
        Object.keys(source).some(
          (key) =>
            ![
              "documentId",
              "revisionId",
              "descriptor",
              "yamlText",
              "contentHash",
              "authority",
              ...(input.candidate === source ? ["targetDocumentId"] : []),
            ].includes(key),
        )
      )
        throw new TypeError("Invalid catalog source snapshot.");
      const size = Buffer.byteLength(source.yamlText, "utf8");
      inputBytes += size;
      if (
        size > CATALOG_LIMITS.sourceBytes ||
        inputBytes > CATALOG_LIMITS.totalBytes
      )
        throw new TypeError("Catalog source byte limit exceeded.");
    }
    canonicalMetadata(input.sources);
    for (const slot of input.registrationSnapshot.slots) {
      if (
        !record(slot) ||
        Object.keys(slot).some(
          (key) => !["descriptor", "documentId"].includes(key),
        )
      )
        throw new TypeError("Invalid catalog registration slot.");
      validateCatalogSourceDescriptor(slot.descriptor);
    }
    canonicalMetadata(input.registrationSnapshot);
    if (input.iconIndex !== undefined) canonicalMetadata(input.iconIndex);
    const snapshot = structuredClone(input);
    const {
      sources,
      registrationSnapshot: registration,
      requestedReferences,
    } = snapshot;
    if (
      !record(registration) ||
      registration.version !== 1 ||
      registration.complete !== true ||
      !boundedId(registration.generation) ||
      !Array.isArray(registration.slots) ||
      registration.slots.length > CATALOG_LIMITS.sourceCount * 3
    )
      throw new TypeError(
        "An explicit complete catalog registration snapshot is required.",
      );
    const slots = new Map();
    const registeredIds = new Set();
    for (const slot of registration.slots) {
      if (!record(slot))
        throw new TypeError("Invalid catalog registration slot.");
      const descriptor = validateCatalogSourceDescriptor(slot.descriptor);
      const key = slotKey(descriptor);
      if (
        slots.has(key) ||
        (slot.documentId !== null &&
          (!boundedId(slot.documentId) || registeredIds.has(slot.documentId)))
      )
        throw new TypeError("Duplicate or invalid catalog registration.");
      slots.set(key, { descriptor, documentId: slot.documentId });
      if (slot.documentId !== null) registeredIds.add(slot.documentId);
    }
    const bySlot = new Map();
    const seenIds = new Set();
    let bytes = 0;
    for (const source of sources) {
      if (
        !record(source) ||
        !boundedId(source.documentId) ||
        !boundedId(source.revisionId)
      )
        throw new TypeError(
          "Catalog sources require exact document and revision identities.",
        );
      const descriptor = validateCatalogSourceDescriptor(source.descriptor);
      const key = slotKey(descriptor);
      const contentHash = hashContent(source.yamlText);
      bytes += Buffer.byteLength(source.yamlText, "utf8");
      if (
        Buffer.byteLength(source.yamlText, "utf8") >
          CATALOG_LIMITS.sourceBytes ||
        bytes > CATALOG_LIMITS.totalBytes
      )
        throw new TypeError("Catalog source byte limit exceeded.");
      verifiedHash(source.contentHash, contentHash);
      const authority = authorityOf(source.authority);
      const registeredDocumentId =
        authority.type === "publication"
          ? authority.targetDocumentId
          : source.documentId;
      if (
        seenIds.has(source.documentId) ||
        bySlot.has(key) ||
        slots.get(key)?.documentId !== registeredDocumentId
      )
        throw new TypeError(
          "Unregistered, substituted or duplicate catalog source.",
        );
      seenIds.add(source.documentId);
      bySlot.set(key, {
        ...source,
        descriptor,
        contentHash,
        authority,
      });
    }
    const governedSources = [...bySlot.values()];
    let candidate;
    if (snapshot.candidate !== undefined) {
      candidate = snapshot.candidate;
      if (
        (candidate.documentId !== null && !boundedId(candidate.documentId)) ||
        (candidate.targetDocumentId !== null &&
          !boundedId(candidate.targetDocumentId))
      )
        throw new TypeError("Invalid catalog candidate identity.");
      const descriptor = validateCatalogSourceDescriptor(candidate.descriptor);
      const key = slotKey(descriptor);
      if (slots.get(key)?.documentId !== candidate.targetDocumentId)
        throw new TypeError(
          "Catalog candidate must be explicitly bound to its registered target.",
        );
      const contentHash = verifiedHash(
        candidate.contentHash,
        hashContent(candidate.yamlText),
      );
      candidate = { ...candidate, descriptor, contentHash };
      bySlot.set(key, candidate);
    }
    const engine = await load();
    reserveArtifact(
      snapshot.iconIndex === undefined ? engine.ICON_INDEX : undefined,
      snapshot.iconNames === undefined ? engine.ICON_NAMES : undefined,
    );
    const iconIndex = snapshot.iconIndex ?? engine.ICON_INDEX;
    const iconNames =
      snapshot.iconNames === undefined
        ? new Set(engine.ICON_NAMES)
        : new Set(snapshot.iconNames);
    const iconIndexHash = registryHash(iconIndex, iconNames);
    if (snapshot.iconIndexHash !== undefined)
      verifiedHash(snapshot.iconIndexHash, iconIndexHash);
    const diagnostics = [];
    const error = (code, message, context = {}) =>
      diagnostics.push({ severity: "error", code, message, ...context });
    const checkedSlots = new Set();
    const requireSlot = (role, vendor) => {
      const key = slotKey({ role, vendor });
      if (checkedSlots.has(key)) return;
      checkedSlots.add(key);
      const slot = slots.get(key);
      if (!slot)
        error(
          "catalog-context-unknown",
          "Required catalog source absence has not been established.",
          { role, vendor },
        );
      else if (slot.documentId !== null && !bySlot.has(key))
        error(
          "catalog-source-unavailable",
          "A registered catalog source is unavailable in this exact authorized snapshot.",
          { role, vendor },
        );
    };
    // Every supplied registration is explicit; no missing registered source becomes an absence.
    for (const slot of [...slots.values()].sort((a, b) =>
      slotKey(a.descriptor).localeCompare(slotKey(b.descriptor), "en"),
    ))
      requireSlot(slot.descriptor.role, slot.descriptor.vendor);
    requireSlot("hierarchy", null);
    for (const source of bySlot.values()) {
      if (source.descriptor.vendor !== null) {
        requireSlot("vendor", source.descriptor.vendor);
        requireSlot("parts", source.descriptor.vendor);
      }
    }
    const seenReferences = new Set();
    for (const reference of requestedReferences) {
      if (
        typeof reference !== "string" ||
        engine.catalogRefsOf({ nodes: [{ ref: reference }] }).length !== 1 ||
        reference.split("/")[1] === "lucide" ||
        seenReferences.has(reference)
      )
        throw new TypeError(
          "Invalid or duplicate requested catalog reference.",
        );
      seenReferences.add(reference);
      const vendor = reference.split("/")[1];
      requireSlot("vendor", vendor);
      requireSlot("parts", vendor);
    }
    const vendors = Object.create(null);
    const parts = Object.create(null);
    // DG-103: the release catalog is the built-in base for every slot nobody registered. A
    // registered slot (supplied or not) never falls back to it: requireSlot above reports an
    // unsupplied registered source, and a supplied one replaces the base below.
    const { release, refused } = await baseCatalog(engine);
    const unreadable = (role, vendor, found, context = {}) =>
      diagnostics.push({
        severity: "error",
        code: "catalog-yaml-unreadable",
        role,
        vendor,
        skipped: true,
        message: `${sourceLabel(role, vendor)}: ${found.message}`,
        ...context,
      });
    const fromBase = (role, vendor) => {
      const found = refused.get(slotKey({ role, vendor }));
      if (found) unreadable(role, vendor, found);
    };
    const unregistered = (role, vendor) =>
      (slots.get(slotKey({ role, vendor }))?.documentId ?? null) === null;
    // Namespace enumeration scopes normalization to its namespace and supplied
    // contextual vendors while retaining the full trusted artifact hash above.
    const namespaceVendors = enumeration
      ? new Set(
          [enumeration.namespace, ...bySlot.values()]
            .map((value) =>
              typeof value === "string" ? value : value.descriptor.vendor,
            )
            .filter(Boolean),
        )
      : null;
    // Enumeration normalizes only its namespace and supplied vendors; release files outside that
    // scope have no base icons in the scoped index and would report spurious kind errors.
    const inScope = (vendor) => !enumeration || namespaceVendors.has(vendor);
    for (const [vendor, text] of Object.entries(release.vendors))
      if (inScope(vendor) && unregistered("vendor", vendor)) {
        fromBase("vendor", vendor);
        vendors[vendor] = text;
      }
    for (const [vendor, text] of Object.entries(release.parts))
      if (inScope(vendor) && unregistered("parts", vendor)) {
        fromBase("parts", vendor);
        parts[vendor] = text;
      }
    for (const source of bySlot.values()) {
      const { role, vendor } = source.descriptor;
      if (role !== "vendor" && role !== "parts") continue;
      // DG-443: a governed source past a catalog bound never reaches the engine's parser.
      const found = catalogBound(source.yamlText);
      if (found !== null)
        unreadable(role, vendor, found, { documentId: source.documentId });
      (role === "vendor" ? vendors : parts)[vendor] =
        found === null ? source.yamlText : "";
    }
    if (enumeration) {
      requireSlot("vendor", enumeration.namespace);
      requireSlot("parts", enumeration.namespace);
      let count = 0;
      for (const name of iconNames)
        if (namespaceVendors.has(name.split("/")[0])) count++;
      enumeration.charge(
        "normalizedEntries",
        count + 2 * enumeration.managedEntries,
      );
      // Reserve normalization, hierarchy, lookup and context passes before allocation.
      enumeration.charge(
        "work",
        (count + 2 * enumeration.managedEntries) * 12 + sources.length,
      );
    }
    const merged = engine.mergeCatalog({
      index: iconIndex,
      iconNames,
      ...(enumeration
        ? {
            normalizedIconNames: new Set(
              [...iconNames].filter((name) =>
                namespaceVendors.has(name.split("/")[0]),
              ),
            ),
          }
        : {}),
      vendors,
      parts,
    });
    diagnostics.push(
      ...merged.diagnostics.map((issue) => ({
        ...issue,
        ...(bySlot.has(slotKey(issue))
          ? { documentId: bySlot.get(slotKey(issue)).documentId }
          : {}),
      })),
    );
    let hierarchy = engine.EMPTY_HIERARCHY;
    if (release.hierarchy !== null && unregistered("hierarchy", null)) {
      const parsed = engine.parseCatalogSource(
        release.hierarchy,
        "catalog hierarchy",
      );
      if (!("problem" in parsed))
        hierarchy = engine.validateHierarchy(parsed.data);
    }
    const hierarchySource = bySlot.get("hierarchy:");
    if (hierarchySource) {
      const found = catalogBound(hierarchySource.yamlText);
      const parsed =
        found === null
          ? engine.parseCatalogSource(
              hierarchySource.yamlText,
              "catalog hierarchy",
            )
          : {
              code: "catalog-yaml-unreadable",
              problem: `catalog hierarchy: ${found.message}`,
            };
      if ("problem" in parsed)
        error(parsed.code, parsed.problem, {
          role: "hierarchy",
          documentId: hierarchySource.documentId,
        });
      else
        try {
          hierarchy = engine.validateHierarchy(parsed.data);
        } catch {
          error(
            "catalog-hierarchy-invalid",
            "The pinned catalog hierarchy is invalid.",
            { role: "hierarchy", documentId: hierarchySource.documentId },
          );
        }
    }
    const entries = engine.applyHierarchy(merged.entries, hierarchy);
    for (const entry of entries) {
      // Only parts from a supplied governed source must establish their icon vendor's slots.
      // Release-base parts are checked lazily where they resolve (pinsOf, contextFor).
      if (
        entry.part &&
        !entry.icon.startsWith("lucide/") &&
        bySlot.has(slotKey({ role: "parts", vendor: entry.vendor }))
      ) {
        const vendor = entry.icon.split("/")[0];
        requireSlot("vendor", vendor);
        requireSlot("parts", vendor);
      }
    }
    const names = new Set();
    for (const entry of entries.filter((entry) => entry.vendor !== "lucide"))
      for (const name of catalogEntryNames(entry)) {
        if (names.has(name))
          error(
            "catalog-reference-ambiguous",
            "Canonical and legacy catalog identities must be unique.",
          );
        names.add(name);
      }
    const contextEdges = new Map();
    for (const entry of entries) {
      if (enumeration) enumeration.charge("work", 1);
      if (entry.part && !entry.icon.startsWith("lucide/")) {
        const edges = contextEdges.get(entry.vendor) ?? new Set();
        edges.add(entry.icon.split("/")[0]);
        contextEdges.set(entry.vendor, edges);
      }
    }
    const contextFor = (namespace) => {
      const requiredVendors = new Set([namespace]),
        queue = [namespace];
      for (let i = 0; i < queue.length; i++) {
        for (const vendor of contextEdges.get(queue[i]) ?? []) {
          if (enumeration) enumeration.charge("work", 1);
          if (!requiredVendors.has(vendor)) {
            if (requiredVendors.size >= CATALOG_LIMITS.sourceCount)
              throw new TypeError("Catalog context capacity exceeded.");
            requiredVendors.add(vendor);
            queue.push(vendor);
          }
        }
      }
      return [
        { format: CATALOG_ADAPTER_VERSION, role: "hierarchy", vendor: null },
        ...[...requiredVendors].sort().flatMap((vendor) => [
          { format: CATALOG_ADAPTER_VERSION, role: "vendor", vendor },
          { format: CATALOG_ADAPTER_VERSION, role: "parts", vendor },
        ]),
      ];
    };
    const selectionContexts = [
      ...new Set(
        requestedReferences.map((reference) => reference.split("/")[1]),
      ),
    ].map((namespace) => ({
      namespace,
      requiredDescriptors: contextFor(namespace),
    }));
    const enumerationContext = enumeration
      ? contextFor(enumeration.namespace)
      : null;
    if (
      enumeration &&
      governedSources.some(
        (source) =>
          !enumerationContext.some(
            (d) => slotKey(d) === slotKey(source.descriptor),
          ),
      )
    )
      throw new TypeError("Unrelated catalog namespace context.");
    const lookup = engine.catalogLookupOf(entries);
    const pinOf = (source) => ({
      role: source.descriptor.role,
      vendor: source.descriptor.vendor,
      documentId: source.documentId,
      revisionId: source.revisionId,
      contentHash: source.contentHash,
      authority: source.authority,
    });
    const pinsOf = (entry) => {
      const required = new Map();
      const add = (source) => {
        if (source) required.set(source.documentId, pinOf(source));
      };
      add(
        bySlot.get(
          slotKey({
            role: entry.part ? "parts" : "vendor",
            vendor: entry.vendor,
          }),
        ),
      );
      if (entry.part) {
        const iconVendor = entry.icon.split("/")[0];
        if (iconVendor !== "lucide") {
          requireSlot("vendor", iconVendor);
          requireSlot("parts", iconVendor);
          add(bySlot.get(`vendor:${iconVendor}`));
        }
      }
      add(hierarchySource);
      return [...required.values()].sort((a, b) =>
        slotKey(a).localeCompare(slotKey(b), "en"),
      );
    };
    if (candidate && requestedReferences.length)
      throw new TypeError(
        "Candidate validation does not resolve diagram references.",
      );
    const resolved = [];
    const dependencyEntries = new Map();
    const dependencyOf = (entry) => {
      const sourcePins = pinsOf(entry);
      return {
        kind: "catalog",
        reference: `catalog/${entry.name}`,
        catalogEntry: entry,
        metadataHash: hashMetadata(entry),
        provenance: sourcePins.length ? "managed-catalog" : "builtin",
        sourcePins,
        iconIndexHash,
      };
    };
    for (const requestedReference of requestedReferences) {
      const entry = lookup.get(requestedReference.slice("catalog/".length));
      if (!entry) {
        error(
          "catalog-reference-missing",
          "No catalog entry exists in the supplied exact source snapshot.",
          { requestedReference },
        );
        continue;
      }
      const dependency = dependencyOf(entry);
      dependencyEntries.set(entry.name, dependency);
      // Include the icon entry itself, not pre-filled part fields: this reproduces suppliedBy.
      if (entry.part) {
        const iconEntry = lookup.get(entry.icon);
        if (iconEntry)
          dependencyEntries.set(iconEntry.name, dependencyOf(iconEntry));
      }
      resolved.push({
        requestedReference,
        canonicalReference: dependency.reference,
        catalogEntry: entry,
        metadataHash: dependency.metadataHash,
        sourcePins: dependency.sourcePins,
        iconIndexHash,
      });
    }
    const valid = !diagnostics.some((issue) => issue.severity === "error");
    if (enumeration) {
      const finish = (value) => {
        // Include the envelope and counters; reserve digits before returning consumption.
        const bytes = Buffer.byteLength(JSON.stringify(value), "utf8") + 64;
        enumeration.charge(
          "outputBytes",
          bytes - enumeration.consumption.outputBytes,
        );
        value.consumption = { ...enumeration.consumption };
        return value;
      };
      const missing = new Map();
      for (const diagnostic of diagnostics) {
        if (
          ["catalog-context-unknown", "catalog-source-unavailable"].includes(
            diagnostic.code,
          )
        ) {
          const descriptor = {
            format: CATALOG_ADAPTER_VERSION,
            role: diagnostic.role,
            vendor: diagnostic.vendor ?? null,
          };
          missing.set(slotKey(descriptor), descriptor);
        }
      }
      if (missing.size)
        return finish({
          status: "needs-context",
          requiredDescriptors: [...missing.values()].sort((a, b) =>
            slotKey(a).localeCompare(slotKey(b), "en"),
          ),
          consumption: { ...enumeration.consumption },
        });
      if (!valid)
        throw new TypeError("The exact catalog namespace is invalid.");
      if (governedSources.length > 10)
        throw new TypeError(
          "Catalog context exceeds selectable-source capacity.",
        );
      const completeContext = governedSources.map((source) => ({
        descriptor: structuredClone(source.descriptor),
        documentId: source.documentId,
        revisionId: source.revisionId,
        contentHash: source.contentHash,
        authority: structuredClone(source.authority),
      }));
      const namespaceEntries = entries
        .filter((entry) => entry.vendor === enumeration.namespace)
        .sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
      enumeration.charge("work", entries.length);
      const selected = namespaceEntries
        .filter(
          (entry) =>
            enumeration.afterReference === null ||
            `catalog/${entry.name}` > enumeration.afterReference,
        )
        .slice(0, enumeration.limit);
      const safeEntry = (entry) =>
        Object.fromEntries(
          Object.keys(contract.components.schemas.SafeCatalogEntry.properties)
            .filter((k) => Object.hasOwn(entry, k))
            .map((k) => [k, structuredClone(entry[k])]),
        );
      const items = selected.map((entry) => {
        enumeration.charge("work", completeContext.length + 1);
        const value = {
          canonicalReference: `catalog/${entry.name}`,
          legacyReferences: catalogEntryNames(entry)
            .filter((name) => name !== entry.name)
            .map((name) => `catalog/${name}`),
          catalogEntry: safeEntry(entry),
          metadataHash: hashMetadata(entry),
          adapterVersion: CATALOG_ADAPTER_VERSION,
          iconIndexHash,
          sourcePins: pinsOf(entry),
          selectionContext: structuredClone(completeContext),
        };
        enumeration.charge(
          "outputBytes",
          Buffer.byteLength(JSON.stringify(value), "utf8"),
        );
        return value;
      });
      const afterReference =
        items.at(-1)?.canonicalReference ?? enumeration.afterReference;
      return finish({
        status: "ready",
        items,
        afterReference,
        exhausted: !namespaceEntries.some(
          (entry) =>
            afterReference === null || `catalog/${entry.name}` > afterReference,
        ),
        namespaceFingerprint: hashMetadata({
          version: 1,
          namespace: enumeration.namespace,
          registration,
          context: completeContext,
          iconIndexHash,
        }),
        consumption: { ...enumeration.consumption },
      });
    }
    const sourceManifest = {
      version: 1,
      adapterVersion: CATALOG_ADAPTER_VERSION,
      registration: {
        ...registration,
        slots: [...slots.values()].sort((a, b) =>
          slotKey(a.descriptor).localeCompare(slotKey(b.descriptor), "en"),
        ),
      },
      sources: governedSources
        .filter(
          (source) =>
            !candidate ||
            slotKey(source.descriptor) !== slotKey(candidate.descriptor),
        )
        .map(pinOf)
        .sort((a, b) => slotKey(a).localeCompare(slotKey(b), "en")),
      iconIndexHash,
      ...(candidate
        ? {
            candidate: {
              documentId: candidate.documentId,
              targetDocumentId: candidate.targetDocumentId,
              descriptor: candidate.descriptor,
              contentHash: candidate.contentHash,
            },
          }
        : {}),
    };
    return {
      version: 1,
      adapterVersion: CATALOG_ADAPTER_VERSION,
      valid,
      canPublish: valid,
      diagnostics: diagnostics.sort((a, b) =>
        canonicalMetadata(a).localeCompare(canonicalMetadata(b), "en"),
      ),
      ...(candidate ? { validationOnly: true } : {}),
      selectionContexts: valid && !candidate ? selectionContexts : [],
      resolved: valid && !candidate ? resolved : [],
      dependencyEntries:
        valid && !candidate
          ? [...dependencyEntries.values()].sort((a, b) =>
              a.reference.localeCompare(b.reference, "en"),
            )
          : [],
      sourceManifest: { ...sourceManifest, hash: hashMetadata(sourceManifest) },
      iconIndexHash,
    };
  }
  async function enumerateCatalogNamespace(input) {
    if (
      !record(input) ||
      Object.keys(input).some(
        (k) =>
          ![
            "namespace",
            "sources",
            "registrationSnapshot",
            "iconIndexHash",
            "iconNames",
            "iconIndex",
            "afterReference",
            "limit",
            "budget",
          ].includes(k),
      ) ||
      !/^[a-z0-9][a-z0-9-]{0,63}$/.test(input.namespace) ||
      input.namespace === "lucide" ||
      !Number.isInteger(input.limit) ||
      input.limit < 1 ||
      input.limit > 100 ||
      !(
        input.afterReference === null ||
        (typeof input.afterReference === "string" &&
          input.afterReference.startsWith(`catalog/${input.namespace}/`) &&
          input.afterReference.length <= 512)
      ) ||
      !/^(?:sha256:)?[a-f0-9]{64}$/.test(input.iconIndexHash ?? "")
    )
      throw new TypeError("Invalid exact namespace enumeration input.");
    const ceiling = {
        sourceBytes: 16777216,
        parseNodes: 50000,
        normalizedEntries: 10000,
        work: 200000,
        outputBytes: 12000000,
      },
      budget = Object.freeze({ ...(input.budget ?? ceiling) }),
      consumption = Object.fromEntries(Object.keys(ceiling).map((k) => [k, 0]));
    if (
      !record(budget) ||
      Object.keys(budget).length !== Object.keys(ceiling).length ||
      Object.keys(ceiling).some(
        (k) =>
          !Number.isSafeInteger(budget[k]) ||
          budget[k] < 0 ||
          budget[k] > ceiling[k],
      )
    )
      throw new TypeError("Invalid enumeration budget.");
    const charge = (key, amount) => {
      if (amount < 0 || consumption[key] + amount > budget[key])
        throw new TypeError("Catalog enumeration capacity exceeded.");
      consumption[key] += amount;
    };
    if (
      !Array.isArray(input.sources) ||
      input.sources.length > CATALOG_LIMITS.sourceCount
    )
      throw new TypeError("Invalid exact namespace sources.");
    let managedEntries = 0;
    for (const source of input.sources) {
      if (
        !record(source) ||
        typeof source.yamlText !== "string" ||
        Buffer.from(source.yamlText, "utf8").toString("utf8") !==
          source.yamlText
      )
        throw new TypeError("Invalid exact UTF-8 source.");
      const bytes = Buffer.byteLength(source.yamlText, "utf8");
      if (bytes > CATALOG_LIMITS.sourceBytes)
        throw new TypeError("Source byte capacity exceeded.");
      charge("sourceBytes", bytes);
      for (const token of new Lexer().lex(source.yamlText)) {
        charge("work", 1);
        charge("parseNodes", 1);
        if (typeof token !== "string")
          throw new TypeError("Invalid YAML token.");
      }
      // DG-443: a stored catalog source is held to a catalog's YAML write bounds (no alias) before
      // it is parsed; one stored before DG-64 past a bound is an invalid source, as unreadable
      // YAML is.
      if (yamlWriteProblem(source.yamlText, YAML_CATALOG_WRITE_LIMITS) !== null)
        throw new TypeError("Invalid catalog source.");
      const parsed = parseDocument(source.yamlText, { uniqueKeys: true });
      const walk = (node, depth = 0) => {
        charge("parseNodes", 1);
        charge("work", 1);
        if (depth > 48 || isAlias(node))
          throw new TypeError("Unsupported bounded catalog source.");
        if (isPair(node)) {
          walk(node.key, depth + 1);
          walk(node.value, depth + 1);
        } else if (isCollection(node))
          for (const item of node.items) walk(item, depth + 1);
      };
      walk(parsed.contents);
      if (parsed.errors.length) throw new TypeError("Invalid catalog source.");
      if (source.descriptor?.role !== "hierarchy")
        managedEntries += parsed.contents?.items?.length ?? 0;
    }
    charge(
      "work",
      consumption.parseNodes + Math.ceil(consumption.sourceBytes / 64),
    );
    return inspect(
      {
        sources: input.sources,
        requestedReferences: [],
        registrationSnapshot: input.registrationSnapshot,
        iconIndexHash: input.iconIndexHash,
        ...(input.iconIndex ? { iconIndex: input.iconIndex } : {}),
        ...(input.iconNames ? { iconNames: input.iconNames } : {}),
      },
      {
        namespace: input.namespace,
        afterReference: input.afterReference,
        limit: input.limit,
        consumption,
        charge,
        managedEntries,
      },
    );
  }
  return {
    inspectCatalogSources: (input) => inspect(input),
    enumerateCatalogNamespace,
    /**
     * DG-103: every reference the release base and icon index resolve, for built-in completion.
     * DG-129: `overlay` (`{ key, sources: [{ role, vendor, yamlText }] }`) is a person's own
     * catalog files, which replace the base's file for their slot.
     */
    async builtInReferences(overlay = null) {
      const engine = await load();
      const base = await baseCatalog(engine);
      if (overlay)
        return remember(`references:${base.version}:${overlay.key}`, () =>
          references(engine, withOverlay(base.release, overlay)),
        );
      if (builtIns?.version === base.version) return builtIns.value;
      const value = references(engine, base.release);
      builtIns = { version: base.version, value };
      return value;
    },
    /**
     * DG-103: the registration slots a snapshot must establish for the given release vendors to
     * be inspected: the hierarchy, vendor and parts for each, and transitively the icon vendors of
     * those vendors' release parts (lucide has no slots). DG-129: `overlay` as above.
     */
    async releaseContextDescriptors(requested, overlay = null) {
      const engine = await load();
      const base = await baseCatalog(engine);
      let entries;
      if (overlay)
        entries = remember(`context:${base.version}:${overlay.key}`, () =>
          contextEntries(engine, withOverlay(base.release, overlay)),
        );
      else {
        if (releaseContext?.version !== base.version)
          releaseContext = {
            version: base.version,
            value: contextEntries(engine, base.release),
          };
        entries = releaseContext.value;
      }
      return contextDescriptors(entries, requested);
    },
    async compatibilityProfile() {
      const engine = await load();
      if (
        !Array.isArray(engine.ICON_NAMES) &&
        !(engine.ICON_NAMES instanceof Set)
      )
        throw new TypeError("Invalid static icon names.");
      return Object.freeze({
        version: 1,
        adapterVersion: CATALOG_ADAPTER_VERSION,
        iconIndexHash: `sha256:${registryHash(engine.ICON_INDEX, new Set(engine.ICON_NAMES))}`,
        // Approval accepts an entry pinned to an older registry while its
        // icon still exists (review-preparation.mjs `iconStillExists`).
        iconNames: Object.freeze([...engine.ICON_NAMES].sort()),
      });
    },
  };
}
const defaultAdapter = createCatalogCompatibility();
export const inspectCatalogSources = defaultAdapter.inspectCatalogSources;
export const enumerateCatalogNamespace =
  defaultAdapter.enumerateCatalogNamespace;
