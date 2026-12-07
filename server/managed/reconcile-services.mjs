import { StoreError } from "./store-errors.mjs";
import { closedInput, requireUuid } from "./facts.mjs";
import { validateRequest } from "./service-context.mjs";
import { aggregateEtag } from "./preconditions.mjs";
import { hashContent } from "./content-compatibility.mjs";
import { validateManagedModel } from "./projections.mjs";
import { MergeBoundsError, MergeTooLargeError } from "./three-way-merge.mjs";
import { yamlLimitError, yamlProblemDiagnostics } from "./safe-yaml.mjs";
import { reconcileMerge } from "./proposal-merge.mjs";

/**
 * Stale-proposal reconcile (DG-76 step 5, `reconcileProposal`). When the
 * target was published again after a proposal was submitted, the proposal
 * can no longer be approved (409). Its author reconciles instead:
 *
 * - ancestor: the proposal's pinned base publication snapshot (none for an
 *   initial proposal), read under the proposal's own review scope;
 * - ours: the proposal's immutable submitted snapshot;
 *
 * DG-315: a kind compared as YAML merges as YAML data (three-way-merge.mjs);
 * a Markdown document or a story merges line by line
 * (three-way-text-merge.mjs); any other kind is refused by the plan. The
 * copy is the author's private copy, or the Personal original of a Public
 * copy (`publishedAs`), which proposes to that copy.
 * - theirs: the target's current publication snapshot, read as an ordinary
 *   `publication.read` by the author.
 *
 * A clean merge is saved as a NEW revision of the author's private copy with
 * `reviewBasePublicationId` set to the current publication, through the
 * content services' normal save (document.write, exact-YAML validation,
 * dependency and reference visibility for the merged text, the copy's
 * expected head and ETag). The proposal itself is never changed: it stays
 * stale, and the reconciled revision needs a fresh submission and review.
 * The shared diagram is never written. Conflicts are returned structured and
 * nothing is written. A retry after success finds the copy head already
 * holding the merged text on the current base and answers
 * `already-reconciled` without writing again.
 *
 * Every read happens through the policy-checked services; the plan is a
 * read transaction and the save re-checks the base (it must still be the
 * current, readable publication) in its own transaction, so a publication
 * that lands in between makes the save fail (409) rather than merge against
 * a superseded base.
 */
export function createReconcileServices({
  reviewServices,
  readServices,
  contentServices,
  tenantId,
} = {}) {
  if (
    typeof reviewServices?.reconcilePlan !== "function" ||
    typeof readServices?.review !== "function" ||
    typeof readServices?.publicationSnapshot !== "function" ||
    typeof contentServices?.save !== "function" ||
    typeof tenantId !== "string" ||
    !tenantId
  )
    throw new Error("Invalid managed reconcile configuration.");
  return Object.freeze({
    async reconcile(args) {
      closedInput(args, [
        "actor",
        "proposalId",
        "input",
        "ifMatch",
        "requestId",
      ]);
      const { actor, proposalId, ifMatch, requestId } = args;
      requireUuid(proposalId);
      const input = validateRequest("ReconcileProposal", args.input);
      const plan = await reviewServices.reconcilePlan({
        actor,
        proposalId,
        ifMatch,
      });
      const review = await readServices.review({ actor, proposalId });
      const current = await readServices.publicationSnapshot({
        actor,
        publicationId: plan.currentPublicationId,
      });
      if (
        review.submitted.root.revisionId !== plan.submittedRevisionId ||
        (plan.expectedPublicationId === null) !== (review.base === null)
      )
        throw new StoreError("transaction-retry-required");
      // The three texts together are capped before any parsing
      // (MERGE_LIMITS.maxInputBytes): 413 `request-too-large`, nothing written.
      // DG-440: a YAML text past a resource bound (a revision stored before
      // DG-64) is never parsed: the refusal a save of it makes, 422
      // `invalid-content` with one `content-unreadable` diagnostic naming the
      // bound, nothing written. Its range is kept only for the submitted text
      // (the author's own); a range in the base or current text would point
      // into a text the author is not editing.
      const merge = reconcileMerge(plan.kind);
      if (merge === null) throw new StoreError("invalid-input");
      // DG-574: a chart of the copy that was published before is another
      // chart in the target; in the copy's text both are the copy's own.
      const ids = plan.chartIds ?? {};
      const inCopy = (text) =>
        Object.keys(ids).length
          ? reviewServices.renamedReferences({ kind: plan.kind, text, ids })
          : text;
      let merged;
      try {
        merged = merge({
          base:
            review.base === null ? null : await inCopy(review.base.root.yaml),
          ours: review.submitted.root.yaml,
          theirs: await inCopy(current.snapshot.root.yaml),
        });
      } catch (error) {
        if (error instanceof MergeTooLargeError)
          throw new StoreError("content-too-large");
        if (error instanceof MergeBoundsError) {
          const { range, ...found } = error.problem;
          throw yamlLimitError(
            yamlProblemDiagnostics(
              error.side === "ours" ? { ...found, range } : found,
            ),
          );
        }
        throw error;
      }
      const result = (outcome, revisionId, conflicts = [], truncated = false) =>
        validateManagedModel("ProposalReconciliation", {
          proposalId,
          outcome,
          documentId: plan.submittedDocumentId,
          revisionId,
          ancestorPublicationId: plan.expectedPublicationId,
          currentPublicationId: plan.currentPublicationId,
          conflicts,
          conflictsTruncated: truncated,
          requiresSubmission: true,
        });
      if (merged.yaml === null)
        return result("conflicts", null, merged.conflicts, merged.truncated);
      const hash = hashContent(merged.yaml);
      if (
        plan.head.reviewBasePublicationId === plan.currentPublicationId &&
        [hash, `sha256:${hash}`].includes(plan.head.contentHash)
      )
        return result("already-reconciled", plan.head.id);
      // The caller's If-Match is the proposal's (checked by the plan, 412).
      // A stale copy head, named by expectedRevisionId, is a domain conflict
      // (409), and so is a copy that changed between plan and save: the
      // save's document ETag is derived here, not sent by the caller, so its
      // precondition failure must not read as a stale proposal If-Match.
      if (plan.head.id !== input.expectedRevisionId)
        throw new StoreError("conflict");
      const saved = await contentServices
        .save({
          actor,
          documentId: plan.submittedDocumentId,
          input: {
            expectedRevisionId: input.expectedRevisionId,
            yaml: merged.yaml,
            schemaVersion: review.submitted.root.schemaVersion,
            summary: "Reconciled with the current publication",
            reviewBasePublicationId: plan.currentPublicationId,
          },
          ifMatch: aggregateEtag({
            tenantId,
            kind: "document",
            id: plan.submittedDocumentId,
            version: plan.documentVersion,
          }),
          requestId,
        })
        .catch((error) => {
          throw error?.name === "StoreError" &&
            error.code === "precondition-failed"
            ? new StoreError("conflict")
            : error;
        });
      return result("reconciled", saved.value.id);
    },
  });
}
