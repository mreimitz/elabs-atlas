import { publicationReader } from "./story-templates.mjs";
import { requireUuid } from "./facts.mjs";
import { StoreError } from "./store-errors.mjs";
import { DESIGN_RECORD_KINDS } from "./repositories/design-records.mjs";
import { subjectData } from "./design-resolution.mjs";
import {
  followerReader,
  impactReport,
  isRefusal,
  requireManifest,
} from "./design-impact.mjs";

/**
 * DG-326 (RS-27 concept §4.2): the impact report of a proposal to a design,
 * `GET /api/v1/proposals/{proposalId}/design-impact`, spread onto
 * `createPresentationContractServices`. Whoever may read the proposal may read its report (its
 * author and reviewers; anyone else is the same 404 as any refused read); `viewer` tells the
 * client what this person may do with it, a display hint, every decision is evaluated again.
 */
export function createDesignImpactServices({ c }) {
  async function authorized(tx, actor, state, action, resource, operation) {
    const facts = await c.load(tx, actor, state, action, resource, operation);
    c.decide(facts, actor, state.now, action, resource, operation);
    return facts;
  }
  const allowed = (tx, actor, state, action, resource, operation) =>
    authorized(tx, actor, state, action, resource, operation).then(
      () => true,
      (e) => {
        if (isRefusal(e)) return false;
        throw e;
      },
    );
  const read = (fn) =>
    c.store.read(fn).catch((e) => {
      if (e?.code === "read-budget-exceeded")
        throw new StoreError("capacity-exceeded");
      throw e;
    });
  return {
    designImpact({ actor, proposalId }) {
      return read(async (tx) => {
        const state = await c.authenticate(tx, actor);
        requireUuid(proposalId);
        const resource = { kind: "proposal", id: proposalId };
        const facts = await authorized(
          tx,
          actor,
          state,
          "proposal.read",
          resource,
        );
        const p = facts.proposals[proposalId];
        if (p.targetDocumentId === null) throw new StoreError("not-found");
        const target = await tx.presentationTemplates.document(
          p.targetDocumentId,
        );
        if (!DESIGN_RECORD_KINDS.includes(target?.kind))
          throw new StoreError("not-found");
        const row = await tx.presentationTemplates.revisionText(
          p.submittedRevisionId,
        );
        if (!row) throw new StoreError("not-found");
        const report = await impactReport(tx, {
          kind: target.kind,
          documentId: p.targetDocumentId,
          manifest: requireManifest(subjectData(target.kind, row.text)),
          readable: publicationReader(c, tx, actor, state),
          tenantId: c.settings.tenantId,
          mayRead: followerReader((action, subject) =>
            authorized(tx, actor, state, action, subject),
          ),
        });
        return {
          proposalId,
          ...report,
          viewer: {
            author: p.authorId === actor.id,
            reviewer: await allowed(
              tx,
              actor,
              state,
              "proposal.read",
              resource,
              {
                reviewer: true,
              },
            ),
            mayApprove: await allowed(
              tx,
              actor,
              state,
              "publication.approve",
              resource,
            ),
          },
        };
      });
    },
  };
}
