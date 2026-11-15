# Brand template asset, manifest, class vocabulary and `.potx` importer Update Log

## 2026-10-25

* **Landed on main (next-wp run 2026-10-24-4)**: one squash commit `4d5c9d66` on local main (not pushed), after `pnpm gate --full` was green on the merged tree `e5cdd830` (main `ca93d49e` merged in; conflicts kept both sides: the page wrapper with main's Details panel plus the template preview flag, and walk step 21y2 before 21z). Step 6, the owner's screenshot review of the `corporate` template, moved to DG-123; step 5's master was usable, so nothing else moved.

* **Integration branch proven (next-wp run 2026-10-24-4)**: `wp/DG-222-int` merged main twice (`93fb8ccd`, then `1a4c5834` with DG-204/206/214). The conflicts kept both sides: route index (`lockRoutes` beside the template import and contract routes) and the approve description in the shared API schema (main's draft-lock refusal, then DG-222-D's template version rules). Final proof on `bb50fc58`: `pnpm gate --full` green in 330 s (run with `--force` after a shared Vite dependency-cache race, `ENOTEMPTY rmdir node_modules/.vite/deps`, crashed one test file before it ran); `hooks:test` green from the primary checkout. `pnpm gate --db` (the 78 suites the change touches directly) left three red, none from DG-222: `hosted-catalog-routes:754` fails identically on clean main `93fb8ccd`; `managed-listing-cost:914` fails on main because migration 042 added `revisions.revision_kind` while `REVISION_COLUMNS` in `server/managed/repositories/read-models.mjs` (identical to main) lacks it; `managed-store` passed 22/22 alone (the gate's run met an already-migrated database). After the second merge `managed-template-publication`, `managed-template-import` and `managed-proposal-routes` passed alone. The full DB run and the hosted walk run once on merged main (orchestrator session).

* **DG-222-E2 merged to integration (next-wp run 2026-10-24-4)**: `3d89990c`..`d7b5ab5a` on `wp/DG-222-int`; the round-1 reviewer passed it. Its `pnpm gate` exited 1, failing only on the swimlane F3 wall-clock test. What landed:
  - The template asset's own page (`#m/doc/<id>`) now shows the template preview: every layout on every allowed surface and every primitive, with the real design-catalog artwork. It is drawn on the client inside a sandboxed frame (`allow-same-origin` without scripts, plus the slide's own CSP).
  - Hosted walk step 21z checks every layout and primitive id taken from the published manifest (22 slides and 42 placements), the artwork loads and fit at 1440 and 390 px, with no console error or 5xx. It passed when run alone on a dev server.
  - A bug fix found by the walk step: a template's page asked the references and visit routes, which answer 404 for a kind with no references. Proven by a fail-without-fix test.
  - Every E1 carry-over closed:
    - the structural classes are documented and kept apart from the issued ones;
    - the artwork test can fail;
    - the type scale and part order stay as documented engine defaults, because the manifest carries neither;
    - `design/<slug>` is proven against the real catalog.

  Non-blocking findings for DG-223:
  - The page decides which routes to ask by listing kinds; it should read the kind registry's `references` value, because `presentation` also has none and its page would hit the same two 404s.
  - Two checks in `template-preview.test.mjs` read source text instead of behaviour; a pure visit-input helper would make them behavioural.
  - No browser test measures the preview page size (the test comment no longer claims one does, `6b0f8108`).

* **DG-222-C, D, F and G merged to integration (next-wp run 2026-10-24-4)**: `wp/DG-222-int` fast-forwarded to `ad28f79a`.
  - **C** (importer, `fbbc69c2`; reviewer PASS) adds three things:
    - `.potx`/`.pptx` import into a draft template, through an authenticated endpoint;
    - master artwork in the catalog's design section (15 `slide-*` pieces);
    - a "not imported" list for the brand team.
  - **Lead check on the handed-over pilot deck** (read in place, not copied):
    - contrail, logo, footnote and page number land within 2 px of contract §4/§5;
    - "not imported" names Group 19 as quote marks;
    - 0 diagnostics.

    Deck differences C reported: the divider title sits at x=960, the appendix artwork is anchored left, the agenda band is a plain rectangle, and the deck has no confidentiality zone.
  - **D, built by two implementers** (`f2127ad8`..`3c196796`; reviewer PASS, gate exit 1 only on two wall-clock timing flakes) does the following:
    - inspection validates a template against its schema;
    - a presentation compiles against the template's latest publication or its pin, and stores the new stages and L-codes;
    - approval enforces the version rules. A narrowing change released as minor, a version that is not greater, a taken name or a rename is refused with 422 `validation-failed`;
    - a major publication returns a migration report;
    - `GET /api/v1/presentation-contract` serves the derived contract;
    - MCP still refuses template writes.

    D also fixed a bug: saving any shared template ran the Image link check, so no second version could ever be proposed. The manifest is now `workspace/templates/corporate.presentation-template.yaml`.
  - **F** (`dcef265d`..`39186ce6`; reviewer FIX for one inconclusive test, then a small fix verified by the lead, after which all 4 tests were proven) adds three things:
    - the starter seed publishes `corporate` as `presentation-template` 1.0.0;
    - re-seeding is idempotent;
    - the retiring local file list skips the manifest.

    Merged together with D, so the seed never meets the renamed manifest without knowing its kind.
  - **G** (`f8c322c8`, `ad28f79a`; small, verified by the lead) adds a plain tick (`org-generic/checkmark`) and X (`org-generic/close`), drawn for Atlas in the set's line style (owner decision 2026-10-25), so the pilot deck publishes as written:
    - the pilot now compiles with zero L-105 against the real icon index;
    - the official-icon check still counts exactly 549 by provenance and names the two own drawings.
  - Carried to DG-222-H (tests only):
    - a machine-provable import in `managed-asset-kinds.test.mjs`;
    - a DB step for the rename refusal;
    - a DB step for presentation saves against the latest and pinned versions.

    Later hardening, not in this item: the template resolver scans up to 2000 publications per save, which could be filtered by name in SQL; the streamed over-cap body on the import route is not exercised.

* **DG-222-E1 merged to integration (next-wp run 2026-10-24-4)**: `2bbf6ef6` on `wp/DG-222-int`; the round-1 reviewer passed it. Its `pnpm gate` exited 1, failing only on the swimlane F3 wall-clock test (a known load flake; the branch changes nothing under `src/`). What landed:
  - a client-safe static slide renderer (`server/managed/presentation-render.mjs`), with `annotate` and `embed` hooks that DG-223 reuses for reveal.js;
  - a deterministic template preview builder: 50 slides, covering every layout on every allowed surface and every primitive on dark and light;
  - 12 unit tests, backed by 11 reviewer mutations, all caught;
  - a Chromium test that checks the fixed zones against contract §4 within 2 px.

  The route, UI entry and walk step follow as DG-222-E2. Non-blocking carry-overs:
  - structural classes (`pr-slide`, `pr-fixed-*`) sit outside the issued vocabulary;
  - the "every slide has artwork" test cannot fail;
  - region type scale and primitive part order are hard-coded by name, not taken from the manifest;
  - the info, success and warning callout tones all render as accent;
  - the preview used placeholder artwork until DG-222-C lands.
* **Completion**: Marked done, moved to Roadmap/completed/, documented in DC-01, DC-08. 7 milestone(s) ticked. (task board waived)

## 2026-10-24

* **Initialization**: Created roadmap item [item.md](item.md).

* **Owner decision (next-wp run 2026-10-24-2)**: the pilot deck's real text wins over the template contract's budgets: card title 48, comparison left/right 32, comparison highlight 72. Tones and quote surfaces use role names (`accent`, `accent-2`, `dark`); muted ink on the dark surface is allowed at computed contrast ≥ 4.5:1; accent ink on the dark surface is allowed (key phrase). The template contract carries the amendment; DG-222's `corporate` manifest uses the same values.

* **Hardened and started (next-wp run 2026-10-24-4)**: the orchestrator added "Hardened checks" to the item (storage as one YAML document with inline parts, exact version rules, derived-contract equality with the test contract, browser proofs for layers and icons, importer bounds, preview page owning the static slide renderer). Owner decision: the `corporate` template's artwork is the real master artwork, extracted from the handed-over deck by the importer and stored in the catalog's design section. A template write tool over MCP stays with DG-227; MCP keeps refusing template writes. The RS-18 MCP contract now names the kind `presentation-template`.

* **DG-222-A merged to integration (next-wp run 2026-10-24-4)**: `310063a8` on `wp/DG-222-int`, after 2 fix rounds; the round-3 reviewer passed it (its `pnpm gate`: exit 0, 270 s). What landed:
  - the template manifest schema (`schema/presentation-template.v1.json`) and a client-safe module that parses, validates and derives the compiler contract;
  - the derived contract deep-equals `tests/fixtures/presentation-contract/corporate.mjs`, and the fixture runner gives exactly `expected.json`;
  - semver publication rules: removing or narrowing anything needs a major release. An independent disable-one-rule sweep caught 115 of 115 rules;
  - the class vocabulary inside `@layer content`;
  - the `corporate` 1.0.0 manifest (`workspace/templates/corporate.presentation-template.yml`).

  Known local-mode gap: the retiring local file tree still lists the manifest as a diagram. The hosted seed reads only `.yaml`. DG-222-D picks the final file name; DG-113 removes local mode.

  Non-blocking test gaps from the round-3 review, handed to DG-222-B:
  - the agreement walk never really drops root-level required keys;
  - no test sets a lower bound where there was none;
  - no test sets or clears a layout's main region;
  - no test adds or removes a part alone.

* **DG-222-B merged to integration (next-wp run 2026-10-24-4)**: `07387f79` on `wp/DG-222-int`, after 1 fix round. Round 1 asked for colour literals and the icon set id to be derived from the manifest and fixture, and for a guard against CSS that escapes its layer. The fix was small and the lead verified it (owner speed-up, 2026-10-25), then removed one company-named comment. What landed:
  - the layered stylesheet stack (`@layer engine, tokens, base, content, layouts, fixed`) with a containment check (`server/managed/presentation-stylesheet.mjs`);
  - an allowlist icon sanitiser that inlines and recolours icons through `--pr-icon-base` / `--pr-icon-accent` (`server/managed/presentation-icons.mjs`);
  - a Chromium proof of layer order and icon recolouring (`scripts/tests/presentation-stack-browser.mjs`).
