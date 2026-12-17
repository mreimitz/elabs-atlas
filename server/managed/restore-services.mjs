import { createHash } from "node:crypto";
import { StoreError } from "./store-errors.mjs";
// DG-212: registers the `history.digest` revision hook.
import "./revision-digest.mjs";
import {
  closedInput,
  createAdministratorAuthority,
  requireUuid,
} from "./facts.mjs";
import { createServiceContext, commandAudit } from "./service-context.mjs";
import {
  createSourceSelection,
  CONTENT_RENDERER,
  exactSource,
} from "./source-selection.mjs";
// Also registers the content revision hooks (search text, block pins, comment anchors, locks).
import { lockSourceDocuments } from "./content-services.mjs";
import { canonicalMetadata } from "./content-compatibility.mjs";
import { assetKind, MAX_ASSET_SOURCE_BYTES } from "./asset-kinds.mjs";
import { kindsPlaceable } from "./catalog-documents.mjs";
import { RESTORABLE_KINDS } from "./backup-coverage.mjs";
import {
  RESTORE_APPEND_ACTION,
  RESTORE_CREATE_ACTION,
} from "./repositories/restores.mjs";

/**
 * DG-80 operator restore (owner decision 2026-11-24, Q2; supervisor decision
 * 2026-11-24, pending owner review: a trusted operator CLI only). Puts chosen
 * documents of a nightly git backup, or all of them, back into a running
 * server:
 *
 * - a document that is still live gets the backed-up text as a new saved
 *   version (revision kind `restore`, naming the backed-up revision when it is
 *   one of the document's own), unless its head already has those bytes;
 * - a document that was deleted, or is absent, becomes a new document in its
 *   original folder (or, when that folder is gone, in the Trash or in a
 *   curated area, the operator's fallback folder), owned by its original owner
 *   with its original visibility; an absent document keeps its id, so the
 *   `ws/<id>` references other documents make to it resolve again;
 * - nothing is ever overwritten or deleted: every write appends, and each
 *   writes exactly one audit row (`operator.restore.create` or
 *   `operator.restore.append`) whose details name the backed-up document,
 *   revision, hash, path and the plan digest.
 *
 * Content is checked as the operator, as an import checks it: a text whose
 * references the operator cannot pin is invalid, so a new document becomes
 * its owner's private draft and an append onto a shared document is refused
 * and reported. Restorable kinds are diagrams, components and Markdown
 * documents; blocks, images, comments, tags, publications, proposals and
 * grants are not restored.
 *
 * The caller (`scripts/restore-managed.mjs`) verifies every file of the
 * backup against its manifest before calling; this module re-checks each
 * item's bytes and never reads files. No HTTP route, MCP tool or app module
 * imports it (`scripts/tests/managed-boundary.test.mjs`).
 */
export const RESTORE_FORMAT = "atlas-backup";
export const RESTORE_FORMAT_VERSION = 1;
export const RESTORE_REPORT_VERSION = 1;
export const RESTORE_RECEIPT_VERSION = 1;
export { RESTORABLE_KINDS };
export const RESTORE_LIMITS = Object.freeze({
  maxItems: 5000,
  maxTotalBytes: 256 * 1024 * 1024,
  maxPathBytes: 1024,
});
export const RESTORE_AUDIT_ACTIONS = Object.freeze({
  create: RESTORE_CREATE_ACTION,
  append: RESTORE_APPEND_ACTION,
});
export const RESTORE_SCOPE = Object.freeze({
  kinds: RESTORABLE_KINDS,
  writes: "append-only",
  notRestored: [
    "blocks",
    "images",
    "comments",
    "tags",
    "publications",
    "proposals",
    "grants",
    "other-kinds",
  ],
});

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const SHA256 = /^sha256:[a-f0-9]{64}$/;
const isUuid = (v) => typeof v === "string" && UUID.test(v);
const sha256Of = (bytes) =>
  `sha256:${createHash("sha256").update(bytes).digest("hex")}`;
const safeVersion = (v) =>
  typeof v === "string" && /^[A-Za-z0-9._-]{1,32}$/.test(v) ? v : "unknown";
const follows = (kind) => assetKind(kind)?.references === "follow";
const PROPAGATED = new Set([
  "authentication-required",
  "administrator-required",
]);

/**
 * The manifest items a restore names: `documentIds` and `paths` (each item at
 * most once, every name must be in the backup), or every item with `all`.
 * Exactly one mode. Pure; throws `invalid-input` or `not-in-backup`.
 */
export function selectBackupItems(manifest, { documentIds, paths, all } = {}) {
  const modes = [
    documentIds?.length > 0,
    paths?.length > 0,
    all === true,
  ].filter(Boolean).length;
  if (modes !== 1 || !Array.isArray(manifest?.items))
    throw new StoreError("invalid-input");
  if (all) return [...manifest.items];
  const key = documentIds?.length ? "documentId" : "path",
    wanted = documentIds?.length ? documentIds : paths;
  if (new Set(wanted).size !== wanted.length)
    throw new StoreError("invalid-input");
  const byKey = new Map();
  for (const item of manifest.items) {
    if (!byKey.has(item?.[key])) byKey.set(item?.[key], []);
    byKey.get(item?.[key]).push(item);
  }
  const out = [];
  for (const name of wanted) {
    const found = byKey.get(name);
    if (!found) throw new StoreError("not-in-backup");
    out.push(...found);
  }
  return out;
}

/**
 * Where a new document goes: its original folder while that exists, is
 * outside the Trash and outside the curated areas; else the operator's
 * fallback folder under the same rules, which must not be another person's
 * Personal area. Pure.
 */
export function chooseRestoreFolder({
  ownerId,
  originalFolderId,
  original,
  fallbackFolderId,
  fallback,
}) {
  const usable = (p) => p !== null && !p.trashed && !p.curated;
  if (originalFolderId !== null && usable(original))
    return { folderId: originalFolderId, folderSource: "original" };
  if (fallbackFolderId === null) return { reason: "folder-missing" };
  if (!usable(fallback)) return { reason: "fallback-folder-unusable" };
  if (fallback.personalOwnerId !== null && fallback.personalOwnerId !== ownerId)
    return { reason: "fallback-folder-not-owners-area" };
  return { folderId: fallbackFolderId, folderSource: "fallback" };
}

/**
 * Pure per-item decision. `existing` is the live document the item restores
 * onto (the backed-up document itself, or the document an earlier restore
 * created from it), or null; `existingPlace` that document's folder place;
 * `folder` the chosen folder for a new document; `valid` whether the text
 * checks as the operator.
 */
export function planRestoreItem({
  kind,
  contentHash,
  existing,
  existingPlace,
  ownerKnown,
  folder,
  placeable,
  valid,
}) {
  const rejected = (reason) => ({ action: "rejected", reason });
  if (!RESTORABLE_KINDS.includes(kind)) return rejected("kind-not-restorable");
  if (existing) {
    if (existing.foreign) return rejected("document-of-another-tenant");
    if (existing.headContentHash === contentHash)
      return {
        action: "skip-identical",
        reason: existing.viaEarlierRestore ? "restored-earlier" : "current",
      };
    if (existing.kind !== kind) return rejected("kind-changed");
    if (existingPlace === null) return rejected("folder-unreadable");
    if (existingPlace.curated) return rejected("curated-area");
    if (existing.visibility === "shared" && !valid)
      return rejected("invalid-content-on-shared-document");
    return { action: "append" };
  }
  if (!ownerKnown) return rejected("owner-missing");
  if (folder.reason) return rejected(folder.reason);
  if (!placeable) return rejected("folder-refuses-kind");
  return {
    action: "create",
    disposition: valid ? "original-visibility" : "private-draft",
  };
}

export function restorePlanDigest({
  tenantId,
  manifestHash,
  fallbackFolderId,
  items,
}) {
  return `sha256:${createHash("sha256")
    .update(
      canonicalMetadata({
        version: RESTORE_REPORT_VERSION,
        tenantId,
        manifestHash,
        fallbackFolderId,
        items: items.map((i) => ({
          path: i.path,
          sourceDocumentId: i.sourceDocumentId,
          sourceRevisionId: i.sourceRevisionId,
          contentHash: i.contentHash,
          kind: i.kind,
          title: i.title ?? null,
          action: i.action,
          reason: i.reason ?? null,
          disposition: i.disposition ?? null,
          targetDocumentId: i.targetDocumentId ?? null,
          folderId: i.folderId ?? null,
          ownerId: i.ownerId ?? null,
          visibility: i.visibility ?? null,
          expectedHeadRevisionId: i.expectedHeadRevisionId ?? null,
          expectedVersion: i.expectedVersion ?? null,
          restoredFromRevisionId: i.restoredFromRevisionId ?? null,
        })),
      }),
    )
    .digest("hex")}`;
}

const titleOk = (t) =>
  typeof t === "string" &&
  t.trim().length > 0 &&
  t.length <= 512 &&
  Buffer.byteLength(t) <= 2048 &&
  ![...t].some((ch) => ch.codePointAt(0) < 32 || ch.codePointAt(0) === 127);
const titleOf = (entry) => {
  if (titleOk(entry.title)) return entry.title;
  const base = entry.path
    .split("/")
    .pop()
    .replace(/\.[^.]*$/, "");
  return titleOk(base) ? base : "Restored document";
};

/** Checks one manifest item and its bytes. A hash or length mismatch refuses the whole run. */
function localItem({ entry, bytes }) {
  if (
    !entry ||
    typeof entry !== "object" ||
    typeof entry.path !== "string" ||
    !entry.path.length ||
    Buffer.byteLength(entry.path) > RESTORE_LIMITS.maxPathBytes ||
    !isUuid(entry.documentId) ||
    !isUuid(entry.revisionId) ||
    typeof entry.contentHash !== "string" ||
    !SHA256.test(entry.contentHash) ||
    !Number.isSafeInteger(entry.byteLength) ||
    typeof entry.kind !== "string" ||
    !["shared", "private"].includes(entry.visibility) ||
    !isUuid(entry.owner?.id) ||
    !(entry.folderId === null || isUuid(entry.folderId))
  )
    throw new StoreError("backup-manifest-invalid");
  if (
    !(bytes instanceof Uint8Array) ||
    bytes.byteLength !== entry.byteLength ||
    sha256Of(bytes) !== entry.contentHash
  )
    throw new StoreError("backup-integrity-failed");
  const base = {
    path: entry.path,
    sourceDocumentId: entry.documentId,
    sourceRevisionId: entry.revisionId,
    contentHash: entry.contentHash,
    byteLength: entry.byteLength,
    kind: entry.kind,
    title: titleOf(entry),
    ownerId: entry.owner.id,
    originalFolderId: entry.folderId,
    originalVisibility: entry.visibility,
  };
  if (!RESTORABLE_KINDS.includes(entry.kind)) return { ...base, ok: true };
  if (bytes.byteLength > MAX_ASSET_SOURCE_BYTES)
    return { ...base, ok: false, reason: "too-large" };
  let text;
  try {
    text = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(
      bytes,
    );
  } catch {
    return { ...base, ok: false, reason: "not-utf8" };
  }
  if (!Buffer.from(text, "utf8").equals(Buffer.from(bytes)))
    return { ...base, ok: false, reason: "not-utf8" };
  return { ...base, ok: true, text };
}

function validateBackup(backup, tenantId) {
  closedInput(backup ?? {}, [
    "format",
    "formatVersion",
    "tenantId",
    "manifestHash",
    "items",
  ]);
  if (
    backup.format !== RESTORE_FORMAT ||
    backup.formatVersion !== RESTORE_FORMAT_VERSION
  )
    throw new StoreError("backup-format-unsupported");
  if (
    typeof backup.manifestHash !== "string" ||
    !SHA256.test(backup.manifestHash)
  )
    throw new StoreError("backup-manifest-invalid");
  if (backup.tenantId !== tenantId)
    throw new StoreError("backup-tenant-mismatch");
  if (
    !Array.isArray(backup.items) ||
    !backup.items.length ||
    backup.items.length > RESTORE_LIMITS.maxItems
  )
    throw new StoreError("invalid-input");
  let total = 0;
  const seen = new Set();
  const items = backup.items.map((i) => {
    closedInput(i ?? {}, ["entry", "bytes"]);
    const l = localItem(i);
    if (seen.has(l.sourceDocumentId)) throw new StoreError("invalid-input");
    seen.add(l.sourceDocumentId);
    total += l.byteLength;
    return l;
  });
  if (total > RESTORE_LIMITS.maxTotalBytes)
    throw new StoreError("capacity-exceeded");
  return items;
}

const chunks = (values, size = 1000) => {
  const out = [];
  for (let i = 0; i < values.length; i += size)
    out.push(values.slice(i, i + size));
  return out;
};

export function createRestoreServices(config) {
  const c = createServiceContext(config),
    sources = createSourceSelection({ ...config, context: c }),
    administrators = createAdministratorAuthority({
      tenantId: c.settings.tenantId,
      groupEvidence: config.administratorEvidence,
    });
  const maxDepth = () => c.settings.limits.maxFolderDepth - 1;

  async function requireAdministrator(tx, actor, state) {
    if (!(await administrators.evidence(tx, { actor, now: state.now })))
      throw new StoreError("administrator-required");
  }
  // A fresh copy of the read budget per bounded read, as an import's receipt checks take.
  const fresh = (state) => ({
    ...state,
    readBudget: structuredClone(state.readBudget),
  });

  /**
   * The stored facts the per-item decisions need, read in `tx`: the live
   * document each item restores onto, that document's folder place, the
   * original owner, the folder a new document would go to and whether that
   * folder takes the kind.
   */
  async function gather(tx, state, locals, fallbackFolderId) {
    const tenantId = c.settings.tenantId,
      places = new Map(),
      owners = new Map(),
      placeable = new Map();
    const place = async (folderId) => {
      if (folderId === null) return null;
      if (!places.has(folderId))
        places.set(
          folderId,
          await tx.restores.folderPlace({
            tenantId,
            folderId,
            maxDepth: maxDepth(),
          }),
        );
      return places.get(folderId);
    };
    const ownerKnown = async (id) => {
      if (!owners.has(id)) {
        let known = false;
        try {
          const s = await tx.subjects.get(id);
          known = s?.id === id && s.tenantId === tenantId;
        } catch (error) {
          if (error?.code !== "not-found") throw error;
        }
        owners.set(id, known);
      }
      return owners.get(id);
    };
    const takes = async (folderId, kind) => {
      const key = `${folderId}\n${kind}`;
      if (!placeable.has(key))
        placeable.set(
          key,
          await kindsPlaceable(tx, c, fresh(state), folderId, [kind]),
        );
      return placeable.get(key);
    };
    const restorable = locals.filter(
      (l) => l.ok && RESTORABLE_KINDS.includes(l.kind),
    );
    const states = new Map();
    for (const part of chunks(restorable))
      for (const s of await tx.restores.documentStates({
        tenantId,
        pairs: part.map((l) => ({
          documentId: l.sourceDocumentId,
          revisionId: l.sourceRevisionId,
        })),
      }))
        states.set(s.documentId, s);
    // A deleted or absent document an earlier restore re-created is restored onto that copy.
    const gone = restorable.filter((l) => {
      const own = states.get(l.sourceDocumentId);
      return !own || own.deletedAt !== null;
    });
    const copies = new Map();
    for (const part of chunks(gone))
      for (const p of await tx.restores.priorCreates({
        tenantId,
        sourceDocumentIds: part.map((l) => l.sourceDocumentId),
      }))
        if (p.deletedAt === null && !copies.has(p.sourceDocumentId))
          copies.set(p.sourceDocumentId, p.documentId);
    const copyStates = new Map();
    const copyPairs = [...copies.values()].map((documentId) => ({
      documentId,
      // No backed-up revision is one of a copy's own; any id of the right shape.
      revisionId: documentId,
    }));
    for (const part of chunks(copyPairs))
      for (const s of await tx.restores.documentStates({
        tenantId,
        pairs: part,
      }))
        copyStates.set(s.documentId, { ...s, sourceRevisionPresent: false });
    const out = new Map();
    for (const l of restorable) {
      const own = states.get(l.sourceDocumentId) ?? null;
      let existing = null;
      if (own && own.deletedAt === null) existing = own;
      else if (copies.has(l.sourceDocumentId))
        existing = {
          ...copyStates.get(copies.get(l.sourceDocumentId)),
          viaEarlierRestore: true,
        };
      const facts = {
        existing,
        absent: own === null,
        existingPlace: existing ? await place(existing.folderId) : null,
        ownerKnown: existing ? true : await ownerKnown(l.ownerId),
        folder: { reason: "not-needed" },
        placeable: false,
      };
      if (!existing) {
        facts.folder = chooseRestoreFolder({
          ownerId: l.ownerId,
          originalFolderId: l.originalFolderId,
          original: await place(l.originalFolderId),
          fallbackFolderId,
          fallback: await place(fallbackFolderId),
        });
        if (facts.folder.folderId)
          facts.placeable = await takes(facts.folder.folderId, l.kind);
      }
      out.set(l.sourceDocumentId, facts);
    }
    return out;
  }

  /** The report row (and digest input) of one item from its decision and facts. */
  function reportItem(l, facts, decision, inspection) {
    const r = {
      path: l.path,
      sourceDocumentId: l.sourceDocumentId,
      sourceRevisionId: l.sourceRevisionId,
      contentHash: l.contentHash,
      byteLength: l.byteLength,
      kind: l.kind,
      title: l.title,
      action: decision.action,
      ...(decision.reason ? { reason: decision.reason } : {}),
      ...(decision.disposition ? { disposition: decision.disposition } : {}),
      valid: inspection ? inspection.valid : null,
      diagnosticCount: inspection ? inspection.diagnostics.length : 0,
    };
    const e = facts?.existing;
    if (e && decision.action !== "rejected") r.targetDocumentId = e.documentId;
    if (decision.action === "append")
      Object.assign(r, {
        folderId: e.folderId,
        ownerId: e.ownerId,
        visibility: e.visibility,
        expectedHeadRevisionId: e.headRevisionId,
        expectedVersion: e.version,
        restoredFromRevisionId: e.sourceRevisionPresent
          ? l.sourceRevisionId
          : null,
        ...(e.viaEarlierRestore ? { onto: "earlier-restore" } : {}),
      });
    if (decision.action === "create")
      Object.assign(r, {
        folderId: facts.folder.folderId,
        folderSource: facts.folder.folderSource,
        ownerId: l.ownerId,
        visibility: inspection.valid ? l.originalVisibility : "private",
        // An absent document keeps its id; a deleted one gets a new id.
        targetDocumentId: facts.absent ? l.sourceDocumentId : null,
      });
    return r;
  }

  async function plan(args, keys) {
    closedInput(args ?? {}, keys);
    const { actor, backup, requestId } = args;
    const fallbackFolderId = args.fallbackFolderId ?? null;
    if (fallbackFolderId !== null) requireUuid(fallbackFolderId);
    commandAudit(actor ?? {}, RESTORE_CREATE_ACTION, requestId);
    const locals = validateBackup(backup, c.settings.tenantId);
    const read = await c.store.read(async (tx) => {
      const state = await c.authenticate(tx, actor);
      await requireAdministrator(tx, actor, state);
      const captured = await sources.capture(tx, {
        actor,
        state,
        selections: [],
      });
      return {
        captured,
        facts: await gather(tx, state, locals, fallbackFolderId),
      };
    });
    // DG-137: a Markdown document's pins follow its references; they are derived from its
    // text as the operator, with no parent pins, as an import derives them.
    const derive = (kind, yamlText) =>
      c.store.read(async (tx) =>
        sources.capture(tx, {
          actor,
          state: await c.authenticate(tx, actor),
          selections: [],
          completion: { kind, yamlText },
          references: {
            documentId: null,
            excludePrivate: true,
            parentPins: [],
          },
        }),
      );
    const planned = [];
    for (const l of locals) {
      const facts = read.facts.get(l.sourceDocumentId) ?? null;
      let inspection = null,
        handle = null,
        decision;
      if (!l.ok) decision = { action: "rejected", reason: l.reason };
      else if (!facts) decision = planRestoreItem({ kind: l.kind });
      else {
        const identical =
          facts.existing && facts.existing.headContentHash === l.contentHash;
        let refused = null;
        if (!identical) {
          try {
            handle = await sources.inspect(
              follows(l.kind) ? await derive(l.kind, l.text) : read.captured,
              { kind: l.kind, yamlText: l.text },
            );
          } catch (error) {
            // A text the catalog refuses outright (an unknown reference, a source outside
            // its selection) is reported for this item; it never stops the others.
            if (!(error instanceof StoreError) || PROPAGATED.has(error.code))
              throw error;
            refused = error.code;
          }
        }
        if (handle) {
          const data = sources.get(handle);
          inspection = {
            valid: data.valid === true,
            diagnostics: data.diagnostics,
            schemaVersion: safeVersion(
              assetKind(l.kind)?.schemaVersion ??
                data.inspection.dialectVersion ??
                null,
            ),
          };
        }
        decision = refused
          ? { action: "rejected", reason: `content-${refused}` }
          : planRestoreItem({
              kind: l.kind,
              contentHash: l.contentHash,
              ...facts,
              valid: inspection?.valid ?? true,
            });
      }
      planned.push({
        local: l,
        handle,
        inspection,
        report: reportItem(l, facts, decision, inspection),
      });
    }
    const items = planned.map((p) => p.report);
    const summary = {};
    for (const i of items) summary[i.action] = (summary[i.action] ?? 0) + 1;
    return {
      planned,
      fallbackFolderId,
      report: {
        version: RESTORE_REPORT_VERSION,
        mode: "preview",
        tenantId: c.settings.tenantId,
        actorId: actor.id,
        manifestHash: backup.manifestHash,
        fallbackFolderId,
        scope: RESTORE_SCOPE,
        planDigest: restorePlanDigest({
          tenantId: c.settings.tenantId,
          manifestHash: backup.manifestHash,
          fallbackFolderId,
          items,
        }),
        summary,
        items,
      },
    };
  }

  const same = (a, b) =>
    [
      "action",
      "disposition",
      "targetDocumentId",
      "folderId",
      "ownerId",
      "visibility",
      "expectedHeadRevisionId",
      "expectedVersion",
      "restoredFromRevisionId",
    ].every((k) => (a[k] ?? null) === (b[k] ?? null));

  /**
   * One item in its own transaction: lock the backed-up document's id, decide
   * again on what is stored now (anything changed since the plan fails the item
   * with `precondition-failed`), recheck the derived pins, then write one
   * revision and its one audit row.
   */
  async function applyItem({
    actor,
    item,
    fallbackFolderId,
    planDigest,
    requestId,
  }) {
    const l = item.local,
      planned = item.report;
    return c.store.transaction(async (tx) => {
      const state = await c.authenticate(tx, actor);
      await requireAdministrator(tx, actor, state);
      await tx.restores.lockSource(l.sourceDocumentId);
      const facts = (await gather(tx, state, [l], fallbackFolderId)).get(
        l.sourceDocumentId,
      );
      const decision = planRestoreItem({
        kind: l.kind,
        contentHash: l.contentHash,
        ...facts,
        valid: item.inspection.valid,
      });
      const now = reportItem(l, facts, decision, item.inspection);
      if (!same(now, planned)) throw new StoreError("precondition-failed");
      const data = sources.get(item.handle);
      if (follows(l.kind) && data.documentIds.length)
        await lockSourceDocuments(c, tx, data.documentIds, actor, state);
      await sources.recheck(tx, { actor, state, prepared: item.handle });
      if ((data.valid === true) !== item.inspection.valid)
        throw new StoreError("precondition-failed");
      const revision = {
        sourceBytes: exactSource(l.text),
        actorId: actor.id,
        schemaVersion: item.inspection.schemaVersion,
        rendererVersion: CONTENT_RENDERER,
        summary: "",
        kind: "restore",
        restoredFromRevisionId: planned.restoredFromRevisionId ?? null,
        valid: data.valid === true,
        diagnostics: data.diagnostics,
        dependencies: data.dependencies,
        overrideBases: data.overrideBases ?? [],
        manifest: data.manifest.version === 2 ? data.manifest : undefined,
        assetIds: [],
      };
      const details = {
        receiptVersion: RESTORE_RECEIPT_VERSION,
        sourceDocumentId: l.sourceDocumentId,
        sourceRevisionId: l.sourceRevisionId,
        contentHash: l.contentHash,
        path: l.path,
        manifestHash: item.manifestHash,
        planDigest,
        disposition: planned.disposition ?? "append",
      };
      if (planned.action === "append") {
        const d = await tx.documents.append({
          documentId: planned.targetDocumentId,
          expectedHeadRevisionId: planned.expectedHeadRevisionId,
          expectedVersion: planned.expectedVersion,
          revision,
          audit: {
            ...commandAudit(actor, RESTORE_APPEND_ACTION, requestId),
            details,
          },
        });
        return {
          result: "appended",
          documentId: d.id,
          revisionId: d.headRevisionId,
        };
      }
      const d = await tx.documents.createWithRevision({
        ...(planned.targetDocumentId ? { id: planned.targetDocumentId } : {}),
        folderId: planned.folderId,
        ownerId: planned.ownerId,
        title: l.title,
        kind: l.kind,
        visibility: planned.visibility,
        revision: { ...revision, restoredFromRevisionId: null },
        audit: {
          ...commandAudit(actor, RESTORE_CREATE_ACTION, requestId),
          details,
        },
      });
      return {
        result: "created",
        documentId: d.id,
        revisionId: d.headRevisionId,
      };
    });
  }

  const KEYS = ["actor", "backup", "fallbackFolderId", "requestId"];
  return {
    /** Dry run: proves the administrator, checks every item and plans. Writes nothing. */
    async preview(args) {
      return (await plan(args, KEYS)).report;
    },
    /** Re-plans and refuses unless the plan digest equals the reviewed preview's. */
    async apply(args) {
      const { expectedPlanDigest, ...rest } = args ?? {};
      if (
        typeof expectedPlanDigest !== "string" ||
        !SHA256.test(expectedPlanDigest)
      )
        throw new StoreError("invalid-input");
      const { planned, fallbackFolderId, report } = await plan(rest, KEYS);
      if (expectedPlanDigest !== report.planDigest)
        throw new StoreError("precondition-failed");
      const results = [];
      for (const [index, item] of planned.entries()) {
        if (!["create", "append"].includes(item.report.action)) {
          results.push({ ...item.report, result: "not-applied" });
          continue;
        }
        try {
          const outcome = await applyItem({
            actor: rest.actor,
            item: { ...item, manifestHash: report.manifestHash },
            fallbackFolderId,
            planDigest: report.planDigest,
            requestId: `${rest.requestId.slice(0, 100)}/${index}`,
          });
          results.push({ ...item.report, ...outcome });
        } catch (error) {
          // Losing the session or the administrator role stops the run; other failures
          // are per item, and a rerun of the same backup skips what was written.
          if (PROPAGATED.has(error?.code)) throw error;
          results.push({
            ...item.report,
            result: "failed",
            code: error instanceof StoreError ? error.code : "unavailable",
          });
        }
      }
      const summary = {};
      for (const i of results) summary[i.result] = (summary[i.result] ?? 0) + 1;
      return { ...report, mode: "apply", results: summary, items: results };
    },
  };
}
