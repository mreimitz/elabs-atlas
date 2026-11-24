# Story map: the card's panel button always answers Update Log

## 2026-11-24

* **Owner step moved**: milestone 1 (the reviewer's own steps for "Inspect does not work", then reproduce or close as not reproducible) needs the reviewer of 2026-11-20, so it moves to DG-123 (pilot acceptance), which is tracked outside this repository; the supervisor carries it in the owner summary. Every other milestone is met on main (0a31872a: Details focuses the panel heading and pulses when the panel already shows the card; `story-studio-ui.test.mjs` DG-385 test with fail-without-fix proof; `buildModeWalk` presses Details on a document excerpt card). The item retires (owner decision 2026-10-11: a step only the owner can do moves to DG-123).
* **Completion**: Marked done, moved to Roadmap/completed/, documented in DC-05. 0 milestone(s) ticked. (task board waived)

## 2026-11-23

* **Owner decisions**: the card's button is named "Details" with the panel icon (RS-34 decision D7 settled). A card gets no second control to open its linked asset: the scene panel already has "Open asset", and a second card control would add a control the design target does not show.
* **Built**: Details selects the card, opens the panel on its scene tab and moves focus to the panel's heading (the scene, section or shared section title, now a level-3 heading). Pressed while the panel already shows that card, the panel's ring lights once and fades; under reduced motion the tokens' backstop removes the pulse and the focus move alone answers. One store action (`details`) replaces the select-then-open pair, so the panel knows whether it already showed the card.
* **Checks**: `story-studio-ui.test.mjs` adds the DG-385 test (focus on the heading, pulse only when the panel already showed the card, none when it opens or moves to another card); it fails with all source changes reverted and with only the panel's focus and pulse reverted. `story-studio-map-browser.mjs` checks the focus after Details. The build mode walk step (`buildModeWalk`) now has a document excerpt card and presses Details on it twice, reading the panel's heading.
* **Owner or reviewer step**: milestone 1 (the reviewer's own steps for "Inspect does not work") needs the reviewer of 2026-11-20; it stays open for the owner. The report was not reproduced on 2026-11-21, and the dead-looking case (panel already on that card) now answers.
* **Not covered**: on a phone the map is read-only and the panel does not open; Details there still only selects the card.

## 2026-11-21

* **Initialization**: Created roadmap item [item.md](item.md).
