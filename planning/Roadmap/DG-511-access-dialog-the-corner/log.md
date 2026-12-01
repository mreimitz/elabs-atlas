# Access dialog: the corner Close stays until a new owner is staged Update Log

## 2026-12-01

* **Initialization**: Created roadmap item [item.md](item.md).
* **Built (lead, 2026-12-01)**: The dialog hides its corner Close only while a new owner is staged (`ownerChoosing` in `src/managed/access-dialog.tsx`); the owner search alone no longer hides it. The DG-506 Public mount test now opens with the corner Close visible, stages a colleague through the owner search and sees it hidden; without the fix it fails (expected false, actual true). The Public handover walk step (`publicOwnerHandoverWalk`) gains two checks: the corner Close is there with the search shown, and gone once Chris is staged. Both milestones are met in this build; the item retires once it lands on main.
