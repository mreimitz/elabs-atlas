import { createHash, randomUUID } from "node:crypto";
import { StoreError } from "../store-errors.mjs";
import { requireUuid } from "../facts.mjs";
import {
  BLOCK_KINDS,
  BLOCK_LIMITS,
  isBlockTitle,
  rewriteBlockViewRef,
} from "../block-kinds.mjs";
// DG-165: also registers the blocks.pins revision hook.
import "../block-pins.mjs";

/**
 * Advisory lock class of a document's Blocks (pg_advisory_xact_lock with the
 * document id's hashtext). Classes 742913001 (migrations), 742913002
 * (imports), 742913005 (move previews), 742913010 (API keys) and 742913011
 * (Media) are taken.
 */
export const BLOCK_LOCK_CLASS = 742913012;

/**
 * DG-414: the audit action of a block filed into a document's Blocks by a
 * publication or copy (`adopt`), one row per block it creates, restores or
 * revises there, the block as resource (block-services.mjs
 * BLOCK_AUDIT_ACTIONS.adopt).
 */
export const BLOCK_ADOPT_AUDIT_ACTION = "block.adopt";

/**
 * DG-414: `title` as a filed block's title with the " (n)" suffix of its
 * `n`-th try (none for 1), cut to BLOCK_LIMITS.titleCharacters characters
 * (code points, as isBlockTitle counts them, never UTF-16 units, so a
 * character outside the Basic Multilingual Plane is neither split nor
 * counted twice), white space at the cut end dropped. Pure.
 */
export function suffixedBlockTitle(title, n) {
  const suffix = n === 1 ? "" : ` (${n})`;
  const kept = [...title]
    .slice(0, BLOCK_LIMITS.titleCharacters - suffix.length)
    .join("");
  return `${kept.trimEnd()}${suffix}`;
}

const BLOCK_SELECT =
  "SELECT b.id,b.document_id,b.kind,b.title,b.version,b.created_at,b.deleted_at,r.id AS revision_id,r.number,r.definition_yaml,r.content_hash,r.created_at AS revised_at,s.id AS created_by,s.display_name AS created_by_name,a.id AS revised_by,a.display_name AS revised_by_name";

const limit = (value) => {
  if (
    !Number.isSafeInteger(value) ||
    value < 1 ||
    value > BLOCK_LIMITS.maxBlocks
  )
    throw new StoreError("invalid-input");
  return value;
};
const requireTitle = (title) => {
  if (!isBlockTitle(title)) throw new StoreError("invalid-input");
  return title;
};
const requireDefinition = (text) => {
  if (typeof text !== "string" || !text.length)
    throw new StoreError("invalid-input");
  return text;
};
/** An audit's actor and request ID, as commandAudit (service-context.mjs) checks them. */
const requireAudit = (audit) => {
  const requestId = audit?.requestId;
  if (
    typeof requestId !== "string" ||
    !requestId.length ||
    requestId.length > 128 ||
    [...requestId].some(
      (ch) => ch.codePointAt(0) < 32 || ch.codePointAt(0) === 127,
    )
  )
    throw new StoreError("invalid-input");
  requireUuid(audit.actorId);
  return { actorId: audit.actorId, requestId };
};
const requireVersion = (value) => {
  if (typeof value !== "string" || !/^[1-9][0-9]{0,18}$/.test(value))
    throw new StoreError("invalid-input");
  return value;
};

/** A unique violation of the live-title index as `block-title-taken`; anything else unchanged. */
async function titled(run) {
  try {
    return await run();
  } catch (error) {
    if (error?.code === "23505" && error.constraint === "document_blocks_title")
      throw new StoreError("block-title-taken");
    throw error;
  }
}

/**
 * One block at one of its revisions. `pinnedInHead` is whether the
 * revision the read named (the head for a writer) pins the block.
 */
const blockModel = (r) => ({
  id: r.id,
  documentId: r.document_id,
  kind: r.kind,
  title: r.title,
  createdAt: new Date(r.created_at).toISOString(),
  createdBy: { id: r.created_by, displayName: r.created_by_name },
  deleted: r.deleted_at !== null,
  revision: {
    id: r.revision_id,
    number: Number(r.number),
    contentHash: r.content_hash,
    createdAt: new Date(r.revised_at).toISOString(),
    createdBy: { id: r.revised_by, displayName: r.revised_by_name },
  },
  definition: r.definition_yaml,
  pinnedInHead: r.pinned === true,
  version: String(r.version),
});

/**
 * DG-165: a Markdown document's Blocks (migration 096), its blocks
 * (document_blocks), their revision logs (document_block_revisions) and
 * which block revision each document revision shows (revision_block_pins).
 * Authorization belongs to the block services (block-services.mjs); these
 * statements bind the exact rows of one document, so a block of another
 * document is never found.
 *
 * Every write first holds the document row FOR SHARE (documents.lockShared)
 * and then the document's Blocks lock (`lock`), in that order, so a save
 * (which holds the document FOR UPDATE and writes the pins) excludes them.
 */
export function documentBlockRepositories(tx) {
  async function lock(documentId) {
    tx.write();
    requireUuid(documentId);
    await tx.query(
      `SELECT pg_advisory_xact_lock(${BLOCK_LOCK_CLASS}, hashtext($1))`,
      [documentId],
    );
  }
  /**
   * One block of this document at its head revision (deleted or not), or
   * null; `pinnedInHead` against `headRevisionId`. `{lock: "update"}` locks
   * the block row.
   */
  async function block(
    documentId,
    blockId,
    headRevisionId,
    { lock: mode } = {},
  ) {
    requireUuid(documentId);
    requireUuid(blockId);
    requireUuid(headRevisionId);
    if (mode !== undefined) {
      if (mode !== "update") throw new StoreError("invalid-input");
      tx.write();
    }
    const found = (
      await tx.query(
        `${BLOCK_SELECT},EXISTS(SELECT 1 FROM revision_block_pins p WHERE p.revision_id=$3 AND p.block_id=b.id) AS pinned FROM document_blocks b JOIN document_block_revisions r ON r.id=b.head_revision_id JOIN subjects s ON s.id=b.created_by JOIN subjects a ON a.id=r.actor_id WHERE b.id=$1 AND b.document_id=$2${mode === "update" ? " FOR UPDATE OF b" : ""}`,
        [blockId, documentId, headRevisionId],
      )
    ).rows[0];
    return found ? blockModel(found) : null;
  }
  /**
   * DG-165 part 5 (migration 096): files into document `documentId`'s own
   * Blocks the block revisions `sources` names (the pins of a revision of
   * another document: `[{blockId, blockRevisionId}]`, at most
   * `BLOCK_LIMITS.maxBlocks`), under the same block ids, and returns the
   * pins a revision of `documentId` takes for them, in the order given:
   *
   * - a block the document does not hold yet is created with the source's
   *   kind and title (a title a live block holds, ignoring case, gets the
   *   first free " (N)" suffix) and the source definition as revision 1;
   * - a block it holds at a head with the same content hash is pinned at
   *   that head; with another hash it gets a new revision holding the
   *   source definition (a publication delivers it as a save would);
   * - a block deleted there is live again (its title freed as above).
   *
   * With `refIds` (DG-315: a source document id to the Public document
   * standing for it, as the revision's own text was rewritten), a diagram
   * view definition whose `ref` names a key is filed with that `ref`
   * rewritten (block-kinds.mjs `rewriteBlockViewRef`), so the copy draws the
   * Public document its text and pins name; one that cannot be rewritten in
   * place is `unavailable`.
   *
   * Each new block revision keeps the source revision's actor; a new block
   * is created by `actorId`. Every block it creates, restores or revises
   * gets one `block.adopt` audit row (BLOCK_ADOPT_AUDIT_ACTION) by
   * `audit.actorId` under `audit.requestId` (the publication's or copy's own
   * audit, DG-414), the block as resource at its new version, and in
   * `details` the document, kind, pinned block revision and its number, the
   * source document and whether the block was restored (never a title or a
   * definition); a block pinned at an unchanged live head writes nothing
   * and gets none. More than `maxBlocks` live blocks afterwards (the limit
   * the block services hold a document's Blocks to, BLOCK_LIMITS.maxBlocks
   * unless a caller lowers it, DG-414) is `capacity-exceeded`; a block id of
   * another kind there (no service creates one) is `conflict`. The caller
   * holds `documentId` FOR UPDATE (a revision in this transaction), which
   * excludes every block write of the document; a refusal leaves the
   * caller's transaction to roll back.
   */
  async function adopt(
    documentId,
    sources,
    {
      actorId,
      refIds = null,
      audit: given,
      maxBlocks = BLOCK_LIMITS.maxBlocks,
    } = {},
  ) {
    tx.write();
    requireUuid(documentId);
    requireUuid(actorId);
    const audit = requireAudit(given);
    const cap = limit(maxBlocks);
    if (!Array.isArray(sources) || sources.length > BLOCK_LIMITS.maxBlocks)
      throw new StoreError("invalid-input");
    for (const { blockId, blockRevisionId } of sources) {
      requireUuid(blockId);
      requireUuid(blockRevisionId);
    }
    if (refIds !== null) {
      if (typeof refIds !== "object" || Array.isArray(refIds))
        throw new StoreError("invalid-input");
      for (const [key, value] of Object.entries(refIds)) {
        requireUuid(key);
        requireUuid(value);
      }
    }
    if (!sources.length) return [];
    const from = new Map(
      (
        await tx.query(
          "SELECT r.id,r.document_id,r.block_id,r.definition_yaml,r.content_hash,r.actor_id,b.kind,b.title FROM document_block_revisions r JOIN document_blocks b ON b.document_id=r.document_id AND b.id=r.block_id WHERE r.id=ANY($1::uuid[])",
          [sources.map((s) => s.blockRevisionId)],
        )
      ).rows.map((r) => [r.id, r]),
    );
    const held = new Map(
      (
        await tx.query(
          "SELECT b.id,b.kind,b.title,b.deleted_at,b.head_revision_id,h.number,h.content_hash FROM document_blocks b JOIN document_block_revisions h ON h.id=b.head_revision_id WHERE b.document_id=$1 AND b.id=ANY($2::uuid[])",
          [documentId, sources.map((s) => s.blockId)],
        )
      ).rows.map((r) => [r.id, r]),
    );
    const titles = new Map(
      (
        await tx.query(
          "SELECT id,lower(title) AS title FROM document_blocks WHERE document_id=$1 AND deleted_at IS NULL",
          [documentId],
        )
      ).rows.map((r) => [r.title, r.id]),
    );
    let live = titles.size;
    const freeTitle = (title, blockId) => {
      for (let n = 1; ; n += 1) {
        const candidate = suffixedBlockTitle(title, n);
        const holder = titles.get(candidate.toLowerCase());
        if (isBlockTitle(candidate) && (!holder || holder === blockId)) {
          titles.set(candidate.toLowerCase(), blockId);
          return candidate;
        }
      }
    };
    const audited = (s, blockId, version, blockRevisionId, number, restored) =>
      tx.audit.append({
        actorId: audit.actorId,
        action: BLOCK_ADOPT_AUDIT_ACTION,
        requestId: audit.requestId,
        resourceId: blockId,
        resourceVersion: String(version),
        details: {
          documentId,
          kind: s.kind,
          blockRevisionId,
          number: Number(number),
          sourceDocumentId: s.document_id,
          restored,
        },
      });
    const out = [];
    for (const { blockId, blockRevisionId } of sources) {
      const s = from.get(blockRevisionId);
      if (!s || s.block_id !== blockId || s.document_id === documentId)
        throw new StoreError("invalid-input");
      const t = held.get(blockId);
      if (t && t.kind !== s.kind) throw new StoreError("conflict");
      const definition = refIds
        ? rewriteBlockViewRef(s.kind, s.definition_yaml, refIds)
        : s.definition_yaml;
      if (definition === null) throw new StoreError("unavailable");
      const contentHash =
        definition === s.definition_yaml
          ? s.content_hash
          : `sha256:${createHash("sha256").update(definition, "utf8").digest("hex")}`;
      if (!t) {
        const revisionId = randomUUID();
        live += 1;
        const created = await tx.query(
          "INSERT INTO document_blocks(id,document_id,kind,title,head_revision_id,created_by) VALUES($1,$2,$3,$4,$5,$6) RETURNING version",
          [
            blockId,
            documentId,
            s.kind,
            freeTitle(s.title, blockId),
            revisionId,
            actorId,
          ],
        );
        await tx.query(
          "INSERT INTO document_block_revisions(id,document_id,block_id,number,definition_yaml,content_hash,actor_id) VALUES($1,$2,$3,1,$4,'sha256:'||encode(sha256(convert_to($4,'UTF8')),'hex'),$5)",
          [revisionId, documentId, blockId, definition, s.actor_id],
        );
        await audited(
          s,
          blockId,
          created.rows[0].version,
          revisionId,
          1,
          false,
        );
        out.push({ blockId, blockRevisionId: revisionId });
        continue;
      }
      const restored = t.deleted_at !== null;
      let version = null;
      if (restored) {
        live += 1;
        version = (
          await tx.query(
            "UPDATE document_blocks SET deleted_at=NULL,deleted_by=NULL,title=$3,version=version+1 WHERE id=$1 AND document_id=$2 RETURNING version",
            [blockId, documentId, freeTitle(t.title, blockId)],
          )
        ).rows[0].version;
      }
      if (t.content_hash === contentHash) {
        if (restored)
          await audited(
            s,
            blockId,
            version,
            t.head_revision_id,
            t.number,
            true,
          );
        out.push({ blockId, blockRevisionId: t.head_revision_id });
        continue;
      }
      const revisionId = randomUUID();
      version = (
        await tx.query(
          "UPDATE document_blocks SET head_revision_id=$3,version=version+1 WHERE id=$1 AND document_id=$2 RETURNING version",
          [blockId, documentId, revisionId],
        )
      ).rows[0].version;
      const { number } = (
        await tx.query(
          "INSERT INTO document_block_revisions(id,document_id,block_id,number,definition_yaml,content_hash,actor_id) SELECT $1,$2,$3,coalesce(max(number),0)+1,$4,'sha256:'||encode(sha256(convert_to($4,'UTF8')),'hex'),$5 FROM document_block_revisions WHERE document_id=$2 AND block_id=$3 RETURNING number",
          [revisionId, documentId, blockId, definition, s.actor_id],
        )
      ).rows[0];
      await audited(s, blockId, version, revisionId, number, restored);
      out.push({ blockId, blockRevisionId: revisionId });
    }
    if (live > cap) throw new StoreError("capacity-exceeded");
    return out;
  }
  /**
   * DG-165 with DG-315: the pins a revision of `documentId` takes when it is
   * built from another revision of the same document whose text the server
   * rewrote by `refIds` (a source document id to the Public document
   * standing for it, public-copies.mjs `publicRevision`): `pins` (that
   * revision's own `[{blockId, blockRevisionId}]`) in the order given, where
   * a diagram view whose `ref` names a key gets a new block revision holding
   * its definition with that `ref` rewritten (block-kinds.mjs
   * `rewriteBlockViewRef`; one that cannot be rewritten in place is
   * `unavailable`) and is pinned there. Every other pin is kept as it is.
   * The new revision keeps the source revision's actor and takes the next
   * number after the block's head; the head is always the block's newest
   * revision afterwards (DG-414). When the head is still the source
   * revision, the new revision becomes the head (a deleted block stays
   * deleted); when the block was edited since, its head's definition is
   * appended once more after the new revision (keeping the head's hash and
   * actor) and becomes the head, so what the block's editor shows is
   * unchanged and no revision is numbered above the head. Either moves the
   * block's version, so an editor's open ETag gets a 412. A head already
   * holding the rewritten definition is pinned instead. The caller holds
   * `documentId` FOR UPDATE.
   */
  async function rewriteViews(documentId, pins, { refIds }) {
    tx.write();
    requireUuid(documentId);
    if (!Array.isArray(pins) || pins.length > BLOCK_LIMITS.maxBlocks)
      throw new StoreError("invalid-input");
    for (const { blockId, blockRevisionId } of pins) {
      requireUuid(blockId);
      requireUuid(blockRevisionId);
    }
    if (typeof refIds !== "object" || refIds === null || Array.isArray(refIds))
      throw new StoreError("invalid-input");
    for (const [key, value] of Object.entries(refIds)) {
      requireUuid(key);
      requireUuid(value);
    }
    if (!pins.length) return [];
    const rows = new Map(
      (
        await tx.query(
          "SELECT r.id,r.block_id,r.definition_yaml,r.actor_id,b.kind,b.deleted_at,b.head_revision_id,h.content_hash AS head_hash FROM document_block_revisions r JOIN document_blocks b ON b.document_id=r.document_id AND b.id=r.block_id JOIN document_block_revisions h ON h.id=b.head_revision_id WHERE r.document_id=$1 AND r.id=ANY($2::uuid[]) AND b.kind='diagram-view'",
          [documentId, pins.map((p) => p.blockRevisionId)],
        )
      ).rows.map((r) => [r.id, r]),
    );
    const out = [];
    for (const { blockId, blockRevisionId } of pins) {
      const s = rows.get(blockRevisionId);
      const definition =
        s && s.block_id === blockId
          ? rewriteBlockViewRef(s.kind, s.definition_yaml, refIds)
          : undefined;
      if (definition === null) throw new StoreError("unavailable");
      if (definition === undefined || definition === s.definition_yaml) {
        out.push({ blockId, blockRevisionId });
        continue;
      }
      const hash = `sha256:${createHash("sha256").update(definition, "utf8").digest("hex")}`;
      if (s.head_hash === hash) {
        out.push({ blockId, blockRevisionId: s.head_revision_id });
        continue;
      }
      const revisionId = randomUUID();
      await tx.query(
        "INSERT INTO document_block_revisions(id,document_id,block_id,number,definition_yaml,content_hash,actor_id) SELECT $1,$2,$3,coalesce(max(number),0)+1,$4,'sha256:'||encode(sha256(convert_to($4,'UTF8')),'hex'),$5 FROM document_block_revisions WHERE document_id=$2 AND block_id=$3",
        [revisionId, documentId, blockId, definition, s.actor_id],
      );
      let headRevisionId = revisionId;
      if (s.head_revision_id !== blockRevisionId) {
        // Edited since: the head's definition again, as the newest revision.
        headRevisionId = randomUUID();
        await tx.query(
          "INSERT INTO document_block_revisions(id,document_id,block_id,number,definition_yaml,content_hash,actor_id) SELECT $1,h.document_id,h.block_id,(SELECT max(number)+1 FROM document_block_revisions WHERE document_id=$2 AND block_id=$3),h.definition_yaml,h.content_hash,h.actor_id FROM document_block_revisions h WHERE h.id=$4 AND h.document_id=$2 AND h.block_id=$3",
          [headRevisionId, documentId, blockId, s.head_revision_id],
        );
      }
      await tx.query(
        "UPDATE document_blocks SET head_revision_id=$3,version=version+1 WHERE id=$1 AND document_id=$2",
        [blockId, documentId, headRevisionId],
      );
      out.push({ blockId, blockRevisionId: revisionId });
    }
    return out;
  }
  return {
    documentBlocks: {
      lock,
      block,
      rewriteViews,
      /** How many live (not deleted) blocks the document holds. */
      async count(documentId) {
        requireUuid(documentId);
        return (
          await tx.query(
            "SELECT count(*)::int AS n FROM document_blocks WHERE document_id=$1 AND deleted_at IS NULL",
            [documentId],
          )
        ).rows[0].n;
      },
      /**
       * Every live block of the document at its head revision, by title
       * ignoring case; `pinnedInHead` against `headRevisionId`.
       */
      async list(
        documentId,
        headRevisionId,
        { max = BLOCK_LIMITS.maxBlocks } = {},
      ) {
        requireUuid(documentId);
        requireUuid(headRevisionId);
        const rows = (
          await tx.query(
            `${BLOCK_SELECT},EXISTS(SELECT 1 FROM revision_block_pins p WHERE p.revision_id=$2 AND p.block_id=b.id) AS pinned FROM document_blocks b JOIN document_block_revisions r ON r.id=b.head_revision_id JOIN subjects s ON s.id=b.created_by JOIN subjects a ON a.id=r.actor_id WHERE b.document_id=$1 AND b.deleted_at IS NULL ORDER BY lower(b.title),b.title,b.id LIMIT $3`,
            [documentId, headRevisionId, limit(max) + 1],
          )
        ).rows;
        if (rows.length > max) throw new StoreError("capacity-exceeded");
        return rows.map(blockModel);
      },
      /**
       * Every block `revisionId` (a revision of this document) pins, at the
       * pinned block revision, deleted or not, by title ignoring case; each
       * has `pinnedInHead` true (pinned by the revision named).
       */
      async pinned(documentId, revisionId, { blockId } = {}) {
        requireUuid(documentId);
        requireUuid(revisionId);
        if (blockId !== undefined) requireUuid(blockId);
        return (
          await tx.query(
            `${BLOCK_SELECT},true AS pinned FROM revision_block_pins p JOIN document_blocks b ON b.id=p.block_id AND b.document_id=p.document_id JOIN document_block_revisions r ON r.id=p.block_revision_id JOIN subjects s ON s.id=b.created_by JOIN subjects a ON a.id=r.actor_id WHERE p.revision_id=$2 AND p.document_id=$1${blockId === undefined ? "" : " AND p.block_id=$3"} ORDER BY lower(b.title),b.title,b.id`,
            blockId === undefined
              ? [documentId, revisionId]
              : [documentId, revisionId, blockId],
          )
        ).rows.map(blockModel);
      },
      /**
       * The pins of one document revision: `[{blockId, blockRevisionId,
       * documentId}]` (`documentId` the revision's own document), by block id.
       */
      async pins(revisionId) {
        requireUuid(revisionId);
        return (
          await tx.query(
            "SELECT block_id,block_revision_id,document_id FROM revision_block_pins WHERE revision_id=$1 ORDER BY block_id",
            [revisionId],
          )
        ).rows.map((r) => ({
          blockId: r.block_id,
          blockRevisionId: r.block_revision_id,
          documentId: r.document_id,
        }));
      },
      adopt,
      /**
       * The head revision of each live block of the document among
       * `blockIds`: `[{blockId, blockRevisionId}]`, by block id.
       */
      async heads(documentId, blockIds) {
        requireUuid(documentId);
        if (
          !Array.isArray(blockIds) ||
          blockIds.length > BLOCK_LIMITS.maxBlocks
        )
          throw new StoreError("invalid-input");
        blockIds.forEach(requireUuid);
        if (!blockIds.length) return [];
        return (
          await tx.query(
            "SELECT id,head_revision_id FROM document_blocks WHERE document_id=$1 AND deleted_at IS NULL AND id=ANY($2::uuid[]) ORDER BY id",
            [documentId, blockIds],
          )
        ).rows.map((r) => ({
          blockId: r.id,
          blockRevisionId: r.head_revision_id,
        }));
      },
      /**
       * The kind and definition of each of `blockRevisionIds` that is a
       * revision of a block of `documentId` (deleted or not):
       * `[{blockRevisionId, kind, definition}]`, by block revision id. An id
       * of another document's block is not found.
       */
      async definitions(documentId, blockRevisionIds) {
        requireUuid(documentId);
        if (
          !Array.isArray(blockRevisionIds) ||
          blockRevisionIds.length > BLOCK_LIMITS.maxBlocks
        )
          throw new StoreError("invalid-input");
        blockRevisionIds.forEach(requireUuid);
        if (!blockRevisionIds.length) return [];
        return (
          await tx.query(
            "SELECT r.id,b.kind,r.definition_yaml FROM document_block_revisions r JOIN document_blocks b ON b.id=r.block_id AND b.document_id=r.document_id WHERE r.document_id=$1 AND r.id=ANY($2::uuid[]) ORDER BY r.id",
            [documentId, blockRevisionIds],
          )
        ).rows.map((r) => ({
          blockRevisionId: r.id,
          kind: r.kind,
          definition: r.definition_yaml,
        }));
      },
      /**
       * Writes the pins of a document revision created in this transaction
       * (the triggers refuse any other revision and a block of another
       * document).
       */
      async pin(revisionId, documentId, pins) {
        tx.write();
        requireUuid(revisionId);
        requireUuid(documentId);
        if (!Array.isArray(pins) || pins.length > BLOCK_LIMITS.maxBlocks)
          throw new StoreError("invalid-input");
        for (const { blockId, blockRevisionId } of pins) {
          requireUuid(blockId);
          requireUuid(blockRevisionId);
        }
        if (!pins.length) return;
        await tx.query(
          "INSERT INTO revision_block_pins(revision_id,document_id,block_id,block_revision_id) SELECT $1,$2,p.block_id,p.block_revision_id FROM unnest($3::uuid[],$4::uuid[]) AS p(block_id,block_revision_id)",
          [
            revisionId,
            documentId,
            pins.map((p) => p.blockId),
            pins.map((p) => p.blockRevisionId),
          ],
        );
      },
      /**
       * Inserts a block and its first revision; a title a live block of the
       * document holds (ignoring case) is `block-title-taken`.
       */
      async create({
        id,
        revisionId,
        documentId,
        kind,
        title,
        definitionYaml,
        actorId,
        createdAt,
      }) {
        tx.write();
        [id, revisionId, documentId, actorId].forEach(requireUuid);
        if (!BLOCK_KINDS.includes(kind)) throw new StoreError("invalid-input");
        const at = new Date(createdAt);
        await titled(() =>
          tx.query(
            "INSERT INTO document_blocks(id,document_id,kind,title,head_revision_id,created_by,created_at) VALUES($1,$2,$3,$4,$5,$6,$7)",
            [
              id,
              documentId,
              kind,
              requireTitle(title),
              revisionId,
              actorId,
              at,
            ],
          ),
        );
        await tx.query(
          "INSERT INTO document_block_revisions(id,document_id,block_id,number,definition_yaml,content_hash,actor_id,created_at) VALUES($1,$2,$3,1,$4,'sha256:'||encode(sha256(convert_to($4,'UTF8')),'hex'),$5,$6)",
          [
            revisionId,
            documentId,
            id,
            requireDefinition(definitionYaml),
            actorId,
            at,
          ],
        );
      },
      /**
       * Appends a revision to a live block at `version` and makes it the
       * head, bumping the version; a stale version or a deleted block is
       * `precondition-failed`.
       */
      async revise({
        documentId,
        blockId,
        version,
        revisionId,
        definitionYaml,
        actorId,
        createdAt,
      }) {
        tx.write();
        [documentId, blockId, revisionId, actorId].forEach(requireUuid);
        const updated = await tx.query(
          "UPDATE document_blocks SET head_revision_id=$4,version=version+1 WHERE id=$1 AND document_id=$2 AND version=$3 AND deleted_at IS NULL RETURNING id",
          [blockId, documentId, requireVersion(version), revisionId],
        );
        if (!updated.rows[0]) throw new StoreError("precondition-failed");
        await tx.query(
          "INSERT INTO document_block_revisions(id,document_id,block_id,number,definition_yaml,content_hash,actor_id,created_at) SELECT $1,$2,$3,coalesce(max(number),0)+1,$4,'sha256:'||encode(sha256(convert_to($4,'UTF8')),'hex'),$5,$6 FROM document_block_revisions WHERE document_id=$2 AND block_id=$3",
          [
            revisionId,
            documentId,
            blockId,
            requireDefinition(definitionYaml),
            actorId,
            new Date(createdAt),
          ],
        );
      },
      /** Renames a live block at `version`, bumping it; no block revision. */
      async rename({ documentId, blockId, version, title }) {
        tx.write();
        requireUuid(documentId);
        requireUuid(blockId);
        const updated = await titled(() =>
          tx.query(
            "UPDATE document_blocks SET title=$4,version=version+1 WHERE id=$1 AND document_id=$2 AND version=$3 AND deleted_at IS NULL RETURNING id",
            [blockId, documentId, requireVersion(version), requireTitle(title)],
          ),
        );
        if (!updated.rows[0]) throw new StoreError("precondition-failed");
      },
      /**
       * Deletes a live block at `version` (soft: the row and its revisions
       * stay for the document revisions that pin it), bumping the version.
       */
      async remove({ documentId, blockId, version, deletedBy, deletedAt }) {
        tx.write();
        [documentId, blockId, deletedBy].forEach(requireUuid);
        const updated = await tx.query(
          "UPDATE document_blocks SET deleted_at=$4,deleted_by=$5,version=version+1 WHERE id=$1 AND document_id=$2 AND version=$3 AND deleted_at IS NULL RETURNING id",
          [
            blockId,
            documentId,
            requireVersion(version),
            new Date(deletedAt),
            deletedBy,
          ],
        );
        if (!updated.rows[0]) throw new StoreError("precondition-failed");
      },
    },
  };
}
