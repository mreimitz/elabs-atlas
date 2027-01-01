import { randomUUID } from "node:crypto";
import { createAdministratorAuthority } from "./facts.mjs";
import { createFolderServices } from "./folder-services.mjs";
import { logSafely } from "./http.mjs";
import { createMoveServices } from "./move-services.mjs";
import { commandAudit, createServiceContext } from "./service-context.mjs";
import {
  STARTER_STORY_DESIGN_SLOT,
  starterStoryDesignDelivery,
} from "./starter-seed.mjs";
import {
  isStarterStoryDesign,
  STORY_DESIGN_MOVE_AUDIT_ACTION,
} from "./starter-story-design.mjs";
import { StoreError } from "./store-errors.mjs";

/**
 * DG-323 (RS-27 concept §10): the release story design (`corporate`, a `story-template` starter
 * of the templates group) lives in Design › Story designs. A tenant seeded before has the
 * starter's document in Public › Templates; this moves that document there, once per document,
 * so its id, revisions, publications, proposals and comments stay as they are (a move, never a
 * new document and never a rewritten revision). The patch republish that follows it in the same
 * delivery (`republishStarterTemplates`) appends the shipped text as its next revision.
 *
 * Placement: the starter delivery (starter-content-services.mjs), after the design seed and fold
 * and before the template republish, as the first administrator of the process, through the
 * move services (preview, then commit with the preview's exposure acknowledged: the release
 * gives its story design its new home). No migration: the marker is one audit row of
 * `STORY_DESIGN_MOVE_AUDIT_ACTION` on the moved document, so a person who moves it back is
 * never overruled. Until the marker is written the design may be the default story design
 * where it lies (repositories/design-records.mjs `starterDesignAwaitingMove`), also while the move waits
 * or stays undone; from the marker on a default counts only inside the Design area (DG-682).
 */

export { STORY_DESIGN_MOVE_AUDIT_ACTION };

/**
 * What the move does for the starter's delivered story design `doc` (`{ folderId, deletedAt }`,
 * or null when the starter published none), `marked` whether its marker is recorded:
 *
 * - `absent`: no delivered document, or it is in the Trash;
 * - `existing`: moved before (the marker): never again, wherever it is now;
 * - `mark`: already in Design › Story designs (`storiesFolderId`; an interrupted move): only
 *   the marker;
 * - `elsewhere`: not directly in Public › Templates (`templatesFolderId`; someone moved it):
 *   left alone;
 * - `move`: directly in Public › Templates: moved, then marked.
 */
export function storyDesignMoveStep({
  doc,
  marked,
  templatesFolderId,
  storiesFolderId,
}) {
  if (!doc || doc.deletedAt) return "absent";
  if (marked) return "existing";
  if (storiesFolderId && doc.folderId === storiesFolderId) return "mark";
  if (!templatesFolderId || doc.folderId !== templatesFolderId)
    return "elsewhere";
  return storiesFolderId ? "move" : "elsewhere";
}

/**
 * DG-323: whether a story design move may be due (`moveStarterStoryDesigns`): the starter's
 * delivered story design (`record`, its projection record) sits directly in Public › Templates
 * (`folderIds.templates`) and carries no marker. Reads inside `tx`; checks no permission (it
 * answers only whether to look).
 */
export async function storyDesignMoveWaiting(tx, { record, folderIds }) {
  if (!record?.id || !folderIds?.templates) return false;
  if (record.folderId !== folderIds.templates) return false;
  return !(await tx.audit.recorded({
    resourceId: record.id,
    action: STORY_DESIGN_MOVE_AUDIT_ACTION,
  }));
}

/**
 * Moves each release story design of `files` the starter delivered (`starterDeliveries`, outcome
 * `published`, under its key or the key before the story rename:
 * `starterStoryDesignDelivery`) from Public › Templates (`folderIds.templates`) into Design › Story designs, as
 * administrator `actor`. Returns `{ items: [{ path, result }] }`, `result` one of
 * `storyDesignMoveStep`'s answers (`move` reported `moved`, `mark` reported `marked`) or
 * `waiting` when a concurrent change or another person's draft in its history refused the move
 * (the next start tries again). Other refusals propagate.
 */
export async function moveStarterStoryDesigns({
  store,
  tenantId,
  administratorEvidence,
  directory = null,
  actor,
  files,
  folderIds,
  logger = () => {},
  clock = Date.now,
}) {
  const summary = { items: [] };
  const designs = (files ?? []).filter(isStarterStoryDesign);
  if (!designs.length || !folderIds?.templates) return summary;
  const settings = { store, clock, tenantId };
  const c = createServiceContext({ ...settings, administratorEvidence });
  const administrators = createAdministratorAuthority({
    tenantId,
    groupEvidence: administratorEvidence,
  });
  const requestId = () => `starter-design-move-${randomUUID()}`;
  const storiesFolderId =
    (
      await createFolderServices({
        ...settings,
        directory,
        administratorEvidence,
      }).ensureDesignArea({ actor, requestId: requestId() })
    ).children[STARTER_STORY_DESIGN_SLOT]?.id ?? null;
  const moves = createMoveServices({ ...settings, administratorEvidence });
  const mark = (doc, key) => {
    const id = requestId();
    const audit = commandAudit(actor, STORY_DESIGN_MOVE_AUDIT_ACTION, id);
    return store.transaction(async (tx) => {
      const state = await c.authenticate(tx, actor);
      if (!(await administrators.evidence(tx, { actor, now: state.now })))
        throw new StoreError("forbidden");
      if (
        await tx.audit.recorded({
          resourceId: doc.id,
          action: STORY_DESIGN_MOVE_AUDIT_ACTION,
        })
      )
        return false;
      await tx.audit.append({
        ...audit,
        resourceId: doc.id,
        details: {
          path: key,
          fromFolderId: folderIds.templates,
          toFolderId: storiesFolderId,
        },
      });
      return true;
    });
  };
  for (const file of designs) {
    const result = (value) => {
      summary.items.push({ path: file.path, result: value });
      logSafely(logger, {
        event: "starter-design-move",
        path: file.path,
        result: value,
      });
    };
    const facts = await store.read(async (tx) => {
      await c.authenticate(tx, actor);
      const delivery = await starterStoryDesignDelivery(tx, {
        tenantId,
        file,
      });
      const doc = delivery
        ? await tx.documents.get(delivery.documentId).catch((error) => {
            if (error?.code === "not-found") return null;
            throw error;
          })
        : null;
      return {
        key: delivery?.key ?? file.path,
        doc,
        marked: doc
          ? await tx.audit.recorded({
              resourceId: doc.id,
              action: STORY_DESIGN_MOVE_AUDIT_ACTION,
            })
          : false,
      };
    });
    const step = storyDesignMoveStep({
      doc: facts.doc,
      marked: facts.marked,
      templatesFolderId: folderIds.templates,
      storiesFolderId,
    });
    if (!["move", "mark"].includes(step)) {
      result(step);
      continue;
    }
    const { doc } = facts;
    if (step === "move") {
      try {
        const preview = await moves.preview({
          actor,
          kind: "document",
          resourceId: doc.id,
          destinationFolderId: storiesFolderId,
          requestId: requestId(),
        });
        await moves.commit({
          actor,
          kind: "document",
          resourceId: doc.id,
          input: {
            previewId: preview.id,
            destinationFolderId: storiesFolderId,
            expectedDestinationEtag: preview.destinationEtag,
            // Accepted by owner decision H7: design owners are meant to hold write access in
            // Design, so the access this move gives them on the document is intended.
            acknowledgeExposure: true,
          },
          ifMatch: preview.sourceEtag,
          requestId: requestId(),
        });
      } catch (error) {
        if (
          [
            "conflict",
            "precondition-failed",
            "stale-base",
            "lockout-unacknowledged",
          ].includes(error?.code)
        ) {
          result("waiting");
          continue;
        }
        throw error;
      }
    }
    await mark(doc, facts.key);
    result(step === "move" ? "moved" : "marked");
  }
  return summary;
}

/**
 * DG-323: whether a story design move may be due for any release story design of `files`: the
 * document the starter delivered for it (`starterStoryDesignDelivery`) answers `storyDesignMoveWaiting`.
 * Read by the delivery's first read (starter-content-services.mjs) only once nothing is pending,
 * like the template check; checks no permission.
 */
export async function starterStoryDesignMoveWaiting(
  tx,
  { tenantId, files, folderIds },
) {
  if (!folderIds?.templates) return false;
  for (const file of files ?? []) {
    if (!isStarterStoryDesign(file)) continue;
    const delivery = await starterStoryDesignDelivery(tx, { tenantId, file });
    const record =
      delivery &&
      (await tx.readModels.documents
        .getProjectionRecord({ tenantId, id: delivery.documentId })
        .catch((error) => {
          if (error?.code === "not-found") return null;
          throw error;
        }));
    if (await storyDesignMoveWaiting(tx, { record, folderIds })) return true;
  }
  return false;
}
