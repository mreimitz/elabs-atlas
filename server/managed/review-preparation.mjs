import { createHash } from "node:crypto";
import { StoreError } from "./store-errors.mjs";
import { closedInput, requireUuid } from "./facts.mjs";
import {
  canonicalMetadata,
  createContentCompatibility,
} from "./content-compatibility.mjs";
import {
  createCatalogCompatibility,
  validateCatalogSourceDescriptor,
} from "./catalog-compatibility.mjs";
import { CONTENT_RENDERER } from "./source-selection.mjs";
import { aggregateEtag, validateIfMatch } from "./preconditions.mjs";
import { assetKind } from "./asset-kinds.mjs";
export const REVIEW_RESULT_MAX_BYTES = 4096;
export function approvalFingerprint({ tenantId, actorId, proposalId, input }) {
  return `sha256:${createHash("sha256")
    .update(
      canonicalMetadata({
        version: 1,
        tenantId,
        actorId,
        operation: "publication.approve",
        proposalId,
        input,
      }),
    )
    .digest("hex")}`;
}
/**
 * DG-593: notes on one attempt's `state` that a conversion wrote names as ordinary text.
 * `applied` is `applyTableDefinition`'s answer. A later table never takes it back.
 */
export function noteNames(state, applied) {
  if (applied?.namesWritten) state.namesWritten = true;
}
/** DG-593: `namesWritten` as an answer or a stored record carries it: true, or not there. */
export const namesAnswer = (from) =>
  from?.namesWritten ? { namesWritten: true } : {};
export function validateSuccessBinding(value, { tenantId, proposalId } = {}) {
  closedInput(value, [
    "version",
    "proposalId",
    "publicationId",
    "proposalVersion",
    "etag",
    // DG-593: there only when true; a record without it is as it was.
    "namesWritten",
  ]);
  const named = Object.hasOwn(value, "namesWritten");
  if (
    Object.keys(value).length !== (named ? 6 : 5) ||
    (named && value.namesWritten !== true) ||
    value.version !== 1 ||
    typeof value.proposalVersion !== "string" ||
    !/^[1-9][0-9]{0,18}$/.test(value.proposalVersion) ||
    BigInt(value.proposalVersion) > 9223372036854775807n
  )
    throw new StoreError("unavailable");
  requireUuid(value.proposalId);
  requireUuid(value.publicationId);
  validateIfMatch(value.etag);
  if (
    Buffer.byteLength(canonicalMetadata(value)) > REVIEW_RESULT_MAX_BYTES ||
    (proposalId && value.proposalId !== proposalId) ||
    (tenantId &&
      value.etag !==
        aggregateEtag({
          tenantId,
          kind: "proposal",
          id: value.proposalId,
          version: value.proposalVersion,
        }))
  )
    throw new StoreError("unavailable");
  return value;
}
function submittedClosure(facts, root) {
  const seen = new Map(),
    pending = [root];
  while (pending.length) {
    const r = pending.pop();
    if (seen.has(r.id)) continue;
    seen.set(r.id, r);
    // DG-137 (D9): a document's pins are followed references, not content
    // this publication carries; its parts are never checked here.
    const follows =
      assetKind(facts.documents[r.documentId]?.kind)?.references === "follow";
    for (const pin of [
      ...(follows ? [] : r.dependencies),
      ...r.catalogSnapshots.flatMap((s) => s.sources),
    ]) {
      const child = facts.revisions[pin.revisionId];
      if (!child || child.documentId !== pin.documentId)
        throw new StoreError("unavailable");
      pending.push(child);
    }
  }
  return seen.values();
}
/**
 * Whether a catalog entry pinned to an older icon registry still draws with
 * this release (owner report 2026-10-21: every save keeps an entry's original
 * registry hash, so anything saved before an icon update could never be
 * published). A published item is always drawn with the current registry,
 * so what matters is that its icon is still in it. An icon outside the
 * registry's packs (an uploaded `custom/` image) is not covered by the
 * registry hash and is not checked here.
 */
function iconStillExists(entry, { iconNames, iconPacks }) {
  const icon = entry?.icon;
  if (typeof icon !== "string" || !icon) return false;
  return iconNames.has(icon) || !iconPacks.has(icon.split("/")[0]);
}
/** Trusted immutable engine metadata only. Never accepts request profiles or authoring selections. */
export function createReviewPreparation({
  contentCompatibility = createContentCompatibility(),
  catalogCompatibility = createCatalogCompatibility(),
} = {}) {
  async function prepareCompatibility() {
    try {
      const [content, catalog] = await Promise.all([
        contentCompatibility.compatibilityProfile(),
        catalogCompatibility.compatibilityProfile(),
      ]);
      closedInput(content, ["version", "readVersions"]);
      closedInput(catalog, [
        "version",
        "adapterVersion",
        "iconIndexHash",
        "iconNames",
      ]);
      if (
        content.version !== 1 ||
        !Array.isArray(content.readVersions) ||
        !content.readVersions.length ||
        content.readVersions.length > 16 ||
        content.readVersions.some(
          (v) => typeof v !== "string" || !/^[0-9]{1,3}$/.test(v),
        ) ||
        catalog.version !== 1 ||
        catalog.adapterVersion !== "atlas-catalog-v1" ||
        !/^sha256:[a-f0-9]{64}$/.test(catalog.iconIndexHash) ||
        !Array.isArray(catalog.iconNames) ||
        !catalog.iconNames.length ||
        catalog.iconNames.some((name) => typeof name !== "string" || !name)
      )
        throw new Error();
      return Object.freeze({
        content: Object.freeze({
          ...content,
          readVersions: Object.freeze([...content.readVersions]),
        }),
        catalog: Object.freeze({
          ...catalog,
          iconNames: new Set(catalog.iconNames),
          iconPacks: new Set(catalog.iconNames.map((n) => n.split("/")[0])),
        }),
      });
    } catch (cause) {
      throw new StoreError("unavailable", { cause });
    }
  }
  function assertRetainedCompatible(facts, proposalId, profile) {
    const p = facts.proposals[proposalId],
      root = facts.revisions[p?.submittedRevisionId],
      d = facts.documents[p?.submittedDocumentId],
      // A folder proposal (DG-128) publishes a new document of the
      // submitted kind; its revision is reviewed against its own document,
      // whose catalog descriptor the new one keeps (DG-129).
      target =
        p?.targetDocumentId === null
          ? p.targetFolderId &&
            d && { id: d.id, kind: d.kind, catalogSource: d.catalogSource }
          : facts.documents[p?.targetDocumentId];
    if (
      !root ||
      !d ||
      !target ||
      root.valid !== true ||
      p.displayMetadata?.status !== "recorded"
    )
      throw new StoreError("unavailable");
    if (
      d.kind !== target.kind ||
      root.documentId !== d.id ||
      root.reviewTargetId !== target.id
    )
      throw new StoreError("unavailable");
    // The facts loader supplies actual sealed closure, not latest authoring candidates.
    // Only content this publication carries is checked; the base publication
    // and lineage origins are already immutable and are not republished.
    for (const r of submittedClosure(facts, root)) {
      const kind = assetKind(facts.documents[r.documentId]?.kind);
      // A kind the content engine does not read (a Markdown document,
      // DG-136; an Image asset's descriptor, DG-145; a profile file, DG-260) is read only at its
      // fixed schema version, checked below; every other kind at a version
      // the engine reads.
      if (
        !r.closureComplete ||
        r.rendererVersion !== CONTENT_RENDERER ||
        (kind?.format !== "markdown" &&
          kind?.format !== "image-descriptor" &&
          kind?.format !== "profile-descriptor" &&
          !profile.content.readVersions.includes(r.schemaVersion))
      )
        throw new StoreError("unavailable");
      if (kind?.catalog)
        try {
          validateCatalogSourceDescriptor(r.catalogSource);
        } catch (cause) {
          throw new StoreError("unavailable", { cause });
        }
      // A kind with a fixed schema version is read only at that version.
      if (kind?.schemaVersion != null && r.schemaVersion !== kind.schemaVersion)
        throw new StoreError("unavailable");
      for (const snapshot of r.catalogSnapshots) {
        if (snapshot.adapterVersion !== profile.catalog.adapterVersion)
          throw new StoreError("unavailable");
        if (
          snapshot.iconIndexHash !== profile.catalog.iconIndexHash &&
          !iconStillExists(snapshot.catalogEntry, profile.catalog)
        )
          throw new StoreError("catalog-icon-missing");
      }
    }
    if (assetKind(d.kind)?.catalog) {
      if (
        canonicalMetadata(d.catalogSource) !==
          canonicalMetadata(target.catalogSource) ||
        canonicalMetadata(d.catalogSource) !==
          canonicalMetadata(root.catalogSource)
      )
        throw new StoreError("unavailable");
    }
  }
  return { prepareCompatibility, assertRetainedCompatible };
}
