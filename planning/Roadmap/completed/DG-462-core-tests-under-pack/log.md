# Core tests pass under an organization pack Update Log

## 2026-12-02

* **Verified on 47b160cf (c1)**: landed as 15b9b4ae and 7124c004 (main 7124c004, 2026-11-30, landing gate and DB managed-catalog-references and managed-mcp green). Proof pack: a throwaway `pack/proof-org/` (a copy of neutral with every theme hue moved, its own greys, organization "Proof Org", product wording, two `decorations.logo` pieces and two `guidance.text` slots), never committed.
  * A1: the touched tests (drawing-palette, diagram-illustration-theme, illustration-authoring-profile, drawing-palette-shipped, document-cover-logo, document-design-look, managed-mcp-coverage-inventory, mcp-tool-reference, story-ops, atlas-command, history check mcp-planned-items) 118 of 118 under `ATLAS_PACK=neutral` and under `ATLAS_PACK=proof-org`; `pack/neutral/checks` under neutral 38 of 39 in a clean worktree, the one failure `presentation-fixtures` needing a built engine (A3).
  * A2, the premise, on 4da0401f (before DG-462) under proof-org: diagram-illustration-theme 1, illustration-authoring-profile 2, drawing-palette-shipped 4, document-cover-logo 5, document-design-look 2 fail; managed-mcp-coverage-inventory with `planning/` moved away 2 fail (0 on 47b160cf); mcp-tool-reference 1 fails once the pack overrides a guidance slot (0 on 47b160cf). This reproduces the premise the 11-30 reviewer could not: their pack left the tokens these tests read unchanged. `scripts/tests/drawing-palette.test.mjs` passes under proof-org before DG-462 too; DG-462 did not change it, its pack-dependence is pinned by `pack/neutral/checks/drawing-palette.test.mjs`.
  * A3: after `pnpm build:managed` (neutral), the same tests 118 of 118 under both packs and `pack/neutral/checks` 40 of 40, `presentation-fixtures` included.
  * A4: `story-studio-browser.mjs` 15 of 15 under neutral (gate 5, changed in review round 2, included).
* **Follow-ups (not this item)**: `.claude/skills/next-wp/scripts/revert-proof.mjs:81` adds the test loader only for files under `scripts/`, so a revert proof of `pack/*/checks/` cannot resolve `@atlas/pack-test-kit`; `src/spec/story-ops/slide-element-ops.ts:376` keeps its own `seededRandomId` beside the shared one `slide-ops.ts` imports.
* **Completion**: Marked done, moved to Roadmap/completed/, documented in DC-09. 5 milestone(s) ticked. (task board waived)

## 2026-11-30

* **Built and reviewed**:
  * M1: the MCP coverage inventory test no longer reads planning/. Its planned-entry assertions moved word for word into the history check `scripts/history-checks/planning/mcp-planned-items.test.mjs`.
  * M2: the six named tests read the active pack's palette, brand and organization name. The moved literals are now pinned by neutral pack checks: `drawingPalette() == THEMES.light`, the storage build with and without the neutral palette, and the organization name "Atlas".
  * M3: `generate-mcp-reference` writes and compares the reference in a child process under the neutral pack.
  * M4 (owner decision 2026-11-30, backup route): a slides-only story's first envelope removes `hidden` and lists those slides, in source order, on a non-default route `rt-backup` titled "Backup". A hidden slide without an id gets a seeded id first. Until the envelope exists, `rt-default` and `rt-backup` are reserved ids. Upstream has no example fixtures with hidden slides; the fork converts its own.
  * M5: managed-catalog-references retries a call refused because its directory evidence expired mid-call, at most 3 times, without widening the 10 s evidence. Its conversion loop runs until no file is left, and each visit must convert at least one. managed-mcp accepts a missing layout summary only when the write took at least the summary budget.
  * Review: M1 to M3 PASS in round 1. The reviewer's two coverage gaps were closed with neutral pack checks. M4 and M5 got FIX in round 1 (guide section over its size ceiling, `rt-backup` id collision giving L-401, a test that passed either way) and PASS in round 2. Revert proof was done for all four new story-ops tests.
* **Checks on the branches**:
  * DB suites `managed-catalog-references` (1 of 1) and `managed-mcp` (30 of 30): exit 0.
  * Affected unit tests: 596 of 596 (story) and 58 of 58 (pack tests, under neutral and a fictional second pack).
  * `story-studio-browser.mjs` 15 of 15 (round 1).
  * tsc, `words:check` and `mcp:reference --check`: 0.
* **Not verified**:
  * The pack tests in a checkout where `.managed/` and `dist/` are built.
  * `pack/neutral/checks/presentation-fixtures.test.mjs`, which needs a built content engine.
  * M5 under real machine load.
  * The studio browser check after round 2.
  * The premise (failing under a second pack before the change) for diagram-illustration-theme, illustration-authoring-profile and document-design-look: the builder's pack showed it, the reviewer's pack did not.

## 2026-11-29

* **Initialization**: Created roadmap item [item.md](item.md).
