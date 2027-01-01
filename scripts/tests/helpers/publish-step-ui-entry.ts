// One module graph for the DG-197 publish step tests: the dialog, the session it reads, the
// navigation store its folders come from and the client it sends with are the ones the test sets;
// `toast` is the one the dialog reports with, so a test can watch it, and `reviewsStore` the
// Reviews modal the proposal opens in (DG-215).
export { SubmitProposalDialog } from "../../../src/managed/proposals";
export { StepHeading } from "../../../src/managed/publish-steps";
export { GateSessionProvider } from "../../../src/shell/sign-in-screen";
export { configureManaged, managedNavStore } from "../../../src/managed/store";
export { createManagedClient } from "../../../src/managed/client";
export { toast } from "@elabs-ai/components-ui";
export { reviewsStore } from "../../../src/reviews/reviews-store";
// DG-588: the table part of the step, and what the reviewer reads about a table's rows.
export {
  openQuestions,
  rowRightsOf,
} from "../../../src/managed/tables/publish-table";
export { ReviewTableRows } from "../../../src/managed/tables/review-table";
export { TakeBackDialog } from "../../../src/managed/tables/take-back-dialog";
export {
  fetchPublishPlan,
  fetchProposalTable,
} from "../../../src/managed/tables/table-client";
