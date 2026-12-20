import { catalogEntryNames } from "../catalog-hierarchy.mjs";
import { createHash } from "node:crypto";
import { assetKind } from "./asset-kinds.mjs";
import { inspectDocument } from "./document-inspection.mjs";
import { inspectImageDescriptor } from "./image-descriptor.mjs";
import { inspectProfileDescriptor } from "./profile-descriptor.mjs";
import { compilePresentation } from "./story-compile.mjs";
import {
  isUnfinishedFinding,
  unfinishedSentence,
} from "./story-save-problems.mjs";
import { storyEmbedResolver, storySectionLoader } from "./story-embeds.mjs";
import { storyReferenceTargets } from "./story-references.mjs";
import { contractFromManifest, parseTemplate } from "./story-template.mjs";
import { parseTheme } from "./theme.mjs";
import { parseDocumentDesign } from "./document-design.mjs";
import { parsePackage } from "./design-packages.mjs";
import { loadWhiteboard } from "../../src/spec/whiteboard-source.mjs";
import { loadChart } from "../../src/spec/chart-source.mjs";
import { loadTable, parseTable } from "../../src/spec/table-source.mjs";
import { illustrationIconSet } from "./organization.mjs";
import {
  YAML_WRITE_LIMITS,
  yamlProblemDiagnostics,
  yamlWriteProblem,
} from "./safe-yaml.mjs";

/**
 * DG-443: the bound a diagram or component text (stored, pinned, or offered) is past, before the
 * content engine parses it, or null within the bounds. Both Atlas dialect kinds are held to
 * `YAML_WRITE_LIMITS` at their write entry (DG-64), so every text storable since then reads here
 * exactly as before; a revision stored before DG-64 may be past one and is never parsed.
 */
const dialectBoundProblem = (yamlText) =>
  yamlWriteProblem(yamlText, YAML_WRITE_LIMITS);

/** Hash exact UTF-8 text: no newline, whitespace, or Unicode normalization. */
export function hashContent(yamlText) {
  assertText(yamlText);
  return createHash("sha256").update(yamlText, "utf8").digest("hex");
}

function assertText(text) {
  if (
    typeof text !== "string" ||
    Buffer.from(text, "utf8").toString("utf8") !== text
  )
    throw new TypeError("Content must be a UTF-8 representable string.");
}

/** Canonical JSON v1: sorted object keys, original array order and strings. */
export function canonicalMetadata(value, ancestors = new Set()) {
  if (value === null || typeof value === "boolean")
    return JSON.stringify(value);
  if (typeof value === "string") {
    assertText(value);
    return JSON.stringify(value);
  }
  if (typeof value === "number" && Number.isFinite(value))
    return JSON.stringify(value);
  if (
    !value ||
    typeof value !== "object" ||
    (!Array.isArray(value) && Object.getPrototypeOf(value) !== Object.prototype)
  )
    throw new TypeError("Dependency metadata must contain only JSON values.");
  if (ancestors.has(value))
    throw new TypeError("Dependency metadata must not contain cycles.");
  const keys = Reflect.ownKeys(value);
  if (
    keys.some((key) => {
      const descriptor = Object.getOwnPropertyDescriptor(value, key);
      return (
        typeof key !== "string" ||
        !("value" in descriptor) ||
        (!descriptor.enumerable && !(Array.isArray(value) && key === "length"))
      );
    })
  )
    throw new TypeError(
      "Dependency metadata must contain only JSON properties.",
    );
  if (Array.isArray(value)) {
    if (keys.length !== value.length + 1)
      throw new TypeError(
        "Dependency metadata arrays must be dense JSON arrays.",
      );
    for (let index = 0; index < value.length; index++)
      if (!Object.hasOwn(value, index))
        throw new TypeError(
          "Dependency metadata arrays must not contain sparse slots.",
        );
  }
  ancestors.add(value);
  try {
    return Array.isArray(value)
      ? `[${value.map((item) => canonicalMetadata(item, ancestors)).join(",")}]`
      : `{${keys
          .sort()
          .map(
            (key) =>
              `${canonicalMetadata(key)}:${canonicalMetadata(value[key], ancestors)}`,
          )
          .join(",")}}`;
  } finally {
    ancestors.delete(value);
  }
}

export const hashMetadata = (value) => hashContent(canonicalMetadata(value));

function snapshotInputs(yamlText, dependencies) {
  assertText(yamlText);
  if (!Array.isArray(dependencies))
    throw new TypeError("Dependencies must be an array.");
  // Validate original metadata before cloning can discard non-JSON object properties.
  for (const snapshot of dependencies)
    if (snapshot?.kind === "catalog") {
      canonicalMetadata(snapshot.catalogEntry);
      if (snapshot.provenance !== undefined) canonicalMetadata(snapshot);
    }
  // Capture before any asynchronous compiler load; later caller edits cannot alter the check.
  return structuredClone(dependencies);
}

function dependencySources(engine, dependencies) {
  const files = new Map();
  const catalog = [];
  const entries = [];
  const seen = new Set();
  // DG-280: across entries a catalog document (and a registered target) stands for one slot,
  // but each entry keeps the publication of it that it was resolved with; only an entry and the
  // icon entries that supply it must agree (checked below, once every entry is known).
  // One immutable revision is still pinned the same way everywhere (same hash and authority).
  const documentSlots = new Map();
  const targetSlots = new Map();
  const revisionPins = new Map();
  const sealedPins = new Map();
  for (const snapshot of dependencies) {
    if (!snapshot || typeof snapshot !== "object" || Array.isArray(snapshot))
      throw new TypeError("Each dependency must be a snapshot object.");
    const { kind, reference, documentId, revisionId } = snapshot;
    const sourceAware =
      kind === "catalog" &&
      ["builtin", "managed-catalog"].includes(snapshot.provenance);
    if (
      typeof reference !== "string" ||
      (!sourceAware &&
        (typeof documentId !== "string" ||
          documentId.trim() === "" ||
          documentId.length > 256 ||
          typeof revisionId !== "string" ||
          revisionId.trim() === "" ||
          revisionId.length > 256))
    )
      throw new TypeError(
        "Dependencies require a reference, documentId and immutable revisionId.",
      );
    if (snapshot.provenance !== undefined && !sourceAware)
      throw new TypeError("Unknown catalog snapshot provenance.");
    let normalized;
    let contentHash;
    if (kind === "diagram") {
      const path = engine.refFileOf(reference);
      if (!path) throw new TypeError("Invalid diagram dependency reference.");
      normalized = `ws/${path}`;
      contentHash = hashContent(snapshot.yamlText);
      files.set(path, { text: snapshot.yamlText, mtime: 0 });
    } else if (kind === "catalog") {
      const entry = snapshot.catalogEntry;
      if (
        engine.refForm(reference) !== "catalog" ||
        !entry ||
        reference !== `catalog/${entry.name}` ||
        !["name", "vendor", "label", "icon"].every(
          (key) => typeof entry[key] === "string",
        )
      )
        throw new TypeError(
          "Catalog snapshot must match its reference and supply entry fields.",
        );
      // Ask the dialect's ref parser to enforce its catalog grammar, rather than duplicating it.
      if (engine.catalogRefsOf({ nodes: [{ ref: reference }] }).length !== 1)
        throw new TypeError("Invalid catalog dependency reference.");
      normalized = reference;
      contentHash = hashContent(canonicalMetadata(entry));
      catalog.push(entry);
    } else throw new TypeError("Dependency kind must be diagram or catalog.");
    if (seen.has(normalized))
      throw new TypeError("Duplicate normalized dependency reference.");
    seen.add(normalized);
    if (sourceAware) {
      if (
        documentId !== undefined ||
        revisionId !== undefined ||
        !/^[a-f0-9]{64}$/.test(snapshot.iconIndexHash) ||
        snapshot.metadataHash !== contentHash ||
        !Array.isArray(snapshot.sourcePins) ||
        snapshot.sourcePins.length > 64 ||
        (snapshot.provenance === "builtin"
          ? snapshot.sourcePins.length !== 0
          : snapshot.sourcePins.length === 0)
      )
        throw new TypeError(
          "Source-aware catalog snapshots require exact metadata/artifact hashes and explicit provenance.",
        );
      // Each immutable entry retains the registry used when it was resolved. A later edit
      // can add entries without rewriting historical registry provenance.
      const sourceIds = new Set();
      const sourceSlots = new Set();
      const pinsBySlot = new Map();
      for (const pin of snapshot.sourcePins) {
        if (
          !pin ||
          typeof pin !== "object" ||
          !["vendor", "parts", "hierarchy"].includes(pin.role) ||
          (pin.role === "hierarchy"
            ? pin.vendor !== null
            : typeof pin.vendor !== "string" ||
              !/^[a-z0-9][a-z0-9-]*$/.test(pin.vendor) ||
              pin.vendor === "lucide") ||
          ![pin.documentId, pin.revisionId].every(
            (id) => typeof id === "string" && id.trim() && id.length <= 256,
          ) ||
          !/^[a-f0-9]{64}$/.test(pin.contentHash) ||
          sourceIds.has(pin.documentId) ||
          sourceSlots.has(`${pin.role}:${pin.vendor}`) ||
          !pin.authority ||
          !(
            (pin.authority.type === "direct" &&
              Object.keys(pin.authority).length === 1) ||
            (pin.authority.type === "publication" &&
              Object.keys(pin.authority).length === 3 &&
              [
                pin.authority.publicationId,
                pin.authority.targetDocumentId,
              ].every(
                (id) => typeof id === "string" && id.trim() && id.length <= 256,
              ))
          )
        )
          throw new TypeError("Invalid catalog source provenance pin.");
        const sealedPin = canonicalMetadata(pin);
        const sourceSlot = `${pin.role}:${pin.vendor ?? ""}`;
        const registeredTarget =
          pin.authority.type === "publication"
            ? pin.authority.targetDocumentId
            : pin.documentId;
        const revisionKey = JSON.stringify([pin.documentId, pin.revisionId]);
        if (
          (documentSlots.has(pin.documentId) &&
            documentSlots.get(pin.documentId) !== sourceSlot) ||
          (targetSlots.has(registeredTarget) &&
            targetSlots.get(registeredTarget) !== sourceSlot) ||
          (revisionPins.has(revisionKey) &&
            revisionPins.get(revisionKey) !== sealedPin)
        )
          throw new TypeError(
            "Catalog snapshots disagree on an immutable source pin.",
          );
        documentSlots.set(pin.documentId, sourceSlot);
        targetSlots.set(registeredTarget, sourceSlot);
        revisionPins.set(revisionKey, sealedPin);
        pinsBySlot.set(sourceSlot, sealedPin);
        sourceIds.add(pin.documentId);
        sourceSlots.add(`${pin.role}:${pin.vendor}`);
      }
      sealedPins.set(snapshot, pinsBySlot);
      entries.push({
        kind,
        reference: normalized,
        contentHash,
        provenance: snapshot.provenance,
        sourcePins: snapshot.sourcePins,
        iconIndexHash: snapshot.iconIndexHash,
      });
    } else
      entries.push({
        kind,
        reference: normalized,
        documentId,
        revisionId,
        contentHash,
      });
  }
  // Prevent catalogLookupOf's last-write-wins behavior from choosing an ambiguous historical pin.
  const catalogNames = new Set();
  for (const entry of catalog) {
    for (const name of catalogEntryNames(entry)) {
      if (typeof name !== "string" || catalogNames.has(name))
        throw new TypeError(
          "Catalog snapshot names and aliases must be unique.",
        );
      catalogNames.add(name);
    }
  }
  // DG-280: an entry is drawn with the icon entries that supply it, so those were resolved
  // together and must carry the same publication of every source they share. Independent
  // entries may differ: a linked component's parts keep the pins they were saved with while a
  // part added after a catalog edit carries the newer ones, and nothing is re-resolved.
  // The whole icon chain is walked (an icon entry whose own icon comes from a third entry),
  // which is stricter than the compiler's suppliedBy, a single level; the same rule is applied
  // to stored manifests by catalogPinsProblem (catalog-snapshot.mjs).
  const snapshotByName = new Map();
  for (const snapshot of dependencies)
    if (snapshot.kind === "catalog")
      for (const name of catalogEntryNames(snapshot.catalogEntry))
        snapshotByName.set(name, snapshot);
  for (const [snapshot, pins] of sealedPins) {
    const visited = new Set([snapshot]);
    for (
      let supplier = snapshotByName.get(snapshot.catalogEntry.icon);
      supplier && !visited.has(supplier);
      supplier = snapshotByName.get(supplier.catalogEntry.icon)
    ) {
      visited.add(supplier);
      for (const [slot, sealed] of sealedPins.get(supplier) ?? [])
        if (pins.has(slot) && pins.get(slot) !== sealed)
          throw new TypeError(
            "Catalog snapshots disagree on an immutable source pin.",
          );
    }
  }
  const catalogLookup = engine.catalogLookupOf(catalog);
  for (const snapshot of dependencies) {
    // An icon of the pack's illustration set comes from the release's icon index (sealed by the snapshot's
    // iconIndexHash), not from an icon entry, whichever catalog the part came from: the curated
    // Generic parts are registered documents once the catalog is Public/Catalog (DG-129).
    const usesIndexedBuiltinIcon =
      snapshot.kind === "catalog" &&
      illustrationIconSet !== null &&
      snapshot.catalogEntry.icon.startsWith(`${illustrationIconSet}/`) &&
      engine.ICON_NAMES.has(snapshot.catalogEntry.icon);
    if (
      snapshot.kind === "catalog" &&
      snapshot.provenance &&
      snapshot.catalogEntry.part &&
      !snapshot.catalogEntry.icon.startsWith("lucide/") &&
      !catalogLookup.has(snapshot.catalogEntry.icon) &&
      !usesIndexedBuiltinIcon
    )
      throw new TypeError(
        "Catalog part snapshots require their complete icon-entry default closure.",
      );
  }
  entries.sort((a, b) =>
    a.reference < b.reference ? -1 : a.reference > b.reference ? 1 : 0,
  );
  const manifest = {
    version: entries.some((entry) => entry.provenance) ? 2 : 1,
    entries,
  };
  return {
    sources: { files, catalog: catalogLookup },
    dependencyManifest: {
      ...manifest,
      hash: hashContent(canonicalMetadata(manifest)),
    },
  };
}

/**
 * A Markdown document (DG-136): inspected by document-inspection.mjs alone,
 * never by the content engine (which is not even loaded) or the catalog. It
 * has no dependencies, so its manifest is the empty version 1 manifest a
 * diagram without pins gets; it has no dialect version (its fixed schema
 * version is the registry's).
 */
function inspectMarkdown(
  kind,
  yamlText,
  dependencies,
  designSlugs,
  designNames,
) {
  return inspectAlone(kind, yamlText, dependencies, (text) =>
    inspectDocument(text, { designSlugs, designNames }),
  );
}

/**
 * An Image asset's descriptor (DG-145): inspected by image-descriptor.mjs
 * alone, like a Markdown document. It pins nothing, so its manifest is the
 * same empty version 1 manifest. Whether its `asset` hash is the linked
 * object's is the save's check (content-services.mjs), not this one.
 */
function inspectImage(kind, yamlText, dependencies) {
  return inspectAlone(kind, yamlText, dependencies, inspectImageDescriptor);
}

/**
 * A profile file (DG-260, a project file): inspected by profile-descriptor.mjs
 * with its kind's key table alone, like an Image asset's descriptor. Its pins
 * follow its ws/ references and are checked by the save
 * (source-selection.mjs), so its manifest is the same empty version 1
 * manifest a Markdown document's is.
 */
function inspectProfile(kind, yamlText, dependencies) {
  return inspectAlone(kind, yamlText, dependencies, (text) =>
    inspectProfileDescriptor(kind, text),
  );
}

/**
 * A brand template (DG-222): its manifest validated against
 * schema/story-template.v1.json and the cross references the schema
 * cannot state (story-template.mjs), without the content engine. Each
 * diagnostic keeps its manifest code (`template-yaml`, `template-schema`,
 * `template-reference`, `template-literal`) under the stage `template`.
 */
function inspectPresentationTemplate(kind, yamlText) {
  const { diagnostics } = parseTemplate(yamlText);
  return diagnostics.map((d) => ({
    stage: "template",
    code: d.code,
    severity: "error",
    path: d.path ?? "",
    message: d.message,
  }));
}

/** DG-320: the diagnostics of a theme or a document design, as issues of its own stage. */
/**
 * DG-533: a whiteboard's diagnostics (src/spec/whiteboard-source.mjs `loadWhiteboard`), every
 * one an error at the dialect stage with its own code, path and message; `retiredIds` are the
 * IDs earlier revisions of the board used and its head no longer does (a save's, never a
 * restore's), so a board that uses one again is refused with `reused-id`.
 */
function inspectWhiteboard(yamlText, retiredIds) {
  const { diagnostics } = loadWhiteboard(yamlText, { retiredIds });
  return diagnostics.map((d) => ({
    stage: "dialect",
    code: d.code,
    severity: "error",
    path: d.path ?? "",
    message: d.message,
  }));
}

/**
 * DG-554: a chart's diagnostics (src/spec/chart-source.mjs `loadChart`: the parse and
 * `validateChart`), every one an error at the dialect stage with its own code, the field it is
 * at (`path`, `marks[2].value`) and its message.
 */
function inspectChart(yamlText) {
  const { diagnostics } = loadChart(yamlText);
  return diagnostics.map((d) => ({
    stage: "dialect",
    code: d.code,
    severity: "error",
    path: d.path ?? "",
    message: d.message,
  }));
}

/**
 * DG-584: the column types a stored table may have in this release (the item's scope: the
 * plain columns), and DG-583's formula columns (checked by the formula language on every save,
 * src/spec/table-formula.mjs). Links, lookups and rollups are named by the format already
 * (docs/table-format.md) and arrive with their own item (DG-586); until then a stored table
 * naming one is refused, so no stored definition depends on rules not built yet.
 */
export const SERVED_TABLE_COLUMN_TYPES = Object.freeze([
  "text",
  "number",
  "date",
  "check",
  "choice",
  "person",
  "formula",
]);
/** DG-584: the column types of the format that later items serve (DG-586). */
const LATER_TABLE_COLUMN_TYPES = Object.freeze(["link", "lookup", "rollup"]);

/**
 * DG-584 (item rule "Keys never change. Renaming a column changes its label only."): the
 * diagnostics of a table save that changed a column's key, checked against the definition it
 * replaces (`previousText`, the head's source: of the document saved or restored, or of the target an
 * approval publishes into; none for a create). A key the head
 * had that is gone while a new key carries its label (compared without regard to case) is
 * that column with a changed key: the stored cells name the old key, so the save is refused
 * with `key-changed` at the new key. Dropping a column alone is no key change: the definition
 * is saved and the rows keep their cells (the row store drops them only after the owner
 * confirmed, contract §4.4).
 */
export function tableKeyChanges(previousText, source) {
  if (typeof previousText !== "string" || !source) return [];
  const { value } = parseTable(previousText);
  const before = Array.isArray(value?.columns) ? value.columns : [];
  const keys = new Set(source.columns.map((c) => c.key));
  const gone = new Map();
  for (const c of before)
    if (
      typeof c?.key === "string" &&
      typeof c?.label === "string" &&
      !keys.has(c.key)
    )
      gone.set(c.label.toLowerCase(), c.key);
  const kept = new Set(before.map((c) => c?.key));
  const out = [];
  source.columns.forEach((c, i) => {
    const old = gone.get(c.label.toLowerCase());
    if (kept.has(c.key) || old === undefined) return;
    out.push({
      code: "key-changed",
      path: `columns[${i}].key`,
      message: `The column ${c.label} had the key ${old}; a key never changes. Keep the key ${old} and change only the label.`,
    });
  });
  return out;
}

/**
 * DG-584: a table's diagnostics (src/spec/table-source.mjs `loadTable`: the parse and
 * `validateTable`), every one an error at the dialect stage with its own code, path and
 * message. Besides the format's own: the source is a table (a workbook or a form is another
 * kind), it carries no `examples` (only a template does; a stored table never does and a new
 * one starts empty, decision 19), its columns are of the types served today
 * (`SERVED_TABLE_COLUMN_TYPES`), and no column's key changed since `previousText`.
 */
function inspectTable(yamlText, previousText) {
  const { source, kind, diagnostics } = loadTable(yamlText);
  const found = diagnostics.map((d) => ({
    code: d.code,
    path: d.path ?? "",
    message: d.message,
  }));
  if (kind !== null && kind !== "table")
    found.push({
      code: "wrong-kind",
      path: "",
      message: `This source is a ${kind}; a table starts with table: 1.`,
    });
  // A column of a later item's type is named as such even when the format refuses it for
  // another reason too (a formula column without its formula), so the reason is plain.
  const columns = kind === "table" ? parseTable(yamlText).value?.columns : null;
  (Array.isArray(columns) ? columns : []).forEach((c, i) => {
    if (
      typeof c?.type === "string" &&
      LATER_TABLE_COLUMN_TYPES.includes(c.type)
    )
      found.push({
        code: "column-type-later",
        path: `columns[${i}].type`,
        message: `The column ${typeof c.label === "string" ? c.label : (c.key ?? i + 1)} is of type ${c.type}, which Atlas does not store yet. Use ${SERVED_TABLE_COLUMN_TYPES.join(", ")}.`,
      });
  });
  if (source && kind === "table") {
    if (source.examples !== undefined)
      found.push({
        code: "examples-not-stored",
        path: "examples",
        message:
          "A stored table has no examples: a new table starts empty. Leave examples out; rows are added to the table itself.",
      });
    found.push(...tableKeyChanges(previousText, source));
  }
  return found.map((d) => ({ stage: "dialect", severity: "error", ...d }));
}

function inspectDesign(format, yamlText) {
  const { diagnostics } =
    format === "theme"
      ? parseTheme(yamlText)
      : format === "design-package"
        ? parsePackage(yamlText)
        : parseDocumentDesign(yamlText);
  return diagnostics.map((d) => ({
    stage: "template",
    code: d.code,
    severity: "error",
    path: d.path ?? "",
    message: d.message,
  }));
}

/** The compiler's `warn` is the managed contract's `warning`. */
const SEVERITY = Object.freeze({ error: "error", warn: "warning" });

/**
 * A story (DG-222): compiled by story-compile.mjs against the
 * contract derived from its template's manifest, `template.manifest` (the
 * publication the save resolved: the template's latest, or the one its
 * `template-version` pins, DG-547: or its `package-version` pin reaches through the theme
 * package), or against no contract when the save found none
 * (then L-001 names the missing template). The contract's icon inventory is
 * the content engine's icon names under each set the manifest declares. Every
 * diagnostic keeps its rule code (L-xxx) and the compiler's stage
 * (`structure`, `brand`, `references`, and `story` for the envelope's L-4xx,
 * DG-287); the static compiler never produces the measured L-2xx rules
 * (DG-223). A story-stage error refuses the save like any other error.
 *
 * DG-224: with `embeds` (the slide-body embed targets the save loaded for
 * the saver, source-selection.mjs `storyEmbeds`) the references stage runs
 * for a save: L-301 (missing, unreadable, draft-only, no such slide) and
 * L-303 (withdrawn) warn, L-302 (circular slide embed) refuses the save.
 * Without them (a template's migration report) it does not run.
 *
 * DG-225: a diagnostic the compiler places on a source line keeps that place
 * as `range`, the string offsets of the line from its column to its end
 * (`lineRange`), so the saved diagnostics point into the saved text as a
 * Markdown document's do and the slide editor's Validation tab finds the
 * slide and element on that line. One the compiler does not place has none.
 *
 * DG-294: with `sections` (source-selection.mjs `storySections`) the section
 * instance tree runs too. Its findings (L-312, L-314, L-501..L-504) are
 * returned apart, `sectionIssues`, from every other compiler finding
 * (`issues`): their messages are the server's own, built from the saver's
 * text and the sources they may read, so the save keeps them where every
 * other compiler message is replaced by a fixed sentence.
 */
function inspectPresentation(
  yamlText,
  contract,
  embeds = null,
  sections = null,
  defaultTemplate = false,
) {
  const resolver = embeds ? storyEmbedResolver(embeds, yamlText) : null;
  if (resolver && sections) resolver.loadStory = storySectionLoader(sections);
  const { diagnostics, sectionDiagnostics = [] } = compilePresentation(
    yamlText,
    contract,
    resolver,
    { purpose: "save", defaultTemplate },
  );
  const range = lineRange(yamlText);
  const selfLinked = selfLinkedSections(yamlText, embeds?.self ?? null);
  const fromSections = new Set(sectionDiagnostics);
  const issues = [],
    sectionIssues = [];
  for (const d of diagnostics) {
    if (d.code === "L-312" && selfLinked.has(d.element)) continue;
    const offsets = range(d.range);
    const located = offsets ? { range: offsets } : {};
    (fromSections.has(d) ? sectionIssues : issues).push({
      stage: d.stage,
      code: d.code,
      severity: SEVERITY[d.severity] ?? "error",
      path: "",
      message: isUnfinishedFinding(d)
        ? unfinishedSentence(yamlText, { message: d.message, ...located })
        : d.message,
      ...located,
    });
  }
  return { issues, sectionIssues };
}

/**
 * DG-294 (P1 carry-over): the ids of the shared sections of `yamlText` that link a section of the
 * story itself (`self`, its document id). The save's reference pins already refuse such a link
 * (source-selection.mjs `storyReferences`: `ref-cycle`), so the instance tree's L-312 for the same
 * link is dropped and the problem is reported once; a cycle through other stories is L-312 alone.
 */
function selfLinkedSections(yamlText, self) {
  if (!self) return new Set();
  const own = storyReferenceTargets(yamlText).find(
    (t) => t.documentId === self,
  );
  return new Set(
    (own?.uses ?? [])
      .filter((u) => u.use === "section" && typeof u.id === "string")
      .map((u) => u.id),
  );
}

/**
 * The string offsets `[start, end]` in `text` of a compiler position
 * `{ line, column }` (1-based): from the column to the end of its line,
 * before the line break (LF or CRLF); null for no position or one outside
 * the text. A column past the line's end is the line's end.
 */
export function lineRange(text) {
  const starts = [0];
  for (let i = text.indexOf("\n"); i !== -1; i = text.indexOf("\n", i + 1))
    starts.push(i + 1);
  return (position) => {
    const line = position?.line;
    if (!Number.isSafeInteger(line) || line < 1 || line > starts.length)
      return null;
    const start = starts[line - 1];
    let end = line < starts.length ? starts[line] - 1 : text.length;
    if (end > start && text[end - 1] === "\r") end -= 1;
    const column = Number.isSafeInteger(position.column)
      ? Math.max(1, position.column)
      : 1;
    return [Math.min(start + column - 1, end), end];
  };
}

/** A kind inspected without the catalog, from its own `issues`. */
function inspected(kind, yamlText, issues) {
  const valid = !issues.some((issue) => issue.severity === "error");
  const manifest = { version: 1, entries: [] };
  return {
    version: 1,
    kind,
    yamlText,
    contentHash: hashContent(yamlText),
    dialectVersion: null,
    supported: true,
    status: valid ? "valid" : "invalid",
    ok: valid,
    canPublish: valid,
    issues,
    spec: null,
    view: null,
    dependencyManifest: {
      ...manifest,
      hash: hashContent(canonicalMetadata(manifest)),
    },
    compatibility: { currentDialect: null, readableDialects: [] },
  };
}

/**
 * The icon inventory of a manifest's sets (`{ [set]: string[] }`) from the
 * content engine's icon names (`set/name`); empty for an engine without them.
 */
export function iconInventory(engine, manifest) {
  const names = engine?.ICON_NAMES ? [...engine.ICON_NAMES] : [];
  return Object.fromEntries(
    Object.keys(manifest?.icons?.sets ?? {}).map((set) => [
      set,
      names
        .filter((name) => name.startsWith(`${set}/`))
        .map((name) => name.slice(set.length + 1))
        .sort(),
    ]),
  );
}

function noDependencies(yamlText, dependencies) {
  assertText(yamlText);
  if (!Array.isArray(dependencies) || dependencies.length)
    throw new TypeError("A document has no dependencies.");
}

/** A kind inspected without the content engine or the catalog. */
function inspectAlone(kind, yamlText, dependencies, inspect) {
  assertText(yamlText);
  if (!Array.isArray(dependencies) || dependencies.length)
    throw new TypeError("A document has no dependencies.");
  const { valid, diagnostics } = inspect(yamlText);
  const manifest = { version: 1, entries: [] };
  return {
    version: 1,
    kind,
    yamlText,
    contentHash: hashContent(yamlText),
    dialectVersion: null,
    supported: true,
    status: valid ? "valid" : "invalid",
    ok: valid,
    canPublish: valid,
    issues: diagnostics,
    spec: null,
    view: null,
    dependencyManifest: {
      ...manifest,
      hash: hashContent(canonicalMetadata(manifest)),
    },
    compatibility: { currentDialect: null, readableDialects: [] },
  };
}

/**
 * Transport independent adapter. The production loader imports the build's private content
 * engine bundle (the TS compiler and, since DG-117, the layout report path, which bundles
 * React for its shared layout modules but never touches a DOM); tests may inject the same
 * engine through Vite's existing TS runner.
 * Loading failures propagate: unavailable infrastructure must never masquerade as bad YAML.
 */
export function createContentCompatibility({
  loadEngine = () => import("../../.managed/content-engine.mjs"),
} = {}) {
  let enginePromise;
  async function load() {
    if (!enginePromise)
      enginePromise = Promise.resolve()
        .then(loadEngine)
        .catch((error) => {
          enginePromise = undefined;
          throw error;
        });
    return enginePromise;
  }

  /**
   * DG-222: the compiler contract of a valid template manifest (what
   * `story` (verb contract) returns), its icon inventory from the content
   * engine; null for no manifest or an invalid one.
   */
  /**
   * DG-547: `contract` with the theme package version its template resolved through
   * (`presentationTemplate.package`, `{ name, version }` or null), so the compiler checks a
   * `package-version` pin; unchanged when the caller resolved no package (`package` absent).
   */
  function withPackage(contract, presentationTemplate) {
    if (
      !contract ||
      !presentationTemplate ||
      !("package" in presentationTemplate)
    )
      return contract;
    const p = presentationTemplate.package;
    return {
      ...contract,
      package: p ? { name: p.name, version: p.version } : null,
    };
  }

  async function presentationContract(manifest) {
    if (!manifest) return null;
    const engine = await load();
    return contractFromManifest(manifest, {
      icons: iconInventory(engine, manifest),
    });
  }

  /**
   * `presentationTemplate` (DG-222, a `presentation` only): `{ manifest,
   * embeds? }`, the template publication the caller resolved for this source
   * (null when it found none) and, DG-224, the targets of its slide-body
   * embeds (`storyEmbeds`) the references stage checks. `designSlugs` (DG-178, a Markdown document only): the tenant's current design
   * pieces its `::decoration` lines are checked against (`currentDesignSlugs`); without it, the
   * release's. `designNames` (DG-323, a Markdown document only): the tenant's published
   * document design names a front matter's `design` is checked against; without it, the
   * release's. `previousText` (DG-584, a table only): the source of the head a save replaces,
   * whose column keys the save or restore keeps (`tableKeyChanges`); absent for a create.
   */
  async function inspectContent({
    kind = "diagram",
    yamlText,
    dependencies = [],
    presentationTemplate = null,
    designSlugs,
    designNames,
    retiredIds = [],
    previousText,
  }) {
    // The registry's inspection formats this function knows; anything else
    // is refused before any work, as an unknown kind always was.
    const format = assetKind(kind)?.format;
    if (format === "markdown")
      return inspectMarkdown(
        kind,
        yamlText,
        dependencies,
        designSlugs,
        designNames,
      );
    if (format === "image-descriptor")
      return inspectImage(kind, yamlText, dependencies);
    if (format === "profile-descriptor")
      return inspectProfile(kind, yamlText, dependencies);
    if (format === "story-template") {
      noDependencies(yamlText, dependencies);
      return inspected(
        kind,
        yamlText,
        inspectPresentationTemplate(kind, yamlText),
      );
    }
    // DG-320: a theme or a document design is checked by its own validator; the theme's
    // `extends` chain needs the stored themes and is checked where they are read (DG-321).
    // DG-547: a theme package is checked by its own validator (design-packages.mjs); its
    // members' versions are checked where it is published (review-services.mjs).
    if (
      format === "theme" ||
      format === "document-design" ||
      format === "design-package"
    ) {
      noDependencies(yamlText, dependencies);
      return inspected(kind, yamlText, inspectDesign(format, yamlText));
    }
    if (format === "whiteboard") {
      noDependencies(yamlText, dependencies);
      return inspected(kind, yamlText, inspectWhiteboard(yamlText, retiredIds));
    }
    if (format === "chart") {
      noDependencies(yamlText, dependencies);
      return inspected(kind, yamlText, inspectChart(yamlText));
    }
    // DG-584: a table, checked against the definition it replaces when it has one.
    if (format === "table") {
      noDependencies(yamlText, dependencies);
      return inspected(kind, yamlText, inspectTable(yamlText, previousText));
    }
    if (format === "story") {
      noDependencies(yamlText, dependencies);
      const { issues, sectionIssues } = inspectPresentation(
        yamlText,
        withPackage(
          await presentationContract(presentationTemplate?.manifest ?? null),
          presentationTemplate,
        ),
        presentationTemplate?.embeds ?? null,
        presentationTemplate?.sections ?? null,
        // DG-329: the template is the tenant's default design, the story names none.
        presentationTemplate?.defaulted === true,
      );
      // A section error refuses the save like any other error; its finding is kept apart
      // (`sectionIssues`), so only the save that loaded the sources reports it with its message.
      return {
        ...inspected(kind, yamlText, [...issues, ...sectionIssues]),
        issues,
        sectionIssues,
      };
    }
    if (format !== "atlas-dialect" && format !== "atlas-catalog")
      throw new TypeError("Unknown managed content kind.");
    const snapshots = snapshotInputs(yamlText, dependencies);
    const engine = await load();
    const { sources, dependencyManifest } = dependencySources(
      engine,
      snapshots,
    );
    if (format === "atlas-catalog")
      return {
        version: 1,
        kind,
        yamlText,
        contentHash: hashContent(yamlText),
        dialectVersion: null,
        supported: false,
        status: "unvalidated",
        ok: false,
        canPublish: false,
        issues: [
          {
            stage: "compatibility",
            code: "unsupported-content-kind",
            severity: "error",
            path: "",
            message:
              "Catalog entry YAML is retained without diagram validation. A catalog compatibility adapter is required before publication.",
          },
        ],
        spec: null,
        view: null,
        dependencyManifest,
        compatibility: { currentDialect: null, readableDialects: [] },
      };
    let checked;
    const dependencyIssues = [];
    let dialectVersion = null;
    // DG-443: a pinned diagram dependency past a bound is never handed to the engine: it is
    // removed from the files the compiler loads (a reference to it reads as missing), its own
    // check is skipped, and it is reported as an unreadable dependency naming the bound (the
    // range is left out: it locates the dependency's text, not this one).
    const overBoundDependencies = new Set();
    for (const snapshot of snapshots) {
      if (snapshot.kind !== "diagram") continue;
      const found = dialectBoundProblem(snapshot.yamlText);
      if (found === null) continue;
      overBoundDependencies.add(snapshot);
      sources.files.delete(engine.refFileOf(snapshot.reference));
      dependencyIssues.push({
        stage: "dependency",
        reference: snapshot.reference,
        code: "content-unreadable",
        severity: "error",
        path: "",
        message: found.message,
      });
    }
    // DG-443: this text past a bound is unreadable before any engine parser runs, as the
    // compiler's own refusal of content it cannot read is, with the bound's diagnostic.
    const ownBound = dialectBoundProblem(yamlText);
    if (ownBound !== null)
      checked = {
        ok: false,
        ast: null,
        spec: null,
        view: null,
        issues: yamlProblemDiagnostics(ownBound).map((issue) => ({
          ...issue,
          path: "",
        })),
      };
    else
      try {
        const { raw } = engine.parseArchYaml(yamlText);
        if (
          raw &&
          typeof raw === "object" &&
          !Array.isArray(raw) &&
          "diagram" in raw
        )
          dialectVersion = String(raw.diagram);
        const initial = engine.checkText(yamlText, engine.ICON_NAMES, sources);
        if (initial.ast)
          sources.files = await engine.loadComponentFiles(
            initial.ast,
            async (path) => sources.files.get(path) ?? null,
            sources.files,
          );
        checked = engine.checkText(yamlText, engine.ICON_NAMES, sources);
        if (initial.ast) {
          // The interactive compiler deliberately keeps descendant failures local. Publication
          // must additionally check every supplied historical snapshot against the same closure.
          for (const snapshot of snapshots.filter(
            (item) =>
              item.kind === "diagram" && !overBoundDependencies.has(item),
          )) {
            try {
              const childInitial = engine.checkText(
                snapshot.yamlText,
                engine.ICON_NAMES,
                sources,
              );
              const childSources = {
                ...sources,
                files: childInitial.ast
                  ? await engine.loadComponentFiles(
                      childInitial.ast,
                      async (path) => sources.files.get(path) ?? null,
                      sources.files,
                    )
                  : sources.files,
              };
              const child = engine.checkText(
                snapshot.yamlText,
                engine.ICON_NAMES,
                childSources,
              );
              dependencyIssues.push(
                ...child.issues.map((issue) => ({
                  ...issue,
                  stage: "dependency",
                  reference: `ws/${engine.refFileOf(snapshot.reference)}`,
                })),
              );
            } catch {
              dependencyIssues.push({
                stage: "dependency",
                reference: snapshot.reference,
                code: "content-unreadable",
                severity: "error",
                path: "",
                message:
                  "A pinned dependency could not be read. Its original text is retained.",
              });
            }
          }
        }
      } catch {
        // The authoritative parser can throw on recursive aliases. Preserve that draft without
        // disclosing compiler internals or allowing publication of partially compiled output.
        checked = {
          ok: false,
          ast: null,
          spec: null,
          view: null,
          issues: [
            {
              stage: "dialect",
              code: "content-unreadable",
              severity: "error",
              path: "",
              message:
                "The compiler could not read this content. Its original text is retained.",
            },
          ],
        };
      }
    const supported = engine.READ_VERSIONS.includes(dialectVersion);
    const issues = [...checked.issues, ...dependencyIssues];
    const ok =
      checked.ok &&
      !dependencyIssues.some((issue) => issue.severity === "error");
    if (supported && Number(dialectVersion) < Number(engine.DIALECT_VERSION))
      issues.push({
        stage: "compatibility",
        code: "deprecated-dialect",
        severity: "info",
        path: "diagram",
        message: `Dialect ${dialectVersion} remains readable. Preview an explicit upgrade to ${engine.DIALECT_VERSION}; saved originals are never rewritten.`,
      });
    return {
      version: 1,
      kind,
      yamlText,
      contentHash: hashContent(yamlText),
      dialectVersion,
      supported,
      status:
        !supported && dialectVersion !== null
          ? "unsupported"
          : ok
            ? "valid"
            : "invalid",
      ok,
      canPublish: supported && ok,
      issues,
      spec: checked.spec,
      view: checked.view,
      dependencyManifest,
      compatibility: {
        currentDialect: engine.DIALECT_VERSION,
        readableDialects: [...engine.READ_VERSIONS],
      },
    };
  }

  async function previewUpgrade(yamlText) {
    assertText(yamlText);
    const engine = await load();
    let preview;
    // DG-443: a text past a bound is not parsed; it previews as text the engine cannot read.
    if (dialectBoundProblem(yamlText) !== null)
      preview = {
        text: yamlText,
        from: null,
        changed: false,
        lines: [],
        reason: "yaml-error",
      };
    else
      try {
        // The hosted engine reads dialect 2 (inspectContent reports it supported), so the preview
        // must read it too: a current file is "current, no change", not unsupported-version.
        preview = engine.upgradeText(yamlText, { authoring: true });
      } catch {
        preview = {
          text: yamlText,
          from: null,
          changed: false,
          lines: [],
          reason: "yaml-error",
        };
      }
    return {
      version: 1,
      originalText: yamlText,
      originalHash: hashContent(yamlText),
      ...preview,
      contentHash: hashContent(preview.text),
      targetDialect: engine.DIALECT_VERSION,
      dryRun: true,
    };
  }

  async function compatibilityProfile() {
    const engine = await load();
    if (
      !Array.isArray(engine.READ_VERSIONS) ||
      !engine.READ_VERSIONS.length ||
      engine.READ_VERSIONS.length > 16 ||
      engine.READ_VERSIONS.some(
        (v) => typeof v !== "string" || !/^[0-9]{1,3}$/.test(v),
      ) ||
      new Set(engine.READ_VERSIONS).size !== engine.READ_VERSIONS.length
    )
      throw new TypeError("Invalid supported dialect profile.");
    return Object.freeze({
      version: 1,
      readVersions: Object.freeze([...engine.READ_VERSIONS]),
    });
  }
  const CATALOG_REFERENCE =
    /^catalog\/[a-z0-9][a-z0-9-]{0,63}(?:\/[a-z0-9][a-z0-9-]{0,63}){1,8}$/;
  const DIAGRAM_REFERENCE =
    /^ws\/(?!.*(?:^|\/)\.\.?(?:\/|$))[a-zA-Z0-9][a-zA-Z0-9_./ -]*$/;
  /**
   * DG-103: the references a diagram or component uses, read by the platform's own parser.
   * DG-443: none for a text past a bound, as for any text the parser cannot read; it is not parsed.
   */
  async function referencesOf(yamlText, pick) {
    const engine = await load();
    if (dialectBoundProblem(yamlText) !== null) return [];
    try {
      const { ast } = engine.checkText(yamlText, engine.ICON_NAMES, {});
      return ast ? [...new Set(pick(engine, ast))].sort() : [];
    } catch {
      return [];
    }
  }
  const catalogReferencesOf = (yamlText) =>
    referencesOf(yamlText, (engine, ast) =>
      engine
        .catalogRefsOf(ast)
        .map((name) => `catalog/${name}`)
        .filter(
          (r) => CATALOG_REFERENCE.test(r) && r.split("/")[1] !== "lucide",
        ),
    );
  const wsReferencesOf = (yamlText) =>
    referencesOf(yamlText, (engine, ast) =>
      engine
        .diagramRefsOf(ast)
        .map((file) => `ws/${String(file).replace(/\.ya?ml$/, "")}`)
        .filter((r) => r.length <= 1024 && DIAGRAM_REFERENCE.test(r)),
    );
  /**
   * DG-137: a diagram's story step ids and its id-less step count (the
   * engine's storyStepIdsOf), for a document's step fragment check.
   * DG-443: a text past a bound is not parsed and has no steps, as an unreadable one has none.
   */
  const storyStepIdsOf = async (yamlText) => {
    assertText(yamlText);
    const engine = await load();
    if (dialectBoundProblem(yamlText) !== null) return { ids: [], idless: 0 };
    return engine.storyStepIdsOf(yamlText);
  };
  /**
   * DG-138: the content engine's override source readers (`readOverrideSource`,
   * `overrideSourceText`), for `document-overrides.mjs`; null when this
   * engine predates them.
   */
  const overrideEngine = async () => {
    const engine = await load();
    return typeof engine.readOverrideSource === "function" &&
      typeof engine.overrideSourceText === "function"
      ? engine
      : null;
  };
  return {
    inspectContent,
    presentationContract,
    previewUpgrade,
    compatibilityProfile,
    catalogReferencesOf,
    wsReferencesOf,
    storyStepIdsOf,
    overrideEngine,
  };
}

const defaultAdapter = createContentCompatibility();
export const inspectContent = defaultAdapter.inspectContent;
export const previewUpgrade = defaultAdapter.previewUpgrade;
