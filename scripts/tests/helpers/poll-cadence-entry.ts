// DG-338: one module graph for the shared poll cadence and the pollers that register on it
// (`poll-cadence-registration.test.mjs`), so the test sees the very cadence they use.
export {
  sharedPollCadence,
  SHARED_POLL_MS,
} from "../../../src/state/poll-cadence";
export { setCatalogSession } from "../../../src/catalog/catalog-source";
export { catalogService } from "../../../src/catalog/catalog-service";
export { designOverrides } from "../../../src/catalog/design-overrides";
