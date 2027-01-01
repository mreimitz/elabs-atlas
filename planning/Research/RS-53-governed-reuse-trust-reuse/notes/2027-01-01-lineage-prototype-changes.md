---
type: "Research Note"
title: "Lineage prototype: what changed from the first to the second version"
description: "Changelog of the second lineage prototype, written by the subagent that rebuilt it after the three reviews: what was tested in Chrome and how, how each of the fifteen rebuild decisions was met, which review points are closed, and what is still open, stands in for something, or is a judgment call the owner may overturn."
tags: ["research", "note", "RS-53"]
timestamp: "2027-01-01T15:00:00Z"
status: "review"
---

# Lineage prototype: what changed from the first to the second version

1 January 2027. File: `outputs/prototype/asset-lineage-v2.html` (one HTML file, about 982 lines, no build step). `proto/asset-lineage.html` (v1) is untouched.
Final screenshots: `proto/final/`. Test scripts: `proto/test/` (`sweep.py`, `states.py`, `toast.py`, `misc.py`, `kbd.py`, `contrast.py`, `final.py`, `run.py`, `zoom.py`).

## In one paragraph

v1 was the Lineage view alone, with popovers. v2 starts on the asset's own page, and the mark in its bar shrinks the sheet into the centre of the drawing. The popover is gone: a selected card gets four ink corners, its one path turns ink, and the bottom ruler reads one sentence about it with its tools. Lines are routed (trunk, a spur per owner, short spurs to cards), a hold is drawn the same on both sides, the replay uses ink tokens, and the summary stays on the ruler. A fifth scene shows 214 uses of 31 owners. The list is rebuilt and is the view under 900 px.

## What was tested, and how

All in Chrome through Playwright, as `shot.py` does.

| Check | Result |
| --- | --- |
| 5 widths (1440, 1280, 1000, 800, 390) x 3 themes x 5 scenes, page, drawing, every selectable card, list, publish check, after publishing (`sweep.py`) | 0 console errors, no horizontal scroll, no element outside the frame, no cut title, never more than one accent button, bar one row from 640 px up |
| End state with motion, with the system's reduce-motion setting, with the switch (`states.py`) | Identical text, parked tokens, ticks, summary |
| Scene switch 330 ms into the replay; resize 1280 to 1000 during it, then 800, then back | No token, toast or count leaks; lines equal a fresh routing every time |
| Space and the replay button within the toast's time; pointer on the toast 9 s; focus on it 6 s; Take back; publish again (`toast.py`) | Toast stays; pauses; "Taken back. v6 brings back what v4 showed."; v7 publishes |
| Double click on Publish; L under the check; Tab inside the check | One publication; nothing; focus cycles Cancel, Publish |
| Keyboard only (`kbd.py`, `misc.py`) | L opens and focuses the centre; arrows move between cards and lanes; Enter selects and puts focus on the first tool; Esc returns to the card, then clears, then closes; the drawing is one Tab stop; chooser by arrows and Esc; Ctrl+Z and F6 reach the way back |
| Selecting a card | Same DOM nodes for all cards and lines, no line animation starts, focus stays |
| Contrast from the tokens in all three themes (`contrast.py`, 25 pairs) | 0 below the limit. Draft stamp 7.3 / 6.3 / 7.9. Toast hairline 9.6 / 6.6 / 9.0 |
| Replay length and frames (headless Chrome, not a laptop) | 11 tokens: 1.22 s of travel, 2.06 s with the settle. 61 frames a second, worst frame 17 ms, also in the hub scene |
| Colour values outside the three theme blocks | None |

Not tested: a screen reader, any browser but Chrome, frame rate on real hardware with 40 cards.

## The 15 decisions

1. **Start on the asset.** Done. Asset bar (kind, title, one stamp, owner with face, mark, accent) over a paper with one block per part and a source line under each. Mark or L: the paper shrinks into the centre card in 200 ms, lanes arrive from their sides, lines draw after. Esc or Close grows it back in 120 ms. Open, the bar says LINEAGE and the mark leaves; counts are on the lane labels only.
2. **The mark.** Done: rest, a part needs review (left half amber and thicker, words), you hold a part (tick on the left, hollow token when a newer version waits), someone holds this (tick on the right), cannot follow (right half and a cross in the bad token, words), nothing either way (dashed, no numbers), counting ("5 of 14"), count stopped ("200+"), phone (`3 · 14`). It is left-aligned, so nothing beside it moves while it counts. Atlas tooltip on hover and on focus, pen ring.
3. **Two rulers.** Done. Top: tick ruler, three lane names on one baseline, columns top-aligned under it. Bottom: replay control, one tick per version (at most six, then a stub), current in ink, summary as the current tick's label. Selecting a card swaps the bottom ruler's content for the reading line. No popover exists.
4. **Selection.** Done: corners travel in, the path turns ink. A keyed patch updates cards in place; lines are keyed and draw only when first created.
5. **Routed lines.** Done: square orthogonal hairlines, open dot at the start, arrowhead at the end, gray at rest. Routed from layout boxes, so a lane that is still arriving does not bend them; re-routed on every resize.
6. **Cards.** Done at 240 px (220 px under 1010 px). Centre: drawing and one version line. Owner group is one object with face, name, "3 of 3 follow"; rows carry neither face nor version. Fine is quiet. Stamps are the `.stamp` of sheet 1 with a shape per state: Held (tick), Needs review (half square), Cannot follow (struck square), Draft (hollow). A part of a part is drawn under its parent with full title and owner. "3 MORE · NOT YOURS TO SEE" is one hatched card.
7. **One hold grammar.** Done: line, hollow token if a newer version waits, tick, gap. Same on both sides, in Mia's scene and in the mark. A hold with no newer version shows tick and stamp and offers Follow again. "Hold everything" is a plate in the bar for the owner; its reverse is "Follow everything again"; both have Undo.
8. **Publish check.** Done with the sentences as ruled. The bar's button turns gray while it is open. Focus on Cancel, trapped. Faces inline. The three unseen assets are only counted.
9. **Replay.** Done: ink tokens, 60 ms apart, 480 ms a line, the ease-out preset read from the CSS token, the spring on the token, hollow at a tick, struck square in the bad token for "cannot follow" (its stamp is stamped on at that moment), owner counts run, summary writes itself and stays. No token goes to the unseen card. Any click, Esc, scene switch or resize ends it at its end state. On the asset page the mark counts instead.
10. **Scenes.** Done, five, in a strip marked "Prototype controls · not part of Atlas", with a hint line per scene.
11. **Walking.** Done for the five assets whose data is complete (Automation pricing, Keynote Zurich, the copy, Platform overview, Churn by segment). The card glides to the centre; Back returns with selection and open groups.
12. **List.** Done: captioned groups (Made of, Used in, The original or Copies), exceptions first, owner shown once per run, stamps, the drawn-through part indented with "Inside ...", row tools, summary as footer. Automatic under 900 px. Under 640 px: two-row bar, `3 · 14`, no Publish, Hold, Ask or Add.
13. **Keyboard and tooltips.** Done, see the table above.
14. **Stamps explained.** Done: every stamp has a sentence for this asset; the bar's stamp is focusable.
15. **Bugs and contrast.** See below.

## Review points closed

Designer, section 7: all 21. 1, 8 (no popover). 2, 3 (replay cancels and re-routes). 4, 5 (in-place update, focus). 6, 17, 18, 19 (mark). 7 (hold visible, Follow again; no "Hold at v0"). 9, 10 (phone, titles wrap instead of being cut). 11 (toast pauses; room is kept for it under a list). 12 (L is ignored under the check, ends a replay cleanly). 13 (nothing is kept only in the DOM). 14 (no stubs; Back). 15 (Use the original moves the reference, glides to the original, Undo). 16 (`--shade` token). 20 (one sentence per accessible name). 21 (the switch sets; it says "set by the system").

User, section 6: all 18. Also from sections 3 to 5: Hold everything (3.1), before and after as my story shows it (3.2, for a held part only), stamps explained (3.5), version numbers left off fine cards (3.6), the result is kept (3.7), hold is a labelled plate (3.8), the publisher can ask the owner from a stuck or held use (3.9), said once (3.10), the replay never blocks (3.12), wording (3.13: no "Built from scratch", the year is written, "+ 1 more" is gone). Scene 3 now has a viewer (Joe Tanaka), a published copy and a story that is not otherwise in the data.

Architect, what the screen may claim: "12 of 14" is gone; three buckets plus "not yours to see" without a state; "follow and show v5 from now on"; Take back says v6; the mark's tooltip gives counts and no part name.

Designer, sections 2 and 3: one lime per surface, faces with rings and the assistant's square, no bordered chip, tooltips, rulers, rails, motion from presets with faster exits, phones read-only, fixed card widths, amber means review only. Type in the product is 16, 14, 13 and 11 mono; the paper's own title (28, on a phone 22) is content.

## Still open, and why

**Not built**
- The address does not change, so the browser's Back does nothing. Only the Back control in the bar works.
- No zoom, pan or fit. The hub is taller than a laptop window and scrolls; the reading line sticks to the window's bottom so it is always in view.
- No "how far" and no "only what needs attention". One step each way, plus the drawn-through problem.
- The publish check covers the centre card and does not stand hollow tokens on the lines as a preview. Its reach is sentences, not the one-row-per-owner fan.
- Take back does not play in reverse. It happens at once.
- No date on "Hold everything", and no "2 parts changed while held". This is the user's main wish and only half met.
- No change card for a part that has already changed in my asset. Before and after exist only for a part I hold.
- No variant (a copy that keeps following except where I changed it). "Use the original" assumes the copy still equals v3 and says so.
- Clicking an earlier tick on the ruler does nothing.
- Surfaces outside this view: search rows, the real picker, Confirm, the inbox, loading, timed out, offline.

**Stand-ins**
- Ask sets a state and shows a toast. No comment is written.
- "Open" is left out instead of faked. The way to another asset is "Show the lineage of this", on five assets.
- The chooser is a menu with two rows, not the asset picker.
- Who is "here" (the ring) is fixed per scene.
- The count stop at 200 is a flag. The list renders all 208 rows at once, unpaged, with no search or sort.
- The asset page is a schematic paper. Its bar has no Read, Edit or More.

**Judgement calls the owner may overturn**
- "Follow everything again" is three words on a plate; the rule says two.
- The line draw and the face ring animate a stroke offset, as Atlas's own face ring does. Everything else moves position, size or opacity.
- With the ease-out preset the tokens cover most of a line in the first third of the 480 ms. It reads as a dart, not a glide.
- A story that nothing uses has an empty right half. The drawing still earns less than the list for Mia.
- "Use it in…" is the accent in the empty state; "Add a part…" is the plate.
- The row that cannot follow keeps an empty second line for about a second during the replay, until its stamp lands.
- In a list longer than the window the toast floats over rows while it shows.
- Under 640 px the bar is two rows and the owner is a face without the name.
- The lane label says "5 PEOPLE" as ruled; it counts only owners the viewer can see.
- Fonts come from the CDN; offline the file falls back to system fonts.

# Citations

- The prototype: `planning/Research/RS-53-governed-reuse-trust-reuse/outputs/prototype/asset-lineage-v2.html`.
- This topic: [lineage concept](../outputs/2027-01-01-lineage-concept.md), [product designer review](2027-01-01-lineage-review-product-designer.md), [presales user review](2027-01-01-lineage-review-presales-user.md), [enterprise architect review](2027-01-01-lineage-review-enterprise-architect.md), [experience design](2027-01-01-lineage-experience-design.md).
- Paths such as `proto/test/` and `proto/final/` name the builder's scratch space; the first version and the test scripts are not in the repository.
