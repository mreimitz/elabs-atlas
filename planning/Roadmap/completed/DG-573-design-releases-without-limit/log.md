# A design can be released any number of times Update Log

## 2026-12-17

* **Design chosen: option 1, without a stored list.** When a copy's source is a release of a design, the check goes straight to the design's first release, and authorizes the design there. A statement proves in every load that the releases passed over need nothing but the design itself; if one is not proven, the check goes release by release as before. Nothing is stored and nothing is backfilled, so a changed copy counts at once. The rule is in `docs/managed-policy.md`, "Releases of one design".
* **Why the stored list is not needed**: the item expected other sources inside the chain. The database allows only private documents to be copies (`check_origin`), and a design is shared, so a chain of releases can hold no source but the design.
* **L3 is tested in this form**: the case "another document at the start of the chain" cannot be made in storage. The test withdraws a person's access to the design while they hold a copy of its hundredth release, and compares it with a design released three times. It also deletes a copy in the middle of the chain. Storage refuses that ("retained publication container"), so the test forces it: nothing is passed over any more and neither copy opens. The short chain answers 404 at the deleted copy; the long one answers 429, because the depth limit stops it first.
* **Search**: migration 139 gives the closure stored for search the same rule, so search does not lose a design with many releases.
* **Template panel**: it asked the reader's permission for every release of the story design. It now asks only for the versions it shows, at most 20 changes.
* **Not changed**: diagrams, documents and stories keep the limit of 32 levels. Their versions can name other content, and releasing them in place makes no chain.

* **Limits that remain** (in `docs/managed-policy.md`): a chart that belongs to a document or a story, and a release whose approval published another revision than the proposed one, keep the 32 levels. A design with more than 10,000 releases is read release by release. Search leaves out a design whose newest release number is above the node limit of one read (1,000 by default).
* **Security review** (a separate reviewer, read-only): no access leak found. Its findings are fixed: the deletion case above, the deletion condition that migration 139 stored although it can change (every search checks it itself), the limits above, and a test for each condition of the proof.
* **Kept on purpose**: when the proof fails, it is asked again at each level of the walk. Stopping after the first failure would refuse a chain that has one unproven release but is short after it.

### Plan (pass/fail)

| # | Check | Passes when |
| --- | --- | --- |
| L1 | `managed-design-releases`: a theme, 100 releases, each a draft, save, proposal and approval | Every step is accepted; without the change release 34 at the latest is refused |
| L2 | The same suite for a story design and a document design (the first 99 written directly), and `managed-design-package-releases` for a package with a theme change in each of 100 releases | Every step is accepted |
| L3 | A copy of release 100 and a copy of release 3 after access is withdrawn, and after a copy in between is deleted by force | Withdrawn: the same refusal for both. Deleted: neither opens |
| L4 | Statements for submit, approve, published design, its draft and the story contract | Not more at release 100 than at release 3; the search closure is as deep |
| L5 | Message at the limit | Dropped: a design's releases no longer reach the limit (see "Limits that remain") |
| Proof | One passed-over release breaks one condition, for each condition | The policy's shortcut is refused, and search stores the long chain |
| Review | A separate security review of the access change | No open finding |

### Results (PostgreSQL, through the real server)

* **L1, L2**: a theme passes 99 releases after its first in 62 seconds, a theme package with a changed theme in each passes its hundredth, a story design and a document design pass their hundredth.
* **L4, statements of one request**, the same at release 3 and at release 100: send for review 176, approve 232, read the published design 29, open its draft 33, read the story contract 35. The search closure keeps depth 1 and 2 nodes; it lists 99 sources instead of 2.
* **Metadata left of the 16 MB one request may read**, package releases, in MB. The lowest allowance any load of the request started with:

  | Release | Send for review | Approve | A reader's story contract |
  | --- | --- | --- | --- |
  | 2 | 15.37 | 15.68 | 15.87 |
  | 10 | 15.22 | 15.53 | 15.87 |
  | 18 | 15.22 | 15.53 | 15.87 |
  | 100 | 15.19 | 15.51 | 15.87 |

  Before DG-547 was finished, the nineteenth package release was refused because this ran out. One package release takes 1.1 seconds at the start and 1.4 seconds at the end of the hundred.
* **Fails without the change** (only the server files reverted): the theme is refused at release 34, the theme package at release 34, both with the 429 of the depth limit; the story design, the document design and the copy of the hundredth release are refused too; the test of the proof's conditions cannot run.
* **Regression**: `managed-design-releases` 4/4, `managed-design-package-releases` 1/1, `managed-search-closure` 6/6, `managed-better-auth` 22/22, `hosted-theme-artwork` 11/11; before the last review points also `managed-template-publication` 1/1, `managed-theme-resolution` 7/7, `managed-design-packages` 16/16.
* **Completion**: Marked done, moved to Roadmap/completed/, documented in DC-08. 0 milestone(s) ticked. (task board waived)

## 2026-12-07

* **Readers and approvals no longer pay for every release**: `chosenIndex` in `server/managed/design-resolution.mjs` asks the reader's permission only for the versions that are used, not for every version of each design. This removes the read-budget refusals measured below up to 32 releases. It does not remove this item's limit: release 33 from the latest version is still refused by the 32 levels.

  Metadata left of the 16 MB one request may read, before and after. The count is that of the theme; the story design and the document design were released as often until they were refused.

  | Request | Before, 18 releases | Before, later | After, 18 | After, 32 |
  | --- | --- | --- | --- | --- |
  | A reader's story contract | 10.84 | 1.42 at 32 theme and 22 story design releases | 15.05 | 14.47 |
  | Approve an ordinary new story | 6.06 | 0.41 at 24, refused at 28 | 14.49 | 13.63 |
  | Approve an ordinary new document | 7.89 | 0.20 at 30, refused at 31 | 14.96 | 14.40 |
  | Release the story design | passed | refused at its 23rd release | passed | 12.19 |
  | Release the document design | refused at its 16th release | | passed | 12.19 |

  How the numbers were made: "before" is d26b24e67. Up to 29 releases each release went through draft, proposal and approval; the run after the change then reached its own time limit of 590 seconds. The numbers at 32 come from the test "designs released 32 times leave their readers and ordinary approvals working" in `scripts/integration/managed-theme-resolution.test.mjs`, which writes the first 31 releases directly and makes the 32nd through draft, proposal and approval. Its texts are smaller, so compare 18 and 32 only roughly.
* **Still limited, not changed by that fix**:
  * **The story's template panel** (`GET /api/v1/stories/{id}/template`, `storyPanel` in `server/managed/template-review-services.mjs`) asks permission for every version of the story design in a loop of its own. It passes at 28 releases (4.37 MB left) and answers 429 at 32; 29 to 31 were not measured. From reading the code: the story's own design block then shows the name and latest version, but not the changes, the other versions or Compare, and gives no message as long as the design list loads. A design used through another story shows "Atlas is busy right now. Try again in a moment.", which does not help here.
  * **Someone who may read a story but no version of its theme** still costs one permission decision per version, as before.
  * **Release 33 from the latest version** is refused, as the item says.
* **Theme packages (the DG-547 branch)**: with the repeated planning removed, 18 releases in a row pass (13 before). The proposal of release 19 gets the same 429 from `metadataBytes`. After 18 package releases an ordinary reader's story contract was refused too; the first failing release was not measured. The same change to the permission decisions is being made on that branch and is not measured yet.
* **Initialization**: Created roadmap item [item.md](item.md).
