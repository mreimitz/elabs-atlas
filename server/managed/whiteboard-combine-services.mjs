import { StoreError } from "./store-errors.mjs";
import { closedInput, requireUuid } from "./facts.mjs";
import { validateRequest } from "./service-context.mjs";
import { aggregateEtag } from "./preconditions.mjs";
import { validateManagedModel } from "./projections.mjs";
import { combineBoards } from "../../src/spec/whiteboard-combine.mjs";

/**
 * DG-567: the comment a combine withdraws the stale proposal with; the proposal it proposes
 * again finds the one it replaced by it (`earlierProposalIds`).
 */
export const COMBINED_COMMENT =
  "Combined with the published board and proposed again.";

/**
 * DG-567: the earlier proposals of proposal `proposalId`'s copy to the same whiteboard that a
 * combine replaced (withdrawn with `COMBINED_COMMENT`) or that had changes requested, newest
 * first, at most five, and only those `readable(id)` admits: the review comments of the
 * proposal a combine replaced stay reachable from the new one (supervisor product call Q3,
 * 2026-12-19). One rule for `GET /proposals/{id}` and the review read
 * (`GET /proposals/{id}/review`), which the browser's review entry shows.
 */
export async function earlierProposalIds(tx, proposalId, readable) {
  const ids = [];
  for (const id of await tx.proposals.replacedBefore(
    proposalId,
    COMBINED_COMMENT,
  ))
    if (await readable(id)) ids.push(id);
  return ids;
}

/**
 * DG-567: combining a stale whiteboard proposal with the board Public holds now, in the browser
 * (MCP keeps refusing a stale whiteboard proposal and names this; owner decision 2026-12-04).
 * A whiteboard never merges on its own (DG-533 K10): its author combines, choosing per
 * conflict, and proposes the combination again.
 *
 * - `preview({ actor, proposalId })`: the three boards (`reviewServices.combinePlan`) and their
 *   combination without choices (`combineBoards`): what combines on its own, every conflict,
 *   and the notes of what the copy rules did. Reads only.
 * - `combine({ actor, proposalId, input: { expectedRevisionId, resolutions }, ifMatch,
 *   idempotencyKey, requestId })`: the combination with the author's choices. While a conflict
 *   has no choice, or the combined board is not valid, nothing is written and the answer says
 *   so. Otherwise, in one transaction (`reviewServices.combineResubmit`): the stale proposal is
 *   withdrawn, the combined board saved to the copy against the current publication (the
 *   content services' save: document.write, exact-YAML validation, the pictures of the current
 *   publication filed for the copy, the IDs the current publication brings back admitted, as
 *   `returnedByBase`) and proposed again. `ifMatch` is the stale proposal's; the copy's head
 *   must be `expectedRevisionId` (409 otherwise).
 */
export function createWhiteboardCombineServices({
  reviewServices,
  contentServices,
  tenantId,
} = {}) {
  if (
    typeof reviewServices?.combinePlan !== "function" ||
    typeof reviewServices?.combineReplay !== "function" ||
    typeof reviewServices?.combineResubmit !== "function" ||
    typeof contentServices?.preparedCommands?.prepareSave !== "function" ||
    typeof tenantId !== "string" ||
    !tenantId
  )
    throw new Error("Invalid managed whiteboard combine configuration.");
  const combined = (plan, resolutions) =>
    combineBoards({
      base: plan.texts.base,
      ours: plan.texts.ours,
      theirs: plan.texts.theirs,
      retiredIds: plan.retiredIds,
      avoidIds: plan.avoidIds,
      resolutions,
    });
  const findings = (result) => ({
    conflicts: result.conflicts.map((c) => ({
      id: c.id,
      item: c.item,
      type: c.type ?? null,
      kind: c.kind,
      properties: c.properties,
      choice: c.choice ?? null,
    })),
    notes: result.notes,
    renamed: result.renamed,
    ...(result.outcome === "invalid"
      ? { detail: String(result.detail ?? "The combined board is not valid.") }
      : {}),
  });
  return Object.freeze({
    async preview(args) {
      closedInput(args, ["actor", "proposalId"]);
      const { actor, proposalId } = args;
      requireUuid(proposalId);
      const plan = await reviewServices.combinePlan({ actor, proposalId });
      const result = combined(plan, {});
      return validateManagedModel("WhiteboardCombinePreview", {
        proposalId,
        outcome: result.outcome,
        ...findings(result),
        headRevisionId: plan.head.id,
        basePublicationId: plan.basePublicationId,
        currentPublicationId: plan.currentPublicationId,
        yours: plan.texts.ours,
        earlier: plan.texts.base,
        published: plan.texts.theirs,
      });
    },
    async combine(args) {
      closedInput(args, [
        "actor",
        "proposalId",
        "input",
        "ifMatch",
        "idempotencyKey",
        "requestId",
      ]);
      const { actor, proposalId, ifMatch, idempotencyKey, requestId } = args;
      requireUuid(proposalId);
      const input = structuredClone(
        validateRequest("CombineWhiteboardProposal", args.input),
      );
      const answer = (value) =>
        validateManagedModel("WhiteboardCombination", value);
      const earlier = await reviewServices.combineReplay({
        actor,
        proposalId,
        input,
        idempotencyKey,
      });
      if (earlier)
        return answer({
          proposalId,
          outcome: "combined",
          proposal: earlier.proposal,
          previousProposalId: earlier.previousProposalId,
          conflicts: [],
          notes: [],
          renamed: [],
        });
      const plan = await reviewServices.combinePlan({
        actor,
        proposalId,
        ifMatch,
      });
      // The proposal's If-Match is checked by the plan (412); a copy that moved on since the
      // dialog read it is a domain conflict (409).
      if (plan.head.id !== input.expectedRevisionId)
        throw new StoreError("conflict");
      const result = combined(plan, input.resolutions);
      if (result.outcome !== "clean")
        return answer({
          proposalId,
          outcome: result.outcome,
          ...findings(result),
        });
      const prepared =
        result.text === plan.texts.ours &&
        plan.head.reviewBasePublicationId === plan.currentPublicationId
          ? null
          : await contentServices.preparedCommands
              .prepareSave(
                {
                  actor,
                  documentId: plan.submittedDocumentId,
                  input: {
                    expectedRevisionId: plan.head.id,
                    yaml: result.text,
                    schemaVersion: plan.head.schemaVersion,
                    summary: "Combined with the published board",
                    reviewBasePublicationId: plan.currentPublicationId,
                  },
                  ifMatch: aggregateEtag({
                    tenantId,
                    kind: "document",
                    id: plan.submittedDocumentId,
                    version: plan.documentVersion,
                  }),
                  requestId,
                },
                // The IDs the current publication holds and the copy's chain retired come
                // back with it (content-services.mjs `returnedWhiteboardIds`).
                { returnedByBase: true },
              )
              .catch((error) => {
                throw error?.name === "StoreError" &&
                  error.code === "precondition-failed"
                  ? new StoreError("conflict")
                  : error;
              });
      const done = await reviewServices.combineResubmit({
        actor,
        proposalId,
        input,
        ifMatch,
        idempotencyKey,
        plan,
        prepared,
        requestId,
      });
      return answer({
        proposalId,
        outcome: "combined",
        proposal: done.proposal,
        previousProposalId: done.previousProposalId,
        ...findings(result),
      });
    },
  });
}
