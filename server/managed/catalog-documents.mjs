/**
 * The catalog as governed documents (DG-129, owner decisions 2026-10-11).
 *
 * A catalog entry claims its tenant-wide (role, vendor) slot only in the
 * Catalog area (DG-299: its root or any folder below it; before, only
 * directly in Public/Catalog): creating, approving or restoring one there
 * registers it, or refuses `catalog-slot-taken` when another document holds
 * the slot (a catalog entry never moves into or out of the Catalog area,
 * and has no place in the Public area). A catalog entry anywhere else (any
 * Personal folder, a team folder) claims nothing.
 * The hosted catalog tables (migration 012) are the projection of the published Catalog-area documents: every publication of
 * a registered document rewrites its slot's source in the same transaction,
 * and its trip to the trash removes it. These helpers run inside the
 * caller's transaction after its own authorization.
 */
import { StoreError } from "./store-errors.mjs";
import { boundedMetadata } from "./source-selection.mjs";
import { assetKind } from "./asset-kinds.mjs";
import { CATALOG_ROOT_SLOT, PUBLIC_ROOT_SLOT } from "./area-slots.mjs";

/**
 * Where `folderId` sits for the catalog: `catalog` (the Catalog root or any
 * folder below it, the only places that register; DG-299), `public`
 * (anywhere in the Public area, where a catalog entry has no place), or
 * `other`.
 */
export async function catalogPlace(tx, c, state, folderId) {
  const slots = await boundedMetadata(tx, c, state, (r) =>
    r.folders.areaSlots({
      tenantId: c.settings.tenantId,
      id: folderId,
      maxDepth: c.settings.limits.maxFolderDepth - 1,
    }),
  );
  if (slots.at(-1) === CATALOG_ROOT_SLOT) return "catalog";
  return slots.at(-1) === PUBLIC_ROOT_SLOT ? "public" : "other";
}

/**
 * DG-342: whether `folderId` may lie in the Public area, from fact
 * snapshots a transaction already loaded (no statement). Walks the loaded
 * folders up from `folderId`: the tree root's slot answers, and a restricted
 * boundary whose tree root the facts recorded as no curated area
 * (`facts.publicAreas[id] === false`) answers no. Anything the facts do not
 * settle (a folder not loaded, a curated tree root above a boundary: Public,
 * Catalog or Design) answers true, so a caller that skips Public-only work
 * on false never skips it for a document in Public.
 */
export function mayBePublic(facts, folderId) {
  const folders = facts?.folders ?? {},
    areas = facts?.publicAreas ?? {};
  let folder = Object.hasOwn(folders, folderId ?? "")
    ? folders[folderId]
    : null;
  for (let depth = 0; folder && depth <= 64; depth++) {
    if (Object.hasOwn(areas, folder.id) && areas[folder.id] === false)
      return false;
    if (folder.parentId === null) return folder.slot === PUBLIC_ROOT_SLOT;
    folder = Object.hasOwn(folders, folder.parentId)
      ? folders[folder.parentId]
      : null;
  }
  return true;
}

/**
 * Whether documents of every kind in `kinds` may be placed in `folderId`
 * (DG-136): none of the folder's area slots (its own and its ancestors',
 * as `catalogPlace` reads them) is one of a kind's `refusedSlots`. The slots
 * are read only when a kind refuses any; a diagram, a component or a
 * catalog entry refuses none, so placing one reads nothing more (DG-298:
 * the former Diagrams, Documents and Components sections are ordinary
 * folders below Public › Assets, so no kind refuses them). DG-320: the
 * folder's own slot (the nearest, `slots[0]`) is also matched against a
 * kind's `refusedOwnSlots`, so the Design root itself takes no theme or
 * document design while its sections do.
 */
export async function kindsPlaceable(tx, c, state, folderId, kinds) {
  const entries = kinds.map((kind) => assetKind(kind));
  const refused = new Set(entries.flatMap((kind) => kind?.refusedSlots ?? []));
  const refusedOwn = new Set(
    entries.flatMap((kind) => kind?.refusedOwnSlots ?? []),
  );
  if (!refused.size && !refusedOwn.size) return true;
  const slots = await areaSlotsOf(tx, c, state, folderId);
  if (refusedOwn.has(slots[0])) return false;
  return !slots.some((slot) => refused.has(slot));
}

/** The area slots of `folderId` and its ancestors, nearest first. */
export function areaSlotsOf(tx, c, state, folderId) {
  return boundedMetadata(tx, c, state, (r) =>
    r.folders.areaSlots({
      tenantId: c.settings.tenantId,
      id: folderId,
      maxDepth: c.settings.limits.maxFolderDepth - 1,
    }),
  );
}

/**
 * Registers `documentId` in its slot. A slot it already holds is kept; a
 * slot another document holds is `catalog-slot-taken`. Returns whether a
 * registration was made.
 */
export async function claimCatalogSlot(tx, { documentId, descriptor, audit }) {
  const holder = await tx.catalogs.holder(descriptor);
  if (holder === documentId) return false;
  if (holder !== null) throw new StoreError("catalog-slot-taken");
  await tx.catalogs.register({ documentId, descriptor, audit });
  return true;
}

/**
 * Projects a registered document's current publication into its slot's
 * hosted source (nothing for an unregistered or unpublished document).
 * Returns the hosted catalog write (`{version, changed}`) or null.
 */
export async function projectCatalogDocument(
  tx,
  { tenantId, documentId, actorId },
) {
  const projection = await tx.catalogs.projection(documentId);
  if (!projection?.registered || projection.text === null) return null;
  return tx.hostedCatalog.project({
    tenantId,
    role: projection.descriptor.role,
    vendor: projection.descriptor.vendor,
    text: projection.text,
    actorId,
  });
}

/**
 * Releases the slot `documentId` holds (it is going to the trash) and
 * removes its hosted source. Returns the hosted catalog write or null when
 * it held none.
 */
export async function releaseCatalogSlot(tx, { tenantId, documentId, audit }) {
  const released = await tx.catalogs.release({ documentId, audit });
  if (!released) return null;
  return tx.hostedCatalog.project({
    tenantId,
    role: released.role,
    vendor: released.vendor,
    text: null,
    actorId: audit.actorId,
  });
}
