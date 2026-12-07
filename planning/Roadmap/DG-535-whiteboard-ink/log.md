# Whiteboard ink and Smart assist Update Log

## 2026-12-07

* **Part 1**: Shared ink and Smart assist calculations live in `src/spec/whiteboard-ink.mjs` and `src/spec/whiteboard-assist.mjs` with adjacent declarations. The new helpers accept the source's relative point tuples, brush names and optional pressure. Simplification retains endpoints, prioritizes geometric and pressure changes, and limits the result to 2,000 points at two decimal places. The outline and swept whole-stroke eraser use the same smoothed pressure geometry and rounded caps. Nominal brush widths match the existing reader (pen 1×, marker 2×, highlighter 4×).
* **Fit decisions**: Apply the proposed six-percent bounding-diagonal cutoff to the maximum distance from a fitted trace. Closed shapes also need coverage around their boundary, and use the axis-aligned shape geometry available in source. Return the shaft and both wing tips for an arrow. The fit is a proposal in the input coordinate space, and it leaves the original raw stroke intact.
* **Fixture**: `strokes-v1.json` contains 20 generated traces with deterministic variation, including all five intended no-fit cases. No recorded mouse or stylus data was available. Part 2 should run the same acceptance cases against recorded strokes and confirm the fit and latency on a physical tablet.
* **Part 2**: The existing source validates geometry, brush, width and the pressure range but has no per-stroke point cap or 300-stroke board cap. Add the capacity diagnostics and define how older over-limit boards are handled before enforcing either cap. Wire the fitted primitives, raw-stroke recovery, pointer input, tools, theme-aware rendering, undo and hosted/MCP paths. Run browser, DB, MCP parity, timing and physical device proof.

* **Part 1 review**: Arrow fitting takes the first substantial retreat from the shaft tip. A later pass over the tip can overshoot without replacing the shaft endpoint. Added generated jittered rotations and near misses for Smart assist, plus ink checks for smoothing, pressure discs, non-finite samples and eraser boundaries. The ink and spec geometry helpers still have separate segment-distance calculations until their callers can share a contract.
* **Known fitting limit**: Fitted shapes are upright. At the 6% error limit, clean rectangles can fit at roughly 3–5 degrees of tilt depending on proportions, and ellipses can fit up to roughly 10 degrees. Recheck that behavior with recorded traces.
* **Editor integration from review**: Limit the live sample buffer. Fit the simplified points at stroke finish with the same module in browser and server, and keep the raw stroke recoverable. Route reader, editor and export through `inkOutline` and compare a legacy board before and after. Apply the renderer's brush scale to selection and bounds as well as the outline and eraser. Enforce the 2,000-point and 300-stroke limits for new ink while allowing existing over-limit boards to open and save.

## 2026-12-05

* **Hardening**: Recorded that no ink code exists to extend (the feedback pen is the nearest), that the walk cannot emulate a stylus (synthetic pen events prove the path, the owner's tablet proves the feel), stated the keyboard limit honestly, and added storage limits, the interaction specification, MCP operations, a craft review milestone and an executable acceptance table. `depends_on` unchanged (DG-534): ink needs objects and saves, not snapping.
* **Planning**: Added scope, dependencies, interfaces, ownership, decisions, pass/fail acceptance, visual states and gate from RS-40 and the owner's Whiteboard decisions; see the [delivery plan](/Roadmap/plans/2026-12-05-whiteboards-plan.md).

## 2026-12-04

* **Initialization**: Created roadmap item [item.md](item.md).
