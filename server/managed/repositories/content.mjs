import {
  storedHash,
  sourceAuthority,
  normalizeAuthority,
  withoutBatchColumns,
} from "./catalog.mjs";
import { randomUUID } from "node:crypto";
import {
  exactBytes,
  hashBytes,
  row,
  requireRow,
  precondition,
  historySchema,
  insertDocumentRow,
} from "./common.mjs";
import { StoreError } from "../store-errors.mjs";
import { assetKind } from "../asset-kinds.mjs";
import {
  HAS_CHART_TABLE_SQL,
  OWNED_CHART_IDS_SQL,
  OWNED_IDS_SQL,
  OWNED_TABLE_IDS_SQL,
  inLibrarySql,
  requireOpenParent,
} from "../owned-charts.mjs";
import {
  retiredWhiteboardIds,
  reusedWhiteboardIdProblems,
  whiteboardIdSets,
} from "../whiteboard-ids.mjs";
import {
  refuseFormSource,
  refuseUnprovenTable,
} from "../form-source-check.mjs";
import { placementIndex } from "../whiteboard-placement-index.mjs";
import {
  addedColumnKeys,
  reusedKeyProblems,
  columnsChanged,
  REQUEST_WAITING,
} from "../table-keys.mjs";
import { documentBoardScopes } from "../document-board-scopes.mjs";
import { changedDefaults, DESIGN_RECORD_KINDS } from "./design-records.mjs";

import { requireUuid } from "../facts.mjs";
import { runAfterRevision, runBeforeRevision } from "../revision-hooks.mjs";
// DG-245: also registers the search.text revision hook.
import { indexPublication, refreshHeadTitle } from "../search-text.mjs";

/** DG-339: the document kinds a tenant design default can name (design_defaults.kind). */
const DEFAULT_KINDS = new Set(DESIGN_RECORD_KINDS);
/** DG-212: the ways a revision can be made (`revisions.revision_kind`). */
const REVISION_KINDS = new Set([
  "edit",
  "autosave",
  "restore",
  "import",
  "mcp",
]);
// The columns `dependencies.list` and `dependencies.listMany` read (DG-160).
export const DEPENDENCY_COLUMNS =
  "reference,kind,document_id,dependency_revision_id AS revision_id,content_hash,hash_meaning,source_publication_id,source_target_document_id";
/**
 * DG-523: the most UTF-8 bytes of a stored title the mutation header
 * materializes. Atlas writes titles of at most 512 characters (2048 bytes),
 * but a database can hold an older, longer one (a legacy title); its document
 * must still save, rename, propose and move to the Trash. Only the title's
 * bound is widened, to a fixed ceiling, so the header stays bounded (DG-342);
 * a title past it is still refused (`read-budget-exceeded`). Nothing writes a
 * new over-long title: a rename caps at 512 characters, and only the stored
 * title's exact echo passes through (`keepsStoredTitle`).
 */
export const HEADER_TITLE_BYTES = 65536;
/**
 * DG-342: the document read of `contentRepositories` in one statement: the
 * title and descriptor sizes (`batch_*_bytes`), and,
 * only when they are within bounds, the row with its lineage and its
 * descriptor (`batch_c_*`; `batch_found` marks the row). Locking takes the
 * document row only.
 */
const documentQuery = (lock) =>
  `SELECT z.*,x.* FROM documents d LEFT JOIN copy_origins o ON o.document_id=d.id LEFT JOIN catalog_source_descriptors c ON c.document_id=d.id CROSS JOIN LATERAL (SELECT octet_length(d.title)::bigint AS batch_title_bytes,octet_length(c.format)::bigint AS batch_format_bytes,octet_length(c.vendor)::bigint AS batch_vendor_bytes) z LEFT JOIN LATERAL (SELECT true AS batch_found,d.*,CASE WHEN o.document_id IS NULL THEN NULL ELSE jsonb_build_object('sourceDocumentId',o.source_document_id,'sourcePublicationId',o.source_publication_id,'sourceRevisionId',o.source_revision_id) END AS lineage,c.format AS batch_c_format,c.role AS batch_c_role,c.vendor AS batch_c_vendor WHERE z.batch_title_bytes<=${HEADER_TITLE_BYTES} AND (c.document_id IS NULL OR (z.batch_format_bytes<=128 AND coalesce(z.batch_vendor_bytes,0)<=64))) x ON true WHERE d.id=$1${lock ? " FOR UPDATE OF d" : ""}`;
export function contentRepositories(tx) {
  async function document(id, lock = false) {
    // Mutation headers must obey the authoring output bounds before materializing
    // legacy unrestricted metadata. Complete source reads belong to readModels.
    // DG-342: one statement reads the bounds, the row (locked when asked) and
    // its catalog descriptor; the row and descriptor come back only within
    // the bounds, so an oversized title or descriptor is never materialized.
    const raw = (await tx.query(documentQuery(lock), [id])).rows[0];
    if (!raw) throw new StoreError("not-found");
    if (
      BigInt(raw.batch_title_bytes) > BigInt(HEADER_TITLE_BYTES) ||
      (raw.batch_format_bytes !== null &&
        (BigInt(raw.batch_format_bytes) > 128n ||
          BigInt(raw.batch_vendor_bytes ?? 0) > 64n))
    )
      throw new StoreError("read-budget-exceeded");
    if (!raw.batch_found) throw new StoreError("not-found");
    const descriptor =
      raw.batch_format_bytes === null
        ? null
        : {
            format: raw.batch_c_format,
            role: raw.batch_c_role,
            vendor: raw.batch_c_vendor,
          };
    const value = row(withoutBatchColumns(raw));
    value.catalogSource = descriptor;
    return value;
  }
  async function revision(id) {
    const value = requireRow(
      (await tx.query("SELECT * FROM revisions WHERE id=$1", [id])).rows[0],
    );
    // DG-533: a whiteboard's ever-seen IDs stay inside the store (`revisions.whiteboardIds`).
    delete value.whiteboardIds;
    // DG-537: and so do its placements (the reference index reads them).
    delete value.whiteboardPlacements;
    // DG-540: and a document's board scopes (the reference index reads them).
    delete value.boardScopes;
    value.catalogSource = await tx.catalogs.descriptor(value.documentId);
    value.manifest = await tx.catalogs.manifest(id);
    value.manifestVersion = value.manifest.version;
    value.catalogSnapshots = value.manifest.catalogSnapshots;
    value.lineage = (await document(value.documentId)).lineage;
    value.dependencies = await tx.dependencies.list(id);
    value.assetIds = (
      await tx.query(
        "SELECT asset_id FROM revision_assets WHERE revision_id=$1 ORDER BY asset_id",
        [id],
      )
    ).rows.map((v) => v.asset_id);
    return value;
  }
  /**
   * DG-533 invariant 2: refuses `text` when it gives a new thing an ID the whiteboard chain
   * ending at `revisionId` retired (that revision's stored ever-seen set less the IDs its own
   * text declares), as a save refuses it: `invalid-content` with the dialect's `reused-id`
   * words. One revision row is read (`chain`, when given, is that row already read); a
   * revision without a stored set retires nothing. `returned` (DG-534): the retired IDs the
   * save has proved it brings back for the same thing (content-services.mjs).
   */
  async function refuseRetiredWhiteboardIds(
    revisionId,
    text,
    chain = null,
    returned = [],
  ) {
    const end = chain ?? (await whiteboardChain(revisionId));
    const problems = reusedWhiteboardIdProblems(
      text,
      retiredWhiteboardIds(end.ids, end.text).filter(
        (id) => !returned.includes(id),
      ),
    );
    if (problems.length) {
      const error = new StoreError("invalid-content");
      error.storyProblems = problems;
      throw error;
    }
  }
  /** DG-533: one whiteboard revision's ever-seen set (`ids`, or null) and text, one row read. */
  async function whiteboardChain(revisionId) {
    requireUuid(revisionId);
    const row = requireRow(
      (
        await tx.query(
          "SELECT source_bytes,whiteboard_ids FROM revisions WHERE id=$1",
          [revisionId],
        )
      ).rows[0],
    );
    return {
      ids: row.whiteboardIds ?? null,
      text: Buffer.from(row.sourceBytes).toString("utf8"),
    };
  }
  async function storedWhiteboardIds(revisionId) {
    requireUuid(revisionId);
    const result = await tx.query(
      "SELECT whiteboard_ids FROM revisions WHERE id=$1",
      [revisionId],
    );
    return requireRow(result.rows[0]).whiteboardIds ?? null;
  }
  /** DG-588: refuses `text` when it changes the columns a waiting request, its own or its workbook's, shows. */
  async function refuseColumnsWhileWaiting(doc, parentRevisionId, text) {
    requireUuid(parentRevisionId);
    const { rows } = await tx.query(
      `SELECT r.source_bytes FROM revisions r
        WHERE r.id=$1 AND EXISTS (SELECT 1 FROM proposals p
                                   WHERE p.submitted_document_id=ANY($2::uuid[]) AND p.status='submitted')`,
      [
        parentRevisionId,
        [doc.id, ...(doc.parentDocumentId ? [doc.parentDocumentId] : [])],
      ],
    );
    if (
      !rows.length ||
      !columnsChanged(
        Buffer.from(requireRow(rows[0]).sourceBytes).toString("utf8"),
        text,
      )
    )
      return;
    const error = new StoreError("invalid-content");
    error.storyProblems = [REQUEST_WAITING];
    throw error;
  }
  /**
   * DG-585 (left open by DG-584): refuses `text`, a new revision of table `doc` after
   * `parentRevisionId`, when it adds a column key an earlier revision had: the cells of a
   * removed column stay in the row store and would come back under it (table-keys.mjs).
   * The earlier revisions are the table's own and, along its copy lineage, its source's up
   * to the revision the copy was made from (whose cells a copy with rows took). Read only
   * when the save adds a key, and only the revisions whose bytes hold one of the added keys.
   */
  async function refuseRemovedTableKeys(doc, parentRevisionId, text) {
    requireUuid(parentRevisionId);
    const parent = requireRow(
      (
        await tx.query("SELECT source_bytes FROM revisions WHERE id=$1", [
          parentRevisionId,
        ])
      ).rows[0],
    );
    const added = addedColumnKeys(
      Buffer.from(parent.sourceBytes).toString("utf8"),
      text,
    );
    if (!added.length) return;
    const { rows } = await tx.query(
      `WITH RECURSIVE line(document_id, upto, depth) AS (
         SELECT $1::uuid, NULL::timestamptz, 0
         UNION ALL
         SELECT c.source_document_id,
                LEAST(l.upto, (SELECT r.created_at FROM revisions r WHERE r.id=c.source_revision_id)),
                l.depth + 1
           FROM line l JOIN copy_origins c ON c.document_id=l.document_id
          WHERE l.depth < 32
       )
       SELECT r.source_bytes AS bytes FROM revisions r JOIN line l ON r.document_id=l.document_id
        WHERE (l.upto IS NULL OR r.created_at<=l.upto)
          AND EXISTS (SELECT 1 FROM unnest($2::text[]) k WHERE position(convert_to(k,'UTF8') IN r.source_bytes)>0)`,
      [doc.id, added],
    );
    const problems = reusedKeyProblems(
      text,
      added,
      rows.map((r) => Buffer.from(r.bytes).toString("utf8")),
    );
    if (problems.length) {
      const error = new StoreError("invalid-content");
      error.storyProblems = problems;
      throw error;
    }
  }
  /** DG-534: what each whiteboard revision this transaction wrote leaves retired. */
  const writtenRetiredIds = new Map();
  async function insertRevision(
    doc,
    input,
    { id = randomUUID(), parentRevisionId = null, audit = null } = {},
  ) {
    const bytes = exactBytes(input.sourceBytes);
    // DG-212: how the revision was made; the service decides, default edit.
    const revisionKind = input.kind ?? "edit";
    if (input.pinsFromRevisionId != null) requireUuid(input.pinsFromRevisionId);
    // DG-165 with DG-315: the `ws/` ids the text was rewritten by
    // (public-copies.mjs `publicRevision`), for the blocks it files.
    const pinsRefIds = input.pinsRefIds ?? null;
    if (pinsRefIds !== null) {
      if (
        input.pinsFromRevisionId == null ||
        typeof pinsRefIds !== "object" ||
        Array.isArray(pinsRefIds)
      )
        throw new StoreError("invalid-input");
      for (const [from, to] of Object.entries(pinsRefIds)) {
        requireUuid(from);
        requireUuid(to);
      }
    }
    if (
      !REVISION_KINDS.has(revisionKind) ||
      typeof input.valid !== "boolean" ||
      (!input.valid && doc.visibility === "shared")
    )
      throw new StoreError("invalid-input");
    // A copy is reviewed against its source; a document published into a
    // folder (DG-128) against the document its approval created.
    // DG-572: a restore names it where the link to that document follows later in the
    // transaction (the database compares the two at the commit); trusted callers only.
    if (input.reviewTargetId !== undefined) requireUuid(input.reviewTargetId);
    const targetId =
      input.reviewTargetId ??
      doc.lineage?.sourceDocumentId ??
      doc.publishedAs ??
      doc.id;
    let base = input.reviewBasePublicationId;
    // DG-181: a document a folder publication copied to Public keeps its
    // Personal folder as the draft of that copy, which every later folder
    // publication republishes. Each save is reviewed against the copy's
    // current publication, so a single-document proposal after a
    // republication is not stale from the start.
    const folderBase =
      base === undefined && parentRevisionId && doc.publishedAs
        ? await folderPublishedBase(doc)
        : null;
    if (folderBase !== null) base = folderBase;
    else if (base === undefined && parentRevisionId) {
      const parent = await revision(parentRevisionId);
      base =
        parent.reviewTargetId === targetId
          ? parent.reviewBasePublicationId
          : await publishedAsBase(doc);
    } else if (base === undefined)
      base = doc.lineage?.sourcePublicationId ?? null;
    const hookEvent = {
      documentId: doc.id,
      kind: doc.kind,
      visibility: doc.visibility,
      title: doc.title,
      actorId: input.actorId,
      parentRevisionId,
      restoredFromRevisionId: input.restoredFromRevisionId ?? null,
      // DG-165: the reviewed or published revision this one is built from,
      // whose block pins it takes (block-pins.mjs); trusted callers only.
      pinsFromRevisionId: input.pinsFromRevisionId ?? null,
      pinsRefIds: pinsRefIds && Object.freeze({ ...pinsRefIds }),
      sourceBytes: bytes,
      revisionKind,
      // DG-414: the actor and request of the write's own audit, for the
      // audit rows a hook writes (block-pins.mjs: the blocks it files).
      audit:
        audit &&
        Object.freeze({
          actorId: audit.actorId,
          requestId: audit.requestId,
        }),
    };
    await runBeforeRevision(tx, hookEvent);
    // A schema before migration 042 has no `revision_kind`: the kind is
    // validated above and not stored.
    const { revisionKind: kindColumn } = await historySchema(tx);
    // DG-533: a whiteboard's revision stores every ID the board has ever declared, its
    // parent's set and its own (migration 130), whichever service writes it (a create, a
    // save, a restore, a proposal's approval), so the set never shrinks along the chain. The
    // kind exists only from migration 130, which adds the column.
    const board = assetKind(doc.kind)?.format === "whiteboard";
    // A copy's first revision (DG-533 invariant 2) starts from its source revision's set, so
    // the copy's own saves refuse an ID the source's chain retired before the copy was made.
    const chainRevisionId =
      parentRevisionId ?? doc.lineage?.sourceRevisionId ?? null;
    const chain =
      board && chainRevisionId ? await whiteboardChain(chainRevisionId) : null;
    // DG-533 invariant 2: no revision but a restore gives a new thing an ID the chain retired,
    // whichever service writes it (a save's inspection refuses first; an approval's
    // `publishDocumentProposal` before it publishes), with a save's code and words.
    if (
      board &&
      parentRevisionId &&
      revisionKind !== "restore" &&
      input.restoredFromRevisionId == null
    )
      await refuseRetiredWhiteboardIds(
        parentRevisionId,
        bytes.toString("utf8"),
        chain,
        // DG-534: proved by the save's inspection; trusted callers only.
        input.returnedWhiteboardIds ?? [],
      );
    // DG-585: no revision but a restore brings a removed table column's key back, whichever
    // service writes it (a save, MCP define, diagram_write, an approval).
    if (
      assetKind(doc.kind)?.format === "table" &&
      parentRevisionId &&
      revisionKind !== "restore" &&
      input.restoredFromRevisionId == null
    )
      await refuseRemovedTableKeys(
        doc,
        parentRevisionId,
        bytes.toString("utf8"),
      );
    // DG-590: no form is stored whose text is not one, or that hides who answered.
    refuseFormSource(doc.kind, bytes.toString("utf8"));
    // DG-590: nor one that points at a table its writer did not prove the right to.
    refuseUnprovenTable(
      doc.kind,
      bytes.toString("utf8"),
      input.formTableId ?? null,
    );
    // DG-588: approval publishes the columns that were sent, a restore's too.
    if (assetKind(doc.kind)?.format === "table" && parentRevisionId)
      await refuseColumnsWhileWaiting(
        doc,
        parentRevisionId,
        bytes.toString("utf8"),
      );
    const boardIds = board
      ? whiteboardIdSets(chain?.ids ?? null, bytes.toString("utf8"))
      : null;
    const whiteboardIds = boardIds?.everSeen ?? null;
    if (boardIds) writtenRetiredIds.set(id, boardIds.retired);
    // DG-537: its placements too, from which the reference index derives the
    // board's edges at this transaction's commit (migration 135).
    const placements = board
      ? JSON.stringify(placementIndex(bytes.toString("utf8")))
      : null;
    // DG-540: a Markdown document's scoped `::whiteboard` figures, from which
    // the reference index derives part edges for the boards the revision pins
    // (migration 146). Written only when there is one, so a database before
    // 146 never sees the column for a document that shows no board part.
    const boardScopes =
      doc.kind === "doc" ? documentBoardScopes(bytes.toString("utf8")) : [];
    const scoped = kindColumn && boardScopes.length > 0;
    await tx.query(
      kindColumn
        ? `INSERT INTO revisions(id,document_id,parent_revision_id,restored_from_revision_id,actor_id,source_bytes,content_hash,schema_version,renderer_version,summary,valid,diagnostics,review_target_id,review_base_publication_id,revision_kind${whiteboardIds ? ",whiteboard_ids,whiteboard_placements" : ""}${scoped ? ",board_scopes" : ""}) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12::jsonb,$13,$14,$15${whiteboardIds ? ",$16::text[],$17::jsonb" : ""}${scoped ? `,$${whiteboardIds ? 18 : 16}::jsonb` : ""})`
        : "INSERT INTO revisions(id,document_id,parent_revision_id,restored_from_revision_id,actor_id,source_bytes,content_hash,schema_version,renderer_version,summary,valid,diagnostics,review_target_id,review_base_publication_id) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12::jsonb,$13,$14)",
      [
        id,
        doc.id,
        parentRevisionId,
        input.restoredFromRevisionId ?? null,
        input.actorId,
        bytes,
        hashBytes(bytes),
        input.schemaVersion,
        input.rendererVersion,
        input.summary ?? "",
        input.valid,
        JSON.stringify(input.diagnostics ?? []),
        targetId,
        base,
        ...(kindColumn ? [revisionKind] : []),
        ...(kindColumn && whiteboardIds ? [whiteboardIds, placements] : []),
        ...(scoped ? [JSON.stringify(boardScopes)] : []),
      ],
    );
    // DG-574: a new document's own charts are created and published once its
    // first revision is there to belong to, and pinned as published.
    const dependencies =
      typeof input.dependencies === "function"
        ? await input.dependencies()
        : (input.dependencies ?? []);
    // A manifest's catalog pins live in its snapshots; its ordinary pins are exact sources
    // (`diagram`, DG-137's `doc` for a document's ::include, DG-145's `image` for a
    // Markdown image naming an Image asset and DG-261's `project` for a ::project).
    if (
      input.manifest &&
      dependencies.some(
        (p) =>
          ![
            "diagram",
            "doc",
            "image",
            "project",
            "story",
            "product",
            // DG-554: a document's ::chart-asset (migration 134).
            "chart",
            // DG-539: a story's whiteboard scene (migration 141).
            "whiteboard",
          ].includes(p.kind),
      )
    )
      throw new StoreError("invalid-input");
    for (const pin of dependencies) await tx.dependencies.add(id, pin);
    // DG-138: a document's override bases, sealed in this same transaction.
    for (const base of input.overrideBases ?? [])
      await tx.overrideBases.add(id, base);
    if (input.manifest) await tx.catalogs.addManifest(id, input.manifest);
    for (const assetId of input.assetIds ?? [])
      await tx.assets.linkRevision(id, assetId);
    await runAfterRevision(tx, { ...hookEvent, revisionId: id });
    return id;
  }
  /**
   * The publication a document published into a folder starts from: number 1
   * of the created document, made by the approval that linked the two.
   */
  async function publishedAsBase(doc) {
    if (!doc.publishedAs) throw new StoreError("invalid-input");
    // DG-574: a chart of a copy has no proposal of its own; it is published
    // with its parent as the linked chart of the original, whose current
    // publication is its base. DG-557: two charts the conversion made are
    // linked before either is published; then there is no base yet.
    if ((doc.parentDocumentId ?? null) !== null)
      return requireRow(
        (
          await tx.query(
            "SELECT publication_id AS id FROM documents WHERE id=$1",
            [doc.publishedAs],
          )
        ).rows[0],
      ).id;
    const viaProposal = (
      await tx.query(
        "SELECT pub.id FROM proposals p JOIN publications pub ON pub.proposal_id=p.id AND pub.document_id=p.created_document_id WHERE p.submitted_document_id=$1 AND p.created_document_id=$2 AND p.status='approved'",
        [doc.id, doc.publishedAs],
      )
    ).rows[0];
    if (viaProposal) return viaProposal.id;
    // DG-181: the copy is created and published by a folder publication's
    // own internal proposal, so the query above finds nothing.
    return requireRow(await folderPublishedBase(doc, true)).id;
  }
  /**
   * DG-181: the current publication of the Public copy a folder
   * publication made of `doc` (the link `published_as` names), or null when
   * a folder proposal made the link instead. A schema before migration 037
   * has no folder publications.
   */
  let folderPublications;
  async function folderPublishedBase(doc, row = false) {
    folderPublications ??= (await historySchema(tx)).folderPublicationItems;
    const found = folderPublications
      ? (
          await tx.query(
            "SELECT d.publication_id AS id FROM folder_publication_items i JOIN folder_publications f ON f.id=i.folder_publication_id AND (f.status='approved' OR (f.status IN ('publishing','stopped') AND i.position<f.published_count)) JOIN documents d ON d.id=i.public_document_id WHERE i.source_document_id=$1 AND i.public_document_id=$2 AND i.action='create' AND d.publication_id IS NOT NULL LIMIT 1",
            [doc.id, doc.publishedAs],
          )
        ).rows[0]
      : undefined;
    return row ? found : (found?.id ?? null);
  }
  /**
   * DG-587: the tables of `id` that are in the Trash on their own follow its
   * folder and owner, so that they can still come back.
   */
  async function trashedAloneFollow({ id, trashedAlone }, audit) {
    // Before migration 173 there is no such column, and no such table.
    if (trashedAlone === undefined) return;
    const { rows } = await tx.query(
      "UPDATE documents d SET folder_id=p.folder_id,owner_id=p.owner_id,version=d.version+1 FROM documents p WHERE p.id=$1 AND d.parent_document_id=p.id AND d.trashed_alone RETURNING d.id",
      [id],
    );
    // Every changed document is recorded, as the charts and tables that move along are.
    for (const followed of rows)
      await audited(await document(followed.id), audit);
  }
  /**
   * DG-591: gives `toId` the download switch that counts for `fromId` now, the
   * one of the topmost document above it, in the Trash or not; the two may be
   * the same. Called before `fromId` changes its parent, so that no "off" is
   * lost. No row means on, so nothing is written when both already say the same.
   * Answers the value written, or null; the command's audit row names it.
   */
  async function carrySwitch(fromId, toId) {
    const { rows } = await tx.query(
      `WITH RECURSIVE up AS (
         SELECT id, parent_document_id FROM documents WHERE id=$1::uuid
         UNION
         SELECT d.id, d.parent_document_id FROM up JOIN documents d ON d.id=up.parent_document_id)
       INSERT INTO asset_access (document_id,tenant_id,version,download_allowed)
       SELECT t.id,s.tenant_id,2,COALESCE(a.download_allowed,true)
         FROM up LEFT JOIN asset_access a ON a.document_id=up.id
         JOIN documents t ON t.id=$2::uuid JOIN subjects s ON s.id=t.owner_id
         LEFT JOIN asset_access own ON own.document_id=t.id
        WHERE up.parent_document_id IS NULL
          AND COALESCE(a.download_allowed,true) <> COALESCE(own.download_allowed,true)
       ON CONFLICT (document_id) DO UPDATE SET download_allowed=excluded.download_allowed, version=asset_access.version+1, updated_at=clock_timestamp()
       RETURNING download_allowed`,
      [fromId, toId],
    );
    return rows[0]?.download_allowed ?? null;
  }
  /** `audit`, naming the switch `carrySwitch` wrote, if it wrote one. */
  const withSwitch = (audit, downloadAllowed) =>
    downloadAllowed === null
      ? audit
      : { ...audit, details: { ...audit.details, downloadAllowed } };
  /**
   * DG-339 carry-over: trashing a design document that is a default,
   * restoring one that becomes the default again, or moving a former default
   * back into the Design area (DG-682) changes the tenant's design state
   * without a new design_defaults row: the default is the newest row of its
   * kind whose document is live and lies in the Design area, or is the
   * release story design awaiting its move there (`changedDefaults` reads
   * that one definition; moving that one in changes no default). `change`
   * is `trashed`, `restored` or `moved`. Called after the change:
   * one statement compares the default of each kind and tenant that ever
   * named one of `documentIds` before and after it, and a changed default
   * that is a document tells the readers of that document's publication
   * (`design.changed`, the same notice setting a default writes), once per
   * document and transaction. When no default is left (the built-in design
   * applies) there is no document to name and no notice goes out.
   */
  const designNotices = new Set();
  async function announceDefaultChange(documentIds, { change, requestId }) {
    for (const { was, now } of await changedDefaults(tx, documentIds, {
      change,
    })) {
      if (now === null || now === was || designNotices.has(now)) continue;
      designNotices.add(now);
      tx.outbox.enqueue({ type: "design.changed", resourceId: now, requestId });
    }
  }
  async function audited(doc, audit) {
    if (!audit || !audit.actorId || !audit.action || !audit.requestId)
      throw new StoreError("invalid-input");
    await tx.audit.append({
      ...audit,
      resourceId: doc.id,
      resourceVersion: doc.version,
    });
    tx.outbox.enqueue({
      type: "document.changed",
      resourceId: doc.id,
      requestId: audit.requestId,
    });
    return doc;
  }
  async function createWithRevision({
    id: givenId,
    folderId,
    ownerId,
    title,
    kind,
    visibility,
    origin = null,
    // DG-574: the document, story or whiteboard a chart belongs to. Written
    // here or never (migration 136); the caller holds the parent's row.
    parentDocumentId = null,
    // DG-587: a table's place among its parent's tables; null puts it last.
    position = null,
    catalogSource = null,
    // DG-572: only an operator restore passes the date its backup recorded.
    createdAt = null,
    // DG-593: only code that gives a chart its own table says so; never a request.
    chartTable = false,
    revision: input,
    audit,
  }) {
    tx.write();
    // A folder publication (DG-181) allocates its Public copies' ids up front:
    // their documents' `ws/<id>` references name each other before any exists.
    if (givenId !== undefined) requireUuid(givenId);
    const id = givenId ?? randomUUID();
    // DG-572: so does an operator restore of documents that name each other: each pins the
    // other's first revision before it is written.
    if (input?.id !== undefined) requireUuid(input.id);
    const revisionId = input?.id ?? randomUUID();
    if (origin && visibility !== "private")
      throw new StoreError("invalid-input");
    if (parentDocumentId !== null) requireUuid(parentDocumentId);
    if (parentDocumentId !== null && kind === "table") {
      const { rows } = await tx.query(
        "SELECT kind FROM documents WHERE id=$1",
        [parentDocumentId],
      );
      requireOpenParent(rows[0]?.kind, kind, { chartTable });
    }
    await insertDocumentRow(tx, {
      id,
      folderId,
      ownerId,
      title,
      kind,
      visibility,
      headRevisionId: revisionId,
      parentDocumentId,
      position,
      createdAt,
    });
    if (origin)
      await tx.query(
        "INSERT INTO copy_origins(document_id,source_document_id,source_publication_id,source_revision_id) VALUES($1,$2,$3,$4)",
        [
          id,
          origin.sourceDocumentId,
          origin.sourcePublicationId,
          origin.sourceRevisionId,
        ],
      );
    if ((assetKind(kind)?.catalog === true) !== (catalogSource !== null))
      throw new StoreError("invalid-input");
    if (catalogSource) await tx.catalogs.attachDescriptor(id, catalogSource);
    const doc = await document(id);
    await insertRevision(doc, input, { id: revisionId, audit });
    return audited(doc, audit);
  }
  return {
    documents: {
      createWithRevision,
      create: createWithRevision,
      /**
       * DG-572: the newest version of a document whose row and earlier versions an operator
       * restore has just written (restore-history.mjs), on top of `parentRevisionId`, or the
       * first when there is none. The row already names `revision.id` as its head.
       */
      async addRestoredHead({
        documentId,
        revision: input,
        parentRevisionId,
        audit,
      }) {
        tx.write();
        const doc = await document(documentId, true);
        if (doc.headRevisionId !== input.id)
          throw new StoreError("precondition-failed");
        await insertRevision(doc, input, {
          id: input.id,
          parentRevisionId,
          audit,
        });
        return audited(doc, audit);
      },
      /**
       * DG-572: the same for a document whose newest version is one of those it already had:
       * nothing is added, and what follows every version (the blocks it shows, the search
       * text, what it changed) follows this one.
       */
      async keepRestoredHead({ documentId, audit }) {
        tx.write();
        const doc = await document(documentId, true);
        const head = await revision(doc.headRevisionId);
        await runAfterRevision(tx, {
          documentId,
          kind: doc.kind,
          visibility: doc.visibility,
          title: doc.title,
          actorId: head.actorId,
          parentRevisionId: head.parentRevisionId,
          restoredFromRevisionId: null,
          pinsFromRevisionId: null,
          pinsRefIds: null,
          sourceBytes: head.sourceBytes,
          revisionKind: head.revisionKind,
          audit: Object.freeze({
            actorId: audit.actorId,
            requestId: audit.requestId,
          }),
          revisionId: head.id,
        });
        return audited(doc, audit);
      },
      get: document,
      /**
       * Owner decision 2026-11-04: the live shared originals below the
       * Public root whose head is not their publication (never published,
       * or saved since), catalog entries and owned charts (DG-574: published
       * only with their parent) aside, as `[{ id, kind, pins }]`
       * (`pins`: the documents the head names), the products and projects
       * last (their defaults and files publish first). Null while a starter content run is in progress: its
       * starters are drafts until the run approves them itself. Only a run
       * that holds a live lease counts (GitHub #25): a released or lapsed
       * run keeps the state 'running' until someone resumes it, and its
       * drafts must not hold every other Public save back for good.
       */
      async unpublishedPublic() {
        const running = await tx.query(
          "SELECT 1 FROM starter_content WHERE state='running' AND run_token IS NOT NULL AND lease_expires_at>clock_timestamp() LIMIT 1",
        );
        if (running.rows.length) return null;
        const { rows } = await tx.query(
          `WITH RECURSIVE down AS (SELECT id,0 AS depth FROM folders WHERE slot='public-root' UNION ALL SELECT f.id,down.depth+1 FROM folders f JOIN down ON f.parent_id=down.id WHERE down.depth<256)
           SELECT d.id,d.kind,COALESCE((SELECT array_agg(DISTINCT rd.document_id) FROM revision_dependencies rd WHERE rd.revision_id=d.head_revision_id),'{}') AS pins FROM down JOIN documents d ON d.folder_id=down.id
             LEFT JOIN publications p ON p.id=d.publication_id
            WHERE d.deleted_at IS NULL AND d.visibility='shared'
              AND d.kind<>'catalog-entry' AND d.published_as IS NULL
              AND ${inLibrarySql("d")}
              AND (p.id IS NULL OR p.revision_id<>d.head_revision_id)
            ORDER BY CASE d.kind WHEN 'product' THEN 1 WHEN 'project' THEN 2 ELSE 0 END, d.created_at, d.id
            LIMIT 10001`,
        );
        if (rows.length > 10000) throw new StoreError("read-budget-exceeded");
        return rows.map((r) => ({ id: r.id, kind: r.kind, pins: r.pins }));
      },
      async lockIds(ids) {
        tx.write();
        if (
          !Array.isArray(ids) ||
          ids.length > 10000 ||
          new Set(ids).size !== ids.length
        )
          throw new StoreError("invalid-input");
        ids.forEach(requireUuid);
        const ordered = [...ids].sort(),
          locked = [];
        for (const id of ordered) {
          const record = (
            await tx.query("SELECT id FROM documents WHERE id=$1 FOR UPDATE", [
              id,
            ])
          ).rows[0];
          if (!record) throw new StoreError("not-found");
          locked.push(record.id);
        }
        return locked;
      },
      /**
       * DG-157: holds one document row FOR SHARE until the transaction
       * ends. Media writes on the same document take it together and never
       * wait on each other, while a save, rename or trash (FOR UPDATE or an
       * UPDATE of the row) waits for them, and they for it, so the head a
       * Media write reads stays the head until it commits. An unknown id is
       * `not-found`.
       */
      async lockShared(id) {
        tx.write();
        requireUuid(id);
        const record = (
          await tx.query("SELECT id FROM documents WHERE id=$1 FOR SHARE", [id])
        ).rows[0];
        if (!record) throw new StoreError("not-found");
        return record.id;
      },
      async advancePublication({
        documentId,
        expectedVersion,
        expectedPublicationId,
        publicationId,
        audit,
      }) {
        [documentId, publicationId].forEach(requireUuid);
        if (!audit?.actorId || !audit?.action || !audit?.requestId)
          throw new StoreError("invalid-input");
        tx.write();
        const updated = (
          await tx.query(
            "UPDATE documents SET publication_id=$4,version=version+1 WHERE id=$1 AND version=$2 AND publication_id IS NOT DISTINCT FROM $3::uuid RETURNING id,version",
            [documentId, expectedVersion, expectedPublicationId, publicationId],
          )
        ).rows[0];
        if (!updated) throw new StoreError("precondition-failed");
        const value = row(updated);
        // DG-245: the search index follows the current publication.
        await indexPublication(tx, documentId, publicationId);
        await tx.audit.append({
          ...audit,
          resourceId: value.id,
          resourceVersion: value.version,
        });
        // publication.insert owns the single publication.created event.
        return value;
      },
      publishedAsBase,
      /**
       * Links a document to the document a folder proposal's approval created
       * from it (DG-128). Written once; the database refuses any other write.
       */
      async linkPublishedAs({ id, expectedVersion, publishedAs, audit }) {
        [id, publishedAs].forEach(requireUuid);
        tx.write();
        const updated = (
          await tx.query(
            "UPDATE documents SET published_as=$3,version=version+1 WHERE id=$1 AND version=$2 AND published_as IS NULL RETURNING id,version",
            [id, expectedVersion, publishedAs],
          )
        ).rows[0];
        if (!updated) throw new StoreError("precondition-failed");
        return audited(row(updated), audit);
      },
      async lockMany(ids) {
        tx.write();
        const ordered = [...new Set(ids)].sort();
        const result = [];
        for (const id of ordered) result.push(await document(id, true));
        return result;
      },
      /** DG-574: the IDs of the charts that belong to document `id`, in order. */
      async ownedChartIds(id) {
        requireUuid(id);
        return (await tx.query(OWNED_CHART_IDS_SQL, [id])).rows.map(
          (r) => r.id,
        );
      },
      /** DG-587: the IDs of everything that belongs to document `id`, in lock order. */
      async ownedIds(id) {
        requireUuid(id);
        return (await tx.query(OWNED_IDS_SQL, [id])).rows.map((r) => r.id);
      },
      /** DG-593: whether `id`, or a chart that belongs to it, has a live table of the chart's own. */
      async hasChartTable(id) {
        requireUuid(id);
        return (await tx.query(HAS_CHART_TABLE_SQL, [id])).rows.length > 0;
      },
      /** DG-587: the live tables of parent `id` in their order: a workbook's tabs. */
      async ownedTables(id) {
        requireUuid(id);
        return (
          await tx.query(
            "SELECT id,title,head_revision_id,version,position FROM documents WHERE parent_document_id=$1 AND kind='table' AND deleted_at IS NULL ORDER BY position NULLS LAST,id",
            [id],
          )
        ).rows.map(row);
      },
      /** DG-557: the IDs of the tables of `id` and of its charts, those in the Trash too. */
      async ownedTableIds(id) {
        requireUuid(id);
        return (await tx.query(OWNED_TABLE_IDS_SQL, [id])).rows.map(
          (r) => r.id,
        );
      },
      /**
       * DG-587: the newest templates of `ownerId` outside the Trash: workbooks whose text
       * holds its tables itself (`tables:`), `[{ id, title, headRevisionId }]`.
       */
      async ownTemplates({ ownerId, limit }) {
        requireUuid(ownerId);
        return (
          await tx.query(
            "SELECT d.id,d.title,d.head_revision_id FROM documents d JOIN revisions r ON r.id=d.head_revision_id WHERE d.owner_id=$1 AND d.kind='workbook' AND d.visibility='shared' AND d.deleted_at IS NULL AND position(convert_to(E'\\ntables:','UTF8') IN r.source_bytes)>0 ORDER BY d.updated_at DESC,d.id LIMIT $2",
            [ownerId, limit],
          )
        ).rows.map(row);
      },
      /** DG-587: sets the order of the tables of parent `parentId` to `ids`, all of them. */
      async orderOwnedTables({ parentId, ids, audit }) {
        tx.write();
        requireUuid(parentId);
        const { rows } = await tx.query(
          "UPDATE documents d SET position=o.n-1,version=version+1 FROM unnest($2::uuid[]) WITH ORDINALITY o(id,n) WHERE d.id=o.id AND d.parent_document_id=$1 AND d.position IS DISTINCT FROM o.n-1 RETURNING d.id",
          [parentId, ids],
        );
        for (const { id } of rows) await audited(await document(id), audit);
      },
      /**
       * DG-587: a table of the library enters workbook `parentId`, which this same
       * transaction made (migration 173 refuses any other).
       */
      async enterWorkbook({ id, parentId, position, expectedVersion, audit }) {
        tx.policyWrite();
        requireUuid(parentId);
        const d = await document(id, true);
        precondition(d, expectedVersion);
        if (d.deletedAt !== null || (d.parentDocumentId ?? null) !== null)
          throw new StoreError("not-found");
        await tx.query(
          "UPDATE documents SET parent_document_id=$2,position=$3,version=version+1 WHERE id=$1",
          [id, parentId, position],
        );
        return audited(await document(id), audit);
      },
      /**
       * DG-587: whether document `id` is published, or suggested for it, by
       * itself; a workbook made around it could not take that over.
       */
      async reviewedAlone(id) {
        requireUuid(id);
        const { rows } = await tx.query(
          `SELECT 1 FROM documents WHERE id=$1 AND (publication_id IS NOT NULL OR published_as IS NOT NULL)
           UNION ALL SELECT 1 FROM proposals WHERE (target_document_id=$1 OR submitted_document_id=$1) AND status IN ('submitted','changes-requested') LIMIT 1`,
          [id],
        );
        return rows.length > 0;
      },
      /**
       * DG-587: the sharing of `fromId` itself becomes that of `toId`, the
       * workbook made around it. The grants keep their ids, which is what a
       * shared item's place in a person's own arrangement names (065).
       */
      async carryGrants({ fromId, toId, tenantId }) {
        tx.policyWrite();
        [fromId, toId, tenantId].forEach(requireUuid);
        const { rows } = await tx.query(
          "DELETE FROM asset_grants WHERE document_id=$1 RETURNING id,tenant_id,principal_type,object_id,role",
          [fromId],
        );
        if (!rows.length) return;
        // The same ids: a person's placement of it names the grant it rests on.
        for (const g of rows)
          await tx.query(
            "INSERT INTO asset_grants (id,document_id,tenant_id,principal_type,object_id,role) VALUES ($1,$2,$3,$4,$5,$6)",
            [g.id, toId, g.tenant_id, g.principal_type, g.object_id, g.role],
          );
        await tx.query(
          "INSERT INTO asset_access (document_id,tenant_id,version) SELECT id,$2,2 FROM unnest($1::uuid[]) id ON CONFLICT (document_id) DO UPDATE SET version=asset_access.version+1, updated_at=clock_timestamp()",
          [[fromId, toId], tenantId],
        );
      },
      /**
       * DG-591: `carrySwitch` for a table entering the workbook made around
       * it (before it does), and for a new document in Public. A document
       * leaving its parent takes the switch along by itself. Answers the
       * value written, for the caller's audit row, or null.
       */
      async carryDownloadSwitch({ fromId, toId }) {
        tx.write();
        [fromId, toId].forEach(requireUuid);
        return carrySwitch(fromId, toId);
      },
      /**
       * DG-574: whether a published chart and the chart it came from are kept
       * together: `id` names the one it is published as, or a live shared
       * chart names `id` so. A private copy's chart does not count: it is
       * delivered to `id` wherever that is.
       */
      async publishedInPair(id) {
        requireUuid(id);
        const { rows } = await tx.query(
          "SELECT 1 FROM documents WHERE (id=$1 AND published_as IS NOT NULL) OR (published_as=$1 AND visibility='shared' AND deleted_at IS NULL) LIMIT 1",
          [id],
        );
        return rows.length > 0;
      },
      /**
       * DG-574: an owned chart becomes a chart of the library, in the folder
       * its parent is in. What its parent's own sharing allowed ends with it.
       */
      async leaveParent({ id, expectedVersion, audit }) {
        tx.policyWrite();
        const d = await document(id, true);
        precondition(d, expectedVersion);
        if (d.deletedAt !== null || (d.parentDocumentId ?? null) === null)
          throw new StoreError("not-found");
        // DG-593: the chart would lose its data, so its table does not leave it.
        if (d.kind === "table") {
          const parent = await document(d.parentDocumentId);
          if (parent.kind === "chart")
            throw Object.assign(new StoreError("owned-by-parent"), {
              kind: d.kind,
              parentKind: parent.kind,
              parentTitle: parent.title,
            });
        }
        const carried = await carrySwitch(id, id);
        await tx.query(
          "UPDATE documents SET parent_document_id=NULL,position=NULL,version=version+1 WHERE id=$1",
          [id],
        );
        return audited(await document(id), withSwitch(audit, carried));
      },
      async setSharedOwner({ id, expectedVersion, ownerId, tenantId, audit }) {
        tx.policyWrite();
        const d = await document(id, true);
        precondition(d, expectedVersion);
        const owner = await tx.subjects.get(ownerId),
          prior = await tx.subjects.get(d.ownerId);
        if (
          d.visibility !== "shared" ||
          d.deletedAt !== null ||
          owner.tenantId !== tenantId ||
          prior.tenantId !== tenantId
        )
          throw new StoreError("invalid-input");
        await tx.query(
          "UPDATE documents SET owner_id=$2,version=version+1 WHERE id=$1",
          [id, ownerId],
        );
        await trashedAloneFollow(d, audit);
        return audited(await document(id), audit);
      },
      /**
       * Live documents directly in `folderId` as `{id, kind}`, ordered by
       * id, at most `limit` (DG-127: a Personal root sorted by kind).
       */
      async liveInFolder(folderId, { limit }) {
        requireUuid(folderId);
        if (!Number.isInteger(limit) || limit < 1 || limit > 10000)
          throw new StoreError("invalid-input");
        return (
          await tx.query(
            "SELECT id,kind FROM documents WHERE folder_id=$1 AND deleted_at IS NULL ORDER BY id LIMIT $2",
            [folderId, limit],
          )
        ).rows;
      },
      async move({ id, expectedVersion, folderId, audit }) {
        tx.policyWrite();
        const d = await document(id, true);
        precondition(d, expectedVersion);
        if (d.deletedAt !== null) throw new StoreError("not-found");
        await tx.query(
          "UPDATE documents SET folder_id=$2,version=version+1 WHERE id=$1",
          [id, folderId],
        );
        await trashedAloneFollow(d, audit);
        return audited(await document(id), audit);
      },
      /**
       * DG-682: the designs `documentIds` came into the Design area in this
       * transaction, alone or in a moved folder: tells the readers of each
       * design that is a default again (`announceDefaultChange`). One
       * statement, however many there are.
       */
      async enteredDesignArea({ documentIds, requestId }) {
        await announceDefaultChange(documentIds, {
          change: "moved",
          requestId,
        });
      },
      /**
       * Moves a live document to the Trash. `withFolderId` (GitHub #16)
       * names the Trash entry of the folder it goes with: such a document
       * is restored with that folder, never as its own entry. `alone`
       * (DG-587): an owned table goes, and its parent stays.
       */
      async softDelete({
        id,
        expectedVersion,
        audit,
        withFolderId = null,
        alone = false,
      }) {
        tx.policyWrite();
        const d = await document(id, true);
        precondition(d, expectedVersion);
        if (d.deletedAt !== null) throw new StoreError("not-found");
        // A live document's `deleted_with_folder_id` is always null (the
        // document_trash_folder check), so a document deleted on its own
        // leaves the column alone, as it did before migration 073.
        if (alone)
          await tx.query(
            "UPDATE documents SET deleted_at=clock_timestamp(),trashed_alone=true,version=version+1 WHERE id=$1",
            [id],
          );
        else if (withFolderId === null)
          await tx.query(
            "UPDATE documents SET deleted_at=clock_timestamp(),version=version+1 WHERE id=$1",
            [id],
          );
        else
          await tx.query(
            "UPDATE documents SET deleted_at=clock_timestamp(),deleted_with_folder_id=$2,version=version+1 WHERE id=$1",
            [id, withFolderId],
          );
        const deleted = await audited(await document(id), audit);
        if (DEFAULT_KINDS.has(deleted.kind))
          await announceDefaultChange([deleted.id], {
            change: "trashed",
            requestId: audit.requestId,
          });
        return deleted;
      },
      async restoreDeleted({ id, expectedVersion, audit }) {
        tx.policyWrite();
        const d = await document(id, true);
        precondition(d, expectedVersion);
        if (d.deletedAt === null) throw new StoreError("not-found");
        // DG-593: the table of a chart that was trashed alone comes back as a
        // table of the library; the chart may have another one by now.
        const leaves =
          d.trashedAlone === true &&
          (await document(d.parentDocumentId)).kind === "chart";
        const carried = leaves ? await carrySwitch(id, id) : null;
        await tx.query(
          `UPDATE documents SET deleted_at=NULL,deleted_with_folder_id=NULL,${d.trashedAlone === true ? "trashed_alone=false," : ""}${leaves ? "parent_document_id=NULL,position=NULL," : ""}version=version+1 WHERE id=$1`,
          [id],
        );
        // As a chart's table it had no sharing of its own; a grant found on it
        // counted nothing and must not start to count now.
        if (leaves) {
          const { rows } = await tx.query(
            "DELETE FROM asset_grants WHERE document_id=$1 RETURNING tenant_id",
            [id],
          );
          if (rows.length)
            await tx.query(
              "INSERT INTO asset_access (document_id,tenant_id,version) VALUES ($1,$2,2) ON CONFLICT (document_id) DO UPDATE SET version=asset_access.version+1, updated_at=clock_timestamp()",
              [id, rows[0].tenant_id],
            );
        }
        const restored = await audited(
          await document(id),
          withSwitch(audit, carried),
        );
        if (DEFAULT_KINDS.has(restored.kind))
          await announceDefaultChange([restored.id], {
            change: "restored",
            requestId: audit.requestId,
          });
        return restored;
      },
      async append({
        documentId,
        expectedHeadRevisionId,
        expectedVersion,
        revision: input,
        audit,
      }) {
        tx.write();
        if (!expectedHeadRevisionId) throw new StoreError("invalid-input");
        // DG-572: an import allocates the id of a document's last version up front: what is
        // imported with it pins that version.
        if (input?.id !== undefined) requireUuid(input.id);
        const doc = await document(documentId, true);
        precondition(doc, expectedVersion, expectedHeadRevisionId);
        const id = await insertRevision(doc, input, {
          id: input?.id,
          parentRevisionId: doc.headRevisionId,
          audit,
        });
        const value = row(
          (
            await tx.query(
              "UPDATE documents SET head_revision_id=$2,version=version+1 WHERE id=$1 RETURNING *",
              [documentId, id],
            )
          ).rows[0],
        );
        return audited({ ...value, lineage: doc.lineage }, audit);
      },
      async rename({ documentId, title, expectedVersion, audit }) {
        tx.write();
        const doc = await document(documentId, true);
        precondition(doc, expectedVersion);
        const value = row(
          (
            await tx.query(
              "UPDATE documents SET title=$2,version=version+1 WHERE id=$1 RETURNING *",
              [documentId, title],
            )
          ).rows[0],
        );
        // DG-245: the search index's head row carries the title.
        await refreshHeadTitle(tx, documentId, value.title);
        return audited({ ...value, lineage: doc.lineage }, audit);
      },
      async history({ documentId, limit = 50, before = null }) {
        if (!Number.isInteger(limit) || limit < 1 || limit > 100)
          throw new StoreError("invalid-input");
        await document(documentId);
        const result = await tx.query(
          "SELECT id FROM revisions WHERE document_id=$1 AND ($2::uuid IS NULL OR (created_at,id)<(SELECT created_at,id FROM revisions WHERE document_id=$1 AND id=$2)) ORDER BY created_at DESC,id DESC LIMIT $3",
          [documentId, before, limit],
        );
        return Promise.all(result.rows.map((v) => revision(v.id)));
      },
    },
    revisions: {
      get: revision,
      /**
       * DG-533: a whiteboard revision's ever-seen IDs (`revisions.whiteboard_ids`, migration
       * 130; whiteboard-ids.mjs), one row read; null for another kind's revision.
       */
      whiteboardIds: storedWhiteboardIds,
      /**
       * DG-534: the IDs whiteboard revision `revisionId` (its text is `text`) no longer declares,
       * for `highestRetiredIds`: as this transaction wrote them, else from the stored set.
       */
      async retiredWhiteboardIds(revisionId, text) {
        return (
          writtenRetiredIds.get(revisionId) ??
          retiredWhiteboardIds(await storedWhiteboardIds(revisionId), text)
        );
      },
      /**
       * DG-534: whether every one of `revisionIds` is a revision of document `documentId`. One
       * answer for an unknown revision and another document's; no text is read.
       */
      async allOf(documentId, revisionIds) {
        requireUuid(documentId);
        revisionIds.forEach((id) => requireUuid(id));
        const { rows } = await tx.query(
          "SELECT id FROM revisions WHERE document_id=$1 AND id=ANY($2::uuid[])",
          [documentId, revisionIds],
        );
        return rows.length === new Set(revisionIds).size;
      },
      refuseRetiredWhiteboardIds: (revisionId, text) =>
        refuseRetiredWhiteboardIds(revisionId, text),
      /**
       * DG-574: the revision of `documentId` that was its last one when
       * proposal `proposalId` was submitted, or null. A whiteboard pins no
       * revision, so this is the state of a chart its author proposed.
       */
      async atProposal(documentId, proposalId) {
        requireUuid(documentId);
        requireUuid(proposalId);
        return (
          (
            await tx.query(
              "SELECT r.id FROM revisions r JOIN proposals p ON p.id=$2 WHERE r.document_id=$1 AND r.created_at<=p.created_at ORDER BY r.created_at DESC,r.id DESC LIMIT 1",
              [documentId, proposalId],
            )
          ).rows[0]?.id ?? null
        );
      },
    },
    dependencies: {
      async add(revisionId, pin) {
        tx.write();
        // DG-261: `project`, a document's ::project pin (migration 048).
        if (
          ![
            "diagram",
            "catalog",
            "doc",
            "image",
            "project",
            "story",
            "product",
            // DG-554: a document's ::chart-asset pin (migration 134).
            "chart",
            // DG-539: a story's whiteboard scene (migration 141).
            "whiteboard",
          ].includes(pin?.kind)
        )
          throw new StoreError("invalid-input");
        const contentHash = storedHash(pin.contentHash);
        const [publicationId, targetDocumentId] = sourceAuthority(
          pin.authority,
        );
        if (
          pin.kind === "catalog" &&
          (await tx.catalogs.manifest(revisionId)).version === 2
        )
          throw new StoreError("invalid-input");
        if (publicationId) {
          const pub = await tx.publications.get(publicationId);
          if (
            pub.documentId !== targetDocumentId ||
            pub.revisionDocumentId !== pin.documentId ||
            pub.revisionId !== pin.revisionId
          )
            throw new StoreError("invalid-input");
        }
        const hashMeaning =
          pin.kind === "catalog" ? "catalog-metadata" : "yaml-bytes";
        // Exact-source pins (diagram, DG-137's doc, DG-145's image, DG-261's project) name the hash of the
        // stored bytes; the database trigger checks the kind of the pinned document as well.
        if (pin.kind !== "catalog") {
          const dependency = requireRow(
            (
              await tx.query(
                "SELECT content_hash FROM revisions WHERE document_id=$1 AND id=$2",
                [pin.documentId, pin.revisionId],
              )
            ).rows[0],
          );
          if (dependency.contentHash !== contentHash)
            throw new StoreError("invalid-input");
        }
        await tx.query(
          "INSERT INTO revision_dependencies(revision_id,reference,kind,document_id,dependency_revision_id,content_hash,hash_meaning,source_publication_id,source_target_document_id) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9)",
          [
            revisionId,
            pin.reference,
            pin.kind,
            pin.documentId,
            pin.revisionId,
            contentHash,
            hashMeaning,
            publicationId,
            targetDocumentId,
          ],
        );
      },
      async list(revisionId) {
        return (
          await tx.query(
            `SELECT ${DEPENDENCY_COLUMNS} FROM revision_dependencies WHERE revision_id=$1 ORDER BY reference`,
            [revisionId],
          )
        ).rows.map((v) => normalizeAuthority(row(v)));
      },
      /** DG-160: `list` of each of these revisions, by revision id. */
      async listMany(revisionIds) {
        const out = new Map(revisionIds.map((id) => [id, []]));
        if (!revisionIds.length) return out;
        for (const v of (
          await tx.query(
            `SELECT revision_id AS batch_revision,${DEPENDENCY_COLUMNS} FROM revision_dependencies WHERE revision_id=ANY($1::uuid[]) ORDER BY revision_id,reference`,
            [revisionIds],
          )
        ).rows)
          out
            .get(v.batch_revision)
            ?.push(normalizeAuthority(row(withoutBatchColumns(v))));
        return out;
      },
    },
    // DG-138: one row per override container of a document revision (migration 026); the
    // table's triggers refuse an insert outside the revision's creation transaction.
    overrideBases: {
      async add(revisionId, base) {
        tx.write();
        if (
          !["diagram", "story", "element"].includes(base?.directive) ||
          typeof base.reference !== "string" ||
          typeof base.fragment !== "string" ||
          !Number.isInteger(base.occurrence) ||
          typeof base.bodyHash !== "string" ||
          (base.sourceHash === null) !== (base.basisRevisionId === null)
        )
          throw new StoreError("invalid-input");
        await tx.query(
          "INSERT INTO revision_override_bases(revision_id,directive,reference,fragment,occurrence,body_hash,source_hash,basis_revision_id) VALUES($1,$2,$3,$4,$5,$6,$7,$8)",
          [
            revisionId,
            base.directive,
            base.reference,
            base.fragment,
            base.occurrence,
            base.bodyHash,
            base.sourceHash,
            base.basisRevisionId,
          ],
        );
      },
      async list(revisionId) {
        return (
          await tx.query(
            "SELECT directive,reference,fragment,occurrence,body_hash,source_hash,basis_revision_id FROM revision_override_bases WHERE revision_id=$1 ORDER BY directive,reference,fragment,occurrence",
            [revisionId],
          )
        ).rows.map((v) => row(v));
      },
      /** The publications of `documentId` whose revision is `revisionId`, newest first (ids). */
      async basisPublications(documentId, revisionId) {
        return (
          await tx.query(
            "SELECT id FROM publications WHERE document_id=$1 AND revision_id=$2 ORDER BY number DESC LIMIT 8",
            [documentId, revisionId],
          )
        ).rows.map((v) => v.id);
      },
    },
  };
}
