# Projects board: Kanban, cards, filters, stage moves Update Log

## 2026-10-27

* **Completion**: Marked done, moved to Roadmap/completed/, documented in DC-04, DC-08. 7 milestone(s) ticked. (task board waived)

## 2026-10-26

* **Initialization**: Created roadmap item [item.md](item.md).
* **Owner decision (2026-10-26)**: Projects ships with the held release. The item leaves the V2 backlog for the Projects track of the current plan; its `milestone` and `release` fields are removed like the other tracks' items. The owner dropped the edge on DG-154: the board has its own filters, the list view is the existing Explorer list, and on the phone the stage moves through the page's stepper or the card's menu, so nothing of DG-154 is needed.
* **Scope (2026-10-26)**: `reference_search want: "project"` moved here from DG-260, together with the `::project` directive it returns (contract §8).
* **Owner decision (2026-10-27)**: in the Explorer grid a project folder is drawn as its project card, the same card the board shows. A click selects it; a double-click or Enter opens the project page; the right-click and "…" menus, dragging and the arrow keys behave as on every tile. One project list read per grid view, matched to the tiles by folder; until it answers, or when nothing matches, the folder tile shows.
* **Follow on the card (2026-10-27)**: the card milestone stays open. Follow on the card arrives with DG-262's follows; the item stays `active` until then and is retired together with DG-262 (agreed with the supervising session, no rewording of the milestone).
* **Design notes (2026-10-27)**: a stage move on a published Public project saves the revision "Moved to <Stage>" and publishes the head in the same transaction, so earlier unpublished edits are published with it. The `project-stage` notice goes to the owner and contributors except the mover, and only when a publication exists. `::project` is a single-line directive; `show` does not change its Markdown-zip line, and the logo is written for `show=name` too. The embed reads the project's current version, not a pinned one; its Draft ribbon follows the embed's own state.
* **Gaps (2026-10-27)**: the managed server's type declarations do not yet list `project` among reference kinds; the visual editor has no settings window for `::project` (it is edited as text); Home has no Projects tile in hosted mode; the Explorer grid matches only the first 100 projects per read and shows a card's old stage until the view reloads after a board move. PDF print and a real Markdown zip of `::project` were not checked by hand.
