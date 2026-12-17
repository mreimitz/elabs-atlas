---
type: "Roadmap Item"
title: "Backup restore covers every content kind"
description: "The nightly backup and the operator restore tool carry every kind of content an installation holds, with the full review history, and a failed restore test raises an alert, so a recovery loses nothing a person saved."
tags: ["roadmap", "DG-572"]
timestamp: "2026-12-07T23:32:03Z"
status: "active"
mcp: "n/a: operations tooling, no hosted capability"
---

# Backup restore covers every content kind

## Goal

The nightly backup and the operator restore tool carry every kind of content an installation holds, with the full review history, and a failed restore test raises an alert, so a recovery loses nothing a person saved.

## Why it matters

DG-80 delivered backups, a restore tool and a restore job for documents and their revisions; the review history export, restoring blocks, images, comments, tags, publications, proposals, folder requests and theme artwork, and the recovery-test alert were left open when it retired (lead decision 2026-12-06 under the owner's delegation of 2026-12-06). DG-81 holds the alert's runbook text.

## Milestones

- [x] Full review-history export in the backup
- [ ] A restore tool covering blocks, images, comments, tags, publications, proposals, folder requests and theme artwork
- [ ] Restore and import of charts, stories and whiteboards, including an owned chart's parent link
- [ ] The recovery-test alert from DG-81: a missed or failed restore test alerts the named recipients

## Linked research

No linked research yet.

## Log

- 2026-12-07: Took over the restore and import of charts, stories and whiteboards, including an owned chart's parent link, from [DG-574](/Roadmap/completed/DG-574-chart-owned-by-parent/item.md) (repo lead decision). DG-574 keeps the link in the backup and the operator export.
- 2026-12-17: Plan, approved by the repo lead. Parts land one by one, in this order:
  - **A, register.** `server/managed/content-coverage.mjs` names every content kind and every database table, with a written reason for each thing left out. Passes when `scripts/tests/content-coverage.test.mjs` fails for a new kind, a new table or a new column without an entry.
  - **C1, text of all kinds.** Passes when the database test restores each of the 13 kinds, a chart comes back on its own document, story or whiteboard, and a private draft or anything from a Personal area is readable by nobody but the person it belonged to.
  - **B, review history.** Earlier publications, closed proposals and decided folder requests, with the exact bytes they refer to. Passes when a backup of an installation with review history holds each of them, unchanged history is not written again, and an older backup still restores and says what it lacks. The sizes go in this log.
  - **C2, images, blocks, tags, comments and theme artwork; C3, publications, proposals and folder requests.** Passes when each comes back with its original people and dates, a restore never counts as a new approval, and an open proposal comes back open.
  - **D, alert.** Passes when a missed or failed restore test fires the alert in its test.
- 2026-12-17: Product calls. Earlier saved versions that were never published or proposed stay out of the nightly backup: the owner decided on 2026-10-05 that it writes the current version of each document, and PostgreSQL's own recovery covers the rest. Access grants and folder owners stay out (owner decision 2026-11-24), and so do profiles: a person's name comes from the sign-in record. The tool still works on a running server and never overwrites.
- 2026-12-17: **Two privacy faults in the shipped restore, found while planning C1 and fixed first.** `scripts/integration/managed-restore-privacy.test.mjs` failed on both before the fix. (1) A restored private draft named the operator as its author, so its real author could not open it and the operator could. Its first version now names the backed-up author, from the verified manifest only; an author who is no person of this server means a rejection (`author-missing`). (2) Shared content of a Personal area whose folder was gone went to the fallback folder, where a team reads it. It now goes to the top of the same person's Personal area, or is rejected (`personal-area-missing`). Product calls: a backed-up draft is not appended to a document that more people read today (`audience-wider-now`); a draft restored under the operator's name by an earlier release is not taken for a good copy, so the next restore repairs it; runbook 8a has the query that finds both faults on a running server. The lead approved both fixes on 2026-12-17.
- 2026-12-17: **C1, text of all 13 kinds: criteria and product calls.** Passes when `scripts/integration/managed-restore-kinds.test.mjs` restores each kind to its folder, owner and visibility, and shows for each kind that a private draft or a file from a Personal area is readable by exactly the people who could read it before. It also restores a document and a story with charts of their own, two projects that name each other, and a diagram that uses a catalog part and another diagram. Calls: (1) documents that name each other are restored together, targets first, so the order in the backup does not matter. (2) A chart goes where its document, story or whiteboard is, with that one's owner and visibility; without it the chart is rejected (`parent-missing`). Choosing a document chooses its own charts too. (3) A text is still checked with the operator's reading rights. Two things count as readable without them: a document's own charts, and what lies in the same Personal area. (4) A backed-up private draft comes back as the same private draft whether or not its text checks. (5) A catalog entry comes back as a document of its folder and claims no place in the Catalog. (6) A document that still lies in the Trash gets a new id in a restore, and so do its charts, so its text no longer finds them: restoring it from the Trash is better, and the runbook says so.
- 2026-12-17: **C1 built.** Found by its own test: a restored whiteboard was missing from the list of places where its chart is used, because a board names what it places by the bare id and was written first. A board now counts as naming what it places, and the test failed before and passed after. Every kind but the theme package (`design-package`) is marked restored in the register. Left for later parts: the theme package with its members and versions, and a design with more than 33 releases whose release chain must stay provable after a restore (DG-573), go into C3; taking charts, stories and whiteboards in the import command, which the third milestone also names, is a part of its own, **C4**.
- 2026-12-17: **B, review history: criteria and product calls.** Passes when `scripts/integration/managed-backup.test.mjs` finds every earlier publication, closed proposal and decided folder request in the backup with its people, dates and exact bytes; when a second backup takes unchanged history from the first one and not from the database; and when an older backup without these parts still restores (`managed-restore*.test.mjs`). Calls: (1) The files people read today (`publications/`, `proposals/`, `folder-publications/`) stay as they are; history lies beside them in `review-history/`, and tags, comments, image details, default designs and the Catalog's own records in `content-details/`. The format version stays 1, because the restore tool of an earlier release ignores the two new manifest sections. (2) A published or proposed text is in the history once, under its hash; a version that was saved but never published or proposed stays out, with that reason in the register. (3) History has its own limits (50,000 files and 2 GB, both adjustable), so growing history stops the backup with its own clear error. (4) Content in the Trash stays out, as before; purged content drops out of the next backup and stays in older commits until the backup retention ends.
- 2026-12-17: **B, measured sizes** (throwaway database on the development Mac, `file://` repository: 1,000 documents of 4.6 kB, 30 saved versions each, 10 of them published, 1,000 pictures of 150 kB; database 279 MB).

  | Night | Repository grows by | Files in the history | Taken from the last backup |
  | --- | --- | --- | --- |
  | First | 165 MB, of which 150 MB are the pictures | 12,001 | 0 |
  | Nothing changed | 0 (no commit) | 12,001 | 11,000 |
  | 30 documents edited, 10 published, 3 new pictures | 2.5 MB | 12,014 | 11,000 |

  The history takes 226 MB in the folder, 150 MB of it pictures that git stores only once because the current files hold the same bytes. The job used at most 390 MB of memory. The measurement also found that an unchanged night took 90 to 100 s, nearly all of it spent forcing each of 15,000 files to the disk in a folder the job deletes afterwards; the nightly job no longer does that and the same night takes 20 s. `backup-managed --out` still syncs every file, because there the folder is the backup.
- 2026-12-17: **C2, what belongs to a document: criteria and product calls.** Passes when a restored document comes back with its pictures, blocks, tags, Media, imported file, comments and, for a theme, its artwork; a live document gets the pictures and blocks of the restored version and keeps its own tags, Media and comments; nobody reads a picture or a comment after a restore who could not before; a backup without these parts still restores and the report names what it lacks. Calls: (1) pictures and blocks keep their ids, because the text names them by id; a picture whose id stands for other bytes on this server is never linked and counts as missing; (2) a live document that still stores the backed-up version shows that version's block versions and no block changes; otherwise its blocks take the backed-up definition as their next version, so today's definition stays in the block's history; (3) a comment keeps its author and time; one whose author is not a person of this server is left out and counted, never shown under another name, and a thread such a person settled is open again; (4) comments on an open proposal wait for C3, and a comment on a published version comes back without its link to that version; (5) a copy made beside an original in the Trash gets new comment ids; (6) folder tags are not restored, because a restore creates no folder; marker colours and notifications are not restored either; (7) a document whose text is current is left alone, so a copy an earlier release restored without its pictures keeps that gap until it is moved to the Trash and restored again; (8) a picture today's upload rules refuse is left out and counted, and the document still comes back; (9) the frozen design pictures come back as theme artwork, the only store a theme's pictures are written to.
