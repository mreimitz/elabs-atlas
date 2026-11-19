# Visual editor II: document design settings and artwork Update Log

## 2026-11-19

* **Owner decision: carry earlier page moves into the stored document designs**: The DG-323 fold carried artwork into the theme but not the frozen DG-178 page layouts (`hosted_design_layouts`), so once documents draw their published document design's zones (deliverable D1), a tenant's earlier moves would snap back to the defaults. Owner chose (AskUserQuestion, "Carry them over"): copy each tenant's layout rows once into its stored document designs, so documents keep their look and this item's editor shows the positions documents use. Built as deliverable F, after the theme artwork store (both touch `design-change-services.mjs`).

## 2026-11-08

* **The skeleton's notice block goes with the notice**: Themes' and stories' deep-link skeletons draw the read-only notice's block for now (DG-325, critic r10). This item adds no block of its own while documents have no notice; if the question below adds one, its skeleton needs the same block, and the block goes when owners stop seeing the notice, as DG-327's log says. The document skeleton's two pages and three settings rows are guesses from before the read, with the numbers in DG-325's log.
* **Open question, for the owner: should the documents editor show the read-only notice?** Themes and stories say "You are looking at version 1.0" in a notice; documents show only the "Published" badge. No decision settles it: concept section 6 asks for the same layout with controls absent and names no notice, and the prototype simply drew it this way (DG-325, critic r10).
* **Conflict notice in the prototype**: The shared document design editor now has the conflict state this item lists (DG-325, critic r8): a notice naming who published, a settings compare and the blocked Propose, on the `conflictBy.documents` fixture. This item wires it to real data.

## 2026-11-07

* **Initialization**: Created roadmap item [item.md](item.md).
