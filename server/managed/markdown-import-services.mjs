import { randomUUID } from "node:crypto";
import { StoreError } from "./store-errors.mjs";
import { requireUuid, closedInput } from "./facts.mjs";
import {
  createServiceContext,
  commandAudit,
  requireDecision,
} from "./service-context.mjs";
import { authorizeFolderManager, evaluatePolicy } from "./policy.mjs";
import {
  createSourceSelection,
  CONTENT_RENDERER,
  exactSource,
} from "./source-selection.mjs";
import { auditBrandSwitch } from "./brand-mode.mjs";
import { lockSourceDocuments, storedHeadingIds } from "./content-services.mjs";
import { assetKind } from "./asset-kinds.mjs";
import { kindsPlaceable, requireKindsPlaceable } from "./catalog-documents.mjs";
import { aggregateEtag } from "./preconditions.mjs";
import { openPackage, PackageError } from "./ooxml-package.mjs";
import {
  MARKDOWN_IMPORT_LIMITS,
  classifyPath,
  contentHash,
  decodeMarkdown,
  foldersOf,
  isJunkPath,
  markdownTitle,
  needsFixing,
  planDigest,
  rewriteLinks,
  validOtherPath,
} from "./markdown-import-plan.mjs";

/**
 * DG-201: Markdown folder import into one managed folder, from one ZIP upload.
 *
 * `preview` reads the archive, decides access and plans; it writes nothing.
 * `apply` plans again, refuses a plan whose digest is not the one the caller
 * reviewed (412), creates the missing folders, allocates the new documents'
 * ids, rewrites every text with the final ids, then writes each document in
 * its own transaction together with its receipt. A failed item is reported
 * and the rest continue. Nothing is ever deleted.
 *
 * Receipts are audit rows (`import.markdown`, repositories/imports.mjs) keyed
 * by the target folder and the file's path in the upload. The first receipt
 * of a path names its document, wherever it has moved since; the last one
 * names the revision the import last wrote, so a different head means the
 * document changed in Atlas (`changedInAtlas`).
 *
 * This module never echoes file content in an error; the plan lists paths,
 * titles and link targets, which are the caller's own upload.
 */

const DOC = "doc";
const SCHEMA_VERSION = assetKind(DOC).schemaVersion;
export const MARKDOWN_RECEIPT_VERSION = 1;

/** The upload refusals: 413 for a bound, 422 for anything else unreadable. */
const BOUNDS = new Set([
  "package-too-large",
  "too-many-entries",
  "entry-too-large",
  "compression-ratio",
]);
function uploadRefusal(status) {
  const failure = new StoreError("invalid-upload");
  failure.upload =
    status === 413
      ? {
          status: 413,
          code: "request-too-large",
          message:
            "The import is larger than allowed: at most 1,000 Markdown files and 50 MB of Markdown.",
        }
      : {
          status: 422,
          code: "validation-failed",
          message: "The file is not a ZIP archive Atlas can import.",
        };
  return failure;
}

/** Archive bounds: the upload cap; Markdown bounds are enforced on declared sizes. */
const ARCHIVE_LIMITS = Object.freeze({
  maxArchiveBytes: 16 * 1024 * 1024,
  maxEntries: 0xfffe,
  maxEntryBytes: 0xfffffffe,
  maxTotalBytes: Number.MAX_SAFE_INTEGER,
  maxRatio: Number.MAX_SAFE_INTEGER,
});

const PROPAGATED = new Set([
  "authentication-required",
  "store-unavailable",
  "transaction-retry-required",
  "transaction-closed",
]);
const FAIL_CLOSED = new Set([
  "authentication-required",
  "policy-unavailable",
  "capacity-exceeded",
]);
const parentOf = (path) => path.split("/").slice(0, -1).join("/");
const depthOf = (path) => (path === "" ? 0 : path.split("/").length);

/** The upload's entries: `{ path, size, bytes? }` per non-junk path, sorted by path. */
export function readArchive(bytes, otherFiles) {
  if (!Buffer.isBuffer(bytes)) throw new StoreError("invalid-input");
  let pkg;
  try {
    pkg = openPackage(bytes, ARCHIVE_LIMITS);
  } catch (error) {
    if (error instanceof PackageError)
      throw uploadRefusal(BOUNDS.has(error.code) ? 413 : 422);
    throw error;
  }
  const entries = new Map();
  for (const name of pkg.names)
    if (!isJunkPath(name))
      entries.set(name, { path: name, size: pkg.size(name), zipped: true });
  for (const path of otherFiles)
    if (!isJunkPath(path) && !entries.has(path))
      entries.set(path, { path, size: null, zipped: false });
  const sorted = [...entries.values()].sort((a, b) =>
    a.path < b.path ? -1 : a.path > b.path ? 1 : 0,
  );
  let files = 0,
    total = 0;
  for (const e of sorted) {
    e.class = e.zipped
      ? classifyPath(e.path, e.size)
      : classifyPath(e.path, null);
    // A listed (not uploaded) Markdown path has no text to import.
    if (!e.zipped && e.class.kind === "markdown")
      e.class = { kind: "skip", reason: "not-markdown" };
    if (e.class.kind !== "markdown") continue;
    files += 1;
    total += e.size;
  }
  if (
    files > MARKDOWN_IMPORT_LIMITS.maxMarkdownFiles ||
    total > MARKDOWN_IMPORT_LIMITS.maxMarkdownBytes
  )
    throw uploadRefusal(413);
  for (const e of sorted) {
    if (e.class.kind !== "markdown") continue;
    let data;
    try {
      data = pkg.read(e.path, MARKDOWN_IMPORT_LIMITS.maxFileBytes);
    } catch (error) {
      if (error instanceof PackageError)
        throw uploadRefusal(BOUNDS.has(error.code) ? 413 : 422);
      throw error;
    }
    const text = decodeMarkdown(data);
    if (text === null) e.class = { kind: "skip", reason: "not-utf8" };
    else e.text = text;
  }
  return sorted;
}

/** `otherFiles` as sent: a JSON array of relative paths, or absent. */
export function parseOtherFiles(value) {
  if (value === undefined) return [];
  let list;
  try {
    list = typeof value === "string" ? JSON.parse(value) : value;
  } catch {
    throw new StoreError("invalid-input");
  }
  if (
    !Array.isArray(list) ||
    list.length > MARKDOWN_IMPORT_LIMITS.maxOtherFiles ||
    !list.every(validOtherPath) ||
    new Set(list).size !== list.length
  )
    throw new StoreError("invalid-input");
  return list;
}

export function createMarkdownImportServices(config) {
  const c = createServiceContext(config),
    sources = createSourceSelection({ ...config, context: c }),
    content = config.contentServices,
    folders = config.folderServices;
  if (
    typeof content?.preparedCommands?.prepareCreate !== "function" ||
    typeof content?.preparedCommands?.prepareSave !== "function" ||
    typeof folders?.create !== "function"
  )
    throw new Error("Markdown import requires content and folder services.");

  /** A policy decision as a boolean; failures that must not look like "no" propagate. */
  function allowed(decision) {
    if (decision.allowed) return true;
    if (FAIL_CLOSED.has(decision.code)) requireDecision(decision);
    return false;
  }
  const evaluate = (facts, actor, state, action, resource, operation = {}) =>
    allowed(
      evaluatePolicy({
        facts,
        actor,
        now: state.now,
        action,
        resource,
        operation,
      }),
    );

  /**
   * The target folder: visible (else 404) and open to document creation by the
   * actor (else `forbidden`, 403). Returns its facts.
   */
  async function target(tx, actor, state, folderId) {
    const resource = { kind: "folder", id: folderId };
    const facts = await c.load(tx, actor, state, "folder.read", resource);
    c.decide(facts, actor, state.now, "folder.read", resource);
    if (
      !evaluate(facts, actor, state, "document.create", resource, {
        contentValidated: true,
      })
    )
      throw new StoreError("forbidden");
    return facts;
  }

  /**
   * What `actor` may do in an existing folder, each check on its own copy of the
   * read budget; null when the folder is not visible to them.
   */
  async function folderAccess(tx, actor, state, budget, id) {
    const resource = { kind: "folder", id };
    try {
      const own = { ...state, readBudget: { ...budget } };
      const facts = await c.load(tx, actor, own, "folder.read", resource);
      if (!evaluate(facts, actor, state, "folder.read", resource)) return null;
      return {
        id,
        exists: true,
        canCreate: evaluate(facts, actor, state, "document.create", resource, {
          contentValidated: true,
        }),
        canManage: allowed(
          authorizeFolderManager({
            actor,
            folderId: id,
            facts,
            now: state.now,
          }),
        ),
        placeable: await kindsPlaceable(tx, c, own, id, [DOC]),
      };
    } catch (error) {
      if (!(error instanceof StoreError) || PROPAGATED.has(error.code))
        throw error;
      return null;
    }
  }

  /** The document a receipt names, as the actor may use it. */
  async function receiptState(tx, actor, state, budget, r) {
    if (r.deletedAt !== null && r.deletedAt !== undefined)
      return r.visibility === "private" && r.ownerId !== actor.id
        ? { status: "no-access" }
        : { status: "trashed" };
    const resource = { kind: "document", id: r.documentId };
    try {
      const own = { ...state, readBudget: { ...budget } };
      const facts = await c.load(tx, actor, own, "document.write", resource);
      if (!evaluate(facts, actor, state, "document.write", resource))
        return { status: "no-access" };
      const d = facts.documents[r.documentId];
      if (!d || d.kind !== DOC) return { status: "no-access" };
      const head = await tx.imports.revisionFacts({
        documentId: d.id,
        revisionId: d.headRevisionId,
      });
      return {
        status: "exists",
        documentId: d.id,
        headRevisionId: d.headRevisionId,
        headHash: head.contentHash,
        // DG-317: the head's text, so the file's id-less headings get the ids they had.
        headText: facts.revisions?.[d.headRevisionId]?.yaml,
        version: String(d.version),
        visibility: d.visibility === "private" ? "private-draft" : "shared",
        changedInAtlas: d.headRevisionId !== r.revisionId,
      };
    } catch (error) {
      if (!(error instanceof StoreError) || PROPAGATED.has(error.code))
        throw error;
      return { status: "no-access" };
    }
  }

  /** Existing folders for `dirs` (paths under the target), resolved top down. */
  async function resolveFolders(tx, actor, state, budget, root, dirs) {
    const resolved = new Map([["", root]]);
    const byDepth = new Map();
    for (const dir of dirs) {
      const depth = depthOf(dir);
      if (!byDepth.has(depth)) byDepth.set(depth, []);
      byDepth.get(depth).push(dir);
    }
    for (const depth of [...byDepth.keys()].sort((a, b) => a - b)) {
      const level = byDepth.get(depth);
      const lookups = level.filter((dir) => resolved.get(parentOf(dir)).exists);
      const rows = lookups.length
        ? await tx.imports.childFoldersNamed({
            parentIds: [
              ...new Set(lookups.map((d) => resolved.get(parentOf(d)).id)),
            ],
            names: [...new Set(lookups.map((d) => d.split("/").at(-1)))],
          })
        : [];
      for (const dir of level) {
        const parent = resolved.get(parentOf(dir));
        let found = null;
        if (parent.exists) {
          const name = dir.split("/").at(-1);
          for (const row of rows) {
            if (row.parentId !== parent.id || row.name !== name) continue;
            found = await folderAccess(tx, actor, state, budget, row.id);
            if (found) break;
          }
        }
        resolved.set(
          dir,
          found ?? {
            id: null,
            exists: false,
            // A new folder is made by its nearest existing ancestor's manager, who then
            // owns it; it refuses what that ancestor refuses.
            creatable: parent.exists ? parent.canManage : parent.creatable,
            placeable: parent.placeable,
          },
        );
      }
    }
    return resolved;
  }

  async function plan(args, keys) {
    closedInput(args, keys);
    const { actor, folderId, bytes, requestId } = args;
    requireUuid(folderId);
    commandAudit(actor ?? {}, "document.create", requestId);
    const otherFiles = parseOtherFiles(args.otherFiles);
    const entries = readArchive(bytes, otherFiles);
    const markdown = entries.filter((e) => e.class.kind === "markdown");
    const read = await c.store.read(async (tx) => {
      const state = await c.authenticate(tx, actor);
      const facts = await target(tx, actor, state, folderId);
      await requireKindsPlaceable(tx, c, state, folderId, [DOC]);
      const budget = { ...state.readBudget };
      const root = {
        id: folderId,
        exists: true,
        canCreate: true,
        canManage: allowed(
          authorizeFolderManager({
            actor,
            folderId,
            facts,
            now: state.now,
          }),
        ),
        placeable: true,
      };
      const receipts = new Map();
      if (markdown.length)
        for (const r of await tx.imports.findMarkdownReceipts({
          tenantId: c.settings.tenantId,
          folderId,
          importKeys: markdown.map((e) => e.path),
        }))
          receipts.set(
            r.importKey,
            await receiptState(tx, actor, state, budget, r),
          );
      const creating = markdown
        .filter((e) => !receipts.has(e.path))
        .map((e) => e.path);
      const resolved = await resolveFolders(
        tx,
        actor,
        state,
        budget,
        root,
        foldersOf(creating),
      );
      return { receipts, resolved };
    });

    // Decisions before links: a link resolves only to a document this import writes or keeps.
    const items = entries.map((e) => {
      if (e.class.kind !== "markdown")
        return { path: e.path, action: "skip", reason: e.class.reason };
      const base = {
        path: e.path,
        title: markdownTitle(e.text, e.path),
        text: e.text,
        sourceHash: contentHash(e.text),
      };
      const existing = read.receipts.get(e.path);
      if (existing?.status === "trashed")
        return { ...base, action: "skip", reason: "trashed-in-atlas" };
      if (existing?.status === "no-access")
        return { ...base, action: "skip", reason: "no-access" };
      if (existing) return { ...base, action: "update", existing };
      const folder = read.resolved.get(parentOf(e.path));
      const writable = folder.exists
        ? folder.canCreate && folder.placeable
        : folder.creatable && folder.placeable;
      return writable
        ? { ...base, action: "create" }
        : { ...base, action: "skip", reason: "no-access" };
    });
    const placeholders = new Map();
    items
      .filter((i) => i.action === "create")
      .forEach((i, n) =>
        placeholders.set(
          i.path,
          `00000000-0000-4000-8000-${n.toString(16).padStart(12, "0")}`,
        ),
      );
    const indexed = new Map(items.map((i) => [i.path, i]));
    const lookup = (path) => {
      const item = indexed.get(path);
      if (item?.action === "create") return placeholders.get(path);
      // `existing` only on update items; some turn "unchanged" below and stay linkable.
      if (item?.existing) return item.existing.documentId;
      return null;
    };
    const newIds = new Set(placeholders.values());
    for (const item of items) {
      if (!["create", "update"].includes(item.action)) {
        item.linksToFix = [];
        item.linkCount = 0;
        continue;
      }
      const r = rewriteLinks(item.text, item.path, lookup);
      item.linksToFix = r.linksToFix;
      item.linkCount = r.linkCount;
      item.needsFixing = needsFixing(r.text);
      if (item.action === "create")
        item.visibility = item.needsFixing ? "private-draft" : "shared";
      else {
        const e = item.existing;
        item.documentId = e.documentId;
        item.headRevisionId = e.headRevisionId;
        item.visibility = e.visibility;
        item.changedInAtlas = e.changedInAtlas;
        // DG-317: compared as the import would store it, with its headings' ids.
        if (
          !r.rewritten.some((id) => newIds.has(id)) &&
          contentHash(storedHeadingIds(DOC, r.text, e.headText).text) ===
            e.headHash
        )
          item.action = "unchanged";
      }
    }
    const creating = items.filter((i) => i.action === "create");
    const folderList = foldersOf(creating.map((i) => i.path)).map((path) => ({
      path,
      action: read.resolved.get(path).exists ? "exists" : "create",
    }));
    const count = (action) => items.filter((i) => i.action === action).length;
    const writing = items.filter((i) =>
      ["create", "update", "unchanged"].includes(i.action),
    );
    const report = {
      planDigest: planDigest({ folderId, folders: folderList, items }),
      summary: {
        new: count("create"),
        updated: count("update"),
        unchanged: count("unchanged"),
        skipped: count("skip"),
        linksToFix: writing.reduce((n, i) => n + i.linkCount, 0),
        needsFixing: items.filter(
          (i) =>
            ["create", "update"].includes(i.action) && i.needsFixing === true,
        ).length,
        foldersToCreate: folderList.filter((f) => f.action === "create").length,
      },
      folders: folderList,
      items: items.map(reportItem),
    };
    return { report, items, resolved: read.resolved, folderList };
  }

  function reportItem(i) {
    return {
      path: i.path,
      ...(i.title !== undefined ? { title: i.title } : {}),
      action: i.action,
      ...(i.reason ? { reason: i.reason } : {}),
      ...(i.visibility ? { visibility: i.visibility } : {}),
      ...(i.needsFixing !== undefined ? { needsFixing: i.needsFixing } : {}),
      ...(i.changedInAtlas !== undefined
        ? { changedInAtlas: i.changedInAtlas }
        : {}),
      ...(i.documentId ? { documentId: i.documentId } : {}),
      linksToFix: i.linksToFix ?? [],
    };
  }

  /**
   * Locks the item's key, authenticates (the transaction's gate), and refuses
   * when another import wrote the key meanwhile.
   */
  async function guard(tx, folderId, item, actor) {
    await tx.imports.lockKey({ folderId, importKey: item.path });
    await c.authenticate(tx, actor);
    const [current] = await tx.imports.findMarkdownReceipts({
      tenantId: c.settings.tenantId,
      folderId,
      importKeys: [item.path],
    });
    const expected = item.existing?.documentId ?? null;
    if ((current?.documentId ?? null) !== expected)
      throw new StoreError("conflict");
  }

  async function receipt(
    tx,
    { actor, folderId, item, text, documentId, revisionId, version, requestId },
  ) {
    const stored = await tx.imports.revisionFacts({ documentId, revisionId });
    if (
      stored.contentHash !== contentHash(text) ||
      stored.byteLength !== String(Buffer.byteLength(text))
    )
      throw new StoreError("conflict");
    await tx.imports.recordMarkdownReceipt({
      actorId: actor.id,
      documentId,
      resourceVersion: version,
      requestId,
      details: {
        receiptVersion: MARKDOWN_RECEIPT_VERSION,
        folderId,
        importKey: item.path,
        sourceContentHash: item.sourceHash,
        contentHash: stored.contentHash,
        byteLength: Buffer.byteLength(text),
        revisionId,
        visibility: stored.valid === false ? "private-draft" : "shared",
        valid: stored.valid !== false,
      },
    });
  }

  async function createShared({ actor, folderId, item, text, at, id, rid }) {
    const handle = await content.preparedCommands.prepareCreate(
      {
        actor,
        input: {
          folderId: at,
          title: item.title,
          kind: DOC,
          yaml: text,
          schemaVersion: SCHEMA_VERSION,
          dependencySelections: [],
        },
        requestId: rid,
      },
      { revisionKind: "import", documentId: id },
    );
    return c.store.transaction(
      async (tx) => {
        await guard(tx, folderId, item, actor);
        const created = await content.preparedCommands.execute(tx, {
          actor,
          prepared: handle,
        });
        const revisionId = created.value.headRevisionId;
        await receipt(tx, {
          actor,
          folderId,
          item,
          text,
          documentId: created.value.id,
          revisionId,
          version: "1",
          requestId: rid,
        });
        return {
          result: "created",
          documentId: created.value.id,
          revisionId,
        };
      },
      {
        policyMutation: content.preparedCommands.requiresPolicyMutation(handle),
      },
    );
  }

  async function createDraft({ actor, folderId, item, text, at, id, rid }) {
    const captured = await c.store.read(async (tx) => {
      const state = await c.authenticate(tx, actor);
      return sources.capture(tx, {
        actor,
        state,
        selections: [],
        completion: { kind: DOC, yamlText: text },
        overlay: () => sources.ownArea(tx, actor, state, at),
        references: { documentId: null, excludePrivate: true, parentPins: [] },
      });
    });
    const handle = await sources.inspect(captured, {
      kind: DOC,
      yamlText: text,
    });
    return c.store.transaction(async (tx) => {
      await guard(tx, folderId, item, actor);
      const state = await c.authenticate(tx, actor);
      // A private draft needs the role a create needs, as the YAML import's drafts do.
      await sources.load(
        tx,
        actor,
        state,
        "document.create",
        { kind: "folder", id: at },
        { contentValidated: true },
      );
      await requireKindsPlaceable(tx, c, state, at, [DOC]);
      const data = sources.get(handle);
      if (data.documentIds.length)
        await lockSourceDocuments(c, tx, data.documentIds, actor, state);
      await sources.recheck(tx, { actor, state, prepared: handle });
      const d = await tx.documents.createWithRevision({
        id,
        folderId: at,
        ownerId: actor.id,
        title: item.title,
        kind: DOC,
        visibility: "private",
        revision: {
          sourceBytes: exactSource(text),
          actorId: actor.id,
          schemaVersion: SCHEMA_VERSION,
          rendererVersion: CONTENT_RENDERER,
          summary: "",
          kind: "import",
          valid: data.valid === true,
          diagnostics: data.diagnostics,
          reviewBasePublicationId: null,
          dependencies: data.dependencies,
          overrideBases: data.overrideBases ?? [],
          manifest: data.manifest.version === 2 ? data.manifest : undefined,
          assetIds: [],
        },
        audit: commandAudit(actor, "document.create", rid),
      });
      // DG-610: a shared create and an update are recorded by the content services.
      await auditBrandSwitch(tx, {
        actor,
        kind: DOC,
        before: null,
        after: text,
        document: d,
        requestId: rid,
      });
      // Prove the inserted record under ordinary private authoring policy before commit.
      await sources.load(tx, actor, state, "document.write", {
        kind: "document",
        id: d.id,
      });
      await receipt(tx, {
        actor,
        folderId,
        item,
        text,
        documentId: d.id,
        revisionId: d.headRevisionId,
        version: String(d.version),
        requestId: rid,
      });
      return {
        result: "created",
        documentId: d.id,
        revisionId: d.headRevisionId,
      };
    });
  }

  async function update({ actor, folderId, item, text, rid }) {
    const e = item.existing;
    const handle = await content.preparedCommands.prepareSave(
      {
        actor,
        documentId: e.documentId,
        input: {
          expectedRevisionId: e.headRevisionId,
          yaml: text,
          schemaVersion: SCHEMA_VERSION,
          summary: "",
        },
        ifMatch: aggregateEtag({
          tenantId: c.settings.tenantId,
          kind: "document",
          id: e.documentId,
          version: e.version,
        }),
        requestId: rid,
      },
      { revisionKind: "import" },
    );
    return c.store.transaction(
      async (tx) => {
        await guard(tx, folderId, item, actor);
        const saved = await content.preparedCommands.execute(tx, {
          actor,
          prepared: handle,
        });
        // A save answers the new revision; the receipt records the document's new version.
        const revisionId = saved.value.id;
        const d = await tx.documents.get(e.documentId);
        await receipt(tx, {
          actor,
          folderId,
          item,
          text,
          documentId: e.documentId,
          revisionId,
          version: String(d.version),
          requestId: rid,
        });
        return { result: "updated", documentId: e.documentId, revisionId };
      },
      {
        policyMutation: content.preparedCommands.requiresPolicyMutation(handle),
      },
    );
  }

  /** The new folders, parents first; a failed folder fails everything below it. */
  async function createFolders({ actor, folderList, resolved, requestId }) {
    const ids = new Map([["", resolved.get("").id]]);
    for (const [path, f] of resolved) if (f.exists) ids.set(path, f.id);
    const caller = {
      type: "user",
      tenantId: c.settings.tenantId,
      objectId: actor.objectId,
    };
    let n = 0;
    for (const f of folderList) {
      if (f.action !== "create") continue;
      const parentId = ids.get(parentOf(f.path));
      if (!parentId) continue;
      n += 1;
      try {
        const created = await folders.create({
          actor,
          input: {
            parentId,
            name: f.path.split("/").at(-1),
            accessMode: "inherited",
            owners: [caller],
            grants: [{ principal: { ...caller }, role: "folder-owner" }],
          },
          requestId: `${requestId.slice(0, 100)}/folder/${n}`,
        });
        ids.set(f.path, created.value.id);
      } catch (error) {
        if (error?.code === "authentication-required") throw error;
      }
    }
    return ids;
  }

  const KEYS = ["actor", "folderId", "bytes", "otherFiles", "requestId"];
  return Object.freeze({
    /**
     * Whether the actor may import into the folder, decided before the body is
     * read: an invisible folder is `not-found` (404), one the actor may not
     * create documents in is `forbidden` (403).
     */
    async authorize({ actor, folderId }) {
      requireUuid(folderId);
      await c.store.read(async (tx) => {
        const state = await c.authenticate(tx, actor);
        await target(tx, actor, state, folderId);
      });
    },
    /** Dry run: reads, authorizes and plans; writes nothing. */
    async preview(args) {
      return (await plan(args, KEYS)).report;
    },
    /** Plans again, checks the digest (412), then writes item by item. */
    async apply(args) {
      const { expectedPlanDigest, ...rest } = args ?? {};
      if (typeof expectedPlanDigest !== "string")
        throw new StoreError("invalid-input");
      const { report, items, resolved, folderList } = await plan(rest, KEYS);
      if (expectedPlanDigest !== report.planDigest)
        throw new StoreError("precondition-failed");
      const { actor, folderId, requestId } = rest;
      const folderIds = await createFolders({
        actor,
        folderList,
        resolved,
        requestId,
      });
      // Every new document's id exists before any text is written, so links
      // between new documents resolve in their first revisions.
      const ids = new Map();
      for (const i of items)
        if (i.action === "create") ids.set(i.path, randomUUID());
        else if (i.action === "update" || i.action === "unchanged")
          ids.set(i.path, i.existing.documentId);
      const results = [];
      for (const [index, item] of items.entries()) {
        if (item.action === "skip") {
          results.push({ path: item.path, result: "skipped" });
          continue;
        }
        if (item.action === "unchanged") {
          results.push({
            path: item.path,
            result: "unchanged",
            documentId: item.existing.documentId,
          });
          continue;
        }
        const rid = `${requestId.slice(0, 100)}/${index}`;
        // DG-317: every heading is stored with its id; an update gives back the head's.
        const text = storedHeadingIds(
          DOC,
          rewriteLinks(item.text, item.path, (p) => ids.get(p) ?? null).text,
          item.existing?.headText,
        ).text;
        try {
          let outcome;
          if (item.action === "update")
            outcome = await update({ actor, folderId, item, text, rid });
          else {
            const at = folderIds.get(parentOf(item.path));
            if (!at) throw new StoreError("not-found");
            const args = {
              actor,
              folderId,
              item,
              text,
              at,
              id: ids.get(item.path),
              rid,
            };
            if (item.needsFixing) outcome = await createDraft(args);
            else
              try {
                outcome = await createShared(args);
              } catch (error) {
                // The full inspection (references included) found an error the plan's
                // could not: the document becomes a private draft instead.
                if (error?.code !== "invalid-content") throw error;
                outcome = await createDraft(args);
              }
          }
          results.push({ path: item.path, ...outcome });
        } catch (error) {
          if (error?.code === "authentication-required") throw error;
          results.push({
            path: item.path,
            result: "failed",
            ...(item.action === "update"
              ? { documentId: item.existing.documentId }
              : {}),
          });
        }
      }
      return { ...report, results };
    },
  });
}
