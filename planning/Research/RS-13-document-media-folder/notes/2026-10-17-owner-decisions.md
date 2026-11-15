---
type: "Research Note"
title: "Document Media folder — owner decisions of 2026-10-17"
description: "The owner's findings from trying picture upload and the decisions that shape the document Media folder: where pictures live, paste behaviour, timing, deleting a picture in use, filing existing pictures, what the upload dialog inserts, what a copy's Media holds, which pictures a reader sees in Media, a picture saved again after its deletion from Media, and the slash menu kept inside the window."
tags: ["research", "RS-13", "decisions"]
timestamp: "2026-10-18T09:43:40Z"
status: "final"
---

# Document Media folder — owner decisions (2026-10-17)

## Findings that started it

Trying image assets (DG-145) on the owner's own server, the owner found that an upload felt slow
after picking the file, showed no progress, failed on the second picture with "The Atlas service
is unavailable", and did not appear in the sidebar. The failure and the slowness came from a
server process started before DG-145 merged; after a restart two pictures uploaded in about
0.26 seconds each and the owner confirmed it works. The missing feedback and the missing sidebar
entry are real and are what this topic addresses.

## Decisions

1. **A proper upload dialog.** Several files at once, filed into sub-folders, then one or more
   picked to insert (owner: "we need a proper file upload dialog anyways").
2. **Pictures live inside their document.** Each Markdown document has its own Media folder with
   sub-folders, shown when the document is expanded in the sidebar. Pictures are private to the
   document; Promote makes one reusable elsewhere. Videos may join later. Picture bytes stay in
   the server's asset store, never in the document text.
3. **Paste stays instant.** A pasted picture is added at once into the Media folder's top level,
   with an "Adding picture…" notice while it uploads. The / Image command opens the dialog.
4. **Timing.** Built after the sidebar explorer (DG-153); no interim change to today's upload.
5. **Deleting a picture in use is refused.** If the document's saved text still shows the
   picture, Delete says it is used in the document and asks to remove it from the text first.
6. **Existing pictures are filed.** Each picture the current saved text shows goes into its
   document's Media top level, named Picture 1, Picture 2 and so on in upload order; Atlas never
   kept original file names.
7. **The dialog inserts nothing until picked.** Uploading only files pictures into Media; the
   person then ticks the pictures to insert (just uploaded or already there) and presses Insert.
8. **A copy gets the pictures it uses.** A copy's Media holds the pictures its text shows, at the
   top level; sub-folders and unused pictures stay with the original.
9. **Readers see published pictures only.** Someone who may read but not edit the document sees
   in its Media only the pictures the published version they read shows, with the folders that
   hold them. Pictures added in unpublished edits, or uploaded and never saved, stay hidden until
   published; only people who may edit see the whole Media.
10. **A picture saved again goes back into Media.** If a save shows a picture that was deleted
    from Media (an undo, or a second editor with an older copy open), the save works and the
    picture is filed again at the top level as "Picture N", so Media always lists every picture
    the saved text shows.
11. **The slash menu stays in the window.** Typed low in the window, the slash menu opened below
    the window's bottom edge, so its last command, Image, could not be clicked; this was already
    so before the Media work. The owner chose to fix it in this item: the menu opens above the
    line whenever there is no room below.

Decisions 1 to 4 were made before the design; 5 to 8 answer the design's questions, each taking
the recommended option except 7, where the owner chose "Nothing until picked" over "all new
pictures start ticked". Decision 9 answers a question the server work raised: as first built, a
reader saw the whole Media while the latest save was published and lost it after any unpublished
save. The owner took the recommended option over "editors only" and "keep as built". Decision
10 answers the same review's second question; the owner took the recommended option over
refusing the save and over keeping the picture out of Media. Decision 11 answers a defect the
hosted walk found; the owner took the recommended option over leaving it for a separate item.

# Citations

- [DG-157 item](../../../Roadmap/completed/DG-157-document-media-and-upload-dialog/item.md) and its
  [log](../../../Roadmap/completed/DG-157-document-media-and-upload-dialog/log.md).
- [DG-145 retirement record](../../../Roadmap/completed/DG-145-image-asset/item.md).
- [Media folder concept](../outputs/2026-10-17-media-folder-concept.md).
