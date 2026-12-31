import { requireUuid, closedInput } from "./facts.mjs";
import { evaluatePolicy } from "./policy.mjs";
import {
  createServiceContext,
  commandAudit,
  validateRequest,
  requireDecision,
} from "./service-context.mjs";
import * as tags from "./preconditions.mjs";
import {
  projectDeletedDocumentItem,
  projectDeletedFolderItem,
} from "./projections.mjs";
import { authoringDto, folderDto, withProfile } from "./folder-services.mjs";
import { restoreFolderTree } from "./folder-trash.mjs";
import { folderSharing, nameSharing } from "./sharing-summary.mjs";
import { withOwner } from "./item-fields.mjs";
import { StoreError } from "./store-errors.mjs";
import { recordPartWithdrawn } from "./notification-services.mjs";
import { SCAN_EXAMINE_FACTOR } from "./read-services.mjs";
import { profilesPlaceable } from "./profile-placement.mjs";
import {
  decideOwned,
  lockDocument,
  ownedChartsOf,
  restoreOwned,
  trashOwned,
} from "./owned-chart-cascade.mjs";
import { MAX_WORKBOOK_TABLES, ownedChartRefused } from "./owned-charts.mjs";
import {
  catalogPlace,
  claimCatalogSlot,
  mayBePublic,
  projectCatalogDocument,
  releaseCatalogSlot,
  requireKindsPlaceable,
} from "./catalog-documents.mjs";

// Denials a list skips silently, exactly as the live list scan; any other
// denial (unavailable policy, lost session) fails the page.
const SKIPPED = Object.freeze([
  "forbidden",
  "not-found",
  "invalid-scope",
  "dependency-denied",
  "audience-unproven",
]);
// The read budget ran out (facts loader, metadata reads or members cap).
const budgetStop = (e) =>
  e?.name === "StoreError" &&
  ["read-budget-exceeded", "capacity-exceeded"].includes(e.code);
export function createDeletionServices(config) {
  const { preconditions = tags } = config,
    c = createServiceContext(config),
    { store, settings } = c,
    // DG-129: runs after a commit that rewrote the hosted catalog.
    catalogChanged =
      typeof config.onCatalogChange === "function"
        ? config.onCatalogChange
        : () => {};
  function item(facts, id) {
    const d = facts.documents[id],
      owner = facts.subjects[d.ownerId];
    return projectDeletedDocumentItem({
      id: d.id,
      folderId: d.folderId,
      title: d.title,
      kind: d.kind,
      visibility: d.visibility,
      owner: { id: owner.id, displayName: owner.displayName },
      deletedAt: d.deletedAt,
      // The last edit before the deletion (DG-153); deleting is not one.
      ...(typeof d.updatedAt === "string" ? { updatedAt: d.updatedAt } : {}),
      restore: { allowed: true, reason: "allowed" },
    });
  }
  /** DG-593: the chart that document `id` is the table of, or null. */
  function chartOf(facts, id) {
    // Facts that could not be read are the policy's to refuse, not a crash here.
    const d = facts.documents?.[id],
      parent = facts.documents?.[d?.parentDocumentId ?? null];
    return d?.kind === "table" && parent?.kind === "chart" ? parent : null;
  }
  /**
   * DG-593: what the policy is told of a chart's table in the Trash: whether it
   * went there alone, as the stored row says. Nothing for any other document.
   */
  const trashEvidence = async (tx, facts, id) =>
    chartOf(facts, id)
      ? { trashedAlone: (await tx.documents.get(id)).trashedAlone === true }
      : {};
  async function deleted(tx, actor, id, state) {
    const facts = await c.load(tx, actor, state, "document.deleted.read", {
      kind: "document",
      id,
    });
    requireDecision(
      evaluatePolicy({
        facts,
        actor,
        now: state.now,
        action: "document.deleted.read",
        resource: { kind: "document", id },
        operation: await trashEvidence(tx, facts, id),
      }),
      { tombstone: true },
    );
    return facts;
  }
  /**
   * GitHub #16: a folder in the Trash, decided as `folder.delete` of its own
   * Trash entry (a current effective owner of it). Live, unknown and
   * unauthorized folders, and a folder inside another Trash entry, are the
   * same `not-found`.
   */
  async function deletedFolderFacts(tx, actor, id, state) {
    const resource = { kind: "folder", id },
      facts = await c.load(tx, actor, state, "folder.delete", resource);
    requireDecision(
      evaluatePolicy({
        facts,
        actor,
        now: state.now,
        action: "folder.delete",
        resource,
        operation: { trashRootId: id },
      }),
      { tombstone: true },
    );
    return facts;
  }
  async function folderItem(tx, facts, id) {
    const f = facts.folders[id],
      by = await tx.readModels.subjects.get({
        tenantId: settings.tenantId,
        id: f.deletedBy,
      });
    return projectDeletedFolderItem({
      id,
      name: f.name,
      deletedAt: f.deletedAt,
      deletedBy: { id: by.id, displayName: by.displayName },
      restore: { allowed: true, reason: "allowed" },
    });
  }
  const folderEtag = (id, version) =>
    preconditions.aggregateEtag({
      tenantId: settings.tenantId,
      kind: "folder",
      id,
      version,
    });
  /**
   * The shared scan of both Trash lists: candidates from `candidates` are
   * authorized one by one by `decide` (throwing a load error, returning the
   * decision and its facts) and denied ones skipped silently, with the
   * continuation rule documented on `scanDeleted`.
   */
  async function scanTrash(tx, state, { position, limit }, next, decide, make) {
    const maxExamined = settings.readBudget.candidates * SCAN_EXAMINE_FACTOR,
      items = [];
    let after = position,
      examined = 0,
      lastReturned = null,
      outcome = null;
    scanning: while (outcome === null) {
      if (examined >= maxExamined) {
        outcome = "budget";
        break;
      }
      let page;
      try {
        const reads = tx.readModels.withMetadataBudget({
          maxBytes: state.readBudget.metadataBytes,
        });
        page = await next(reads, {
          after,
          limit: Math.min(limit + 1, 100, maxExamined - examined),
        });
        state.readBudget = {
          ...state.readBudget,
          metadataBytes: (
            BigInt(state.readBudget.metadataBytes) -
            BigInt(reads.metadataConsumption().total)
          ).toString(),
        };
      } catch (e) {
        if (examined > 0 && budgetStop(e)) {
          outcome = "budget";
          break;
        }
        throw e;
      }
      for (const candidate of page.items) {
        let outcomeOf;
        try {
          outcomeOf = await decide(candidate.id);
        } catch (e) {
          if (examined > 0 && budgetStop(e)) {
            outcome = "budget";
            break scanning;
          }
          throw e;
        }
        examined++;
        after = candidate.id;
        const { facts, decision } = outcomeOf;
        if (!decision.allowed) {
          if (SKIPPED.includes(decision.code)) continue;
          // Unavailable policy is 503 and a lost session 401; never a
          // silently empty or not-found page.
          requireDecision(decision);
        }
        if (items.length === limit) {
          outcome = "more";
          break scanning;
        }
        items.push(await make(facts, candidate.id));
        lastReturned = candidate.id;
      }
      if (page.exhausted) outcome = "exhausted";
    }
    const policyVersion = String(tx.policyEpoch);
    if (outcome === "exhausted")
      return { items, nextPosition: null, exhausted: true, policyVersion };
    return {
      items,
      // After a look-ahead the next page restarts after the last returned
      // item; after a budget stop, after the last examined one.
      nextPosition: outcome === "more" ? lastReturned : after,
      exhausted: false,
      policyVersion,
    };
  }
  function pageInput(position, limit) {
    if (
      !Number.isSafeInteger(limit) ||
      limit < 1 ||
      limit > settings.readBudget.candidates
    )
      throw new StoreError("invalid-input");
    if (position !== null) requireUuid(position);
  }
  return {
    /**
     * The table of a chart does not go to the Trash alone, because the chart
     * would lose its data (DG-593). Only code of this server that gives the
     * chart other data in the same step says `chartTable`, in the second
     * argument, which no route or tool passes.
     */
    async deleteDocument(
      { actor, documentId, ifMatch, requestId },
      { chartTable = false } = {},
    ) {
      requireUuid(documentId);
      preconditions.validateIfMatch(ifMatch);
      const audit = commandAudit(actor, "document.delete", requestId),
        changes = { catalog: false };
      const result = await store.transaction(
        async (tx) => {
          const state = await c.authenticate(tx, actor),
            resource = { kind: "document", id: documentId },
            facts = await c.load(tx, actor, state, "document.delete", resource);
          c.decide(
            facts,
            actor,
            state.now,
            "document.delete",
            resource,
            chartTable === true && chartOf(facts, documentId)
              ? { withParent: true }
              : {},
          );
          // DG-574: its charts go to the Trash with it.
          const owned = await ownedChartsOf(tx, facts.documents[documentId]);
          await decideOwned(tx, c, actor, state, "document.delete", owned);
          const locked = await lockDocument(tx, documentId, owned);
          await c.refresh(tx, actor, state);
          const expectedVersion = preconditions.requireIfMatch({
            ifMatch,
            tenantId: settings.tenantId,
            kind: "document",
            id: documentId,
            lockedVersion: locked.version,
          });
          // DG-129: a Public/Catalog entry gives up its slot and its hosted
          // source before it goes to the trash.
          if (facts.documents[documentId].kind === "catalog-entry") {
            const released = await releaseCatalogSlot(tx, {
              tenantId: settings.tenantId,
              documentId,
              audit: commandAudit(actor, "catalog.write", requestId),
            });
            if (released?.changed) changes.catalog = true;
          }
          const value = await tx.documents.softDelete({
            id: documentId,
            expectedVersion,
            audit,
            // DG-587: a table leaves; the workbook or document it is in stays.
            alone:
              (facts.documents[documentId].parentDocumentId ?? null) !== null,
          });
          await trashOwned(tx, { parentId: documentId, ids: owned, audit });
          await recordPartWithdrawn(tx, {
            partId: documentId,
            actorId: actor.id,
            // DG-150: the logger and cap of the inbox drain after the commit.
            notices: config.partNotices ?? null,
          });
          return {
            value: null,
            etag: preconditions.aggregateEtag({
              tenantId: settings.tenantId,
              kind: "document",
              id: documentId,
              version: value.version,
            }),
          };
        },
        { policyMutation: true },
      );
      if (changes.catalog) catalogChanged();
      return result;
    },
    async deletedDocument({ actor, documentId }) {
      requireUuid(documentId);
      return store.read(async (tx) => {
        const state = await c.authenticate(tx, actor),
          facts = await deleted(tx, actor, documentId, state);
        return {
          value: item(facts, documentId),
          etag: preconditions.aggregateEtag({
            tenantId: settings.tenantId,
            kind: "document",
            id: documentId,
            version: facts.documents[documentId].version,
          }),
        };
      });
    },
    /**
     * Internal tombstone scan for `GET /api/v1/deleted-documents`, with the
     * same continuation rule as the live list scan in read-services: deleted
     * candidates are authorized one by one under `document.deleted.read` and
     * denied ones are skipped silently; the scan continues until `limit + 1`
     * authorized items are found (the extra one is a look-ahead and is not
     * returned), the candidates are exhausted, or the examine cap or read
     * budget stops it. A continuation is therefore reported only when another
     * restorable tombstone exists or the budget stopped the scan, so hidden
     * tombstones cannot be counted by stepping small pages. A budget failure
     * before any candidate was examined is `read-budget-exceeded` (429).
     *
     * A `folderId` filter is first a `folder.read` of that folder: unknown and
     * unreadable folders are the same `not-found`, before any scan, exactly as
     * the live documents list. `policyVersion` is the policy epoch this read
     * transaction evaluated, for public cursor binding.
     */
    async scanDeleted({ actor, filters = {}, position = null, limit = 20 }) {
      closedInput(filters, ["folderId"]);
      pageInput(position, limit);
      if (filters.folderId !== undefined) requireUuid(filters.folderId);
      return store.read(async (tx) => {
        const state = await c.authenticate(tx, actor);
        if (filters.folderId !== undefined) {
          const resource = { kind: "folder", id: filters.folderId },
            facts = await c.load(tx, actor, state, "folder.read", resource);
          c.decide(facts, actor, state.now, "folder.read", resource);
        }
        return scanTrash(
          tx,
          state,
          { position, limit },
          (reads, page) =>
            reads.documents.listDeletedCandidates({
              tenantId: settings.tenantId,
              ...filters,
              ...page,
            }),
          async (id) => {
            const resource = { kind: "document", id },
              facts = await c.load(
                tx,
                actor,
                state,
                "document.deleted.read",
                resource,
              );
            return {
              facts,
              decision: evaluatePolicy({
                facts,
                actor,
                now: state.now,
                action: "document.deleted.read",
                resource,
                operation: await trashEvidence(tx, facts, id),
              }),
            };
          },
          (facts, id) => item(facts, id),
        );
      });
    },
    async restoreDeleted({ actor, documentId, input, ifMatch, requestId }) {
      requireUuid(documentId);
      validateRequest("RestoreDeletedRequest", input);
      preconditions.validateIfMatch(ifMatch);
      const audit = commandAudit(actor, "document.restore", requestId),
        changes = { catalog: false };
      const result = await store.transaction(
        async (tx) => {
          const state = await c.authenticate(tx, actor),
            facts = await deleted(tx, actor, documentId, state),
            resource = { kind: "document", id: documentId };
          requireDecision(
            evaluatePolicy({
              facts,
              actor,
              now: state.now,
              action: "document.restore",
              resource,
              operation: await trashEvidence(tx, facts, documentId),
            }),
            { tombstone: true },
          );
          // DG-593: a chart's table comes back as a table of the library, so it
          // also takes the right to add to the folder.
          const chart = chartOf(facts, documentId);
          if (chart) {
            const folder = {
              kind: "folder",
              id: facts.documents[documentId].folderId,
            };
            try {
              c.decide(
                await c.load(tx, actor, state, "document.create", folder),
                actor,
                state.now,
                "document.create",
                folder,
                { contentValidated: true },
              );
            } catch (error) {
              if (error instanceof StoreError && error.code === "not-found")
                throw ownedChartRefused("table-folder");
              throw error;
            }
          }
          const owned = await ownedChartsOf(tx, facts.documents[documentId]);
          const locked = await lockDocument(tx, documentId, owned);
          // What was decided above holds only for the row as it is locked now.
          if (chart && locked.trashedAlone !== true)
            throw new StoreError("precondition-failed");
          await c.refresh(tx, actor, state);
          const expectedVersion = preconditions.requireIfMatch({
            ifMatch,
            tenantId: settings.tenantId,
            kind: "document",
            id: documentId,
            lockedVersion: locked.version,
          });
          // DG-343: a document returns to its folder only where its kind may
          // be placed now. The restore applies every refused slot of every
          // kind (refusedOwnSlots), not only the Projects rule: one trashed
          // from the top of Public/Projects (stored before the rule) is
          // refused naming public-projects-only, and a slot that refuses the
          // kind for another reason is refused without a rule.
          await requireKindsPlaceable(
            tx,
            c,
            state,
            facts.documents[documentId].folderId,
            [facts.documents[documentId].kind],
            {
              outsidePublic: !mayBePublic(
                facts,
                facts.documents[documentId].folderId,
              ),
            },
          );
          // DG-260: a restored project file keeps the profile placement
          // rules (one per folder, no nesting, RS-22 §3).
          await profilesPlaceable(
            tx,
            c,
            state,
            facts.documents[documentId].folderId,
            [facts.documents[documentId].kind],
          );
          // DG-587: a table coming back to its workbook needs a free place there.
          const parentId = facts.documents[documentId].parentDocumentId ?? null;
          if (
            parentId !== null &&
            !chart &&
            (await tx.documents.ownedTables(parentId)).length >=
              MAX_WORKBOOK_TABLES
          )
            throw ownedChartRefused("full-of-tables");
          const value = await tx.documents.restoreDeleted({
            id: documentId,
            expectedVersion,
            // The library table no longer says which chart it came from.
            audit: chart
              ? { ...audit, details: { parentDocumentId: chart.id } }
              : audit,
          });
          // DG-574: its charts come back with it, decided now that the
          // document they belong to is live again; a chart's table (DG-593)
          // after its chart.
          for (const id of owned) {
            await decideOwned(tx, c, actor, state, "document.restore", [id]);
            await restoreOwned(tx, { parentId: documentId, ids: [id], audit });
          }
          // DG-129, DG-299: an entry restored into the Catalog area takes its slot
          // back (or `catalog-slot-taken`) and projects its publication.
          const d = facts.documents[documentId];
          if (
            d.kind === "catalog-entry" &&
            (await catalogPlace(tx, c, state, d.folderId)) === "catalog"
          ) {
            await claimCatalogSlot(tx, {
              documentId,
              descriptor: d.catalogSource,
              audit: commandAudit(actor, "catalog.write", requestId),
            });
            const written = await projectCatalogDocument(tx, {
              tenantId: settings.tenantId,
              documentId,
              actorId: actor.id,
            });
            if (written?.changed) changes.catalog = true;
          }
          return {
            value: authoringDto(
              await withOwner(tx, settings.tenantId, value),
              facts,
            ),
            etag: preconditions.aggregateEtag({
              tenantId: settings.tenantId,
              kind: "document",
              id: documentId,
              version: value.version,
            }),
          };
        },
        { policyMutation: true },
      );
      if (changes.catalog) catalogChanged();
      return result;
    },
    /** GitHub #16: one folder in the Trash with its ETag (getDeletedFolder). */
    async deletedFolder({ actor, folderId }) {
      requireUuid(folderId);
      return store.read(async (tx) => {
        const state = await c.authenticate(tx, actor),
          facts = await deletedFolderFacts(tx, actor, folderId, state);
        return {
          value: await folderItem(tx, facts, folderId),
          etag: folderEtag(folderId, facts.folders[folderId].version),
        };
      });
    },
    /**
     * GitHub #16: the folders in the Trash the caller may restore
     * (listDeletedFolders): every Trash entry decided as `folder.delete` of
     * that entry, with the scan rules of `scanDeleted`.
     */
    async scanDeletedFolders({ actor, position = null, limit = 20 }) {
      pageInput(position, limit);
      return store.read(async (tx) => {
        const state = await c.authenticate(tx, actor);
        return scanTrash(
          tx,
          state,
          { position, limit },
          (reads, page) =>
            reads.folders.listTrashCandidates({
              tenantId: settings.tenantId,
              ...page,
            }),
          async (id) => {
            const resource = { kind: "folder", id },
              facts = await c.load(tx, actor, state, "folder.delete", resource);
            return {
              facts,
              decision: evaluatePolicy({
                facts,
                actor,
                now: state.now,
                action: "folder.delete",
                resource,
                operation: { trashRootId: id },
              }),
            };
          },
          (facts, id) => folderItem(tx, facts, id),
        );
      });
    },
    /**
     * GitHub #16: restores a folder from the Trash with everything deleted
     * with it (restoreDeletedFolder) in one exclusive policy transaction:
     * session recheck, `folder.delete` of the Trash entry, the If-Match of
     * getDeletedFolder on the locked row, then the folder it was in checked
     * (live, and the caller still a folder-owner of it), every folder
     * inside decided the same way and every document brought back
     * (`folder-trash.mjs`).
     * Returns the Folder and its new ETag: the folder a read of it then
     * serves (getFolder's visible-parent facts, its tags and profile), so
     * the answer names the parent it is back in (DG-451).
     */
    async restoreDeletedFolder({ actor, folderId, input, ifMatch, requestId }) {
      requireUuid(folderId);
      validateRequest("RestoreDeletedRequest", input);
      preconditions.validateIfMatch(ifMatch);
      const changes = { catalog: false };
      const result = await store.transaction(
        async (tx) => {
          const state = await c.authenticate(tx, actor),
            entry = await tx.folders.trashEntry(folderId);
          if (entry[0] !== folderId) throw new StoreError("not-found");
          const facts = await deletedFolderFacts(tx, actor, folderId, state);
          const locked = await tx.folders.get(folderId, { lock: true });
          await c.refresh(tx, actor, state);
          preconditions.requireIfMatch({
            ifMatch,
            tenantId: settings.tenantId,
            kind: "folder",
            id: folderId,
            lockedVersion: locked.version,
          });
          const restored = await restoreFolderTree(tx, c, actor, state, {
            folderId,
            parentId: locked.parentId ?? null,
            name: facts.folders[folderId].name,
            folderIds: entry,
            requestId,
          });
          if (restored.catalog) changes.catalog = true;
          const value = await tx.folders.get(folderId),
            resource = { kind: "folder", id: folderId },
            live = await c.load(tx, actor, state, "folder.read", resource, {
              visibleParent: true,
            });
          // DG-508: the folder GET's sharing summary, named the same way.
          const dto = folderDto(value, live, actor, state.now),
            sharing = folderSharing({
              facts: live,
              actor,
              now: state.now,
              folderId,
            });
          if (sharing) dto.sharing = sharing;
          const subjects = tx.readModels?.subjects;
          if (typeof subjects?.displayNames === "function")
            await nameSharing([dto.sharing], (objectIds) =>
              subjects.displayNames({ tenantId: settings.tenantId, objectIds }),
            );
          return {
            value: await withProfile(tx, actor, dto),
            etag: folderEtag(folderId, value.version),
          };
        },
        { policyMutation: true },
      );
      if (changes.catalog) catalogChanged();
      return result;
    },
  };
}
