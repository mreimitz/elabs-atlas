# Calm flow lines for architecture Update Log

## 2026-10-26

* **Completion**: Marked done, moved to Roadmap/completed/, documented in DC-05. 3 milestone(s) ticked. (task board waived)

## 2026-10-25

* **Merged**: `wp/DG-242-lines` fast-forwarded to main at `3581e4b8` (`80dc7790`..`3581e4b8`) after one review round (PASS). Architecture flows draw one neutral gray (`--flow-edge`, chroma 0, at least 3:1 on every fill) at 1.5 px for every kind; kinds differ by head and dash only (access is now dashed); a small open circle marks where a flow leaves and a head where it arrives; green only on focal flows; the DG-236 `--link` cross-zone tone and the port dots are removed (owner decision 2026-10-25). Legend swatches match, including the other kinds' swatches at `var(--muted-foreground)` and association `5 4`. The rebase onto DG-243 had one conflict in `data-flow-edge.tsx` (the removed `useFlowMotionReduced` line), resolved by the lead; the lead's gate on the rebased branch passed in 271 s. Revert proof was inconclusive for `calm-flow-lines` because base lacks the new module; the implementer proved the 12 new tests against a stub. Open: `--flow-edge-strong` stays blue for the marketecture arrow, compiled `zoneTone` is dead data, `useConnectedPorts` callers are dead branches. The walk steps 21b2 and 21c2 and the gateway captures in a browser on merged main were not run.
* **Initialization**: Created roadmap item [item.md](item.md).
