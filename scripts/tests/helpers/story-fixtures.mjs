// The runner moved into the pack test kit (DG-529, test-kit/fixtures/stories.mjs), so a pack's
// checks reach it in the builder image as `fixtureModule("story-fixtures")`; the core tests keep
// importing it here.
export {
  stories,
  pilotPath,
  FOLDERS,
  resolveSection,
  storyOf,
  serialize,
  expectedTextOf,
  storyFixtures,
} from "../../../test-kit/fixtures/stories.mjs";
