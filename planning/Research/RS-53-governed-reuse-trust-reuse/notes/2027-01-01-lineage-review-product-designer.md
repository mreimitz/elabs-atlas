---
type: "Research Note"
title: "Lineage review: a product designer"
description: "Critical review of the first lineage prototype by a principal product designer profile against the twelve acceptance criteria of the experience design and the owner's interface rulings: two pass, five partly, four fail; violations, craft problems by severity with computed contrast, where it is still a sketch, what must be kept, the ten first changes and twenty-one bugs. A subagent review; its judgments are its own."
tags: ["research", "note", "RS-53"]
timestamp: "2027-01-01T14:00:00Z"
status: "review"
---

# Lineage review: a product designer

Reviewer: principal product designer. 1 January 2027.
Object: `/home/claude/rs53/proto/asset-lineage.html`, judged against `ux.md` (sections 0, 2, 3, 6, 7, 10), the editor-parts sheets 1, 2, 8, 9, `DESIGN.md` and `ui-controls.md`.

**Verdict.** The idea is right and two details are original (the tick with the parked token, the dimension mark). The execution is a diagram page with popovers. The owner will reject it as it stands: scene 2 opens with a popover on top of the asset, the publish step shows two lime buttons, twelve lime squares fly at once, the same facts are written three and four times, and it breaks below 1000 px. Four of the twelve criteria fail, five pass in part, two pass, one cannot be judged.

**What I did.** Drove the file in Chrome with Playwright: all four scenes, drawing and list, three themes, the prototype's reduce-motion switch and the system setting, keyboard only, widths 1440, 1280, 1000, 800, 390. Scripts and about 90 screenshots are in `/home/claude/rs53/review/` (`widths.py`, `travel.py`, `themes.py`, `keyboard.py`, `bugs.py`, `motion.py`, `overlap.py`, `audit.py`, `zoom.py`, `shots/`).

**Not done.** Frame rate was not measured. The 214-use scene, the walk with Back, the picker, Confirm, the change card, the source line on embeds, search rows and the problem states do not exist in the prototype, so they are not judged. Contrast is computed from the tokens, not sampled from pixels.

---

## 1. The 12 acceptance criteria

| # | Criterion | Verdict | Evidence |
| --- | --- | --- | --- |
| 1 | Ten seconds each | Partly | Scene 2 opens with the card covering 70% of the centre at 1440 and 1280, 89% at 1000. The part that worries is amber and readable at 1440, but its owner is only "LF" in 8 px type. At 1000 px its title is gone, at 800 px it reads "P". Scene 1: "12 of 14" exists only in a toast that leaves after 10 s; afterwards the screen says 14. The two that did not get it are visible; why "cannot follow" is only inside a popover |
| 2 | One state, once | Fail | Scene 1: title 2x (bar, centre), owner 2x with two faces, "3" and "14" 2x (mark, lane labels) and 3x with the sheet open, "v4" 11x on the right. Scene 4 after Use it in: Anna Keller 4x with four faces, "draft" 3x plus "not published yet". One hold is marked six ways |
| 3 | One accent | Fail | Sheet open: "Publish v5" and "Publish" are both lime (all widths, all themes). During the travel up to 12 lime tokens are on screen |
| 4 | Bar discipline | Partly | Four controls, all icons except the accent. But the mark sits in the bar of the view it opens and does nothing there. No Close, no "how far", no "only what needs attention". The bar wraps to 2 rows at 800 (91 px) and 4 rows at 390 (157 px) |
| 5 | Theme proof | Pass | No colour value outside the three token blocks. Every colour changes in Dark and Another brand. One flaw: the floating shadow is mixed from `--ink`, so in Dark it is a light halo |
| 6 | Motion budget | Partly | Travel runs 1.73 s in total, under the cap. One line takes 800 ms, the spec says 480. The easing is hand-written in the script, not a preset. Border colour, stroke colour and a brightness filter also animate. 214 uses and frame rate: not built, not measured |
| 7 | Reduced motion | Pass | Switch and system setting both give the same end state as with motion (text, parked tokens, lit lines compared). Nothing moves |
| 8 | No hairball | Not shown | The 214 scene does not exist. At 14 uses, 12 curves already leave from one pixel and run as one cable along the right column |
| 9 | Keyboard | Fail | The drawing is 15 Tab stops, not one. No arrow keys. Enter on a card drops focus to the page body; the card's buttons are 16 Tabs away. The list has no focusable element. L switches drawing and list, it does not open Lineage. The mark has the browser's default ring |
| 10 | The empty state acts | Partly | "Use it in…" works and a line draws. It asks nothing and always picks Launch story. The slot is swapped, the lane label jumps 20 px. The left slot offers nothing |
| 11 | It looks like Atlas | Partly | Dotted grid, corners, hatch, dimension line, mono capitals, no card shadows: yes. Missing: tick ruler, rails, publication ruler, open dot and arrowhead on lines. Card states are a new lower-case mono line with a dot, not the stamp. Fourteen rounded white rows and a rounded popover read as a generic node list |
| 12 | Faces | Fail | Names without a face: the toast ("held by Mia Brandt"), four rows of the publish sheet, the toast in scene 3. The faces are plain washes: no ring in the person's hand, no spark on the assistant's square |

---

## 2. Violations of the owner's rulings

**One lime mark on a surface**
- `#pub` "Publish v5" and `.sheet [data-act="publish"]` "Publish" together.
- `.wires .pulse`: the tokens are filled with `--pen`. Up to 12 at once.
- After publishing, the toast's lime hairline is fine on its own.

**A state is said once**
- `.focus h2` and `.focus .row` repeat `#title` and `#owner` from the bar, 60 px below it.
- `#hL`, `#hR` repeat the numbers of `#strip`. The sheet's `.dim` says them a third time.
- `.nd .ver` "v4" on every right card.
- `.nd .q` "confirmed 2 weeks ago", "published" on every fine card. Fine should be quiet.
- Draft: stamp "DRAFT" in the bar plus "NOT PUBLISHED YET" in `.focus`. Scene 3 card: "published" and "draft" side by side.
- Owner group header `.gh` (face, name) plus a face on each card of that group when there are six or fewer uses.
- A hold on the right: blue dashed line, blue tick, hollow token, the word "held", a blue dot, a blue "v4". Six signs.
- Hold has five spellings: "held", "held here · v5 exists", "Held at v4 by", "stays at v4. Mia Brandt holds it", "v4 (held, v5 exists)". The approved stamp is "Held at 4".
- The popover `.card` repeats kind, title and owner of the card it sits beside.
- Scene 4: "0" in the mark, "MADE OF 0", "Built from scratch", and the same three times on the right.

**Wherever a person appears, their avatar appears**
- `.toast span`: "1 is held by Mia Brandt".
- `.sheet li`: Mia Brandt, Joe Tanaka, Lena Fischer as text; the faces stand in a separate row without names.
- Scene 3 toast: "Anna Keller's versions".
- `.card p`: "Joe Tanaka is told" (the face is in the header, so this one is arguable).

**No element with its own border on everything**
- `.card .wt` "Asked. Waits for…": a dashed box inside the popover.
- `.more` "+ 1 MORE": a dashed bordered chip with its own line. It is 24 px high and hides one 32 px card.
- `.empty` holds a gray button inside a dashed box inside the dotted canvas.
- `.nd.sel`: ink border and four corners. The sheet says corners and the name, never a box.
- `.nd.gate::before`: the tick is drawn as a bar on the card's left edge. It reads as a coloured left border, which `ux.md` 2e forbids.

**Toolbars are icons with the text in a tooltip**
- The tooltips are the browser's `title`. They appear after a second, never on keyboard focus, and not in the Atlas style. The crosshair ("Show the lineage of this"), the pause ("Hold at v7") and the circular arrow ("Play the record again") cannot be guessed.

**Keep the hairline drafting elements**
- Tick ruler: absent. A single 9 px tick before each lane label stands in for it.
- Rails: absent. Publication ruler: absent.
- Registration crosses: four, in the corners, at 55% opacity, 1.85 to 1 on the canvas. Decoration only; none marks where a replay starts.

**Motion from named presets**
- `travel()` uses its own ease-in-out and 800 ms.
- Every render replays the `draw` animation on every line.
- Nothing has an exit: card, sheet and toast vanish at once. The sheets say 90 to 110 ms.
- "Follow again" moves nothing. The spec's release of the parked token is not there.
- `.nd.land` nudges the whole card 3 px sideways. The spring belongs to the token that lands.

**Phones are read-only**
- At 390 px "Publish v5", "Follow again", "Use it in…" are offered.

**WCAG 2.2 AA**
- See keyboard, focus and toast timing in sections 3 and 7.

---

## 3. Craft problems, by severity

### Blocking

1. **The popover covers the subject.** Scene 2 at 1440, 1280 and 1000: the card lies on the centre asset and on the held line it explains. Scene 3 at 1440: it covers the only card of the right column and its lane label. Scene 1: it covers the copy card and the amber line. It has no pointer to its card.
2. **Below 1000 px it falls apart.**
   - 1000: the drawn-through part loses its title. Status lines are cut without an ellipsis ("confirmed 2 we").
   - 800: the bar wraps; the Publish button lands alone on the left, its sheet opens on the right. "Sales academy · module 3" becomes "Sal…" once "cannot follow" appears. "needs review · due 12 Nov" loses the date. Scene 3's popover is cut off 33 px at the left edge.
   - 390: the right column is outside the frame and cannot be scrolled. The popover is cut. The list loses its last two columns, "Version shown" and "State".
3. **The line fan.** All lines leave the centre from one point. Twelve curves become one dark cable hugging the right column. Held and stuck lines disappear inside it. At 800 px the cable is 10 px wide. No open dot, no arrowhead: direction is only implied.
4. **Nothing is anchored.** Three lane labels sit at three heights: 370, 352, 142 px at 1440 in scene 1; 351, 342, 338 in scene 4. Columns are centred vertically, so every scene has a different composition and large dead areas.
5. **Every click redraws the drawing.** Selecting a card, Escape, opening the sheet: all 14 lines draw again from the centre (`shots/flicker-combo.png`).

### Serious

6. **Card proportions.** Right cards are 412 px wide for a title and "v4". Left cards 374 px. At 1280 they are 330 and 300. Width follows the window, not the content. The spec's card is 232 by 64.
7. **Type.** Seven sizes: 18, 16, 15, 14, 13, 11 mono, and 8 to 10 px initials. 15 px is not on the Atlas scale. Two mono styles: capitals at 0.04em and lower case at 0.02em. The lower-case mono status line looks like code.
8. **Initials at 8 px** in the 20 px faces. Contrast passes, legibility does not.
9. **After publishing, followed lines stay ink-black.** The fan becomes the heaviest thing on screen, and in Dark it is a bundle of white cables. A finished event is shown as a permanent state.
10. **Amber means two things:** "needs review" on the left and "cannot follow" on the right, same colour, same dot.
11. **The hold is drawn differently on the two sides.** Right: tick and parked token. Left, in Mia's own scene: neither. The signature element is absent from the scene about holding.
12. **The mark shifts.** "14" becomes "0 OF 14" and the mark jumps 35 px left, then back. The bar is 52 px; Atlas bars are 48.
13. **The list is a default table.** "Made of" and "Used in" repeated in 14 rows. No stamps, no colour, no grouping by owner. Held and Cannot follow look like every other row. The owner cell sits 3 px above its row. No action on any row. The toast covers the last row.

### Contrast (computed from the tokens; neutral / dark / another brand)

| Pair | Neutral | Dark | Brand | Judgement |
| --- | --- | --- | --- | --- |
| Mono labels (`--mut`) on a card | 5.97 | 5.04 | 5.94 | Pass |
| Mono labels on the canvas | 5.71 | 5.98 | 5.60 | Pass |
| Amber text on a card | 6.31 | 6.51 | 5.81 | Pass |
| Amber line, tick, token on the canvas | 6.04 | 7.71 | 5.47 | Pass |
| Blue text on a card | 6.29 | 6.80 | 5.39 | Pass |
| Blue line, tick, token on the canvas | 6.01 | 8.06 | 5.08 | Pass |
| Draft stamp on its plate | 4.92 | **4.09** | 4.91 | Fails 4.5 in Dark |
| Lines (`--edge`) on the canvas | 3.36 | 3.73 | 3.42 | Pass, just |
| Card hairline on the canvas | 1.38 | 1.83 | 1.37 | The only edge of a card; card fill against canvas is 1.05 |
| Toast hairline (lime) on white | **1.42** | 8.42 | 6.01 | The time left to take back is invisible in Neutral |
| Token fill (lime) on the canvas | 1.36 | 9.97 | 5.66 | Saved by its ink outline |
| Focus ring on a card | 7.51 | 8.42 | 6.01 | Pass |
| Face initials on their wash | 5.6 to 7.2 | 4.7 to 5.3 | 6.0 to 7.7 | Pass, at 8 px |

Amber and blue pass everywhere. The weak points are the Draft stamp in Dark, the lime hairline in Neutral, and that a card is separated from the canvas by a 1.4 to 1 hairline only.

### Focus, targets, timing

- Focus ring: the pen ring on cards and buttons. The mark (`#strip`) is missing from the rule and gets the browser's ring (`shots/kb-focus-combo.png`).
- Targets: nothing under 24 px. Smallest: "+ 1 MORE" at 74 by 24. The tick and the parked token are not targets and have no text for assistive technology.
- Accessible names run together: "Keynote Zurichheldv4"; the mark reads "1 needs review314".
- Travel: first token at 266 ms, last lands at 1720 ms, toast at 1733 ms. In the first 500 ms five tokens sit on each other at the root.
- Toast: 10 s, does not pause under the pointer or on focus, leaves while the pointer is on it. WCAG 2.2.1.
- Publish sheet: `role="dialog"` without a focus trap. Tab from Publish leaves the page. Focus lands on Publish, so Enter twice publishes to 14 assets unread.

### Resize and the travel

- Resize at rest: lines and the card follow. Good.
- Resize during the travel: lines and tokens keep the old coordinates, and stay wrong after it ends until the next click. The right lane label wraps into a column at the edge (`shots/bug-C-end.png`).

---

## 4. Where it is still a sketch, and what first class needs

**It does not start from an asset.** The prototype is the Lineage view and nothing else. The mark sits in the view's own bar and does nothing. First class: the scene starts on the asset page; the mark is the one new thing in its bar; the mark or L shrinks the sheet into the centre card in 200 ms; Esc grows it back; the address changes so Back works.

**The lineage view.**
- One tick ruler across the top. The three lane names hang from it on one baseline. Columns start under it.
- One publication ruler along the bottom: a tick per version, the current one in ink, the replay control at its left, and the summary `V5 · REACHED 12 OF 14 · 1 HELD · 1 CANNOT FOLLOW`. It stays when the toast has gone.
- Lines as a bus: one trunk out of the centre, one spur per owner, short spurs to cards. Open dot at the start, arrowhead at the end. Only the selected path in ink.
- Cards at a fixed width near 232 px. The owner group is one object: face, name, "3 of 3 follow". Members sit under it without their own face and without a version. An exception stands outside its group.
- The centre card shows a small drawing of the asset and one version line. Title, owner and stamp are in the bar.
- Fit, zoom and pan. The 214 scene. The walk with a glide and Back.

**The mark in the bar.**
- Wider line (about 96 px), fixed total width, tabular figures, so nothing shifts while it counts.
- All states of `ux.md` 2a: you hold a part (tick on the left half), cannot follow (amber on the right half), nothing either way (dashed, no zeros), loading, could not count. Today Mia's mark does not show her hold, and Anna's does not show "cannot follow".
- The Atlas tooltip, also on focus. The pen ring. One sentence as its accessible name.

**The travel.**
- Tokens leave from separate ports or peel off the trunk. Ease out. 480 ms a line.
- The token lands with the one spring; the card does not move. The held token slows into the tick without a bounce and turns hollow.
- The owner's count runs "0 of 3" to "3 of 3". The summary writes itself on the ruler.
- Afterwards every line is gray again. What remains: new numbers, parked tokens, the summary.
- Tokens in ink, so the lime stays free.
- Take back plays it in reverse, faster. Follow again releases the parked token. Hold presses the tick like a stamp.
- It survives a resize and a scene change.

**The cards that open.**
- Not a popover. Selection is corners, the name, and a strip of four tools attached to the card, arriving 40 ms after the corners, as sheet 2 shows.
- The one sentence of explanation stands on the line, at the tick: `HELD AT V4`, with Mia's face.
- Details belong to the hover card that exists. The before and after (v4, v5) is the best content here; it should be the change card of `ux.md` 2f, drawn as my asset shows it.
- "Cannot follow" needs a way out for the publisher: see what broke, ask the owner. Today it is a dead end.
- If a floating card stays: never on the centre, never on its own line, no repeated title and owner, focus moves into it and back, it leaves in 100 ms.

**The publish step.**
- The anatomy of sheet 9.5: what changed, who is reached, what is not ready, "You can take this back", lines checked 60 ms apart, a dashed rule.
- One row per owner: face, name, count, the exception. Not five bullets with coloured squares.
- One accent. The bar's button is not lime while the check is open.
- The map is the preview: while the check is open, the tick and the hollow token already stand on the lines that will stop. The check does not cover the right column.
- On Publish the check folds into the toast and the same lines carry the tokens.

**The empty state.**
- Two hatched slots (hatch is the mark for "a place that waits"), one headline, two sentences. No zeros anywhere.
- The left slot is the reuse-first moment and offers nothing today. It should offer to add an existing part.
- "Use it in…" opens the picker with real targets. The copy must not say "Publish it and others can build on it" beside a button that uses the draft now.
- The slot becomes the first card: same box, it shrinks to the card while the line draws. No swap, no jump.

**Scene 3, the copy.** This is the owner's main pain and the weakest scene. "Use the original" changes nothing but a toast. The server's stop is not shown. First class: the copy folds into the original, its lines re-route to it, the toast offers Undo; and the moment before it, "An original exists, used in 14, owned by Anna Keller: Use it".

**Smaller signs of a sketch.** Fonts come from a CDN; offline the file falls back to the system font. "Open" is a toast. "+ 1 more" cannot be closed again. The walk shows "Built from scratch" for a part whose stub said 6.

---

## 5. What is strong and must be kept

1. **The model.** Parts left, uses right, one asset in the centre. It reads without a legend. Nobody else draws reuse this way.
2. **The tick with the parked hollow token.** One object that says "a newer version waits here". Close up it is the best-drawn thing in the file (`shots/z-combo1.png`). It is the feature's signature.
3. **The mark as a dimension line.** `3 ├──■─┃─┤ 14` with words only when something is wrong. A real drafting mark, 216 px, right in all three themes.
4. **The sentences of the publish step.** "12 assets show v5 as soon as you publish." "Keynote Zurich stays at v4. Mia Brandt holds it." Plain, honest, and they name the restricted ones as a count.
5. **A problem is drawn through.** Price list 2027 under Automation pricing in scene 2, and the hatched "3 more · you may not open them". Trouble is never behind a number; what is private is counted and not named.
6. **The discipline underneath.** Every colour is a token, three themes work, reduced motion gives the same end state, the version turns like a counter, nothing loops.

---

## 6. The ten changes I would make first

1. **Stop covering the subject.** Replace the popover with corners, the name and an attached tool strip; put the explanation on the line at the tick. Until then, place the card only in free canvas beside its node and never on `#fx`.
2. **One accent.** While the publish check is open, the bar's button becomes a gray plate or the check grows out of it. Fill the tokens with `--ink`.
3. **Keep the drawing still.** Update nodes in place instead of rebuilding columns and lines. Lines draw once when they first appear. Focus stays where it was. Re-wire from live geometry on every resize, also during and after the travel, and cancel a running travel on a scene change.
4. **Say everything once.** Centre card: a drawing of the asset and the version line only. Remove the per-card version on followed uses and the status line on fine parts. While the view is open, the bar shows the word Lineage, and the counts live on the lane labels. One face per owner.
5. **Route the lines.** Trunk, spur per owner, spur per card, ports spread on the centre's edge, open dot and arrowhead. Select a card and its one path turns ink. Followed lines return to gray when the travel ends.
6. **One grammar for a hold, on both sides.** A solid gray line to a tick that crosses the line, then nothing. A hollow token at the tick when a newer version waits. One stamp, "Held at 4". Draw it in Mia's scene and in the mark. Give "cannot follow" its own shape so amber means one thing.
7. **Two rulers.** A tick ruler on top that carries the three lane names on one baseline, columns aligned under it. A publication ruler below with the replay control and the lasting summary.
8. **Start on the asset.** Each scene opens on the asset page with the mark in its bar. The mark or L opens the view by shrinking the sheet into the centre; Esc reverses it; the address changes.
9. **Narrow widths and the phone.** Fixed card widths; from 1000 px down, drop the status line before the title, never the title. Under 640 px: the mark as `3 · 14`, the list and the summary only, no Publish, no Hold. Rebuild the list: two captioned groups, stamps, grouped by owner, exceptions first, row actions, and it fits 390 px.
10. **Keyboard, tooltips, toast.** The drawing is one Tab stop with arrow keys; Enter opens and moves focus to the tools; Esc returns it. Atlas tooltips that show on focus. The pen ring on the mark. The toast pauses under pointer and focus and can be reached with one key. Trap focus in the publish check and land it on Cancel.

---

## 7. Bugs

| # | Bug | Steps |
| --- | --- | --- |
| 1 | Card covers the centre asset | Open the file at 1440 by 900. Press scene 2. The card lies on "Keynote Zurich". Cause: `clear()` returns the blocked position when neither above nor below fits in the 600 px stage |
| 2 | Lines stay detached after a resize during the travel | Scene 1, Publish v5, Publish, narrow the window within a second. Lines, tokens and the right lane label stay at the old place until the next click |
| 3 | A running publication leaks into another scene | Scene 1, Publish v5, Publish, press scene 4 within a second. Scene 4 shows the mark "1 NEEDS REVIEW 3 … 11", a replay button and the toast "v5 published… Take back" |
| 4 | All lines redraw on every render | Scene 1, click any card, press Escape. All 14 lines draw again each time |
| 5 | Focus is lost on opening a card | Tab to "Price list 2027", press Enter. Focus is on the page body. The card's Close is 16 Tabs away. Escape does not return focus |
| 6 | The mark has the browser's focus ring | Tab nine times. `.strip` is missing from the `:focus-visible` rule |
| 7 | A hold with no newer version is invisible and cannot be undone | Scene 1, click "Revenue by plan", press the pause icon. A toast says "Held at v7". The card is unchanged, the popover still offers Hold, the list says "Held". In scene 4, after Use it in, the popover offers "Hold at v0" |
| 8 | Popover cut off at the left edge | 800 px wide, scene 3. The card starts 33 px outside the frame and lies on the left column |
| 9 | Phone width cuts content | 390 px, scene 1. The right column and any popover are clipped and cannot be scrolled. In the list, "Version shown" and "State" are cut. Publish works |
| 10 | Status lines are cut without an ellipsis; titles vanish | 1000 px: "confirmed 2 we"; scene 2: the drawn-through card shows no title. 800 px: "needs review ·" without the date, "P", "Sal…". `text-overflow` does not apply to the flex container `.q` |
| 11 | The toast ignores the pointer | Publish, rest the pointer on the toast. It leaves after 10 s. There is no other way to take back. In the list it covers the last row |
| 12 | L works under an open publish check and during the travel | Publish v5, press L: the list shows under the check. Press L during the travel and again: "+ 1 more · v5" and three dark lines are lost |
| 13 | Replay state is not kept | After publishing, open "+ 1 more" or click a card: "+ 1 MORE · V5" turns back to "+ 1 MORE" |
| 14 | The walk contradicts the stub, and there is no way back | Scene 1, click "Platform overview" (stub says 6), press the crosshair. Left says "Built from scratch", the mark says 0 and 2. No scene is marked, Back does nothing |
| 15 | "Use the original" changes nothing | Scene 3, press the lime button. Only a toast; the drawing is identical; no Undo |
| 16 | Floating shadow is a halo in Dark | Dark, click a card. `.float` mixes `--ink` into its shadow |
| 17 | The mark jumps while it counts | Publish. The mark moves 35 px left for "0 OF 14" and back at the end |
| 18 | The mark is blind to two states | Scene 2: Mia's hold is not on the mark. Scene 1 after publishing: "cannot follow" is not on the mark |
| 19 | Clicking the mark does nothing | Any scene, drawing shown, click the mark |
| 20 | Names for assistive technology run together | "Keynote Zurichheldv4"; the mark is "1 needs review314"; the faces row in the check has an `aria-label` on a plain span |
| 21 | Reduce-motion switch inverts instead of sets (read in the code, not run) | With the system setting on, the switch turns the script's flag off while the CSS rule stays on: tokens would travel while nothing else moves |

# Citations

- This topic: [experience design](2027-01-01-lineage-experience-design.md), [backend design](2027-01-01-lineage-backend-design.md), [performance design](2027-01-01-lineage-performance-design.md), [lineage concept](../outputs/2027-01-01-lineage-concept.md).
- Reviewed on 1 January 2027 against the first prototype; the second prototype is in `outputs/prototype/`. Paths such as `/home/claude/rs53/...` name the reviewer's scratch space and are not in the repository.
