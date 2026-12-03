import { StoreError } from "../store-errors.mjs";

/** Advisory lock class of one theme or document design name (DG-321; see `lockName`). */
export const DESIGN_NAME_LOCK_CLASS = 742913037;
/** The stored kinds whose publications theme resolution reads (DG-321). */
export const DESIGN_RECORD_KINDS = Object.freeze([
  "theme",
  "story-template",
  "document-design",
]);
/** The most ids one batched read takes. */
export const MAX_DESIGN_BATCH = 2000;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const uuid = (value) => {
  if (typeof value !== "string" || !UUID.test(value))
    throw new StoreError("invalid-input");
  return value;
};
const ids = (values) => {
  if (!Array.isArray(values) || values.length > MAX_DESIGN_BATCH)
    throw new StoreError("invalid-input");
  return [...new Set(values.map(uuid))];
};
const bound = (limit) => {
  if (!Number.isSafeInteger(limit) || limit < 1 || limit > 10000)
    throw new StoreError("invalid-input");
  return limit;
};
const iso = (value) => new Date(value).toISOString();

/**
 * DG-321 D2 (RS-27 concept §3.5): the batched reads and the as-approved writes of theme
 * resolution (server/managed/design-resolution.mjs). Every read takes a whole batch in one
 * statement, so resolving many subjects costs a fixed number of queries; nothing here decides
 * who may read what. A design's name and version live in its manifest text, so these reads
 * return metadata and exact revision text and the service parses it (cached by publication id:
 * a publication and its revision are immutable).
 */
export function designRecordRepositories(tx) {
  return {
    designRecords: {
      /**
       * Every publication of a live (not deleted) theme, story design or document design
       * document, oldest first, at most `limit` (one more tells the caller the bound was
       * reached): `{ publicationId, number, documentId, kind, revisionId, createdAt, current }`.
       */
      async designPublications({ limit }) {
        return (
          await tx.query(
            "SELECT p.id AS publication_id,p.number,p.document_id,d.kind,p.revision_id,p.created_at,(d.publication_id=p.id) AS current FROM publications p JOIN documents d ON d.id=p.document_id WHERE d.kind = ANY($1::text[]) AND d.deleted_at IS NULL ORDER BY p.created_at,p.id LIMIT $2",
            [DESIGN_RECORD_KINDS, bound(limit) + 1],
          )
        ).rows.map((row) => ({
          publicationId: row.publication_id,
          number: Number(row.number),
          documentId: row.document_id,
          kind: row.kind,
          revisionId: row.revision_id,
          createdAt: iso(row.created_at),
          current: row.current === true,
        }));
      },
      /**
       * The publications `publicationIds` names, of any kind, with their document's kind and
       * whether the document is live: `[{ publicationId, documentId, kind, revisionId,
       * createdAt, live }]` (an unknown id is absent).
       */
      async publications(publicationIds) {
        const list = ids(publicationIds);
        if (!list.length) return [];
        return (
          await tx.query(
            "SELECT p.id,p.document_id,d.kind,p.revision_id,p.created_at,(d.deleted_at IS NULL) AS live FROM publications p JOIN documents d ON d.id=p.document_id WHERE p.id = ANY($1::uuid[])",
            [list],
          )
        ).rows.map((row) => ({
          publicationId: row.id,
          documentId: row.document_id,
          kind: row.kind,
          revisionId: row.revision_id,
          createdAt: iso(row.created_at),
          live: row.live === true,
        }));
      },
      /**
       * DG-326: the live documents of stored `kind` an impact report or a fan-out resolves,
       * newest first, at most `limit` (one more tells the caller the bound was reached), with
       * the revision that resolves: the current publication's, else the head. Whoever calls
       * this decides what of them a person may see.
       */
      async followerCandidates({ kind, limit }) {
        if (typeof kind !== "string") throw new StoreError("invalid-input");
        return (
          await tx.query(
            "SELECT d.id,d.kind,d.title,d.owner_id,d.head_revision_id,d.publication_id,p.revision_id AS publication_revision_id FROM documents d LEFT JOIN publications p ON p.id=d.publication_id WHERE d.kind=$1 AND d.deleted_at IS NULL ORDER BY d.created_at DESC,d.id DESC LIMIT $2",
            [kind, bound(limit) + 1],
          )
        ).rows.map((row) => ({
          documentId: row.id,
          kind: row.kind,
          title: row.title,
          ownerId: row.owner_id,
          headRevisionId: row.head_revision_id,
          publicationId: row.publication_id,
          revisionId: row.publication_revision_id ?? row.head_revision_id,
        }));
      },
      /** DG-326: title and owner of documents `documentIds`: a Map from id to `{ title, ownerId }`. */
      async documentFacts(documentIds) {
        const list = ids(documentIds);
        const out = new Map();
        if (!list.length) return out;
        for (const row of (
          await tx.query(
            "SELECT id,title,owner_id FROM documents WHERE id = ANY($1::uuid[])",
            [list],
          )
        ).rows)
          out.set(row.id, { title: row.title, ownerId: row.owner_id });
        return out;
      },
      /**
       * DG-326: the diagnostics rows of one major design publication
       * (template_migration_diagnostics, migration 079), in one statement. Immutable: a row
       * already recorded stays.
       */
      async recordMigrations({ publicationId, templateDocumentId, rows }) {
        if (!Array.isArray(rows)) throw new StoreError("invalid-input");
        if (!rows.length) return;
        if (rows.length > MAX_DESIGN_BATCH)
          throw new StoreError("invalid-input");
        tx.write();
        await tx.query(
          "INSERT INTO template_migration_diagnostics(publication_id,template_document_id,document_id,revision_id,valid,diagnostic_total,diagnostics,outcome) SELECT $1::uuid,$2::uuid,r.document_id,r.revision_id,r.valid,r.diagnostic_total,r.diagnostics::jsonb,r.outcome FROM unnest($3::uuid[],$4::uuid[],$5::boolean[],$6::int[],$7::text[],$8::text[]) AS r(document_id,revision_id,valid,diagnostic_total,diagnostics,outcome) ON CONFLICT (publication_id,document_id) DO NOTHING",
          [
            uuid(publicationId),
            uuid(templateDocumentId),
            rows.map((row) => uuid(row.documentId)),
            rows.map((row) => uuid(row.revisionId)),
            rows.map((row) => row.valid === true),
            rows.map((row) => row.diagnosticTotal),
            rows.map((row) => JSON.stringify(row.diagnostics)),
            rows.map((row) => row.outcome),
          ],
        );
      },
      /** The exact UTF-8 texts of revisions `revisionIds`: a Map from id to text. */
      async revisionTexts(revisionIds) {
        const list = ids(revisionIds);
        const out = new Map();
        if (!list.length) return out;
        for (const row of (
          await tx.query(
            "SELECT id,convert_from(source_bytes,'UTF8') AS text FROM revisions WHERE id = ANY($1::uuid[])",
            [list],
          )
        ).rows)
          out.set(row.id, row.text);
        return out;
      },
      /**
       * The as-approved records of publications `publicationIds`, all three tables in one
       * statement: a Map from publication id to `{ template?, design?, theme? }`, each
       * `{ documentId, publicationId, name, version, pinned }` (story_publication_templates,
       * document_publication_designs, content_theme_publications).
       */
      async approvedRecords(publicationIds) {
        const list = ids(publicationIds);
        const out = new Map();
        if (!list.length) return out;
        const rows = (
          await tx.query(
            "SELECT 'template' AS link,publication_id,template_document_id AS document_id,template_publication_id AS record_id,template_name AS name,template_version AS version,pinned FROM story_publication_templates WHERE publication_id = ANY($1::uuid[]) UNION ALL SELECT 'design',publication_id,design_document_id,design_publication_id,design_name,design_version,pinned FROM document_publication_designs WHERE publication_id = ANY($1::uuid[]) UNION ALL SELECT 'theme',publication_id,theme_document_id,theme_publication_id,theme_name,theme_version,pinned FROM content_theme_publications WHERE publication_id = ANY($1::uuid[])",
            [list],
          )
        ).rows;
        for (const row of rows) {
          if (!out.has(row.publication_id)) out.set(row.publication_id, {});
          out.get(row.publication_id)[row.link] = {
            documentId: row.document_id,
            publicationId: row.record_id,
            name: row.name,
            version: row.version,
            pinned: row.pinned === true,
          };
        }
        return out;
      },
      /**
       * The tenant's current design defaults (the newest design_defaults row of each kind
       * whose document is live): `{ theme, "story-template", "document-design" }`, each a
       * document id or null.
       */
      async defaults(tenantId) {
        const out = {
          theme: null,
          "story-template": null,
          "document-design": null,
        };
        for (const row of (
          await tx.query(
            "SELECT DISTINCT ON (f.kind) f.kind,f.document_id FROM design_defaults f JOIN documents d ON d.id=f.document_id AND d.deleted_at IS NULL AND d.kind=f.kind WHERE f.tenant_id=$1 ORDER BY f.kind,f.created_at DESC,f.id DESC",
            [uuid(tenantId)],
          )
        ).rows)
          out[row.kind] = row.document_id;
        return out;
      },
      /**
       * DG-325: `defaults` with each document's current publication, the one statement a
       * reader's `publication.read` decision per default starts from: `[{ kind, documentId,
       * publicationId }]`, only the kinds that have a default (`publicationId` null when the
       * document has none).
       */
      async defaultPublications(tenantId) {
        return (
          await tx.query(
            "SELECT DISTINCT ON (f.kind) f.kind,f.document_id,d.publication_id FROM design_defaults f JOIN documents d ON d.id=f.document_id AND d.deleted_at IS NULL AND d.kind=f.kind WHERE f.tenant_id=$1 ORDER BY f.kind,f.created_at DESC,f.id DESC",
            [uuid(tenantId)],
          )
        ).rows.map((row) => ({
          kind: row.kind,
          documentId: row.document_id,
          publicationId: row.publication_id,
        }));
      },
      /**
       * DG-323: the kinds that have any design_defaults row of tenant `tenantId` (live
       * document or not): the release seed writes a kind's first default only while it has
       * none, so a default an administrator chose, or one whose document was deleted, is
       * never replaced by the seed. A Set of kinds.
       */
      async defaultKinds(tenantId) {
        return new Set(
          (
            await tx.query(
              "SELECT DISTINCT kind FROM design_defaults WHERE tenant_id=$1",
              [uuid(tenantId)],
            )
          ).rows.map((row) => row.kind),
        );
      },
      /**
       * DG-323: writes the tenant's first default of `kind` (document `documentId`, chosen by
       * `actorId` in `requestId`) unless that kind already has a row. The kind's check and
       * insert are serialized by an advisory lock until the transaction ends, so two
       * processes seeding at once write one row. Returns whether it wrote one.
       */
      async insertFirstDefault({
        tenantId,
        kind,
        documentId,
        actorId,
        requestId,
      }) {
        if (
          !DESIGN_RECORD_KINDS.includes(kind) ||
          typeof requestId !== "string" ||
          !requestId ||
          requestId.length > 200
        )
          throw new StoreError("invalid-input");
        tx.write();
        await tx.query(
          `SELECT pg_advisory_xact_lock(${DESIGN_NAME_LOCK_CLASS}, hashtext($1))`,
          [`default:${kind}`],
        );
        const result = await tx.query(
          "INSERT INTO design_defaults(id,tenant_id,kind,document_id,actor_id,request_id) SELECT gen_random_uuid(),$1,$2,$3,$4,$5 WHERE NOT EXISTS (SELECT 1 FROM design_defaults WHERE tenant_id=$1 AND kind=$2)",
          [uuid(tenantId), kind, uuid(documentId), uuid(actorId), requestId],
        );
        return result.rowCount === 1;
      },
      /**
       * DG-325: the current publications of the live documents of `kind` inside the Design
       * area, at any depth below its root, with their exact text, oldest first: `[{ documentId,
       * text }]`. More than `limit` is `capacity-exceeded`. Setting a default reads it once to find
       * the design a name means.
       */
      async publishedDesignTexts(kind, { limit = 2000 } = {}) {
        if (!DESIGN_RECORD_KINDS.includes(kind))
          throw new StoreError("invalid-input");
        const rows = (
          await tx.query(
            `WITH RECURSIVE area AS (SELECT id,0 AS depth FROM folders WHERE slot='design-root' AND deleted_at IS NULL UNION ALL SELECT f.id,area.depth+1 FROM folders f JOIN area ON f.parent_id=area.id WHERE area.depth<256 AND f.deleted_at IS NULL)
             SELECT d.id,convert_from(r.source_bytes,'UTF8') AS text FROM documents d JOIN publications p ON p.id=d.publication_id JOIN revisions r ON r.id=p.revision_id
              WHERE d.kind=$1 AND d.deleted_at IS NULL AND d.folder_id IN (SELECT id FROM area)
              ORDER BY d.created_at,d.id LIMIT $2`,
            [kind, bound(limit) + 1],
          )
        ).rows;
        if (rows.length > limit) throw new StoreError("capacity-exceeded");
        return rows.map((row) => ({ documentId: row.id, text: row.text }));
      },
      /**
       * DG-325: appends the tenant's default of `kind` (document `documentId`, chosen by
       * `actorId` in `requestId`); the newest row of a kind is the current default. Serialized
       * per kind like `insertFirstDefault`, so the seed never adds a first default beside it.
       */
      async insertDefault({ tenantId, kind, documentId, actorId, requestId }) {
        if (
          !DESIGN_RECORD_KINDS.includes(kind) ||
          typeof requestId !== "string" ||
          !requestId ||
          requestId.length > 200
        )
          throw new StoreError("invalid-input");
        tx.write();
        await tx.query(
          `SELECT pg_advisory_xact_lock(${DESIGN_NAME_LOCK_CLASS}, hashtext($1))`,
          [`default:${kind}`],
        );
        await tx.query(
          "INSERT INTO design_defaults(id,tenant_id,kind,document_id,actor_id,request_id) VALUES(gen_random_uuid(),$1,$2,$3,$4,$5)",
          [uuid(tenantId), kind, uuid(documentId), uuid(actorId), requestId],
        );
      },
      /**
       * DG-323: the live documents of `kind` directly in folder `folderId` that have no
       * publication, oldest first, with their head revision's exact text: `[{ documentId,
       * headRevisionId, text }]` (at most `limit`). The release seed publishes a design its
       * earlier, interrupted run created instead of creating a second one.
       */
      async unpublishedIn({ folderId, kind, limit = 100 }) {
        if (!DESIGN_RECORD_KINDS.includes(kind))
          throw new StoreError("invalid-input");
        return (
          await tx.query(
            "SELECT d.id,d.head_revision_id,convert_from(r.source_bytes,'UTF8') AS text FROM documents d JOIN revisions r ON r.id=d.head_revision_id WHERE d.folder_id=$1 AND d.kind=$2 AND d.deleted_at IS NULL AND d.publication_id IS NULL ORDER BY d.created_at,d.id LIMIT $3",
            [uuid(folderId), kind, bound(limit)],
          )
        ).rows.map((row) => ({
          documentId: row.id,
          headRevisionId: row.head_revision_id,
          text: row.text,
        }));
      },
      /**
       * DG-323: the names of the current publications of the live document designs directly
       * in the Design area's Document designs section (slot `design-documents`), parsed by the
       * caller from the exact texts returned: `[text]`. One statement; a save that names a
       * design reads it once. More than `limit` is `capacity-exceeded`, never a silent cut (a
       * name past the cut would be refused).
       */
      async publishedDocumentDesignTexts({ limit = 200 } = {}) {
        const rows = (
          await tx.query(
            "SELECT convert_from(r.source_bytes,'UTF8') AS text FROM documents d JOIN folders f ON f.id=d.folder_id AND f.slot='design-documents' JOIN publications p ON p.id=d.publication_id JOIN revisions r ON r.id=p.revision_id WHERE d.kind='document-design' AND d.deleted_at IS NULL ORDER BY d.created_at,d.id LIMIT $1",
            [bound(limit) + 1],
          )
        ).rows;
        if (rows.length > limit) throw new StoreError("capacity-exceeded");
        return rows.map((row) => row.text);
      },
      /**
       * DG-327: the texts of every live theme document's head revision and current publication
       * that may declare the theme name `name` (a line `theme: name`, quoted or not), for the
       * caller to parse: `[text]`. Drafts count, wherever they are, so two new themes never
       * start under one name. More than `limit` is `capacity-exceeded`, never a silent cut.
       */
      async themeNameTexts(name, { limit = 200 } = {}) {
        if (typeof name !== "string" || !/^[a-z][a-z0-9-]{0,63}$/.test(name))
          throw new StoreError("invalid-input");
        const rows = (
          await tx.query(
            `SELECT text FROM (
               SELECT convert_from(r.source_bytes,'UTF8') AS text FROM documents d JOIN revisions r ON r.id=d.head_revision_id WHERE d.kind='theme' AND d.deleted_at IS NULL
               UNION
               SELECT convert_from(r.source_bytes,'UTF8') FROM documents d JOIN publications p ON p.id=d.publication_id JOIN revisions r ON r.id=p.revision_id WHERE d.kind='theme' AND d.deleted_at IS NULL
             ) t WHERE text ~ $1 LIMIT $2`,
            [
              `(^|\n)theme:[ \t]*["']?${name}["']?[ \t]*(#[^\n]*)?(\r?\n|$)`,
              bound(limit) + 1,
            ],
          )
        ).rows;
        if (rows.length > limit) throw new StoreError("capacity-exceeded");
        return rows.map((row) => row.text);
      },
      /**
       * Conservative candidates only; the caller parses each manifest to compare identities.
       * A valid ASCII design id occurs literally unless YAML escapes encode it. Include any
       * backslash-bearing source as well, so quoted keys, flow mappings and escaped scalars
       * cannot bypass uniqueness. Keep the bounded lookup fail-closed on excess candidates.
       */
      async documentDesignNameTexts(name, { limit = 200 } = {}) {
        if (typeof name !== "string" || !/^[a-z][a-z0-9-]{0,63}$/.test(name))
          throw new StoreError("invalid-input");
        const rows = (
          await tx.query(
            `SELECT text FROM (
               SELECT convert_from(r.source_bytes,'UTF8') AS text FROM documents d JOIN revisions r ON r.id=d.head_revision_id WHERE d.kind='document-design' AND d.deleted_at IS NULL
               UNION
               SELECT convert_from(r.source_bytes,'UTF8') FROM documents d JOIN publications p ON p.id=d.publication_id JOIN revisions r ON r.id=p.revision_id WHERE d.kind='document-design' AND d.deleted_at IS NULL
             ) t WHERE strpos(text, $1) > 0 OR strpos(text, chr(92)) > 0 LIMIT $2`,
            [name, bound(limit) + 1],
          )
        ).rows;
        if (rows.length > limit) throw new StoreError("capacity-exceeded");
        return rows.map((row) => row.text);
      },
      /**
       * Serializes the approvals of one theme or document design name until the transaction
       * ends (an advisory lock of class `DESIGN_NAME_LOCK_CLASS` on the kind and name), so two
       * documents can never both publish it.
       */
      async lockName(kind, name) {
        if (
          !["theme", "document-design"].includes(kind) ||
          typeof name !== "string" ||
          !name ||
          name.length > 64
        )
          throw new StoreError("invalid-input");
        await tx.query(
          `SELECT pg_advisory_xact_lock(${DESIGN_NAME_LOCK_CLASS}, hashtext($1))`,
          [`${kind}:${name}`],
        );
      },
      /**
       * Records the theme publication publication `publicationId` resolved at approval
       * (content_theme_publications). Only in the publication's own transaction: the seal
       * trigger refuses any later write.
       */
      async recordTheme({
        publicationId,
        documentId,
        themeDocumentId,
        themePublicationId,
        name,
        version,
        pinned,
      }) {
        tx.write();
        await tx.query(
          "INSERT INTO content_theme_publications(publication_id,document_id,theme_document_id,theme_publication_id,theme_name,theme_version,pinned) VALUES($1,$2,$3,$4,$5,$6,$7)",
          [
            uuid(publicationId),
            uuid(documentId),
            uuid(themeDocumentId),
            uuid(themePublicationId),
            name,
            version,
            pinned === true,
          ],
        );
      },
      /**
       * Records the document design publication document publication `publicationId` resolved
       * at approval (document_publication_designs), sealed like `recordTheme`.
       */
      async recordDocumentDesign({
        publicationId,
        documentId,
        designDocumentId,
        designPublicationId,
        name,
        version,
        pinned,
      }) {
        tx.write();
        await tx.query(
          "INSERT INTO document_publication_designs(publication_id,document_id,design_document_id,design_publication_id,design_name,design_version,pinned) VALUES($1,$2,$3,$4,$5,$6,$7)",
          [
            uuid(publicationId),
            uuid(documentId),
            uuid(designDocumentId),
            uuid(designPublicationId),
            name,
            version,
            pinned === true,
          ],
        );
      },
    },
  };
}
