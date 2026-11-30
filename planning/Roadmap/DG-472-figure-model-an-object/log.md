# Figure model: an object described as data Update Log

## 2026-11-30

* **Blocked at milestone 1 (the round trip stop condition)**: six objects were written as models against the draft in the RS-15 [engine concept](../../Research/RS-15-illustration-assets/outputs/2026-11-29-live-figure-engine-concept.md) (branch `wp/DG-472-models` @ `c0bb70f4`, `src/illustration/figure/models/` with a fit report `ROUND-TRIP.md`). Three fit version 1: line-compute-store, hinged-lid-case (the lid turns about its hinge line) and turning-dial-instrument (the knob turns about y). Three do not (line-gauge, line-crate, key-family-device; each is written in its nearest version 1 form with a comment naming what it loses), for two missing fields:
  1. **Face marks.** No field draws a flat mark on a face, so the gauge's eleven scale ticks and the crate's label plate cannot be written. A thin solid is no substitute (the gauge fixture already dropped a one-unit dial that drew as a doubled ring). Proposed: `parts[].solids[].marks`, flat thin marks in the mark tone, each with a `face` (`up`, `front`, `side`) and one shape (`line`, `rrect` with `r`, or `circle` with `at`) in the face's plane; at most 32 per figure, inside the face, not on a repeat, never text.
  2. **Hero family.** `figure.hero` takes one part id, yet the draft says "only the hero (or its family) may have states" and the kit's render already accepts one family of identical hero parts; the device's six keys cannot each press. Proposed: `figure.hero` takes one part id, or 2 to 12 part ids whose solids are the same up to a move, at most one family; every part of the family has the same `states`, `on` and `clock`, written out on each.
  Draft corrections needed whatever the owner decides: the draft's example puts `crease: 2` on a repeated solid, which its own table forbids, and uses the spike's crease inset where the fixtures use 2.6. Later milestones: the model has no `dense` field for more than 16 solids (milestone 3); where a file's default hero drawing is written (milestone 5).
  **Unblocks when** the owner accepts, changes or refuses the two additions; then the draft is amended and milestone 2 starts. Behind it the chain stops: [DG-474](../DG-474-live-figures-assembly-hero/item.md), [DG-476](../DG-476-figure-styles-on-screen/item.md), [DG-475](../DG-475-figures-in-stories-and/item.md) and DG-473 stages 2 and 3.

## 2026-11-29

* **Initialization**: Created roadmap item [item.md](item.md).
