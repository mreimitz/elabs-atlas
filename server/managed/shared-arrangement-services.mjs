import { randomUUID } from "node:crypto";
import { StoreError } from "./store-errors.mjs";
import { requireUuid } from "./facts.mjs";
import { createServiceContext, validateRequest } from "./service-context.mjs";
import { validateManagedModel } from "./projections.mjs";
import { authoringDto, folderDto } from "./folder-services.mjs";
import { curatedRootSlot } from "./area-slots.mjs";
import { effectiveDocumentAccess } from "./policy.mjs";
import * as tags from "./preconditions.mjs";

/**
 * DG-300: Shared with me as each person's own tree. Per-person state beside
 * the folder tree (`public.shared_arrangement_folders`,
 * `public.shared_placements`, migration 059), never part of it:
 *
 * - `listFolders`, `createFolder`, `updateFolder` (rename and/or move),
 *   `deleteFolder`: the caller's own folders in Shared with me. Every query
 *   binds `subject_id` to the caller, and both foreign keys carry it, so a
 *   folder of another person is `not-found` exactly like an unknown one.
 * - `moveItem`: where one of the caller's shared items sits: `top`,
 *   `everyone` (the "Shared with everyone" group, only for an item shared
 *   with Everyone signed in) or `folder` (one of the caller's own folders).
 * - `place`: adds `sharedPlacement` to the items of an authorized Shared
 *   page (GET /api/v1/shared, MCP `shared_list`).
 *
 * The set of shared items is never decided here: it stays the Shared
 * listing's rule (read-services `shared`: a top-most folder the caller can
 * read through a grant to them, their groups or Everyone signed in, or their
 * ownership, outside their own Personal tree and the Public root). `moveItem`
 * repeats that rule for the one item in its transaction, so nothing that is
 * not in the caller's Shared listing can be placed. Placing grants, widens
 * or narrows nothing, and the original's owner sees no change.
 *
 * Placement rule (`placementOf`): an item without a valid row sits in the
 * group when it is shared with Everyone signed in, else at the top. A row
 * remembers `basis`, the ids of the grant rows on the item that gave the
 * caller access when it was placed, and counts only while one of them still
 * exists (or both sets are empty: access through ownership only). Grant
 * replacement keeps the row id of an unchanged principal and deletes the
 * row of a removed one, so access withdrawn and granted again comes back
 * loose at the top without any write on the sharing path. There is no
 * remove: an item leaves Shared with me only when its access ends.
 *
 * Privacy: no audit row, no event, no search entry and no operator export
 * names these tables; no administrator route reads them. Only the nightly
 * backup export reads them (owner decision 2026-11-01).
 * API-key actors are accepted (MCP acts as the key's person); the HTTP
 * routes are session-only. Writes are refused during read-only
 * directory-outage grace (503 `session-read-only`). One person's
 * arrangement writes are serialized by a transaction advisory lock, so two
 * concurrent folder moves cannot race into a cycle.
 */
export const SHARED_ARRANGEMENT_LIMITS = Object.freeze({
  maxFolders: 1000,
  maxDepth: 16,
});
export const SHARED_ARRANGEMENT_METHODS = Object.freeze([
  "listFolders",
  "createFolder",
  "updateFolder",
  "deleteFolder",
  "moveItem",
  "place",
  "placeWithin",
  "listDocuments",
]);

/** Grant object ids are UUIDs; any other group id cannot match one. */
export function groupIdsOf(actor) {
  const groups = Array.isArray(actor?.groupIds) ? actor.groupIds : [];
  if (groups.length > 10000) throw new StoreError("invalid-input");
  return groups.filter(
    (g) =>
      typeof g === "string" &&
      /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(
        g,
      ),
  );
}

/**
 * Where an item sits. `stored` is the caller's row (`{area, folderId,
 * basis}`) or null; `basis` the ids of the grant rows that give the caller
 * access now; `everyone` whether one of them is Everyone signed in.
 */
export function placementOf({ stored, basis, everyone }) {
  const fallback = {
    area: everyone ? "everyone" : "top",
    sharedWithEveryone: everyone,
  };
  if (!stored) return fallback;
  const now = new Set(basis);
  const valid =
    stored.basis.length === 0
      ? now.size === 0
      : stored.basis.some((id) => now.has(id));
  if (!valid) return fallback;
  if (stored.area === "folder")
    return {
      area: "folder",
      folderId: stored.folderId,
      sharedWithEveryone: everyone,
    };
  if (stored.area === "everyone" && !everyone)
    return { area: "top", sharedWithEveryone: false };
  return { area: stored.area, sharedWithEveryone: everyone };
}

/**
 * The grant rows on each item that give the actor access, and Everyone.
 * Exported for the DB test that compares `folderAccessAndPlacements` with it.
 */
export async function accessOf(tx, tenantId, actor, itemIds) {
  if (!itemIds.length) return new Map();
  const { rows } = await tx.query(
    `SELECT g.folder_id AS item_id,
            array_agg(g.id ORDER BY g.id) AS ids,
            bool_or(g.principal_type = 'everyone-signed-in') AS everyone
       FROM public.folder_grants g
      WHERE g.tenant_id = $1
        AND g.folder_id = ANY($2::uuid[])
        AND ((g.principal_type = 'user' AND g.object_id = $3)
          OR (g.principal_type = 'group' AND g.object_id = ANY($4::uuid[]))
          OR (g.principal_type = 'everyone-signed-in' AND g.object_id = $1))
      GROUP BY g.folder_id`,
    [tenantId, itemIds, actor.objectId, groupIdsOf(actor)],
  );
  return new Map(
    rows.map((r) => [
      r.item_id,
      { basis: [...r.ids], everyone: r.everyone === true },
    ]),
  );
}

/**
 * DG-337: `accessOf` for these folders and the actor's stored placements of
 * them (`subjectId`'s), in one statement (it was two): `{ access, stored }`,
 * `access` as `accessOf` returns it, `stored` each placement's `{ area,
 * folderId, basis }` by item id.
 */
export async function folderAccessAndPlacements(
  tx,
  tenantId,
  actor,
  subjectId,
  itemIds,
) {
  const access = new Map(),
    stored = new Map();
  if (!itemIds.length) return { access, stored };
  const { rows } = await tx.query(
    `SELECT 'a' AS batch_kind, g.folder_id AS item_id,
            array_agg(g.id ORDER BY g.id) AS ids,
            bool_or(g.principal_type = 'everyone-signed-in') AS everyone,
            NULL::text AS area, NULL::uuid AS folder_id, NULL::uuid[] AS basis
       FROM public.folder_grants g
      WHERE g.tenant_id = $1
        AND g.folder_id = ANY($2::uuid[])
        AND ((g.principal_type = 'user' AND g.object_id = $3)
          OR (g.principal_type = 'group' AND g.object_id = ANY($4::uuid[]))
          OR (g.principal_type = 'everyone-signed-in' AND g.object_id = $1))
      GROUP BY g.folder_id
     UNION ALL
     SELECT 'p', item_id, NULL, NULL, area, folder_id, basis
       FROM public.shared_placements
      WHERE subject_id = $5 AND item_kind = 'folder'
        AND item_id = ANY($2::uuid[])`,
    [tenantId, itemIds, actor.objectId, groupIdsOf(actor), subjectId],
  );
  for (const r of rows)
    if (r.batch_kind === "a")
      access.set(r.item_id, {
        basis: [...r.ids],
        everyone: r.everyone === true,
      });
    else
      stored.set(r.item_id, {
        area: r.area,
        folderId: r.folder_id,
        basis: [...r.basis],
      });
  return { access, stored };
}

/**
 * DG-301: the asset grant rows on each document that give the actor access,
 * and whether one is Everyone signed in (as `accessOf` for folders).
 */
async function assetAccessOf(tx, tenantId, actor, documentIds) {
  if (!documentIds.length) return new Map();
  const { rows } = await tx.query(
    `SELECT g.document_id AS item_id,
            array_agg(g.id ORDER BY g.id) AS ids,
            bool_or(g.principal_type = 'everyone-signed-in') AS everyone
       FROM public.asset_grants g
      WHERE g.tenant_id = $1
        AND g.document_id = ANY($2::uuid[])
        AND ((g.principal_type = 'user' AND g.object_id = $3)
          OR (g.principal_type = 'group' AND g.object_id = ANY($4::uuid[]))
          OR (g.principal_type = 'everyone-signed-in' AND g.object_id = $1))
      GROUP BY g.document_id`,
    [tenantId, documentIds, actor.objectId, groupIdsOf(actor)],
  );
  return new Map(
    rows.map((r) => [
      r.item_id,
      { basis: [...r.ids], everyone: r.everyone === true },
    ]),
  );
}
const documentCursor = {
  encode: (id) => Buffer.from(`d1:${id}`, "utf8").toString("base64url"),
  decode(cursor) {
    if (cursor === undefined || cursor === null) return null;
    if (typeof cursor !== "string" || cursor.length > 128)
      throw new StoreError("invalid-input");
    const text = Buffer.from(cursor, "base64url").toString("utf8");
    if (!text.startsWith("d1:")) throw new StoreError("invalid-input");
    return requireUuid(text.slice(3));
  },
};

const folderRow = (r) => ({
  id: r.id,
  parentId: r.parent_id,
  name: r.name,
  version: String(r.version),
  createdAt: new Date(r.created_at).toISOString(),
  updatedAt: new Date(r.updated_at).toISOString(),
});

export function createSharedArrangement(config) {
  const c = createServiceContext(config);
  const tenantId = requireUuid(config.tenantId);
  const etagOf = (row) =>
    tags.aggregateEtag({
      tenantId,
      kind: "shared-folder",
      id: row.id,
      version: row.version,
    });
  const dto = (row) =>
    validateManagedModel("SharedArrangementFolder", {
      id: row.id,
      parentId: row.parentId,
      name: row.name,
      createdAt: row.createdAt,
      updatedAt: row.updatedAt,
      etag: etagOf(row),
    });
  const subjectOf = (actor) => requireUuid(actor?.id);
  // One person's arrangement writes run one at a time.
  const serialize = (tx, subjectId) =>
    tx.query(`SELECT pg_advisory_xact_lock(hashtextextended($1, 0))`, [
      `atlas.shared-arrangement:${subjectId}`,
    ]);

  async function ownFolder(tx, subjectId, id) {
    const { rows } = await tx.query(
      `SELECT id, parent_id, name, version, created_at, updated_at
         FROM public.shared_arrangement_folders
        WHERE subject_id = $1 AND id = $2`,
      [subjectId, id],
    );
    if (!rows.length) throw new StoreError("not-found");
    return folderRow(rows[0]);
  }
  /** Levels from the top down to `id` (a top-level folder is 1). */
  async function depthOf(tx, subjectId, id) {
    const { rows } = await tx.query(
      `WITH RECURSIVE up(id, parent_id, n) AS (
         SELECT id, parent_id, 1 FROM public.shared_arrangement_folders
          WHERE subject_id = $1 AND id = $2
         UNION ALL
         SELECT f.id, f.parent_id, up.n + 1
           FROM public.shared_arrangement_folders f
           JOIN up ON f.id = up.parent_id AND f.subject_id = $1
          WHERE up.n <= $3)
       SELECT max(n)::int AS depth FROM up`,
      [subjectId, id, SHARED_ARRANGEMENT_LIMITS.maxDepth + 1],
    );
    return rows[0].depth ?? 0;
  }
  /** `id` and every folder below it, with each one's level below `id` (0). */
  async function subtreeOf(tx, subjectId, id) {
    const { rows } = await tx.query(
      `WITH RECURSIVE down(id, n) AS (
         SELECT id, 0 FROM public.shared_arrangement_folders
          WHERE subject_id = $1 AND id = $2
         UNION ALL
         SELECT f.id, down.n + 1
           FROM public.shared_arrangement_folders f
           JOIN down ON f.parent_id = down.id AND f.subject_id = $1)
       SELECT id, n FROM down`,
      [subjectId, id],
    );
    return rows;
  }
  async function begin(tx, actor) {
    const state = await c.authenticate(tx, actor, { effect: "mutation" });
    const subjectId = subjectOf(actor);
    await serialize(tx, subjectId);
    return { state, subjectId };
  }

  /**
   * Whether `itemId` is one of the actor's shared items now: the Shared
   * listing's rule for one folder (see the module comment). The access
   * `{basis, everyone}` when it is; `not-found` otherwise.
   */
  async function sharedItem(tx, actor, state, itemId) {
    const resource = { kind: "folder", id: itemId };
    const facts = await c.load(tx, actor, state, "folder.read", resource, {
      visibleParent: true,
    });
    c.decide(facts, actor, state.now, "folder.read", resource);
    const row = facts.folders?.[itemId];
    if (!row) throw new StoreError("not-found");
    if (folderDto(row, facts, actor, state.now).parentId !== null)
      throw new StoreError("not-found");
    // DG-299: neither curated root (Public, Catalog) is a Shared item.
    if (row.personalOwnerId === actor.id || curatedRootSlot(row.slot))
      throw new StoreError("not-found");
    const area = await tx.readModels.folders.personalArea({
      tenantId,
      id: itemId,
      maxDepth: c.settings.limits.maxFolderDepth - 1,
    });
    if (area === actor.id) throw new StoreError("not-found");
    const access = (await accessOf(tx, tenantId, actor, [itemId])).get(
      itemId,
    ) ?? { basis: [], everyone: false };
    if (!access.basis.length) {
      const { rows } = await tx.query(
        `SELECT 1 FROM public.folder_owners WHERE folder_id = $1 AND subject_id = $2`,
        [itemId, actor.id],
      );
      if (!rows.length) throw new StoreError("not-found");
    }
    return access;
  }

  /**
   * DG-301: whether `documentId` is a single shared item of the actor now:
   * a live, shared document the actor reads through the document's own
   * grants and not through its folder (one they can read lists it inside
   * that folder instead, so it is folded there), outside their own area.
   * The facts and the access `{basis, everyone}` when it is; null otherwise.
   */
  async function sharedDocumentOf(tx, actor, state, documentId, access) {
    if (!access?.basis.length) return null;
    const resource = { kind: "document", id: documentId };
    let facts;
    try {
      facts = await c.load(tx, actor, state, "document.read", resource);
    } catch (error) {
      if (error instanceof StoreError && error.code === "not-found")
        return null;
      throw error;
    }
    const d = facts.documents?.[documentId];
    if (!d || d.deletedAt != null || d.visibility !== "shared") return null;
    const reach = effectiveDocumentAccess({
      actor,
      documentId,
      facts,
      now: state.now,
    });
    if (!reach.allowed || reach.folderRole != null || reach.assetRole == null)
      return null;
    const area = await tx.readModels.folders.personalArea({
      tenantId,
      id: d.folderId,
      maxDepth: c.settings.limits.maxFolderDepth - 1,
    });
    if (area === actor.id) return null;
    return { facts, d };
  }

  // The Folder `items` with `sharedPlacement` added, read in `tx` (whose
  // session is already rechecked for `actor`).
  async function placed(tx, actor, items) {
    const ids = items.map((item) => requireUuid(item.id));
    const { access, stored } = await folderAccessAndPlacements(
      tx,
      tenantId,
      actor,
      subjectOf(actor),
      ids,
    );
    return items.map((item) => {
      const now = access.get(item.id) ?? { basis: [], everyone: false };
      return validateManagedModel("Folder", {
        ...item,
        sharedPlacement: placementOf({
          stored: stored.get(item.id) ?? null,
          basis: now.basis,
          everyone: now.everyone,
        }),
      });
    });
  }

  return Object.freeze({
    /**
     * DG-301 GET /api/v1/shared/documents: the single diagrams and documents
     * shared with the caller on their own (through the document's own
     * grants), each a `Document` with `sharedPlacement`, by id. A document
     * the caller also reads through its folder is not listed here: it is
     * found inside that folder. Hidden documents are never counted.
     */
    async listDocuments({ actor, cursor = null, limit = 100 }) {
      if (!Number.isInteger(limit) || limit < 1 || limit > 100)
        throw new StoreError("invalid-input");
      const after = documentCursor.decode(cursor);
      return c.store.read(async (tx) => {
        const state = await c.authenticate(tx, actor);
        const subjectId = subjectOf(actor);
        const items = [];
        let position = after,
          more = true;
        // Scan in id order until a page is full; grants the caller can no
        // longer use (folded, deleted, refused) are skipped, never counted.
        while (items.length < limit && more) {
          const { rows } = await tx.query(
            `SELECT DISTINCT g.document_id AS id
               FROM public.asset_grants g
              WHERE g.tenant_id = $1
                AND ($5::uuid IS NULL OR g.document_id > $5::uuid)
                AND ((g.principal_type = 'user' AND g.object_id = $2)
                  OR (g.principal_type = 'group' AND g.object_id = ANY($3::uuid[]))
                  OR (g.principal_type = 'everyone-signed-in' AND g.object_id = $1))
              ORDER BY g.document_id
              LIMIT $4`,
            [tenantId, actor.objectId, groupIdsOf(actor), limit + 1, position],
          );
          more = rows.length > limit;
          const ids = rows.slice(0, limit).map((r) => r.id);
          if (!ids.length) break;
          const access = await assetAccessOf(tx, tenantId, actor, ids);
          const stored = new Map(
            (
              await tx.query(
                `SELECT item_id, area, folder_id, basis
                   FROM public.shared_placements
                  WHERE subject_id = $1 AND item_kind = 'document'
                    AND item_id = ANY($2::uuid[])`,
                [subjectId, ids],
              )
            ).rows.map((r) => [
              r.item_id,
              { area: r.area, folderId: r.folder_id, basis: [...r.basis] },
            ]),
          );
          for (const id of ids) {
            position = id;
            const now = access.get(id);
            const shared = await sharedDocumentOf(tx, actor, state, id, now);
            if (shared === null) continue;
            items.push(
              validateManagedModel("Document", {
                ...authoringDto(shared.d, shared.facts),
                sharedPlacement: placementOf({
                  stored: stored.get(id) ?? null,
                  basis: now.basis,
                  everyone: now.everyone,
                }),
              }),
            );
            if (items.length === limit) {
              more = more || id !== ids.at(-1);
              break;
            }
          }
        }
        return validateManagedModel("SharedDocumentPage", {
          items,
          nextCursor: more && position ? documentCursor.encode(position) : null,
        });
      });
    },
    /** The caller's own folders, by parent then name; never anyone else's. */
    async listFolders({ actor }) {
      return c.store.read(async (tx) => {
        await c.authenticate(tx, actor);
        const { rows } = await tx.query(
          `SELECT id, parent_id, name, version, created_at, updated_at
             FROM public.shared_arrangement_folders
            WHERE subject_id = $1
            ORDER BY parent_id NULLS FIRST, lower(name), id
            LIMIT $2`,
          [subjectOf(actor), SHARED_ARRANGEMENT_LIMITS.maxFolders],
        );
        return validateManagedModel("SharedArrangementFolderList", {
          items: rows.map((r) => dto(folderRow(r))),
        });
      });
    },

    async createFolder({ actor, input }) {
      const body = validateRequest("CreateSharedArrangementFolder", input);
      return c.store.transaction(async (tx) => {
        const { subjectId } = await begin(tx, actor);
        const { rows: count } = await tx.query(
          `SELECT count(*)::int AS n FROM public.shared_arrangement_folders WHERE subject_id = $1`,
          [subjectId],
        );
        if (count[0].n >= SHARED_ARRANGEMENT_LIMITS.maxFolders)
          throw new StoreError("conflict");
        if (body.parentId !== null) {
          await ownFolder(tx, subjectId, body.parentId);
          if (
            (await depthOf(tx, subjectId, body.parentId)) >=
            SHARED_ARRANGEMENT_LIMITS.maxDepth
          )
            throw new StoreError("conflict");
        }
        const { rows } = await tx.query(
          `INSERT INTO public.shared_arrangement_folders
             (id, tenant_id, subject_id, parent_id, name)
           VALUES ($1, $2, $3, $4, $5)
           RETURNING id, parent_id, name, version, created_at, updated_at`,
          [randomUUID(), tenantId, subjectId, body.parentId, body.name],
        );
        const row = folderRow(rows[0]);
        return { value: dto(row), etag: etagOf(row) };
      });
    },

    async updateFolder({ actor, folderId, input, ifMatch }) {
      requireUuid(folderId);
      tags.validateIfMatch(ifMatch);
      const body = validateRequest("UpdateSharedArrangementFolder", input);
      return c.store.transaction(async (tx) => {
        const { subjectId } = await begin(tx, actor);
        const current = await ownFolder(tx, subjectId, folderId);
        tags.requireIfMatch({
          ifMatch,
          tenantId,
          kind: "shared-folder",
          id: folderId,
          lockedVersion: current.version,
        });
        const parentId = Object.hasOwn(body, "parentId")
          ? body.parentId
          : current.parentId;
        if (parentId !== current.parentId && parentId !== null) {
          await ownFolder(tx, subjectId, parentId);
          const below = await subtreeOf(tx, subjectId, folderId);
          // Into itself or one of its sub-folders.
          if (below.some((r) => r.id === parentId))
            throw new StoreError("conflict");
          const height = Math.max(...below.map((r) => r.n)) + 1;
          if (
            (await depthOf(tx, subjectId, parentId)) + height >
            SHARED_ARRANGEMENT_LIMITS.maxDepth
          )
            throw new StoreError("conflict");
        }
        const { rows } = await tx.query(
          `UPDATE public.shared_arrangement_folders
              SET name = $3, parent_id = $4, version = version + 1,
                  updated_at = clock_timestamp()
            WHERE subject_id = $1 AND id = $2
            RETURNING id, parent_id, name, version, created_at, updated_at`,
          [subjectId, folderId, body.name ?? current.name, parentId],
        );
        const row = folderRow(rows[0]);
        return { value: dto(row), etag: etagOf(row) };
      });
    },

    /**
     * Deletes the folder and every folder below it; every item placed in
     * any of them goes back to the top.
     */
    async deleteFolder({ actor, folderId, ifMatch }) {
      requireUuid(folderId);
      tags.validateIfMatch(ifMatch);
      return c.store.transaction(async (tx) => {
        const { subjectId } = await begin(tx, actor);
        const current = await ownFolder(tx, subjectId, folderId);
        tags.requireIfMatch({
          ifMatch,
          tenantId,
          kind: "shared-folder",
          id: folderId,
          lockedVersion: current.version,
        });
        const ids = (await subtreeOf(tx, subjectId, folderId)).map((r) => r.id);
        await tx.query(
          `UPDATE public.shared_placements
              SET area = 'top', folder_id = NULL, placed_at = clock_timestamp()
            WHERE subject_id = $1 AND folder_id = ANY($2::uuid[])`,
          [subjectId, ids],
        );
        await tx.query(
          `DELETE FROM public.shared_arrangement_folders WHERE subject_id = $1 AND id = $2`,
          [subjectId, folderId],
        );
        return {};
      });
    },

    /** Puts one shared item at the top, in the group or in an own folder. */
    async moveItem({ actor, itemId, input }) {
      requireUuid(itemId);
      const body = validateRequest("MoveSharedItem", input);
      return c.store.transaction(async (tx) => {
        const { state, subjectId } = await begin(tx, actor);
        let access;
        if (body.kind === "document") {
          // DG-301: a single shared document, by its own grants.
          access = (await assetAccessOf(tx, tenantId, actor, [itemId])).get(
            itemId,
          );
          if (
            (await sharedDocumentOf(tx, actor, state, itemId, access)) === null
          )
            throw new StoreError("not-found");
        } else access = await sharedItem(tx, actor, state, itemId);
        if (body.area === "everyone" && !access.everyone)
          throw new StoreError("invalid-input");
        const folderId = body.area === "folder" ? body.folderId : null;
        if (folderId !== null) await ownFolder(tx, subjectId, folderId);
        await tx.query(
          `INSERT INTO public.shared_placements
             (subject_id, item_kind, item_id, area, folder_id, basis)
           VALUES ($1, $2, $3, $4, $5, $6::uuid[])
           ON CONFLICT (subject_id, item_kind, item_id) DO UPDATE
             SET area = EXCLUDED.area, folder_id = EXCLUDED.folder_id,
                 basis = EXCLUDED.basis, placed_at = clock_timestamp()`,
          [subjectId, body.kind, itemId, body.area, folderId, access.basis],
        );
        return validateManagedModel(
          "SharedPlacement",
          placementOf({
            stored: { area: body.area, folderId, basis: access.basis },
            basis: access.basis,
            everyone: access.everyone,
          }),
        );
      });
    },

    /**
     * `items` with `sharedPlacement` added: the Folder items of a Shared page
     * the caller was just authorized to read. Reads only the caller's rows.
     */
    async place({ actor, items }) {
      if (!Array.isArray(items) || !items.length) return items;
      return c.store.read(async (tx) => {
        await c.authenticate(tx, actor);
        return placed(tx, actor, items);
      });
    },
    /**
     * DG-337: `place` inside the caller's own read transaction `tx`, whose
     * session the read that listed `items` has already rechecked for this
     * same `actor` (read-services `shared`, `withinRead`): the Shared page
     * is then one transaction, not two.
     */
    async placeWithin(tx, actor, items) {
      if (!Array.isArray(items) || !items.length) return items;
      return placed(tx, actor, items);
    },
  });
}
