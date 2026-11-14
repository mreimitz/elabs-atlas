import { StoreError } from "../store-errors.mjs";

/** Advisory lock class of one template name (DG-222-D; see `lockName`). */
export const TEMPLATE_NAME_LOCK_CLASS = 742913036;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const uuid = (value) => {
  if (typeof value !== "string" || !UUID.test(value))
    throw new StoreError("invalid-input");
  return value;
};
const bound = (limit) => {
  if (!Number.isSafeInteger(limit) || limit < 1 || limit > 10000)
    throw new StoreError("invalid-input");
  return limit;
};

/**
 * DG-222-D: the stored story templates and the stories that name them, read for the
 * template resolution of story-templates.mjs. No migration: a template's name and
 * version live in its manifest text, so these reads return metadata and exact revision text and
 * the services parse it (a revision is immutable, so a parse may be cached by revision id).
 * Nothing here decides who may read what.
 */
export function presentationTemplateRepositories(tx) {
  return {
    presentationTemplates: {
      /**
       * Every publication of a live (not deleted) `story-template` document, oldest
       * first, at most `limit` (one more tells the caller the bound was reached).
       */
      async publications({ limit }) {
        return (
          await tx.query(
            "SELECT p.id AS publication_id,p.number,p.document_id,p.revision_id,p.created_at,(d.publication_id=p.id) AS current FROM publications p JOIN documents d ON d.id=p.document_id WHERE d.kind='story-template' AND d.deleted_at IS NULL ORDER BY p.created_at,p.id LIMIT $1",
            [bound(limit) + 1],
          )
        ).rows.map((row) => ({
          publicationId: row.publication_id,
          number: Number(row.number),
          documentId: row.document_id,
          revisionId: row.revision_id,
          createdAt: new Date(row.created_at).toISOString(),
          current: row.current === true,
        }));
      },
      /**
       * Serializes the approvals of one template name until the transaction ends (an advisory
       * lock of class `TEMPLATE_NAME_LOCK_CLASS` on the name's hash), so two documents can
       * never both publish it. Read committed: a query after the lock sees the other's commit.
       */
      async lockName(name) {
        if (typeof name !== "string" || !name || name.length > 64)
          throw new StoreError("invalid-input");
        await tx.query(
          `SELECT pg_advisory_xact_lock(${TEMPLATE_NAME_LOCK_CLASS}, hashtext($1))`,
          [name],
        );
      },
      /** The exact UTF-8 text of revision `revisionId` (null when there is none). */
      async revisionText(revisionId) {
        const row = (
          await tx.query(
            "SELECT convert_from(source_bytes,'UTF8') AS text,content_hash FROM revisions WHERE id=$1",
            [uuid(revisionId)],
          )
        ).rows[0];
        return row ? { text: row.text, contentHash: row.content_hash } : null;
      },
      /**
       * The live shared `story` documents, oldest first, at most `limit` (plus one), with
       * their head revision: the candidates that may follow a template.
       */
      async presentations({ limit }) {
        return (
          await tx.query(
            "SELECT id,title,head_revision_id FROM documents WHERE kind='story' AND deleted_at IS NULL AND visibility='shared' ORDER BY created_at,id LIMIT $1",
            [bound(limit) + 1],
          )
        ).rows.map((row) => ({
          documentId: row.id,
          title: row.title,
          headRevisionId: row.head_revision_id,
        }));
      },
      /**
       * DG-228 D3: every live `story` document (shared and private), oldest first, at most
       * `limit` (plus one), with its owner and head revision: the stories a template
       * publication's inbox fan-out examines.
       */
      async stories({ limit }) {
        return (
          await tx.query(
            "SELECT id,title,owner_id,head_revision_id,created_at FROM documents WHERE kind='story' AND deleted_at IS NULL ORDER BY created_at,id LIMIT $1",
            [bound(limit) + 1],
          )
        ).rows.map(storyRow);
      },
      /** DG-228 D3: the live `story` documents, newest first, at most `limit` (plus one). */
      async newestStories({ limit }) {
        return (
          await tx.query(
            "SELECT id,title,owner_id,head_revision_id,created_at FROM documents WHERE kind='story' AND deleted_at IS NULL ORDER BY created_at DESC,id DESC LIMIT $1",
            [bound(limit) + 1],
          )
        ).rows.map(storyRow);
      },
      /**
       * DG-228 D3: one publication of a live `story-template` document
       * (`{ publicationId, number, documentId, revisionId, createdAt }`), or null.
       */
      async templatePublication(publicationId) {
        const row = (
          await tx.query(
            "SELECT p.id,p.number,p.document_id,p.revision_id,p.created_at FROM publications p JOIN documents d ON d.id=p.document_id WHERE p.id=$1 AND d.kind='story-template' AND d.deleted_at IS NULL",
            [uuid(publicationId)],
          )
        ).rows[0];
        return row
          ? {
              publicationId: row.id,
              number: Number(row.number),
              documentId: row.document_id,
              revisionId: row.revision_id,
              createdAt: new Date(row.created_at).toISOString(),
            }
          : null;
      },
      /** DG-228 D3: one document's row (any kind), or null. */
      async document(documentId) {
        const row = (
          await tx.query(
            "SELECT id,kind,title,owner_id,head_revision_id,publication_id,deleted_at,created_at FROM documents WHERE id=$1",
            [uuid(documentId)],
          )
        ).rows[0];
        return row
          ? {
              ...storyRow(row),
              kind: row.kind,
              publicationId: row.publication_id,
              deleted: row.deleted_at !== null,
            }
          : null;
      },
      /**
       * DG-228 D3: the publications of template document `documentId`, oldest first, each with
       * its approval summary (the proposal's submission summary, "" when none was recorded).
       */
      async documentPublications(documentId) {
        return (
          await tx.query(
            "SELECT p.id,p.number,p.revision_id,p.created_at,COALESCE(m.submission_summary,'') AS summary FROM publications p LEFT JOIN proposal_display_metadata m ON m.proposal_id=p.proposal_id AND m.status='recorded' WHERE p.document_id=$1 ORDER BY p.number LIMIT $2",
            [uuid(documentId), MAX_DOCUMENT_PUBLICATIONS + 1],
          )
        ).rows.map((row) => ({
          publicationId: row.id,
          number: Number(row.number),
          revisionId: row.revision_id,
          createdAt: new Date(row.created_at).toISOString(),
          summary: row.summary,
        }));
      },
      /**
       * DG-228 D3: the publication of document `documentId` just before number `number`
       * (`{ publicationId, number, revisionId }`), or null for its first.
       */
      async previousPublication(documentId, number) {
        if (!Number.isSafeInteger(number) || number < 1)
          throw new StoreError("invalid-input");
        const row = (
          await tx.query(
            "SELECT id,number,revision_id FROM publications WHERE document_id=$1 AND number<$2 ORDER BY number DESC LIMIT 1",
            [uuid(documentId), number],
          )
        ).rows[0];
        return row
          ? {
              publicationId: row.id,
              number: Number(row.number),
              revisionId: row.revision_id,
            }
          : null;
      },
      /**
       * DG-228 D3: records the template publication story publication `publicationId` resolved
       * at approval (story_publication_templates). Only in the publication's own transaction:
       * the seal trigger refuses any later write.
       */
      async recordStoryTemplate({
        publicationId,
        documentId,
        templateDocumentId,
        templatePublicationId,
        name,
        version,
        pinned,
      }) {
        tx.write();
        await tx.query(
          "INSERT INTO story_publication_templates(publication_id,document_id,template_document_id,template_publication_id,template_name,template_version,pinned) VALUES($1,$2,$3,$4,$5,$6,$7)",
          [
            uuid(publicationId),
            uuid(documentId),
            uuid(templateDocumentId),
            uuid(templatePublicationId),
            name,
            version,
            pinned === true,
          ],
        );
      },
      /** DG-228 D3: the template a story publication recorded at approval, or null. */
      async storyTemplate(publicationId) {
        const row = (
          await tx.query(
            "SELECT document_id,template_document_id,template_publication_id,template_name,template_version,pinned FROM story_publication_templates WHERE publication_id=$1",
            [uuid(publicationId)],
          )
        ).rows[0];
        return row
          ? {
              documentId: row.document_id,
              templateDocumentId: row.template_document_id,
              publicationId: row.template_publication_id,
              name: row.template_name,
              version: row.template_version,
              pinned: row.pinned,
            }
          : null;
      },
      /**
       * DG-228 D3: one story's migration diagnostics under one major template publication.
       * Append-only: a second write for the same pair (a replayed fan-out) changes nothing.
       */
      async recordMigration({
        publicationId,
        templateDocumentId,
        documentId,
        revisionId,
        valid,
        diagnosticTotal,
        diagnostics,
      }) {
        tx.write();
        await tx.query(
          "INSERT INTO template_migration_diagnostics(publication_id,template_document_id,document_id,revision_id,valid,diagnostic_total,diagnostics) VALUES($1,$2,$3,$4,$5,$6,$7::jsonb) ON CONFLICT (publication_id,document_id) DO NOTHING",
          [
            uuid(publicationId),
            uuid(templateDocumentId),
            uuid(documentId),
            uuid(revisionId),
            valid === true,
            diagnosticTotal,
            JSON.stringify(diagnostics),
          ],
        );
      },
      /**
       * DG-228 D3: the recorded migration rows of story `documentId`, newest first (at most
       * `limit`), or exactly the one of `publicationId`.
       */
      async migrations({ documentId, publicationId = null, limit = 1 }) {
        return (
          await tx.query(
            "SELECT publication_id,template_document_id,revision_id,valid,diagnostic_total,diagnostics,outcome,created_at FROM template_migration_diagnostics WHERE document_id=$1 AND ($2::uuid IS NULL OR publication_id=$2) ORDER BY created_at DESC,publication_id DESC LIMIT $3",
            [
              uuid(documentId),
              publicationId === null ? null : uuid(publicationId),
              bound(limit),
            ],
          )
        ).rows.map((row) => ({
          publicationId: row.publication_id,
          templateDocumentId: row.template_document_id,
          revisionId: row.revision_id,
          valid: row.valid,
          diagnosticTotal: Number(row.diagnostic_total),
          diagnostics: row.diagnostics,
          outcome: row.outcome,
          createdAt: new Date(row.created_at).toISOString(),
        }));
      },
      /** DG-228 D3: the stories a template proposal's author chose, in order. */
      async reviewStories(proposalId) {
        return (
          await tx.query(
            "SELECT document_id FROM template_review_stories WHERE proposal_id=$1 ORDER BY position",
            [uuid(proposalId)],
          )
        ).rows.map((row) => row.document_id);
      },
      /**
       * DG-228 D3: records the author's choice of review stories for `proposalId` (positions
       * 0 to 4 in the given order); `conflict` when one exists. No row lock: two concurrent
       * choices both insert position 0, and the primary key `(proposal_id, position)` refuses
       * the second (23505, mapped to `conflict`).
       */
      async setReviewStories(proposalId, documentIds) {
        tx.write();
        const existing = await tx.query(
          "SELECT 1 FROM template_review_stories WHERE proposal_id=$1 LIMIT 1",
          [uuid(proposalId)],
        );
        if (existing.rows.length) throw new StoreError("conflict");
        if (
          !Array.isArray(documentIds) ||
          documentIds.length < 1 ||
          documentIds.length > 5
        )
          throw new StoreError("invalid-input");
        await tx.query(
          "INSERT INTO template_review_stories(proposal_id,position,document_id) SELECT $1,r.position-1,r.id FROM unnest($2::uuid[]) WITH ORDINALITY AS r(id,position)",
          [proposalId, documentIds.map(uuid)],
        );
      },
    },
  };
}

/** The most publications one template document's history read returns (plus one). */
export const MAX_DOCUMENT_PUBLICATIONS = 2000;
function storyRow(row) {
  return {
    documentId: row.id,
    title: row.title,
    ownerId: row.owner_id,
    headRevisionId: row.head_revision_id,
    createdAt: new Date(row.created_at).toISOString(),
  };
}
