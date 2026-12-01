# Access dialog: the corner Close stays until a new owner is staged Update Log

## 2026-12-01

* **Initialization**: Created roadmap item [item.md](item.md).
* **Landed (supervisor, 2026-12-01)**: squashed onto main as ccfb861d in the land/482 stack (with DG-399, DG-509, DG-482 and DG-510). The supervisor's full gate was green on main f02c1d19. The landed access dialog and mount test are byte for byte the reviewed build (897984e7); `publicOwnerHandoverWalk` passed with the two corner Close checks before landing.

* **Built (lead, 2026-12-01)**: The dialog hides its corner Close only while a new owner is staged (`ownerChoosing` in `src/managed/access-dialog.tsx`); the owner search alone no longer hides it. The DG-506 Public mount test now opens with the corner Close visible, stages a colleague through the owner search and sees it hidden; without the fix it fails (expected false, actual true). The Public handover walk step (`publicOwnerHandoverWalk`) gains two checks: the corner Close is there with the search shown, and gone once Chris is staged. Both milestones are met in this build; the item retires once it lands on main.
* **Completion**: Marked done, moved to Roadmap/completed/, documented in DC-08. 0 milestone(s) ticked. (task board waived)
