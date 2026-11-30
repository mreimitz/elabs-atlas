# What needs you and what changed since your last visit: contract check (2026-11-30)

**Verdict: the draft holds with two kinds and one feature struck.** Every Needs kind but
`design-major` can be told open or closed from facts Atlas already stores, with one bounded
query per kind. `design-major` is struck: whether an item still stays behind a new major is not
stored anywhere and can only be found by running the design resolver again for every follower.
Dismissing a row is struck because it needs a new store and a write route, which the item rules
out ("Needs ignores read state", no new tracking beyond small stores). For "Since", a folder
shared with the person is struck because folder grants record no time, and "product follow" does
not exist. The only new store is the per-person mark (migration 114, `home_visits`).

This is DG-488 step 2 (confirm the contract before any code). It checks the draft
`planning/Research/RS-39-home-page/outputs/2026-11-30-contract-home-reads.md`, sections 1, 3, 4
and 9, against the schema and services at `51e43d8b`. The confirmed text is in
`docs/managed-platform-contract.md`, sections "What needs you (DG-488)" and "Changed since your
last visit (DG-488)".

## Needs: the stored fact behind each kind

| Draft kind | Kept? | Stored fact that says the cause is still open | Where it comes from |
| --- | --- | --- | --- |
| review-request | Kept | `proposals.status = 'submitted'` and the caller passes the reviewer rule; `folder_publications.status = 'submitted'` and the caller manages the anchor folder | `readServices.scan` (`collection: "proposals"`, `reviewer: true`), `folderPublicationServices.list({ role: "reviewer" })` |
| mention | Kept, narrowed | Open thread; a live `comment_entries` row whose `mentions` holds the caller, by someone else, later than the caller's newest entry in the thread | `comment_participants` (mentioned people are added as participants), `comment_entries` |
| reply | Kept, redefined | Open thread the caller wrote in; its newest live entry is someone else's and later than the caller's newest entry | same |
| takeover-request | Kept | `editing_locks.holder_id = caller`, `takeover_requested_by IS NOT NULL`, `expires_at > now()` | `editing_locks` |
| project-application | Kept | `project_applications.status = 'open'` on a live project the caller owns (head owner, `folder_owners`, or a user `folder-owner` grant) | `project_applications`, `documents`, `folder_owners`, `folder_grants` |
| template-update | Kept, narrowed | A `template-published` inbox entry of the caller whose story is live, still names the template in its head and pins a lower `template-version` | `notification_entries`, `documents`, head `revisions` text, template publication manifest |
| design-major | **Struck** | None. The outcome (`follows` or `stays`) is decided at fan-out time by the design resolver (host chain, tenant defaults, as-approved records, readable versions); nothing records whether an item still stays behind afterwards | — |
| starter-content | Kept | Starter content state `canAdd` for an administrator | `starterContentServices.status` |
| orphaned-folders | Kept | The orphaned-folder listing is non-empty for an administrator | `folderServices.listOrphanedFolders` |

## Differences from the draft

| Draft | Contract | Why |
| --- | --- | --- |
| `design-major` kind | Struck | No stored fact; reopening it needs several queries per follower (stop condition 1) |
| Dismiss for template-update and design-major, stored with the inbox entries | Struck | Needs a new store and a write; the inbox's `read_at` cannot carry it, because Needs ignores read state |
| template-update covers stories that follow or pin | Only stories that pin a lower version | A following story already uses the newest minor or patch; on a major it got `template-migration`, which belongs to the struck design-major rule for designs and is a migration notice for story templates, not an open cause |
| mention counts group mentions | Direct mentions only | Group mentions (`administrators`, `owners`) name a role, not the person; the inbox keeps them |
| reply "to them" | Someone else wrote last, after the caller | Atlas stores no reply-to link between entries (draft section 9 left this unchecked) |
| takeover-request "declined" | Leaves when the request is cleared, the lock changes hands, is released or expires | `editing_locks` keeps the request on the lock row; there is no separate request record |
| action `{ key, link }` | The row carries ids; the client builds the link | Links are a client concern and differ between the app and MCP |
| Since: folder shared with the person | Struck | `folder_grants` has no `created_at` |
| Since: product follow | Struck | No product follow exists; release notes appear as `product-update` |
| Since without a mark | `since` is 7 days before the read | The draft did not say |

## Query cost per kind

One candidate query per kind, bounded; then the access checks the item demands for each
candidate (the same per-resource policy loads the inbox already runs). Measured on the DB suite
fixtures, not on pilot data; the pilot has not been sampled from this worktree.

| Kind | Candidate query | Bound | Checks per candidate |
| --- | --- | --- | --- |
| review-request (proposals) | `readServices.scan`, one indexed query | 50 | one `proposal.read` load for the title |
| review-request (folder publications) | `folderPublicationServices.list`, one query | 50 | none (the listing applies the rule) |
| mention, reply | one query over `comment_participants` by subject (index `(subject_id, thread_id)`) joined to open threads and the latest entries per thread (index `(thread_id, created_at, id)`) | 200 participations | one comment-access load per document |
| takeover-request | one query on `editing_locks` by holder (new partial index in migration 114) | 50 | one `document.read` load |
| project-application | one query on open applications joined to owned projects | 50 | one `document.read` load of the project |
| template-update | one query joining the caller's `template-published` entries to the story head text and the template publication | 200 entries | one `document.read` and one `publication.read` load per distinct story and template |
| starter-content | `status()` | 1 | none |
| orphaned-folders | `listOrphanedFolders` | 100 | none |

Stop condition 2 (more than one bounded query per kind) is not met: each kind is one query plus
policy checks of its candidates.

## After the build (DG-488 steps 3 and 4, same day)

Building the reads settled five points the contract check above left open; the contract text
now says each of them.

| Point | Decision | Why |
| --- | --- | --- |
| review-request for one's own submission | Left out | The reviewer rule lets a document's assigned owner review their own document, so the reviewable list holds the author's own submission; it waits on the other reviewers, not on the author |
| project-application, who sees it | The application decide rule, confirmed through the project's application listing | A head-owner or folder-owner join alone would show applications to people who may not decide them |
| template-update and designs | Story templates only | A design minor version's `template-published` entry has no pinned version to compare in a story head |
| Muted threads | Still make `mention` and `reply` rows | Needs ignores inbox state; muting hides inbox entries only |
| Shared drafts in Since | A document shared with the caller shows with its head title even before any publication | Sharing a document shares its current version (DG-301), so the document read answers it |

Query cost as built, per read (DB suite fixtures; pilot data still not sampled):

| Kind | Statements |
| --- | --- |
| mention and reply | 1 (participations, own newest, newest and newest mention as laterals), then one comment-access load per document |
| takeover-request | 1, then one `document.read` load per lock |
| template-update | 1 (entries joined to story heads and the template publication, texts aggregated), then one `document.read` per story and one `publication.read` per template publication |
| project-application | 1 candidate query, then one application listing per project with candidates and one `document.read` per project |
| review-request | the reviewable proposal scan and the folder publication listing, each its own read transaction |
| starter-content, orphaned-folders | the existing administrator reads, each its own read transaction |
| Since, each kind | 1, then one document or publication check per candidate |

The peers (proposals, folder publications, starter content, orphaned folders, application
listing) run in their own read transactions before the rest of Needs, so one answer is not one
snapshot; a row can be one transaction older than another.

## After review round 1 (same day)

What the review asked for and what changed. The DB suite is `managed-home-needs-since`.

| Finding | Result |
| --- | --- |
| B1a folder-publication review request | Fixed. A submitted request on a folder the owner manages shows `review-request:folder-publication:<id>` with the folder name and the requester; the requester and a stranger see none; after withdrawal the owner sees none |
| B1b starter content | Fixed. The open case asserts `canAdd` true and exactly one row; once a run completes, `canAdd` is false and the row is gone |
| N1 watched publication, project update, lost access | Fixed for watched publication and for project update through a `project-release` entry, with a stranger as the negative. A watcher whose grant is removed sees nothing of the document. The `project-stage` branch has no DB case: its entry needs a publication of the project itself, which only the folder publication flow makes |
| N6 reader and drafts | Fixed. A reader sees nothing of someone else's unpublished draft, and a reader's folder-change count holds publications only (1 where revisions would make 3) |
| N7 stranger's template entry | Fixed. The test asserts the stranger has the `template-published` entry before asserting no row |
| N10 peer refusals | Fixed. Only `not-found` and `forbidden` leave a kind out; `invalid-input` from a peer now fails the read |
| N11 own submissions | Contract changed: the exclusion is proposals only; a folder publication follows its decide rule, so a manager sees their own request |
| N4, N5 caps | Order changed, not kept. Mentions and replies keep the 200 participations with the newest live entry; folder changes keep the 200 most recently changed documents. The contract states both bounds. The early stop on document id is gone: each candidate document now costs one probe of its revisions and one of its publications. No case exceeds a cap, so the order under overflow is untested |
| N12 watched count | Contract says `count` is every publication since the mark, with readability checked on the document now, not on each counted publication |

Each new or changed case was proved against its rule: mutate the rule, run, see the case fail,
revert with git. Four DB runs in total; the first ran unmutated.

| Run | Mutation | Case that failed |
| --- | --- | --- |
| 1 | none | 13 of 14 passed; the draft case failed on its own fixture (a flow to a removed node), fixed before run 2 |
| 2 | template entry kept when its publication is unreadable | template-update |
| 2 | folder-publication row never emitted | folder publication review request |
| 2 | starter-content row never emitted | administrator kinds |
| 2 | watched kind never read | watched publication |
| 2 | project-release readability checked on the project, not the part | project updates |
| 2 | (the draft case unmutated) | passed, so the run 1 failure is fixed |
| 3 | folder-publication listing skips the decide check | folder publication review request |
| 3 | starter-content row in any state | administrator kinds |
| 3 | project entry shown without access checks | project updates (title "Leaked") |
| 3 | watched row shown without a readable view | lost read access (title "Leaked") |
| 3 | folder change shown without a readable view | reader never sees a draft; the watched case also failed as a knock-on |
| 4 | withdrawn requests listed and shown | folder publication review request |
| 4 | reader counts revisions too | watched publication (folder-change count 3, expected 1) |

Unit checks run: `managed-contract`, `managed-route-conformance` and `managed-db-roles`, 83 of
83 passing. Pilot data is still not sampled.

Addendum (2026-11-30, at landing): the landing order renumbered the mark's migration from 114 to 118 (`118-home-visits.sql`) and the contract version from 1.35.0 to 1.44.0. Migrations 115 to 117 and contract versions 1.41.0 to 1.43.0 belong to other items that land first. The tables, the index and the measurements above are unchanged.
