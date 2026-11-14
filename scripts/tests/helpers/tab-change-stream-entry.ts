// DG-339: one module graph for the tab's change stream and the shared poll cadence it drives
// (`tab-change-stream-cadence.test.mjs`).
export { tabChangeStream } from "../../../src/managed/tab-change-stream";
export {
  sharedPollCadence,
  POLL_EVENT_COALESCE_MS,
} from "../../../src/state/poll-cadence";
export { configureManaged } from "../../../src/managed/store";
