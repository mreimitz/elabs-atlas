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
 *   for each, so nothing about it is revealed). In the Public tree a system from outside the
 *   Design area is refused (rule `folder-design-system-public`) while the workspace's brand
 *   settings do not allow it (DG-610). Audited as `folder.design-system.set`.
 * - `clear` (DELETE): the same owner rule; audited as `folder.design-system.clear` when a
 *   setting was removed. Clearing a folder that names none answers the same empty state.
 *
 * No policy changes, so no epoch advance and no event. Resolution reads the setting live
 * (design-resolution.mjs `nearestFolders`); approved content keeps what its approval recorded.
 */
import { StoreError } from "./store-errors.mjs";
import { authorizeFolderManager, evaluatePolicy } from "./policy.mjs";
import { followsFolder } from "../../src/spec/theme-resolution.mjs";
import { RESOLVER_KIND, subjectData } from "./design-resolution.mjs";
import { followerReader } from "./design-impact.mjs";
import { MAX_USAGE_CHECKS } from "./design-systems.mjs";
import { requireFolderSystemInPublic } from "./brand-public.mjs";
import {
  commandAudit,
  createServiceContext,
  requireDecision,
} from "./service-context.mjs";

export const FOLDER_DESIGN_SYSTEM_SET_AUDIT_ACTION = "folder.design-system.set";
export const FOLDER_DESIGN_SYSTEM_CLEAR_AUDIT_ACTION =
  "folder.design-system.clear";
/**
 * DG-611-c: the stored content kinds a folder's counts take, the same as a design system's
 * usage (design-systems.mjs `USAGE_KINDS`).
 */
export const FOLDER_COUNT_KINDS = Object.freeze(["story", "doc", "diagram"]);
/** DG-611-c: the most revision texts one read takes while counting. */
const COUNT_TEXT_SLICE = 50;
const overBudget = (error) =>
  ["read-budget-exceeded", "capacity-exceeded"].includes(error?.code);
const UUID =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

const requireUuid = (value) => {
  if (typeof value !== "string" || !UUID.test(value))
    throw new StoreError("invalid-input");
  return value.toLowerCase();
};

/**
 * DG-611-c (F-a2, supervisor Q3): what a read of a folder's design system adds on request. The
 * GET route's `?include=counts` and the MCP tool's `include: ["counts"]` both arrive here.
 */
export const FOLDER_DESIGN_INCLUDES = Object.freeze(["counts"]);

/**
 * DG-611-c (F-a2): the `include` of a folder design-system read, checked: undefined (nothing
 * extra), or a list of distinct FOLDER_DESIGN_INCLUDES. Anything else is `invalid-input`.
 * Answers whether the counts were asked for.
 */
export function wantsCounts(include) {
  if (include === undefined) return false;
  if (
    !Array.isArray(include) ||
    include.length > FOLDER_DESIGN_INCLUDES.length ||
    new Set(include).size !== include.length ||
    !include.every((key) => FOLDER_DESIGN_INCLUDES.includes(key))
  )
    throw new StoreError("invalid-input");
  return include.includes("counts");
}

/**
 * DG-611-c: `counts` of FolderDesignSystem, only when the read asks for it (`wantsCounts`).
 * Of the content (FOLDER_COUNT_KINDS) in folder `folderId` and every folder below it that its
 * choice governs (F-a1: the walk stops at a folder below holding its own live setting; the
 * repository's `subtreeContent`), the documents `reads` admits, the rule a design system's `usage.total` counts by
 * (design-impact.mjs `followerReader`: the current publication's `publication.read`, else the
 * head's `document.read`): `follow`, those that name no design of their own (they resolve
 * through the nearest folder), and `own`, those that do. The text read is the publication's
 * when there is one, else the head's, as for usage. At most `MAX_USAGE_CHECKS` documents are
 * read and decided; past that, or past the read budget, the counts are partial and `complete`
 * is false. One subtree statement, then one text read per `COUNT_TEXT_SLICE` documents (at the
 * cap, ceil(500 / 50) = 10).
 */
export async function folderCounts(tx, folderId, reads) {
  const out = { follow: 0, own: 0, complete: true };
  if (
    typeof tx.folderDesignSystems?.subtreeContent !== "function" ||
    typeof tx.designRecords?.revisionTexts !== "function"
  )
    return out;
  try {
    const rows = await tx.folderDesignSystems.subtreeContent(folderId, {
      kinds: [...FOLDER_COUNT_KINDS],
      limit: MAX_USAGE_CHECKS,
    });
    if (rows.length > MAX_USAGE_CHECKS) {
      out.complete = false;
      rows.length = MAX_USAGE_CHECKS;
    }
    for (let at = 0; at < rows.length; at += COUNT_TEXT_SLICE) {
      const slice = rows.slice(at, at + COUNT_TEXT_SLICE);
      const texts = await tx.designRecords.revisionTexts(
        slice.map((row) => row.revisionId),
      );
      for (const row of slice) {
        if (!(await reads(row))) continue;
        const data = subjectData(row.kind, texts.get(row.revisionId));
        if (followsFolder(RESOLVER_KIND[row.kind], data)) out.follow += 1;
        else out.own += 1;
      }
    }
  } catch (error) {
    if (!overBudget(error)) throw error;
    out.complete = false;
  }
  return out;
}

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
        resource: {
          kind: "document",
          id: packageId,
          revisionId: document.headRevisionId,
        },
      }).allowed
    );
  }

  /** DG-611-c: `counts` of FolderDesignSystem for `actor` (`folderCounts`). */
  async function counts(tx, actor, state, folderId) {
    const authorized = async (action, resource) => {
      const facts = await c.load(tx, actor, state, action, resource);
      requireDecision(
        evaluatePolicy({ facts, actor, now: state.now, action, resource }),
        { tombstone: true },
      );
    };
    return folderCounts(tx, folderId, followerReader(authorized));
  }

  /**
   * The answer for folder `folderId` (FolderDesignSystem). DG-611 review (RS-50 output
   * 2026-12-19 §2: a reader of content that uses a design system reads the resolved design
   * only, not the system): a design system is named (`packageId`) only to whoever may read it,
   * else null, in `own` and `nearest` alike. A package in the Trash is never named. DG-611-c
   * (F-a2): `counts` only when `withCounts` (a GET with `?include=counts`); set and clear
   * answer without them.
   */
  async function present(tx, actor, state, folderId, withCounts = false) {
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
      // DG-611-c (milestone 5): `trashed` says the folder still names a design system that is
      // in the Trash; resolution passes over it (`nearest` is the next setting up), and a
      // restore brings it back. Its `packageId` is null then (the package reads not-found).
      own: own
        ? {
            ...setting(own),
            packageId: await shown(own.packageId),
            trashed: own.trashed === true,
          }
        : null,
      nearest: from,
      // DG-611-c: what in the folder follows it and what names its own design, on request.
      ...(withCounts
        ? { counts: await counts(tx, actor, state, folderId) }
        : {}),
    };
  }

  return {
    async get({ actor, folderId, include }) {
      requireUuid(folderId);
      const withCounts = wantsCounts(include);
      return store.read(async (tx) => {
        const { state } = await reader(tx, actor, folderId);
        return present(tx, actor, state, folderId, withCounts);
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
        const { state, facts } = await owner(tx, actor, folderId);
        if (!(await readablePackage(tx, actor, state, packageId)))
          throw new StoreError("invalid-input");
        if (!tx.folderDesignSystems) throw new StoreError("unavailable");
        await requireFolderSystemInPublic(tx, c, actor, state, {
          facts,
          folderId,
          packageId,
        });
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
