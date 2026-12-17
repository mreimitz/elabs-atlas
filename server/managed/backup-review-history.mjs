import { assetKind } from "./asset-kinds.mjs";
import {
  PICTURE_EXTENSIONS,
  asCount,
  asHash,
  asId,
  asIdOrNull,
  byKey,
  inconsistent,
  iso,
  memoryBudget,
  peopleFile,
  readByIds,
  readPages,
  recordFile,
  storedFiles,
  textOrNull,
} from "./backup-rows.mjs";

/**
 * The whole review history in the nightly backup (DG-572): every publication
 * of a live document and every proposal and folder request, whatever its
 * state, with the exact bytes that were published or proposed. Backup-only
 * (BACKUP_ONLY_MODULES in scripts/build-managed.mjs).
 *
 * The `publications/`, `proposals/` and `folder-publications/` files beside it
 * stay the readable view of what is current and open. This part is complete in
 * itself, so a restore reads one place:
 *
 * - `review-history/documents/<document id>.json`: one live document's
 *   publications and the proposals that led or would have led to one.
 * - `review-history/folders/<folder id>.json`: proposals of a new document
 *   into a live folder that created none.
 * - `review-history/folder-requests/<id>.json`: one folder request.
 * - `review-history/revisions|images|blocks/<sha256>.<extension>`: the exact
 *   texts, the pictures they use and the block texts they show.
 * - `review-history/people.json`: the names of everyone named by ID.
 *
 * A record names its texts by ID and hash, never by a path, and the files are
 * named by their hash, so history that does not change gives the same files
 * every night. A saved version that was never published or proposed is not
 * here. A proposal whose document is in the Trash or purged is not here either.
 */
export const BACKUP_REVIEW_HISTORY_ROOT = "review-history";
export const BACKUP_REVIEW_HISTORY_SCOPE = Object.freeze({
  publications: "every-publication-of-a-live-document",
  proposals: "every-proposal-of-a-live-document-or-folder",
  folderRequests: "every-request-of-a-live-folder",
  revisions: "published-or-proposed",
  otherSavedVersions: "not-exported",
  permissions: "not-exported",
  restore: "not-supported",
});
// Titles, summaries, comments and IDs are kept in memory until the records are
// written; texts and pictures are not.
export const BACKUP_MAX_HISTORY_RECORD_BYTES = 256 * 1024 * 1024;

const PROPOSAL_STATES = new Set([
  "submitted",
  "changes-requested",
  "rejected",
  "withdrawn",
  "approved",
]);
const REQUEST_STATES = new Set([
  "submitted",
  "publishing",
  "approved",
  "rejected",
  "withdrawn",
  "stopped",
]);
const hashName = (contentHash) => contentHash.slice("sha256:".length);

/** Where the exact text of a published or proposed version lies. */
export function historyRevisionPath({ contentHash, kind }) {
  const extension = assetKind(kind)?.exportExtension;
  if (!extension) throw inconsistent();
  return `${BACKUP_REVIEW_HISTORY_ROOT}/revisions/${hashName(contentHash)}${extension}`;
}
export function historyImagePath({ contentHash, contentType }) {
  const extension = PICTURE_EXTENSIONS[contentType];
  if (!extension) throw inconsistent();
  return `${BACKUP_REVIEW_HISTORY_ROOT}/images/${hashName(contentHash)}.${extension}`;
}
export const historyBlockPath = ({ contentHash }) =>
  `${BACKUP_REVIEW_HISTORY_ROOT}/blocks/${hashName(contentHash)}.yaml`;

/**
 * Reads the history inside the metadata snapshot: records and the hashes and
 * lengths of their texts, never the texts. Every row is checked against the
 * snapshot; one that does not fit fails the run as `backup-inconsistent`.
 */
export async function readReviewHistory(
  tx,
  { documents, liveFolderIds, tenantId },
) {
  const live = new Map(documents.map((d) => [d.id, d]));
  const budget = memoryBudget(BACKUP_MAX_HISTORY_RECORD_BYTES);
  // Every kept row counts with its fixed part too, so many small rows cannot
  // pass under a budget for their texts.
  const keep = (...texts) => budget("x".repeat(512), ...texts);
  const ofTenant = (v) => {
    if (v !== null && v !== undefined && String(v).toLowerCase() !== tenantId)
      throw inconsistent();
  };
  const personIds = new Set();
  const person = (v) => {
    const id = asIdOrNull(v);
    if (id !== null) personIds.add(id);
    return id;
  };

  // Every publication of every live document.
  const publications = new Map();
  await readPages(
    tx,
    "SELECT p.id, p.document_id, p.number, p.revision_document_id, p.revision_id, p.proposal_id, p.author_id, p.approver_id, p.renderer_version, p.created_at, m.tenant_id, m.status AS display_status, m.title, m.kind AS display_kind, m.source_reviewed_proposal_id FROM publications p JOIN documents d ON d.id=p.document_id AND d.deleted_at IS NULL LEFT JOIN publication_display_metadata m ON m.publication_id=p.id WHERE ($1::uuid IS NULL OR p.id>$1) ORDER BY p.id LIMIT $2",
    (r) => [r?.id ?? null],
    (r) => {
      ofTenant(r.tenant_id);
      const record = {
        publicationId: asId(r.id),
        number: asCount(r.number),
        proposalId: asId(r.proposal_id),
        revisionDocumentId: asId(r.revision_document_id),
        revisionId: asId(r.revision_id),
        authorId: person(r.author_id),
        approverId: person(r.approver_id),
        rendererVersion: textOrNull(r.renderer_version),
        createdAt: iso(r.created_at),
        displayStatus: textOrNull(r.display_status),
        title: textOrNull(r.title),
        kind: textOrNull(r.display_kind),
        sourceReviewedProposalId: asIdOrNull(r.source_reviewed_proposal_id),
        dependencies: [],
        storyTemplate: null,
        theme: null,
        documentDesign: null,
        designPackage: null,
        packageMembers: [],
      };
      const documentId = asId(r.document_id);
      if (!live.has(documentId) || record.number < 1) throw inconsistent();
      keep(record.title, record.rendererVersion);
      publications.set(record.publicationId, { documentId, record });
    },
  );
  const publicationOf = (v) => {
    const found = publications.get(asId(v));
    if (!found) throw inconsistent();
    return found.record;
  };
  const publicationIds = [...publications.keys()];
  await readByIds(
    tx,
    "SELECT n.publication_id, n.reference, n.kind, n.document_id, n.revision_id, n.content_hash, n.hash_meaning, n.source_publication_id, n.source_target_document_id FROM publication_dependencies n WHERE n.publication_id=ANY($1::uuid[]) ORDER BY n.publication_id, n.reference",
    publicationIds,
    (r) => {
      keep(r.reference);
      publicationOf(r.publication_id).dependencies.push({
        reference: textOrNull(r.reference),
        kind: textOrNull(r.kind),
        documentId: asId(r.document_id),
        revisionId: asId(r.revision_id),
        contentHash: asHash(r.content_hash),
        hashMeaning: textOrNull(r.hash_meaning),
        sourcePublicationId: asIdOrNull(r.source_publication_id),
        sourceTargetDocumentId: asIdOrNull(r.source_target_document_id),
      });
    },
  );
  // The exact template, theme, design and package version each publication
  // was approved with.
  const version = (r) => ({
    documentId: asId(r.used_document_id),
    publicationId: asId(r.used_publication_id),
    name: textOrNull(r.used_name),
    version: textOrNull(r.used_version),
    pinned: r.pinned === true,
    createdAt: iso(r.created_at),
  });
  for (const [field, sql] of [
    [
      "storyTemplate",
      "SELECT u.publication_id, u.document_id, u.template_document_id AS used_document_id, u.template_publication_id AS used_publication_id, u.template_name AS used_name, u.template_version AS used_version, u.pinned, u.created_at FROM story_publication_templates u WHERE u.publication_id=ANY($1::uuid[])",
    ],
    [
      "theme",
      "SELECT u.publication_id, u.document_id, u.theme_document_id AS used_document_id, u.theme_publication_id AS used_publication_id, u.theme_name AS used_name, u.theme_version AS used_version, u.pinned, u.created_at FROM content_theme_publications u WHERE u.publication_id=ANY($1::uuid[])",
    ],
    [
      "documentDesign",
      "SELECT u.publication_id, u.document_id, u.design_document_id AS used_document_id, u.design_publication_id AS used_publication_id, u.design_name AS used_name, u.design_version AS used_version, u.pinned, u.created_at FROM document_publication_designs u WHERE u.publication_id=ANY($1::uuid[])",
    ],
    [
      "designPackage",
      "SELECT u.publication_id, u.document_id, u.package_document_id AS used_document_id, u.package_publication_id AS used_publication_id, u.name AS used_name, u.version AS used_version, u.pinned, u.created_at FROM content_package_publications u WHERE u.publication_id=ANY($1::uuid[])",
    ],
  ])
    await readByIds(tx, sql, publicationIds, (r) => {
      const found = publications.get(asId(r.publication_id));
      if (
        !found ||
        found.record[field] !== null ||
        found.documentId !== asId(r.document_id)
      )
        throw inconsistent();
      keep(r.used_name);
      found.record[field] = version(r);
    });
  // What each version of a theme package froze.
  await readByIds(
    tx,
    "SELECT g.publication_id, g.package_document_id, g.member_document_id, g.member_publication_id, g.kind, g.name, g.version, g.changed, g.created_at FROM design_package_members g WHERE g.publication_id=ANY($1::uuid[]) ORDER BY g.publication_id, g.member_document_id",
    publicationIds,
    (r) => {
      const found = publications.get(asId(r.publication_id));
      if (!found || found.documentId !== asId(r.package_document_id))
        throw inconsistent();
      keep(r.name);
      found.record.packageMembers.push({
        documentId: asId(r.member_document_id),
        publicationId: asId(r.member_publication_id),
        kind: textOrNull(r.kind),
        name: textOrNull(r.name),
        version: textOrNull(r.version),
        changed: r.changed === true,
        createdAt: iso(r.created_at),
      });
    },
  );

  // Every proposal of a live document (the one it targets or the one its
  // approval created), else of a live folder.
  const proposals = new Map();
  await readPages(
    tx,
    "SELECT h.id, h.target_document_id, h.target_folder_id, h.created_document_id, h.created_revision_id, h.publication_document_id, h.publication_revision_document_id, h.publication_revision_id, h.submitted_document_id, h.submitted_revision_id, h.expected_publication_id, h.resealed_revision_id, h.approved_revision_id, h.author_id, h.status, h.version, h.created_at, h.decision_actor_id, h.decision_at, h.decision_comment, h.comment, m.tenant_id, m.status AS display_status, m.submitted_title, m.submitted_kind, m.submission_summary, a.proposal_version, a.approver_id, o.source_document_id, o.source_publication_id, o.source_revision_id FROM proposals h LEFT JOIN documents pd ON pd.id=h.publication_document_id LEFT JOIN folders tf ON tf.id=h.target_folder_id LEFT JOIN proposal_display_metadata m ON m.proposal_id=h.id LEFT JOIN review_approval_receipts a ON a.proposal_id=h.id LEFT JOIN copy_origins o ON o.document_id=h.submitted_document_id WHERE ((pd.id IS NOT NULL AND pd.deleted_at IS NULL) OR (pd.id IS NULL AND tf.id IS NOT NULL AND tf.deleted_at IS NULL)) AND ($1::uuid IS NULL OR h.id>$1) ORDER BY h.id LIMIT $2",
    (r) => [r?.id ?? null],
    (r) => {
      ofTenant(r.tenant_id);
      const documentId = asIdOrNull(r.publication_document_id),
        targetFolderId = asIdOrNull(r.target_folder_id);
      if (
        !PROPOSAL_STATES.has(r.status) ||
        (documentId === null
          ? !liveFolderIds.has(targetFolderId)
          : !live.has(documentId))
      )
        throw inconsistent();
      const record = {
        proposalId: asId(r.id),
        status: r.status,
        version: asCount(r.version),
        targetDocumentId: asIdOrNull(r.target_document_id),
        targetFolderId,
        submittedDocumentId: asId(r.submitted_document_id),
        submittedRevisionId: asId(r.submitted_revision_id),
        // What the submitted document was copied from, when it was a copy.
        submittedCopyOf:
          asIdOrNull(r.source_document_id) === null
            ? null
            : {
                documentId: asId(r.source_document_id),
                publicationId: asId(r.source_publication_id),
                revisionId: asId(r.source_revision_id),
              },
        expectedPublicationId: asIdOrNull(r.expected_publication_id),
        resealedRevisionId: asIdOrNull(r.resealed_revision_id),
        approvedRevisionId: asIdOrNull(r.approved_revision_id),
        createdDocumentId: asIdOrNull(r.created_document_id),
        createdRevisionId: asIdOrNull(r.created_revision_id),
        // The document and version its publication shows, once approved.
        publishedDocumentId: documentId,
        publishedRevisionDocumentId: asIdOrNull(
          r.publication_revision_document_id,
        ),
        publishedRevisionId: asIdOrNull(r.publication_revision_id),
        authorId: person(r.author_id),
        createdAt: iso(r.created_at),
        displayStatus: textOrNull(r.display_status),
        title: textOrNull(r.submitted_title),
        kind: textOrNull(r.submitted_kind),
        summary: textOrNull(r.submission_summary),
        decision:
          asIdOrNull(r.decision_actor_id) === null
            ? null
            : {
                actorId: person(r.decision_actor_id),
                decidedAt: iso(r.decision_at),
                comment: textOrNull(r.decision_comment),
              },
        comment: textOrNull(r.comment),
        approvalReceipt:
          asIdOrNull(r.approver_id) === null
            ? null
            : {
                proposalVersion: asCount(r.proposal_version),
                approverId: person(r.approver_id),
              },
        reviewedStories: [],
        packageMembers: [],
      };
      keep(
        record.title,
        record.summary,
        record.comment,
        record.decision?.comment,
      );
      proposals.set(record.proposalId, { documentId, targetFolderId, record });
    },
  );
  // Every publication has its proposal in the same document's record.
  for (const { documentId, record } of publications.values())
    if (proposals.get(record.proposalId)?.documentId !== documentId)
      throw inconsistent();
  const proposalOf = (v) => {
    const found = proposals.get(asId(v));
    if (!found) throw inconsistent();
    return found.record;
  };
  const proposalIds = [...proposals.keys()];
  await readByIds(
    tx,
    "SELECT v.proposal_id, v.position, v.document_id, v.created_at FROM template_review_stories v WHERE v.proposal_id=ANY($1::uuid[]) ORDER BY v.proposal_id, v.position",
    proposalIds,
    (r) =>
      proposalOf(r.proposal_id).reviewedStories.push({
        position: asCount(r.position),
        documentId: asId(r.document_id),
        createdAt: iso(r.created_at),
      }),
  );
  await readByIds(
    tx,
    "SELECT g.proposal_id, g.member_document_id, g.submitted_document_id, g.submitted_revision_id, g.expected_publication_id, g.created_at FROM design_package_proposal_members g WHERE g.proposal_id=ANY($1::uuid[]) ORDER BY g.proposal_id, g.member_document_id",
    proposalIds,
    (r) => {
      keep();
      proposalOf(r.proposal_id).packageMembers.push({
        documentId: asId(r.member_document_id),
        submittedDocumentId: asId(r.submitted_document_id),
        submittedRevisionId: asId(r.submitted_revision_id),
        expectedPublicationId: asIdOrNull(r.expected_publication_id),
        createdAt: iso(r.created_at),
      });
    },
  );

  // Every folder request of a live folder (the one it published, or the one
  // it published to).
  const requests = new Map();
  await readPages(
    tx,
    "SELECT p.id, p.tenant_id, p.mode, p.status, p.requester_id, p.source_folder_id, p.destination_folder_id, p.public_folder_id, p.summary, p.created_at, p.decision_actor_id, p.decision_at, p.decision_comment, p.published_count, p.stopped_actor_id, p.stopped_at FROM folder_publications p LEFT JOIN folders s ON s.id=p.source_folder_id LEFT JOIN folders t ON t.id=p.public_folder_id WHERE ((s.id IS NOT NULL AND s.deleted_at IS NULL) OR (t.id IS NOT NULL AND t.deleted_at IS NULL)) AND ($1::uuid IS NULL OR p.id>$1) ORDER BY p.id LIMIT $2",
    (r) => [r?.id ?? null],
    (r) => {
      ofTenant(r.tenant_id);
      const record = {
        folderPublicationId: asId(r.id),
        mode: textOrNull(r.mode),
        status: r.status,
        requesterId: person(r.requester_id),
        sourceFolderId: asId(r.source_folder_id),
        destinationFolderId: asId(r.destination_folder_id),
        publicFolderId: asId(r.public_folder_id),
        summary: textOrNull(r.summary),
        createdAt: iso(r.created_at),
        decision:
          asIdOrNull(r.decision_actor_id) === null
            ? null
            : {
                actorId: person(r.decision_actor_id),
                decidedAt: iso(r.decision_at),
                comment: textOrNull(r.decision_comment),
              },
        publishedCount: asCount(r.published_count),
        stopped:
          asIdOrNull(r.stopped_actor_id) === null
            ? null
            : {
                actorId: person(r.stopped_actor_id),
                stoppedAt: iso(r.stopped_at),
              },
        folders: [],
        items: [],
      };
      if (
        !REQUEST_STATES.has(record.status) ||
        !(
          liveFolderIds.has(record.sourceFolderId) ||
          liveFolderIds.has(record.publicFolderId)
        )
      )
        throw inconsistent();
      keep(record.summary, record.decision?.comment);
      requests.set(record.folderPublicationId, record);
    },
  );
  const requestOf = (v) => {
    const record = requests.get(asId(v));
    if (!record) throw inconsistent();
    return record;
  };
  await readByIds(
    tx,
    "SELECT f.folder_publication_id, f.source_folder_id, f.public_folder_id, f.public_parent_id, f.action, f.name, f.depth FROM folder_publication_folders f WHERE f.folder_publication_id=ANY($1::uuid[]) ORDER BY f.folder_publication_id, f.source_folder_id",
    [...requests.keys()],
    (r) => {
      keep(r.name);
      requestOf(r.folder_publication_id).folders.push({
        sourceFolderId: asId(r.source_folder_id),
        publicFolderId: asId(r.public_folder_id),
        publicParentId: asId(r.public_parent_id),
        action: textOrNull(r.action),
        name: textOrNull(r.name),
        depth: asCount(r.depth),
      });
    },
  );
  await readByIds(
    tx,
    "SELECT i.folder_publication_id, i.position, i.source_document_id, i.source_revision_id, i.source_folder_id, i.public_document_id, i.action, i.kind, i.title, i.content_hash FROM folder_publication_items i WHERE i.folder_publication_id=ANY($1::uuid[]) ORDER BY i.folder_publication_id, i.position",
    [...requests.keys()],
    (r) => {
      keep(r.title);
      requestOf(r.folder_publication_id).items.push({
        position: asCount(r.position),
        sourceDocumentId: asId(r.source_document_id),
        sourceRevisionId: asId(r.source_revision_id),
        sourceFolderId: asId(r.source_folder_id),
        publicDocumentId: asId(r.public_document_id),
        action: textOrNull(r.action),
        kind: textOrNull(r.kind),
        title: textOrNull(r.title),
        contentHash: asHash(r.content_hash),
      });
    },
  );

  // Every text the records name, with the pictures it uses and the blocks it
  // shows: an earlier version may use some the current one no longer does.
  const wanted = new Map();
  const want = (documentId, revisionId) => {
    if (documentId === null || revisionId === null) return;
    const known = wanted.get(revisionId);
    if (known !== undefined && known !== documentId) throw inconsistent();
    wanted.set(revisionId, documentId);
  };
  for (const { documentId, record } of proposals.values())
    for (const [d, r] of proposalRevisions(record, documentId)) want(d, r);
  for (const { record } of publications.values())
    want(record.revisionDocumentId, record.revisionId);
  for (const record of requests.values())
    for (const i of record.items) want(i.sourceDocumentId, i.sourceRevisionId);
  const revisions = new Map();
  await readByIds(
    tx,
    "SELECT r.id, r.document_id, r.actor_id, r.content_hash, octet_length(r.source_bytes)::bigint AS byte_length, k.kind FROM revisions r JOIN documents k ON k.id=r.document_id WHERE r.id=ANY($1::uuid[])",
    [...wanted.keys()],
    (r) => {
      const record = {
        revisionId: asId(r.id),
        documentId: asId(r.document_id),
        kind: textOrNull(r.kind),
        actorId: person(r.actor_id),
        contentHash: asHash(r.content_hash),
        byteLength: asCount(r.byte_length),
        images: [],
        blocks: [],
      };
      if (
        wanted.get(record.revisionId) !== record.documentId ||
        !assetKind(record.kind)?.exportExtension
      )
        throw inconsistent();
      keep();
      revisions.set(record.revisionId, record);
    },
  );
  if (revisions.size !== wanted.size) throw inconsistent();
  // Asset IDs, then where the bytes of each picture lie: the key stays out of
  // the records.
  const objects = new Map();
  await readByIds(
    tx,
    "SELECT ra.revision_id, ra.asset_id, a.object_key, a.content_type, a.content_hash, a.byte_length FROM revision_assets ra JOIN asset_objects a ON a.id=ra.asset_id WHERE ra.revision_id=ANY($1::uuid[]) ORDER BY ra.revision_id, ra.asset_id",
    [...wanted.keys()],
    (r) => {
      const image = {
        assetId: asId(r.asset_id),
        contentType: textOrNull(r.content_type),
        contentHash: asHash(r.content_hash),
        byteLength: asCount(r.byte_length),
      };
      if (
        !PICTURE_EXTENSIONS[image.contentType] ||
        typeof r.object_key !== "string" ||
        !r.object_key
      )
        throw inconsistent();
      keep();
      objects.set(image.assetId, r.object_key);
      revisions.get(asId(r.revision_id)).images.push(image);
    },
  );
  await readByIds(
    tx,
    "SELECT n.revision_id, n.block_id, n.block_revision_id, b.kind, b.title, c.number, c.content_hash, octet_length(c.definition_yaml)::bigint AS byte_length FROM revision_block_pins n JOIN document_blocks b ON b.document_id=n.document_id AND b.id=n.block_id JOIN document_block_revisions c ON c.document_id=n.document_id AND c.block_id=n.block_id AND c.id=n.block_revision_id WHERE n.revision_id=ANY($1::uuid[]) ORDER BY n.revision_id, n.block_id",
    [...wanted.keys()],
    (r) => {
      keep(r.title);
      revisions.get(asId(r.revision_id)).blocks.push({
        blockId: asId(r.block_id),
        blockRevisionId: asId(r.block_revision_id),
        kind: textOrNull(r.kind),
        title: textOrNull(r.title),
        number: asCount(r.number),
        contentHash: asHash(r.content_hash),
        byteLength: asCount(r.byte_length),
      });
    },
  );
  return {
    publications: [...publications.values()],
    proposals: [...proposals.values()],
    requests: [...requests.values()],
    revisions,
    objects,
    personIds: [...personIds],
  };
}

/** The `[document ID, revision ID]` pairs one proposal names. */
function proposalRevisions(record, documentId) {
  return [
    [record.submittedDocumentId, record.submittedRevisionId],
    [record.submittedDocumentId, record.resealedRevisionId],
    [documentId, record.approvedRevisionId],
    [record.createdDocumentId, record.createdRevisionId],
    ...record.packageMembers.map((m) => [
      m.submittedDocumentId,
      m.submittedRevisionId,
    ]),
  ];
}

/**
 * The files of the history: record files (bytes ready) and stored files (bytes
 * read later by `writeStoredFiles`). Deterministic: sorted, no run ID or time,
 * no path of a current document. Null when nothing was ever proposed.
 */
export function planReviewHistory({ tenantId, history, subjects }) {
  if (!history || (!history.proposals.length && !history.requests.length))
    return null;
  const stored = storedFiles();
  const textsOf = (ids) =>
    [...new Set(ids.filter((id) => id !== null))].sort().map((id) => {
      const revision = history.revisions.get(id);
      if (!revision) throw inconsistent();
      stored.add({
        path: historyRevisionPath(revision),
        contentHash: revision.contentHash,
        byteLength: revision.byteLength,
        source: "revision",
        key: revision.revisionId,
      });
      for (const image of revision.images)
        stored.add({
          path: historyImagePath(image),
          contentHash: image.contentHash,
          byteLength: image.byteLength,
          source: "asset",
          key: history.objects.get(image.assetId),
        });
      for (const block of revision.blocks)
        stored.add({
          path: historyBlockPath(block),
          contentHash: block.contentHash,
          byteLength: block.byteLength,
          source: "block",
          key: block.blockRevisionId,
        });
      return revision;
    });
  const group = (entries, keyOf) => {
    const out = new Map();
    for (const entry of entries) {
      const key = keyOf(entry);
      if (key === null) continue;
      if (!out.has(key)) out.set(key, []);
      out.get(key).push(entry.record);
    }
    return out;
  };
  const published = group(history.publications, (p) => p.documentId),
    ofDocument = group(history.proposals, (p) => p.documentId),
    ofFolder = group(history.proposals, (p) =>
      p.documentId === null ? p.targetFolderId : null,
    );
  const proposed = (documentId, list) =>
    list.flatMap((p) => proposalRevisions(p, documentId).map(([, id]) => id));
  const files = [];
  for (const documentId of [...ofDocument.keys()].sort()) {
    const proposals = ofDocument.get(documentId).sort(byKey("proposalId")),
      publications = (published.get(documentId) ?? []).sort(
        (a, b) => a.number - b.number,
      );
    files.push(
      recordFile(
        `${BACKUP_REVIEW_HISTORY_ROOT}/documents/${documentId}.json`,
        {
          format: "atlas-backup-review-history",
          formatVersion: 1,
          documentId,
          publications,
          proposals,
          revisions: textsOf([
            ...publications.map((p) => p.revisionId),
            ...proposed(documentId, proposals),
          ]),
        },
        { kind: "document", id: documentId },
      ),
    );
  }
  for (const folderId of [...ofFolder.keys()].sort()) {
    const proposals = ofFolder.get(folderId).sort(byKey("proposalId"));
    files.push(
      recordFile(
        `${BACKUP_REVIEW_HISTORY_ROOT}/folders/${folderId}.json`,
        {
          format: "atlas-backup-review-history",
          formatVersion: 1,
          folderId,
          proposals,
          revisions: textsOf(proposed(null, proposals)),
        },
        { kind: "folder", id: folderId },
      ),
    );
  }
  for (const record of [...history.requests].sort(byKey("folderPublicationId")))
    files.push(
      recordFile(
        `${BACKUP_REVIEW_HISTORY_ROOT}/folder-requests/${record.folderPublicationId}.json`,
        {
          format: "atlas-backup-folder-request",
          formatVersion: 1,
          ...record,
          revisions: textsOf(record.items.map((i) => i.sourceRevisionId)),
        },
        { kind: "folder-request", id: record.folderPublicationId },
      ),
    );
  return {
    files,
    people: peopleFile(`${BACKUP_REVIEW_HISTORY_ROOT}/people.json`, {
      tenantId,
      personIds: history.personIds,
      subjects,
    }),
    stored: stored.sorted(),
    publicationCount: history.publications.length,
    proposalCount: history.proposals.length,
    folderRequestCount: history.requests.length,
  };
}

const descriptor = ({ path, contentHash, byteLength }) => ({
  path,
  contentHash,
  byteLength,
});

/** The manifest's `reviewHistory` section: file descriptors only, no titles or text. */
export function reviewHistoryManifest(plan) {
  return {
    scope: BACKUP_REVIEW_HISTORY_SCOPE,
    publicationCount: plan.publicationCount,
    proposalCount: plan.proposalCount,
    folderRequestCount: plan.folderRequestCount,
    files: plan.files.map(({ kind, id, ...f }) => ({
      ...descriptor(f),
      kind,
      id,
    })),
    people: descriptor(plan.people),
    storedFiles: plan.stored.map(descriptor),
  };
}
