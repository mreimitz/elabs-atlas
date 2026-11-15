# Used in, owner notifications and reader change marks Update Log

## 2026-10-16

* **Merged to main by the orchestrator**: main fast-forwarded from `e3eb506f` to `wp/DG-143` `fa435b2b` (lead HEAD `e4e0cae5` plus the review wording fix).
  * Orchestrator gates at `e4e0cae5`: `pnpm check` tests 4292, pass 4290, fail 0, skipped 2, both builds green; `pnpm format:check` clean; `pnpm planning:check` OK; `pnpm build:managed` OK. Full database run: the first attempt stopped in the second suite (`managed-identity`, "persisted expiry denies a cookie on another slot": missing expected rejection) while `pnpm check` ran in parallel; this item changes no identity code and the Docker clock matched the host. The rerun at `fa435b2b`, alone: 535 of 535 in 53 suites.
  * Independent security review (opus, read-only) of `e3eb506f...e4e0cae5`: PASS, no blocker or medium finding. L2 (the docs named one reader of `reference_edges`; the inbox fan-out reads it too) and L3 (this item said migration 026 and schema 26) are fixed in `fa435b2b`. L1 (inbox fan-out has no recipient cap and runs inside the trash transaction under the policy lock) is the documented known limit; it moves to the follow-up item DG-150 (change notification email, daily digest and inbox fan-out limit) together with email, which can write entries after commit.
  * Orchestrator decisions on the lead's open questions (technical defaults, not owner policy): Used in stays ordered by title (a publication-only reader can infer the relative order of draft titles, documented); no fan-out cap in this item (follow-up above); "As approved" shows Updated from the live answer, a known limit; the backup role keeps no access to `notification_entries` and `reader_marks` (per-person derived state, consistent with sessions, grants and pins; the reviewer agreed).
  * For DG-123 at retirement: reset any development or hosted database that applied an earlier 026 from this item's branches (`pnpm dev:managed:reset --yes`); after the next release, check the bell, Used in and the Updated marker live.
  * Retirement waits for the one full hosted walk on main after DG-139 joins (owner decision 2026-10-16).

* **Integration gates, all steps merged**: on wp/DG-143 f9c714ac (main e3eb506f plus steps 1 to 10). The lead's handoff file is removed.
  * `pnpm check`: tests 4292, pass 4290, fail 0, skipped 2. Both builds succeeded.
  * `pnpm format:check`: "All matched files use Prettier code style!".
  * `pnpm planning:check`: OKF conformance PASS, profile PASS, 36 tool tests OK.
  * Full DB run:
    * The first run, at load average 41, had one failure: the starter-content suite's catalog template test got a 401 "authentication-required" after 53 s. This is the known load flake. The suites after it did not run.
    * The second run, at load average 3: 53 suites, 0 failures, 81 `ok`, 0 `not ok`.
  * Slice run of the document, template, references, figures (DG-138, Step 21j) and change-awareness (Step 21k) walks on a fresh database: 144/147.
    * Every feature check passes, including all 19 change-awareness checks, and there are no page errors.
    * The end-of-run 5xx sweep fails for bea, dana and chris, on one `GET /api/v1/personal 503` each.
    * The server log shows `transaction-retry-required` at stage `policy-lock`, at about 3.6 to 4.2 s per request. They happen while the four people sign in during starter seeding, before any document walk runs.
    * This is the slice policy-lock gap the owner accepted for DG-137 and DG-136, in server code this item did not change. Not re-run.
  * Not run: the full browser walk, image build and smoke test.

* **Step 9 merged (inbox entry when an override's source changes)**: wp/DG-143-9 phase B (cc4bb9fd..2ea8702f) merged as 587d75bc.
  * **What it does.** When an approval gives a part a new current publication, the same transaction may write one "override-source-changed" entry for each document that uses the part. The entry goes to the document's owner; the approver and the proposal's author are excluded, as with "part-republished".
    * The server looks at that document's override rows for the part (DG-138's override bases) in its head revision and in its current publication's revision.
    * It writes the entry when at least one row recorded a source hash and the new publication's hash for the same text is present and different.
    * The new hash must also differ from the previous publication's hash, so the source really changed in this publication.
    * A republication that leaves the overridden text alone writes no such entry. So does a change to text no override covers, a row without a recorded hash, and text that returned to the recorded version.
  * **Decisions.**
    * Both entries are kept: the owner gets "part-republished" and "override-source-changed" for one approval.
    * A first publication has no previous one, so rule 1 alone decides. A previous publication that cannot be read, or that lacks the text, counts as having no hash.
    * Edge case: texts B, then unreadable, then B again can notify twice.
  * **Bounds.** At most 60 rows per revision (the embed budget). At most two part revisions are read, each parsed once. Hashes are computed on the server from the stored revision bytes, with DG-138's `overrideSourceHash`. The content engine comes from the same place the references read gets it. If the engine fails to load, or a hash fails, no entry is written and the approval still commits. The number of recipients per event is still uncapped, which remains an open owner question.
  * **Read time.** The entry is listed and counted under the same checks as "part-republished", so it is withheld when the owner can no longer read the document.
  * **Docs.**
    * The contract's inbox section describes the rule and the bound. DG-138's status line now says this entry ships here.
    * The data-handling inventory gains rows for the inbox and reader-mark tables.
    * The deployment grants table gains `reference_edges`, `notification_entries` and `reader_marks`. These two doc gaps came from the phase A review.
  * **Review (read-only, opus, including security): CHANGES NEEDED, a stale contract status line and a test gap.** Fixed in 2ea8702f: a published using document whose head dropped the override still gets one entry.
  * **Gates:**
    * New suite, override inbox: builder 9/9, then 10/10 after the fix. My own run on 92e6353d: 9/9.
    * Inbox suite 14/14 (builder and my own run). Reference edges 14/14.
    * The builder's full DB run on 92e6353d: 53 suites, 0 failures.
    * The builder's `pnpm check`: tests 4291, pass 4289, fail 0. `pnpm format:check` clean.
    * Failure proofs: without rule 1, 5 failures; without rule 2, 2 failures; without the publication-revision rows, 2 failures.
  * **Unverified.** The extra time an approval spends parsing up to two part revisions inside its transaction has not been measured.

* **Step 6 finished (the Updated marker) and step 10 parts 2 and 3 merged (browser walk: What changed, Compare, Updated)**: wp/DG-143-10 (236e85bc, 81bcad4f, 544aae48) merged as c89ae982.
  * **Marker placement.** The existing "Updated" marker now sits right after the changed-since-approval badge in DG-138's embed figures: the drawn diagram's caption, the placeholder's badge row, and the story figure's status marks. The status marks also serve the documentation-part and element cards. A catalog card has no embedded part, so it never carries the marker. This is placement only, with no new styling or wording. The offline viewer and the content engine never reach these figures (checked statically, and against the rebuilt viewer template).
  * **Walk, part 2 (What changed).**
    * Chris's first visit shows no notice. After the part's version 2, his next visit shows the notice with the part's change line and an Open link to the part. A reload shows nothing.
    * Chris may not compare. The publisher's own document (Personal/Diagrams, embedding the part) gets `compare: true` and History compare 200. Its Compare button opens "Compare versions" with the structured change. Escape keeps the notice row.
  * **Walk, part 3 (Updated).** On the first opening, the part's embed is drawn without "Updated". The next visit draws it with "Updated" inside its figure, and the visit after that draws it without. Each count waits for the drawn figure first.
  * **Reviews (read-only, opus).**
    * Part 2: CHANGES NEEDED. The Compare path was unreachable for Chris, so the walk now uses the publisher's document (81bcad4f).
    * Parts 2 and 3 after the fix: PASS. A note below the reporting threshold: the marker keys on the part's document only. In an "As approved" view of a page, a part whose approved revision did not change could still show "Updated" from the live visit's answer. This is recorded as a known limit, not changed.
  * **Gates:**
    * Unit test "marker: a changed part's figure, placeholder and status marks carry Updated; a first visit or another part's change marks nothing". It fails without the three placements. The focused files pass 80/80 for the builder, and 80/80 in my own run.
    * The builder's `pnpm check` runs each had one load flake, each passing alone: the MCP layout-summary timing test, and a Vite deps `ENOTEMPTY` in the peers compare test. Typecheck, lint, build and the UI audit were clean.
    * Slice run dg143-10-4 at 544aae48: 46/46 checks passed, with no `/api/v1/public` 500 this time.
  * **Unverified.** The marker in dark theme and at phone width. The placeholder, story, element and documentation placements in a browser (unit tests only). The full walk, where Bea is the administrator.

* **DG-138 and main merged in; this item's migration renumbered to 027**: wp/DG-143-9 phase A (51c62de9 merges main at 6d7f092f, 90275b06 merges main at e3eb506f) merged as 1872b3e7.
  * **Why.** DG-138 reached main with its own `026-document-override-bases.sql` (schema 26), and the migration runner needs consecutive numbers.
  * **Renumber.** `026-reference-edges.sql` is now `027-reference-edges.sql`, with its content unchanged apart from the header comment. `SUPPORTED_SCHEMA_VERSION` is 27. The reference-edges fixture now stops at schema 26, and its fresh-database test expects 27. The storage, server and contract docs, the grants and backup-role comments, and the code comments now say 027 or schema 27. DG-138's own "migration 026" lines are unchanged.
  * **Conflicts.**
    * The storage doc keeps both sections, override bases (schema 26) and then the reference index (schema 27).
    * The DB test runner keeps both suite lists and both sets of flags.
    * The document references test takes main's version-tolerant checks.
    * The browser walk keeps both new walks. DG-138's figures walk is "Step 21j", so this item's walk is now "Step 21k" and runs right after it.
    * Both approve paths now copy DG-138's override bases and then call this item's inbox hook, in the same transaction.
  * **Save-time ids.** Main's id fixes (623f917f, and 7d4f59c8 for MCP) make new story step and heading ids skip the ones the head already has. This item adds no save-time ids, so nothing needed the head's ids.
  * **Review (read-only, opus): PASS.** It found two doc gaps from earlier steps, not from the merge: the data-handling inventory lacks the inbox and reader-mark tables, and the deployment grants table lacks the three new tables. Both go to step 9's builder.
  * **Gates on 90275b06:**
    * The builder's full DB run: 52 suites, 0 failures.
    * The builder's `pnpm check`: tests 4291, pass 4289, fail 0, skipped 2.
    * `pnpm format:check` clean.
    * My own reference-edges run: 14/14.
  * **Deployment note.** A development database that already applied this item's old 026 stops with a checksum drift and must be recreated (`pnpm dev:managed:reset --yes`, the reset command, which the dev script already suggests).
* **Completion**: Marked done, moved to Roadmap/completed/, documented in DC-03, DC-04, DC-08. 4 milestone(s) ticked. (task board waived)

## 2026-10-15

* **Step 4 merged (reader marks on the server)**: wp/DG-143-4 merged as eff1e357.
  * **Data.** Migration 026 appends `reader_marks`: one row per reader, document and part, holding the part's status, revision and publication as last seen, and the visit time. The runtime role can read and write it. The backup role has no access, as with the inbox, so after a restore every reader's next visit counts as a first visit. No account removal or export code lists per-person tables, so nothing else changed.
  * **Route.** `POST /api/v1/documents/{documentId}/visit` takes exactly one of `{publicationId}` or `{revisionId}`. It is authorized like the matching references read: publication read for a publication, history read plus the authoring rule for a revision. An unknown, unreadable or foreign source gets 404; an API key also gets 404. It needs a session with CSRF and writes no audit.
  * **How a visit works.**
    * The server resolves the live view itself and compares each readable part with the reader's stored row.
    * It returns `{first, changes}` in the fixed contract that the step 6 UI parses.
    * A first visit returns nothing. A part new since the last visit is not a change. Republished, withdrawn and draft-to-published parts are changes.
    * `compare` is true only when the reader may read the part's history for both revisions.
    * A part the reader cannot read now is never returned, and its stored row is kept.
    * An unreadable include hides its parts and deletes no row.
    * A part no longer embedded loses its row. A part embedded twice counts once.
    * One reader's visits never change another's.
  * **Known limits (in the contract).**
    * Two first visits at the same moment both answer `first: true`. Rows are written in part id order, so they wait rather than deadlock.
    * A visit whose view was resolved before a concurrent publication may store the older version. The next visit then reports the change again.
    * Once the read budget is spent, the remaining changes report `compare: false`.
  * **Assumption.** The brief asked for backup SELECT. The builder gave no access, matching the inbox and the backup role's other per-person tables.
  * **Review (read-only, opus, including security): CHANGES NEEDED, tests and proofs only.** Fixed in 818cf347..2e02f15d:
    * The include rule had no test.
    * The restricted-part proof stopped at a 503 instead of reaching the leak checks.
    * Route-level CSRF, session and read-only refusals were untested.
    * Two first visits could deadlock, now fixed by inserting in id order.
    * Three comments overstated the locking.
  * **Gates:**
    * Reader marks suite 12/12 for the builder, and 12/12 in my own run of the final branch. My runs on the first version: reader marks 8/8, inbox 14/14, roles 10/10.
    * The failure proofs: the readable-part filter replaced by a leak gives 3 failures; the include guard removed gives 2; dropping kept rows from the delete gives 2.
    * The builder's full DB run on the first version: all 51 suites with 0 failures.
    * The builder's queued `pnpm check`: tests 4178, pass 4176, fail 0, exit 0.
    * Static boundary, roles, revocation-window and contract tests 71/71.
    * `pnpm format:check` clean.
  * **Unverified.** No test runs two concurrent first visits. The 503 path when the directory is down is untested. Migration 026 has grown again, so a development database that applied an earlier 026 from this item's branches reports a checksum drift and must be recreated.

* **Step 10, part 1 merged (hosted browser walk: Used in and inbox)**: wp/DG-143-10 merged as 041081ee. One new walk, "Step 21j (DG-143)", runs after the document references walk. It is self-contained, using a uniquely named component and the second person's own document and diagram.
  * **What it checks.**
    * The component's File > Used in sheet: the empty state, then the document and the diagram, each linking to its page. Escape closes the sheet.
    * The node hover card's Used in section links to the document.
    * After the admin publishes version 2 through an approved proposal, the document owner gets one unread entry. After a reload:
      * the bell shows the badge and is named "Inbox, {badge} unread";
      * the popover shows "{part} was published as version 2", marked Unread and linking to the document;
      * "Mark read" removes both badges and moves focus to the entry's link;
      * the link opens the document.
    * No page error and no 5xx during the walk.
  * **Still to add.** Part 2, What changed (after step 4), and part 3, the Updated marker (after DG-138 and the step 6 insertion).
  * **Review (read-only, opus): PASS.** Three optional points are left for part 2:
    * Reset the pointer before each hover retry.
    * Derive the expected badge from the count before plus one.
    * Read back the diagram's pin, or narrow its setup label.
  * **Gates:**
    * Syntax, ESLint and Prettier clean.
    * Slice run 1: two failures. The first was the walk's own row filter, fixed in 7f317e81. The second was `GET /api/v1/public` 500 "socket hang up" while the fresh slice database converted the catalog (a known gap, recorded and not fixed).
    * Slice run 2: 31 PASS, exit 0 (slice/run-dg143-10-2.log).
    * Two of the item's six slice runs are used.
  * **Unverified.** The full walk, including the harness path where Bea is the admin. The light, dark and phone layouts.

* **Step 3 merged (owner inbox on the server)**: wp/DG-143-3 merged as 208c25cd.
  * **Data.** Migration 026 appends `notification_entries`: recipient, using document, part, event, publication, created and read times. The runtime role can read and write it; the backup role has no access, matching the other per-person tables in the backup role.
  * **When entries are written.**
    * Approving a part's new version writes "part-republished" for each owner of a document that uses the part (head or current publication). This covers both approve paths.
    * Moving a part to the trash writes "part-withdrawn".
    * The approver, the proposal's author and the person who trashed the part get no entry.
    * The writes happen inside the approving or trashing transaction, and a failure fails that action, as audit and outbox writes do.
    * Each person keeps the newest 500 entries. Only the recipients of the event are trimmed, through the recipient index.
    * "override-source-changed" is reserved for step 9 and not yet written.
  * **Routes.** `GET /api/v1/me/inbox`, `GET /api/v1/me/inbox/unread`, `POST /api/v1/me/inbox/{entryId}/read` and `POST /api/v1/me/inbox/read-all`, for signed-in sessions only (an API key gets not-found).
    * Titles are never stored. Every entry is checked again when read: the using document needs read access plus the authoring rule, and the part needs read access to its publication, or the withdrawn check.
    * An entry the person can no longer open is neither listed nor counted.
    * The unread count examines at most 200 entries, counts at most 100 visible ones, and flags `more` only for a 101st visible entry or a scan stop.
    * Another person's entry gets the same 404 as an unknown one. Marking an entry is not audited.
    * Approve and trash advance the policy epoch, so open inbox cursors restart.
  * **Review (read-only, opus): CHANGES NEEDED**, all fixed in 50528d6d..02733369:
    * The `more` flag counted hidden entries. That leaked how many there were, and could hide the badge when the newest 100 unread entries were hidden.
    * Five claims had no test: a trashed using document, a publication-only use, a private using document, a page of hidden entries continuing, and the retention count.
    * The retention trim ranked every entry of every recipient inside the policy lock.
  * **Known limit, in the contract.** There is no cap on recipients per event: one entry per using document, written inside the approving or trashing transaction (a trash holds the policy lock). This is an open owner question.
  * **Builder findings.**
    * The default read budget stops the unread count at about 73 visible entries, so in practice the badge shows "73+" before it could reach 100.
    * The review's "folder owner who is not the author" of a private document cannot occur, because private documents only come from a copy into the copier's Personal tree and cannot be moved.
  * **Gates:**
    * Inbox suite: 14/14 for the builder, and 14/14 in my own run of the final branch.
    * My runs on the first version: inbox 9/9, reference index 14/14. The builder's: roles 10/10, full DB run 507 pass, 0 fail.
    * The failure proofs:
      * Read-time checks removed: the inbox suite fails.
      * The trashed-document filter removed: subtests 8, 9 and 13 fail.
      * Visible-only counting removed: subtest 11 gets `{unread:100, more:true}` instead of `{unread:1, more:false}`.
    * My queued `pnpm check` on the first version: tests 4153, pass 4150, fail 1. The failure was scripts/tests/peers-dialect.test.mjs as a whole file under load 30; run alone, 9/9.
    * The builder's contract, revocation-window and roles unit tests: 66/66.
    * `pnpm format:check` clean.
  * **Unverified.** A possible deadlock in the retention delete when two approvals for parts with shared recipients run at once (the reviewer found none). Notification email is out of scope (moved to the follow-up item).

* **Step 6 merged, except the embed marker (reader marks in the UI)**: wp/DG-143-6 merged as f9c61617.
  * **What it adds.** A signed-in hosted person opening a document page records one visit for the source the page shows: the publication a reader reads, or the head. It is recorded once per source per page load, so coming back to the page shows the same answer, and it is never recorded on a save.
  * **The list.** The page header shows "What changed" ("Since your last visit") only when parts changed. It uses the source-update notice band, and each row has Compare (History's comparison, only when the two revisions differ) or Open. The rows read:
    * "{title}: version {from} to version {to}"
    * "{title} was published as version {to}"
    * "{title} was withdrawn"
    * "{title} was updated"
  * **Nothing shown** on a first visit, after a failed visit, in local mode (no server for it, the one-hosted-UI server-capability case until DG-113), on published pages, or when presenting.
  * **Not yet visible.** The "Updated" marker (a StatusBadge, as the inbox's "Unread") and its store are built, but not yet placed in the embed placeholder. DG-138 owns that file. The insertion waits for DG-138's integration, and needs a `documentId` on the embed's part data plus one marker element. Until then, step 6 stays open.
  * **Contract.** The visit contract was fixed for both sides before the server exists (step 4): PartChange kinds follow ResolvedEmbedTarget, and statuses are published, draft or withdrawn.
  * **Review (read-only, opus): CHANGES NEEDED.** Two fixes, both made in 3e895bbf:
    * A remount sent a second visit and lost the changes.
    * Compare was offered when the revision was unchanged.
    * The third finding was the unplaced marker, above.
  * **Gates:**
    * Focused tests 73/73.
    * The failure proof with the fixes reverted: 5 failures.
    * My `pnpm check` on the first version: tests 4177, pass 4175, fail 0, exit 0.
    * After the fixes: tests 4170, pass 4167, fail 1. The failure was scripts/tests/peers-dialect.test.mjs failing as a whole file while another builder's check ran. Re-run alone: 9/9.
    * `pnpm format:check` clean on the branch.
* **Step 2 merged (Used in on the server)**: wp/DG-143-2 merged as 069764e8. `GET /api/v1/documents/{documentId}/used-in` lists the documents whose head or current publication pins a document. It reads the reference index and filters the results for the caller.
  * **Target.** The caller must be able to read the target as an author or through its current publication. An unknown, trashed or unreadable target gets the same 404.
  * **Sources.** A source is skipped before any content loads when the caller cannot reach its folder. `latest` needs the authoring rule plus history access. `published` needs read access to the source's current publication. A publication-only reader sees the publication's title, never a later rename. A source with a title over 512 characters or 2048 bytes is never listed.
  * **Paging.** A page examines at most 200 sources, so it can be empty and still continue. The cursor is sealed to the person, session, target, limit and policy epoch.
  * **Review (read-only, opus): CHANGES NEEDED**, all fixed in 8114b9cc..8ef32522:
    * `latest` lacked the authoring rule.
    * Hidden sources used up the read budget.
    * Over-long legacy titles could break the list or the cursor.
    * Negative security tests were missing.
  * **Known limits, documented in the contract:**
    * Entries are sorted by the source's current title, so for a publication-only reader the order can reflect a draft title they cannot read (never the text). This is an open owner question.
    * A read-budget stop on the very first source is 429, as in the other paged lists.
  * **Gates:**
    * Used in suite 10/10; my own run 10/10.
    * Reference index 14/14, read routes 8/8.
    * The failure proof with the authoring rule reverted: 4 failures.
    * The first version's full DB run: 496/496.
    * `pnpm check`: tests 4161, pass 4159, fail 0.
    * `pnpm format:check` clean.
* **DG-137 merged in**: 13905d28 (DG-137 integrated, now main) merged as bc3e665d without conflicts. Its document workspace is no longer frozen, so step 6 can start. Affected focused tests: 89/89. Typecheck exit 0.
* **Step 7 merged (inbox bell)**: wp/DG-143-7 merged as d83f67e8.
  * **What it adds.** A bell sits in the top bar just before the theme switcher, in both the bar without tabs and the tabbed bar. Its badge shows the unread count: hidden at zero, the number, or "<count>+" when the server stopped counting. It opens a popover list, newest first, with:
    * an "Unread" status badge on unread entries;
    * "Mark read" on each unread entry and "Mark all read" in the header;
    * Load more, plus empty ("No notifications."), loading and error states.
    * An empty page that continues is not the empty state.
  * **Wording.**
    * "{part} was published as version {N}", matching the reviews view's "Published as version N".
    * "{part} was withdrawn".
    * "The source of an override of {part} changed".
    * The bell's name: "Inbox, {badge} unread".
    * Each entry links to the document that uses the part.
  * **Reads.** The count is read once per page load, then again when the popover opens and after a mark. The list is read when the popover opens. A single shared controller keeps the badge when the shell remounts on navigation. A failed count shows no badge and no error.
  * **Tab bar.** The bar reserves 15rem instead of 11rem for its controls, but only when the bell shows.
  * **Hosted only.** The bell shows only for a signed-in person on the hosted server. Local mode has no server for the inbox, so it has no bell. This is the server-capability case of the one-hosted-UI rule, and it ends when DG-113 removes local mode. The published viewer never gets the top bar.
  * **Review (read-only, opus): CHANGES NEEDED**, one major finding and five minor ones, all fixed in 58c95666:
    * The bell remounted on navigation and reset its badge.
    * Focus after "Mark read".
    * "100+" overclaimed.
    * The tab reserve applied to everyone.
    * The popover had no accessible name.
    * The tests did not cover the wiring.
  * **Gates:**
    * Focused tests 67/67 on the branch; my own run of the inbox file: 18/18.
    * The failure proof with the fixes reverted: 3 of 18 fail.
    * My queued `pnpm check`: tests 4134, pass 4132, fail 0, exit 0, lint 0 errors.
  * **Unverified, left for step 10's walk:** the real server response (step 3 is not built yet), focus after a mark, the popover's name in a browser, and the look in light, dark and phone layouts.
* **Step 1 merged (reference index)**: wp/DG-143-1 merged as 047770f1.
  * **What it adds.** Migration 026 adds `reference_edges`, with one row per source document, role (head or publication) and target. It is backfilled from every document's head and current publication. Deferred SECURITY DEFINER constraint triggers on documents and on both pin tables keep it exact at commit. The runtime reads it only; the backup role has no access. The schema version is 26.
  * **Docker.** The first DB run hung on a wedged Docker and was killed when the owner approved a restart. It was then run again.
  * **Review (read-only, opus, including security): PASS.** It had three minor points:
    * The migration now locks revisions and publications up front, so it cannot deadlock with an old runtime's save.
    * An approval-into-folder case was added.
    * The third point is migration numbering. Steps 3 and 4 still append to 026, as decided. This holds while 026 exists only on this item's branches.
  * **Gates:**
    * Focused suite 14/14; my own re-run of the 13-test version: 13/13.
    * The failure proof with the triggers removed: 11 of 13 fail.
    * Roles 10/10, areas 13/13.
    * Eight affected suites, all green.
    * Full DB run before the two small fixes: 0 failures.
    * `pnpm check`: tests 4105, pass 4103, fail 0, exit 0.
    * `pnpm format:check` fails only on the DG-137 handoff file.
  * **Untested.** Catalog pins are excluded by the SQL, but no test covers that, because seeding a catalog pin needs the whole Public/Catalog setup.
* **Owner decisions** (the owner, about 20:15, through the orchestrator), recorded in item.md:
  * Where the inbox lives: a bell in the top bar, next to the theme switcher, with an unread badge. Clicking it opens a small popover list of entries with "mark read" for one entry and "mark all read".
    * There is no left-rail entry and no full page.
    * It reuses the existing popover and menu components and tokens, and adds no other new UI.
    * Step 7 is rewritten to this.
  * Who sends email: inbox only for now. This item sends no email and shows no email switches or Notifications settings section.
    * Email per change, the daily digest and their two per-person settings move to a follow-up item, which the owner creates at merge time.
    * Step 8 and the email-settings assumption are marked as moved out. Step 3 drops the settings routes and columns.
    * Steps 7 and 8 no longer wait for an owner decision.
* **Step 5 merged (Used in UI)**: wp/DG-143-5 merged as 7f0ccaa2. The File menu has a "Used in" entry for diagrams, components and documents, but not for catalog entries, whose uses are not indexed. Its sheet has rows, Load more, empty, loading and error states. The node hover card lists up to five uses, plus "All uses", only in hosted mode and only for a workspace component. The published viewer gets a stub that renders nothing. The UI was built against the fixed Used in contract before the server route existed (step 2), so it is not yet checked against a real response or in a browser (step 10).
  * Review (read-only, opus) asked for five changes, all made in 94639044:
    * An empty page that continues (the server's scan budget) no longer shows the empty state. It shows Trash's wording and Load more.
    * The paging test drives the real pager.
    * The title parser matches the other parsers (1..512, plain text).
    * The sheet link uses the existing focus-ringed link pattern.
    * Card titles wrap.
  * Gates on the branch:
    * Focused tests 79/79.
    * `pnpm check`: tests 4116, pass 4114, fail 0, exit 0, lint 0 errors.
    * An earlier run hit the known swimlane "F3: performance budgets" timing flake under load; it passed when re-run.
    * `pnpm format:check` fails only on .claude/handoff/DG-137-10.md, a DG-137 file outside this item.
  * Assumption: steps 3 and 4 append their tables to migration 026 instead of opening 027. 026 exists only on this item's unmerged branches and has never been applied to a lasting database.
* **Started**: Item lead started on wp/DG-143 from 9df0cdb2 (wp/DG-137 before its last deliverable). Status set to active; Assumptions and ten Steps and checks written from the milestones, RS-10 §9 and D23–D25. Checked on the base: DG-124 (event stream) is not built, so the inbox is read on demand; DG-133's mail service sends only from the acting person's own mailbox, so the sender of notification emails is an owner question (step 8); where the inbox lives is not described by the owner (step 7). Steps 7 and 8 wait for those answers; step 9 waits for DG-138; step 6 waits for DG-137's last deliverable. Migration 026 is reserved for this item.

## 2026-10-14

* **Initialization**: Created roadmap item [item.md](item.md).
