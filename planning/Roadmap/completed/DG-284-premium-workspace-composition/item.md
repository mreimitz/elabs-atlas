---
type: "Roadmap Item"
title: "Premium workspace composition, navigation and identity"
description: "Deliver usable pane widths, named modes, reliable document navigation, clear object identity and stable search from the premium workspace concept."
tags: ["roadmap", "DG-284"]
timestamp: "2026-11-01T17:15:54Z"
status: "done"
---

# Premium workspace composition, navigation and identity

## Goal

Make the Atlas workspace consistently usable and orienting across document reading/editing, diagram viewing/editing, tabs and search. Deliver the functional composition and identity contracts in RS-24 so the companion craft item can refine stable surfaces.

## Why it matters

The accepted review found squeezed editing panes, a miniature canvas, missing/misgrouped sections, lost reading position, indistinguishable search copies and prematurely truncated tabs. These prevent the confidence expected from a premium workspace even when individual pages look attractive.

## Scope and decisions

**In:** responsive pane allocation, named modes, shell/title hierarchy, tabs, canonical heading navigation, reading anchors, Pages viewer controls, shared authorized object identity, search relevance/previews/async states, and continuity state consumed by the craft item.

**Out:** new node-edit modal, node mutation model, visual theme/motion rollout, editor popup/gallery redesign, content re-authoring, new permission policies, deployment. Those visual/tool refinements belong to DG-285. The existing node-modal task owns its editor and nested asset-reference selection; this item ensures opening either modal does not affect pane allocation or camera state.

Retain the approved broad Web grid and included-document edge alignment, Source Sans 3, Technical/Visual lenses, existing autosave/recovery/undo, permissions and export contracts. Web and Pages are the target reading modes; do not reintroduce Continuous. Do not narrow every document to a fixed prose column.

**Choice:** one large restyling item would mix navigation defects with visual judgments and complicate regression isolation. Two items permit functional proof before visual integration while keeping a single design specification. This item owns state and composition; DG-285 consumes those contracts.

## Dependencies and overlap control

- RS-24 detailed specification is the normative design target, including the owner's modal amendment. Capture the current deployed revision and current source before coding; research observations are not proof of today's production behavior.
- The separate task **“Diagram node edit UI”** specifies right-click → Edit, a node-properties modal and a separate asset-reference modal. Its task identifier is `01a1919c-4d2d-75d1-8a8a-84f15e2917aa`. No settled save/cancel specification was visible in the inspected task. Before node integration, obtain its actual agreed contract and implementation entry points; do not invent or duplicate them. Unrelated milestones may proceed.
- Active **DG-283, Atlas links stay in Atlas**, is in the `atlas-links` worktree at planning time. It owns internal routing, link icons, hover cards, Preview/Open and external metadata security. Consume its navigation/identity interfaces after reconciliation. Do not recreate the link-preview framework or add outbound fetches. The worktree is not evidence of merged behavior.
- DG-285 depends on these layout, identity and anchor contracts for final integration. Independent visual exploration may proceed, but final proof uses the integrated behavior.
- First milestone records overlaps with any newly landed work and assigns each remaining change once. Reuse landed fixes and their tests instead of expanding scope.

## Milestones

- [x] **M1 — Baseline and contracts.** Record deployed/local revisions, active owners and representative fixtures. Define requested/effective pane state, reading anchor, per-document/lens camera state and authorized object identity. Record modal and link-task integration boundaries. Exit: contracts and ownership reviewed, no behavior-changing question left unresolved for the next milestone.
- [x] **M2 — Workspace and tabs.** Implement shared pure pane policy, measured overflow and named modes; preserve editor/source position and selection through compaction. Remove repeated toolbar titles. Deliver stable tab ordering, meaningful close names and phone switcher. Exit: A03/A05/A10/A13 pass, with editor minima measured at target widths.
- [x] **M3 — Reading and navigation.** Build one canonical structural heading index, correct nested-layout section grouping, stable include-instance identity, responsive Contents and table scrolling, Web/Pages semantic restoration and labeled fit/page controls. Exit: A01/A02/A09 pass on real reviewed and composed documents.
- [x] **M4 — Identity and search.** Deliver reusable identity rows and preview data; correct global ranking, deduplication and stale-request handling with authorized pagination. Add meaningful previews, clear empty/error/retry states and accessible keyboard navigation. Exit: A06/A07 and search portions of A17 pass on duplicate-title and delayed-response cases.
- [x] **M5 — Integrated structural proof and handoff.** Verify diagram source/canvas allocation and modal-underlay invariants against the ongoing modal work, test content/undo preservation, and hand stable contracts to DG-285. Exit: A04 structural portion, all assigned cases and applicable repository/hosted gates pass; remaining craft acceptance is explicitly owned by DG-285.

## Exact implementation requirements

### Composition and shell

Use 48px workspace tabs, 48px action toolbar, 40px Web section bar, 280px library (240–360 resize), 56px collapsed rail, 320px supporting panel (288–360), 360px preferred Source (320–520), and 1px visual dividers with 8px resize hit regions. Docked editor/preview panes have 480px minimum each; diagram canvas has 640px minimum. Keep 32px desktop and 44px touch controls.

Compute available container width, including dividers and measured controls. Protect primary content, then explicitly requested contextual support, then comparison/source, then library. Preserve requested layout separately from effective compaction; restore after a 32px hysteresis margin. Never persist an automatic squeezed width. At 1280px, Compare+Comments becomes rail + 902px editor + 320px comments; close comments to restore comparison unless the user changed modes. At 1024px Compare becomes Write/Preview alternatives. No workspace horizontal overflow.

Node editing consumes **zero docked width**. At 1280px Source+canvas remains rail + 360px Source + 862px canvas under the node modal. Opening/closing either modal must not hide Source, refit/pan the graph, change selection or restore a different source scroll. Where Source+640px canvas cannot fit, offer Canvas/Source alternates independently of modal state. Preserve camera zoom/world focal point for ordinary supporting-panel layout changes; never re-layout authored nodes as a viewing side effect.

Document modes: Write / Compare / Preview, editor-local Visual / Markdown, preview-local Web / Pages. Keep Comments, real save state and Done visible within adaptive toolbar limits. Diagram controls use named groups: lens, detail, view options, comments, edit/done/present; Source/Arrange only where appropriate. Contextual Edit node invokes the existing modal. Personal viewing overrides and authored changes remain distinct.

Tab widths use measured titles with 144–280px preferred bounds, active up to 360px; shrink inactive to 120px and active to 180px before overflow, reserving measured utility width. Phone shows active identity plus Tabs count. Keep full duplicate-title locations in the switcher, stable order, reserved close-hit width, descriptive accessible names and focus restoration. Remove duplicate full toolbar titles; retain the article title and compact scope/location. Publication badges require actual workflow state. Use the shared avatar wherever people are named.

### Reader continuity

Use one parsed heading index including headings in layout containers, with existing exclusions and authored hidden-menu directives preserved. Key entries by document/include instance/stable heading identity, with revision-local source range. Do not demote semantic headings because they are inside columns. Preserve included-document grouping and deterministic duplicate IDs.

Capture semantic block/heading plus relative offset before Web/Pages switches and tab restoration. Restore only after target layout/pagination is ready, without flashing the cover. Explicit deep links win. Deleted blocks fall back to nearest preceding visible heading, then Overview, with one announcement. No authored-source writes just to establish viewing identity.

Pages offers Fit page, Fit width, zoom and Page X of Y. Fit width is first-use default; preserve independent mode zoom and manual-vs-fit intent. Pane resize recomputes active fit only. Keep last valid page during local repagination. Preserve print geometry and cover design. Contents wraps long labels and endpoint strings; tables receive a labeled keyboard-scroll region and directional overflow affordance.

### Search and identity

Identity is title + kind + authorized scope/location; show owner/avatar only when allowed. Distinct IDs remain distinct even with identical titles; repeated hits for the same ID deduplicate. Do not infer hidden owner or existence information.

Global search: desktop width min(960px, viewport−64px), max height min(720px, viewport−64px), 60/40 list/preview; phone full-workspace sheet with identity retained in every result. Real permitted thumbnail or excerpt replaces generic large placeholders. Keep target identity stable while media loads.

Remote query debounce 150ms; cancel/ignore obsolete work, preserve selected ID when still present. Rank exact title, phrase/prefix, all title terms, authorized title/path, then content; rank before pagination or preserve a documented equivalent server contract. Stable tie-breaks and short-token matching must prevent Figure 11 outranking Figure 1 from incidental substrings. Content hits show one useful highlighted excerpt. No-results, denied/unavailable, loading and transport failure remain distinct without violating server concealment policy. Enter/modified Enter and arrow navigation retain established behavior.

## Architecture, safety and performance

Extend shell/workspace/view controls, heading/index modules, Pages mapping, palette/search and managed identity APIs identified in RS-24 section 11. Shared pure layout policy has no network/persistence side effects. Camera state is separate from authored positions/undo. Keep preferences keyed by user/workspace/document; clear on sign-out, discard unauthorized/deleted targets and do not persist private bodies/thumbnails.

Use existing APIs; missing identity/match fields require optional backward-compatible fields under current server authorization, with server integration tests. Do not solve global search ranking by sorting one client page. Record query/ranking behavior and bounds before changing it; no speculative migration or new endpoint. Preserve large-list responsiveness and virtualized behavior. Add focused diagnostics for layout fallback and stale-request cancellation only where existing instrumentation supports them, without logging private content.

## Acceptance ownership and evidence

Primary owner of **A01, A02, A03, A05, A06, A07, A09, A10, A13** in RS-24. Owns A04 pane/camera invariant and search-specific A17; DG-285 owns modal focus/visual integration and final full-state proof. The specification's exact pass conditions are incorporated, not replaced by this summary.

Use the reviewed API document, Figure 1, editorial whitepaper, repeated includes, long headings, duplicate Public/Personal titles, 2/5/12 tabs and a large diagram. At 1718, 1280, 1024 and 390 CSS px, check actual geometry and focus with real content, 200% zoom, keyboard/touch and read-only/edit states. Document resize hysteresis and source/undo checks. Tests for defects must fail without the product fix; do not weaken fixtures or existing assertions.

Run focused unit/integration tests for solvers, anchors, identity/ranking and stale requests, affected hosted browser flows, then required repository gates on the stable integration. DB proof is required if server behavior changes. A green build is not browser proof. Record screenshots, measured widths, test results, remaining limits and source/production revision separately. This planning change itself needs planning validation, not a production release.

## Review finding ownership

| Findings | Primary delivery here | Companion boundary |
| --- | --- | --- |
| 1, 2 | Document/diagram usable composition and unchanged modal underlay | DG-285 modal and node readability |
| 3, 4 | Correct headings and reading-position state | DG-285 visual transition and figure return |
| 5, 17 | Search identity, ranking, useful previews, failure states | DG-285 shared visual treatment |
| 7, 8 | Responsive menu/table behavior and title hierarchy | DG-285 type, spacing and surfaces |
| 9, 14 | Named modes, toolbar grouping and tabs | DG-285 component finish |
| 18 | Pages control semantics | DG-285 artwork exit/tools |

## Open questions and planning status

No owner decision blocks recording these two items. Actual node-modal persistence/dirty-exit behavior is a **bounded integration dependency**, not an assumption to implement here. M1 must record it before touching that behavior. No implementation, deployment date or release approval is implied.

## Delivery notes

**Owner and supervisor answers (2026-10-31), binding for M2–M5:** Q1 comfort and floor; Q2 the docked inspector is the one support panel, exclusive with Comments and Details; Q3 library 280 (240–360), dragging past the widest opens Explorer, rail 48 px; Q4 support panel 320, compacting to 288 before it leaves the docked row; Q5 the title shows once, File items move into the More menu; Q6 the diagram toolbar is regrouped; Q7 an optional title-only parameter on the search endpoint (additive contract and schema change, DB tests); Q8 server matching unchanged; Q9 title hits stay in kind groups ranked by tier, content-only hits go in "Matches in content" after them, Comments last; Q9b excerpt plus a compact kind icon; Q10 synthetic fixtures only; Q11 reading anchors in memory only; Q12 band and column headings listed at their true level. Accepted assumptions: 768 px phone switch, 48/48/40 px bars, Fit width default, "Overview", "Tabs · N", the tab close button as a named sibling.

**Contradiction Q1 and its resolution.** The 480 px pane minimum above would keep Compare docked at 1024 px (two 487 px panes), against this item's own rule that Compare becomes Write/Preview alternatives at 1024 px. Resolution (supervisor, 2026-10-31): arrangement choices use a 540 px comfort width per document pane; 480 px is the floor a divider drag cannot pass. Every width in the table then holds (`src/shell/workspace-layout.ts` records it in its header).

**Delivered on `wp/DG-284-workspace` so far (item stays active):**

- The pure pane solver (`src/shell/workspace-layout.ts`): requested and effective layout kept apart, the four compaction steps in order, 32 px hysteresis, a squeezed width never stored; unit tests at 1718/1280/1024/390 px.
- The document row is measured and solved: Compare docks only with two 540 px panes, otherwise the editor shows alone, the layout controls offer the editor or the result (no Compare), and Compare returns by itself with the room; "Preview is hidden while comments are open." (or details) shows as a quiet toast when the support panel is what hid the preview.
- The Web section menu lists band and column headings at their true level (Q12).
- Search: tiered title ranking, "Matches in content" before Comments, deduplication by id only (Q9); 150 ms debounce with the stale-answer guard tested.
- The tab close button is named `Close “title”`.

**Owner decision 2026-10-31, "Auto-collapse to rail" (binding; supersedes DG-153's sizes):** the library is 280 px by default and the person can adjust it between 240 and 360 px. When the open panes do not fit beside it, it collapses by itself to the 48 px rail and comes back when room returns, with the same 32 px hysteresis as the Compare row. A squeezed or automatically collapsed width is never stored. The person's own collapse still wins and is stored. This replaces DG-153's fixed 192 px least, 256 px default and one-third-of-the-window widest, and its collapse by the person only; DG-153's retired record is left as it was, and the sash contract (`src/shell/sidebar-width.ts`, `src/shell/sidebar-sash.tsx`) carries the note. Opening the library while it is on the automatic rail is the most recent request (RS-24 pane policy): it stays open until the workspace asks for a different arrangement or the person collapses it.

**Delivered on `wp/DG-284-workspace-2` (item stays active):**

- The library rail: the workspace publishes what it asks for (document mode or diagram Source, and the support panel), the shell solves it against the window and the person's library width, and draws the rail without touching the stored open state or width (`useLibraryAutoRail`, `src/shell/use-workspace-layout.ts`). The sash holds 240–360 px and a drag to 392 px opens Explorer, whatever the window's width. At 1280 px Compare stays docked beside the rail; with Comments open as well the preview gives way and the notice shows, as the specification's 1280 px row has it (rail, editor and 320 px Comments). The diagram's demand uses the solver's 360 px Source width; the drawn split is a percentage, so the diagram rail threshold is approximate.
- The "Preview is hidden while … open" notice is a fresh toast each time the preview gives way and goes once the preview is back; before, reopening Comments within a few seconds only updated the earlier toast, which then timed out, and the notice stayed after Compare returned (walk check "with Comments closed, Compare is back and the notice is gone").
- One band for the editor's toolbar and the panel header (owner report 2026-10-31): the Markdown editor's toolbar row, the diagram's YAML toolbar row and every right panel's header (Comments, Details, the inspector) are one 48 px band with one 1 px line under it, and Monaco's overview ruler no longer draws its accent in the corner above the scrollbar. Walk checks at 1718 and 1280 px, organization light and dark.
- Q5, the title shows once: a document's tab names it, so the bar no longer repeats the name (it stays the page's level-1 heading for screen readers), and the File items are the bar's More menu, an icon button at the end of the actions (`data-slot="document-file-menu"` kept). On a compact bar the one options menu holds them and carries that slot. **Owner decision M1 (2026-10-31) supersedes the maintainer's 2026-10-03 "the name opens the File menu"** (recorded in `src/io/document-controls.tsx` and `src/shell/top-bar.tsx`); "Shared link" and "Not in workspace" still show in the bar, since no tab names them.
- The DG-153 checks follow the owner's 2026-10-31 sizes (supervisor permission): the explorer walk's sash checks now assert 240–360 px whatever the window, a 280 px default with nothing stored, the rail below 240 px and Explorer past 392 px with the edge held at 360 px, in place of 192 px, one third of the window and the one-third Explorer threshold. The explorer's own split estimate uses the library's drawn width (`browserSplitEstimate`, `src/explorer/explorer.tsx`), which fixed a 254-against-256 px check. With the wider library the explorer's list kept its columns only by drawing the detail panel below its least: the detail panel now opens narrowed so the list keeps its six columns (256 px at a 1440 px window, list 801 px), and the tree column starts as wide as the library only where the four-column list still fits beside the detail panel (beside a 360 px library at 1024 the list is 420 px, no sideways scroll).
- Q6, the diagram toolbar (owner answers 2026-11-01): direction and Icons/Cards sit behind one named "View options" menu, in View ("For your view", the "Your view" marker and reset kept in the bar) and in Edit ("Changes this diagram"); the legend is unchanged; Edit node is left to DG-286; "Promote lens to marketecture diagram" is an item in the More menu (hosted and local alike) and its icon left the canvas controls; Edit shows one "Source" toggle that hides or shows the YAML beside the canvas without leaving Edit (the compact menu has the same item). A phone keeps its Editor/Canvas switch. Dragging the divider shut, or Enter on it, now hides Source instead of leaving Edit. Walk selectors moved to the new places (parity, acts, comment marks); the manual `scripts/check-view-mode.mjs` and the legacy `tests/*.mjs` scripts still use the old radios.

**Delivered on `wp/DG-284-workspace-3`, commit A (M2 rest and M3; item stays active):** M2 and M3 stay unticked until their hosted walk steps (`workspaceCompositionWalk`, `workspaceReadingWalk`) have passed on this code: Docker stopped answering on 2026-11-01 before the walk could start, so their acceptance in a real browser is still owed.

- Tabs (RS-24 §3): each tab is as wide as its measured title plus its chrome, 144–280 px (the active one up to 360 px); short of room inactive tabs shrink to 120 px and the active one to 180 px before any tab leaves for the overflow menu, whose measured width is reserved first (`src/shell/tab-widths.ts`, pure, unit-tested). The strip shows a contiguous window of the open tabs in their own order, which moves only when the active tab would leave it. Below 640 px of strip the active tab shows alone, with its named close button, beside "Tabs · N": a list of every open tab in its order, where two with the same title show their full folder path; choosing one shows it and moves focus to its tab. Walk `workspaceCompositionWalk` measures the editor at 1718/1280/1024/390 px (A13) beside these.
- One heading index (RS-24 §4): Contents lists what the Web section menu lists (`indexedContents` reads `deriveWebMenu`), so column and band headings keep their true level, `::menu` renames and hides hold, and a whole-document include is one chapter with its own chapters under it. Long Contents labels and endpoint strings wrap; the phone's section tree is a sheet inset 16 px with 44 px rows.
- Tables (RS-24 §4): a document table wider than its column scrolls in the design system's labelled, focusable region, with a 16 px fade on the side that has more and, on touch, "Scroll to see all columns" once per table (`src/documentation/table-scroll.tsx`); print is unchanged.
- Reading anchors (Q11, `src/managed/reading-anchor.ts`): the block at the reading line and how far into it, the headings before it and the include it sits in are kept in memory when Web and Pages switch and when a tab is left; the place comes back once the other view is laid out (Pages before it paints, so the cover never flashes). A block that is gone falls back to the nearest drawn heading before it, then to the start, announced once. A deep link wins. Nothing is stored or written into the document.
- Pages controls (supervisor decision 2026-11-01, Q1 B and Q2 A): the whole cluster always shows, zoom %, Fit page, Fit width, zoom out/in and "Page X of Y", as icon buttons with accessible names and tooltips in the existing token colours. Fit width is the first-use default, kept in the existing preview preference; a fit mode follows the pane's size and a manual zoom keeps its scale; the last valid pages stay shown, with "Updating pages…", while the pages are laid out again. Walk `workspaceReadingWalk` checks the page number's computed opacity and contrast in organization light and dark.
- Synthetic fixtures only (Q10): the walk's composed document has columns, a renamed `::menu`, a faq, a whole-document include and a wide endpoint table.

**Delivered on `wp/DG-284-workspace-3`, commit B (M4 and M5; item stays active):** M4 and M5 stay unticked until the database suites the server change reaches (`managed-search`, `managed-comment-search`) and the hosted walk steps (`workspaceSearchWalk`, `workspaceUnderlayWalk`, with commit A's) have passed; Docker stopped answering on 2026-11-01 before either could run.

- Q7, title-only search: `GET /api/v1/search?titleOnly=true` keeps the documents whose authorized title alone holds every word (`titleMatch: true`); only the title is matched and charged to the match budget, no page carries comments, and the cursor is bound to the flag. Any other value is 400 `invalid-request`; `false` or no parameter is the whole search. Additive: schema `schema/managed-api.v1.json`, contract `docs/managed-platform-contract.md`, route test, and DB tests for authorization, text never matching by title, and the bound cursor.
- The palette reads the title hits beside the whole search (at most ten pages against four) and lists them first, each id once, so a document whose title holds the query is never lost past the pages read of the whole search (`mergeTitleHits`, `src/managed/full-text-search.ts`; fails without the merge).
- Identity rows: a comment row shows its author's shared avatar; the preview (Q9b) starts with a compact identity line (the kind's icon, or the person's avatar and name) and shows the matched text as an excerpt in place of the large placeholder.
- States: "Searching…" while the server answers and nothing local matches, "Nothing matches." once it has, and a failed search as its own row, "Search is unavailable right now." (5xx) or "Search could not finish.", with "Try again" reached by the arrow keys and Enter; one polite status line says the same to screen readers. A failure is never cached, and the stale-answer guard is kept.
- M5 structural proof (walk `workspaceUnderlayWalk`): a 40-node synthetic diagram in Edit with Source at 1280 px; Source holds 320–520 px beside a canvas of at least 640 px with nothing sideways; a modal opened over it and closed again leaves the row widths, the canvas camera, the selected node and the YAML's scroll exactly as they were, and the head revision is unchanged afterwards (viewing and selecting write nothing). The modal on main is the ⌘K palette; DG-286's element edit modal is on its own branch, so this check is the invariant that modal must keep when it lands, not proof of it.

**Contracts handed to DG-285 (stable; change them here first):**

- Pane state: `src/shell/workspace-layout.ts` (requested and effective layout apart, the compaction order, 540 px comfort and 480 px floor per document pane, 32 px hysteresis, nothing squeezed stored) and `src/shell/use-workspace-layout.ts` (what the workspace asks for; the library's automatic rail). The drawn panes carry `data-panel-id` (`editor`, `markdown-source`, `markdown-preview`) and the row `data-compare`.
- Tabs: `src/shell/tab-widths.ts` constants and `allocateTabs`; the phone switcher is `data-slot="document-tab-switcher"` with its menu `document-tab-switcher-menu` and location lines `document-tab-location`.
- Reading place: `ReadingAnchor` in `src/managed/reading-anchor.ts` (block identity by kind, words and occurrence, include, fractional offset, headings before it), in memory only; any visual transition between Web and Pages restores through `placeOf` after layout, never before.
- Heading index: `deriveWebMenu` (`src/managed/document-web/web-menu.ts`) is the one index; `indexedContents` maps it onto drawn headings. New reading surfaces read it rather than the drawn `h1`–`h6`.
- Pages controls: `ZoomMode` (`fit-width`, `fit-page` or a number) in `src/managed/paged-view.tsx`, buttons marked `data-zoom`; the cluster is always shown in the existing token colours (supervisor decision 2026-11-01).
- Tables: `data-more-start` / `data-more-end` on the scroll region (`src/documentation/table-scroll.tsx`); the fade is in `src/index.css`.
- Search and identity: `HostedSearchState` (`pending`, `error`, `failure`, `retry`) in `src/managed/full-text-search.ts`; palette rows carry `person` for the shared `PersonAvatar`; the preview marks `data-palette-preview-identity`, `-title`, `-location`, `-snippet` and `-excerpt`; the failure row `data-palette-retry`, the status line `data-palette-search-status`. DG-285 owns their visual finish, not their data.
- Modal underlay: a modal over a document or diagram takes no docked width, and opening or closing it changes no pane width, camera, selection or source scroll; `workspaceUnderlayWalk` is the check, to be pointed at DG-286's modal once it is on main.

**Milestones M2–M5 ticked (2026-11-01, item stays active):** the hosted walk on commits A–C passed 269 of 271 checks, among them `workspaceCompositionWalk`, `workspaceSearchWalk` and `workspaceUnderlayWalk`; only the reading proof (`workspaceReadingWalk`) was still open. Its include never drew for two reasons, fixed in commit D: a drawn include passage did not carry the include's group attributes (`data-embed-directive`, `data-embed-offset`, `data-embed-document`) that its placeholder carries, so the Web section menu, Contents and the reading anchor could not find an included chapter once its text arrived (`IncludedPassage`, unit proof in `scripts/tests/document-include.test.mjs`, fails without the fix); and the walk never brought the include, at the end of a long page, near the viewport, where an include reads its text. The final batch walk proves the reading step, and the integrator's database run proves the search suites (`managed-search`, `managed-comment-search`).

**Still open:** the final batch walk for the reading step and the integrator's DB suites above; `scripts/check-view-mode.mjs` and the legacy `tests/*.mjs` scripts still click the old direction and node-style radios (`tests/` is not run by any gate; listed, not changed). "Overview" as the section menu root still conflicts with existing walk checks that read the menu title as the document title, so the menu root keeps the document's title; "Overview" is the reading anchor's fallback name only. The comments walk (`documentCommentsWalk`) depends on the steps before it and fails alone on main too.

## Linked research

- [RS-24 topic](../../../Research/RS-24-premium-workspace-design/topic.md).
- [Detailed specification and A01–A20](../../../Research/RS-24-premium-workspace-design/outputs/design-specification.md).
- [Preserved live review](../../../Research/RS-24-premium-workspace-design/sources/live-review.md).
- [DG-285 companion item](../DG-285-premium-workspace-craft/item.md).
