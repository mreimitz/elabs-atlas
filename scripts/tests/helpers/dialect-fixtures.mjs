// The dialect fixtures and the frozen kind-baseline corpus as the tests see them: the base files
// in the repository plus the files the active organization pack keeps beside its checks, under
// `pack/<id>/checks/fixtures/` (docs/organization-pack.md, "Checks"). A fixture that only that
// pack's content makes meaningful lives there, so another pack (the neutral one included) never
// sees it.
//
//   dialect fixtures   src/spec/dialect/__fixtures__/        + pack/<id>/checks/fixtures/dialect/
//   kind corpus        scripts/fixtures/kind-baseline/corpus/ + pack/<id>/checks/fixtures/kind-baseline/corpus/
//
// A name lives in one place only: the same relative path in both is refused, so a pack never
// silently replaces a base fixture. `layered…()` returns one temporary folder holding both, laid
// out like the base folder (removed when the process exits), for readers that walk a folder.
// `ATLAS_PACK` (or `env`) chooses the pack, as the application resolves it.
// The code moved into the pack test kit (DG-529, test-kit/fixtures/layers.mjs), so a pack's
// checks reach the same layering in the builder image through the kit's fixture names
// (`fixturePath`, `fixtureEntries`, `fixtureSet`); the core tests keep importing it here.
export {
  BASE_DIALECT_FIXTURES,
  BASE_KIND_CORPUS,
  activePackId,
  packFixturesPath,
  dialectFixtureDirs,
  dialectFixturePath,
  readDialectFixture,
  readDialectFixtureSync,
  listDialectFixtures,
  dialectFixtureEntries,
  layeredDialectFixtures,
  corpusDirs,
  corpusPath,
  corpusEntries,
  layeredCorpus,
  layeredKindCatalog,
  hasTestFixture,
  testFixturePath,
  readTestFixtureSync,
  readTestFixture,
  testFixtureEntries,
  listTestFixtures,
} from "../../../test-kit/fixtures/layers.mjs";
