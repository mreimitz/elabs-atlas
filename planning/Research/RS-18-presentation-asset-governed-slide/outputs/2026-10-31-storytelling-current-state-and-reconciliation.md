---
type: "Research Output"
title: "Storytelling current-state assessment, gap assessment and reconciliation of the presentation items"
description: "What of the presentation foundation is shipped, partial, planned, superseded or unverified in this checkout on 2026-10-31; the gaps per storytelling journey; and the retain/amend/split/supersede recommendation for every existing item the storytelling plan touches."
tags: ["research", "output", "RS-18", "storytelling", "reconciliation"]
timestamp: "2026-10-31T19:45:00Z"
status: "review"
---

# Storytelling current state, gaps and reconciliation

Status vocabulary: **shipped** (in `main`, covered by tests in this checkout), **partial** (code
exists, a listed capability does not), **planned** (a roadmap item, no code), **superseded**
(a research position the owner has since changed), **unverified** (claimed in a document, not
checked by running anything today). Every path below was checked with `ls` or `grep` on
2026-10-31; line numbers are from that reading. Nothing was run in a browser for this
assessment, so "shipped" here rests on the retirement records of the named items, not on a fresh
walk.

## 1. Shipped foundation (retain)

| Capability | Where | Evidence |
| --- | --- | --- |
| Kinds `presentation` and `presentation-template` in the registry (`references: "none"`, fragments slide/section, flatten `embeds-resolved`) | `server/managed/asset-kinds.mjs` (lines 212–268) | DG-221, DG-222 retired; fixtures under `tests/fixtures/presentations/` and `tests/fixtures/presentation-contract/` |
| Database migration for the kinds | `server/managed/migrations/039-presentation-kinds.sql` | migration present |
| API schema: kind enums, `/api/v1/presentation-contract`, `.potx` import route, template version rules at approval | `schema/managed-api.v1.json` (lines 4761, 5246, 5444) | contract tests of DG-222 |
| Client kind labels | `src/managed/asset-kinds.ts` (lines 94–111) | present |
| Pure compiler, linter, static renderer, stylesheet, icons, preview, template schema, templates, importer, contract services | `server/managed/presentation-*.mjs` (12 modules with `.d.mts`) | `presentation-render.mjs:6`: "No reveal, no script, no measurement" |
| Seeded corporate brand template | `workspace/templates/corporate.presentation-template.yaml` | referenced by the walk (`scripts/tests/managed-e2e-browser.mjs:3721`) |
| `.potx` / `.pptx` importer with bounded package reader | `server/managed/presentation-import.mjs`, `server/managed/ooxml-package.mjs` | route in the schema; no UI |
| MCP refusal for the kind (names the unbuilt `presentation_read` / `presentation_write`) | `server/managed/mcp/errors.mjs` (lines 62–69) | present |
| Diagram walkthrough (`story.steps`) and present mode on diagrams | `docs/dialect-v1.md:301` ("Stories"), `src/story/*`, `src/interaction/presentation-mode.ts`, `src/interaction/presentation-view.tsx` | DG-18 retired; the walk reads the "Diagram presentation" main region (`managed-e2e-browser.mjs:2185`) |
| Flow canvas used by Atlas | `src/compat/flow/*`, `@elabs-ai/components-flow` 6.0.0 (`package.json:47`), `src/panes/canvas-pane.tsx` | in production use |
| Document references and the follow model (live/pinned, approved publications, depth and pin budgets) | `server/managed/document-references.mjs`, `server/managed/document-resolution.mjs` (depth at line 65, 99 pins at line 124) | DG-137 retired |
| Revocation contract G-REVOCATION | `docs/managed-platform-contract.md:145` | owner decisions 2026-10-03/11/20 |
| Inbox part events (republished / withdrawn) | `server/managed/notification-services.mjs:166` `PART_KINDS = ["diagram","component","doc","image"]` | presentations are not a part kind today |
| Comment anchors registry (`element`, `rect`, `story`, `entry`, document anchors) | `server/managed/comment-anchors.mjs` (lines 16–17) | DG-203/208/218 retired |
| Content security policy | `server/managed/http.mjs:9`: `frame-src 'self' https:`, `connect-src 'self'`, no `media-src` (falls back to `default-src 'self'`) | present |
| Per-account browser conveniences | `src/managed/account-storage.ts` (prefix `atlas.managed.`) | present |
| History, compare, exports (browser PDF with export records), restricted placeholders | DG-212–214 retired; `src/managed/figures/embed-placeholder.tsx` | present |

## 2. Partial or planned (the deck items)

| Capability | State | Item |
| --- | --- | --- |
| Creating a presentation in the app or API | **not shipped**: no create path; `asset-kinds.mjs:216` says only `presentation_create` (DG-227) will create one; a presentation opens as Markdown | DG-227, DG-228 |
| Rendering slides on screen (reveal.js 6), presentation page, presenter window, deep links, measured lint L-201..L-203 | **planned**, no reveal.js dependency in `package.json` | DG-223 |
| In-slide embeds (diagram modes, document parts), presentation parts in documents, wizard | **planned** | DG-224 |
| Slide editor (source / split / slides, sorter, slot editing, pickers) | **planned** | DG-225 |
| Server-side PNG/PDF, measured rules, thumbnails | **planned**; browser PDF exists for documents only | DG-226 |
| MCP tools `presentation_*`, `spec_guide kind presentation`, skill | **planned**; refusals exist | DG-227 |
| Starters, template pin and compare, migration report in the UI | **partial**: version rules and `TemplateMigrationReport` ship at approval; no UI | DG-228 |
| Comments on slides, thumbnails in history | **planned** | DG-229 |
| Pilot deck recreated | **planned** | DG-230 |
| Performance budgets | **planned**, no numbers (DG-62) | DG-62 |
| Present mode v2 (presenter window, recording) and PPTX export | **V2**, untouched (DG-32, DG-40) | — |
| "Present mode as cinema" | **archived** (DG-87) | — |

## 3. Superseded positions (historical, kept as records)

- The 2026-10-24 concept's model of a presentation as an ordered slide list is superseded by
  S1, S2 and S19: a story with routes, of which a slide deck is the simplest case. The concept
  output, item drafts PR-1…PR-10 and interview note stay as the record of what was decided then.
- "Presentation parts" (planned by DG-224; no presentation directive ever shipped, and `::story`
  already means a diagram walkthrough) become story parts (`::scene`, `::section`) once the kind
  is renamed (S20); the registry's `fragments: ["slide","section"]` remains the seam.
- The spike's "presenter window opens from the deck menu" (DG-223 milestone) moves to Present
  mode (DG-291): the presenter view must serve every scene type, not slides alone.
- The 2026-10-24 "out" list's offline HTML and guest sharing stay out (S12, S18).

## 4. Unverified

- The hosted walk's coverage of the presentation preview page: the walk imports
  `presentation-preview.mjs` (`managed-e2e-browser.mjs:317`) and seeds the corporate template; which
  step opens the preview was not traced today.
- The revocation window for client caches and event streams: the platform contract says
  "within the eventual agreed window" (`docs/managed-platform-contract.md:103`), so S14's
  "at once" is a product decision without an agreed platform number. RS-26 study 6 must settle
  it before DG-288 can carry a measurable criterion.
- Study documents of 2026-10-31 (walkthrough and studio prototypes under `outputs/*.html`) are
  design evidence, not behaviour evidence: nothing in them has been validated with users.

## 5. Gap assessment per journey

| Journey | Exists today | Missing | Items |
| --- | --- | --- | --- |
| 1 Start a story (scenes, assets, sections, branches) | Governed slide grammar; flow canvas; asset kinds | Story envelope, scene types, sections, connections, routes; a studio | DG-287, DG-293, DG-225 |
| 2 Audience-specific routes with shared content | — | Named routes with a default (S21); route editor; readiness per route | DG-287, DG-293, DG-295 |
| 3 Rehearse, present, interruptions, detail, resume | Diagram present mode (one diagram) | Presenter view across scenes, rehearsal without an audience window, return to actual origin, audience window | DG-289, DG-291 |
| 4 Scene beats, native focus, media | `story.steps` on diagrams; static slide renderer | Adapter contract; slide, diagram, illustration, document, image, demo, video adapters | DG-289, DG-290, DG-223 |
| 5 Independent exploration | — | Opening, map, explanations, endings, phone, accessibility | DG-292 |
| 6 Reusable sections | Follow model, pins, inbox events for four kinds | Linked sections, nesting, inputs, repeated instances, compatibility at approval, impact view | DG-288, DG-294 |
| 7 Readiness and recovery | Restricted placeholders; save conflicts on documents | Per-route readiness; demo and media fallbacks; story save conflicts | DG-295 (with DG-291, DG-293, DG-294 states) |
| 8 Follow-up with live references | Document references grammar | Draft from the tab's history; nothing stored server-side (S16) | DG-296 |
| 9 External AI authoring | MCP server, refusals naming the tools | `story_*` tools, operations on scenes/sections/routes, `spec_guide kind story`, same validation and permissions | DG-227 |

## 6. Reconciliation {#reconciliation}

| Item | Status today | Recommendation | Reason | Dependency effect |
| --- | --- | --- | --- | --- |
| DG-221 registry entry and source grammar | done | **Leave unchanged** | Slide grammar stays the slide-scene grammar | DG-287 builds on it |
| DG-222 brand template asset and manifest | done | **Leave unchanged** | Governance of templates is kind-neutral | DG-287 renames the kind name inside the seeded template by migration |
| DG-223 renderer, page, presenter view | planned | **Amend** | Presenter window and deep links belong to Present mode and the navigation controller; renderer ownership decided by RS-26 study 10 | gains DG-289 (approved, S23) |
| DG-224 embeds and parts | planned | **Amend** (keep in-slide scope) | Full-stage scenes are adapters (DG-290); in-slide embeds stay | gains DG-289 for beats |
| DG-225 editors | planned | **Amend and split** | Slide editor stays; sorter becomes the default-route view in the studio outline; map, routes, sections are DG-293 | DG-293 depends on it |
| DG-226 export and visual gate | planned | **Amend** | PDF of the default route only (S18, P24), static substitutes for native scenes, no restricted leak in thumbnails | after DG-223 |
| DG-227 MCP tools | planned | **Amend** | `story_*` tools over the same compiler; journey 9 | after DG-287 |
| DG-228 kinds, starters, pin | planned | **Amend** | Narrative starters; create flow creates a story | after DG-287 |
| DG-229 comments on slides | planned | **Amend** | Anchors gain scene and connection; stays in the first usable release per P27 (confirmed S24) | after DG-224, DG-226, DG-291–DG-293 |
| DG-230 pilot | planned | **Amend** | Adds the mixed-asset branching pilot through all nine journeys | last |
| DG-18 interactive layer (walkthrough, present) | done | **Leave unchanged** | Reused as beats and as the diagram adapter's engine; must keep working | DG-290 consumes it |
| DG-32 present mode v2, DG-40 PPTX | planned, V2 | **Leave unchanged** | Platform-plan rule: V2 items never in a V1 chain; recording and PPTX stay later | none |
| DG-62 performance budgets | planned | **Leave unchanged** | RS-26 study 8 produces numbers it can adopt | none |
| DG-87 present mode as cinema | archived | **Leave unchanged** | Design ideas may inform DG-291's chrome, nothing is reopened | none |
| DG-123 pilot acceptance | active | **Leave unchanged** | Receives any live-only step of the storytelling items | — |
| DG-137 references, DG-212–214 history | done | **Leave unchanged** | Reused by DG-288, DG-294 | — |
| DG-284, DG-285 premium workspace | planned | **Leave unchanged** | DG-293 adopts their tab/pane contracts when they land; soft dependency, no wait | none |

No existing item is marked done, moved or re-scoped by hand; amendments are sections appended
inside the items, approved by the owner on 2026-10-31 (S23); each item's status line records that
approval. The release scope of 2026-10-26 is untouched: the deck items do not hold the next
release and the storytelling items inherit that.

# Citations

- [Storytelling delivery plan](2026-10-31-storytelling-delivery-plan.md).
- [Traceability matrix](2026-10-31-storytelling-traceability-matrix.md).
- [Decision register](2026-10-31-storytelling-decision-register.md).
- [Owner direction note](../notes/2026-10-31-storytelling-owner-direction.md); [owner interview 2026-10-24](../notes/2026-10-24-owner-interview.md).
- [Item drafts 2026-10-24](2026-10-24-item-drafts.md) (allocation mapping PR-1…PR-10 to DG-221…DG-230).
- [Managed platform contract](../../../../docs/managed-platform-contract.md); [dialect v1 stories](../../../../docs/dialect-v1.md).
- [Current plan](../../../Roadmap/plans/current.md), release scope of 2026-10-26.
- [Platform plan rule](../../../../.claude/rules/platform-plan.md); [one hosted UI rule](../../../../.claude/rules/one-hosted-ui.md).
