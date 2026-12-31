import { randomUUID } from "node:crypto";
import { StoreError } from "./store-errors.mjs";
import { commandAudit, createServiceContext } from "./service-context.mjs";
import { evaluatePolicy } from "./policy.mjs";
import { requireUuid } from "./facts.mjs";
import { readChecks } from "./used-in-services.mjs";
import {
  decideOwned,
  ownedChartsOf,
  trashOwned,
} from "./owned-chart-cascade.mjs";
import { OWNED_KIND, ownedChartRefused } from "./owned-charts.mjs";
import { fileIntoMedia, sourceMediaNames } from "./asset-services.mjs";
import { highestRetiredIds } from "./whiteboard-ids.mjs";
import { readScopeInput } from "./whiteboard-scope.mjs";
import { shownTitle } from "./shown-title.mjs";
import { rebindAssets } from "../../src/spec/whiteboard-remap.mjs";
import {
  MERGE_STAGES,
  forwardLinkScope,
  mergeBoards,
  mergeStages,
  moveAnchor,
  rewriteConsumer,
} from "./whiteboard-merge-plan.mjs";

/**
 * DG-543: merging one whiteboard into another, and retiring the one merged.
 *
 * Rights: the person merging may edit both boards (`document.write` on each head, by the
 * authoring rule of GET /documents/{id}) and may delete the board merged (`document.delete`),
 * decided at the preview, at the start and again before the board retires. Anyone else gets
 * `not-found`, as for a board they cannot open.
 *
 * Stages, each in a transaction of its own and recorded in `whiteboard_merges` (migration 156),
 * so a stage that ran is never run again and a merge interrupted anywhere resumes where it
 * stopped:
 *
 * 1. transfer: the source's pictures are filed into the target's Media, its own charts cloned
 *    to the target, the whole source board placed on the target in one new frame (one new
 *    revision of the target, `mergeBoards`), and the source's comments moved to the target with
 *    their anchors mapped through the merge's ID map (`moveAnchor`).
 * 2. references: every live document, story and board whose head names the source, which the
 *    person may edit and which has no approval request waiting, is saved naming the target
 *    instead (`rewriteConsumer`), each in its own transaction.
 * 3. check and 4. retire, together in one exclusive policy transaction: what still names the
 *    source is listed again; any blocker leaves the merge `waiting` with its typed blockers
 *    (nothing is undone); with none, the source goes to the Trash with its charts.
 *
 * A consumer's publication (a reader's pinned version) is left as it is: it still shows the
 * source, which stays readable through that publication after it retires (facts.mjs
 * `mergedPublication`). A link or read of the retired board leads to the target for whoever
 * may read the target (`forward`).
 */

const ACTIVE = new Set(["running", "waiting"]);

/** The blockers as one comparable string, whatever key order the stored JSON came back in. */
function blockerKey(blockers) {
  return (blockers ?? [])
    .map((b) => `${b.type}\u0000${b.documentId ?? ""}\u0000${b.count ?? ""}`)
    .join("\u0001");
}
/** Consumers one survey reads, at most; more refuse the merge as too large to check. */
export const MERGE_CONSUMER_LIMIT = 500;
/** How many merges a forward follows (a board merged into one later merged on). */
const FORWARD_HOPS = 8;

const refused = (reason) =>
  Object.assign(new StoreError("whiteboard-merge-refused"), { reason });

/** The merge's stages as the record keeps them: each stage name to `done` or `waiting`. */
const stageList = (stages) =>
  MERGE_STAGES.map((stage) => ({
    stage,
    state: stages?.[stage] === "done" ? "done" : "waiting",
  }));

export function createWhiteboardMerges(config) {
  const c = config.context ?? createServiceContext(config);
  const checks = readChecks(c);
  // Each consumer and chart decided on a read budget of its own, as the items of a list are.
  const ownChecks = readChecks({
    ...c,
    load: (tx, actor, state, ...rest) =>
      c.load(
        tx,
        actor,
        { ...state, readBudget: { ...state.readBudget } },
        ...rest,
      ),
  });
  const saveDraftText = config.contentServices?.designDrafts?.saveDraftText;

  function requireSaves() {
    if (typeof saveDraftText !== "function")
      throw new StoreError("store-unavailable");
  }

  /** Whether `action` is allowed on document `id` (its head for a write); never throws a denial. */
  async function allowed(tx, actor, state, action, id, { authoring } = {}) {
    const resource = { kind: "document", id };
    const facts = await ownChecks.factsOrNull(
      tx,
      actor,
      state,
      action,
      resource,
    );
    const d = facts?.documents?.[id];
    if (!d || d.deletedAt != null) return null;
    const decided = evaluatePolicy({
      facts,
      actor,
      now: state.now,
      action,
      resource:
        action === "document.write"
          ? { ...resource, revisionId: d.headRevisionId }
          : resource,
      operation: {},
    });
    if (!decided.allowed) return null;
    if (authoring && !checks.authors(facts, actor, state, d)) return null;
    return d;
  }

  /**
   * The two boards when the person may merge `sourceId` into `targetId`, else null: both live
   * whiteboards, both editable, the source deletable.
   */
  async function rights(tx, actor, state, sourceId, targetId) {
    const source = await allowed(tx, actor, state, "document.write", sourceId, {
      authoring: true,
    });
    const target = await allowed(tx, actor, state, "document.write", targetId, {
      authoring: true,
    });
    if (
      !source ||
      !target ||
      source.kind !== "whiteboard" ||
      target.kind !== "whiteboard"
    )
      return null;
    if (!(await allowed(tx, actor, state, "document.delete", sourceId)))
      return null;
    return { source, target };
  }

  async function requireRights(tx, actor, state, sourceId, targetId) {
    const found = await rights(tx, actor, state, sourceId, targetId);
    if (!found) throw new StoreError("not-found");
    return found;
  }

  /**
   * DG-593: a merge clones the source's charts and retires the originals, so one with a table
   * of its own would lose its data. Asked after the rights, before anything is written.
   */
  async function requireCopyable(tx, sourceId) {
    if (await tx.documents.hasChartTable(sourceId))
      throw ownedChartRefused("board-copy");
  }

  /**
   * What names the source now, for this person: `consumers` (the documents whose head names it,
   * which they may open), `unreadable` (how many such they cannot), `stays` (documents only a
   * publication of which names it: their readers keep that version) and `charts` (documents that
   * name one of the source's own charts, which a merge cannot change).
   */
  async function survey(tx, actor, state, sourceId) {
    const rows = await tx.whiteboardMerges.consumers(
      sourceId,
      MERGE_CONSUMER_LIMIT + 1,
    );
    if (rows.length > MERGE_CONSUMER_LIMIT)
      throw refused("too-many-references");
    const consumers = [],
      stays = [];
    let unreadable = 0;
    for (const row of rows) {
      const named = {
        documentId: row.id,
        kind: row.kind,
        title: shownTitle(row.title),
      };
      const author = await ownChecks.reach(tx, actor, state, row);
      const pubReadable = async () =>
        Boolean(
          row.publication_id &&
          (await ownChecks.publicationReadable(
            tx,
            actor,
            state,
            row.id,
            row.publication_id,
          )),
        );
      if (row.head) {
        if (author === null) {
          unreadable++;
          continue;
        }
        const editable =
          author &&
          (await allowed(tx, actor, state, "document.write", row.id, {
            authoring: true,
          })) !== null;
        // Named only to someone who can open it; anyone else counts it.
        if (!editable && !author && !(await pubReadable())) {
          unreadable++;
          continue;
        }
        consumers.push({
          ...named,
          editable: editable && !row.viaChart,
          approvalPending: row.held,
          ...(row.viaChart ? { unsupported: true } : {}),
        });
      } else if (row.publication && author !== null && (await pubReadable()))
        stays.push(named);
    }
    return { consumers, unreadable, stays };
  }

  /** The record as its caller sees it: consumer titles only for the person who merges. */
  function recordDto(m, actor) {
    const mine = m.actorId === actor.id;
    const blockers = Array.isArray(m.blocker) ? m.blocker : [];
    return {
      id: m.id,
      status: m.status,
      sourceDocumentId: m.sourceDocumentId,
      targetDocumentId: m.targetDocumentId,
      frameId: m.frameId,
      stages: stageList(m.stages),
      blockers: mine
        ? blockers
        : blockers.map(({ type, count }) => ({
            type,
            ...(count === undefined ? {} : { count }),
          })),
      updated: mine ? m.consumers.filter((x) => x.outcome === "updated") : [],
      mine,
      createdAt: m.createdAt,
      updatedAt: m.updatedAt,
    };
  }

  const audit = async (tx, actor, requestId, m, stage, details = {}) =>
    tx.audit.append({
      ...commandAudit(actor, `whiteboard.merge.${stage}`, requestId),
      resourceId: m.id,
      details: {
        sourceDocumentId: m.sourceDocumentId,
        targetDocumentId: m.targetDocumentId,
        ...details,
      },
    });

  /** Stage 1, in one transaction. */
  async function transfer(m0, actor, requestId) {
    return c.store.transaction(async (tx) => {
      const state = await c.authenticate(tx, actor);
      const m = await tx.whiteboardMerges.lock(m0.id);
      if (!m || !ACTIVE.has(m.status) || m.stages.transfer === "done") return m;
      const sourceDoc = await tx.documents.get(m.sourceDocumentId);
      const owned = await ownedChartsOf(tx, sourceDoc);
      await tx.documents.lockMany([
        m.sourceDocumentId,
        m.targetDocumentId,
        ...owned,
      ]);
      await c.refresh(tx, actor, state);
      await requireRights(
        tx,
        actor,
        state,
        m.sourceDocumentId,
        m.targetDocumentId,
      );
      await requireCopyable(tx, m.sourceDocumentId);
      const source = await checks.readAccess(
        tx,
        actor,
        state,
        m.sourceDocumentId,
      );
      const target = await checks.readAccess(
        tx,
        actor,
        state,
        m.targetDocumentId,
      );
      if (
        source.source !== "head" ||
        target.source !== "head" ||
        !source.revision ||
        !target.revision
      )
        throw new StoreError("not-found");
      // The source's own charts the person reads, cloned to belong to the target.
      const charts = [];
      for (const id of [...owned].sort()) {
        try {
          const read = await ownChecks.readAccess(tx, actor, state, id);
          if (
            read.revision &&
            read.d.kind === OWNED_KIND &&
            read.source === "head"
          )
            charts.push(read);
        } catch (error) {
          if (error?.code !== "not-found") throw error;
        }
      }
      const chartIds = Object.fromEntries(
        charts.map((x) => [x.d.id, randomUUID()]),
      );
      const rebound = charts.length
        ? rebindAssets(source.revision.yaml, chartIds)
        : null;
      const cloned = rebound === null ? [] : charts;
      const sourceText = rebound?.text ?? source.revision.yaml;
      const avoidIds = highestRetiredIds(
        await tx.revisions.retiredWhiteboardIds(
          target.d.headRevisionId,
          target.revision.yaml,
        ),
      );
      const merged = mergeBoards(sourceText, target.revision.yaml, {
        title: shownTitle(source.d.title),
        avoidIds,
      });
      if (!merged.ok) throw refused(merged.reason);
      // Its pictures first: the target's save admits a picture filed in its own Media.
      const assetIds = source.revision.assetIds ?? [];
      if (assetIds.length) {
        const filed = new Set(
          await tx.assetUploads.filedInMedia({
            documentId: m.targetDocumentId,
            assetIds,
          }),
        );
        const missing = assetIds.filter((id) => !filed.has(id));
        if (missing.length) {
          const named = await sourceMediaNames(tx, c, actor, state, {
            documentId: m.sourceDocumentId,
            revisionId: source.revision.id,
          });
          await fileIntoMedia(tx, {
            documentId: m.targetDocumentId,
            revisionId: target.d.headRevisionId,
            pictures: missing.map((assetId) => ({
              assetId,
              name: named.get(assetId) ?? null,
            })),
            createdBy: actor.id,
            createdAt: new Date(state.now).toISOString(),
          });
        }
      }
      const targetRow = await tx.documents.get(m.targetDocumentId);
      for (const chart of cloned) {
        const cr = chart.revision;
        await tx.documents.createWithRevision({
          id: chartIds[chart.d.id],
          folderId: targetRow.folderId,
          ownerId: targetRow.ownerId,
          title: chart.d.title,
          kind: OWNED_KIND,
          visibility: targetRow.visibility,
          parentDocumentId: m.targetDocumentId,
          catalogSource: null,
          revision: {
            sourceBytes: cr.sourceBytes,
            actorId: actor.id,
            schemaVersion: cr.schemaVersion,
            rendererVersion: cr.rendererVersion,
            summary: "",
            valid: cr.valid,
            diagnostics: cr.diagnostics,
            reviewBasePublicationId: null,
            dependencies: cr.dependencies,
            overrideBases: [],
            manifest: cr.manifest?.version === 2 ? cr.manifest : undefined,
            assetIds: cr.assetIds,
          },
          audit: commandAudit(actor, "whiteboard.merge.transfer", requestId),
        });
      }
      await saveDraftText(tx, {
        actor,
        documentId: m.targetDocumentId,
        text: merged.text,
        requestId,
        revisionKind: "edit",
      });
      const head = (await tx.documents.get(m.targetDocumentId)).headRevisionId;
      const plan = {
        frameId: merged.frameId,
        map: merged.map,
        offset: merged.offset,
      };
      const threads = await tx.whiteboardMerges.threads(m.sourceDocumentId);
      for (const thread of threads)
        await tx.whiteboardMerges.moveThread({
          threadId: thread.id,
          documentId: m.targetDocumentId,
          revisionId: head,
          anchor: moveAnchor(thread.anchor, plan),
        });
      const next = await tx.whiteboardMerges.update(
        m.id,
        {
          stages: { ...m.stages, transfer: "done" },
          idMap: merged.map.ids,
          areaMap: merged.map.areas,
          frameId: merged.frameId,
          offset: merged.offset,
        },
        new Date(state.now).toISOString(),
      );
      await audit(tx, actor, requestId, m, "transfer", {
        revisionId: head,
        charts: cloned.length,
        comments: threads.length,
      });
      return next;
    });
  }

  const planOf = (m) => ({
    frameId: m.frameId,
    map: { ids: m.idMap, areas: m.areaMap },
    offset: m.offset,
  });

  /** Stage 2: each consumer in a transaction of its own, then the stage itself. */
  async function references(m0, actor, requestId) {
    const pending = await c.store.read(async (tx) => {
      const state = await c.authenticate(tx, actor);
      const m = await tx.whiteboardMerges.get(m0.id);
      if (!m || !ACTIVE.has(m.status) || m.stages.references === "done")
        return [];
      const { consumers } = await survey(tx, actor, state, m.sourceDocumentId);
      const { updates } = mergeStages({ consumers });
      return updates;
    });
    for (const consumer of pending)
      await c.store.transaction(async (tx) => {
        const state = await c.authenticate(tx, actor);
        const m = await tx.whiteboardMerges.lock(m0.id);
        if (!m || !ACTIVE.has(m.status) || m.stages.references === "done")
          return;
        const [d] = await tx.documents.lockMany([consumer.documentId]);
        await c.refresh(tx, actor, state);
        if (
          d.deletedAt !== null ||
          (await tx.whiteboardMerges.held(d.id)) ||
          !(await allowed(tx, actor, state, "document.write", d.id, {
            authoring: true,
          }))
        )
          return;
        const read = await checks.readAccess(tx, actor, state, d.id);
        if (read.source !== "head" || !read.revision) return;
        const rewritten = rewriteConsumer(
          d.kind,
          read.revision.yaml,
          m.sourceDocumentId,
          m.targetDocumentId,
          planOf(m),
        );
        const entry = {
          documentId: d.id,
          kind: d.kind,
          title: shownTitle(d.title),
        };
        const others = m.consumers.filter((x) => x.documentId !== d.id);
        if (!rewritten || rewritten.count === 0) {
          // A concurrent pass (a second start, a resume) may already have rewritten this
          // consumer: its outcome stands.
          if (m.consumers.some((x) => x.documentId === d.id)) return;
          await tx.whiteboardMerges.update(
            m.id,
            { consumers: [...others, { ...entry, outcome: "unchanged" }] },
            new Date(state.now).toISOString(),
          );
          return;
        }
        await saveDraftText(tx, {
          actor,
          documentId: d.id,
          text: rewritten.text,
          requestId,
          revisionKind: "edit",
        });
        await tx.whiteboardMerges.update(
          m.id,
          { consumers: [...others, { ...entry, outcome: "updated" }] },
          new Date(state.now).toISOString(),
        );
        await audit(tx, actor, requestId, m, "reference", { documentId: d.id });
      });
    return c.store.transaction(async (tx) => {
      const state = await c.authenticate(tx, actor);
      const m = await tx.whiteboardMerges.lock(m0.id);
      if (!m || !ACTIVE.has(m.status) || m.stages.references === "done")
        return m;
      const next = await tx.whiteboardMerges.update(
        m.id,
        { stages: { ...m.stages, references: "done" } },
        new Date(state.now).toISOString(),
      );
      await audit(tx, actor, requestId, m, "references", {
        updated: m.consumers.filter((x) => x.outcome === "updated").length,
      });
      return next;
    });
  }

  /**
   * Stages 3 and 4 in one exclusive policy transaction: nothing can start naming the source or
   * change who may do what between the check and the retirement.
   */
  async function checkAndRetire(m0, actor, requestId) {
    return c.store.transaction(
      async (tx) => {
        const state = await c.authenticate(tx, actor);
        const m = await tx.whiteboardMerges.lock(m0.id);
        if (!m || !ACTIVE.has(m.status)) return m;
        const at = () => new Date(state.now).toISOString();
        const wait = async (blockers) => {
          const next = await tx.whiteboardMerges.update(
            m.id,
            {
              status: "waiting",
              stages: { ...m.stages, check: "waiting", retire: "waiting" },
              blocker: blockers,
            },
            at(),
          );
          // A second pass that finds the same blockers (a concurrent start, a resume too soon)
          // records nothing new.
          if (
            m.status !== "waiting" ||
            blockerKey(m.blocker) !== blockerKey(blockers)
          )
            await audit(tx, actor, requestId, m, "waiting", {
              blockers: blockers.map((b) => b.type),
            });
          return next;
        };
        if (
          !(await rights(
            tx,
            actor,
            state,
            m.sourceDocumentId,
            m.targetDocumentId,
          ))
        )
          return wait([{ type: "permission-changed" }]);
        const { consumers, unreadable } = await survey(
          tx,
          actor,
          state,
          m.sourceDocumentId,
        );
        const found = mergeStages({
          consumers,
          unreadable,
          sourceApprovalPending: await tx.whiteboardMerges.held(
            m.sourceDocumentId,
          ),
        });
        // What the references stage could not change, or what appeared after it.
        const outcome = new Map(
          m.consumers.map((x) => [x.documentId, x.outcome]),
        );
        const blockers = [
          ...found.blockers,
          ...found.updates.map((x) => ({
            type:
              outcome.get(x.documentId) === "unchanged"
                ? "unchanged"
                : "late-reference",
            ...x,
          })),
        ];
        if (blockers.length) return wait(blockers);
        const owned = await ownedChartsOf(
          tx,
          await tx.documents.get(m.sourceDocumentId),
        );
        try {
          await decideOwned(tx, c, actor, state, "document.delete", owned);
        } catch (error) {
          if (error?.code === "not-found" || error?.code === "owned-by-parent")
            return wait([{ type: "permission-changed" }]);
          throw error;
        }
        const locked = (
          await tx.documents.lockMany([m.sourceDocumentId, ...owned])
        ).find((d) => d.id === m.sourceDocumentId);
        await c.refresh(tx, actor, state);
        const deletion = commandAudit(actor, "document.delete", requestId);
        await tx.documents.softDelete({
          id: m.sourceDocumentId,
          expectedVersion: locked.version,
          audit: deletion,
        });
        await trashOwned(tx, {
          parentId: m.sourceDocumentId,
          ids: owned,
          audit: deletion,
        });
        const next = await tx.whiteboardMerges.update(
          m.id,
          {
            status: "done",
            stages: Object.fromEntries(MERGE_STAGES.map((s) => [s, "done"])),
            blocker: null,
          },
          at(),
        );
        await audit(tx, actor, requestId, m, "retire");
        return next;
      },
      { policyMutation: true },
    );
  }

  /** Runs the stages not yet done, in order, until the merge is done or waits. */
  async function advance(m, actor, requestId) {
    let current = m;
    if (current.stages.transfer !== "done")
      current = await transfer(current, actor, requestId);
    if (
      current &&
      ACTIVE.has(current.status) &&
      current.stages.references !== "done"
    )
      current = await references(current, actor, requestId);
    if (current && ACTIVE.has(current.status))
      current = await checkAndRetire(current, actor, requestId);
    return current;
  }

  /** The merge when the person may see it: they started it, or may edit both boards. */
  async function visible(tx, actor, state, mergeId) {
    requireUuid(mergeId);
    const m = await tx.whiteboardMerges.get(mergeId);
    if (!m) throw new StoreError("not-found");
    if (m.actorId === actor.id) return m;
    if (m.status === "done") {
      await checks.readAccess(tx, actor, state, m.targetDocumentId);
      return m;
    }
    const source = await allowed(
      tx,
      actor,
      state,
      "document.write",
      m.sourceDocumentId,
      {
        authoring: true,
      },
    );
    const target = await allowed(
      tx,
      actor,
      state,
      "document.write",
      m.targetDocumentId,
      {
        authoring: true,
      },
    );
    if (!source && !target) throw new StoreError("not-found");
    return m;
  }

  /**
   * The board a retired board was merged into, following later merges: `{ documentId, merge }`
   * (the last merge followed), or null when `documentId` is live, unknown or never merged.
   */
  async function retiredTarget(tx, documentId) {
    let id = documentId,
      merge = null;
    for (let hop = 0; hop <= FORWARD_HOPS; hop++) {
      let d;
      try {
        d = await tx.documents.get(id);
      } catch (error) {
        if (error?.code === "not-found") return null;
        throw error;
      }
      if (d.deletedAt == null) return merge ? { documentId: id, merge } : null;
      if (hop === FORWARD_HOPS) return null;
      merge = await tx.whiteboardMerges.retiredInto(id);
      if (!merge) return null;
      id = merge.targetDocumentId;
    }
    return null;
  }

  return Object.freeze({
    /**
     * `{ actor, sourceDocumentId, targetDocumentId }`: what a merge would do, before it starts.
     */
    async preview({ actor, sourceDocumentId, targetDocumentId }) {
      requireUuid(sourceDocumentId);
      requireUuid(targetDocumentId);
      if (sourceDocumentId.toLowerCase() === targetDocumentId.toLowerCase())
        throw refused("same-board");
      return c.store.read(async (tx) => {
        const state = await c.authenticate(tx, actor);
        const { source, target } = await requireRights(
          tx,
          actor,
          state,
          sourceDocumentId,
          targetDocumentId,
        );
        await requireCopyable(tx, sourceDocumentId);
        const sourceRead = await checks.readAccess(
          tx,
          actor,
          state,
          sourceDocumentId,
        );
        const targetRead = await checks.readAccess(
          tx,
          actor,
          state,
          targetDocumentId,
        );
        const merged = mergeBoards(
          sourceRead.revision.yaml,
          targetRead.revision.yaml,
          {
            title: shownTitle(source.title),
          },
        );
        const { consumers, unreadable, stays } = await survey(
          tx,
          actor,
          state,
          sourceDocumentId,
        );
        const plan = mergeStages({
          consumers,
          unreadable,
          sourceApprovalPending:
            await tx.whiteboardMerges.held(sourceDocumentId),
        });
        const active = await tx.whiteboardMerges.active(sourceDocumentId);
        return {
          source: { id: source.id, title: shownTitle(source.title) },
          target: { id: target.id, title: shownTitle(target.title) },
          placeable: merged.ok,
          ...(merged.ok ? {} : { refusal: merged.reason }),
          comments: (await tx.whiteboardMerges.threads(sourceDocumentId))
            .length,
          updates: plan.updates,
          stays,
          blockers: plan.blockers,
          retireable: plan.retireable,
          activeMergeId: active?.id ?? null,
        };
      });
    },

    /**
     * `{ actor, sourceDocumentId, targetDocumentId, requestId }`: starts the merge (or continues
     * the one already running into the same target) and runs its stages.
     */
    async start({ actor, sourceDocumentId, targetDocumentId, requestId }) {
      requireUuid(sourceDocumentId);
      requireUuid(targetDocumentId);
      requireSaves();
      commandAudit(actor, "whiteboard.merge.start", requestId);
      const sourceId = sourceDocumentId.toLowerCase(),
        targetId = targetDocumentId.toLowerCase();
      if (sourceId === targetId) throw refused("same-board");
      const m = await c.store.transaction(async (tx) => {
        const state = await c.authenticate(tx, actor);
        await tx.documents.lockMany([sourceId, targetId]);
        await c.refresh(tx, actor, state);
        await requireRights(tx, actor, state, sourceId, targetId);
        await requireCopyable(tx, sourceId);
        if (!(await tx.whiteboardMerges.present()))
          throw new StoreError("store-unavailable");
        // The board merged into must not itself be leaving.
        if ((await tx.whiteboardMerges.active(targetId)) !== null)
          throw refused("target-merging");
        // Nor may a board leave while another is still being merged into it: that merge would
        // land on a board in the Trash.
        if (
          (await tx.whiteboardMerges.unfinishedOf(sourceId)).some(
            (x) => x.targetDocumentId === sourceId,
          )
        )
          throw refused("source-receiving");
        const created = await tx.whiteboardMerges.create({
          id: randomUUID(),
          sourceDocumentId: sourceId,
          targetDocumentId: targetId,
          actorId: actor.id,
          now: new Date(state.now).toISOString(),
        });
        if (created) {
          await audit(tx, actor, requestId, created, "start");
          return created;
        }
        const running = await tx.whiteboardMerges.active(sourceId);
        if (!running || running.targetDocumentId !== targetId)
          throw refused("already-merging");
        return running;
      });
      return recordDto(await advance(m, actor, requestId), actor);
    },

    /** `{ actor, mergeId, requestId }`: runs a waiting or interrupted merge on. */
    async resume({ actor, mergeId, requestId }) {
      requireUuid(mergeId);
      requireSaves();
      commandAudit(actor, "whiteboard.merge.resume", requestId);
      let stopped = false;
      const m = await c.store.transaction(async (tx) => {
        const state = await c.authenticate(tx, actor);
        const found = await tx.whiteboardMerges.lock(mergeId);
        if (!found) throw new StoreError("not-found");
        if (!ACTIVE.has(found.status)) return found;
        if (
          !(await rights(
            tx,
            actor,
            state,
            found.sourceDocumentId,
            found.targetDocumentId,
          ))
        ) {
          // Whoever started it learns why it cannot go on; anyone else learns nothing.
          if (found.actorId !== actor.id) throw new StoreError("not-found");
          const next = await tx.whiteboardMerges.update(
            found.id,
            {
              status: "waiting",
              blocker: [{ type: "permission-changed" }],
            },
            new Date(state.now).toISOString(),
          );
          await audit(tx, actor, requestId, found, "waiting", {
            blockers: ["permission-changed"],
          });
          stopped = true;
          return next;
        }
        // Late references are rewritten too: the references stage runs again.
        const next = await tx.whiteboardMerges.update(
          found.id,
          {
            status: "running",
            stages: {
              ...found.stages,
              ...(found.stages.transfer === "done"
                ? { references: "waiting" }
                : {}),
            },
            blocker: null,
          },
          new Date(state.now).toISOString(),
        );
        await audit(tx, actor, requestId, found, "resume");
        return next;
      });
      return recordDto(
        ACTIVE.has(m.status) && !stopped
          ? await advance(m, actor, requestId)
          : m,
        actor,
      );
    },

    /** `{ actor, mergeId, requestId }`: stops a merge; nothing it did is undone. */
    async abandon({ actor, mergeId, requestId }) {
      requireUuid(mergeId);
      commandAudit(actor, "whiteboard.merge.abandon", requestId);
      return c.store.transaction(async (tx) => {
        const state = await c.authenticate(tx, actor);
        const found = await visible(tx, actor, state, mergeId);
        const m = await tx.whiteboardMerges.lock(found.id);
        if (!ACTIVE.has(m.status)) return recordDto(m, actor);
        const next = await tx.whiteboardMerges.update(
          m.id,
          { status: "abandoned" },
          new Date(state.now).toISOString(),
        );
        await audit(tx, actor, requestId, m, "abandon");
        return recordDto(next, actor);
      });
    },

    /** `{ actor, mergeId }`: the merge's record. */
    async status({ actor, mergeId }) {
      return c.store.read(async (tx) => {
        const state = await c.authenticate(tx, actor);
        return recordDto(await visible(tx, actor, state, mergeId), actor);
      });
    },

    /** `{ actor, documentId }`: the unfinished merges of a board this person may open. */
    async unfinished({ actor, documentId }) {
      requireUuid(documentId);
      return c.store.read(async (tx) => {
        const state = await c.authenticate(tx, actor);
        await checks.readAccess(tx, actor, state, documentId);
        const list = await tx.whiteboardMerges.unfinishedOf(documentId);
        return { items: list.map((m) => recordDto(m, actor)) };
      });
    },

    /**
     * `{ actor, documentId, scope? }`: where a retired board went, for whoever may read the board
     * it went into: `{ documentId, scope? }` (the scope moved with it). Anything else is
     * `not-found`, as an unknown board.
     */
    async forward({ actor, documentId, scope }) {
      requireUuid(documentId);
      const wanted = scope === undefined ? undefined : readScopeInput(scope);
      return c.store.read(async (tx) => {
        const state = await c.authenticate(tx, actor);
        const found = await retiredTarget(tx, documentId);
        if (!found) throw new StoreError("not-found");
        await checks.readAccess(tx, actor, state, found.documentId);
        return {
          documentId: found.documentId,
          ...(wanted === undefined || found.merge?.frameId == null
            ? {}
            : { scope: forwardLinkScope(wanted, planOf(found.merge)) }),
        };
      });
    },

    /**
     * For the read paths (GET /documents/{id}, the MCP whiteboard read): the board a retired
     * board went into, or null. The caller reads the answer with its own rights.
     */
    async forwardOf({ documentId }) {
      if (typeof documentId !== "string") return null;
      try {
        requireUuid(documentId);
      } catch {
        return null;
      }
      return c.store.read(async (tx) => {
        const found = await retiredTarget(tx, documentId);
        return found
          ? {
              documentId: found.documentId,
              plan: found.merge ? planOf(found.merge) : null,
            }
          : null;
      });
    },
  });
}
