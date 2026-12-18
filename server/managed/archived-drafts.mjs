/**
 * DG-570: design drafts after their proposal.
 *
 * A design draft is a private copy of a design (`DESIGN_KINDS`) its author
 * changes and proposes (content-services `copy.create`). Its approval
 * publishes the draft's revision as the design's next version, so the
 * publication keeps pointing at the draft (`publications.revision_document_id`)
 * and the draft can never go to the Trash (`document-in-use`).
 *
 * Archived is derived, never stored: a draft is archived while it is private,
 * of a design kind, and its head revision is the submitted revision of an
 * approved proposal (that proposal's publication names exactly this document
 * and revision). An archived draft leaves its author's lists and search; it
 * stays readable by id (its proposal, the design's history). Saving it again
 * moves its head, which brings it back.
 *
 * A draft whose proposal is still open (`OPEN_PROPOSAL_STATUSES`) is refused
 * the Trash with `proposal-open` (409 `conflict`), so the proposal never
 * loses its document; withdrawing the proposal first lets it go.
 */
import { DESIGN_KINDS } from "./design-versions.mjs";

/**
 * The proposal states a design draft is still under review in: only
 * `submitted`. A proposal with changes requested can no longer be decided
 * or withdrawn (policy `proposal.decide`), so it never holds its draft.
 */
export const OPEN_PROPOSAL_STATUSES = Object.freeze(["submitted"]);

const KINDS = DESIGN_KINDS.map((kind) => `'${kind}'`).join(",");

/**
 * SQL on the `documents` row `alias`: everything but archived design drafts.
 * Only a private row of a design kind asks whether an approved proposal
 * submitted its head revision (whichever revision that approval then
 * published). Uses only the tables and columns of migration 001.
 */
export const notArchivedDraftSql = (alias) =>
  `NOT (${alias}.visibility='private' AND ${alias}.kind IN (${KINDS}) AND EXISTS(SELECT 1 FROM public.proposals ap WHERE ap.submitted_document_id=${alias}.id AND ap.submitted_revision_id=${alias}.head_revision_id AND ap.status='approved'))`;

/** The SQL of design draft `$1`'s open proposal, the newest, with the design's title. */
export const OPEN_PROPOSAL_SQL = `SELECT p.id,p.author_id,t.title AS design_title FROM proposals p
 JOIN documents s ON s.id=p.submitted_document_id
 LEFT JOIN documents t ON t.id=p.target_document_id
 WHERE p.submitted_document_id=$1 AND p.status IN (${OPEN_PROPOSAL_STATUSES.map((s) => `'${s}'`).join(",")}) AND s.kind IN (${KINDS})
 ORDER BY p.created_at DESC,p.id LIMIT 1`;

/**
 * What a `proposal-open` refusal of `actor` trashing document `id` may name:
 * the design's title, only for the proposal's author (who read the design to
 * propose to it); anyone else gets the plain sentence.
 */
export function proposalOpenRefusal(facts, id, actor) {
  const open = facts?.deletionReferences?.[id]?.openProposal ?? null;
  return {
    designTitle:
      open !== null &&
      open.authorId === actor?.id &&
      typeof open.designTitle === "string"
        ? open.designTitle
        : null,
  };
}

/**
 * The sentence for a `proposal-open` refusal: names the design (a title fit
 * to quote, at most 200 characters), else describes it.
 */
export function proposalOpenMessage({ designTitle } = {}) {
  const title =
    typeof designTitle === "string" &&
    designTitle.trim() &&
    !/\p{Cc}/u.test(designTitle)
      ? [...designTitle.trim()].slice(0, 200).join("")
      : null;
  return `This draft is proposed as ${title === null ? "a design change" : `a change to ${title}`}. Withdraw the proposal first, then move the draft to the Trash.`;
}
