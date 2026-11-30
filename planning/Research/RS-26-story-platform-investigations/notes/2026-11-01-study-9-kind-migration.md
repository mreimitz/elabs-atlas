---
type: "Research Note"
title: "RS-26 study 9: migration of the presentation kinds to story and story-template"
description: "Dry run of the rename on a throwaway copy of the tree and a fresh database: which migration, which files, which refusal texts, what the typecheck and the unit and database suites say, which couplings a pattern rename misses, which words must not be renamed, and the decision sentence for DG-287 (rename in place by one new migration, no alias)."
tags: ["research", "RS-26", "spike", "evidence"]
timestamp: "2026-11-24T12:00:00Z"
status: "final"
---

# RS-26 study 9: migration of the presentation kinds to story and story-template

**Question** (study plan, study 9): how do `presentation` and `presentation-template` become
`story` and `story-template` (owner decisions S19, S20) across the migration, the kind
registry, the API schema, the client labels, the MCP refusals, the seeded corporate template
and the fixtures, without losing DG-221/DG-222 behaviour?

**Compared**: (a) rename in place by one new migration, everything else in the same commit, no
alias; (b) add the story kinds beside the presentation kinds and retire the old ones later;
(c) keep the stored kind and change labels only.

## Set-up

- **Machine**: Apple M4 Max, 64 GB, macOS 26.7, Node v22.22.0, Docker Desktop PostgreSQL
  (the managed DB runner's own container per suite).
- **Dataset**: a throwaway copy of the tree at base `c500d79f` (main's migrations end at 058),
  in the session scratchpad, never in the repository; a fresh database per suite with the
  seeded starter content (the corporate brand template is the only content of the two kinds).
- **Spike scripts** (git-ignored, `.local/review/story/study-9/`): `rename.py` (narrow pattern rules
  plus file renames, writes `report.json`), `fixup.py` (refusal texts), `fixup2.py` (kind-keyed
  maps), `rootrefs.py` (root-level files that name the kind).
- **Migration under test**: `059-story-kinds.sql` in the copy only. The real number is assigned
  when DG-287 is built (supervisor decision, 2026-11-01): DG-259 owns 059, so the story
  migration takes the next free number after main's last one, 060 if nothing else lands first.

## What the migration has to do

The migrator refuses gaps and checks checksums, and `SUPPORTED_SCHEMA_VERSION` must equal the
last migration, so the rename is exactly one new file plus that constant. Inside one
transaction, under `SHARE ROW EXCLUSIVE` locks:

1. Drop and re-add six kind CHECK constraints: `documents.kind`,
   `proposal_display_metadata.submitted_kind`, `publication_display_metadata.kind`,
   `revision_dependencies.kind`, `publication_dependencies.kind`, `reference_edges.kind` (the
   last three carry the product pin kind `presentation` that migration 057 added).
2. Turn off `guard_document_identity` (a document's kind is identity) and the
   `immutable_record` triggers on the dependency and display-metadata tables for this
   transaction only, as migrations 031 and 042 do, and turn them on again before commit.
3. Update the rows: `presentation` becomes `story`, `presentation-template` becomes
   `story-template`, the dependency pin kind `presentation` becomes `story`;
   `reference_edges` is derived and updated directly; audit and event outbox rows stay as
   written (history).
4. Replace the two functions and the two constraint triggers that list kinds literally
   (`check_dependency_source`, `reference_edges_of`, `refresh_reference_edges` on both
   dependency tables).

## Files the rename touches

| Group | Count | Notes |
| --- | --- | --- |
| Files renamed | 41 | 24 in `server/managed/` (the `presentation-*.mjs` pure modules and their `.d.mts`, `repositories/presentation-templates.mjs`, `routes/presentation-contracts.mjs`), 13 test files and helpers in `scripts/tests/`, 2 scripts (`import-presentation-artwork.mjs`, `presentation-pilot-tree.mjs`), `schema/presentation-template.v1.json`, `workspace/templates/corporate.story-template.yaml` |
| Files edited | 98 (404 line edits) | 39 in `server/managed/`, 28 in `scripts/tests/`, 13 in `src/managed/`, 6 in `scripts/integration/`, the rest in `src/links/`, `src/home/`, `src/shell/`, `src/state/`, `server/workspace-fs.mjs`, `scripts/build-schema.mjs`, both schemas |
| Kind-keyed maps the line rules miss | 7 | 4 found by the typecheck (typed `Record<DocumentKind>`: `publish-to-public.tsx`, `managed-editing.ts`, `authoring/items.ts`, `reference-picker/model.ts`); 3 found only by a test or a reader (`choose-preview.tsx`, `profile-checks.mjs`, a test map) |
| Root files | 1 | `package.json` names the generated schema path |
| Fixtures | 0 | nothing under `tests/fixtures/presentations/` or `tests/fixtures/presentation-contract/` names the stored kind; their front matter says `kind: customer-pitch` (34 times) and `pilot-tree.json`'s `"type": "presentation"` is the compiled tree root, a homonym |
| Applied migrations | 0 | 039 and its test keep their names (immutable) |

**Refusal messages, one per tool family** (`server/managed/mcp/errors.mjs`,
`server/managed/mcp/tools.mjs`): the pattern rules leave three texts saying
"a presentation (kind \"story\")", which `fixup.py` rewrites to:

- read or write a story through a diagram or document tool: "This is a story (kind \"story\"),
  not a diagram or a Markdown document: read it with story_read and change it with story_write."
- the explanation line: "A story (kind \"story\") is Markdown slides and scenes on a brand
  template; story_read reads it and story_write changes it, …"
- brand template: "This is a story template (kind \"story-template\") …" and "A story template
  (kind \"story-template\") is the brand template stories render with …"
- the tool description list in `tools.mjs`: "a story (kind \"story\"), a story template
  (kind \"story-template\")".

## Results

| Check | Result on the renamed copy |
| --- | --- |
| Typecheck (`tsc --noEmit`) | exit 0, after the 4 typed maps |
| Production build | exit 0 (built in 59 s) |
| Unit and Node tests | 7697 tests, 7681 pass, 14 fail; the same 243 tests in the failing files pass on the unrenamed base |
| Of the 14 | 12 are expectations that name the old kind or its literal file names (below); 2 are environmental: `core-ui-imports.test.mjs` and the gate's "a leaf change selects a small share" need a git checkout, which the copy is not |
| DB suites (9 that reach the kinds, after `build:managed`) | 6 pass: template-import, mcp-documents, backup, starter-content (14/14, the corporate template seeded under `story-template`), asset-views, presentation-kinds-migration (4/4) |
| DB suites failing | 3, each only on an expectation naming the old kind: `managed-template-publication.test.mjs:481` reads `report.presentations` (renamed in the template migration report); `managed-products-migration.test.mjs:74` asserts `ASSET_KIND_IDS.includes("presentation")`; `managed-products.test.mjs:838` expects the refusal "`defaults.presentation` names a document that is not presentation." where the copy now says "… not a story." |
| ESLint, Prettier | not run on the copy |

**The 12 unit expectations DG-287 updates** (all assert today's names, none a behaviour): kind
labels and plurals; registry contents by literal kind id; export paths
(`p/presentation-templates/…` becomes `p/story-templates/…`); the drift test reading
migration 024's CHECK lists (it must read the newest migration's lists); the contract's
implemented routes (`GET /api/v1/story-contract`); two MCP refusal tests matching the word
"Presentation"; the product reference-rule table and the product page's slot order (pin kind
`story`); the command palette's kind grouping (groups sort by kind id, so "documents" and
"diagrams" swap); two import allow-lists that name sibling modules by file name
(`./presentation-html.mjs`, `./presentation-source.mjs`).

## Hidden couplings found

- Export and history paths derive from `exportRoot`: a backup or export written after the
  migration lands under `stories/` and `story-templates/`; there is nothing old to read back
  (no content), but the backup suite's expectations follow.
- The command palette and Personal-root sort order use the kind id string, so the rename moves
  the story group in lists.
- Client-safe import checks list sibling module names literally; a module rename must update
  them in the same commit.
- The template migration report has a `presentations` field; it is renamed with the kind or
  the DB suite that reads it fails.
- The product slot `defaults.presentation` (DG-256) is a profile key, not a kind. Supervisor
  decision 2026-11-01, option (a): the key stays `defaults.presentation` and accepts kind
  `story`; its labels become "Story", "Product story" and "Open story"; no data migration.
  Starter content sets the key in **0** products, so nothing stored changes. The relabel and
  the pin-kind rename are a named task in DG-287, not done by this study.

## Words that must not be renamed

`presentation` also means: the view source `presentation` and DG-18 present mode
(`src/interaction/presentation-mode.ts`, `presentation-view.tsx`); ARIA `role="presentation"`;
the visual editor's `presentation` toolbar mode; the product slot key above (kept by decision);
the compiled tree root `type: "presentation"`. The dry run's rules exclude all five and the
suites that cover them pass.

## Why (a)

(b) doubles registry entries, refusals and fixtures for a compatibility window nobody needs:
no content of either kind exists (S20) and the only row is the seeded template. (c) leaves the
stored name lying to every later item and contradicts S19/S20. (a) is one migration, one
commit, and every failure the dry run found is an expectation that names the old kind.

## Decision

DG-287 renames in place by one new migration (numbered at build time as the next free number after main's last one, 060 if nothing else lands first) with registry, schema, labels, refusals, template and fixtures in one commit; no compatibility alias is kept.

**What would change it**: content of either kind appearing in production before DG-287 lands
(the migration's own count, asserted zero by the DB test, would show it); then a one-release
read alias would be reconsidered.

**Not verified**: ESLint and Prettier on the renamed copy; the hosted walk on the renamed
copy; the dry run's migration was numbered 059 in the copy only.

# Citations

- [Study plan, study 9](../outputs/2026-10-31-study-plan.md) — question, alternatives, decision template.
- [DG-287 item](../../../Roadmap/completed/DG-287-story-kind-and-envelope/item.md) — the rename scope and acceptance criteria.
- [Migration 039](../../../../server/managed/migrations/039-presentation-kinds.sql), [migration 057](../../../../server/managed/migrations/057-product-kind.sql) — the kinds and the product pin kind being renamed.
- [asset-kinds.mjs](../../../../server/managed/asset-kinds.mjs), [asset-kinds.ts](../../../../src/managed/asset-kinds.ts) — registry and client labels.
- [mcp/errors.mjs](../../../../server/managed/mcp/errors.mjs), [mcp/tools.mjs](../../../../server/managed/mcp/tools.mjs) — refusal texts.
- [starter-seed.mjs](../../../../server/managed/starter-seed.mjs), corporate template (in the source repository) — the only seeded content of the kinds.
- Pilot fixture (in the source repository), contract fixtures (in the source repository) — no stored-kind name inside.
- Spike evidence outside the bundle: `.local/review/story/study-9/` (`rename.py`, `fixup.py`, `fixup2.py`, `rootrefs.py`, `report.json`).
