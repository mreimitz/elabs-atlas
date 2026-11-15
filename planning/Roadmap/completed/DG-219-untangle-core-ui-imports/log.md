# Untangle core-to-UI imports so a change reaches fewer unit tests Update Log

## 2026-10-28

* **Completion**: Marked done, moved to Roadmap/completed/, documented in DC-08. 1 milestone(s) ticked. (task board waived)

## 2026-10-27

* **Owner decisions**: milestone 2 is a ratchet over today's exact list of core-to-UI imports (a new one fails, a vanished listed one fails until removed from the list); the largest import cycle is bound at exactly its measured size after the cuts, 36 files, no margin, may only shrink (61 was the simulated value). The hosted walk for milestone 4 runs once on merged main. See [item.md](item.md), "Owner decisions (2026-10-27)".
* **Measured**: after the cuts, 122.0 tests per change on average and 8.5% of changes past 60% (from 144.1 and 9.1%); the earlier 2026-10-24 figures predate the gate selection fix of 2026-10-25 (1d5666ac). See [item.md](item.md), "Measurements".

## 2026-10-26

* **Release scope**: owner decision 2026-10-26 (about 15:05): never-started items without a release now hold this release, this item among them; Presentations (DG-223 to DG-230) does not. See [the current plan](/Roadmap/plans/current.md), "Release scope (2026-10-26)".

## 2026-10-24

* **Initialization**: Created roadmap item [item.md](item.md).
