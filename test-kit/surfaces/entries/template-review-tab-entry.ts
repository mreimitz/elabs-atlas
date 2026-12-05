// One module graph for the DG-228 D4 Reviews window test: the review body with its Stories tab,
// the managed store the tab reads its client from, and the guards that parse the fixtures.
export { ReviewBody, REVIEW_LABELS } from "../../../src/managed/reviews-view";
export { TEMPLATE_REVIEW_LABELS } from "../../../src/managed/template-proposal-review";
export { configureManaged } from "../../../src/managed/store";
export {
  parseReview,
  parseTemplateProposalReview,
} from "../../../src/managed/guards";
