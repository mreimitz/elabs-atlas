---
type: "Roadmap Item"
title: "Story MCP tools, story facade and authoring skill"
description: "MCP contract §5 items 1–6 hold: the contract output validates against its JSON Schema, every edit operation has a byte-exact fixture, validate returns the expected code for every fixture, text and operation writes yield identical revisions, the guide's examples are parser-checked, and a Claude session with the tools and the skill drafts the pilot's slides 1–5 with zero errors in at most two rounds."
tags: ["roadmap", "DG-227"]
timestamp: "2026-12-06T19:29:19Z"
status: "active"
depends_on: ["DG-221", "DG-223", "DG-226", "DG-334"]
effort: "M (3 days)"
mcp: "in-item"
priority: "P1"
---

# Story MCP tools, story facade and authoring skill

## Goal

MCP contract §5 items 1–6 hold: the contract output validates against its JSON Schema, every edit operation has a byte-exact fixture, validate returns the expected code for every fixture, text and operation writes yield identical revisions, the guide's examples are parser-checked, and a Claude session with the tools and the skill drafts the pilot's slides 1–5 with zero errors in at most two rounds.

## Why it matters

Realises Claude's authoring loop (P4, P22) with whole-source and operation writes (P46), slides as reference parts (P29) and a brand-agnostic contract and skill (P39, P44).

## Milestones

- [x] Tools over the shared compiler → `_validate` on every fixture returns `expected.json`.
- [x] Operations → each operation's fixture (before/op/after byte-exact); `text` and `operations` paths yield identical revisions.
- [x] `_render` through PR-6 with signed URLs → measured diagnostics returned.
- [x] Guide and prompts → examples parser-checked in a test, as the document guide.
- [x] Story facade (amendment 2026-11-08, owner decisions RS-29; the third first facade of DG-334): one `story` tool with verbs contract, read, create, write, validate, render and from_document replaces the six `story_*` tools in the same change with a contract major bump and no alias; output schema per verb; the guide's story topic and the skills name only `story`. Check: the contract facade test lists `story` in `facades.offered`; the existing story fixtures, parity and render tests pass through the facade; from_document has its own fixture.
- [ ] Skill → a Claude session with the tools and the skill drafts the pilot's slides 1–5 from the outline with zero errors in ≤ 2 rounds (recorded transcript as evidence). Moved to DG-456 (pilot acceptance) on 2026-11-23: it needs a live Claude client, which only the owner can run.

## Linked research

- [RS-18](/Research/RS-18-presentation-asset-governed-slide/topic.md)

## Item draft (RS-18 PR-7)

**Effort** M (3 days) · **depends on** PR-1, PR-3, PR-6.

**Design (binding).** MCP contract §2–§4 verbatim: `presentation_contract`, `_read`, `_create`, `_write` (text or operations, `render`), `_validate`, `_render`, `_from_document`; `reference_search` kinds; the diagnostic shape; refusals and costs; the guide text with parser-checked examples; the `atlas-presentation` skill with the deployment's optional house-rules section (P44).

**Steps → checks.** 1. Tools over the shared compiler → `_validate` on every fixture returns `expected.json`. 2. Operations → each operation's fixture (before/op/after byte-exact); `text` and `operations` paths yield identical revisions. 3. `_render` through PR-6 with signed URLs → measured diagnostics returned. 4. Guide and prompts → examples parser-checked in a test, as the document guide. 5. Skill → a Claude session with the tools and the skill drafts the pilot's slides 1–5 from the outline with zero errors in ≤ 2 rounds (recorded transcript as evidence).

**Acceptance.** MCP contract §5 items 1–6.

## Brief for the orchestrator (binding, owner 2026-10-24)

Every item reads the same four documents first: [concept](../../Research/RS-18-presentation-asset-governed-slide/outputs/2026-10-24-presentation-concept.md), [template contract](../../Research/RS-18-presentation-asset-governed-slide/outputs/2026-10-24-template-contract.md), [MCP contract](../../Research/RS-18-presentation-asset-governed-slide/outputs/2026-10-24-mcp-contract.md), [fidelity spike note](../../Research/RS-18-presentation-asset-governed-slide/notes/2026-10-24-fidelity-spike.md); the fixtures are in `tests/fixtures/presentations/`. Decisions are P-numbers of [the owner interview](../../Research/RS-18-presentation-asset-governed-slide/notes/2026-10-24-owner-interview.md).

- **The spike is evidence, not implementation.** `.local/review/presentations/spike/` uses the old
  colour-named tokens and hand-placed geometry. The template contract and the manifest are the
  source; copying the spike's CSS into Atlas is a mistake.
- **Nothing in code names a company or a colour** (P39, P44). Role tokens and generic kinds only;
  "the organization" and `#009845` live in the template asset, the catalog and starter content.
- **Fixtures are the definition of done** for PR-1, PR-6 and PR-7: `tests/fixtures/presentations/`
  plus the byte-exact operation fixtures PR-7 adds.
- **Gate cadence** as the owner set it: iterate with `pnpm gate`, full browser and app checks once
  at the end of each item, not per step.

Draft tags in this text: PR-1 = DG-221, PR-2 = DG-222, PR-3 = DG-223, PR-4 = DG-224, PR-5 = DG-225, PR-6 = DG-226, PR-7 = DG-227, PR-8 = DG-228, PR-9 = DG-229, PR-10 = DG-230.

## Amendment 2026-10-31 (approved by the owner on 2026-10-31, decision S23)

**Recommendation.** Amend. The contract's shape holds (tools over the shared compiler, byte-exact operation fixtures, text and operation writes yielding identical revisions, parser-checked guide, the skill); the kind it serves is renamed and widened. Owner decisions S19 and S20 rename Presentations to Stories now, so the tools ship as `story_*` and the guide as `spec_guide kind story`; the delivery plan's journey 9 (an external LLM client drafting and revising a branching story through MCP) needs operations over scenes, connections, sections and routes, not only slides.

Reasons: (1) shipping `presentation_*` and renaming later would break every published skill and transcript; (2) the studio (DG-293) and MCP must share one operation set so that replaying a studio session as operations gives byte-identical revisions (plan acceptance for DG-293 and DG-294); (3) the server-side refusal that today names `presentation_read` and `presentation_write` (`server/managed/mcp/errors.mjs`) is a single place to rename.

**Scope that stays**

- Tools over the shared compiler, `_validate` returning `expected.json` for every fixture; operations with before/op/after byte-exact fixtures; `_render` through DG-226 with signed URLs; guide and prompts parser-checked like the document guide; the authoring skill with the deployment's optional house-rules section (P44); diagnostic shape, refusals and costs from the MCP contract; `reference_search` kinds.
- Brand-agnostic contract and skill (P39, P44).

**Scope that moves**

- Names: `presentation_contract`, `_read`, `_create`, `_write`, `_validate`, `_render`, `_from_document` become `story_contract`, `story_read`, `story_create`, `story_write`, `story_validate`, `story_render`, `story_from_document`; `spec_guide kind presentation` becomes `spec_guide kind story`; the skill's name follows the kind (decided with DG-287). No alias period: nothing shipped uses the old names.
- Operations widen to the story envelope (DG-287): add, remove, move and rename a scene (rename also covers a section title; DG-293's studio uses the shared `renameScene` operation, so MCP parity needs it); add, remove and retarget a connection; create, publish, insert and map a section and set its inputs (DG-294); create and edit a named route and set the default route (S21). Slide-level operations stay as briefed.
- Validation and permissions are the studio's: `story_validate` returns the same diagnostics the DG-293 gates and the DG-295 readiness diagnostic show (unreachable stop, cycle, depth and budget, missing required input), and every write is checked by the same server-side permission path as the studio's save.
- Journey 9 replaces "drafts the pilot's slides 1–5" as the skill's proof: the session drafts the mixed pilot of DG-230 (slide, diagram, slide, demo, slide, video) with one detour, from an outline, with zero errors in at most two rounds.

**New dependencies**

- DG-287 (envelope, identity scheme) before the operation set is fixed; DG-288 for section resolution in `story_read`; the operation definitions in `src/spec/` are shared with DG-293 and DG-294 (this item owns their MCP exposure, not their definition).
- Names fixed by RS-26 study 9 ([note](../../Research/RS-26-story-platform-investigations/notes/2026-11-01-study-9-kind-migration.md)), decision: "DG-287 renames in place by one new migration (numbered at build time as the next free number after main's last one, 060 if nothing else lands first) with registry, schema, labels, refusals, template and fixtures in one commit; no compatibility alias is kept." This item builds on those names and adds no alias: kinds `story` and `story-template`; the contract route `GET /api/v1/story-contract` with the `StoryContract` schema; the modules `server/managed/story-*.mjs` (source, compile, render, stylesheet, html, preview, template, templates, import, contract services) and `routes/story-contracts.mjs`; the template schema `schema/story-template.v1.json` and the seeded `workspace/templates/corporate.story-template.yaml`. DG-287 already rewrites the refusal texts in `server/managed/mcp/errors.mjs` and the tool list in `mcp/tools.mjs` to name `story_read` and `story_write`, so this item's tools must carry exactly those names.

**Acceptance additions**

- Every scene, connection, section and route operation has a byte-exact fixture, and a DG-293 studio session replayed as operations yields byte-identical revisions (fixture test shared with DG-293 and DG-294).
- `story_validate` on the DG-295 readiness fixture returns the unreachable-stop diagnostic the studio shows (shared fixture).
- The guide's examples for scenes, connections, sections and routes are parser-checked; the old tool names appear nowhere in `server/managed/mcp/` or the guide (grep test).
- A write by a principal who may read but not edit the story is refused with the same code the studio's save receives (MCP test, 403).

**Verification additions**

- Journey 9 transcript recorded as evidence, as the brief requires for the skill proof.
- MCP tests in the managed DB suite (`pnpm gate --db`) cover the permission parity; no walk step is needed for MCP (not a hosted UI feature), the studio's `storyStudioWalk` covers the UI side.

**Owner decisions this amendment relies on**

- S19 and S20 (rename now), S21 (named routes as an operation target), S22 (full reuse, so section operations are in the first release), P22 and P46 (Claude's authoring loop, whole-source and operation writes), P29 (sections as addressable parts).

**Open question for the owner**

- Whether `story_render` renders a native scene (diagram, demo fallback, video poster) or only slide scenes in the first release; the amendment assumes slide scenes plus the DG-226-amended thumbnails for native scenes, with full native rendering deferred to DG-290's own render path.
- Whether the skill's house-rules section (P44) gains a story-structure part (how many detours, maximum route length) or stays about slides only; the amendment assumes a short story-structure part, text only.

**Status.** Amendment approved by the owner on 2026-10-31 (S23 in the RS-18 decision register); the brief of 2026-10-24 stays binding as amended here. The item stays planned until it is briefed.

## Amendment 2026-11-08 (owner decisions of 2026-11-08, RS-29)

- **Shape.** The seven planned tools (`story_contract`, `story_read`, `story_create`, `story_write`, `story_validate`, `story_render`, `story_from_document`) become one facade tool `story` with a verb parameter (`contract`, `read`, `create`, `write`, `validate`, `render`, `from_document`), an output schema per verb and one description carrying an example per verb, on the surface shape of [DG-334](../completed/DG-334-mcp-surface-groups-facades/item.md); `spec_guide kind story` becomes the `story` topic of the `guide` facade of [DG-333](../completed/DG-333-mcp-served-guidance/item.md), or stays `spec_guide` if DG-333 has not landed. Fixtures, byte-exact operations, validation codes and the journey 9 transcript are unchanged.
- **Order.** This item moves ahead of the studio ([DG-293](../DG-293-story-studio/item.md)) in the authoring order of the current plan, so the studio builds on operations MCP already has; the DG-293 parity rule (the studio must not grow an operation MCP cannot perform) is enforced by the coverage test of [DG-330](../completed/DG-330-mcp-parity-workflow/item.md).
- **Ghost names.** Until this item lands, no refusal or guide text names `presentation_read`, `presentation_write` or a `story_*` tool (DG-333 removes them; its test keeps them out).
- **Brief.** The item is briefed after DG-334 is retired; its two open owner questions above still stand.

Linked research: [RS-29](/Research/RS-29-hosted-mcp-review/topic.md).

## Operations this item brings to MCP

The planned coverage entry `story-templates` (DG-228's MCP disposition is follow-up DG-227) names these contract operations; the item moves them to a tool when it ships: `getStoryTemplatePanel`, `getTemplateMigrationDetail`, `getTemplatePublicationContract`, `getProposalStoryContract`, `getTemplateProposalReview`, `setTemplateReviewStories`. `scripts/tests/managed-mcp-coverage-inventory.test.mjs` checks the names against the contract.
