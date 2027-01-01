import {
  STARTER_STORY_DESIGN_GROUP,
  STARTER_STORY_DESIGN_KIND,
  STORY_DESIGN_MOVE_AUDIT_ACTION,
} from "../starter-story-design.mjs";
import { StoreError } from "../store-errors.mjs";
import { historySchema } from "./common.mjs";
import {
  MAX_FOLDER_DESIGN_DEPTH,
  NEAREST_ROWS,
  NEAREST_WALK,
  primeNearest,
} from "./folder-design-systems.mjs";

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

const DESIGN_PUBLICATION_ROW = (row) => ({
  publicationId: row.publication_id,
  number: Number(row.number),
  documentId: row.document_id,
  kind: row.kind,
  revisionId: row.revision_id,
  createdAt: iso(row.created_at),
  current: row.current === true,
});
const PACKAGE_PUBLICATION_ROW = (row) => ({
  publicationId: row.publication_id,
  number: Number(row.number),
  documentId: row.document_id,
  revisionId: row.revision_id,
  createdAt: iso(row.created_at),
  current: row.current === true,
  text: row.text ?? null,
  members: Array.isArray(row.members) ? row.members : [],
});
const DESIGN_PUBLICATIONS_SQL = (kinds, limit) =>
  `SELECT p.id AS publication_id,p.number,p.document_id,d.kind,p.revision_id,p.created_at,(d.publication_id=p.id) AS current FROM publications p JOIN documents d ON d.id=p.document_id WHERE d.kind = ANY(${kinds}::text[]) AND d.deleted_at IS NULL ORDER BY p.created_at,p.id LIMIT ${limit}`;
/** The live folders of the Design area, its root first, as the relation `area`; walked once. */
const WITH_DESIGN_AREA =
  "WITH RECURSIVE area AS (SELECT id,0 AS depth FROM folders WHERE slot='design-root' AND deleted_at IS NULL UNION ALL SELECT f.id,area.depth+1 FROM folders f JOIN area ON f.parent_id=area.id WHERE area.depth<256 AND f.deleted_at IS NULL)";
/**
 * DG-682: whether document `d` is the release story design still awaiting its move into the
 * Design area (design-story-move.mjs): the starter itself published it for tenant `tenant`
 * (an `existing` or `baseline` delivery does not count) and it has no move marker. An
 * installation seeded before DG-323 holds it in Public › Templates; the move waits for the next
 * start when a concurrent change refuses it, and never comes once someone moved the design
 * elsewhere. Never a theme, and never a person's design. The move commits before its marker, so
 * the default is the same throughout.
 */
export const starterDesignAwaitingMove = (tenant) =>
  `d.kind='${STARTER_STORY_DESIGN_KIND}' AND EXISTS (SELECT 1 FROM starter_deliveries sd WHERE sd.tenant_id=${tenant} AND sd.document_id=d.id AND sd.state='delivered' AND sd.outcome='published' AND sd.item_key LIKE '${STARTER_STORY_DESIGN_GROUP}/%') AND NOT EXISTS (SELECT 1 FROM audit sm WHERE sm.resource_id=d.id AND sm.action='${STORY_DESIGN_MOVE_AUDIT_ACTION}')`;
/**
 * DG-682: whether design `d` lies where a default of tenant `tenant` counts, to follow
 * `WITH_DESIGN_AREA`: in the Design area, or anywhere while `starterDesignAwaitingMove`.
 */
const whereDefaultsCount = (tenant) =>
  `(d.folder_id IN (SELECT id FROM area) OR (${starterDesignAwaitingMove(tenant)}))`;
/**
 * DG-682: the one definition of a default that counts, to follow `WITH_DESIGN_AREA`: a
 * design_defaults row (`f`) whose design (`d`) is live and lies where a default counts
 * (`whereDefaultsCount`: the Design area, but for the release story design before its move). The newest
 * such row of a kind is that kind's default; without one the kind has no default. Rows are never
 * deleted, so a design moved back into the area counts again. `live` widens only for
 * `changedDefaults`, which asks what counted before a design went to the Trash.
 */
const countingDefaults = (live = "d.deleted_at IS NULL") =>
  `design_defaults f JOIN documents d ON d.id=f.document_id AND d.kind=f.kind AND ${live} AND ${whereDefaultsCount("f.tenant_id")}`;
/** The current default of each kind of tenant `tenant` (`countingDefaults`). */
const DEFAULTS_SQL = (tenant, columns = "f.kind,f.document_id") =>
  `${WITH_DESIGN_AREA} SELECT DISTINCT ON (f.kind) ${columns} FROM ${countingDefaults()} WHERE f.tenant_id=${tenant} ORDER BY f.kind,f.created_at DESC,f.id DESC`;

/**
 * DG-682: what the change of `documentIds` just made in `tx` did to the defaults, in one
 * statement: `[{ was, now }]`, document ids or null, for each tenant and kind whose default ever
 * was one of them. `change` says what happened to them: `trashed`, they went to the Trash (they
 * counted before); `restored`, they came back from it (they did not); `moved`, they came into the
 * Design area from outside (they did not, but for the release story design awaiting its move,
 * which was the default where it lay if it is now).
 */
export async function changedDefaults(tx, documentIds, { change }) {
  if (!["trashed", "restored", "moved"].includes(change))
    throw new StoreError("invalid-input");
  const newest = (from, more = "") =>
    `(SELECT f.document_id FROM ${from} WHERE f.tenant_id=t.tenant_id AND f.kind=t.kind${more} ORDER BY f.created_at DESC,f.id DESC LIMIT 1)`;
  const now = newest(countingDefaults());
  const was =
    change === "trashed"
      ? newest(
          countingDefaults("(d.deleted_at IS NULL OR d.id = ANY($1::uuid[]))"),
        )
      : newest(
          countingDefaults(),
          change === "moved"
            ? ` AND (d.id <> ALL($1::uuid[]) OR (${starterDesignAwaitingMove("t.tenant_id")}))`
            : " AND d.id <> ALL($1::uuid[])",
        );
  return (
    await tx.query(
      `${WITH_DESIGN_AREA},t AS (SELECT DISTINCT tenant_id,kind FROM design_defaults WHERE document_id = ANY($1::uuid[])) SELECT ${was} AS was,${now} AS now FROM t`,
      [ids(documentIds)],
    )
  ).rows.map((row) => ({ was: row.was, now: row.now }));
}
const PACKAGE_MEMBERS_JSON = `COALESCE((SELECT json_agg(json_build_object('memberDocumentId',m.member_document_id,'memberPublicationId',m.member_publication_id,'kind',m.kind,'name',m.name,'version',m.version,'changed',m.changed) ORDER BY m.kind,m.name) FROM design_package_members m WHERE m.publication_id=p.id),'[]'::json)`;

/**
 * DG-611-c (RS-28 statement budget): the design index rows a read transaction already loaded
 * inside a listing's one design statement (`listingReads`), by transaction: `{ limit,
 * publications, tenantId, defaults, packages }`. `designPublications`, `defaults` and
 * `packagePublications` (without texts) answer from them, without a statement, when asked for
 * the same bound and tenant. Only a read-only transaction keeps them: nothing in it can change
 * a publication, a default or a package.
 */
const PRIMED = new WeakMap();
const readOnly = (tx) =>
  typeof tx?.canWrite === "function" && tx.canWrite() === false;

/**
 * DG-321 D2 (RS-27 concept §3.5): the batched reads and the as-approved writes of theme
 * resolution (server/managed/design-resolution.mjs). Every read takes a whole batch in one
 * statement, so resolving many subjects costs a fixed number of queries; nothing here decides
 * who may read what. A design's name and version live in its manifest text, so these reads
 * return metadata and exact revision text and the service parses it (cached by publication id:
 * a publication and its revision are immutable).
 */
export function designRecordRepositories(tx) {
  // DG-547: the theme package tables (migration 138). On an older schema (an upgrade suite's)
  // every package read answers empty, as the other optional tables' reads do; the writes stay
  // as they are, since a package is only published where its tables exist.
  const packaged = async () => (await historySchema(tx)).designPackages;
  return {
    designRecords: {
      /**
       * Every publication of a live (not deleted) theme, story design or document design
       * document, oldest first, at most `limit` (one more tells the caller the bound was
       * reached): `{ publicationId, number, documentId, kind, revisionId, createdAt, current }`.
       */
      async designPublications({ limit }) {
        const primed = PRIMED.get(tx);
        if (primed?.limit === bound(limit))
          return primed.publications.map((row) => ({ ...row }));
        return (
          await tx.query(DESIGN_PUBLICATIONS_SQL("$1", "$2"), [
            DESIGN_RECORD_KINDS,
            bound(limit) + 1,
          ])
        ).rows.map(DESIGN_PUBLICATION_ROW);
      },
      /**
       * DG-611-c (RS-28: a document listing page stays within its statement target): what a
       * page's design labels need, in one statement: the exact texts of `revisionIds` (the
       * items' heads), the nearest folder design system of `folderIds`, and the design index
       * (`designPublications` and `packagePublications` at bound `limit`, the `defaults` of
       * `tenantId` when given). Returns `{ texts }`, a Map from revision id to text, and keeps
       * the rest for this transaction, so the listing's `folderDesignSystems.nearest`,
       * `designPublications`, `defaults` and `packagePublications` send no statement of their
       * own. Answers null, reading nothing, in a transaction that may write: there the caller
       * reads each part on its own, as before. Each part's answer is the one its own read gives.
       */
      async listingReads({ revisionIds, folderIds, limit, tenantId = null }) {
        if (!readOnly(tx)) return null;
        const heads = ids(revisionIds);
        const folders = ids(folderIds);
        const tenant = tenantId === null ? null : uuid(tenantId);
        const schema = await historySchema(tx);
        const params = [];
        const param = (value) => `$${params.push(value)}`;
        const nearestOn = folders.length > 0 && schema.folderDesignSystems;
        let walk = "";
        if (nearestOn) {
          // NEAREST_WALK names its starts $1 and its depth bound $2.
          param(folders);
          param(MAX_FOLDER_DESIGN_DEPTH);
          walk = `WITH RECURSIVE ${NEAREST_WALK}`;
        }
        const top = bound(limit) + 1;
        const parts = [
          `SELECT 'r' AS batch_kind,r.id AS a,NULL::uuid AS b,NULL::uuid AS c,NULL::uuid AS d,convert_from(r.source_bytes,'UTF8') AS t,NULL::bigint AS n,NULL::timestamptz AS at,NULL::boolean AS flag,NULL::json AS j,NULL::bigint AS ord FROM revisions r WHERE r.id = ANY(${param(heads)}::uuid[])`,
          `SELECT 'p',x.publication_id,x.document_id,x.revision_id,NULL,x.kind,x.number,x.created_at,x.current,NULL,row_number() OVER (ORDER BY x.created_at,x.publication_id) FROM (${DESIGN_PUBLICATIONS_SQL(param(DESIGN_RECORD_KINDS), param(top))}) x`,
        ];
        if (nearestOn)
          parts.push(
            `SELECT 'n',w.start_id,w.folder_id,w.package_id,w.set_by,NULL,w.depth,w.set_at,NULL,NULL,NULL FROM (${NEAREST_ROWS}) w`,
          );
        if (tenant !== null)
          parts.push(
            `SELECT 'd',x.document_id,NULL,NULL,NULL,x.kind,NULL,NULL,NULL,NULL,NULL FROM (${DEFAULTS_SQL(param(tenant))}) x`,
          );
        if (schema.designPackages)
          parts.push(
            `SELECT 'k',x.publication_id,x.document_id,x.revision_id,NULL,NULL,x.number,x.created_at,x.current,x.members,row_number() OVER (ORDER BY x.created_at,x.publication_id) FROM (SELECT p.id AS publication_id,p.number,p.document_id,p.revision_id,p.created_at,(d.publication_id=p.id) AS current,${PACKAGE_MEMBERS_JSON} AS members FROM publications p JOIN documents d ON d.id=p.document_id WHERE d.kind='design-package' AND d.deleted_at IS NULL ORDER BY p.created_at,p.id LIMIT ${param(top)}) x`,
          );
        const { rows } = await tx.query(
          `${walk} ${parts.join(" UNION ALL ")}`,
          params,
        );
        const texts = new Map();
        const publications = [];
        const packages = [];
        const nearest = [];
        const defaults = {
          theme: null,
          "story-template": null,
          "document-design": null,
        };
        for (const row of rows)
          if (row.batch_kind === "r") texts.set(row.a, row.t);
          else if (row.batch_kind === "p") publications.push(row);
          else if (row.batch_kind === "k") packages.push(row);
          else if (row.batch_kind === "d") defaults[row.t] = row.a;
          else if (row.batch_kind === "n")
            nearest.push({
              start_id: row.a,
              folder_id: row.b,
              package_id: row.c,
              set_by: row.d,
              set_at: row.at,
              depth: row.n,
            });
        const ordered = (list) =>
          list.sort((x, y) => Number(x.ord) - Number(y.ord));
        if (nearestOn) primeNearest(tx, folders, nearest);
        PRIMED.set(tx, {
          limit: bound(limit),
          publications: ordered(publications).map((row) =>
            DESIGN_PUBLICATION_ROW({
              publication_id: row.a,
              document_id: row.b,
              revision_id: row.c,
              kind: row.t,
              number: row.n,
              created_at: row.at,
              current: row.flag,
            }),
          ),
          tenantId: tenant,
          defaults,
          packages: schema.designPackages
            ? ordered(packages).map((row) =>
                PACKAGE_PUBLICATION_ROW({
                  publication_id: row.a,
                  document_id: row.b,
                  revision_id: row.c,
                  number: row.n,
                  created_at: row.at,
                  current: row.flag,
                  text: null,
                  members: row.j,
                }),
              )
            : [],
        });
        return { texts };
      },
      /**
       * The publications `publicationIds` names, of any kind, with their document's kind and
       * whether the document is live: `[{ publicationId, documentId, kind, revisionDocumentId,
       * revisionId, createdAt, live }]` (an unknown id is absent; `revisionDocumentId` is the
       * document that holds the published revision, a private copy's for its approved change).
       */
      async publications(publicationIds) {
        const list = ids(publicationIds);
        if (!list.length) return [];
        return (
          await tx.query(
            "SELECT p.id,p.document_id,d.kind,p.revision_document_id,p.revision_id,p.created_at,(d.deleted_at IS NULL) AS live FROM publications p JOIN documents d ON d.id=p.document_id WHERE p.id = ANY($1::uuid[])",
            [list],
          )
        ).rows.map((row) => ({
          publicationId: row.id,
          documentId: row.document_id,
          kind: row.kind,
          revisionDocumentId: row.revision_document_id,
          revisionId: row.revision_id,
          createdAt: iso(row.created_at),
          live: row.live === true,
        }));
      },
      /**
       * DG-326: the live documents of stored `kind` an impact report or a fan-out resolves,
       * newest first, at most `limit` (one more tells the caller the bound was reached), with
       * the revision that resolves: the current publication's, else the head. Whoever calls
       * this decides what of them a person may see. `slot` is the fixed folder the document lies
       * directly in, or null. DG-552: the documents `first` names come before the newest, so the
       * bound never drops one. DG-611: `designArea` says whether it lies in the Design area at any
       * depth (an official system), not in a Personal or team folder (a folder system).
       */
      async followerCandidates({ kind, limit, first = [] }) {
        if (typeof kind !== "string") throw new StoreError("invalid-input");
        const chosen = ids(first);
        return (
          await tx.query(
            `${WITH_DESIGN_AREA}
             SELECT d.id,d.kind,d.title,d.owner_id,d.head_revision_id,d.publication_id,p.revision_id AS publication_revision_id,f.slot,(d.folder_id IN (SELECT id FROM area)) AS design_area FROM documents d LEFT JOIN publications p ON p.id=d.publication_id LEFT JOIN folders f ON f.id=d.folder_id WHERE d.kind=$1 AND d.deleted_at IS NULL ORDER BY ${chosen.length ? "(d.id = ANY($3::uuid[])) DESC," : ""}d.created_at DESC,d.id DESC LIMIT $2`,
            [kind, bound(limit) + 1, ...(chosen.length ? [chosen] : [])],
          )
        ).rows.map((row) => ({
          documentId: row.id,
          kind: row.kind,
          title: row.title,
          ownerId: row.owner_id,
          headRevisionId: row.head_revision_id,
          publicationId: row.publication_id,
          revisionId: row.publication_revision_id ?? row.head_revision_id,
          slot: row.slot ?? null,
          designArea: row.design_area === true,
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
       * The as-approved records of publications `publicationIds`, all four tables in one
       * statement: a Map from publication id to `{ template?, design?, theme?, package? }`,
       * each `{ documentId, publicationId, name, version, pinned }` (story_publication_templates,
       * document_publication_designs, content_theme_publications and, DG-547,
       * content_package_publications).
       */
      async approvedRecords(publicationIds) {
        const list = ids(publicationIds);
        const out = new Map();
        if (!list.length) return out;
        const rows = (
          await tx.query(
            "SELECT 'template' AS link,publication_id,template_document_id AS document_id,template_publication_id AS record_id,template_name AS name,template_version AS version,pinned FROM story_publication_templates WHERE publication_id = ANY($1::uuid[]) UNION ALL SELECT 'design',publication_id,design_document_id,design_publication_id,design_name,design_version,pinned FROM document_publication_designs WHERE publication_id = ANY($1::uuid[]) UNION ALL SELECT 'theme',publication_id,theme_document_id,theme_publication_id,theme_name,theme_version,pinned FROM content_theme_publications WHERE publication_id = ANY($1::uuid[])" +
              ((await packaged())
                ? " UNION ALL SELECT 'package',publication_id,package_document_id,package_publication_id,name,version,pinned FROM content_package_publications WHERE publication_id = ANY($1::uuid[])"
                : ""),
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
       * whose document is live and lies where a default counts, `countingDefaults`):
       * `{ theme, "story-template", "document-design" }`, each a document id or null.
       */
      async defaults(tenantId) {
        const primed = PRIMED.get(tx);
        if (primed && primed.tenantId !== null && primed.tenantId === tenantId)
          return { ...primed.defaults };
        const out = {
          theme: null,
          "story-template": null,
          "document-design": null,
        };
        for (const row of (await tx.query(DEFAULTS_SQL("$1"), [uuid(tenantId)]))
          .rows)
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
            DEFAULTS_SQL("$1", "f.kind,f.document_id,d.publication_id"),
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
       * none, so a default an administrator chose, or one whose document was deleted or moved out
       * of the Design area, is never replaced by the seed. A Set of kinds.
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
       * DG-682: the default kinds the tenant has rows for, none of which counts
       * (`countingDefaults`): the seed leaves such a kind alone and no default applies.
       */
      async defaultKindsWithoutEffect(tenantId) {
        return (
          await tx.query(
            `${WITH_DESIGN_AREA} SELECT DISTINCT r.kind FROM design_defaults r WHERE r.tenant_id=$1 AND r.kind NOT IN (SELECT f.kind FROM ${countingDefaults()} WHERE f.tenant_id=$1) ORDER BY r.kind`,
            [uuid(tenantId)],
          )
        ).rows.map((row) => row.kind);
      },
      /**
       * DG-323: writes the tenant's first default of `kind` (chosen by `actorId` in `requestId`)
       * unless that kind already has a row: the first of `documentIds` that is live and lies where
       * a default counts (`whereDefaultsCount`, DG-682), so the seed never records a default that
       * does not apply. The kind's check and insert are serialized by an advisory lock until the
       * transaction ends, so two processes seeding at once write one row. Returns the document id
       * written, or null: the kind has a row, or none of `documentIds` counts.
       */
      async insertFirstDefault({
        tenantId,
        kind,
        documentIds,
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
          `${WITH_DESIGN_AREA} INSERT INTO design_defaults(id,tenant_id,kind,document_id,actor_id,request_id) SELECT gen_random_uuid(),$1::uuid,$2::text,d.id,$4::uuid,$5::text FROM documents d WHERE d.id=ANY($3::uuid[]) AND d.kind=$2 AND d.deleted_at IS NULL AND ${whereDefaultsCount("$1")} AND NOT EXISTS (SELECT 1 FROM design_defaults WHERE tenant_id=$1 AND kind=$2) ORDER BY array_position($3::uuid[],d.id) LIMIT 1 RETURNING document_id`,
          [uuid(tenantId), kind, ids(documentIds), uuid(actorId), requestId],
        );
        return result.rows[0]?.document_id ?? null;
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
            `${WITH_DESIGN_AREA}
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
       * `actorId` in `requestId`), which makes it the current default (the caller chose a live
       * design in the Design area). Serialized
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
       * DG-572 C6a: what an operator restore of the backup's design defaults needs to know,
       * after taking every kind's default lock (as `insertDefault` does): which of the backup's
       * choices (`choiceIds`) are here already; of the documents they name (`documentIds`), the
       * kind of each and whether it is `live` where a default counts (`whereDefaultsCount`);
       * and per kind the current default (`countingDefaults`) and the newest row a person chose,
       * which is any row the release's first-default seed did not write (`seedAction`, its audit
       * action). That last one is read from every row, whether its design counts now or not: a
       * choice made here after the backup's is still a choice. `folderIds` are where the restore
       * will put designs: `designFolders` answers those that lie in the Design area. A design the
       * restore writes has no starter delivery here, so it counts nowhere else.
       */
      async defaultsHere({
        tenantId,
        choiceIds,
        documentIds,
        folderIds = [],
        seedAction,
        lock = false,
      }) {
        uuid(tenantId);
        if (typeof seedAction !== "string" || !seedAction)
          throw new StoreError("invalid-input");
        if (lock) {
          tx.write();
          for (const kind of DESIGN_RECORD_KINDS)
            await tx.query(
              `SELECT pg_advisory_xact_lock(${DESIGN_NAME_LOCK_CLASS}, hashtext($1))`,
              [`default:${kind}`],
            );
        }
        const here = (
          await tx.query(
            "SELECT id FROM design_defaults WHERE tenant_id=$1 AND id=ANY($2::uuid[])",
            [tenantId, ids(choiceIds)],
          )
        ).rows;
        const documents = (
          await tx.query(
            // Only this tenant's documents: a choice never names another tenant's design.
            `${WITH_DESIGN_AREA} SELECT d.id,d.kind,(d.deleted_at IS NULL AND ${whereDefaultsCount("$2")}) AS live FROM documents d JOIN subjects s ON s.id=d.owner_id AND s.tenant_id=$2 WHERE d.id=ANY($1::uuid[])`,
            [ids(documentIds), tenantId],
          )
        ).rows;
        const designFolders = folderIds.length
          ? (
              await tx.query(
                `${WITH_DESIGN_AREA} SELECT id FROM area WHERE id=ANY($1::uuid[])`,
                [ids(folderIds)],
              )
            ).rows
          : [];
        const current = (
          await tx.query(
            DEFAULTS_SQL("$1", "f.kind,f.id,f.document_id,f.created_at"),
            [tenantId],
          )
        ).rows;
        const chosen = (
          await tx.query(
            "SELECT DISTINCT ON (f.kind) f.kind,f.id,f.created_at FROM design_defaults f WHERE f.tenant_id=$1 AND NOT EXISTS (SELECT 1 FROM audit a WHERE a.request_id=f.request_id AND a.action=$2) ORDER BY f.kind,f.created_at DESC,f.id DESC",
            [tenantId, seedAction],
          )
        ).rows;
        return {
          ids: new Set(here.map((r) => r.id)),
          documents: new Map(
            documents.map((r) => [r.id, { kind: r.kind, live: r.live }]),
          ),
          designFolders: new Set(designFolders.map((r) => r.id)),
          current: new Map(
            current.map((r) => [
              r.kind,
              {
                id: r.id,
                documentId: r.document_id,
                createdAt: iso(r.created_at),
              },
            ]),
          ),
          chosen: new Map(
            chosen.map((r) => [
              r.kind,
              { id: r.id, createdAt: iso(r.created_at) },
            ]),
          ),
        };
      },
      /**
       * DG-572 C6a: one of a backup's design default choices, under its own id and the time it
       * was made; the caller holds the kind's lock (`defaultsHere` with `lock`). A choice that is
       * here already is left as it is. Returns whether it was written.
       */
      async restoreDefault({
        id,
        tenantId,
        kind,
        documentId,
        actorId,
        requestId,
        createdAt,
      }) {
        if (
          !DESIGN_RECORD_KINDS.includes(kind) ||
          typeof requestId !== "string" ||
          !requestId ||
          requestId.length > 200 ||
          !Number.isFinite(Date.parse(createdAt))
        )
          throw new StoreError("invalid-input");
        tx.write();
        const result = await tx.query(
          "INSERT INTO design_defaults(id,tenant_id,kind,document_id,actor_id,request_id,created_at) VALUES($1,$2,$3,$4,$5,$6,$7) ON CONFLICT (id) DO NOTHING",
          [
            uuid(id),
            uuid(tenantId),
            kind,
            uuid(documentId),
            uuid(actorId),
            requestId,
            new Date(createdAt),
          ],
        );
        return result.rowCount === 1;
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
       * DG-611: the current publications of the live document designs outside the Design area's
       * Document designs section (a folder design system's designs, where they lie): `[{
       * publicationId, text }]`, for the caller to keep only those its reader may read and parse
       * the names from. One statement; more than `limit` is `capacity-exceeded`, never a cut.
       */
      async folderDocumentDesignTexts({ limit = 200 } = {}) {
        const rows = (
          await tx.query(
            "SELECT d.publication_id,convert_from(r.source_bytes,'UTF8') AS text FROM documents d JOIN folders f ON f.id=d.folder_id AND f.slot IS DISTINCT FROM 'design-documents' JOIN publications p ON p.id=d.publication_id JOIN revisions r ON r.id=p.revision_id WHERE d.kind='document-design' AND d.deleted_at IS NULL ORDER BY d.created_at,d.id LIMIT $1",
            [bound(limit) + 1],
          )
        ).rows;
        if (rows.length > limit) throw new StoreError("capacity-exceeded");
        return rows.map((row) => ({
          publicationId: row.publication_id,
          text: row.text,
        }));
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
       * The texts of the live designs of `kind` (heads and current publications) that may hold the
       * name `name`. Conservative candidates only; the caller parses each manifest to compare identities.
       * A valid ASCII design id occurs literally unless YAML escapes encode it. Include any
       * backslash-bearing source as well, so quoted keys, flow mappings and escaped scalars
       * cannot bypass uniqueness. Keep the bounded lookup fail-closed on excess candidates.
       */
      async designNameTexts(kind, name, { limit = 200 } = {}) {
        if (
          !["document-design", "story-template"].includes(kind) ||
          typeof name !== "string" ||
          !/^[a-z][a-z0-9-]{0,63}$/.test(name)
        )
          throw new StoreError("invalid-input");
        const rows = (
          await tx.query(
            `SELECT text FROM (
               SELECT convert_from(r.source_bytes,'UTF8') AS text FROM documents d JOIN revisions r ON r.id=d.head_revision_id WHERE d.kind=$3 AND d.deleted_at IS NULL
               UNION
               SELECT convert_from(r.source_bytes,'UTF8') FROM documents d JOIN publications p ON p.id=d.publication_id JOIN revisions r ON r.id=p.revision_id WHERE d.kind=$3 AND d.deleted_at IS NULL
             ) t WHERE strpos(text, $1) > 0 OR strpos(text, chr(92)) > 0 LIMIT $2`,
            [name, bound(limit) + 1, kind],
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
      /**
       * DG-547: every publication of a live theme package document, oldest first, at most
       * `limit` (one more tells the caller the bound was reached), in one statement with its
       * exact text and the member publications it froze (design_package_members):
       * `{ publicationId, number, documentId, revisionId, createdAt, current, text, members:
       * [{ memberDocumentId, memberPublicationId, kind, name, version, changed }] }`. With
       * `texts` false `text` is null: a caller that caches the immutable texts reads only the
       * ones it lacks (`revisionTexts`; design-packages.mjs `loadPackageEntries`).
       */
      async packagePublications({ limit, texts = true }) {
        bound(limit);
        if (!(await packaged())) return [];
        const primed = PRIMED.get(tx);
        if (texts !== true && primed?.limit === limit)
          return primed.packages.map((row) => ({ ...row }));
        return (
          await tx.query(
            `SELECT p.id AS publication_id,p.number,p.document_id,p.revision_id,p.created_at,(d.publication_id=p.id) AS current,CASE WHEN $2::boolean THEN convert_from(r.source_bytes,'UTF8') END AS text,${PACKAGE_MEMBERS_JSON} AS members FROM publications p JOIN documents d ON d.id=p.document_id JOIN revisions r ON r.id=p.revision_id WHERE d.kind='design-package' AND d.deleted_at IS NULL ORDER BY p.created_at,p.id LIMIT $1`,
            [bound(limit) + 1, texts === true],
          )
        ).rows.map(PACKAGE_PUBLICATION_ROW);
      },
      /**
       * DG-547: the designs the package publications among `publicationIds` froze:
       * `[{ publicationId, documentId, memberPublicationId, kind, name, version, changed }]`.
       */
      async packageReleaseMembers(publicationIds) {
        const list = ids(publicationIds);
        if (!(await packaged())) return [];
        return (
          await tx.query(
            "SELECT publication_id,member_document_id,member_publication_id,kind,name,version,changed FROM design_package_members WHERE publication_id = ANY($1::uuid[]) ORDER BY publication_id,kind,name",
            [list],
          )
        ).rows.map((row) => ({
          publicationId: row.publication_id,
          documentId: row.member_document_id,
          memberPublicationId: row.member_publication_id,
          kind: row.kind,
          name: row.name,
          version: row.version,
          changed: row.changed === true,
        }));
      },
      /**
       * DG-547: the first package publication that held each design publication among
       * `publicationIds`, with its text: `[{ memberPublicationId, documentId, publicationId,
       * text }]`.
       */
      async firstPackageReleases(publicationIds) {
        const list = ids(publicationIds);
        if (!(await packaged())) return [];
        return (
          await tx.query(
            "SELECT DISTINCT ON (m.member_publication_id) m.member_publication_id,m.package_document_id,m.publication_id,convert_from(r.source_bytes,'UTF8') AS text FROM design_package_members m JOIN publications p ON p.id=m.publication_id JOIN revisions r ON r.id=p.revision_id WHERE m.member_publication_id = ANY($1::uuid[]) ORDER BY m.member_publication_id,p.created_at,p.number",
            [list],
          )
        ).rows.map((row) => ({
          memberPublicationId: row.member_publication_id,
          documentId: row.package_document_id,
          publicationId: row.publication_id,
          text: row.text,
        }));
      },
      /**
       * DG-547: the package memberships of member documents `documentIds` (all of them when
       * omitted, at most `MAX_DESIGN_BATCH`; more is refused as `capacity-exceeded`): a Map
       * from member document id to `{ packageDocumentId, kind, name }`.
       */
      async packageMemberships(documentIds = null) {
        const out = new Map();
        if (documentIds !== null) ids(documentIds);
        if (!(await packaged())) return out;
        const rows =
          documentIds === null
            ? (
                await tx.query(
                  "SELECT member_document_id,package_document_id,kind,name FROM design_package_memberships ORDER BY joined_at,member_document_id LIMIT $1",
                  [MAX_DESIGN_BATCH + 1],
                )
              ).rows
            : ids(documentIds).length
              ? (
                  await tx.query(
                    "SELECT member_document_id,package_document_id,kind,name FROM design_package_memberships WHERE member_document_id = ANY($1::uuid[])",
                    [ids(documentIds)],
                  )
                ).rows
              : [];
        if (rows.length > MAX_DESIGN_BATCH)
          throw new StoreError("capacity-exceeded");
        for (const row of rows)
          out.set(row.member_document_id, {
            packageDocumentId: row.package_document_id,
            kind: row.kind,
            name: row.name,
          });
        return out;
      },
      /**
       * DG-547: records that member documents belong to package `packageDocumentId`
       * (`rows`: `[{ memberDocumentId, kind, name }]`), in one statement. A member already in a
       * package keeps its first membership (the primary key; append-only).
       */
      async insertPackageMemberships({ tenantId, packageDocumentId, rows }) {
        if (!Array.isArray(rows) || rows.length > MAX_DESIGN_BATCH)
          throw new StoreError("invalid-input");
        if (!rows.length) return;
        tx.write();
        await tx.query(
          "INSERT INTO design_package_memberships(member_document_id,tenant_id,package_document_id,kind,name) SELECT r.member_document_id,$1::uuid,$2::uuid,r.kind,r.name FROM unnest($3::uuid[],$4::text[],$5::text[]) AS r(member_document_id,kind,name) ON CONFLICT (member_document_id) DO NOTHING",
          [
            uuid(tenantId),
            uuid(packageDocumentId),
            rows.map((row) => uuid(row.memberDocumentId)),
            rows.map((row) => row.kind),
            rows.map((row) => row.name),
          ],
        );
      },
      /**
       * DG-547: the member publications package publication `publicationId` froze
       * (design_package_members), in one statement. Only in the publication's own
       * transaction: the seal trigger refuses any later write.
       */
      async insertPackageMembers({ publicationId, packageDocumentId, rows }) {
        if (!Array.isArray(rows) || rows.length > MAX_DESIGN_BATCH)
          throw new StoreError("invalid-input");
        if (!rows.length) return;
        tx.write();
        await tx.query(
          "INSERT INTO design_package_members(publication_id,package_document_id,member_document_id,member_publication_id,kind,name,version,changed) SELECT $1::uuid,$2::uuid,r.member_document_id,r.member_publication_id,r.kind,r.name,r.version,r.changed FROM unnest($3::uuid[],$4::uuid[],$5::text[],$6::text[],$7::text[],$8::boolean[]) AS r(member_document_id,member_publication_id,kind,name,version,changed)",
          [
            uuid(publicationId),
            uuid(packageDocumentId),
            rows.map((row) => uuid(row.memberDocumentId)),
            rows.map((row) => uuid(row.memberPublicationId)),
            rows.map((row) => row.kind),
            rows.map((row) => row.name),
            rows.map((row) => row.version),
            rows.map((row) => row.changed === true),
          ],
        );
      },
      /**
       * DG-547: records the package version publication `publicationId` (content or a design)
       * resolved at approval (content_package_publications), sealed like `recordTheme`.
       */
      async recordPackage({
        publicationId,
        documentId,
        packageDocumentId,
        packagePublicationId,
        name,
        version,
        pinned,
      }) {
        tx.write();
        await tx.query(
          "INSERT INTO content_package_publications(publication_id,document_id,package_document_id,package_publication_id,name,version,pinned) VALUES($1,$2,$3,$4,$5,$6,$7)",
          [
            uuid(publicationId),
            uuid(documentId),
            uuid(packageDocumentId),
            uuid(packagePublicationId),
            name,
            version,
            pinned === true,
          ],
        );
      },
      /**
       * DG-547: whether the theme package backfill (design-package-backfill.mjs) has work: a
       * live published theme, story design or document design is in no package while some live
       * theme is published (a design with no theme to join waits for one), or its current
       * publication is not the one its package's current version froze (an orphan; a package
       * not yet published counts too). A member an approved package proposal removed is no
       * orphan: that proposal's snapshot holds its current publication as the expected one.
       * One statement.
       */
      async packagesWaiting() {
        if (!(await packaged())) return false;
        return (
          (
            await tx.query(
              "SELECT EXISTS (SELECT 1 FROM documents d LEFT JOIN design_package_memberships m ON m.member_document_id=d.id WHERE d.kind = ANY($1::text[]) AND d.deleted_at IS NULL AND d.publication_id IS NOT NULL AND CASE WHEN m.member_document_id IS NULL THEN EXISTS (SELECT 1 FROM documents t WHERE t.kind='theme' AND t.deleted_at IS NULL AND t.publication_id IS NOT NULL) ELSE NOT EXISTS (SELECT 1 FROM documents pd JOIN design_package_members pm ON pm.publication_id=pd.publication_id AND pm.member_document_id=d.id AND pm.member_publication_id=d.publication_id WHERE pd.id=m.package_document_id AND pd.deleted_at IS NULL) AND NOT EXISTS (SELECT 1 FROM design_package_proposal_members s JOIN proposals p ON p.id=s.proposal_id WHERE s.member_document_id=d.id AND s.expected_publication_id=d.publication_id AND p.target_document_id=m.package_document_id AND p.status='approved') END) AS waiting",
              [DESIGN_RECORD_KINDS],
            )
          ).rows[0]?.waiting === true
        );
      },
      /**
       * DG-547: records that member draft `memberDraftId` (a private draft of member document
       * `memberDocumentId`) belongs to package draft `packageDraftId`, in the transaction that
       * creates the member draft. One draft per member and package draft (the primary key).
       */
      async insertPackageDraftMember({
        packageDraftId,
        memberDocumentId,
        memberDraftId,
      }) {
        tx.write();
        await tx.query(
          "INSERT INTO design_package_draft_members(package_draft_document_id,member_document_id,member_draft_document_id) VALUES($1,$2,$3)",
          [uuid(packageDraftId), uuid(memberDocumentId), uuid(memberDraftId)],
        );
      },
      /**
       * DG-629 (migration 169): records, in the transaction that creates them, the publication
       * each copied design draft was taken from: `rows` `[{ documentId, sourcePublicationId }]`,
       * in one statement. Written once per draft; an older schema has no table and records none.
       */
      async insertCopySources(rows) {
        if (!Array.isArray(rows) || rows.length > MAX_DESIGN_BATCH)
          throw new StoreError("invalid-input");
        if (rows.length === 0) return;
        tx.write();
        if (!(await historySchema(tx)).designCopySources) return;
        await tx.query(
          "INSERT INTO design_copy_sources(document_id,source_publication_id) SELECT * FROM unnest($1::uuid[],$2::uuid[])",
          [
            rows.map((row) => uuid(row.documentId)),
            rows.map((row) => uuid(row.sourcePublicationId)),
          ],
        );
      },
      /**
       * DG-629: the recorded source of each of `documentIds` that is a copied design draft, as a
       * Map of document id to source publication id. With `published: true` a document also
       * answers the source of the draft it was published from (its `published_as`), so a copy
       * of a copied design finds the first source. Empty on an older schema.
       */
      async copySources(documentIds, { published = false } = {}) {
        const wanted = ids(documentIds);
        if (wanted.length === 0) return new Map();
        if (!(await historySchema(tx)).designCopySources) return new Map();
        const rows = (
          await tx.query(
            published
              ? "SELECT DISTINCT ON (k.id) k.id AS document_id,s.source_publication_id FROM unnest($1::uuid[]) AS k(id) JOIN documents x ON x.id=k.id OR x.published_as=k.id JOIN design_copy_sources s ON s.document_id=x.id ORDER BY k.id,s.created_at,s.document_id"
              : "SELECT s.document_id,s.source_publication_id FROM design_copy_sources s WHERE s.document_id=ANY($1::uuid[])",
            [wanted],
          )
        ).rows;
        return new Map(
          rows.map((row) => [row.document_id, row.source_publication_id]),
        );
      },
      /**
       * DG-547: the member drafts of package draft `packageDraftId`, by member document id:
       * `[{ memberDocumentId, memberDraftId, kind, headRevisionId, basePublicationId, live }]`
       * (`basePublicationId` the member publication its head is based on; `live` false: the draft
       * is in the Trash). At most one row per package member. DG-548: a design that does not exist
       * yet is its own member document (both ids the draft's), with a null `basePublicationId`.
       * DG-611: so is a design of a design system in a folder, edited where it lies; once it is
       * published, a head saved before its first publication is based on that publication.
       */
      async packageDraftMembers(packageDraftId) {
        uuid(packageDraftId);
        if (!(await packaged())) return [];
        return (
          await tx.query(
            "SELECT m.member_document_id,m.member_draft_document_id,d.kind,d.head_revision_id,(d.deleted_at IS NULL) AS live,COALESCE(r.review_base_publication_id,CASE WHEN m.member_draft_document_id=m.member_document_id THEN d.publication_id END) AS review_base_publication_id FROM design_package_draft_members m JOIN documents d ON d.id=m.member_draft_document_id LEFT JOIN revisions r ON r.id=d.head_revision_id WHERE m.package_draft_document_id=$1 ORDER BY m.member_document_id LIMIT $2",
            [packageDraftId, MAX_DESIGN_BATCH],
          )
        ).rows.map((row) => ({
          memberDocumentId: row.member_document_id,
          memberDraftId: row.member_draft_document_id,
          kind: row.kind,
          headRevisionId: row.head_revision_id,
          basePublicationId: row.review_base_publication_id,
          live: row.live === true,
        }));
      },
      /**
       * DG-547: `ownerId`'s live private drafts of package `packageDocumentId` whose head is based
       * on package publication `basePublicationId`, newest first: their document ids. A draft
       * based on an earlier package version (one approved since, or overtaken) is not listed.
       */
      async packageDraftsOf({ packageDocumentId, ownerId, basePublicationId }) {
        return (
          await tx.query(
            "SELECT d.id FROM documents d JOIN copy_origins o ON o.document_id=d.id JOIN revisions r ON r.id=d.head_revision_id WHERE d.kind='design-package' AND d.visibility='private' AND d.deleted_at IS NULL AND d.owner_id=$1 AND o.source_document_id=$2 AND r.review_base_publication_id=$3 ORDER BY d.created_at DESC,d.id DESC LIMIT $4",
            [
              uuid(ownerId),
              uuid(packageDocumentId),
              uuid(basePublicationId),
              MAX_DESIGN_BATCH,
            ],
          )
        ).rows.map((row) => row.id);
      },
      /**
       * DG-547: the member snapshot of package proposal `proposalId`, in its submit's transaction
       * (`rows`: `[{ memberDocumentId, submittedDocumentId, submittedRevisionId,
       * expectedPublicationId }]`), in one statement. DG-548: a design the package publishes for the
       * first time has no expected publication, and its draft's id in both document columns.
       */
      async insertProposalMembers({ proposalId, rows }) {
        if (!Array.isArray(rows) || rows.length > MAX_DESIGN_BATCH)
          throw new StoreError("invalid-input");
        if (!rows.length) return;
        tx.write();
        await tx.query(
          "INSERT INTO design_package_proposal_members(proposal_id,member_document_id,submitted_document_id,submitted_revision_id,expected_publication_id) SELECT $1::uuid,r.member_document_id,r.submitted_document_id,r.submitted_revision_id,r.expected_publication_id FROM unnest($2::uuid[],$3::uuid[],$4::uuid[],$5::uuid[]) AS r(member_document_id,submitted_document_id,submitted_revision_id,expected_publication_id)",
          [
            uuid(proposalId),
            rows.map((row) => uuid(row.memberDocumentId)),
            rows.map((row) => uuid(row.submittedDocumentId)),
            rows.map((row) => uuid(row.submittedRevisionId)),
            rows.map((row) =>
              row.expectedPublicationId === null
                ? null
                : uuid(row.expectedPublicationId),
            ),
          ],
        );
      },
      /**
       * DG-547: the member snapshot of package proposal `proposalId`, by member document id, each
       * with the `kind` of its submitted document.
       */
      async proposalMembers(proposalId) {
        uuid(proposalId);
        if (!(await packaged())) return [];
        return (
          await tx.query(
            "SELECT m.member_document_id,m.submitted_document_id,m.submitted_revision_id,m.expected_publication_id,d.kind FROM design_package_proposal_members m JOIN documents d ON d.id=m.submitted_document_id WHERE m.proposal_id=$1 ORDER BY m.member_document_id LIMIT $2",
            [proposalId, MAX_DESIGN_BATCH],
          )
        ).rows.map((row) => ({
          memberDocumentId: row.member_document_id,
          kind: row.kind,
          submittedDocumentId: row.submitted_document_id,
          submittedRevisionId: row.submitted_revision_id,
          expectedPublicationId: row.expected_publication_id,
        }));
      },
      /**
       * DG-547: whether package revision `submittedRevisionId` is in an open proposal, and every
       * such proposal's member snapshot differs from `rows` (as `insertProposalMembers`): the
       * package text is the same, but what it proposes is not.
       */
      async proposedWithOtherMembers({
        submittedDocumentId,
        submittedRevisionId,
        rows,
      }) {
        uuid(submittedDocumentId);
        uuid(submittedRevisionId);
        if (!(await packaged())) return false;
        const open = (
          await tx.query(
            "SELECT p.id,ARRAY(SELECT s.member_document_id::text||':'||s.submitted_revision_id::text FROM design_package_proposal_members s WHERE s.proposal_id=p.id ORDER BY 1 LIMIT $3) AS members FROM proposals p WHERE p.submitted_document_id=$1 AND p.submitted_revision_id=$2 AND p.status='submitted' LIMIT 100",
            [
              uuid(submittedDocumentId),
              uuid(submittedRevisionId),
              MAX_DESIGN_BATCH,
            ],
          )
        ).rows;
        const wanted = rows
          .map((row) => `${row.memberDocumentId}:${row.submittedRevisionId}`)
          .sort()
          .join();
        return (
          open.length > 0 &&
          open.every((p) => [...p.members].sort().join() !== wanted)
        );
      },
      /**
       * DG-547: the package and the package draft of proposal `proposalId`, `{ packageDocumentId,
       * packageDraftId }`, or null when it proposes no theme package. Read without a lock, so an
       * approval knows to take `lockPackages` before any document.
       */
      async packageProposal(proposalId) {
        const row = (
          await tx.query(
            "SELECT p.target_document_id,p.submitted_document_id FROM proposals p JOIN documents d ON d.id=p.submitted_document_id WHERE p.id=$1 AND d.kind='design-package'",
            [uuid(proposalId)],
          )
        ).rows[0];
        return row
          ? {
              packageDocumentId: row.target_document_id,
              packageDraftId: row.submitted_document_id,
            }
          : null;
      },
      /** DG-547: the package draft member draft `memberDraftId` belongs to, or null. */
      async packageDraftOf(memberDraftId) {
        uuid(memberDraftId);
        if (!(await packaged())) return null;
        return (
          (
            await tx.query(
              "SELECT package_draft_document_id FROM design_package_draft_members WHERE member_draft_document_id=$1",
              [uuid(memberDraftId)],
            )
          ).rows[0]?.package_draft_document_id ?? null
        );
      },
      /**
       * DG-547: the live member documents of package `packageDocumentId` (every membership, a
       * member the current version no longer names included), by document id:
       * `[{ memberDocumentId, kind, name, folderId, publicationId }]`.
       */
      async packageMemberDocuments(packageDocumentId) {
        uuid(packageDocumentId);
        if (!(await packaged())) return [];
        return (
          await tx.query(
            "SELECT d.id,d.kind,m.name,d.folder_id,d.publication_id FROM design_package_memberships m JOIN documents d ON d.id=m.member_document_id WHERE m.package_document_id=$1 AND d.deleted_at IS NULL ORDER BY d.id LIMIT $2",
            [packageDocumentId, MAX_DESIGN_BATCH],
          )
        ).rows.map((row) => ({
          memberDocumentId: row.id,
          kind: row.kind,
          name: row.name,
          folderId: row.folder_id,
          publicationId: row.publication_id,
        }));
      },
      /**
       * DG-547: serializes everything that writes a theme package of the tenant (the backfill,
       * the server's package versions, a package approval), until the transaction ends (an
       * advisory lock of class `DESIGN_NAME_LOCK_CLASS` on `design-package:<tenant>`).
       *
       * Lock order: `lockPackages` comes BEFORE any document row lock, in every transaction that
       * needs both. Then the package and its members are locked in document-id order. A
       * transaction that locked documents first and reached this lock afterwards could deadlock
       * with one that holds it and waits for those documents. Taking it again in the same
       * transaction is free, so a later step may ask for it once more.
       */
      async lockPackages(tenantId) {
        await tx.query(
          `SELECT pg_advisory_xact_lock(${DESIGN_NAME_LOCK_CLASS}, hashtext($1))`,
          [`design-package:${uuid(tenantId)}`],
        );
      },
    },
  };
}
