import {
  catalogPinsProblem,
  catalogSnapshotProblem,
} from "../catalog-snapshot.mjs";
import { randomUUID } from "node:crypto";
import { row } from "./common.mjs";
import { StoreError } from "../store-errors.mjs";
import { canonicalMetadata } from "../content-compatibility.mjs";
import { validateCatalogSourceDescriptor } from "../catalog-compatibility.mjs";
export function storedHash(value) {
  const match = /^(?:sha256:)?([a-f0-9]{64})$/.exec(value ?? "");
  if (!match) throw new StoreError("invalid-input");
  return `sha256:${match[1]}`;
}
export function sourceAuthority(value = { type: "direct" }) {
  if (value?.type === "direct" && Object.keys(value).length === 1)
    return [null, null];
  if (
    value?.type === "publication" &&
    Object.keys(value).length === 3 &&
    value.publicationId &&
    value.targetDocumentId
  )
    return [value.publicationId, value.targetDocumentId];
  throw new StoreError("invalid-input");
}
export function normalizeAuthority(value) {
  const { sourcePublicationId, sourceTargetDocumentId, ...rest } = value;
  return {
    ...rest,
    authority:
      sourcePublicationId === null
        ? { type: "direct" }
        : {
            type: "publication",
            publicationId: sourcePublicationId,
            targetDocumentId: sourceTargetDocumentId,
          },
  };
}
/** Normalize the trusted pure adapter once; never accept a client validity assertion. */
export function manifestFromCatalogInspection(inspection) {
  if (
    inspection?.version !== 1 ||
    inspection.adapterVersion !== "atlas-catalog-v1" ||
    inspection.valid !== true ||
    inspection.validationOnly ||
    !Array.isArray(inspection.dependencyEntries)
  )
    throw new StoreError("invalid-input");
  return {
    version: 2,
    registrationSnapshot: structuredClone(
      inspection.sourceManifest.registration,
    ),
    catalogSnapshots: inspection.dependencyEntries.map((entry) => ({
      reference: entry.reference,
      requestedReferences: inspection.resolved
        .filter((v) => v.canonicalReference === entry.reference)
        .map((v) => v.requestedReference),
      catalogEntry: structuredClone(entry.catalogEntry),
      metadataHash: storedHash(entry.metadataHash),
      adapterVersion: inspection.adapterVersion,
      iconIndexHash: storedHash(entry.iconIndexHash),
      provenance: entry.provenance,
      sources: entry.sourcePins.map((source) => ({
        ...structuredClone(source),
        contentHash: storedHash(source.contentHash),
      })),
    })),
  };
}
function descriptorOf(value) {
  try {
    return validateCatalogSourceDescriptor(value);
  } catch {
    throw new StoreError("invalid-input");
  }
}
// The columns `manifest` and `manifests` read (DG-160: shared, so the
// one-by-one and the batched read of a revision cannot drift apart).
export const MANIFEST_COLUMNS = "version,registration_snapshot",
  SNAPSHOT_COLUMNS =
    "reference,requested_references,catalog_entry,metadata_hash,adapter_version,icon_index_hash,provenance",
  SOURCE_COLUMNS =
    "role,vendor,document_id,source_revision_id AS revision_id,content_hash,source_publication_id,source_target_document_id";
export const DESCRIPTOR_COLUMNS = "format,role,vendor",
  DESCRIPTOR_QUERY = `SELECT ${DESCRIPTOR_COLUMNS} FROM catalog_source_descriptors WHERE document_id=$1`;
/** A batched row without its `batch_*` grouping columns. */
export const withoutBatchColumns = (r) =>
  Object.fromEntries(
    Object.entries(r).filter(([k]) => !k.startsWith("batch_")),
  );
/**
 * The answer of `catalogs.manifests` from its three row sets, each a Map from
 * revision id to that revision's rows in read order (`batch_*` columns
 * allowed; a source row names its snapshot in `batch_reference`). DG-337:
 * shared with the set prefetch of the read models, which reads the same
 * columns in one statement, so both build a manifest alike.
 */
export function assembleManifests(revisionIds, manifests, snapshots, sources) {
  const out = new Map();
  for (const id of revisionIds) {
    // revision_catalog_manifests.revision_id is its primary key.
    const [m] = manifests.get(id) ?? [];
    if (!m) {
      out.set(id, { version: 1, catalogSnapshots: [] });
      continue;
    }
    // The revision's sources by snapshot reference, in position order.
    const byReference = new Map();
    for (const v of sources.get(id) ?? []) {
      const list = byReference.get(v.batch_reference);
      if (list) list.push(v);
      else byReference.set(v.batch_reference, [v]);
    }
    const catalogSnapshots = (snapshots.get(id) ?? []).map((raw) => {
      const s = row(withoutBatchColumns(raw));
      s.sources = (byReference.get(raw.reference) ?? []).map((v) =>
        normalizeAuthority(row(withoutBatchColumns(v))),
      );
      return s;
    });
    out.set(id, { ...row(withoutBatchColumns(m)), catalogSnapshots });
  }
  return out;
}
export function catalogRepositories(tx) {
  return {
    catalogs: {
      async descriptor(documentId) {
        const v = row((await tx.query(DESCRIPTOR_QUERY, [documentId])).rows[0]);
        return v;
      },
      async attachDescriptor(documentId, descriptor) {
        tx.write();
        const d = descriptorOf(descriptor);
        await tx.query(
          "INSERT INTO catalog_source_descriptors(document_id,format,role,vendor) VALUES($1,$2,$3,$4)",
          [documentId, d.format, d.role, d.vendor],
        );
      },
      async register({ documentId, descriptor, audit }) {
        tx.registryWrite();
        const d = descriptorOf(descriptor);
        if (!audit?.actorId || !audit.action || !audit.requestId)
          throw new StoreError("invalid-input");
        const value = row(
          (
            await tx.query(
              "INSERT INTO catalog_registrations(role,vendor,document_id,generation) VALUES($1,$2,$3,$4) RETURNING *",
              [d.role, d.vendor, documentId, randomUUID()],
            )
          ).rows[0],
        );
        await tx.audit.append({ ...audit, resourceId: documentId });
        tx.outbox.enqueue({
          type: "document.changed",
          resourceId: documentId,
          requestId: audit.requestId,
        });
        return value;
      },
      /**
       * Releases the slot `documentId` holds (DG-129): its document goes to
       * the trash. Null when it holds none; manifests keep their snapshots.
       */
      async release({ documentId, audit }) {
        tx.registryWrite();
        if (!audit?.actorId || !audit.action || !audit.requestId)
          throw new StoreError("invalid-input");
        const value = (
          await tx.query(
            "DELETE FROM catalog_registrations WHERE document_id=$1 RETURNING *",
            [documentId],
          )
        ).rows[0];
        if (!value) return null;
        await tx.audit.append({ ...audit, resourceId: documentId });
        tx.outbox.enqueue({
          type: "document.changed",
          resourceId: documentId,
          requestId: audit.requestId,
        });
        return row(value);
      },
      /**
       * What a registered document projects (DG-129): its descriptor, the
       * exact text of its current publication (null when unpublished or in
       * the trash), and whether it is registered. Null for no catalog entry.
       */
      async projection(documentId) {
        const found = (
          await tx.query(
            "SELECT c.format,c.role,c.vendor,d.deleted_at IS NULL AS live,r.source_bytes,EXISTS(SELECT 1 FROM catalog_registrations g WHERE g.document_id=d.id) AS registered FROM documents d JOIN catalog_source_descriptors c ON c.document_id=d.id LEFT JOIN publications p ON p.id=d.publication_id LEFT JOIN revisions r ON r.id=p.revision_id AND r.document_id=p.revision_document_id WHERE d.id=$1",
            [documentId],
          )
        ).rows[0];
        if (!found) return null;
        return {
          descriptor: {
            format: found.format,
            role: found.role,
            vendor: found.vendor,
          },
          registered: found.registered,
          text:
            found.live && found.source_bytes
              ? Buffer.from(found.source_bytes).toString("utf8")
              : null,
        };
      },
      /** The document holding the slot of `descriptor`, or null. */
      async holder(descriptor) {
        const d = descriptorOf(descriptor);
        return (
          (
            await tx.query(
              "SELECT document_id FROM catalog_registrations WHERE role=$1 AND vendor IS NOT DISTINCT FROM $2",
              [d.role, d.vendor],
            )
          ).rows[0]?.document_id ?? null
        );
      },
      /**
       * DG-129: the published Public catalog files, one per registered slot
       * (`{ role, vendor, documentId, publicationId, displayMetadata }`). Every one
       * is directly in Public/Catalog (the registration check), which every
       * signed-in person may read. `displayMetadata` is `{ status, title }` as
       * recorded with the publication, or null: never the document's own title,
       * which may be newer than the publication (DG-593).
       */
      async publishedFiles() {
        return (
          await tx.query(
            "SELECT r.role,r.vendor,r.document_id,d.publication_id,m.status AS display_status,m.title AS recorded_title FROM catalog_registrations r JOIN documents d ON d.id=r.document_id LEFT JOIN publication_display_metadata m ON m.publication_id=d.publication_id WHERE d.deleted_at IS NULL AND d.publication_id IS NOT NULL ORDER BY r.role,r.vendor NULLS FIRST",
          )
        ).rows.map((r) => ({
          role: r.role,
          vendor: r.vendor,
          documentId: r.document_id,
          publicationId: r.publication_id,
          displayMetadata: r.display_status
            ? { status: r.display_status, title: r.recorded_title }
            : null,
        }));
      },
      async registrations() {
        return (
          await tx.query(
            "SELECT * FROM catalog_registrations ORDER BY role,vendor NULLS FIRST",
          )
        ).rows.map(row);
      },
      async addManifest(
        revisionId,
        { version, registrationSnapshot, catalogSnapshots },
      ) {
        tx.write();
        if (
          version !== 2 ||
          registrationSnapshot?.version !== 1 ||
          registrationSnapshot.complete !== true ||
          typeof registrationSnapshot.generation !== "string" ||
          !registrationSnapshot.generation ||
          !Array.isArray(registrationSnapshot.slots) ||
          !Array.isArray(catalogSnapshots) ||
          catalogSnapshots.length > 1024 ||
          registrationSnapshot.slots.length > 192
        )
          throw new StoreError("invalid-input");
        const slots = new Map();
        for (const slot of registrationSnapshot.slots) {
          const d = descriptorOf(slot.descriptor);
          const key = JSON.stringify([d.role, d.vendor]);
          if (
            slots.has(key) ||
            !(
              slot.documentId === null ||
              (typeof slot.documentId === "string" && slot.documentId)
            )
          )
            throw new StoreError("invalid-input");
          slots.set(key, slot.documentId);
        }
        await tx.query(
          "INSERT INTO revision_catalog_manifests(revision_id,version,registration_snapshot) VALUES($1,2,$2::jsonb)",
          [revisionId, JSON.stringify(registrationSnapshot)],
        );
        // DG-280: pins are per entry; the manifest-wide agreement rule is the one a save's
        // inspection and the policy apply (catalogPinsProblem).
        if (catalogPinsProblem(catalogSnapshots))
          throw new StoreError("invalid-input");
        for (const [position, s] of catalogSnapshots.entries()) {
          // The same refusal a save's inspection reports (catalogSnapshotProblem).
          if (catalogSnapshotProblem(s, slots))
            throw new StoreError("invalid-input");
          const iconHash = storedHash(s.iconIndexHash);
          // Registry provenance belongs to each immutable entry, not the whole revision.
          await tx.query(
            "INSERT INTO revision_catalog_snapshots(revision_id,reference,requested_references,catalog_entry,canonical_metadata,metadata_hash,adapter_version,icon_index_hash,provenance,position) VALUES($1,$2,$3::jsonb,$4::jsonb,$5,$6,$7,$8,$9,$10)",
            [
              revisionId,
              s.reference,
              JSON.stringify(s.requestedReferences),
              JSON.stringify(s.catalogEntry),
              canonicalMetadata(s.catalogEntry),
              storedHash(s.metadataHash),
              s.adapterVersion,
              iconHash,
              s.provenance,
              position,
            ],
          );
          for (const [sourcePosition, p] of s.sources.entries()) {
            const d = descriptorOf({
              format: s.adapterVersion,
              role: p.role,
              vendor: p.vendor,
            });
            const [publicationId, targetDocumentId] = sourceAuthority(
              p.authority,
            );
            const target = targetDocumentId ?? p.documentId;
            const key = JSON.stringify([d.role, d.vendor]);
            if (!slots.has(key) || slots.get(key) !== target)
              throw new StoreError("invalid-input");
            await tx.query(
              "INSERT INTO revision_catalog_sources(revision_id,reference,role,vendor,document_id,source_revision_id,content_hash,source_publication_id,source_target_document_id,position) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)",
              [
                revisionId,
                s.reference,
                p.role,
                p.vendor,
                p.documentId,
                p.revisionId,
                storedHash(p.contentHash),
                publicationId,
                targetDocumentId,
                sourcePosition,
              ],
            );
          }
        }
      },
      async manifest(revisionId) {
        const m = row(
          (
            await tx.query(
              `SELECT ${MANIFEST_COLUMNS} FROM revision_catalog_manifests WHERE revision_id=$1`,
              [revisionId],
            )
          ).rows[0],
        );
        if (!m) return { version: 1, catalogSnapshots: [] };
        const snapshots = (
          await tx.query(
            `SELECT ${SNAPSHOT_COLUMNS} FROM revision_catalog_snapshots WHERE revision_id=$1 ORDER BY position`,
            [revisionId],
          )
        ).rows.map(row);
        // Every snapshot's sources in one query, in position order per
        // reference (production 2026-11-03: one query per catalog entry the
        // revision uses, repeated by every load of a call).
        const byReference = new Map(snapshots.map((s) => [s.reference, []]));
        if (snapshots.length)
          for (const v of (
            await tx.query(
              `SELECT reference AS batch_reference,${SOURCE_COLUMNS} FROM revision_catalog_sources WHERE revision_id=$1 ORDER BY reference,position`,
              [revisionId],
            )
          ).rows)
            byReference
              .get(v.batch_reference)
              ?.push(normalizeAuthority(row(withoutBatchColumns(v))));
        for (const s of snapshots) s.sources = byReference.get(s.reference);
        return { ...m, catalogSnapshots: snapshots };
      },
      /**
       * DG-160: `manifest` of each of these revisions, by revision id, in
       * three queries. The same columns and order as `manifest`, so both
       * answer a revision alike.
       */
      async manifests(revisionIds) {
        if (!revisionIds.length) return new Map();
        const grouped = async (sql) => {
          const by = new Map(revisionIds.map((id) => [id, []]));
          for (const r of (await tx.query(sql, [revisionIds])).rows)
            by.get(r.batch_revision)?.push(r);
          return by;
        };
        const manifests = await grouped(
            `SELECT revision_id AS batch_revision,${MANIFEST_COLUMNS} FROM revision_catalog_manifests WHERE revision_id=ANY($1::uuid[])`,
          ),
          snapshots = await grouped(
            `SELECT revision_id AS batch_revision,${SNAPSHOT_COLUMNS} FROM revision_catalog_snapshots WHERE revision_id=ANY($1::uuid[]) ORDER BY revision_id,position`,
          ),
          sources = await grouped(
            `SELECT revision_id AS batch_revision,reference AS batch_reference,${SOURCE_COLUMNS} FROM revision_catalog_sources WHERE revision_id=ANY($1::uuid[]) ORDER BY revision_id,reference,position`,
          );
        return assembleManifests(revisionIds, manifests, snapshots, sources);
      },
    },
  };
}
