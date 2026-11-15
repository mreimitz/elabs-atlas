# Open-source split 2b: catalog seed and icon packs through the pack Update Log

## 2026-11-14

* **Initialization**: Created roadmap item [item.md](item.md).
* **Landed**: organization catalog files, vendor parts, curation data and icon folders moved into `pack/<org>/`; the manifest sections `catalog` and `icons` declare them, the neutral pack declares none. Core catalog and icon code reads the active pack; ids and icon URL paths are unchanged with the organization pack (existing catalog and icon baselines pass unchanged). Reviewer round 1: FIX (four blocking, fixed). Gate on the fixed branch: 11042 of 11049 unit tests passed, one failure (a reviewed source pin broken by a comment-only edit), reverted and its test file rerun green. Open: the live start with each pack.
* **Live start**: the hosted app was started once with each pack on a throwaway database (`node scripts/dev-managed.mjs --ephemeral`, ports 5191 and 5192, 2026-11-14): both reached `/health/ready` 200 and served the home page; with the organization pack a pack icon answered 200 `image/svg+xml`. The first attempt stopped at the development seed (two example files had moved into the pack); fixed in `70e075d8a`. No release was made.
* **Completion**: Marked done, moved to Roadmap/completed/, documented in DC-09. 0 milestone(s) ticked. (task board waived)
