# Open-source split 2c: starter content and decorations through the pack Update Log

## 2026-11-14

* **Initialization**: Created roadmap item [item.md](item.md).
* **Landed**: the organization starters, templates, examples, components, starter products and the 16 the organization-derived decorations with their artwork and logo moved into `pack/<org>/`; the manifest sections `starters` and `decorations` declare them, the neutral pack keeps the 9 neutral decorations and stages no products. Staged organization starter content is file-for-file identical to before (39 files, compared by the reviewer). Reviewer round 1: FIX (five blocking, fixed); round 2 after the rebase onto the catalog work: FIX (one blocking: two test checkouts missed the new modules, fixed and rerun green). Gate on the final branch: 11069 of 11070 unit tests passed; the one failure (`story-markdown`, a file this item does not touch) passes when run alone. Open: the live start with each pack.
* **Live start**: the hosted app was started once with each pack on a throwaway database (`node scripts/dev-managed.mjs --ephemeral`, ports 5191 and 5192, 2026-11-14): both reached `/health/ready` 200 and served the home page; with the organization pack a pack icon answered 200 `image/svg+xml`. The first attempt stopped at the development seed (two example files had moved into the pack); fixed in `70e075d8a`. No release was made.
* **Completion**: Marked done, moved to Roadmap/completed/, documented in DC-09. 0 milestone(s) ticked. (task board waived)
