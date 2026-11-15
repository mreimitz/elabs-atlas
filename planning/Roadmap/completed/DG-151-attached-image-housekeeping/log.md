# Attached image housekeeping: backup export, unused uploads and read limits Update Log

## 2026-11-05

* **Completion**: Marked done, moved to Roadmap/completed/, documented in DC-08. 0 milestone(s) ticked. (task board waived)

## 2026-11-02

* **Explicit save waits for an image upload**: An image upload now holds every save, an explicit one too: a Cmd/Ctrl+S, Done or leaving the document during the upload waits, with no time limit of its own, and then saves once with the image's Markdown (supervisor decision 2026-11-02). The fourth milestone is checked off; every milestone is now met, and the item is retired once it lands on main.
* **Owner decisions and backup of document images**: The owner kept every unused upload, so the cleanup milestone is dropped and the immutability triggers and runtime grants stay unchanged. The owner granted the backup role read access to which revision links which image (migration 069 and the backup grant file, exactly one column-level SELECT). The nightly backup now writes the images document heads link under `document-images/`, listed in the manifest; the first milestone is checked off. The save-waits-for-upload milestone stays open, so the item stays active.
* **Streamed image reads with a per-person limit**: Image content reads now stream in 1 MiB chunks under a per-person limit of 4 reads at once. Further reads wait, up to 500 per person and for at most 60 seconds (supervisor decision overnight 2026-11-02, owner to confirm). The third milestone is checked off and the item is active.
* **Proposal awaiting owner decision**: The supervisor declined the unused-upload cleanup (a new migration that relaxes the immutability trigger, plus a runtime EXECUTE grant) and the backup role's read grant on `revision_assets`, as owner and security-review calls. Both designs are written into the item. The editor's save-waits-for-upload milestone is held back from the overnight batch.

## 2026-10-17

* **Scope note from DG-157**: The owner decided on 2026-10-17 that each Markdown document gets its own Media folder of pictures (DG-157). A picture filed in a document's Media folder is kept even when no saved revision links it yet, so the unused-upload cleanup planned here must leave Media-folder pictures alone and remove only uploads that are in neither a revision nor a Media folder.

## 2026-10-16

* **Initialization**: Created roadmap item [item.md](item.md).
