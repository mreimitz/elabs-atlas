# A design can be released any number of times Update Log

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
