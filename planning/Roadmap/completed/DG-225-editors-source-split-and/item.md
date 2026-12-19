---
type: "Roadmap Item"
title: "Editors: source, split and slides views; sorter; slot editing; box drag"
description: "The owner's scene-2 interactions work in the real app; the Markdown after a drag–edit–reorder session differs from the original only in the intended attributes."
tags: ["roadmap", "DG-225"]
timestamp: "2026-12-19T13:51:19Z"
status: "done"
depends_on: ["DG-223", "DG-224", "DG-158", "DG-159", "DG-160", "DG-161", "DG-162", "DG-163", "DG-191", "DG-193", "DG-194"]
effort: "L (5 days)"
mcp: "n/a: editor UI over existing story calls"
priority: "P1"
---

# Editors: source, split and slides views; sorter; slot editing; box drag

## Goal

The owner's scene-2 interactions work in the real app; the Markdown after a drag–edit–reorder session differs from the original only in the intended attributes.

## Why it matters

Realises the visual editor of P4 and P13 (sorter, slot editing, pickers, free positioning except fixed chrome) with positions written back as directive attributes (P14), embed controls in bubble and panel (P35) and last-build-state thumbnails (P36).

## Milestones

- [x] Views and panel shell → switching views keeps the slide.
- [x] Sorter with thumbnails and reorder: moved to DG-293 by owner decision S23 (amendment 2026-10-31); the studio outline reorders scenes on a route.
- [x] Slot editing → typing in the title rewrites only the `#` line.
- [x] Box drag/resize with snapping → exactly one line of the source changes per drop (byte-diff test).
- [x] Layout picker → `layout=` rewritten, orphans flagged L-003.
- [x] Validation tab fed by PR-1 on save → the pilot with an injected error shows it with the fix action.
- [x] Browser recording of the whole flow for the owner: moved to DG-456 (pilot acceptance) as the owner's own recording.

## Linked research

- [RS-18](/Research/RS-18-presentation-asset-governed-slide/topic.md)

## Item draft (RS-18 PR-5)

**Effort** L (5 days) · **depends on** PR-3, PR-4; reuses DG-158…DG-165 (visual document editor) and DG-191/DG-193/DG-194 (menus, block handle, bubble toolbars).

**Design (binding).** UI concept scene 2 and `.local/review/presentations/PLAN-presentations.md` §2: source is the model, span-scoped splices keyed by ids (never a re-serialisation; idempotence test on the pilot); one live Milkdown editor on the focused slot; region outlines on hover; fixed chrome locked with hint and snap edges; box selection with handles, snap lines (region edges/centres, siblings, chrome; 8 px screen threshold, one snap per axis), `x y w h` read-out, arrow nudges; sorter strip of live scaled thumbnails lazily mounted, last build state (P36), drag to reorder, duplicate, hide; bubble toolbar on embeds and the panel both (P35); docked panel Slide · Validation · Notes; layout change re-assigns regions by name; one item menu (RS-16 C3); Escape layer stack (C1).

**Steps → checks.** 1. Views and panel shell → switching views keeps the slide. 2. Sorter with thumbnails and reorder → source order changes, ids kept. 3. Slot editing → typing in the title rewrites only the `#` line. 4. Box drag/resize with snapping → exactly one line of the source changes per drop (byte-diff test). 5. Layout picker → `layout=` rewritten, orphans flagged L-003. 6. Validation tab fed by PR-1 on save → the pilot with an injected error shows it with the fix action. 7. Browser recording of the whole flow for the owner.

**Acceptance.** The owner's scene-2 interactions work in the real app; the Markdown after a drag–edit–reorder session differs from the original only in the intended attributes.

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

**Recommendation.** Amend and split. The slide editor stays as briefed (source, split and slides views; one live Milkdown editor on the focused slot; box drag with span-scoped splices; layout picker; validation tab). The sorter leaves this item: under the story model (owner decisions S19 and S20, RS-18 output "Storytelling delivery plan"), a deck's order is the default route of a story, and reordering slides is reordering scenes on that route, which the DG-293 studio outline does for every scene kind. Keeping a second reorder surface in the slide editor would give slide decks a different ordering model from every other story, against rule one-hosted-ui's single-UI principle and the plan's "one chooser model".

Reasons: (1) the plan's item table makes the outline's default-route view the sorter's successor; (2) span-scoped splices keyed by ids, the byte-diff discipline and the slot editing are unchanged and are what DG-293 opens in place for a slide scene; (3) splitting now avoids building thumbnails and reorder twice.

**Scope that stays**

- Views and panel shell; switching views keeps the slide (step 1).
- Slot editing rewriting only the `#` line (step 3); box drag and resize with snapping and exactly one changed line per drop (step 4); layout picker with L-003 orphans (step 5); validation tab fed by DG-221 on save (step 6); browser recording (step 7).
- The binding design: source as the model, span-scoped splices, idempotence test on the pilot, fixed chrome locked, snap lines, embed controls in bubble and panel (P35), last-build-state thumbnails (P36) as the thumbnail producer.

**Scope that moves**

- Step 2, "Sorter with thumbnails and reorder", moves to DG-293 (studio outline, default-route view): reordering, inserting and removing slide scenes on a route, with the same "source order changes, ids kept" check applied to the story envelope instead of the deck.
- Any map, route or section affordance that the scene-2 concept placed beside the sorter is DG-293 (map, routes) and DG-294 (sections).
- The thumbnail strip moves with the sorter into the DG-293 outline; its images come from the DG-226 (amended) thumbnail service, which carries the draft-versus-publication state (P36).

**New dependencies**

- DG-293 depends on this item (the slide editor is opened in place from the studio); this item gains no new dependency.
- DG-287 defines how a slide scene names its slide asset; the editor's save path must emit the asset etag the studio needs for its conflict handling (409 / 412), which the existing DG-225 save path already carries.

**Acceptance additions**

- Opening a slide scene from the DG-293 outline shows this editor in place with the same views; closing it returns to the same outline position (browser test, DG-293).
- The idempotence and byte-diff tests run unchanged on a slide that is a scene of the pilot story (fixture shared with DG-287).
- No reorder control remains in the slide views once DG-293 lands (UI audit check).

**Verification additions**

- The existing scene-2 browser recording is repeated once from inside the studio (DG-293's `storyStudioWalk` opens one slide scene and edits a slot).
- `pnpm gate --full` on the final commit as today; the hosted walk step for the studio covers the in-place editor.

**Owner decisions this amendment relies on**

- S19 and S20 (Presentations become Stories; kinds renamed now), S21 (authored named routes, the default route is the main path), P4 and P13 (visual editor), P14 (positions as directive attributes).
- Rule one-hosted-ui: one UI for every kind; the outline is that UI for ordering.

**Open question for the owner**

- Whether a slide asset that is not yet part of any story (a loose slide in a folder) still needs a thumbnail strip in the slides view, or whether every slide is created through a story (DG-228 as amended). The amendment assumes the latter; if loose slides stay, a read-only strip without reorder remains here.

**Status.** Amendment approved by the owner on 2026-10-31 (S23 in the RS-18 decision register); the brief of 2026-10-24 stays binding as amended here. The item stays planned until it is briefed.

## Owner decision 2026-11-06: prerequisites

DG-164 (diagram tool set for the shared toolbar shell) and DG-165 (document block assets) are no
longer prerequisites. The slide editor reuses the document editor parts that are already done
(DG-158 to DG-163, DG-191, DG-193, DG-194); the two items stay separate work outside the story track.
