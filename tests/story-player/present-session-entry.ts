/**
 * Test-only entry (scripts/tests/story-present-session.test.mjs): one module graph holding the
 * presenter session and the account its saved story session is keyed on. Not shipped.
 */
export { setStorageAccount } from "../../src/managed/account-storage";
export { NO_CAPABILITIES } from "../../src/story-player/adapter";
export { createPresenterSession } from "../../src/story-player/present/presenter-session";
export { storySessionKey } from "../../src/story-player/state-storage";
export { forgetPresentationSession } from "../../src/story-player/present/session-identity";
