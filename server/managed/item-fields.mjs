/**
 * Response fields every Folder and Document carries since DG-153 (schema 31):
 * created and last-edited times and the owner's display name. The callers
 * pass the rows and policy facts that already authorized the response.
 */

/**
 * `createdAt` and `updatedAt` of a folder or document row. Every row of
 * schema 31 has both; a row without them (an older fixture) sends neither.
 */
export function itemTimes(row) {
  return typeof row.createdAt === "string" && typeof row.updatedAt === "string"
    ? { createdAt: row.createdAt, updatedAt: row.updatedAt }
    : {};
}

/**
 * `createdAt` and `updatedAt` of a library item (`PublishedDocumentItem`):
 * the document's creation and the time of the published revision. A reader
 * of the publication sees only what was published, so the live draft's
 * `updatedAt` (moved by every private save, rename or owner change) never
 * reaches it. Sent only when both are known, as `itemTimes`.
 */
export function publishedItemTimes(document, revision) {
  return typeof document.createdAt === "string" &&
    typeof revision?.createdAt === "string"
    ? { createdAt: document.createdAt, updatedAt: revision.createdAt }
    : {};
}

/**
 * `owner` as `SubjectDisplay`: from the row when it carries that subject (a
 * repository or read-model row), else from the policy facts that already
 * authorized the response. Omitted when neither knows the subject.
 */
export function ownerField(ownerId, owner, facts) {
  const s = owner && owner.id === ownerId ? owner : facts?.subjects?.[ownerId];
  return typeof s?.displayName === "string"
    ? { owner: { id: ownerId, displayName: s.displayName } }
    : {};
}

const DOCUMENT_KEYS = [
  "id",
  "folderId",
  "title",
  "kind",
  "visibility",
  "ownerId",
  "headRevisionId",
  "publicationId",
  "lineage",
  "publishedAs",
  "deletedAt",
  "version",
];

/**
 * A document row a write returned, with its owner's display name read in the
 * same transaction (a repository write row carries only `ownerId`). The
 * bounded read model reads only the subject's own columns, so this works on
 * every schema the runtime writes (`subjects.get` also reads invitations).
 */
export async function withOwner(tx, tenantId, row) {
  const s = await tx.readModels.subjects.get({
    tenantId,
    id: row.ownerId,
  });
  return { ...row, owner: { id: s.id, displayName: s.displayName } };
}

/** The `Document` response fields of a document row (input to the projection). */
export function documentFields(row, facts = null) {
  return {
    ...Object.fromEntries(DOCUMENT_KEYS.map((k) => [k, row[k]])),
    // DG-574: the document, story or whiteboard an owned chart belongs to.
    ...((row.parentDocumentId ?? null) === null
      ? {}
      : { parentDocumentId: row.parentDocumentId }),
    // DG-587: a table's place among the tables of what it belongs to.
    ...((row.position ?? null) === null ? {} : { position: row.position }),
    ...itemTimes(row),
    ...ownerField(row.ownerId, row.owner, facts),
  };
}
