# Retired roadmap items: steps left open or moved nowhere (2026-12-21)

**Verdict: 23 retired roadmap items still hold steps that are neither finished nor accounted
for.** Open steps: 63. Moved lines naming no DG item: 1. Moved lines whose target never names them back: 9. Retiring ticked every open box in the Milestones list
and never looked at boxes in other sections, so these slipped through. From this date retiring
refuses them (owner decision 2026-12-21); the items below retired before the rule and are listed
for the owner to decide where each step lives. No item was edited to produce this list.

## Method

- Read on main `659651d8c` plus the retire-rule change, 2026-12-21, with the planning tool's own
  step rules (`item_steps`, `is_moved_step`, `is_dropped_step` in `.claude/okf/okf.py`).
- A step is any tick box in a retired item's `item.md`, in any section, outside fenced code.
- **open**: not ticked, not worded as a move, and not dropped with a dated owner decision.
- **moved, names no DG item**: worded as a move ("moved to a follow-up item", "moved to DG-NN")
  but no `DG-NN` other than the item itself is named.
- **moved, … never names …**: every `DG-NN` the line names lacks a tick-box line naming this
  item back. DG-123 is the old number of pilot acceptance, kept in another repository: a line
  naming it counts as placed when DG-456 lists the item.
- A moved step whose target names it back is not listed, ticked or open: it has a home.

## Leaks by item

### DG-105: Check for updates and approve updating the local stack from Settings

[item](../../planning/Roadmap/completed/DG-105-check-for-updates-and/item.md)

- line 35, open: Real run: update from one tagged release to the next on Docker Desktop, plus a failed update that leaves the old version running

### DG-106: Git backup configured in Settings with a GitHub token

[item](../../planning/Roadmap/completed/DG-106-git-backup-configured-in/item.md)

- line 31, open: Real run against a private test repository: first backup, unchanged night without a commit, changed diagram with a commit

### DG-124: Live event feed with event-time visibility

[item](../../planning/Roadmap/completed/DG-124-live-event-feed/item.md)

- line 28, open: Migration records the revision and visibility state on each outbox row
- line 29, open: GET /api/v1/events filters by event-time visibility and is mounted, with negative tests for revoked access
- line 30, open: Browser screens refresh from the feed

### DG-143: Used in, owner notifications and reader change marks

[item](../../planning/Roadmap/completed/DG-143-document-change-awareness/item.md)

- line 59, ticked, moved, names no DG item: Owner inbox entries (email and digest settings moved to a follow-up item, owner decision 2026-10-15)

### DG-210: Comment and collaboration notifications

[item](../../planning/Roadmap/completed/DG-210-comment-notifications/item.md)

- line 53, open: Email hand-off to DG-150 (immediate mentions, digest for the rest).

### DG-223: Slide renderer: static renderer with Atlas stepping and the slide scene adapter

[item](../../planning/Roadmap/completed/DG-223-renderer-on-reveal-js/item.md)

- line 29, ticked, moved, DG-291 (retired) never names DG-223: (moved to DG-291 by the 2026-10-31 amendment) Presenter window → notes highlight follows the step; timer runs; second window syncs both ways.

### DG-256: Products area foundation: slot, product kind, hierarchy rules, MCP read

[item](../../planning/Roadmap/completed/DG-256-products-foundation/item.md)

- line 40, ticked, moved, DG-257 (retired) never names DG-256; DG-260 (retired) never names DG-256; DG-251 (retired) never names DG-256: **Superseded by [DG-257](../DG-257-product-page/item.md) (the product reading page, 8188b416); not delivered here.** **Not met; moved to the product p…

### DG-312: Announcement emails to all Atlas users

[item](../../planning/Roadmap/completed/DG-312-announcement-emails/item.md)

- line 43, open: A real announcement and test reach a mailbox from the live server (owner, DG-456 pilot acceptance).

### DG-320: Theme and design seams: schemas, kinds, slots, migrations, routes

[item](../../planning/Roadmap/completed/DG-320-design-theme-seams/item.md)

- line 62, open: A fresh tenant has the Design root and three sections, readable by every signed-in account and writable only by named owners; an administrator grant o…
- line 63, open: Both new schemas validate the fixtures; a theme with an unknown token key, a colour outside `tokens`/extension groups, or `extends` deeper than 2 is r…
- line 64, open: Every stored story template still validates against the widened schema (unit test over the seed and fixtures).
- line 65, open: The generated token table has 241 tokens for each of `org-light` and `org-dark`, and a unit test fails when the CSS and the table disagree.
- line 66, open: Migration checksums of 001 to the last existing migration unchanged; `pnpm gate` and the new DB suite green.
- line 67, open: `pnpm gate` green on the item's tree, plus the DB suites and walk steps named above (`--only`), reported with exact results.

### DG-323: Migrate the template, artwork and document designs onto the corporate theme

[item](../../planning/Roadmap/completed/DG-323-migrate-to-themes/item.md)

- line 26, ticked, moved, DG-328 (retired) never names DG-323: Corporate theme 1.0.0 extracted (owner confirmation moved to DG-328's owner-gated steps, 2026-11-19)
- line 29, ticked, moved, DG-328 (retired) never names DG-323: No-literal scan green; parity screenshots pixel-identical (owner confirmation moved to DG-328's owner-gated steps, 2026-11-19)

### DG-324: Diagrams and illustrations read their theme

[item](../../planning/Roadmap/completed/DG-324-diagrams-illustrations-read-theme/item.md)

- line 60, open: A marketecture diagram and a kit illustration are pixel-identical before and after in light and dark, on the canvas, in a document's Pages view, in th…
- line 61, open: A fixture theme `event` overriding `brand.accent` recolours an embedded diagram's hero and an illustration's accent in a story using `event`, and not …
- line 62, open: Walk steps `illustrationAuthoringWalk`, `illustrationKindWalk`, `documentFiguresWalk` and `visualRoundTripWalk` pass; proposed new step `themedDiagram…
- line 63, open: `pnpm gate` green on the item's tree, plus the DB suites and walk steps named above (`--only`), reported with exact results.

### DG-325: Design area: navigation, overview and read screens

[item](../../planning/Roadmap/completed/DG-325-design-area-screens/item.md)

- line 60, open: Opening a section's first view takes under 1 s on the seeded tenant (measured in the browser test).
- line 61, open: Named browser test: proposed walk step `designAreaWalk` (reader, section owner, administrator, phone).
- line 63, open: Screenshot set in light, dark and a 390 px phone, empty and filled, for every screen this item touches, matching the approved DG-322 prototype referen…
- line 64, open: Design-critic PASS recorded on the exact SHA under review.
- line 65, open: brand-ui reuse audit: `brand-ui audit --strict` clean and a written list showing every control is a brand-ui or existing Atlas component (no hand-roll…
- line 66, open: Accessibility check: the whole flow by keyboard alone with visible focus, Escape cancels, contrast AA for text and 3:1 for controls and focus, colour …
- line 67, open: Every state shown and screenshotted: empty, loading, error, restricted, conflict, read-only.
- line 68, open: Motion uses only `--t-fast`, `--t-base`, `--t-slow` with the brand-ui easings, and reduced motion removes it.
- line 69, open: `pnpm gate` green on the item's tree, plus the DB suites and walk steps named above (`--only`), reported with exact results.

### DG-326: Drafts, review and impact report for themes and designs

[item](../../planning/Roadmap/completed/DG-326-design-review-impact/item.md)

- line 59, open: A package minor proposal lists every following story, document, diagram and illustration count, with samples; approving it changes the live view of a …
- line 60, open: A section owner sees "New draft" only for the package members of that section; the administrator sees it everywhere, for the package and every member …
- line 61, open: Approve is disabled until the impact tab has loaded; a design owner can approve their own proposal afterwards; a reader cannot approve (browser test).
- line 62, open: A package major leaves following content on the old major and lists it (reworded for the theme package, owner 2026-12-06).
- line 63, open: Named browser test: proposed walk step `designReviewWalk`; `reviewWalk` stays green.
- line 65, open: Screenshot set in light, dark and a 390 px phone, empty and filled, for every screen this item touches, matching the approved DG-322 prototype referen…
- line 66, open: Design-critic PASS recorded on the exact SHA under review.
- line 67, open: brand-ui reuse audit: `brand-ui audit --strict` clean and a written list showing every control is a brand-ui or existing Atlas component (no hand-roll…
- line 68, open: Accessibility check: the whole flow by keyboard alone with visible focus, Escape cancels, contrast AA for text and 3:1 for controls and focus, colour …
- line 69, open: Every state shown and screenshotted: empty, loading, error, restricted, conflict, read-only.
- line 70, open: Motion uses only `--t-fast`, `--t-base`, `--t-slow` with the brand-ui easings, and reduced motion removes it.
- line 71, open: `pnpm gate` green on the item's tree, plus the DB suites and walk steps named above (`--only`), reported with exact results.

### DG-328: Visual editor II: document design settings and artwork

[item](../../planning/Roadmap/completed/DG-328-document-design-artwork-editor/item.md)

- line 60, open: Moving cover art changes one line of the draft and reaches documents only after approval (browser test).
- line 61, open: A piece retired in an approved theme version flags the documents naming it.
- line 62, open: A colour edit repaints the sample page in under 100 ms (measured).
- line 63, open: Named browser test: proposed walk step `documentDesignEditorWalk`; `whitepaperWalk` stays green.
- line 65, open: Screenshot set in light, dark and a 390 px phone, empty and filled, for every screen this item touches, matching the approved DG-322 prototype referen…
- line 66, open: Design-critic PASS recorded on the exact SHA under review.
- line 67, open: brand-ui reuse audit: `brand-ui audit --strict` clean and a written list showing every control is a brand-ui or existing Atlas component (no hand-roll…
- line 68, open: Accessibility check: the whole flow by keyboard alone with visible focus, Escape cancels, contrast AA for text and 3:1 for controls and focus, colour …
- line 69, open: Every state shown and screenshotted: empty, loading, error, restricted, conflict, read-only.
- line 70, open: Motion uses only `--t-fast`, `--t-base`, `--t-slow` with the brand-ui easings, and reduced motion removes it.
- line 71, open: `pnpm gate` green on the item's tree, plus the DB suites and walk steps named above (`--only`), reported with exact results.

### DG-329: Design and theme picker, defaults, Properties › Design

[item](../../planning/Roadmap/completed/DG-329-design-picker-defaults/item.md)

- line 59, open: Creating from each starter writes the chosen design's name into the front matter; switching changes one front-matter line in one undo step (browser te…
- line 60, open: A story without `template:` renders with the default and shows the diagnostic; a document without `design:` likewise.
- line 61, open: Properties shows one line with the package version once ("Corporate 2027 · story design Bright · version 1.4 · following latest") and no separate desi…
- line 62, open: Named browser test: proposed walk step `designPickerWalk`; `createTemplateWalk` and DG-228's starter walk step stay green.
- line 64, open: Screenshot set in light, dark and a 390 px phone, empty and filled, for every screen this item touches, matching the approved DG-322 prototype referen…
- line 65, open: Design-critic PASS recorded on the exact SHA under review.
- line 66, open: brand-ui reuse audit: `brand-ui audit --strict` clean and a written list showing every control is a brand-ui or existing Atlas component (no hand-roll…
- line 67, open: Accessibility check: the whole flow by keyboard alone with visible focus, Escape cancels, contrast AA for text and 3:1 for controls and focus, colour …
- line 68, open: Every state shown and screenshotted: empty, loading, error, restricted, conflict, read-only.
- line 69, open: Motion uses only `--t-fast`, `--t-base`, `--t-slow` with the brand-ui easings, and reduced motion removes it.
- line 70, open: `pnpm gate` green on the item's tree, plus the DB suites and walk steps named above (`--only`), reported with exact results.

### DG-355: Open-source split: drop the organization-named receipt columns

[item](../../planning/Roadmap/completed/DG-355-drop-old-receipt-columns/item.md)

- line 23, open: Confirm on production that every serving revision is at schema version 93 or later and reads only the neutral columns

### DG-383: MCP: the story flow without a reconnect, approval prompts a person can read

[item](../../planning/Roadmap/completed/DG-383-mcp-story-in-core-readable-approvals/item.md)

- line 29, open: In a fresh Claude Desktop connection with a fresh key whose Stories group is ticked (no tools_enable and no restart since stories stay opt-in, owner 2…

### DG-425: Heading ids on publication copies

[item](../../planning/Roadmap/completed/DG-425-heading-ids-on-publication/item.md)

- line 24, ticked, moved, DG-434 (retired) never names DG-425: Single-document approvals into Public moved to DG-434 (implementer default 2026-11-22: they need a migration that widens migration 072's approval-inte…

### DG-440: Security follow-ups left by the DG-64 hardening

[item](../../planning/Roadmap/completed/DG-440-security-follow-ups-left/item.md)

- line 24, ticked, moved, DG-441 (retired) never names DG-440: YAML resource bounds (server/managed/safe-yaml.mjs) also guard the story readers, read paths over stored revisions (merge and review overrides) and th…

### DG-480: Search: ranked query and the search answer

[item](../../planning/Roadmap/completed/DG-480-search-ranked-query/item.md)

- line 27, open: Timing: p95 within contract 2 numbers at 20,000 documents

### DG-503: Search: faster permission check for a results page

[item](../../planning/Roadmap/completed/DG-503-search-faster-permission-check/item.md)

- line 27, ticked, moved, DG-480 (retired) never names DG-503; DG-601 (retired) never names DG-503: The permission check's database statements (document id page, closure, prefetch, set) cost at most about 15 ms median together, and the policy page at…

### DG-533: Whiteboard asset kind, source contract and lifecycle

[item](../../planning/Roadmap/completed/DG-533-whiteboard-asset-kind/item.md)

- line 25, ticked, moved, DG-540 (retired) never names DG-533: Find and search by title, tag and authored text; workspace listings show boards; permission-filtered (the asset picker leg moved to DG-540, see the lo…

### DG-601: Search: a one-word search in one transaction at 20 ms

[item](../../planning/Roadmap/completed/DG-601-search-one-word-20ms/item.md)

- line 39, ticked, moved, DG-480 (retired) never names DG-601; DG-624 never names DG-601: A one-word search meets DG-480's 20 ms p95: not met; closed on the 2026-12-20 night run (not quiet, load 3.5 to 3.9): p95 38.2 ms, of which the rest o…

## Mentions a follow-up or a move without naming an item

13 ticked lines name no DG item. Most describe a feature (a story's follow-up document) or a later wish; a few may hide unfinished work.

- DG-162 line 31: Parity in preview, viewer and PDF (charts drawn to SVG for print); more blocks may be added in a follow-up once the owner names them
- DG-261 line 27: Stage moves: drag by owner and co-owners writes `stage` and publishes in one step (self-approved, audited, history entry "Moved to Testing"); others c…
- DG-296 line 26: Create follow-up from the presenter view: draft document with one entry per covered scene (deep link plus the slide or story directive where one exist…
- DG-296 line 28: A hosted walk step presents three scenes and creates the follow-up.
- DG-330 line 26: Rule text: the Working agreement in .claude/CLAUDE.md and .claude/rules/managed-server.md gain one sentence mirroring .claude/rules/one-hosted-ui.md:1…
- DG-330 line 27: Intake: the roadmap item template and /new-roadmap gain a required mcp disposition field (in-item, follow-up DG-NN, or excluded with reason and owner …
- DG-330 line 30: Review and retirement: .claude/agents/wp-reviewer.md and the next-wp implementer and reviewer briefs gain the check MCP disposition honoured, and the …
- DG-364 line 28: Readiness, follow-up, pointer, waiting screen and the audience window keep working (their existing walk steps pass)
- DG-502 line 25: Project updates say when a project moved to Released, from a stored stage change
- DG-555 line 26: Settings cover every library option the form draws from (options left out are listed with their reason in the log; an axis range editor is a follow-up…
- DG-570 line 24: A rejected or withdrawn draft can be moved to Trash; MCP lists match the browser
- DG-596 line 26: **M2b The formula editor with IntelliSense.** `FormulaEditor` (Atlas, beside the module's browser code) on `CodeEditor` of `@elabs-ai/components-edito…
- DG-614 line 25: Callers that draw their own outline footer buttons inside a shell dialog are found by search and moved to the gray plate, or each kept one is recorded…
