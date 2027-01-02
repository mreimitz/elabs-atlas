import Ajv2020 from "ajv/dist/2020.js";
import addFormats from "ajv-formats";
import { createHash } from "node:crypto";
import contract from "./managed-contract.mjs";
import { catalogEntryNames } from "../catalog-hierarchy.mjs";
import { withShownTitles } from "./shown-title.mjs";

/**
 * Pure projections of service-authorized, named data models. The normative
 * *Model definitions in managed-api.v1.json define exact nested inputs.
 * Repository rows, actor/facts objects, source resolution and permission checks
 * belong to the calling service in its policy transaction. Completeness is a
 * service-owned captured inventory, never a client assertion or policy grant.
 * Module initialization compiles immutable schemas; request paths perform no I/O.
 */
const ajv = new Ajv2020({ strict: true, allErrors: false });
addFormats(ajv);
ajv.addFormat("binary", true);
const schema = {
  $id: "urn:atlas:managed-projections:v1",
  $schema: "https://json-schema.org/draft/2020-12/schema",
  components: { schemas: contract.components.schemas },
};
// OpenAPI's components container is not itself a JSON Schema keyword. Rewrite
// local references into the standard $defs vocabulary before compilation.
const normative = JSON.parse(
  JSON.stringify(schema.components.schemas).replaceAll(
    "#/components/schemas/",
    "#/$defs/",
  ),
);
ajv.addSchema({ $id: schema.$id, $schema: schema.$schema, $defs: normative });
const validators = Object.fromEntries(
  Object.keys(normative).map((name) => [
    name,
    ajv.compile({ $ref: `${schema.$id}#/$defs/${name}` }),
  ]),
);
export class ProjectionValidationError extends Error {
  constructor(name) {
    super(`Invalid managed projection: ${name}`);
    this.name = "ProjectionValidationError";
  }
}
function fail(name) {
  throw new ProjectionValidationError(name);
}
function plain(
  value,
  depth = 0,
  budget = { count: 0, bytes: 0 },
  seen = new Set(),
) {
  if (++budget.count > 50000 || depth > 48) fail("complexity");
  if (typeof value === "string") {
    budget.bytes += Buffer.byteLength(value, "utf8");
    if (value.length > 4000000 || budget.bytes > 12000000) fail("utf8-bytes");
    return;
  }
  if (value === null || typeof value === "boolean") return;
  if (typeof value === "number") {
    if (!Number.isFinite(value)) fail("number");
    return;
  }
  if (typeof value !== "object" || seen.has(value)) fail("plain-data");
  if (Array.isArray(value) && Object.getPrototypeOf(value) !== Array.prototype)
    fail("plain-array");
  if (
    !Array.isArray(value) &&
    ![Object.prototype, null].includes(Object.getPrototypeOf(value))
  )
    fail("plain-object");
  if (
    Array.isArray(value) &&
    Reflect.ownKeys(value).some(
      (key) =>
        key !== "length" &&
        (typeof key !== "string" ||
          !/^(0|[1-9][0-9]*)$/.test(key) ||
          Number(key) >= value.length),
    )
  )
    fail("array-keys");
  if (Array.isArray(value) && Object.keys(value).length !== value.length)
    fail("sparse-array");
  if (
    Reflect.ownKeys(value).some(
      (key) =>
        typeof key !== "string" ||
        (!Array.isArray(value) &&
          !Object.getOwnPropertyDescriptor(value, key)?.enumerable) ||
        ["__proto__", "prototype", "constructor"].includes(key),
    )
  )
    fail("own-keys");
  seen.add(value);
  for (const key of Object.keys(value)) {
    const descriptor = Object.getOwnPropertyDescriptor(value, key);
    if (!descriptor || !Object.hasOwn(descriptor, "value")) fail("accessor");
    if (
      [
        "title",
        "submittedTitle",
        "summary",
        "decisionComment",
        "comment",
      ].includes(key) &&
      typeof descriptor.value === "string" &&
      (descriptor.value.includes("\0") ||
        [...descriptor.value].some((char) => /^[\uD800-\uDFFF]$/u.test(char)))
    )
      fail("metadata-text");
    if (
      ["title", "submittedTitle"].includes(key) &&
      typeof descriptor.value === "string" &&
      Buffer.byteLength(descriptor.value, "utf8") > 2048
    )
      fail("title-bytes");
    if (
      ["summary", "decisionComment"].includes(key) &&
      typeof descriptor.value === "string" &&
      Buffer.byteLength(descriptor.value, "utf8") > 16000
    )
      fail("comment-bytes");
    if (
      key === "documentation" &&
      typeof descriptor.value === "string" &&
      Buffer.byteLength(descriptor.value, "utf8") > 100000
    )
      fail("documentation-bytes");
    if (
      key === "yaml" &&
      typeof descriptor.value === "string" &&
      Buffer.byteLength(descriptor.value, "utf8") > 2000000
    )
      fail("source-bytes");
    plain(descriptor.value, depth + 1, budget, seen);
  }
  seen.delete(value);
}
function jsonBytes(value, budget = { bytes: 0 }) {
  if (Array.isArray(value)) {
    budget.bytes += 2 + Math.max(0, value.length - 1);
    for (let i = 0; i < value.length; i++) jsonBytes(value[i], budget);
  } else if (value && typeof value === "object") {
    const keys = Object.keys(value);
    budget.bytes += 2 + Math.max(0, keys.length - 1);
    for (const key of keys) {
      budget.bytes += Buffer.byteLength(JSON.stringify(key), "utf8") + 1;
      jsonBytes(value[key], budget);
    }
  } else budget.bytes += Buffer.byteLength(JSON.stringify(value), "utf8");
  if (budget.bytes > 12000000) fail("package-bytes");
  return budget.bytes;
}
export function validateManagedModel(name, value) {
  plain(value);
  if (!validators[name] || !validators[name](value)) fail(name);
  jsonBytes(value);
  return value;
}
function copy(value) {
  if (Array.isArray(value)) {
    const out = [];
    for (let i = 0; i < value.length; i++) out[i] = copy(value[i]);
    return out;
  }
  if (value && typeof value === "object")
    return Object.fromEntries(
      Object.keys(value).map((key) => [key, copy(value[key])]),
    );
  return value;
}
/**
 * DG-523: validate a read model as it leaves the server. A model valid as it
 * is passes unchanged. A model that fails only because a stored legacy title
 * is longer than the contract allows (over 512 characters, or over 2048
 * bytes) is answered with every such title in its shown form (its first 511
 * characters and "…", shown-title.mjs) and validated again; anything else
 * fails as before. Never used for request input: `validateManagedModel`
 * stays exact for that.
 */
export function validateShownModel(name, value) {
  try {
    return validateManagedModel(name, value);
  } catch (e) {
    if (
      !(e instanceof ProjectionValidationError) ||
      ![
        `Invalid managed projection: ${name}`,
        "Invalid managed projection: title-bytes",
      ].includes(e.message)
    )
      throw e;
    const shown = withShownTitles(value);
    if (shown === null) throw e;
    return validateManagedModel(name, shown);
  }
}
function dto(name, value) {
  const valid = validateShownModel(name, value);
  return valid === value ? copy(value) : valid;
}
/** Bare lowercase digest or exactly one external prefix; no case normalization. */
export function canonicalSha256(value) {
  if (typeof value !== "string" || !/^(?:sha256:)?[a-f0-9]{64}$/.test(value))
    fail("sha256");
  return value.startsWith("sha256:") ? value : `sha256:${value}`;
}
/** PostgreSQL bigint text is converted only after an exact safe integer guard. */
export function publicationNumber(value) {
  if (typeof value === "string" && /^[1-9][0-9]{0,15}$/.test(value))
    value = Number(value);
  if (!Number.isSafeInteger(value) || value < 1) fail("publication-number");
  return value;
}
/** Stable canonical JSON options hashing, independent of input property order. */
export function exportOptionsHash(value) {
  plain(value);
  const canonical = (v) =>
    v && typeof v === "object"
      ? Array.isArray(v)
        ? `[${v.map(canonical).join(",")}]`
        : `{${Object.keys(v)
            .sort()
            .map((key) => `${JSON.stringify(key)}:${canonical(v[key])}`)
            .join(",")}}`
      : JSON.stringify(v);
  return `sha256:${createHash("sha256").update(canonical(value)).digest("hex")}`;
}
export const projectSubjectDisplay = (model) => dto("SubjectDisplay", model);
export const projectPrincipalDisplay = (model) =>
  dto("PrincipalDisplay", model);
export const projectOwnerSelection = (model) => dto("OwnerSelection", model);
export const projectAuthoringDocument = (model) => dto("Document", model);
export const projectResourceAccess = (model) => dto("ResourceAccess", model);
export const projectFolderAccess = (model) => dto("FolderAccess", model);
export function projectManagedSession(model) {
  validateManagedModel("ManagedSessionModel", model);
  return dto("Session", {
    version: 2,
    mode: "managed",
    subject: projectSubject(model.subject),
    userAuthorizationEnforced: true,
    deploymentRole: model.deploymentRole,
    capabilities: copy(model.capabilities),
  });
}
const projectSubject = (model) => dto("Subject", model);
/** The title kept with a publication or a review, else `fallback`. */
const frozenTitle = (metadata, fallback) =>
  metadata?.status === "recorded" ? metadata.title : fallback;
/**
 * The title a publication is shown by, from its `displayMetadata`. The
 * document's own title may be newer than the publication: only for whoever
 * reads the draft.
 */
export const publishedTitle = (metadata) =>
  frozenTitle(metadata, "Published document");
function display(metadata, fallback) {
  validateShownModel("FrozenDisplayMetadata", metadata);
  return {
    title: frozenTitle(metadata, fallback),
    kind: metadata.kind,
    displayMetadataStatus: metadata.status,
  };
}
export function projectPublishedDocumentItem(model) {
  validateShownModel("PublishedItemModel", model);
  const metadata = display(model.displayMetadata, "Published document");
  if (metadata.kind !== model.target.kind) fail("published-kind");
  return dto("PublishedDocumentItem", {
    id: model.target.id,
    folderId: model.target.folderId,
    title: metadata.title,
    kind: metadata.kind,
    owner: projectSubjectDisplay(model.owner),
    publicationId: model.publication.id,
    publicationNumber: publicationNumber(model.publication.number),
    publishedAt: model.publication.createdAt,
    displayMetadataStatus: metadata.displayMetadataStatus,
    // DG-153: the document's creation and the published revision's time
    // (never the draft's last edit), when the model carries them.
    ...("createdAt" in model.target
      ? {
          createdAt: model.target.createdAt,
          updatedAt: model.target.updatedAt,
        }
      : {}),
  });
}
export function projectPublicPublication(model) {
  validateShownModel("PublicPublicationModel", model);
  const metadata = display(model.displayMetadata, "Published document");
  return dto("PublicPublication", {
    id: model.id,
    documentId: model.documentId,
    number: publicationNumber(model.number),
    revisionId: model.revisionId,
    author: projectSubjectDisplay(model.author),
    approver: projectSubjectDisplay(model.approver),
    createdAt: model.createdAt,
    rendererVersion: model.rendererVersion,
    title: metadata.title,
    kind: metadata.kind,
    displayMetadataStatus: metadata.displayMetadataStatus,
  });
}
/**
 * The ReviewProposalModel of a proposal read model `p` and its loaded facts.
 * A document proposal is current while its pinned base is the target's
 * publication. A folder proposal (DG-128) is current once approved, or while
 * its folder exists and the submitted document has not been published into
 * Public since; its folder path (names from the loaded ancestry, root first)
 * is given only when the reader may read that folder (`folderReadable`).
 */
export function reviewProposalModel(p, facts, folderReadable) {
  const folder =
    p.targetFolderId === null
      ? null
      : (facts.folders?.[p.targetFolderId] ?? null);
  const current =
    p.targetDocumentId !== null
      ? p.expectedPublicationId ===
        facts.documents[p.targetDocumentId].publicationId
      : p.status === "approved" ||
        // GitHub #16: a target folder in the Trash takes no submission.
        (folder !== null &&
          folder.deletedAt == null &&
          (facts.documents[p.submittedDocumentId]?.publishedAs ?? null) ===
            null);
  const subject = (s) => ({ id: s.id, displayName: s.displayName });
  return {
    id: p.id,
    targetDocumentId: p.targetDocumentId,
    targetFolderId: p.targetFolderId ?? null,
    targetFolderPath:
      folder !== null && folderReadable ? folderNames(facts, folder) : null,
    createdDocumentId: p.createdDocumentId ?? null,
    author: subject(p.author),
    submittedRevisionId: p.submittedRevisionId,
    expectedPublicationId: p.expectedPublicationId,
    status: p.status,
    baseStatus: current ? "current" : "stale",
    createdAt: p.createdAt,
    decisionActor: p.decisionActor ? subject(p.decisionActor) : null,
    decisionAt: p.decisionAt,
    decisionComment: p.decisionComment,
    displayMetadata: { ...p.displayMetadata },
    ...(p.redrawDesign ? { redrawDesign: p.redrawDesign } : {}),
  };
}
function folderNames(facts, folder) {
  const names = [];
  for (let f = folder; f && names.length < 256; f = facts.folders[f.parentId])
    names.unshift(f.name);
  return names;
}
export function projectReviewProposal(model) {
  validateShownModel("ReviewProposalModel", model);
  const metadata = display(model.displayMetadata, "Review submission");
  if ((model.decisionActor === null) !== (model.decisionAt === null))
    fail("decision-identity");
  if (
    (model.targetDocumentId === null) === (model.targetFolderId === null) ||
    (model.targetFolderPath !== null && model.targetFolderId === null) ||
    (model.createdDocumentId !== null &&
      (model.targetFolderId === null || model.status !== "approved"))
  )
    fail("review-target");
  return dto("ReviewProposal", {
    id: model.id,
    targetDocumentId: model.targetDocumentId,
    targetFolderId: model.targetFolderId,
    targetFolderPath: model.targetFolderPath,
    createdDocumentId: model.createdDocumentId,
    submittedTitle: metadata.title,
    kind: metadata.kind,
    author: projectSubjectDisplay(model.author),
    submittedRevisionId: model.submittedRevisionId,
    expectedPublicationId: model.expectedPublicationId,
    status: model.status,
    baseStatus: model.baseStatus,
    summary: model.displayMetadata.summary,
    createdAt: model.createdAt,
    decisionActor:
      model.decisionActor === null
        ? null
        : projectSubjectDisplay(model.decisionActor),
    decisionAt: model.decisionAt,
    decisionComment: model.decisionComment,
    displayMetadataStatus: metadata.displayMetadataStatus,
    ...(model.redrawDesign ? { redrawDesign: model.redrawDesign } : {}),
  });
}
function exactInventory(expected, actual, name) {
  if (
    expected.length !== actual.length ||
    new Set(actual).size !== actual.length ||
    expected.some((value) => !actual.includes(value))
  )
    fail(name);
}
export function projectDiagnostic(model) {
  validateManagedModel("Diagnostic", model);
  if (model.range && model.range[0] > model.range[1]) fail("diagnostic-range");
  return dto("Diagnostic", model);
}
/** Compiler diagnostics are intentionally mapped to stable scoped messages.
 * Unknown raw source/path/snippet/message data never enters a scoped DTO.
 */
export function mapScopedDiagnostic(raw) {
  // The compiler adapter reads only own data fields. Unknown context and
  // line/column objects stay internal; accessors/iterators are never dispatched.
  const ownData = (value, key) =>
    value && typeof value === "object"
      ? Object.getOwnPropertyDescriptor(value, key)?.value
      : undefined;
  const severity = ownData(raw, "severity");
  if (!["info", "warning", "error"].includes(severity))
    fail("compiler-diagnostic");
  const out = {
    severity,
    message:
      severity === "error"
        ? "The selected content failed validation."
        : severity === "warning"
          ? "The selected content has a validation warning."
          : "The selected content has a validation note.",
  };
  for (const field of ["stage", "code"]) {
    const value = ownData(raw, field);
    if (
      contract.components.schemas.Diagnostic.properties[field].enum.includes(
        value,
      )
    )
      out[field] = value;
  }
  const range = ownData(raw, "range");
  // Actual SourceRange is {start,end,offset:[start,end]}. An already normalized
  // array remains supported for adapter compatibility, with the same checks.
  const offset = Array.isArray(range) ? range : ownData(range, "offset");
  if (
    Array.isArray(offset) &&
    Object.getPrototypeOf(offset) === Array.prototype &&
    offset.length === 2 &&
    Reflect.ownKeys(offset).length === 3
  ) {
    const start = ownData(offset, "0"),
      end = ownData(offset, "1");
    if (
      Number.isSafeInteger(start) &&
      Number.isSafeInteger(end) &&
      start >= 0 &&
      end >= start &&
      end <= 2000000
    )
      out.range = [start, end];
  }
  return projectDiagnostic(out);
}

export function projectRenderSnapshot(model) {
  validateManagedModel("RenderSnapshotModel", model);
  exactInventory(
    model.closure.snapshotIds,
    [model.root.snapshotId, ...model.components.map((item) => item.snapshotId)],
    "snapshot-inventory",
  );
  exactInventory(
    model.closure.componentReferences,
    model.components.map((item) => item.reference),
    "component-inventory",
  );
  exactInventory(
    model.closure.catalogReferences,
    model.catalog.map((item) => item.reference),
    "catalog-inventory",
  );
  exactInventory(
    model.closure.assetIds,
    model.assets.map((item) => item.id),
    "asset-inventory",
  );
  if (
    model.scope.type === "revision" &&
    model.scope.revisionId !== model.root.revisionId
  )
    fail("direct-root-binding");
  for (const asset of model.assets) {
    const prefix =
      model.scope.type === "revision"
        ? "/api/v1"
        : model.scope.type === "publication"
          ? `/api/v1/publications/${model.scope.publicationId}`
          : `/api/v1/proposals/${model.scope.proposalId}`;
    if (asset.contentUrl !== `${prefix}/assets/${asset.id}/content`)
      fail("asset-scope-binding");
  }
  for (const entry of model.catalog) {
    if (
      entry.reference !== `catalog/${entry.catalogEntry.name}` ||
      entry.requestedReferences.some(
        (r) =>
          !catalogEntryNames(entry.catalogEntry).some(
            (name) => r === `catalog/${name}`,
          ),
      )
    )
      fail("catalog-identity");
  }
  for (const selected of [model.root, ...model.components]) {
    if (
      `sha256:${createHash("sha256").update(selected.yaml, "utf8").digest("hex")}` !==
      selected.contentHash
    )
      fail("source-byte-hash");
  }
  // DG-110: an optional component source names one exact revision, reached
  // directly (a revision pin: its own document) or through one publication (a
  // publication pin: the publication's target document). The service decides
  // whether to include it; the projection only rejects an internally
  // inconsistent binding (the root itself, or one revision or publication
  // bound to two documents, revisions or texts).
  const sourceBindings = new Map();
  for (const component of model.components) {
    if (!Object.hasOwn(component, "source")) continue;
    const { documentId, revisionId, publicationId } = component.source,
      key = publicationId === null ? `r:${revisionId}` : `p:${publicationId}`,
      binding = `${documentId}\n${revisionId}\n${component.contentHash}`;
    if (
      revisionId === model.root.revisionId ||
      (sourceBindings.has(key) && sourceBindings.get(key) !== binding)
    )
      fail("component-source-binding");
    sourceBindings.set(key, binding);
  }
  const root = dto("SnapshotText", model.root);
  root.diagnostics = model.root.diagnostics.map(projectDiagnostic);
  // DG-301: a part the reader cannot read arrives in its list only as
  // `{reference, unavailable: true}`, after the readable entries.
  const marks = (kind) =>
    (model.unavailable ?? [])
      .filter((u) => u.kind === kind)
      .map((u) =>
        dto("UnavailablePart", { reference: u.reference, unavailable: true }),
      );
  for (const u of model.unavailable ?? [])
    if (
      (u.kind === "component" ? model.components : model.catalog).some(
        (m) => m.reference === u.reference,
      )
    )
      fail("unavailable-binding");
  return dto("RenderSnapshot", {
    root,
    components: [
      ...model.components.map((m) => dto("ScopedComponentSnapshot", m)),
      ...marks("component"),
    ],
    catalog: [
      ...model.catalog.map((m) => dto("ScopedCatalogSnapshot", m)),
      ...marks("catalog"),
    ],
    assets: model.assets.map((m) => dto("ScopedAsset", m)),
    rendererVersion: model.rendererVersion,
    manifestVersion: model.manifestVersion,
    manifestHash: model.manifestHash,
  });
}
export function projectReview(model) {
  validateShownModel("ReviewModel", model);
  const proposal = projectReviewProposal(model.proposal),
    submitted = projectRenderSnapshot(model.submitted),
    base = model.base === null ? null : projectRenderSnapshot(model.base);
  if (
    model.submitted.scope.type !== "proposal" ||
    model.submitted.scope.proposalId !== proposal.id ||
    (base &&
      (model.base.scope.type !== "publication" ||
        model.base.scope.publicationId !== proposal.expectedPublicationId)) ||
    proposal.submittedRevisionId !== submitted.root.revisionId ||
    model.basePublicationId !== proposal.expectedPublicationId ||
    (proposal.expectedPublicationId === null) !== (base === null) ||
    model.comparison.targetSnapshotId !== submitted.root.snapshotId ||
    model.comparison.baseSnapshotId !== (base?.root.snapshotId ?? null)
  )
    fail("review-snapshot-binding");
  const access = projectResourceAccess(model.access);
  if (
    proposal.displayMetadataStatus === "unavailable" &&
    proposal.status !== "approved"
  )
    access.capabilities["publication.approve"] = {
      allowed: false,
      reason: "review-metadata-unavailable",
    };
  return dto("Review", {
    proposal,
    submitted,
    base,
    comparison: dto("SnapshotCompare", model.comparison),
    access,
    ...(model.unfinished?.length ? { unfinished: [...model.unfinished] } : {}),
  });
}
function publicationSnapshot(publication, snapshot) {
  if (
    publication.revisionId !== snapshot.root.revisionId ||
    publication.rendererVersion !== snapshot.rendererVersion
  )
    fail("publication-root-binding");
}
export function projectPublicationSnapshot(model) {
  validateShownModel("PublicationSnapshotModel", model);
  const publication = projectPublicPublication(model.publication),
    snapshot = projectRenderSnapshot(model.snapshot);
  if (
    model.snapshot.scope.type !== "publication" ||
    model.snapshot.scope.publicationId !== publication.id
  )
    fail("publication-scope-binding");
  publicationSnapshot(publication, snapshot);
  return dto("PublicationSnapshot", {
    publication,
    snapshot,
    access: projectResourceAccess(model.access),
  });
}
export function projectPublishedDocument(model) {
  validateShownModel("PublishedDocumentModel", model);
  const document = projectPublishedDocumentItem(model.document),
    projected = projectPublicationSnapshot({
      publication: model.publication,
      snapshot: model.snapshot,
      access: model.access,
    });
  if (
    document.id !== projected.publication.documentId ||
    document.publicationId !== projected.publication.id ||
    document.publicationNumber !== projected.publication.number ||
    document.publishedAt !== projected.publication.createdAt ||
    document.title !== projected.publication.title ||
    document.kind !== projected.publication.kind ||
    document.displayMetadataStatus !==
      projected.publication.displayMetadataStatus
  )
    fail("published-document-binding");
  return dto("PublishedDocument", {
    document,
    ...(model.parentDocumentId
      ? { parentDocumentId: model.parentDocumentId }
      : {}),
    publication: projected.publication,
    snapshot: projected.snapshot,
    access: projected.access,
  });
}
export function projectDeletedDocumentItem(model) {
  validateShownModel("DeletedDocumentItem", model);
  if (!model.restore.allowed) fail("restorer-required");
  return dto("DeletedDocumentItem", model);
}
/** GitHub #16: a folder in the Trash (DeletedFolderItem). */
export function projectDeletedFolderItem(model) {
  validateManagedModel("DeletedFolderItem", model);
  if (!model.restore.allowed) fail("restorer-required");
  return dto("DeletedFolderItem", model);
}
export function projectExport(model) {
  validateManagedModel("Export", model);
  if (
    model.optionsHash !== exportOptionsHash(model.options) ||
    (model.scope.type === "revision" &&
      (model.scope.documentId !== model.documentId ||
        model.scope.revisionId !== model.revisionId)) ||
    Date.parse(model.expiresAt) <= Date.parse(model.createdAt) ||
    Date.parse(model.acknowledgedAt) > Date.parse(model.createdAt) ||
    !model.fileName.endsWith(`.${model.format}`)
  )
    fail("export-binding");
  return dto("Export", model);
}
export function projectExportMaterialization(model) {
  validateManagedModel("ExportMaterialization", model);
  const job = projectExport(model.export),
    provenance = model.provenance;
  if (model.templateVersion !== job.rendererVersion)
    fail("template-renderer-binding");
  for (const key of [
    "createdAt",
    "documentId",
    "revisionId",
    "rendererVersion",
    "manifestVersion",
    "manifestHash",
  ])
    if (provenance[key] !== job[key]) fail("export-provenance");
  if (
    provenance.exportId !== job.id ||
    exportOptionsHash(provenance.scope) !== exportOptionsHash(job.scope)
  )
    fail("export-provenance-scope");
  if (job.format === "yaml") {
    const bytes = Buffer.from(model.sourceBytesBase64, "base64");
    if (
      bytes.toString("base64") !== model.sourceBytesBase64 ||
      `sha256:${createHash("sha256").update(bytes).digest("hex")}` !==
        provenance.contentHash
    )
      fail("yaml-byte-hash");
  }
  if (
    job.format !== "yaml" &&
    (model.snapshot.theme !== job.options.theme ||
      Object.keys(model.snapshot.documents).length > model.limits.documentCount)
  )
    fail("export-viewer-binding");
  if (jsonBytes(model) > model.limits.packageBytes)
    fail("export-package-limit");
  return dto("ExportMaterialization", model);
}
/** Page inputs are already-authorized model items plus an opaque AEAD cursor.
 * No raw candidates, total counts, hidden scan positions or policy evaluation.
 */
function page(name, itemProjector, model) {
  plain(model);
  if (
    Object.keys(model).sort().join() !== "items,nextCursor" ||
    !Array.isArray(model.items) ||
    model.items.length > 100
  )
    fail("page-model");
  return dto(name, {
    items: model.items.map(itemProjector),
    nextCursor: model.nextCursor,
  });
}
export const projectPublishedDocumentPage = (model) =>
  page("PublishedDocumentPage", projectPublishedDocumentItem, model);
export const projectPublicPublicationPage = (model) =>
  page("PublicPublicationPage", projectPublicPublication, model);
export const projectReviewProposalPage = (model) =>
  page("ReviewProposalPage", projectReviewProposal, model);
export const projectDeletedDocumentPage = (model) =>
  page("DeletedDocumentPage", projectDeletedDocumentItem, model);
export const projectPrincipalPage = (model) =>
  page("PrincipalPage", projectPrincipalDisplay, model);
