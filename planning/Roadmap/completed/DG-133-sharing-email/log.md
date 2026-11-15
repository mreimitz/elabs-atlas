# Sharing email and branded Atlas emails Update Log

## 2026-10-14

* **Live step moved to DG-123**: Real delivery through Microsoft Graph Mail.Send in the corporate tenant, with the sharer's one-time consent, moved to the pilot acceptance item DG-123; it is not claimed here. Every milestone is ticked and the work is on `main` (merge `abc7cc68`), so the item retires with that step named as a gap.
* **Completion**: Marked done, moved to Roadmap/completed/, documented in DC-08. 0 milestone(s) ticked. (task board waived)

## 2026-10-12

* **Renumbered from DG-131 to DG-133**: `main` gave DG-131 to the folder import item (retired into DC-08) and DG-132 to the move warning while this branch was open, so the tool allocated DG-133 on merging `main` into `wp/email-design`. Every sharing-email reference to DG-131 in code, tests, contract and schema now says DG-133; the folder import references keep DG-131. Owner chose on 2026-10-12 to merge this item into `main`.

## 2026-10-11

* **Initialization**: Created roadmap item [item.md](item.md).

* **Owner decisions (2026-10-11)**: Email design follows the sign-in screen, bright or dark with the reader's mail program, with the organization logo; no details box, no "button not working" link, no sheet caption. Always, automatically: every person a saved share adds is emailed from the sharer's own mailbox; groups, "everyone signed in", role changes and removals get none; Microsoft consent is asked once. Built on the invitation email (DG-130) on `wp/email-design`, merged with that work and `main` before it lands.

* **Delivered on `wp/email-design` (2026-10-11, not yet committed)**: One email renderer for invitation and sharing emails (`server/managed/atlas-email.mjs`, inline organization logo and blueprint panel in `email-images.mjs`), bright and dark. Server: `POST /api/v1/folders/{folderId}/grants/email` (contract, schema `ShareEmailRequest`/`ShareEmailResult`, audit record), sent through delegated Graph `Mail.Send` from the sharer's mailbox, at most 30 people per request; 403 `consent-required` without the sharer's consent; where email is not available (application directory access, test sign-in) every person answers `not-sent` with 200, never a server error; long folder names are shortened with "…". Browser: the share dialog emails only people the save added and reports each outcome; the consent sign-in opens once and the waiting email is sent once afterwards (`src/managed/share-email.ts`). Hosted browser walk step 10 adds a person by name, sees exactly one request naming that person and the "could not email" notice, and sees no request for "everyone signed in" or removals.

* **Gates (2026-10-11, uncommitted tree on `228d3f03`)**: `pnpm check` exit 0 (3638 tests, 3636 pass, 2 skipped, 0 fail); `pnpm format:check` clean; `pnpm planning:check` OK; invitations database integration 6/6; sharing-email unit tests 13/13; hosted browser walk 478/478 including the four new sharing-email checks; `pnpm build:managed && pnpm image:managed && pnpm smoke:managed` exit 0. Email renders checked bright and dark.

* **Open before retirement**: real delivery through Microsoft Graph `Mail.Send` and its user consent in the corporate tenant are not proven (live evidence belongs to DG-123). The MCP folder-sharing tool sends no sharing email (API-key callers usually hold no delegated token); milestone 3 stays open until the owner decides. Not yet merged with `main`. Status stays `active`.

* **Owner decision (2026-10-11): no sharing email from MCP for now.** AI clients that share a folder through MCP send no email; a later item may add it. Milestone 3 is complete on that basis. Owner chose to commit and merge `main` into `wp/email-design`, re-run the gates, and stop before merging to `main` (which releases live).

* **Merged with `main` (2026-10-11, at `82232e15`)**: clean merge, no conflicts. On the merged code: `pnpm format:check` clean; `pnpm planning:check` OK; `node scripts/test-managed-db.mjs --invitations-only` exit 0; `pnpm build:managed && pnpm image:managed && pnpm smoke:managed` exit 0; hosted browser walk 501/501 including the four sharing-email checks. `pnpm check` first failed one test that `main` itself fails: `main` added `scripts/deploy/azure-release.sh` without adding it to the deploy-script list in `scripts/tests/deploy-scripts.test.mjs`. The script meets that test's rules (strict bash, no secret-shaped names), so the name was added; `pnpm check` then exit 0 (3641 tests, 3639 pass, 2 skipped, 0 fail). Not merged to `main` (owner: stop before release).
