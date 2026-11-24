---
type: "Roadmap Item"
title: "Story kind: Presentations become Stories; the envelope gains scenes, sections, connections and routes"
description: "Rename the presentation kinds to story and story-template before any user content exists, and extend the governed Markdown envelope so one source describes slides and full-stage scenes (diagram, illustration, document excerpt, image, demo, video), owned and linked sections, Continue/Explore/Go-to connections and authored named routes, compiled by the shared compiler into a validated story structure with stable identities."
tags: ["roadmap", "DG-287"]
timestamp: "2026-11-24T12:00:00Z"
status: "done"
depends_on: ["DG-221", "DG-222"]
effort: "M (4–5 days)"
mcp: "follow-up DG-227"
priority: "P1"
---

# Story kind: Presentations become Stories; the envelope gains scenes, sections, connections and routes

## Goal

Rename the presentation kinds to story and story-template before any user content exists, and extend the governed Markdown envelope so one source describes slides and full-stage scenes (diagram, illustration, document excerpt, image, demo, video), owned and linked sections, Continue/Explore/Go-to connections and authored named routes, compiled by the shared compiler into a validated story structure with stable identities.

## Why it matters

Owner decision S19/S20 (2026-10-31): a story can be a simple presentation but also much more, under one kind named story. Every later item (resolver, navigation, modes, studio, reuse, MCP) reads this structure; a deck with slides only must still compile to a story with one default route so nothing already built is lost.

## Milestones

- [x] Kinds renamed to story and story-template by migration; registry, API schema, client labels, MCP refusals and the seeded corporate template follow; the DG-221/DG-222 fixtures pass unchanged apart from the kind name.
- [x] Envelope grammar for scenes, sections, connections and routes settled by RS-26 study 1 and documented in docs/; identities stable across edits (fixture-proven).
- [x] Compiler produces the story structure with a new story stage of diagnostics (ids, dangling connections, unreachable scenes, route stops outside the story, cycles) with byte-exact fixtures.
- [x] A slides-only source compiles to a story with exactly one default route in source order; the pilot deck is such a story.

## Linked research

- [RS-18](/Research/RS-18-presentation-asset-governed-slide/topic.md)
- [RS-26](/Research/RS-26-story-platform-investigations/topic.md)

## Commitment

Approved roadmap commitment: the owner approved the storytelling delivery plan ([delivery plan](/Research/RS-18-presentation-asset-governed-slide/outputs/2026-10-31-storytelling-delivery-plan.md)) on 2026-10-31 (decision S23). The item stays planned until it is briefed and starts only after RS-26 studies 1 (identities and envelope grammar) and 9 (migration of the presentation kind) have closed. It is phase 1 of the plan and the first code item; DG-288 and DG-289 wait for it.

## User problem and resulting behaviour

An author today can describe a deck as governed Markdown slides (DG-221) on a brand template (DG-222), but nothing in Atlas lets that deck say "after the overview, the audience may explore the architecture and come back", nor let a diagram take the whole stage. The owner wants one thing, a story, that is a plain presentation when it only has slides and a branching, mixed-asset narrative when it needs to be (S1, S2, S19).

After this item:

- The asset kinds are `story` and `story-template`. Atlas shows "Story" and "Story template" wherever it showed "Presentation" and "Presentation template"; no presentation kind remains in the registry, the schema, the client labels or the MCP refusal texts.
- The same Markdown source carries, beside its slides, a story envelope: scenes of seven types (slide, diagram, illustration, document excerpt, image, demo, video), sections (owned groups of scenes, or linked instances of a published source section), connections with one of three meanings (Continue, Explore with return, Go to) and labels, and named routes, exactly one of which is the default route (S21).
- The compiler produces one validated story structure with stable ids for story, scene, section, instance, route and beat, and a `story` diagnostic stage beside the existing `structure`, `brand`, `references` and `measured` stages ([presentation-compile.mjs:26](../../../../server/managed/story-compile.mjs)).
- A source with slides and no envelope compiles to a story whose only route is the slides in source order. The pilot deck (pilot-ai-analysis.md (in the source repository)) is such a story and its DG-221 fixtures keep passing.
- Canvas coordinates saved by the later studio (DG-293) are editorial layout; the envelope holds no rule that derives navigation from position (owner direction: canvas position alone never changes navigation).

## Scope

1. **Kind rename (S19, S20).** A new migration after [039-presentation-kinds.sql](../../../../server/managed/migrations/039-presentation-kinds.sql) renames the stored kinds; the registry entries at [asset-kinds.mjs:218](../../../../server/managed/asset-kinds.mjs) and `:246` become `story` and `story-template` with `exportRoot` `stories` and `story-templates`; the enums in `schema/managed-api.v1.json` (presentation kinds at lines 17017, 20532, 20614 and 20691 today), the client labels in [asset-kinds.ts:94](../../../../src/managed/asset-kinds.ts), the refusals in [mcp/errors.mjs:66](../../../../server/managed/mcp/errors.mjs) (tool names become `story_read` / `story_write`), the contract route `GET /api/v1/presentation-contract` (renamed to `story-contract`, old path answers 404 as there are no clients), and the seeded template `workspace/templates/corporate.story-template.yaml` (renamed `corporate.story-template.yaml`) all follow. The `presentation-*.mjs` pure modules are renamed `story-*.mjs` in the same change so no file carries the old name.
2. **Envelope grammar (study 1).** The envelope is authored text inside the same Markdown file as the slides (one editable source container, concept §12), in the place and syntax study 1 selects. It declares: `scenes` (id, type, title, reader explanation, presenter notes, entry state per type, static fallback), `sections` (owned: ordered member scenes and named exits; linked: source reference, instance id, exit mapping and per-instance inputs), `connections` (from, to, meaning `continue` | `explore` | `goto`, label, optional estimate), `routes` (name, audience, ordered stops, `default: true` on exactly one). A slide scene's body stays the DG-221 slide grammar untouched.
3. **Identities (study 1).** Scene ids reuse the DG-221 slide id scheme for slide scenes and get a sibling scheme for the other types; section instance ids are distinct from the source section's id; route ids and beat ids are stable across reorder. The hosted editor and MCP add missing ids on save the way diagram step ids are added today ([docs/dialect-v1.md](../../../../docs/dialect-v1.md), "Stories": one new line, every other byte unchanged).
4. **Story diagnostic stage.** New codes in a `story` stage: duplicate or malformed id; connection to a missing scene; more than one `continue` from a scene; a `continue` cycle; a scene unreachable from every route; a route stop outside the story; a linked section whose exit mapping names an exit the source does not declare; no default route or more than one; a demo scene without a static fallback; a scene type the registry does not know. Each diagnostic carries scene or connection id, severity, code, line and a repair hint (concept §12).
5. **Slides-only projection.** Without an envelope the compiler synthesises one default route over the slides in source order and no sections, connections or beats beyond the slide fragments. Nothing is written back to the source for this.
6. **Documentation.** The envelope grammar joins the dialect contracts in `docs/` (a new `docs/story-envelope.md` or a section of the presentation dialect document study 1 names); `docs/managed-platform-contract.md` gains the kind rename.
7. **Test fixture.** A minimal mixed story under `tests/fixtures/stories/` (two slides, one diagram scene, one demo scene with a fallback, one optional detail, two routes) that the DG-288–DG-296 tests and walk steps use; DG-230's pilot extends it later.

## Exclusions

- Resolution of linked sections, placeholders, pins, notifications and the session manifest: DG-288.
- Navigation behaviour, return stacks, deep links: DG-289. Scene adapters: DG-290. Present and Explore: DG-291, DG-292. The studio: DG-293. Live reuse operations: DG-294. MCP story tools: DG-227 (amended). Starters and create flow: DG-228 (amended).
- Nothing the owner placed outside the first release enters the grammar: guest sharing (S12), scrollable reading pages (S13; no `page` scene type), session storage or analytics (S16), steering of external frames (S17), offline interactive export (S18), polls, remote co-presenting, recording and adaptive routes (brief).
- No change to the diagram walkthrough grammar (`story.steps`, docs/dialect-v1.md) or to DG-18 present mode; both keep working unchanged.

## Dependencies and blocking decisions

- Items: DG-221 (source and compiler, done), DG-222 (brand templates, done).
- Studies: RS-26 study 1 (identity scheme and envelope grammar) and study 9 (migration path) are closed (2026-11-01). Study 10 (renderer ownership) does not block this item but decides whether beats on slides stay reveal.js fragments; its recommendation awaits the owner's confirmation (DG-223).
  - Study 1 decision ([note](../../../Research/RS-26-story-platform-investigations/notes/2026-11-01-study-1-identity-and-envelope.md)): DG-287 uses scheme (c), refined: scenes, sections, routes, connections, beats and section instances each carry an `id` in the source, written by the author or, when absent, by the save pass (one inserted line per element, never a content hash, never rewritten); slide scenes keep their DG-221 `{#id}` and slide beats are addressed as scene id plus the authored reveal step; the envelope is a `story:` map in the front matter; and runtime identity is the instance path plus that id — the keys the manifest, the return stack, deep links and comment anchors use.
  - Study 1 consequence: the save pass inserts the id lines textually and never re-serializes the front matter through a YAML library (that rewrote 4 lines of the branching fixture). The study's fixtures are already under `tests/fixtures/stories/` (`branching-two-routes.md` and the three `linked-section-*.md` files); scope 7's fixture may extend them.
  - Study 9 decision ([note](../../../Research/RS-26-story-platform-investigations/notes/2026-11-01-study-9-kind-migration.md)): DG-287 renames in place by one new migration (numbered at build time as the next free number after main's last one, 060 if nothing else lands first) with registry, schema, labels, refusals, template and fixtures in one commit; no compatibility alias is kept.
  - Study 9 consequence: the stored-kind fixtures need no edit (no fixture names the stored kind); the 12 unit expectations and the 3 database expectations the dry run listed are updated in the same commit.
  - Named task from study 9 (supervisor decision 2026-11-01): the product slot key `defaults.presentation` (DG-256) is kept and accepts kind `story`; its labels become "Story", "Product story" and "Open story", and the product pin kind `presentation` is renamed to `story` in the same migration. No data migration: starter content sets the key in 0 products.
- Owner decisions: S1 (mixed assets), S2 (linear and branching), S3 (right continues, down explores), S19 and S20 (rename now), S21 (authored named routes, one default), S13 (no reading pages), P30 (16:9 canvas for slide scenes), P31 (template + kinds + starters).
- Blocking: the video scene's entry-state fields (source model) wait for RS-26 study 7; until it closes the grammar reserves the `video` type with `src`, `poster`, `start`, `end` and a caption reference and marks the source rule as provisional.

## Module boundaries and contracts

- `server/managed/story-source.mjs` (renamed from `presentation-source.mjs`): parses the envelope and the slides into one tree; React-free, no store access, as today.
- `server/managed/story-compile.mjs` (renamed from `presentation-compile.mjs`): adds the `story` stage and the story structure to its result; keeps `structure`, `brand`, `references` and `measured` as they are. The renderer, stylesheet, icons, preview, template, templates, import and contract modules are renamed with no behaviour change.
- `server/managed/asset-kinds.mjs`: the two renamed entries; `fragments` grows from `["slide", "section"]` to `["slide", "scene", "section", "route"]` so `reference_search` can offer them later (DG-224 amendment).
- `server/managed/migrations/0NN-story-kinds.sql`: renames the kind values, the product pin kind and the six kind CHECK constraints, and replaces the functions and triggers that list kinds literally; no read alias (study 9).
- `schema/managed-api.v1.json`: regenerated from the dialect definitions, not edited by hand; `PresentationContract` becomes `StoryContract`.
- `src/managed/asset-kinds.ts`: labels and icons for the two kinds; nothing else in `src/` learns the envelope in this item.
- `server/managed/mcp/errors.mjs`: refusal texts name `story_read` / `story_write`; no tool is added here.
- Contracts: the envelope grammar document in `docs/`; the diagnostic shape `{ code, severity, stage, message, line, sceneId?, connectionId?, repair? }` extending the one at presentation-compile.mjs:26; the story structure type in `story-compile.d.mts`.
- The server keeps enforcing what it enforces today: the compiler runs on save and at approval; a `story`-stage error blocks a save the same way an `L-0xx` error does.

## UI states and recovery

This item has almost no UI. What it exposes:

- **Kind label.** "Story" and "Story template" in the file explorer, tab title, create menu (still refused until DG-228), hover card and search results, light and dark, desktop and phone. Empty: no stories exist (the explorer shows nothing new). Restricted: a story the reader may not open shows as every other restricted asset, title withheld.
- **Diagnostics.** The existing validation surface for presentations (the preview page's diagnostic list and the save refusal) shows `story`-stage entries with the same layout as `structure` entries, including the scene or connection id and the repair hint; keyboard reachable as today. Failure: a source that cannot be parsed at all reports one `L-001`-class error and no story structure, as today.
- **Recovery.** A save refused by a `story`-stage error keeps the editor text; nothing is rewritten. Adding missing ids on save is the only write and it preserves every other byte (test).

## Acceptance criteria

1. After the migration, `SELECT DISTINCT kind` over documents returns no `presentation` or `presentation-template` value, and a seeded database contains the renamed corporate template (database test).
2. `GET /api/v1/story-contract?template=corporate` returns the contract the old route returned, field for field (database test); the old path returns 404.
3. Every DG-221 and DG-222 fixture under `tests/fixtures/presentations/` and `tests/fixtures/presentation-contract/` passes after the only edit is the kind name in front matter and expected output (fixture runner).
4. The envelope grammar is documented in `docs/` and every example in the document is also a passing fixture (fixture runner).
5. The `story` stage reports exactly the listed codes on dedicated fixtures, one fixture per code, with line and id (fixture runner, byte-exact expected JSON).
6. A reorder of scenes, a rename of a route and a retitle of a section change no id in the compiled structure (unit test on three fixtures before and after the edit).
7. Saving a source whose scenes lack ids adds one `id` line per scene and changes no other byte (byte-diff test, as for diagram step ids).
8. The pilot deck compiles to a story with one route named by the compiler as default, stops equal to the counted slides in order, zero sections, zero connections beyond the implicit continues (fixture).
9. `reference_search` with `fragments` for a story lists slides, scenes, sections and routes with their ids (database test). Amended 2026-11-24: MCP 2.0.0 (DG-331) replaced `reference_search` with `find`; the check is `find` listing a story's parts, proven by a unit test over the real tool (`scripts/tests/managed-mcp-documents.test.mjs`, "DG-287 acceptance 9"), not a database test.
10. MCP refusals on a story mention `story_read` and `story_write` and never the word presentation (unit test). Amended 2026-11-24: MCP 4.0.0 (DG-227) replaced the six `story_*` tools with the `story` facade; the refusals name its verbs read and write (`server/managed/mcp/errors.mjs`, test "DG-287: the story refusals name the story facade's verbs" in `scripts/tests/managed-mcp.test.mjs`).
11. `pnpm gate --full` green; the schema regeneration leaves no hand edit (CI `check`).

## Verification and evidence

- Local: fixture runner for the compiler (`tests/fixtures/presentations/`, expected JSON per fixture, new `lint/story-*` fixtures), byte-diff tests for id insertion, unit tests for the refusal texts.
- Database: the managed DB suite that seeds templates and reads the contract route; a migration test that applies 039 then the new migration on a database holding the seeded template.
- Browser: none required beyond the walk step.
- Hosted: the existing `webPresentationWalk` step ([managed-e2e-browser.mjs](../../../../scripts/tests/managed-e2e-browser.mjs)) extended to open the seeded story template and read the "Story template" label (rule one-hosted-ui: every hosted feature adds or extends a walk step). Amended 2026-11-24: the step kept its name `webPresentationWalk`; the planned rename to `webStoryWalk` never happened, and no step of that name exists.
- Production: none; nothing is user-visible beyond labels. DG-123 records nothing for this item.
- Evidence kinds per milestone: milestone 1 database + hosted; milestones 2–4 local.

## Compatibility and migration

- No user story or presentation exists (S20), so the rename migrates only the seeded template. The migration is still written to rename any row, so a developer database with test content survives.
- Fixtures: kind name only; expected JSON regenerated once and reviewed in the diff.
- Schema: regenerated; clients are the Atlas UI and MCP, both in this repository.
- Seeded template: renamed file and kind; the DG-222 importer (`.potx` route) writes the new kind.
- MCP: refusals renamed; the DG-227 tools do not exist yet, so nothing breaks.
- Diagram walkthrough (`story.steps`) and DG-18 present mode are untouched; the word "story" inside a diagram keeps its dialect-v1 meaning. The envelope document says so explicitly to avoid confusion between a diagram's story steps and a story asset.
- Old deep links `#p/<id>/...` were never shipped (DG-223 is planned), so no link compatibility is owed.

## Risks and assumptions

- Risk: study 1 picks an envelope placement (front matter, a fenced block, or a sidecar section) that the DG-225 slide editor finds hard to keep byte-stable. Mitigation: study 1 must test the three placements against the editor's byte-exact save rule before deciding.
- Risk: the word "story" already names the diagram walkthrough in the dialect, `src/story/` and `::story` embeds ([document-references.mjs:341](../../../../server/managed/document-references.mjs)); readers may conflate them. Mitigation: documentation and labels say "diagram walkthrough" for the old meaning where both appear.
- Assumption: no content of the presentation kinds exists in production (S20); verified at migration time by the migration's own count, which the DB test asserts is zero in a fresh database.
- Assumption: the two-dimensional slide index of reveal.js is never an identity (concept §12); study 10 may still keep reveal.js for slide-local builds.
- Assumption: seven scene types are enough for the first release; a new type is an explicit grammar change, never an escape hatch for arbitrary code (concept §6).
