/**
 * DG-574, DG-587: what happens to a document, story, whiteboard or workbook
 * happens to the charts and tables that belong to it ("charts" below). Each helper runs inside the caller's exclusive
 * policy transaction (no chart can be created or saved meanwhile), after the
 * caller decided the parent. Every chart gets its own audit row and event,
 * naming the parent it went with. A cascade that forgets a chart is refused
 * by the database when the transaction commits (migration 136).
 */
import { evaluatePolicy } from "./policy.mjs";
import { requireDecision } from "./service-context.mjs";
import { mayBelong } from "./owned-charts.mjs";

/**
 * The IDs of the charts and tables that belong to `document`, the tables of its
 * charts included (none for kinds that own nothing).
 */
export async function ownedChartsOf(tx, document) {
  return mayBelong(document.kind, "table")
    ? tx.documents.ownedIds(document.id)
    : [];
}

/** Locks a document and its charts in one ordered set; returns the document. */
export async function lockDocument(tx, id, owned = []) {
  return (await tx.documents.lockMany([id, ...owned])).find((d) => d.id === id);
}

/**
 * Decides `action` for each chart as part of the same command on its parent.
 * A refused chart refuses the whole command, as it would be refused for the
 * parent. Each chart is decided on its own read budget, as the items of a
 * folder in the Trash are.
 */
export async function decideOwned(tx, c, actor, state, action, ids) {
  for (const id of ids) {
    const resource = { kind: "document", id },
      facts = await c.load(
        tx,
        actor,
        { ...state, readBudget: { ...state.readBudget } },
        action,
        resource,
      );
    requireDecision(
      evaluatePolicy({
        facts,
        actor,
        now: state.now,
        action,
        resource,
        operation: { withParent: true },
      }),
      { tombstone: action === "document.restore" },
    );
  }
}

async function eachOwned(tx, { parentId, ids, audit }, write) {
  for (const { id, version } of await tx.documents.lockMany(ids))
    await write({
      id,
      expectedVersion: version,
      audit: {
        ...audit,
        details: { ...audit.details, withDocumentId: parentId },
      },
    });
}
export const trashOwned = (tx, input) =>
  eachOwned(tx, input, (chart) => tx.documents.softDelete(chart));
export const restoreOwned = (tx, input) =>
  eachOwned(tx, input, (chart) => tx.documents.restoreDeleted(chart));
export const moveOwned = (tx, { folderId, ...input }) =>
  eachOwned(tx, input, (chart) => tx.documents.move({ ...chart, folderId }));
/** The charts' owner follows; who wrote their revisions stays as it was. */
export const reownOwned = (tx, { ownerId, tenantId, ...input }) =>
  eachOwned(tx, input, (chart) =>
    tx.documents.setSharedOwner({ ...chart, ownerId, tenantId }),
  );
