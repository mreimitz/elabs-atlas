# The first edition's pack check gaps, classified against the test kit (2026-12-05)

**Verdict: every one of the 325 refused imports and every group of source-path probes has a
disposition; 2 imports (in 1 check file) cannot keep their assertion because they test the
retired local mode.** Of the 325 imports, 9 are already covered by a kit 1.0 name (the check
changes only its import line), 1 more is a kit 1.0 name that works only in a source checkout, 4
become rewrites inside the check that keep the assertion, 20 are packages the builder already
carries, 289 need a new kit observation, and 2 have no current runtime to observe. The recommended kit 1.1 surface is a small set of capability
façades and helpers kept under `test-kit/`, not one published name per core file. This is
milestone 1 of DG-529 (pack test kit covers the first edition's checks). No code changed for it.

## What was read

- The first edition's refused-import list against the 0.1.0-rc.3 builder (its repository,
  `.evidence/edition-status-2026-12-05/unsupported-imports.tsv`: one line per refused import,
  318 `file<TAB>module` lines and 7 lines for computed imports), the earlier inventory with the
  source-path probes (`.evidence/edition-inventory-2026-12-03/remaining-kit-gaps.json`: 327
  imports, 304 probe values in 102 files), the continuation inventory of 2026-12-03 and the
  upgrade request of 2026-12-04 with the published kit's interface
  (`test-kit-interface.json`: version 1.0.0, `presentation-fixtures` file absent, no authoring
  package command).
- The edition's check files, read only where an import or probe is used: the imported names,
  how each is called and what is asserted on the result.
- In this repository: `test-kit/index.mjs` (kit 1.0.0), `docs/organization-pack.md` ("Checks",
  "The pack test kit"), the `source` and `builder` stages of `Dockerfile` with `.dockerignore`,
  `scripts/css-test-loader.mjs`, `scripts/tests/helpers/` and `pack/neutral/checks/`.

The edition's check files are named here by basename only. One of them carries the edition's
id in its basename; it is called "the edition's catalog-icons check" below.

## 1. Counts

| Measure                                     | 2026-12-03 inventory (item text) | 2026-12-05 list (rc.3 builder) |
| ------------------------------------------- | -------------------------------: | -----------------------------: |
| Refused imports                             |                              327 |    325 (318 static, 7 computed) |
| Check files with a refused import           |                              133 |                            131 |
| Distinct modules (computed imports as one)  |                               76 |              76 (75 + computed) |
| Check files with source-path probes         |                              102 |       102 (rescan, see below) |

The two imports that left the list are the two the edition migrated to kit 1.0 between the
inventories: `seed-history.test.mjs` (from `scripts/build-managed.mjs` to
`starterCatalogEntries()`) and `story-beats.test.mjs` (from the dialect fixture helper). No
module left the list and none was added, so the 76 distinct modules are unchanged.

The 102 probe files were counted by the edition's scan on 2026-12-03. A rescan of the current
check files for string literals naming a core top-level folder (`src/`, `server/`, `scripts/`,
`tests/`, `schema/`, `catalog/`, `workspace/`, `public/`, `mcp/`) outside import lines and
comments also finds 102 files, but not the same 102: it drops `story-beats.test.mjs` (migrated)
and `corporate-1.1.2.mjs` (its only hit was a comment) and adds `managed-catalog.test.mjs` and
`managed-starter-seed.test.mjs` (catalog references and base workspace templates, which the
earlier scan's prefixes did not cover). Section 3 uses the rescan.

Two runtime failures sit outside the 325 and are classified in section 4: `pack-guidance.test.mjs`
needs the authoring-package build and check command, and `presentation-fixtures.test.mjs` uses
the kit name `presentation-fixtures`, whose file the builder does not carry.

## 2. The refused imports, by module

Dispositions:

- **K**: a kit 1.0 name already covers it; the check changes its import line only.
- **N**: a new stable kit observation; the capability it belongs to is named in brackets and
  defined in section 4.
- **P**: a package the builder already carries; section 4 decides how the kit offers it.
- **R**: a rewrite inside the check that keeps the assertion and needs no new kit name.
- **X**: the module no longer exists in the core; no kit name can keep the assertion.

"Builder" says whether the file exists in the 0.1.0-rc.3 builder (`/app`): "yes" for packages
(the builder installs every dependency, development ones included), `src/**`, `server/managed/**`
and the server and script files `Dockerfile` copies; "no" for `scripts/tests/**`, `tests/**`,
the measurement scripts, `server/catalog-fs.mjs` and anything `.dockerignore` keeps out.

| Module                                           | Imports (files) | What the checks use and assert                                                                                                                                                                         | Disposition                                                                                                               | Builder |
| ------------------------------------------------ | --------------: | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------- | ------- |
| `scripts/tests/helpers/vite-server.mjs`          |         42 (42) | `ssrTestServer` (41), `testViteServer` (1): a Vite server that `ssrLoadModule`s one or more `src/` modules (about 70 distinct) and asserts on their exports: compiled documents, issues, markup, tokens | N [pack server, façades]                                                                                                  | no      |
| `vite`                                           |         41 (41) | `runnerImport` of `src/` modules, usually with `plugins: [atlasPack(...)]`; same assertions as above                                                                                                   | N [pack server, façades]                                                                                                  | yes     |
| `scripts/tests/helpers/dialect-fixtures.mjs`     |         40 (40) | `testFixturePath` (17), `layeredDialectFixtures` (8), `readTestFixture` (8), `testFixtureEntries` (6), `BASE_DIALECT_FIXTURES` (5), `layeredCorpus` (3), `packFixturesPath`, `layeredKindCatalog`        | N [fixtures] for about 23 files that read core or layered fixture sets; R for about 17 that read only the pack's own fixtures (relative URL) | no      |
| `server/organization-pack-plugin.mjs`            |         29 (28) | `atlasPack` (25) as the Vite plugin, often with `ATLAS_PACK` set to a named pack; `layeredIconIndex` (5), `shippedIconFile` (4), `browserPackData` (2), `iconIndexText` (1): icon index text and files     | N [pack server] for `atlasPack`; N [build results] for the icon and browser-data names                                   | yes     |
| `react`                                          |         16 (15) | `createElement` (16), `act` (4), `useState` (1) to build elements for rendering                                                                                                                        | P [rendering]                                                                                                             | yes     |
| `react-dom/server`                               |         10 (10) | `renderToStaticMarkup`; assertions on markup strings                                                                                                                                                   | N [rendering]                                                                                                             | yes     |
| `ajv/dist/2020.js`                               |           8 (8) | `Ajv2020` (strict) compiling the arch-diagram v2 schema, the story template schema and the stage contract; asserts accept and reject per fixture                                                       | N [validation]                                                                                                            | yes     |
| `scripts/build-managed.mjs`                      |           8 (8) | `stageStarterContent` (3), `STARTER_CATALOG_ENTRIES`, `writeReleaseIcons`, `managedBuildBoundary`, `starterContentFiles`, `starterDesignContent`, `starterProjectFiles`: staged trees and file lists    | K `starterCatalogEntries()` for `STARTER_CATALOG_ENTRIES` (1); N [build results] for the rest (7)                        | yes     |
| `jsdom`                                          |           6 (6) | `JSDOM` window for client rendering; DOM queries                                                                                                                                                       | N [rendering]                                                                                                             | yes     |
| `server/pack-catalog-files.mjs`                  |           6 (6) | `layeredCatalogTexts`: the pack-layered catalog texts (vendors, parts, hierarchy), parsed and compared                                                                                                 | N [build results]                                                                                                         | yes     |
| `scripts/tests/helpers/presentation-brand.mjs`   |           6 (6) | `corporate()` (the pack's story template manifest), `iconSetOf`, `catalogIcon`, `pilotBadgeIcons`                                                                                                     | N [story façade]                                                                                                          | no      |
| `react-dom/client`                               |           5 (5) | `createRoot` inside a JSDOM window; DOM assertions                                                                                                                                                     | N [rendering]                                                                                                             | yes     |
| `server/managed/story-waiting.mjs`               |           4 (4) | `waitingScreenDocument`, `validateWaitingScreen`, `waitingScreenBody`: exact documents and diagnostics                                                                                                 | N [story authoring façade]                                                                                                | yes     |
| `server/managed/story-validation.mjs`            |           4 (4) | `validateStory`, `slideIndex`, `storySummary`: diagnostics equality                                                                                                                                    | N [story authoring façade]                                                                                                | yes     |
| `virtual:atlas-pack/curation`                    |           3 (3) | `curation`: the pack's curation conventions as the build serves them                                                                                                                                   | N [build results]                                                                                                         | yes (loader) |
| `src/spec/story-waiting-screen-edit.mjs`         |           3 (3) | `setWaitingScreen`, `removeWaitingScreen`: exact edited text                                                                                                                                           | N [story authoring façade]                                                                                                | yes     |
| `server/tables-and-keys-erd.mjs`                 |           3 (3) | `erdFromTablesAndKeys`, `MODEL_IMPORT`: ERD text from a model, the model-import starter name                                                                                                          | N [hosted façade]                                                                                                         | yes     |
| `server/managed/story-render.mjs`                |           3 (3) | `rendererCss`, `presentationStylesheet`, `renderSlide`: CSS and slide markup                                                                                                                          | N [story render façade]                                                                                                   | yes     |
| `scripts/tests/helpers/story-studio-dom.mjs`     |           3 (3) | `installDom`, `loadStudio`: the story studio store and UI in a DOM                                                                                                                                     | N [rendering, Vite façades]                                                                                               | no      |
| `scripts/tests/helpers/story-fixtures.mjs`       |           3 (3) | `pilotPath`, `stories`, `serialize`, `storyOf`: the story fixture set and its expected envelopes                                                                                                       | N [fixtures]                                                                                                              | no      |
| `scripts/tests/helpers/editor-dom.mjs`           |           3 (3) | `installEditorDom`: a DOM for the document editor                                                                                                                                                      | N [rendering]                                                                                                             | no      |
| `scripts/kind-baseline.mjs`                      |           3 (3) | `corpusDir`, `compile`, `frozenCatalog`, `inputs`, `diffSnapshots`, `loadApi`, `readBaseline`, `snapshotAll`: corpus compile snapshots against a baseline                                             | N [harnesses]                                                                                                             | no      |
| `tests/fixtures/story-player/til-layers-embed.mjs` |         2 (2) | `fixtureEmbed`: an embed fixture passed to the slide view                                                                                                                                              | N [fixtures]                                                                                                              | no      |
| `src/themes/content-root.mjs`                    |           2 (2) | `contentThemeRoot`, `resolveContentTheme`, `illustrationDelta` and others: the content theme root and its custom properties                                                                         | N [design editing façade]                                                                                                 | yes     |
| `src/themes/base-theme-data.mjs`                 |           2 (2) | `dialectStyle`: the theme data the pack plugin substitutes for this module                                                                                                                             | N [build results]                                                                                                         | yes     |
| `src/spec/story-ops/story-ops.ts`                |           2 (2) | `applyStoryOperation`, `STORY_OPERATIONS` and the operations: exact edited text                                                                                                                        | N [story operations façade]                                                                                               | yes     |
| `src/spec/design-splice.mjs`                     |           2 (2) | `duplicateLayout`, `setRect`, `setStoryFont` and others: exact spliced design text                                                                                                                     | N [design editing façade]                                                                                                 | yes     |
| `server/workspace-fs.mjs`                        |           2 (1) | `list`, `isTemplateManifestText` in `presentation-template.test.mjs`: the retired local mode's file list and shape check                                                                             | X (see section 6)                                                                                                         | gone    |
| `server/managed/theme.mjs`                       |           2 (2) | `validateTheme`: the pack's themes validate with no problems                                                                                                                                           | N [validation]                                                                                                            | yes     |
| `server/managed/store-errors.mjs`                |           2 (2) | `StoreError`: `instanceof` and `code` of a refusal                                                                                                                                                     | N [hosted façade]                                                                                                         | yes     |
| `server/managed/projections.mjs`                 |           2 (2) | `mapScopedDiagnostic`: diagnostics as the hosted editor receives them                                                                                                                                  | N [story authoring façade]                                                                                                | yes     |
| `server/managed/document-references.mjs`         |           2 (2) | `parseDocumentBody`, `directiveSpecOf`, `documentBodyStart`: parsed document bodies                                                                                                                    | N [document façade]                                                                                                       | yes     |
| `server/managed/design-files.mjs`                |           2 (2) | `DESIGN_FILES`, `DESIGN_EXTENSIONS`, `designLogoSrc`: the design artwork table                                                                                                                         | N [design editing façade]                                                                                                 | yes     |
| `server/managed/atlas-email.mjs`                 |           2 (2) | `EMAIL_ATTACHMENTS`, `inviteEmail`: the brand images and wording of the invitation email                                                                                                              | N [hosted façade]                                                                                                         | yes     |
| `server/managed/asset-validation.mjs`            |           2 (2) | `validateImageUpload`: the pack's artwork passes upload validation                                                                                                                                     | N [validation]                                                                                                            | yes     |
| `server/catalog-core.mjs`                        |           2 (2) | `mergeCatalog`, `patchProblem`                                                                                                                                                                         | K `core("catalog-core")`                                                                                                  | yes     |
| `scripts/curate-pack-catalog.mjs`                |           2 (1) | `packIconFile`: the edition's catalog-icons check resolves curated icon files                                                                                                                          | N [build results] (`packIcons().file`; equivalence to be confirmed when the check is rewritten)                          | no      |
| `scripts/build-managed-engine.mjs`               |           2 (2) | `buildManagedEngine({ outDir })`, then the built engine is imported (the computed imports below)                                                                                                       | K `core("content-engine")` (the builder's acceptance step runs after `atlas build` wrote it)                             | yes     |
| `scripts/acts-measure.mjs`                       |           1 (1) | `loadMeasure`: label and act measurements                                                                                                                                                              | N [harnesses]                                                                                                             | no      |
| `server/managed/catalog-entry-text.mjs`          |           1 (1) | `catalogEntryText`: one entry's text block                                                                                                                                                             | N [hosted catalog façade]                                                                                                 | yes     |
| `server/catalog-hierarchy.mjs`                   |           1 (1) | `catalogRoots`, `validateHierarchy`                                                                                                                                                                    | N [hosted catalog façade]                                                                                                 | yes     |
| `server/managed/design-versions.mjs`             |           1 (1) | `checkDesignPublication`: a design version may be published                                                                                                                                           | N [validation]                                                                                                            | yes     |
| `scripts/layout-quality.mjs`                     |           1 (1) | `openHarness`: the layout quality harness                                                                                                                                                              | N [harnesses]                                                                                                             | no      |
| `../catalog/curation-baseline.json`              |           1 (1) | the pack's own curation baseline, imported as JSON from outside `checks/`                                                                                                                              | R: `JSON.parse(readFileSync(await packFile("catalog/curation-baseline.json")))` (K `packFile`)                          | n/a     |
| `server/managed/curated-generic-catalog.mjs`     |           1 (1) | `curatedGeneric`, `mergeCuratedGeneric`                                                                                                                                                                | N [hosted catalog façade]                                                                                                 | yes     |
| `server/managed/story-look.mjs`                  |           1 (1) | `artworkShape`, `footerCover`                                                                                                                                                                          | K `core("story-look")`                                                                                                    | yes     |
| `server/managed/document-inspection.mjs`         |           1 (1) | `inspectDocument`: deep equality of the inspection                                                                                                                                                     | N [document façade]                                                                                                       | yes     |
| `@milkdown/kit/prose/state`                      |           1 (1) | the editor's ProseMirror state classes, imported dynamically                                                                                                                                           | P, offered through the document Vite façade (same instance as the editor)                                                | yes     |
| `scripts/layout-baseline.mjs`                    |           1 (1) | `flatten`, `loadModules`, `snapshotAll`: layout snapshots                                                                                                                                              | N [harnesses]                                                                                                             | no      |
| `scripts/tests/helpers/links-dom.mjs`            |           1 (1) | `links`, `server`: the link classifier loaded in a JSDOM window                                                                                                                                        | N [rendering, Vite façades]                                                                                               | no      |
| `server/managed/catalog-compatibility.mjs`       |           1 (1) | `createCatalogCompatibility`: release catalog adapters                                                                                                                                                 | N [hosted catalog façade]                                                                                                 | yes     |
| `@xyflow/react`                                  |           1 (1) | `ReactFlowProvider` around a rendered node                                                                                                                                                             | P, as a kit render provider                                                                                               | yes     |
| `server/managed/official-catalog-collection.mjs` |           1 (1) | `officialCollection`, `mergeOfficialCollectionParts`, `mergeOfficialCollectionHierarchy`                                                                                                              | N [hosted catalog façade]                                                                                                 | yes     |
| `server/managed/official-catalog-icons.mjs`      |           1 (1) | `officialGenericIcons`, `replaceGenericIcons`                                                                                                                                                          | N [hosted catalog façade]                                                                                                 | yes     |
| `server/managed/organization.mjs`                |           1 (1) | the whole module: the pack's guidance and wording as the server reads them                                                                                                                             | N [hosted façade]                                                                                                         | yes     |
| `server/managed/story-icons.mjs`                 |           1 (1) | `inlineIcon`: inlined SVG and its diagnostics                                                                                                                                                          | N [story render façade]                                                                                                   | yes     |
| `server/managed/story-html.mjs`                  |           1 (1) | `colourLiteralIn`: no colour literal in the template CSS                                                                                                                                               | N [story render façade]                                                                                                   | yes     |
| `server/managed/story-template-shape.mjs`        |           1 (1) | `isPresentationTemplateManifest`                                                                                                                                                                       | N [story authoring façade]                                                                                                | yes     |
| `scripts/authoring-package.mjs`                  |           1 (1) | `build`, `packBuildOptions`: the authoring package's markers and files                                                                                                                                 | K `authoringPackage()`, which reads this file and is source checkout only today (section 4, builder completeness)        | no      |
| `server/authoring-guidance.mjs`                  |           1 (1) | `renderPackMarkers`: served text rendered with the pack's markers                                                                                                                                      | N [authoring]                                                                                                             | yes     |
| `src/story/slide-source-edit.ts`                 |           1 (1) | `locate`, `setSlotText`, `setBoxGeometry` and others: exact edited slide source                                                                                                                       | N [story operations façade]                                                                                               | yes     |
| `server/managed/document-design.mjs`             |           1 (1) | `validateDocumentDesign`: the starter designs validate                                                                                                                                                 | N [validation]                                                                                                            | yes     |
| `server/managed/source-selection.mjs`            |           1 (1) | `createSourceSelection`                                                                                                                                                                                | N [story authoring façade]                                                                                                | yes     |
| `src/design/story-design-text.mjs`               |           1 (1) | `storyTextFacts`, `rectPlan`, `resetPlan` and others                                                                                                                                                   | N [design editing façade]                                                                                                 | yes     |
| `src/spec/story-ops/scene-ops.ts`                |           1 (1) | `SCENE_OPERATIONS` and the scene operations: exact edited text                                                                                                                                         | N [story operations façade]                                                                                               | yes     |
| `tests/fixtures/story-player/slide-scene.mjs`    |           1 (1) | `PILOT_MAIN_ROUTE`, `RENDERER_CHROME_SELECTOR`, `pilotSlideManifest`                                                                                                                                  | N [fixtures]                                                                                                              | no      |
| `tests/fixtures/story-player/canvas-scenes.mjs`  |           1 (1) | `CANVAS_SCENE_IDS`, `canvasSceneManifest`                                                                                                                                                              | N [fixtures]                                                                                                              | no      |
| `@elabs-ai/components-tokens`                    |           1 (1) | `ThemeProvider` around the story studio                                                                                                                                                                | P, as a kit render provider                                                                                               | yes     |
| `@elabs-ai/components-ui`                        |           1 (1) | `TooltipProvider` around the waiting screen editor                                                                                                                                                     | P, as a kit render provider                                                                                               | yes     |
| `server/managed/story-save-problems.mjs`         |           1 (1) | `unfinishedRefusal`: the save refusal for unfinished stories                                                                                                                                           | N [story authoring façade]                                                                                                | yes     |
| `server/managed/story-resolution.mjs`            |           1 (1) | `resolveWaitingScreen`                                                                                                                                                                                 | N [story authoring façade]                                                                                                | yes     |
| `scripts/register-css-test-loader.mjs`           |           1 (1) | a side-effect import in `template-review-tab.test.mjs` that registers the CSS test loader                                                                                                             | R: drop it; `atlas pack check` and `pnpm test` already run every check with this loader                                 | yes     |
| `scripts/tests/helpers/managed-ui-fixtures.mjs`  |           1 (1) | `managedValidator(name)`: validates a response body against the managed API contract                                                                                                                  | N [validation]                                                                                                            | no      |
| `scripts/tests/helpers/managed-ui-collab-fixtures.mjs` |     1 (1) | `review`, `renderSnapshot`: API response fixtures                                                                                                                                                      | N [fixtures]                                                                                                              | no      |
| `tests/story-template-harness/fixtures.mjs`      |           1 (1) | the whole module: the story template harness fixtures                                                                                                                                                  | N [fixtures]                                                                                                              | no      |

### Computed imports (7 in 4 files)

The guard counts a dynamic `import()` of a built path as one refused import each.

| Check file                         | Line | What it imports                                                         | Disposition                                                                           |
| ---------------------------------- | ---: | ----------------------------------------------------------------------- | ------------------------------------------------------------------------------------- |
| `catalog-use-in.test.mjs`          |   26 | `server/catalog-fs.mjs` (`readAll`): the catalog as the server reads it | N [build results] `catalogRead()`; the file is not in the builder                     |
| `managed-catalog.test.mjs`         |   21 | the content engine it just built into a temporary folder                | K `core("content-engine")`                                                            |
| `managed-release-catalog.test.mjs` |   16 | the same                                                                | K `core("content-engine")`                                                            |
| `template-slide-diff.test.mjs`     |   62 | `server/managed/story-template.mjs` through the repository root         | K `core("story-template")`                                                            |
| `template-slide-diff.test.mjs`     |   65 | `tests/story-template-harness/fixtures.mjs`                             | N [fixtures]                                                                          |
| `template-slide-diff.test.mjs`     |   66 | a file of the pack's own `checks/fixtures/`, through the repository root | R: a relative `import("./fixtures/...")`, which the guard already allows               |
| `template-slide-diff.test.mjs`     |   70 | another file of the pack's own `checks/fixtures/`                       | R: the same                                                                           |

### Totals

| Disposition                         | Imports |
| ----------------------------------- | ------: |
| K (kit 1.0 name, import line only)  |       9 |
| K, but source checkout only today   |       1 |
| R (rewrite in the check, no new name) |     4 |
| P (package the builder carries)     |      20 |
| N (new kit observation)             |     289 |
| X (no runtime left to observe)      |       2 |
| Total                               |     325 |

The 289 N imports by capability (section 4): pack server and Vite façades 112 (the two Vite rows
and the whole plugin row, whose icon and data names land in build results), fixtures 50, story
façades 32, rendering 28, build results 21 (with `catalogRead`), validation 15, hosted façades 8,
design editing 7, hosted catalog façade 6, harnesses 6, document 3, authoring 1. About 17 of the 40 dialect fixture imports become R once
the check reads its own fixtures by relative URL; they are counted under N here because the
split per file comes from a heuristic, not from a reading of each assertion.

## 3. Source-path probes (102 files)

A probe is a string that names a core path and is used at run time: a module loaded through
Vite, a fixture or data file read, or a child process started with core code. The guard does not
see them (it is a static import scan), so a probe fails only when its file is missing. The builder
carries `src/**`, `server/managed/**` and `public/icons/`, so the first group below runs in the
builder today and is a policy gap only; the groups whose files the builder lacks fail at run
time.

| Group (rescan)                                                                                                                                                   | Files | Fails in builder              | Disposition                                                                                                          |
| ---------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----: | ----------------------------- | -------------------------------------------------------------------------------------------------------------------- |
| A `src/` module path given to `ssrLoadModule` or `runnerImport` (about 70 distinct modules: compile and check, dialect, layout, viewer, catalog, story player, studio, story editor, document editor, theme, brand, home) | 69 | no (policy gap)               | N [Vite façades]: the same files the Vite import rows close; the check names a façade, not a path                    |
| B fixture paths (`tests/fixtures/`, `scripts/fixtures/`, `scripts/tests/fixtures/`, `tests/story-template-harness/`, `tests/story-player/`)                      |    36 | yes for core fixtures         | 15 files read only the pack's own copies: R (relative URL); 21 files read core fixtures: N [fixtures]                 |
| C test-only Vite entries `scripts/tests/fixtures/*-entry.ts` and `scripts/tests/helpers/*-entry.ts` (erd, erd layout, lane grid, tree, tree activation, tree starters, marketecture, illustration kind, illustration inline, document designs, document print, story create, template review tab, visual figures) and `fit-cases.mjs` | 16 | yes | N [render surfaces]: move each entry under `test-kit/surfaces/` and publish it as a `testServer().load` name; two of them (`tree-starters-entry`, `marketecture-entry`) already are kit 1.0 names, source checkout only |
| D `server/` modules by path (computed imports, child-process code, `content-engine-entry.ts`, `release-design-files.mjs`, `mcp/*.mjs` guides, the design records migration read as text) | 12 | partly (`server/catalog-fs.mjs`, `server/workspace-fs.mjs`) | K where a kit name exists (`story-template`, `story-source`, `story-look`, `mcp-prompts`, `content-engine`, `catalog-core`); N [hosted façades] for the guides and design files; X for `workspace-fs` |
| E schema files (`schema/arch-diagram.v1.schema.json`, `schema/arch-diagram.v2.schema.json`, `schema/story-template.v1.json`) read and compiled                   |     7 | yes for v2 and story template (the builder copies only v1, the managed API and the pack schema) | N [validation] `schema(name)` and `validator(name)` |
| F child processes started with `--import scripts/register-css-test-loader.mjs --eval <core code>` to observe a module under another `ATLAS_PACK` (neutral versus the edition) |     5 | no, but the evaluated code imports `scripts/tests/helpers/vite-server.mjs`, which it lacks | N [pack server]: `testServer({ id })` gives one server per pack in one process; for plain Node modules cached per process, `runCheckModule(file, { id })` runs a module of the pack's own `checks/` folder in a child process with the kit's loader |
| G core data files under `src/` (`src/style/profiles/*.yaml`, `src/icons/index.json`, CSS)                                                                       |     4 | no                            | N: `coreFile` names (`style-profiles`, `icon-index`) or the Vite façade that reads them                              |
| H core helpers and scripts by path (`scripts/tests/helpers/*`, `scripts/authoring-package.mjs`, `scripts/build-managed.mjs`, `scripts/curate-pack-catalog.mjs`)  |     7 | yes for the helpers and the two scripts outside the builder | same disposition as their import rows in section 2                                              |
| I base release content (`public/icons/...`, `catalog/.folders.yaml`, `catalog/parts/*.yaml`, `catalog/design.yaml`, `workspace/templates/...`)                  |    10 | no                            | K `workspace()`, `coreFile("base-starters")`, `designText()`; N [build results] `packIcons()` and `catalogTexts()` for icon and catalog reads |
| J `mcp/skills/...` (`served-text.test.mjs`)                                                                                                                      |     1 | yes (`mcp/` is not in the builder) | K `coreFile("served-skills")`, made present in the builder (section 4)                                         |
| K catalog references in diagram text (`catalog/generic/...`), not file paths                                                                                    |     3 | no                            | none: data, not a probe                                                                                              |

A file appears in more than one group; the groups do not add up to 102. 28 files probe only
group A, 21 only A and B, 10 only B and 9 only C; the other 34 mix groups.

The acceptance of DG-529 requires "no reads of core source paths", which the static scan cannot
prove. Section 4 proposes a probe scan in `atlas pack check` so the condition is checked, not
reviewed.

## 4. Proposed kit 1.1 surface

### What the kit does today that matters here

- `testServer()` imports Vite from `test-kit/index.mjs`. The CSS test loader adds the pack plugin
  to Vite only for test code (`scripts/tests/`, `tests/`, a pack's `checks/`, inline scripts), and
  `test-kit/` is none of these, so a kit test server has no `virtual:atlas-pack` modules. It works
  for the two published names because they do not import them. The checks' own Vite servers get
  the plugin from the loader or pass `atlasPack(...)` themselves.
- The loader already resolves `virtual:atlas-pack`, `/styles`, `/server`, `/curation` and
  `/design-files` in plain Node for anyone: a check that imports one works at run time and is
  refused only by the guard.
- The builder copies `test-kit/**`, so a file placed under `test-kit/` reaches the builder with no
  `Dockerfile` change, provided its name avoids `.dockerignore`'s exclusions (`**/tests`,
  `**/*.test.*`, `**/__fixtures__`).
- Four kit 1.0 names do not resolve in the builder: `presentation-fixtures`,
  `tree-starters-entry`, `marketecture-entry` (all under `scripts/tests/`), and
  `coreFile("served-skills")` (`mcp/` is not copied). `organizationWords()` and
  `authoringPackage()` read scripts the builder does not carry. The neutral pack's
  `served-text.test.mjs` and `presentation-fixtures.test.mjs` use these, so the neutral checks
  depend on them too.

### Design options

**A. Widen the name-to-path lists.** Add one `CORE_MODULES` or `SERVER_MODULES` name per core
file the checks reach (about 100 names), and copy the source-only files into the builder.

- For: least kit code; each check rewrite is an import-line swap; assertions stay byte for byte.
- Against: it publishes core internals as the contract, which the item rules out ("not publishing
  core internals"). Every later move or rename of one of 100 files is a kit major version or a
  broken name. Nothing groups the names, so review cannot tell what a pack is meant to observe.

**B. High-level observation functions only.** For example `compileDiagram(text, { id })`
returning a fixed result shape, `renderSurface(name, props)`, `validate(kind, value)`.

- For: the smallest and most stable contract; the core is free to change everything behind it.
- Against: the checks inspect deep values (base aliases, whitepaper inserts, editor snippets,
  slide steps, layout snapshots), so the result shapes would end up mirroring internals anyway,
  and each of the 131 files is rewritten to read those shapes. With about 3,380 preserved
  assertions, that rewrite is where an assertion gets weakened unnoticed.

**C. Capability façades plus a few helpers (recommended).** The kit owns a small number of
façade modules under `test-kit/surfaces/`, each re-exporting the exact functions and values the
checks call, grouped by capability. They are published through the existing mechanisms
(`core(name)` for plain Node façades, `testServer().load(name)` for Vite façades), so the API
shape of 1.0 does not change. Where the checks repeat a multi-step recipe (pack-aware Vite
server, DOM rendering, layered fixtures, schema validation, pack build results), the kit offers
one helper instead.

- For: names are capabilities, not files; when the core moves a file, only the façade changes;
  checks keep their calls and assertions and change their import lines; façades and moved
  helpers ship in the builder with `test-kit/**`.
- Against: each re-exported function's signature becomes part of the kit contract under
  `KIT_VERSION`, so the export lists must stay deliberate (a kit test should pin each façade's
  export names). The façades are larger than B's handful of functions.

**Recommendation: C.** It is the only option that keeps the assertions unchanged without making
core file paths the contract. The façade export lists are where the contract is reviewed.

### Packages: re-export through the kit or an allow-list

The checks use `react`, `react-dom`, `jsdom`, `@xyflow/react`, two `@elabs-ai/components-*`
providers, `@milkdown/kit` state classes and `ajv`.

- **Allow-list** (the guard accepts named packages): small change to the guard, but every
  allowed package's API and major version silently becomes part of the pack contract, a
  dependency upgrade can break an edition without the kit's version saying so, and the guard's
  rule ("only the kit") gets an exception list to maintain.
- **Re-export through the kit**: the guard stays as it is, the kit's version covers what a check
  may use, and the kit guarantees the instance (the React that renders a Vite-loaded component
  must be the same React that built its elements).

Recommended: re-export, and only what remains after the rendering and validation helpers. With
`renderMarkup`, `mountDom` and the kit's providers, the checks need from React only
`createElement`, `act` and `useState`; with `validator()`, they need no Ajv; ProseMirror state
comes through the document façade. Vite is not re-exported: the pack server replaces it.

### The surface

Every name below is generic (no edition named). "Moves" means a file now under `scripts/tests/`
or `tests/` that moves under `test-kit/` (the core's own tests then import it from there) or is
copied into the builder; either way nothing stays source-checkout-only.

| Capability               | New names                                                                                                                                                                                                                                                                                                    | Closes                                                                                                                                                    | Source-checkout-only today                                                                                         |
| ------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------ |
| Pack server              | `testServer({ id?, env? })` installs the build's pack plugin for that pack; servers for different packs coexist in one process. `runCheckModule(file, { id })` runs a module of the pack's own `checks/` folder in a child process with the kit's loader and that pack active, returning its standard output | `vite` (41), `vite-server.mjs` (42), `atlasPack` imports (25), probe groups A and F                                                                         | `vite-server.mjs` (replaced, not moved)                                                                            |
| Vite façades             | `testServer().load(name)` for `diagram` (compile, check, dialect, schema builders, aliases, upgrade, layout, viewer manifest and snapshot, legend, node and edge styles, interaction, editor snippets), `catalog-browser`, `story-player`, `story-studio`, `story-operations` (story, scene, slide, section operations, dispatch, slide source edits, outline starter), `document` (editor engine, whitepaper, placeholders, references, front matter, embeds, ProseMirror state), `theme-ui` (app theme, drawing palette, illustration tokens, comment ink, brand logo and mark, wording), `starters-ui`, `links`; the 15 render entries of probe group C as named surfaces | the `src/` loads of the two Vite rows, `story-ops.ts`, `scene-ops.ts`, `slide-source-edit.ts`, `@milkdown/kit/prose/state`, probe groups A, C and G       | the render entries (move)                                                                                          |
| Rendering                | `renderMarkup(element, { providers? })`, `mountDom({ url?, editor? })` returning `{ window, document, render, act, unmount, close }`, kit providers (theme tokens, tooltips, React Flow) applied by default, and `react` (`createElement`, `act`, `useState` of the kit's React)                               | `react` (16), `react-dom/server` (10), `react-dom/client` (5), `jsdom` (6), `@xyflow/react`, both `@elabs-ai/components-*`, `editor-dom.mjs` (3), `story-studio-dom.mjs` (3), `links-dom.mjs` | `editor-dom.mjs`, `story-studio-dom.mjs`, `links-dom.mjs` (replaced)                                               |
| Fixtures                 | `fixturePath(path, { id? })`, `readFixture(path, { id? })`, `fixtureEntries(dir, { id? })` (base layered with the pack's `checks/fixtures/`, as the core helper does today), `fixtureSet(name, { id? })` for `dialect`, `kind-corpus`, `kind-catalog`, `stories`, `story-operations`, `presentations`, and `fixtureModule(name)` for the JavaScript fixture modules (story player embeds and scenes, story template harness, managed UI fixtures) | `dialect-fixtures.mjs` (40), `story-fixtures.mjs` (3), the fixture modules (6), one computed import, probe group B                                        | all core fixtures (move); the layering logic moves from `scripts/tests/helpers/dialect-fixtures.mjs` into the kit |
| Pack build results       | `packIcons({ id? })` returning `{ index, indexText, file(urlPath) }`, `packModule(name, { id? })` for the pack's build modules (`browser`, `styles`, `server`, `curation`, `design-files`, `base-theme-data`), `catalogTexts({ id? })`, `catalogRead({ id? })`, `starterContent({ id? })` returning the staged tree with its files, design content and project files, `releaseIcons({ id? })`, `buildBoundary()` | the plugin's icon and data names (4), `pack-catalog-files.mjs` (6), `build-managed.mjs` (7), `virtual:atlas-pack/curation` (3), `base-theme-data.mjs` (2), `curate-pack-catalog.mjs` (2), the `catalog-fs` computed import, probe group I | `catalogRead` needs `server/catalog-fs.mjs` in the builder                                                         |
| Validation               | `schema(name, { id? })` for `arch-diagram.v1`, `arch-diagram.v2` (as the pack ships it), `story-template.v1`, `stage-contract`, `managed-api`; `validator(name, { id?, strict? })` returning `(value) => ({ valid, errors })` on the kit's Ajv 2020; `validate(kind, value, { id? })` for `theme`, `document-design`, `story`, `waiting-screen`, `image-upload`, `design-publication`, `template-manifest` | `ajv` (8), `theme.mjs` (2), `asset-validation.mjs` (2), `document-design.mjs`, `design-versions.mjs`, `managed-ui-fixtures.mjs`, probe group E              | the v2 and story template schema files (copy into the builder or generate at kit load)                           |
| Hosted Node façades      | `core(name)` for `story-authoring` (waiting screen document, edits and resolution, story validation, save problems, template shape, scoped diagnostics, source selection), `story-render` (renderer CSS, slides, inline icons, colour literals), `design-editing` (design splices, story design text, design files, content theme root), `document-model` (references, inspection), `hosted-catalog` (entry text, curated generic, official collection and icons, compatibility, hierarchy), `hosted` (store errors, invitation email, organization guidance, model import) | the `server/managed/*`, `src/spec/*.mjs`, `src/design/*.mjs`, `src/themes/content-root.mjs`, `server/tables-and-keys-erd.mjs` and `server/catalog-hierarchy.mjs` rows (about 50 imports), `presentation-brand.mjs` (6) | none (all in the builder)                                                                                          |
| Harnesses and authoring  | `layoutHarness({ id? })` exposing the kind baseline, layout baseline, layout quality and act measurement; `authoringPackage()` with `render(text)` (the pack's markers) and a `check()` matching the authoring package command; `organizationWords()` | `kind-baseline.mjs` (3), `layout-baseline.mjs`, `layout-quality.mjs`, `acts-measure.mjs`, `authoring-package.mjs`, `authoring-guidance.mjs`, the `pack-guidance.test.mjs` runtime failure | the four measurement scripts and `server/catalog-fs.mjs` they import, `scripts/authoring-package.mjs`, `scripts/check-organization-words.mjs` (copy into the builder or move) |
| Builder completeness     | no new name: `presentation-fixtures`, `tree-starters-entry`, `marketecture-entry` and `coreFile("served-skills")` resolve in the builder                                                                                                                                                                   | the `presentation-fixtures.test.mjs` runtime failure, probe group J, the neutral pack's own dependence on these names                                       | `scripts/tests/helpers/presentation-fixtures.mjs`, the two entries, `mcp/skills/`                                 |
| Guard                    | `atlas pack check` reports string literals that name a core top-level folder outside the kit (probe scan), first as a warning, then as a refusal once the edition is clean                                                                                                                                 | the "no reads of core source paths" acceptance                                                                                                            | not applicable                                                                                                     |

All additions are new names or new optional arguments, so `KIT_VERSION` becomes 1.1.0. One
behaviour changes: `testServer()` gains the active pack's plugin by default. Modules loaded
through it today do not import the pack's virtual modules, so the neutral checks are not expected
to change, but the delivery must prove it by running them.

## 5. Delivery split

The shared seams are `test-kit/index.mjs` (the export list and `KIT_VERSION`), the kit table in
`docs/organization-pack.md`, `Dockerfile` with `.dockerignore`, and the kit and neutral-pack
proofs in `scripts/tests/atlas-command.test.mjs`. To let builders work in parallel, one short
first deliverable owns those seams; afterwards each capability lives in its own file under
`test-kit/`.

1. **Skeleton (first, alone).** `test-kit/index.mjs` re-exports from one module per capability
   (`server.mjs`, `render.mjs`, `fixtures.mjs`, `build-results.mjs`, `validation.mjs`,
   `harness.mjs`, `surfaces/`), each a stub refusing with `PackTestKitError`; a kit test that
   checks every published name resolves in a builder-shaped tree (only the paths `.dockerignore`
   lets in); the docs table rows marked planned. Touches every shared seam except `Dockerfile`.
2. **Fixtures** (parallel). `test-kit/fixtures.mjs`, `test-kit/fixtures/**` with the moved core
   fixtures, and `scripts/tests/helpers/dialect-fixtures.mjs` reduced to a re-export, plus the
   core tests whose fixture paths move. Disjoint from 3 to 6 unless a core test uses both
   fixtures and a moved render entry; the lead checks that overlap before dispatch.
3. **Pack server and Vite façades** (parallel). `test-kit/server.mjs`, `test-kit/surfaces/*.ts`,
   the 15 render entries moved from `scripts/tests/`, and the core tests that load those entries.
4. **Rendering** (parallel). `test-kit/render.mjs` and its providers. Its own test renders a 1.0
   surface (`kind-chrome`); the integration with 3's façades is proven in 7.
5. **Node façades, build results and validation** (parallel). `test-kit/surfaces/*.mjs`,
   `test-kit/build-results.mjs`, `test-kit/validation.mjs`. The schema files it needs in the
   builder are listed for 6, not copied here.
6. **Builder completeness and harnesses** (parallel, sole owner of `Dockerfile` and
   `.dockerignore`). The measurement scripts with `server/catalog-fs.mjs`, the authoring package
   script and command, the organization words script, `mcp/skills/`, the schema files of 5,
   `test-kit/harness.mjs`, and the probe scan in `scripts/pack-checks.mjs`.
7. **Release and proof (last).** `KIT_VERSION` 1.1.0, the docs table, a builder image whose
   `atlas pack check` runs the neutral pack's checks on the kit alone, release notes, and the
   two open proof gaps the item's owner decision names. The edition's check rewrites happen in
   the edition's repository, against that release; this repository only records the result.

Deliverables 2 to 6 map to the item's milestones: 3, 5 and part of 6 to "compile and
inspection", 3 and 4 to "UI observation", 2 to "portable fixtures", 6 to "builder
completeness", 7 to "released and proven".

## 6. Decisions and open points

- **Two assertions on the retired local mode.** `presentation-template.test.mjs` imports
  `server/workspace-fs.mjs`, which DG-113 removed with the file-based local mode. One test checks
  the local file list never shows the template manifest; the other checks the local shape test
  reads the text, not the file name. The second has a hosted counterpart
  (`isPresentationTemplateManifest` in `server/managed/story-template-shape.mjs`, already
  imported by the same check). The first has none. Both fail in a source checkout of the current
  core as well, so "assertions unchanged" cannot hold for them; the edition has to retire or
  replace them, which is an owner decision.
- **Option C over A and B**, and **re-export over an allow-list** for packages, as argued in
  section 4.
- **Default pack plugin in `testServer()`**: a behaviour change inside a minor version; the
  alternative is an opt-in argument, which keeps 1.0 behaviour exactly but makes every check pass
  it.
- **Probe scan in `atlas pack check`**: without it, "no reads of core source paths" is a review
  rule, not a check.

## Not verified

- The usage column comes from the imported names and their first call sites, not from reading
  every assertion. The split of the dialect fixture imports into own and core fixtures (about 17
  and 23 files) is a heuristic over literal paths.
- `packIconFile` (curation script) and `shippedIconFile` (pack plugin) were assumed to return
  the same file for the paths the edition's catalog-icons check reads; this was not compared.
- No check was run, in a source checkout or in the builder: the builder facts come from
  `Dockerfile`, `.dockerignore` and the edition's recorded interface, not from inspecting the
  image.
