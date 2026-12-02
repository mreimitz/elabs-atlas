# Rewrite git history to remove the former organization's name before going public Update Log

## 2026-12-02

* **Owner decisions on going public (2026-12-02, relayed by the supervisor elabs-atlas-75; recorded by lead c1)**:
  1. Prepare going public now. This item's history rewrite runs in tonight's quiet window, and the owner gives an explicit yes before the force-push.
  2. The GitHub Actions workflows CI and Release are switched back on after the repository is public (this lifts the 2026-11-06 billing decision once public).
  3. GitHub Discussions are on (switched on 2026-12-02; the API reports `hasDiscussionsEnabled` true, with the Q&A and Ideas categories). The community files route questions and proposals there and keep bugs on issues (DG-405).
  4. Private vulnerability reporting is on: GitHub returns 404 for it on a private repository, so it is switched on right after the public flip. `.github/SECURITY.md` already points reporters to it.
  5. The first public release is version 1.0.0, at the public launch.
  6. The components library is already public under the MIT licence, with issues on; RS-35 decision 5 is met and needs no work here.
* **Open owner question before tonight's rewrite (lead c1, 2026-12-02)**: this item removes the former organization's name only. DG-405's history scan (2026-11-29) found two things it does not cover: every commit carries a personal author and committer address, and the 54 run logs and hand-off notes removed from the tree are still in history. Whether the same rewrite also replaces the commit addresses (for example with a GitHub no-reply address) and drops those paths is the owner's call, asked on 2026-12-02.
* **Post-flip checklist (owner or operator, in this order, right after the repository is made public)**:
  - [ ] Switch on private vulnerability reporting, then open the Security tab's "Report a vulnerability" once to see the form.
  - [ ] Switch on secret scanning with push protection.
  - [ ] Enable the CI and Release workflows.
  - [ ] Protect `main` (no force-push and no deletion after the rewrite; required checks once CI runs).
  - [ ] Publish the first public release, 1.0.0, with its release notes.

## 2026-11-21

* **Initialization**: Created roadmap item [item.md](item.md).
