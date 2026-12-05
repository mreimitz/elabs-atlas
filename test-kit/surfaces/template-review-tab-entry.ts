// The pack test kit's Vite façade "template-review-tab-entry" (test-kit/surfaces/vite.mjs,
// docs/organization-pack.md, "Vite façades"): the render entry template-review-tab-entry.ts the
// core's own tests load, narrowed to the names a pack check may use. The export list is part of the
// kit contract under KIT_VERSION.
export {
  REVIEW_LABELS,
  ReviewBody,
  TEMPLATE_REVIEW_LABELS,
  configureManaged,
  parseReview,
  parseTemplateProposalReview,
} from "./entries/template-review-tab-entry";
