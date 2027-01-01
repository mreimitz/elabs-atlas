# Move a folder that has a file in the Trash Update Log

## 2027-01-01

* **Completion**: Marked done, moved to Roadmap/completed/, documented in DC-07. 0 moved or dropped step(s) ticked. (task board waived)

## 2026-12-31

* **Initialization**: Created roadmap item [item.md](item.md).
* **Built**: A folder moves with the shared files in it that are in the Trash; they are restored in the new place. Someone else's private file in the Trash is not read by the move, so it neither stops it nor shows in it, unless a living document in the folder uses it (known limits, below). Another person's draft in the Trash is not opened to new draft readers, as a living one is not. Into Public, `public-move-trashed` now answers for such a file.
* **Proof without the fix**: The lead ran both database suites on the tests alone (7fdcbf41b; run as 32afa3079, before the rebase, with identical content): `managed-public-auto-publish` 12 of 14 and `managed-move-routes` 11 of 17 pass, each count including the enclosing test. Only the DG-673 cases fail, with 404 `not-found` where they expect the move, the stale preview or `public-move-trashed`.
* **Proof of the decision's own checks**: With `server/managed/policy.mjs` alone put back to its state in 7fdcbf41b, `managed-move-trashed-file` passes 3 of 6. The case about the files named as trashed fails (a tampered fact is allowed), as do those about another person's draft and about a living diagram that uses a trashed part. With the policy change all 6 pass.
* **Milestone 3, decided by the lead**: No new sentence and no contract field, in the dialog or in MCP. Preview and move already decide the same, and the refusal into Public names the Trash. The missing proof through MCP is written as two cases in `managed-mcp-document-lifecycle`: the move with the restore in the new place, and `public-move-trashed` in preview and commit. Both ran on PostgreSQL on 2026-12-31 and pass; with the three server files put back exactly these two fail with `not-found`.
* **Known limits, unchanged from before**: A living document in the folder that uses someone's private file in the Trash still stops the move with `not-found`. So does one that uses a part inside a subfolder that is itself in the Trash.
* **Landing check (2027-01-01)**: `managed-move-routes`, `managed-public-auto-publish`, `managed-move-lockout` and `managed-folder-workflows` pass on the landing batch. One older case in `managed-folder-workflows` still expected such a move to be refused and was corrected (test only). Follow-ups from the chart work landed with it: drafts in subfolders in the Trash, the readers of a Personal area, and tables in the Trash count as well when a move would open a draft to new readers.
* **Also known**: The text of a blocked move does not name the Trash. The owner of the new folder can see and restore a shared file that arrived in the Trash. A design system in the Trash that was a former default, restored outside the Design area, is followed up in an item of its own.
