# Atlas verification

Atlas has one runtime, the hosted server (DG-113, owner decision 2026-10-10). The gates are `pnpm check`, the PostgreSQL suites (`node scripts/test-managed-db.mjs`) and the hosted browser proof (`node scripts/tests/managed-e2e-browser.mjs`, CI job `managed-e2e`); every hosted feature has a check there. The browser flows below that start a local Vite server cover the retiring file-based local mode. Since 2026-11-24 (owner decision, DG-113) no script starts that mode and the app shows a sign-in screen saying it was removed instead of opening, so those flows no longer run; later DG-113 slices delete them or port a flow that still matters to the hosted proof.

## Layout review regression

`REVIEW_INPUT_DIR=<exported-copies> UI_EVIDENCE=<output> node tests/layout-review.mjs`
tests six exact YAML snapshots named `architecture.yaml`, `marketecture.yaml`, `process.yaml`,
`sequence.yaml`, `erd.yaml` and `tree.yaml`. It copies the application and snapshots into a
disposable directory, starts its own localhost server, and never opens the original documents
for editing. The snapshots need documentation and a story of at least two steps, as in the
Personal/Test review set.

The matrix covers both organization themes at 1440 and 1024 pixels, all six walkthroughs, actual-size
reading and Fit, automatic documentation clearance, Sequence mode override/restoration,
and Architecture Visual mode. It records screenshots, browser errors, write requests and
unchanged source bytes. `tests/documentation-ui.mjs` additionally covers phone controls and
the exported offline reader. Run tests that create fixtures only in their disposable copy.

For this standalone checkout, use `pnpm check` for the complete local gate. The historical
monorepo commands below require translation; the current refinement runners at the end of
this document use the standalone paths directly.

Atlas is excluded from the monorepo's standard Turbo tasks. A successful repository check does not establish that this app builds or that its browser workflows work.

From the repository root, run these gates sequentially:

```sh
pnpm --filter @elabs-ai/diagram typecheck:local
pnpm --filter @elabs-ai/diagram lint:local
pnpm --filter @elabs-ai/diagram build:local
pnpm brand-ui audit --strict apps/diagram/src
```

Typecheck and build both copy the theme sources. Finish them before starting browser checks; running them together or during browser checks can cause transient filesystem or Vite reload failures.

## Regression checks

Use an isolated checkout with dependencies installed. The browser checks create disposable workspace files; the reference check also temporarily changes a catalog entry and restores it. Run them sequentially against the server belonging to that same checkout. Do not point these checks at a workspace someone is editing.

Start the server from `apps/diagram` in one terminal:

```sh
node scripts/copy-themes.mjs
pnpm exec vite --host 127.0.0.1 --port 5410 --strictPort
```

In another terminal, start at the repository root. The existing Home app supplies Playwright:

```sh
export PLAYWRIGHT_MODULE="$(pnpm --dir apps/home exec node --input-type=module -e "console.log(import.meta.resolve('@playwright/test'))")"
cd apps/diagram
export ATLAS_URL=http://127.0.0.1:5410
export DIAGRAM_URL="$ATLAS_URL"

node --test scripts/tests/reference-regressions.test.mjs
node --test scripts/tests/home-titles.test.mjs
node --test scripts/tests/yaml-context.test.mjs
node --test scripts/tests/visual-core.test.mjs
node --test scripts/tests/visual-layout.test.mjs
node --test scripts/tests/technical-composition.test.mjs
node --test scripts/tests/lens-transition.test.mjs
node --test scripts/tests/visual-completions.test.mjs
node --test scripts/tests/story-completions.test.mjs
node --test scripts/tests/story-dialect.test.mjs
node --test scripts/tests/story-runtime.test.mjs
node --test scripts/tests/story-markdown.test.mjs
node --test scripts/tests/endpoint-metadata.test.mjs
node --test scripts/tests/reference-endpoints.test.mjs
node --test scripts/tests/node-details.test.mjs
node --test scripts/tests/component-resolver.test.mjs
node --test scripts/tests/inline-expansion.test.mjs
node --test scripts/tests/composite-navigation.test.mjs
node --test scripts/tests/composite-ports.test.mjs
node --test scripts/tests/catalog-generic.test.mjs
node --test scripts/tests/live-view-url.test.mjs
node scripts/tests/reference-browser.mjs
for title_form in block anchored aliased flow anchored-multiline; do
  ATLAS_TITLE_FORM="$title_form" node scripts/tests/home-browser.mjs
done
node tests/sidebar-search.mjs
node tests/tab-bar.mjs
node tests/lens-navigation.mjs
node tests/lens-motion.mjs
node tests/lens-roundtrip.mjs
node tests/layout-composition.mjs
node tests/editor-completions.mjs
node tests/visual-authoring.mjs
node tests/diff-editor-lifecycle.mjs
node tests/details-card.mjs
node tests/component-preview.mjs
node tests/component-motion.mjs
node tests/inline-expansion.mjs
node tests/composite-interactions.mjs
node tests/composite-ports.mjs
node tests/story-interactions.mjs
STORY_MOTION=1 node tests/story-interactions.mjs
node tests/story-room.mjs
node tests/story-example.mjs
node tests/live-view-shell.mjs
node scripts/check-view-mode.mjs
node tests/lens-recovery.mjs
node tests/lens-motion.mjs
URL=http://localhost:5621 MAIN_URL=http://localhost:5623 node tests/process-activation.mjs # DG-94 process kind end to end (MAIN_URL: a detached-main server); writes workspace/_proc/, isolated checkout only
URL=http://127.0.0.1:5631 node tests/process-drag.mjs # DG-94 P4c drag a process step within its lane; writes workspace/_pdrag/, isolated checkout only
URL=http://localhost:5641 node tests/erd-activation.mjs # DG-95 ERD kind end to end (view modes, star, viewer parity, export, keyboard, Create); writes workspace/_erd/, isolated checkout only
URL=http://localhost:5643 node tests/tree-activation.mjs # DG-96 tree kind end to end (Create, TB/LR/radial, subtree story, viewer parity, export, keyboard); creates one workspace file, isolated checkout only
```

| Check                 | What it exercises                                                                                                                    |
| --------------------- | ------------------------------------------------------------------------------------------------------------------------------------ |
| Reference Node checks | Migration preserves compiled drawings, catalog appearances and copied stand-ins; invalid CLI inputs do not partially write files.    |
| Reference browser     | Live catalog metadata, inspector controls, subtitle clear/restore, retained keyboard focus and Backspace safety.                     |
| Component resolver    | Reference inheritance, missing and invalid files, bounded cycles/depth, shared dependency discovery and fresh contents across calls. |
| Inline expansion      | Namespaced instances, real inner endpoints, bounded projection, read-only imported content, manual fallback and source preservation. |
| Home Node checks      | YAML title-copy semantics, comments, line endings, template preservation and copy markers.                                           |
| Home browser          | Real template copies, distinct names across navigation surfaces, Retry focus, clipboard fallback and phone layouts.                  |
| Sidebar search        | Matching names and content, visible evidence at nested widths, sequential queries, keyboard access and folder-state restoration.     |
| YAML context          | Scalar replacement, comments, quotes, flow mappings, array values and layout-dependent schema traversal.                             |
| Editor completions    | Real Monaco popup, references, inherited metadata, icon previews, snippets, provider lifecycle and collapsed inner endpoints.        |
| Tab bar               | Tab overflow and selection, responsive visibility, keyboard focus, close confirmation, and sidebar/theme controls.                   |
| View mode             | Personal overrides, external edits, mode changes, mobile canvas, presentation controls and thumbnail readiness.                      |
| Lens navigation       | Fresh loads paint one lens; rapid reversals, mid-transition tab changes, stable tabs, delayed A-B-A reads, Back/Forward and Retry.   |
| Lens interactions     | Shipped diagrams, routing geometry, read-only write/history guards, keyboard drill-down, refit and export.                           |
| Lens motion           | First switch, resize, reversal, retained per-view cameras, persistent controls and reduced motion, with frame measurements.          |

`CATALOG_EVIDENCE` saves real MCP catalog creation/update results, both theme/phone cases and axe scans. These checks create temporary catalog vendor files and verify that SSE refreshes do not reload the page or create duplicate stores.

`DETAILS_EVIDENCE` and `COMPONENT_EVIDENCE` save detail-card and workspace-reference browser results. Detail-card checks cover measured description expansion, safe links, empty overrides, read-only interaction and axe at desktop/phone widths in both themes. Component checks exercise live referenced-file changes, stale navigation guards and actual MCP rejection without partial writes.

`INLINE_EVIDENCE` saves the expanded-template checks in both themes at desktop and phone widths. They use disposable copies, verify original parent/component hashes, and exercise imported-content write guards and the manual-layout fallback. Run them after changing compiler origins or manual-layout interactions.

`STORY_EVIDENCE` saves story playback, keyboard, temporary expansion and camera checks. Run `story-interactions.mjs` once normally for the reduced-motion theme/phone matrix and once with `STORY_MOTION=1` for real camera animation. `story-example.mjs` records the shipped six-step ClickHouse example, verifies flow following and checks unchanged source bytes. `STORY_ROOM_EVIDENCE` saves `story-room.mjs` checks for expanded legends and navigation at 390, 900 and 1440 pixels; this runner needs `PLAYWRIGHT_MODULE` to resolve `@playwright/test`, including its `expect` export. Choose a separate evidence folder for each run. Run navigation and editor regressions after changing the playback lifecycle.

`COMPOSITE_EVIDENCE` saves real expansion and nested inspection checks, including parent text/model/history preservation and child write refusal. `PORT_EVIDENCE` saves exact SVG endpoint comparisons against named handles in both layout directions and themes. Wait for visible, laid-out nodes before measuring geometry; edge routes can appear before staged nodes become visible.

`LIVE_EVIDENCE` saves live-picture construction, invalid/missing recovery, reference refresh and theme/phone checks. The shell companion checks retained dirty text, unload protection, external-change conflicts and cancellation of post-unmount thumbnail work. Run both after changing the shared SSE connection or autosave lifecycle.

`EDITOR_EVIDENCE` saves completion screenshots and results, including story snippets, schema keys and quoted flow-target completion in inline and block lists. `ATLAS_EVIDENCE` saves Home/reference screenshots. `SEARCH_EVIDENCE_DIR`, `VIEW_EVIDENCE` and `LENS_EVIDENCE_DIR` save the respective stream's artifacts. Choose separate output folders. The development routes `#dev/spec-check` and `#dev/lens-check` expose the specification and lens fixtures; fixture counts grow as regressions are added.

Run motion measurements without concurrent builds or other browser suites on the same machine. Record source-ready preparation separately from a switch requested during document loading, and retain the full request-to-settle time for that loading case. A smooth tween does not establish that the first click responds promptly.

Browser checks complement independent review. Inspect affected surfaces at desktop and phone widths in settled light and dark themes, including keyboard focus and disabled states. Keep results tied to the commit tested, and repeat relevant checks after integrating overlapping workstreams.

When a browser check reads a store directly, import the exact module URL loaded by Vite, including its update query, and assert the current document identity first. A bare import after a hot update can create a separate store instance. Await asynchronous predicates explicitly. Both lens renderers can remain mounted during a transition, so scope canvas locators to the intended lens and wait for its actual visible state. Set up saved edits in the technical lens with Edit enabled.

`NAVIGATION_EVIDENCE` saves cold-load screenshots and navigation results. These checks deliberately do not toggle lenses to normalize the initial render. They delay file responses to prove that obsolete reads cannot replace the selected document.

The diff lifecycle check stresses rapid preview closure while a normal YAML editor remains mounted. The local Monaco 0.55.1 patch keeps global hover and markdown services at the standalone service lifetime; it is a repository dependency repair, separate from the published DiffEditor view-model cancellation fix.

## Style profiles and lens integration

Run `node --test scripts/tests/style-profiles.test.mjs` for loader/cascade/config/schema and renderer contract checks. `scripts/tests/dark-canvas-density.test.mjs` checks the style selection errors a save is refused for. With the isolated server running, `DIAGRAM_URL=http://localhost:5444 node tests/style-profiles.mjs` checks actual four-theme paint, read-only switching, mid-morph theme changes and config reload. The browser check temporarily replaces `workspace/atlas.config.yaml` and restores it in `finally`; use only the test checkout. Optional `STYLE_EVIDENCE` saves screenshots and JSON.

## Offline interactive publishing

The normal `build:local` also builds the self-contained viewer template. In an isolated checkout with the server running, use:

```sh
node --test scripts/tests/publish-snapshot.test.mjs scripts/tests/flow-observer.test.mjs
PUBLISH_EVIDENCE=/tmp/atlas-publish DIAGRAM_URL=http://localhost:5442 node tests/publish-viewer.mjs
PUBLISH_EVIDENCE=/tmp/atlas-publish node tests/publish-controls.mjs
```

Install the existing Playwright Chromium, Firefox and WebKit engines before this matrix. The first script downloads actual menu exports, records raw/gzip sizes (budget: 3 MiB gzip), compares fixed-profile paint against the authoring app and opens each file offline at 1440 and 390 pixels. Four diagrams across three engines yield 24 cases. It waits for both canvas and chrome to settle before screenshots. The second script reuses the generated adversarial artifact for six interaction cases and nine tampered-file refusals. Both reject external network attempts and unexpected browser errors.

Architecture notes and metrics, including inherited note nodes and nested referenced content, are excluded; a sequence diagram keeps its notes, which are part of its picture ([dialect v2 §7.9](dialect-v2.md#79-publishing)). Required targets removed by that policy fail export rather than silently changing the story. Public narrative remains. The immutable publishing theme/profile and authored initial technical drawing are retained; transient camera/expansion choices are not. See [DG-43](findings/DG-43.md) for privacy and build boundaries.

The installed React Flow ESM observer patch has eight lifecycle/coalescing regressions. After changing it, also run `tests/lens-navigation.mjs`, `tests/composite-interactions.mjs`, `tests/story-interactions.mjs` and `scripts/check-view-mode.mjs` sequentially against the isolated server. Do not run builds or edit source during these browser checks: Vite reloads invalidate transient-state evidence. This patch is repository-local, not an upstream UMD or release guarantee.

## Shared flow captions

Run `node --test scripts/tests/group-flow-labels.test.mjs` for grouping boundaries and deterministic ownership. With an isolated server running, `DIAGRAM_URL=http://localhost:5455 FLOW_GROUP_EVIDENCE=/tmp/atlas-flow-groups node tests/flow-label-groups.mjs` checks shared captions, independent paths and selection, story highlighting, folding, and editing labels to split and rejoin groups in both directions and themes. Group membership changes re-layout the caption reservations; ordinary word edits retain the existing layout.

## Compound-zone layout

With an isolated server, run `DIAGRAM_URL=http://localhost:5455 ZONE_LAYOUT_EVIDENCE=/tmp/atlas-zone-layout node tests/zone-layout-compaction.mjs`. It checks the customer-landscape template in both themes and directions, sibling-zone compaction, containment, attached endpoints, and stability after folding or re-layout, plus other example diagrams. Compound parents with multiple expanded child zones relax edge straightening so nested headers do not enlarge the parent just to keep a connection straight.

Referenced component previews: `DIAGRAM_URL=http://localhost:5455 COMPONENT_PREVIEW_EVIDENCE=/tmp/atlas-component-preview node tests/component-preview.mjs` checks the live child graph below its description, keyboard access, independent viewport and state, updates without saved thumbnails, and view-mode navigation from parent and cached edit sessions in both themes. After `pnpm build:local`, add `COMPONENT_PREVIEW_EXPORT=1` to verify the downloaded HTML preview and read-only component navigation without network requests.

Component expansion and layout motion: `DIAGRAM_URL=http://localhost:5455 COMPONENT_MOTION_EVIDENCE=/tmp/atlas-component-motion node tests/component-motion.mjs` checks repeated and interrupted expansion/collapse against the original node positions and sizes in both themes, with normal and reduced motion. Inline component disclosure keeps its top-left corner and the camera fixed, grows down and right, and animates nearby displacement and rerouted flows. Browser frames assert the visible anchor and viewport remain unchanged; measurement staging stays covered, including with reduced motion. Collapse restores the original geometry. General relayout still interpolates nodes, zone sizes, routes and viewport together; reduced motion settles immediately. Pure tests in `component-roundtrip.test.mjs` cover both layout directions and `layout-motion.test.mjs` preserves route bends and exact final geometry.

## Read-only UI refinement regression

`DIAGRAM_URL=http://localhost:6181 node tests/ui-refinement.mjs` checks the existing examples
without creating or modifying workspace/catalog fixtures. It covers the organization's Light/Dark
surface hierarchy at phone, tablet and desktop widths, measured story-chip overlap and upward
collision flips, focus/pinning/Escape, automatic and explicit Fit margins around routed paths,
playback, catalog drawers, tables and Settings. `UI_EVIDENCE` changes the default local output
folder `.evidence/ui-refinement`. Run after the build finishes, against the intended local
server. See `docs/findings/2026-10-02-ui-refinement.md` for design boundaries and review images.

## Welcome, tabs, motion and documentation

After the build finishes and source edits stop, run the read-only checks sequentially:

```sh
DIAGRAM_URL=http://localhost:6181 node tests/home-refinement.mjs
DIAGRAM_URL=http://localhost:6181 node tests/home-tabs.mjs
DIAGRAM_URL=http://localhost:6181 node tests/story-motion.mjs
DIAGRAM_URL=http://localhost:6181 node tests/ui-refinement.mjs
```

`node tests/documentation-ui.mjs` starts its own isolated app copy on localhost:5197. It is
the native Brand UI formatting toolbar, shared YAML/Documentation, Editor/Viewer,
external Undo/Redo, exact-text autosave retry, card-reader, three-state title panel and
offline-export proof; it never writes the shared workspace or
catalog. The title panel starts at its summary size: minus reduces it to its title, plus
restores the summary, and the right-hand chevron opens documentation or returns to the
summary. These are temporary view changes and never write YAML. The proof checks keyboard
activation, long titles at phone width, both themes, and the offline viewer.
`DOC_UI_PORT` changes its isolated port and `UI_EVIDENCE` changes the evidence folder.
The runner removes its temporary data afterward. Keep builds and browser suites sequential.
See [the second refinement report](findings/2026-10-02-welcome-motion-documentation.md).
The current interaction is specified in [the documentation workflow report](findings/2026-10-02-documentation-workflow.md).

## The gate

`pnpm gate` checks only what changed against the branch point with main: Prettier and ESLint on the changed files, an incremental typecheck, the UI audit, the planning, hook and instruction checks when their folders changed, and the unit tests that reach a changed file. `pnpm gate --full` is the verify job: `format:check`, `lint:claude`, `planning:check`, `hooks:test` and `check`.

- In a checkout without the history folders (the neutral export, `scripts/export-neutral-snapshot.mjs`), `planning:check` prints "no planning bundle in this checkout: skipped" and passes, `lint:claude` notes each rule scope inside an absent history folder instead of failing it, and the history folders' own unit tests (`scripts/history-checks/`, see docs/organization-pack.md, "Checks") are absent with them.
- Tests that reach the hosted services load the private content engine bundle (`.managed/content-engine.mjs`), which no checkout tracks. Before its unit tests the gate runs a "content engine bundle" step (`scripts/ensure-managed-engine.mjs`); the DB runner (and so `pnpm gate --db` and `--db all`) does the same first, and `pnpm gate --full` runs the step right before `check`. Plain `pnpm check` does not: run the step (`node scripts/ensure-managed-engine.mjs`) first in a fresh worktree. It builds the bundle (`node scripts/build-managed-engine.mjs`, about 15 s) when it is missing or no longer matches its sources, and leaves a current one alone (about 0.2 s). "Matches" is by content: the build records the SHA-256 of every repository module it bundled plus the build script, the pack plugin, `pnpm-lock.yaml`, the pack files and `ATLAS_PACK`, in `node_modules/.cache/atlas-engine/sources.json`. A bundle built another way (`pnpm build:managed`, `pnpm dev:managed`) has no record and is rebuilt once. A failed build ends the run with one line naming the build command.
- A green run stamps the exact working tree in the shared git directory; the same command on the same tree, from any worktree or session, reports the stamp instead of running again.
- `pnpm gate --db` runs the database suites the change reaches. When that is more than half of them, it runs only the suites the change touches directly; the full run on merged main covers the rest. `pnpm gate --db all` runs all of them; `node scripts/test-managed-db.mjs --suite <name>` runs one and `--from <name>` resumes from one. The gate runs every suite past a failure and lists the failed ones. A Docker that does not answer within 60 s ends the run; containers left by dead runs are removed at the next start.
- `pnpm gate --walk` runs the hosted walk. It first waits up to 10 minutes for the machine's load to drop and loads the app's start page once; if either fails it exits 75 ("walk did not start").
- A `--full`, `--db` or `--walk` run that failed is remembered for its exact tree, and the gate refuses the same command on unchanged files; `--force` overrides.
- Whole suites, DB runs and the walk take a machine-wide lock, also when started directly (`pnpm test`, `pnpm check`, the DB runner, the walk script), so parallel sessions queue instead of slowing each other. At most two affected-test runs go at once; the rest wait for a slot. `pnpm gate --status` shows what holds the queue.
- Proof runs (`--full`, `--db all` or more than 8 suites, the walk without `--only`, `pnpm check`, `pnpm test`) exit 2 unless marked `ATLAS_PROOF=1`, and the Bash hook `.claude/hooks/lib/proof-runs.mjs` blocks them.

## Continuous integration

`.github/workflows/ci.yml` runs on every push and pull request. The workflow token is read-only (`permissions: contents: read`), and every third-party action is pinned by full commit SHA with a `# vX.Y.Z` comment. `scripts/tests/ci-workflow.test.mjs` (part of `pnpm test`) parses the file and fails if a gate below disappears, if the default permissions widen, or if an action is not SHA-pinned. It checks `.github/workflows/release.yml` the same way: every action SHA-pinned with a version comment, and an action both workflows use pinned to the same commit in both.

| Job             | What it runs                                                                                                                                                                     |
| --------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `verify`        | `pnpm format:check`, `pnpm lint:claude`, `pnpm planning:check`, `pnpm hooks:test`, `pnpm check` (typecheck, ESLint, Node tests, production build).                               |
| `compat-corpus` | `pnpm compat:corpus`.                                                                                                                                                            |
| `managed-db`    | `pnpm build:managed`, then `node scripts/test-managed-db.mjs`: every PostgreSQL integration suite (contract, migration, authorization) against throwaway postgres:16 containers. |
| `managed-e2e`   | The hosted browser proof (`node scripts/tests/managed-e2e-browser.mjs`); evidence is uploaded for 14 days.                                                                       |

A broken contract, migration or authorization fixture fails `managed-db` (or `verify`); `.github/workflows/release.yml` repeats the database suites before it builds the release image, so such a failure also blocks the release. Remote runs depend on GitHub Actions being available for the account. The CI and Release workflows are disabled since 2026-11-06 (owner decision, billing); until the owner re-enables them, the local proof runs are the only gate.

## Settings, administration and the hosted mode

None of these runs in `pnpm test`; each needs a browser, and the hosted-mode ones need Docker.

| Command                                                                                                                       | What it exercises                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| ----------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `DIAGRAM_URL=http://localhost:5263 node tests/settings-modal.mjs`                                                             | Local-mode Settings against a local dev server (`pnpm exec vite --port 5263 --strictPort`): exactly Personal, MCP connection, Access, Shortcuts and About Atlas, one dialog size on every section, the MCP snippets, theme switching, the command palette and `#settings` entries, the link to the Settings preview, and the phone layout. Writes only the theme to localStorage.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| `ATLAS_URL=http://localhost:5261 ATLAS_EVIDENCE=.evidence/settings node scripts/tests/settings-browser.mjs`                   | Settings in depth against a local dev server (`pnpm exec vite --port 5261 --strictPort`): local mode in both themes and at phone width, and managed mode with `/api/session`, `/api/auth/csrf` and `/api/v1/*` mocked by fixtures validated against the contract (fixed size, one scrolling pane, API keys, Administration flows, Access entries, managed Home). `ONLY=localMode,managedEmployee,…` runs a subset.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| `node scripts/tests/presentation-stack-browser.mjs`                                                                           | The presentation stylesheet stack in Chromium (DG-222): a content-layer rule aimed at the fixed logo leaves its computed style unchanged under a reveal-style `* { font: inherit }` engine reset, while the same rules unlayered restyle it (layering is what protects); the pilot's first three badge icons on the dark and light surfaces, with sampled base and accent stroke pixels matching the manifest's icon roles. Static pages, no dev server; optional `ATLAS_EVIDENCE` saves screenshots and `report.json`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| `ATLAS_THEMED_PORT=5471 node scripts/tests/themed-diagram-browser.mjs`                                                        | A story's theme in Chromium, by hand when a theme's reach changes (in no package script or gate; DG-324): embedded drawings and the published file take the host's theme, standing alone they do not, and the editor's controls over a slide stay shipped. Needs no database and no `pnpm dev`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| `node scripts/tests/presentation-preview-browser.mjs`                                                                         | The template preview in Chromium (DG-222 check 7): the static slide renderer draws every layout of the `corporate` starter manifest with generated sample content on every surface it allows, and every primitive on every surface that can hold primitives, from the generated stylesheet stack. Checks every layout, region, primitive and surface present and visible, slides at 1920 × 1080 with no element outside and no region or box overflowing, the fixed zones at the template contract §4 positions within 2 px, artwork loaded and placed by its `anchor`/`flip` (generated placeholder art until the catalog carries the template artwork), and no console error. Static page, no dev server; saves one screenshot per slide, `preview.html` and `report.json` to `.evidence/playwright/presentation-preview/` (or `ATLAS_EVIDENCE`). The brand template's own page in hosted mode shows the same preview with the design catalog's real artwork (`src/managed/template-preview.tsx`, unit-tested by `scripts/tests/template-preview.test.mjs`); step 21z of the hosted browser proof opens it for the published `corporate` starter and checks every layout and primitive id of its manifest on every surface, the artwork loaded, the fit at 1440 and on a phone, and no console error. |
| `pnpm dev:managed:check` or `node scripts/dev-managed-check.mjs --browser`                                                    | `pnpm dev:managed` itself: interrupted start, SIGTERM, a full run with seeded content, forged sign-ins, proxy limits, CSRF and logout, restarts of a persistent throwaway database and the reset; `--browser` adds a headless Chromium sign-in and hot reload.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| `node scripts/tests/managed-e2e-browser.mjs [--evidence <dir>] [--origin <url>] [--only <step>[,<step>...] \| --from <step>]` | The real hosted mode end to end with nothing mocked: it starts `pnpm dev:managed` with a throwaway database and walks Personal and Shared, Settings, Share and Access, then administration (the four test users, suspension with a refused sign-in, reactivation, granting and removing the Atlas administrator role, forced sign-out with counts, and a folder handover by two administrators after one suspends the folder's owner). Any 5xx answer fails it. Screenshots and `report.json` go to `.evidence/managed-e2e/` by default. Runs in CI on every push and pull request (the `managed-e2e` job: `pnpm build:managed`, Playwright Chromium, evidence uploaded as an artifact for 14 days). Ctrl+C, SIGTERM or SIGHUP still stops the hosted mode and removes the throwaway database before it exits. See [managed-server.md](managed-server.md#administration); [running walk steps alone](#running-walk-steps-alone) covers `--only` and `--from`.                                                                                                                                                                                                                                                                                                                                           |
| `node scripts/tests/managed-e2e-interrupt.mjs [--evidence <dir>] [--only <case,...>]`                                         | Interrupts the end-to-end proof three ways (SIGTERM and SIGHUP while the hosted mode starts, a double Ctrl+C to its process group during the walk) and checks the process table and Docker afterwards: exit code 128 plus the signal, no process group, container or volume of the run left. About half a minute.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| `node scripts/test-managed-db.mjs [--administration-only]`                                                                    | The PostgreSQL suites in a disposable container, including the administration services and the composed, mounted administration server.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |

Run them sequentially and only in a checkout of your own: the hosted-mode scripts create and remove Docker containers and the local ones start dev servers on the given ports.

### Running walk steps alone

The hosted walk is a list of named steps, each named after its function (`explorerWalk`, `historyWalk`, `pageGridWalk`, ...); an unknown name prints the whole list. A step that fails, by a failed check or a thrown error, is reported as that step's failure with screenshots (`failure-<step>-<page>.png`) and an entry under `steps` in `report.json`, and the walk goes on with the next step. At the end it prints `WALK FAILED STEPS: <step>,<step>` and the command that runs only those steps; through the gate, `pnpm gate --walk` prints it as `pnpm gate --walk -- --only <step>,<step>`. A step whose declared need (an earlier step whose data it reads) failed is not run: it prints `SKIP <step>: needs <earlier step>, which failed` and counts as failed.

- `--only <step>[,<step>...]` runs the named steps, in walk order; `--from <step>` runs that step and every later one. A selected step's needs run first, and the walk says so.
- Each step signs in its own people and creates what it reads (the starter content, the Public area, a pending proposal) when no earlier step did.
- Both work on the throwaway database the script starts and against a running `pnpm dev:managed` with `--origin`; through the gate, pass them after `--`: `pnpm gate --walk -- --only explorerWalk`. A selected run is never stamped or remembered as a failed tree; only the full walk is.
- Before merge, a session that changes UI runs the walk steps its change reaches with `--only` (against its own `pnpm dev:managed` with `--origin`, or through the gate). The full walk runs once per batch, on merged main.
- Against a long-lived `--origin` database a few steps still assume a fresh one: `catalogScopeWalk` (runs once per database), `folderPublishWalk` (fixed folder names), `fullTextSearchWalk` (expects exactly one hit) and `editWalk` (counts History entries). Run those on the throwaway database.

### Load test with ten sessions

`pnpm load:managed` (`scripts/load-managed.mjs`, DG-339 for DG-62) runs ten concurrent signed-in sessions against a hosted Atlas on this machine. `pnpm load:managed --ephemeral --json load.json` is the one-command form: it starts its own hosted Atlas with a throwaway PostgreSQL container, state directory and random ports (`pnpm dev:managed --ephemeral`, Docker required), runs against it, and stops it and removes the container afterwards, also when the run fails or is interrupted; nobody's database is written, and the summary records the commit (`commit`) and `server: "ephemeral"`. Otherwise `--origin` names a hosted Atlas that is already running (`pnpm load:managed --origin http://localhost:<port> --minutes 5 --json load.json`); that run writes into that server's database, so never point it at a server someone is using. One of the two is required: the bare `pnpm load:managed` names no server and stops with exit 2, because its old default, the `pnpm dev` port, is the server someone works in. `--ephemeral` and `--origin` cannot be combined. It refuses any origin that is not `localhost`, `127.0.0.1` or `[::1]`: the development sign-in exists only there, and the test never touches a deployment.

- **What each session does.** It signs in through the development sign-in as one of the employees who are not administrators (Bea, Chris and Dana by default, shared round-robin, so one person has several sessions as with several tabs; `--users` changes the list), creates its own folder `E2E load <run> sNN` in its Personal area with two diagrams, and for `--minutes` (3) works through a mix with short pauses (`--think-ms`, mean 400): navigation lists, opening a document (lock, head revision, a conditional re-read), history and revision lists, saves under `If-Match` while holding the draft lock, a race where this session and another session of the same person save the same version of one document at the same moment (exactly one must be accepted, the other refused with 409 or 412; the accepted one is held to the data-loss check like any save), a save on a stale version (must be 409 or 412), compare, a probe of another person's private document, folder or revision (a direct read must be 403 or 404; a view-count batch naming one of its own documents and the other person's must leave the other person's out), and a short read of the change stream when the server has it on (`--stream-seconds`). It reads and writes nothing it did not create, apart from the navigation lists every person sees.
- **Sessions per person.** At most 8 sessions per person: each session reads the change stream, and the server refuses a person's ninth open stream (429 `capacity-exceeded`), which is its limit and not a failure under load. A run asking for more (for example `--sessions 25` over three people) stops with exit 2; add people with `--users`. The race step needs two sessions of one person; with fewer sessions than people it does not run, and otherwise a run in which no race ran fails.
- **Setup is counted, not timed.** The requests that set a session up (its Personal area, its folder, its two diagrams) are recorded under routes starting `setup `. All sessions send them at the same moment, before the measured mix, so they have no latency budget; a server error or an unexpected answer among them still fails the run.
- **What it checks.** Afterwards it reads every document back: no save may be lost (the head is the last successful save, with its exact text, and every saved revision is in the history; a stale save that was accepted counts as loss). No person may see another person's private item by a direct read, in a list or in a stream event. Per route it reports p50, p95 and maximum latency and the count of each status.
- **Exit code.** 1 on a leak, data loss, an unexpected answer (any 5xx included; the stream's 503 `events-disabled` while it is off is expected), a route whose p95 is over `--p95-ms` (1000; the stream's open is not budgeted), a run that saved nothing, met no conflict or ran no race while one was possible, a race that neither save won, or a run that ended early; 2 when it cannot start (no server, sign-in refused, a session's setup failed, more than 8 sessions for one person). A step that throws (an answer that is not JSON, a dropped connection) is recorded under `step <name> (exception)` as an unexpected answer and the session goes on, so the read back, the cleanup and the summary still run. It prints a JSON summary (also written to `--json <file>`) and a table.
- **What the result records (DG-62).** Beside the per-route table, the summary names what the numbers cover, so a result is never read as more than it is: `environment` (this machine, not Azure: platform, CPU count and model, memory, Node version; `image` says it is a source checkout at `commit`, not a release image), `workload` (concurrent sessions and distinct people, never accounts; documents, revisions per document and YAML sizes in bytes) and `budgetStatus` (the 1000 ms p95 is proposed until the owner names the workload sizes it is measured on). An `--ephemeral` run also reads the server's own `request-complete` log lines and reports `serverRoutes`: per server route, the server-side time (p50, p95, maximum) and database statements and database time per request (p95, maximum), so a route whose statements grow under load or with history shows; against `--origin` the server's log is not available and the field says so.
- **Proving the budget check.** `--inject-delay METHOD:/api/path-prefix:ms` makes every measured request with that method and path prefix wait that long inside its timed window, before it is sent; the server is untouched. `pnpm load:managed --ephemeral --sessions 3 --minutes 0.3 --inject-delay GET:/api/v1/personal:1200` must fail with `GET personal: p95 … ms is over 1000 ms` and exit 1, while the same run without the option passes. Such a run proves that the check fails a slow route, not anything about the server: its summary carries `injectedDelay` and it prints that it is not a measurement.
- **Afterwards.** It releases its locks, moves its documents to the trash and deletes its folders, also when an earlier phase failed (after a failed setup it first waits for the other sessions' setups to finish); anything it could not remove is listed under `leftBehind`. `--keep` leaves everything in place. The trash is not emptied: every run leaves its documents (two per session) in each person's Trash, and they accumulate run after run until someone empties it.
- **What it does not prove.** It measures this machine with the local Docker PostgreSQL, whose round trip is far shorter than production's (about 2.2 ms per statement), so its latencies are not Azure sizing. DG-62 keeps the Azure sizing, the isolated test infrastructure and its own thresholds; the statement budgets per route are the DB suite's ([managed-platform-contract.md](managed-platform-contract.md), "Route statement budgets"). Of DG-62's own load scenarios it does not cover the copy, approve and download sessions, connection-pool use under load (an `--ephemeral` run reports statements and database time per request, not the pool), or history pagination under load (the mix reads only the first page of 20; only the read back follows every page). Record the summary of an acceptance run in that day's run log.
