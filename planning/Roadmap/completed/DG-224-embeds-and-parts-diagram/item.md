---
type: "Roadmap Item"
title: "Embeds and parts: diagram modes, document parts, presentation parts"
description: "All embed modes screenshot-tested; the reference wizard records in the browser; the fixtures' seeded assets replaced by real ones in an integration test."
tags: ["roadmap", "DG-224"]
timestamp: "2026-12-02T04:57:26Z"
status: "done"
depends_on: ["DG-223", "DG-139", "DG-160"]
effort: "M (3 days)"
mcp: "n/a: embed rendering; a ::slide entry reaches only a story's references route, and MCP document_read refuses stories (DG-221), so no tool output changes"
priority: "P1"
---

# Embeds and parts: diagram modes, document parts, presentation parts

## Goal

All embed modes screenshot-tested; the reference wizard records in the browser; the fixtures' seeded assets replaced by real ones in an integration test.

## Why it matters

Realises the four diagram modes (P16), live document and presentation parts in both directions through fragments() (P19, P20, P29) and customer copies whose embeds stay live (P21).

## Milestones

- [x] Figure and live modes → the pilot's `s-paths` renders the fixture diagram.
- [x] Stepping and expand → `s-missing` shows 3 fragments; with `mode=expand` the deck gains 3 slides and `slides` lists them with derived ids.
- [x] Document parts and presentation parts → a document embedding `::presentation` shows thumbnails; a presentation embedding `::slide` of another renders it as a figure.
- [x] Reference wizard step "How it appears" (UI concept scene 3) in the existing dialog → four options with live preview.
- [x] Restricted/withdrawn placeholders and L-301/L-302/L-303 with real assets.

## Linked research

- [RS-18](/Research/RS-18-presentation-asset-governed-slide/topic.md)

## Item draft (RS-18 PR-4)

**Effort** M (3 days) · **depends on** PR-3; reuses DG-139/DG-160 (reference picker) and the document figure pipeline.

**Design (binding).** Concept §7; contract §6 embed list; the four diagram modes (P16) — figure, stepping (one fragment per story step, callouts and targets per step, earlier steps dimmed), expand (compiler emits one slide per step, source keeps one directive), live (interactive canvas component in the region, prints the figure); `::include` sections re-levelled with provenance; `:::chart`/`:::datatable` unchanged; `::slide{ref= n=}` and `::presentation{ref=}` thumbnails in documents; `fragments()` for presentations (slides, sections) in `reference_search` (P29); placeholders for restricted and withdrawn parts (D9/D10); approval refuses drafts (D11); copies keep embeds live (P21).

**Steps → checks.** 1. Figure and live modes → the pilot's `s-paths` renders the fixture diagram. 2. Stepping and expand → `s-missing` shows 3 fragments; with `mode=expand` the deck gains 3 slides and `slides` lists them with derived ids. 3. Document parts and presentation parts → a document embedding `::presentation` shows thumbnails; a presentation embedding `::slide` of another renders it as a figure. 4. Reference wizard step "How it appears" (UI concept scene 3) in the existing dialog → four options with live preview. 5. Restricted/withdrawn placeholders and L-301/L-302/L-303 with real assets.

**Acceptance.** All embed modes screenshot-tested; the reference wizard records in the browser; the fixtures' seeded assets replaced by real ones in an integration test.

## Brief for the orchestrator (binding, owner 2026-10-24)

Every item reads the same four documents first: [concept](../../../Research/RS-18-presentation-asset-governed-slide/outputs/2026-10-24-presentation-concept.md), [template contract](../../../Research/RS-18-presentation-asset-governed-slide/outputs/2026-10-24-template-contract.md), [MCP contract](../../../Research/RS-18-presentation-asset-governed-slide/outputs/2026-10-24-mcp-contract.md), [fidelity spike note](../../../Research/RS-18-presentation-asset-governed-slide/notes/2026-10-24-fidelity-spike.md); the fixtures are in `tests/fixtures/presentations/`. Decisions are P-numbers of [the owner interview](../../../Research/RS-18-presentation-asset-governed-slide/notes/2026-10-24-owner-interview.md).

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

Proposed by the storytelling delivery plan ([delivery plan](/Research/RS-18-presentation-asset-governed-slide/outputs/2026-10-31-storytelling-delivery-plan.md), table "Amendments to DG-221..DG-230"). With a diagram able to take the whole stage as its own scene (owner decision S1, DG-290), this item keeps the in-slide embeds and the document parts and lets go of the full-stage cases.

**Recommendation.** Keep DG-224 as the owner of diagrams and document parts inside a slide (figure, live, stepping and expand, P16) and of parts in both directions through `fragments()`. Move the full-stage diagram, illustration, document excerpt, image, demo and video cases to DG-290, which hosts the real canvas and the real document renderer rather than an embed. Rename "presentation parts" to "story parts" in line with the kind rename of DG-287 (S20), with two new directives, because `::story` already means a diagram walkthrough in `EMBED_DIRECTIVES` (`server/managed/document-references.mjs`): `::scene` embeds one scene of a story (a slide or a native scene) as a figure or thumbnail, in a document or in another story; `::section` embeds the thumbnails of a section's scenes or, without a section, of the default route.

**Scope that stays.**

- Figure and live modes: the pilot's `s-paths` renders the fixture diagram (milestone 1).
- Stepping and expand: `s-missing` shows 3 fragments; with `mode=expand` the deck gains 3 slides and `slides` lists them with derived ids (milestone 2). The stepping mode's fragment vocabulary is shared with the DG-290 diagram adapter's beats so one walkthrough step means one beat in both places (RS-26 study 5 decides the grain).
- Document parts and story parts (milestone 3, renamed): a document embedding `::section` shows thumbnails of the scenes on the default route; a story embedding `::scene` of another story renders it as a figure. The thumbnails come from the DG-226 (amended) service and must not leak restricted scenes.
- Reference wizard step "How it appears" with four options and live preview (milestone 4); the four options are figure, live, stepping, expand for in-slide use; "as a scene" is the studio's job (DG-293), not the wizard's.
- Restricted and withdrawn placeholders and L-301..L-303 with real assets (milestone 5); the placeholder component is the one DG-288 names for scenes, so a reader sees the same placeholder in a slide and on the stage.

**Scope that moves.**

- Any mode in which the embedded diagram fills the stage, is panned by the presenter or runs its walkthrough as beats of the story: DG-290 (diagram and illustration adapters over `CanvasPane`).
- A document section shown as a scene: DG-290 (document excerpt adapter over the DG-147 section rule); the in-slide `::doc` part stays here.
- Demo and video: DG-290 entirely; they were never in-slide embeds here.

**New dependencies.** DG-224 keeps DG-223, DG-139 and DG-160. It gains a read dependency on DG-287 for the story part directives (`::scene`, `::section`; the existing `::story` directive keeps its diagram-walkthrough meaning, and no presentation directive ever shipped) and on DG-288 for the shared placeholder and the `story` part kind in notifications (`PART_KINDS` in `server/managed/notification-services.mjs`). DG-296 (follow-up) reads this item's parts to build its document.

**Acceptance additions.**

1. `::scene` and `::section` are parsed by `EMBED_DIRECTIVES`; `::section` without a section renders scene thumbnails of the default route only; the existing `::story` fixtures stay byte-identical (fixture test).
2. A document embedding `::section` of a story with one restricted scene shows the placeholder thumbnail for that scene and no title (database test).
3. A `part-republished` notification for a story part names kind `story` (database test on the notification suite).
4. The stepping mode and the DG-290 diagram adapter agree on the step count for the fixture diagram (unit test comparing both against `resolve-story` output).

**Verification additions.** The fixture runner cases join the existing PR-7 byte-exact fixtures; the notification case joins the managed DB suite that covers `part-republished`. The walk step for in-slide embeds is `storyPartEmbedWalk` (a hosted slide's `::scene` and `::slide` of another story draw that story's scene tile); the full-stage cases are DG-290's `storyScenesWalk`.

**Status.** Amendment approved by the owner on 2026-10-31 (S23 in the RS-18 decision register); the brief of 2026-10-24 stays binding as amended here. The item stays planned until it is briefed.
