// DG-215: one module graph for the Reviews modal's tests (the route parser's managed switch
// must be the one the review links read).
export * as guards from "../../../src/managed/guards";
export {
  createManagedClient,
  ManagedApiError,
} from "../../../src/managed/client";
export { createCommentClient } from "../../../src/comments/client";
export * as store from "../../../src/reviews/reviews-store";
export * as link from "../../../src/reviews/reviews-link";
export * as model from "../../../src/reviews/reviews-model";
export { createPager } from "../../../src/managed/pager";
export * as decision from "../../../src/reviews/decision-block";
export { setManagedRoutes } from "../../../src/routes/use-hash";
