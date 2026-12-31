import { createHash } from "node:crypto";
import {
  createServiceContext,
  commandAudit,
  validateRequest,
} from "./service-context.mjs";
import { requireUuid, closedInput } from "./facts.mjs";
import { StoreError } from "./store-errors.mjs";
import { historySchema } from "./repositories/common.mjs";
import { savedByPersonSql } from "./repositories/chart-conversions.mjs";
import {
  createSourceSelection,
  requireAuthoring,
  revisionDto,
  boundedMetadata,
} from "./source-selection.mjs";
import { createContentServices } from "./content-services.mjs";
import { revisionAuthorFailure, revisionAuthorIn } from "./read-services.mjs";
import {
  ProjectionValidationError,
  validateManagedModel,
} from "./projections.mjs";
import { compareExactTexts } from "./snapshot-assembly.mjs";
import {
  createChartHistory,
  RECORDED,
  withConvertedCharts,
} from "./chart-history.mjs";
import { assetKind } from "./asset-kinds.mjs";
import { highestRetiredIds } from "./whiteboard-ids.mjs";
import {
  draftAccess,
  effectiveDocumentAccess,
  effectiveFolderAccess,
} from "./policy.mjs";
// DG-212: registers the `history.digest` revision hook.
import { changesFor, lineHunks } from "./revision-digest.mjs";

/** DG-212: the history filters (`GET /documents/{id}/history?filter=`). */
export const HISTORY_FILTERS = Object.freeze([
  "all",
  "published",
  "comments",
  "mine",
]);
export const SUMMARY_EDIT_ACTION = "revision.summary.edit";
const POSITION_TIME =
  /^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}\.[0-9]{6}Z$/;
const MAX_QUERY = 200;
const MAX_RESOLVED = 200;
const MAX_STRUCTURED = 1000;
const likePattern = (q) => `%${q.replace(/[\\%_]/g, (ch) => `\\${ch}`)}%`;

/** Authoring history only; routes wrap internal positions in B8 public cursors. */
export function createHistoryServices(config) {
  const c = createServiceContext(config),
    sources = createSourceSelection({ ...config, context: c }),
    content = config.contentServices ?? createContentServices(config);
  async function read(
    tx,
    actor,
    state,
    documentId,
    revisionId,
    compareRevisionId,
  ) {
    const resource = {
        kind: "document",
        id: requireUuid(documentId),
        ...(revisionId ? { revisionId: requireUuid(revisionId) } : {}),
      },
      // DG-301: a version's own text and metadata stay readable when one of
      // its parts is not; the result carries nothing of the part.
      operation = {
        partial: true,
        ...(compareRevisionId
          ? { compareRevisionId: requireUuid(compareRevisionId) }
          : {}),
      };
    const f = await sources.load(
      tx,
      actor,
      state,
      "history.read",
      resource,
      operation,
    );
    requireAuthoring(f, actor, state.now, documentId);
    return f;
  }
  /** An authorized revision of `facts`, an earlier one with its old charts converted (DG-557). */
  async function answered(charts, facts, documentId, revisionId) {
    const r = facts.revisions[revisionId];
    return withConvertedCharts(
      "Revision",
      revisionDto(r),
      await charts.convert(facts.documents[documentId], r, RECORDED),
    );
  }
  /** Both texts of a comparison as `answered` gives them, with the hashes of the stored ones. */
  async function compared(tx, facts, documentId, beforeId, afterId) {
    const charts = createChartHistory(tx),
      document = facts.documents[documentId],
      [before, after] = [facts.revisions[beforeId], facts.revisions[afterId]];
    return {
      // DG-136: the document's kind picks the compare mode (a Markdown
      // document is never parsed as YAML).
      kind: document.kind,
      before:
        (await charts.convert(document, before, RECORDED))?.yaml ?? before.yaml,
      after:
        (await charts.convert(document, after, RECORDED))?.yaml ?? after.yaml,
      beforeHash: before.contentHash,
      afterHash: after.contentHash,
    };
  }
  return {
    revision(args) {
      closedInput(args, ["actor", "documentId", "revisionId"]);
      return c.store.read(async (tx) => {
        const state = await c.authenticate(tx, args.actor),
          f = await read(
            tx,
            args.actor,
            state,
            args.documentId,
            args.revisionId,
          );
        return answered(
          createChartHistory(tx),
          f,
          args.documentId,
          args.revisionId,
        );
      });
    },
    /**
     * DG-337: `revision` and its author (SubjectDisplay) in one read
     * transaction: the revision decided and read as `revision` does, then
     * the author projected from the same facts as `revisionAuthors` does.
     * A refusal of the revision is this service's (StoreError), a failure of
     * the author projection the read services' (ManagedReadError), as when
     * the two ran apart.
     */
    async revisionWithAuthor(args) {
      closedInput(args, ["actor", "documentId", "revisionId"]);
      let projecting = false;
      try {
        return await c.store.read(async (tx) => {
          const state = await c.authenticate(tx, args.actor),
            // The session's metadata budget, before the facts load spends it.
            metadataBytes = state.readBudget.metadataBytes,
            f = await read(
              tx,
              args.actor,
              state,
              args.documentId,
              args.revisionId,
            ),
            revision = await answered(
              createChartHistory(tx),
              f,
              args.documentId,
              args.revisionId,
            );
          projecting = true;
          let author;
          try {
            author = await revisionAuthorIn(tx, {
              facts: f,
              actor: args.actor,
              now: state.now,
              tenantId: c.settings.tenantId,
              documentId: args.documentId,
              revisionId: args.revisionId,
              metadataBytes,
            });
          } catch (error) {
            // A projection over its bound is the read services' capacity
            // refusal; mapped here, since the store would wrap it as
            // unavailable (a StoreError passes through it unchanged).
            throw error instanceof ProjectionValidationError
              ? revisionAuthorFailure(error)
              : error;
          }
          projecting = false;
          // DG-534: a whiteboard revision also answers how far its retired IDs (its stored
          // ever-seen set less the IDs its text declares) were numbered, so the browser editor
          // and MCP never hand one out again. Never the IDs: a copy's set holds IDs of its
          // source's drafts, which a reader of the copy may never have read.
          if (
            assetKind(f.documents[args.documentId]?.kind)?.format ===
            "whiteboard"
          )
            return {
              ...revision,
              author,
              highestRetiredIds: highestRetiredIds(
                await tx.revisions.retiredWhiteboardIds(
                  args.revisionId,
                  revision.yaml,
                ),
              ),
            };
          return { ...revision, author };
        });
      } catch (error) {
        throw projecting ? revisionAuthorFailure(error) : error;
      }
    },
    scan(args) {
      closedInput(args, ["actor", "documentId", "position", "limit"]);
      const { actor, documentId, position = null, limit = 50 } = args;
      if (!Number.isInteger(limit) || limit < 1 || limit > 100)
        throw new StoreError("invalid-input");

      return c.store.read(async (tx) => {
        const state = await c.authenticate(tx, actor);
        const facts = await read(tx, actor, state, documentId);
        const page = await boundedMetadata(tx, c, state, (reads) =>
          reads.revisions.scanHistoryIds({
            tenantId: c.settings.tenantId,
            documentId,
            position,
            limit,
          }),
        );
        const items = [],
          charts = createChartHistory(tx);
        for (const id of page.ids) {
          const f = await read(tx, actor, state, documentId, id);
          items.push(await answered(charts, f, documentId, id));
        }
        return {
          items,
          exhausted: page.exhausted,
          nextPosition: page.nextPosition,
          // DG-267: this document's access stamp, which public cursors bind.
          policyVersion: historyStamp(facts, actor, state.now, documentId),
        };
      });
    },
    async compare(args) {
      closedInput(args, [
        "actor",
        "documentId",
        "baseRevisionId",
        "targetRevisionId",
      ]);
      const { actor, documentId, baseRevisionId, targetRevisionId } = args;
      const captured = await c.store.read(async (tx) => {
        const state = await c.authenticate(tx, actor),
          facts = await read(
            tx,
            actor,
            state,
            documentId,
            targetRevisionId,
            baseRevisionId,
          );
        return compared(
          tx,
          facts,
          documentId,
          baseRevisionId,
          targetRevisionId,
        );
      });
      const comparison = compareExactTexts({
        before: captured.before,
        after: captured.after,
        kind: captured.kind,
      });
      return c.store.read(async (tx) => {
        const state = await c.authenticate(tx, actor),
          facts = await read(
            tx,
            actor,
            state,
            documentId,
            targetRevisionId,
            baseRevisionId,
          );
        if (
          facts.revisions[baseRevisionId].contentHash !== captured.beforeHash ||
          facts.revisions[targetRevisionId].contentHash !== captured.afterHash
        )
          throw new StoreError("precondition-failed");
        return validateManagedModel("Compare", {
          baseRevisionId,
          targetRevisionId,
          ...comparison,
        });
      });
    },
    /**
     * DG-212: one page of the history timeline, newest first, with each
     * revision's kind, digest, effective summary (the latest summary edit,
     * else the saved one), publications of this document and thread counts.
     * Every listed revision is authorized again, as `scan` does.
     */
    list(args) {
      closedInput(args, [
        "actor",
        "documentId",
        "position",
        "limit",
        "filter",
        "q",
      ]);
      const {
        actor,
        documentId,
        position = null,
        limit = 50,
        filter = "all",
        q = null,
      } = args;
      requireUuid(documentId);
      if (!Number.isInteger(limit) || limit < 1 || limit > 100)
        throw new StoreError("invalid-input");
      if (!HISTORY_FILTERS.includes(filter))
        throw new StoreError("invalid-input");
      if (
        q !== null &&
        (typeof q !== "string" ||
          q.length > MAX_QUERY ||
          [...q].some((ch) => ch.codePointAt(0) < 32))
      )
        throw new StoreError("invalid-input");
      if (position !== null) {
        if (
          !position ||
          Object.getPrototypeOf(position) !== Object.prototype ||
          Object.keys(position).length !== 2 ||
          typeof position.createdAt !== "string" ||
          !POSITION_TIME.test(position.createdAt)
        )
          throw new StoreError("invalid-input");
        requireUuid(position.id);
      }
      return c.store.read(async (tx) => {
        const state = await c.authenticate(tx, actor);
        const facts = await read(tx, actor, state, documentId);
        // A schema before migration 040 has no threads, before 042 no
        // summary edits: no revision resolved a thread, every summary is the
        // revision's own.
        const schema = await historySchema(tx);
        const resolvedThread = schema.comments
          ? "EXISTS(SELECT 1 FROM comment_threads t WHERE t.document_id=r.document_id AND t.status='resolved' AND t.resolved_revision_id=r.id)"
          : "FALSE";
        const summary = schema.summaryEdits
          ? "COALESCE((SELECT e.summary FROM revision_summary_edits e WHERE e.revision_id=r.id ORDER BY e.created_at DESC,e.id DESC LIMIT 1),r.summary)"
          : "r.summary";
        // What the chart conversion wrote names the author of the version it
        // converted, who did not save it.
        const mine = schema.chartConversions
          ? `r.actor_id=$6::uuid AND ${savedByPersonSql("r")}`
          : "r.actor_id=$6::uuid";
        const rows = (
          await tx.query(
            `SELECT r.id,to_char(r.created_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS position_time FROM revisions r WHERE r.document_id=$1 AND ($2::timestamptz IS NULL OR (r.created_at,r.id)<($2::timestamptz,$3::uuid)) AND ($5::text='all' OR ($5='published' AND EXISTS(SELECT 1 FROM publications p WHERE p.document_id=r.document_id AND p.revision_id=r.id)) OR ($5='comments' AND ${resolvedThread}) OR ($5='mine' AND ${mine})) AND ($7::text IS NULL OR ${summary} ILIKE $7 ESCAPE '\\') ORDER BY r.created_at DESC,r.id DESC LIMIT $4`,
            [
              documentId,
              position?.createdAt ?? null,
              position?.id ?? null,
              limit + 1,
              filter,
              actor.id,
              q === null || q === "" ? null : likePattern(q),
            ],
          )
        ).rows;
        const selected = rows.slice(0, limit);
        const ids = selected.map((row) => row.id);
        const items = [];
        for (const id of ids) {
          const f = await read(tx, actor, state, documentId, id);
          const r = f.revisions[id];
          items.push({
            r,
            canEditSummary: summaryEditAllowed(f, actor, state.now, r),
          });
        }
        const extra = await entryFacts(tx, documentId, ids);
        const authors = await historyAuthors(
          tx,
          items.map(({ r }) => r.actorId),
        );
        const last = selected.at(-1);
        return {
          items: items.map(({ r, canEditSummary }) =>
            validateManagedModel(
              "HistoryEntry",
              historyEntry(r, extra, {
                author: authors.get(r.actorId) ?? null,
                canEditSummary,
              }),
            ),
          ),
          exhausted: rows.length <= limit,
          nextPosition:
            rows.length > limit
              ? { createdAt: last.position_time, id: last.id }
              : null,
          policyVersion: historyStamp(facts, actor, state.now, documentId),
        };
      });
    },
    /**
     * DG-212: edits a revision's summary. The revision stays immutable: the
     * edit is a new `revision_summary_edits` row, the latest of which the
     * history shows. Allowed for the revision's author and for the
     * document's owner or a folder owner; another contributor is 403, and a
     * person who may not author the document is the history's 404.
     */
    async editSummary(args) {
      closedInput(args, [
        "actor",
        "documentId",
        "revisionId",
        "input",
        "requestId",
      ]);
      const { actor, documentId, revisionId, requestId } = args;
      requireUuid(documentId);
      requireUuid(revisionId);
      const input = validateRequest("SummaryEditRequest", args.input);
      const audit = commandAudit(actor, SUMMARY_EDIT_ACTION, requestId);
      return c.store.transaction(async (tx) => {
        const state = await c.authenticate(tx, actor);
        const f = await sources.load(
          tx,
          actor,
          state,
          "history.restore",
          { kind: "document", id: documentId, revisionId },
          {},
        );
        requireAuthoring(f, actor, state.now, documentId);
        const r = f.revisions[revisionId];
        if (!f.documents[documentId] || !r || r.documentId !== documentId)
          throw new StoreError("not-found");
        if (!summaryEditAllowed(f, actor, state.now, r))
          throw new StoreError("forbidden");
        // A schema before migration 042 cannot store a summary edit.
        if (!(await historySchema(tx)).summaryEdits)
          throw new StoreError("store-unavailable");
        await tx.query(
          "INSERT INTO revision_summary_edits(document_id,revision_id,actor_id,summary) VALUES($1,$2,$3,$4)",
          [documentId, revisionId, actor.id, input.summary],
        );
        await tx.audit.append({
          ...audit,
          resourceId: documentId,
          details: { revisionId },
        });
        const extra = await entryFacts(tx, documentId, [revisionId]);
        const authors = await historyAuthors(tx, [r.actorId]);
        return validateManagedModel(
          "HistoryEntry",
          historyEntry(r, extra, {
            author: authors.get(r.actorId) ?? null,
            canEditSummary: true,
          }),
        );
      });
    },
    /**
     * DG-212: compares two revisions of one document for the history view:
     * a summary, structured changes with labels, text hunks, visual marks on
     * the changed element ids and the threads resolved between the two.
     */
    async compareHistory(args) {
      closedInput(args, [
        "actor",
        "documentId",
        "fromRevisionId",
        "toRevisionId",
      ]);
      const { actor, documentId, fromRevisionId, toRevisionId } = args;
      const captured = await c.store.read(async (tx) => {
        const state = await c.authenticate(tx, actor),
          facts = await read(
            tx,
            actor,
            state,
            documentId,
            toRevisionId,
            fromRevisionId,
          );
        return compared(tx, facts, documentId, fromRevisionId, toRevisionId);
      });
      const exact = compareExactTexts({
        before: captured.before,
        after: captured.after,
        kind: captured.kind,
      });
      const structured =
        (await changesFor(captured.kind, captured.before, captured.after)) ??
        [];
      const { hunks, truncated } = lineHunks(captured.before, captured.after, {
        markdown: captured.kind === "doc",
      });
      return c.store.read(async (tx) => {
        const state = await c.authenticate(tx, actor),
          facts = await read(
            tx,
            actor,
            state,
            documentId,
            toRevisionId,
            fromRevisionId,
          );
        if (
          facts.revisions[fromRevisionId].contentHash !== captured.beforeHash ||
          facts.revisions[toRevisionId].contentHash !== captured.afterHash
        )
          throw new StoreError("precondition-failed");
        const resolved = await resolvedBetween(
          tx,
          documentId,
          fromRevisionId,
          toRevisionId,
        );
        const counts = { added: 0, changed: 0, removed: 0 };
        for (const entry of structured) counts[entry.change] += 1;
        const marks = structured
          .filter(
            (entry) => typeof entry.id === "string" && entry.kind !== "block",
          )
          .map((entry) => ({
            elementId: entry.id,
            change: entry.change,
            side: entry.change === "removed" ? "before" : "after",
          }));
        return validateManagedModel("HistoryCompare", {
          fromRevisionId,
          toRevisionId,
          semanticStatus: exact.semanticStatus,
          summary: {
            ...counts,
            linesAdded: hunks.reduce(
              (n, h) => n + h.lines.filter((l) => l[0] === "+").length,
              0,
            ),
            linesRemoved: hunks.reduce(
              (n, h) => n + h.lines.filter((l) => l[0] === "-").length,
              0,
            ),
            resolvedThreads: resolved.length,
          },
          structured: structured.slice(0, MAX_STRUCTURED).map(publicEntry),
          structuredTruncated: structured.length > MAX_STRUCTURED,
          hunks,
          hunksTruncated: truncated,
          visual: {
            before: fromRevisionId,
            after: toRevisionId,
            marks: marks.slice(0, MAX_STRUCTURED),
          },
          resolvedThreads: resolved,
        });
      });
    },
    restore(args) {
      closedInput(args, [
        "actor",
        "documentId",
        "input",
        "ifMatch",
        "requestId",
      ]);
      return content.restoreRevision(args);
    },
  };
}

/** The contract shape of one structured change entry. */
function publicEntry(entry) {
  return {
    kind: entry.kind === "block" ? entry.blockType : entry.kind,
    change: entry.change,
    id: entry.id ?? null,
    name: entry.name,
    label: entry.label,
    ...(entry.kind === "block" ? { heading: entry.heading ?? null } : {}),
    fields: entry.fields.map((f) => ({
      name: f.name,
      before: f.before,
      after: f.after,
    })),
  };
}

/** Kind, digest, summary edits, publications and thread counts for `ids`. */
async function entryFacts(tx, documentId, ids) {
  const facts = {
    kinds: new Map(),
    digests: new Map(),
    summaries: new Map(),
    publications: new Map(),
    resolved: new Map(),
    orphaned: new Map(),
    converted: (await tx.chartConversions?.authored(ids)) ?? new Map(),
  };
  if (!ids.length) return facts;
  // A schema before migration 042 stores no kind (every entry reads `edit`),
  // digest or summary edit; before 040 no comment threads.
  const schema = await historySchema(tx);
  if (schema.revisionKind)
    for (const row of (
      await tx.query(
        "SELECT id,revision_kind FROM revisions WHERE document_id=$1 AND id=ANY($2::uuid[])",
        [documentId, ids],
      )
    ).rows)
      facts.kinds.set(row.id, row.revision_kind);
  if (schema.digests)
    for (const row of (
      await tx.query(
        "SELECT revision_id,digest FROM revision_digests WHERE revision_id=ANY($1::uuid[])",
        [ids],
      )
    ).rows)
      facts.digests.set(row.revision_id, row.digest);
  if (schema.summaryEdits)
    for (const row of (
      await tx.query(
        "SELECT DISTINCT ON (revision_id) revision_id,summary FROM revision_summary_edits WHERE document_id=$1 AND revision_id=ANY($2::uuid[]) ORDER BY revision_id,created_at DESC,id DESC",
        [documentId, ids],
      )
    ).rows)
      facts.summaries.set(row.revision_id, row.summary);
  for (const row of (
    await tx.query(
      "SELECT id,number,revision_id FROM publications WHERE document_id=$1 AND revision_id=ANY($2::uuid[]) ORDER BY number",
      [documentId, ids],
    )
  ).rows) {
    const list = facts.publications.get(row.revision_id) ?? [];
    list.push({ id: row.id, number: Number(row.number) });
    facts.publications.set(row.revision_id, list);
  }
  if (schema.comments)
    for (const [column, map] of [
      ["resolved_revision_id", facts.resolved],
      ["orphaned_revision_id", facts.orphaned],
    ])
      for (const row of (
        await tx.query(
          `SELECT ${column} AS revision_id,count(*)::int AS n FROM comment_threads WHERE document_id=$1 AND ${column}=ANY($2::uuid[])${column === "resolved_revision_id" ? " AND status='resolved'" : ""} GROUP BY ${column}`,
          [documentId, ids],
        )
      ).rows)
        map.set(row.revision_id, row.n);
  return facts;
}

/**
 * DG-212/DG-213: who may edit a revision's summary: its author, the
 * document's owner and a folder owner. `editSummary` enforces it and the
 * history list reports it per entry (`canEditSummary`), from the same facts.
 */
export function summaryEditAllowed(facts, actor, now, revision) {
  const d = facts.documents[revision.documentId];
  if (revision.actorId === actor.id || d.ownerId === actor.id) return true;
  const access = effectiveFolderAccess({
    facts,
    actor,
    now,
    folderId: d.folderId,
  });
  return access.allowed && access.role === "folder-owner";
}

/**
 * DG-213: the authors' names and marker colours, resolved as comment search
 * resolves comment authors; a subject no longer stored has no entry.
 */
async function historyAuthors(tx, ids) {
  const wanted = [...new Set(ids)];
  if (!wanted.length) return new Map();
  return new Map(
    (await tx.comments.people(wanted)).map((p) => [
      p.id,
      {
        id: p.id,
        displayName: p.displayName,
        markerColor: p.markerColor ?? null,
      },
    ]),
  );
}

/**
 * DG-267 (owner decision 2026-11-01, "Only this document's access"): the
 * version a history cursor binds instead of the deployment-wide policy
 * epoch, so that sign-ins, creates and changes elsewhere leave an open
 * History list paging. It is a digest, over the facts this read transaction
 * authorized, of what decides who may read this document: its folder,
 * owner, author, visibility, publication and trash state and its own
 * grants; for every folder up its ancestry the parent, access mode, area
 * slot, Personal owner, owners and grants; and this reader's own access
 * outcome. A change to any of them restarts the list (the cursor's generic
 * 400 `invalid-cursor`); saves, restores, renames and summary edits do not
 * (revisions are immutable and the keyset position stays exact). The stamp
 * grants nothing: every page re-authorizes the document and each revision.
 */
export function historyStamp(facts, actor, now, documentId) {
  const d = facts.documents[documentId];
  const principal = (g) => [
    g.principal.tenantId,
    g.principal.type,
    g.principal.objectId,
    g.role,
  ];
  const sorted = (rows) =>
    rows.map((row) => JSON.stringify(row)).sort((a, b) => (a < b ? -1 : 1));
  const chain = [];
  for (
    let id = d.folderId, depth = 0;
    id !== null && depth <= facts.limits.maxFolderDepth;
    depth++
  ) {
    const f = facts.folders[id];
    // The loader reads the whole ancestry, or the decision before failed.
    if (!f) {
      chain.push([id, "unread"]);
      break;
    }
    chain.push([
      f.id,
      f.parentId,
      f.accessMode,
      f.slot,
      f.personalOwnerId,
      [...f.ownerIds].sort(),
      sorted((facts.grants[f.id] ?? []).map(principal)),
    ]);
    id = f.parentId;
  }
  const access = effectiveDocumentAccess({ actor, documentId, facts, now });
  const material = [
    "atlas-history-stamp-v1",
    [
      d.id,
      d.folderId,
      d.ownerId,
      d.authorId,
      d.visibility,
      d.publicationId,
      d.deletedAt,
      sorted((facts.assetGrants[d.id] ?? []).map(principal)),
    ],
    chain,
    [
      access.allowed,
      access.role,
      access.folderRole,
      access.assetRole,
      access.personalDrafts,
      access.boundaryId,
      draftAccess(access, d, actor.id),
    ],
  ];
  const digest = createHash("sha256")
    .update(JSON.stringify(material))
    .digest("hex");
  return `d1:${digest}`;
}

function historyEntry(r, facts, { author, canEditSummary }) {
  const edited = facts.summaries.has(r.id);
  return {
    id: r.id,
    documentId: r.documentId,
    parentRevisionId: r.parentRevisionId ?? null,
    restoredFromRevisionId: r.restoredFromRevisionId ?? null,
    actorId: r.actorId,
    createdAt: r.createdAt,
    kind: facts.kinds.get(r.id) ?? "edit",
    summary: edited ? facts.summaries.get(r.id) : r.summary,
    summaryEdited: edited,
    digest: facts.digests.get(r.id) ?? null,
    valid: r.valid,
    contentHash: r.contentHash,
    publications: facts.publications.get(r.id) ?? [],
    resolvedThreadCount: facts.resolved.get(r.id) ?? 0,
    orphanedThreadCount: facts.orphaned.get(r.id) ?? 0,
    author,
    canEditSummary,
    ...(facts.converted.has(r.id) ? { converted: true } : {}),
  };
}

/**
 * The threads resolved by a revision after `fromId` up to and including
 * `toId` (in creation order; the two may be given either way round).
 */
async function resolvedBetween(tx, documentId, fromId, toId) {
  if (!(await historySchema(tx)).comments) return [];
  const { rows } = await tx.query(
    `WITH pair AS (SELECT created_at,id FROM revisions WHERE document_id=$1 AND id IN ($2::uuid,$3::uuid)), lo AS (SELECT created_at,id FROM pair ORDER BY created_at,id LIMIT 1), hi AS (SELECT created_at,id FROM pair ORDER BY created_at DESC,id DESC LIMIT 1) SELECT t.id,t.resolved_revision_id,t.anchor_label,t.resolved_by,to_char(t.resolved_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS resolved_at FROM comment_threads t JOIN revisions r ON r.document_id=t.document_id AND r.id=t.resolved_revision_id, lo, hi WHERE t.document_id=$1 AND t.status='resolved' AND (r.created_at,r.id)>(lo.created_at,lo.id) AND (r.created_at,r.id)<=(hi.created_at,hi.id) ORDER BY t.resolved_at,t.id LIMIT ${MAX_RESOLVED}`,
    [documentId, fromId, toId],
  );
  return rows.map((row) => ({
    id: row.id,
    revisionId: row.resolved_revision_id,
    anchorLabel: row.anchor_label ?? null,
    resolvedBy: row.resolved_by,
    resolvedAt: row.resolved_at,
  }));
}
