---
type: "Roadmap Item"
title: "Kinds, starters, template pin and compare, migration"
description: "Scenes 1 and 5 recorded in the real app; migration test with a removed layout."
tags: ["roadmap", "DG-228"]
timestamp: "2026-11-24T02:31:08Z"
status: "done"
depends_on: ["DG-222", "DG-223", "DG-226", "DG-214"]
effort: "M (3 days)"
mcp: "follow-up DG-227"
priority: "P1"
---

# Kinds, starters, template pin and compare, migration

## Goal

Scenes 1 and 5 recorded in the real app; migration test with a removed layout.

## Why it matters

Realises the shipped generic kinds and the starters in Public/Templates (P17, P31, P40), pinning and comparing template versions (P26) and the template proposal review under old and new versions (P38).

## Milestones

- [x] Kinds and `from: outline` → create flow (scene 1) in the browser.
- [x] Starters → create from starter keeps placeholders listed as information.
- [x] Pin/follow and the approval record's template version → a minor republish changes the live page, not the as-approved view.
- [x] Compare → changed slides marked for the pilot under 1.0.0 vs a test 1.1.0.
- [x] Major migration → diagnostics per presentation in the inbox.
- [x] Template proposal review page → reviewer sees the chosen presentations under both versions.

## Linked research

- [RS-18](/Research/RS-18-presentation-asset-governed-slide/topic.md)

## Item draft (RS-18 PR-8)

**Effort** M (3 days) · **depends on** PR-2, PR-3, PR-6.

**Design (binding).** Kinds shipped generic (customer-pitch, solution-walkthrough, internal-update, from-document) with outlines, required fields, PDF style and `keyPhrase` role (P40); starters in Public/Templates with `{{placeholders}}` and `:::guidance` (P31, D29); Properties › Template (UI concept scene 5): Following latest / Pinned, what changed, Pin, Switch template, Open template; inbox entries on new template versions and major migrations (D24); Compare view under two template versions or two templates, side by side / overlay / changed only, built on RS-17's compare chrome (DG-214) with PR-6 thumbnails; template proposals reviewed by rendering N chosen presentations under old and new (P38).

**Steps → checks.** 1. Kinds and `from: outline` → create flow (scene 1) in the browser. 2. Starters → create from starter keeps placeholders listed as information. 3. Pin/follow and the approval record's template version → a minor republish changes the live page, not the as-approved view. 4. Compare → changed slides marked for the pilot under 1.0.0 vs a test 1.1.0. 5. Major migration → diagnostics per presentation in the inbox. 6. Template proposal review page → reviewer sees the chosen presentations under both versions.

**Acceptance.** Scenes 1 and 5 recorded in the real app; migration test with a removed layout.

## Brief for the orchestrator (binding, owner 2026-10-24)

Every item reads the same four documents first: [concept](../../../Research/RS-18-presentation-asset-governed-slide/outputs/2026-10-24-presentation-concept.md), [template contract](../../../Research/RS-18-presentation-asset-governed-slide/outputs/2026-10-24-template-contract.md), [MCP contract](../../../Research/RS-18-presentation-asset-governed-slide/outputs/2026-10-24-mcp-contract.md), [fidelity spike note](../../../Research/RS-18-presentation-asset-governed-slide/notes/2026-10-24-fidelity-spike.md); the fixtures are in `tests/fixtures/presentations/`. Decisions are P-numbers of [the owner interview](../../../Research/RS-18-presentation-asset-governed-slide/notes/2026-10-24-owner-interview.md).

- **The spike is evidence, not implementation.** `.review/presentations/spike/` uses the old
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

**Recommendation.** Amend. Template pin and follow, compare, major migration and the template proposal review page stay as briefed; they govern slide assets and are untouched by the story model. The create flow and the starters change: owner decisions S19 and S20 make the created thing a story, and the delivery plan asks for narrative starters — a linear deck, a walkthrough with detours, a demo story — rather than deck kinds alone. "Create → Story" therefore creates a story whose default route holds the starter's scenes; the generic slide kinds (customer-pitch, solution-walkthrough, internal-update, from-document) remain the slide-level outlines those starters are built from.

Reasons: (1) a create flow that produces a deck and then needs a second step to become a story contradicts "Presentations become Stories" (S19); (2) the three narrative starters are the only way the first usable release shows a branching story without authoring one from scratch; (3) template pinning per slide asset is exactly what the story model needs, since a story's slide scenes may follow different template versions.

**Scope that stays**

- Kinds shipped generic with outlines, required fields, PDF style and `keyPhrase` role (P40); starters in Public/Templates with `{{placeholders}}` and `:::guidance` (P31, D29).
- Properties › Template: Following latest / Pinned, what changed, Pin, Switch template, Open template; inbox entries on new template versions; the approval record's template version; compare 1.0.0 vs 1.1.0; major migration with per-presentation diagnostics in the inbox; the template proposal review page under old and new versions (P26, P38).
- Steps 3–6 and their checks.

**Scope that moves**

- Step 1 ("Kinds and `from: outline` → create flow, scene 1") becomes "Narrative starters → create flow creates a story": the chooser offers *Linear deck*, *Walkthrough with detours* and *Demo story*; `from: outline` produces a linear story whose scenes are slides of the chosen slide kind; the walkthrough starter adds one named detour route (S21) and one diagram scene placeholder; the demo starter adds one external-demo scene with its fallback picture slot (DG-290).
- Step 2 ("Starters → create from starter keeps placeholders listed as information") applies to the story's slide scenes and additionally to the story-level placeholders (title, promise, audience; the estimated duration of DG-292's opening page is derived from the scene estimates on the default route, so a starter lists no placeholder for it).
- Kind names in the UI and in `spec_guide` follow the rename (S20); the file-level kind of a slide asset is decided in DG-287 and this item uses it.
- The migration diagnostics are grouped per story in the inbox when the affected slides are scenes of one story, with the per-slide detail kept.

**New dependencies**

- DG-287 (story kind and envelope) before the create flow can create a story; DG-290 for the demo starter's native scene; DG-292 for the opening-page fields the starters pre-fill. DG-222, DG-223 and DG-226 as briefed.
- Names fixed by RS-26 study 9 ([note](../../../Research/RS-26-story-platform-investigations/notes/2026-11-01-study-9-kind-migration.md)), decision: "DG-287 renames in place by one new migration (numbered at build time as the next free number after main's last one, 060 if nothing else lands first) with registry, schema, labels, refusals, template and fixtures in one commit; no compatibility alias is kept." This item uses: kinds `story` and `story-template` with the labels "Story" and "Story template"; the template modules `server/managed/story-template.mjs`, `story-templates.mjs` and `repositories/story-templates.mjs`; the template schema `schema/story-template.v1.json`; the seeded `workspace/templates/corporate.story-template.yaml`; export paths under `stories/` and `story-templates/`; and the product slot `defaults.presentation`, kept by key, accepting kind `story` and labelled "Product story" (DG-287 named task). The migration's number is the next free one when DG-287 is built, so any migration this item adds follows it.

**Acceptance additions**

- Creating from each of the three starters yields a valid story (DG-287 validation) with the expected scene count and, for the walkthrough, one named route; the placeholders are listed as information (browser test, one per starter).
- A story whose slide scenes pin two different template versions shows both in Properties › Template and compares each slide under its own version (browser test).
- Major migration diagnostics for a story's slides appear grouped under the story in the inbox with the per-slide list (DB test).

**Verification additions**

- The scene-1 recording is re-recorded as the story create flow; scene 5 stays as briefed.
- A hosted walk step covers the create flow from the walkthrough starter through to the DG-293 outline (its own step `storyStartersWalk`; DG-293's `storyStudioWalk` starts from the seeded fixture).

**Owner decisions this amendment relies on**

- S19 and S20 (rename now), S21 (named routes, default route), P17, P31 and P40 (generic kinds and starters in Public/Templates), P26 and P38 (pin, compare, proposal review), D29 (guidance blocks).

**Open question for the owner**

- Whether the three narrative starters are enough for the first release or whether a fourth, "from an existing diagram" (a story whose first scene is a diagram walkthrough), belongs with them; the amendment ships three and lists the fourth under DG-296's follow-up items only if the owner asks.
- Whether a story-level template (opening page and ending page styling, DG-292) is pinned like a slide template or always follows latest; the amendment assumes it follows the brand template without a pin, since it has no per-story layout.

**Status.** Amendment approved by the owner on 2026-10-31 (S23 in the RS-18 decision register); the brief of 2026-10-24 stays binding as amended here. The item stays planned until it is briefed.
