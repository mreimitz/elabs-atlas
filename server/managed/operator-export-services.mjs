import { createHash, randomUUID } from "node:crypto";
import { StoreError } from "./store-errors.mjs";
import { requireUuid, closedInput } from "./facts.mjs";
import { createServiceContext, commandAudit } from "./service-context.mjs";
import {
  draftAccess,
  evaluatePolicy,
  effectiveDocumentAccess,
} from "./policy.mjs";
import { boundedMetadata } from "./source-selection.mjs";
import { canonicalMetadata } from "./content-compatibility.mjs";
import { OPERATOR_EXPORT_MAX_DOCUMENTS } from "./repositories/operator-exports.mjs";
import {
  EXPORT_PATH_LIMITS,
  KIND_ROOTS,
  allocateExportPaths as allocatePaths,
  collisionKey,
  sanitizeSegment,
} from "./export-paths.mjs";
import { assetKind } from "./asset-kinds.mjs";

/**
 * Dry-run-first operator export of current document revisions as exact YAML.
 * This is the operator mirror of the B7 import, not the user-facing
 * export.create/export.download download jobs of the API contract.
 *
 * It acts as one signed-in actor and includes only documents whose current
 * revision that actor may read through ordinary deny-by-default policy and who
 * has the authoring view of the document (the same rule as the internal
 * authoring scan): shared documents need contributor or folder-owner access,
 * private drafts only ever belong to their own author. There is no
 * administrator bypass. Unreadable documents are omitted without being
 * reported or counted.
 *
 * With includeHistory, every revision of an included document that the actor
 * may read (history.read per revision) is exported too, oldest first. It is
 * read in pages, one short read transaction each, so any history length is
 * exported and a policy change never waits for a whole page of documents.
 *
 * Each preview() and apply() has an overall time limit (maxDurationMs, 15
 * minutes, or the shorter timeLimitMs of the config; DG-270): running out
 * fails the whole call with deadline-exceeded, never a partial export.
 *
 * The module reads no files and writes no files. preview() writes nothing.
 * apply() recomputes the plan, refuses a plan that differs from the reviewed
 * digest, then records immutable audit receipts in one transaction before it
 * returns any byte to the caller. The caller writes the files.
 */
export const OPERATOR_EXPORT_LIMITS = Object.freeze({
  maxDocuments: OPERATOR_EXPORT_MAX_DOCUMENTS,
  maxCandidates: 10000,
  maxTotalBytes: 50000000,
  maxFolders: 1000,
  maxFolderDepth: 63,
  maxFolderMembers: 10000,
  // History is paged, so one document may have any number of revisions; the
  // run limits below still bound the whole export.
  maxRevisions: 10000,
  maxScannedRevisions: 20000,
  // Planning reads at most this many revisions of one document per read
  // transaction (each transaction holds the shared policy lock).
  revisionsPerTransaction: 25,
  // Overall time limit of one preview or apply, in milliseconds (DG-270, owner
  // decision 2026-11-01): 15 minutes, the G-REVOCATION eligibility re-check
  // window, so an export never runs longer than the time in which a person who
  // lost eligibility may still be treated as eligible. An operator may only
  // shorten it for one run (`timeLimitMs`), never lengthen it.
  maxDurationMs: 900000,
  ...EXPORT_PATH_LIMITS,
});
/**
 * The overall time limit of one preview or apply: returns a check that throws
 * `deadline-exceeded` once more than `timeLimitMs` have passed on the
 * monotonic clock since it was created. Planning calls it before every
 * transaction and every revision read and once when the plan is complete;
 * apply calls it again before the receipt transaction and once more inside
 * it after the receipts are written, so an export that runs out of time fails
 * as a whole, with no receipt and no byte returned.
 */
export function exportDeadline({ timeLimitMs, monotonic }) {
  const started = monotonic();
  return () => {
    if (monotonic() - started > timeLimitMs)
      throw new StoreError("deadline-exceeded");
  };
}
/**
 * The run's time limit: `timeLimitMs` when given (a whole number of
 * milliseconds from 1 up to maxDurationMs), otherwise maxDurationMs. A larger
 * value would lengthen the limit and is refused with `invalid-input`.
 */
export function operatorExportTimeLimit(timeLimitMs) {
  if (timeLimitMs === undefined) return OPERATOR_EXPORT_LIMITS.maxDurationMs;
  if (
    !Number.isSafeInteger(timeLimitMs) ||
    timeLimitMs < 1 ||
    timeLimitMs > OPERATOR_EXPORT_LIMITS.maxDurationMs
  )
    throw new StoreError("invalid-input");
  return timeLimitMs;
}
/**
 * The exported history of one document, oldest first. `ids` are its revision
 * IDs oldest first; `readRevision(revisionId)` returns the authorized
 * `{actorId,createdAt,contentHash,bytes}` or null when the actor may not read
 * it (the revision is then omitted). `totals` holds the run's `revisions` and
 * `bytes` so far (current and history bytes) and is advanced as revisions are
 * read; crossing maxRevisions or maxTotalBytes fails at once with
 * `capacity-exceeded`, before any further revision is read. Each revision's
 * parent is the previous exported revision (or null for the first), so an
 * omitted revision is never named. `kind` is the document's kind, which names
 * the file extension.
 */
export async function collectReadableRevisions({
  documentId,
  kind = "diagram",
  ids,
  readRevision,
  totals,
  limits = OPERATOR_EXPORT_LIMITS,
}) {
  const revisions = [];
  for (const revisionId of ids) {
    const r = await readRevision(revisionId);
    if (r === null) continue;
    if (totals) {
      totals.revisions += 1;
      totals.bytes += r.bytes.byteLength;
      if (
        totals.revisions > limits.maxRevisions ||
        totals.bytes > limits.maxTotalBytes
      )
        throw new StoreError("capacity-exceeded");
    }
    const index = revisions.length;
    revisions.push({
      index,
      revisionId,
      parentRevisionId: revisions.at(-1)?.revisionId ?? null,
      actorId: r.actorId,
      createdAt: new Date(r.createdAt).toISOString(),
      contentHash: r.contentHash,
      byteLength: r.bytes.byteLength,
      path: historyRevisionPath(documentId, index, revisionId, kind),
      bytes: r.bytes,
    });
  }
  return revisions;
}

/**
 * One document's readable history from pages read newest first, returned
 * oldest first like collectReadableRevisions. `readPage(position)` returns
 * `{entries:[{revisionId,revision}],nextPosition}` for the page after
 * `position` (null: the newest page), where `revision` is the authorized
 * `{actorId,createdAt,contentHash,bytes}` or null when the actor may not read
 * it, and `nextPosition` is null on the last page. Each page may come from its
 * own transaction: revisions are immutable and new ones are only ever added
 * after the head, so older pages cannot change. The newest readable revision
 * must be `headRevisionId`, or the document changed while it was planned.
 */
export async function collectHistoryPages({
  documentId,
  kind = "diagram",
  headRevisionId,
  readPage,
}) {
  const newestFirst = [];
  for (let position = null; ;) {
    const page = await readPage(position);
    for (const e of page.entries) if (e.revision) newestFirst.push(e);
    if (page.nextPosition === null) break;
    position = page.nextPosition;
  }
  if (newestFirst[0]?.revisionId !== headRevisionId)
    throw new StoreError("precondition-failed");
  const byId = new Map(newestFirst.map((e) => [e.revisionId, e.revision]));
  if (byId.size !== newestFirst.length) throw new StoreError("unavailable");
  return collectReadableRevisions({
    documentId,
    kind,
    ids: newestFirst.map((e) => e.revisionId).reverse(),
    readRevision: async (revisionId) => byId.get(revisionId),
  });
}

export const OPERATOR_EXPORT_REPORT_VERSION = 1;
export const OPERATOR_EXPORT_MANIFEST_VERSION = 1;
// Version 2 is written only with includeHistory: every item then lists the
// revisions the actor may read, oldest first, each as its own exact file.
export const OPERATOR_EXPORT_HISTORY_MANIFEST_VERSION = 2;
export const OPERATOR_EXPORT_HISTORY_ROOT = "history";
export const OPERATOR_EXPORT_RECEIPT_VERSION = 1;
export const OPERATOR_EXPORT_MANIFEST_NAME = "atlas-export-manifest.json";
// Path rules are shared with the backup export (export-paths.mjs).
export { KIND_ROOTS, collisionKey, sanitizeSegment };
const SCOPE = Object.freeze({
  revisions: "current",
  access: "authoring",
  privateDraftsOfOthers: "never",
  history: "not-exported",
  permissions: "not-exported",
  publications: "not-exported",
  assets: "not-exported",
});
const HISTORY_SCOPE = Object.freeze({
  ...SCOPE,
  revisions: "readable-history",
  history: "exported",
});
const scopeOf = (includeHistory) => (includeHistory ? HISTORY_SCOPE : SCOPE);
// Denials that only mean "not visible to this actor": omit silently. Any other
// denial (policy or capacity failure) fails the whole export closed.
const NOT_VISIBLE = new Set([
  "forbidden",
  "not-found",
  "invalid-scope",
  "dependency-denied",
  "audience-unproven",
]);
const contentHashOf = (bytes) =>
  `sha256:${createHash("sha256").update(bytes).digest("hex")}`;

/**
 * Deterministic, collision-free relative POSIX paths for authorized items:
 * <kind root>/<visible folder names...>/<title><kind extension>, with the
 * manifest name reserved. See allocateExportPaths in export-paths.mjs for the rules.
 */
export function allocateExportPaths(items) {
  return allocatePaths(items, { reserved: [OPERATOR_EXPORT_MANIFEST_NAME] });
}

const digestItem = (i) => ({
  documentId: i.documentId,
  revisionId: i.revisionId,
  contentHash: i.contentHash,
  byteLength: i.byteLength,
  kind: i.kind,
  visibility: i.visibility,
  title: i.title,
  folderPath: i.folderPath.map((f) => ({ id: f.id, name: f.name })),
  path: i.path,
  // DG-574: only on a chart that belongs to a document, so every other plan
  // keeps its digest.
  ...(i.parentDocumentId ? { parentDocumentId: i.parentDocumentId } : {}),
});
const digestRevision = (r) => ({
  index: r.index,
  revisionId: r.revisionId,
  parentRevisionId: r.parentRevisionId,
  actorId: r.actorId,
  createdAt: r.createdAt,
  contentHash: r.contentHash,
  byteLength: r.byteLength,
  path: r.path,
});
// Without history the digest input is exactly the version 1 shape, so a
// reviewed digest from before history support still matches.
const digestEntry = (i) =>
  i.revisions
    ? { ...digestItem(i), revisions: i.revisions.map(digestRevision) }
    : digestItem(i);
export function operatorExportPlanDigest({
  actorId,
  folderId,
  items,
  includeHistory = false,
}) {
  return `sha256:${createHash("sha256")
    .update(
      canonicalMetadata({
        version: OPERATOR_EXPORT_REPORT_VERSION,
        actorId,
        folderId,
        ...(includeHistory ? { includeHistory: true } : {}),
        items: items.map(digestEntry),
      }),
    )
    .digest("hex")}`;
}

/**
 * Fixed, collision-free file path for one exported revision; the extension is
 * the document kind's (asset-kinds.mjs `exportExtension`).
 */
export function historyRevisionPath(
  documentId,
  index,
  revisionId,
  kind = "diagram",
) {
  const extension = assetKind(kind)?.exportExtension;
  if (!extension) throw new StoreError("invalid-input");
  return `${OPERATOR_EXPORT_HISTORY_ROOT}/${requireUuid(documentId)}/${String(index).padStart(6, "0")}-${requireUuid(revisionId)}${extension}`;
}

/** Digest over one document's exported revision sequence (for receipts). */
export function revisionsDigestOf(revisions) {
  return `sha256:${createHash("sha256")
    .update(canonicalMetadata(revisions.map(digestRevision)))
    .digest("hex")}`;
}

/** The manifest written next to the files; it contains no YAML. */
export function buildOperatorExportManifest({
  exportId,
  exportedAt,
  actorId,
  tenantId,
  folderId,
  planDigest,
  items,
  includeHistory = false,
}) {
  return {
    manifestVersion: includeHistory
      ? OPERATOR_EXPORT_HISTORY_MANIFEST_VERSION
      : OPERATOR_EXPORT_MANIFEST_VERSION,
    exportId,
    exportedAt,
    actor: { id: actorId, tenantId },
    scope: { folderId, ...scopeOf(includeHistory) },
    planDigest,
    documentCount: items.length,
    totalBytes: items.reduce((n, i) => n + i.byteLength, 0),
    ...(includeHistory
      ? {
          revisionCount: items.reduce((n, i) => n + i.revisions.length, 0),
          historyBytes: items.reduce(
            (n, i) => n + i.revisions.reduce((m, r) => m + r.byteLength, 0),
            0,
          ),
        }
      : {}),
    items: items.map((i) => ({
      ...digestEntry(i),
      pathAdjustments: i.pathAdjustments,
    })),
  };
}

export function createOperatorExportServices(config) {
  const c = createServiceContext(config),
    tenantId = c.settings.tenantId,
    pageSize = Math.min(100, Number(c.settings.readBudget.candidates) || 100),
    // Operators (and tests) may only shorten the overall time limit.
    timeLimitMs = operatorExportTimeLimit(config.timeLimitMs),
    monotonic = config.monotonic ?? (() => performance.now());
  if (typeof monotonic !== "function") throw new StoreError("invalid-input");

  // Visible folder chain only: walk up while this actor may read each folder and
  // stop at the first one it cannot, so no name or ID above an unreadable
  // boundary is disclosed. Ancestors beyond a restricted boundary are not in the
  // document's facts; they get their own folder.read evaluation, cached for the
  // current transaction only.
  async function visibleChain(tx, actor, state, facts, folderId) {
    const chain = [];
    for (let id = folderId, depth = 0; id !== null; depth++) {
      if (depth > OPERATOR_EXPORT_LIMITS.maxFolderDepth)
        throw new StoreError("capacity-exceeded");
      let entry = state.folderCache.get(id);
      if (!entry) {
        let source = facts.folders[id] ? facts : null;
        if (!source) {
          const local = { ...state, readBudget: { ...state.readBudget } };
          try {
            source = await c.load(tx, actor, local, "folder.read", {
              kind: "folder",
              id,
            });
          } catch (error) {
            if (!(error instanceof StoreError && error.code === "not-found"))
              throw error;
          }
        }
        entry =
          source &&
          evaluatePolicy({
            facts: source,
            actor,
            now: state.now,
            action: "folder.read",
            resource: { kind: "folder", id },
          }).allowed
            ? {
                readable: true,
                name: source.folders[id].name,
                parentId: source.folders[id].parentId,
              }
            : { readable: false };
        state.folderCache.set(id, entry);
      }
      if (!entry.readable) break;
      chain.unshift({ id, name: entry.name });
      id = entry.parentId;
    }
    return chain;
  }

  // One revision of an already authorized document, as its own history.read
  // question with its own copy of the read budget; null when this actor may
  // not read it (it is then omitted like an unreadable document).
  async function readRevision(tx, actor, state, id, revisionId) {
    const local = { ...state, readBudget: { ...state.readBudget } },
      resource = { kind: "document", id, revisionId };
    let facts;
    try {
      facts = await c.load(tx, actor, local, "history.read", resource);
    } catch (error) {
      if (error instanceof StoreError && error.code === "not-found")
        return null;
      throw error;
    }
    const decision = evaluatePolicy({
      facts,
      actor,
      now: state.now,
      action: "history.read",
      resource,
    });
    if (!decision.allowed) {
      if (NOT_VISIBLE.has(decision.code)) return null;
      throw new StoreError(
        decision.code === "authentication-required"
          ? decision.code
          : "unavailable",
      );
    }
    const r = facts.revisions[revisionId];
    if (!r || r.documentId !== id || !Buffer.isBuffer(r.sourceBytes))
      throw new StoreError("unavailable");
    const bytes = Buffer.from(r.sourceBytes);
    if (contentHashOf(bytes) !== r.contentHash)
      throw new StoreError("unavailable");
    return {
      actorId: r.actorId,
      createdAt: r.createdAt,
      contentHash: r.contentHash,
      bytes,
    };
  }

  // One page of at most revisionsPerTransaction revisions of one document,
  // newest first, inside the caller's read transaction (see
  // collectHistoryPages). `running` holds the run's totals so far and is
  // advanced as revisions are read; the plan fails as soon as a revision
  // would cross a run limit.
  async function historyPage(tx, actor, state, id, position, running, check) {
    const page = await boundedMetadata(tx, c, state, (reads) =>
      reads.revisions.scanHistoryIds({
        tenantId,
        documentId: id,
        position,
        limit: OPERATOR_EXPORT_LIMITS.revisionsPerTransaction,
      }),
    );
    running.scanned += page.ids.length;
    if (running.scanned > OPERATOR_EXPORT_LIMITS.maxScannedRevisions)
      throw new StoreError("capacity-exceeded");
    const entries = [];
    for (const revisionId of page.ids) {
      check();
      const revision = await readRevision(tx, actor, state, id, revisionId);
      if (revision) {
        running.revisions += 1;
        running.bytes += revision.bytes.byteLength;
        if (
          running.revisions > OPERATOR_EXPORT_LIMITS.maxRevisions ||
          running.bytes > OPERATOR_EXPORT_LIMITS.maxTotalBytes
        )
          throw new StoreError("capacity-exceeded");
      }
      entries.push({ revisionId, revision });
    }
    return { entries, nextPosition: page.exhausted ? null : page.nextPosition };
  }

  // Each candidate is its own authorization question with its own copy of the
  // remaining read budget, exactly like the authoring scan's per-candidate load.
  async function authorize(
    tx,
    actor,
    state,
    id,
    includeHistory,
    running,
    check,
  ) {
    const local = { ...state, readBudget: { ...state.readBudget } };
    let facts;
    try {
      facts = await c.load(tx, actor, local, "document.read", {
        kind: "document",
        id,
      });
    } catch (error) {
      // A document deleted between listing and loading is simply absent.
      if (error instanceof StoreError && error.code === "not-found")
        return null;
      throw error;
    }
    const d = facts.documents[id],
      resource = { kind: "document", id, revisionId: d.headRevisionId },
      decision = evaluatePolicy({
        facts,
        actor,
        now: state.now,
        action: "document.read",
        resource,
      });
    if (!decision.allowed) {
      if (NOT_VISIBLE.has(decision.code)) return null;
      throw new StoreError(
        decision.code === "authentication-required"
          ? decision.code
          : "unavailable",
      );
    }
    // Authoring view only, as in the authoring scan: private drafts belong to
    // their author; shared ones need contributor or folder-owner access, or
    // reader access inside a Personal area (owner decision 2026-10-24).
    const access = effectiveDocumentAccess({
      facts,
      actor,
      now: state.now,
      documentId: d.id,
    });
    if (draftAccess(access, d, actor.id) === null) return null;
    const r = facts.revisions[d.headRevisionId];
    if (!r || r.documentId !== id || !Buffer.isBuffer(r.sourceBytes))
      throw new StoreError("unavailable");
    const bytes = Buffer.from(r.sourceBytes);
    if (contentHashOf(bytes) !== r.contentHash)
      throw new StoreError("unavailable");
    const folderPath = await visibleChain(tx, actor, state, facts, d.folderId);
    running.bytes += bytes.byteLength;
    if (running.bytes > OPERATOR_EXPORT_LIMITS.maxTotalBytes)
      throw new StoreError("capacity-exceeded");
    // The newest history page is read in the same transaction as the head,
    // so the head check in collectHistoryPages compares like with like.
    const firstPage = includeHistory
      ? await historyPage(tx, actor, state, id, null, running, check)
      : null;
    return {
      ...(firstPage ? { firstPage } : {}),
      documentId: id,
      revisionId: d.headRevisionId,
      contentHash: r.contentHash,
      byteLength: bytes.byteLength,
      kind: d.kind,
      visibility: d.visibility,
      title: d.title,
      folderPath,
      parentDocumentId: d.parentDocumentId ?? null,
      bytes,
    };
  }

  async function scopeFolders(actor, folderId, read) {
    if (folderId === null) return [null];
    return read(async (tx) => {
      const state = await c.authenticate(tx, actor),
        resource = { kind: "folder", id: folderId },
        facts = await c.load(tx, actor, state, "folder.read", resource);
      c.decide(facts, actor, state.now, "folder.read", resource);
      const subtree = await boundedMetadata(tx, c, state, (reads) =>
        reads.folders.readSubtree({
          tenantId,
          id: folderId,
          maxDepth: OPERATOR_EXPORT_LIMITS.maxFolderDepth,
          maxNodes: OPERATOR_EXPORT_LIMITS.maxFolders,
          maxMembers: OPERATOR_EXPORT_LIMITS.maxFolderMembers,
        }),
      );
      if (subtree.complete !== true) throw new StoreError("unavailable");
      return subtree.items.map((f) => f.id).sort();
    });
  }

  async function plan(args) {
    closedInput(args, ["actor", "folderId", "requestId", "includeHistory"]);
    const { actor, requestId } = args,
      folderId = args.folderId ?? null,
      includeHistory = args.includeHistory ?? false;
    commandAudit(actor ?? {}, "operator-export.preview", requestId);
    if (folderId !== null) requireUuid(folderId);
    if (typeof includeHistory !== "boolean")
      throw new StoreError("invalid-input");
    // The overall time limit runs from here, so for apply it covers planning,
    // the receipt transaction and everything in between.
    const check = exportDeadline({ timeLimitMs, monotonic });
    const collected = [];
    let candidates = 0,
      totalBytes = 0,
      revisionCount = 0,
      historyBytes = 0,
      epoch = null;
    // Every planning transaction must see the same policy epoch. Any grant,
    // folder, move, delete or restore commit advances it, so a plan that spans
    // such a change is refused instead of mixing two policy states (and a
    // document moved during a scoped plan can never be listed twice).
    const pin = (tx) => {
      const current = String(tx.policyEpoch);
      if (epoch === null) epoch = current;
      else if (current !== epoch) throw new StoreError("precondition-failed");
    };
    // Every read transaction holds the shared policy lock, so each one is kept
    // short: one candidate listing, one document (with its newest history
    // page), or one further history page. A policy change waits for at most
    // one of them, never for a whole page of documents and their histories.
    const read = (fn) => {
      check();
      return c.store.read(async (tx) => {
        pin(tx);
        return fn(tx);
      });
    };
    // Run totals committed so far; each transaction advances its own copy,
    // which is kept only when the transaction completes.
    const counted = { revisions: 0, bytes: 0, scanned: 0 };
    const step = async (fn) => {
      const { value, running } = await read(async (tx) => {
        const state = {
            ...(await c.authenticate(tx, actor)),
            folderCache: new Map(),
          },
          running = { ...counted };
        return { value: await fn(tx, state, running), running };
      });
      Object.assign(counted, running);
      return value;
    };
    for (const scoped of await scopeFolders(actor, folderId, read)) {
      let after = null;
      for (;;) {
        const listed = await read(async (tx) => {
          const state = await c.authenticate(tx, actor);
          return boundedMetadata(tx, c, state, (reads) =>
            reads.documents.listCandidates({
              tenantId,
              ...(scoped ? { folderId: scoped } : {}),
              // DG-574: a document's own charts are exported with it.
              owned: true,
              // DG-570: so are archived design drafts.
              archived: true,
              after,
              limit: pageSize,
            }),
          );
        });
        candidates += listed.items.length;
        if (candidates > OPERATOR_EXPORT_LIMITS.maxCandidates)
          throw new StoreError("capacity-exceeded");
        for (const d of listed.items) {
          const authorized = await step((tx, state, running) =>
            authorize(tx, actor, state, d.id, includeHistory, running, check),
          );
          if (!authorized) continue;
          const { firstPage, ...item } = authorized;
          if (firstPage)
            item.revisions = await collectHistoryPages({
              documentId: item.documentId,
              kind: item.kind,
              headRevisionId: item.revisionId,
              readPage: (position) =>
                position === null
                  ? firstPage
                  : step((tx, state, running) =>
                      historyPage(
                        tx,
                        actor,
                        state,
                        item.documentId,
                        position,
                        running,
                        check,
                      ),
                    ),
            });
          totalBytes += item.byteLength;
          for (const r of item.revisions ?? []) {
            revisionCount += 1;
            historyBytes += r.byteLength;
          }
          collected.push(item);
          // History bytes count against the same total as current bytes.
          if (
            collected.length > OPERATOR_EXPORT_LIMITS.maxDocuments ||
            revisionCount > OPERATOR_EXPORT_LIMITS.maxRevisions ||
            totalBytes + historyBytes > OPERATOR_EXPORT_LIMITS.maxTotalBytes
          )
            throw new StoreError("capacity-exceeded");
        }
        if (listed.exhausted) break;
        after = listed.nextPosition;
      }
    }
    const items = allocateExportPaths(collected),
      reportItems = items.map((i) => ({
        action: "export",
        ...digestEntry(i),
        pathAdjustments: i.pathAdjustments,
      }));
    // A plan finished after the limit is not returned either.
    check();
    return {
      items,
      includeHistory,
      check,
      policyEpoch: epoch,
      report: {
        version: OPERATOR_EXPORT_REPORT_VERSION,
        mode: "preview",
        actorId: actor.id,
        ...(includeHistory ? { includeHistory: true } : {}),
        scope: { folderId, ...scopeOf(includeHistory) },
        planDigest: operatorExportPlanDigest({
          actorId: actor.id,
          folderId,
          items,
          includeHistory,
        }),
        summary: {
          documents: items.length,
          bytes: totalBytes,
          adjustedPaths: items.filter((i) => i.pathAdjustments.length).length,
          ...(includeHistory ? { revisions: revisionCount, historyBytes } : {}),
        },
        items: reportItems,
      },
    };
  }

  return {
    /** Dry run: authenticates, authorizes and plans paths. Writes nothing; returns no YAML. */
    async preview(args) {
      return (await plan(args)).report;
    },
    /**
     * Recomputes the plan and refuses it unless it equals the reviewed digest.
     * Then, in one transaction, rechecks the session, that the policy epoch
     * is the one the whole plan was computed under, and that every planned
     * head is unchanged, and records the run and per-document receipts. Only
     * after that commit are the exact bytes returned for the caller to write.
     */
    async apply(args) {
      const { expectedPlanDigest, ...rest } = args ?? {};
      if (
        typeof expectedPlanDigest !== "string" ||
        !/^sha256:[a-f0-9]{64}$/.test(expectedPlanDigest)
      )
        throw new StoreError("invalid-input");
      const { items, report, policyEpoch, includeHistory, check } =
        await plan(rest);
      if (report.planDigest !== expectedPlanDigest)
        throw new StoreError("precondition-failed");
      const exportId = randomUUID(),
        actor = rest.actor;
      check();
      const exportedAt = await c.store.transaction(async (tx) => {
        const state = await c.authenticate(tx, actor);
        // This transaction holds the policy row FOR SHARE, so the epoch cannot
        // advance until commit. Equal epochs mean every authorization in the
        // plan is still the current policy; documents are not re-authorized here,
        // which would hold that lock for the whole run.
        if (policyEpoch === null || String(tx.policyEpoch) !== policyEpoch)
          throw new StoreError("precondition-failed");
        const heads = new Map(
          (
            await tx.operatorExports.currentHeads({
              documentIds: items.map((i) => i.documentId),
            })
          ).map((h) => [h.id, h]),
        );
        for (const i of items) {
          const h = heads.get(i.documentId);
          if (
            !h ||
            h.headRevisionId !== i.revisionId ||
            h.contentHash !== i.contentHash ||
            String(h.byteLength) !== String(i.byteLength)
          )
            throw new StoreError("precondition-failed");
        }
        const at = new Date(state.now).toISOString();
        await tx.operatorExports.recordRun({
          actorId: actor.id,
          exportId,
          requestId: rest.requestId,
          details: {
            receiptVersion: OPERATOR_EXPORT_RECEIPT_VERSION,
            exportId,
            exportedAt: at,
            planDigest: report.planDigest,
            scopeFolderId: report.scope.folderId,
            documentCount: items.length,
            totalBytes: report.summary.bytes,
            ...(includeHistory
              ? {
                  history: "exported",
                  revisionCount: report.summary.revisions,
                  historyBytes: report.summary.historyBytes,
                }
              : { history: "not-exported" }),
          },
        });
        for (const i of items)
          await tx.operatorExports.recordDocument({
            actorId: actor.id,
            documentId: i.documentId,
            requestId: rest.requestId,
            details: {
              receiptVersion: OPERATOR_EXPORT_RECEIPT_VERSION,
              exportId,
              revisionId: i.revisionId,
              contentHash: i.contentHash,
              byteLength: i.byteLength,
              path: i.path,
              ...(i.revisions
                ? {
                    revisionCount: i.revisions.length,
                    revisionsDigest: revisionsDigestOf(i.revisions),
                  }
                : {}),
            },
          });
        // Out of time while the receipts were written: roll them back rather
        // than commit receipts for an export whose bytes are never returned.
        check();
        return at;
      });
      const manifest = buildOperatorExportManifest({
        exportId,
        exportedAt,
        actorId: actor.id,
        tenantId,
        folderId: report.scope.folderId,
        planDigest: report.planDigest,
        items,
        includeHistory,
      });
      return {
        report: { ...report, mode: "apply", exportId, exportedAt },
        manifest,
        // Current files first, then (with history) one file per revision.
        files: [
          ...items.map((i) => ({
            path: i.path,
            bytes: Buffer.from(i.bytes),
            contentHash: i.contentHash,
          })),
          ...items.flatMap((i) =>
            (i.revisions ?? []).map((r) => ({
              path: r.path,
              bytes: Buffer.from(r.bytes),
              contentHash: r.contentHash,
            })),
          ),
        ],
      };
    },
  };
}
