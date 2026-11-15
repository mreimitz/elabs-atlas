# Open-source split 2d: deploy parameters through the pack Update Log

## 2026-11-14

* **Initialization**: Created roadmap item [item.md](item.md).
* **Landed**: Deploy settings (tenant, groups, registry, resource names, release task values, local sign-in setup) are read from the active pack's `deploy` section; scripts outside `pack/` name no organization. The resolved values with the organization pack are compared against a recorded table without contacting Azure (`scripts/tests/pack-deploy.test.mjs`). Builder gate on the rebased branch: exit 0. Open: the live start with each pack runs once after the catalog and starter items land; no release was made.
* **Live start**: the hosted app was started once with each pack on a throwaway database (`node scripts/dev-managed.mjs --ephemeral`, ports 5191 and 5192, 2026-11-14): both reached `/health/ready` 200 and served the home page; with the organization pack a pack icon answered 200 `image/svg+xml`. The first attempt stopped at the development seed (two example files had moved into the pack); fixed in `70e075d8a`. No release was made.
* **Completion**: Marked done, moved to Roadmap/completed/, documented in DC-09. 0 milestone(s) ticked. (task board waived)
