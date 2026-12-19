/**
 * DG-611 (RS-50 output 2026-12-19 §3, lead decision 2026-12-19 A/A/A): a folder names a design
 * system (a `design-package` document) for everything below it. Three commands, each one
 * transaction with its session recheck:
 *
 * - `get` (GET /api/v1/folders/{id}/design-system): a reader of the folder (`folder.read`; else
 *   `not-found`) sees its own setting and the nearest one above it. The supplying folder is
 *   named only when the reader may read it, the design system only when they may read that.
 * - `set` (PUT): a current owner of the folder (`folder.manage`, as rename and grants; else
 *   `not-found`) names a design system they may read (`document.read` on the package; an
 *   unknown, unreadable, deleted or other-kind document is `invalid-input`, the same answer
 *   for each, so nothing about it is revealed). Audited as `folder.design-system.set`.
 * - `clear` (DELETE): the same owner rule; audited as `folder.design-system.clear` when a
 *   setting was removed. Clearing a folder that names none answers the same empty state.
 *
 * No policy changes, so no epoch advance and no event. Resolution reads the setting live
 * (design-resolution.mjs `nearestFolders`); approved content keeps what its approval recorded.
 */
import { StoreError } from "./store-errors.mjs";
import { authorizeFolderManager, evaluatePolicy } from "./policy.mjs";
import {
  commandAudit,
  createServiceContext,
  requireDecision,
} from "./service-context.mjs";

export const FOLDER_DESIGN_SYSTEM_SET_AUDIT_ACTION = "folder.design-system.set";
export const FOLDER_DESIGN_SYSTEM_CLEAR_AUDIT_ACTION =
  "folder.design-system.clear";
const UUID =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

const requireUuid = (value) => {
  if (typeof value !== "string" || !UUID.test(value))
    throw new StoreError("invalid-input");
  return value.toLowerCase();
};

/** The SetFolderDesignSystem body: exactly `{ packageId }`. */
export function setRequest(input) {
  if (
    !input ||
    typeof input !== "object" ||
    Array.isArray(input) ||
    Object.keys(input).length !== 1 ||
    !Object.hasOwn(input, "packageId")
  )
    throw new StoreError("invalid-input");
  return { packageId: requireUuid(input.packageId) };
}

const setting = (row) =>
  row ? { packageId: row.packageId, setBy: row.setBy, setAt: row.setAt } : null;

export function createFolderDesignSystemServices(config) {
  const c = createServiceContext(config),
    { store } = c;

  /** Loads the folder's facts and decides `folder.read`; answers `{ state, facts }`. */
  async function reader(tx, actor, folderId) {
    const state = await c.authenticate(tx, actor);
    const facts = await c.load(tx, actor, state, "folder.read", {
      kind: "folder",
      id: folderId,
    });
    requireDecision(
      evaluatePolicy({
        facts,
        actor,
        now: state.now,
        action: "folder.read",
        resource: { kind: "folder", id: folderId },
      }),
      { tombstone: true },
    );
    return { state, facts };
  }

  /** Loads the folder's facts and decides its current ownership (`folder.manage`). */
  async function owner(tx, actor, folderId) {
    const state = await c.authenticate(tx, actor);
    const facts = await c.load(
      tx,
      actor,
      state,
      "folder.read",
      { kind: "folder", id: folderId },
      { visibleParent: true },
    );
    requireDecision(
      authorizeFolderManager({ actor, folderId, facts, now: state.now }),
    );
    return { state, facts };
  }

  /** Whether `actor` may read live design-package document `packageId`. */
  async function readablePackage(tx, actor, state, packageId) {
    let facts;
    try {
      facts = await c.load(tx, actor, state, "document.read", {
        kind: "document",
        id: packageId,
      });
    } catch (error) {
      if (error?.name === "StoreError" && error.code === "not-found")
        return false;
      throw error;
    }
    const document = facts.documents?.[packageId];
    return (
      document?.kind === "design-package" &&
      document.deletedAt == null &&
      evaluatePolicy({
        facts,
        actor,
        now: state.now,
        action: "document.read",
        resource: { kind: "document", id: packageId },
      }).allowed
    );
  }

  /**
   * The answer for folder `folderId` (FolderDesignSystem). DG-611 review (RS-50 output
   * 2026-12-19 §2: a reader of content that uses a design system reads the resolved design
   * only, not the system): a design system is named (`packageId`) only to whoever may read it,
   * else null, in `own` and `nearest` alike. A package in the Trash is never named.
   */
  async function present(tx, actor, state, folderId) {
    if (!tx.folderDesignSystems) throw new StoreError("unavailable");
    const readable = new Map();
    const shown = async (packageId) => {
      if (!readable.has(packageId))
        readable.set(
          packageId,
          await readablePackage(tx, actor, state, packageId),
        );
      return readable.get(packageId) ? packageId : null;
    };
    const own = await tx.folderDesignSystems.get(folderId);
    const nearest =
      (await tx.folderDesignSystems.nearest([folderId])).get(folderId) ?? null;
    let from = null;
    if (nearest) {
      // The supplying folder is named only to a reader of it.
      let named = nearest.folderId === folderId;
      if (!named)
        try {
          const facts = await c.load(tx, actor, state, "folder.read", {
            kind: "folder",
            id: nearest.folderId,
          });
          named = evaluatePolicy({
            facts,
            actor,
            now: state.now,
            action: "folder.read",
            resource: { kind: "folder", id: nearest.folderId },
          }).allowed;
        } catch (error) {
          if (!(error?.name === "StoreError" && error.code === "not-found"))
            throw error;
        }
      from = {
        packageId: await shown(nearest.packageId),
        folderId: named ? nearest.folderId : null,
        inherited: nearest.folderId !== folderId,
      };
    }
    return {
      folderId,
      own: own
        ? { ...setting(own), packageId: await shown(own.packageId) }
        : null,
      nearest: from,
    };
  }

  return {
    async get({ actor, folderId }) {
      requireUuid(folderId);
      return store.read(async (tx) => {
        const { state } = await reader(tx, actor, folderId);
        return present(tx, actor, state, folderId);
      });
    },
    async set({ actor, folderId, input, requestId }) {
      requireUuid(folderId);
      const { packageId } = setRequest(input);
      const audit = commandAudit(
        actor,
        FOLDER_DESIGN_SYSTEM_SET_AUDIT_ACTION,
        requestId,
      );
      return store.transaction(async (tx) => {
        const { state } = await owner(tx, actor, folderId);
        if (!(await readablePackage(tx, actor, state, packageId)))
          throw new StoreError("invalid-input");
        if (!tx.folderDesignSystems) throw new StoreError("unavailable");
        await c.refresh(tx, actor, state);
        const was = await tx.folderDesignSystems.get(folderId);
        await tx.folderDesignSystems.set({
          folderId,
          packageId,
          audit: {
            ...audit,
            details: { packageId, was: was?.packageId ?? null },
          },
        });
        return present(tx, actor, state, folderId);
      });
    },
    async clear({ actor, folderId, requestId }) {
      requireUuid(folderId);
      const audit = commandAudit(
        actor,
        FOLDER_DESIGN_SYSTEM_CLEAR_AUDIT_ACTION,
        requestId,
      );
      return store.transaction(async (tx) => {
        const { state } = await owner(tx, actor, folderId);
        if (!tx.folderDesignSystems) throw new StoreError("unavailable");
        await c.refresh(tx, actor, state);
        const was = await tx.folderDesignSystems.get(folderId);
        await tx.folderDesignSystems.clear({
          folderId,
          audit: { ...audit, details: { was: was?.packageId ?? null } },
        });
        return present(tx, actor, state, folderId);
      });
    },
  };
}
