import { randomUUID } from "node:crypto";
import {
  MCP_WRITE_OPERATION,
  validateMcpWriteBinding,
} from "../mcp-retry-binding.mjs";
import { row, requireRow, precondition } from "./common.mjs";
import { StoreError } from "../store-errors.mjs";
import { requireUuid } from "../facts.mjs";
import { DESIGN_NAME, FOLLOW_KEYWORD } from "../design-names.mjs";
import {
  validateSuccessBinding,
  REVIEW_RESULT_MAX_BYTES,
} from "../review-preparation.mjs";
import { canonicalMetadata } from "../content-compatibility.mjs";
import { refuseFormSource } from "../form-source-check.mjs";
const CANONICAL_UUID =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
/**
 * The stored result of an image promote (DG-145 step 2): exactly
 * `{ version: 1, documentId }`, the id a canonical lowercase UUID (keys
 * compared sorted: PostgreSQL jsonb returns them in its own order). Anything
 * else is `unavailable`, as a bad approval binding is.
 */
export function validatePromoteBinding(value) {
  if (
    value === null ||
    typeof value !== "object" ||
    Array.isArray(value) ||
    JSON.stringify(Object.keys(value).sort()) !==
      JSON.stringify(["documentId", "version"]) ||
    value.version !== 1 ||
    typeof value.documentId !== "string" ||
    !CANONICAL_UUID.test(value.documentId)
  )
    throw new StoreError("unavailable");
  return value;
}
/**
 * A keyed content create's `{ version: 1, documentId }`; DG-557: one made from a template also
 * keeps the publication it was made from (`templatePublicationId`).
 */
export function validateCreateBinding(value) {
  if (
    value === null ||
    typeof value !== "object" ||
    !Object.hasOwn(value, "templatePublicationId")
  )
    return validatePromoteBinding(value);
  const { templatePublicationId, ...created } = value;
  validatePromoteBinding(created);
  if (
    typeof templatePublicationId !== "string" ||
    !CANONICAL_UUID.test(templatePublicationId)
  )
    throw new StoreError("unavailable");
  return value;
}
/**
 * The stored result of a folder publication approval (DG-181): exactly
 * `{ version: 1, folderPublicationId, folderPublicationVersion }`, the id a
 * canonical lowercase UUID and the version a decimal string. Anything else
 * is `unavailable`.
 */
export function validateFolderPublicationBinding(value) {
  if (
    value === null ||
    typeof value !== "object" ||
    Array.isArray(value) ||
    JSON.stringify(Object.keys(value).sort()) !==
      JSON.stringify([
        "folderPublicationId",
        "folderPublicationVersion",
        "version",
      ]) ||
    value.version !== 1 ||
    typeof value.folderPublicationId !== "string" ||
    !CANONICAL_UUID.test(value.folderPublicationId) ||
    typeof value.folderPublicationVersion !== "string" ||
    !/^[1-9][0-9]{0,18}$/.test(value.folderPublicationVersion)
  )
    throw new StoreError("unavailable");
  return value;
}
/**
 * DG-343: the stored result of an exact shape: `{ version: 1, ...ids }`
 * with each id a canonical lowercase UUID; anything else is `unavailable`.
 */
function idBinding(names) {
  const keys = JSON.stringify([...names, "version"].sort());
  return (value) => {
    if (
      value === null ||
      typeof value !== "object" ||
      Array.isArray(value) ||
      JSON.stringify(Object.keys(value).sort()) !== keys ||
      value.version !== 1 ||
      names.some(
        (name) =>
          typeof value[name] !== "string" || !CANONICAL_UUID.test(value[name]),
      )
    )
      throw new StoreError("unavailable");
    return value;
  };
}
/** DG-343: a keyed content save's `{ version: 1, documentId, revisionId }`. */
export const validateSaveBinding = idBinding(["documentId", "revisionId"]);
/** DG-343: a keyed proposal submit's `{ version: 1, proposalId }`. */
export const validateSubmitBinding = idBinding(["proposalId"]);
/** The operations with a bounded idempotent result, and each one's validator. */
export const IDEMPOTENT_RESULTS = Object.freeze({
  "publication.approve": validateSuccessBinding,
  "image.promote": validatePromoteBinding,
  // DG-313: an MCP picture add stores the same `{ version: 1, documentId }`.
  "image.add": validatePromoteBinding,
  "folder-publication.approve": validateFolderPublicationBinding,
  // DG-343: a keyed content create (a document or a story) and save, and a
  // keyed proposal submit (MCP only).
  "content.create": validateCreateBinding,
  "content.save": validateSaveBinding,
  "proposal.submit": validateSubmitBinding,
  // DG-343 (D4c): a generically keyed hosted MCP write: the tool, a facade's
  // verb and the first answer's pins (ids, etags, versions, flags), never its
  // text (mcp-retry-binding.mjs).
  [MCP_WRITE_OPERATION]: validateMcpWriteBinding,
  // DG-504 milestone 2: a keyed HTTP comment thread, reply or folder create
  // keeps the created ids only (request-keys.mjs).
  "comment.thread.create": idBinding(["threadId"]),
  "comment.reply": idBinding(["threadId", "entryId"]),
  "folder.create": idBinding(["folderId"]),
  // DG-567: a keyed combine of a stale whiteboard proposal keeps the new
  // proposal and the stale one it replaced.
  "proposal.combine": idBinding(["proposalId", "previousProposalId"]),
  // DG-611: a keyed publish of a design system in a folder keeps the proposal it submitted
  // (review-services.mjs `publishFolderSystem`); its approval keeps a `publication.approve` one.
  "design-system.publish": validateSubmitBinding,
});
function idempotencyIdentity({ tenantId, actorId, operation, key }) {
  [tenantId, actorId, key].forEach(requireUuid);
  if (
    typeof operation !== "string" ||
    !Object.hasOwn(IDEMPOTENT_RESULTS, operation)
  )
    throw new StoreError("invalid-input");
  return [tenantId, actorId, operation, key];
}
function metadataAllowance(maxBytes) {
  if (
    typeof maxBytes !== "string" ||
    !/^(0|[1-9][0-9]{0,18})$/.test(maxBytes) ||
    BigInt(maxBytes) > 16000000n
  )
    throw new StoreError("invalid-input");
  return BigInt(maxBytes);
}
function validateMetadata(value, chars, bytes, nonempty = false) {
  if (
    typeof value !== "string" ||
    !value.isWellFormed() ||
    value.includes("\0") ||
    [...value].length > chars ||
    Buffer.byteLength(value) > bytes ||
    (nonempty && !value.length)
  )
    throw new StoreError("invalid-input");
}
export function platformRepositories(tx) {
  async function auditedFolder(value, audit) {
    if (!audit?.actorId || !audit?.action || !audit?.requestId)
      throw new StoreError("invalid-input");
    await tx.audit.append({
      ...audit,
      resourceId: value.id,
      resourceVersion: value.version,
    });
    tx.outbox.enqueue({
      type: "folder.policy.changed",
      resourceId: value.id,
      requestId: audit.requestId,
    });
    return value;
  }
  /**
   * `provisioned` (DG-320, migration 081) is the directory object ID whose
   * new user grant is marked as the Design area's provisioning grant, the
   * folder's owner of record that names no design owner; null marks none.
   * A kept grant keeps its row and so its mark (the upsert below changes
   * only the role); a grant removed and added again is unmarked.
   *
   * `grantedBy` (DG-502, migration 122) is the subject whose request writes
   * the grants, recorded as `granted_by` on each newly inserted grant; null
   * records none. Every new grant takes `created_at` from the column's
   * default. A kept grant keeps both (the upsert changes only the role): a
   * role change is not a new share.
   */
  async function replaceGrants(
    id,
    ownerIds,
    grants,
    tenantId,
    provisioned = null,
    grantedBy = null,
  ) {
    if (grantedBy !== null) requireUuid(grantedBy);
    if (
      !Array.isArray(ownerIds) ||
      !ownerIds.length ||
      new Set(ownerIds).size !== ownerIds.length ||
      !Array.isArray(grants) ||
      grants.length > 1000
    )
      throw new StoreError("invalid-input");
    const seen = new Set();
    for (const g of grants) {
      const p = g.principal,
        key = JSON.stringify([p.tenantId, p.type, p.objectId]);
      if (p.tenantId !== tenantId || seen.has(key))
        throw new StoreError("invalid-input");
      seen.add(key);
    }
    const owners = [];
    for (const subjectId of ownerIds) {
      const subject = await tx.subjects.get(subjectId);
      if (
        subject.tenantId !== tenantId ||
        !grants.some(
          (g) =>
            g.principal.type === "user" &&
            g.principal.objectId === subject.objectId &&
            g.role === "folder-owner",
        )
      )
        throw new StoreError("invalid-input");
      owners.push(subject.objectId);
    }
    if (
      grants.some(
        (g) =>
          g.principal.type === "user" &&
          g.role === "folder-owner" &&
          !owners.includes(g.principal.objectId),
      )
    )
      throw new StoreError("invalid-input");
    const prior = await tx.grants.list(id);
    for (const g of prior)
      if (!seen.has(JSON.stringify([g.tenantId, g.principalType, g.objectId])))
        await tx.query("DELETE FROM folder_grants WHERE id=$1", [g.id]);
    // DG-342: the grants are written as one set, in their order (each
    // principal once, checked above).
    const set = grants.map((g) => ({
      id: randomUUID(),
      type: g.principal.type,
      objectId: g.principal.objectId,
      role: g.role,
      // Only a marking insert names the column, so every other write runs
      // unchanged against a schema before migration 081 (the upgrade suites).
      mark:
        provisioned !== null &&
        g.principal.type === "user" &&
        g.role === "folder-owner" &&
        g.principal.objectId === provisioned,
    }));
    if (set.length) {
      const mark = set.some((g) => g.mark);
      // The marking column, named only when a grant is marked.
      const column = mark ? ",provisioned" : "",
        value = mark ? ",g.provisioned" : "",
        list = mark ? ",$7::boolean[]" : "";
      // DG-502: the sharer's column, likewise named only when one is known,
      // so the writes without one run unchanged before migration 122. One
      // value for every inserted row.
      const by = grantedBy === null ? "" : ",granted_by",
        byValue = grantedBy === null ? "" : `,$${mark ? 8 : 7}::uuid`;
      await tx.query(
        `INSERT INTO folder_grants(id,folder_id,tenant_id,principal_type,object_id,role${column}${by}) SELECT g.id,$2::uuid,$3::uuid,g.principal_type,g.object_id,g.role${value}${byValue} FROM unnest($1::uuid[],$4::text[],$5::uuid[],$6::text[]${list}) WITH ORDINALITY AS g(id,principal_type,object_id,role${column},n) ORDER BY g.n ON CONFLICT(folder_id,tenant_id,principal_type,object_id) DO UPDATE SET role=EXCLUDED.role`,
        [
          set.map((g) => g.id),
          id,
          tenantId,
          set.map((g) => g.type),
          set.map((g) => g.objectId),
          set.map((g) => g.role),
          ...(mark ? [set.map((g) => g.mark)] : []),
          ...(grantedBy === null ? [] : [grantedBy]),
        ],
      );
    }
    await tx.query("DELETE FROM folder_owners WHERE folder_id=$1", [id]);
    if (ownerIds.length)
      await tx.query(
        "INSERT INTO folder_owners(folder_id,subject_id) SELECT $1::uuid,o.subject_id FROM unnest($2::uuid[]) WITH ORDINALITY AS o(subject_id,n) ORDER BY o.n",
        [id, [...ownerIds]],
      );
  }
  return {
    folders: {
      async get(id, { lock = false } = {}) {
        if (lock) tx.write();
        const folder = requireRow(
          (
            await tx.query(
              `SELECT * FROM folders WHERE id=$1${lock ? " FOR UPDATE" : ""}`,
              [id],
            )
          ).rows[0],
        );
        const owners = (
          await tx.query(
            "SELECT o.subject_id,s.display_name FROM folder_owners o JOIN subjects s ON s.id=o.subject_id WHERE o.folder_id=$1 ORDER BY o.subject_id",
            [id],
          )
        ).rows;
        folder.ownerIds = owners.map((v) => v.subject_id);
        // The first owner's display, for the Folder response's `owner`.
        folder.owner = owners.length
          ? { id: owners[0].subject_id, displayName: owners[0].display_name }
          : null;
        return folder;
      },
      /**
       * DG-337 (set reads): folder `id` and its ancestors, nearest first, at
       * most `maxDepth` above it, in one statement: `[{ id, parentId, slot,
       * depth }]`, `depth` 0 for `id` itself. The chain stops where a parent
       * is not visible to the transaction, so a caller that walked `get`
       * one parent at a time sees the same rows. A cycle is cut by the depth.
       */
      async ancestry(id, maxDepth) {
        requireUuid(id);
        if (!Number.isSafeInteger(maxDepth) || maxDepth < 0 || maxDepth > 256)
          throw new StoreError("invalid-input");
        return (
          await tx.query(
            "WITH RECURSIVE a AS (SELECT id,parent_id,slot,0 AS depth FROM folders WHERE id=$1 UNION ALL SELECT f.id,f.parent_id,f.slot,a.depth+1 FROM folders f JOIN a ON f.id=a.parent_id WHERE a.depth<$2) SELECT id,parent_id,slot,depth FROM a ORDER BY depth",
            [id, maxDepth],
          )
        ).rows.map(row);
      },
      async list() {
        return (await tx.query("SELECT * FROM folders ORDER BY id")).rows.map(
          row,
        );
      },
      async create({
        id: givenId,
        parentId = null,
        name,
        accessMode = "inherited",
        ownerIds,
        grants,
        tenantId,
        audit,
        grantedBy = null,
      }) {
        tx.policyWrite();
        // A folder publication (DG-181) allocates its Public folder ids up
        // front, so its snapshot rows can name them before they exist.
        if (givenId !== undefined) requireUuid(givenId);
        const id = givenId ?? randomUUID();
        if (!Array.isArray(ownerIds) || !ownerIds.length)
          throw new StoreError("invalid-input");
        // No `slot` here: fixed area folders are created only by
        // createPublicRoot and createSlotChild below (migration 019), and this
        // statement must keep working on a schema before that migration.
        await tx.query(
          "INSERT INTO folders(id,parent_id,name,access_mode,policy_revision) VALUES($1,$2,$3,$4,$5)",
          [id, parentId, name, accessMode, randomUUID()],
        );
        for (const owner of new Set(ownerIds))
          await tx.query(
            "INSERT INTO folder_owners(folder_id,subject_id) VALUES($1,$2)",
            [id, owner],
          );
        if (grants !== undefined)
          await replaceGrants(id, ownerIds, grants, tenantId, null, grantedBy);
        return auditedFolder(await tx.folders.get(id), audit);
      },
      /** The subject's Personal root, or null before provisioning. */
      async personalRoot(subjectId) {
        requireUuid(subjectId);
        const found = (
          await tx.query("SELECT id FROM folders WHERE personal_owner_id=$1", [
            subjectId,
          ])
        ).rows[0];
        return found ? tx.folders.get(found.id) : null;
      },
      /**
       * Idempotent Personal root provisioning in the caller's exclusive policy
       * transaction. The unique owner column decides a concurrent race: the
       * loser inserts nothing, writes no audit and returns the winner's row.
       */
      async createPersonalRoot({ ownerId, grants, tenantId, audit }) {
        tx.policyWrite();
        requireUuid(ownerId);
        const id = randomUUID();
        const inserted = (
          await tx.query(
            "INSERT INTO folders(id,parent_id,name,access_mode,policy_revision,personal_owner_id) VALUES($1,NULL,'Personal','restricted',$2,$3) ON CONFLICT (personal_owner_id) DO NOTHING RETURNING id",
            [id, randomUUID(), ownerId],
          )
        ).rows[0];
        if (!inserted)
          return {
            value: await tx.folders.personalRoot(ownerId),
            created: false,
          };
        await tx.query(
          "INSERT INTO folder_owners(folder_id,subject_id) VALUES($1,$2)",
          [id, ownerId],
        );
        await replaceGrants(id, [ownerId], grants, tenantId);
        return {
          value: await auditedFolder(await tx.folders.get(id), audit),
          created: true,
        };
      },
      /** The Public root (slot `public-root`, migration 019), or null. */
      async publicRoot() {
        const found = (
          await tx.query("SELECT id FROM folders WHERE slot='public-root'")
        ).rows[0];
        return found ? tx.folders.get(found.id) : null;
      },
      /**
       * The Catalog root (slot `catalog-root`, DG-299, migration 064: the
       * former Public › Catalog with its id kept), or null.
       */
      async catalogRoot() {
        const found = (
          await tx.query("SELECT id FROM folders WHERE slot='catalog-root'")
        ).rows[0];
        return found ? tx.folders.get(found.id) : null;
      },
      /** The Design root (slot `design-root`, DG-320, migration 080), or null. */
      async designRoot() {
        const found = (
          await tx.query("SELECT id FROM folders WHERE slot='design-root'")
        ).rows[0];
        return found ? tx.folders.get(found.id) : null;
      },
      /** The fixed children of `parentId` by slot: `{[slot]: folder}`. */
      async slotChildren(parentId) {
        requireUuid(parentId);
        const rows = (
          await tx.query(
            "SELECT id,slot FROM folders WHERE parent_id=$1 AND slot IS NOT NULL ORDER BY slot",
            [parentId],
          )
        ).rows;
        const out = {};
        for (const r of rows) out[r.slot] = await tx.folders.get(r.id);
        return out;
      },
      /**
       * Idempotent Public root provisioning (DG-126) in the caller's
       * exclusive policy transaction, after the policy allowed
       * `folder.create` on `{kind:'public-root'}`. The partial unique index
       * on the slot decides a concurrent race: the loser inserts nothing,
       * writes no audit and returns the winner's row.
       */
      async createPublicRoot({ ownerId, grants, tenantId, audit }) {
        tx.policyWrite();
        requireUuid(ownerId);
        const id = randomUUID();
        const inserted = (
          await tx.query(
            "INSERT INTO folders(id,parent_id,name,access_mode,policy_revision,slot) VALUES($1,NULL,'Public','restricted',$2,'public-root') ON CONFLICT (slot) WHERE slot='public-root' DO NOTHING RETURNING id",
            [id, randomUUID()],
          )
        ).rows[0];
        if (!inserted)
          return { value: await tx.folders.publicRoot(), created: false };
        await tx.query(
          "INSERT INTO folder_owners(folder_id,subject_id) VALUES($1,$2)",
          [id, ownerId],
        );
        await replaceGrants(id, [ownerId], grants, tenantId);
        return {
          value: await auditedFolder(await tx.folders.get(id), audit),
          created: true,
        };
      },
      /**
       * Idempotent Catalog root provisioning (DG-299), as `createPublicRoot`:
       * after the policy allowed `folder.create` on `{kind:'catalog-root'}`,
       * for a database that never had a Public › Catalog for migration 064
       * to promote. The partial unique index on the slot decides a race.
       */
      async createCatalogRoot({ ownerId, grants, tenantId, audit }) {
        tx.policyWrite();
        requireUuid(ownerId);
        const id = randomUUID();
        const inserted = (
          await tx.query(
            "INSERT INTO folders(id,parent_id,name,access_mode,policy_revision,slot) VALUES($1,NULL,'Catalog','restricted',$2,'catalog-root') ON CONFLICT (slot) WHERE slot='catalog-root' DO NOTHING RETURNING id",
            [id, randomUUID()],
          )
        ).rows[0];
        if (!inserted)
          return { value: await tx.folders.catalogRoot(), created: false };
        await tx.query(
          "INSERT INTO folder_owners(folder_id,subject_id) VALUES($1,$2)",
          [id, ownerId],
        );
        await replaceGrants(id, [ownerId], grants, tenantId);
        return {
          value: await auditedFolder(await tx.folders.get(id), audit),
          created: true,
        };
      },
      /**
       * Idempotent Design root provisioning (DG-320), as `createPublicRoot`:
       * after the policy allowed `folder.create` on `{kind:'design-root'}`.
       * The partial unique index on the slot (migration 080) decides a
       * race: the loser inserts nothing, writes no audit and returns the
       * winner's row.
       */
      async createDesignRoot({ ownerId, grants, tenantId, audit }) {
        tx.policyWrite();
        requireUuid(ownerId);
        const id = randomUUID();
        const inserted = (
          await tx.query(
            "INSERT INTO folders(id,parent_id,name,access_mode,policy_revision,slot) VALUES($1,NULL,'Design','restricted',$2,'design-root') ON CONFLICT (slot) WHERE slot='design-root' DO NOTHING RETURNING id",
            [id, randomUUID()],
          )
        ).rows[0];
        if (!inserted)
          return { value: await tx.folders.designRoot(), created: false };
        await tx.query(
          "INSERT INTO folder_owners(folder_id,subject_id) VALUES($1,$2)",
          [id, ownerId],
        );
        // The provisioning administrator's owner grant is marked: the
        // root's owner of record, not a design owner (migration 081).
        const owner = await tx.subjects.get(ownerId);
        await replaceGrants(id, [ownerId], grants, tenantId, owner.objectId);
        return {
          value: await auditedFolder(await tx.folders.get(id), audit),
          created: true,
        };
      },
      /**
       * Idempotent fixed child provisioning (an inherited folder carrying
       * `slot` under `parentId`, named by the slot; migration 019 holds the
       * names), after the policy allowed `folder.create` with that slot.
       * The partial unique index on (parent, slot) decides a race the same
       * way as `createPublicRoot`. `provisioned` (DG-320, a Design section)
       * marks the owner's grant as the provisioning grant, as
       * `createDesignRoot` does.
       */
      async createSlotChild({
        parentId,
        slot,
        name,
        ownerId,
        grants,
        tenantId,
        audit,
        provisioned = false,
      }) {
        tx.policyWrite();
        requireUuid(parentId);
        requireUuid(ownerId);
        if (
          typeof slot !== "string" ||
          !slot.length ||
          typeof name !== "string"
        )
          throw new StoreError("invalid-input");
        const id = randomUUID();
        const inserted = (
          await tx.query(
            "INSERT INTO folders(id,parent_id,name,access_mode,policy_revision,slot) VALUES($1,$2,$3,'inherited',$4,$5) ON CONFLICT (parent_id,slot) WHERE slot IS NOT NULL DO NOTHING RETURNING id",
            [id, parentId, name, randomUUID(), slot],
          )
        ).rows[0];
        if (!inserted) {
          const existing = (await tx.folders.slotChildren(parentId))[slot];
          if (!existing) throw new StoreError("unavailable");
          return { value: existing, created: false };
        }
        await tx.query(
          "INSERT INTO folder_owners(folder_id,subject_id) VALUES($1,$2)",
          [id, ownerId],
        );
        if (typeof provisioned !== "boolean")
          throw new StoreError("invalid-input");
        await replaceGrants(
          id,
          [ownerId],
          grants,
          tenantId,
          provisioned ? (await tx.subjects.get(ownerId)).objectId : null,
        );
        return {
          value: await auditedFolder(await tx.folders.get(id), audit),
          created: true,
        };
      },
      /**
       * Adopts an existing top-level team folder as a fixed child of
       * `parentId` (DG-126: a deployment's starter roots become the Public
       * children). One statement sets parent, slot and inherited access, as
       * migration 019's guard requires; the row keeps its id, owners, grants
       * and documents. The caller has checked the shape on the locked row.
       */
      async adoptSlotChild({ id, expectedVersion, parentId, slot, audit }) {
        tx.policyWrite();
        requireUuid(parentId);
        if (typeof slot !== "string" || !slot.length)
          throw new StoreError("invalid-input");
        const current = await tx.folders.get(id, { lock: true });
        precondition(current, expectedVersion);
        if (
          current.parentId !== null ||
          current.slot !== null ||
          current.personalOwnerId !== null
        )
          throw new StoreError("conflict");
        await tx.query(
          "UPDATE folders SET parent_id=$2,slot=$3,access_mode='inherited',version=version+1 WHERE id=$1",
          [id, parentId, slot],
        );
        return auditedFolder(await tx.folders.get(id), audit);
      },
      async replacePolicy({
        id,
        expectedVersion,
        accessMode,
        ownerIds,
        grants,
        tenantId,
        audit,
        grantedBy = null,
      }) {
        tx.policyWrite();
        const current = await tx.folders.get(id, { lock: true });
        precondition(current, expectedVersion);
        await replaceGrants(id, ownerIds, grants, tenantId, null, grantedBy);
        // An owner change counts as an edit of the folder, a grant change
        // does not; migration 031's trigger reads this before the update.
        const ownersChanged =
          [...new Set(ownerIds)].sort().join() !== current.ownerIds.join();
        await tx.query(
          "SELECT set_config('atlas.folder_owners_changed',$1,true)",
          [ownersChanged ? id : ""],
        );
        await tx.query(
          "UPDATE folders SET access_mode=$2,policy_revision=$3,version=version+1 WHERE id=$1",
          [id, accessMode, randomUUID()],
        );
        return auditedFolder(await tx.folders.get(id), audit);
      },
      /**
       * GitHub #16: the live folders of the tree below `id` (itself first,
       * then by depth) and the live documents in them, read in the caller's
       * policy transaction to move them to the Trash together. Null past
       * `maxFolders` folders, `maxDocuments` documents or the folder depth.
       */
      async liveSubtree({ id, maxFolders, maxDocuments, maxDepth }) {
        requireUuid(id);
        for (const n of [maxFolders, maxDocuments, maxDepth])
          if (!Number.isSafeInteger(n) || n < 1 || n > 100000)
            throw new StoreError("invalid-input");
        const folders = (
          await tx.query(
            "WITH RECURSIVE t(id,parent_id,depth) AS (SELECT id,parent_id,0 FROM folders WHERE id=$1 AND deleted_at IS NULL UNION ALL SELECT f.id,f.parent_id,t.depth+1 FROM folders f JOIN t ON f.parent_id=t.id WHERE f.deleted_at IS NULL AND t.depth<$2) SELECT id,parent_id,depth FROM t ORDER BY depth,id LIMIT $3",
            [id, maxDepth + 1, maxFolders + 1],
          )
        ).rows;
        if (!folders.length) throw new StoreError("not-found");
        if (
          folders.length > maxFolders ||
          folders.some((f) => f.depth > maxDepth)
        )
          return null;
        const documents = (
          await tx.query(
            "SELECT id,folder_id,to_jsonb(documents)->>'parent_document_id' AS parent_document_id FROM documents WHERE deleted_at IS NULL AND folder_id=ANY($1::uuid[]) ORDER BY id LIMIT $2",
            [folders.map((f) => f.id), maxDocuments + 1],
          )
        ).rows;
        if (documents.length > maxDocuments) return null;
        return {
          folders: folders.map((f) => ({ id: f.id, parentId: f.parent_id })),
          documents: documents.map((d) => ({
            id: d.id,
            folderId: d.folder_id,
            parentDocumentId: d.parent_document_id ?? null,
          })),
        };
      },
      /**
       * GitHub #16: moves the folders `ids` (the tree below `rootId`, the
       * root among them) to the Trash in the caller's exclusive policy
       * transaction, after the service decided every item inside. Each
       * folder gets `deleted_at`, `deleted_by` and its Trash entry, a
       * version advance, a `folder.delete` audit row and a
       * `folder.policy.changed` event. Live move previews that name any of
       * them, or any of `documentIds` (the documents going with them), go
       * too: they could never commit. The root's If-Match is the caller's;
       * a folder that changed state since the read is a `conflict`.
       */
      async trash({ rootId, ids, documentIds = [], actorId, audit }) {
        tx.policyWrite();
        if (!audit?.actorId || !audit?.action || !audit?.requestId)
          throw new StoreError("invalid-input");
        requireUuid(rootId);
        requireUuid(actorId);
        if (!Array.isArray(ids) || ids[0] !== rootId)
          throw new StoreError("invalid-input");
        await tx.query(
          "DELETE FROM move_previews WHERE destination_folder_id=ANY($1::uuid[]) OR (resource_kind='folder' AND resource_id=ANY($1::uuid[])) OR (resource_kind='document' AND resource_id=ANY($2::uuid[]))",
          [ids, documentIds],
        );
        const changed = (
          await tx.query(
            "UPDATE folders SET deleted_at=clock_timestamp(),deleted_by=$2,deleted_root_id=$3,version=version+1 WHERE id=ANY($1::uuid[]) AND deleted_at IS NULL RETURNING id,version",
            [ids, actorId, rootId],
          )
        ).rows;
        if (changed.length !== new Set(ids).size)
          throw new StoreError("conflict");
        for (const f of changed)
          await auditedFolder(
            { id: f.id, version: String(f.version) },
            f.id === rootId
              ? audit
              : { ...audit, details: { trashEntryId: rootId } },
          );
      },
      /**
       * GitHub #16: the folders of the Trash entry `rootId` (the root
       * first, then by id), or an empty list when it is no Trash entry.
       */
      async trashEntry(rootId) {
        requireUuid(rootId);
        return (
          await tx.query(
            "SELECT id FROM folders WHERE deleted_root_id=$1 ORDER BY id=$1 DESC,id",
            [rootId],
          )
        ).rows.map((r) => r.id);
      },
      /** GitHub #16: the documents deleted with the Trash entry `rootId`. */
      async trashDocuments(rootId) {
        requireUuid(rootId);
        return (
          await tx.query(
            "SELECT id FROM documents WHERE deleted_with_folder_id=$1 ORDER BY id",
            [rootId],
          )
        ).rows.map((r) => r.id);
      },
      /**
       * GitHub #16: takes every folder of the Trash entry `rootId` out of the
       * Trash, each with a version advance, a `folder.restore` audit row
       * and a `folder.policy.changed` event (the caller restores the
       * documents). A folder that changed state since the read is a
       * `conflict`.
       */
      async untrash({ rootId, ids, audit }) {
        tx.policyWrite();
        if (!audit?.actorId || !audit?.action || !audit?.requestId)
          throw new StoreError("invalid-input");
        requireUuid(rootId);
        const changed = (
          await tx.query(
            "UPDATE folders SET deleted_at=NULL,deleted_by=NULL,deleted_root_id=NULL,version=version+1 WHERE deleted_root_id=$1 AND id=ANY($2::uuid[]) RETURNING id,version",
            [rootId, ids],
          )
        ).rows;
        if (changed.length !== new Set(ids).size)
          throw new StoreError("conflict");
        for (const f of changed)
          await auditedFolder(
            { id: f.id, version: String(f.version) },
            f.id === rootId
              ? audit
              : { ...audit, details: { trashEntryId: rootId } },
          );
      },
      /**
       * Renames a folder (never a Personal root) on the locked row: the
       * version precondition, the new name and an audit row. Not a policy
       * change: no policy epoch advance and no event.
       */
      async rename({ id, expectedVersion, name, audit }) {
        tx.write();
        if (!audit?.actorId || !audit?.action || !audit?.requestId)
          throw new StoreError("invalid-input");
        const current = await tx.folders.get(id, { lock: true });
        precondition(current, expectedVersion);
        if (current.personalOwnerId != null)
          throw new StoreError("personal-root");
        await tx.query(
          "UPDATE folders SET name=$2,version=version+1 WHERE id=$1",
          [id, name],
        );
        const value = await tx.folders.get(id);
        await tx.audit.append({
          ...audit,
          resourceId: id,
          resourceVersion: value.version,
        });
        return value;
      },
      async move({ id, expectedVersion, parentId, audit }) {
        tx.policyWrite();
        const current = await tx.folders.get(id, { lock: true });
        precondition(current, expectedVersion);
        await tx.query(
          "UPDATE folders SET parent_id=$2,version=version+1 WHERE id=$1",
          [id, parentId],
        );
        return auditedFolder(await tx.folders.get(id), audit);
      },
    },
    grants: {
      async list(folderId) {
        return (
          await tx.query(
            "SELECT * FROM folder_grants WHERE folder_id=$1 ORDER BY id",
            [folderId],
          )
        ).rows.map(row);
      },
      async add({ folderId, tenantId, principalType, objectId, role }) {
        tx.policyWrite();
        return row(
          (
            await tx.query(
              "INSERT INTO folder_grants(id,folder_id,tenant_id,principal_type,object_id,role) VALUES($1,$2,$3,$4,$5,$6) RETURNING *",
              [randomUUID(), folderId, tenantId, principalType, objectId, role],
            )
          ).rows[0],
        );
      },
    },
    audit: {
      async append({
        actorId,
        action,
        resourceId,
        resourceVersion = null,
        requestId,
        details = {},
      }) {
        tx.write();
        return row(
          (
            await tx.query(
              "INSERT INTO audit(id,actor_id,action,resource_id,resource_version,request_id,details) VALUES($1,$2,$3,$4,$5,$6,$7::jsonb) RETURNING *",
              [
                randomUUID(),
                actorId,
                action,
                resourceId,
                resourceVersion,
                requestId,
                JSON.stringify(details),
              ],
            )
          ).rows[0],
        );
      },
      /**
       * DG-323: whether `resourceId` has an audit row of `action` (a once-per-resource marker,
       * such as the starter story design move's, design-story-move.mjs). One indexed lookup.
       */
      async recorded({ resourceId, action }) {
        return (
          (
            await tx.query(
              "SELECT EXISTS(SELECT 1 FROM audit WHERE resource_id=$1 AND action=$2) AS found",
              [resourceId, action],
            )
          ).rows[0]?.found === true
        );
      },
      async list(resourceId) {
        return (
          await tx.query(
            "SELECT * FROM audit WHERE resource_id=$1 ORDER BY created_at,id",
            [resourceId],
          )
        ).rows.map(row);
      },
      /**
       * DG-499: one page of the audit record for the administrators' export,
       * oldest first in (created_at, id) order, `from` inclusive and `to`
       * exclusive, after the position `{createdAt, id}` of the previous page.
       * Only rows whose actor is a person of `tenantId`. `actionPrefix` is
       * compared with starts_with, never LIKE, so `%`, `_` and `\` in it are
       * plain characters. `createdAt` keeps the stored microseconds, so a
       * position never skips a row that shares a millisecond with the last.
       */
      async page({
        tenantId,
        from,
        to,
        actionPrefix = null,
        actorId = null,
        after = null,
        limit,
      }) {
        if (!Number.isSafeInteger(limit) || limit < 1 || limit > 101)
          throw new StoreError("invalid-input");
        return (
          await tx.query(
            `SELECT a.id,
                to_char(a.created_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS created_at,
                a.action, a.actor_id, s.display_name AS actor_name, a.resource_id,
                a.resource_version::text AS resource_version, a.request_id, a.api_key_id, a.details
              FROM audit a JOIN subjects s ON s.id=a.actor_id
              WHERE s.tenant_id=$1 AND a.created_at>=$2::timestamptz AND a.created_at<$3::timestamptz
                AND ($4::text IS NULL OR starts_with(a.action,$4::text))
                AND ($5::uuid IS NULL OR a.actor_id=$5::uuid)
                AND ($6::timestamptz IS NULL OR (a.created_at,a.id)>($6::timestamptz,$7::uuid))
              ORDER BY a.created_at,a.id LIMIT $8`,
            [
              tenantId,
              from,
              to,
              actionPrefix,
              actorId,
              after?.createdAt ?? null,
              after?.id ?? null,
              limit,
            ],
          )
        ).rows.map((value) => ({
          id: value.id,
          createdAt: value.created_at,
          action: value.action,
          actor: { id: value.actor_id, displayName: value.actor_name },
          resourceId: value.resource_id,
          resourceVersion:
            value.resource_version === null
              ? null
              : Number(value.resource_version),
          requestId: value.request_id,
          apiKeyId: value.api_key_id ?? null,
          details: value.details ?? {},
        }));
      },
    },
    outbox: {
      enqueue(event) {
        tx.write();
        tx.enqueue(event);
      },
      async list({ after = "0", limit = 50 } = {}) {
        if (
          !/^\d+$/.test(after) ||
          !Number.isInteger(limit) ||
          limit < 1 ||
          limit > 100
        )
          throw new StoreError("invalid-input");
        return (
          await tx.query(
            "SELECT * FROM event_outbox WHERE sequence>$1 ORDER BY sequence LIMIT $2",
            [after, limit],
          )
        ).rows.map(row);
      },
      /**
       * DG-339 (event time): the newest access mark at or above `from` that
       * concerns `subjectId` (a tenant-wide mark or that person's own), as a
       * decimal string, or null when there is none. The change stream
       * withholds from that person every event at or below it (migration
       * 087). One statement over the two partial indexes.
       */
      async accessFence({ from, subjectId }) {
        if (typeof from !== "string" || !/^\d+$/.test(from))
          throw new StoreError("invalid-input");
        const value = (
          await tx.query(
            "SELECT GREATEST((SELECT max(clock_sequence) FROM access_marks WHERE subject_id IS NULL AND clock_sequence>=$1),(SELECT max(clock_sequence) FROM access_marks WHERE subject_id=$2 AND clock_sequence>=$1))::text AS fence",
            [from, subjectId],
          )
        ).rows[0]?.fence;
        if (value == null) return null;
        if (typeof value !== "string" || !/^(0|[1-9][0-9]{0,18})$/.test(value))
          throw new StoreError("store-unavailable");
        return value;
      },
      /**
       * DG-339 (event-time refinements): deletes up to `limit` access marks
       * recorded before `before` that are not the newest of their group (the
       * tenant-wide marks, or one person's), oldest first, and returns how
       * many. `accessFence` reads only each group's newest mark at or above
       * a position, so no reader's result changes at any position; the
       * database refuses to delete the newest of a group (migration 090).
       * One statement.
       */
      async pruneAccessMarks({ before, limit }) {
        tx.write();
        if (
          !(before instanceof Date) ||
          !Number.isFinite(+before) ||
          !Number.isInteger(limit) ||
          limit < 1 ||
          limit > 1000
        )
          throw new StoreError("invalid-input");
        return (
          await tx.query(
            "DELETE FROM access_marks WHERE id IN(SELECT id FROM (SELECT id,clock_sequence,recorded_at,row_number() OVER (PARTITION BY subject_id ORDER BY clock_sequence DESC,id DESC) AS place FROM access_marks) r WHERE r.place>1 AND r.recorded_at<$1 ORDER BY r.clock_sequence,r.id LIMIT $2)",
            [before, limit],
          )
        ).rowCount;
      },
      /**
       * DG-339 (owner decision 2026-11-12): records release `version` as
       * announced and, only when this call added the record, writes one
       * payload-free `release.available` event (no resource; it reaches every
       * signed-in reader). Returns whether it announced. A replica starting
       * the same version at the same time waits on the primary key and then
       * adds nothing; a restart of an announced version adds nothing
       * (migration 091).
       */
      async announceRelease({ version }) {
        tx.write();
        if (
          typeof version !== "string" ||
          !/^[a-zA-Z0-9._+-]{1,128}$/.test(version)
        )
          throw new StoreError("invalid-input");
        const added = (
          await tx.query(
            "INSERT INTO release_announcements(version) VALUES($1) ON CONFLICT (version) DO NOTHING",
            [version],
          )
        ).rowCount;
        if (added !== 1) return false;
        tx.enqueue({
          type: "release.available",
          resourceId: null,
          requestId: `release-${randomUUID()}`,
        });
        return true;
      },
      /**
       * DG-338: the last sequence the event clock handed out, as a decimal
       * string. Every event at or below it is committed: the clock row is
       * locked from its update to the commit of the events it numbered, so
       * sequences commit in order.
       */
      async head() {
        const value = (
          await tx.query(
            "SELECT sequence::text AS sequence FROM event_clock WHERE singleton=true",
          )
        ).rows[0]?.sequence;
        if (typeof value !== "string" || !/^(0|[1-9][0-9]{0,18})$/.test(value))
          throw new StoreError("store-unavailable");
        return value;
      },
    },
    assets: {
      /** `id`, when given, is the caller's fresh UUID (DG-388: an imported draft names its pictures before they are stored). */
      async createValidated({
        id,
        objectKey,
        contentHash,
        byteLength,
        contentType,
      }) {
        if (id !== undefined) requireUuid(id);
        tx.write();
        return row(
          (
            await tx.query(
              "INSERT INTO asset_objects(id,object_key,content_hash,byte_length,content_type,status) VALUES($1,$2,$3,$4,$5,'validated') RETURNING *",
              [
                id ?? randomUUID(),
                objectKey,
                contentHash,
                byteLength,
                contentType,
              ],
            )
          ).rows[0],
        );
      },
      async get(id) {
        return requireRow(
          (await tx.query("SELECT * FROM asset_objects WHERE id=$1", [id]))
            .rows[0],
        );
      },
      async linkRevision(revisionId, assetId) {
        tx.write();
        await tx.query(
          "INSERT INTO revision_assets(revision_id,asset_id) VALUES($1,$2)",
          [revisionId, assetId],
        );
      },
    },
    idempotency: {
      async lockOnly(identity) {
        const values = idempotencyIdentity(identity);
        tx.write();
        await tx.query("SELECT pg_advisory_xact_lock(hashtextextended($1,0))", [
          JSON.stringify(values),
        ]);
      },
      async getBounded({ ...identity }) {
        const cap = metadataAllowance(identity.maxBytes),
          values = idempotencyIdentity(identity);
        const size = (
          await tx.query(
            "SELECT octet_length(canonical_catalog_json(result))::bigint AS result_bytes,octet_length(canonical_catalog_json(jsonb_build_object('fingerprint',fingerprint,'result',result)))::bigint AS bytes FROM idempotency_results WHERE tenant_id=$1 AND actor_id=$2 AND operation=$3 AND key=$4",
            values,
          )
        ).rows[0];
        if (!size) return { record: null, metadataBytes: "0" };
        if (
          BigInt(size.result_bytes) > BigInt(REVIEW_RESULT_MAX_BYTES) ||
          BigInt(size.bytes) > cap
        )
          throw new StoreError("capacity-exceeded");
        const record = (
          await tx.query(
            "SELECT fingerprint,result FROM idempotency_results WHERE tenant_id=$1 AND actor_id=$2 AND operation=$3 AND key=$4 AND octet_length(canonical_catalog_json(result))<=$5 AND octet_length(canonical_catalog_json(jsonb_build_object('fingerprint',fingerprint,'result',result)))<=$6",
            [...values, REVIEW_RESULT_MAX_BYTES, cap.toString()],
          )
        ).rows[0];
        if (!record || !/^sha256:[a-f0-9]{64}$/.test(record.fingerprint))
          throw new StoreError("unavailable");
        try {
          IDEMPOTENT_RESULTS[identity.operation](record.result);
        } catch (cause) {
          throw new StoreError("unavailable", { cause });
        }
        return { record, metadataBytes: String(size.bytes) };
      },
      async putBounded({ ...input }) {
        idempotencyIdentity(input);
        IDEMPOTENT_RESULTS[input.operation](input.result);
        const bytes = Buffer.byteLength(
          canonicalMetadata({
            fingerprint: input.fingerprint,
            result: input.result,
          }),
        );
        if (
          !/^sha256:[a-f0-9]{64}$/.test(input.fingerprint) ||
          BigInt(bytes) > metadataAllowance(input.maxBytes)
        )
          throw new StoreError("capacity-exceeded");
        await tx.idempotency.put(input);
        return { metadataBytes: String(bytes) };
      },
      async lock({ tenantId, actorId, operation, key }) {
        tx.write();
        await tx.query("SELECT pg_advisory_xact_lock(hashtextextended($1,0))", [
          JSON.stringify([tenantId, actorId, operation, key]),
        ]);
        return tx.idempotency.get({ tenantId, actorId, operation, key });
      },
      async get({ tenantId, actorId, operation, key }) {
        return row(
          (
            await tx.query(
              "SELECT * FROM idempotency_results WHERE tenant_id=$1 AND actor_id=$2 AND operation=$3 AND key=$4",
              [tenantId, actorId, operation, key],
            )
          ).rows[0],
        );
      },
      async put({ tenantId, actorId, operation, key, fingerprint, result }) {
        tx.write();
        await tx.query(
          "INSERT INTO idempotency_results(tenant_id,actor_id,operation,key,fingerprint,result) VALUES($1,$2,$3,$4,$5,$6::jsonb)",
          [
            tenantId,
            actorId,
            operation,
            key,
            fingerprint,
            JSON.stringify(result),
          ],
        );
      },
      /**
       * DG-521: deletes up to `limit` (1 to 1000) stored answers older than
       * the 7-day replay window, the oldest first, and returns how many.
       * The runtime holds no DELETE on idempotency_results: the one delete
       * path is the SECURITY DEFINER function of migration 126, with the
       * window fixed inside it, and the database refuses deleting a younger
       * row for every role. One statement.
       */
      async prune({ limit }) {
        tx.write();
        if (!Number.isInteger(limit) || limit < 1 || limit > 1000)
          throw new StoreError("invalid-input");
        const deleted = (
          await tx.query(
            "SELECT public.prune_idempotency_results($1)::int AS deleted",
            [limit],
          )
        ).rows[0]?.deleted;
        if (!Number.isSafeInteger(deleted) || deleted < 0)
          throw new StoreError("unavailable");
        return deleted;
      },
    },
    proposals: {
      /**
       * DG-567: the earlier proposals of proposal `id`'s copy to the same target by the same
       * author that a combine withdrew (decision comment `comment`) or that had changes
       * requested, newest first, at most five.
       */
      async replacedBefore(id, comment) {
        requireUuid(id);
        return (
          await tx.query(
            "SELECT q.id FROM proposals q JOIN proposals p ON p.id=$1 WHERE q.submitted_document_id=p.submitted_document_id AND q.target_document_id=p.target_document_id AND q.author_id=p.author_id AND q.id<>p.id AND q.created_at<p.created_at AND (q.status='changes-requested' OR (q.status='withdrawn' AND q.decision_comment=$2)) ORDER BY q.created_at DESC,q.id DESC LIMIT 5",
            [id, comment],
          )
        ).rows.map((r) => r.id);
      },
      /**
       * Whether approving proposal `id` may register a catalog slot
       * (DG-129): a proposal into a folder of a catalog entry. It picks the
       * approval's policy lock only; false for an unknown proposal.
       */
      async registersCatalog(id) {
        requireUuid(id);
        return (
          (
            await tx.query(
              "SELECT 1 FROM proposals p JOIN documents d ON d.id=p.submitted_document_id WHERE p.id=$1 AND p.target_document_id IS NULL AND d.kind='catalog-entry'",
              [id],
            )
          ).rows.length === 1
        );
      },
      async lockId(id) {
        requireUuid(id);
        tx.write();
        requireRow(
          (
            await tx.query("SELECT id FROM proposals WHERE id=$1 FOR UPDATE", [
              id,
            ])
          ).rows[0],
        );
      },
      async decide({
        id,
        expectedVersion,
        decision,
        actorId,
        decisionAt,
        comment,
        createdDocumentId = null,
        createdRevisionId = null,
        approvedRevisionId = null,
        audit,
      }) {
        requireUuid(id);
        requireUuid(actorId);
        // DG-181 (decision 4): a document approval may publish a revision of
        // the target the approval appended, naming the Public copies of the
        // parts a folder publication made, instead of the submitted one.
        if (approvedRevisionId !== null) requireUuid(approvedRevisionId);
        // A folder proposal's approval records the document it created.
        if ((createdDocumentId === null) !== (createdRevisionId === null))
          throw new StoreError("invalid-input");
        if (createdDocumentId !== null)
          [createdDocumentId, createdRevisionId].forEach(requireUuid);
        validateMetadata(comment, 4000, 16000);
        const status = {
          "request-changes": "changes-requested",
          reject: "rejected",
          withdraw: "withdrawn",
          approve: "approved",
        }[decision];
        if (
          !status ||
          !Number.isFinite(decisionAt) ||
          audit?.actorId !== actorId ||
          (createdDocumentId !== null && status !== "approved") ||
          (approvedRevisionId !== null &&
            (status !== "approved" || createdDocumentId !== null))
        )
          throw new StoreError("invalid-input");
        tx.write();
        // Only a folder approval names the created columns, so any other
        // decision is the statement of schemas before migration 021 (the
        // upgrade suites decide legacy proposals on such a schema).
        const created =
          createdDocumentId === null
            ? []
            : [createdDocumentId, createdRevisionId];
        const approved =
          approvedRevisionId === null ? [] : [approvedRevisionId];
        const updated = (
          await tx.query(
            `UPDATE proposals SET status=$3,decision_actor_id=$4,decision_at=$5,decision_comment=$6${created.length ? ",created_document_id=$7,created_revision_id=$8" : ""}${approved.length ? ",approved_revision_id=$7" : ""},version=version+1 WHERE id=$1 AND version=$2 AND status='submitted' RETURNING id,version`,
            [
              id,
              expectedVersion,
              status,
              actorId,
              new Date(decisionAt),
              comment,
              ...created,
              ...approved,
            ],
          )
        ).rows[0];
        if (!updated) throw new StoreError("precondition-failed");
        const value = row(updated);
        await tx.audit.append({
          ...audit,
          resourceId: id,
          resourceVersion: value.version,
        });
        return value;
      },
      async get(id, { lock = false } = {}) {
        if (lock) tx.write();
        const value = requireRow(
          (
            await tx.query(
              `SELECT * FROM proposals WHERE id=$1${lock ? " FOR UPDATE" : ""}`,
              [id],
            )
          ).rows[0],
        );
        const metadata = requireRow(
          (
            await tx.query(
              "SELECT * FROM proposal_display_metadata WHERE proposal_id=$1",
              [id],
            )
          ).rows[0],
        );
        value.displayMetadata = {
          status: metadata.status,
          title: metadata.submittedTitle,
          kind: metadata.submittedKind,
          summary: metadata.submissionSummary,
        };
        return value;
      },
      /**
       * DG-315: the revision of `sourceDocumentId` that the latest
       * publication of `publicDocumentId` approved from it (a proposal from
       * the one to the other, or the folder proposal that created it), or
       * null when none did.
       */
      async lastReceived(sourceDocumentId, publicDocumentId) {
        requireUuid(sourceDocumentId);
        requireUuid(publicDocumentId);
        return (
          (
            await tx.query(
              "SELECT p.submitted_revision_id FROM publications pub JOIN proposals p ON p.id=pub.proposal_id WHERE pub.document_id=$2 AND p.submitted_document_id=$1 ORDER BY pub.number DESC LIMIT 1",
              [sourceDocumentId, publicDocumentId],
            )
          ).rows[0]?.submitted_revision_id ?? null
        );
      },
      /**
       * DG-574: the proposal behind `lastReceived`: the latest one from
       * `sourceDocumentId` that `publicDocumentId` published, or null.
       */
      async lastDelivery(sourceDocumentId, publicDocumentId) {
        requireUuid(sourceDocumentId);
        requireUuid(publicDocumentId);
        return (
          (
            await tx.query(
              "SELECT p.id FROM publications pub JOIN proposals p ON p.id=pub.proposal_id WHERE pub.document_id=$2 AND p.submitted_document_id=$1 ORDER BY pub.number DESC LIMIT 1",
              [sourceDocumentId, publicDocumentId],
            )
          ).rows[0]?.id ?? null
        );
      },
      /**
       * DG-315: whether `basePublicationId` is a publication of
       * `publicDocumentId` and every later publication of it was made by a
       * proposal submitted from `sourceDocumentId` (so that document's head,
       * written on top of everything it delivered, carries all of them).
       */
      async deliveredSince(
        sourceDocumentId,
        publicDocumentId,
        basePublicationId,
      ) {
        requireUuid(sourceDocumentId);
        requireUuid(publicDocumentId);
        requireUuid(basePublicationId);
        return (
          (
            await tx.query(
              "SELECT EXISTS(SELECT 1 FROM publications WHERE id=$3 AND document_id=$2) AND NOT EXISTS(SELECT 1 FROM publications later JOIN publications b ON b.id=$3 LEFT JOIN proposals p ON p.id=later.proposal_id WHERE later.document_id=$2 AND later.number>b.number AND p.submitted_document_id IS DISTINCT FROM $1) AS ok",
              [sourceDocumentId, publicDocumentId, basePublicationId],
            )
          ).rows[0]?.ok === true
        );
      },
      async insert({
        targetDocumentId = null,
        targetFolderId = null,
        submittedDocumentId,
        submittedRevisionId,
        expectedPublicationId = null,
        authorId,
        tenantId,
        submittedTitle,
        submittedKind,
        submissionSummary,
        audit,
        resealedRevisionId = null,
        redrawDesign = null,
      }) {
        // Exactly one target: a shared document, or a folder (DG-128).
        if ((targetDocumentId === null) === (targetFolderId === null))
          throw new StoreError("invalid-input");
        // DG-437 (migration 098): a reseal names the revision it publishes
        // again; only a document proposal does.
        if (resealedRevisionId !== null) {
          requireUuid(resealedRevisionId);
          if (targetDocumentId === null) throw new StoreError("invalid-input");
        }
        // DG-610 (migration 178): the official design the Public copy is
        // redrawn with. A reseal publishes its exact bytes again.
        if (
          redrawDesign !== null &&
          (typeof redrawDesign !== "string" ||
            !DESIGN_NAME.test(redrawDesign) ||
            redrawDesign === FOLLOW_KEYWORD ||
            resealedRevisionId !== null)
        )
          throw new StoreError("invalid-input");
        tx.write();
        const id = randomUUID();
        // Only the target that is set is named; the other stays NULL. A
        // document proposal is thus the statement of schemas before migration
        // 021 (the upgrade suites seed legacy proposals on such a schema).
        const targetColumn =
          targetFolderId === null ? "target_document_id" : "target_folder_id";
        // The resealed revision and the redraw are named only when set, so
        // every other proposal is the statement of schemas before migrations
        // 098 and 178. Never both.
        const extraColumn =
          resealedRevisionId !== null
            ? ",resealed_revision_id"
            : redrawDesign !== null
              ? ",redraw_design"
              : "";
        const extra = resealedRevisionId ?? redrawDesign;
        const value = row(
          (
            await tx.query(
              `INSERT INTO proposals(id,${targetColumn},submitted_document_id,submitted_revision_id,expected_publication_id,author_id,status,comment${extraColumn}) VALUES($1,$2,$3,$4,$5,$6,'submitted',$7${extra === null ? "" : ",$8"}) RETURNING *`,
              [
                id,
                targetDocumentId ?? targetFolderId,
                submittedDocumentId,
                submittedRevisionId,
                expectedPublicationId,
                authorId,
                "",
                ...(extra === null ? [] : [extra]),
              ],
            )
          ).rows[0],
        );
        // DG-523 (P2): a document still holding a legacy title over 512
        // characters or 2048 bytes is refused here (invalid-input), before
        // anything is recorded: the captured title must equal the document's
        // (migration 071) and fit the display CHECK (migration 004). Renaming
        // it to a title within the cap lets it be proposed.
        validateMetadata(submittedTitle, 512, 2048, true);
        validateMetadata(submissionSummary, 4000, 16000);
        await tx.query(
          "INSERT INTO proposal_display_metadata(proposal_id,tenant_id,status,submitted_title,submitted_kind,submission_summary) VALUES($1,$2,'recorded',$3,$4,$5)",
          [id, tenantId, submittedTitle, submittedKind, submissionSummary],
        );
        await tx.audit.append({
          ...audit,
          resourceId: id,
          resourceVersion: value.version,
        });
        tx.outbox.enqueue({
          type: "document.changed",
          resourceId: targetDocumentId ?? submittedDocumentId,
          requestId: audit.requestId,
        });
        value.displayMetadata = {
          status: "recorded",
          title: submittedTitle,
          kind: submittedKind,
          summary: submissionSummary,
        };
        return value;
      },
    },
    publications: {
      async nextNumber({ documentId }) {
        requireUuid(documentId);
        const result = (
          await tx.query(
            "SELECT number FROM publications WHERE document_id=$1 ORDER BY number DESC LIMIT 1",
            [documentId],
          )
        ).rows[0];
        const next = BigInt(result?.number ?? 0) + 1n;
        if (next > BigInt(Number.MAX_SAFE_INTEGER))
          throw new StoreError("capacity-exceeded");
        return next.toString();
      },
      async get(id) {
        const value = requireRow(
          (await tx.query("SELECT * FROM publications WHERE id=$1", [id]))
            .rows[0],
        );
        const metadata = requireRow(
          (
            await tx.query(
              "SELECT m.*,r.submission_summary FROM publication_display_metadata m JOIN proposal_display_metadata r ON r.proposal_id=m.source_reviewed_proposal_id WHERE publication_id=$1",
              [id],
            )
          ).rows[0],
        );
        value.displayMetadata = {
          status: metadata.status,
          title: metadata.title,
          kind: metadata.kind,
          summary: metadata.submissionSummary,
        };
        value.manifest = await tx.catalogs.manifest(value.revisionId);
        value.dependencies = await tx.dependencies.list(value.revisionId);
        return value;
      },
      async insert({
        tenantId,
        documentId,
        number,
        revisionDocumentId,
        revisionId,
        proposalId,
        authorId,
        approverId,
        rendererVersion,
        artifactAssetId = null,
        boundedReturn = false,
        audit,
      }) {
        tx.write();
        // DG-339: a folder reader reads a head only once it is published,
        // so a publication can widen access outside the policy epoch; the
        // change stream withholds every earlier event from every reader.
        tx.markAccess();
        const id = randomUUID();
        await tx.query(
          "INSERT INTO publications(id,document_id,number,revision_document_id,revision_id,proposal_id,author_id,approver_id,renderer_version,artifact_asset_id) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) RETURNING *",
          [
            id,
            documentId,
            number,
            revisionDocumentId,
            revisionId,
            proposalId,
            authorId,
            approverId,
            rendererVersion,
            artifactAssetId,
          ],
        );
        await tx.query(
          "INSERT INTO publication_dependencies(publication_id,reference,kind,document_id,revision_id,content_hash,hash_meaning,source_publication_id,source_target_document_id) SELECT $1,reference,kind,document_id,dependency_revision_id,content_hash,hash_meaning,source_publication_id,source_target_document_id FROM revision_dependencies WHERE revision_id=$2",
          [id, revisionId],
        );
        const captured = await tx.query(
          "INSERT INTO publication_display_metadata(publication_id,tenant_id,source_reviewed_proposal_id,status,title,kind) SELECT $1,$2,proposal_id,'recorded',submitted_title,submitted_kind FROM proposal_display_metadata WHERE proposal_id=$3 AND tenant_id=$2 AND status='recorded' RETURNING publication_id,kind",
          [id, tenantId, proposalId],
        );
        if (captured.rowCount !== 1) throw new StoreError("invalid-input");
        // DG-590: whichever way leads here, a form that may not be stored today (one that hides
        // who answered, which only a whole history's restore brings back) is never published.
        if (captured.rows[0].kind === "form") {
          const { rows } = await tx.query(
            "SELECT source_bytes FROM revisions WHERE id=$1::uuid",
            [revisionId],
          );
          refuseFormSource(
            "form",
            new TextDecoder("utf-8", { fatal: true }).decode(
              requireRow(rows[0]).sourceBytes,
            ),
          );
        }
        await tx.audit.append({ ...audit, resourceId: id });
        tx.outbox.enqueue({
          type: "publication.created",
          resourceId: documentId,
          requestId: audit.requestId,
        });
        return boundedReturn ? { id } : tx.publications.get(id);
      },
    },
  };
}
